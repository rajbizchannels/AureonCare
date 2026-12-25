/**
 * Self-hosted licences: signed in the cloud, checked offline on the practice's own server.
 *
 * A licence is plain text the practice can email, save or paste:
 *
 *   -----BEGIN AUREONCARE LICENCE-----
 *   Licence LIC-2026-0001 for Example Practice, valid until 2027-12-31
 *   <base64url(JSON payload)>.<base64url(Ed25519 signature)>
 *   -----END AUREONCARE LICENCE-----
 *
 * Only the token line counts; the text around it is for people. The payload carries who the
 * licence is for, the provider and location limits, and the dates. The installed server checks
 * the signature with AureonCare's public key (bundled with the installer), so nothing is sent
 * anywhere and the licence cannot be edited without the signature failing.
 *
 * Expiry: 30 days of grace after valid_until, with warnings; after that the workspace is
 * read-only (nothing is lost, the same as an ended trial) until a new licence is added.
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const GRACE_DAYS = 30;
const WARN_DAYS = 45;
const BEGIN = '-----BEGIN AUREONCARE LICENCE-----';
const END = '-----END AUREONCARE LICENCE-----';

const b64u = (buf) => Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = (s) => Buffer.from(String(s).replace(/-/g, '+').replace(/_/g, '/'), 'base64');

class LicenceError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}

// ── Cloud: signing ────────────────────────────────────────────────────────────

/** The active signing key, created the first time it is needed. → { id, publicKeyPem, privateKey } */
async function signingKey(pool) {
  const { encrypt, decrypt } = require('../utils/messageCrypto');
  let { rows: [k] } = await pool.query('SELECT * FROM control.licence_signing_keys WHERE active LIMIT 1');
  if (!k) {
    const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
    const pub = publicKey.export({ type: 'spki', format: 'pem' });
    const enc = encrypt(privateKey.export({ type: 'pkcs8', format: 'pem' }));
    // Two first requests at once: the unique index lets one win; the other re-reads.
    await pool.query(
      `INSERT INTO control.licence_signing_keys (public_key_pem, private_key_enc) VALUES ($1, $2)
       ON CONFLICT DO NOTHING`, [pub, JSON.stringify(enc)]);
    ({ rows: [k] } = await pool.query('SELECT * FROM control.licence_signing_keys WHERE active LIMIT 1'));
  }
  const pem = decrypt(typeof k.private_key_enc === 'string' ? JSON.parse(k.private_key_enc) : k.private_key_enc);
  return { id: k.id, publicKeyPem: k.public_key_pem, privateKey: crypto.createPrivateKey(pem) };
}

async function publicKeyPem(pool) {
  return (await signingKey(pool)).publicKeyPem;
}

function formatLicence(payload, privateKey) {
  const body = b64u(JSON.stringify(payload));
  const sig = b64u(crypto.sign(null, Buffer.from(body), privateKey));
  return [BEGIN,
    `Licence ${payload.number} for ${payload.licensee}, valid until ${payload.validUntil}`,
    `${body}.${sig}`, END, ''].join('\n');
}

const isoDate = (d) => {
  const s = String(d || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(Date.parse(s))) return null;
  return s;
};
const limit = (v, label) => {
  if (v === undefined || v === null || v === '' || Number(v) === -1) return -1;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1 || n > 100000) throw new LicenceError(`${label} must be a whole number of at least 1, or empty for unlimited.`);
  return n;
};

async function nextNumber(client) {
  const year = new Date().getUTCFullYear();
  const { rows: [r] } = await client.query(
    `INSERT INTO control.gl_document_counters (kind, year, last_no) VALUES ('licence', $1, 1)
     ON CONFLICT (kind, year) DO UPDATE SET last_no = control.gl_document_counters.last_no + 1 RETURNING last_no`, [year]);
  return `LIC-${year}-${String(r.last_no).padStart(4, '0')}`;
}

