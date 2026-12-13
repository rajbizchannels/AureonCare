/**
 * Homeopathic repertory: find rubrics, repertorise a set of them, keep a patient's repertorisations.
 *
 * Three repertories, chosen per search:
 *   publicum   Repertorium Publicum (English; Vladimir Polony, 2008), built on Kent's Repertory:
 *              74,481 rubrics, 669 remedies. GPL v3, from the OpenRep / OOREP projects.
 *   kent-de    Kent's Repertory in German (Bildungswerk für therapeutische Berufe / J. Körschgen,
 *              2012): 68,120 rubrics. GPL v3, from the OpenRep fork published on GitHub.
 *   starter    AureonCare's own curated starter set (data/homeopathy/repertory.json), 247 rubrics.
 * The two full repertories live in data/homeopathy/repertories/*.tsv.gz (see LICENSE.md there) and
 * are read into memory the first time they are searched; nothing is stored in the database.
 * Remedies are graded 1–3 (plain, italic, bold in the printed repertory).
 * Practices add their own rubrics (practice_rubrics); they appear in every search.
 *
 * Repertorisation: each chosen rubric has a weight (1–3, default 1) and may be "eliminating"
 * (only remedies in that rubric stay). For every remedy:
 *   score   = Σ grade × weight over the rubrics it appears in
 *   covered = how many chosen rubrics it appears in
 * Method "totality" sorts by score, then covered; "coverage" (Kent's) by covered, then score.
 * Rubrics from different repertories can be combined in one repertorisation.
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const REP = require('../data/homeopathy/repertory.json');
const H = require('./homeopathy');

const bad = (msg) => Object.assign(new Error(msg), { statusCode: 400 });
const notFound = (msg) => Object.assign(new Error(msg), { statusCode: 404 });
const builtIn = REP.rubrics.map((r) => ({ ...r, source: 'library' }));
const DIR = path.join(__dirname, '..', 'data', 'homeopathy', 'repertories');
const CHAPTERS = require('../data/homeopathy/repertories/chapters.json');

const REPERTORIES = {
  publicum: { prefix: 'pu', file: 'publicum.tsv.gz', name: 'Repertorium Publicum', lang: 'en',
    description: "English repertory built on Kent's Repertory of the Homoeopathic Materia Medica (Vladimir Polony, 2008).",
    licence: 'GPL v3 (OpenRep / OOREP).' },
  'kent-de': { prefix: 'kd', file: 'kent-de.tsv.gz', name: 'Kents Repertorium (Deutsch)', lang: 'de',
    description: "Kent's Repertory in German (Bildungswerk für therapeutische Berufe / Joscha Körschgen, 2012).",
    licence: 'GPL v3 (OpenRep fork).' },
  starter: { prefix: null, name: REP.name, lang: 'en', description: REP.note, licence: 'AureonCare.' },
};
const DEFAULT_REPERTORY = 'publicum';
const BY_PREFIX = Object.fromEntries(Object.entries(REPERTORIES).filter(([, v]) => v.prefix).map(([k, v]) => [v.prefix, k]));

// ── Full repertories, loaded once per process ─────────────────────────────────────────────
const loaded = new Map();
function full(key) {
  if (loaded.has(key)) return loaded.get(key);
  const meta = REPERTORIES[key];
  const text = zlib.gunzipSync(fs.readFileSync(path.join(DIR, meta.file))).toString('utf8');
  const ids = []; const chapters = []; const paths = []; const lower = []; const packed = []; const index = new Map();
  for (const line of text.split('\n')) {
    if (!line) continue;
    const [id, chapter, p, rem] = line.split('\t');
    index.set(id, ids.length);
    ids.push(id); chapters.push(chapter); paths.push(p); lower.push(p.toLowerCase()); packed.push(rem);
  }
  const chapterList = [...new Set(chapters)];
  const data = { key, meta, ids, chapters, paths, lower, packed, index, chapterList };
  loaded.set(key, data);
  return data;
}

let remedyNames = null;
function repertoryRemedyNames() {
  if (remedyNames) return remedyNames;
  remedyNames = new Map();
  for (const line of fs.readFileSync(path.join(DIR, 'remedies.tsv'), 'utf8').split('\n')) {
    const [abbr, name] = line.split('\t');
    if (abbr) remedyNames.set(abbr, name);
  }
  return remedyNames;
}

const unpack = (s) => s.slice(1, -1).split('|').filter(Boolean).map((x) => {
  const i = x.lastIndexOf(':');
  return { abbr: x.slice(0, i), grade: Number(x.slice(i + 1)) };
});

function fullRubric(d, i) {
  const p = d.paths[i];
  const chapter = d.chapters[i];
  // The printed path starts with the chapter ("Mind, weeping, ..."); show the rest as the rubric.
  const rubric = p.toLowerCase().startsWith(`${chapter.toLowerCase()}, `) ? p.slice(chapter.length + 2) : p;
  return { id: `${d.meta.prefix}:${d.ids[i]}`, chapter, rubric, remedies: unpack(d.packed[i]), source: d.key };
}

/** The repertories offered, with chapters, for the search screen. */
function catalogue() {
  return Object.entries(REPERTORIES).map(([key, m]) => {
    if (key === 'starter') return { key, name: m.name, lang: m.lang, description: m.description, licence: m.licence, chapters: REP.chapters, size: REP.rubrics.length };
    const c = CHAPTERS[key]; // precomputed, so listing does not load the repertory
    return { key, name: m.name, lang: m.lang, description: m.description, licence: m.licence, chapters: c.chapters, size: c.size };
  });
}

