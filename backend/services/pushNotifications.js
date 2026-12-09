// Push notifications to the AureonCare phone app, through Expo's push service.
//
// The app registers its Expo push token after sign-in (POST /api/push/devices); the token is
// stored against the account (public.push_devices, migration 133). Senders call notifyUsers()
// with account ids — staff users.id or patients.id, which are the same ids.
//
// Privacy: a push shows on the lock screen, so its title and body never carry clinical detail,
// a patient's name or message text. They say what kind of thing happened ("New secure message",
// "Appointment changed"); the app fetches the details after the person unlocks and opens it.
//
// AC_PUSH_ENABLED=false turns sending off (devices still register). AC_EXPO_ACCESS_TOKEN, when
// set, is sent as Expo's bearer token (needed once "enhanced push security" is on in Expo).
// Sending never throws into the caller: a failed push is logged and the request carries on.

const EXPO_PUSH_URL = 'https://exp.host/--/api/v2/push/send';
const EXPO_TOKEN = /^(ExponentPushToken|ExpoPushToken)\[[A-Za-z0-9_-]{10,}\]$/;
const PLATFORMS = new Set(['ios', 'android', 'web', 'unknown']);
const CHUNK = 100;               // Expo accepts up to 100 messages per request
const TIMEOUT_MS = 8000;

const enabled = () => String(process.env.AC_PUSH_ENABLED || 'true').toLowerCase() !== 'false';

/** The HTTP sender; tests swap it (_setSender) so nothing leaves the machine. */
let sender = async (messages) => {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const headers = { 'Content-Type': 'application/json', Accept: 'application/json' };
    if (process.env.AC_EXPO_ACCESS_TOKEN) headers.Authorization = `Bearer ${process.env.AC_EXPO_ACCESS_TOKEN}`;
    const res = await fetch(EXPO_PUSH_URL, { method: 'POST', headers, body: JSON.stringify(messages), signal: ctrl.signal });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`Expo push service answered HTTP ${res.status}`);
    return json;
  } finally { clearTimeout(timer); }
};
const _setSender = (fn) => { sender = fn; };

const isExpoToken = (t) => typeof t === 'string' && EXPO_TOKEN.test(t.trim());

/** Store (or re-own) a device token for an account. Returns the row. */
async function registerDevice(pool, { userId, practiceId = null, token, platform = 'unknown', appVersion = null }) {
  const tok = String(token || '').trim();
  if (!isExpoToken(tok)) { const e = new Error('Not an Expo push token.'); e.status = 400; throw e; }
  const plat = PLATFORMS.has(platform) ? platform : 'unknown';
  // A token is one phone: when someone else signs in on it, it moves to them.
  const { rows: [row] } = await pool.query(
    `INSERT INTO public.push_devices (user_id, practice_id, token, platform, app_version)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (token) DO UPDATE
       SET user_id = EXCLUDED.user_id, practice_id = EXCLUDED.practice_id, platform = EXCLUDED.platform,
           app_version = EXCLUDED.app_version, last_seen_at = now(), disabled_at = NULL, disabled_reason = NULL
     RETURNING id, user_id, platform, created_at, last_seen_at`,
    [userId, practiceId, tok, plat, appVersion ? String(appVersion).slice(0, 40) : null]);
  return row;
}

/** Stop pushing to a token (sign-out or "turn off notifications"). Only its owner may. */
async function unregisterDevice(pool, { userId, token }) {
  const { rowCount } = await pool.query(
    `UPDATE public.push_devices SET disabled_at = now(), disabled_reason = 'signed_out'
      WHERE token = $1 AND user_id = $2 AND disabled_at IS NULL`, [String(token || '').trim(), userId]);
  return rowCount > 0;
}

/**
 * Push one message to every live device of these accounts.
 * `msg` = { title, body, data } — keep title/body free of clinical detail (see header).
 * Returns { sent, disabled } (counts); never throws.
 */
async function notifyUsers(pool, userIds, msg) {
  const ids = [...new Set((userIds || []).filter(Boolean).map(String))];
  if (!ids.length || !enabled()) return { sent: 0, disabled: 0 };
  try {
    const { rows } = await pool.query(
      'SELECT token FROM public.push_devices WHERE user_id::text = ANY($1::text[]) AND disabled_at IS NULL', [ids]);
    if (!rows.length) return { sent: 0, disabled: 0 };
    const messages = rows.map((r) => ({
      to: r.token, sound: 'default', priority: 'high',
      title: String(msg.title || 'AureonCare').slice(0, 80),
      body: String(msg.body || '').slice(0, 160),
      data: msg.data || {},
      channelId: 'default',
    }));
    let sent = 0; const dead = [];
    for (let i = 0; i < messages.length; i += CHUNK) {
      const batch = messages.slice(i, i + CHUNK);
      const out = await sender(batch);
      const tickets = (out && Array.isArray(out.data)) ? out.data : [];
      tickets.forEach((t, k) => {
        if (t && t.status === 'ok') sent += 1;
        else if (t && t.details && t.details.error === 'DeviceNotRegistered') dead.push(batch[k].to);
      });
    }
    if (dead.length) {
      await pool.query(
        `UPDATE public.push_devices SET disabled_at = now(), disabled_reason = 'not_registered'
          WHERE token = ANY($1::text[]) AND disabled_at IS NULL`, [dead]);
    }
    return { sent, disabled: dead.length };
  } catch (e) {
    console.warn('[push] not sent:', e.message);
    return { sent: 0, disabled: 0, error: e.message };
  }
}

module.exports = { registerDevice, unregisterDevice, notifyUsers, isExpoToken, _setSender, EXPO_PUSH_URL };
