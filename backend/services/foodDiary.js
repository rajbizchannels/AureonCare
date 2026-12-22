/**
 * Patient food diary: what the patient ate, logged in the portal (or by staff), with a nutrient snapshot
 * per line (from the catalogue, the practice's foods, or typed in) and an optional meal photo.
 * The clinician sees it in the patient chart, day by day against the active meal plan's targets,
 * and leaves comments the patient can read.
 */
const MP = require('./mealPlans');
const { encrypt, decryptToBuffer } = require('../utils/messageCrypto');
const { sanitizeImage } = require('../utils/imageSanitize');

const err = (status, message) => Object.assign(new Error(message), { statusCode: status });
const iso = (d) => (d instanceof Date ? d.toISOString().slice(0, 10) : String(d || '').slice(0, 10));
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const UUID = /^[0-9a-f-]{36}$/i;
const PHOTO_MAX = 6 * 1024 * 1024;
const r1 = (v) => Math.round(v * 10) / 10;
const COLS = `id, patient_id, entry_date, meal, entry_time, food_source, food_id, name, quantity_g, serving_note,
  kcal, protein_g, carbs_g, sugar_g, fibre_g, fat_g, sat_fat_g, sodium_mg, notes, hunger_before,
  (photo_ciphertext IS NOT NULL) AS has_photo, logged_by, created_at`;

function range(q = {}) {
  const to = q.to && DATE.test(q.to) ? q.to : new Date().toISOString().slice(0, 10);
  const from = q.from && DATE.test(q.from) ? q.from : iso(new Date(new Date(`${to}T00:00:00Z`).getTime() - 6 * 86400000));
  if (from > to) throw err(400, 'The start date is after the end date.');
  if ((new Date(to) - new Date(from)) / 86400000 > 92) throw err(400, 'Choose at most three months.');
  return { from, to };
}

const num = (v) => (v == null ? null : Number(v));

/** Entries and per-day totals for a period, with the active meal plan's daily targets. */
async function list(db, patientId, q = {}, { forPatient = false } = {}) {
  if (!UUID.test(String(patientId))) throw err(400, 'Invalid patient id.');
  const { from, to } = range(q);
  const { rows } = await db.query(
    `SELECT ${COLS} FROM food_diary_entries WHERE patient_id = $1 AND voided_at IS NULL AND entry_date BETWEEN $2 AND $3
      ORDER BY entry_date DESC, array_position(ARRAY['breakfast','morning_snack','lunch','afternoon_snack','dinner','evening_snack'], meal::text), entry_time NULLS LAST, created_at`,
    [patientId, from, to]);
  const entries = rows.map((r) => ({ ...r, entry_date: iso(r.entry_date), quantity_g: num(r.quantity_g), ...Object.fromEntries(MP.NUTRIENTS.map((k) => [k, num(r[k])])) }));
  const days = {};
  for (const e of entries) {
    const d = (days[e.entry_date] = days[e.entry_date] || { date: e.entry_date, entries: 0, ...Object.fromEntries(MP.NUTRIENTS.map((k) => [k, 0])) });
    d.entries += 1;
    for (const k of MP.NUTRIENTS) if (e[k] != null) d[k] = r1(d[k] + e[k]);
  }
  let targets = null;
  const { rows: [plan] } = await db.query(
    `SELECT id, title, target_kcal, target_protein_g, target_carbs_g, target_fat_g FROM meal_plans
      WHERE patient_id = $1 AND status = 'active' ${forPatient ? 'AND shared_with_patient' : ''} ORDER BY updated_at DESC LIMIT 1`, [patientId]).catch(() => ({ rows: [] }));
  if (plan) targets = { planId: plan.id, title: plan.title, kcal: num(plan.target_kcal), protein_g: num(plan.target_protein_g), carbs_g: num(plan.target_carbs_g), fat_g: num(plan.target_fat_g) };
  const { rows: reviews } = await db.query(
    `SELECT r.id, r.period_start, r.period_end, r.comment, r.share_with_patient, r.reviewed_at, CONCAT(u.first_name, ' ', u.last_name) AS reviewed_by_name
       FROM food_diary_reviews r LEFT JOIN users u ON u.id = r.reviewed_by
      WHERE r.patient_id = $1 AND r.period_end >= $2 AND r.period_start <= $3 ${forPatient ? 'AND r.share_with_patient' : ''}
      ORDER BY r.reviewed_at DESC`, [patientId, from, to]);
  const dayList = Object.values(days).sort((a, b) => (a.date < b.date ? 1 : -1));
  const logged = dayList.length;
  const average = logged ? Object.fromEntries(MP.NUTRIENTS.map((k) => [k, r1(dayList.reduce((s, d) => s + d[k], 0) / logged)])) : null;
  return {
    from, to, entries, days: dayList, daysLogged: logged, average, targets,
    reviews: reviews.map((r) => ({ ...r, period_start: iso(r.period_start), period_end: iso(r.period_end) })),
    meals: MP.MEALS, mealLabels: MP.MEAL_LABELS,
  };
}

