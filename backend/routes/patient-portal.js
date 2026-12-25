const express = require('express');
const router = express.Router();
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const lockout = require('../services/loginLockout');
const { validateFormData } = require('../utils/formValidation');
const { toWallClock, validZone } = require('../utils/wallClock');
const OFFSET_TIME = /(?:Z|[+-]\d{2}(?::?\d{2})?)$/i;
const rateLimit = require('express-rate-limit');
const { storeFor } = require('../middleware/rateLimitStore');
const { getTimezoneFromCountry } = require('../utils/timezoneUtils');
const { validateSocialToken } = require('../utils/socialTokenValidator');
const { exchangeAuthCode } = require('../utils/oauthExchange');
const { loadAttachment, recordReferencesAttachment, sendAttachment } = require('../utils/filedDocuments');
const { resolveTenantForUser } = require('../services/tenantCatalog');
const { makeTenantDb } = require('../db/requestTenantDb');
const { withTenant } = require('../db/tenantClient');
const { sendDbError } = require('../utils/dbErrors');
const identity = require('../services/identitySync');
const { checkNewPassword, BCRYPT_COST } = require('../utils/passwordPolicy');
// A real bcrypt hash of a random value, compared against when no account matches so a
// miss costs the same time as a hit (no account enumeration by timing). It was referenced
// below but only ever defined in routes/auth.js, so every portal password login that
// reached it threw ReferenceError and answered 500.
const DUMMY_PASSWORD_HASH = '$2a$12$C6UzMDM.H6dfI/f/IKcEeO3z8kU0m9Yb0aH3mHqz9uJm8lTgqQG0K';
const { getPortalCookie, issuePortalCookies, clearPortalCookie } = require('../utils/authCookies');
const {
  tenantForSession, candidateTenantsForEmail, registerSession, forgetSession, registerIdentity,
  defaultTenant, searchOrderForPatient,
} = require('../services/portalRouting');

const LOGIN_WINDOW_MS = 15 * 60 * 1000; // 15 minutes

// Per-IP limiter: blunt protection against one host hammering the login
// endpoint (credential stuffing across many accounts, DoS). Counts every
// request regardless of outcome.
const loginIpLimiter = rateLimit({
  store: storeFor('portal-ip'),   // SEC-21: shared across instances
  windowMs: LOGIN_WINDOW_MS,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  handler: (req, res) => {
    res.status(429).json({ error: 'Too many login attempts from this device. Please try again later.' });
  },
});

// Per-account lockout: 4 wrong passwords lock the address for 15 minutes — the same rule
// and the same table as staff sign-in (services/loginLockout.js), so staff can see and
// clear it. It replaced an in-memory limiter that allowed 3 tries, was per server instance
// and could not be unlocked.
// Session tokens are stored HASHED (SHA-256) in patient_portal_sessions.session_token.
// The raw token is only ever held by the client; a DB leak exposes only hashes,
// which cannot be replayed as bearer tokens. SHA-256 (not bcrypt) is used because
// lookups must be deterministic — we query by the hash — and the token is already
// 256 bits of CSPRNG entropy, so slow hashing buys nothing.
const hashToken = (token) => crypto.createHash('sha256').update(token).digest('hex');

// Verify the portal session token and bind it to the URL :patientId.
// Runs automatically for every route that includes :patientId in its path.
router.param('patientId', async (req, res, next, patientId) => {
  try {
    // SEC-15: a browser presents the session in the HttpOnly ac_portal cookie, which page
    // script cannot read. A Bearer header is still accepted for non-browser clients (it
    // cannot be forged cross-site, so it needs no CSRF token). Header wins, as in
    // middleware/auth.js, so a stale cookie never shadows an explicit token.
    const authHeader = req.headers['authorization'];
    const token = (authHeader && authHeader.startsWith('Bearer '))
      ? authHeader.slice(7)
      : getPortalCookie(req);
    if (!token) {
      return res.status(401).json({ error: 'Portal session required' });
    }

    const tokenHash = hashToken(token);
    const basePool = req.app.locals.pool;

    // SEC-05 (Option D): resolve the tenant from the shared routing table FIRST. That
    // table maps a random token hash to a clinic and contains no identifiers, so it can
    // be consulted before any tenant context exists. The session itself is then verified
    // inside that tenant's schema, where patient_portal_sessions actually lives.
    const routed = await tenantForSession(basePool, tokenHash);
    req.tenant = { practiceId: null, tenantId: routed.tenantId, schemaName: routed.schemaName };
    req.db = makeTenantDb(basePool, routed.schemaName, req.res);

    const pool = req.db;
    const result = await pool.query(
      'SELECT patient_id FROM patient_portal_sessions WHERE session_token = $1 AND expires_at > NOW()',
      [tokenHash]
    );

    if (result.rows.length === 0) {
      return res.status(401).json({ error: 'Invalid or expired portal session' });
    }

    const sessionPatientId = String(result.rows[0].patient_id);
    req.portalPatientId = sessionPatientId;

    if (String(patientId) !== sessionPatientId) {
      return res.status(403).json({ error: 'Access denied: session does not belong to this patient' });
    }

    // Enrich req.tenant with the practice id for downstream entitlement checks. The
    // schema is already settled by the session route above and must NOT be re-derived
    // here — that lookup ran inside the tenant we just routed to.
    try {
      const t = await resolveTenantForUser(basePool, sessionPatientId);
      if (t && t.practiceId) req.tenant.practiceId = t.practiceId;
      // A patient who joined by portal invitation has no users row, so the lookup above
      // finds nothing — take the practice from the tenant the session routed to.
      if (!req.tenant.practiceId && routed.tenantId) {
        const { rows } = await basePool.query('SELECT practice_id FROM control.tenants WHERE id = $1', [routed.tenantId]);
        if (rows[0] && rows[0].practice_id) req.tenant.practiceId = rows[0].practice_id;
      }
    } catch (e) {
      console.warn('[portal] practice lookup unavailable:', e.message);
    }

    next();
  } catch (error) {
    console.error('Portal session validation error:', error);
    res.status(500).json({ error: 'Session validation failed' });
  }
});

// Patient portal login — rate limited per IP and locked out per account
// SEC-20: extracted so the authorization-code exchange can reuse this exact path.
// Every portal protection lives here (SEC-03 provider-token validation, SEC-19
// canonical-id matching, the Option D tenant routing and session creation).
// SEC-20: a provider access token sent FROM THE BROWSER is the weakness itself (any XSS can
// lift a live token). The authorization-code routes redeem the code server-side and then
// call the same handler; they mark the request so it is told apart from a client that
// posted a token. AC_DISABLE_LEGACY_SOCIAL_TOKEN closes the client path, as it does for
// /api/auth/social-login.
const LEGACY_SOCIAL_DISABLED =
  String(process.env.AC_DISABLE_LEGACY_SOCIAL_TOKEN || '').toLowerCase() === 'true';
const LEGACY_RETIRED = {
  error: 'This sign-in method has been retired. Please update the app — sign-in now uses the authorization-code flow.',
};
const SERVER_EXCHANGED = Symbol('serverExchangedToken');

const portalLoginHandler = async (req, res) => {
  try {
    const pool = req.db || req.app.locals.pool; // SEC-05: tenant-scoped on /:patientId routes
    const { email, password, provider, providerId, accessToken } = req.body;

    let patient;
    // SEC-05 (Option D): the tenant that authenticated this login. Set by the credential
    // branch below; the session row and its routing entry are written against it.
    let tenantDb = pool;
    let loginTenantId = null;

    // Social login. providerId is no longer required: since SEC-19 the canonical id
    // comes from the provider-verified token, and the authorization-code flow has no
    // client-side id at all.
    if (provider && (providerId || accessToken)) {
      if (LEGACY_SOCIAL_DISABLED && !req[SERVER_EXCHANGED]) {
        return res.status(410).json(LEGACY_RETIRED);
      }
      // SEC-03: validate the access token server-side with the provider before
      // trusting providerId. A providerId is a public identifier, not a secret;
      // without this check anyone could forge a session by supplying a known id.
      if (!accessToken) {
        return res.status(400).json({ error: 'Provider access token is required' });
      }
      let verified;
      try {
        verified = await validateSocialToken(provider, accessToken);
      } catch (validationErr) {
        console.log(`[DEBUG sec03-social] portal social token validation failed: provider=${provider}`);
        return res.status(401).json({ error: 'Social provider token validation failed. Please sign in again.' });
      }
      // Only trust the provider-verified canonical id, never the client-claimed providerId.
      const canonicalProviderId = verified.providerId;
      console.log(`[DEBUG sec03-social] portal social login verified: provider=${provider} canonicalId=${String(canonicalProviderId).slice(0, 8)}…`);

      // SEC-19: match only on the provider-verified canonical id (never the
      // client-supplied providerId). The Microsoft OID-prefix fallback matches
      // not-yet-migrated homeAccountId rows using verified data alone.
      let socialAuth = await pool.query(
        `SELECT user_id FROM social_auth
         WHERE provider = $1
           AND (provider_user_id = $2
                OR ($1 = 'microsoft' AND provider_user_id LIKE $2 || '.%'))`,
        [provider, canonicalProviderId]
      );

      // SEC-19 safe re-link: recover an existing link stored under a non-canonical id
      // (e.g. Microsoft personal-account homeAccountId) using the provider-VERIFIED
      // email only — never client input — then re-key it to the canonical id.
      // SEC-48: only a provider-VERIFIED email may re-link (see routes/auth.js).
      if (socialAuth.rows.length === 0 && verified.email && verified.emailVerified === true) {
        // Matched on users (the shared identity table; patients.id = users.id). It joined
        // `patients`, a per-practice table that the shared pool cannot see since the
        // schema-per-tenant cutover, so every not-yet-linked identity answered 500.
        const relink = await pool.query(
          `SELECT sa.id, sa.user_id FROM social_auth sa
           JOIN users u ON u.id = sa.patient_id
           WHERE sa.provider = $1 AND LOWER(u.email) = LOWER($2)`,
          [provider, verified.email]
        );
        if (relink.rows.length > 0) {
          await pool.query(
            'UPDATE social_auth SET provider_user_id = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2',
            [canonicalProviderId, relink.rows[0].id]
          );
          socialAuth = { rows: [{ user_id: relink.rows[0].user_id }] };
          console.log('[DEBUG sec19-relink] portal: re-keyed legacy social_auth to canonical id via verified email');
        }
      }

      if (socialAuth.rows.length > 0) {
        const patientId = socialAuth.rows[0].user_id;
        // SEC-05: social_auth is global, but `patients` lives in a tenant schema — so the
        // patient row must be located, not assumed. This previously ran unscoped and so
        // always read the default tenant, meaning a patient at any other clinic could not
        // sign in socially (and, on a single-tenant install, appeared to work by accident).
        //
        // Search the blind-index candidates for the verified email first, then the default
        // tenant, then any remaining active tenant. The id is a primary key in every
        // schema, so each probe is a single index lookup.
        // patientId is passed so the patient's own tenant is resolved directly and tried
        // first. Without it the order ends in an enumeration capped at 100 tenants, and a
        // patient at the 101st practice was never probed at all.
        const order = await searchOrderForPatient(req.app.locals.pool, verified.email, patientId);
        let matchedSchema = null;
        for (const cand of order) {
          try {
            // Probe with withTenant, NOT makeTenantDb: makeTenantDb holds its pooled client
            // until the response ends, so probing N tenants pins N connections and exhausts
            // the pool (max 10) as soon as a deployment has more tenants than that — every
            // social portal login then fails with a connect timeout. withTenant checks a
            // client out and releases it per probe.
            const row = await withTenant(req.app.locals.pool, cand.schemaName, async (c) => {
              const r = await c.query(`
                SELECT p.*, u.language, u.first_name as user_first_name, u.last_name as user_last_name
                FROM patients p
                LEFT JOIN users u ON p.id = u.id
                WHERE p.id = $1 AND p.portal_enabled = true
              `, [patientId]);
              return r.rows[0] || null;
            });
            if (row) {
              patient = row;
              matchedSchema = cand.schemaName;
              loginTenantId = cand.tenantId;
              break;
            }
          } catch (err) {
            // A tenant whose schema is mid-migration must not block a login that belongs
            // to a different tenant.
            console.warn(`[portal] social lookup failed in ${cand.schemaName}:`, err.message);
          }
        }
        // No tenant holds this patient with the portal enabled. Said plainly, because
        // falling through left `patient` undefined and the handler then read .email off
        // it — a TypeError, caught upstairs and answered as a 500. A social login that
        // cannot be placed is a 404, not a server fault, and the difference is what tells
        // an administrator whether to look at the account or at the server.
        if (!matchedSchema) {
          console.warn('[portal] social login: no tenant holds patient', patientId,
            '— link exists but no portal-enabled patient row was found');
          return res.status(404).json({ error: 'Social account not linked to a patient' });
        }
        // Only the winning tenant gets a request-lifetime handle, for the session write.
        tenantDb = makeTenantDb(req.app.locals.pool, matchedSchema, req.res);
      } else {
        return res.status(404).json({ error: 'Social account not linked to a patient' });
      }
    } else {
      // Traditional login
      const lock = await lockout.status(req.app.locals.pool, 'portal', email);
      if (lock.locked) return res.status(423).json({ error: lock.message, locked: true });
      // Match either address: patients.email is what the portal registers, but a
      // record created through the staff EHR may only carry the email on the
      // linked users row, and the patient signs in with the address they know.
      // SEC-05 (Option D): the email is not stored in the shared routing table in the
      // clear — it is looked up as a keyed hash that yields only candidate TENANTS. The
      // credential is then verified inside each candidate's own schema, so the shared
      // slice never holds a password and never confirms where someone is a patient.
      const candidates = await candidateTenantsForEmail(req.app.locals.pool, email);

      let candidate = null;
      let matchedTenant = null;
      let anyCompareRun = false;

      for (const cand of candidates) {
        const candDb = makeTenantDb(req.app.locals.pool, cand.schemaName, req.res);
        let row;
        try {
          const r = await candDb.query(`
            SELECT p.*, u.language, u.first_name as user_first_name, u.last_name as user_last_name,
                   CASE WHEN u.role = 'patient' THEN u.password_hash END AS account_password_hash
            FROM patients p
            LEFT JOIN users u ON p.id = u.id
            WHERE (LOWER(p.email) = LOWER($1) OR LOWER(u.email) = LOWER($1))
              AND p.portal_enabled = true
          `, [email]);
          row = r.rows[0];
        } finally {
          candDb.release();
        }

        // SEC-17: run a compare for every candidate, using a dummy hash when the row or
        // its password is absent, so timing does not reveal which clinic (if any) knows
        // this address.
        const hashToCompare = row && row.portal_password_hash ? row.portal_password_hash : DUMMY_PASSWORD_HASH;
        const ok = await bcrypt.compare(password, hashToCompare);
        // Older patient accounts keep their password on the account (users.password_hash)
        // and have no portal password yet — they could sign in nowhere: the portal checked
        // only the portal password and the staff page refuses patient accounts. Accept the
        // account password too. Always two compares (one against a dummy when there is no
        // account password), so timing says nothing about which kind of password exists.
        const accountHash = row && row.account_password_hash ? row.account_password_hash : DUMMY_PASSWORD_HASH;
        const okAccount = await bcrypt.compare(password, accountHash);
        anyCompareRun = true;

        const viaPortal = Boolean(row && row.portal_password_hash && ok);
        const viaAccount = Boolean(row && row.account_password_hash && okAccount);
        if (viaPortal || viaAccount) {
          if (!viaPortal && viaAccount && !row.portal_password_hash) {
            // First portal sign-in with the account password: keep it as the portal
            // password from now on (the same hash — nothing new is stored in the clear).
            const upDb = makeTenantDb(req.app.locals.pool, cand.schemaName, req.res);
            try {
              await upDb.query('UPDATE patients SET portal_password_hash = $2 WHERE id = $1 AND portal_password_hash IS NULL',
                [row.id, row.account_password_hash]);
            } catch (e) { console.warn('[portal] could not keep the account password as the portal password:', e.message); }
            finally { upDb.release(); }
          }
          candidate = row;
          matchedTenant = cand;
          break; // first authenticated match wins; a picker would be post-auth UX
        }
      }

      // Guarantee at least one compare even when there were no candidates at all.
      if (!anyCompareRun) await bcrypt.compare(password, DUMMY_PASSWORD_HASH);

      if (!candidate) {
        const f = await lockout.recordFailure(req.app.locals.pool, 'portal', email, 'Invalid email or password.');
        return res.status(f.locked ? 423 : 401).json({ error: f.message, locked: f.locked || undefined });
      }
      await lockout.clear(req.app.locals.pool, 'portal', email);
      // The web page and the app try the staff sign-in first; a patient's attempt there
      // must not build up toward a lock.
      await lockout.clear(req.app.locals.pool, 'staff', email);

      patient = candidate;
      if (matchedTenant) {
        req.tenant = { practiceId: null, tenantId: matchedTenant.tenantId, schemaName: matchedTenant.schemaName };
        tenantDb = makeTenantDb(req.app.locals.pool, matchedTenant.schemaName, req.res);
        loginTenantId = matchedTenant.tenantId;
      }
    }

    // Create session token — return the raw token to the client but persist only
    // its SHA-256 hash, so the DB never holds a replayable credential.
    const sessionToken = crypto.randomBytes(32).toString('hex');
    const sessionTokenHash = hashToken(sessionToken);
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000); // 24 hours

    // Last-resort fallback. Both login paths now identify their own tenant, so this only
    // fires when the control plane could not answer at all — without a routing entry the
    // next request could not find this session.
    if (!loginTenantId) {
      const d = await defaultTenant(req.app.locals.pool);
      loginTenantId = d.tenantId;
    }

    // Record the identity route so the NEXT login for this address is a single indexed
    // lookup rather than a search. Social logins previously never populated this, which is
    // why they had nothing to route on. Best-effort: registerIdentity swallows its own
    // errors, and a missing route only costs a slower next login.
    await registerIdentity(req.app.locals.pool, patient.email || email, loginTenantId);

    // The session row lives in the tenant that authenticated this login.
    await tenantDb.query(`
      INSERT INTO patient_portal_sessions (patient_id, session_token, ip_address, user_agent, expires_at)
      VALUES ($1, $2, $3, $4, $5)
    `, [patient.id, sessionTokenHash, req.ip, req.get('user-agent'), expiresAt]);

    // SEC-05 (Option D): record token_hash -> tenant in the shared routing table so the
    // next request can find this session before any tenant context exists. The row holds
    // no patient id and no identifier — only a random hash and a clinic.
    await registerSession(req.app.locals.pool, sessionTokenHash, loginTenantId, expiresAt);

    // Return patient data without sensitive info.
    // `role` is stated explicitly: the patients table has no role column, and
    // the frontend keys navigation and access checks off user.role — without it
    // a portal session looks role-less and falls through to the staff shell.
    const { portal_password_hash, account_password_hash, ...patientData } = patient;

    // SEC-15: the browser authenticates with this HttpOnly cookie from now on. The token
    // is still in the body for non-browser clients, but the web app no longer stores it.
    const csrfToken = issuePortalCookies(res, sessionToken, { expiresAt });

    res.json({
      message: 'Login successful',
      patient: { ...patientData, role: 'patient' },
      sessionToken,
      csrfToken,
      expiresAt
    });
  } catch (error) {
    console.error('Error in patient portal login:', error);
    res.status(500).json({ error: 'Login failed' });
  }
};

