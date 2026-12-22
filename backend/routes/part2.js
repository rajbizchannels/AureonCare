const express = require('express');
const { authenticate } = require('../middleware/auth');
const P2 = require('../services/part2');

/**
 * /api/part2 — 42 CFR Part 2 (substance use disorder records), see services/part2.js.
 *   GET    /patients/:patientId                  protection, consents, disclosures (accounting)
 *   PUT    /patients/:patientId/protection       { protected }                     clinicians and admins
 *   POST   /patients/:patientId/consents         { consent_type, recipient, purpose, information_scope,
 *                                                  expires_on | expiry_event, signed_by_name, signed_at, signature_method }
 *   POST   /consents/:id/revoke                  { note }
 *   POST   /patients/:patientId/disclosures      { purpose, recipient, description, part2_consent_id | part2_emergency_reason }
 *                                                a disclosure made outside the system (fax, paper, phone), logged
 */
const router = express.Router();
router.use(authenticate);
router.use(require('../middleware/planEnforcement').enforceActiveBilling);

const CLINICIANS = ['doctor', 'nurse', 'admin', 'therapist', 'psychologist', 'counsellor'];
const STAFF = [...CLINICIANS, 'receptionist', 'billing'];
const only = (roles, msg) => (req, res, next) => (roles.includes(req.user && req.user.role) ? next() : res.status(403).json({ error: msg }));
router.use(only(STAFF, 'Part 2 consents are managed by practice staff.'));

const exists = async (db, id) => (await db.query('SELECT 1 FROM patients WHERE id::text = $1::text', [id])).rowCount > 0;
const fail = (res, e, what) => {
  if (P2.respondPart2(res, e)) return;
  if (e.code === '42P01' || e.code === '42703') return res.status(503).json({ error: 'Part 2 support needs migration 136.' });
  console.error(`[part2] ${what}:`, e.message);
  res.status(500).json({ error: `Failed to ${what}` });
};
async function audit(req, patientId, action, description) {
  try {
    await req.db.query(
      `INSERT INTO audit_logs (user_id, user_email, user_role, ip_address, user_agent, action_type, resource_type, resource_name, resource_id,
                               action_description, module, patient_id, status, metadata)
       VALUES ($1, $2, $3, $4, $5, $6, 'part2_consent', '42 CFR Part 2', $7, $8, 'Part 2', $9, 'success', '{}'::jsonb)`,
      [req.user.id, req.user.email || null, req.user.role, req.ip, req.get('user-agent') || null, action, String(patientId), description, patientId]);
  } catch (e) { console.error('[part2] audit write failed:', e.message); }
}

router.get('/patients/:patientId', async (req, res) => {
  try {
    const id = req.params.patientId;
    if (!(await exists(req.db, id))) return res.status(404).json({ error: 'Patient not found' });
    const { rows: [p] } = await req.db.query('SELECT part2_protected, part2_flagged_at FROM patients WHERE id::text = $1::text', [id]);
    const { rows: disclosures } = await req.db.query(
      `SELECT d.*, CONCAT(u.first_name, ' ', u.last_name) AS disclosed_by_name FROM part2_disclosures d
         LEFT JOIN users u ON u.id = d.disclosed_by WHERE d.patient_id::text = $1::text ORDER BY d.disclosed_at DESC LIMIT 200`, [id]);
    const entries = await P2.protectedEntries(req.db, id);
    res.json({ protected: !!p.part2_protected, flaggedAt: p.part2_flagged_at, consents: await P2.consents(req.db, id), disclosures,
      protectedEntryCount: Object.values(entries).reduce((n, l) => n + l.length, 0), notice: P2.REDISCLOSURE_NOTICE });
  } catch (e) { fail(res, e, 'load the Part 2 record'); }
});

