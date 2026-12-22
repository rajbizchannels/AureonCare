/**
 * ERAs (X12 835 remittance advice): import them into payment postings, and fetch them from the
 * practice's clearinghouse so nobody has to download and upload them by hand.
 *
 *   import835(db, content, opts)  → { status: 'imported' | 'duplicate' | 'invalid', ... }
 *                                   shared by POST /api/edi/835/upload and the fetcher
 *   fetchFor(req, { trigger })    → { status, source, files: [...] }   one practice, now
 *   runAll(pool, { budgetMs })    the nightly sweep (rides on the /reminders cron)
 *   history(db, { limit })        recent fetches for the RCM screen
 *
 * Where ERAs come from:
 *   Optum      Medical Network Reports API: GET {reports_path} lists the mailbox, GET {reports_path}/{name}
 *              returns the file. Paths configurable as settings.reports_path (default /medicalnetwork/reports/v2).
 *   Availity   the practice's EDI mailbox over SFTP (sftp.availity.com, folder ReceiveFiles) with its
 *              Availity Essentials EDI username and password (stored in the username/password columns;
 *              the API's client ID and secret are separate). Host and folder configurable.
 *   SSI Group  SSI's SFTP server (settings.sftp_host) with the account's username and password; the
 *              remittance folder is settings.era_dir (default /outbound).
 *
 * Files are never deleted or moved on the clearinghouse side: each file is logged in era_fetches by
 * (source, file_name), so the next fetch skips it. A file that failed is tried again. Files that are not
 * 835s (999, 277CA, reports) are logged as skipped and not downloaded again.
 * The paths follow the vendors' published documentation; they have not been run against a live account.
 */
const { parse835File, convertToPaymentPostings, validate835File } = require('../../utils/edi835Parser');
const { vendorsFor } = require('../vendorIntegrations');

const MAX_BYTES = 10 * 1024 * 1024;
const PER_RUN = 50;               // files downloaded per practice per run
const SOURCES = ['optum', 'availity', 'ssi_group'];
const OPTUM_REPORTS_PATH = '/medicalnetwork/reports/v2';
const AVAILITY_SFTP_HOST = 'sftp.availity.com';
const AVAILITY_RECEIVE_DIR = 'ReceiveFiles';
const SSI_ERA_DIR = '/outbound';

// ─── import ──────────────────────────────────────────────────────────────────────────────

/**
 * Posts one 835 file. Claims are matched by claim number; claims not found are counted as unmatched.
 * A file whose interchange control number was already imported is a duplicate and changes nothing.
 */
async function import835(db, content, { notes } = {}) {
  const text = String(content || '');
  const validation = validate835File(text);
  if (!validation.valid) return { status: 'invalid', errors: validation.errors };
  let parsed;
  try { parsed = parse835File(text); } catch (e) { return { status: 'invalid', errors: [e.message] }; }

  const claimNumbers = parsed.claims.map((c) => c.claimNumber);
  const { rows: claimRows } = await db.query(
    'SELECT id, claim_number, patient_id FROM claims WHERE claim_number = ANY($1)', [claimNumbers]);
  const claimMapping = {};
  const patientOf = {};
  for (const r of claimRows) { claimMapping[r.claim_number] = r.id; patientOf[r.id] = r.patient_id; }

  if (parsed.interchangeControlNumber) {
    const { rows: dup } = await db.query(
      `SELECT posting_number, claim_id, payment_amount, posting_date, era_number
         FROM payment_postings WHERE era_number = $1`, [parsed.interchangeControlNumber]);
    if (dup.length) return { status: 'duplicate', parsed, existingPostings: dup };
  }

  const postings = convertToPaymentPostings(parsed, claimMapping);
  let payerId = null;
  if (parsed.payerIdentification) {
    const { rows } = await db.query(
      'SELECT id FROM insurance_payers WHERE payer_id = $1 OR name ILIKE $2 LIMIT 1',
      [parsed.payerIdentification, `%${parsed.payerName || ''}%`]);
    if (rows.length) payerId = rows[0].id;
  }

  const inserted = [];
  const stamp = Date.now().toString(36).toUpperCase();
  let line = 0;
  for (const p of postings) {
    line += 1;
    // One number per ERA line: the ERA's control number (or a time stamp) and the line.
    const postingNumber = `ERA-${String(parsed.interchangeControlNumber || stamp).replace(/\D/g, '').slice(-12) || stamp}-${line}`;
    if (payerId) p.insurance_payer_id = payerId;
    if (p.claim_id && patientOf[p.claim_id]) p.patient_id = patientOf[p.claim_id];
    try {
      const { rows } = await db.query(
        `INSERT INTO payment_postings
           (posting_number, claim_id, patient_id, insurance_payer_id, check_number, check_date,
            payment_amount, allowed_amount, deductible_amount, coinsurance_amount,
            copay_amount, adjustment_amount, adjustment_reason, adjustment_code,
            posting_date, status, payment_method, era_number, eob_number, notes,
            created_at, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20, NOW(), NOW())
         RETURNING *`,
        [postingNumber, p.claim_id, p.patient_id, p.insurance_payer_id, p.check_number, p.check_date,
          p.payment_amount, p.allowed_amount, p.deductible_amount, p.coinsurance_amount,
          p.copay_amount, p.adjustment_amount, p.adjustment_reason, p.adjustment_code,
          p.posting_date, p.status, p.payment_method, p.era_number, p.eob_number,
          notes ? [p.notes, notes].filter(Boolean).join(' — ') : p.notes]);
      inserted.push(rows[0]);
    } catch (err) {
      console.error('[era] could not insert a payment posting:', err.message);
    }
  }
  return {
    status: 'imported',
    parsed,
    postings: inserted,
    summary: {
      totalClaims: parsed.claims.length,
      importedPostings: inserted.length,
      skippedClaims: parsed.claims.length - inserted.length,
      totalPaymentAmount: parsed.totalPaymentAmount,
      payerName: parsed.payerName,
      checkNumber: parsed.checkNumber,
      checkDate: parsed.checkDate,
    },
  };
}

