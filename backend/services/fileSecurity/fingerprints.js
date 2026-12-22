// The known-malware fingerprint list, and checking stored files against new entries.
//
// The list is public data (SHA-256 fingerprints of known malware, no patient information)
// downloaded into public.malware_fingerprints. The download is inbound only: nothing about
// any practice's files is sent. One download serves every practice; each practice chooses
// whether to use the list and how often it is brought up to date for them.
//
// Source: abuse.ch MalwareBazaar's export of samples added in the last 48 hours. abuse.ch
// retired its old key-less export address (it answers 410 Gone); the current one carries the
// free Auth-Key in its path, so MALWARE_FEED_AUTH_KEY is required:
//   https://mb-api.abuse.ch/v2/files/exports/<key>/recent.csv
// Point MALWARE_FEED_URL at another list to change it ("{key}" in it is replaced by the key).
// The list may be a plain one-fingerprint-per-line file or a CSV with a sha256 column, and
// may come zipped.

const axios = require('axios');

const DEFAULT_FEED_URL = 'https://mb-api.abuse.ch/v2/files/exports/{key}/recent.csv';
const SOURCE = 'malwarebazaar';
const RETENTION_DAYS = Number(process.env.MALWARE_FEED_RETENTION_DAYS || 365);
const MIN_REFRESH_HOURS = 20; // one download a day serves everyone
const MAX_BYTES = 20 * 1024 * 1024;

const FREQUENCY_DAYS = { daily: 1, every3days: 3, weekly: 7, monthly: 30 };

/** Split one CSV line into fields (quoted fields may contain commas). */
function csvFields(line) {
  const out = [];
  let cur = '';
  let q = false;
  for (let i = 0; i < line.length; i += 1) {
    const c = line[i];
    if (q) {
      if (c === '"' && line[i + 1] === '"') { cur += '"'; i += 1; } else if (c === '"') q = false; else cur += c;
    } else if (c === '"') q = true;
    else if (c === ',') { out.push(cur.trim()); cur = ''; } else cur += c;
  }
  out.push(cur.trim());
  return out;
}

/**
 * Parse a feed body into {sha256, signature} entries. Accepts one 64-hex fingerprint per line,
 * or a CSV (MalwareBazaar's: first_seen, sha256_hash, md5, sha1, reporter, file_name, ...,
 * signature, ...) whose header may be a "#" comment. # comments and blank lines are skipped.
 */