async function addEntry(db, patientId, b, { loggedBy = 'patient', userId = null, actor = null } = {}) {
  if (!UUID.test(String(patientId))) throw err(400, 'Invalid patient id.');
  const date = b.entry_date || new Date().toISOString().slice(0, 10);
  if (!DATE.test(String(date)) || new Date(date) > new Date(Date.now() + 864e5)) throw err(400, 'The date must be today or earlier.');
  if (b.entry_time && !/^\d{2}:\d{2}(:\d{2})?$/.test(String(b.entry_time))) throw err(400, 'The time must be HH:MM.');
  const hunger = b.hunger_before === '' || b.hunger_before == null ? null : Number(b.hunger_before);
  if (hunger != null && !(Number.isInteger(hunger) && hunger >= 0 && hunger <= 10)) throw err(400, 'Hunger is 0 to 10.');
  // A line from a food in the catalogue or the practice's list, or typed in (nutrients optional).
  const source = b.food_source || (b.food_id ? 'catalogue' : 'free');
  let line;
  if (source === 'free') {
    if (!String(b.name || '').trim()) throw err(400, 'Say what you ate.');
    const grams = b.quantity_g === '' || b.quantity_g == null ? null : Number(b.quantity_g);
    if (grams != null && !(grams > 0 && grams <= 5000)) throw err(400, 'The amount is 1 to 5000 g.');
    line = { food_source: 'free', food_id: null, name: String(b.name).trim().slice(0, 200), quantity_g: grams, serving_note: b.serving_note ? String(b.serving_note).slice(0, 120) : null };
    for (const k of MP.NUTRIENTS) line[k] = null;
  } else {
    const it = await MP.buildItem(db, { ...b, meal: MP.MEALS.includes(b.meal) ? b.meal : 'breakfast', day_number: 0, food_source: source });
    line = { food_source: it.food_source, food_id: it.food_id, name: String(it.name).slice(0, 200), quantity_g: it.quantity_g, serving_note: it.serving_note ? String(it.serving_note).slice(0, 120) : null };
    for (const k of MP.NUTRIENTS) line[k] = it[k];
  }
  const meal = b.meal || 'breakfast';
  if (!MP.MEALS.includes(meal)) throw err(400, `meal is one of ${MP.MEALS.join(', ')}.`);
  let photo = null;
  if (b.photoBase64) {
    const raw = Buffer.from(String(b.photoBase64).replace(/^data:[^,]*,/, ''), 'base64');
    await require('./fileSecurity').screenImage({ db, bytes: raw, fileName: 'food-photo', actor: actor || (userId ? { id: userId, role: loggedBy === 'patient' ? 'patient' : 'staff' } : { id: patientId, role: 'patient' }) });
    const img = sanitizeImage(raw, { maxBytes: PHOTO_MAX });
    photo = { ...encrypt(img.bytes), mime: img.mime, size: img.bytes.length };
  }
  const { rows: [row] } = await db.query(
    `INSERT INTO food_diary_entries (patient_id, entry_date, meal, entry_time, food_source, food_id, name, quantity_g, serving_note,
        kcal, protein_g, carbs_g, sugar_g, fibre_g, fat_g, sat_fat_g, sodium_mg, notes, hunger_before,
        photo_mime, photo_size, photo_ciphertext, photo_iv, photo_tag, logged_by, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26) RETURNING ${COLS}`,
    [patientId, date, meal, b.entry_time || null, line.food_source, line.food_id, line.name, line.quantity_g, line.serving_note,
      ...MP.NUTRIENTS.map((k) => line[k]), b.notes ? String(b.notes).slice(0, 2000) : null, hunger,
      photo && photo.mime, photo && photo.size, photo && photo.ciphertext, photo && photo.iv, photo && photo.tag, loggedBy, userId]);
  return row;
}

/** Void an entry. A patient may only remove what they logged themselves. */
async function removeEntry(db, patientId, id, { patientOnly = false } = {}) {
  if (!UUID.test(String(id))) throw err(400, 'Invalid entry id.');
  const { rowCount } = await db.query(
    `UPDATE food_diary_entries SET voided_at = now() WHERE id = $1 AND patient_id = $2 AND voided_at IS NULL ${patientOnly ? "AND logged_by = 'patient'" : ''}`, [id, patientId]);
  if (!rowCount) throw err(404, 'Entry not found');
}

async function photo(db, patientId, id) {
  if (!UUID.test(String(id))) throw err(400, 'Invalid entry id.');
  const { rows: [r] } = await db.query(
    'SELECT photo_mime, photo_ciphertext, photo_iv, photo_tag FROM food_diary_entries WHERE id = $1 AND patient_id = $2 AND voided_at IS NULL', [id, patientId]);
  if (!r || !r.photo_ciphertext) throw err(404, 'Photo not found');
  return { mime: r.photo_mime, bytes: decryptToBuffer({ ciphertext: r.photo_ciphertext, iv: r.photo_iv, tag: r.photo_tag }) };
}

async function addReview(db, patientId, b, userId) {
  if (!UUID.test(String(patientId))) throw err(400, 'Invalid patient id.');
  const { from, to } = range({ from: b.period_start, to: b.period_end });
  const comment = String(b.comment || '').trim();
  if (!comment) throw err(400, 'Write a comment.');
  const { rows: [r] } = await db.query(
    `INSERT INTO food_diary_reviews (patient_id, period_start, period_end, comment, share_with_patient, reviewed_by)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`, [patientId, from, to, comment.slice(0, 4000), b.share_with_patient !== false, userId || null]);
  return r;
}

module.exports = { list, addEntry, removeEntry, photo, addReview, PHOTO_MAX };
