/**
 * Integration API v1 — authentication, scopes, errors and paging shared by every v1 route.
 *
 * A request carries a practice API key (services/apiKeys.js) as
 *   Authorization: Bearer ack_…      (RFC 6750)   or   X-API-Key: ack_…
 * The key belongs to one practice; every query runs in that practice's schema. Each route asks
 * for a scope (e.g. patients:read); a key without it gets 403 insufficient_scope.
 *
 * Errors are RFC 9457 problem details (application/problem+json):
 *   { type, title, status, detail, code, errors? }
 *
 * Safeguards checked on every call, in this order:
 *   1. a valid, unrevoked, unexpired key (keys can carry a time limit)
 *   2. the caller's IP is on the key's allowlist, when it has one
 *   3. the admin who issued it is still an active admin of the practice (else the key is suspended)
 *   4. the practice's plan includes API access (apiAccess), and the subscription allows the call
 *      (past-due / ended plans are read-only: enforceActiveBilling)
 *   5. per-key rate limit
 *   6. per route: the key's scope AND, live, the permission of the role the key acts as
 *      (Settings → Roles & Permissions); specialty-gated modules also need the practice's specialty
 */
const keys = require('../../services/apiKeys');
const { makeTenantDb } = require('../../db/requestTenantDb');
const { resolveTenantForPractice } = require('../../services/tenantCatalog');
const { logPhiRead } = require('../../services/phiAudit');
const { getTenantEntitlements } = require('../../services/entitlements');
const rateLimit = require('express-rate-limit');
const { storeFor } = require('../../middleware/rateLimitStore');

const DOCS = 'https://app.aureoncare.tech/docs/api/';
const TITLES = {
  400: 'Bad Request', 401: 'Unauthorized', 402: 'Payment Required', 403: 'Forbidden', 404: 'Not Found',
  409: 'Conflict', 415: 'Unsupported Media Type', 422: 'Unprocessable Content', 429: 'Too Many Requests', 500: 'Internal Server Error', 503: 'Service Unavailable',
};

/** Send an RFC 9457 problem. `code` is a stable machine-readable string. */
function problem(res, status, code, detail, extra = {}) {
  res.status(status).type('application/problem+json').json({
    type: `${DOCS}#error-${code}`, title: TITLES[status] || 'Error', status, code, detail, ...extra,
  });
}
class ApiError extends Error {
  constructor(status, code, detail, extra) { super(detail); this.status = status; this.code = code; this.extra = extra || {}; }
}
const bad = (detail, field) => new ApiError(422, 'validation_failed', detail, field ? { errors: [{ field, detail }] } : {});
const notFound = (what) => new ApiError(404, 'not_found', `No ${what} with that id.`);

/** Wrap an async handler: ApiError → problem; anything else → 500 problem (logged). */
const handle = (fn) => async (req, res) => {
  try { await fn(req, res); } catch (e) {
    if (e instanceof ApiError) return problem(res, e.status, e.code, e.message, e.extra);
    if (e && e.statusCode && e.statusCode < 500) return problem(res, e.statusCode, e.code || 'request_failed', (e.body && e.body.error) || e.message);
    if (e && e.code === '22P02') return problem(res, 422, 'validation_failed', 'A value has the wrong format (e.g. an id that is not a UUID).');
    console.error('[api v1]', req.method, req.path, e && e.message);
    problem(res, 500, 'server_error', 'Something went wrong on our side. Try again; if it keeps happening, contact support with the time of the request.');
  }
};

const presentedKey = (req) => {
  const h = String(req.headers.authorization || '');
  if (/^Bearer\s+/i.test(h)) return h.replace(/^Bearer\s+/i, '').trim();
  return req.headers['x-api-key'] ? String(req.headers['x-api-key']).trim() : null;
};

