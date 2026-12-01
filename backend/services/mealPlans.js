// Meal plans and the food database (migration 113).
//
// Foods: the shared catalogue (public.food_items, read-only, values per 100 g) and the
// practice's own foods (practice_foods). A plan line stores a snapshot of the nutrients for its
// quantity, so editing a food later never changes a plan the patient already has.
// Day 0 on a line means "every day" of the plan.

const NUTRIENTS = ['kcal', 'protein_g', 'carbs_g', 'sugar_g', 'fibre_g', 'fat_g', 'sat_fat_g', 'sodium_mg'];
const MEALS = ['breakfast', 'morning_snack', 'lunch', 'afternoon_snack', 'dinner', 'evening_snack'];
const MEAL_LABELS = { breakfast: 'Breakfast', morning_snack: 'Morning snack', lunch: 'Lunch', afternoon_snack: 'Afternoon snack', dinner: 'Dinner', evening_snack: 'Evening snack' };
// Allergen tags → words that, in a patient's recorded allergies, mean that tag.
const ALLERGEN_WORDS = {
  gluten: ['gluten', 'wheat', 'coeliac', 'celiac', 'barley', 'rye'], milk: ['milk', 'dairy', 'lactose', 'casein', 'whey'],
  egg: ['egg'], nuts: ['nut', 'almond', 'walnut', 'cashew', 'hazelnut', 'pecan', 'pistachio'], peanuts: ['peanut'],
  fish: ['fish', 'salmon', 'cod', 'tuna'], crustaceans: ['shellfish', 'crustacean', 'prawn', 'shrimp', 'crab', 'lobster'],
  soya: ['soy', 'soya'], sesame: ['sesame'], sulphites: ['sulphite', 'sulfite'],
};

const err = (status, message) => Object.assign(new Error(message), { statusCode: status });
const r1 = (v) => Math.round(v * 10) / 10;

/** Nutrients for `grams` of a food given per 100 g. */
function scale(food, grams) {
  const out = {};
  for (const k of NUTRIENTS) out[k] = food[k] == null ? null : r1((Number(food[k]) * Number(grams)) / 100);
  return out;
}

async function searchFoods(db, { q = '', category = null, limit = 30 } = {}) {
  const term = String(q || '').trim().slice(0, 100);
  // Every word must appear (in the name or brand), so "rice brown" finds "Rice, brown, cooked".
  const words = term.toLowerCase().replace(/[%_\\]/g, '').split(/[\s,]+/).filter(Boolean).slice(0, 6);
  const { rows } = await db.query(
    `SELECT * FROM (
       SELECT 'catalogue' AS source, id, name, NULL::text AS brand, category, kcal, protein_g, carbs_g, sugar_g, fibre_g, fat_g, sat_fat_g, sodium_mg,
              default_serving_g, serving_label, allergens FROM public.food_items WHERE is_active
       UNION ALL
       SELECT 'practice', id, name, brand, category, kcal, protein_g, carbs_g, sugar_g, fibre_g, fat_g, sat_fat_g, sodium_mg,
              default_serving_g, serving_label, allergens FROM practice_foods WHERE is_active
     ) f
     WHERE (cardinality($1::text[]) = 0 OR NOT EXISTS (
              SELECT 1 FROM unnest($1::text[]) w WHERE lower(f.name || ' ' || COALESCE(f.brand, '')) NOT LIKE '%' || w || '%'))
       AND ($2::text IS NULL OR f.category = $2)
     ORDER BY (f.source = 'practice') DESC, (lower(f.name) LIKE lower($4) || '%') DESC, length(f.name), f.name LIMIT $3`,
    [words, category, Math.min(Math.max(Number(limit) || 30, 1), 100), term]);
  return rows;
}

async function getFood(db, source, id) {
  const table = source === 'catalogue' ? 'public.food_items' : source === 'practice' ? 'practice_foods' : null;
  if (!table) return null;
  const { rows: [f] } = await db.query(`SELECT * FROM ${table} WHERE id::text = $1 AND is_active`, [id]);
  return f || null;
}

function validateFood(b) {
  if (!String(b.name || '').trim()) return 'A food needs a name.';
  for (const k of NUTRIENTS) {
    if (b[k] == null || b[k] === '') continue;
    const v = Number(b[k]);
    if (!Number.isFinite(v) || v < 0) return `${k} must be zero or more.`;
    if (k !== 'kcal' && k !== 'sodium_mg' && v > 100) return `${k} is per 100 g and cannot exceed 100.`;
    if (k === 'kcal' && v > 900) return 'kcal per 100 g cannot exceed 900.';
  }
  return null;
}

