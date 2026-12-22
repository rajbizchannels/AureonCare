const express = require('express');
const { authenticate } = require('../middleware/auth');
const { requireModuleAccess } = require('../middleware/modulePermissions');
const OM = require('../services/outcomeMeasures');

/**
 * /api/outcome-measures — scored PHQ-9 / GAD-7 from the patient's submitted forms.
 *   GET  /measures                      definitions and bands
 *   GET  /patients/:patientId           per measure: scores over time, latest, change, response, remission, risk flag
 *   POST /score                         { answers, measure } → a score, without saving (the form preview)
 * Submissions are scored when the form is submitted and again when this is read, so older
 * submissions and edits are picked up.
 */
const router = express.Router();
router.use(authenticate);
router.use(requireModuleAccess('clinical', 'outcome_measures'));
// Specialty-specific: on only when the practice’s specialties include it (services/clinicalFeatures.js).
router.use(require('../services/clinicalFeatures').requireFeature('outcomeMeasures', 'Outcome measures are switched on by the practice’s specialties (Practice Setup).'));

router.get('/measures', (req, res) => res.json(Object.fromEntries(Object.entries(OM.MEASURES).map(([k, m]) => [k, { label: m.label, max: m.max, items: m.items, slugs: m.slugs, bands: m.bands.map(([from, to, name]) => ({ from, to, name })) }]))));

router.get('/patients/:patientId', async (req, res) => {
  try {
    if (!(await req.db.query('SELECT 1 FROM patients WHERE id::text = $1::text', [req.params.patientId])).rowCount) return res.status(404).json({ error: 'Patient not found' });
    res.json(await OM.history(req.db, req.params.patientId));
  } catch (e) { console.error('[outcome-measures]', e.message); res.status(500).json({ error: 'Failed to load outcome measures' }); }
});

router.post('/score', (req, res) => {
  const { measure, answers } = req.body || {};
  if (!OM.MEASURES[measure]) return res.status(400).json({ error: 'measure is PHQ-9 or GAD-7' });
  res.json(OM.score(measure, answers || {}));
});

module.exports = router;
