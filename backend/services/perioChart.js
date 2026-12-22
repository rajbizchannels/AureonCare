/**
 * Gum (periodontal) charting (migration 117).
 *
 * One examination per row; per permanent tooth (FDI 11–48) six sites in the order
 *   0 distobuccal · 1 buccal · 2 mesiobuccal · 3 distolingual · 4 lingual · 5 mesiolingual
 * with probing depth (pd, mm), recession (rec, mm; negative = gingival overgrowth), bleeding on
 * probing (bop), plaque and suppuration (supp), plus tooth mobility (0–3) and furcation (0–3).
 * Clinical attachment level per site = pd + rec.
 */
const { PERMANENT, universalNumber } = require('./clinicalCharts');

const SITES = ['DB', 'B', 'MB', 'DL', 'L', 'ML'];
const err = (status, message) => Object.assign(new Error(message), { statusCode: status });
const round1 = (n) => Math.round(n * 10) / 10;
const pct = (a, b) => (b ? round1((a / b) * 100) : null);

function six(arr, check, what, tooth) {
  if (arr == null) return Array(6).fill(null);
  if (!Array.isArray(arr) || arr.length !== 6) throw err(400, `Tooth ${tooth}: ${what} needs six sites.`);
  return arr.map((v) => {
    if (v === null || v === '' || v === undefined) return null;
    const out = check(v);
    if (out === undefined) throw err(400, `Tooth ${tooth}: ${what} value ${v} is out of range.`);
    return out;
  });
}
const intIn = (lo, hi) => (v) => { const n = Number(v); return Number.isInteger(n) && n >= lo && n <= hi ? n : undefined; };
const bool = (v) => (v === true || v === false ? v : v === 1 || v === '1' ? true : v === 0 || v === '0' ? false : undefined);

/** Checks and normalises the teeth object. */
function validateTeeth(teeth) {
  if (!teeth || typeof teeth !== 'object' || Array.isArray(teeth)) throw err(400, 'teeth must be an object keyed by FDI tooth number.');
  const out = {};
  for (const [tooth, t] of Object.entries(teeth)) {
    if (!PERMANENT.includes(String(tooth))) throw err(400, `Tooth ${tooth} is not a permanent FDI tooth (11–48).`);
    if (!t || typeof t !== 'object') throw err(400, `Tooth ${tooth}: values must be an object.`);
    const row = {
      missing: Boolean(t.missing),
      pd: six(t.pd, intIn(0, 15), 'probing depth', tooth),
      rec: six(t.rec, intIn(-5, 15), 'recession', tooth),
      bop: six(t.bop, bool, 'bleeding', tooth),
      plaque: six(t.plaque, bool, 'plaque', tooth),
      supp: six(t.supp, bool, 'suppuration', tooth),
      mobility: t.mobility == null || t.mobility === '' ? null : intIn(0, 3)(t.mobility),
      furcation: t.furcation == null || t.furcation === '' ? null : intIn(0, 3)(t.furcation),
      note: t.note ? String(t.note).slice(0, 200) : null,
    };
    if (row.mobility === undefined) throw err(400, `Tooth ${tooth}: mobility is 0–3.`);
    if (row.furcation === undefined) throw err(400, `Tooth ${tooth}: furcation is 0–3.`);
    out[tooth] = row;
  }
  return out;
}

/** Summary figures for one examination. */
function summarise(teeth = {}) {
  let sites = 0; let sumPd = 0; let sumCal = 0; let calN = 0; let ge4 = 0; let ge6 = 0; let bopN = 0; let bopYes = 0; let plN = 0; let plYes = 0;
  const deepest = [];
  let present = 0;
  for (const [tooth, t] of Object.entries(teeth)) {
    if (t.missing) continue;
    present += 1;
    (t.pd || []).forEach((pd, i) => {
      if (pd == null) return;
      sites += 1; sumPd += pd;
      if (pd >= 4) ge4 += 1;
      if (pd >= 6) ge6 += 1;
      const rec = t.rec ? t.rec[i] : null;
      if (rec != null) { sumCal += pd + rec; calN += 1; }
      if (pd >= 4) deepest.push({ tooth, universal: universalNumber(tooth), site: SITES[i], pd, cal: rec != null ? pd + rec : null, bop: Boolean(t.bop && t.bop[i]) });
    });
    // A site counts towards bleeding / plaque when it was probed (or marked): unprobed sites are not "no bleeding".
    const probed = (i) => (t.pd && t.pd[i] != null);
    (t.bop || []).forEach((b, i) => { if (b || (b === false && probed(i))) { bopN += 1; if (b) bopYes += 1; } });
    (t.plaque || []).forEach((b, i) => { if (b || (b === false && probed(i))) { plN += 1; if (b) plYes += 1; } });
  }
  deepest.sort((a, b) => b.pd - a.pd);
  return {
    teethCharted: present, sitesMeasured: sites,
    meanPd: sites ? round1(sumPd / sites) : null, meanCal: calN ? round1(sumCal / calN) : null,
    sites4plus: ge4, sites6plus: ge6, pct4plus: pct(ge4, sites),
    bleedingPct: pct(bopYes, bopN), plaquePct: pct(plYes, plN),
    deepest: deepest.slice(0, 12),
  };
}

