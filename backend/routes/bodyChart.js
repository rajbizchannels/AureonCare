const express = require('express');
const { authenticate } = require('../middleware/auth');
const { requireModuleAccess } = require('../middleware/modulePermissions');
const C = require('../services/clinicalCharts');

/**
 * /api/body-chart — findings placed on a front/back body map (dermatology lesions and moles,
 * chiropractic subluxations and restrictions, pain, trigger points, acupuncture points ...).
 *   GET    /meta                     regions per view, finding types
 *   GET    /patients/:patientId      findings (?status=active|resolved|all, ?region=)
 *   POST   /patients/:patientId      { body_view, region, x, y, finding_type, label, size_mm, severity, observed_on, notes, appointment_id }
 *   PUT    /findings/:id             same fields (a new observation of the same finding)
 *   POST   /findings/:id/resolve     { resolved_on }
 *   DELETE /findings/:id             void
 */
const router = express.Router();
router.use(authenticate);
router.use(requireModuleAccess('clinical', 'body_chart'));
router.use(require('../middleware/planEnforcement').enforceActiveBilling);

const label = (r) => ({ ...r, region_label: (C.REGIONS[r.body_view] || {})[r.region] || r.region, finding_label: C.FINDING_TYPES[r.finding_type] || r.finding_type });
const nn = (v) => (v === '' || v == null ? null : Number(v));

router.get('/meta', (req, res) => res.json({ regions: C.REGIONS, findingTypes: C.FINDING_TYPES }));

router.get('/patients/:patientId', async (req, res) => {
  try {
    const status = ['active', 'resolved'].includes(req.query.status) ? req.query.status : null;
    const { rows } = await req.db.query(
      `SELECT f.*, CONCAT(u.first_name, ' ', u.last_name) AS provider_name FROM body_chart_findings f LEFT JOIN users u ON u.id = f.provider_id
        WHERE f.patient_id::text = $1::text AND f.voided_at IS NULL AND ($2::text IS NULL OR f.status = $2) AND ($3::text IS NULL OR f.region = $3)
        ORDER BY f.observed_on DESC, f.created_at DESC`, [req.params.patientId, status, req.query.region || null]);
    const findings = rows.map(label);
    const byRegion = {};
    for (const f of findings) (byRegion[`${f.body_view}:${f.region}`] = byRegion[`${f.body_view}:${f.region}`] || { view: f.body_view, region: f.region, label: f.region_label, active: 0, resolved: 0 })[f.status] += 1;
    res.json({ findings, regions: Object.values(byRegion) });
  } catch (e) { console.error('[body-chart] list:', e.message); res.status(500).json({ error: 'Failed to load the body chart' }); }
});

router.post('/patients/:patientId', async (req, res) => {
  try {
    const b = req.body || {};
    const bad = C.validateBody(b);
    if (bad) return res.status(400).json({ error: bad });
    if (!(await req.db.query('SELECT 1 FROM patients WHERE id::text = $1::text', [req.params.patientId])).rowCount) return res.status(404).json({ error: 'Patient not found' });
    const { rows: [row] } = await req.db.query(
      `INSERT INTO body_chart_findings (patient_id, body_view, region, x, y, finding_type, label, size_mm, severity, observed_on, notes, provider_id, appointment_id, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, COALESCE($10::date, CURRENT_DATE), $11, $12, $13, $12) RETURNING *`,
      [req.params.patientId, b.body_view || b.bodyView, b.region, nn(b.x), nn(b.y), b.finding_type || b.findingType, b.label || null,
        nn(b.size_mm), nn(b.severity), b.observed_on || null, b.notes || null, req.user.id, b.appointment_id || null]);
    res.status(201).json(label(row));
  } catch (e) { console.error('[body-chart] add:', e.message); res.status(500).json({ error: 'Failed to save the finding' }); }
});

router.put('/findings/:id', async (req, res) => {
  try {
    const { rows: [cur] } = await req.db.query('SELECT * FROM body_chart_findings WHERE id::text = $1 AND voided_at IS NULL', [req.params.id]);
    if (!cur) return res.status(404).json({ error: 'Finding not found' });
    const b = { ...cur, ...(req.body || {}) };
    const bad = C.validateBody(b);
    if (bad) return res.status(400).json({ error: bad });
    const { rows: [row] } = await req.db.query(
      `UPDATE body_chart_findings SET body_view = $2, region = $3, x = $4, y = $5, finding_type = $6, label = $7, size_mm = $8, severity = $9,
              observed_on = COALESCE($10::date, observed_on), notes = $11, updated_at = now() WHERE id = $1 RETURNING *`,
      [cur.id, b.body_view, b.region, nn(b.x), nn(b.y), b.finding_type, b.label || null, nn(b.size_mm), nn(b.severity), req.body && req.body.observed_on || null, b.notes || null]);
    res.json(label(row));
  } catch (e) { console.error('[body-chart] update:', e.message); res.status(500).json({ error: 'Failed to update the finding' }); }
});

router.post('/findings/:id/resolve', async (req, res) => {
  try {
    const { rows: [row] } = await req.db.query(
      `UPDATE body_chart_findings SET status = 'resolved', resolved_on = COALESCE($2::date, CURRENT_DATE), updated_at = now()
        WHERE id::text = $1 AND voided_at IS NULL RETURNING *`, [req.params.id, (req.body && req.body.resolved_on) || null]);
    if (!row) return res.status(404).json({ error: 'Finding not found' });
    res.json(label(row));
  } catch (e) { console.error('[body-chart] resolve:', e.message); res.status(500).json({ error: 'Failed to resolve the finding' }); }
});

router.delete('/findings/:id', async (req, res) => {
  try {
    const { rowCount } = await req.db.query('UPDATE body_chart_findings SET voided_at = now() WHERE id::text = $1 AND voided_at IS NULL', [req.params.id]);
    if (!rowCount) return res.status(404).json({ error: 'Finding not found' });
    res.json({ success: true });
  } catch (e) { console.error('[body-chart] void:', e.message); res.status(500).json({ error: 'Failed to remove the finding' }); }
});

module.exports = router;