// ─── mailboxes ───────────────────────────────────────────────────────────────────────────

const looksLike835 = (text) => /(^|~|\n)\s*ST\*835\*/.test(String(text || '').slice(0, 4000));
const safeName = (n) => String(n || '').replace(/[\r\n]/g, '').slice(0, 255);

/** Optum reports mailbox. `client` is the practice's OptumService. */
function optumMailbox(client) {
  const base = (client.settings && client.settings.reports_path) || OPTUM_REPORTS_PATH;
  return {
    async list() {
      const r = await client.makeRequest(base, 'GET');
      const d = r.data || {};
      const names = Array.isArray(d.reports) ? d.reports : Array.isArray(d) ? d : [];
      return names.map((x) => (typeof x === 'string' ? x : x && (x.fileName || x.name))).filter(Boolean)
        .map((name) => ({ name: safeName(name) }));
    },
    async get(name) {
      const r = await client.makeRequest(`${base}/${encodeURIComponent(name)}`, 'GET', null, { Accept: 'application/json, text/plain' });
      const d = r.data;
      if (typeof d === 'string') return d;
      if (d && typeof d === 'object') return d.report_content || d.reportContent || d.content || '';
      return '';
    },
    close: async () => {},
  };
}

/** An SFTP mailbox (Availity, SSI Group). Connects on first use. */
function sftpMailbox({ host, port, username, password, dir }) {
  const SftpClient = module.exports._SftpClient || require('ssh2-sftp-client');
  let sftp = null;
  const folder = String(dir || '.').replace(/\/+$/, '') || '.';
  const full = (name) => (folder === '.' ? name : `${folder}/${name}`);
  const conn = async () => {
    if (sftp) return sftp;
    sftp = new SftpClient();
    await sftp.connect({ host, port: Number(port) || 22, username, password, readyTimeout: 15000, retries: 0 });
    return sftp;
  };
  return {
    async list() {
      const c = await conn();
      const items = await c.list(folder);
      return items.filter((f) => f.type === '-' && !/\.part$/i.test(f.name))
        .sort((a, b) => (a.modifyTime || 0) - (b.modifyTime || 0))
        .map((f) => ({ name: safeName(f.name), size: f.size }));
    },
    async get(name) {
      const c = await conn();
      const buf = await c.get(full(name));
      return Buffer.isBuffer(buf) ? buf.toString('utf8') : String(buf || '');
    },
    async close() { if (sftp) { try { await sftp.end(); } catch { /* closed */ } } },
  };
}

/**
 * The ERA mailbox for the practice's clearinghouse, or { error } saying what is missing.
 * Exported for the settings screen's hint and the tests.
 */
function mailboxFor(ch) {
  if (!ch) return { error: 'No clearinghouse is switched on. Choose one under Settings → Clearinghouse.' };
  const c = ch.client;
  const s = c.settings || {};
  if (ch.type === 'optum') return { source: 'optum', mailbox: optumMailbox(c) };
  if (ch.type === 'availity') {
    const user = c.username;
    const pass = c.password;
    if (!user || !pass) return { error: 'Add your Availity EDI (SFTP) username and password under Settings → Clearinghouse to fetch ERAs.' };
    return { source: 'availity', mailbox: sftpMailbox({ host: s.sftp_host || AVAILITY_SFTP_HOST, port: s.sftp_port, username: user, password: pass, dir: s.era_dir || AVAILITY_RECEIVE_DIR }) };
  }
  if (ch.type === 'ssi_group') {
    if (!c.sftpHost) return { error: 'Add SSI\'s SFTP host under Settings → Clearinghouse to fetch ERAs.' };
    return { source: 'ssi_group', mailbox: sftpMailbox({ host: c.sftpHost, port: c.sftpPort, username: c.username, password: c.password, dir: s.era_dir || SSI_ERA_DIR }) };
  }
  return { error: 'This clearinghouse does not offer ERA downloads.' };
}

