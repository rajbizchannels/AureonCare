/**
 * USDA FoodData Central lookup: search about 400 000 foods (Foundation, SR Legacy, the survey foods
 * and branded products) and copy one into the practice's own foods (practice_foods, with its FDC id),
 * so it is found by ordinary searches afterwards and used in meal plans and the food diary.
 *
 * FoodData Central data is public domain (CC0). The API needs a free key from api.data.gov
 * (FDC_API_KEY); without one the shared DEMO_KEY is used, which is heavily rate-limited.
 *
 * Carbohydrate: FDC reports carbohydrate "by difference", which includes fibre. AureonCare follows the
 * EU / UK convention (carbohydrate excludes fibre), so fibre is subtracted when both are known.
 */
const BASE = 'https://api.nal.usda.gov/fdc/v1';
const DATA_TYPES = ['Foundation', 'SR Legacy', 'Survey (FNDDS)', 'Branded'];
// Nutrient numbers (the legacy "nutrientNumber") → our per-100 g columns.
const NUMBERS = { 208: 'kcal', 203: 'protein_g', 205: 'carbs_g', 269: 'sugar_g', 291: 'fibre_g', 204: 'fat_g', 606: 'sat_fat_g', 307: 'sodium_mg' };
const KJ = 268;

const err = (status, message) => Object.assign(new Error(message), { statusCode: status });
const key = () => process.env.FDC_API_KEY || process.env.AC_FDC_K || 'DEMO_KEY';
const r1 = (v) => (v == null ? null : Math.round(Number(v) * 10) / 10);

let fetcher = (...a) => fetch(...a);
/** Tests replace the network call. */
function _setFetch(fn) { fetcher = fn; }

async function call(path, params) {
  const url = `${BASE}${path}?${new URLSearchParams({ ...params, api_key: key() })}`;
  let res;
  try {
    res = await fetcher(url, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout ? AbortSignal.timeout(10000) : undefined });
  } catch (e) { throw err(502, 'USDA FoodData Central could not be reached. Try again later.'); }
  if (res.status === 429) throw err(429, 'USDA FoodData Central is busy (rate limit). Try again in a minute; a practice API key (FDC_API_KEY) avoids this.');
  if (res.status === 404) throw err(404, 'That food is not in FoodData Central.');
  if (!res.ok) throw err(502, `USDA FoodData Central answered ${res.status}.`);
  return res.json();
}

/** Per-100 g values from an FDC food (search hit or full record). */
function nutrients(food) {
  const out = { kcal: null, protein_g: null, carbs_g: null, sugar_g: null, fibre_g: null, fat_g: null, sat_fat_g: null, sodium_mg: null };
  let kj = null;
  for (const n of food.foodNutrients || []) {
    const num = Number(n.nutrientNumber || (n.nutrient && n.nutrient.number));
    const val = n.value != null ? n.value : n.amount;
    if (val == null) continue;
    if (NUMBERS[num] && out[NUMBERS[num]] == null) out[NUMBERS[num]] = Number(val);
    if (num === KJ) kj = Number(val);
  }
  if (out.kcal == null && kj != null) out.kcal = kj / 4.184;
  if (out.carbs_g != null && out.fibre_g != null) out.carbs_g = Math.max(0, out.carbs_g - out.fibre_g);
  for (const k of Object.keys(out)) out[k] = r1(out[k]);
  return out;
}

function serving(food) {
  if (food.servingSize && /^g$|^grm$|^ml$/i.test(String(food.servingSizeUnit || ''))) {
    return { default_serving_g: r1(food.servingSize), serving_label: food.householdServingFullText || `${r1(food.servingSize)} ${String(food.servingSizeUnit).toLowerCase() === 'ml' ? 'ml' : 'g'}` };
  }
  const p = (food.foodPortions || []).find((x) => x.gramWeight);
  if (p) return { default_serving_g: r1(p.gramWeight), serving_label: [p.amount, p.modifier || (p.measureUnit && p.measureUnit.name)].filter(Boolean).join(' ').slice(0, 60) || null };
  return { default_serving_g: 100, serving_label: '100 g' };
}

const titleCase = (s) => String(s || '').replace(/\b([A-Z])([A-Z]+)\b/g, (m, a, b) => a + b.toLowerCase());

