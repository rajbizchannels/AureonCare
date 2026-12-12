/**
 * Dental claims (837D) from completed dental-chart procedures.
 *
 * gather() collects what the file needs from the practice's own records — completed procedures,
 * the patient and their insurance, the practice (NPI, tax ID, primary location), the treating
 * dentist and the selected clearinghouse's IDs — and build() turns it into the 837D text
 * (utils/edi837dGenerator.js). Nothing is invented: missing details come back as a list of
 * what to fill in, rather than as placeholder values a payer would reject.
 */
const { generate837D, missingFor } = require('../utils/edi837dGenerator');

const str = (v) => (v == null ? '' : String(v).trim());

/** practices.address is jsonb: a string, or an object with street/city/state/zip-style keys. */
function addressParts(a) {
  if (!a || typeof a !== 'object') return { address1: typeof a === 'string' ? a : '' };
  const pick = (...k) => str(k.map((x) => a[x]).find((v) => v));
  return {
    address1: pick('line1', 'address1', 'street', 'street1'),
    address2: pick('line2', 'address2', 'street2'),
    city: pick('city', 'town'),
    state: pick('state', 'region'),
    zip: pick('zip', 'zipCode', 'postal_code', 'postalCode', 'postcode'),
  };
}

async function gather(req, { patientId, entryIds }) {
  const db = req.db;
  const { rows: lines } = await db.query(
    `SELECT e.id, e.tooth, e.surfaces, e.cdt_code, e.description, e.fee, e.performed_on, e.created_at, e.provider_id
       FROM dental_chart_entries e
      WHERE e.patient_id::text = $1::text AND e.id::text = ANY($2::text[]) AND e.voided_at IS NULL AND e.entry_type = 'completed'
      ORDER BY e.performed_on NULLS LAST, e.tooth`, [patientId, entryIds]);
  if (lines.length !== entryIds.length) {
    const e = new Error('Only completed procedures of this patient can go on a dental claim.'); e.status = 400; throw e;
  }
  const { rows: [pt] } = await db.query(
    `SELECT p.first_name, p.last_name, p.date_of_birth, p.gender, p.address, p.city, p.state, p.zip,
            p.insurance, p.insurance_id, p.insurance_info, p.insurance_payer_id
       FROM patients p WHERE p.id::text = $1::text`, [patientId]);
  if (!pt) { const e = new Error('Patient not found'); e.status = 404; throw e; }
  const info = (pt.insurance_info && typeof pt.insurance_info === 'object') ? pt.insurance_info : {};

  let payer = null;
  if (pt.insurance_payer_id) {
    payer = (await db.query('SELECT name, payer_id, electronic_payer_id FROM insurance_payers WHERE id = $1', [pt.insurance_payer_id])).rows[0] || null;
  }
  const { rows: [practice] } = await req.app.locals.pool.query(
    'SELECT name, npi, tax_id, phone, address FROM public.practices WHERE id::text = $1::text', [req.tenant && req.tenant.practiceId]);
  const { rows: [loc] } = await db.query(
    `SELECT address, city, state, postal_code FROM locations WHERE COALESCE(is_active, true)
      ORDER BY is_primary DESC NULLS LAST, created_at LIMIT 1`).catch(() => ({ rows: [] }));
  const fromPractice = addressParts(practice && practice.address);
  const billingAddress = loc && loc.address && loc.city
    ? { address1: str(loc.address), address2: '', city: str(loc.city), state: str(loc.state), zip: str(loc.postal_code) }
    : fromPractice;

  const dentistId = lines.find((l) => l.provider_id)?.provider_id || null;
  const dentist = dentistId
    ? (await db.query('SELECT first_name, last_name, npi FROM users WHERE id = $1', [dentistId])).rows[0] || null
    : null;

  return {
    claim: {
      billingProvider: {
        name: str(practice && practice.name), npi: str(practice && practice.npi), taxId: str(practice && practice.tax_id),
        phone: str(practice && practice.phone), ...billingAddress,
      },
      renderingProvider: { firstName: str(dentist && dentist.first_name), lastName: str(dentist && dentist.last_name), npi: str(dentist && dentist.npi) },
      patient: {
        firstName: str(pt.first_name), lastName: str(pt.last_name), dateOfBirth: pt.date_of_birth, gender: pt.gender,
        memberId: str(pt.insurance_id || info.member_id || info.memberId),
        groupNumber: str(info.group_number || info.groupNumber),
        address1: str(pt.address), city: str(pt.city), state: str(pt.state), zip: str(pt.zip),
      },
      payer: {
        name: str((payer && payer.name) || pt.insurance || info.provider),
        payerId: str((payer && (payer.electronic_payer_id || payer.payer_id)) || info.payer_id || info.payerId),
      },
      placeOfService: '11',
      lines: lines.map((l) => ({
        id: l.id, cdtCode: str(l.cdt_code).toUpperCase(), fee: Number(l.fee || 0), tooth: l.tooth, surfaces: l.surfaces || [],
        serviceDate: l.performed_on || null, description: l.description, quantity: 1,
      })),
    },
    dentistId,
  };
}

