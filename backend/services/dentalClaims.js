/**
 * Dental claims (837D) from completed dental-chart procedures.
 *
 * The practice, policyholder/patient, payer and coordination-of-benefits data come from
 * services/claimFiles.js (shared with the 837P); the procedures from the dental chart. Options on the
 * request: prior_auth_number, attachments [{ reportType, transmission, controlNumber, description }],
 * payer_responsibility 'P' | 'S' (bill the secondary, with primary_paid_amount / primary_paid_date).
 * Nothing is invented: missing details come back as a list (422) and nothing is saved.
 */
const { generate837, missingFor } = require('../utils/edi837');
const CF = require('./claimFiles');

const str = (v) => (v == null ? '' : String(v).trim());

function options(body) {
  const b = body || {};
  return {
    payerResponsibility: b.payer_responsibility === 'S' ? 'S' : 'P',
    priorAuthNumber: str(b.prior_auth_number).slice(0, 50),
    attachments: CF.attachmentsOf(b.attachments),
    primaryPaidAmount: b.primary_paid_amount === '' || b.primary_paid_amount == null ? null : Number(b.primary_paid_amount),
    primaryPaidDate: str(b.primary_paid_date) || null,
  };
}

async function gather(req, { patientId, entryIds }) {
  const db = req.db;
  const { rows: lines } = await db.query(
    `SELECT e.id, e.tooth, e.surfaces, e.cdt_code, e.description, e.fee, e.performed_on, e.provider_id
       FROM dental_chart_entries e
      WHERE e.patient_id::text = $1::text AND e.id::text = ANY($2::text[]) AND e.voided_at IS NULL AND e.entry_type = 'completed'
      ORDER BY e.performed_on NULLS LAST, e.tooth`, [patientId, entryIds]);
  if (lines.length !== entryIds.length) {
    const e = new Error('Only completed procedures of this patient can go on a dental claim.'); e.status = 400; throw e;
  }
  const o = options(req.body);
  const dentistId = (lines.find((l) => l.provider_id) || {}).provider_id || null;
  const claim = {
    billingProvider: await CF.billingProvider(req),
    renderingProvider: (await CF.provider(db, dentistId)) || {},
    ...(await CF.parties(db, patientId, o)),
    placeOfService: '11', priorAuthNumber: o.priorAuthNumber, attachments: o.attachments,
    lines: lines.map((l) => ({ id: l.id, code: str(l.cdt_code).toUpperCase(), cdtCode: str(l.cdt_code).toUpperCase(), fee: Number(l.fee || 0),
      tooth: l.tooth, surfaces: l.surfaces || [], serviceDate: l.performed_on || null, description: l.description, quantity: 1 })),
  };
  return { claim, dentistId, options: o };
}

async function createDentalClaim(req, { patientId, entryIds }) {
  const { claim, dentistId, options: o } = await gather(req, { patientId, entryIds });
  const missing = missingFor(claim, 'D');
  if (missing.length) return { missing };
  await require('./part2').authorizeDisclosure(req, { patientId, purpose: 'payment', recipient: claim.payer.name,
    description: `837D dental claim (${claim.lines.map((l) => l.code).join(', ')})`, scope: { entries: [] } });
  const total = claim.lines.reduce((n, l) => n + l.fee, 0);
  const serviceDate = claim.lines.map((l) => l.serviceDate).filter(Boolean).map((d) => (d instanceof Date ? d.toISOString().slice(0, 10) : String(d).slice(0, 10))).sort()[0];
  const lineItems = claim.lines.map((l) => ({ code: l.code, charge: l.fee, units: 1, tooth: l.tooth, surfaces: l.surfaces, service_date: l.serviceDate, chart_entry_id: l.id }));
  const { insertNumbered } = require('../utils/recordNumbers');
  const insert = (q, number) => q.query(
    `INSERT INTO claims (claim_number, patient_id, payer, amount, status, service_date, diagnosis_codes, procedure_codes, notes,
                         line_items, rendering_provider_id, prior_auth_number, attachments, payer_responsibility, primary_paid_amount, primary_paid_date,
                         created_at, updated_at)
     VALUES ($1, $2, $3, $4, 'pending', $5, $6, $7, $8, $9::jsonb, $10, $11, $12::jsonb, $13, $14, $15, NOW(), NOW()) RETURNING id, claim_number`,
    [number, patientId, claim.payer.name, total, serviceDate, [], claim.lines.map((l) => l.code),
      `Dental claim (837D): ${claim.lines.map((l) => `${l.code}${l.tooth ? ` tooth ${l.tooth}` : ''}`).join(', ')}`,
      JSON.stringify(lineItems), dentistId, o.priorAuthNumber || null, JSON.stringify(o.attachments), o.payerResponsibility,
      o.primaryPaidAmount, o.primaryPaidDate]);
  const { rows: [row] } = await insertNumbered(req.db, { table: 'claims', column: 'claim_number', prefix: 'CLM' }, insert);
  claim.claimNumber = row.claim_number;
  const { content } = generate837(claim, await CF.envelope(req, claim.billingProvider), 'D');
  try {
    await req.db.query(
      `INSERT INTO claim_submissions (claim_id, submission_type, submission_date, status, edi_content, notes, created_at)
       VALUES ($1, 'EDI_837', NOW(), 'pending', $2, '837D dental', NOW())`, [row.id, content]);
  } catch (e) { if (e.code !== '42P01') throw e; }
  return { claimId: row.id, claimNumber: row.claim_number, total, content, fileName: `837D_${row.claim_number}.txt` };
}

module.exports = { gather, createDentalClaim, addressParts: CF.addressParts, options };