router.post('/login', loginIpLimiter, portalLoginHandler);

// SEC-20: portal authorization-code exchange. The patient's browser receives only a
// single-use code; it is redeemed here with the client secret and the provider token
// never reaches the browser. The request is then handed to portalLoginHandler unchanged,
// so SEC-03 token validation, SEC-19 canonical-id matching and the Option D tenant
// routing all still apply.
router.post('/oauth/:provider/exchange', loginIpLimiter, async (req, res) => {
  const { provider } = req.params;
  try {
    if (provider !== 'google' && provider !== 'microsoft') {
      return res.status(400).json({ error: `Unsupported provider: ${provider}` });
    }
    const { code, redirectUri, codeVerifier } = req.body || {};
    const { accessToken, refreshToken } = await exchangeAuthCode(provider, { code, redirectUri, codeVerifier });

    req.body = { provider, providerId: null, accessToken, refreshToken };
    req[SERVER_EXCHANGED] = true;   // a Symbol: no request body or header can set it
    return portalLoginHandler(req, res);
  } catch (err) {
    if (err.statusCode) return res.status(err.statusCode).json({ error: err.message });
    console.error(`Error during portal ${provider} code exchange:`, err);
    // A constraint the request broke is the caller's to fix, not a server fault.
    if (sendDbError(res, err, 'Social login failed')) return;
    res.status(500).json({ error: 'Social login failed' });
  }
});

// Portal access is granted by invitation (routes/portalInvites.js): staff send a one-time
// link and the patient chooses their own password. The old POST /register, where a staff
// member typed in the patient's password, was removed — staff should never know it.

// Get patient appointments
router.get('/:patientId/appointments', async (req, res) => {
  try {
    const pool = req.db || req.app.locals.pool; // SEC-05: tenant-scoped on /:patientId routes
    const { patientId } = req.params;

    const result = await pool.query(`
      SELECT
        a.*,
        json_build_object(
          'id', u.id,
          'first_name', u.first_name,
          'last_name', u.last_name,
          'specialty', u.specialty
        ) as provider
      FROM appointments a
      LEFT JOIN users u ON a.provider_id = u.id
      WHERE a.patient_id = $1
      ORDER BY a.start_time DESC
    `, [patientId]);

    res.json(result.rows);
  } catch (error) {
    console.error('Error fetching patient appointments:', error);
    res.status(500).json({ error: 'Failed to fetch appointments' });
  }
});

// A portal audit entry, written in the practice's own audit log. Best-effort: an audit failure is
// logged and never undoes what the patient did.
async function portalAudit(req, { action, resourceType = 'appointment', resourceId = null, description, appointmentId = null, oldValues = null, newValues = null }) {
  try {
    await req.db.query(
      `INSERT INTO audit_logs (user_id, user_role, ip_address, user_agent, action_type, resource_type, resource_name, resource_id,
                               action_description, module, old_values, new_values, patient_id, appointment_id, status, metadata)
       VALUES ($1, 'patient', $2, $3, $4, $5, $6, $7, $8, 'Patient portal', $9, $10, $1, $11, 'success', '{"source":"patient_portal"}'::jsonb)`,
      [req.params.patientId, req.ip, req.get('user-agent') || null, action, resourceType,
       resourceType === 'appointment' ? 'Appointment' : resourceType, resourceId, description,
       oldValues ? JSON.stringify(oldValues) : null, newValues ? JSON.stringify(newValues) : null, appointmentId]);
  } catch (e) { console.error('[portal] audit write failed:', e.message); }
}

const Avail = require('../services/appointmentAvailability');

// Moves one of this patient's appointments (shared by POST …/reschedule and PUT). Sends the response.
async function rescheduleAndRespond(req, res, { startTime, providerId, reason }) {
  const { patientId, appointmentId } = req.params;
  try {
    const out = await Avail.reschedule(req.db, {
      patientId, appointmentId, practiceId: req.tenant && req.tenant.practiceId,
      startTime, providerId, reason, actorId: patientId,
    });
    const appt = out.appointment;
    await portalAudit(req, {
      action: 'update', resourceId: appt.id, appointmentId: appt.id,
      description: `Patient rescheduled the appointment from ${out.previousStartTime} to ${out.newStartTime}`,
      oldValues: { start_time: out.previousStartTime }, newValues: { start_time: out.newStartTime, provider_id: appt.provider_id },
    });
    require('../services/notificationService')
      .dispatch(req.db, 'appointment.rescheduled', { appointment: appt, previousStartTime: out.previousStartTime }).catch(() => {});
    require('./calendar-sync').moveSyncedEvent(req.db, appt).catch(() => {});
    const body = { ...appt, previous_start_time: appt.previous_start_time };
    if (out.deposit) body.deposit = out.deposit;
    return res.json(body);
  } catch (e) {
    if (e.statusCode) return res.status(e.statusCode).json(e.body || { error: e.message });
    console.error('[portal] reschedule:', e.message);
    if (sendDbError(res, e, 'Failed to reschedule appointment')) return;
    return res.status(500).json({ error: 'Failed to reschedule appointment' });
  }
}

// Move an appointment to a new time (and optionally another provider at the practice). Body:
// { start_time: 'YYYY-MM-DD HH:MM:SS' (practice clock; an ISO instant is converted), provider_id?, reason? }.
// The appointment keeps its id, so a deposit stays on its invoice and is never asked for again.
router.post('/:patientId/appointments/:appointmentId/reschedule', async (req, res) => {
  const b = req.body || {};
  const startTime = b.start_time || b.startTime;
  if (!startTime) return res.status(400).json({ error: 'start_time is required', field: 'start_time' });
  return rescheduleAndRespond(req, res, { startTime, providerId: b.provider_id || b.providerId || null, reason: b.reason || null });
});

// Update patient appointment. A change of time or provider is a reschedule and gets every check
// that has; anything else changes only the reason for the visit.
router.put('/:patientId/appointments/:appointmentId', async (req, res) => {
  const { patientId, appointmentId } = req.params;
  const b = req.body || {};
  const startTime = b.start_time || b.startTime || null;
  const providerId = b.provider_id || b.providerId || null;
  try {
    const { rows: [cur] } = await req.db.query(
      `SELECT id, provider_id, to_char(start_time, 'YYYY-MM-DD HH24:MI:SS') AS s FROM appointments WHERE id::text = $1::text AND patient_id::text = $2::text`,
      [appointmentId, patientId]);
    if (!cur) return res.status(404).json({ error: 'Appointment not found' });
    const zones = await Avail.zonesFor(req.db, patientId, req.tenant && req.tenant.practiceId);
    const wanted = startTime ? Avail.normalizeStart(startTime, zones.inputTz) : null;
    if (startTime && !wanted) return res.status(400).json({ error: 'start_time must be a date and time (YYYY-MM-DD HH:MM:SS).', field: 'start_time' });
    const timeChanged = Boolean(wanted && wanted !== cur.s);
    const providerChanged = Boolean(providerId && String(providerId) !== String(cur.provider_id || ''));
    if (timeChanged || providerChanged) {
      return rescheduleAndRespond(req, res, { startTime: wanted || cur.s, providerId, reason: b.reason || null });
    }
    const { rows: [updated] } = await req.db.query(
      `UPDATE appointments SET reason = COALESCE($3, reason), updated_at = CURRENT_TIMESTAMP
        WHERE id::text = $1::text AND patient_id::text = $2::text RETURNING *`,
      [appointmentId, patientId, b.reason != null ? String(b.reason).slice(0, 1000) : null]);
    res.json(updated);
  } catch (error) {
    console.error('Error updating appointment:', error.message);
    // A constraint the request broke is the caller's to fix, not a server fault.
    if (sendDbError(res, error, 'Failed to update appointment')) return;
    res.status(500).json({ error: 'Failed to update appointment' });
  }
});

