/**
 * Claim files (837P and 837D) from the practice's own records — utils/edi837.js builds the text.
 *
 * Shared parts: the billing provider (practice NPI, EIN, primary location), the policyholder and the
 * patient (patients.insurance_info.subscriber when the patient is a dependant), the payer
 * (insurance_payers, electronic payer ID first), the other coverage for coordination of benefits
 * (insurance_info.secondary, or the primary when the secondary is billed), and the clearinghouse
 * envelope IDs. Nothing is made up: missing details come back as a list.
 *
 * patients.insurance_info (jsonb) keys used:
 *   group_number, payer_id                                  primary plan
 *   subscriber: { relationship: self|spouse|child|other, first_name, last_name, date_of_birth, gender,
 *                 member_id, address, city, state, zip }   when the policyholder is someone else
 *   secondary:  { payer_name, payer_id, insurance_payer_id, member_id, group_number,
 *                 subscriber: { relationship, first_name, last_name, member_id } }
 */
const { generate837, missingFor } = require('../utils/edi837');

const str = (v) => (v == null ? '' : String(v).trim());
const obj = (v) => (v && typeof v === 'object' ? v : {});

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

async function billingProvider(req) {
  const { rows: [practice] } = await req.app.locals.pool.query(
    'SELECT name, npi, tax_id, phone, address FROM public.practices WHERE id::text = $1::text', [req.tenant && req.tenant.practiceId]);
  const { rows: [loc] } = await req.db.query(
    `SELECT address, city, state, postal_code FROM locations WHERE COALESCE(is_active, true)
      ORDER BY is_primary DESC NULLS LAST, created_at LIMIT 1`).catch(() => ({ rows: [] }));
  const address = loc && loc.address && loc.city
    ? { address1: str(loc.address), address2: '', city: str(loc.city), state: str(loc.state), zip: str(loc.postal_code) }
    : addressParts(practice && practice.address);
  return { name: str(practice && practice.name), npi: str(practice && practice.npi), taxId: str(practice && practice.tax_id), phone: str(practice && practice.phone), ...address };
}

async function payerById(db, id) {
  if (!id) return null;
  return (await db.query('SELECT name, payer_id, electronic_payer_id FROM insurance_payers WHERE id::text = $1::text', [id])).rows[0] || null;
}

/** Policyholder, patient, payer and other coverage for one patient. payerResponsibility P bills the primary, S the secondary. */
async function parties(db, patientId, { payerResponsibility = 'P', insurancePayerId = null, primaryPaidAmount = null, primaryPaidDate = null } = {}) {
  const { rows: [pt] } = await db.query(
    `SELECT first_name, last_name, date_of_birth, gender, address, city, state, zip, insurance, insurance_id, insurance_info, insurance_payer_id
       FROM patients WHERE id::text = $1::text`, [patientId]);
  if (!pt) { const e = new Error('Patient not found'); e.status = 404; throw e; }
  const info = obj(pt.insurance_info);
  const s = obj(info.subscriber);
  const relationship = str(s.relationship || 'self').toLowerCase();
  const patient = {
    firstName: str(pt.first_name), lastName: str(pt.last_name), dateOfBirth: pt.date_of_birth, gender: pt.gender,
    address1: str(pt.address), city: str(pt.city), state: str(pt.state), zip: str(pt.zip), relationship,
  };
  const primarySubscriber = relationship === 'self'
    ? { ...patient, memberId: str(pt.insurance_id || info.member_id || info.memberId), groupNumber: str(info.group_number || info.groupNumber) }
    : {
      firstName: str(s.first_name), lastName: str(s.last_name), dateOfBirth: s.date_of_birth || null, gender: s.gender,
      memberId: str(s.member_id || pt.insurance_id), groupNumber: str(info.group_number || info.groupNumber),
      address1: str(s.address || pt.address), city: str(s.city || pt.city), state: str(s.state || pt.state), zip: str(s.zip || pt.zip),
    };
  const pPayer = await payerById(db, insurancePayerId || pt.insurance_payer_id);
  const primaryPayer = {
    name: str((pPayer && pPayer.name) || pt.insurance || info.provider),
    payerId: str((pPayer && (pPayer.electronic_payer_id || pPayer.payer_id)) || info.payer_id || info.payerId),
  };
  const sec = obj(info.secondary);
  const sPayer = await payerById(db, sec.insurance_payer_id);
  const secondaryPayer = { name: str((sPayer && sPayer.name) || sec.payer_name), payerId: str((sPayer && (sPayer.electronic_payer_id || sPayer.payer_id)) || sec.payer_id) };
  const ss = obj(sec.subscriber);
  const secRel = str(ss.relationship || 'self').toLowerCase();
  const secondarySubscriber = {
    firstName: str(ss.first_name || (secRel === 'self' ? pt.first_name : '')), lastName: str(ss.last_name || (secRel === 'self' ? pt.last_name : '')),
    dateOfBirth: ss.date_of_birth || (secRel === 'self' ? pt.date_of_birth : null), gender: ss.gender || (secRel === 'self' ? pt.gender : null),
    memberId: str(sec.member_id), groupNumber: str(sec.group_number),
    address1: str(ss.address || pt.address), city: str(ss.city || pt.city), state: str(ss.state || pt.state), zip: str(ss.zip || pt.zip),
  };
  const hasSecondary = !!(secondaryPayer.name || secondarySubscriber.memberId);

  if (payerResponsibility === 'S') {
    // Billing the secondary: it is "the payer"; the primary is the other coverage, with what it paid.
    return {
      patient: { ...patient, relationship: secRel }, subscriber: secRel === 'self' ? { ...patient, memberId: secondarySubscriber.memberId, groupNumber: secondarySubscriber.groupNumber } : secondarySubscriber,
      payer: secondaryPayer, payerResponsibility: 'S',
      otherCoverage: [{ responsibility: 'P', relationship, payer: primaryPayer, subscriber: primarySubscriber, paidAmount: primaryPaidAmount, paidDate: primaryPaidDate }],
    };
  }
  return {
    patient, subscriber: primarySubscriber, payer: primaryPayer, payerResponsibility: 'P',
    otherCoverage: hasSecondary ? [{ responsibility: 'S', relationship: secRel, payer: secondaryPayer, subscriber: secondarySubscriber }] : [],
  };
}

