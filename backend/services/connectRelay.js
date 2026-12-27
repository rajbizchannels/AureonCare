/**
 * AureonCare Connect, cloud side (migration 159). See docs/self-hosted/CONNECT.md.
 *
 * An installed server that switches Connect on registers here with its licence and an X25519
 * public key, and gets a relay token. Deliveries for it (WhatsApp messages to its number, a
 * finished Zoom or WhatsApp sign-up) are sealed to its key at once (utils/connectCrypto) and
 * wait in control.connect_events until it collects them; collected or after 7 days they are
 * deleted. AureonCare cannot open what waits.
 */
const crypto = require('crypto');
const cc = require('../utils/connectCrypto');
const lic = require('./selfHostedLicence');

class ConnectError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}

const SERVICES = ['whatsapp', 'zoom'];
const cleanServices = (list) => [...new Set((Array.isArray(list) ? list : []).filter((s) => SERVICES.includes(s)))];

/**
 * Register an installation. The licence must be one AureonCare issued and has not revoked or
 * let lapse. One relay per licence: registering again replaces the previous one (for example
 * after moving to a new computer), whose token then stops working.
 */
async function register(pool, { licence, publicKey, practiceName, installationId, services, acceptedBy }) {
  const pem = await lic.publicKeyPem(pool);
  const v = lic.verify(String(licence || ''), crypto.createPublicKey(pem));
  if (!v.ok) throw new ConnectError(v.reason, 403);
  const { rows: [row] } = await pool.query(
    'SELECT id, status, licence_number FROM control.selfhosted_licences WHERE id = $1', [v.payload.id]);
  if (!row) throw new ConnectError('This licence is not known to AureonCare.', 403);
  if (row.status !== 'active') throw new ConnectError('This licence has been withdrawn. Contact AureonCare.', 403);
  if (lic.standing(v.payload).state === 'expired') throw new ConnectError('This licence has ended. Add a current licence first.', 403);
  if (!cc.isPublicKey(publicKey)) throw new ConnectError('The installation did not send a valid key.', 400);

  const token = cc.newToken();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows: old } = await client.query(
      `UPDATE control.connect_relays SET status = 'disabled', disabled_at = now(), disabled_reason = 'replaced'
        WHERE licence_id = $1 AND status = 'active' RETURNING id`, [row.id]);
    const { rows: [relay] } = await client.query(
      `INSERT INTO control.connect_relays (licence_id, licence_number, installation_id, practice_name, public_key_pem,
          token_hash, services, terms_accepted_by, terms_accepted_at, last_seen_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,now(),now()) RETURNING id`,
      [row.id, row.licence_number, installationId ? String(installationId).slice(0, 80) : null,
        practiceName ? String(practiceName).slice(0, 200) : v.payload.licensee, String(publicKey),
        cc.hashToken(token), cleanServices(services), acceptedBy ? String(acceptedBy).slice(0, 200) : null]);
    // The same practice on a new computer (restored from its backup) keeps its WhatsApp number.
    if (old.length) {
      await client.query('UPDATE control.connect_routes SET relay_id = $1 WHERE relay_id = ANY($2::uuid[])', [relay.id, old.map((o) => o.id)]);
    }
    await client.query('COMMIT');
    return { relayId: relay.id, token };
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

let seenAt = new Map();
/** The active relay a token belongs to, or null. */
async function authenticate(pool, header) {
  const m = /^Bearer\s+([A-Za-z0-9_-]{20,})$/.exec(String(header || ''));
  if (!m) return null;
  const { rows: [relay] } = await pool.query(
    `SELECT r.*, l.status AS licence_status FROM control.connect_relays r
       LEFT JOIN control.selfhosted_licences l ON l.id = r.licence_id
      WHERE r.token_hash = $1 AND r.status = 'active'`, [cc.hashToken(m[1])]);
  if (!relay || relay.licence_status === 'revoked') return null;
  const last = seenAt.get(relay.id) || 0;
  if (Date.now() - last > 60000) {
    seenAt.set(relay.id, Date.now());
    await pool.query('UPDATE control.connect_relays SET last_seen_at = now() WHERE id = $1', [relay.id]).catch(() => {});
  }
  return relay;
}

async function setServices(pool, relay, services) {
  const list = cleanServices(services);
  await pool.query('UPDATE control.connect_relays SET services = $2 WHERE id = $1', [relay.id, list]);
  return list;
}

async function disable(pool, relay, reason = 'switched off') {
  await pool.query(
    `UPDATE control.connect_relays SET status = 'disabled', disabled_at = now(), disabled_reason = $2 WHERE id = $1`,
    [relay.id, reason]);
  await pool.query('DELETE FROM control.connect_events WHERE relay_id = $1', [relay.id]);
  await pool.query('DELETE FROM control.connect_routes WHERE relay_id = $1', [relay.id]);
}

/** Seal a delivery to the relay's key and queue it. */
async function enqueue(pool, relayId, kind, value) {
  const { rows: [relay] } = await pool.query(
    `SELECT public_key_pem FROM control.connect_relays WHERE id = $1 AND status = 'active'`, [relayId]);
  if (!relay) return false;
  await pool.query('INSERT INTO control.connect_events (relay_id, kind, sealed) VALUES ($1,$2,$3)',
    [relayId, kind, JSON.stringify(cc.sealFor(relay.public_key_pem, value))]);
  return true;
}

