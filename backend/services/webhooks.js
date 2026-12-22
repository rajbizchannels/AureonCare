/**
 * Webhooks for the Integration API (migration 154). A practice registers HTTPS endpoints and the
 * events it wants; each event is sent as a signed POST following the Standard Webhooks
 * specification (https://www.standardwebhooks.com):
 *
 *   webhook-id         the event id (the same on every retry, so receivers can de-duplicate)
 *   webhook-timestamp  Unix seconds when this attempt was signed
 *   webhook-signature  "v1,<base64 HMAC-SHA256(secret, `${id}.${timestamp}.${body}`)>"
 *
 * The secret is "whsec_<base64>" and is shown once; it is stored sealed (utils/secretBox).
 * Payloads are thin: event type, time and the ids of what changed — never names, dates of birth
 * or notes. The receiver fetches the record with its API key, so access stays scoped and audited.
 *
 * Delivery: tried at once, then again after 1 min, 5 min, 30 min, 2 h, 8 h and 24 h (7 tries).
 * Retries run whenever later events go out, from the daily jobs and from
 * /api/internal/cron/webhooks. A 2xx answer is success; redirects are not followed. An endpoint
 * that fails 25 tries in a row is switched off and the practice's admins are told.
 */
const crypto = require('crypto');
const { seal, open } = require('../utils/secretBox');
const safeUrl = require('../utils/safeUrl');
const assertSafeExternalUrl = (...a) => safeUrl.assertSafeExternalUrl(...a); // via the module, so tests can stand in for it

const EVENTS = {
  'patient.created': 'A patient was added',
  'patient.updated': "A patient's details changed",
  'appointment.created': 'An appointment was booked',
  'appointment.updated': 'An appointment changed: time, provider, status or details',
  'appointment.cancelled': 'An appointment was cancelled',
  'payment.received': 'A payment was recorded',
};
const RETRY_MINUTES = [1, 5, 30, 120, 480, 1440];
const MAX_ATTEMPTS = RETRY_MINUTES.length + 1;
const DISABLE_AFTER = 25;
const TIMEOUT_MS = 10000;

const newSecret = () => `whsec_${crypto.randomBytes(32).toString('base64')}`;
const keyBytes = (secret) => Buffer.from(String(secret).replace(/^whsec_/, ''), 'base64');
const newEventId = () => `evt_${crypto.randomBytes(12).toString('hex')}`;

/** The Standard Webhooks signature header value for one attempt. */
function sign(secret, id, timestamp, body) {
  const mac = crypto.createHmac('sha256', keyBytes(secret)).update(`${id}.${timestamp}.${body}`).digest('base64');
  return `v1,${mac}`;
}
/** Receiver-side check (used by tests and shown in the docs): constant-time, 5-minute tolerance. */
function verify(secret, headers, body, { toleranceSeconds = 300, now = Date.now() } = {}) {
  const id = headers['webhook-id']; const ts = Number(headers['webhook-timestamp']);
  if (!id || !ts || Math.abs(now / 1000 - ts) > toleranceSeconds) return false;
  const want = Buffer.from(sign(secret, id, ts, body).slice(3));
  return String(headers['webhook-signature'] || '').split(' ').some((part) => {
    const [v, sig] = part.split(','); if (v !== 'v1' || !sig) return false;
    const got = Buffer.from(sig); return got.length === want.length && crypto.timingSafeEqual(got, want);
  });
}

function cleanEvents(list) {
  const arr = Array.isArray(list) ? [...new Set(list.map(String))] : [];
  const unknown = arr.filter((e) => !EVENTS[e]);
  if (unknown.length) { const e = new Error(`Unknown event: ${unknown.join(', ')}`); e.statusCode = 400; throw e; }
  if (!arr.length) { const e = new Error('Choose at least one event.'); e.statusCode = 400; throw e; }
  return arr;
}
const present = (r) => r && ({
  id: r.id, url: r.url, description: r.description || null, events: r.events, enabled: r.is_active,
  disabled_reason: r.disabled_reason || null, secret_prefix: r.secret_prefix,
  last_success_at: r.last_success_at, last_failure_at: r.last_failure_at, created_at: r.created_at,
  expires_at: r.expires_at || null, expired: !!(r.expires_at && new Date(r.expires_at) <= new Date()), created_by_key: r.created_by_key || null,
});

