const express = require('express');
const { authenticate } = require('../middleware/auth');
const { requireModuleAccess } = require('../middleware/modulePermissions');
const { requireFeature } = require('../services/clinicalFeatures');
const H = require('../services/herbalPrescriptions');

/**
 * /api/herbal-prescriptions — herbal formulas sent to an outside herbal pharmacy
 * (services/herbalPrescriptions.js). Complementary-medicine and nutrition practices.
 *   GET    /patients/:patientId            the patient's herbal prescriptions
 *   POST   /patients/:patientId            { formula_name, herbs: [{ name, latin, grams_per_day, notes }], days, preparation,
 *                                            dosage_instructions, cautions, pharmacy_name, pharmacy_email }
 *   GET    /:id   PUT /:id (draft only)   POST /:id/cancel
 *   GET    /:id/pdf                         the locked PDF
 *   POST   /:id/send                        { pharmacy_email? } — emails the PDF to the pharmacy
 */
const router = express.Router();
router.use(authenticate);
router.use(require('../middleware/planEnforcement').enforceActiveBilling);
router.use(requireModuleAccess('clinical', 'prescriptions'));
router.use(requireFeature('herbalPrescriptions', 'Herbal prescriptions are for complementary-medicine and nutrition practices.'));

const fail = (res, e, what) => {
  if (e.statusCode) return res.status(e.statusCode).json({ error: e.message });
  if (e.code === '42P01') return res.status(503).json({ error: 'Herbal prescriptions are not set up on this server yet (database migration 117).' });
  if (e.code === '22P02') return res.status(400).json({ error: 'Invalid id.' });
  console.error(`[herbal-rx] ${what}:`, e.message);
  return res.status(500).json({ error: `Failed to ${what}` });
};
const practiceOf = (req) => (req.tenant && req.tenant.practiceId) || (req.user && req.user.practice_id);

router.get('/patients/:patientId', async (req, res) => {
  try { res.json(await H.list(req.db, req.params.patientId)); } catch (e) { fail(res, e, 'load herbal prescriptions'); }
});
router.post('/patients/:patientId', async (req, res) => {
  try { res.status(201).json(await H.create(req.db, req.params.patientId, req.body || {}, req.user.id)); } catch (e) { fail(res, e, 'save the herbal prescription'); }
});
router.get('/:id/pdf', async (req, res) => {
  try {
    const { buffer } = await H.pdf(req.app.locals.pool, req.db, practiceOf(req), req.params.id);
    res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': 'inline; filename="herbal-prescription.pdf"', 'Cache-Control': 'no-store' });
    res.send(buffer);
  } catch (e) { fail(res, e, 'build the PDF'); }
});
router.post('/:id/send', async (req, res) => {
  try { res.json(await H.send(req.app.locals.pool, req.db, practiceOf(req), req.params.id, req.body || {})); } catch (e) { fail(res, e, 'send the prescription'); }
});
router.post('/:id/cancel', async (req, res) => {
  try { res.json(await H.cancel(req.db, req.params.id)); } catch (e) { fail(res, e, 'cancel the prescription'); }
});
router.get('/:id', async (req, res) => {
  try { res.json(await H.get(req.db, req.params.id)); } catch (e) { fail(res, e, 'load the herbal prescription'); }
});
router.put('/:id', async (req, res) => {
  try { res.json(await H.update(req.db, req.params.id, req.body || {})); } catch (e) { fail(res, e, 'save the herbal prescription'); }
});

module.exports = router;
