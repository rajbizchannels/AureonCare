/**
 * Herbal formula builder (Complementary medicine practices).
 *
 * The built-in materia medica (data/herbal/materia-medica.json) holds TCM herbs and Western
 * liquid extracts with typical adult daily dose ranges, safety notes, interaction groups and the
 * classical incompatible pairs, plus a few classical formulas to start from. A practice can add
 * its own herbs and formulas, and link each herb to the inventory item it is dispensed from.
 *
 * A patient's formula is a list of herbs with daily amounts, a form (raw herbs for decoction,
 * concentrated granules, powder, or liquid extract) and a number of days. It is checked against
 * the dose ranges, the safety notes, the classical incompatibilities and the patient's current
 * medicines; the checks advise and never block, except that a formula with a serious warning
 * needs the clinician's acknowledgement to finalise. Dispensing deducts days × daily amount from
 * the linked stock. Formulas are voided, never deleted.
 */
const LIB = require('../data/herbal/materia-medica.json');

const FORMS = LIB.forms;
const FORM_KEYS = Object.keys(FORMS);
const STOCK_KIND = { decoction: 'raw', powder: 'raw', granules: 'granules', liquid: 'liquid' };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const err = (status, msg, extra) => Object.assign(new Error(msg), { statusCode: status }, extra || {});
const clean = (v, max = 2000) => (v == null ? null : String(v).trim().slice(0, max) || null);
const round = (n) => Math.round(n * 100) / 100;

const builtIn = LIB.herbs.map((h) => ({ ...h, ref: h.key, source: 'library' }));
const byKey = new Map(builtIn.map((h) => [h.key, h]));

function practiceHerb(row) {
  return {
    ref: `p:${row.id}`, id: row.id, key: null, source: 'practice', system: row.system, name: row.name, latin: row.latin,
    common: row.common_name, category: row.category,
    dose: row.dose_min != null || row.dose_max != null
      ? { min: row.dose_min != null ? Number(row.dose_min) : null, max: row.dose_max != null ? Number(row.dose_max) : null, unit: row.dose_unit, basis: row.dose_unit === 'ml' ? 'liquid extract per day' : 'raw herb per day' }
      : null,
    notes: row.notes, pregnancy: row.pregnancy, toxic: false, hepatotoxic: false, restricted: null, interacts: [],
  };
}

async function practiceHerbs(db) {
  try {
    const { rows } = await db.query('SELECT * FROM practice_herbs WHERE archived_at IS NULL ORDER BY name');
    return rows.map(practiceHerb);
  } catch (e) { if (e.code === '42P01') return []; throw e; }
}

/** Built-in and practice herbs, best match first. */
async function herbs(db, { q, system } = {}) {
  let all = [...(await practiceHerbs(db)), ...builtIn];
  if (system) all = all.filter((h) => h.system === system);
  const term = String(q || '').trim().toLowerCase();
  if (!term) return all;
  const fields = (h) => [h.name, h.latin, h.common, h.key].filter(Boolean).map((s) => String(s).toLowerCase());
  const score = (h) => {
    const f = fields(h);
    const squash = (s) => s.replace(/[\s_-]+/g, '');
    if (f.some((s) => s === term || squash(s) === squash(term))) return 0;
    if (f.some((s) => s.startsWith(term))) return 1;
    if (f.some((s) => s.includes(term))) return 2;
    if ((h.category || '').toLowerCase().includes(term)) return 3;
    return 9;
  };
  return all.map((h) => [score(h), h]).filter(([s]) => s < 9).sort((a, b) => a[0] - b[0] || a[1].name.localeCompare(b[1].name)).map(([, h]) => h);
}

async function findHerb(db, ref) {
  const r = String(ref || '');
  if (byKey.has(r)) return byKey.get(r);
  if (r.startsWith('p:') && UUID.test(r.slice(2))) {
    try {
      const { rows: [row] } = await db.query('SELECT * FROM practice_herbs WHERE id = $1', [r.slice(2)]);
      return row ? practiceHerb(row) : null;
    } catch (e) { if (e.code === '42P01') return null; throw e; }
  }
  return null;
}

