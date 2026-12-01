const express = require('express');
const { authenticate } = require('../middleware/auth');
const { requireModuleAccess } = require('../middleware/modulePermissions');
const { requireFeature } = require('../services/clinicalFeatures');
const M = require('../services/medMonitoring');
const { PROTOCOLS } = require('../services/medMonitoringProtocols');

/**
 * /api/med-monitoring — medication monitoring with alerts (psychiatry).
 *   GET    /protocols                    protocols, their checks, schedules and default bands
 *   GET    /alerts                       every patient with an alert (red, amber, overdue, due soon)
 *   GET    /patients/:patientId          the patient's plans, each check's latest result, due date and alerts
 *   POST   /patients/:patientId/plans    { protocol, medication_name, started_on, thresholds, notes }
 *   PUT    /plans/:id                    { status: active|paused|stopped, started_on, thresholds, notes }
 *   POST   /plans/:id/results            { test_code, value | value_text, taken_on, note, lab_order_id }
 *   POST   /results/:id/acknowledge      the prescriber has seen a flagged result
 *   DELETE /results/:id                  void
 */
const router = express.Router();
router.use(authenticate);
router.use(requireModuleAccess('clinical', 'med_monitoring'));
router.use(requireFeature('medicationMonitoring', 'Medication monitoring is for psychiatry practices (Practice Setup → psychiatry).'));
router.use(require('../middleware/planEnforcement').enforceActiveBilling);

const fail = (res, e, what) => (e.statusCode ? res.status(e.statusCode).json({ error: e.message })
  : e.code === '42P01' ? res.status(503).json({ error: 'Medication monitoring is not set up on this server yet (database migration 119).' })
    : e.code === '22P02' ? res.status(400).json({ error: 'Invalid id.' })
      : (console.error(`[med-monitoring] ${what}:`, e.message), res.status(500).json({ error: `Failed to ${what}` })));

router.get('/protocols', (req, res) => res.json(Object.values(PROTOCOLS).map((p) => ({
  code: p.code, label: p.label, summary: p.summary, match: p.match,
  tests: p.tests.map((t) => ({ code: t.code, label: t.label, unit: t.unit, text: !!t.text, optional: !!t.optional, critical: !!t.critical, schedule: t.schedule, bands: t.bands, target: t.target || null, note: t.note || null })),
}))));

router.get('/alerts', async (req, res) => {
  try { res.json(await M.alerts(req.db)); } catch (e) { fail(res, e, 'load monitoring alerts'); }
});

router.get('/patients/:patientId', async (req, res) => {
  try { res.json(await M.forPatient(req.db, req.params.patientId, { includeStopped: req.query.all === '1' })); } catch (e) { fail(res, e, 'load monitoring'); }
});

router.post('/patients/:patientId/plans', async (req, res) => {
  try {
    const plan = await M.startPlan(req.db, req.params.patientId, req.body || {}, req.user.id);
    res.status(201).json((await M.forPatient(req.db, req.params.patientId)).find((p) => String(p.id) === String(plan.id)) || plan);
  } catch (e) { fail(res, e, 'start monitoring'); }
});

router.put('/plans/:id', async (req, res) => {
  try { res.json(await M.updatePlan(req.db, req.params.id, req.body || {})); } catch (e) { fail(res, e, 'update the plan'); }
});

router.post('/plans/:id/results', async (req, res) => {
  try {
    const r = await M.addResult(req.db, req.params.id, req.body || {}, req.user.id);
    const { plan, ...row } = r;
    res.status(201).json(row);
  } catch (e) { fail(res, e, 'save the result'); }
});

router.post('/results/:id/acknowledge', async (req, res) => {
  try { res.json(await M.acknowledge(req.db, req.params.id, req.user.id)); } catch (e) { fail(res, e, 'acknowledge the result'); }
});

router.delete('/results/:id', async (req, res) => {
  try { await M.voidResult(req.db, req.params.id); res.json({ success: true }); } catch (e) { fail(res, e, 'remove the result'); }
});

module.exports = router;