/** Whether the practice's plan includes the Integration API (plan feature `apiAccess`). */
async function apiAccessFor(pool, practiceId) {
  const ent = await getTenantEntitlements(pool, practiceId).catch(() => null);
  return !!(ent && ent.features && ent.features.apiAccess === true && ent.status !== 'canceled');
}

/** Whether the issuing admin is still an active admin of the practice. */
async function issuerActive(pool, k) {
  if (!k.createdBy) return false;
  const { rows } = await pool.query(
    `SELECT 1 FROM public.memberships m JOIN public.users u ON u.id = m.user_id
      WHERE m.user_id = $1 AND m.practice_id = $2 AND m.status = 'active' AND m.role = 'admin' AND COALESCE(u.status, 'active') = 'active'`,
    [k.createdBy, k.practiceId]);
  return rows.length > 0;
}

/** Every v1 route except the published reference documents needs a valid key. */
async function requireKey(req, res, next) {
  const presented = presentedKey(req);
  res.set('Cache-Control', 'no-store');
  if (!presented) {
    res.set('WWW-Authenticate', 'Bearer realm="AureonCare API"');
    return problem(res, 401, 'unauthenticated', 'Send your API key as "Authorization: Bearer <key>". Keys are created in Settings → Integrations → API & webhooks.');
  }
  try {
    const pool = req.app.locals.pool;
    const k = keys.KEY_RE.test(presented) ? await keys.verify(pool, presented) : null;
    if (!k) {
      res.set('WWW-Authenticate', 'Bearer realm="AureonCare API", error="invalid_token"');
      return problem(res, 401, 'invalid_key', 'The API key is not valid, has expired, or has been revoked.');
    }
    if (!k.role) return problem(res, 403, 'import_only_key', 'This key is for data import only. Create an integration key in Settings → Integrations → API & webhooks.');
    if (!keys.ipAllowed(k.allowedIps, req.ip)) return problem(res, 403, 'ip_not_allowed', 'This key cannot be used from this IP address.');
    if (!(await issuerActive(pool, k))) return problem(res, 403, 'key_suspended', 'The admin who created this key is no longer an active admin of the practice, so the key is suspended. An admin can issue a new one.');
    if (!(await apiAccessFor(pool, k.practiceId))) return problem(res, 402, 'plan_required', "The practice's plan does not include API access. An admin can upgrade under Settings → Subscription Plans.");
    const t = await resolveTenantForPractice(pool, k.practiceId);
    if (!t || !t.schemaName || t.schemaName === 'public') return problem(res, 403, 'practice_inactive', 'The practice for this key is not active.');
    req.apiKey = { id: k.id, scopes: k.scopes, role: k.role, name: k.name, expiresAt: k.expiresAt };
    req.user = { id: null, role: 'api_key', email: `api-key:${k.id}`, firstName: 'API key', lastName: `“${k.name}” (${k.role})`, practiceId: t.practiceId };
    req.tenant = { practiceId: t.practiceId, tenantId: t.tenantId, schemaName: t.schemaName };
    req.db = makeTenantDb(pool, t.schemaName, res);
    if (k.expiresAt) res.set('AureonCare-Key-Expires', new Date(k.expiresAt).toISOString());
    return next();
  } catch (e) {
    console.error('[api v1] key check failed:', e.message);
    return problem(res, 500, 'server_error', 'Could not check the API key.');
  }
}

/** 300 requests a minute per key (on top of the per-IP limit on all of /api). */
const keyLimiter = rateLimit({
  store: storeFor('apikey'), windowMs: 60 * 1000, max: 300, standardHeaders: true, legacyHeaders: false,
  keyGenerator: (req) => `key:${req.apiKey && req.apiKey.id}`,
  skip: () => process.env.AC_RL_TEST_BYPASS === '1' && process.env.NODE_ENV !== 'production',
  handler: (req, res) => problem(res, 429, 'rate_limited', 'Too many requests for this key: at most 300 a minute. Wait for the time in Retry-After.'),
});