async function pull(pool, relay, limit = 50) {
  await pool.query('DELETE FROM control.connect_events WHERE expires_at < now()').catch(() => {});
  const { rows } = await pool.query(
    `SELECT id, kind, sealed, created_at FROM control.connect_events
      WHERE relay_id = $1 ORDER BY created_at, id LIMIT $2`, [relay.id, Math.min(Math.max(Number(limit) || 50, 1), 100)]);
  return rows.map((r) => ({ id: r.id, kind: r.kind, sealed: r.sealed, createdAt: r.created_at }));
}

async function ack(pool, relay, ids) {
  const list = (Array.isArray(ids) ? ids : []).filter((x) => /^[0-9a-f-]{36}$/i.test(String(x))).slice(0, 200);
  if (!list.length) return 0;
  const r = await pool.query('DELETE FROM control.connect_events WHERE relay_id = $1 AND id = ANY($2::uuid[])', [relay.id, list]);
  return r.rowCount;
}

// ── Routing ──────────────────────────────────────────────────────────────────

async function addRoute(pool, relayId, kind, externalId) {
  await pool.query(
    `INSERT INTO control.connect_routes (kind, external_id, relay_id) VALUES ($1,$2,$3)
     ON CONFLICT (kind, external_id) DO UPDATE SET relay_id = EXCLUDED.relay_id, created_at = now()`,
    [kind, String(externalId), relayId]);
}

/** relay id for each of these external ids that belongs to an active relay. → Map(id → relayId) */
async function routesFor(pool, kind, externalIds) {
  const ids = [...new Set(externalIds.map(String))];
  if (!ids.length) return new Map();
  const { rows } = await pool.query(
    `SELECT r.external_id, r.relay_id FROM control.connect_routes r
       JOIN control.connect_relays c ON c.id = r.relay_id AND c.status = 'active'
      WHERE r.kind = $1 AND r.external_id = ANY($2::text[])`, [kind, ids]).catch(() => ({ rows: [] }));
  return new Map(rows.map((r) => [r.external_id, r.relay_id]));
}

/**
 * Split a WhatsApp webhook delivery: changes for numbers connected through Connect are queued
 * for their installation; the rest is returned for the cloud to handle as usual.
 */
async function divertWhatsApp(pool, payload) {
  if (!payload || payload.object !== 'whatsapp_business_account' || !Array.isArray(payload.entry)) return { payload, diverted: 0 };
  const numberOf = (ch) => String(((ch && ch.value && ch.value.metadata) || {}).phone_number_id || '').replace(/\D/g, '');
  const all = payload.entry.flatMap((e) => (e && e.changes) || []).map(numberOf).filter(Boolean);
  const routes = await routesFor(pool, 'whatsapp_number', all);
  if (!routes.size) return { payload, diverted: 0 };
  let diverted = 0;
  const keep = [];
  for (const entry of payload.entry) {
    const stay = [];
    for (const change of (entry && entry.changes) || []) {
      const relayId = routes.get(numberOf(change));
      if (relayId) {
        await enqueue(pool, relayId, 'whatsapp.webhook', { object: payload.object, entry: [{ id: entry.id, changes: [change] }] });
        diverted += 1;
      } else stay.push(change);
    }
    if (stay.length) keep.push({ ...entry, changes: stay });
  }
  return { payload: { ...payload, entry: keep }, diverted };
}

// ── One-time links (connecting a service from the cloud) ─────────────────────

async function createSession(pool, relay, kind) {
  if (!['whatsapp', 'zoom'].includes(kind)) throw new ConnectError('Unknown service.');
  if (!relay.services.includes(kind)) throw new ConnectError(`Switch on ${kind === 'zoom' ? 'Zoom' : 'WhatsApp'} under AureonCare Connect first.`);
  const token = cc.newToken();
  await pool.query('INSERT INTO control.connect_sessions (token_hash, relay_id, kind) VALUES ($1,$2,$3)',
    [cc.hashToken(token), relay.id, kind]);
  return token;
}

/** A session that is still usable, with its relay. `consume` marks it used. */
async function session(pool, token, kind, { consume = false } = {}) {
  const { rows: [s] } = await pool.query(
    `SELECT s.*, r.practice_name, r.status AS relay_status FROM control.connect_sessions s
       JOIN control.connect_relays r ON r.id = s.relay_id
      WHERE s.token_hash = $1 AND s.kind = $2`, [cc.hashToken(token), kind]);
  if (!s || s.relay_status !== 'active' || s.used_at || new Date(s.expires_at) < new Date()) return null;
  if (consume) {
    const r = await pool.query('UPDATE control.connect_sessions SET used_at = now() WHERE token_hash = $1 AND used_at IS NULL', [s.token_hash]);
    if (!r.rowCount) return null;
  }
  return s;
}

async function listRelays(pool) {
  const { rows } = await pool.query(
    `SELECT r.id, r.licence_number, r.practice_name, r.services, r.status, r.created_at, r.last_seen_at,
            r.terms_accepted_by, r.terms_accepted_at, r.disabled_at, r.disabled_reason,
            (SELECT count(*)::int FROM control.connect_events e WHERE e.relay_id = r.id) AS waiting,
            (SELECT array_agg(external_id) FROM control.connect_routes x WHERE x.relay_id = r.id) AS numbers
       FROM control.connect_relays r ORDER BY r.status, r.created_at DESC LIMIT 500`);
  return rows;
}

module.exports = {
  ConnectError, SERVICES, register, authenticate, setServices, disable, enqueue, pull, ack,
  addRoute, routesFor, divertWhatsApp, createSession, session, listRelays,
};
