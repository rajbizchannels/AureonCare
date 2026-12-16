// Settings → Security → File security.
//
//   GET  /api/file-security/accept              accepted extensions and types per upload area (any signed-in user)
//   GET  /api/file-security/access              what the caller may do here
//   GET  /api/file-security/quarantine          held files (?status=quarantined|released|blocked|all)
//   POST /api/file-security/quarantine/:id/release   { note }
//   POST /api/file-security/quarantine/:id/block     { note }
//   GET  /api/file-security/blocked             files blocked permanently
//   GET  /api/file-security/events              activity log (?event=&q=&limit=&before=)
//   GET  /api/file-security/policy              allowed types per area and the switches
//   PUT  /api/file-security/policy              { allowed: {area: [types]}, recheck_on_release, ... }
//   POST /api/file-security/fingerprints/sync   bring the known-malware list up to date now
//
// Permissions come from the catalog (utils/permissionRegistry.js, module "security"):
// view on file_quarantine to look, approve to release or block, edit on file_security_policy
// to change the policy. Administrators always may.

const express = require('express');
const { authenticate } = require('../middleware/auth');
const { requireModulePermission, can } = require('../middleware/modulePermissions');
const fsec = require('../services/fileSecurity');
const { TYPE_KEYS, AREAS } = require('../services/fileSecurity/types');
const fingerprints = require('../services/fileSecurity/fingerprints');

const router = express.Router();
router.use(authenticate);

const viewQ = requireModulePermission('security', 'file_quarantine', 'view');
const approveQ = requireModulePermission('security', 'file_quarantine', 'approve');
const viewPolicy = requireModulePermission('security', 'file_security_policy', 'view');
const editPolicy = requireModulePermission('security', 'file_security_policy', 'edit');

const dbOf = (req) => req.db || req.app.locals.pool;

function notInstalled(res, err) {
  if (err && err.code === '42P01') {
    res.status(409).json({ error: 'File security is not set up yet: run migration 150_file_security.sql.' });
    return true;
  }
  return false;
}

function fail(res, err, what) {
  if (notInstalled(res, err)) return;
  if (err instanceof fsec.ReviewError) return res.status(err.status).json({ error: err.message });
  console.error(`[file-security] ${what}:`, err);
  return res.status(500).json({ error: `Could not ${what}` });
}

const clampLimit = (v, d = 100) => Math.max(1, Math.min(500, Number.parseInt(v, 10) || d));

// Any signed-in user (staff or patient): what each upload area accepts, so file pickers only
// offer those files. The server checks every upload regardless.
router.get('/accept', async (req, res) => {
  try {
    const settings = await fsec.getSettings(dbOf(req));
    res.set('Cache-Control', 'private, max-age=300');
    res.json({ areas: fsec.acceptLists(settings) });
  } catch (err) { fail(res, err, 'read the accepted file types'); }
});

router.get('/access', async (req, res) => {
  const db = dbOf(req);
  const role = req.user.role;
  try {
    const [view, approve, policyView, policyEdit] = await Promise.all([
      can(db, { role, module: 'security', resource: 'file_quarantine', action: 'view' }),
      can(db, { role, module: 'security', resource: 'file_quarantine', action: 'approve' }),
      can(db, { role, module: 'security', resource: 'file_security_policy', action: 'view' }),
      can(db, { role, module: 'security', resource: 'file_security_policy', action: 'edit' }),
    ]);
    res.json({ view, approve, policyView: policyView || policyEdit, policyEdit });
  } catch (err) { fail(res, err, 'read access'); }
});

// Content is never returned: a reviewer decides on the scan findings, not by opening the file.
const QUARANTINE_COLUMNS = `id, area, origin, status, file_name, claimed_type, detected_type, size_bytes, sha256, reasons, context,
  stored_ref, delivered_ref, uploaded_by, uploaded_by_kind, uploaded_by_name, uploaded_at,
  reviewed_by, reviewed_by_name, reviewed_at, review_note`;

