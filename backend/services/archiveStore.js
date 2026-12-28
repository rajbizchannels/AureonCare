// Archive storage, one schema per practice.
//
// The archive database (archiveDb.js, opt-in with AC_ARCH_URI) used to hold every practice's
// archived rows in the same public tables, with one shared archive_metadata list, so a practice's
// admin could list and browse other practices' archives, and deleting an archive's data truncated
// those tables for everyone. Now each practice has its own schema in the archive database:
//
//   arch_<tenant schema>.archive_metadata   one row per archive (name, modules, counts, status)
//   arch_<tenant schema>.archived_rows      one row per archived record, encrypted
//
// The schema name is derived on the server from the practice's tenant schema (req.tenant), never
// from the request, and every statement names it explicitly, so no query can reach another
// practice's archive. Rows are sealed with AES-256-GCM (utils/messageCrypto.js, the key that
// protects messages and backups), so the archive database never holds readable patient data.
//
// An archive is a COPY: nothing is removed from the practice's live tables. Restoring puts
// rows that are missing back into the practice's own schema; rows still present are left alone.

const crypto = require('crypto');
const { archivePool, archiveConfigured } = require('../archiveDb');
const { encrypt, decryptToBuffer } = require('../utils/messageCrypto');

const SAFE = /^[a-z_][a-z0-9_]{0,57}$/;
const PAGE = 1000;

// What can be archived, by module. Only tables that exist in the practice's own schema are used:
// shared reference tables in public (medications, pharmacies, laboratories, drug data) belong to
// every practice and are never archived per practice.
const MODULES = {
  patient_management: { name: 'Patient Management', description: 'Patient records, allergies, portal sessions, pharmacy preferences, consent forms, and enrollments',
    tables: ['patients', 'patient_allergies', 'patient_portal_sessions', 'patient_pharmacies', 'patient_consent_forms', 'patient_offering_enrollments'] },
  appointments: { name: 'Appointments', description: 'Appointment scheduling, types, reminders, waitlist, recurring, and provider availability',
    tables: ['appointments', 'appointment_reminders', 'appointment_waitlist', 'appointment_types', 'appointment_type_config', 'recurring_appointments', 'doctor_availability', 'doctor_time_off'] },
  medical_records: { name: 'Medical Records', description: 'Medical records, diagnoses, prescriptions, and prescription history',
    tables: ['medical_records', 'diagnosis', 'diagnoses', 'prescriptions', 'prescription_history'] },
  claims_billing: { name: 'Claims & Billing (RCM)', description: 'Insurance claims, claim submissions, payments, denials, pre-approvals, quotes, invoices, coupons, and billing payments',
    tables: ['claims', 'claim_submissions', 'payments', 'payment_postings', 'denials', 'preapprovals', 'billing_quotes', 'billing_quote_items', 'billing_invoices', 'billing_invoice_items', 'billing_coupons', 'billing_payments'] },
  healthcare_offerings: { name: 'Healthcare Offerings', description: 'Healthcare services, packages, pricing, promotions, reviews, and insurance mappings',
    tables: ['healthcare_offerings', 'offering_packages', 'offering_pricing', 'offering_promotions', 'offering_reviews', 'package_offerings', 'offering_insurance_mappings'] },
  lab_pharmacy: { name: 'Lab & Pharmacy', description: 'Lab orders and the e-prescribing queue (shared pharmacy, laboratory and medication lists are not archived)',
    tables: ['lab_orders', 'erx_message_queue'] },
  fhir_resources: { name: 'FHIR Resources', description: 'FHIR R4 resources, tracking, events, and error actions',
    tables: ['fhir_resources', 'fhir_tracking', 'fhir_tracking_events', 'fhir_error_actions'] },
  notifications: { name: 'Notifications', description: 'System notifications and user preferences', tables: ['notifications', 'notification_preferences'] },
  tasks: { name: 'Tasks', description: 'Task management and assignments', tables: ['tasks'] },
  telehealth: { name: 'Telehealth', description: 'Telehealth sessions and provider settings', tables: ['telehealth_sessions', 'telehealth_provider_settings'] },
  audit_logs: { name: 'Audit Logs', description: 'System audit logs and user activity tracking', tables: ['audit_logs'] },
  intake_forms: { name: 'Intake Forms', description: 'Patient intake forms and workflows', tables: ['patient_intake_forms', 'patient_intake_flows'] },
  providers: { name: 'Providers', description: 'Provider booking configuration and backup settings', tables: ['provider_booking_config', 'backup_provider_settings'] },
  campaigns: { name: 'Marketing Campaigns', description: 'Marketing campaigns and booking analytics', tables: ['campaigns', 'booking_analytics'] },
};
const TIMESTAMP_COLUMNS = ['created_at', 'added_date', 'date_created', 'timestamp', 'created', 'date_added'];

