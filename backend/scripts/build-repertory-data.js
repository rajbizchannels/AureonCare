#!/usr/bin/env node
/**
 * Rebuild data/homeopathy/repertories/* from OOREP's SQL dump (GPL v3; see LICENSE.md there).
 *   node backend/scripts/build-repertory-data.js /path/to/oorep.sql.gz
 * Writes publicum.tsv.gz and kent-de.tsv.gz (id, chapter, path, |abbr:grade|…|), remedies.tsv and
 * chapters.json. Rubrics with no remedies (pure headings) are left out.
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const src = process.argv[2];
if (!src) { console.error('Usage: build-repertory-data.js <oorep.sql.gz>'); process.exit(1); }
const OUT = path.join(__dirname, '..', 'data', 'homeopathy', 'repertories');
const REPS = ['publicum', 'kent-de'];

const lines = zlib.gunzipSync(fs.readFileSync(src)).toString('utf8').split('\n');
const tables = {};
let current = null;
for (const l of lines) {
  if (current) { if (l === '\\.') current = null; else tables[current].push(l.split('\t')); continue; }
  const m = /^COPY public\.(\w+) /.exec(l);
  if (m) { current = m[1]; tables[current] = []; }
}
const rem = new Map(tables.remedy.map(([id, abbr, name]) => [id, { abbr, name }]));
const chap = new Map(tables.chapter.map(([a, id, text]) => [`${a}|${id}`, text]));
const byRubric = new Map(); const used = new Set();
for (const [a, rid, remid, w] of tables.rubricremedy) {
  if (!REPS.includes(a)) continue;
  const k = `${a}|${rid}`;
  if (!byRubric.has(k)) byRubric.set(k, []);
  byRubric.get(k).push({ abbr: rem.get(remid).abbr, grade: Number(w) }); used.add(remid);
}
const chapters = {};
for (const rep of REPS) {
  const out = []; const seen = new Set(); const list = [];
  for (const [a, id, , , chapterId, fullpath] of tables.rubric) {
    if (a !== rep) continue;
    const rs = byRubric.get(`${a}|${id}`);
    if (!rs) continue;
    rs.sort((x, y) => y.grade - x.grade || x.abbr.toLowerCase().localeCompare(y.abbr.toLowerCase()));
    const c = chap.get(`${a}|${chapterId}`);
    if (!seen.has(c)) { seen.add(c); list.push(c); }
    out.push(`${id}\t${c}\t${fullpath}\t|${rs.map((r) => `${r.abbr}:${r.grade}`).join('|')}|`);
  }
  fs.writeFileSync(path.join(OUT, `${rep}.tsv.gz`), zlib.gzipSync(`${out.join('\n')}\n`, { level: 9 }));
  chapters[rep] = { size: out.length, chapters: list };
  console.log(`${rep}: ${out.length} rubrics`);
}
const remedies = [...used].map((id) => rem.get(id)).sort((x, y) => x.abbr.toLowerCase().localeCompare(y.abbr.toLowerCase()));
fs.writeFileSync(path.join(OUT, 'remedies.tsv'), `${remedies.map((r) => `${r.abbr}\t${r.name}`).join('\n')}\n`);
fs.writeFileSync(path.join(OUT, 'chapters.json'), `${JSON.stringify(chapters, null, 1)}\n`);
console.log(`remedies: ${remedies.length}`);
