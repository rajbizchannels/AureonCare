const express = require('express');
const { authenticate } = require('../middleware/auth');
const { requireModuleAccess } = require('../middleware/modulePermissions');
const C = require('../services/clinicalCharts');

/**
 * /api/dental-chart — tooth chart per patient (FDI numbering, Universal shown alongside):
 * conditions, existing work, planned and completed treatment with CDT codes.
 *   GET    /meta                         teeth, surfaces, conditions
 *   GET    /codes?q=                     CDT codes (public.medical_codes, code_type CDT)
 *   GET    /patients/:patientId          entries + current state per tooth
 *   POST   /patients/:patientId          { tooth, surfaces[], entry_type, condition, cdt_code, description, fee, performed_on, notes, appointment_id }
 *   PUT    /entries/:id                  same fields (e.g. planned → completed)
 *   DELETE /entries/:id                  void (kept for the record)
 *   POST   /patients/:patientId/invoice  { entry_ids[] } completed procedures → a draft invoice
 */
const router = express.Router();
router.use(authenticate);
router.use(requireModuleAccess('clinical', 'dental_chart'));
// Specialty-specific: on only when the practice's specialties include it (services/clinicalFeatures.js).
router.use(require('../services/clinicalFeatures').requireFeature('dentalChart', 'The dental chart is for dental practices (Practice Setup → dentistry).'));
router.use(require('../middleware/planEnforcement').enforceActiveBilling);

const patientExists = async (db, id) => (await db.query('SELECT 1 FROM patients WHERE id::text = $1::text', [id])).rowCount > 0;
const shape = (r) => ({ ...r, universal: C.universalNumber(r.tooth) });

async function cdtDescription(db, code) {
  if (!code) return null;
  const { rows: [c] } = await db.query("SELECT code, description FROM public.medical_codes WHERE code = $1 AND code_type = 'CDT' AND is_active", [String(code).toUpperCase()]);
  return c || false;
}

router.get('/meta', (req, res) => {
  res.json({
    permanent: C.PERMANENT.map((t) => ({ fdi: t, universal: C.universalNumber(t) })),
    primary: C.PRIMARY.map((t) => ({ fdi: t, universal: C.universalNumber(t) })),
    surfaces: C.SURFACES, conditions: C.DENTAL_CONDITIONS,
  });
});

router.get('/codes', async (req, res) => {
  try {
    const q = String(req.query.q || '').trim();
    const { rows } = await req.db.query(
      `SELECT code, description, category, section, payer_rules FROM public.medical_codes WHERE code_type = 'CDT' AND is_active
          AND ($1 = '' OR code ILIKE $1 || '%' OR description ILIKE '%' || $1 || '%') ORDER BY code LIMIT 50`, [q]);
    res.json(rows);
  } catch (e) { console.error('[dental] codes:', e.message); res.status(500).json({ error: 'Failed to load CDT codes' }); }
});

router.get('/patients/:patientId', async (req, res) => {
  try {
    if (!(await patientExists(req.db, req.params.patientId))) return res.status(404).json({ error: 'Patient not found' });
    const { rows } = await req.db.query(
      `SELECT e.*, CONCAT(u.first_name, ' ', u.last_name) AS provider_name FROM dental_chart_entries e
         LEFT JOIN users u ON u.id = e.provider_id
        WHERE e.patient_id::text = $1::text AND e.voided_at IS NULL ORDER BY e.tooth, e.created_at`, [req.params.patientId]);
    const entries = rows.map(shape);
    // Current state per tooth: the latest condition/existing/completed entry; planned work listed separately.
    const teeth = {};
    for (const e of entries) {
      const t = teeth[e.tooth] || (teeth[e.tooth] = { tooth: e.tooth, universal: e.universal, state: null, planned: [], history: [] });
      t.history.push(e.id);
      if (e.entry_type === 'planned') t.planned.push(e);
      else t.state = { condition: e.condition, entryType: e.entry_type, surfaces: e.surfaces, cdtCode: e.cdt_code, at: e.performed_on || e.created_at };
    }
    res.json({ entries, teeth: Object.values(teeth), treatmentPlan: entries.filter((e) => e.entry_type === 'planned') });
  } catch (e) { console.error('[dental] chart:', e.message); res.status(500).json({ error: 'Failed to load the dental chart' }); }
});