const err = (statusCode, message, code) => Object.assign(new Error(message), { statusCode, code });
const q = (id) => `"${id}"`;

function archiveSchemaFor(tenantSchema) {
  const s = String(tenantSchema || '');
  if (!SAFE.test(s) || s === 'public' || s === 'control' || s === 'template') throw err(409, 'This account is not linked to a practice.', 'no_practice');
  return `arch_${s}`;
}

function requireConfigured() {
  if (!archiveConfigured) throw err(503, 'Archive storage is not set up on this server.', 'ARCHIVE_NOT_CONFIGURED');
}

const ready = new Set();
/** Creates the practice's archive schema and its two tables, once per process. */
async function ensureStore(archiveSchema) {
  requireConfigured();
  if (ready.has(archiveSchema)) return;
  const s = q(archiveSchema);
  // One transaction under a lock: two requests at once (the list and the statistics load together)
  // would otherwise both create the tables and one fails on pg_type's unique index.
  const c = await archivePool.connect();
  try {
  await c.query('BEGIN');
  await c.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`archive_store:${archiveSchema}`]);
  await c.query(`CREATE SCHEMA IF NOT EXISTS ${s}`);
  await c.query(`CREATE TABLE IF NOT EXISTS ${s}.archive_metadata (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      practice_id uuid NOT NULL,
      archive_name text NOT NULL,
      description text,
      archived_modules text[] NOT NULL DEFAULT '{}',
      archived_tables text[] NOT NULL DEFAULT '{}',
      record_counts jsonb NOT NULL DEFAULT '{}'::jsonb,
      metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
      status text NOT NULL DEFAULT 'in_progress' CHECK (status IN ('in_progress', 'active', 'restored', 'failed')),
      source text NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'rule')),
      rule_id uuid,
      archived_by text,
      archive_date timestamptz NOT NULL DEFAULT now(),
      restored_at timestamptz,
      restored_by text)`);
  await c.query(`CREATE TABLE IF NOT EXISTS ${s}.archived_rows (
      archive_id uuid NOT NULL REFERENCES ${s}.archive_metadata(id) ON DELETE CASCADE,
      table_name text NOT NULL,
      row_key text NOT NULL,
      payload jsonb NOT NULL,
      archived_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (archive_id, table_name, row_key))`);
  await c.query('COMMIT');
  } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
  ready.add(archiveSchema);
}

const seal = (row) => { const e = encrypt(JSON.stringify(row)); return { c: e.ciphertext, iv: e.iv, tag: e.tag, v: e.keyVersion }; };
const open = (p) => JSON.parse(decryptToBuffer({ ciphertext: p.c, iv: p.iv, tag: p.tag, keyVersion: p.v }).toString('utf8'));

/** The module's tables that exist in the practice's own schema (never public's shared ones). */
async function ownTables(db, tenantSchema, tables) {
  const { rows } = await db.query(
    `SELECT table_name FROM information_schema.tables WHERE table_schema = $1 AND table_type = 'BASE TABLE' AND table_name = ANY($2::text[])`,
    [tenantSchema, tables]);
  const have = new Set(rows.map((r) => r.table_name));
  return tables.filter((t) => have.has(t));
}

async function primaryKey(db, tenantSchema, table) {
  const { rows } = await db.query(
    `SELECT a.attname FROM pg_index i JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = ANY(i.indkey)
      WHERE i.indrelid = $1::regclass AND i.indisprimary ORDER BY array_position(i.indkey::int2[], a.attnum)`,
    [`${q(tenantSchema)}.${q(table)}`]);
  return rows.map((r) => r.attname);
}

async function timestampColumn(db, tenantSchema, table) {
  const { rows } = await db.query(
    `SELECT column_name FROM information_schema.columns WHERE table_schema = $1 AND table_name = $2 AND column_name = ANY($3::text[])`,
    [tenantSchema, table, TIMESTAMP_COLUMNS]);
  const have = new Set(rows.map((r) => r.column_name));
  return TIMESTAMP_COLUMNS.find((c) => have.has(c)) || null;
}