async function addHerb(db, body, userId) {
  const name = clean(body.name, 120);
  if (!name) throw err(400, 'Enter the herb name.');
  const system = ['tcm', 'western', 'other'].includes(body.system) ? body.system : 'tcm';
  const unit = body.dose_unit === 'ml' ? 'ml' : 'g';
  const num = (v) => (v === '' || v == null ? null : Number(v));
  const min = num(body.dose_min); const max = num(body.dose_max);
  if ([min, max].some((v) => v != null && (!Number.isFinite(v) || v < 0 || v > 1000))) throw err(400, 'Enter dose amounts between 0 and 1000.');
  if (min != null && max != null && min > max) throw err(400, 'The lowest dose is above the highest.');
  if (builtIn.some((h) => h.name.toLowerCase() === name.toLowerCase())) throw err(409, `${name} is already in the built-in library.`);
  try {
    const { rows: [row] } = await db.query(
      `INSERT INTO practice_herbs (system, name, latin, common_name, category, dose_min, dose_max, dose_unit, notes, pregnancy, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
      [system, name, clean(body.latin, 200), clean(body.common, 200), clean(body.category, 120), min, max, unit,
        clean(body.notes), ['caution', 'avoid'].includes(body.pregnancy) ? body.pregnancy : null, UUID.test(String(userId)) ? userId : null]);
    return practiceHerb(row);
  } catch (e) {
    if (e.code === '23505') throw err(409, `${name} is already in your practice's herbs.`);
    throw e;
  }
}

async function archiveHerb(db, id) {
  const { rowCount } = await db.query('UPDATE practice_herbs SET archived_at = now() WHERE id = $1 AND archived_at IS NULL', [id]);
  if (!rowCount) throw err(404, 'Herb not found.');
}

// ── Stock links ───────────────────────────────────────────────────────────────────────────

// Stock can be counted in g or kg (herbs, granules) or ml or l (liquids); amounts are converted.
const UNIT_INFO = { g: ['g', 1], kg: ['g', 1000], ml: ['ml', 1], l: ['ml', 1000] };
const unitInfo = (u) => {
  const s = String(u || '').trim().toLowerCase();
  const k = /^(g|gm|gms|gram|grams|gramme|grammes)$/.test(s) ? 'g'
    : /^(kg|kgs|kilogram|kilograms)$/.test(s) ? 'kg'
      : /^(ml|mls|millilitre|millilitres|milliliter|milliliters)$/.test(s) ? 'ml'
        : /^(l|litre|litres|liter|liters)$/.test(s) ? 'l' : null;
  return k ? { base: UNIT_INFO[k][0], factor: UNIT_INFO[k][1] } : null;
};
const unitKind = (u) => (unitInfo(u) ? unitInfo(u).base : null);

async function stockLinks(db) {
  const { rows } = await db.query(
    `SELECT l.herb_ref, l.stock_kind, l.inventory_item_id, i.name AS item_name, i.unit_of_measure, i.quantity_on_hand, i.status
       FROM herb_stock_links l JOIN inventory_items i ON i.id = l.inventory_item_id ORDER BY l.herb_ref, l.stock_kind`);
  return rows.map((r) => ({ ...r, quantity_on_hand: Number(r.quantity_on_hand) }));
}

async function setStockLink(db, { herb_ref: ref, stock_kind: kind, inventory_item_id: itemId }, userId) {
  if (!['raw', 'granules', 'liquid'].includes(kind)) throw err(400, 'Choose raw herb, granules or liquid.');
  if (!(await findHerb(db, ref))) throw err(404, 'Herb not found.');
  if (!itemId) {
    await db.query('DELETE FROM herb_stock_links WHERE herb_ref = $1 AND stock_kind = $2', [ref, kind]);
    return null;
  }
  if (!UUID.test(String(itemId))) throw err(400, 'Invalid stock item.');
  const { rows: [item] } = await db.query('SELECT id, name, unit_of_measure FROM inventory_items WHERE id = $1', [itemId]);
  if (!item) throw err(404, 'Stock item not found.');
  const want = kind === 'liquid' ? 'ml' : 'g';
  if (unitKind(item.unit_of_measure) !== want) {
    throw err(400, `${item.name} is counted in ${item.unit_of_measure || 'units'}; ${kind === 'liquid' ? 'liquid extracts' : 'herbs and granules'} must be stocked in ${want}.`);
  }
  await db.query(
    `INSERT INTO herb_stock_links (herb_ref, stock_kind, inventory_item_id, updated_by) VALUES ($1,$2,$3,$4)
     ON CONFLICT (herb_ref, stock_kind) DO UPDATE SET inventory_item_id = EXCLUDED.inventory_item_id, updated_by = EXCLUDED.updated_by, updated_at = now()`,
    [ref, kind, itemId, UUID.test(String(userId)) ? userId : null]);
  return { herb_ref: ref, stock_kind: kind, inventory_item_id: itemId, item_name: item.name };
}

// ── Templates ─────────────────────────────────────────────────────────────────────────────

const classical = LIB.formulas.map((f) => ({
  id: `lib:${f.key}`, source: 'library', name: f.name, english: f.english, form: f.form,
  items: f.items.map((i) => ({ herb: i.herb, amount: i.amount })), notes: 'Classical composition for reference; adjust to the patient.',
}));

async function templates(db) {
  let own = [];
  try {
    ({ rows: own } = await db.query('SELECT id, name, form, items, notes FROM herbal_formula_templates WHERE archived_at IS NULL ORDER BY name'));
  } catch (e) { if (e.code !== '42P01') throw e; }
  return [...own.map((t) => ({ ...t, source: 'practice' })), ...classical];
}

async function addTemplate(db, body, userId) {
  const name = clean(body.name, 120);
  if (!name) throw err(400, 'Name the formula.');
  const form = FORM_KEYS.includes(body.form) ? body.form : 'decoction';
  const items = await resolveItems(db, body.items, form);
  const { rows: [row] } = await db.query(
    'INSERT INTO herbal_formula_templates (name, form, items, notes, created_by) VALUES ($1,$2,$3,$4,$5) RETURNING id, name, form, items, notes',
    [name, form, JSON.stringify(items.map((i) => ({ herb: i.ref, amount: i.amount }))), clean(body.notes), UUID.test(String(userId)) ? userId : null]);
  return { ...row, source: 'practice' };
}

async function archiveTemplate(db, id) {
  const { rowCount } = await db.query('UPDATE herbal_formula_templates SET archived_at = now() WHERE id = $1 AND archived_at IS NULL', [id]);
  if (!rowCount) throw err(404, 'Formula not found.');
}

// ── Checks ────────────────────────────────────────────────────────────────────────────────

/** Resolve [{herb, amount}] to a snapshot of each herb, in the form's unit. */
async function resolveItems(db, raw, form) {
  if (!Array.isArray(raw) || !raw.length) throw err(400, 'Add at least one herb.');
  if (raw.length > 40) throw err(400, 'A formula can have up to 40 herbs.');
  const unit = FORMS[form].unit;
  const out = [];
  for (const it of raw) {
    const herb = await findHerb(db, it && it.herb);
    if (!herb) throw err(400, `Unknown herb: ${String(it && it.herb).slice(0, 60)}`);
    const amount = Number(it.amount);
    if (!Number.isFinite(amount) || amount <= 0 || amount > 500) throw err(400, `Enter a daily amount for ${herb.name} (more than 0, up to 500 ${unit}).`);
    out.push({ ref: herb.ref, name: herb.name, latin: herb.latin || null, common: herb.common || null, system: herb.system, amount: round(amount), unit });
  }
  return out;
}

/**
 * Safety checks for a formula. Pure: give it the resolved herbs (from findHerb) alongside the
 * items, and the patient's current medicine names.
 *
 * @returns {Array<{level: 'stop'|'caution'|'info', herb: string|null, code: string, text: string}>}
 */
function check({ items, herbsByRef, form, ratio, medicines = [] }) {
  const out = [];
  const add = (level, herb, code, text) => out.push({ level, herb, code, text });
  const meds = medicines.map((m) => String(m || '').toLowerCase()).filter(Boolean);
  const seen = new Map();
  const formInfo = FORMS[form];
  const granuleRatio = form === 'granules' ? (Number(ratio) > 0 ? Number(ratio) : formInfo.defaultRatio) : null;

  for (const it of items) {
    const h = herbsByRef.get(it.ref);
    if (!h) continue;
    if (seen.has(it.ref)) add('caution', h.name, 'duplicate', `${h.name} is in the formula twice.`);
    seen.set(it.ref, h);
    if (h.restricted) add('stop', h.name, 'restricted', h.restricted);
    if (h.toxic) add('caution', h.name, 'toxic', `${h.name} is toxic if misused.${h.notes ? ` ${h.notes}` : ''}`);
    else if (h.hepatotoxic) add('caution', h.name, 'liver', `${h.name}: ${h.notes || 'liver injury has been reported.'}`);
    else if (h.notes) add('info', h.name, 'note', `${h.name}: ${h.notes}`);
    if (h.pregnancy === 'avoid') add('caution', h.name, 'pregnancy', `${h.name}: avoid in pregnancy.`);
    else if (h.pregnancy === 'caution') add('info', h.name, 'pregnancy', `${h.name}: use with caution in pregnancy.`);

    // Dose range. Granules are compared as raw-herb equivalent (granule grams × ratio).
    const d = h.dose;
    if (d && (d.min != null || d.max != null)) {
      const sameUnit = d.unit === formInfo.unit;
      if (!sameUnit) {
        add('info', h.name, 'dose_unknown', `${h.name}: the usual range is given for ${d.unit === 'g' ? 'raw herb' : 'liquid extract'}, so it is not checked for ${formInfo.label.toLowerCase()}.`);
      } else {
        const equiv = granuleRatio ? it.amount * granuleRatio : it.amount;
        const range = `${d.min ?? '?'}–${d.max ?? '?'} ${d.unit} a day${d.basis ? ` (${d.basis})` : ''}`;
        const said = granuleRatio ? `${it.amount} g of granules (about ${round(equiv)} g raw at ${granuleRatio}:1)` : `${it.amount} ${it.unit}`;
        if (d.max != null && equiv > d.max * 2) add('stop', h.name, 'dose_high', `${h.name}: ${said} a day is more than twice the usual maximum (${range}).`);
        else if (d.max != null && equiv > d.max) add('caution', h.name, 'dose_high', `${h.name}: ${said} a day is above the usual range (${range}).`);
        else if (d.min != null && equiv < d.min) add('info', h.name, 'dose_low', `${h.name}: ${said} a day is below the usual range (${range}).`);
      }
    }

    // Interactions with the patient's current medicines.
    for (const g of h.interacts || []) {
      const group = LIB.interactionGroups[g];
      if (!group) continue;
      const hit = meds.filter((m) => group.drugs.some((drug) => m.includes(drug)));
      if (hit.length) {
        add('caution', h.name, 'interaction', `${h.name} with ${[...new Set(hit)].slice(0, 3).join(', ')}: ${group.note}`);
      }
    }
  }

  for (const pair of LIB.incompatible) {
    if (pair.herbs.every((k) => seen.has(k))) add('stop', null, 'incompatible', pair.text);
  }
  const rank = { stop: 0, caution: 1, info: 2 };
  return out.sort((a, b) => rank[a.level] - rank[b.level]);
}

async function currentMedicines(db, patientId) {
  try {
    const { rows } = await db.query(
      `SELECT medication_name FROM prescriptions
        WHERE patient_id = $1 AND cancelled_date IS NULL
          AND COALESCE(lower(status), 'active') NOT IN ('cancelled', 'discontinued', 'completed', 'expired', 'inactive', 'stopped')`,
      [patientId]);
    return rows.map((r) => r.medication_name).filter(Boolean);
  } catch (e) { if (e.code === '42P01' || e.code === '42703') return []; throw e; }
}

async function checkFormula(db, { items: raw, form, granule_ratio: ratio, patientId }) {
  const f = FORM_KEYS.includes(form) ? form : 'decoction';
  const items = await resolveItems(db, raw, f);
  const herbsByRef = new Map();
  for (const it of items) herbsByRef.set(it.ref, await findHerb(db, it.ref));
  const medicines = patientId ? await currentMedicines(db, patientId) : [];
  return { items, warnings: check({ items, herbsByRef, form: f, ratio, medicines }), medicines };
}

// ── Patient formulas ──────────────────────────────────────────────────────────────────────

const SELECT_FORMULA = `SELECT f.*,
    NULLIF(TRIM(COALESCE(u.first_name,'') || ' ' || COALESCE(u.last_name,'')), '') AS prescribed_by_name,
    NULLIF(TRIM(COALESCE(d.first_name,'') || ' ' || COALESCE(d.last_name,'')), '') AS dispensed_by_name
  FROM herbal_formulas f
  LEFT JOIN public.users u ON u.id = f.prescribed_by
  LEFT JOIN public.users d ON d.id = f.dispensed_by`;

async function listForPatient(db, patientId, { all = false } = {}) {
  const { rows } = await db.query(
    `${SELECT_FORMULA} WHERE f.patient_id = $1 ${all ? '' : "AND f.status <> 'voided'"} ORDER BY f.created_at DESC`, [patientId]);
  return rows;
}

async function getFormula(db, id) {
  if (!UUID.test(String(id))) throw err(400, 'Invalid id.');
  const { rows: [row] } = await db.query(`${SELECT_FORMULA} WHERE f.id = $1`, [id]);
  if (!row) throw err(404, 'Formula not found.');
  return row;
}

function fields(body) {
  const form = FORM_KEYS.includes(body.form) ? body.form : 'decoction';
  const days = Number(body.days == null ? 7 : body.days);
  if (!Number.isInteger(days) || days < 1 || days > 365) throw err(400, 'Enter the number of days (1 to 365).');
  let ratio = null;
  if (form === 'granules') {
    ratio = body.granule_ratio == null || body.granule_ratio === '' ? FORMS.granules.defaultRatio : Number(body.granule_ratio);
    if (!Number.isFinite(ratio) || ratio < 1 || ratio > 20) throw err(400, 'Enter a granule ratio between 1 and 20.');
  }
  return { form, days, ratio, name: clean(body.name, 160) || 'Herbal formula', directions: clean(body.directions) };
}

function needsAck(warnings, body) {
  const stops = warnings.filter((w) => w.level === 'stop');
  if (stops.length && body.acknowledge !== true) {
    throw err(409, 'This formula has serious warnings. Review them and confirm to continue.', { warnings });
  }
}

async function createFormula(db, patientId, body, userId) {
  const f = fields(body);
  const { items, warnings } = await checkFormula(db, { items: body.items, form: f.form, granule_ratio: f.ratio, patientId });
  const finalise = body.finalise === true;
  if (finalise) needsAck(warnings, body);
  const { rows: [row] } = await db.query(
    `INSERT INTO herbal_formulas (patient_id, name, form, granule_ratio, days, directions, items, warnings, status, prescribed_by, finalised_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
    [patientId, f.name, f.form, f.ratio, f.days, f.directions, JSON.stringify(items), JSON.stringify(warnings),
      finalise ? 'final' : 'draft', UUID.test(String(userId)) ? userId : null, finalise ? new Date() : null]);
  return getFormula(db, row.id);
}

async function updateFormula(db, id, body) {
  const cur = await getFormula(db, id);
  if (cur.status !== 'draft') throw err(409, 'Only a draft can be changed. Void it and make a new one.');
  const f = fields({ ...cur, granule_ratio: cur.granule_ratio, ...body });
  const { items, warnings } = await checkFormula(db, { items: body.items || cur.items.map((i) => ({ herb: i.ref, amount: i.amount })), form: f.form, granule_ratio: f.ratio, patientId: cur.patient_id });
  const finalise = body.finalise === true;
  if (finalise) needsAck(warnings, body);
  await db.query(
    `UPDATE herbal_formulas SET name = $2, form = $3, granule_ratio = $4, days = $5, directions = $6, items = $7, warnings = $8,
            status = $9, finalised_at = $10, updated_at = now() WHERE id = $1`,
    [id, f.name, f.form, f.ratio, f.days, f.directions, JSON.stringify(items), JSON.stringify(warnings),
      finalise ? 'final' : 'draft', finalise ? new Date() : null]);
  return getFormula(db, id);
}

/** Dispense a finalised formula: deduct days × daily amount of each stocked herb. */
async function dispense(db, id, userId) {
  const cur = await getFormula(db, id);
  if (cur.status !== 'final') throw err(409, cur.status === 'dispensed' ? 'Already dispensed.' : 'Finalise the formula before dispensing it.');
  const kind = STOCK_KIND[cur.form];
  await db.query('BEGIN');
  try {
    const lines = [];
    const short = [];
    for (const it of cur.items) {
      const qty = round(Number(it.amount) * cur.days);
      const { rows: [link] } = await db.query(
        `SELECT i.* FROM herb_stock_links l JOIN inventory_items i ON i.id = l.inventory_item_id
          WHERE l.herb_ref = $1 AND l.stock_kind = $2 FOR UPDATE OF i`, [it.ref, kind]);
      if (!link) { lines.push({ ref: it.ref, name: it.name, qty, unit: it.unit, stocked: false }); continue; }
      const onHand = Number(link.quantity_on_hand);
      const info = unitInfo(link.unit_of_measure) || { factor: 1 };
      const stockQty = Math.round((qty / info.factor) * 1000) / 1000; // in the item's own unit
      if (onHand < stockQty) short.push(`${it.name}: ${qty} ${it.unit} needed, ${onHand} ${link.unit_of_measure} on hand (${link.name})`);
      lines.push({ ref: it.ref, name: it.name, qty, stockQty, unit: it.unit, stocked: true, item: link });
    }
    if (short.length) throw err(409, `Not enough stock: ${short.join('; ')}.`, { short });
    const movements = [];
    for (const l of lines) {
      if (!l.stocked) continue;
      const balance = Math.round((Number(l.item.quantity_on_hand) - l.stockQty) * 1000) / 1000;
      await db.query('UPDATE inventory_items SET quantity_on_hand = $1, updated_by = $2 WHERE id = $3',
        [balance, UUID.test(String(userId)) ? userId : null, l.item.id]);
      const { rows: [mv] } = await db.query('SELECT generate_movement_number() AS num');
      const { rows: [m] } = await db.query(
        `INSERT INTO inventory_stock_movements
           (movement_number, item_id, movement_type, reference_type, reference_id, quantity, unit_cost, movement_date, notes, balance_after, performed_by)
         VALUES ($1,$2,'issue','patient',$3,$4,$5,CURRENT_DATE,$6,$7,$8) RETURNING id, movement_number`,
        [mv.num, l.item.id, cur.patient_id, -l.stockQty, l.item.unit_cost, `Herbal formula: ${cur.name}`, balance, UUID.test(String(userId)) ? userId : null]);
      movements.push({ ref: l.ref, name: l.name, item_id: l.item.id, item_name: l.item.name, qty: l.qty, unit: l.unit, stock_qty: l.stockQty, stock_unit: l.item.unit_of_measure, movement_id: m.id, movement_number: m.movement_number, balance_after: balance });
    }
    const notStocked = lines.filter((l) => !l.stocked).map(({ ref, name, qty, unit }) => ({ ref, name, qty, unit }));
    await db.query(
      `UPDATE herbal_formulas SET status = 'dispensed', dispensed_at = now(), dispensed_by = $2, dispensed_stock = $3, updated_at = now() WHERE id = $1`,
      [id, UUID.test(String(userId)) ? userId : null, JSON.stringify({ movements, notStocked })]);
    await db.query('COMMIT');
    return { formula: await getFormula(db, id), movements, notStocked };
  } catch (e) {
    await db.query('ROLLBACK').catch(() => {});
    throw e;
  }
}

async function voidFormula(db, id, reason, userId) {
  const cur = await getFormula(db, id);
  if (cur.status === 'voided') throw err(409, 'Already voided.');
  await db.query(
    `UPDATE herbal_formulas SET status = 'voided', voided_at = now(), voided_by = $2, void_reason = $3, updated_at = now() WHERE id = $1`,
    [id, UUID.test(String(userId)) ? userId : null, clean(reason, 500) || 'Voided']);
  return getFormula(db, id);
}

/** Totals to make up: daily amount × days, per herb. */
function totals(formula) {
  return (formula.items || []).map((i) => ({ ...i, total: round(Number(i.amount) * formula.days) }));
}

module.exports = {
  LIB, FORMS, STOCK_KIND, herbs, findHerb, addHerb, archiveHerb, stockLinks, setStockLink, unitKind,
  templates, addTemplate, archiveTemplate, check, checkFormula, currentMedicines,
  listForPatient, getFormula, createFormula, updateFormula, dispense, voidFormula, totals,
};
