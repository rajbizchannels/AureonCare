const express = require('express');
const { authenticate } = require('../middleware/auth');
const { requireModuleAccess, requireModulePermission } = require('../middleware/modulePermissions');
const { requireFeature } = require('../services/clinicalFeatures');
const H = require('../services/homeopathy');
const R = require('../services/repertory');

/**
 * /api/homeopathy — remedy library, remedies given and the repertory (Homeopathy specialty).
 *   GET    /library                       kingdoms, potency scales, response options, the note on keynotes
 *   GET    /remedies?q=&kingdom=          built-in and practice remedies, best match first
 *   GET    /remedies/:abbr                one remedy
 *   POST   /remedies                      { abbr, name, common, kingdom, keynotes } add a practice remedy
 *   DELETE /remedies/:id                  archive a practice remedy
 *   GET    /patients/:patientId           remedies given to the patient (?all=1 includes voided)
 *   POST   /patients/:patientId           { remedy_abbr, potency, dose, frequency, duration, instructions, given_on }
 *   PUT    /prescriptions/:id             change dose details, or record the response at follow-up
 *   DELETE /prescriptions/:id             void, with an optional { reason }
 * Repertory:
 *   GET    /repertory                     the repertories (Publicum, Kent German, starter) with their chapters
 *   GET    /repertory/rubrics?q=&chapter=&remedy=&repertory=   rubric search
 *   POST   /repertory/rubrics             { chapter, rubric, remedies: [{abbr, grade}] } add a practice rubric
 *   DELETE /repertory/rubrics/:id         archive a practice rubric (id "p:<uuid>")
 *   POST   /repertory/analyse             { rubrics: [{id, weight, eliminate}], method } ranked remedies
 *   GET    /patients/:patientId/repertorisations
 *   POST   /patients/:patientId/repertorisations   { rubrics, method, notes } save one
 *   DELETE /repertorisations/:id
 */
const router = express.Router();
router.use(authenticate);
// Analysing rubrics changes nothing, so POST /repertory/analyse needs view rights only.
const viewOnly = requireModulePermission('clinical', 'homeopathy', 'view');
const byMethod = requireModuleAccess('clinical', 'homeopathy');
router.use((req, res, next) => (req.method === 'POST' && req.path === '/repertory/analyse' ? viewOnly : byMethod)(req, res, next));
router.use(requireFeature('homeopathy', 'The remedy library and repertory are for homeopathy practices (Practice Setup → Homeopathy).'));
router.use(require('../middleware/planEnforcement').enforceActiveBilling);

const fail = (res, e, what) => (e.statusCode ? res.status(e.statusCode).json({ error: e.message })
  : e.code === '42P01' ? res.status(503).json({ error: 'The remedy library is not set up on this server yet (database migration 140 or 142).' })
    : e.code === '22P02' ? res.status(400).json({ error: 'Invalid id.' })
      : (console.error(`[homeopathy] ${what}:`, e.message), res.status(500).json({ error: `Failed to ${what}` })));

router.get('/library', (req, res) => res.json({
  version: H.LIB.version, note: H.LIB.note, kingdoms: H.LIB.kingdoms, scales: H.LIB.scales, responses: H.RESPONSES,
}));

router.get('/remedies', async (req, res) => {
  try { res.json(await H.remedies(req.db, { q: req.query.q, kingdom: req.query.kingdom })); } catch (e) { fail(res, e, 'load remedies'); }
});

router.get('/remedies/:abbr', async (req, res) => {
  try {
    const r = await H.findRemedy(req.db, req.params.abbr);
    return r ? res.json(r) : res.status(404).json({ error: 'Remedy not found.' });
  } catch (e) { return fail(res, e, 'load the remedy'); }
});

router.post('/remedies', async (req, res) => {
  try { res.status(201).json(await H.addRemedy(req.db, req.body || {}, req.user.id)); } catch (e) { fail(res, e, 'add the remedy'); }
});

router.delete('/remedies/:id', async (req, res) => {
  try { await H.archiveRemedy(req.db, req.params.id); res.json({ ok: true }); } catch (e) { fail(res, e, 'remove the remedy'); }
});

router.get('/patients/:patientId', async (req, res) => {
  try { res.json(await H.forPatient(req.db, req.params.patientId, { includeVoided: req.query.all === '1' })); } catch (e) { fail(res, e, 'load remedies given'); }
});

router.post('/patients/:patientId', async (req, res) => {
  try { res.status(201).json(await H.prescribe(req.db, req.params.patientId, req.body || {}, req.user.id)); } catch (e) { fail(res, e, 'record the remedy'); }
});

router.put('/prescriptions/:id', async (req, res) => {
  try { res.json(await H.update(req.db, req.params.id, req.body || {})); } catch (e) { fail(res, e, 'update the entry'); }
});

router.delete('/prescriptions/:id', async (req, res) => {
  try { await H.voidEntry(req.db, req.params.id, req.user.id, (req.body || {}).reason); res.json({ ok: true }); } catch (e) { fail(res, e, 'void the entry'); }
});

router.get('/repertory', (req, res) => {
  try {
    const repertories = R.catalogue();
    const def = repertories.find((r) => r.key === R.DEFAULT_REPERTORY);
    // name/note/chapters/size describe the default repertory, for screens that show only one.
    res.json({ default: R.DEFAULT_REPERTORY, repertories, name: def.name, note: def.description, chapters: def.chapters, size: def.size });
  } catch (e) { fail(res, e, 'load the repertory'); }
});

router.get('/repertory/rubrics', async (req, res) => {
  try { res.json(await R.search(req.db, { q: req.query.q, chapter: req.query.chapter, remedy: req.query.remedy, limit: req.query.limit, repertory: req.query.repertory || R.DEFAULT_REPERTORY })); } catch (e) { fail(res, e, 'search rubrics'); }
});

router.post('/repertory/rubrics', async (req, res) => {
  try { res.status(201).json(await R.addRubric(req.db, req.body || {}, req.user.id)); } catch (e) { fail(res, e, 'add the rubric'); }
});

router.delete('/repertory/rubrics/:id', async (req, res) => {
  try { await R.archiveRubric(req.db, req.params.id); res.json({ ok: true }); } catch (e) { fail(res, e, 'remove the rubric'); }
});

router.post('/repertory/analyse', async (req, res) => {
  try { res.json(await R.repertorise(req.db, (req.body || {}).rubrics, (req.body || {}).method)); } catch (e) { fail(res, e, 'repertorise'); }
});

router.get('/patients/:patientId/repertorisations', async (req, res) => {
  try { res.json(await R.forPatient(req.db, req.params.patientId)); } catch (e) { fail(res, e, 'load repertorisations'); }
});

router.post('/patients/:patientId/repertorisations', async (req, res) => {
  try { res.status(201).json(await R.save(req.db, req.params.patientId, req.body || {}, req.user.id)); } catch (e) { fail(res, e, 'save the repertorisation'); }
});

router.delete('/repertorisations/:id', async (req, res) => {
  try { await R.voidOne(req.db, req.params.id); res.json({ ok: true }); } catch (e) { fail(res, e, 'remove the repertorisation'); }
});

module.exports = router;
