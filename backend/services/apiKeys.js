/**
 * Practice API keys (migration 103) — for scripts that import data without a person signing in.
 *
 *   create(db, { practiceId, name, createdBy }) → { key (shown once), record }
 *   list(db, practiceId)                         → records, newest first (never the key)
 *   revoke(db, practiceId, id)                   → true when a live key was revoked
 *   verify(db, presented)                        → { id, practiceId, scopes } | null
 *
 * A key looks like  ack_<12 random>_<32 random>  (base62). Only SHA-256(key) is stored, with the
 * first 12 characters as a prefix so people can tell keys apart in the list. Keys carry scopes:
 * 'import' for the data-import routes, and the Integration API v1 scopes below (routes/v1). A key
 * reaches only what its scopes allow; there is no "all" scope.
 */
const crypto = require('crypto');

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
const KEY_RE = /^ack_[A-Za-z0-9]{12}_[A-Za-z0-9]{32}$/;

function randomBase62(n) {
  let out = '';
  while (out.length < n) {
    for (const b of crypto.randomBytes(n * 2)) {
      if (b < 248 && out.length < n) out += ALPHABET[b % 62]; // 248 = 62 * 4: uniform
    }
  }
  return out;
}

const hashKey = (key) => crypto.createHash('sha256').update(`ac-api-key:${key}`).digest('hex');

const present = (r) => r && ({
  id: r.id, name: r.name, prefix: r.key_prefix, scopes: r.scopes, createdAt: r.created_at,
  createdBy: r.created_by, lastUsedAt: r.last_used_at, revokedAt: r.revoked_at,
  role: r.role || null, expiresAt: r.expires_at || null, allowedIps: r.allowed_ips || [],
  expired: !!(r.expires_at && new Date(r.expires_at) <= new Date()),
});

/** Every scope a key may carry, with what it allows (shown in Settings and the API reference). */
const SCOPES = {
  'practice:read': 'Practice details, providers, locations and services',
  'patients:read': 'Patient demographics and contact details',
  'patients:write': 'Create and update patients',
  'appointments:read': 'Appointments and free appointment times',
  'appointments:write': 'Book, reschedule and cancel appointments',
  'billing:read': 'Invoices and payments',
  'webhooks:manage': 'Create, list and delete webhook endpoints',
  import: 'Bulk data import (CSV and JSON)',
};
/**
 * What each scope needs from the role the key acts as (utils/permissionRegistry). A key reaches a
 * resource only when its scope AND that role's permission in Settings → Roles & Permissions both allow
 * it, so tightening a role's permissions also tightens every key issued with that role.
 */
const SCOPE_PERMISSIONS = {
  'practice:read': [['providers', 'providers', 'view']],
  'patients:read': [['patients', 'patients', 'view']],
  'patients:write': [['patients', 'patients', 'create'], ['patients', 'patients', 'edit']],
  'appointments:read': [['appointments', 'appointments', 'view']],
  'appointments:write': [['appointments', 'appointments', 'create'], ['appointments', 'appointments', 'edit']],
  'billing:read': [['accounts', 'invoices', 'view'], ['accounts', 'payments', 'view']],
  'webhooks:manage': 'admin',
  import: 'admin',
};
/** Roles a key may act as. */
const KEY_ROLES = ['admin', 'doctor', 'nurse', 'receptionist', 'billing_manager', 'staff'];
/** Time limits offered for a key, in days (null = no limit). */
const EXPIRY_DAYS = [1, 7, 30, 90, 180, 365, null];
const DEFAULT_EXPIRY_DAYS = 90;

/** The scopes asked for, cleaned: known ones only, no duplicates. Unknown names are an error. */
function cleanScopes(list) {
  const arr = Array.isArray(list) ? list.map((x) => String(x).trim()).filter(Boolean) : [];
  const unknown = arr.filter((x) => !SCOPES[x]);
  if (unknown.length) throw badReq(`Unknown scope: ${unknown.join(', ')}`);
  return [...new Set(arr)];
}
const badReq = (m) => Object.assign(new Error(m), { statusCode: 400 });

/** Whether `role` may hold `scope` in this practice (db = the practice's tenant db). */
async function roleAllows(db, role, scopeName) {
  const need = SCOPE_PERMISSIONS[scopeName];
  if (need === 'admin') return role === 'admin';
  if (!need) return false;
  const { can } = require('../middleware/modulePermissions');
  for (const [module, resource, action] of need) {
    if (!(await can(db, { role, module, resource, action }))) return false;
  }
  return true;
}