async function list(pool, practiceId) {
  const { rows } = await pool.query(
    'SELECT * FROM public.webhook_endpoints WHERE practice_id = $1 AND deleted_at IS NULL ORDER BY created_at DESC', [practiceId]);
  return rows.map(present);
}
async function get(pool, practiceId, id) {
  const { rows: [r] } = await pool.query(
    'SELECT * FROM public.webhook_endpoints WHERE id::text = $1::text AND practice_id = $2 AND deleted_at IS NULL', [id, practiceId]);
  return r || null;
}
const LIVE = `(e.expires_at IS NULL OR e.expires_at > now())
  AND (e.created_by_key IS NULL OR EXISTS (SELECT 1 FROM public.practice_api_keys k WHERE k.id = e.created_by_key
        AND k.revoked_at IS NULL AND (k.expires_at IS NULL OR k.expires_at > now())))`;
const EXPIRY_DAYS = [1, 7, 30, 90, 180, 365, null];

/**
 * Create an endpoint. Made with an API key: it lives as long as that key does (and no longer than
 * `expiresInDays`). Made by an admin in Settings: `expiresInDays` from EXPIRY_DAYS, null = no limit.
 */
async function create(pool, practiceId, { url, events, description, expiresInDays }, { userId = null, keyId = null, keyExpiresAt = null } = {}) {
  if (expiresInDays !== undefined && !EXPIRY_DAYS.includes(expiresInDays === null ? null : Number(expiresInDays))) {
    const e = new Error(`Choose a time limit: ${EXPIRY_DAYS.map((d) => (d ? `${d} days` : 'no limit')).join(', ')}.`); e.statusCode = 400; throw e;
  }
  let expiresAt = expiresInDays ? new Date(Date.now() + Number(expiresInDays) * 86400000) : null;
  if (keyExpiresAt && (!expiresAt || new Date(keyExpiresAt) < expiresAt)) expiresAt = new Date(keyExpiresAt);
  const safe = await assertSafeExternalUrl(url, { label: 'Webhook URL' });
  const ev = cleanEvents(events);
  const { rows: [{ n }] } = await pool.query(
    'SELECT count(*)::int AS n FROM public.webhook_endpoints WHERE practice_id = $1 AND deleted_at IS NULL', [practiceId]);
  if (n >= 10) { const e = new Error('A practice can have up to 10 webhook endpoints.'); e.statusCode = 409; throw e; }
  const secret = newSecret();
  const { rows: [r] } = await pool.query(
    `INSERT INTO public.webhook_endpoints (practice_id, url, description, events, secret_sealed, secret_prefix, created_by, created_by_key, expires_at)
     VALUES ($1, $2, $3, $4::text[], $5, $6, $7, $8, $9) RETURNING *`,
    [practiceId, safe.toString(), description ? String(description).slice(0, 200) : null, ev, seal(secret), secret.slice(0, 12), userId, keyId, expiresAt]);
  return { ...present(r), secret };
}
async function update(pool, practiceId, id, { url, events, description, enabled }) {
  const r = await get(pool, practiceId, id);
  if (!r) return null;
  const next = {
    url: url !== undefined ? (await assertSafeExternalUrl(url, { label: 'Webhook URL' })).toString() : r.url,
    events: events !== undefined ? cleanEvents(events) : r.events,
    description: description !== undefined ? (description ? String(description).slice(0, 200) : null) : r.description,
    active: enabled !== undefined ? !!enabled : r.is_active,
  };
  const { rows: [u] } = await pool.query(
    `UPDATE public.webhook_endpoints SET url = $3, events = $4::text[], description = $5, is_active = $6,
            disabled_reason = CASE WHEN $6 THEN NULL ELSE disabled_reason END,
            failure_streak = CASE WHEN $6 AND NOT is_active THEN 0 ELSE failure_streak END, updated_at = now()
      WHERE id = $1 AND practice_id = $2 RETURNING *`, [r.id, practiceId, next.url, next.events, next.description, next.active]);
  return present(u);
}
async function remove(pool, practiceId, id) {
  const { rowCount } = await pool.query(
    `UPDATE public.webhook_endpoints SET deleted_at = now(), is_active = false WHERE id::text = $1::text AND practice_id = $2 AND deleted_at IS NULL`,
    [id, practiceId]);
  if (rowCount) await pool.query(`UPDATE public.webhook_deliveries SET status = 'failed', last_error = 'Endpoint deleted' WHERE endpoint_id::text = $1::text AND status = 'pending'`, [id]);
  return rowCount > 0;
}
async function deliveries(pool, practiceId, id, limit = 50) {
  const { rows } = await pool.query(
    `SELECT id, event_id, event_type, status, attempts, last_status_code, last_error, next_attempt_at, delivered_at, created_at
       FROM public.webhook_deliveries WHERE endpoint_id::text = $1::text AND practice_id = $2 ORDER BY created_at DESC LIMIT $3`,
    [id, practiceId, Math.min(200, Math.max(1, Number(limit) || 50))]);
  return rows;
}

