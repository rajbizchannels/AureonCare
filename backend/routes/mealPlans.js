const express = require('express');
const { authenticate } = require('../middleware/auth');
const { requireModuleAccess } = require('../middleware/modulePermissions');
const MP = require('../services/mealPlans');

/**
 * /api/meal-plans — the food database and patients' meal plans.
 *   GET    /foods?q=&category=         shared catalogue + the practice's own foods
 *   GET    /foods/categories
 *   GET    /foods/fdc?q=               search USDA FoodData Central (per 100 g)
 *   POST   /foods/fdc/:fdcId           copy that food into the practice's foods (once)
 *   POST   /foods                      a practice food { name, brand, category, kcal, protein_g, … per 100 g, default_serving_g, serving_label, allergens[] }
 *   PUT    /foods/:id   DELETE /foods/:id (retire)
 *   GET    /patients/:patientId        the patient's plans
 *   POST   /patients/:patientId        { title, goal, days, start_date, end_date, target_kcal, target_protein_g, target_carbs_g, target_fat_g, status, shared_with_patient, notes }
 *   GET    /:id                        plan, lines, totals per day, daily average vs targets, allergy warnings
 *   PUT    /:id   DELETE /:id          (a draft is deleted; a used plan is archived)
 *   POST   /:id/items                  { meal, day_number (0 = every day), food_source: catalogue|practice|free, food_id, quantity_g | servings, … }
 *   PUT    /items/:itemId   DELETE /items/:itemId
 *   POST   /:id/copy                   { patient_id, title } — reuse a plan as a template
 *   GET    /:id/pdf
 */
const router = express.Router();
router.use(authenticate);
router.use(requireModuleAccess('clinical', 'meal_plans'));
// Specialty-specific: on only when the practice’s specialties include it (services/clinicalFeatures.js).
router.use(require('../services/clinicalFeatures').requireFeature('mealPlans', 'Meal plans are switched on by the practice’s specialties (Practice Setup → nutrition).'));
router.use(require('../middleware/planEnforcement').enforceActiveBilling);

const fail = (res, e, what) => (e.statusCode ? res.status(e.statusCode).json({ error: e.message })
  : e.code === '23514' ? res.status(400).json({ error: 'A value is out of range.' })
  : (console.error(`[meal-plans] ${what}:`, e.message), res.status(500).json({ error: `Failed to ${what}` })));
const num = (v) => (v === '' || v == null ? null : Number(v));
const PLAN_FIELDS = ['title', 'goal', 'status', 'start_date', 'end_date', 'days', 'target_kcal', 'target_protein_g', 'target_carbs_g', 'target_fat_g', 'shared_with_patient', 'notes'];

function planValues(b, cur = {}) {
  const v = { ...cur };
  for (const k of PLAN_FIELDS) if (b[k] !== undefined) v[k] = b[k] === '' ? null : b[k];
  if (!String(v.title || '').trim()) throw Object.assign(new Error('A plan needs a title.'), { statusCode: 400 });
  if (v.status && !['draft', 'active', 'archived'].includes(v.status)) throw Object.assign(new Error('status is draft, active or archived.'), { statusCode: 400 });
  v.days = v.days == null ? 7 : Number(v.days);
  if (!Number.isInteger(v.days) || v.days < 1 || v.days > 14) throw Object.assign(new Error('A plan covers 1 to 14 days.'), { statusCode: 400 });
  for (const k of ['target_kcal', 'target_protein_g', 'target_carbs_g', 'target_fat_g']) if (v[k] != null && !(Number(v[k]) >= 0)) throw Object.assign(new Error(`${k} must be zero or more.`), { statusCode: 400 });
  if (v.start_date && v.end_date && String(v.end_date) < String(v.start_date)) throw Object.assign(new Error('The end date is before the start date.'), { statusCode: 400 });
  v.shared_with_patient = Boolean(v.shared_with_patient);
  return v;
}