/** Issue a licence. → the stored row (with licence_text). */
async function issue(pool, input, by = {}) {
  const licensee = String(input.licensee || '').trim();
  if (licensee.length < 2 || licensee.length > 200) throw new LicenceError('Enter who the licence is for (the practice name).');
  const email = String(input.contactEmail || '').trim() || null;
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new LicenceError('That email address does not look right.');
  const validFrom = isoDate(input.validFrom) || new Date().toISOString().slice(0, 10);
  const validUntil = isoDate(input.validUntil);
  if (!validUntil) throw new LicenceError('Choose the date the licence ends.');
  if (validUntil < validFrom) throw new LicenceError('The licence cannot end before it starts.');
  const maxProviders = limit(input.maxProviders, 'Providers');
  const maxLocations = limit(input.maxLocations, 'Locations');
  const country = input.country ? String(input.country).trim().toUpperCase().slice(0, 2) : null;
  const tenantId = input.tenantId && /^[0-9a-f-]{36}$/i.test(input.tenantId) ? input.tenantId : null;

  const key = await signingKey(pool);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const number = await nextNumber(client);
    const id = crypto.randomUUID();
    const payload = {
      v: 1, id, number, licensee, email, country, plan: 'onprem',
      maxProviders, maxLocations, validFrom, validUntil, issuedAt: new Date().toISOString(),
    };
    const text = formatLicence(payload, key.privateKey);
    const { rows: [row] } = await client.query(
      `INSERT INTO control.selfhosted_licences (id, licence_number, licensee, contact_email, country, max_providers, max_locations,
         valid_from, valid_until, notes, tenant_id, signing_key_id, licence_text, issued_by, issued_by_label)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) RETURNING *`,
      [id, number, licensee, email, country, maxProviders, maxLocations, validFrom, validUntil,
        input.notes ? String(input.notes).slice(0, 2000) : null, tenantId, key.id, text, by.id || null, by.label || null]);
    await client.query('COMMIT');
    return row;
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

async function list(pool, { limit: n = 200 } = {}) {
  const { rows } = await pool.query(
    `SELECT l.*, t.name AS tenant_name FROM control.selfhosted_licences l
       LEFT JOIN control.tenants t ON t.id = l.tenant_id
      ORDER BY l.created_at DESC LIMIT $1`, [Math.min(Number(n) || 200, 1000)]);
  return rows;
}

async function get(pool, id) {
  const { rows: [r] } = await pool.query('SELECT * FROM control.selfhosted_licences WHERE id = $1', [id]);
  if (!r) throw new LicenceError('Licence not found.', 404);
  return r;
}

/**
 * Mark a licence revoked in the console. An offline server cannot be told, so a revoked
 * licence keeps working there until it ends: revoking records the decision and stops it
 * being sent again; replacement licences are how terms change.
 */
async function revoke(pool, id, reason, by = {}) {
  const why = String(reason || '').trim();
  if (why.length < 5) throw new LicenceError('Say why the licence is being revoked.');
  const { rows: [r] } = await pool.query(
    `UPDATE control.selfhosted_licences SET status = 'revoked', revoked_at = now(), revoked_by = $2, revoke_reason = $3
      WHERE id = $1 AND status = 'active' RETURNING *`, [id, by.id || null, why]);
  if (!r) throw new LicenceError('That licence is not active.', 409);
  return r;
}

// ── Anywhere: reading and checking ────────────────────────────────────────────

/** The token line of a licence text, wherever it was pasted from. */
function tokenOf(text) {
  const lines = String(text || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  return lines.find((l) => /^[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{40,}$/.test(l)) || null;
}

/**
 * Check a licence against a public key. → { ok, reason?, payload? }
 * Signature first; dates are judged by status(), so an expired licence still reads.
 */
function verify(text, publicKey) {
  const token = tokenOf(text);
  if (!token) return { ok: false, reason: 'This is not an AureonCare licence. Paste the whole licence, including the BEGIN and END lines.' };
  const [body, sig] = token.split('.');
  let good = false;
  try { good = crypto.verify(null, Buffer.from(body), publicKey, unb64u(sig)); } catch (_) { good = false; }
  if (!good) return { ok: false, reason: 'This licence was not issued by AureonCare, or it has been changed.' };
  let payload;
  try { payload = JSON.parse(unb64u(body).toString('utf8')); } catch (_) { return { ok: false, reason: 'This licence could not be read.' }; }
  if (payload.v !== 1 || !payload.validUntil || !payload.licensee) return { ok: false, reason: 'This licence is for a different version of AureonCare.' };
  return { ok: true, payload };
}

const dayMs = 86400000;
/** Where a checked licence stands today. */
function standing(payload, now = new Date()) {
  const today = new Date(now.toISOString().slice(0, 10) + 'T00:00:00Z');
  const from = new Date(payload.validFrom + 'T00:00:00Z');
  const until = new Date(payload.validUntil + 'T00:00:00Z');
  const daysLeft = Math.round((until - today) / dayMs);
  if (today < from) return { state: 'not_yet_valid', daysLeft, message: `This licence starts on ${payload.validFrom}.` };
  if (daysLeft >= 0) {
    return daysLeft <= WARN_DAYS
      ? { state: 'expiring', daysLeft, message: `Your AureonCare licence ends on ${payload.validUntil} (in ${daysLeft} day${daysLeft === 1 ? '' : 's'}). Ask AureonCare for a renewal.` }
      : { state: 'valid', daysLeft, message: `Licensed until ${payload.validUntil}.` };
  }
  const graceLeft = GRACE_DAYS + daysLeft;
  if (graceLeft >= 0) {
    return { state: 'grace', daysLeft, message: `Your AureonCare licence ended on ${payload.validUntil}. AureonCare keeps working for ${graceLeft} more day${graceLeft === 1 ? '' : 's'}; after that it becomes read-only until a new licence is added.` };
  }
  return { state: 'expired', daysLeft, message: `Your AureonCare licence ended on ${payload.validUntil}. AureonCare is read-only until an administrator adds a new licence (nothing has been lost).` };
}

// ── Installed server ──────────────────────────────────────────────────────────

const selfHosted = () => process.env.AC_SELF_HOSTED === '1';

let _pub = null;
/** AureonCare's licence public key, bundled with the installer. */
function bundledPublicKey() {
  if (_pub) return _pub;
  const file = process.env.AC_LICENCE_PUBKEY_FILE || path.join(__dirname, '..', 'config', 'licence-public-key.pem');
  _pub = crypto.createPublicKey(fs.readFileSync(file, 'utf8'));
  return _pub;
}

let _status = null; // cached, refreshed on change and every few minutes
let _statusAt = 0;

/** This installation's licence, checked. → { state, message, licence?, installationId } */
async function installationStatus(pool, { fresh = false } = {}) {
  if (!fresh && _status && Date.now() - _statusAt < 5 * 60 * 1000) return _status;
  const { rows: [row] } = await pool.query('SELECT * FROM control.selfhosted_installation WHERE id');
  let out;
  if (!row || !row.licence_text) {
    out = { state: 'missing', message: 'No AureonCare licence has been added. An administrator can add it in Settings → Licence.' };
  } else {
    let key;
    try { key = bundledPublicKey(); } catch (_) { key = null; }
    const v = key ? verify(row.licence_text, key) : { ok: false, reason: 'This installation cannot check licences (its licence key file is missing). Reinstall AureonCare.' };
    out = v.ok ? { ...standing(v.payload), licence: v.payload } : { state: 'invalid', message: v.reason };
  }
  out.installationId = row ? row.installation_id : null;
  _status = out; _statusAt = Date.now();
  return out;
}

/** The last checked status, without a query (entitlements use it on every request). */
function cachedStatus() { return _status; }

/** Add or replace this installation's licence. → status */
async function install(pool, text) {
  const v = verify(text, bundledPublicKey());
  if (!v.ok) throw new LicenceError(v.reason);
  const s = standing(v.payload);
  if (s.state === 'expired') throw new LicenceError(`This licence ended on ${v.payload.validUntil}. Ask AureonCare for a current one.`);
  await pool.query(
    `INSERT INTO control.selfhosted_installation (id, licence_text, licence_number, licence_updated_at)
     VALUES (true, $1, $2, now())
     ON CONFLICT (id) DO UPDATE SET licence_text = $1, licence_number = $2, licence_updated_at = now()`,
    [String(text).trim() + '\n', v.payload.number || null]);
  require('./entitlements').invalidateEntitlements();
  return installationStatus(pool, { fresh: true });
}

/**
 * Entitlements on an installed server: the licence decides the limits and whether the
 * workspace can be changed. Applied on top of the plan (services/entitlements.js).
 */
function applyToEntitlements(ent) {
  if (!selfHosted() || !ent) return ent;
  const s = _status;
  if (!s) return ent; // not read yet (the server reads it before it starts listening)
  const lic = s && s.licence;
  const usable = s && ['valid', 'expiring', 'grace'].includes(s.state);
  const out = { ...ent, licence: s ? { state: s.state, message: s.message, number: lic && lic.number, validUntil: lic && lic.validUntil } : null };
  if (lic) {
    out.providerLimit = lic.maxProviders === -1 ? -1 : lic.maxProviders;
    out.maxProviders = lic.maxProviders;
    out.locationLimit = lic.maxLocations === -1 ? -1 : lic.maxLocations;
    out.maxLocations = lic.maxLocations;
  }
  out.status = usable ? 'active' : 'licence_expired';
  out.isActive = Boolean(usable);
  out.isReadOnly = !usable;
  out.trialEnd = null;
  // The end of the grace period, which is when plan enforcement treats the plan as over.
  out.currentPeriodEnd = lic ? new Date(Date.parse(lic.validUntil + 'T23:59:59Z') + GRACE_DAYS * 86400000).toISOString() : null;
  return out;
}

module.exports = {
  LicenceError, GRACE_DAYS, signingKey, publicKeyPem, issue, list, get, revoke,
  verify, standing, tokenOf, installationStatus, cachedStatus, install, applyToEntitlements, selfHosted, formatLicence,
  _resetForTests: () => { _pub = null; _status = null; _statusAt = 0; },
};