function compare(cur, prev) {
  if (!prev) return null;
  const d = (k) => (cur[k] != null && prev[k] != null ? round1(cur[k] - prev[k]) : null);
  return { meanPd: d('meanPd'), meanCal: d('meanCal'), sites4plus: d('sites4plus'), sites6plus: d('sites6plus'), bleedingPct: d('bleedingPct'), plaquePct: d('plaquePct') };
}

async function list(db, patientId) {
  const { rows } = await db.query(
    'SELECT * FROM perio_exams WHERE patient_id::text = $1 AND voided_at IS NULL ORDER BY exam_date DESC, created_at DESC', [patientId]);
  return rows.map((r, i) => {
    const s = summarise(r.teeth);
    const prev = rows[i + 1] ? summarise(rows[i + 1].teeth) : null;
    return { id: r.id, exam_date: r.exam_date, notes: r.notes, provider_id: r.provider_id, summary: { ...s, deepest: undefined }, change: compare(s, prev) };
  });
}

async function get(db, id) {
  const { rows: [r] } = await db.query('SELECT * FROM perio_exams WHERE id::text = $1 AND voided_at IS NULL', [id]);
  if (!r) throw err(404, 'Gum chart not found');
  const { rows: [prev] } = await db.query(
    `SELECT * FROM perio_exams WHERE patient_id = $1 AND voided_at IS NULL AND (exam_date, created_at) < ($2, $3)
      ORDER BY exam_date DESC, created_at DESC LIMIT 1`, [r.patient_id, r.exam_date, r.created_at]);
  const s = summarise(r.teeth);
  return { ...r, summary: s, previous: prev ? { id: prev.id, exam_date: prev.exam_date, teeth: prev.teeth, summary: summarise(prev.teeth) } : null, change: prev ? compare(s, summarise(prev.teeth)) : null, sites: SITES };
}

async function create(db, patientId, b, userId) {
  const teeth = validateTeeth(b.teeth || {});
  const date = b.exam_date || new Date().toISOString().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date)) || new Date(date) > new Date(Date.now() + 864e5)) throw err(400, 'The exam date must be a date, not in the future.');
  const { rows: [r] } = await db.query(
    `INSERT INTO perio_exams (patient_id, exam_date, provider_id, teeth, notes, created_by) VALUES ($1, $2, $3, $4, $5, $3) RETURNING id`,
    [patientId, date, userId || null, JSON.stringify(teeth), b.notes ? String(b.notes).slice(0, 4000) : null]);
  return get(db, r.id);
}

async function update(db, id, b) {
  const cur = await get(db, id);
  const teeth = b.teeth !== undefined ? validateTeeth(b.teeth) : cur.teeth;
  await db.query('UPDATE perio_exams SET teeth = $2, notes = $3, exam_date = COALESCE($4, exam_date), updated_at = now() WHERE id = $1',
    [cur.id, JSON.stringify(teeth), b.notes !== undefined ? (b.notes ? String(b.notes).slice(0, 4000) : null) : cur.notes, b.exam_date || null]);
  return get(db, cur.id);
}

async function voidExam(db, id) {
  const { rowCount } = await db.query('UPDATE perio_exams SET voided_at = now() WHERE id::text = $1 AND voided_at IS NULL', [id]);
  if (!rowCount) throw err(404, 'Gum chart not found');
  return { voided: true };
}

module.exports = { SITES, validateTeeth, summarise, compare, list, get, create, update, voidExam };
