/**
 * Homeopathic repertory: find rubrics, repertorise a set of them, keep a patient's repertorisations.
 *
 * The built-in starter repertory (data/homeopathy/repertory.json) holds common rubrics with
 * remedies graded 1–3 (plain, italic, bold in the printed repertories). Practices add their own
 * rubrics (practice_rubrics); their remedies must be in the remedy library (built-in or practice).
 *
 * Repertorisation: each chosen rubric has a weight (1–3, default 1) and may be "eliminating"
 * (only remedies in that rubric stay). For every remedy:
 *   score   = Σ grade × weight over the rubrics it appears in
 *   covered = how many chosen rubrics it appears in
 * Method "totality" sorts by score, then covered; "coverage" (Kent's) by covered, then score.
 */
const REP = require('../data/homeopathy/repertory.json');
const H = require('./homeopathy');

const bad = (msg) => Object.assign(new Error(msg), { statusCode: 400 });
const notFound = (msg) => Object.assign(new Error(msg), { statusCode: 404 });
const builtIn = REP.rubrics.map((r) => ({ ...r, source: 'library' }));

async function practiceRubrics(db) {
  try {
    const { rows } = await db.query('SELECT id, chapter, rubric, remedies FROM practice_rubrics WHERE archived_at IS NULL ORDER BY chapter, rubric');
    return rows.map((r) => ({ id: `p:${r.id}`, chapter: r.chapter, rubric: r.rubric, remedies: r.remedies || [], source: 'practice' }));
  } catch (e) { if (e.code === '42P01') return []; throw e; }
}

const words = (s) => String(s || '').toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 1);

/** Rubrics matching every word of q (in chapter or rubric text), optionally in one chapter. */
async function search(db, { q, chapter, remedy, limit = 50 } = {}) {
  let all = [...await practiceRubrics(db), ...builtIn];
  if (chapter) all = all.filter((r) => r.chapter === chapter);
  if (remedy) { const a = String(remedy).toLowerCase(); all = all.filter((r) => r.remedies.some((x) => x.abbr.toLowerCase() === a)); }
  const ws = words(q);
  if (ws.length) {
    all = all.map((r) => {
      const hay = `${r.chapter} ${r.rubric}`.toLowerCase();
      if (!ws.every((w) => hay.includes(w))) return null;
      const starts = r.rubric.toLowerCase().startsWith(ws[0]) ? 0 : 1;
      return [starts, r];
    }).filter(Boolean).sort((a, b) => a[0] - b[0] || a[1].chapter.localeCompare(b[1].chapter)).map(([, r]) => r);
  }
  return { total: all.length, rubrics: all.slice(0, Math.min(Number(limit) || 50, 200)) };
}

async function byIds(db, ids) {
  const custom = await practiceRubrics(db);
  const map = new Map([...custom, ...builtIn].map((r) => [r.id, r]));
  return ids.map((id) => map.get(id) || null);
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
      const a = acc.get(abbr) || { abbr, name: (lib.get(abbr) || {}).name || abbr, score: 0, covered: 0, grades: {} };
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
  const remedies = []; const seen = new Set();
  for (const x of list) {
    const abbr = lib.get(String(x.abbr || '').trim().toLowerCase());
    const grade = Number(x.grade || 1);
    if (!abbr) throw bad(`${x.abbr} is not in the remedy library. Add it there first.`);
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

module.exports = { REP, search, repertorise, addRubric, archiveRubric, save, forPatient, voidOne };