router.get('/quarantine', viewQ, async (req, res) => {
  const status = ['quarantined', 'released', 'blocked', 'all'].includes(req.query.status) ? req.query.status : 'quarantined';
  try {
    const { rows } = await dbOf(req).query(
      `SELECT ${QUARANTINE_COLUMNS} FROM file_quarantine
        WHERE ($1 = 'all' OR status = $1)
        ORDER BY CASE WHEN status = 'quarantined' THEN 0 ELSE 1 END, uploaded_at DESC LIMIT $2`,
      [status, clampLimit(req.query.limit, 200)]);
    const { rows: [counts] } = await dbOf(req).query(
      `SELECT count(*) FILTER (WHERE status = 'quarantined')::int AS quarantined,
              count(*) FILTER (WHERE status = 'released')::int AS released,
              count(*) FILTER (WHERE status = 'blocked')::int AS blocked FROM file_quarantine`);
    res.json({ items: rows.map(publicItem), counts });
  } catch (err) { fail(res, err, 'load the quarantine'); }
});

// What the reviewer needs to know about where the file was going, without patient content.
function publicItem(r) {
  const c = r.context || {};
  return {
    ...r,
    context: {
      destination: c.destination || null,
      threadSubject: c.threadSubject || null,
      patientName: c.patientName || null,
      recordTitle: c.title || null,
    },
  };
}

router.post('/quarantine/:id/release', approveQ, async (req, res) => {
  try {
    const out = await fsec.release(dbOf(req), req.params.id, { reviewer: req.user, note: req.body && req.body.note, req });
    res.json(out);
  } catch (err) { fail(res, err, 'release the file'); }
});

router.post('/quarantine/:id/block', approveQ, async (req, res) => {
  const note = req.body && typeof req.body.note === 'string' ? req.body.note.trim() : '';
  try {
    res.json(await fsec.block(dbOf(req), req.params.id, { reviewer: req.user, note: note || null }));
  } catch (err) { fail(res, err, 'block the file'); }
});

router.get('/blocked', viewQ, async (req, res) => {
  try {
    const { rows } = await dbOf(req).query(
      `SELECT id, sha256, file_name, detected_type, size_bytes, area, reason, source, quarantine_id,
              uploaded_by, uploaded_by_name, uploaded_at, blocked_by, blocked_by_name, blocked_at
         FROM file_blocklist ORDER BY blocked_at DESC LIMIT $1`, [clampLimit(req.query.limit, 200)]);
    res.json({ items: rows });
  } catch (err) { fail(res, err, 'load blocked files'); }
});

const EVENTS = ['uploaded', 'passed', 'cleaned', 'quarantined', 'refused', 'released', 'blocked', 'rechecked', 'matched'];

router.get('/events', viewQ, async (req, res) => {
  const event = EVENTS.includes(req.query.event) ? req.query.event : null;
  const q = typeof req.query.q === 'string' && req.query.q.trim() ? `%${req.query.q.trim().slice(0, 100)}%` : null;
  const before = req.query.before && !Number.isNaN(Date.parse(req.query.before)) ? new Date(req.query.before) : null;
  try {
    const { rows } = await dbOf(req).query(
      `SELECT id, event, area, file_name, sha256, quarantine_id, actor_id, actor_kind, actor_name, detail, created_at
         FROM file_scan_events
        WHERE ($1::text IS NULL OR event = $1)
          AND ($2::text IS NULL OR file_name ILIKE $2 OR actor_name ILIKE $2 OR sha256 ILIKE $2)
          AND ($3::timestamptz IS NULL OR created_at < $3)
        ORDER BY created_at DESC LIMIT $4`, [event, q, before, clampLimit(req.query.limit, 100)]);
    res.json({ items: rows });
  } catch (err) { fail(res, err, 'load the activity log'); }
});

router.get('/policy', viewPolicy, async (req, res) => {
  try {
    const settings = await fsec.getSettings(dbOf(req));
    let feed = null;
    try {
      const { rows } = await req.app.locals.pool.query(
        `SELECT (SELECT count(*)::int FROM public.malware_fingerprints) AS fingerprints,
                (SELECT row_to_json(r) FROM (SELECT status, added, message, started_at, finished_at FROM public.malware_feed_runs ORDER BY started_at DESC LIMIT 1) r) AS last_run`);
      feed = rows[0];
    } catch (err) { if (err.code !== '42P01') throw err; }
    res.json({
      installed: settings.installed,
      settings: {
        recheck_on_release: settings.recheck_on_release,
        fingerprint_list_enabled: settings.fingerprint_list_enabled,
        fingerprint_frequency: settings.fingerprint_frequency,
        compare_new_fingerprints: settings.compare_new_fingerprints,
        community_rules_enabled: settings.community_rules_enabled !== false,
        last_fingerprint_sync_at: settings.last_fingerprint_sync_at,
        last_compare_at: settings.last_compare_at,
        updated_at: settings.updated_at || null,
      },
      policy: fsec.describePolicy(settings),
      frequencies: Object.keys(fingerprints.FREQUENCY_DAYS),
      feed,
      community: require('../services/fileSecurity/engines').communityInfo(),
    });
  } catch (err) { fail(res, err, 'load the policy'); }
});