// Free times on one day, by the same rules as booking and rescheduling. Query: provider_id, date
// (YYYY-MM-DD), appointment_id when rescheduling (that appointment's length, and it never clashes
// with itself), appointment_type for a new booking's length. Practice-local clock times.
router.get('/:patientId/appointment-slots', async (req, res) => {
  const { patientId } = req.params;
  const providerId = req.query.provider_id || req.query.providerId;
  const date = String(req.query.date || '');
  const appointmentId = req.query.appointment_id || req.query.appointmentId || null;
  if (!providerId) return res.status(400).json({ error: 'provider_id is required', field: 'provider_id' });
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return res.status(400).json({ error: 'date must be YYYY-MM-DD', field: 'date' });
  try {
    const practiceId = req.tenant && req.tenant.practiceId;
    if (!(await Avail.providerAtPractice(req.db, providerId, practiceId))) {
      return res.status(400).json({ error: 'That provider is not available at this practice.', field: 'provider_id' });
    }
    let duration = null;
    if (appointmentId) {
      const { rows: [a] } = await req.db.query(
        `SELECT duration_minutes, EXTRACT(EPOCH FROM (end_time - start_time)) / 60 AS mins FROM appointments
          WHERE id::text = $1::text AND patient_id::text = $2::text`, [appointmentId, patientId]);
      if (!a) return res.status(404).json({ error: 'Appointment not found' });
      duration = Number(a.duration_minutes) > 0 ? Number(a.duration_minutes) : Math.round(Number(a.mins)) || null;
    }
    if (!duration) duration = await Avail.typeDuration(req.db, req.query.appointment_type || req.query.appointmentType);
    const zones = await Avail.zonesFor(req.db, patientId, practiceId);
    const slots = await Avail.slotsFor(req.db, {
      providerId, patientId, date, durationMinutes: duration || 30, excludeAppointmentId: appointmentId, tz: zones.clinicTz,
    });
    if (!slots) return res.status(400).json({ error: 'date must be YYYY-MM-DD', field: 'date' });
    res.json(slots);
  } catch (error) {
    console.error('[portal] appointment slots:', error.message);
    res.status(500).json({ error: 'Failed to load available times' });
  }
});

// Cancels one of this patient's appointments (POST …/cancel and the older DELETE). Sends the
// response: { appointment, fee?: { amount, invoiceId, ... } }.
async function cancelAndRespond(req, res, { legacyDelete = false } = {}) {
  const { patientId, appointmentId } = req.params;
  try {
    const out = await require('../services/appointmentCancellation').cancelAppointment(req.app.locals.pool, req.db, {
      appointmentId, patientId, practiceId: req.tenant && req.tenant.practiceId, schemaName: req.tenant && req.tenant.schemaName,
      actorId: patientId, actorRole: 'patient', reason: req.body && req.body.reason,
      source: legacyDelete ? 'patient_portal_delete' : 'patient_portal', ip: req.ip, userAgent: req.get('user-agent') || null,
    });
    const body = { appointment: out.appointment };
    if (out.fee) body.fee = out.fee;
    // Older clients read `message` from the DELETE response.
    if (legacyDelete) body.message = 'Appointment cancelled successfully';
    return res.json(body);
  } catch (e) {
    if (e.statusCode) return res.status(e.statusCode).json(e.body || { error: e.message });
    console.error('[portal] cancel:', e.message);
    if (sendDbError(res, e, 'Failed to cancel appointment')) return;
    return res.status(500).json({ error: 'Failed to cancel appointment' });
  }
}

// Cancel an appointment. Body: { reason? }. Held to the practice's rules: 403 code 'not_allowed'
// when online cancellation is off, 403 code 'notice_period' (+ noticeHours) inside the notice
// period. A late cancellation raises the appointment type's late-cancellation fee.
router.post('/:patientId/appointments/:appointmentId/cancel', (req, res) => cancelAndRespond(req, res));

// The older "delete" is a cancellation too. It used to remove the row outright, which also
// erased the deposit link, any fee and the history the practice must keep.
router.delete('/:patientId/appointments/:appointmentId', (req, res) => cancelAndRespond(req, res, { legacyDelete: true }));

// Get patient profile
router.get('/:patientId/profile', async (req, res) => {
  try {
    const pool = req.db || req.app.locals.pool; // SEC-05: tenant-scoped on /:patientId routes
    const { patientId } = req.params;

    // Join with users table to get language preference, country, and timezone
    // Note: patient.id now directly equals user.id (no separate user_id column)
    const result = await pool.query(`
      SELECT p.*, u.language, u.first_name as user_first_name, u.last_name as user_last_name,
             COALESCE(p.country, u.country) as country,
             COALESCE(p.timezone, u.timezone) as timezone
      FROM patients p
      LEFT JOIN users u ON p.id = u.id
      WHERE p.id = $1
    `, [patientId]);

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Patient not found' });
    }

    const { portal_password_hash, ...patientData } = result.rows[0];
    res.json(patientData);
  } catch (error) {
    console.error('Error fetching patient profile:', error);
    res.status(500).json({ error: 'Failed to fetch profile' });
  }
});

// Update patient profile
router.put('/:patientId/profile', async (req, res) => {
  try {
    const pool = req.db || req.app.locals.pool; // SEC-05: tenant-scoped on /:patientId routes
    const { patientId } = req.params;
    const { first_name, last_name, phone, email, address, date_of_birth, emergencyContact, language, country } = req.body;
    // Health details the patient keeps up to date from the portal's profile form.
    const { height, weight, blood_type, allergies, past_history, family_history, current_medications, insurance_payer_id } = req.body;

    // Name, date of birth and email identify the patient to the practice and to sign-in
    // (portal sign-in looks patients up by email). The patient cannot change them here: a
    // patient setting their email to another patient's address could lock that patient out,
    // and identity changes belong with the practice. Unchanged values (the web form sends the
    // whole profile) pass; a CHANGE is refused.
    {
      const { rows: [cur] } = await pool.query('SELECT first_name, last_name, email, date_of_birth FROM patients WHERE id = $1', [patientId]);
      if (!cur) return res.status(404).json({ error: 'Patient not found' });
      const same = (a, b) => String(a == null ? '' : a).trim() === String(b == null ? '' : b).trim();
      const dob = (v) => (v instanceof Date ? v.toISOString() : String(v || '')).slice(0, 10);
      const changed = (first_name !== undefined && first_name !== null && !same(first_name, cur.first_name))
        || (last_name !== undefined && last_name !== null && !same(last_name, cur.last_name))
        || (email !== undefined && email !== null && !same(String(email).toLowerCase(), String(cur.email || '').toLowerCase()))
        || (date_of_birth !== undefined && date_of_birth !== null && date_of_birth !== '' && dob(date_of_birth) !== dob(cur.date_of_birth));
      if (changed) {
        return res.status(403).json({ error: 'To change your name, date of birth or email, contact your practice.', identityLocked: true });
      }
    }

    // Handle address - it should be plain TEXT, not JSON
    // If address is an object, convert it to a string; otherwise keep it as is
    const addressValue = typeof address === 'object' && address !== null
      ? `${address.street || ''}, ${address.city || ''}, ${address.state || ''} ${address.zip || ''}`.trim()
      : address;

    // Calculate timezone from country if country is provided
    let timezone = null;
    if (country) {
      timezone = getTimezoneFromCountry(country);
    }

    const result = await pool.query(`
      UPDATE patients
      SET
        first_name = COALESCE($1, first_name),
        last_name = COALESCE($2, last_name),
        phone = COALESCE($3, phone),
        email = COALESCE($4, email),
        address = COALESCE($5, address),
        date_of_birth = COALESCE($6, date_of_birth),
        emergency_contact = COALESCE($7, emergency_contact),
        country = COALESCE($8, country),
        timezone = COALESCE($9, timezone),
        height = COALESCE($11, height),
        weight = COALESCE($12, weight),
        blood_type = COALESCE($13, blood_type),
        allergies = COALESCE($14, allergies),
        past_history = COALESCE($15, past_history),
        family_history = COALESCE($16, family_history),
        current_medications = COALESCE($17, current_medications),
        insurance_payer_id = COALESCE($18, insurance_payer_id),
        updated_at = CURRENT_TIMESTAMP
      WHERE id = $10
      RETURNING *
    `, [
      // Identity is never written from the portal (checked above): the stored values stay.
      null,
      null,
      phone,
      null,
      addressValue,
      null,
      emergencyContact ? JSON.stringify(emergencyContact) : null,
      country,
      timezone,
      patientId,
      height || null, weight || null, blood_type || null, allergies || null, past_history || null,
      family_history || null, current_medications || null, insurance_payer_id || null
    ]);

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Patient not found' });
    }

    const updatedPatient = result.rows[0];

    // The patient's phone and address (the identity fields they may change here) go to their
    // account and to their charts at any other practice (services/identitySync.js).
    await identity.propagateIdentity(req.app.locals.pool, patientId,
      { phone: phone !== undefined ? updatedPatient.phone : undefined, address: address !== undefined ? updatedPatient.address : undefined },
      { originSchema: req.tenant && req.tenant.schemaName });

    // Update the users table since patient.id = user.id (no separate user_id)
    const updateFields = [];
    const updateValues = [];
    let paramIndex = 1;

    // Update first_name and last_name if provided
    if (first_name) {
      updateFields.push(`first_name = $${paramIndex++}`);
      updateValues.push(first_name);
    }
    if (last_name) {
      updateFields.push(`last_name = $${paramIndex++}`);
      updateValues.push(last_name);
    }

    // Update language if provided
    if (language) {
      // Convert full language name to code if needed
      const languageMap = {
        'English': 'en',
        'Spanish': 'es',
        'French': 'fr',
        'German': 'de',
        'Arabic': 'ar'
      };
      const languageCode = languageMap[language] || language;
      updateFields.push(`language = $${paramIndex++}`);
      updateValues.push(languageCode);

      // Add language to the response
      updatedPatient.language = language;
    }

    // Update country and timezone if provided
    if (country) {
      updateFields.push(`country = $${paramIndex++}`);
      updateValues.push(country);
      updatedPatient.country = country;
    }
    if (timezone) {
      updateFields.push(`timezone = $${paramIndex++}`);
      updateValues.push(timezone);
      updatedPatient.timezone = timezone;
    }

    // Execute update if there are fields to update
    if (updateFields.length > 0) {
      updateFields.push(`updated_at = NOW()`);
      updateValues.push(patientId); // patient.id = user.id

      await pool.query(
        `UPDATE users SET ${updateFields.join(', ')} WHERE id = $${paramIndex}`,
        updateValues
      );
    }

    const { portal_password_hash, ...patientData } = updatedPatient;
    res.json(patientData);
  } catch (error) {
    console.error('Error updating patient profile:', error);
    // A constraint the request broke is the caller's to fix, not a server fault.
    if (sendDbError(res, error, 'Failed to update profile')) return;
    res.status(500).json({ error: 'Failed to update profile' });
  }
});

// Get patient case history/medical records
router.get('/:patientId/medical-records', async (req, res) => {
  try {
    const pool = req.db || req.app.locals.pool; // SEC-05: tenant-scoped on /:patientId routes
    const { patientId } = req.params;

    const result = await pool.query(`
      SELECT
        mr.*,
        json_build_object(
          'id', u.id,
          'first_name', u.first_name,
          'last_name', u.last_name,
          'specialty', u.specialty
        ) as provider
      FROM medical_records mr
      LEFT JOIN users u ON mr.provider_id = u.id
      WHERE mr.patient_id = $1
      ORDER BY mr.record_date DESC
    `, [patientId]);

    res.json(result.rows);
  } catch (error) {
    console.error('Error fetching medical records:', error);
    res.status(500).json({ error: 'Failed to fetch medical records' });
  }
});

/**
 * Documents that arrived through a secure message.
 *
 * A patient signed in with a portal session has no staff JWT, so they cannot
 * reach /medical-records or /form-management. These mirror those routes for
 * the portal, scoped by the :patientId the session is already bound to (see
 * the router.param above), which is the whole authorisation check.
 */
router.get('/:patientId/medical-records/:recordId/attachments/:attachmentId', async (req, res) => {
  try {
    const pool = req.db || req.app.locals.pool; // SEC-05: tenant-scoped on /:patientId routes
    const { patientId, recordId, attachmentId } = req.params;

    const recordResult = await pool.query(
      'SELECT * FROM medical_records WHERE id = $1 AND patient_id = $2',
      [recordId, patientId]
    );
    if (recordResult.rows.length === 0) {
      return res.status(404).json({ error: 'Record not found' });
    }
    if (!recordReferencesAttachment(recordResult.rows[0], attachmentId)) {
      return res.status(404).json({ error: 'Attachment is not part of this record' });
    }

    const attachment = await loadAttachment(pool, attachmentId);
    if (!attachment) {
      return res.status(404).json({ error: 'Attachment no longer available' });
    }
    if (!sendAttachment(res, attachment)) {
      return res.status(500).json({ error: 'Document could not be decrypted' });
    }
  } catch (error) {
    console.error('Error downloading portal document:', error);
    res.status(500).json({ error: 'Failed to download document' });
  }
});

/** Forms Requested, for a portal session. */
router.get('/:patientId/form-requests', async (req, res) => {
  try {
    const pool = req.db || req.app.locals.pool; // SEC-05: tenant-scoped on /:patientId routes
    const result = await pool.query(
      `SELECT id, template_id, template_name, status, source,
              document_attachment_id, document_name, document_action,
              created_at, submitted_at
         FROM form_submissions
        WHERE patient_id = $1
        ORDER BY created_at DESC`,
      [req.params.patientId]
    );
    res.json(result.rows);
  } catch (error) {
    console.error('Error fetching portal form requests:', error);
    res.status(500).json({ error: 'Failed to load requested forms' });
  }
});

router.get('/:patientId/form-requests/:submissionId/document', async (req, res) => {
  try {
    const pool = req.db || req.app.locals.pool; // SEC-05: tenant-scoped on /:patientId routes
    const { patientId, submissionId } = req.params;

    const result = await pool.query(
      'SELECT document_attachment_id FROM form_submissions WHERE id = $1 AND patient_id = $2',
      [submissionId, patientId]
    );
    if (result.rows.length === 0 || !result.rows[0].document_attachment_id) {
      return res.status(404).json({ error: 'Document not found' });
    }

    const attachment = await loadAttachment(pool, result.rows[0].document_attachment_id);
    if (!attachment) {
      return res.status(404).json({ error: 'Document no longer available' });
    }
    if (!sendAttachment(res, attachment)) {
      return res.status(500).json({ error: 'Document could not be decrypted' });
    }
  } catch (error) {
    console.error('Error downloading requested document:', error);
    res.status(500).json({ error: 'Failed to download document' });
  }
});

