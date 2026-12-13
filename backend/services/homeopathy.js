/**
 * Homeopathic remedy library and remedies given to patients.
 *
 * The built-in library (data/homeopathy/remedies.json) holds traditional materia medica
 * keynotes for orientation. A practice can add its own remedies (practice_remedies). What a
 * patient was given is recorded in homeopathic_prescriptions, with the response noted at
 * follow-up. Entries are voided, never deleted, so the history stays intact.
 */
const LIB = require('../data/homeopathy/remedies.json');

const KINGDOMS = Object.keys(LIB.kingdoms);
const RESPONSES = ['better', 'partly_better', 'no_change', 'aggravation', 'worse', 'new_symptoms'];
// Accepts 6C, 30CH, 6X, D12, 1M, 10M, 50M, CM, LM1, Q3, Ø / MT (mother tincture).
const POTENCY_RE = /^(\d{1,4}\s?(C|CH|X|DH|K)|D\s?\d{1,4}|\d{1,3}\s?M|CM|MM|(LM|Q)\s?\d{1,2}|Ø.*|MT|Q)$/i;

const bad = (msg) => Object.assign(new Error(msg), { statusCode: 400 });
const clean = (v, max = 2000) => (v == null ? null : String(v).trim().slice(0, max) || null);

function normalisePotency(p) {
  const s = String(p || '').trim();
  if (!s || s.length > 30 || !POTENCY_RE.test(s)) throw bad('Enter a potency such as 6C, 30C, 200C, 1M, 6X, D12, LM1 or Ø.');
  return /^ø|^mt$/i.test(s) ? 'Ø' : s.replace(/\s+/g, '').toUpperCase();
}

const builtIn = LIB.remedies.map((r) => ({ ...r, source: 'library' }));

async function remedies(db, { q, kingdom } = {}) {
  let custom = [];
  try {
    ({ rows: custom } = await db.query(
      `SELECT id, abbr, name, common_name AS common, kingdom, keynotes
         FROM practice_remedies WHERE archived_at IS NULL ORDER BY name`));
  } catch (e) { if (e.code !== '42P01') throw e; }
  let all = [...custom.map((r) => ({ ...r, source: 'practice' })), ...builtIn];
  if (kingdom) all = all.filter((r) => r.kingdom === kingdom);
  const term = String(q || '').trim().toLowerCase();
  if (term) {
    const score = (r) => {
      const a = r.abbr.toLowerCase(); const n = r.name.toLowerCase(); const c = (r.common || '').toLowerCase();
      if (a === term || a.replace(/\.$/, '') === term.replace(/\.$/, '')) return 0;
      if (n.startsWith(term) || a.startsWith(term)) return 1;
      if (c.startsWith(term)) return 2;
      if (n.includes(term) || c.includes(term)) return 3;
      if ((r.keynotes || '').toLowerCase().includes(term)) return 4;
      return 9;
    };
    all = all.map((r) => [score(r), r]).filter(([s]) => s < 9).sort((a, b) => a[0] - b[0] || a[1].name.localeCompare(b[1].name)).map(([, r]) => r);
  } else {
    all.sort((a, b) => a.name.localeCompare(b.name));
  }
  return all;
}

async function findRemedy(db, abbr) {
  const key = String(abbr || '').trim().toLowerCase();
  if (!key) return null;
  return (await remedies(db)).find((r) => r.abbr.toLowerCase() === key) || null;
}

async function addRemedy(db, body, userId) {
  const abbr = clean(body.abbr, 30); const name = clean(body.name, 200);
  if (!abbr || !name) throw bad('A remedy needs an abbreviation and a name.');
  const kingdom = body.kingdom || 'plant';
  if (!KINGDOMS.includes(kingdom)) throw bad('Unknown kingdom.');
  if (builtIn.some((r) => r.abbr.toLowerCase() === abbr.toLowerCase())) throw bad(`${abbr} is already in the library.`);
  try {
    const { rows: [r] } = await db.query(
      `INSERT INTO practice_remedies (abbr, name, common_name, kingdom, keynotes, created_by)
       VALUES ($1,$2,$3,$4,$5,$6) RETURNING id, abbr, name, common_name AS common, kingdom, keynotes`,
      [abbr, name, clean(body.common, 200), kingdom, clean(body.keynotes), userId || null]);
    return { ...r, source: 'practice' };
  } catch (e) {
    if (e.code === '23505') throw bad(`${abbr} is already in your practice's remedies.`);
    throw e;
  }
}