/** "203.0.113.7" or "203.0.113.0/24" (IPv4), or an exact IPv6 address. */
function cleanIps(list) {
  if (list == null || list === '') return null;
  const arr = (Array.isArray(list) ? list : String(list).split(/[\s,]+/)).map((x) => String(x).trim()).filter(Boolean);
  const net = require('net');
  for (const x of arr) {
    const [ip, bits] = x.split('/');
    const ok = net.isIPv4(ip) ? (bits === undefined || (/^\d+$/.test(bits) && +bits >= 8 && +bits <= 32)) : (net.isIPv6(ip) && bits === undefined);
    if (!ok) throw badReq(`Not an IP address or IPv4 range: ${x}`);
  }
  return arr.length ? [...new Set(arr)].slice(0, 20) : null;
}
const ipToInt = (ip) => ip.split('.').reduce((n, o) => (n * 256) + Number(o), 0);
/** Whether the caller's IP is on the key's allowlist (no list = any IP). */
function ipAllowed(allowed, ip) {
  if (!allowed || !allowed.length) return true;
  const net = require('net');
  const addr = String(ip || '').replace(/^::ffff:/, '');
  return allowed.some((x) => {
    const [base, bits] = x.split('/');
    if (!bits) return base === addr;
    if (!net.isIPv4(addr)) return false;
    const mask = bits === '32' ? 0xffffffff : (~((2 ** (32 - Number(bits))) - 1)) >>> 0;
    return ((ipToInt(addr) & mask) >>> 0) === ((ipToInt(base) & mask) >>> 0);
  });
}

/**
 * Create a key. Import keys (no scopes given) keep their old behaviour. Integration keys need a
 * role; every scope must be one that role is allowed (roleAllows). `expiresInDays`: one of
 * EXPIRY_DAYS; omitted = DEFAULT_EXPIRY_DAYS, null = no time limit.
 */
async function create(db, { practiceId, name, createdBy, scopes, role, expiresInDays, allowedIps, tenantDb }) {
  const granted = scopes === undefined ? ['import'] : cleanScopes(scopes);
  if (!granted.length) throw badReq('Choose at least one permission for the key.');
  let keyRole = null;
  if (scopes !== undefined) {
    keyRole = String(role || '').trim();
    if (!KEY_ROLES.includes(keyRole)) throw badReq(`Choose the role the key acts as: ${KEY_ROLES.join(', ')}.`);
    for (const sc of granted) {
      if (!(await roleAllows(tenantDb || db, keyRole, sc))) throw badReq(`The ${keyRole.replace('_', ' ')} role does not have permission for "${sc}" (Settings → Roles & Permissions).`);
    }
  }
  const days = expiresInDays === undefined ? (scopes === undefined ? null : DEFAULT_EXPIRY_DAYS) : expiresInDays;
  if (!EXPIRY_DAYS.includes(days === null ? null : Number(days))) throw badReq(`Choose a time limit: ${EXPIRY_DAYS.map((d) => (d ? `${d} days` : 'no limit')).join(', ')}.`);
  const ips = cleanIps(allowedIps);
  const key = `ack_${randomBase62(12)}_${randomBase62(32)}`;
  const { rows: [r] } = await db.query(
    `INSERT INTO public.practice_api_keys (practice_id, name, key_prefix, key_hash, scopes, created_by, role, expires_at, allowed_ips)
     VALUES ($1, $2, $3, $4, $5::text[], $6, $7, CASE WHEN $8::int IS NULL THEN NULL ELSE now() + make_interval(days => $8::int) END, $9::text[]) RETURNING *`,
    [practiceId, String(name || '').trim().slice(0, 100) || 'API key', key.slice(0, 16), hashKey(key), granted, createdBy || null,
      keyRole, days === null ? null : Number(days), ips]);
  return { key, record: present(r) };
}
async function list(db, practiceId) {
  const { rows } = await db.query(
    'SELECT * FROM public.practice_api_keys WHERE practice_id = $1 ORDER BY created_at DESC', [practiceId]);
  return rows.map(present);
}

async function revoke(db, practiceId, id) {
  const { rowCount } = await db.query(
    `UPDATE public.practice_api_keys SET revoked_at = now()
      WHERE id::text = $1::text AND practice_id = $2 AND revoked_at IS NULL`, [id, practiceId]);
  return rowCount > 0;
}

async function verify(db, presented) {
  const key = String(presented || '').trim();
  if (!KEY_RE.test(key)) return null;
  const { rows: [r] } = await db.query(
    `UPDATE public.practice_api_keys SET last_used_at = now()
      WHERE key_hash = $1 AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at > now())
      RETURNING id, practice_id, scopes, role, expires_at, allowed_ips, created_by, name`, [hashKey(key)]);
  return r ? { id: r.id, practiceId: r.practice_id, scopes: r.scopes || [], role: r.role || null, expiresAt: r.expires_at,
    allowedIps: r.allowed_ips || [], createdBy: r.created_by, name: r.name } : null;
}

module.exports = { create, list, revoke, verify, hashKey, KEY_RE, SCOPES, SCOPE_PERMISSIONS, KEY_ROLES, EXPIRY_DAYS, DEFAULT_EXPIRY_DAYS, cleanScopes, roleAllows, cleanIps, ipAllowed };
