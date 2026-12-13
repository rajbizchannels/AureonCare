const jwt = require('jsonwebtoken');
const { resolveTenantForUser, resolveTenantForPractice } = require('../services/tenantCatalog');
const { makeTenantDb } = require('../db/requestTenantDb');
const { getSessionCookie } = require('../utils/authCookies');

const JWT_SECRET = process.env.AC_TK_S;
const JWT_EXPIRY = '24h';
// SEC-11: pin the signing/verification algorithm. HS256 is symmetric; pinning it
// blocks algorithm-confusion attacks (e.g. a forged token declaring alg:"none" or
// asking the verifier to treat our secret as an RSA public key).
const JWT_ALGORITHMS = ['HS256'];

// SEC-10: fail fast at startup rather than warning. A missing or weak signing
// secret is a critical misconfiguration — booting with one would let anyone mint
// valid tokens. Require at least 32 bytes of entropy (256 bits).
const MIN_SECRET_BYTES = 32;
if (!JWT_SECRET || Buffer.byteLength(String(JWT_SECRET), 'utf8') < MIN_SECRET_BYTES) {
  throw new Error(
    `[auth] FATAL: AC_TK_S must be set to a strong secret of at least ${MIN_SECRET_BYTES} bytes ` +
    `(got ${JWT_SECRET ? Buffer.byteLength(String(JWT_SECRET), 'utf8') + ' bytes' : 'unset'}). ` +
    `Refusing to start with an insecure JWT signing secret.`
  );
}

/**
 * SEC-15: the bearer token may arrive in the Authorization header (existing clients) or
 * in the HttpOnly session cookie (browser clients, which cannot read it from JS). The
 * header is preferred so a stale cookie never shadows an explicit token.
 */
const extractToken = (req) => {
  const authHeader = req.headers['authorization'];
  if (authHeader && authHeader.startsWith('Bearer ')) return authHeader.slice(7);
  return getSessionCookie(req);
};

/**
 * Issue a signed JWT for a user record.
 * Call this at login/social-login and include the result in the response.
 *
 * The "tv" claim carries the user's current token_version. authenticate re-checks
 * it against the DB, so bumping token_version (on password change/reset/logout)
 * invalidates every JWT minted before the bump. Defaults to 0 for freshly created
 * users whose row was returned without the column.
 */
const signToken = (user) =>
  jwt.sign(
    {
      sub: String(user.id),
      role: user.role,
      email: user.email,
      tv: user.token_version ?? 0,
      // SEC-05 (S3): tenant hint. Informational only — the tenant boundary is
      // re-resolved from the DB on every request (never trusted from the claim).
      pid: user.practice_id ?? null
    },
    JWT_SECRET,
    { expiresIn: JWT_EXPIRY, algorithm: JWT_ALGORITHMS[0] }
  );

/**
 * SEC-05 (S3): resolve and attach the caller's tenant to the request.
 * Defensive by design — if the control plane / practice_id column is not yet present
 * (migrations 063/065 not applied on this environment), it logs once and falls back
 * to the default 'public' schema rather than failing authentication. Sets
 * req.user.practiceId and req.tenant = { practiceId, tenantId, schemaName }.
 * No route consumes req.tenant yet, so this is currently transparent.
 */
const attachTenantContext = async (pool, req, userId, activePracticeId = null) => {
  let schemaName = 'public';
  try {
    // Phase 1: a session's ACTIVE practice (checked against memberships by the caller)
    // decides the tenant; without one, the account's default practice does.
    const t = activePracticeId
      ? await resolveTenantForPractice(pool, activePracticeId)
      : await resolveTenantForUser(pool, userId);
    if (t) {
      if (req.user) req.user.practiceId = t.practiceId;
      schemaName = t.schemaName || 'public';
      req.tenant = { practiceId: t.practiceId, tenantId: t.tenantId, schemaName };
    } else {
      req.tenant = { practiceId: (req.user && req.user.practiceId) || null, tenantId: null, schemaName };
    }
    // Falling back to `public` used to be harmless — it WAS the single default tenant.
    // Since the SEC-05 cutover it holds no clinical tables, so this fallback guarantees
    // that every tenant-scoped route will fail with `relation ... does not exist` and
    // return its own opaque 500. Say so once, here, naming the account, rather than
    // leaving the cause to be inferred from forty identical errors downstream.
    // GET /api/auth/tenant-status reports the same thing to the signed-in user.
    if (schemaName === 'public') {
      console.warn(
        `[auth] user ${userId} resolved to the public schema (practice_id=` +
        `${(req.tenant && req.tenant.practiceId) || 'null'}). It holds no tenant tables, so ` +
        'tenant-scoped requests for this account will fail — the account is not bound to an active tenant.'
      );
    }
  } catch (err) {
    console.warn('[auth] tenant resolution unavailable, defaulting to public schema:', err.message);
    req.tenant = { practiceId: (req.user && req.user.practiceId) || null, tenantId: null, schemaName };
  }
  // Per-request tenant-scoped DB handle. Routes adopt `req.db` during the sweep; it is
  // released when the response ends. Behaviour-preserving for the single default tenant.
  try {
    req.db = makeTenantDb(pool, schemaName, req.res);
  } catch (err) {
    console.warn('[auth] could not attach tenant db handle:', err.message);
  }
};