/** The clearinghouse's envelope IDs, as for the 837P (routes/edi.js). */
async function envelope(req, claim) {
  const { vendorsFor } = require('./vendorIntegrations');
  const ch = (await vendorsFor(req)).clearinghouse();
  const s = (ch && ch.client && ch.client.settings) || {};
  return {
    submitterId: s.submitter_id || 'AUREONCARE',
    submitterName: claim.billingProvider.name,
    receiverId: s.receiver_id || (ch ? ch.type.replace('_', '').toUpperCase() : 'CLEARINGHOUSE'),
    receiverName: ch ? ch.name : 'Clearinghouse',
    contactName: 'Billing', contactPhone: claim.billingProvider.phone,
    test: !!(req.body && req.body.test_mode),
  };
}

/**
 * Records the claim (claims table, CDT codes) and returns the 837D. A claim missing details is
 * not saved: the caller gets { missing: [...] } to show.
 */
async function createDentalClaim(req, { patientId, entryIds }) {
  const { claim } = await gather(req, { patientId, entryIds });
  const missing = missingFor(claim);
  if (missing.length) return { missing };
  await require('./part2').authorizeDisclosure(req, { patientId, purpose: 'payment', recipient: claim.payer.name, description: `837D dental claim (${claim.lines.map((l) => l.cdtCode).join(', ')})` });
  const total = claim.lines.reduce((n, l) => n + l.fee, 0);
  const serviceDate = claim.lines.map((l) => l.serviceDate).filter(Boolean).sort()[0];
  const { insertNumbered } = require('../utils/recordNumbers');
  const insert = (q, number) => q.query(
    `INSERT INTO claims (claim_number, patient_id, payer, amount, status, service_date, diagnosis_codes, procedure_codes, notes, created_at, updated_at)
     VALUES ($1, $2, $3, $4, 'pending', $5, $6, $7, $8, NOW(), NOW()) RETURNING id, claim_number`,
    [number, patientId, claim.payer.name, total, serviceDate, [], claim.lines.map((l) => l.cdtCode),
      `Dental claim (837D): ${claim.lines.map((l) => `${l.cdtCode}${l.tooth ? ` tooth ${l.tooth}` : ''}`).join(', ')}`]);
  const { rows: [row] } = await insertNumbered(req.db, { table: 'claims', column: 'claim_number', prefix: 'CLM' }, insert);
  claim.claimNumber = row.claim_number;
  const { content } = generate837D(claim, await envelope(req, claim));
  try {
    await req.db.query(
      `INSERT INTO claim_submissions (claim_id, submission_type, submission_date, status, edi_content, notes, created_at)
       VALUES ($1, 'EDI_837', NOW(), 'pending', $2, '837D dental', NOW())`, [row.id, content]);
  } catch (e) { if (e.code !== '42P01') throw e; }
  return { claimId: row.id, claimNumber: row.claim_number, total, content, fileName: `837D_${row.claim_number}.txt` };
}

module.exports = { gather, createDentalClaim, addressParts };