router.post('/patients/:patientId', async (req, res) => {
  try {
    const b = req.body || {};
    const bad = C.validateDental(b);
    if (bad) return res.status(400).json({ error: bad });
    if (!(await patientExists(req.db, req.params.patientId))) return res.status(404).json({ error: 'Patient not found' });
    const code = await cdtDescription(req.db, b.cdt_code);
    if (code === false) return res.status(400).json({ error: `Unknown CDT code ${b.cdt_code}.` });
    const type = b.entry_type || b.entryType;
    const { rows: [row] } = await req.db.query(
      `INSERT INTO dental_chart_entries (patient_id, tooth, surfaces, entry_type, condition, cdt_code, description, fee, provider_id,
              appointment_id, performed_on, notes, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) RETURNING *`,
      [req.params.patientId, String(b.tooth), [...new Set((b.surfaces || []).map((s) => String(s).toUpperCase()))], type, b.condition || null,
        code ? code.code : null, b.description || (code ? code.description : null), b.fee === '' || b.fee == null ? null : Number(b.fee),
        b.provider_id || req.user.id, b.appointment_id || null,
        type === 'completed' ? (b.performed_on || new Date().toISOString().slice(0, 10)) : (b.performed_on || null), b.notes || null, req.user.id]);
    res.status(201).json(shape(row));
  } catch (e) { console.error('[dental] add:', e.message); res.status(500).json({ error: 'Failed to save the chart entry' }); }
});

router.put('/entries/:id', async (req, res) => {
  try {
    const { rows: [cur] } = await req.db.query('SELECT * FROM dental_chart_entries WHERE id::text = $1 AND voided_at IS NULL', [req.params.id]);
    if (!cur) return res.status(404).json({ error: 'Entry not found' });
    const b = { ...cur, entry_type: cur.entry_type, ...(req.body || {}) };
    const bad = C.validateDental(b);
    if (bad) return res.status(400).json({ error: bad });
    const code = req.body && 'cdt_code' in req.body ? await cdtDescription(req.db, b.cdt_code) : { code: cur.cdt_code, description: null };
    if (code === false) return res.status(400).json({ error: `Unknown CDT code ${b.cdt_code}.` });
    const type = b.entry_type;
    const { rows: [row] } = await req.db.query(
      `UPDATE dental_chart_entries SET tooth = $2, surfaces = $3, entry_type = $4, condition = $5, cdt_code = $6, description = $7, fee = $8,
              performed_on = $9, notes = $10, updated_at = now() WHERE id = $1 RETURNING *`,
      [cur.id, String(b.tooth), [...new Set((b.surfaces || []).map((s) => String(s).toUpperCase()))], type, b.condition || null,
        code ? code.code : null, b.description || (code && code.description) || null, b.fee === '' || b.fee == null ? null : Number(b.fee),
        type === 'completed' ? (b.performed_on || cur.performed_on || new Date().toISOString().slice(0, 10)) : (b.performed_on || null), b.notes || null]);
    res.json(shape(row));
  } catch (e) { console.error('[dental] update:', e.message); res.status(500).json({ error: 'Failed to update the chart entry' }); }
});

router.delete('/entries/:id', async (req, res) => {
  try {
    const { rowCount } = await req.db.query('UPDATE dental_chart_entries SET voided_at = now(), voided_by = $2 WHERE id::text = $1 AND voided_at IS NULL', [req.params.id, req.user.id]);
    if (!rowCount) return res.status(404).json({ error: 'Entry not found' });
    res.json({ success: true });
  } catch (e) { console.error('[dental] void:', e.message); res.status(500).json({ error: 'Failed to remove the chart entry' }); }
});

// Completed procedures → a draft invoice (one line per procedure, the CDT code on the line).
router.post('/patients/:patientId/invoice', async (req, res) => {
  const ids = Array.isArray(req.body && req.body.entry_ids) ? req.body.entry_ids.map(String) : [];
  if (!ids.length) return res.status(400).json({ error: 'Choose the completed procedures to invoice.' });
  const schema = req.tenant && req.tenant.schemaName;
  if (!schema || !/^[a-z_][a-z0-9_]*$/.test(schema)) return res.status(400).json({ error: 'No practice selected.' });
  const client = await req.app.locals.pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`SET LOCAL search_path TO ${schema}, public, control`);
    const { rows } = await client.query(
      `SELECT * FROM dental_chart_entries WHERE patient_id::text = $1 AND id::text = ANY($2::text[]) AND voided_at IS NULL AND entry_type = 'completed'
        ORDER BY performed_on, tooth`, [req.params.patientId, ids]);
    if (rows.length !== ids.length) { await client.query('ROLLBACK'); return res.status(400).json({ error: 'Only completed procedures of this patient can be invoiced.' }); }
    const total = rows.reduce((n, r) => n + Number(r.fee || 0), 0);
    const number = (await client.query('SELECT generate_invoice_number() AS n')).rows[0].n;
    const { rows: [inv] } = await client.query(
      `INSERT INTO billing_invoices (invoice_number, patient_id, provider_id, status, issue_date, subtotal, discount_amount, tax_amount, total_amount, amount_paid, balance_due, notes)
       VALUES ($1, $2, $3, 'draft', CURRENT_DATE, $4, 0, 0, $4, 0, $4, 'Dental treatment') RETURNING *`,
      [number, req.params.patientId, rows[0].provider_id || req.user.id, total]);
    let i = 0;
    for (const r of rows) {
      await client.query(
        `INSERT INTO billing_invoice_items (invoice_id, description, quantity, unit_price, discount_percent, total, cpt_code, sort_order)
         VALUES ($1, $2, 1, $3, 0, $3, $4, $5)`,
        [inv.id, `${r.description || r.cdt_code || 'Dental procedure'} — tooth ${r.tooth}${r.surfaces.length ? ` (${r.surfaces.join('')})` : ''}`,
          Number(r.fee || 0), r.cdt_code, i]);
      i += 1;
    }
    await client.query('COMMIT');
    res.status(201).json({ invoiceId: inv.id, invoiceNumber: inv.invoice_number, total });
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('[dental] invoice:', e.message);
    res.status(500).json({ error: 'Failed to create the invoice' });
  } finally { client.release(); }
});