const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Phase 1: the practice a session works in, and the role it has there.
 *
 * The token names the ACTIVE practice (pid); it is honoured only while the person has an
 * active membership there — checked on every request, so removing someone from a practice
 * ends their sessions in it at once. Returns:
 *   { practiceId, role }  the active membership
 *   null                  no practice in the token (older token / unbound account):
 *                         fall back to the account's default practice and role
 *   false                 the token names a practice the person no longer belongs to
 * Before migration 093 is applied the table does not exist: behave as before (null).
 */
async function activeMembership(pool, userId, pid) {
  if (!pid || !UUID_RE.test(String(pid))) return null;
  try {
    const { rows } = await pool.query(
      `SELECT role, status FROM public.memberships WHERE user_id = $1 AND practice_id = $2`, [userId, pid]);
    if (!rows[0] || rows[0].status !== 'active') return false;
    return { practiceId: String(pid), role: rows[0].role };
  } catch (e) {
    if (e.code === '42P01') return null;
    throw e;
  }
}
const MEMBERSHIP_GONE = { error: 'You no longer have access to that practice. Please sign in again.', membershipRevoked: true };

/**
 * Verify a Bearer JWT and confirm the user is still active in the DB.
 * Sets req.user = { id, email, role, firstName, lastName }.
 */
const authenticate = async (req, res, next) => {
  try {
    const token = extractToken(req);

    if (!token) {
      return res.status(401).json({ error: 'Authentication required' });
    }

    let payload;
    try {
      payload = jwt.verify(token, JWT_SECRET, { algorithms: JWT_ALGORITHMS });
    } catch (err) {
      const msg = err.name === 'TokenExpiredError'
        ? 'Token expired, please log in again'
        : 'Invalid token';
      return res.status(401).json({ error: msg });
    }

    // Confirm user is still active — catches deactivated accounts after token issue
    const pool = req.app.locals.pool;
    const activePid = payload.pid && UUID_RE.test(String(payload.pid)) ? String(payload.pid) : null;
    const result = await pool.query(
      `SELECT u.id, u.email, u.role, u.first_name, u.last_name, u.token_version,
              u.last_activity_at, p.session_idle_minutes
         FROM users u
         LEFT JOIN public.practices p ON p.id = COALESCE($3::uuid, u.practice_id)
        WHERE u.id = $1 AND u.status = $2`,
      [payload.sub, 'active', activePid]
    );

    if (result.rows.length === 0) {
      return res.status(401).json({ error: 'User not found or inactive' });
    }

    const user = result.rows[0];

    // SEC-09: reject tokens minted before the last revocation (password change/reset/logout).
    if ((user.token_version ?? 0) !== (payload.tv ?? 0)) {
      return res.status(401).json({ error: 'Session expired, please log in again' });
    }

    // Idle timeout, enforced HERE rather than by shortening the JWT's own lifetime, because
    // the policy is about inactivity: a clinician working continuously should not be thrown
    // out mid-note, and one who walked away from an unlocked workstation should be. The
    // check is server-side because a client-side timer protects nobody holding the token.
    const idleLimit = require('../utils/sessionPolicy').effectiveIdleMinutes(user.session_idle_minutes);
    if (idleLimit && user.last_activity_at) {
      const idleMs = Date.now() - new Date(user.last_activity_at).getTime();
      if (idleMs > idleLimit * 60 * 1000) {
        return res.status(401).json({
          sessionTimedOut: true,
          error: `Signed out after ${idleLimit} minutes of inactivity. Please log in again.`,
        });
      }
    }
    // Refresh the activity stamp, but not on every single request — a write per request
    // would put the whole app behind one row's lock. A minute of granularity is far finer
    // than any timeout worth setting.
    if (!user.last_activity_at || Date.now() - new Date(user.last_activity_at).getTime() > 60_000) {
      pool.query('UPDATE users SET last_activity_at = now() WHERE id = $1', [user.id])
        .catch((err) => console.error('[auth] could not record activity:', err.message));
    }

    // Phase 1: role and practice come from the session's active membership.
    const membership = await activeMembership(pool, user.id, activePid);
    if (membership === false) return res.status(401).json(MEMBERSHIP_GONE);

    req.user = {
      id: user.id,
      email: user.email,
      role: membership ? membership.role : user.role,
      firstName: user.first_name,
      lastName: user.last_name
    };

    // SEC-05 (S3): attach tenant context (defensive; transparent until routes adopt it).
    await attachTenantContext(pool, req, user.id, membership ? membership.practiceId : null);

    // A practice on the free Listing plan reaches only its public page and booking requests.
    return require('./listingGate').listingGate(req, res, next);
  } catch (error) {
    console.error('Authentication error:', error);
    res.status(500).json({ error: 'Authentication failed' });
  }
};

