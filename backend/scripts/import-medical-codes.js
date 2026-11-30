#!/usr/bin/env node
/**
 * Import ICD-10, CPT or CDT codes into the shared code catalogue (public.medical_codes) from a
 * CSV or Excel file — for releases too large for the platform console (ICD-10-CM: ~74,000 codes).
 *
 *   node backend/scripts/import-medical-codes.js --file codes.xlsx --type CDT \
 *        [--sheet "All CDT Codes"] [--source "ADA CDT 2026"] [--version 2026] [--mode upsert|insert_only] [--dry-run]
 *
 * Database: the usual AC_DB_* / DATABASE_URL variables (as the server). Same rules as the console
 * (services/codeImport.js): flexible headers, validation per type, duplicates keep the first, a
 * code that exists as another type is never overwritten, payer guidance kept under its source.
 * Only import code sets you are licensed to use (CPT: AMA; CDT: ADA).
 */
const path = require('path');

function arg(name, fallback = null) {
  const i = process.argv.indexOf(`--${name}`);
  if (i === -1) return fallback;
  const v = process.argv[i + 1];
  return v && !v.startsWith('--') ? v : true;
}
function loadXlsx() {
  for (const p of ['xlsx', path.join(__dirname, '..', '..', 'frontend', 'node_modules', 'xlsx')]) {
    try { return require(p); } catch (_) { /* try the next */ }
  }
  throw new Error('The xlsx package is not installed (run npm install in frontend/).');
}

(async () => {
  const file = arg('file'); const type = arg('type');
  if (!file || !type) { console.error('Usage: --file <csv|xlsx> --type ICD-10|CPT|CDT [--sheet name] [--source text] [--version text] [--mode upsert|insert_only] [--dry-run]'); process.exit(2); }
  const XLSX = loadXlsx();
  const CI = require('../services/codeImport');
  const wb = XLSX.readFile(path.resolve(file), { raw: false });
  const sheet = arg('sheet') || wb.SheetNames.find((n) => (XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, defval: '' })[0] || []).some((h) => /code/i.test(String(h)))) || wb.SheetNames[0];
  const rows = XLSX.utils.sheet_to_json(wb.Sheets[sheet], { defval: '', raw: false });
  const source = arg('source'); const version = arg('version'); const mode = arg('mode', 'upsert'); const dryRun = Boolean(arg('dry-run', false));
  const { records, skipped, duplicates, columns } = CI.normaliseRows(type, rows, { source });
  console.log(`Sheet "${sheet}": ${rows.length} rows → ${records.length} valid codes, ${skipped.length} skipped, ${duplicates} duplicates.`);
  console.log('Columns:', JSON.stringify(columns));
  const pool = require('../db');
  const total = { inserted: 0, updated: 0, unchanged: 0, otherType: [] };
  for (let i = 0; i < records.length; i += 5000) {
    const out = await CI.importRecords(pool, type, records.slice(i, i + 5000), {
      source, version, mode, dryRun, filename: path.basename(file), skipped: i === 0 ? skipped : [], duplicates: i === 0 ? duplicates : 0,
    });
    total.inserted += out.inserted; total.updated += out.updated; total.unchanged += out.unchanged; total.otherType.push(...out.otherType);
    process.stdout.write(`  ${Math.min(i + 5000, records.length)}/${records.length}\r`);
  }
  console.log(`\n${dryRun ? 'Dry run — nothing saved. Would add' : 'Added'} ${total.inserted}, ${dryRun ? 'would update' : 'updated'} ${total.updated}, unchanged ${total.unchanged}${total.otherType.length ? `, ${total.otherType.length} left alone (another type)` : ''}.`);
  for (const s of skipped.slice(0, 20)) console.log(`  skipped row ${s.row}${s.code ? ` (${s.code})` : ''}: ${s.reason}`);
  await pool.end();
})().catch((e) => { console.error(e.message); process.exit(1); });