router.post('/:patientId/form-requests/:submissionId/acknowledge', async (req, res) => {
  try {
    const pool = req.db || req.app.locals.pool; // SEC-05: tenant-scoped on /:patientId routes
    const { patientId, submissionId } = req.params;

    const result = await pool.query(
      `UPDATE form_submissions
          SET status = 'submitted', submitted_at = CURRENT_TIMESTAMP,
              submitted_by = $1, submitted_by_role = 'patient',
              ip_address = $2, user_agent = $3, updated_at = NOW()
        WHERE id = $4 AND patient_id = $1
          AND status NOT IN ('submitted','reviewed','approved','completed')
          AND document_attachment_id IS NOT NULL
        RETURNING *`,
      [patientId, req.ip, req.get('user-agent'), submissionId]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'No open document request with that id' });
    }
    res.json({ success: true, submission: result.rows[0] });
  } catch (error) {
    console.error('Error acknowledging requested document:', error);
    // A constraint the request broke is the caller's to fix, not a server fault.
    if (sendDbError(res, error, 'Failed to complete request')) return;
    res.status(500).json({ error: 'Failed to complete request' });
  }
});

// Update patient medical record
router.put('/:patientId/medical-records/:recordId', async (req, res) => {
  try {
    const pool = req.db || req.app.locals.pool; // SEC-05: tenant-scoped on /:patientId routes
    const { patientId, recordId} = req.params;
    const { title, description, providerId } = req.body;

    const result = await pool.query(`
      UPDATE medical_records
      SET
        title = COALESCE($1, title),
        description = COALESCE($2, description),
        provider_id = COALESCE($3, provider_id),
        updated_at = CURRENT_TIMESTAMP
      WHERE id = $4 AND patient_id = $5
      RETURNING *
    `, [title, description, providerId, recordId, patientId]);

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Medical record not found or not authorized to update' });
    }

    res.json(result.rows[0]);
  } catch (error) {
    console.error('Error updating medical record:', error);
    // A constraint the request broke is the caller's to fix, not a server fault.
    if (sendDbError(res, error, 'Failed to update medical record')) return;
    res.status(500).json({ error: 'Failed to update medical record' });
  }
});

// Delete patient medical record
router.delete('/:patientId/medical-records/:recordId', async (req, res) => {
  try {
    const pool = req.db || req.app.locals.pool; // SEC-05: tenant-scoped on /:patientId routes
    const { patientId, recordId } = req.params;
    const fs = require('fs');
    const path = require('path');

    // First get the record to find associated files
    const recordResult = await pool.query(
      'SELECT * FROM medical_records WHERE id = $1 AND patient_id = $2',
      [recordId, patientId]
    );

    if (recordResult.rows.length === 0) {
      return res.status(404).json({ error: 'Medical record not found or not authorized to delete' });
    }

    const record = recordResult.rows[0];

    // Delete associated files if they exist
    if (record.attachments) {
      try {
        const attachments = typeof record.attachments === 'string'
          ? JSON.parse(record.attachments)
          : record.attachments;

        if (Array.isArray(attachments)) {
          attachments.forEach(attachment => {
            // Support new dated path format (attachment.path) and legacy filename-only format
            let filePath;
            if (attachment.path) {
              // attachment.path is a URL path like /uploads/medical-records/2026-03-28/filename.ext
              filePath = require('../utils/paths').uploadsFile(attachment.path);
            } else if (attachment.filename) {
              filePath = require('../utils/paths').uploadsFile(`medical-records/${path.basename(String(attachment.filename))}`);
            }
            if (filePath && fs.existsSync(filePath)) {
              fs.unlinkSync(filePath);
              console.log('Deleted file:', filePath);
            }
          });
        }
      } catch (fileError) {
        console.error('Error deleting attached files:', fileError);
        // Continue with database deletion even if file deletion fails
      }
    }

    // Delete the database record
    const result = await pool.query(
      'DELETE FROM medical_records WHERE id = $1 AND patient_id = $2 RETURNING *',
      [recordId, patientId]
    );

    res.json({ message: 'Medical record deleted successfully', record: result.rows[0] });
  } catch (error) {
    console.error('Error deleting medical record:', error);
    // A constraint the request broke is the caller's to fix, not a server fault.
    if (sendDbError(res, error, 'Failed to delete medical record')) return;
    res.status(500).json({ error: 'Failed to delete medical record' });
  }
});

// Link social auth to patient
router.post('/:patientId/link-social', async (req, res) => {
  try {
    const pool = req.db || req.app.locals.pool; // SEC-05: tenant-scoped on /:patientId routes
    const { patientId } = req.params;
    const { provider, providerId, accessToken, refreshToken, profileData } = req.body;

    // SEC-20: this route only ever takes a token posted by the browser (the portal UI does
    // not call it), so it closes with the other legacy paths.
    if (LEGACY_SOCIAL_DISABLED) {
      return res.status(410).json(LEGACY_RETIRED);
    }

    // SEC-08: validate the token with the provider and store ONLY the verified
    // canonical id, never the client-claimed providerId. (The :patientId param
    // guard already bound this request to the caller's portal session.)
    if (!provider || !accessToken) {
      return res.status(400).json({ error: 'Provider and access token are required' });
    }
    let verified;
    try {
      verified = await validateSocialToken(provider, accessToken);
    } catch (validationErr) {
      console.log(`[DEBUG sec08-link] portal link token validation failed: patient=${patientId} provider=${provider}`);
      return res.status(401).json({ error: 'Social provider token validation failed. Please try again.' });
    }
    const canonicalProviderId = verified.providerId;

    // If this social identity is already linked to a different patient, refuse.
    const existing = await pool.query(
      'SELECT patient_id FROM social_auth WHERE provider = $1 AND provider_user_id = $2',
      [provider, canonicalProviderId]
    );
    if (existing.rows.length > 0 && String(existing.rows[0].patient_id) !== String(patientId)) {
      return res.status(409).json({ error: 'This social account is already linked to another user' });
    }

    // patient.id === user.id in the current schema, so populate both columns.
    const result = await pool.query(`
      INSERT INTO social_auth (
        user_id,
        patient_id,
        provider,
        provider_user_id,
        access_token,
        refresh_token,
        profile_data
      )
      VALUES ($1, $1, $2, $3, $4, $5, $6)
      ON CONFLICT (provider, provider_user_id)
      DO UPDATE SET
        user_id = $1,
        patient_id = $1,
        access_token = $4,
        refresh_token = $5,
        profile_data = $6,
        updated_at = CURRENT_TIMESTAMP
      RETURNING *
    `, [patientId, provider, canonicalProviderId, require('../utils/secretBox').seal(accessToken), require('../utils/secretBox').seal(refreshToken), JSON.stringify(profileData)]);

    // Never send stored tokens back to the browser.
    const { access_token: _a, refresh_token: _r, ...linked } = result.rows[0] || {};
    res.json({
      message: 'Social account linked successfully',
      socialAuth: linked
    });
  } catch (error) {
    console.error('Error linking social auth:', error);
    // A constraint the request broke is the caller's to fix, not a server fault.
    if (sendDbError(res, error, 'Failed to link social account')) return;
    res.status(500).json({ error: 'Failed to link social account' });
  }
});

// Who this portal session belongs to (SEC-40). A reloaded portal tab asks the SERVER who is
// signed in instead of trusting what the browser remembered, so the screen can never show
// one patient while the session cookie belongs to another. Reads the same credential the
// :patientId guard reads (Bearer header, else the HttpOnly ac_portal cookie).
router.get('/session', async (req, res) => {
  try {
    const authHeader = req.headers['authorization'];
    const token = (authHeader && authHeader.startsWith('Bearer ')) ? authHeader.slice(7) : getPortalCookie(req);
    if (!token) return res.status(401).json({ error: 'Portal session required' });
    const tokenHash = hashToken(token);
    const basePool = req.app.locals.pool;
    const routed = await tenantForSession(basePool, tokenHash);
    if (!routed || !routed.schemaName || routed.schemaName === 'public') {
      return res.status(401).json({ error: 'Invalid or expired portal session' });
    }
    const patient = await withTenant(basePool, routed.schemaName, async (c) => {
      const { rows } = await c.query(
        `SELECT p.* FROM patient_portal_sessions s JOIN patients p ON p.id = s.patient_id
          WHERE s.session_token = $1 AND s.expires_at > NOW() AND p.portal_enabled = true`, [tokenHash]);
      return rows[0] || null;
    });
    if (!patient) return res.status(401).json({ error: 'Invalid or expired portal session' });
    const { portal_password_hash, account_password_hash, ...patientData } = patient;   // eslint-disable-line no-unused-vars
    res.json({ patient: { ...patientData, role: 'patient' } });
  } catch (error) {
    console.error('Portal session lookup error:', error);
    res.status(500).json({ error: 'Could not check the portal session' });
  }
});

// Logout (delete session)
router.post('/logout', async (req, res) => {
  try {
    const pool = req.db || req.app.locals.pool; // SEC-05: tenant-scoped on /:patientId routes
    // SEC-15: the browser's session is in the cookie; the body token remains for
    // non-browser clients.
    const sessionToken = (req.body && req.body.sessionToken) || getPortalCookie(req);

    // Sessions are stored hashed — hash the presented token to find the row.
    const logoutHash = sessionToken ? hashToken(sessionToken) : null;
    clearPortalCookie(res);

    // SEC-05 (Option D): resolve the tenant from the routing table so the session is
    // deleted from the schema it actually lives in, then drop the routing entry.
    if (logoutHash) {
      const routed = await tenantForSession(req.app.locals.pool, logoutHash);
      const logoutDb = makeTenantDb(req.app.locals.pool, routed.schemaName, req.res);
      try {
        await logoutDb.query('DELETE FROM patient_portal_sessions WHERE session_token = $1', [logoutHash]);
      } finally {
        logoutDb.release();
      }
      await forgetSession(req.app.locals.pool, logoutHash);
    }

    res.json({ message: 'Logged out successfully' });
  } catch (error) {
    console.error('Error logging out:', error);
    // A constraint the request broke is the caller's to fix, not a server fault.
    if (sendDbError(res, error, 'Logout failed')) return;
    res.status(500).json({ error: 'Logout failed' });
  }
});

// ─── Portal data endpoints ───────────────────────────────────────────────────────────
//
// The portal screen used to read these through STAFF routes (/api/appointments,
// /api/medical-records, /api/pharmacies, …). Those require a staff session, so a patient
// got 401/403 everywhere — and the few that once answered (e.g. GET /api/appointments,
// then filtered in the browser) would have handed a patient every appointment in the
// practice. Each endpoint below is bound by router.param to the session's own patient
// and practice schema, and returns only that patient's rows or practice reference data.

const portalCamel = (row) => {
  if (!row || typeof row !== 'object') return row;
  const out = {};
  for (const [k, v] of Object.entries(row)) out[k.replace(/_([a-z])/g, (_, c) => c.toUpperCase())] = v;
  return out;
};
const portalDb = (req) => req.db;

// Diagnoses on the patient's own chart.
router.get('/:patientId/diagnoses', async (req, res) => {
  try {
    const { rows } = await portalDb(req).query(
      `SELECT d.*, prov.first_name || ' ' || prov.last_name AS provider_name
         FROM diagnosis d
         LEFT JOIN providers prov ON d.provider_id = prov.id
        WHERE d.patient_id = $1
        ORDER BY d.diagnosed_date DESC NULLS LAST, d.id DESC`, [req.params.patientId]);
    res.json(rows.map(portalCamel));
  } catch (error) {
    console.error('[portal] diagnoses:', error.message);
    res.status(500).json({ error: 'Failed to load diagnoses' });
  }
});

// The patient's own sick notes (issued and voided — a voided one prints marked VOID).
router.get('/:patientId/sick-notes', async (req, res) => {
  try {
    const { rows } = await portalDb(req).query(
      'SELECT * FROM sick_notes WHERE patient_id = $1 ORDER BY created_at DESC LIMIT 100', [req.params.patientId]);
    res.json(rows.map(require('../services/sickNotes').toApi));
  } catch (error) {
    if (error.code === '42P01') return res.json([]);   // practice not migrated yet (096)
    console.error('[portal] sick notes:', error.message);
    res.status(500).json({ error: 'Failed to load sick notes' });
  }
});
router.get('/:patientId/sick-notes/:noteId/document', async (req, res) => {
  try {
    const SN = require('../services/sickNotes');
    const db = portalDb(req);
    const { rows: [note] } = await db.query('SELECT * FROM sick_notes WHERE id::text = $1 AND patient_id = $2', [req.params.noteId, req.params.patientId]);
    if (!note) return res.status(404).json({ error: 'Sick note not found' });
    const { rows: [patient] } = await db.query('SELECT first_name, last_name, date_of_birth, mrn FROM patients WHERE id = $1', [req.params.patientId]);
    const { rows: [practice] } = await req.app.locals.pool.query(
      `SELECT p.name, p.address, p.phone, p.email FROM control.tenants t JOIN public.practices p ON p.id = t.practice_id
        WHERE t.schema_name = $1`, [req.tenant && req.tenant.schemaName]);
    res.set('Cache-Control', 'no-store');
    res.json({ html: SN.renderDocument(note, patient, practice || {}), reference: note.reference });
  } catch (error) {
    console.error('[portal] sick note document:', error.message);
    res.status(500).json({ error: 'Failed to load the sick note' });
  }
});