async function practiceRubrics(db) {
  try {
    const { rows } = await db.query('SELECT id, chapter, rubric, remedies FROM practice_rubrics WHERE archived_at IS NULL ORDER BY chapter, rubric');
    return rows.map((r) => ({ id: `p:${r.id}`, chapter: r.chapter, rubric: r.rubric, remedies: r.remedies || [], source: 'practice' }));
  } catch (e) { if (e.code === '42P01') return []; throw e; }
}

const words = (s) => String(s || '').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 1);

function filterList(list, { chapter, remedy, ws }) {
  let all = list;
  if (chapter) all = all.filter((r) => r.chapter === chapter);
  if (remedy) { const a = String(remedy).toLowerCase(); all = all.filter((r) => r.remedies.some((x) => x.abbr.toLowerCase() === a)); }
  if (ws.length) all = all.filter((r) => { const hay = `${r.chapter} ${r.rubric}`.toLowerCase(); return ws.every((w) => hay.includes(w)); });
  return all;
}

/**
 * Rubrics matching every word of q (in chapter or rubric text), optionally in one chapter or
 * holding one remedy. Practice rubrics come first, then the chosen repertory.
 */
async function search(db, { q, chapter, remedy, limit = 50, repertory = DEFAULT_REPERTORY } = {}) {
  if (!REPERTORIES[repertory]) throw bad('Unknown repertory.');
  const max = Math.min(Number(limit) || 50, 200);
  const ws = words(q);
  const mine = filterList(await practiceRubrics(db), { chapter, remedy, ws });
  if (repertory === 'starter') {
    let all = filterList(builtIn, { chapter, remedy, ws });
    if (ws.length) all = all.map((r) => [r.rubric.toLowerCase().startsWith(ws[0]) ? 0 : 1, r]).sort((a, b) => a[0] - b[0] || a[1].chapter.localeCompare(b[1].chapter)).map(([, r]) => r);
    const out = [...mine, ...all];
    return { repertory, total: out.length, rubrics: out.slice(0, max) };
  }
  if (!ws.length && !chapter && !remedy) return { repertory, total: mine.length, rubrics: mine.slice(0, max), hint: 'Type a symptom, or choose a chapter.' };
  const d = full(repertory);
  const needle = remedy ? `|${String(remedy).toLowerCase()}:` : null;
  const hits = [];
  for (let i = 0; i < d.ids.length; i += 1) {
    if (chapter && d.chapters[i] !== chapter) continue;
    const hay = d.lower[i];
    if (ws.length && !ws.every((w) => hay.includes(w))) continue;
    if (needle && !d.packed[i].toLowerCase().includes(needle)) continue;
    hits.push(i);
  }
  // Shorter (more general) rubrics first, then the printed order.
  hits.sort((a, b) => d.paths[a].length - d.paths[b].length || a - b);
  const room = Math.max(0, max - mine.length);
  return { repertory, total: mine.length + hits.length, rubrics: [...mine.slice(0, max), ...hits.slice(0, room).map((i) => fullRubric(d, i))] };
}

async function byIds(db, ids) {
  const custom = await practiceRubrics(db);
  const map = new Map([...custom, ...builtIn].map((r) => [r.id, r]));
  return ids.map((id) => {
    if (map.has(id)) return map.get(id);
    const m = /^([a-z]{2}):(.+)$/.exec(id);
    const key = m && BY_PREFIX[m[1]];
    if (!key) return null;
    const d = full(key);
    const i = d.index.get(m[2]);
    return i === undefined ? null : fullRubric(d, i);
  });
}

/**
 * @param picks [{ id, weight?: 1|2|3, eliminate?: boolean }]
 * @returns { method, rubrics: [{id, chapter, rubric, weight, eliminate}], results: [{abbr, name, score, covered, grades: {rubricId: grade}}] }
 */