router.put('/patients/:patientId/protection', only(CLINICIANS, 'Only clinicians and admins mark a patient as Part 2.'), async (req, res) => {
  try {
    const on = req.body && req.body.protected === true;
    const { rows: [p] } = await req.db.query(
      `UPDATE patients SET part2_protected = $2, part2_flagged_at = CASE WHEN $2 THEN now() ELSE NULL END,
              part2_flagged_by = CASE WHEN $2 THEN $3::uuid ELSE NULL END
        WHERE id::text = $1::text RETURNING part2_protected`, [req.params.patientId, on, req.user.id]);
    if (!p) return res.status(404).json({ error: 'Patient not found' });
    await audit(req, req.params.patientId, 'update', on ? 'Marked as 42 CFR Part 2 (SUD records)' : 'Part 2 protection removed');
    res.json({ protected: p.part2_protected });
  } catch (e) { fail(res, e, 'update Part 2 protection'); }
});

/**
 * Single entries (migration 137): when only part of the chart comes from a Part 2 program, mark the
 * entries instead of the whole patient. Disclosures carrying a marked entry then need a consent.
 */
const ENTRY_SQL = {
  medical_records: `SELECT id, COALESCE(NULLIF(title, ''), record_type, 'Record') AS label, record_date::text AS date, part2_protected FROM medical_records WHERE patient_id::text = $1::text ORDER BY record_date DESC NULLS LAST, created_at DESC LIMIT 200`,
  diagnosis: `SELECT id, CONCAT_WS(' ', diagnosis_code, diagnosis_name) AS label, diagnosed_date::text AS date, part2_protected FROM diagnosis WHERE patient_id::text = $1::text ORDER BY diagnosed_date DESC NULLS LAST, created_at DESC LIMIT 200`,
  prescriptions: `SELECT id, CONCAT_WS(' ', medication_name, dosage) AS label, prescribed_date::text AS date, part2_protected FROM prescriptions WHERE patient_id::text = $1::text ORDER BY prescribed_date DESC NULLS LAST, created_at DESC LIMIT 200`,
  lab_orders: `SELECT id, CONCAT_WS(' ', order_number, order_type) AS label, created_at::date::text AS date, part2_protected FROM lab_orders WHERE patient_id::text = $1::text ORDER BY created_at DESC LIMIT 200`,
  claims: `SELECT id, CONCAT_WS(' ', claim_number, payer) AS label, service_date::text AS date, part2_protected FROM claims WHERE patient_id::text = $1::text ORDER BY service_date DESC NULLS LAST, created_at DESC LIMIT 200`,
};

router.get('/patients/:patientId/entries', async (req, res) => {
  try {
    const id = req.params.patientId;
    if (!(await exists(req.db, id))) return res.status(404).json({ error: 'Patient not found' });
    const out = {};
    for (const [t, sql] of Object.entries(ENTRY_SQL)) {
      out[t] = await req.db.query(sql, [id]).then((r) => r.rows.map((x) => ({ ...x, id: String(x.id), part2_protected: !!x.part2_protected })))
        .catch((e) => { if (e.code === '42P01' || e.code === '42703') return []; throw e; });
    }
    res.json(out);
  } catch (e) { fail(res, e, 'load the patient\'s entries'); }
});

router.put('/entries/:table/:id', only(CLINICIANS, 'Only clinicians and admins mark records as Part 2.'), async (req, res) => {
  try {
    const t = req.params.table;
    if (!P2.ENTRY_TABLES.includes(t)) return res.status(400).json({ error: 'Unknown kind of record' });
    const on = req.body && req.body.protected === true;
    const { rows: [r] } = await req.db.query(`UPDATE ${t} SET part2_protected = $2 WHERE id::text = $1::text RETURNING id, patient_id, part2_protected`, [req.params.id, on]);
    if (!r) return res.status(404).json({ error: 'Record not found' });
    await audit(req, r.patient_id, 'update', `${on ? 'Marked' : 'Unmarked'} a ${t.replace(/_/g, ' ').replace(/s$/, '')} as 42 CFR Part 2`);
    res.json({ id: String(r.id), table: t, protected: r.part2_protected });
  } catch (e) { fail(res, e, 'update Part 2 protection'); }
});