// The patient's own sick note as the locked PDF (print: yes; edit, copy: no).
router.get('/:patientId/sick-notes/:noteId/pdf', async (req, res) => {
  try {
    const db = portalDb(req);
    const { rows: [note] } = await db.query('SELECT * FROM sick_notes WHERE id::text = $1 AND patient_id = $2', [req.params.noteId, req.params.patientId]);
    if (!note) return res.status(404).json({ error: 'Sick note not found' });
    const { rows: [patient] } = await db.query('SELECT first_name, last_name, date_of_birth, mrn FROM patients WHERE id = $1', [req.params.patientId]);
    const { rows: [practice] } = await req.app.locals.pool.query(
      `SELECT p.name, p.address, p.phone, p.email FROM control.tenants t JOIN public.practices p ON p.id = t.practice_id
        WHERE t.schema_name = $1`, [req.tenant && req.tenant.schemaName]);
    const pdf = await require('../services/sickNotePdf').renderPdf(note, patient, practice || {});
    res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="sick-note-${note.reference}.pdf"`, 'Cache-Control': 'no-store' });
    res.send(pdf);
  } catch (error) {
    console.error('[portal] sick note pdf:', error.message);
    res.status(500).json({ error: 'Failed to load the sick note' });
  }
});

// The patient's requests for a sick note (a clinician issues or declines each one).
router.get('/:patientId/sick-note-requests', async (req, res) => {
  try {
    const { rows } = await portalDb(req).query(
      'SELECT * FROM sick_note_requests WHERE patient_id = $1 ORDER BY created_at DESC LIMIT 50', [req.params.patientId]);
    res.json(rows.map(require('../services/sickNotes').requestToApi));
  } catch (error) {
    if (error.code === '42P01') return res.json([]);
    console.error('[portal] sick note requests:', error.message);
    res.status(500).json({ error: 'Failed to load your requests' });
  }
});

router.post('/:patientId/sick-note-requests', async (req, res) => {
  try {
    const SN = require('../services/sickNotes');
    const v = SN.validateRequest(req.body);
    if (v.error) return res.status(400).json({ error: v.error });
    const db = portalDb(req);
    // One open request at a time: a second one while the first waits only adds to the queue.
    const { rows: open } = await db.query(
      `SELECT id FROM sick_note_requests WHERE patient_id = $1 AND status = 'pending'`, [req.params.patientId]);
    if (open.length) {
      return res.status(409).json({ error: 'You already have a request waiting for your clinician. Cancel it to send a different one.' });
    }
    const { rows: [r] } = await db.query(
      `INSERT INTO sick_note_requests (patient_id, purpose, start_date, end_date, reason)
       VALUES ($1, $2, $3, $4, $5) RETURNING *`,
      [req.params.patientId, v.value.purpose, v.value.startDate, v.value.endDate, v.value.reason]);
    console.log(`[portal] sick note requested by patient ${req.params.patientId}`);
    res.status(201).json(SN.requestToApi(r));
  } catch (error) {
    if (error.code === '42P01') return res.status(503).json({ error: 'Sick note requests are not available at this practice yet.' });
    console.error('[portal] sick note request:', error.message);
    res.status(500).json({ error: 'Could not send your request' });
  }
});

router.post('/:patientId/sick-note-requests/:requestId/cancel', async (req, res) => {
  try {
    const { rows: [r] } = await portalDb(req).query(
      `UPDATE sick_note_requests SET status = 'cancelled', decided_at = now()
        WHERE id::text = $1 AND patient_id = $2 AND status = 'pending' RETURNING *`,
      [req.params.requestId, req.params.patientId]);
    if (!r) return res.status(404).json({ error: 'That request is no longer waiting.' });
    res.json(require('../services/sickNotes').requestToApi(r));
  } catch (error) {
    console.error('[portal] cancel sick note request:', error.message);
    res.status(500).json({ error: 'Could not cancel the request' });
  }
});

// Active prescriptions on the patient's own chart.
router.get('/:patientId/prescriptions/active', async (req, res) => {
  try {
    const db = portalDb(req);
    const { rows: cols } = await db.query(
      `SELECT 1 FROM information_schema.columns
        WHERE table_schema = current_schema() AND table_name = 'prescriptions' AND column_name = 'erx_status'`);
    const erx = cols.length > 0;
    const { rows } = await db.query(
      `SELECT p.*, prov.first_name || ' ' || prov.last_name AS provider_name,
              prov.specialization AS provider_specialization
              ${erx ? ', ph.pharmacy_name' : ''}
         FROM prescriptions p
         LEFT JOIN providers prov ON p.provider_id = prov.id
         ${erx ? 'LEFT JOIN pharmacies ph ON p.pharmacy_id = ph.id' : ''}
        WHERE p.patient_id = $1 AND p.status = 'Active'
          ${erx ? "AND (p.erx_status IS NULL OR p.erx_status NOT IN ('cancelled','rejected'))" : ''}
        ORDER BY p.prescribed_date DESC NULLS LAST`, [req.params.patientId]);
    res.json(rows.map(portalCamel));
  } catch (error) {
    console.error('[portal] prescriptions:', error.message);
    res.status(500).json({ error: 'Failed to load prescriptions' });
  }
});

// Pharmacies the practice works with, and the patient's own preferred one.
router.get('/:patientId/pharmacies', async (req, res) => {
  try {
    const { rows } = await portalDb(req).query(
      `SELECT * FROM pharmacies WHERE is_active = true ORDER BY chain_name, pharmacy_name`);
    res.json(rows.map(portalCamel));
  } catch (error) {
    console.error('[portal] pharmacies:', error.message);
    res.status(500).json({ error: 'Failed to load pharmacies' });
  }
});
router.get('/:patientId/pharmacies/preferred', async (req, res) => {
  try {
    const { rows } = await portalDb(req).query(
      `SELECT ph.*, pp.is_preferred, pp.added_date
         FROM patient_pharmacies pp JOIN pharmacies ph ON pp.pharmacy_id = ph.id
        WHERE pp.patient_id = $1 AND ph.is_active = true
        ORDER BY pp.is_preferred DESC, pp.added_date DESC`, [req.params.patientId]);
    res.json(rows.map(portalCamel));
  } catch (error) {
    console.error('[portal] preferred pharmacies:', error.message);
    res.status(500).json({ error: 'Failed to load preferred pharmacies' });
  }
});
router.post('/:patientId/pharmacies/preferred', async (req, res) => {
  const { pharmacyId, isPreferred } = req.body || {};
  if (!pharmacyId) return res.status(400).json({ error: 'pharmacyId is required' });
  try {
    const out = await withTenant(req.app.locals.pool, req.tenant.schemaName, async (client) => {
      await client.query('BEGIN');
      try {
        const ok = await client.query('SELECT 1 FROM pharmacies WHERE id = $1 AND is_active = true', [pharmacyId]);
        if (!ok.rows.length) { await client.query('ROLLBACK'); return null; }
        if (isPreferred) await client.query('DELETE FROM patient_pharmacies WHERE patient_id = $1', [req.params.patientId]);
        const { rows } = await client.query(
          `INSERT INTO patient_pharmacies (patient_id, pharmacy_id, is_preferred) VALUES ($1,$2,$3)
           ON CONFLICT (patient_id, pharmacy_id) DO UPDATE SET is_preferred = $3, added_date = CURRENT_TIMESTAMP
           RETURNING *`, [req.params.patientId, pharmacyId, Boolean(isPreferred)]);
        await client.query('COMMIT');
        return rows[0];
      } catch (e) { await client.query('ROLLBACK').catch(() => {}); throw e; }
    });
    if (!out) return res.status(404).json({ error: 'Pharmacy not found' });
    res.status(201).json(portalCamel(out));
  } catch (error) {
    console.error('[portal] add pharmacy:', error.message);
    if (sendDbError(res, error, 'Failed to save pharmacy')) return;
    res.status(500).json({ error: 'Failed to save pharmacy' });
  }
});

// Bookable reference data: the practice's providers (names and speciality only),
// active appointment types, active insurance payers, featured services.
router.get('/:patientId/providers', async (req, res) => {
  try {
    if (!req.tenant.practiceId) return res.json([]);
    const { rows } = await req.app.locals.pool.query(
      `SELECT p.id, p.first_name, p.last_name, p.specialization, p.specialization AS specialty
         FROM providers p JOIN public.users u ON u.id = p.id
        WHERE EXISTS (SELECT 1 FROM public.memberships mem WHERE mem.user_id = u.id AND mem.practice_id = $1 AND mem.status = 'active') AND COALESCE(u.status, 'active') = 'active'
        ORDER BY p.last_name, p.first_name`, [req.tenant.practiceId]);
    res.json(rows);
  } catch (error) {
    console.error('[portal] providers:', error.message);
    res.status(500).json({ error: 'Failed to load providers' });
  }
});
router.get('/:patientId/appointment-types', async (req, res) => {
  try {
    const { rows } = await portalDb(req).query(
      `SELECT * FROM appointment_types WHERE is_active = true ORDER BY display_order ASC, name ASC`);
    res.json(rows.map(portalCamel));
  } catch (error) {
    console.error('[portal] appointment types:', error.message);
    res.status(500).json({ error: 'Failed to load appointment types' });
  }
});
router.get('/:patientId/insurance-payers', async (req, res) => {
  try {
    const { rows } = await portalDb(req).query(
      `SELECT id, name, payer_id, payer_type, is_active FROM insurance_payers WHERE is_active = true ORDER BY name`);
    res.json(rows);
  } catch (error) {
    console.error('[portal] insurance payers:', error.message);
    res.status(500).json({ error: 'Failed to load insurance payers' });
  }
});
// Medicine names for a patient filling in "current medications" on a form: the shared drug
// catalogue (reference data, no patient rows), names and strengths only, a short list.
router.get('/:patientId/medications/search', async (req, res) => {
  const q = String(req.query.q || req.query.query || '').trim().slice(0, 100);
  if (q.length < 2) return res.json([]);
  try {
    const esc = q.replace(/[\\%_]/g, (c) => `\\${c}`);
    const { rows } = await portalDb(req).query(
      `SELECT drug_name, generic_name, brand_name, strength, dosage_form FROM (
         SELECT DISTINCT ON (LOWER(COALESCE(generic_name, drug_name, brand_name)), LOWER(COALESCE(strength, '')))
                drug_name, generic_name, brand_name, strength, dosage_form
           FROM public.medications
          WHERE is_active = true
            AND (drug_name ILIKE $1 OR generic_name ILIKE $1 OR brand_name ILIKE $1)
          ORDER BY LOWER(COALESCE(generic_name, drug_name, brand_name)), LOWER(COALESCE(strength, ''))
       ) m
       ORDER BY (COALESCE(generic_name, drug_name) ILIKE $2 OR brand_name ILIKE $2) DESC,
                LOWER(COALESCE(generic_name, drug_name, brand_name)), strength
       LIMIT 20`, [`%${esc}%`, `${esc}%`]);
    res.json(rows.map(portalCamel));
  } catch (error) {
    console.error('[portal] medication search:', error.message);
    res.status(500).json({ error: 'Failed to search medications' });
  }
});
router.get('/:patientId/offerings', async (req, res) => {
  try {
    const featuredOnly = String(req.query.featured || '') === 'true';
    const { rows } = await portalDb(req).query(
      `SELECT ho.*, sc.name AS category_name, sc.color AS category_color
         FROM healthcare_offerings ho
         LEFT JOIN service_categories sc ON ho.category_id = sc.id
        WHERE ho.is_active = true ${featuredOnly ? 'AND ho.is_featured = true' : ''}
        ORDER BY ho.is_featured DESC, ho.name`);
    res.json(rows.map(portalCamel));
  } catch (error) {
    console.error('[portal] offerings:', error.message);
    res.status(500).json({ error: 'Failed to load services' });
  }
});

// Book an appointment for THIS patient. patient_id always comes from the session; the
// provider must belong to the practice, and an overlapping booking is refused.
router.post('/:patientId/appointments', async (req, res) => {
  const patientId = req.params.patientId;
  const { provider_id, duration_minutes, appointment_type, reason, offering_id } = req.body || {};
  let { start_time, end_time } = req.body || {};
  if (!start_time || !end_time) return res.status(400).json({ error: 'start_time and end_time are required' });
  try {
    const db = portalDb(req);
    // Times are stored as wall-clock times. Older mobile builds sent UTC instants ("…Z"), which
    // Postgres saved as the UTC clock reading — an hour early in UTC+1. Convert those to the
    // patient's zone (else the practice's) first; wall-clock values pass through unchanged.
    if (OFFSET_TIME.test(String(start_time)) || OFFSET_TIME.test(String(end_time))) {
      const { rows: [z] } = await db.query(
        `SELECT p.timezone AS patient_tz, pr.timezone AS practice_tz
           FROM patients p LEFT JOIN public.practices pr ON pr.id::text = $2::text
          WHERE p.id::text = $1::text`, [patientId, req.tenant.practiceId]);
      const tz = [z?.patient_tz, z?.practice_tz].find(validZone) || null;
      start_time = toWallClock(start_time, tz);
      end_time = toWallClock(end_time, tz);
    }
    let providerId = provider_id || null;
    if (providerId && !(await Avail.providerAtPractice(db, providerId, req.tenant.practiceId))) {
      return res.status(400).json({ error: 'That provider is not available at this practice.' });
    }
    // The same rules as rescheduling and the slot list (services/appointmentAvailability.js): the
    // provider's other appointments and group sessions, their working hours where configured and
    // time off, and the patient's own appointments.
    const startWall = Avail.normalizeStart(start_time, null);
    const endWall = Avail.normalizeStart(end_time, null);
    if (!startWall || !endWall || endWall <= startWall) return res.status(400).json({ error: 'start_time and end_time must be valid times, end after start' });
    const clash = await Avail.checkSlot(db, { providerId, patientId, start: startWall, end: endWall });
    if (clash) {
      const msg = clash.conflictType === 'provider' ? 'That time is no longer available. Please choose another.' : clash.error;
      return res.status(409).json({ error: msg, conflictType: clash.conflictType });
    }
    const { rows } = await db.query(
      `INSERT INTO appointments (patient_id, provider_id, practice_id, appointment_type, start_time, end_time,
                                 duration_minutes, reason, status, offering_id, created_at, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'scheduled',$9,NOW(),NOW()) RETURNING *`,
      [patientId, providerId, req.tenant.practiceId, appointment_type || null, start_time, end_time,
       duration_minutes || 30, reason || null, offering_id || null]);
    let appt = rows[0];
    if ((appointment_type || '').toLowerCase() === 'telehealth') {
      try {
        const TelehealthProviderManager = require('../services/telehealthProviders/index');
        const manager = new TelehealthProviderManager(db);
        const active = await manager.getActiveProvider();
        // Only the practice's connected video provider creates a link; otherwise the practice sends one.
        const meeting = active && active.is_enabled
          ? await manager.createMeeting({ topic: 'Telehealth Appointment', startTime: start_time, duration: duration_minutes || 30, recordingEnabled: false })
          : null;
        const url = meeting && (meeting.meetingUrl || meeting.meeting_url);
        if (url) appt = (await db.query('UPDATE appointments SET meeting_url = $1 WHERE id = $2 RETURNING *', [url, appt.id])).rows[0];
      } catch (e) { console.warn('[portal] telehealth link not created:', e.message); }
    }
    const deposit = await require('../services/appointmentFees').requestDeposit(req.app.locals.pool, db, req.tenant.practiceId, appt, { source: 'online' });
    await require('../services/recalls').onAppointment(db, appt, 'created');
    res.status(201).json(deposit ? { ...appt, deposit: { amount: deposit.amount, invoiceNumber: deposit.invoiceNumber, payUrl: deposit.payUrl } } : appt);
  } catch (error) {
    console.error('[portal] book appointment:', error.message);
    if (sendDbError(res, error, 'Failed to book appointment')) return;
    res.status(500).json({ error: 'Failed to book appointment' });
  }
});

// ── Self-service account deletion (services/accountDeletion.js) ───────────────────────
// The patient confirms with the phrase and their portal password, their account password, or a
// fresh Google / Microsoft sign-in. The chart, appointments and bills stay with the practice.
router.get('/:patientId/account/deletion', async (req, res) => {
  try {
    res.json(await require('../services/accountDeletion').preview(req.app.locals.pool, req.params.patientId));
  } catch (e) {
    console.error('[portal] deletion preview:', e.message);
    res.status(500).json({ error: 'Failed to load the deletion summary' });
  }
});
router.post('/:patientId/account/delete', async (req, res) => {
  const AD = require('../services/accountDeletion');
  const base = req.app.locals.pool; // shared identity tables; the practice rows go through req.db / withTenant
  const pid = req.params.patientId;
  try {
    const { rows: [pt] } = await req.db.query('SELECT id, email, first_name, portal_password_hash FROM patients WHERE id::text = $1::text', [pid]);
    if (!pt) return res.status(404).json({ error: 'Patient not found' });
    const account = await AD.accountOf(base, pid);
    const email = (account && account.email) || pt.email;
    await AD.verify(base, req.body, {
      email, scope: 'portal', personId: pid,
      hashes: [pt.portal_password_hash, account && account.password_hash],
    });
    const blockers = await AD.blockersFor(base, pid);
    if (blockers.length) return res.status(409).json({ error: 'This account cannot be deleted yet.', blockers });
    const out = await AD.performDeletion(base, pid, {
      kind: 'patient', ip: req.ip, oldEmail: email, firstName: pt.first_name,
      extraPracticeIds: [req.tenant && req.tenant.practiceId],
    });
    clearPortalCookie(res);
    res.json(out);
  } catch (e) {
    if (e.statusCode) return res.status(e.statusCode).json(e.body || { error: e.message });
    console.error('[portal] account deletion:', e.message);
    res.status(500).json({ error: 'Failed to delete the account' });
  }
});

// The patient's own waitlist entries.
router.get('/:patientId/waitlist', async (req, res) => {
  try {
    const { rows } = await portalDb(req).query(
      `SELECT w.*, p.first_name AS provider_first_name, p.last_name AS provider_last_name,
              p.specialization AS provider_specialization
         FROM appointment_waitlist w LEFT JOIN providers p ON w.provider_id = p.id
        WHERE w.patient_id = $1 ORDER BY w.preferred_date ASC, w.created_at ASC`, [req.params.patientId]);
    res.json(rows.map(portalCamel));
  } catch (error) {
    console.error('[portal] waitlist:', error.message);
    res.status(500).json({ error: 'Failed to load waitlist' });
  }
});
router.post('/:patientId/waitlist', async (req, res) => {
  const { providerId, preferredDate, preferredTimeStart, preferredTimeEnd, appointmentType, reason } = req.body || {};
  if (!preferredDate) return res.status(400).json({ error: 'Preferred date is required' });
  try {
    const db = portalDb(req);
    const dup = await db.query(
      `SELECT 1 FROM appointment_waitlist WHERE patient_id = $1 AND provider_id IS NOT DISTINCT FROM $2
         AND preferred_date = $3 AND status = 'active'`, [req.params.patientId, providerId || null, preferredDate]);
    if (dup.rows.length) return res.status(400).json({ error: 'Already on waitlist', message: 'You are already on the waitlist for this date and provider' });
    const { rows } = await db.query(
      `INSERT INTO appointment_waitlist (patient_id, provider_id, preferred_date, preferred_time_start, preferred_time_end, appointment_type, reason)
       VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
      [req.params.patientId, providerId || null, preferredDate, preferredTimeStart || null, preferredTimeEnd || null, appointmentType || null, reason || null]);
    res.status(201).json({ success: true, message: 'Added to waitlist successfully. You will be notified when a slot becomes available.', waitlistEntry: portalCamel(rows[0]) });
  } catch (error) {
    console.error('[portal] add waitlist:', error.message);
    if (sendDbError(res, error, 'Failed to add to waitlist')) return;
    res.status(500).json({ error: 'Failed to add to waitlist' });
  }
});
router.delete('/:patientId/waitlist/:entryId', async (req, res) => {
  try {
    const { rows } = await portalDb(req).query(
      `UPDATE appointment_waitlist SET status = 'cancelled', updated_at = NOW()
        WHERE id = $1 AND patient_id = $2 RETURNING *`, [req.params.entryId, req.params.patientId]);
    if (!rows.length) return res.status(404).json({ error: 'Waitlist entry not found' });
    res.json({ success: true, message: 'Removed from waitlist', waitlistEntry: portalCamel(rows[0]) });
  } catch (error) {
    console.error('[portal] remove waitlist:', error.message);
    res.status(500).json({ error: 'Failed to remove from waitlist' });
  }
});