function validModules(modules) {
  if (!Array.isArray(modules) || !modules.length) throw err(400, 'Choose at least one module to archive.');
  const bad = modules.filter((m) => !MODULES[m]);
  if (bad.length) throw err(400, `Unknown modules: ${bad.join(', ')}`);
  return [...new Set(modules)];
}

async function audit(db, user, action, description, values) {
  await db.query(
    `INSERT INTO audit_logs (user_id, user_role, action_type, resource_type, resource_name, action_description, module, new_values, status)
     VALUES ($1, $2, $3, 'archive', $4, $5, 'Settings', $6::jsonb, 'success')`,
    [user && user.id || null, user && user.role || 'system', action, values.archive_name || 'Archive', description, JSON.stringify(values)])
    .catch((e) => console.error('[archive] audit log failed:', e.message));
}

/**
 * Copies the chosen modules of one practice into its archive.
 * ctx: { db (tenant handle), tenantSchema, practiceId, user }
 * opts: { name, description, modules, retentionDays (only rows older than this, by their created date), source, ruleId }
 */
async function createArchive(ctx, opts) {
  const { db, tenantSchema, practiceId, user } = ctx;
  const archiveSchema = archiveSchemaFor(tenantSchema);
  const name = String(opts.name || '').trim();
  if (!name) throw err(400, 'Give the archive a name.');
  const modules = validModules(opts.modules);
  const retentionDays = opts.retentionDays == null || opts.retentionDays === '' ? null : Number(opts.retentionDays);
  if (retentionDays != null && (!Number.isInteger(retentionDays) || retentionDays < 0)) throw err(400, 'Retention must be a whole number of days.');
  await ensureStore(archiveSchema);
  const A = q(archiveSchema);
  const { rows: [meta] } = await archivePool.query(
    `INSERT INTO ${A}.archive_metadata (practice_id, archive_name, description, archived_modules, source, rule_id, archived_by, metadata)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb) RETURNING id, archive_date`,
    [practiceId, name, opts.description || null, modules, opts.source === 'rule' ? 'rule' : 'manual', opts.ruleId || null,
      user && user.id ? String(user.id) : null, JSON.stringify({ retention_days: retentionDays })]);

  const counts = {}; const tables = []; const skipped = []; let total = 0; let bytes = 0;
  try {
    for (const m of modules) {
      for (const table of await ownTables(db, tenantSchema, MODULES[m].tables)) {
        if (tables.includes(table)) continue;
        const pk = await primaryKey(db, tenantSchema, table);
        const tcol = retentionDays != null ? await timestampColumn(db, tenantSchema, table) : null;
        if (retentionDays != null && !tcol) { skipped.push({ table, reason: 'no created date to apply the retention period to' }); continue; }
        const where = tcol ? `WHERE ${q(tcol)} < now() - make_interval(days => $1::int)` : '';
        const order = pk.length ? pk.map(q).join(', ') : '1';
        let n = 0;
        for (let offset = 0; ; offset += PAGE) {
          const params = tcol ? [retentionDays, PAGE, offset] : [PAGE, offset];
          const lim = tcol ? '$2' : '$1'; const off = tcol ? '$3' : '$2';
          const { rows } = await db.query(`SELECT * FROM ${q(tenantSchema)}.${q(table)} ${where} ORDER BY ${order} LIMIT ${lim} OFFSET ${off}`, params);
          if (!rows.length) break;
          const keys = []; const payloads = [];
          for (const r of rows) {
            const json = JSON.stringify(r);
            bytes += json.length;
            keys.push(pk.length ? JSON.stringify(pk.map((c) => r[c])) : crypto.createHash('sha256').update(json).digest('hex'));
            payloads.push(JSON.stringify(seal(r)));
          }
          const ins = await archivePool.query(
            `INSERT INTO ${A}.archived_rows (archive_id, table_name, row_key, payload)
             SELECT $1, $2, k, p FROM unnest($3::text[], $4::jsonb[]) AS u(k, p) ON CONFLICT DO NOTHING`,
            [meta.id, table, keys, payloads]);
          n += ins.rowCount;
          if (rows.length < PAGE) break;
        }
        tables.push(table); counts[table] = n; total += n;
      }
    }
    const metadata = { retention_days: retentionDays, total_records: total, total_size_bytes: bytes, skipped_tables: skipped, encrypted: true };
    await archivePool.query(
      `UPDATE ${A}.archive_metadata SET status = 'active', archived_tables = $2, record_counts = $3::jsonb, metadata = $4::jsonb WHERE id = $1`,
      [meta.id, tables, JSON.stringify(counts), JSON.stringify(metadata)]);
    await audit(db, user, 'archive_create', `Archived ${total} records from ${tables.length} tables (${modules.join(', ')})`,
      { archive_id: meta.id, archive_name: name, modules, total_records: total, source: opts.source || 'manual' });
    return { id: meta.id, archive_name: name, description: opts.description || null, archived_modules: modules, archived_tables: tables,
      record_counts: counts, archive_date: meta.archive_date, status: 'active', record_count: total, table_count: tables.length, size_bytes: bytes, skipped_tables: skipped };
  } catch (e) {
    await archivePool.query(`UPDATE ${A}.archive_metadata SET status = 'failed', metadata = metadata || $2::jsonb WHERE id = $1`,
      [meta.id, JSON.stringify({ error: e.message })]).catch(() => {});
    throw e;
  }
}