router.put('/policy', editPolicy, async (req, res) => {
  const b = req.body || {};
  const current = await fsec.getSettings(dbOf(req)).catch(() => null);
  if (!current || !current.installed) return res.status(409).json({ error: 'File security is not set up yet: run migration 150_file_security.sql.' });

  const allowed = { ...(current.allowed_types || {}) };
  if (b.allowed && typeof b.allowed === 'object') {
    for (const [area, list] of Object.entries(b.allowed)) {
      if (!AREAS[area] || !AREAS[area].configurable) return res.status(400).json({ error: `Allowed types cannot be changed for "${area}"` });
      if (!Array.isArray(list) || list.some((t) => !TYPE_KEYS.includes(t))) return res.status(400).json({ error: `Unknown file type for "${area}"` });
      allowed[area] = [...new Set(list)];
    }
  }
  const bool = (k) => (typeof b[k] === 'boolean' ? b[k] : current[k]);
  const frequency = b.fingerprint_frequency === undefined ? current.fingerprint_frequency : b.fingerprint_frequency;
  if (!fingerprints.FREQUENCY_DAYS[frequency]) return res.status(400).json({ error: 'Unknown frequency' });

  const next = {
    allowed_types: allowed,
    recheck_on_release: bool('recheck_on_release'),
    fingerprint_list_enabled: bool('fingerprint_list_enabled'),
    fingerprint_frequency: frequency,
    compare_new_fingerprints: bool('compare_new_fingerprints'),
    community_rules_enabled: typeof b.community_rules_enabled === 'boolean' ? b.community_rules_enabled : current.community_rules_enabled !== false,
  };
  try {
    await dbOf(req).query(
      `INSERT INTO file_scan_settings (singleton, allowed_types, recheck_on_release, fingerprint_list_enabled, fingerprint_frequency, compare_new_fingerprints, community_rules_enabled, updated_by, updated_at)
       VALUES (true, $1, $2, $3, $4, $5, $7, $6, now())
       ON CONFLICT (singleton) DO UPDATE SET allowed_types = EXCLUDED.allowed_types, recheck_on_release = EXCLUDED.recheck_on_release,
         fingerprint_list_enabled = EXCLUDED.fingerprint_list_enabled, fingerprint_frequency = EXCLUDED.fingerprint_frequency,
         compare_new_fingerprints = EXCLUDED.compare_new_fingerprints, community_rules_enabled = EXCLUDED.community_rules_enabled, updated_by = EXCLUDED.updated_by, updated_at = now()`,
      [JSON.stringify(next.allowed_types), next.recheck_on_release, next.fingerprint_list_enabled, next.fingerprint_frequency,
        next.compare_new_fingerprints, req.user.id, next.community_rules_enabled]);
    res.json({ ok: true, settings: next, policy: fsec.describePolicy({ ...current, ...next }) });
  } catch (err) { fail(res, err, 'save the policy'); }
});

router.post('/fingerprints/sync', editPolicy, async (req, res) => {
  try {
    const r = await fingerprints.runForPractice(req.app.locals.pool, dbOf(req), { force: true });
    if (r.status === 'off') return res.status(409).json({ error: 'The known-malware list is switched off for this practice.' });
    if (r.status === 'not_installed') return res.status(409).json({ error: 'File security is not set up yet: run migration 150_file_security.sql.' });
    if (r.status === 'failed') return res.status(502).json({ error: `The list could not be downloaded: ${r.message}` });
    res.json(r);
  } catch (err) { fail(res, err, 'update the list'); }
});

module.exports = router;