// ── foods ──
router.get('/foods', async (req, res) => {
  try { res.json(await MP.searchFoods(req.db, { q: req.query.q, category: req.query.category || null, limit: req.query.limit })); } catch (e) { fail(res, e, 'search foods'); }
});
router.get('/foods/categories', async (req, res) => {
  try {
    const { rows } = await req.db.query('SELECT DISTINCT category FROM (SELECT category FROM public.food_items WHERE is_active UNION SELECT category FROM practice_foods WHERE is_active AND category IS NOT NULL) c ORDER BY 1');
    res.json(rows.map((r) => r.category));
  } catch (e) { fail(res, e, 'load categories'); }
});
// USDA FoodData Central (services/fdcLookup.js): search it, and copy a food into the practice's own foods.
router.get('/foods/fdc', async (req, res) => {
  try { res.json(await require('../services/fdcLookup').search(req.query.q, { branded: req.query.branded !== '0' })); } catch (e) { fail(res, e, 'search FoodData Central'); }
});
router.post('/foods/fdc/:fdcId', async (req, res) => {
  try {
    const out = await require('../services/fdcLookup').importFood(req.db, req.params.fdcId, req.user.id);
    res.status(out.created ? 201 : 200).json({ ...out.food, source: 'practice' });
  } catch (e) { fail(res, e, 'copy the food'); }
});
const foodCols = ['name', 'brand', 'category', ...MP.NUTRIENTS, 'default_serving_g', 'serving_label', 'allergens', 'notes'];
const foodVals = (b) => foodCols.map((k) => (k === 'allergens' ? (Array.isArray(b.allergens) ? b.allergens.map(String) : []) : MP.NUTRIENTS.includes(k) || k === 'default_serving_g' ? num(b[k]) : (b[k] || null)));
router.post('/foods', async (req, res) => {
  try {
    const b = req.body || {};
    const bad = MP.validateFood(b);
    if (bad) return res.status(400).json({ error: bad });
    const { rows: [f] } = await req.db.query(
      `INSERT INTO practice_foods (${foodCols.join(', ')}, created_by) VALUES (${foodCols.map((_, i) => `$${i + 1}`).join(', ')}, $${foodCols.length + 1}) RETURNING *`,
      [...foodVals(b), req.user.id]);
    res.status(201).json({ ...f, source: 'practice' });
  } catch (e) { fail(res, e, 'save the food'); }
});
router.put('/foods/:id', async (req, res) => {
  try {
    const { rows: [cur] } = await req.db.query('SELECT * FROM practice_foods WHERE id::text = $1', [req.params.id]);
    if (!cur) return res.status(404).json({ error: 'Food not found (catalogue foods cannot be edited)' });
    const b = { ...cur, ...(req.body || {}) };
    const bad = MP.validateFood(b);
    if (bad) return res.status(400).json({ error: bad });
    const { rows: [f] } = await req.db.query(
      `UPDATE practice_foods SET ${foodCols.map((k, i) => `${k} = $${i + 2}`).join(', ')}, updated_at = now() WHERE id = $1 RETURNING *`, [cur.id, ...foodVals(b)]);
    res.json({ ...f, source: 'practice' });
  } catch (e) { fail(res, e, 'update the food'); }
});
router.delete('/foods/:id', async (req, res) => {
  try {
    const { rowCount } = await req.db.query('UPDATE practice_foods SET is_active = false, updated_at = now() WHERE id::text = $1', [req.params.id]);
    if (!rowCount) return res.status(404).json({ error: 'Food not found' });
    res.json({ success: true });
  } catch (e) { fail(res, e, 'retire the food'); }
});