router.post('/patients/:patientId/consents', async (req, res) => {
  const b = req.body || {};
  const type = b.consent_type === 'specific' ? 'specific' : 'tpo';
  const recipient = String(b.recipient || (type === 'tpo' ? 'My treating providers, health plans and their business associates' : '')).trim();
  const purpose = String(b.purpose || (type === 'tpo' ? 'Treatment, payment and health care operations' : '')).trim();
  const scope = String(b.information_scope || '').trim();
  const signer = String(b.signed_by_name || '').trim();
  // 42 CFR 2.31: recipient, purpose, what may be disclosed, the patient's name/signature, date, and expiry.
  const missing = [];
  if (!recipient) missing.push('who may receive the records');
  if (!purpose) missing.push('the purpose');
  if (!scope) missing.push('what information may be disclosed');
  if (!signer) missing.push('who signed');
  if (!b.expires_on && !String(b.expiry_event || '').trim()) missing.push('an expiry date or event (e.g. "end of treatment")');
  if (missing.length) return res.status(400).json({ error: `A Part 2 consent needs ${missing.join(', ')}.` });
  if (b.expires_on && !/^\d{4}-\d{2}-\d{2}$/.test(String(b.expires_on))) return res.status(400).json({ error: 'Expiry date must be YYYY-MM-DD.' });
  try {
    if (!(await exists(req.db, req.params.patientId))) return res.status(404).json({ error: 'Patient not found' });
    const { rows: [c] } = await req.db.query(
      `INSERT INTO part2_consents (patient_id, consent_type, recipient, purpose, information_scope, expires_on, expiry_event,
                                   signed_by_name, signed_at, signature_method, recorded_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, COALESCE($9::timestamptz, now()), $10, $11) RETURNING *`,
      [req.params.patientId, type, recipient, purpose, scope, b.expires_on || null, String(b.expiry_event || '').trim() || null, signer,
        b.signed_at || null, ['paper', 'electronic', 'portal'].includes(b.signature_method) ? b.signature_method : 'paper', req.user.id]);
    await audit(req, req.params.patientId, 'create', `Part 2 consent recorded (${type}) for ${recipient}`);
    res.status(201).json({ ...c, active: P2.isActive(c) });
  } catch (e) { fail(res, e, 'record the consent'); }
});

router.post('/consents/:id/revoke', async (req, res) => {
  try {
    const { rows: [c] } = await req.db.query(
      `UPDATE part2_consents SET revoked_at = now(), revoked_by = $2, revocation_note = $3 WHERE id::text = $1::text AND revoked_at IS NULL RETURNING *`,
      [req.params.id, req.user.id, String((req.body && req.body.note) || '').slice(0, 1000) || null]);
    if (!c) return res.status(404).json({ error: 'Consent not found or already revoked' });
    await audit(req, c.patient_id, 'update', `Part 2 consent revoked (${c.consent_type}, ${c.recipient})`);
    res.json({ ...c, active: false });
  } catch (e) { fail(res, e, 'revoke the consent'); }
});

router.post('/patients/:patientId/disclosures', async (req, res) => {
  const b = req.body || {};
  if (!String(b.recipient || '').trim() || !String(b.description || '').trim()) return res.status(400).json({ error: 'Say who received what.' });
  try {
    if (!(await exists(req.db, req.params.patientId))) return res.status(404).json({ error: 'Patient not found' });
    const out = await P2.authorizeDisclosure(req, { patientId: req.params.patientId, purpose: b.purpose, recipient: b.recipient, description: b.description });
    if (!out.protected) return res.status(400).json({ error: 'This patient is not marked as Part 2; nothing to log.' });
    res.status(201).json(out);
  } catch (e) { fail(res, e, 'log the disclosure'); }
});

module.exports = router;