const view = (a) => {
  const recordCount = Object.values(a.record_counts || {}).reduce((s, n) => s + Number(n || 0), 0);
  return { ...a, record_count: recordCount, size_bytes: (a.metadata && a.metadata.total_size_bytes) || 0, modules: a.archived_modules };
};

async function listArchives(tenantSchema, { status } = {}) {
  const A = archiveSchemaFor(tenantSchema); await ensureStore(A);
  const { rows } = await archivePool.query(
    `SELECT id, archive_name, description, archived_modules, archived_tables, record_counts, metadata, archive_date, status, source, rule_id,
            archived_by, restored_at, restored_by
       FROM ${q(A)}.archive_metadata WHERE ($1::text IS NULL OR status = $1) ORDER BY archive_date DESC`, [status || null]);
  return rows.map(view);
}

async function getArchive(tenantSchema, id) {
  const A = archiveSchemaFor(tenantSchema); await ensureStore(A);
  if (!/^[0-9a-f-]{36}$/i.test(String(id))) throw err(404, 'Archive not found');
  const { rows: [a] } = await archivePool.query(`SELECT * FROM ${q(A)}.archive_metadata WHERE id = $1`, [id]);
  if (!a) throw err(404, 'Archive not found');
  return view(a);
}

/** One table's rows (decrypted), or a summary of every table with five rows each. */
async function browse(tenantSchema, id, { table, limit = 100, offset = 0 } = {}) {
  const a = await getArchive(tenantSchema, id);
  const A = q(archiveSchemaFor(tenantSchema));
  const lim = Math.min(Math.max(parseInt(limit, 10) || 100, 1), 500); const off = Math.max(parseInt(offset, 10) || 0, 0);
  if (table) {
    if (!a.archived_tables.includes(table)) throw err(404, `Table ${table} not found in this archive`);
    const [data, count] = await Promise.all([
      archivePool.query(`SELECT payload FROM ${A}.archived_rows WHERE archive_id = $1 AND table_name = $2 ORDER BY row_key LIMIT $3 OFFSET $4`, [a.id, table, lim, off]),
      archivePool.query(`SELECT count(*)::int AS n FROM ${A}.archived_rows WHERE archive_id = $1 AND table_name = $2`, [a.id, table]),
    ]);
    return { table, data: data.rows.map((r) => open(r.payload)), pagination: { limit: lim, offset: off, total: count.rows[0].n } };
  }
  const tables = [];
  for (const t of a.archived_tables) {
    const { rows: [c] } = await archivePool.query(`SELECT count(*)::int AS n FROM ${A}.archived_rows WHERE archive_id = $1 AND table_name = $2`, [a.id, t]);
    const { rows: preview } = await archivePool.query(`SELECT payload FROM ${A}.archived_rows WHERE archive_id = $1 AND table_name = $2 ORDER BY row_key LIMIT 5`, [a.id, t]);
    tables.push({ table: t, recordCount: c.n, preview: preview.map((r) => open(r.payload)) });
  }
  return { archive: { id: a.id, name: a.archive_name, description: a.description, date: a.archive_date }, tables };
}