/** Search FoodData Central. Returns up to 25 foods with per-100 g values. */
async function search(q, { branded = true } = {}) {
  const query = String(q || '').trim();
  if (query.length < 2) throw err(400, 'Type at least two letters.');
  const data = await call('/foods/search', {
    query: query.slice(0, 100), pageSize: '25', dataType: (branded ? DATA_TYPES : DATA_TYPES.slice(0, 3)).join(','),
  });
  return (data.foods || []).map((f) => ({
    fdcId: f.fdcId, name: titleCase(f.description).slice(0, 160), brand: f.brandOwner || f.brandName || null, dataType: f.dataType,
    category: f.foodCategory || null, ...nutrients(f),
  }));
}

/** Copy one FDC food into practice_foods (once: a second import returns the existing row). */
async function importFood(db, fdcId, userId) {
  const id = Number(fdcId);
  if (!Number.isInteger(id) || id <= 0) throw err(400, 'Invalid FoodData Central id.');
  const { rows: [have] } = await db.query('SELECT * FROM practice_foods WHERE fdc_id = $1', [id]);
  if (have) return { food: have, created: false };
  const f = await call(`/food/${id}`, {});
  const n = nutrients(f);
  if (n.kcal == null && n.protein_g == null && n.fat_g == null) throw err(422, 'That food has no usable nutrient values.');
  const s = serving(f);
  const category = (f.foodCategory && (f.foodCategory.description || f.foodCategory)) || f.brandedFoodCategory || 'USDA FoodData Central';
  const { rows: [food] } = await db.query(
    `INSERT INTO practice_foods (name, brand, category, kcal, protein_g, carbs_g, sugar_g, fibre_g, fat_g, sat_fat_g, sodium_mg,
                                 default_serving_g, serving_label, allergens, notes, created_by, fdc_id, source)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, '{}', $14, $15, $16, 'usda_fdc')
     ON CONFLICT (fdc_id) WHERE fdc_id IS NOT NULL DO UPDATE SET is_active = true
     RETURNING *`,
    [titleCase(f.description).slice(0, 160), (f.brandOwner || f.brandName || '').slice(0, 120) || null, String(category).slice(0, 60),
      n.kcal, n.protein_g, n.carbs_g, n.sugar_g, n.fibre_g, n.fat_g, n.sat_fat_g, n.sodium_mg, s.default_serving_g, s.serving_label ? String(s.serving_label).slice(0, 60) : null,
      `From USDA FoodData Central (${f.dataType || 'FDC'} ${id}). Check allergens on the label: FDC does not list them.`, userId || null, id]);
  return { food, created: true };
}

/** A GTIN-8/12/13/14 with a valid check digit, as the 14-digit form; null otherwise. */
function normaliseGtin(code) {
  const d = String(code || '').replace(/\D/g, '');
  if (![8, 12, 13, 14].includes(d.length)) return null;
  const body = d.slice(0, -1); let sum = 0;
  for (let i = 0; i < body.length; i++) sum += Number(body[body.length - 1 - i]) * (i % 2 === 0 ? 3 : 1);
  if ((10 - (sum % 10)) % 10 !== Number(d[d.length - 1])) return null;
  return d.padStart(14, '0');
}

/**
 * A packaged food from its barcode (EAN/UPC on the label). FoodData Central's branded foods carry
 * the GTIN/UPC; the match must be exact, then the food is copied into the practice's foods (once)
 * like any FDC import. Returns { food, created } or throws 404 when FDC does not know the product.
 */
async function lookupBarcode(db, code, userId) {
  const gtin = normaliseGtin(code);
  if (!gtin) throw err(400, 'That barcode could not be read. Try again, or search by name.');
  const have = await db.query("SELECT * FROM practice_foods WHERE gtin = $1 AND COALESCE(is_active, true) LIMIT 1", [gtin])
    .then((r) => r.rows[0]).catch(() => null);
  if (have) return { food: have, created: false };
  const data = await call('/foods/search', { query: gtin.replace(/^0+/, ''), pageSize: '10', dataType: 'Branded' });
  const hit = (data.foods || []).find((f) => normaliseGtin(f.gtinUpc) === gtin || String(f.gtinUpc || '').replace(/\D/g, '').padStart(14, '0') === gtin);
  if (!hit) throw err(404, 'That product is not in the food database yet. Search by name, or add it by hand.');
  const out = await importFood(db, hit.fdcId, userId);
  await db.query('UPDATE practice_foods SET gtin = $2 WHERE id = $1 AND gtin IS NULL', [out.food.id, gtin]).catch(() => {});
  return out;
}

module.exports = { search, importFood, lookupBarcode, normaliseGtin, nutrients, _setFetch };