async function archiveRemedy(db, id) {
  const { rowCount } = await db.query('UPDATE practice_remedies SET archived_at = now() WHERE id = $1 AND archived_at IS NULL', [id]);
  if (!rowCount) throw Object.assign(new Error('Remedy not found.'), { statusCode: 404 });
}

async function forPatient(db, patientId, { includeVoided = false } = {}) {
  const { rows } = await db.query(
    `SELECT h.*, NULLIF(TRIM(COALESCE(u.first_name,'') || ' ' || COALESCE(u.last_name,'')), '') AS prescribed_by_name
       FROM homeopathic_prescriptions h LEFT JOIN public.users u ON u.id = h.prescribed_by
      WHERE h.patient_id = $1 ${includeVoided ? '' : 'AND h.voided_at IS NULL'}
      ORDER BY h.given_on DESC, h.created_at DESC`, [patientId]);
  return rows;
}

async function prescribe(db, patientId, body, userId) {
  const { rows: [p] } = await db.query('SELECT id FROM patients WHERE id = $1', [patientId]);
  if (!p) throw Object.assign(new Error('Patient not found.'), { statusCode: 404 });
  const remedy = await findRemedy(db, body.remedy_abbr || body.abbr);
  if (!remedy) throw bad('Choose a remedy from the library, or add it to your practice remedies first.');
  const potency = normalisePotency(body.potency);
  const givenOn = body.given_on || null;
  if (givenOn && !/^\d{4}-\d{2}-\d{2}$/.test(givenOn)) throw bad('given_on must be a date (YYYY-MM-DD).');
  const { rows: [row] } = await db.query(
    `INSERT INTO homeopathic_prescriptions
       (patient_id, remedy_abbr, remedy_name, potency, dose, frequency, duration, instructions, given_on, prescribed_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,COALESCE($9::date, CURRENT_DATE),$10) RETURNING *`,
    [patientId, remedy.abbr, remedy.name, potency, clean(body.dose, 200), clean(body.frequency, 200),
      clean(body.duration, 200), clean(body.instructions), givenOn, userId || null]);
  return row;
}

async function update(db, id, body) {
  const sets = []; const vals = [];
  const set = (col, v) => { vals.push(v); sets.push(`${col} = $${vals.length}`); };
  if ('potency' in body) set('potency', normalisePotency(body.potency));
  for (const k of ['dose', 'frequency', 'duration']) if (k in body) set(k, clean(body[k], 200));
  if ('instructions' in body) set('instructions', clean(body.instructions));
  if ('response' in body) {
    if (body.response != null && !RESPONSES.includes(body.response)) throw bad('Unknown response.');
    set('response', body.response || null);
    set('response_on', body.response ? (body.response_on || new Date().toISOString().slice(0, 10)) : null);
  }
  if ('response_notes' in body) set('response_notes', clean(body.response_notes));
  if (!sets.length) throw bad('Nothing to change.');
  vals.push(id);
  const { rows: [r] } = await db.query(
    `UPDATE homeopathic_prescriptions SET ${sets.join(', ')}, updated_at = now()
      WHERE id = $${vals.length} AND voided_at IS NULL RETURNING *`, vals);
  if (!r) throw Object.assign(new Error('Entry not found.'), { statusCode: 404 });
  return r;
}

async function voidEntry(db, id, userId, reason) {
  const { rows: [r] } = await db.query(
    `UPDATE homeopathic_prescriptions SET voided_at = now(), voided_by = $2, void_reason = $3
      WHERE id = $1 AND voided_at IS NULL RETURNING id`, [id, userId || null, clean(reason, 500)]);
  if (!r) throw Object.assign(new Error('Entry not found.'), { statusCode: 404 });
}

module.exports = {
  LIB, KINGDOMS, RESPONSES, normalisePotency, remedies, findRemedy, addRemedy, archiveRemedy,
  forPatient, prescribe, update, voidEntry,
};
