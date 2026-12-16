const express = require('express');
const { authenticate } = require('../middleware/auth');
const { requireModuleAccess } = require('../middleware/modulePermissions');
const { requireFeature } = require('../services/clinicalFeatures');
const { auditPhiRead } = require('../middleware/phiAccessLog');
const { ImageRejected } = require('../utils/imageSanitize');
const D = require('../services/foodDiary');

/**
 * /api/food-diary — the patient's food diary, seen from the chart (patients log it in the portal).
 *   GET    /patients/:patientId?from=&to=            entries, day totals, average, the active plan's targets, reviews
 *   POST   /patients/:patientId                      an entry recorded by staff { entry_date, meal, food_source, food_id, quantity_g | servings, name, notes }
 *   DELETE /patients/:patientId/entries/:entryId     void
 *   GET    /patients/:patientId/entries/:entryId/photo   the meal photo (audited read)
 *   POST   /patients/:patientId/reviews              { period_start, period_end, comment, share_with_patient }
 */
const router = express.Router();
router.use(authenticate);
router.use(requireModuleAccess('clinical', 'food_diary'));
router.use(requireFeature('foodDiary', 'The food diary comes with meal plans (Practice Setup → nutrition).'));
router.use(require('../middleware/planEnforcement').enforceActiveBilling);

const fail = (res, e, what) => (e instanceof ImageRejected ? res.status(400).json({ error: e.message })
  : e.statusCode ? res.status(e.statusCode).json({ error: e.message })
    : e.code === '42P01' ? res.status(503).json({ error: 'The food diary is not set up on this server yet (database migration 119).' })
      : e.code === '22P02' ? res.status(400).json({ error: 'Invalid id.' })
        : (console.error(`[food-diary] ${what}:`, e.message), res.status(500).json({ error: `Failed to ${what}` })));

router.get('/patients/:patientId', async (req, res) => {
  try { res.json(await D.list(req.db, req.params.patientId, req.query)); } catch (e) { fail(res, e, 'load the food diary'); }
});
router.post('/patients/:patientId', async (req, res) => {
  try {
    if (!(await req.db.query('SELECT 1 FROM patients WHERE id::text = $1', [req.params.patientId])).rowCount) return res.status(404).json({ error: 'Patient not found' });
    res.status(201).json(await D.addEntry(req.db, req.params.patientId, req.body || {}, { loggedBy: 'staff', userId: req.user.id, actor: req.user }));
  } catch (e) { fail(res, e, 'save the entry'); }
});
router.delete('/patients/:patientId/entries/:entryId', async (req, res) => {
  try { await D.removeEntry(req.db, req.params.patientId, req.params.entryId); res.json({ success: true }); } catch (e) { fail(res, e, 'remove the entry'); }
});
router.get('/patients/:patientId/entries/:entryId/photo', auditPhiRead('food_diary_photo', (req) => req.params.entryId), async (req, res) => {
  try {
    const p = await D.photo(req.db, req.params.patientId, req.params.entryId);
    res.set({ 'Content-Type': p.mime, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Disposition': 'inline' });
    res.send(p.bytes);
  } catch (e) { fail(res, e, 'load the photo'); }
});
router.post('/patients/:patientId/reviews', async (req, res) => {
  try { res.status(201).json(await D.addReview(req.db, req.params.patientId, req.body || {}, req.user.id)); } catch (e) { fail(res, e, 'save the comment'); }
});

module.exports = router;
