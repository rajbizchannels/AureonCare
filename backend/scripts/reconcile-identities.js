#!/usr/bin/env node
// One-off: find (and optionally fix) people whose account and records disagree.
//
// Compares, for every practice, each patient chart with its account (patients.id = users.id),
// and each provider record with its account (providers.id = users.id), on the identity fields
// kept in step by services/identitySync.js: name, date of birth, gender, phone, email, address
// (address, city, state, zip). Provider records carry only name, phone and email.
//
// Which value wins, per field:
//   * one side blank, the other set  -> the set value is copied to the blank side;
//   * both set and different         -> the side updated most recently (updated_at) wins;
//   * an email that another account already uses is never copied onto an account — reported
//     as a conflict for a person to resolve.
//
//   node backend/scripts/reconcile-identities.js            # dry run: report only (default)
//   node backend/scripts/reconcile-identities.js --fix      # apply
//   node backend/scripts/reconcile-identities.js --schema tenant_abc --verbose
//
// Needs migration 127 for date of birth, gender and address on the account; without it those
// fields are skipped. Safe to re-run: a second --fix finds nothing to do.

const path = require('path');
const { FIELDS, PROVIDER_FIELDS, comparable } = require(path.join(__dirname, '..', 'services', 'identitySync.js'));
const { assertSchema } = require(path.join(__dirname, '..', 'db', 'tenantClient.js'));

const blank = (f, v) => comparable(f, v) === '';
const ts = (v) => (v ? new Date(v).getTime() : 0);

/**
 * Decide the per-field changes for one (record, account) pair.
 * Returns { toAccount: {}, toRecord: {}, differences: [{ field, record, account, winner }] }.
 */
function decide(fields, record, account) {
  const toAccount = {}; const toRecord = {}; const differences = [];
  const recordNewer = ts(record.updated_at) >= ts(account.updated_at);
  for (const f of fields) {
    const r = record[f]; const a = account[f];
    if (comparable(f, r) === comparable(f, a)) continue;
    let winner;
    if (blank(f, a)) winner = 'record';
    else if (blank(f, r)) winner = 'account';
    else winner = recordNewer ? 'record' : 'account';
    const value = winner === 'record' ? r : a;
    const v = f === 'date_of_birth' ? comparable(f, value) : (f === 'email' ? comparable(f, value) : value);
    if (winner === 'record') toAccount[f] = v; else toRecord[f] = v;
    differences.push({ field: f, record: comparable(f, r), account: comparable(f, a), winner });
  }
  return { toAccount, toRecord, differences };
}

async function update(db, table, id, values) {
  const keys = Object.keys(values);
  if (!keys.length) return;
  await db.query(`UPDATE ${table} SET ${keys.map((k, i) => `${k} = $${i + 2}`).join(', ')}, updated_at = NOW() WHERE id = $1`,
    [id, ...keys.map((k) => values[k])]);
}

/**
 * @returns { checked, mismatched, fixed, conflicts, rows: [{ kind, schema?, id, differences, conflict? }] }
 */
