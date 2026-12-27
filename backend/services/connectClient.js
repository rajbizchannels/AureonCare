/**
 * AureonCare Connect, installed-server side (docs/self-hosted/CONNECT.md).
 *
 * Off until a practice administrator switches it on (Settings → AureonCare Connect) and accepts
 * that messages for the chosen services pass through AureonCare. Then this server:
 *   - registers with AureonCare's cloud using its licence and a key pair made here (X25519);
 *     the private key never leaves this server;
 *   - collects deliveries waiting for it over a connection it opens itself (every 5 seconds
 *     while there is traffic, easing to 30 seconds when quiet), opens them with its key and
 *     hands them to the same code the cloud uses (WhatsApp messages, Zoom sign-in);
 *   - asks AureonCare to refresh its Zoom sign-in, which needs AureonCare's Zoom secret.
 * Nothing is sent to AureonCare except what those services need.
 */
const axios = require('axios');
const cc = require('../utils/connectCrypto');
const { seal, open } = require('../utils/secretBox');

const CLOUD = () => (process.env.AC_CONNECT_URL || 'https://app.aureoncare.tech').replace(/\/+$/, '');
const SERVICES = ['whatsapp', 'zoom'];

class ConnectError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}

let state = { enabled: false, services: [] };
let poller = null;

const publicStatus = () => ({
  enabled: Boolean(state.enabled),
  whatsapp: Boolean(state.enabled && state.services.includes('whatsapp')),
  zoom: Boolean(state.enabled && state.services.includes('zoom')),
});

async function row(pool) {
  const { rows: [r] } = await pool.query('SELECT * FROM control.selfhosted_installation WHERE id');
  return r || null;
}

function remember(r) {
  state = {
    enabled: Boolean(r && r.connect_relay_id && r.connect_token),
    services: (r && r.connect_services) || [],
  };
  return state;
}

/** For the settings page. */
async function status(pool) {
  const r = await row(pool);
  remember(r);
  return {
    ...publicStatus(),
    services: state.services,
    acceptedBy: r && r.connect_accepted_by, acceptedAt: r && r.connect_accepted_at,
    lastSeenAt: r && r.connect_last_seen_at, lastError: r && r.connect_last_error,
    cloud: CLOUD(),
  };
}

function cloudError(e, what) {
  const msg = e && e.response && e.response.data && e.response.data.error;
  if (msg) return new ConnectError(msg, e.response.status === 401 ? 409 : 400);
  if (e && e.code && /ENOTFOUND|ECONNREFUSED|ETIMEDOUT|EAI_AGAIN|ECONNRESET/.test(e.code)) {
    return new ConnectError(`Could not reach AureonCare (${CLOUD()}) to ${what}. Check this computer's internet connection.`, 502);
  }
  return new ConnectError(`Could not ${what}: ${(e && e.message) || 'unknown error'}`, 502);
}

async function call(pool, method, path, body) {
  const r = await row(pool);
  if (!r || !r.connect_token) throw new ConnectError('AureonCare Connect is switched off.', 409);
  return axios({ method, url: `${CLOUD()}/api/connect${path}`, data: body, timeout: 25000,
    headers: { Authorization: `Bearer ${open(r.connect_token)}` } });
}