function parseFeedEntries(text) {
  const out = new Map();
  let shaCol = -1;
  let sigCol = -1;
  for (const raw of String(text || '').split(/\r?\n/)) {
    let line = raw.trim();
    if (!line) continue;
    if (line.startsWith('#')) {
      const head = csvFields(line.replace(/^#\s*/, '')).map((h) => h.toLowerCase());
      if (head.some((h) => /sha256/.test(h))) {
        shaCol = head.findIndex((h) => /sha256/.test(h));
        sigCol = head.indexOf('signature');
      }
      continue;
    }
    line = line.replace(/^"|"$/g, '');
    if (/^[0-9a-fA-F]{64}$/.test(line)) { out.set(line.toLowerCase(), out.get(line.toLowerCase()) || null); continue; }
    const f = csvFields(raw.trim());
    let sha = shaCol >= 0 ? f[shaCol] : null;
    if (!sha || !/^[0-9a-fA-F]{64}$/.test(sha)) sha = f.find((x) => /^[0-9a-fA-F]{64}$/.test(x));
    if (!sha) continue;
    const sig = sigCol >= 0 && f[sigCol] && !/^(n\/a|null|)$/i.test(f[sigCol]) ? f[sigCol].slice(0, 120) : null;
    out.set(sha.toLowerCase(), sig || out.get(sha.toLowerCase()) || null);
  }
  return [...out].map(([sha256, signature]) => ({ sha256, signature }));
}

/** Just the fingerprints. */
const parseFeed = (text) => parseFeedEntries(text).map((e) => e.sha256);

/** A download body as text, unzipping it if it came as a zip. */
function bodyText(data) {
  if (typeof data === 'string') return data;
  const buf = Buffer.from(data);
  if (buf.length > 4 && buf[0] === 0x50 && buf[1] === 0x4b) {
    const files = require('fflate').unzipSync(new Uint8Array(buf));
    return Object.values(files).map((u) => Buffer.from(u).toString('utf8')).join('\n');
  }
  return buf.toString('utf8');
}

/** Where to download from, or why we can't. The key never appears in a message. */
function feedUrl() {
  const key = process.env.MALWARE_FEED_AUTH_KEY || '';
  const tpl = process.env.MALWARE_FEED_URL || DEFAULT_FEED_URL;
  if (tpl.includes('{key}') && !key) return { error: 'MALWARE_FEED_AUTH_KEY is not set. Get a free Auth-Key at auth.abuse.ch and add it to the server settings.' };
  return { url: tpl.replace('{key}', encodeURIComponent(key)), key };
}

function explain(status) {
  if (status === 401 || status === 403) return `Download refused (HTTP ${status}): abuse.ch did not accept MALWARE_FEED_AUTH_KEY. Check the key at auth.abuse.ch.`;
  if (status === 404 || status === 410) return `Download refused (HTTP ${status}): the list is no longer at that address. Remove MALWARE_FEED_URL to use the current abuse.ch address.`;
  if (status === 429) return 'Download refused (HTTP 429): too many downloads; try again in a few minutes.';
  return `Download refused (HTTP ${status})`;
}

async function lastRun(pool) {
  const { rows } = await pool.query(
    "SELECT * FROM public.malware_feed_runs WHERE status = 'ok' ORDER BY started_at DESC LIMIT 1");
  return rows[0] || null;
}

/**
 * Bring the global list up to date, at most once in MIN_REFRESH_HOURS.
 * @returns {Promise<{status: string, added?: number, pruned?: number, message?: string}>}
 */
async function refreshList(pool, { force = false, fetch = null } = {}) {
  try {
    const last = await lastRun(pool);
    if (!force && last && Date.now() - new Date(last.started_at).getTime() < MIN_REFRESH_HOURS * 3600 * 1000) {
      return { status: 'fresh' };
    }
  } catch (err) {
    if (err.code === '42P01') return { status: 'not_installed' };
    throw err;
  }
  const { rows: [run] } = await pool.query(
    "INSERT INTO public.malware_feed_runs (source, status) VALUES ($1, 'failed') RETURNING id", [SOURCE]);
  try {
    const where = feedUrl();
    if (where.error) throw new Error(where.error);
    const headers = { 'User-Agent': 'fingerprint-list-sync/1.0' };
    if (where.key) headers['Auth-Key'] = where.key;
    const body = fetch
      ? bodyText(await fetch(where.url))
      : bodyText((await axios.get(where.url, { headers, timeout: 30000, responseType: 'arraybuffer', maxContentLength: MAX_BYTES })).data);
    const entries = parseFeedEntries(body);
    if (!entries.length) throw new Error('The download contained no fingerprints');
    let added = 0;
    for (let i = 0; i < entries.length; i += 1000) {
      const chunk = entries.slice(i, i + 1000);
      const r = await pool.query(
        `INSERT INTO public.malware_fingerprints (sha256, source, signature)
         SELECT h, $3, NULLIF(s, '') FROM unnest($1::text[], $2::text[]) AS t(h, s)
         ON CONFLICT (sha256) DO NOTHING`, [chunk.map((e) => e.sha256), chunk.map((e) => e.signature || ''), SOURCE]);
      added += r.rowCount;
    }
    const hashes = entries;
    const pruned = (await pool.query(
      `DELETE FROM public.malware_fingerprints WHERE added_at < now() - ($1 || ' days')::interval`, [String(RETENTION_DAYS)])).rowCount;
    await pool.query(
      "UPDATE public.malware_feed_runs SET status = 'ok', added = $2, pruned = $3, finished_at = now(), message = $4 WHERE id = $1",
      [run.id, added, pruned, `${hashes.length} fingerprints in the download`]);
    return { status: 'ok', added, pruned, downloaded: hashes.length };
  } catch (err) {
    const key = process.env.MALWARE_FEED_AUTH_KEY;
    let message = err.response ? explain(err.response.status) : err.message;
    if (key) message = String(message).split(key).join('[key]');
    await pool.query("UPDATE public.malware_feed_runs SET finished_at = now(), message = $2 WHERE id = $1", [run.id, String(message).slice(0, 500)]);
    return { status: 'failed', message };
  }
}

const isDue = (settings, now = Date.now()) => {
  if (!settings.fingerprint_list_enabled) return false;
  const days = FREQUENCY_DAYS[settings.fingerprint_frequency] || 1;
  if (!settings.last_fingerprint_sync_at) return true;
  // A little slack so a daily job that runs a few minutes early still counts.
  return now - new Date(settings.last_fingerprint_sync_at).getTime() >= days * 86400 * 1000 - 2 * 3600 * 1000;
};

/**
 * Check the practice's stored files against fingerprints added since its last check.
 * A match holds the stored file (downloads refuse it) and puts it in Quarantine.
 */
async function compareNew(db, settings) {
  const since = settings.last_compare_at || settings.last_fingerprint_sync_at || '1970-01-01';
  const { rows } = await db.query(
    `SELECT f.*, m.signature, m.source
       FROM file_fingerprints f
       JOIN public.malware_fingerprints m ON m.sha256 = f.sha256
      WHERE m.added_at > $1 AND f.status = 'ok'`, [since]);
  const fs = require('./index');
  for (const f of rows) {
    await db.query("UPDATE file_fingerprints SET status = 'held' WHERE id = $1", [f.id]);
    const { rows: [q] } = await db.query(
      `INSERT INTO file_quarantine (area, origin, file_name, detected_type, sha256, reasons, stored_ref, uploaded_by_kind, uploaded_by_name, uploaded_at)
       VALUES ($1, 'fingerprint_match', $2, NULL, $3, $4, $5, 'system', 'Stored file', $6) RETURNING id`,
      [f.area, f.file_name || 'Stored file', f.sha256, JSON.stringify(['Matched newly published malware fingerprint']),
        JSON.stringify({ ref_table: f.ref_table, ref_id: f.ref_id }), f.created_at]);
    await fs.logEvent(db, { event: 'matched', area: f.area, fileName: f.file_name, sha: f.sha256, quarantineId: q.id,
      actor: { kind: 'system', name: 'Nightly fingerprint check' }, detail: { source: f.source, ref: { table: f.ref_table, id: f.ref_id } } });
  }
  return rows.length;
}

/**
 * The nightly job for one practice: if its schedule says the list is due, make sure the list
 * is current, then (if switched on) check stored files against the new entries.
 */
async function runForPractice(pool, db, { force = false } = {}) {
  const { getSettings } = require('./index');
  const settings = await getSettings(db);
  if (!settings.installed) return { status: 'not_installed' };
  if (!force && !isDue(settings)) return { status: 'not_due' };
  if (!settings.fingerprint_list_enabled) return { status: 'off' };
  const list = await refreshList(pool);
  if (list.status === 'failed' || list.status === 'not_installed') return { status: list.status, message: list.message };
  let matched = 0;
  if (settings.compare_new_fingerprints) matched = await compareNew(db, settings);
  await db.query(
    `INSERT INTO file_scan_settings (singleton, last_fingerprint_sync_at, last_compare_at) VALUES (true, now(), $1)
     ON CONFLICT (singleton) DO UPDATE SET last_fingerprint_sync_at = now(),
       last_compare_at = COALESCE($1, file_scan_settings.last_compare_at)`,
    [settings.compare_new_fingerprints ? new Date() : null]);
  return { status: 'ok', matched, list };
}

/** Every practice, within a time budget (rides the daily reminders job). */
async function runAll(pool, { budgetMs = 20000 } = {}) {
  const { makeTenantDb } = require('../../db/requestTenantDb');
  const deadline = Date.now() + budgetMs;
  const out = { practices: 0, matched: 0, failed: 0, notDue: 0, list: null };
  const { rows: tenants } = await pool.query(
    `SELECT practice_id, schema_name FROM control.tenants
      WHERE status = 'active' AND schema_name IS NOT NULL AND schema_name <> 'public'`);
  for (const t of tenants) {
    if (Date.now() > deadline) break;
    const db = makeTenantDb(pool, t.schema_name);
    try {
      if (!(await db.query("SELECT to_regclass('file_scan_settings') AS t")).rows[0].t) continue; // migration 150 not run
      const r = await runForPractice(pool, db);
      if (r.status === 'ok') { out.practices += 1; out.matched += r.matched; out.list = r.list.status; }
      else if (r.status === 'not_due' || r.status === 'off') out.notDue += 1;
      else if (r.status === 'failed') { out.failed += 1; out.list = 'failed'; }
    } catch (err) {
      out.failed += 1;
      console.error(`[fileSecurity] fingerprint job failed for practice ${t.practice_id}:`, err.message);
    } finally {
      db.release();
    }
  }
  return out;
}

module.exports = {
  parseFeedEntries, feedUrl, parseFeed, refreshList, isDue, compareNew, runForPractice, runAll, FREQUENCY_DAYS, DEFAULT_FEED_URL };
