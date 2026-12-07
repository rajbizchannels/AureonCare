/**
 * Seals integration secrets still stored in plain text (written before encryption at rest):
 * OAuth tokens, client secrets, API keys and passwords of connected services. Idempotent: sealed values
 * are skipped. Run by `npm run secrets:encrypt` and, so production needs no manual step, by the daily
 * reminders cron (routes/cron.js).
 */
const { seal, isSealed, sealSettings, COLUMNS, JSON_KEYS } = require('../utils/secretBox');

const TENANT_TABLES = ['telehealth_provider_settings', 'backup_provider_settings', 'vendor_integration_settings'];
const ident = (s) => `"${String(s).replace(/"/g, '""')}"`;

async function columnsOf(client, schema, table) {
  const { rows } = await client.query(
    'SELECT column_name FROM information_schema.columns WHERE table_schema = $1 AND table_name = $2', [schema, table]);
  return new Set(rows.map((r) => r.column_name));
}

async function sealTable(client, schema, table, DRY) {
  const cols = await columnsOf(client, schema, table);
  if (!cols.size) return 0;
  const secretCols = (COLUMNS[table] || []).filter((c) => cols.has(c));
  const hasSettings = cols.has('settings');
  const pick = ['id', ...secretCols, ...(hasSettings ? ['settings'] : [])];
  const { rows } = await client.query(`SELECT ${pick.map(ident).join(', ')} FROM ${ident(schema)}.${ident(table)}`);
  let changed = 0;
  for (const r of rows) {
    const sets = []; const vals = [];
    for (const c of secretCols) {
      if (r[c] !== null && r[c] !== '' && !isSealed(r[c])) { vals.push(seal(r[c])); sets.push(`${ident(c)} = $${vals.length}`); }
    }
    if (hasSettings && r.settings && typeof r.settings === 'object' && !Array.isArray(r.settings)
      && JSON_KEYS.some((k) => r.settings[k] !== undefined && r.settings[k] !== null && r.settings[k] !== '' && !isSealed(r.settings[k]))) {
      vals.push(JSON.stringify(sealSettings(r.settings))); sets.push(`settings = $${vals.length}::jsonb`);
    }
    if (!sets.length) continue;
    changed += 1;
    if (!DRY) {
      vals.push(r.id);
      await client.query(`UPDATE ${ident(schema)}.${ident(table)} SET ${sets.join(', ')} WHERE id = $${vals.length}`, vals);
    }
  }
  return changed;
}


/** Seal every practice's plain secrets. Returns { rows, byTable }. */
async function sealAll(pool, { dry = false } = {}) {
  const client = await pool.connect();
  const byTable = {};
  try {
    const { rows: tenants } = await client.query("SELECT schema_name FROM control.tenants WHERE status = 'active' ORDER BY 1");
    for (const t of [{ schema_name: 'template' }, ...tenants]) {
      for (const table of TENANT_TABLES) {
        const n = await sealTable(client, t.schema_name, table, dry);
        if (n) byTable[`${t.schema_name}.${table}`] = n;
      }
    }
    const n = await sealTable(client, 'public', 'social_auth', dry);
    if (n) byTable['public.social_auth'] = n;
  } finally { client.release(); }
  return { rows: Object.values(byTable).reduce((a, b) => a + b, 0), byTable };
}

module.exports = { sealAll };