// ── plans ──
router.get('/patients/:patientId', async (req, res) => {
  try {
    const { rows } = await req.db.query('SELECT * FROM meal_plans WHERE patient_id::text = $1 ORDER BY (status = \'active\') DESC, updated_at DESC', [req.params.patientId]);
    const out = [];
    for (const p of rows) { const full = await MP.loadPlan(req.db, p.id); out.push({ ...p, average: full.summary.average, items: full.items.length }); }
    res.json(out);
  } catch (e) { fail(res, e, 'load meal plans'); }
});
router.post('/patients/:patientId', async (req, res) => {
  try {
    if (!(await req.db.query('SELECT 1 FROM patients WHERE id::text = $1::text', [req.params.patientId])).rowCount) return res.status(404).json({ error: 'Patient not found' });
    const v = planValues(req.body || {}, { status: 'draft' });
    const { rows: [p] } = await req.db.query(
      `INSERT INTO meal_plans (patient_id, ${PLAN_FIELDS.join(', ')}, created_by) VALUES ($1, ${PLAN_FIELDS.map((_, i) => `$${i + 2}`).join(', ')}, $${PLAN_FIELDS.length + 2}) RETURNING *`,
      [req.params.patientId, ...PLAN_FIELDS.map((k) => v[k] ?? null), req.user.id]);
    res.status(201).json(p);
  } catch (e) { fail(res, e, 'create the plan'); }
});
router.get('/:id', async (req, res) => {
  try { const p = await MP.loadPlan(req.db, req.params.id); if (!p) return res.status(404).json({ error: 'Plan not found' }); res.json(p); } catch (e) { fail(res, e, 'load the plan'); }
});
router.put('/:id', async (req, res) => {
  try {
    const { rows: [cur] } = await req.db.query('SELECT * FROM meal_plans WHERE id::text = $1', [req.params.id]);
    if (!cur) return res.status(404).json({ error: 'Plan not found' });
    const v = planValues(req.body || {}, cur);
    await req.db.query(`UPDATE meal_plans SET ${PLAN_FIELDS.map((k, i) => `${k} = $${i + 2}`).join(', ')}, updated_at = now() WHERE id = $1`, [cur.id, ...PLAN_FIELDS.map((k) => v[k] ?? null)]);
    // Days removed: their lines go too.
    await req.db.query('DELETE FROM meal_plan_items WHERE plan_id = $1 AND day_number > $2', [cur.id, v.days]);
    res.json(await MP.loadPlan(req.db, cur.id));
  } catch (e) { fail(res, e, 'update the plan'); }
});
router.delete('/:id', async (req, res) => {
  try {
    const { rows: [cur] } = await req.db.query('SELECT * FROM meal_plans WHERE id::text = $1', [req.params.id]);
    if (!cur) return res.status(404).json({ error: 'Plan not found' });
    if (cur.status === 'draft' && !cur.shared_with_patient) await req.db.query('DELETE FROM meal_plans WHERE id = $1', [cur.id]);
    else await req.db.query("UPDATE meal_plans SET status = 'archived', updated_at = now() WHERE id = $1", [cur.id]);
    res.json({ success: true, archived: !(cur.status === 'draft' && !cur.shared_with_patient) });
  } catch (e) { fail(res, e, 'remove the plan'); }
});
router.post('/:id/items', async (req, res) => {
  try {
    const { rows: [plan] } = await req.db.query('SELECT * FROM meal_plans WHERE id::text = $1', [req.params.id]);
    if (!plan) return res.status(404).json({ error: 'Plan not found' });
    const it = await MP.buildItem(req.db, req.body || {});
    if (it.day_number > plan.days) return res.status(400).json({ error: `This plan has ${plan.days} day(s).` });
    const row = await MP.insertItem(req.db, plan.id, it);
    await req.db.query('UPDATE meal_plans SET updated_at = now() WHERE id = $1', [plan.id]);
    res.status(201).json(row);
  } catch (e) { fail(res, e, 'add the food'); }
});
router.put('/items/:itemId', async (req, res) => {
  try {
    const { rows: [cur] } = await req.db.query('SELECT i.*, p.days FROM meal_plan_items i JOIN meal_plans p ON p.id = i.plan_id WHERE i.id::text = $1', [req.params.itemId]);
    if (!cur) return res.status(404).json({ error: 'Line not found' });
    const b = req.body || {};
    const merged = { ...cur, ...b, food_source: cur.food_source, food_id: cur.food_id };
    if (cur.food_source === 'free') for (const k of MP.NUTRIENTS) if (b[k] === undefined && cur[k] != null) merged[k] = (Number(cur[k]) * 100) / Number(cur.quantity_g);
    if (b.quantity_g === undefined && b.servings === undefined) merged.quantity_g = cur.quantity_g;
    if (merged.food_source !== 'free' && !(await MP.getFood(req.db, cur.food_source, cur.food_id))) {
      // The food was retired: rescale the snapshot instead of failing.
      const ratio = Number(merged.quantity_g) / Number(cur.quantity_g);
      for (const k of MP.NUTRIENTS) merged[k] = cur[k] == null ? null : Math.round(Number(cur[k]) * ratio * 10) / 10;
    } else Object.assign(merged, await MP.buildItem(req.db, merged));
    if (merged.day_number > cur.days) return res.status(400).json({ error: `This plan has ${cur.days} day(s).` });
    const { rows: [row] } = await req.db.query(
      `UPDATE meal_plan_items SET meal = $2, day_number = $3, quantity_g = $4, serving_note = $5, ${MP.NUTRIENTS.map((k, i) => `${k} = $${i + 6}`).join(', ')}, notes = $${MP.NUTRIENTS.length + 6}
        WHERE id = $1 RETURNING *`,
      [cur.id, merged.meal, merged.day_number, merged.quantity_g, merged.serving_note || null, ...MP.NUTRIENTS.map((k) => merged[k]), merged.notes || null]);
    res.json(row);
  } catch (e) { fail(res, e, 'update the line'); }
});
router.delete('/items/:itemId', async (req, res) => {
  try {
    const { rowCount } = await req.db.query('DELETE FROM meal_plan_items WHERE id::text = $1', [req.params.itemId]);
    if (!rowCount) return res.status(404).json({ error: 'Line not found' });
    res.json({ success: true });
  } catch (e) { fail(res, e, 'remove the line'); }
});
router.post('/:id/copy', async (req, res) => {
  try {
    const src = await MP.loadPlan(req.db, req.params.id);
    if (!src) return res.status(404).json({ error: 'Plan not found' });
    const patientId = (req.body && req.body.patient_id) || src.plan.patient_id;
    if (!(await req.db.query('SELECT 1 FROM patients WHERE id::text = $1::text', [patientId])).rowCount) return res.status(404).json({ error: 'Patient not found' });
    const v = { ...src.plan, title: (req.body && req.body.title) || `${src.plan.title} (copy)`, status: 'draft', shared_with_patient: false };
    const { rows: [p] } = await req.db.query(
      `INSERT INTO meal_plans (patient_id, ${PLAN_FIELDS.join(', ')}, created_by) VALUES ($1, ${PLAN_FIELDS.map((_, i) => `$${i + 2}`).join(', ')}, $${PLAN_FIELDS.length + 2}) RETURNING *`,
      [patientId, ...PLAN_FIELDS.map((k) => v[k] ?? null), req.user.id]);
    for (const it of src.items) await MP.insertItem(req.db, p.id, it);
    res.status(201).json(await MP.loadPlan(req.db, p.id));
  } catch (e) { fail(res, e, 'copy the plan'); }
});
router.get('/:id/pdf', async (req, res) => {
  try {
    const full = await MP.loadPlan(req.db, req.params.id);
    if (!full) return res.status(404).json({ error: 'Plan not found' });
    const { rows: [patient] } = await req.db.query('SELECT first_name, last_name FROM patients WHERE id = $1', [full.plan.patient_id]);
    const { rows: [practice] } = await req.app.locals.pool.query('SELECT name FROM public.practices WHERE id::text = $1::text', [(req.tenant && req.tenant.practiceId) || req.user.practice_id]);
    const pdf = await require('../services/mealPlanPdf').renderMealPlan(full, patient || {}, practice || {});
    res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': 'inline; filename="meal-plan.pdf"', 'Cache-Control': 'no-store' });
    res.send(pdf);
  } catch (e) { fail(res, e, 'build the PDF'); }
});

module.exports = router;