async function repertorise(db, picks, method = 'totality') {
  if (!Array.isArray(picks) || !picks.length) throw bad('Choose at least one rubric.');
  if (picks.length > 60) throw bad('Choose at most 60 rubrics.');
  if (!['totality', 'coverage'].includes(method)) throw bad('Method must be totality or coverage.');
  const found = await byIds(db, picks.map((p) => String(p.id)));
  const chosen = [];
  found.forEach((r, i) => {
    if (!r) throw bad(`Unknown rubric ${picks[i].id}.`);
    const w = Number(picks[i].weight || 1);
    if (![1, 2, 3].includes(w)) throw bad('Weight must be 1, 2 or 3.');
    chosen.push({ ...r, weight: w, eliminate: !!picks[i].eliminate });
  });
  const lib = new Map((await H.remedies(db)).map((r) => [r.abbr, r]));
  const acc = new Map();
  for (const r of chosen) {
    for (const { abbr, grade } of r.remedies) {
      const a = acc.get(abbr) || { abbr, name: (lib.get(abbr) || {}).name || repertoryRemedyNames().get(abbr) || abbr, inLibrary: lib.has(abbr), score: 0, covered: 0, grades: {} };
      a.score += grade * r.weight; a.covered += 1; a.grades[r.id] = grade;
      acc.set(abbr, a);
    }
  }
  let results = [...acc.values()];
  for (const r of chosen.filter((x) => x.eliminate)) results = results.filter((a) => a.grades[r.id]);
  results.sort(method === 'coverage'
    ? (x, y) => y.covered - x.covered || y.score - x.score || x.name.localeCompare(y.name)
    : (x, y) => y.score - x.score || y.covered - x.covered || x.name.localeCompare(y.name));
  return {
    method,
    rubrics: chosen.map(({ id, chapter, rubric, weight, eliminate, source }) => ({ id, chapter, rubric, weight, eliminate, source })),
    results: results.slice(0, 40),
  };
}

async function addRubric(db, body, userId) {
  const chapter = String(body.chapter || '').trim().slice(0, 60);
  const rubric = String(body.rubric || '').trim().slice(0, 300);
  if (!chapter || !rubric) throw bad('A rubric needs a chapter and its text.');
  const list = Array.isArray(body.remedies) ? body.remedies : [];
  if (!list.length) throw bad('Add at least one remedy with a grade.');
  const lib = new Map((await H.remedies(db)).map((r) => [r.abbr.toLowerCase(), r.abbr]));
  for (const abbr of repertoryRemedyNames().keys()) if (!lib.has(abbr.toLowerCase())) lib.set(abbr.toLowerCase(), abbr);
  const remedies = []; const seen = new Set();
  for (const x of list) {
    const abbr = lib.get(String(x.abbr || '').trim().toLowerCase());
    const grade = Number(x.grade || 1);
    if (!abbr) throw bad(`${x.abbr} is not a known remedy. Add it to the remedy library first.`);
    if (![1, 2, 3].includes(grade)) throw bad('Grades are 1, 2 or 3.');
    if (!seen.has(abbr)) { seen.add(abbr); remedies.push({ abbr, grade }); }
  }
  const { rows: [r] } = await db.query(
    'INSERT INTO practice_rubrics (chapter, rubric, remedies, created_by) VALUES ($1,$2,$3::jsonb,$4) RETURNING id, chapter, rubric, remedies',
    [chapter, rubric, JSON.stringify(remedies), userId || null]);
  return { id: `p:${r.id}`, chapter: r.chapter, rubric: r.rubric, remedies: r.remedies, source: 'practice' };
}

async function archiveRubric(db, id) {
  const raw = String(id).replace(/^p:/, '');
  const { rowCount } = await db.query('UPDATE practice_rubrics SET archived_at = now() WHERE id = $1 AND archived_at IS NULL', [raw]);
  if (!rowCount) throw notFound('Rubric not found.');
}

async function save(db, patientId, body, userId) {
  const { rows: [p] } = await db.query('SELECT id FROM patients WHERE id = $1', [patientId]);
  if (!p) throw notFound('Patient not found.');
  const out = await repertorise(db, body.rubrics, body.method || 'totality');
  const { rows: [r] } = await db.query(
    `INSERT INTO repertorisations (patient_id, rubrics, results, method, notes, created_by)
     VALUES ($1,$2::jsonb,$3::jsonb,$4,$5,$6) RETURNING *`,
    [patientId, JSON.stringify(out.rubrics), JSON.stringify(out.results.slice(0, 15)), out.method, body.notes ? String(body.notes).slice(0, 4000) : null, userId || null]);
  return r;
}

async function forPatient(db, patientId) {
  const { rows } = await db.query(
    `SELECT r.*, NULLIF(TRIM(COALESCE(u.first_name,'') || ' ' || COALESCE(u.last_name,'')), '') AS created_by_name
       FROM repertorisations r LEFT JOIN public.users u ON u.id = r.created_by
      WHERE r.patient_id = $1 AND r.voided_at IS NULL ORDER BY r.created_at DESC`, [patientId]);
  return rows;
}

async function voidOne(db, id) {
  const { rowCount } = await db.query('UPDATE repertorisations SET voided_at = now() WHERE id = $1 AND voided_at IS NULL', [id]);
  if (!rowCount) throw notFound('Repertorisation not found.');
}

module.exports = { REP, REPERTORIES, DEFAULT_REPERTORY, catalogue, search, repertorise, addRubric, archiveRubric, save, forPatient, voidOne };
