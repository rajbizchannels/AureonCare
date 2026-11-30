const express = require('express');
const { authenticate } = require('../middleware/auth');
const { requireModuleAccess } = require('../middleware/modulePermissions');
const V = require('../services/vitals');

/**
 * /api/vitals — vitals and body measures, stored metric, with trends.
 *   GET    /metrics                          the metrics, labels and units
 *   GET    /patients/:patientId              measurements, newest first (?limit=)
 *   POST   /patients/:patientId              { measured_at, systolic, diastolic, heart_rate, respiratory_rate, temperature,
 *                                              spo2, weight, height, waist, hip, body_fat_pct, glucose, pain_score, notes,
 *                                              units: { weight: kg|lb, height|waist|hip: cm|in, temperature: C|F, glucose: mmol/L|mg/dL } }
 *   GET    /patients/:patientId/trends       ?metrics=weight_kg,bmi,systolic&from=ISO&to=ISO
 *   DELETE /:id                              void (entered in error)
 */
const router = express.Router();
router.use(authenticate);
router.use(requireModuleAccess('patients', 'health_metrics'));
router.use(require('../middleware/planEnforcement').enforceActiveBilling);

const fail = (res, e, what) => (e.statusCode ? res.status(e.statusCode).json({ error: e.message }) : (console.error(`[vitals] ${what}:`, e.message), res.status(500).json({ error: `Failed to ${what}` })));
const patientExists = async (db, id) => (await db.query('SELECT 1 FROM patients WHERE id::text = $1::text', [id])).rowCount > 0;

router.get('/metrics', (req, res) => res.json(V.METRICS));

router.get('/patients/:patientId', async (req, res) => {
  try {
    if (!(await patientExists(req.db, req.params.patientId))) return res.status(404).json({ error: 'Patient not found' });
    const { rows } = await req.db.query('SELECT * FROM vitals WHERE patient_id::text = $1::text AND voided_at IS NULL ORDER BY measured_at', [req.params.patientId]);
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 200, 1), 1000);
    res.json(V.derive(rows).reverse().slice(0, limit));
  } catch (e) { fail(res, e, 'load vitals'); }
});

router.post('/patients/:patientId', async (req, res) => {
  try {
    if (!(await patientExists(req.db, req.params.patientId))) return res.status(404).json({ error: 'Patient not found' });
    res.status(201).json(await V.record(req.db, req.params.patientId, req.body || {}, req.user.id));
  } catch (e) {
    if (e.code === '23514') return res.status(400).json({ error: 'A value is outside the plausible range — check the units.' });
    fail(res, e, 'record vitals');
  }
});

router.get('/patients/:patientId/trends', async (req, res) => {
  try {
    if (!(await patientExists(req.db, req.params.patientId))) return res.status(404).json({ error: 'Patient not found' });
    const metrics = String(req.query.metrics || '').split(',').map((s) => s.trim()).filter(Boolean);
    for (const k of ['from', 'to']) if (req.query[k] && Number.isNaN(new Date(req.query[k]).getTime())) return res.status(400).json({ error: `${k} is not a valid date.` });
    res.json(await V.trends(req.db, req.params.patientId, { metrics, from: req.query.from, to: req.query.to }));
  } catch (e) { fail(res, e, 'load trends'); }
});

router.delete('/:id', async (req, res) => {
  try {
    const { rowCount } = await req.db.query('UPDATE vitals SET voided_at = now() WHERE id::text = $1 AND voided_at IS NULL', [req.params.id]);
    if (!rowCount) return res.status(404).json({ error: 'Measurement not found' });
    res.json({ success: true });
  } catch (e) { fail(res, e, 'remove the measurement'); }
});

module.exports = router;
