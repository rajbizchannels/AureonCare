const express = require('express');
const { authenticate } = require('../middleware/auth');
const { requireModuleAccess } = require('../middleware/modulePermissions');
const { requireFeature } = require('../services/clinicalFeatures');
const H = require('../services/herbal');

/**
 * /api/herbal — herbal formula builder (Complementary medicine specialty).
 *   GET    /library                         forms, the safety note, interaction group labels
 *   GET    /herbs?q=&system=                built-in and practice herbs, best match first
 *   GET    /herbs/:ref                      one herb (built-in key, or "p:<uuid>" for a practice herb)
 *   POST   /herbs                           add a practice herb
 *   DELETE /herbs/:id                       archive a practice herb
 *   GET    /stock-links                     which inventory item each herb is dispensed from
 *   PUT    /stock-links                     { herb_ref, stock_kind: raw|granules|liquid, inventory_item_id|null }
 *   GET    /stock-items                     inventory items counted in g or ml, to link
 *   GET    /templates                       practice formulas and classical formulas
 *   POST   /templates                       { name, form, items: [{herb, amount}], notes }
 *   DELETE /templates/:id                   archive a practice formula
 *   POST   /check                           { items, form, granule_ratio, patientId } safety checks
 *   GET    /patients/:patientId             the patient's formulas (?all=1 includes voided)
 *   POST   /patients/:patientId             { name, form, granule_ratio, days, directions, items, finalise, acknowledge }
 *   PUT    /formulas/:id                    change a draft (or finalise it with { finalise: true })
 *   POST   /formulas/:id/dispense           deduct the herbs from stock
 *   GET    /formulas/:id/label.pdf          dispensing label
 *   POST   /formulas/:id/void               { reason }
 */
const router = express.Router();
router.use(authenticate);
router.use(requireModuleAccess('clinical', 'herbal_formulas'));
router.use(requireFeature('herbalFormulas', 'The herbal formula builder is for complementary medicine practices (Practice Setup → Complementary and Integrative Medicine).'));
router.use(require('../middleware/planEnforcement').enforceActiveBilling);

const fail = (res, e, what) => (e.statusCode ? res.status(e.statusCode).json({ error: e.message, ...(e.warnings ? { warnings: e.warnings } : {}), ...(e.short ? { short: e.short } : {}) })
  : e.code === '42P01' ? res.status(503).json({ error: 'The herbal formula builder is not set up on this server yet (database migration 151).' })
    : e.code === '22P02' ? res.status(400).json({ error: 'Invalid id.' })
      : (console.error(`[herbal] ${what}:`, e.message), res.status(500).json({ error: `Failed to ${what}` })));

router.get('/library', (req, res) => res.json({
  version: H.LIB.version, note: H.LIB.note, forms: H.FORMS,
  interactionGroups: Object.fromEntries(Object.entries(H.LIB.interactionGroups).map(([k, g]) => [k, { label: g.label, note: g.note }])),
  incompatible: H.LIB.incompatible,
}));

router.get('/herbs', async (req, res) => {
  try { res.json(await H.herbs(req.db, { q: req.query.q, system: req.query.system })); } catch (e) { fail(res, e, 'load herbs'); }
});

router.get('/herbs/:ref', async (req, res) => {
  try {
    const h = await H.findHerb(req.db, req.params.ref);
    return h ? res.json(h) : res.status(404).json({ error: 'Herb not found.' });
  } catch (e) { return fail(res, e, 'load the herb'); }
});

router.post('/herbs', async (req, res) => {
  try { res.status(201).json(await H.addHerb(req.db, req.body || {}, req.user.id)); } catch (e) { fail(res, e, 'add the herb'); }
});

router.delete('/herbs/:id', async (req, res) => {
  try { await H.archiveHerb(req.db, req.params.id); res.json({ ok: true }); } catch (e) { fail(res, e, 'remove the herb'); }
});

router.get('/stock-links', async (req, res) => {
  try { res.json(await H.stockLinks(req.db)); } catch (e) { fail(res, e, 'load stock links'); }
});

router.put('/stock-links', async (req, res) => {
  try { res.json({ ok: true, link: await H.setStockLink(req.db, req.body || {}, req.user.id) }); } catch (e) { fail(res, e, 'link the stock item'); }
});

router.get('/stock-items', async (req, res) => {
  try {
    const { rows } = await req.db.query(
      `SELECT id, name, sku, unit_of_measure, quantity_on_hand FROM inventory_items
        WHERE COALESCE(status, 'active') <> 'inactive' ORDER BY name LIMIT 1000`);
    res.json(rows.filter((r) => H.unitKind(r.unit_of_measure)).map((r) => ({ ...r, unit: H.unitKind(r.unit_of_measure), quantity_on_hand: Number(r.quantity_on_hand) })));
  } catch (e) { fail(res, e, 'load stock items'); }
});

router.get('/templates', async (req, res) => {
  try { res.json(await H.templates(req.db)); } catch (e) { fail(res, e, 'load formulas'); }
});

router.post('/templates', async (req, res) => {
  try { res.status(201).json(await H.addTemplate(req.db, req.body || {}, req.user.id)); } catch (e) { fail(res, e, 'save the formula'); }
});

router.delete('/templates/:id', async (req, res) => {
  try { await H.archiveTemplate(req.db, req.params.id); res.json({ ok: true }); } catch (e) { fail(res, e, 'remove the formula'); }
});

router.post('/check', async (req, res) => {
  try {
    const b = req.body || {};
    res.json(await H.checkFormula(req.db, { items: b.items, form: b.form, granule_ratio: b.granule_ratio, patientId: b.patientId || null }));
  } catch (e) { fail(res, e, 'check the formula'); }
});

router.get('/patients/:patientId', async (req, res) => {
  try { res.json(await H.listForPatient(req.db, req.params.patientId, { all: req.query.all === '1' })); } catch (e) { fail(res, e, 'load formulas'); }
});

router.post('/patients/:patientId', async (req, res) => {
  try { res.status(201).json(await H.createFormula(req.db, req.params.patientId, req.body || {}, req.user.id)); } catch (e) { fail(res, e, 'save the formula'); }
});

router.put('/formulas/:id', async (req, res) => {
  try { res.json(await H.updateFormula(req.db, req.params.id, req.body || {})); } catch (e) { fail(res, e, 'update the formula'); }
});

router.post('/formulas/:id/dispense', async (req, res) => {
  try {
    const out = await H.dispense(req.db, req.params.id, req.user.id);
    res.json(out);
    const ids = out.movements.map((m) => m.item_id);
    if (ids.length) require('../services/lowStockAlerts').checkItems(req.db, ids, { practiceId: req.tenant && req.tenant.practiceId }).catch(() => {});
  } catch (e) { fail(res, e, 'dispense the formula'); }
});

router.get('/formulas/:id/label.pdf', async (req, res) => {
  try {
    const practiceId = (req.tenant && req.tenant.practiceId) || (req.user && req.user.practice_id);
    const pdf = await require('../services/herbalLabel').labelPdf(req.app.locals.pool, req.db, practiceId, req.params.id);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', 'inline; filename="herbal-label.pdf"');
    res.setHeader('Cache-Control', 'no-store');
    res.send(pdf);
  } catch (e) { fail(res, e, 'print the label'); }
});

router.post('/formulas/:id/void', async (req, res) => {
  try { res.json(await H.voidFormula(req.db, req.params.id, (req.body || {}).reason, req.user.id)); } catch (e) { fail(res, e, 'void the formula'); }
});

module.exports = router;