/** Puts archived rows that are missing back into the practice's own tables. */
async function restore(ctx, id, { tables } = {}) {
  const { db, tenantSchema, user } = ctx;
  const a = await getArchive(tenantSchema, id);
  const A = q(archiveSchemaFor(tenantSchema));
  const wanted = Array.isArray(tables) && tables.length ? tables.filter((t) => a.archived_tables.includes(t)) : a.archived_tables;
  const present = await ownTables(db, tenantSchema, wanted);
  const added = {}; const skipped = {}; const errors = [];
  // A row whose parent is not back yet (a foreign key, SQLSTATE 23503) is retried after the
  // other tables, so the order of tables in a module does not matter.
  let waiting = [];
  const put = async (table, row) => {
    try {
      const ins = await db.query(
        `INSERT INTO ${q(tenantSchema)}.${q(table)} SELECT * FROM jsonb_populate_record(NULL::${q(tenantSchema)}.${q(table)}, $1::jsonb) ON CONFLICT DO NOTHING`,
        [JSON.stringify(row)]);
      if (ins.rowCount) added[table] += 1; else skipped[table] += 1;
      return true;
    } catch (e) {
      if (e.code === '23503') { waiting.push({ table, row, error: e.message }); return false; }
      skipped[table] += 1;
      if (errors.filter((x) => x.table === table).length < 3) errors.push({ table, error: e.message });
      return true;
    }
  };
  for (const table of wanted) {
    if (!present.includes(table)) { errors.push({ table, error: 'This table no longer exists in the practice database.' }); continue; }
    added[table] = 0; skipped[table] = 0;
    for (let offset = 0; ; offset += PAGE) {
      const { rows } = await archivePool.query(
        `SELECT payload FROM ${A}.archived_rows WHERE archive_id = $1 AND table_name = $2 ORDER BY row_key LIMIT $3 OFFSET $4`, [a.id, table, PAGE, offset]);
      for (const r of rows) await put(table, open(r.payload));
      if (rows.length < PAGE) break;
    }
  }
  for (let pass = 0; pass < 5 && waiting.length; pass += 1) {
    const before = waiting.length; const again = waiting; waiting = [];
    for (const w of again) await put(w.table, w.row);
    if (waiting.length === before) break;
  }
  for (const w of waiting) {
    skipped[w.table] += 1;
    if (errors.filter((x) => x.table === w.table).length < 3) errors.push({ table: w.table, error: `Its linked record is not in the practice database or this archive: ${w.error}` });
  }
  await archivePool.query(`UPDATE ${A}.archive_metadata SET status = 'restored', restored_at = now(), restored_by = $2 WHERE id = $1`,
    [a.id, user && user.id ? String(user.id) : null]);
  const totalAdded = Object.values(added).reduce((s, n) => s + n, 0);
  await audit(db, user, 'archive_restore', `Restored ${totalAdded} records from archive "${a.archive_name}"`, { archive_id: a.id, archive_name: a.archive_name, added });
  return {
    success: true, message: 'Archive restored', restoredTables: Object.keys(added), totalTables: Object.keys(added).length,
    addedRecords: added, skippedRecords: skipped, totalAdded, totalSkipped: Object.values(skipped).reduce((s, n) => s + n, 0),
    errors: errors.length ? errors : undefined, restoredAt: new Date().toISOString(), restoredBy: user && user.id,
  };
}

/** Deletes an archive and every record in it, from this practice's archive only. */
async function remove(ctx, id) {
  const { db, tenantSchema, user } = ctx;
  const a = await getArchive(tenantSchema, id);
  const A = q(archiveSchemaFor(tenantSchema));
  const { rowCount: rowsDeleted } = await archivePool.query(`DELETE FROM ${A}.archived_rows WHERE archive_id = $1`, [a.id]);
  await archivePool.query(`DELETE FROM ${A}.archive_metadata WHERE id = $1`, [a.id]);
  await audit(db, user, 'archive_delete', `Deleted archive "${a.archive_name}" and its ${rowsDeleted} records`, { archive_id: a.id, archive_name: a.archive_name, rows_deleted: rowsDeleted });
  return { success: true, message: 'Archive deleted', archive: { id: a.id, archive_name: a.archive_name }, dataDeleted: true, rowsDeleted };
}

async function stats(tenantSchema) {
  const list = await listArchives(tenantSchema);
  return {
    total_archives: list.length,
    active_archives: list.filter((a) => a.status === 'active').length,
    restored_archives: list.filter((a) => a.status === 'restored').length,
    total_records: list.reduce((s, a) => s + a.record_count, 0),
    total_size_bytes: list.reduce((s, a) => s + Number(a.size_bytes || 0), 0),
  };
}

module.exports = { MODULES, archiveSchemaFor, ensureStore, createArchive, listArchives, getArchive, browse, restore, remove, stats };