// ─── fetch ───────────────────────────────────────────────────────────────────────────────

async function logFile(db, row) {
  await db.query(
    `INSERT INTO era_fetches (source, file_name, status, era_number, payer_name, check_number, total_amount,
                              postings, unmatched, message, trigger, fetched_by, fetched_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12, now())
     ON CONFLICT (source, file_name) DO UPDATE SET status = EXCLUDED.status, era_number = EXCLUDED.era_number,
       payer_name = EXCLUDED.payer_name, check_number = EXCLUDED.check_number, total_amount = EXCLUDED.total_amount,
       postings = EXCLUDED.postings, unmatched = EXCLUDED.unmatched, message = EXCLUDED.message,
       trigger = EXCLUDED.trigger, fetched_by = EXCLUDED.fetched_by, fetched_at = now()`,
    [row.source, row.file_name, row.status, row.era_number || null, row.payer_name || null, row.check_number || null,
      row.total_amount == null ? null : row.total_amount, row.postings || 0, row.unmatched || 0,
      row.message ? String(row.message).slice(0, 500) : null, row.trigger, row.fetched_by || null]);
}

/**
 * Fetches new ERA files for one practice and posts them. `req` needs db (tenant), tenant and app.locals.pool.
 * Returns { status: 'ok', source, files: [{ file_name, status, postings, ... }] } or { status: 'unavailable', error }.
 */
async function fetchFor(req, { trigger = 'manual', deadline = Infinity } = {}) {
  const db = req.db;
  const ch = (await vendorsFor(req)).clearinghouse();
  const mb = mailboxFor(ch);
  if (mb.error) return { status: 'unavailable', error: mb.error };
  const { source, mailbox } = mb;
  const userId = req.user && req.user.id ? req.user.id : null;
  const files = [];
  try {
    let listing;
    try { listing = await mailbox.list(); } catch (e) {
      return { status: 'failed', source, error: `Could not read the ${ch.name} mailbox: ${e.message}` };
    }
    const names = listing.map((f) => f.name);
    const { rows: seen } = names.length
      ? await db.query(`SELECT file_name, status FROM era_fetches WHERE source = $1 AND file_name = ANY($2)`, [source, names])
      : { rows: [] };
    const done = new Set(seen.filter((r) => r.status !== 'failed').map((r) => r.file_name));
    const fresh = listing.filter((f) => !done.has(f.name));
    for (const f of fresh.slice(0, PER_RUN)) {
      if (Date.now() > deadline) break;
      const base = { source, file_name: f.name, trigger, fetched_by: userId };
      if (f.size && f.size > MAX_BYTES) {
        const row = { ...base, status: 'skipped', message: 'Larger than 10 MB; download it from the clearinghouse and upload it.' };
        await logFile(db, row); files.push(row); continue;
      }
      let content;
      try { content = await mailbox.get(f.name); } catch (e) {
        const row = { ...base, status: 'failed', message: `Download failed: ${e.message}` };
        await logFile(db, row); files.push(row); continue;
      }
      if (!looksLike835(content)) {
        const row = { ...base, status: 'skipped', message: 'Not an 835 remittance file.' };
        await logFile(db, row); files.push(row); continue;
      }
      // Upload scanning applies to files nobody uploaded by hand too (services/fileSecurity).
      const scan = await require('../fileSecurity').screenData({ db, bytes: content, fileName: f.name, actor: { kind: 'system', name: `${ch.name} ERA fetch` } });
      if (scan.verdict !== 'clean') {
        const row = { ...base, status: 'skipped', message: `Refused by the security scan: ${scan.reasons.join('; ')}` };
        await logFile(db, row); files.push(row); continue;
      }
      let out;
      try { out = await import835(db, content, { notes: `Fetched from ${ch.name} (${f.name})` }); } catch (e) {
        const row = { ...base, status: 'failed', message: `Could not post: ${e.message}` };
        await logFile(db, row); files.push(row); continue;
      }
      const p = out.parsed || {};
      const row = {
        ...base,
        status: out.status === 'invalid' ? 'failed' : out.status,
        era_number: p.interchangeControlNumber, payer_name: p.payerName, check_number: p.checkNumber,
        total_amount: Number.isFinite(Number(p.totalPaymentAmount)) ? Number(p.totalPaymentAmount) : null,
        postings: out.postings ? out.postings.length : 0,
        unmatched: out.summary ? out.summary.skippedClaims : 0,
        message: out.status === 'invalid' ? `Invalid 835: ${(out.errors || []).join('; ')}`
          : out.status === 'duplicate' ? 'Already posted (same ERA number).' : null,
      };
      await logFile(db, row);
      files.push(row);
    }
    return { status: 'ok', source, files, waiting: Math.max(0, fresh.length - files.length) };
  } finally {
    await mailbox.close();
  }
}