/** Switch Connect on. `acceptedBy` names the administrator who accepted the terms. */
async function enable(pool, { services, acceptedBy }) {
  const r = await row(pool);
  if (!r || !r.licence_text) throw new ConnectError('Add your AureonCare licence first (Settings → Licence).', 409);
  const list = [...new Set((services || []).filter((s) => SERVICES.includes(s)))];
  if (!list.length) throw new ConnectError('Choose at least one service.');
  const keys = cc.keyPair();
  const { rows: [p] } = await pool.query(
    `SELECT p.name FROM public.practices p JOIN control.tenants t ON t.practice_id = p.id AND t.status = 'active' ORDER BY t.created_at LIMIT 1`).catch(() => ({ rows: [] }));
  let res;
  try {
    res = await axios.post(`${CLOUD()}/api/connect/register`, {
      licence: r.licence_text, publicKey: keys.publicKey, practiceName: p ? p.name : null,
      installationId: r.installation_id, services: list, acceptedBy,
    }, { timeout: 25000 });
  } catch (e) { throw cloudError(e, 'switch Connect on'); }
  await pool.query(
    `UPDATE control.selfhosted_installation SET connect_relay_id = $1, connect_token = $2, connect_private_key = $3,
        connect_services = $4, connect_accepted_by = $5, connect_accepted_at = now(), connect_last_error = NULL WHERE id`,
    [res.data.relayId, seal(res.data.token), seal(keys.privateKey), list, acceptedBy || null]);
  remember(await row(pool));
  start(pool);
  return status(pool);
}

async function setServices(pool, services) {
  const list = [...new Set((services || []).filter((s) => SERVICES.includes(s)))];
  if (!list.length) throw new ConnectError('Choose at least one service, or switch Connect off.');
  try { await call(pool, 'PUT', '/services', { services: list }); } catch (e) { throw e instanceof ConnectError ? e : cloudError(e, 'save the services'); }
  await pool.query('UPDATE control.selfhosted_installation SET connect_services = $1 WHERE id', [list]);
  return status(pool);
}

async function disable(pool) {
  try { await call(pool, 'POST', '/disconnect', {}); } catch (_) { /* switched off here regardless */ }
  await pool.query(
    `UPDATE control.selfhosted_installation SET connect_relay_id = NULL, connect_token = NULL, connect_private_key = NULL,
        connect_services = '{}', connect_last_error = NULL WHERE id`);
  remember(await row(pool));
  stop();
  return status(pool);
}

/** A one-time link to connect a service, to open in the practice's browser. */
async function startSession(pool, kind) {
  if (!publicStatus()[kind]) throw new ConnectError(`Switch on ${kind === 'zoom' ? 'Zoom' : 'WhatsApp'} under Settings → AureonCare Connect first.`, 409);
  try { return (await call(pool, 'POST', '/sessions', { kind })).data; } catch (e) { throw e instanceof ConnectError ? e : cloudError(e, 'start the connection'); }
}

let poolRef = null;
async function zoomRefresh(refreshToken) {
  if (!poolRef) throw new Error('AureonCare Connect is not running.');
  try { return (await call(poolRef, 'POST', '/zoom/refresh', { refreshToken })).data; } catch (e) { throw cloudError(e, 'refresh the Zoom sign-in'); }
}

// ── Deliveries ───────────────────────────────────────────────────────────────

async function practiceTenant(pool) {
  const { rows: [t] } = await pool.query(
    `SELECT practice_id, schema_name FROM control.tenants WHERE status = 'active' ORDER BY created_at LIMIT 1`);
  if (!t) throw new Error('No active practice on this server.');
  return t;
}