async function provider(db, userId) {
  if (!userId) return null;
  const { rows: [u] } = await db.query('SELECT first_name, last_name, npi FROM users WHERE id::text = $1::text', [userId]).catch(() => ({ rows: [] }));
  return u ? { firstName: str(u.first_name), lastName: str(u.last_name), npi: str(u.npi) } : null;
}

async function envelope(req, bp) {
  const { vendorsFor } = require('./vendorIntegrations');
  const ch = (await vendorsFor(req)).clearinghouse();
  const s = (ch && ch.client && ch.client.settings) || {};
  const b = req.body || {};
  return {
    submitterId: s.submitter_id || 'AUREONCARE', submitterName: bp.name,
    receiverId: b.clearinghouseId || s.receiver_id || (ch ? ch.type.replace('_', '').toUpperCase() : 'CLEARINGHOUSE'),
    receiverName: b.clearinghouseName || (ch ? ch.name : 'Clearinghouse'),
    contactName: 'Billing', contactPhone: bp.phone, test: !!(b.test_mode || b.testMode),
  };
}

const arr = (v) => { if (Array.isArray(v)) return v; if (typeof v === 'string') { try { const p = JSON.parse(v); return Array.isArray(p) ? p : []; } catch { return []; } } return []; };
const attachmentsOf = (v) => arr(v).map((a) => ({ reportType: str(a.reportType || a.report_type).toUpperCase(), transmission: str(a.transmission).toUpperCase(), controlNumber: str(a.controlNumber || a.control_number), description: str(a.description) }));

/** The 837P for a saved claim (claims row). */
async function build837P(req, claim) {
  const lines0 = arr(claim.line_items);
  const codes = arr(claim.procedure_codes).map((c) => (typeof c === 'string' ? c : c && c.code)).filter(Boolean);
  const lines = lines0.length
    ? lines0.map((l) => ({ code: str(l.code).toUpperCase(), fee: Number(l.charge != null ? l.charge : l.fee), quantity: Number(l.units || l.quantity) || 1,
      modifiers: arr(l.modifiers), diagnosisPointers: arr(l.diagnosis_pointers || l.diagnosisPointers).map(Number), serviceDate: l.service_date || claim.service_date }))
    : codes.map((code) => ({ code: str(code).toUpperCase(), fee: codes.length === 1 ? Number(claim.amount) : 0, quantity: 1, serviceDate: claim.service_date }));
  const bp = await billingProvider(req);
  const p = await parties(req.db, claim.patient_id, { payerResponsibility: claim.payer_responsibility === 'S' ? 'S' : 'P',
    insurancePayerId: claim.insurance_payer_id, primaryPaidAmount: claim.primary_paid_amount, primaryPaidDate: claim.primary_paid_date });
  const data = {
    claimNumber: claim.claim_number, billingProvider: bp, renderingProvider: await provider(req.db, claim.rendering_provider_id), ...p,
    placeOfService: '11', diagnosisCodes: arr(claim.diagnosis_codes).map((d) => (typeof d === 'string' ? d : d && d.code)).filter(Boolean),
    priorAuthNumber: str(claim.prior_auth_number), attachments: attachmentsOf(claim.attachments), lines,
  };
  return { data, content: generate837(data, await envelope(req, bp), 'P').content };
}

module.exports = { addressParts, billingProvider, parties, provider, envelope, build837P, attachmentsOf, arr, missingFor };