/** Billing staff hear about the night's ERAs (My Notifications → Billing): posted, or a problem. */
async function tellBilling(db, practiceId, r, files) {
  const posted = files.filter((f) => f.status === 'imported');
  const failed = files.filter((f) => f.status === 'failed');
  if (!posted.length && !failed.length && r.status !== 'failed') return;
  const parts = [];
  if (posted.length) parts.push(`${posted.length} remittance${posted.length === 1 ? '' : 's'} posted (${posted.reduce((n, f) => n + (f.postings || 0), 0)} claim payments)`);
  if (failed.length) parts.push(`${failed.length} file${failed.length === 1 ? '' : 's'} could not be posted`);
  if (r.status === 'failed') parts.push(`the clearinghouse could not be reached: ${r.error || 'unknown error'}`);
  const unmatched = posted.reduce((n, f) => n + (f.unmatched || 0), 0);
  if (unmatched) parts.push(`${unmatched} claim${unmatched === 1 ? '' : 's'} to match by hand`);
  const line = `Overnight ERAs: ${parts.join('; ')}.`;
  await require('../staffNotifications').notifyEligible(db, practiceId, 'era.posted', {
    type: 'era.posted', inApp: line, subject: 'Overnight remittances (ERAs)', html: `<p>${line}</p><p>See Billing → ERAs for details.</p>`,
    whatsappText: line, whatsappSummary: 'overnight remittances were processed',
  }).catch(() => {});
}

/** Nightly: every active practice with a clearinghouse that can deliver ERAs. */
async function runAll(pool, { practiceId = null, budgetMs = 30000 } = {}) {
  const { makeTenantDb } = require('../../db/requestTenantDb');
  const { getTenantEntitlements } = require('../entitlements');
  const out = { practices: 0, files: 0, imported: 0, postings: 0, duplicate: 0, failed: 0, skipped: 0, unavailable: 0 };
  const deadline = Date.now() + budgetMs;
  const { rows: tenants } = await pool.query(
    `SELECT t.practice_id, t.schema_name FROM control.tenants t
      WHERE t.status = 'active' AND t.schema_name IS NOT NULL AND t.schema_name <> 'public' AND ($1::uuid IS NULL OR t.practice_id = $1)`, [practiceId]);
  for (const t of tenants) {
    if (Date.now() > deadline) break;
    const db = makeTenantDb(pool, t.schema_name);
    try {
      const ent = await getTenantEntitlements(pool, t.practice_id).catch(() => null);
      if (ent && ent.enforcementEnabled && ent.isReadOnly) continue;
      if (!(await db.query("SELECT to_regclass('era_fetches') AS t")).rows[0].t) continue; // migration 148 not run
      const req = { db, tenant: { practiceId: t.practice_id, schemaName: t.schema_name }, user: null, app: { locals: { pool } } };
      const r = await fetchFor(req, { trigger: 'nightly', deadline });
      if (r.status === 'unavailable') { out.unavailable += 1; continue; }
      out.practices += 1;
      if (r.status === 'failed') { out.failed += 1; console.error(`[era] practice ${t.practice_id}: ${r.error}`); }
      const files = r.files || [];
      for (const f of files) {
        out.files += 1;
        if (f.status in out) out[f.status] += 1;
        out.postings += f.postings || 0;
      }
      await tellBilling(db, t.practice_id, r, files);
    } catch (e) {
      out.failed += 1;
      console.error(`[era] practice ${t.practice_id} failed:`, e.message);
    } finally {
      db.release();
    }
  }
  return out;
}

async function history(db, { limit = 50 } = {}) {
  const { rows } = await db.query(
    `SELECT id, source, file_name, status, era_number, payer_name, check_number, total_amount, postings, unmatched,
            message, trigger, fetched_at
       FROM era_fetches ORDER BY fetched_at DESC LIMIT $1`, [Math.min(Math.max(Number(limit) || 50, 1), 200)]);
  return rows;
}

module.exports = { import835, fetchFor, runAll, history, mailboxFor, looksLike835, SOURCES,
  DEFAULTS: { OPTUM_REPORTS_PATH, AVAILITY_SFTP_HOST, AVAILITY_RECEIVE_DIR, SSI_ERA_DIR } };
module.exports._SftpClient = null;