async function reconcile(pool, { fix = false, schema = null, log = () => {} } = {}) {
  const { rows: cols } = await pool.query(
    `SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'users'`);
  const userCols = new Set(cols.map((c) => c.column_name));
  const chartFields = FIELDS.filter((f) => userCols.has(f));
  const report = { checked: 0, mismatched: 0, fixed: 0, conflicts: 0, rows: [] };

  const emailTaken = async (email, id) => {
    const { rows } = await pool.query('SELECT 1 FROM public.users WHERE LOWER(email) = $1 AND id <> $2 LIMIT 1', [email, id]);
    return rows.length > 0;
  };

  const handle = async (kind, schemaName, table, fields, record, account) => {
    report.checked += 1;
    const d = decide(fields, record, account);
    if (!d.differences.length) return;
    report.mismatched += 1;
    const entry = { kind, schema: schemaName, id: record.id, differences: d.differences };
    if (d.toAccount.email && await emailTaken(d.toAccount.email, account.id)) {
      delete d.toAccount.email;
      entry.conflict = 'the record\'s email is used by another account';
      report.conflicts += 1;
    }
    report.rows.push(entry);
    log(entry);
    if (!fix) return;
    const c = await pool.connect();
    try {
      await c.query('BEGIN');
      await update(c, 'public.users', account.id, d.toAccount);
      await update(c, table, record.id, d.toRecord);
      await c.query('COMMIT');
      report.fixed += 1;
    } catch (err) {
      await c.query('ROLLBACK').catch(() => {});
      entry.conflict = `not fixed: ${err.message}`;
      report.conflicts += 1;
    } finally { c.release(); }
  };

  const userSelect = ['id', 'updated_at', ...chartFields].map((c) => `u.${c} AS u_${c}`).join(', ');
  const split = (row, fields) => {
    const record = { id: row.id, updated_at: row.updated_at };
    const account = { id: row.id, updated_at: row.u_updated_at };
    for (const f of fields) { record[f] = row[f]; account[f] = row[`u_${f}`]; }
    return { record, account };
  };

  // Charts, practice by practice.
  const { rows: tenants } = await pool.query(
    `SELECT schema_name FROM control.tenants WHERE schema_name IS NOT NULL AND ($1::text IS NULL OR schema_name = $1) ORDER BY created_at`,
    [schema]);
  for (const t of tenants) {
    let s;
    try { s = assertSchema(t.schema_name); } catch { continue; }
    let rows;
    try {
      ({ rows } = await pool.query(
        `SELECT p.id, p.updated_at, ${chartFields.map((f) => `p.${f}`).join(', ')}, ${userSelect}
           FROM ${s}.patients p JOIN public.users u ON u.id = p.id`));
    } catch (err) {
      if (err.code === '42P01' || err.code === '3F000') continue;
      throw err;
    }
    for (const row of rows) {
      const { record, account } = split(row, chartFields);
      await handle('patient', s, `${s}.patients`, chartFields, record, account);
    }
  }

  // Provider records (global). Re-read the account after the charts may have changed it.
  if (!schema) {
    const pf = PROVIDER_FIELDS.filter((f) => userCols.has(f));
    const { rows } = await pool.query(
      `SELECT p.id, p.updated_at, ${pf.map((f) => `p.${f}`).join(', ')}, ${['id', 'updated_at', ...pf].map((c) => `u.${c} AS u_${c}`).join(', ')}
         FROM public.providers p JOIN public.users u ON u.id = p.id`);
    for (const row of rows) {
      const { record, account } = split(row, pf);
      await handle('provider', null, 'public.providers', pf, record, account);
    }
  }
  return report;
}

module.exports = { reconcile, decide };

if (require.main === module) {
  const pool = require(path.join(__dirname, '..', 'db.js'));
  const args = process.argv.slice(2);
  const fix = args.includes('--fix');
  const verbose = args.includes('--verbose');
  const si = args.indexOf('--schema');
  const schema = si >= 0 ? args[si + 1] : null;
  (async () => {
    const report = await reconcile(pool, {
      fix, schema,
      log: (e) => {
        if (!verbose && !e.conflict) return;
        const where = e.schema ? `${e.schema} ` : '';
        console.log(`  ${e.kind} ${where}${e.id}: ${e.differences.map((d) => `${d.field} (${d.winner} wins)`).join(', ')}${e.conflict ? `  CONFLICT: ${e.conflict}` : ''}`);
      },
    });
    console.log(`\n${fix ? 'Fixed' : 'Dry run — would fix'}: ${fix ? report.fixed : report.mismatched - report.conflicts} of ${report.mismatched} mismatched record(s); `
      + `${report.checked} checked; ${report.conflicts} conflict(s) need a person.${fix ? '' : ' Re-run with --fix to apply.'}`);
    await pool.end();
    process.exit(0);
  })().catch((err) => { console.error(err); process.exit(1); });
}