/**
 * Queue an event for every active endpoint of the practice that subscribed to it, then try to
 * send at once (without waiting). `data` holds ids only.
 */
async function emit(pool, practiceId, type, data) {
  if (!practiceId || !EVENTS[type]) return 0;
  try {
    const { rows: eps } = await pool.query(
      `SELECT e.id FROM public.webhook_endpoints e WHERE e.practice_id = $1 AND e.is_active AND e.deleted_at IS NULL AND $2 = ANY(e.events) AND ${LIVE}`,
      [practiceId, type]);
    if (!eps.length) return 0;
    const eventId = newEventId();
    const payload = { id: eventId, type, timestamp: new Date().toISOString(), practice_id: practiceId, data };
    for (const ep of eps) {
      await pool.query(
        `INSERT INTO public.webhook_deliveries (endpoint_id, practice_id, event_id, event_type, payload) VALUES ($1, $2, $3, $4, $5)`,
        [ep.id, practiceId, eventId, type, payload]);
    }
    runDue(rootPool(pool), { practiceId }).catch((e) => console.error('[webhooks] send failed:', e.message));
    return eps.length;
  } catch (e) {
    if (e.code !== '42P01') console.error('[webhooks] emit failed:', e.message); // 42P01: migration 154 not applied yet
    return 0;
  }
}
// Deliveries run on the shared pool, outside any request's tenant connection.
function rootPool(pool) { try { return require('../db'); } catch { return pool; } }

/** Send one HTTP attempt. Resolves { ok, status, error }. */
async function send(url, secret, payload) {
  try { await assertSafeExternalUrl(url, { label: 'Webhook URL' }); } catch (e) { return { ok: false, status: null, error: e.message }; }
  const body = JSON.stringify(payload);
  const ts = Math.floor(Date.now() / 1000);
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
  try {
    const r = await fetch(url, {
      method: 'POST', redirect: 'manual', signal: ctl.signal, body,
      headers: {
        'Content-Type': 'application/json', 'User-Agent': 'AureonCare-Webhooks/1',
        'webhook-id': payload.id, 'webhook-timestamp': String(ts), 'webhook-signature': sign(secret, payload.id, ts, body),
      },
    });
    return { ok: r.status >= 200 && r.status < 300, status: r.status, error: r.status >= 300 ? `HTTP ${r.status}` : null };
  } catch (e) {
    return { ok: false, status: null, error: e.name === 'AbortError' ? 'Timed out after 10 seconds' : e.message };
  } finally { clearTimeout(timer); }
}