const HANDLERS = {
  async 'whatsapp.connected'(pool, v) {
    const wa = require('./practiceWhatsApp');
    const t = await practiceTenant(pool);
    await wa.connect(pool, t.practice_id, { phoneNumberId: v.phoneNumberId, wabaId: v.wabaId, accessToken: v.accessToken, via: 'connect' });
    await wa.setupTemplates(pool, t.practice_id).catch((e) => console.error('[connect] WhatsApp message setup:', e.message));
  },
  async 'whatsapp.webhook'(pool, v) {
    await require('./practiceWhatsApp').handleWebhook(pool, v, 'all');
  },
  async 'zoom.connected'(pool, v) {
    const { withTenant } = require('../db/tenantClient');
    const t = await practiceTenant(pool);
    const expiresAt = Date.now() + (Number(v.expiresIn) || 3600) * 1000;
    await withTenant(pool, t.schema_name, (db) => db.query(
      `INSERT INTO telehealth_provider_settings (provider_type, access_token, refresh_token, token_type, token_scope,
          token_expires_at, account_id, zoom_user_id, zoom_user_email, is_enabled, settings)
       VALUES ('zoom', $1, $2, $3, $4, $5, $6, $7, $8, true, $9::jsonb)
       ON CONFLICT (provider_type) DO UPDATE SET access_token = EXCLUDED.access_token, refresh_token = EXCLUDED.refresh_token,
          token_type = EXCLUDED.token_type, token_scope = EXCLUDED.token_scope, token_expires_at = EXCLUDED.token_expires_at,
          account_id = EXCLUDED.account_id, zoom_user_id = EXCLUDED.zoom_user_id, zoom_user_email = EXCLUDED.zoom_user_email,
          is_enabled = true, settings = EXCLUDED.settings, updated_at = CURRENT_TIMESTAMP`,
      [seal(v.accessToken), seal(v.refreshToken || null), v.tokenType || 'Bearer', v.scope || null, expiresAt,
        v.accountId || null, v.userId || null, v.email || null,
        JSON.stringify({ via: 'connect', access_token: seal(v.accessToken), refresh_token: seal(v.refreshToken || null), expires_at: expiresAt, user_id: v.userId || null, email: v.email || null })]));
  },
};

/** Collect and handle what is waiting. → number handled */
async function pollOnce(pool) {
  const r = await row(pool);
  if (!r || !r.connect_token || !r.connect_private_key) return 0;
  let events;
  try {
    events = (await call(pool, 'GET', '/events')).data.events || [];
  } catch (e) {
    const err = e.response && e.response.status === 401
      ? 'AureonCare no longer recognises this server (Connect was switched on from another computer with this licence, or the licence was withdrawn). Switch Connect off and on again.'
      : cloudError(e, 'collect messages').message;
    await pool.query('UPDATE control.selfhosted_installation SET connect_last_error = $1 WHERE id', [err]).catch(() => {});
    throw new Error(err);
  }
  await pool.query('UPDATE control.selfhosted_installation SET connect_last_seen_at = now(), connect_last_error = NULL WHERE id').catch(() => {});
  if (!events.length) return 0;
  const key = open(r.connect_private_key);
  const done = [];
  for (const ev of events) {
    try {
      const value = cc.openWith(key, ev.sealed);
      const h = HANDLERS[ev.kind];
      if (h) await h(pool, value);
      else console.warn(`[connect] unknown delivery ${ev.kind}`);
    } catch (e) {
      // A delivery that cannot be handled is not retried for ever: it is logged and cleared.
      console.error(`[connect] ${ev.kind} failed:`, e.message);
      await pool.query('UPDATE control.selfhosted_installation SET connect_last_error = $1 WHERE id', [`${ev.kind}: ${e.message}`.slice(0, 500)]).catch(() => {});
    }
    done.push(ev.id);
  }
  await call(pool, 'POST', '/events/ack', { ids: done }).catch((e) => console.error('[connect] ack failed:', e.message));
  return done.length;
}

function start(pool) {
  poolRef = pool;
  if (poller || process.env.AC_SELF_HOSTED !== '1') return;
  let delay = 5000;
  let stopped = false;
  const tick = async () => {
    if (stopped) return;
    let n = 0;
    try { n = await pollOnce(pool); } catch (_) { n = 0; }
    delay = n ? 5000 : Math.min(delay + 5000, 30000);
    if (!stopped) poller.timer = setTimeout(tick, delay);
  };
  poller = { timer: setTimeout(tick, 1000), stop: () => { stopped = true; clearTimeout(poller && poller.timer); } };
  if (poller.timer.unref) poller.timer.unref();
}

function stop() { if (poller) { poller.stop(); poller = null; } }

/** At server start: remember the settings and collect if switched on. */
async function boot(pool) {
  poolRef = pool;
  const r = await row(pool).catch(() => null);
  remember(r);
  if (state.enabled) start(pool);
}

module.exports = {
  ConnectError, SERVICES, publicStatus, status, enable, setServices, disable, startSession,
  zoomRefresh, pollOnce, start, stop, boot, HANDLERS,
};