// Dental claim (837D, X12 5010) from completed procedures: saved as a claim, file returned for
// download or upload to the clearinghouse. Missing practice/patient/payer details → 422 with a list.
router.post('/patients/:patientId/claim-837d', require('../middleware/modulePermissions').requireModuleAccess('rcm', 'claims'), async (req, res) => {
  const ids = Array.isArray(req.body && req.body.entry_ids) ? req.body.entry_ids.map(String) : [];
  if (!ids.length) return res.status(400).json({ error: 'Choose the completed procedures to claim.' });
  try {
    const out = await require('../services/dentalClaims').createDentalClaim(req, { patientId: req.params.patientId, entryIds: ids });
    if (out.missing) return res.status(422).json({ error: `Before this claim can be sent, fill in: ${out.missing.join('; ')}.`, missing: out.missing });
    res.status(201).json({ claimId: out.claimId, claimNumber: out.claimNumber, total: out.total, fileName: out.fileName, ediContent: out.content });
  } catch (e) {
    if (require('../services/part2').respondPart2(res, e)) return;
    if (e.status) return res.status(e.status).json({ error: e.message });
    console.error('[dental] 837D:', e.message);
    res.status(500).json({ error: 'Failed to build the dental claim' });
  }
});

// ── Gum (periodontal) charting (services/perioChart.js) ─────────────────────────────────────────
//   GET    /patients/:patientId/perio     examinations, newest first, with summary and change
//   POST   /patients/:patientId/perio     { exam_date, teeth: { "16": { pd[6], rec[6], bop[6], plaque[6], supp[6], mobility, furcation, missing } }, notes }
//   GET    /perio/:id                     one examination with summary and the previous one for comparison
//   PUT    /perio/:id   DELETE /perio/:id (void)
const Perio = require('../services/perioChart');
const perioOn = require('../services/clinicalFeatures').requireFeature('dentalChart', 'Gum charting is for dental practices.');
const perioFail = (res, e, what) => (e.statusCode ? res.status(e.statusCode).json({ error: e.message })
  : e.code === '42P01' ? res.status(503).json({ error: 'Gum charting is not set up on this server yet (database migration 117).' })
    : (console.error(`[perio] ${what}:`, e.message), res.status(500).json({ error: `Failed to ${what}` })));
router.get('/patients/:patientId/perio', perioOn, async (req, res) => {
  try {
    if (!(await patientExists(req.db, req.params.patientId))) return res.status(404).json({ error: 'Patient not found' });
    res.json(await Perio.list(req.db, req.params.patientId));
  } catch (e) { perioFail(res, e, 'load gum charts'); }
});
router.post('/patients/:patientId/perio', perioOn, async (req, res) => {
  try {
    if (!(await patientExists(req.db, req.params.patientId))) return res.status(404).json({ error: 'Patient not found' });
    res.status(201).json(await Perio.create(req.db, req.params.patientId, req.body || {}, req.user.id));
  } catch (e) { perioFail(res, e, 'save the gum chart'); }
});
router.get('/perio/:id', perioOn, async (req, res) => {
  try { res.json(await Perio.get(req.db, req.params.id)); } catch (e) { perioFail(res, e, 'load the gum chart'); }
});
router.put('/perio/:id', perioOn, async (req, res) => {
  try { res.json(await Perio.update(req.db, req.params.id, req.body || {})); } catch (e) { perioFail(res, e, 'save the gum chart'); }
});
router.delete('/perio/:id', perioOn, async (req, res) => {
  try { res.json(await Perio.voidExam(req.db, req.params.id)); } catch (e) { perioFail(res, e, 'remove the gum chart'); }
});

module.exports = router;