// The patient's own invoices (sent ones; drafts stay with the practice), and whether the practice
// takes card payments, so the portal can offer "Pay".
router.get('/:patientId/invoices', async (req, res) => {
  try {
    const { rows } = await portalDb(req).query(
      `SELECT id, invoice_number, status, issue_date, due_date, total_amount, amount_paid, balance_due
         FROM billing_invoices WHERE patient_id = $1 AND status NOT IN ('draft', 'cancelled', 'canceled', 'void')
        ORDER BY issue_date DESC NULLS LAST, created_at DESC LIMIT 100`, [req.params.patientId]);
    let cardPayments = false;
    let currency = null;
    try {
      const st = await require('../services/stripeConnect').status(req.app.locals.pool, req.tenant.practiceId);
      cardPayments = st.ready && st.platformConfigured;
      currency = await require('../services/planCatalog').practiceCurrency(req.app.locals.pool, req.tenant.practiceId);
    } catch (_) { /* no practice row: no card payments */ }
    res.json({ invoices: rows.map(portalCamel), cardPayments, currency });
  } catch (error) {
    if (error.code === '42P01') return res.json({ invoices: [], cardPayments: false });
    console.error('[portal] invoices:', error.message);
    res.status(500).json({ error: 'Failed to load invoices' });
  }
});
// Meal plans the practitioner has shared with the patient (active ones).
router.get('/:patientId/meal-plans', async (req, res) => {
  try {
    const MP = require('../services/mealPlans');
    const db = portalDb(req);
    const { rows } = await db.query("SELECT id FROM meal_plans WHERE patient_id = $1 AND shared_with_patient AND status = 'active' ORDER BY updated_at DESC", [req.params.patientId]);
    const out = [];
    for (const r of rows) { const full = await MP.loadPlan(db, r.id); out.push({ plan: full.plan, items: full.items, summary: full.summary }); }
    res.json(out);
  } catch (e) { console.error('[portal] meal plans:', e.message); res.status(500).json({ error: 'Failed to load meal plans' }); }
});
router.get('/:patientId/meal-plans/:planId/pdf', async (req, res) => {
  try {
    const db = portalDb(req);
    const { rows: [own] } = await db.query("SELECT id FROM meal_plans WHERE id::text = $1 AND patient_id = $2 AND shared_with_patient AND status = 'active'", [req.params.planId, req.params.patientId]);
    if (!own) return res.status(404).json({ error: 'Meal plan not found' });
    const full = await require('../services/mealPlans').loadPlan(db, own.id);
    const { rows: [patient] } = await db.query('SELECT first_name, last_name FROM patients WHERE id = $1', [req.params.patientId]);
    const { rows: [practice] } = await req.app.locals.pool.query('SELECT name FROM public.practices WHERE id::text = $1::text', [req.tenant.practiceId]);
    const pdf = await require('../services/mealPlanPdf').renderMealPlan(full, patient || {}, practice || {});
    res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': 'inline; filename="meal-plan.pdf"', 'Cache-Control': 'no-store' });
    res.send(pdf);
  } catch (e) { console.error('[portal] meal plan pdf:', e.message); res.status(500).json({ error: 'Failed to build the meal plan' }); }
});

// Which specialty features this patient's practice uses, so the portal shows only the tabs that apply
// (Classes, Meal plan, Food diary). Booleans only: never the practice's settings themselves.
router.get('/:patientId/features', async (req, res) => {
  try {
    const f = await require('../services/clinicalFeatures').practiceFeatures(req.app.locals.pool, req.tenant && req.tenant.practiceId);
    // part2: the patient has 42 CFR Part 2 records, so the app shows the Privacy (consents) screen.
    const part2 = await require('../services/part2').isProtected(portalDb(req), req.params.patientId).catch(() => false);
    res.json({ groupClasses: !!f.groupClasses, mealPlans: !!f.mealPlans, foodDiary: !!f.foodDiary, part2 });
  } catch (e) { console.error('[portal] features:', e.message); res.status(500).json({ error: 'Failed to load features' }); }
});

// Food diary (migration 119): the patient logs what they ate; their practitioner reviews it in the chart.
// Only where the practice's specialties switch it on (services/clinicalFeatures.js → foodDiary).
const foodDiaryOn = async (req, res, next) => {
  try {
    const f = await require('../services/clinicalFeatures').practiceFeatures(req.app.locals.pool, req.tenant && req.tenant.practiceId);
    if (f.foodDiary) return next();
    return res.status(403).json({ error: 'Your practice does not use the food diary.', code: 'feature_not_enabled' });
  } catch (e) { return next(e); }
};
const diaryFail = (res, e, what) => (e.statusCode ? res.status(e.statusCode).json({ error: e.message })
  : e.name === 'ImageRejected' || e instanceof require('../utils/imageSanitize').ImageRejected ? res.status(400).json({ error: e.message })
    : e.code === '42P01' ? res.status(503).json({ error: 'The food diary is not available yet.' })
      : (console.error(`[portal] food diary ${what}:`, e.message), res.status(500).json({ error: `Failed to ${what}` })));