/** Totals per day (day 0 lines count on every day), per meal, the daily average and against targets. */
function summarise(plan, items) {
  const days = Number(plan.days || 7);
  const empty = () => Object.fromEntries(NUTRIENTS.map((k) => [k, 0]));
  const perDay = Array.from({ length: days }, (_, i) => ({ day: i + 1, totals: empty(), meals: {} }));
  for (const it of items) {
    const targets = it.day_number === 0 ? perDay : perDay.filter((d) => d.day === it.day_number);
    for (const d of targets) {
      for (const k of NUTRIENTS) d.totals[k] += Number(it[k] || 0);
      const m = d.meals[it.meal] || (d.meals[it.meal] = empty());
      for (const k of NUTRIENTS) m[k] += Number(it[k] || 0);
    }
  }
  for (const d of perDay) {
    for (const k of NUTRIENTS) d.totals[k] = r1(d.totals[k]);
    for (const m of Object.values(d.meals)) for (const k of NUTRIENTS) m[k] = r1(m[k]);
  }
  const average = empty();
  for (const d of perDay) for (const k of NUTRIENTS) average[k] += d.totals[k] / days;
  for (const k of NUTRIENTS) average[k] = r1(average[k]);
  const targets = { kcal: plan.target_kcal, protein_g: plan.target_protein_g, carbs_g: plan.target_carbs_g, fat_g: plan.target_fat_g };
  const vsTarget = {};
  for (const [k, t] of Object.entries(targets)) if (t != null && Number(t) > 0) vsTarget[k] = { target: Number(t), average: average[k], pct: Math.round((average[k] / Number(t)) * 100) };
  // Share of energy from each macronutrient (4 / 4 / 9 kcal per g).
  const e = average.protein_g * 4 + average.carbs_g * 4 + average.fat_g * 9;
  const energySplit = e > 0 ? { protein: Math.round((average.protein_g * 400) / e), carbs: Math.round((average.carbs_g * 400) / e), fat: Math.round((average.fat_g * 900) / e) } : null;
  return { days: perDay, average, vsTarget, energySplit };
}

/** Allergen tags of the plan's foods that the patient's recorded allergies mention. */
async function allergyWarnings(db, plan, items) {
  const { rows: [p] } = await db.query('SELECT allergies FROM patients WHERE id = $1', [plan.patient_id]);
  const text = String((p && p.allergies) || '').toLowerCase();
  if (!text.trim()) return [];
  const tagsOf = new Map();
  const ids = (src) => items.filter((i) => i.food_source === src && i.food_id).map((i) => i.food_id);
  const fetch = async (table, list) => (list.length ? (await db.query(`SELECT id, allergens FROM ${table} WHERE id = ANY($1::uuid[])`, [list])).rows : []);
  for (const r of [...await fetch('public.food_items', ids('catalogue')), ...await fetch('practice_foods', ids('practice'))]) tagsOf.set(String(r.id), r.allergens || []);
  const out = [];
  for (const it of items) {
    for (const tag of tagsOf.get(String(it.food_id)) || []) {
      if ((ALLERGEN_WORDS[tag] || [tag]).some((w) => text.includes(w))) out.push({ itemId: it.id, food: it.name, allergen: tag });
    }
  }
  return out;
}

async function loadPlan(db, id) {
  const { rows: [plan] } = await db.query('SELECT * FROM meal_plans WHERE id::text = $1', [id]);
  if (!plan) return null;
  const { rows: items } = await db.query('SELECT * FROM meal_plan_items WHERE plan_id = $1 ORDER BY day_number, array_position($2::text[], meal::text), sort_order, created_at', [plan.id, MEALS]);
  return { plan, items, summary: summarise(plan, items), allergyWarnings: await allergyWarnings(db, plan, items) };
}

/** A plan line from a food (catalogue or practice) or a free-text entry with its own nutrients. */
async function buildItem(db, b) {
  const meal = b.meal;
  if (!MEALS.includes(meal)) throw err(400, `meal is one of ${MEALS.join(', ')}.`);
  const day = b.day_number == null ? 0 : Number(b.day_number);
  if (!Number.isInteger(day) || day < 0 || day > 14) throw err(400, 'day_number is 0 (every day) to 14.');
  const source = b.food_source || 'catalogue';
  let grams = b.quantity_g != null && b.quantity_g !== '' ? Number(b.quantity_g) : null;
  if (source === 'free') {
    if (!String(b.name || '').trim()) throw err(400, 'A free-text line needs a name.');
    if (!(grams > 0)) throw err(400, 'quantity_g must be more than 0.');
    const per100 = Object.fromEntries(NUTRIENTS.map((k) => [k, b[k] == null || b[k] === '' ? null : Number(b[k])]));
    return { meal, day_number: day, food_source: 'free', food_id: null, name: String(b.name).trim(), quantity_g: grams, serving_note: b.serving_note || null, ...scale(per100, grams), notes: b.notes || null };
  }
  const food = await getFood(db, source, b.food_id);
  if (!food) throw err(400, 'Food not found.');
  if (grams == null && b.servings != null) grams = Number(b.servings) * Number(food.default_serving_g || 100);
  if (!(grams > 0) || grams > 5000) throw err(400, 'quantity_g must be more than 0 (and at most 5 kg).');
  const note = b.serving_note || (b.servings != null && food.serving_label ? `${b.servings} × ${food.serving_label}` : null);
  return { meal, day_number: day, food_source: source, food_id: food.id, name: food.brand ? `${food.name} (${food.brand})` : food.name, quantity_g: r1(grams), serving_note: note, ...scale(food, grams), notes: b.notes || null };
}

async function insertItem(db, planId, it) {
  const cols = ['plan_id', 'day_number', 'meal', 'food_source', 'food_id', 'name', 'quantity_g', 'serving_note', ...NUTRIENTS, 'notes', 'sort_order'];
  const { rows: [{ n }] } = await db.query('SELECT COALESCE(max(sort_order), 0) + 1 AS n FROM meal_plan_items WHERE plan_id = $1', [planId]);
  const vals = [planId, it.day_number, it.meal, it.food_source, it.food_id, it.name, it.quantity_g, it.serving_note, ...NUTRIENTS.map((k) => it[k]), it.notes, n];
  const { rows: [row] } = await db.query(`INSERT INTO meal_plan_items (${cols.join(', ')}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING *`, vals);
  return row;
}

module.exports = { NUTRIENTS, MEALS, MEAL_LABELS, ALLERGEN_WORDS, scale, searchFoods, getFood, validateFood, summarise, allergyWarnings, loadPlan, buildItem, insertItem };