/** Send every delivery that is due (optionally for one practice). Returns counts. */
async function runDue(pool, { practiceId = null, limit = 100 } = {}) {
  const out = { sent: 0, failed: 0, retrying: 0 };
  let rows;
  try {
    ({ rows } = await pool.query(
      `UPDATE public.webhook_deliveries d SET next_attempt_at = now() + interval '5 minutes'
        WHERE d.id IN (SELECT id FROM public.webhook_deliveries
                        WHERE status = 'pending' AND next_attempt_at <= now() AND ($1::uuid IS NULL OR practice_id = $1)
                        ORDER BY next_attempt_at LIMIT $2 FOR UPDATE SKIP LOCKED)
        RETURNING d.*`, [practiceId, limit]));
  } catch (e) { if (e.code === '42P01') return out; throw e; }
  for (const d of rows) {
    const { rows: [ep] } = await pool.query(`SELECT e.*, ${LIVE} AS live FROM public.webhook_endpoints e WHERE e.id = $1`, [d.endpoint_id]);
    if (!ep || ep.deleted_at || !ep.is_active || !ep.live) {
      await pool.query(`UPDATE public.webhook_deliveries SET status = 'failed', last_error = $2 WHERE id = $1`,
        [d.id, ep && !ep.live ? 'Endpoint expired (its time limit, or the API key that created it, has ended)' : 'Endpoint switched off']);
      out.failed += 1; continue;
    }
    const r = await send(ep.url, open(ep.secret_sealed), d.payload);
    const attempts = d.attempts + 1;
    if (r.ok) {
      await pool.query(`UPDATE public.webhook_deliveries SET status = 'delivered', attempts = $2, last_status_code = $3, last_error = NULL, delivered_at = now() WHERE id = $1`,
        [d.id, attempts, r.status]);
      await pool.query('UPDATE public.webhook_endpoints SET failure_streak = 0, last_success_at = now() WHERE id = $1', [ep.id]);
      out.sent += 1; continue;
    }
    const final = attempts >= MAX_ATTEMPTS;
    await pool.query(
      `UPDATE public.webhook_deliveries SET attempts = $2, last_status_code = $3, last_error = $4, status = $5,
              next_attempt_at = now() + ($6 || ' minutes')::interval WHERE id = $1`,
      [d.id, attempts, r.status, String(r.error || '').slice(0, 500), final ? 'failed' : 'pending', String(RETRY_MINUTES[attempts - 1] || 0)]);
    const { rows: [e] } = await pool.query(
      'UPDATE public.webhook_endpoints SET failure_streak = failure_streak + 1, last_failure_at = now() WHERE id = $1 RETURNING failure_streak', [ep.id]);
    if (e && e.failure_streak >= DISABLE_AFTER) await disable(pool, ep, `Switched off after ${DISABLE_AFTER} failed deliveries in a row (last: ${r.error}).`);
    if (final) out.failed += 1; else out.retrying += 1;
  }
  return out;
}

async function disable(pool, ep, reason) {
  await pool.query('UPDATE public.webhook_endpoints SET is_active = false, disabled_reason = $2, updated_at = now() WHERE id = $1 AND is_active', [ep.id, reason]);
  try {
    const { rows } = await pool.query(
      `SELECT DISTINCT u.id FROM public.users u JOIN public.memberships m ON m.user_id = u.id
        WHERE m.practice_id = $1 AND m.status = 'active' AND m.role = 'admin'`, [ep.practice_id]);
    const { rows: [t] } = await pool.query('SELECT schema_name FROM control.tenants WHERE practice_id = $1 LIMIT 1', [ep.practice_id]);
    if (!t || !/^[a-z_][a-z0-9_]*$/.test(t.schema_name)) return;
    for (const u of rows) {
      await pool.query(`INSERT INTO "${t.schema_name}".notifications (user_id, type, message, read, created_at) VALUES ($1, 'webhook.disabled', $2, false, now())`,
        [u.id, `A webhook endpoint (${new URL(ep.url).host}) was switched off: ${reason} Turn it back on in Settings → Integrations → API & webhooks.`]).catch(() => {});
    }
  } catch { /* telling admins is best-effort */ }
}

/** Send a test event to one endpoint now, outside the queue. */
async function test(pool, practiceId, id) {
  const r = await get(pool, practiceId, id);
  if (!r) return null;
  const payload = { id: newEventId(), type: 'webhook.test', timestamp: new Date().toISOString(), practice_id: practiceId, data: { endpoint_id: r.id } };
  return send(r.url, open(r.secret_sealed), payload);
}

module.exports = { EXPIRY_DAYS, EVENTS, RETRY_MINUTES, MAX_ATTEMPTS, list, get, create, update, remove, deliveries, emit, runDue, test, sign, verify, present };
