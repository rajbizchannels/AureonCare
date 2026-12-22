// Check the specialty pack translation overlays (backend/data/specialty-packs/i18n/<lang>/<code>.json)
// against the English packs.
//
// Usage:  node backend/scripts/check-pack-translations.js [--verbose] [--strict] [--lang de] [--pack dentistry]
//         npm run check:pack-translations
//
// Reports, per pack and language, how many strings are translated and which are missing
// (missing strings fall back to English at apply time, so they are not an error unless
// --strict). FAILS (exit 1) on:
//   - a key that does not exist in any English version of the pack (a typo, or an item the
//     pack no longer has — the translation would silently never be used)
//   - a value that is empty or not a string
//   - a translation that drops or alters a code or placeholder the English keeps
//     (PHQ-9, A1c, {name}, %s …)
//   - an overlay for a pack or a language that does not exist

const { checkTranslations } = require('../utils/packTranslations');

const args = process.argv.slice(2);
const flag = (n) => args.includes(n);
const opt = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : null; };
const verbose = flag('--verbose');
const strict = flag('--strict');
const onlyLang = opt('--lang');
const onlyPack = opt('--pack');

const report = checkTranslations();
const rows = report.packs.filter((p) => (!onlyLang || p.language === onlyLang) && (!onlyPack || p.code === onlyPack));

let missingTotal = 0;
let errors = report.stray.length;
const byLang = {};
for (const p of rows) {
  const status = p.unknown.length || p.invalid.length ? 'FAIL' : p.missing.length ? 'part' : 'ok  ';
  console.log(`${status}  ${p.language}/${p.code}: ${p.translated}/${p.total} translated`
    + `${p.missing.length ? `, ${p.missing.length} missing` : ''}`
    + `${p.unknown.length ? `, ${p.unknown.length} UNKNOWN` : ''}`
    + `${p.invalid.length ? `, ${p.invalid.length} INVALID` : ''}`);
  p.unknown.forEach((k) => console.log(`        unknown key (not in the English pack): ${k}`));
  p.invalid.forEach((m) => console.log(`        invalid: ${m}`));
  if (verbose) p.missing.forEach((k) => console.log(`        missing: ${k}`));
  missingTotal += p.missing.length;
  errors += p.unknown.length + p.invalid.length;
  const b = (byLang[p.language] = byLang[p.language] || { packs: 0, complete: 0, translated: 0, total: 0 });
  b.packs++; b.translated += p.translated; b.total += p.total;
  if (!p.missing.length && !p.unknown.length && !p.invalid.length) b.complete++;
}
report.stray.forEach((s) => console.log(`FAIL  ${s}`));

console.log('');
for (const [lang, b] of Object.entries(byLang)) {
  console.log(`${lang}: ${b.complete}/${b.packs} packs complete, ${b.translated}/${b.total} strings`);
}
if (errors) {
  console.error(`\n${errors} error(s): fix the keys or values above.`);
  process.exit(1);
}
if (strict && missingTotal) {
  console.error(`\n--strict: ${missingTotal} string(s) missing.`);
  process.exit(1);
}
console.log(`\nNo errors.${missingTotal ? ` ${missingTotal} string(s) fall back to English.` : ''}`);