router.get('/:patientId/food-diary', foodDiaryOn, async (req, res) => {
  try { res.json(await require('../services/foodDiary').list(portalDb(req), req.params.patientId, req.query, { forPatient: true })); } catch (e) { diaryFail(res, e, 'load the diary'); }
});
router.get('/:patientId/food-diary/foods', foodDiaryOn, async (req, res) => {
  try {
    const rows = await require('../services/mealPlans').searchFoods(portalDb(req), { q: req.query.q, limit: 20 });
    res.json(rows.map((f) => ({ source: f.source, id: f.id, name: f.brand ? `${f.name} (${f.brand})` : f.name, category: f.category, kcal: f.kcal, default_serving_g: f.default_serving_g, serving_label: f.serving_label })));
  } catch (e) { diaryFail(res, e, 'search foods'); }
});
// Scan a packaged food's barcode (EAN/UPC) in the app: the matching USDA FoodData Central product,
// copied into the practice's foods once, as a food the diary can log (services/fdcLookup.js).
router.get('/:patientId/food-diary/barcode/:code', foodDiaryOn, async (req, res) => {
  try {
    const { food } = await require('../services/fdcLookup').lookupBarcode(portalDb(req), req.params.code, null);
    res.json({ source: 'practice', id: food.id, name: food.brand ? `${food.name} (${food.brand})` : food.name, category: food.category,
      kcal: food.kcal, default_serving_g: food.default_serving_g, serving_label: food.serving_label });
  } catch (e) { diaryFail(res, e, 'look up the barcode'); }
});
router.post('/:patientId/food-diary', foodDiaryOn, async (req, res) => {
  try {
    const b = req.body || {};
    res.status(201).json(await require('../services/foodDiary').addEntry(portalDb(req), req.params.patientId, {
      entry_date: b.entry_date, meal: b.meal, entry_time: b.entry_time, food_source: b.food_source, food_id: b.food_id,
      quantity_g: b.quantity_g, servings: b.servings, name: b.name, notes: b.notes, hunger_before: b.hunger_before, photoBase64: b.photoBase64,
    }, { loggedBy: 'patient' }));
  } catch (e) { diaryFail(res, e, 'save the entry'); }
});
router.delete('/:patientId/food-diary/:entryId', foodDiaryOn, async (req, res) => {
  try { await require('../services/foodDiary').removeEntry(portalDb(req), req.params.patientId, req.params.entryId, { patientOnly: true }); res.json({ success: true }); } catch (e) { diaryFail(res, e, 'remove the entry'); }
});
router.get('/:patientId/food-diary/:entryId/photo', foodDiaryOn, async (req, res) => {
  try {
    const p = await require('../services/foodDiary').photo(portalDb(req), req.params.patientId, req.params.entryId);
    res.set({ 'Content-Type': p.mime, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Disposition': 'inline' });
    res.send(p.bytes);
  } catch (e) { diaryFail(res, e, 'load the photo'); }
});

// Memberships: the patient's own, and plans they can join online (paid by card on the practice's Stripe).
router.get('/:patientId/memberships', async (req, res) => {
  try {
    const M = require('../services/memberships');
    const db = portalDb(req);
    const mine = await M.forPatient(db, req.params.patientId);
    let cardPayments = false;
    try { cardPayments = (await require('../services/stripeConnect').status(req.app.locals.pool, req.tenant.practiceId)).ready; } catch (_) { /* none */ }
    const { rows: plans } = cardPayments
      ? await db.query(`SELECT id, name, description, price, billing_interval, included_sessions, discount_percent, signup_fee, min_term_periods FROM (${require('../services/memberships').PLAN_SQL}) x WHERE x.available AND x.available_online ORDER BY price`)
      : { rows: [] };
    const currency = await require('../services/planCatalog').practiceCurrency(req.app.locals.pool, req.tenant.practiceId);
    res.json({
      memberships: mine.map((m) => ({ id: m.id, plan: m.plan_name, status: m.status, price: m.price, billingInterval: m.billing_interval, billingMethod: m.billing_method,
        sessionsLeft: m.sessions_left, includedSessions: m.included_sessions, discountPercent: m.discount_percent, periodEnd: m.current_period_end,
        cancelAtPeriodEnd: m.cancel_at_period_end, startDate: m.start_date })),
      plans, cardPayments, currency,
    });
  } catch (e) { console.error('[portal] memberships:', e.message); res.status(500).json({ error: 'Failed to load memberships' }); }
});
router.post('/:patientId/memberships/join', async (req, res) => {
  try {
    const db = portalDb(req);
    const { rows: [plan] } = await db.query(`SELECT id FROM (${require('../services/memberships').PLAN_SQL}) x WHERE x.id::text = $1 AND x.available AND x.available_online`, [req.body && req.body.plan_id]);
    if (!plan) return res.status(404).json({ error: 'Membership plan not found' });
    const appUrl = (process.env.FRONTEND_URL || 'http://localhost:3000').split(',')[0].trim().replace(/\/$/, '');
    const out = await require('../services/memberships').enroll(req.app.locals.pool, req.tenant.schemaName, req.tenant.practiceId, {
      patientId: req.params.patientId, planId: plan.id, billingMethod: 'card',
      successUrl: `${appUrl}/pay/done?status=paid&kind=membership&from=portal`, cancelUrl: `${appUrl}/pay/done?status=cancelled&kind=membership&from=portal`,
    });
    res.status(201).json({ checkoutUrl: out.checkoutUrl });
  } catch (e) {
    if (e.statusCode) return res.status(e.statusCode).json({ error: e.message });
    console.error('[portal] join membership:', e.message); res.status(500).json({ error: 'Failed to start the membership' });
  }
});
router.post('/:patientId/memberships/:membershipId/cancel', async (req, res) => {
  try {
    const db = portalDb(req);
    const { rows: [own] } = await db.query('SELECT id FROM patient_memberships WHERE id::text = $1 AND patient_id = $2', [req.params.membershipId, req.params.patientId]);
    if (!own) return res.status(404).json({ error: 'Membership not found' });
    const m = await require('../services/memberships').cancel(req.app.locals.pool, req.tenant.schemaName, req.tenant.practiceId, own.id, { byPatient: true });
    res.json({ status: m.status, cancelAtPeriodEnd: m.cancel_at_period_end, periodEnd: m.current_period_end });
  } catch (e) {
    if (e.statusCode) return res.status(e.statusCode).json({ error: e.message, ...(e.until ? { until: e.until } : {}) });
    console.error('[portal] cancel membership:', e.message); res.status(500).json({ error: 'Failed to cancel the membership' });
  }
});

// Group sessions the practice offers online, and the patient's own places in them.
router.get('/:patientId/group-sessions', async (req, res) => {
  try {
    const G = require('../services/groupSessions');
    const rows = await G.listSessions(portalDb(req), { onlineOnly: true, patientId: req.params.patientId, from: new Date().toISOString() });
    res.json(rows.map((s) => ({ id: s.id, title: s.title, appointmentType: s.appointment_type, providerName: s.provider_name, startTime: s.start_time, endTime: s.end_time,
      capacity: s.capacity, spotsLeft: s.spots_left, allowWaitlist: s.allow_waitlist, myStatus: s.my_status, myWaitlistPosition: s.my_waitlist_position })));
  } catch (e) { console.error('[portal] group sessions:', e.message); res.status(500).json({ error: 'Failed to load group sessions' }); }
});
router.post('/:patientId/group-sessions/:sessionId/join', async (req, res) => {
  try {
    const db = portalDb(req);
    const { rows: [s] } = await db.query("SELECT id FROM group_sessions WHERE id::text = $1 AND bookable_online AND status = 'scheduled'", [req.params.sessionId]);
    if (!s) return res.status(404).json({ error: 'Session not found' });
    const out = await require('../services/groupSessions').addAttendee(req.app.locals.pool, req.tenant.schemaName, s.id, req.params.patientId, { via: 'portal' });
    if (out.appointment) require('../services/notificationService').dispatch(db, 'appointment.created', { appointment: out.appointment }).catch(() => {});
    res.status(201).json({ status: out.attendee.status, waitlistPosition: out.attendee.waitlist_position });
  } catch (e) {
    if (e.statusCode) return res.status(e.statusCode).json({ error: e.message });
    console.error('[portal] join group session:', e.message); res.status(500).json({ error: 'Failed to book the session' });
  }
});
router.post('/:patientId/group-sessions/:sessionId/leave', async (req, res) => {
  try {
    const db = portalDb(req);
    const { rows: [s] } = await db.query('SELECT id FROM group_sessions WHERE id::text = $1 AND bookable_online', [req.params.sessionId]);
    if (!s) return res.status(404).json({ error: 'Session not found' });
    const out = await require('../services/groupSessions').cancelAttendee(req.app.locals.pool, req.tenant.schemaName, s.id, req.params.patientId, { reason: 'Cancelled by the patient' });
    for (const p of out.promoted) require('../services/notificationService').dispatch(db, 'appointment.created', { appointment: p.appointment }).catch(() => {});
    res.json({ success: true });
  } catch (e) {
    if (e.statusCode) return res.status(e.statusCode).json({ error: e.message });
    console.error('[portal] leave group session:', e.message); res.status(500).json({ error: 'Failed to cancel the place' });
  }
});

// The patient's own superbill (for their insurer) and statement, as PDFs.
router.get('/:patientId/invoices/:invoiceId/superbill', async (req, res) => {
  try {
    const db = portalDb(req);
    const { rows: [own] } = await db.query('SELECT id FROM billing_invoices WHERE id::text = $1 AND patient_id = $2', [req.params.invoiceId, req.params.patientId]);
    if (!own) return res.status(404).json({ error: 'Invoice not found' });
    const D = require('../services/billingDocuments');
    const data = await D.superbillData(req.app.locals.pool, db, req.tenant.practiceId, own.id);
    const pdf = await D.renderSuperbill(data);
    res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="superbill-${data.invoice.invoice_number}.pdf"`, 'Cache-Control': 'no-store' });
    res.send(pdf);
  } catch (e) {
    if (e.statusCode) return res.status(e.statusCode).json({ error: e.message });
    console.error('[portal] superbill:', e.message);
    res.status(500).json({ error: 'Failed to build the superbill' });
  }
});
// The patient's own invoice as a plain PDF (no insurer codes; see the superbill for those).
router.get('/:patientId/invoices/:invoiceId/pdf', async (req, res) => {
  try {
    const db = portalDb(req);
    const { rows: [own] } = await db.query('SELECT id FROM billing_invoices WHERE id::text = $1 AND patient_id = $2', [req.params.invoiceId, req.params.patientId]);
    if (!own) return res.status(404).json({ error: 'Invoice not found' });
    const D = require('../services/billingDocuments');
    const data = await D.invoiceData(req.app.locals.pool, db, req.tenant.practiceId, own.id);
    const pdf = await D.renderInvoice(data);
    res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="invoice-${data.invoice.invoice_number}.pdf"`, 'Cache-Control': 'no-store' });
    res.send(pdf);
  } catch (e) {
    if (e.statusCode) return res.status(e.statusCode).json({ error: e.message.replace('A superbill is made from', 'An invoice PDF is made from') });
    console.error('[portal] invoice pdf:', e.message);
    res.status(500).json({ error: 'Failed to build the invoice' });
  }
});
router.get('/:patientId/statement', async (req, res) => {
  try {
    const D = require('../services/billingDocuments');
    const data = await D.statementData(req.app.locals.pool, portalDb(req), req.tenant.practiceId, req.params.patientId, { from: req.query.from, to: req.query.to });
    const pdf = await D.renderStatement(data);
    res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="statement-${data.to}.pdf"`, 'Cache-Control': 'no-store' });
    res.send(pdf);
  } catch (e) {
    if (e.statusCode) return res.status(e.statusCode).json({ error: e.message });
    console.error('[portal] statement:', e.message);
    res.status(500).json({ error: 'Failed to build the statement' });
  }
});
router.post('/:patientId/invoices/:invoiceId/pay', async (req, res) => {
  const { fail, appUrl } = require('./cardPayments');
  try {
    const db = portalDb(req);
    const { rows: [own] } = await db.query('SELECT id FROM billing_invoices WHERE id = $1 AND patient_id = $2', [req.params.invoiceId, req.params.patientId]);
    if (!own) return res.status(404).json({ error: 'Invoice not found' });
    const back = `${appUrl()}/pay/done`;
    const out = await require('../services/stripeConnect').createPayLink(req.app.locals.pool, db, req.tenant.practiceId, own.id,
      { successUrl: `${back}?status=paid&from=portal`, cancelUrl: `${back}?status=cancelled&from=portal` });
    res.json({ url: out.url, amount: out.amount, currency: out.currency });
  } catch (e) { fail(res, e, 'start the payment'); }
});

// Saved cards (migration 134). Cards stay at Stripe, on the practice's own account.
router.get('/:patientId/cards', async (req, res) => {
  const { fail } = require('./cardPayments');
  try { res.json(await require('../services/stripeConnect').listCards(req.app.locals.pool, portalDb(req), req.tenant.practiceId, req.params.patientId)); }
  catch (e) { fail(res, e, 'load your saved cards'); }
});
router.post('/:patientId/cards/setup', async (req, res) => {
  const { fail, appUrl } = require('./cardPayments');
  try {
    const back = `${appUrl()}/pay/done`;
    const out = await require('../services/stripeConnect').startCardSetup(req.app.locals.pool, portalDb(req), req.tenant.practiceId, req.params.patientId,
      { successUrl: `${back}?status=card_saved&from=portal`, cancelUrl: `${back}?status=cancelled&from=portal` });
    res.json({ url: out.url });
  } catch (e) { fail(res, e, 'add a card'); }
});
router.delete('/:patientId/cards/:paymentMethodId', async (req, res) => {
  const { fail } = require('./cardPayments');
  try { res.json(await require('../services/stripeConnect').removeCard(req.app.locals.pool, portalDb(req), req.tenant.practiceId, req.params.patientId, req.params.paymentMethodId)); }
  catch (e) { fail(res, e, 'remove the card'); }
});
// Autopay with a saved card (services/autopay.js): opt-in, consent stored, one card.
router.put('/:patientId/autopay', async (req, res) => {
  const { fail } = require('./cardPayments');
  try {
    const b = req.body || {};
    res.json(await require('../services/autopay').enableAutopay(req.app.locals.pool, portalDb(req), req.tenant.practiceId, req.params.patientId,
      { paymentMethodId: b.paymentMethodId, consent: b.consent === true }));
  } catch (e) { fail(res, e, 'turn on automatic payment'); }
});
router.delete('/:patientId/autopay', async (req, res) => {
  const { fail } = require('./cardPayments');
  try { res.json(await require('../services/autopay').disableAutopay(portalDb(req), req.params.patientId)); }
  catch (e) { fail(res, e, 'turn off automatic payment'); }
});
router.post('/:patientId/invoices/:invoiceId/pay-saved', async (req, res) => {
  const { fail } = require('./cardPayments');
  try {
    const db = portalDb(req);
    const { rows: [own] } = await db.query('SELECT id FROM billing_invoices WHERE id = $1 AND patient_id = $2', [req.params.invoiceId, req.params.patientId]);
    if (!own) return res.status(404).json({ error: 'Invoice not found' });
    const out = await require('../services/stripeConnect').payWithSavedCard(req.app.locals.pool, db, req.tenant.practiceId, req.params.patientId,
      own.id, (req.body || {}).paymentMethodId);
    res.json(out);
  } catch (e) { fail(res, e, 'take the payment'); }
});

// 42 CFR Part 2: the patient's own consents and the list of disclosures (accounting, 42 CFR 2.24),
// and revoking a consent (2.31(a)(6)). Only shown when the practice marked the patient as Part 2.
router.get('/:patientId/part2', async (req, res) => {
  const P2 = require('../services/part2');
  try {
    const db = portalDb(req);
    if (!(await P2.isProtected(db, req.params.patientId))) return res.json({ protected: false, consents: [], disclosures: [] });
    const { rows: disclosures } = await db.query(
      `SELECT id, basis, purpose, recipient, description, disclosed_at FROM part2_disclosures WHERE patient_id::text = $1::text ORDER BY disclosed_at DESC LIMIT 200`,
      [req.params.patientId]);
    const consents = (await P2.consents(db, req.params.patientId)).map((c) => ({
      id: c.id, consentType: c.consent_type, recipient: c.recipient, purpose: c.purpose, informationScope: c.information_scope,
      expiresOn: c.expires_on, expiryEvent: c.expiry_event, signedAt: c.signed_at, revokedAt: c.revoked_at, active: c.active }));
    res.json({ protected: true, consents, disclosures });
  } catch (e) {
    if (e.code === '42P01') return res.json({ protected: false, consents: [], disclosures: [] });
    console.error('[portal] part2:', e.message); res.status(500).json({ error: 'Failed to load your consents' });
  }
});
// The patient signs a Part 2 consent themselves (42 CFR 2.31): the same required elements as a
// consent staff record, signed by typing their full name and agreeing. Electronic signatures are
// valid under 2.31(a)(8). signature_method 'portal'; the audit trail keeps the time and address.
router.post('/:patientId/part2/consents', async (req, res) => {
  const P2 = require('../services/part2');
  const b = req.body || {};
  const type = b.consent_type === 'specific' ? 'specific' : 'tpo';
  const recipient = String(b.recipient || (type === 'tpo' ? 'My treating providers, health plans and their business associates' : '')).trim().slice(0, 500);
  const purpose = String(b.purpose || (type === 'tpo' ? 'Treatment, payment and health care operations' : '')).trim().slice(0, 500);
  const scope = String(b.information_scope || '').trim().slice(0, 1000);
  const signer = String(b.signed_by_name || '').trim().replace(/\s+/g, ' ').slice(0, 200);
  const missing = [];
  if (!recipient) missing.push('who may receive your records');
  if (!purpose) missing.push('the purpose');
  if (!scope) missing.push('what information may be shared');
  if (!b.expires_on && !String(b.expiry_event || '').trim()) missing.push('when the consent ends (a date or an event)');
  if (b.agree !== true) missing.push('your agreement');
  if (missing.length) return res.status(400).json({ error: `Please add ${missing.join(', ')}.` });
  if (b.expires_on && (!/^\d{4}-\d{2}-\d{2}$/.test(String(b.expires_on)) || String(b.expires_on) < new Date().toISOString().slice(0, 10))) {
    return res.status(400).json({ error: 'The end date must be today or later (YYYY-MM-DD).' });
  }
  try {
    const db = portalDb(req);
    const { rows: [pt] } = await db.query('SELECT first_name, last_name FROM patients WHERE id::text = $1::text', [req.params.patientId]);
    if (!pt) return res.status(404).json({ error: 'Patient not found' });
    const norm = (x) => String(x || '').toLowerCase().replace(/[^a-z\u00c0-\u024f]+/g, '');
    if (!signer || norm(signer) !== norm(`${pt.first_name} ${pt.last_name}`)) {
      return res.status(400).json({ error: 'Type your full name exactly as it appears on your record to sign.' });
    }
    if (!(await P2.isProtected(db, req.params.patientId))) return res.status(409).json({ error: 'Your practice has no records that need this consent.' });
    const { rows: [c] } = await db.query(
      `INSERT INTO part2_consents (patient_id, consent_type, recipient, purpose, information_scope, expires_on, expiry_event,
                                   signed_by_name, signed_at, signature_method, recorded_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, now(), 'portal', NULL) RETURNING *`,
      [req.params.patientId, type, recipient, purpose, scope, b.expires_on || null, String(b.expiry_event || '').trim().slice(0, 200) || null, signer]);
    await db.query(
      `INSERT INTO audit_logs (user_id, user_role, ip_address, user_agent, action_type, resource_type, resource_name, resource_id,
                               action_description, module, patient_id, status, metadata)
       VALUES ($1, 'patient', $2, $3, 'create', 'part2_consent', '42 CFR Part 2', $4, $5, 'Part 2', $6, 'success', '{}'::jsonb)`,
      [req.params.patientId, req.ip, req.get('user-agent') || null, String(c.id), `Patient signed a Part 2 consent (${type}) in the portal for ${recipient}`, req.params.patientId])
      .catch((e) => console.error('[portal] part2 audit:', e.message));
    res.status(201).json({ id: c.id, consentType: c.consent_type, recipient: c.recipient, purpose: c.purpose, informationScope: c.information_scope,
      expiresOn: c.expires_on, expiryEvent: c.expiry_event, signedAt: c.signed_at, revokedAt: null, active: P2.isActive(c) });
  } catch (e) { console.error('[portal] part2 sign:', e.message); res.status(500).json({ error: 'Failed to save the consent' }); }
});
router.post('/:patientId/part2/consents/:consentId/revoke', async (req, res) => {
  try {
    const db = portalDb(req);
    const { rows: [c] } = await db.query(
      `UPDATE part2_consents SET revoked_at = now(), revoked_by = NULL, revocation_note = 'Revoked by the patient in the portal'
        WHERE id::text = $1::text AND patient_id::text = $2::text AND revoked_at IS NULL RETURNING id, revoked_at`,
      [req.params.consentId, req.params.patientId]);
    if (!c) return res.status(404).json({ error: 'Consent not found or already revoked' });
    res.json({ id: c.id, revokedAt: c.revoked_at, active: false });
  } catch (e) { console.error('[portal] part2 revoke:', e.message); res.status(500).json({ error: 'Failed to revoke the consent' }); }
});

// The patient's in-app notifications (the staff /api/notifications needs a staff session).
router.get('/:patientId/notifications', async (req, res) => {
  try {
    const { rows } = await portalDb(req).query(
      'SELECT id, type, message, read, created_at FROM notifications WHERE user_id::text = $1::text ORDER BY created_at DESC LIMIT 50', [req.params.patientId]);
    res.json(rows);
  } catch (error) {
    if (error.code === '42P01') return res.json([]);
    console.error('[portal] notifications:', error.message);
    res.status(500).json({ error: 'Failed to load notifications' });
  }
});
router.put('/:patientId/notifications/:notificationId/read', async (req, res) => {
  try {
    const { rows: [n] } = await portalDb(req).query(
      'UPDATE notifications SET read = true WHERE id::text = $1::text AND user_id::text = $2::text RETURNING id, type, message, read, created_at',
      [req.params.notificationId, req.params.patientId]);
    if (!n) return res.status(404).json({ error: 'Notification not found' });
    res.json(n);
  } catch (error) {
    console.error('[portal] notification read:', error.message);
    res.status(500).json({ error: 'Failed to update the notification' });
  }
});

// Notification channel preferences (email / sms / whatsapp).
router.get('/:patientId/notification-preferences', async (req, res) => {
  try {
    const { rows } = await portalDb(req).query(
      'SELECT * FROM notification_preferences WHERE patient_id = $1', [req.params.patientId]);
    res.json(rows);
  } catch (error) {
    console.error('[portal] notification prefs:', error.message);
    res.status(500).json({ error: 'Failed to load notification preferences' });
  }
});
router.put('/:patientId/notification-preferences', async (req, res) => {
  const { channel_type, is_enabled, contact_info } = req.body || {};
  if (!['email', 'sms', 'whatsapp'].includes(channel_type)) return res.status(400).json({ error: 'channel_type must be email, sms or whatsapp' });
  try {
    const db = portalDb(req);
    if (channel_type === 'whatsapp' && is_enabled && !(await require('../services/whatsappPolicy').whatsappAllowed(db))) {
      return res.status(403).json({ error: 'WhatsApp is not available for practices in the United States.', code: 'whatsapp_us' });
    }
    const upd = await db.query(
      `UPDATE notification_preferences SET is_enabled = $1, contact_info = $2, updated_at = CURRENT_TIMESTAMP
        WHERE patient_id = $3 AND channel_type = $4 RETURNING *`,
      [Boolean(is_enabled), contact_info || null, req.params.patientId, channel_type]);
    const row = upd.rows[0] || (await db.query(
      `INSERT INTO notification_preferences (patient_id, channel_type, is_enabled, contact_info)
       VALUES ($1,$2,$3,$4) RETURNING *`, [req.params.patientId, channel_type, Boolean(is_enabled), contact_info || null])).rows[0];
    // Switching SMS back on after a STOP: the patient opted in again here (the carrier also needs START).
    if (channel_type === 'sms' && is_enabled) {
      await db.query(`UPDATE notification_preferences SET opted_out_at = NULL WHERE patient_id = $1 AND channel_type = 'sms'`, [req.params.patientId]).catch(() => {});
    }
    res.json(row);
  } catch (error) {
    console.error('[portal] save notification pref:', error.message);
    if (sendDbError(res, error, 'Failed to save notification preference')) return;
    res.status(500).json({ error: 'Failed to save notification preference' });
  }
});

// Fill in a form the practice asked for. Only the patient's own, and only while it is
// still waiting for them.
// One requested form WITH its questions: the practice's own template (by id, else by the
// slug the request recorded, else by name), so a form the practice designed can be filled
// in — the web portal used to look forms up in a list built into the web app.
async function templateForSubmission(db, sub) {
  const slug = sub.metadata && sub.metadata.template_slug;
  const q = sub.template_id
    ? ['SELECT id, name, fields, require_signature FROM form_templates WHERE id = $1', [sub.template_id]]
    : slug ? ['SELECT id, name, fields, require_signature FROM form_templates WHERE slug = $1', [slug]]
      : ['SELECT id, name, fields, require_signature FROM form_templates WHERE name = $1 AND COALESCE(is_active, true) ORDER BY version_number DESC NULLS LAST LIMIT 1', [sub.template_name]];
  const { rows: [t] } = await db.query(q[0], q[1]);
  return t || null;
}

router.get('/:patientId/form-requests/:submissionId', async (req, res) => {
  try {
    const db = portalDb(req);
    const { rows: [sub] } = await db.query(
      `SELECT id, template_id, template_name, status, form_data, metadata, document_attachment_id, document_name, document_action,
              created_at, submitted_at FROM form_submissions WHERE id::text = $1 AND patient_id = $2`,
      [req.params.submissionId, req.params.patientId]);
    if (!sub) return res.status(404).json({ error: 'Form not found' });
    const t = await templateForSubmission(db, sub);
    res.json({
      submission: { ...sub, metadata: undefined },
      fields: (t && Array.isArray(t.fields)) ? t.fields : [],
      templateName: (t && t.name) || sub.template_name,
      editable: !['submitted', 'reviewed', 'approved', 'completed'].includes(sub.status) && !sub.document_attachment_id,
    });
  } catch (error) {
    console.error('[portal] form request:', error.message);
    res.status(500).json({ error: 'Failed to load the form' });
  }
});

router.put('/:patientId/form-requests/:submissionId', async (req, res) => {
  const { form_data } = req.body || {};
  if (!form_data || typeof form_data !== 'object') return res.status(400).json({ error: 'form_data is required' });
  try {
    // Check the answers against the practice's template (required, types, choices,
    // conditions) — the same rules every client applies; the server has the final word.
    let toSave = form_data;
    {
      const db = portalDb(req);
      const { rows: [sub] } = await db.query(
        'SELECT id, template_id, template_name, metadata FROM form_submissions WHERE id::text = $1 AND patient_id = $2',
        [req.params.submissionId, req.params.patientId]);
      if (!sub) return res.status(404).json({ error: 'This form is not waiting for you.' });
      const t = await templateForSubmission(db, sub);
      if (t && Array.isArray(t.fields) && t.fields.length) {
        const v = validateFormData(t.fields, form_data, 'patient');
        if (!v.ok) return res.status(400).json({ error: 'Some answers need attention.', fieldErrors: v.errors });
        toSave = v.cleaned;
      }
    }
    const { rows } = await portalDb(req).query(
      `UPDATE form_submissions
          SET form_data = $1, status = 'submitted', submitted_at = NOW(), submitted_by_role = 'patient', updated_at = NOW()
        WHERE id = $2 AND patient_id = $3 AND status NOT IN ('submitted','reviewed','approved','completed')
        RETURNING id, status, submitted_at`,
      [JSON.stringify(toSave), req.params.submissionId, req.params.patientId]);
    if (!rows.length) return res.status(404).json({ error: 'This form is not waiting for you.' });
    res.json(rows[0]);
  } catch (error) {
    console.error('[portal] submit form:', error.message);
    if (sendDbError(res, error, 'Failed to submit form')) return;
    res.status(500).json({ error: 'Failed to submit form' });
  }
});

// Change the portal password. Other sessions of this patient are signed out.
router.post('/:patientId/change-password', async (req, res) => {
  const { currentPassword, newPassword } = req.body || {};
  try {
    const db = portalDb(req);
    const { rows } = await db.query('SELECT portal_password_hash FROM patients WHERE id = $1', [req.params.patientId]);
    const hash = rows[0] && rows[0].portal_password_hash;
    if (!hash || !currentPassword || !(await bcrypt.compare(String(currentPassword), hash))) {
      return res.status(400).json({ error: 'Your current password is not correct.' });
    }
    const pw = await checkNewPassword(newPassword);
    if (!pw.valid) return res.status(400).json({ error: pw.message });
    await db.query('UPDATE patients SET portal_password_hash = $1, updated_at = NOW() WHERE id = $2',
      [await bcrypt.hash(String(newPassword), BCRYPT_COST), req.params.patientId]);
    // The token this request authenticated with (header wins, as in router.param), so the
    // session in use is the one kept.
    const current = ((req.headers.authorization || '').startsWith('Bearer ') ? req.headers.authorization.slice(7) : null) || getPortalCookie(req);
    await db.query('DELETE FROM patient_portal_sessions WHERE patient_id = $1 AND session_token <> $2',
      [req.params.patientId, current ? hashToken(current) : '']);
    res.json({ success: true });
  } catch (error) {
    console.error('[portal] change password:', error.message);
    res.status(500).json({ error: 'Failed to change password' });
  }
});

module.exports = router;