/**
 * Middleware to check if user has one of the required roles.
 * Must be used after authenticate.
 */
const authorize = (...allowedRoles) => {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ error: 'Authentication required' });
    }

    const roles = allowedRoles.flat();
    if (!roles.includes(req.user.role)) {
      return res.status(403).json({
        error: 'Access denied',
        message: `Requires one of: ${roles.join(', ')}`
      });
    }

    next();
  };
};

/**
 * Optional authentication — attaches req.user if a valid Bearer token is present
 * but does not reject the request if missing or invalid.
 */
const optionalAuth = async (req, res, next) => {
  try {
    const token = extractToken(req);
    if (token) {
      try {
        const payload = jwt.verify(token, JWT_SECRET, { algorithms: JWT_ALGORITHMS });
        const pool = req.app.locals.pool;
        const result = await pool.query(
          'SELECT id, email, role, first_name, last_name, token_version FROM users WHERE id = $1 AND status = $2',
          [payload.sub, 'active']
        );
        // SEC-09: only attach the user when the token has not been revoked.
        if (result.rows.length > 0 && (result.rows[0].token_version ?? 0) === (payload.tv ?? 0)) {
          const user = result.rows[0];
          const membership = await activeMembership(pool, user.id, payload.pid);
          if (membership !== false) {
            req.user = {
              id: user.id,
              email: user.email,
              role: membership ? membership.role : user.role,
              firstName: user.first_name,
              lastName: user.last_name
            };
            // SEC-05 (S3): attach tenant context for the authenticated caller.
            await attachTenantContext(pool, req, user.id, membership ? membership.practiceId : null);
          }
        }
      } catch (_) {
        // Invalid/expired token in optionalAuth — continue as unauthenticated
      }
    }
    next();
  } catch (error) {
    console.error('Optional auth error:', error);
    next();
  }
};

/**
 * Require admin role. Safe to use standalone or after authenticate.
 *
 * When authenticate has already run, req.user is already DB-verified — reuse it.
 * When called without authenticate (e.g. router.use(requireAdmin)), independently
 * verifies the Bearer JWT and fetches the role from the DB so the client can never
 * spoof privilege by sending a crafted x-user-role header or a manipulated JWT claim.
 */
const requireAdmin = async (req, res, next) => {
  try {
    if (!req.user) {
      const token = extractToken(req);
      if (!token) {
        return res.status(401).json({ error: 'Authentication required' });
      }

      let payload;
      try {
        payload = jwt.verify(token, JWT_SECRET, { algorithms: JWT_ALGORITHMS });
      } catch (err) {
        const msg = err.name === 'TokenExpiredError'
          ? 'Token expired, please log in again'
          : 'Invalid token';
        return res.status(401).json({ error: msg });
      }

      // Fetch role from the DB — never rely on the JWT role claim for privilege decisions
      const pool = req.app.locals.pool;
      const result = await pool.query(
        'SELECT id, email, role, token_version FROM users WHERE id = $1 AND status = $2',
        [payload.sub, 'active']
      );
      if (result.rows.length === 0) {
        return res.status(401).json({ error: 'User not found or inactive' });
      }

      const u = result.rows[0];

      // SEC-09: reject revoked tokens on the standalone path too.
      if ((u.token_version ?? 0) !== (payload.tv ?? 0)) {
        return res.status(401).json({ error: 'Session expired, please log in again' });
      }

      const membership = await activeMembership(pool, u.id, payload.pid);
      if (membership === false) return res.status(401).json(MEMBERSHIP_GONE);
      req.user = { id: u.id, email: u.email, role: membership ? membership.role : u.role };
      // SEC-05 (S3): attach tenant context on the standalone path.
      await attachTenantContext(req.app.locals.pool, req, u.id, membership ? membership.practiceId : null);
    }

    if (req.user.role !== 'admin') {
      return res.status(403).json({ error: 'Admin privileges required' });
    }

    next();
  } catch (error) {
    console.error('requireAdmin error:', error);
    res.status(500).json({ error: 'Authorization check failed' });
  }
};

module.exports = { signToken, authenticate, authorize, optionalAuth, requireAdmin, activeMembership, attachTenantContext };