/** Route guard: the key must carry this scope, and the role it acts as must (still) have the permission. */
const scope = (needed) => async (req, res, next) => {
  if (!req.apiKey || !req.apiKey.scopes.includes(needed)) {
    res.set('WWW-Authenticate', `Bearer realm="AureonCare API", error="insufficient_scope", scope="${needed}"`);
    return problem(res, 403, 'insufficient_scope', `This key does not have the "${needed}" permission. An admin can create a key with it in Settings → Integrations → API & webhooks.`);
  }
  try {
    if (!(await keys.roleAllows(req.db, req.apiKey.role, needed))) {
      return problem(res, 403, 'role_permission_denied', `The ${req.apiKey.role.replace('_', ' ')} role this key acts as no longer has permission for "${needed}" (Settings → Roles & Permissions).`);
    }
  } catch (e) { console.error('[api v1] permission check failed:', e.message); return problem(res, 500, 'server_error', 'Could not check permissions.'); }
  return next();
};

/** Route guard for specialty-gated modules (services/clinicalFeatures): the practice must offer the feature. */
const specialty = (feature) => async (req, res, next) => {
  try {
    const { rows: [p] } = await req.app.locals.pool.query('SELECT setup FROM public.practices WHERE id = $1', [req.tenant.practiceId]);
    const codes = (p && p.setup && p.setup.specialtyCodes) || [];
    if (require('../../services/clinicalFeatures').featuresFor(codes)[feature]) return next();
  } catch (e) { console.error('[api v1] specialty check failed:', e.message); }
  return problem(res, 403, 'not_available_for_specialty', "This part of the API is not available for the practice's specialty.");
};

/** Paging: ?limit (1–100, default 25) and an opaque ?cursor. */
function page(req) {
  const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 25));
  let offset = 0;
  if (req.query.cursor) {
    try { offset = Math.max(0, Number(JSON.parse(Buffer.from(String(req.query.cursor), 'base64url').toString()).o) || 0); }
    catch { throw new ApiError(400, 'invalid_cursor', 'The cursor is not valid. Use next_cursor from the previous page as given.'); }
  }
  return { limit, offset };
}
/** Send a list page: { data, next_cursor } and an RFC 8288 Link header for the next page. */
function sendPage(req, res, rows, { limit, offset }, present) {
  const more = rows.length > limit;
  const data = rows.slice(0, limit).map(present);
  const next = more ? Buffer.from(JSON.stringify({ o: offset + limit })).toString('base64url') : null;
  if (next) {
    const u = new URL(req.originalUrl, 'https://app.aureoncare.tech');
    u.searchParams.set('cursor', next);
    res.set('Link', `<${u.pathname}${u.search}>; rel="next"`);
  }
  res.json({ data, next_cursor: next });
}

/** Audit trail entry (tenant audit_logs) for a read or change of patient data by a key. */
function audit(req, resourceType, { resourceId = null, action = 'view', patientId = null, description = null } = {}) {
  return logPhiRead(req, {
    resourceType, resourceId, action, patientId,
    description: description || `Integration API: ${req.method} ${req.baseUrl}${req.path} (key ${req.apiKey && req.apiKey.name ? `“${req.apiKey.name}”` : req.apiKey && req.apiKey.id})`,
  }).catch(() => {});
}

/** Parse an RFC 3339 / ISO 8601 timestamp query value, or throw 422. */
function since(v, name = 'updated_since') {
  if (v === undefined) return null;
  const d = new Date(String(v));
  if (Number.isNaN(d.getTime())) throw bad(`${name} must be an ISO 8601 date-time, e.g. 2026-01-31T09:00:00Z.`, name);
  return d.toISOString();
}

module.exports = { requireKey, keyLimiter, apiAccessFor, specialty, scope, problem, ApiError, bad, notFound, handle, page, sendPage, audit, since, DOCS };
