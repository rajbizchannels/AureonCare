// Sign-in provider tokens are sealed at rest (utils/secretBox).
const { seal } = require('../utils/secretBox');
const express = require('express');
const router = express.Router();
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const lockout = require('../services/loginLockout');
const { signToken, authenticate } = require('../middleware/auth');
const { validateSocialToken } = require('../utils/socialTokenValidator');
const { sendEmail } = require('../services/notificationService');
const { renderPasswordResetEmail } = require('../services/emailTemplates');
const { shorten } = require('../services/shortLinks');
const { BCRYPT_COST, checkNewPassword } = require('../utils/passwordPolicy');
const { issueAuthCookies, clearAuthCookies, issuePortalCookies, getPortalCookie } = require('../utils/authCookies');
const { tenantForSession, forgetSession } = require('../services/portalRouting');
const { withTenant } = require('../db/tenantClient');
const { issuePortalSession, revokePortalSessions } = require('../services/portalSession');
const { exchangeAuthCode } = require('../utils/oauthExchange');
const { findUsableInvite, claimInvite, adoptUnboundAccount, addMembershipFromInvite } = require('./invites');
const { resolveDomainClaim } = require('../services/domainJoin');
const { sendDbError } = require('../utils/dbErrors');
const {
  beginEnrolment, verifyTotp, verifySecondFactor, generateBackupCodes,
} = require('../services/userMfa');
const mfaSetupTicket = require('../services/mfaSetupTicket');

/**
 * Does this account's practice mandate a second factor?
 *
 * A user with no practice cannot be subject to a practice policy, so they are not held to
 * one — the alternative would lock unbound accounts out of the very screens that let them
 * fix their binding.
 */
async function mfaRequiredFor(pool, user) {
  if (!user.practice_id) return false;
  const { rows } = await pool.query(
    'SELECT require_mfa FROM public.practices WHERE id = $1', [user.practice_id]
  );
  return Boolean(rows[0] && rows[0].require_mfa);
}


// ── Phase 1: practices this person belongs to ───────────────────────────────────────
/**
 * Start a sign-in in a STAFF membership when the account's default is a patient one (or
 * none). Mutates `user` (practice_id, role) for the token and moves the default there.
 * Returns false when the person has no active staff membership anywhere.
 */
async function preferStaffMembership(pool, user) {
  if (user.role !== 'patient' && user.practice_id) return true;
  try {
    const { rows: [m] } = await pool.query(
      `SELECT practice_id, role FROM public.memberships
        WHERE user_id = $1 AND status = 'active' AND role <> 'patient'
        ORDER BY last_used_at DESC NULLS LAST, created_at ASC LIMIT 1`, [user.id]);
    if (!m) return user.role !== 'patient';
    user.practice_id = m.practice_id; user.role = m.role;
    await pool.query('UPDATE users SET practice_id = $2, role = $3 WHERE id = $1', [user.id, m.practice_id, m.role]);
    return true;
  } catch (e) {
    if (e.code === '42P01') return user.role !== 'patient';   // before migration 093
    throw e;
  }
}


/**
 * A patient account signed in on the staff page with Google or Microsoft. The identity is
 * already proven and the one-time code is spent, so it cannot be "retried" against the
 * portal the way a password can: sign them in to their portal here. Returns the response.
 */
async function answerPatientAccount(req, res, pool, user, verifiedEmail = null) {
  const meta = { ip: req.ip, userAgent: req.get('user-agent') };
  let session = await issuePortalSession(pool, { ...user, role: 'patient' }, meta);

  // Not on the portal yet, but the practice has INVITED this person, to the very address the
  // provider has just verified: signing in with that account is accepting the invitation
  // (the same thing "Continue with Google/Microsoft" on the invitation page does). Without
  // this, a patient who went to the main sign-in page instead of the invitation link was
  // told portal access was off, although their practice had just asked them to join.
  let chartFound = null;
  if (!session && verifiedEmail) {
    try {
      const { resolveTenantForUser } = require('../services/tenantCatalog');
      const { registerIdentity } = require('../services/portalRouting');
      const tenant = await resolveTenantForUser(pool, user.id);
      if (tenant && tenant.tenantId && tenant.schemaName && tenant.schemaName !== 'public') {
        const used = await withTenant(pool, tenant.schemaName, async (c) => {
          const { rows: [chart] } = await c.query('SELECT id FROM patients WHERE id = $1', [user.id]);
          chartFound = Boolean(chart);
          if (!chart) return [];
          const { rows } = await c.query(
            `UPDATE portal_invites SET used_at = now()
              WHERE patient_id = $1 AND used_at IS NULL AND revoked_at IS NULL AND expires_at > now()
                AND LOWER(email) = LOWER($2)
              RETURNING token_hash`, [user.id, verifiedEmail]);
          if (rows.length) await c.query('UPDATE patients SET portal_enabled = true WHERE id = $1', [user.id]);
          return rows;
        });
        if (used.length) {
          for (const r of used) {
            await pool.query('SELECT control.forget_portal_invite($1)', [r.token_hash])
              .catch((e) => console.warn('[auth] could not drop invite route:', e.message));
          }
          await registerIdentity(pool, verifiedEmail, tenant.tenantId);
          console.log(`[auth] portal invitation accepted by ${req.body && req.body.provider ? req.body.provider : 'social'} sign-in for patient ${user.id}`);
          session = await issuePortalSession(pool, { ...user, role: 'patient' }, meta);
        }
      } else {
        chartFound = false;
      }
    } catch (e) {
      console.warn('[auth] invitation check during social sign-in failed:', e.message);
    }
  }

  if (!session) {
    return res.status(403).json({
      error: chartFound === false
        ? 'We could not find your patient record at a practice. Ask your practice to invite you to the patient portal, then use the link in their email.'
        : 'Your practice has not switched on patient portal access for you yet. Please contact the practice, or use the invitation link they emailed you.',
      patientAccount: true,
    });
  }
  const csrfToken = issuePortalCookies(res, session.sessionToken, { expiresAt: session.expiresAt });
  await lockout.clear(pool, 'portal', user.email);
  return res.json({
    message: 'Signed in to your patient portal',
    portal: true,
    patient: { id: user.id, first_name: user.first_name, last_name: user.last_name, email: user.email, role: 'patient' },
    sessionToken: session.sessionToken,
    csrfToken,
    expiresAt: session.expiresAt,
  });
}

/**
 * Phase 1: when the default practice requires 2FA and the account has none, start the
 * sign-in in another active staff membership whose practice does not require it. Mutates
 * `user` and the account's default. Returns false when there is no such practice.
 */
async function startInPracticeWithoutMfaRule(pool, user) {
  try {
    const { rows: [m] } = await pool.query(
      `SELECT m.practice_id, m.role FROM public.memberships m
         JOIN public.practices p ON p.id = m.practice_id
         JOIN control.tenants t ON t.practice_id = m.practice_id AND t.status = 'active'
        WHERE m.user_id = $1 AND m.status = 'active' AND m.role <> 'patient' AND NOT COALESCE(p.require_mfa, false)
        ORDER BY m.last_used_at DESC NULLS LAST, m.created_at ASC LIMIT 1`, [user.id]);
    if (!m) return false;
    user.practice_id = m.practice_id; user.role = m.role;
    await pool.query('UPDATE users SET practice_id = $2, role = $3 WHERE id = $1', [user.id, m.practice_id, m.role]);
    return true;
  } catch (e) {
    if (e.code === '42P01') return false;
    throw e;
  }
}

// SEC-17: a fixed dummy bcrypt hash (of a random string) used to run a real compare
// when an account is missing or has no password, so the response time does not reveal
// whether the email exists. Cost factor matches the policy so timing lines up.
const DUMMY_PASSWORD_HASH = '$2a$12$C6UzMDM.H6dfI/f/IKcEeO3z8kU0m9Yb0aH3mHqz9uJm8lTgqQG0K';

// Helper function to convert snake_case to camelCase
const toCamelCase = (obj) => {
  const newObj = {};
  for (const key in obj) {
    const camelKey = key.replace(/_([a-z])/g, (g) => g[1].toUpperCase());
    let value = obj[key];

    // Parse JSON fields if they're strings
    if (camelKey === 'preferences' && typeof value === 'string') {
      try {
        value = JSON.parse(value);
      } catch (e) {
        // If parsing fails, keep as string
      }
    }

    newObj[camelKey] = value;
  }
  return newObj;
};

// Login endpoint
/**
 * Issue the staff session after every factor is proven: JWT (body + HttpOnly cookie), CSRF
 * token, cleared lockouts and, for a patient account, a portal session. Shared by password
 * sign-in and by finishing 2FA set-up at sign-in.
 */
async function finishSignIn(req, res, pool, user, email) {
  // Don't send password_hash back to client
  const { password_hash, reset_token, reset_token_expires, mfa_secret, mfa_backup_codes,
    ...userData } = user;

  const token = signToken(user);
  // Start the idle clock at sign-in; without this the first request after login would be
  // measured against a null last_activity_at.
  await pool.query('UPDATE users SET last_activity_at = now() WHERE id = $1', [user.id]);

  // SEC-15: also deliver the session as an HttpOnly cookie so a browser client never
  // has to keep it in JS-readable storage. `token` stays in the body for existing
  // clients; the frontend migrates to the cookie and stops storing it.
  const csrfToken = issueAuthCookies(res, token);
  await lockout.clear(pool, 'staff', email);   // a successful sign-in wipes earlier wrong tries
  await lockout.clear(pool, 'portal', email);

  // A patient signing in here lands in the portal, whose routes accept only a portal
  // session token — the JWT above is not one. Null for every non-patient, and for a
  // patient whose portal access is off.
  const portalSession = await issuePortalSession(pool, user, {
    ip: req.ip,
    userAgent: req.get('user-agent'),
  });

  // SEC-15: the portal session travels in its own HttpOnly cookie, sharing this CSRF token.
  if (portalSession) issuePortalCookies(res, portalSession.sessionToken, { expiresAt: portalSession.expiresAt, csrfToken });

  res.json({
    message: 'Login successful',
    token,
    csrfToken,
    user: toCamelCase(userData),
    ...(portalSession ? { portalSessionToken: portalSession.sessionToken } : {}),
    // Only when 2FA was just set up at sign-in: shown once, never again.
    ...(res.locals.backupCodes ? { backupCodes: res.locals.backupCodes } : {}),
  });
}

router.post('/login', async (req, res) => {
  try {
    const { email, password, mfaCode } = req.body || {};

    if (!email || !password) {
      return res.status(400).json({ error: 'Email and password are required' });
    }

    const pool = req.app.locals.pool;
    // Locked after repeated wrong passwords: refused before the password is looked at.
    // Unknown addresses lock exactly the same way, so this reveals nothing.
    const lock = await lockout.status(pool, 'staff', email);
    if (lock.locked) return res.status(423).json({ error: lock.message, locked: true });

    const result = await pool.query(
      'SELECT * FROM users WHERE email = $1',
      [email]
    );

    const user = result.rows[0];

    // SEC-17: always run a bcrypt compare — against the real hash when the account
    // exists and has a password, otherwise against a fixed dummy hash — so response
    // timing and the error message are identical whether or not the email is known.
    const hashToCompare = user && user.password_hash ? user.password_hash : DUMMY_PASSWORD_HASH;
    const isMatch = await bcrypt.compare(password, hashToCompare);

    if (!user || !user.password_hash || !isMatch) {
      const f = await lockout.recordFailure(pool, 'staff', email, 'Invalid email or password.');
      return res.status(f.locked ? 423 : 401).json({ error: f.message, locked: f.locked || undefined });
    }

    // Only after the credentials are proven correct do we reveal account-state
    // details — so these messages can never be used to enumerate valid accounts.
    if (user.status === 'blocked') {
      return res.status(403).json({ error: 'Your account has been blocked. Please contact an administrator.' });
    }
    if (user.status === 'pending') {
      return res.status(403).json({ error: 'Your account is pending approval. Please wait for an administrator to approve your account.' });
    }
    // Patients sign in to the patient portal, never here. A 'patient' row in users is a
    // leftover of the old self-registration (no practice, no chart): a staff session for it
    // reached nothing but 401/403 on every screen. Checked AFTER the password, so this
    // answer does not reveal which emails belong to patient accounts.
    if (!(await preferStaffMembership(pool, user))) {
      // 401, not 403: both the web sign-in page and the mobile app treat a 401 as "not a
      // staff account" and carry straight on to the patient-portal sign-in with the same
      // details, so a patient who typed them here simply lands in their portal. (A 403 was
      // a dead end: the mobile app stopped there, and the web page showed this message.)
      // The password was right, so this is not counted as a failed attempt.
      return res.status(401).json({
        error: 'This is a patient account. Signing you in to your patient portal…',
        patientAccount: true,
      });
    }

    // Second factor. Asked for only after the password is proven, so the prompt itself
    // never reveals that an address has an account.
    if (user.mfa_enabled) {
      if (!mfaCode) {
        return res.status(401).json({ mfaRequired: true, error: 'Enter the code from your authenticator app.' });
      }
      const check = verifySecondFactor(user, mfaCode);
      if (!check.ok) {
        // Wrong codes count toward the same lock as wrong passwords.
        const f = await lockout.recordFailure(pool, 'staff', email, 'That code is not valid.');
        return res.status(f.locked ? 423 : 401).json({ mfaRequired: !f.locked, error: f.message, locked: f.locked || undefined });
      }
      if (check.usedBackupCode) {
        // Single use. Struck immediately, before the session is issued, so a replayed
        // request cannot spend the same code twice.
        await pool.query(
          'UPDATE users SET mfa_backup_codes = array_remove(mfa_backup_codes, $2) WHERE id = $1',
          [user.id, check.usedBackupCode]
        );
      }
    } else if (await mfaRequiredFor(pool, user) && !(await startInPracticeWithoutMfaRule(pool, user))) {
      // The practice requires a second factor and this account has none. Refused rather
      // than waved through — but told plainly what to do, since the fix is self-service.
      // (Phase 1: someone who also works at a practice WITHOUT that rule signs in there
      // instead; switching into this one then asks for 2FA.)
      // The password is proven, so hand back a short-lived set-up ticket: it can only start and
      // finish two-factor enrolment for this account, and the session is issued only once a code
      // from the new authenticator verifies. Without it a new practice's first admin (and every
      // invited colleague) would be locked out of the very screen that sets 2FA up.
      return res.status(403).json({
        mfaEnrolmentRequired: true,
        enrolmentToken: mfaSetupTicket.issue(user),
        error: 'Your practice requires two-factor authentication. Set it up now to finish signing in.',
      });
    }

    return finishSignIn(req, res, pool, user, email);
  } catch (error) {
    console.error('Error during login:', error);
    // A constraint the request broke is the caller's to fix, not a server fault.
    if (sendDbError(res, error, 'Failed to login')) return;
    res.status(500).json({ error: 'Failed to login' });
  }
});

// Change password — requires a valid JWT; user can only change their own password
router.post('/change-password', authenticate, async (req, res) => {
  try {
    const { currentPassword, newPassword } = req.body || {};
    // userId comes exclusively from the verified JWT — never from the request body
    const userId = req.user.id;

    if (!currentPassword || !newPassword) {
      return res.status(400).json({ error: 'Current password and new password are required' });
    }

    // SEC-12: enforce the shared password policy (length + complexity)
    const pwCheck = await checkNewPassword(newPassword);
    if (!pwCheck.valid) {
      return res.status(400).json({ error: pwCheck.message });
    }

    const pool = req.app.locals.pool;

    const userResult = await pool.query(
      'SELECT id, password_hash FROM users WHERE id = $1',
      [userId]
    );

    if (userResult.rows.length === 0) {
      return res.status(404).json({ error: 'User not found' });
    }

    const user = userResult.rows[0];

    if (user.password_hash) {
      const isMatch = await bcrypt.compare(currentPassword, user.password_hash);
      if (!isMatch) {
        return res.status(401).json({ error: 'Current password is incorrect' });
      }
    }

    const newPasswordHash = await bcrypt.hash(newPassword, BCRYPT_COST);

    // SEC-09: bump token_version so every JWT issued before this change is rejected,
    // then mint a fresh token for the caller's current session so they are not logged
    // out of the tab they just changed their password in. Other sessions are revoked.
    const updateResult = await pool.query(
      'UPDATE users SET password_hash = $1, token_version = token_version + 1, updated_at = NOW() WHERE id = $2 RETURNING token_version',
      [newPasswordHash, userId]
    );

    // SEC-18: also revoke any active patient-portal sessions for this account.
    await revokePortalSessions(pool, userId); // in the user's tenant schema, not public

    const token = signToken({
      id: userId,
      role: req.user.role,
      email: req.user.email,
      token_version: updateResult.rows[0].token_version
    });

    const csrfToken = issueAuthCookies(res, token);
    res.json({ message: 'Password changed successfully', token, csrfToken });
  } catch (error) {
    console.error('Error changing password:', error);
    // A constraint the request broke is the caller's to fix, not a server fault.
    if (sendDbError(res, error, 'Failed to change password')) return;
    res.status(500).json({ error: 'Failed to change password' });
  }
});

// SEC-15: current-user endpoint. The browser no longer persists the user object, so it
// re-fetches identity here after a reload. Returns UI/identity fields only — never the

/**
 * GET /api/auth/memberships — the practices this person works at, and which one this
 * session is in. POST /api/auth/switch-practice { practiceId } — continue in another one:
 * a new session for that practice (its role, its data, its two-factor rule). The choice
 * also becomes where the next sign-in starts.
 */
router.get('/memberships', authenticate, async (req, res) => {
  try {
    const { rows } = await req.app.locals.pool.query(
      `SELECT m.practice_id, p.name AS practice_name, m.role, (u.practice_id = m.practice_id) AS is_default
         FROM public.memberships m
         JOIN public.practices p ON p.id = m.practice_id
         JOIN public.users u ON u.id = m.user_id
         JOIN control.tenants t ON t.practice_id = m.practice_id AND t.status = 'active'
        WHERE m.user_id = $1 AND m.status = 'active' AND m.role <> 'patient'
        ORDER BY p.name`, [req.user.id]);
    res.json({
      active: req.user.practiceId || null,
      practices: rows.map((r) => ({ practiceId: r.practice_id, name: r.practice_name, role: r.role, isDefault: r.is_default,
        active: String(r.practice_id) === String(req.user.practiceId) })),
    });
  } catch (err) {
    console.error('[auth] memberships:', err.message);
    res.status(500).json({ error: 'Could not load your practices' });
  }
});

router.post('/switch-practice', authenticate, async (req, res) => {
  const pool = req.app.locals.pool;
  const practiceId = String((req.body || {}).practiceId || '');
  try {
    const { rows: [m] } = await pool.query(
      `SELECT m.role FROM public.memberships m
         JOIN control.tenants t ON t.practice_id = m.practice_id AND t.status = 'active'
        WHERE m.user_id = $1 AND m.practice_id::text = $2 AND m.status = 'active' AND m.role <> 'patient'`,
      [req.user.id, practiceId]);
    if (!m) return res.status(404).json({ error: 'You are not a member of that practice.' });
    const { rows: [user] } = await pool.query('SELECT * FROM users WHERE id = $1', [req.user.id]);
    if (await mfaRequiredFor(pool, { practice_id: practiceId }) && !user.mfa_enabled) {
      return res.status(403).json({ mfaEnrolmentRequired: true,
        error: 'That practice requires two-factor authentication. Set it up in My profile, then switch again.' });
    }
    await pool.query('UPDATE public.memberships SET last_used_at = now() WHERE user_id = $1 AND practice_id = $2', [user.id, practiceId]);
    await pool.query('UPDATE users SET practice_id = $2, role = $3, last_activity_at = now() WHERE id = $1', [user.id, practiceId, m.role]);
    try { require('../services/tenantCatalog').invalidateUserTenant(user.id); } catch (_) { /* cache only */ }
    const next = { ...user, practice_id: practiceId, role: m.role };
    const token = signToken(next);
    const csrfToken = issueAuthCookies(res, token);
    const { password_hash, reset_token, reset_token_expires, mfa_secret, mfa_backup_codes, ...userData } = next;
    const { rows: [pr] } = await pool.query('SELECT name FROM public.practices WHERE id = $1', [practiceId]);
    res.json({ user: { ...toCamelCase(userData), practiceName: pr ? pr.name : null }, token, csrfToken });
  } catch (err) {
    console.error('[auth] switch practice:', err.message);
    res.status(500).json({ error: 'Could not switch practice' });
  }
});

// clinical record, which the relevant view fetches on its own.
router.get('/me', authenticate, async (req, res) => {
  try {
    const pool = req.app.locals.pool;
    const { rows } = await pool.query(
      `SELECT id, email, first_name, last_name, role, active_role, avatar, phone,
              language, country, timezone, specialty, preferences, status, practice_id
         FROM users WHERE id = $1`,
      [req.user.id]
    );
    if (rows.length === 0) return res.status(404).json({ error: 'User not found' });
    // Phase 1: the role and practice of THIS session (its active membership).
    const me = toCamelCase(rows[0]);
    me.role = req.user.role;
    me.practiceId = req.user.practiceId || me.practiceId || null;
    // US practices get no WhatsApp anywhere (services/whatsappPolicy.js); the apps hide it.
    me.whatsappAvailable = await require('../services/whatsappPolicy').whatsappAllowedForPractice(req.app.locals.pool, me.practiceId);
    // Settings → Security → File security is shown to admins and to anyone granted the
    // "Security / File quarantine" permission in Roles & Permissions.
    me.fileSecurityReviewer = me.role === 'admin' || (me.role !== 'patient' && await require('../middleware/modulePermissions')
      .can(req.db || pool, { role: me.role, module: 'security', resource: 'file_quarantine', action: 'view' }).catch(() => false));
    res.json(me);
  } catch (error) {
    console.error('Error fetching current user:', error);
    res.status(500).json({ error: 'Failed to fetch current user' });
  }
});

/**
 * Why is this account seeing errors everywhere?
 *
 * A staff account is only usable if it resolves to an active tenant schema. When it does
 * not — no practice_id, or a practice with no active row in control.tenants — resolution
 * falls back to `public`, which since the SEC-05 cutover contains none of the clinical
 * tables. Every tenant-scoped route then fails with `relation "..." does not exist` and
 * returns its own 500, so the browser shows a storm of identical errors that say nothing
 * about the cause.
 *
 * This endpoint says the cause out loud. It reports only the caller's own binding — no
 * other tenant is visible through it — and names the concrete repair.
 */
router.get('/tenant-status', authenticate, async (req, res) => {
  try {
    const pool = req.app.locals.pool;
    const { rows } = await pool.query(
      // Phase 1: the practice this SESSION works in (req.user.practiceId), not the default.
      `SELECT p.id AS practice_id,
              p.name  AS practice_name,
              t.id    AS tenant_id,
              t.status AS tenant_status,
              t.schema_name
         FROM public.users u
         LEFT JOIN public.practices  p ON p.id = COALESCE($2::uuid, u.practice_id)
         LEFT JOIN control.tenants   t ON t.practice_id = p.id
        WHERE u.id = $1`,
      [req.user.id, req.user.practiceId || null]
    );
    const r = rows[0] || {};
    const resolved = req.tenant && req.tenant.schemaName;
    const routed = Boolean(resolved && resolved !== 'public');

    // Routing to a non-public schema is not the same as that schema being usable. Reporting
    // only the former gave a clean bill of health to an account that was still 500ing on
    // every read, which is worse than reporting nothing. Actually read from the tables the
    // failing endpoints read, through the caller's own tenant handle, and hand back the
    // database's own error. The list is a fixed allowlist — never anything caller-supplied.
    // Does the schema we are routing to actually exist, and does it contain anything?
    //
    // `SET search_path TO <schema>, public, control` does NOT fail when <schema> is absent
    // — Postgres silently ignores the missing entry — so a dropped or never-created schema
    // is indistinguishable at query time from a schema full of missing tables. Both show up
    // as 42P01 on every relation. Ask the catalogue instead of inferring.
    const { rows: schemaRows } = await pool.query(
      `SELECT
         (SELECT COUNT(*) FROM information_schema.schemata WHERE schema_name = $1) > 0 AS schema_exists,
         (SELECT COUNT(*) FROM information_schema.tables   WHERE table_schema = $1)   AS table_count,
         (SELECT COUNT(*) FROM information_schema.tables   WHERE table_schema = 'template') AS template_table_count`,
      [resolved || 'public']
    );
    const schemaExists = Boolean(schemaRows[0].schema_exists);
    const tableCount = Number(schemaRows[0].table_count);
    const templateTableCount = Number(schemaRows[0].template_table_count);

    const PROBES = ['notifications', 'payments', 'tasks', 'audit_logs', 'appointments', 'patients'];
    const probes = {};
    if (routed && req.db) {
      for (const t of PROBES) {
        try {
          await req.db.query(`SELECT 1 FROM ${t} LIMIT 1`);
          probes[t] = 'ok';
        } catch (e) {
          probes[t] = `${e.code || 'error'}: ${String(e.message || '').slice(0, 200)}`;
        }
      }
    }
    const broken = Object.entries(probes).filter(([, v]) => v !== 'ok');

    // A table can exist, be readable, and still be missing a column a later migration
    // added — `SELECT 1 FROM patients` succeeds while the route's real query fails with
    // 42703. So diff the caller's schema against `template`, the golden schema every
    // tenant is cloned from: anything present there and absent here is a gap by
    // definition, with no hand-maintained list to fall behind.
    let missingColumns = [];
    if (routed) {
      const { rows: drift } = await pool.query(
        `SELECT t.table_name, t.column_name
           FROM information_schema.columns t
          WHERE t.table_schema = 'template'
            AND EXISTS (SELECT 1 FROM information_schema.tables x
                         WHERE x.table_schema = $1 AND x.table_name = t.table_name)
            AND NOT EXISTS (SELECT 1 FROM information_schema.columns c
                             WHERE c.table_schema = $1
                               AND c.table_name = t.table_name
                               AND c.column_name = t.column_name)
          ORDER BY 1, 2 LIMIT 200`,
        [resolved]
      );
      missingColumns = drift.map((d) => `${d.table_name}.${d.column_name}`);
    }

    // Is a transaction-mode pooler splitting statements across backends? Two consecutive
    // queries on the SAME handle should report the same backend pid; different pids mean
    // session state (search_path included) cannot survive between statements, which is the
    // difference between "the tables are missing" and "the app cannot see them".
    const connection = {};
    if (req.db) {
      try {
        const a = await req.db.query('SELECT pg_backend_pid() AS pid, current_setting($1) AS sp', ['search_path']);
        const b = await req.db.query('SELECT pg_backend_pid() AS pid');
        connection.searchPath = a.rows[0].sp;
        connection.backendPidFirst = a.rows[0].pid;
        connection.backendPidSecond = b.rows[0].pid;
        connection.stickyBackend = a.rows[0].pid === b.rows[0].pid;
      } catch (e) {
        connection.error = String(e.message || '').slice(0, 200);
      }
    }

    // Reads can pass while writes fail. A tenant schema that has its own copy of a table
    // the app expects to live in `public` — `users` above all — silently repoints every
    // foreign key that references it, so an INSERT is rejected for a user who plainly
    // exists. Nothing about that is visible from a SELECT, a column diff, or a table list.
    const shadowed = [];
    if (routed) {
      const { rows: dupes } = await pool.query(
        `SELECT table_name FROM information_schema.tables
          WHERE table_schema = $1
            AND table_name IN ('users','practices','subscription_plans','operators')
          ORDER BY 1`,
        [resolved]
      );
      shadowed.push(...dupes.map((d) => d.table_name));
    }

    // Actually attempt the write the app makes, then roll it back. This is the only probe
    // that exercises constraints, defaults and triggers — the things a read never touches.
    let writeProbe = 'skipped';
    if (routed && req.db) {
      try {
        await req.db.query('BEGIN');
        await req.db.query(
          `INSERT INTO notifications (user_id, type, message, read, created_at)
           VALUES ($1, 'info', 'tenant-status write probe', false, NOW())`,
          [req.user.id]
        );
        writeProbe = 'ok';
      } catch (e) {
        writeProbe = `${e.code || 'error'}: ${String(e.message || '').slice(0, 200)}`;
      } finally {
        // Always roll back: this is a diagnostic, it must not leave a row behind.
        await req.db.query('ROLLBACK').catch(() => {});
      }
    }

    const healthy = routed && schemaExists && tableCount >= templateTableCount
      && broken.length === 0 && missingColumns.length === 0
      && shadowed.length === 0 && writeProbe === 'ok';

    // Order matters: the most upstream cause wins. A missing schema makes every other
    // symptom follow, and reporting it as a constraint problem — as this did — sends
    // whoever is reading off to inspect triggers on a table that does not exist.
    let problem = null;
    if (routed && !schemaExists) {
      problem = `control.tenants points this practice at schema "${resolved}", but no such schema `
        + 'exists. search_path silently ignores a missing schema, so every table resolves to public '
        + 'and fails with 42P01. Re-provision the tenant schema from the template, or correct '
        + 'control.tenants.schema_name if it is pointing at the wrong name.';
    } else if (routed && schemaExists && tableCount > 0 && broken.length === PROBES.length) {
      problem = `Schema "${resolved}" exists with ${tableCount} tables, yet every one of them reads as `
        + 'missing. The tables are there; this connection cannot see them, which means the tenant '
        + 'search_path is not in effect for the statement. See "connection": if stickyBackend is '
        + 'false, a transaction-mode pooler is splitting statements across backends and session '
        + 'state cannot survive between them.';
    } else if (routed && tableCount === 0) {
      problem = `Schema "${resolved}" exists but is empty (template has ${templateTableCount} tables). `
        + 'It was created but never populated — clone it from the template.';
    } else if (routed && tableCount < templateTableCount) {
      problem = `Schema "${resolved}" has ${tableCount} tables; template has ${templateTableCount}. `
        + 'It is incomplete — re-apply the migrations, which are idempotent, and run '
        + 'npm run check:schema-health for the list.';
    } else if (routed && shadowed.length) {
      problem = `Schema "${resolved}" contains its own ${shadowed.join(', ')} table(s). Those belong `
        + 'in public — a tenant-local copy shadows the real one for every query and foreign key '
        + 'resolved through this search_path, so reads succeed against an empty table and writes '
        + 'are rejected for rows that do exist. Drop the tenant-local copies.';
    } else if (routed && writeProbe !== 'ok' && writeProbe !== 'skipped') {
      problem = `Reads succeed but a write to notifications failed with "${writeProbe}". `
        + 'That points at a constraint, default or trigger rather than a missing table.';
    } else if (routed && missingColumns.length) {
      problem = `Schema "${resolved}" is missing ${missingColumns.length} column(s) that exist in `
        + 'the template. Tables that exist but have drifted like this read fine on a simple probe '
        + 'and still make routes fail with 42703. Re-apply the migration that adds them — they are '
        + 'idempotent — and run npm run check:schema-health for the full picture.';
    } else if (routed && broken.length) {
      problem = `Routing is correct — this account resolves to "${resolved}" — but ${broken.length} of `
        + `${PROBES.length} core tables could not be read there. See "probes" for the database's own `
        + 'error on each. A missing relation means that schema was never fully built from the '
        + 'template; a permission error means the app role lacks grants on it.';
    } else if (!routed) {
      if (!r.practice_id) {
        problem = 'This account has no practice_id, so it is not bound to any tenant. Bind it '
          + 'by accepting a staff invite, or set users.practice_id to the practice it belongs to.';
      } else if (!r.tenant_id) {
        problem = `Practice ${r.practice_id} has no row in control.tenants, so it was never `
          + 'provisioned. Provision it (the platform console creates the schema and the control-plane rows).';
      } else if (r.tenant_status !== 'active') {
        problem = `The tenant for this practice exists but its status is "${r.tenant_status}", not "active".`;
      } else if (!r.schema_name) {
        problem = 'The tenant row has no schema_name, so there is no schema to route to.';
      } else {
        problem = 'The tenant looks correct but resolution still fell back to public — check the server log.';
      }
    }

    res.json({
      healthy,
      resolvedSchema: resolved || null,
      practiceId: r.practice_id || null,
      practiceName: r.practice_name || null,
      tenantId: r.tenant_id || null,
      tenantStatus: r.tenant_status || null,
      schemaName: r.schema_name || null,
      schemaExists,
      tableCount,
      templateTableCount,
      connection,
      probes,
      missingColumns,
      shadowedPublicTables: shadowed,
      writeProbe,
      problem,
    });
  } catch (error) {
    console.error('Error reporting tenant status:', error);
    res.status(500).json({ error: 'Failed to report tenant status' });
  }
});

// ── Two-factor authentication ────────────────────────────────────────────────

/** Where this account stands: enrolled, required by policy, codes remaining. */
/**
 * 2FA set-up during sign-in, for a practice that requires it. Both steps take the ticket from
 * the refused sign-in instead of a session: the ticket is signed with its own key, so it can
 * never pass as a session token, lasts 10 minutes, and is void once 2FA is on.
 */
router.post('/mfa/setup-at-sign-in', async (req, res) => {
  try {
    const pool = req.app.locals.pool;
    const user = await mfaSetupTicket.redeem(pool, (req.body || {}).enrolmentToken, 'setup');
    if (!user) return res.status(401).json({ error: 'This set-up link has expired. Sign in again.' });
    const enrolment = await beginEnrolment(user.email);
    await pool.query('UPDATE users SET mfa_secret = $1 WHERE id = $2', [enrolment.base32, user.id]);
    res.json({ ...enrolment, note: 'Scan the QR code, or type the key by hand. Then enter a code to finish signing in.' });
  } catch (err) {
    console.error('[mfa] setup at sign-in error:', err);
    res.status(500).json({ error: 'Failed to start two-factor set-up' });
  }
});

router.post('/mfa/setup-at-sign-in/verify', async (req, res) => {
  try {
    const pool = req.app.locals.pool;
    const { enrolmentToken, code } = req.body || {};
    const user = await mfaSetupTicket.redeem(pool, enrolmentToken, 'setup');
    if (!user) return res.status(401).json({ error: 'This set-up link has expired. Sign in again.' });
    if (!user.mfa_secret) return res.status(400).json({ error: 'Start set-up first.' });
    if (!verifyTotp(user.mfa_secret, code)) {
      return res.status(400).json({ error: 'That code is not valid. Check your device clock and try again.' });
    }
    const { codes, hashes } = generateBackupCodes();
    const { rows: [fresh] } = await pool.query(
      `UPDATE users SET mfa_enabled = true, mfa_enrolled_at = now(), mfa_backup_codes = $2
        WHERE id = $1 AND NOT mfa_enabled RETURNING *`, [user.id, hashes]);
    if (!fresh) return res.status(409).json({ error: 'Two-factor authentication is already on. Sign in again.' });
    res.locals.backupCodes = codes;
    return finishSignIn(req, res, pool, fresh, fresh.email);
  } catch (err) {
    console.error('[mfa] setup at sign-in verify error:', err);
    if (sendDbError(res, err, 'Failed to enable two-factor authentication')) return;
    res.status(500).json({ error: 'Failed to enable two-factor authentication' });
  }
});

/**
 * The second step of a Google/Microsoft sign-in for an account with 2FA on: the ticket that
 * sign-in returned, plus a code from the authenticator (or a recovery code).
 */
router.post('/mfa/code-at-sign-in', async (req, res) => {
  try {
    const pool = req.app.locals.pool;
    const { mfaTicket, code } = req.body || {};
    const user = await mfaSetupTicket.redeem(pool, mfaTicket, 'verify');
    if (!user) return res.status(401).json({ error: 'This sign-in has expired. Sign in again.' });
    const lock = await lockout.status(pool, 'staff', user.email);
    if (lock.locked) return res.status(423).json({ error: lock.message, locked: true });
    const check = verifySecondFactor(user, code);
    if (!check.ok) {
      const f = await lockout.recordFailure(pool, 'staff', user.email, 'That code is not valid.');
      return res.status(f.locked ? 423 : 401).json({ mfaRequired: !f.locked, error: f.message, locked: f.locked || undefined });
    }
    if (check.usedBackupCode) {
      await pool.query('UPDATE users SET mfa_backup_codes = array_remove(mfa_backup_codes, $2) WHERE id = $1',
        [user.id, check.usedBackupCode]);
    }
    await pool.query('UPDATE users SET last_login = CURRENT_TIMESTAMP WHERE id = $1', [user.id]);
    return finishSignIn(req, res, pool, user, user.email);
  } catch (err) {
    console.error('[mfa] code at sign-in error:', err);
    res.status(500).json({ error: 'Failed to sign in' });
  }
});

router.get('/mfa/status', authenticate, async (req, res) => {
  try {
    const pool = req.app.locals.pool;
    const { rows } = await pool.query(
      `SELECT u.mfa_enabled, u.mfa_enrolled_at,
              COALESCE(array_length(u.mfa_backup_codes, 1), 0) AS backup_codes_remaining,
              COALESCE(p.require_mfa, false) AS required,
              p.session_idle_minutes
         FROM public.users u
         LEFT JOIN public.practices p ON p.id = COALESCE($2::uuid, u.practice_id)
        WHERE u.id = $1`,
      [req.user.id, req.user.practiceId || null]
    );
    const r = rows[0] || {};
    res.json({
      enabled: Boolean(r.mfa_enabled),
      enrolledAt: r.mfa_enrolled_at || null,
      backupCodesRemaining: Number(r.backup_codes_remaining || 0),
      requiredByPractice: Boolean(r.required),
      sessionIdleMinutes: require('../utils/sessionPolicy').effectiveIdleMinutes(r.session_idle_minutes),
    });
  } catch (err) {
    console.error('[mfa] status error:', err);
    res.status(500).json({ error: 'Failed to read two-factor status' });
  }
});

/**
 * Start enrolment: mint a secret and show it.
 *
 * The secret is stored but mfa_enabled stays false until a code from it verifies. An
 * enrolment abandoned halfway therefore changes nothing — the alternative locks the account
 * behind a secret nobody finished scanning.
 */
router.post('/mfa/enroll', authenticate, async (req, res) => {
  try {
    const pool = req.app.locals.pool;
    const { rows } = await pool.query('SELECT mfa_enabled FROM users WHERE id = $1', [req.user.id]);
    if (rows[0] && rows[0].mfa_enabled) {
      // Re-enrolling would silently invalidate the authenticator they are still using.
      return res.status(409).json({ error: 'Two-factor authentication is already enabled. Turn it off first.' });
    }
    const enrolment = await beginEnrolment(req.user.email);
    await pool.query('UPDATE users SET mfa_secret = $1 WHERE id = $2', [enrolment.base32, req.user.id]);
    res.json({
      ...enrolment,
      note: 'Scan the QR code, or type the key by hand. Then enter a code to switch it on.',
    });
  } catch (err) {
    console.error('[mfa] enrol error:', err);
    // A constraint the request broke is the caller's to fix, not a server fault.
    if (sendDbError(res, err, 'Failed to start enrolment')) return;
    res.status(500).json({ error: 'Failed to start enrolment' });
  }
});

/** Prove the authenticator works, then switch the factor on and hand back recovery codes. */
router.post('/mfa/verify', authenticate, async (req, res) => {
  try {
    const pool = req.app.locals.pool;
    const { code } = req.body || {};
    const { rows } = await pool.query(
      'SELECT mfa_secret, mfa_enabled FROM users WHERE id = $1', [req.user.id]);
    if (!rows[0] || !rows[0].mfa_secret) {
      return res.status(400).json({ error: 'Start enrolment first.' });
    }
    if (rows[0].mfa_enabled) {
      return res.status(409).json({ error: 'Two-factor authentication is already enabled.' });
    }
    if (!verifyTotp(rows[0].mfa_secret, code)) {
      return res.status(400).json({ error: 'That code is not valid. Check your device clock and try again.' });
    }

    const { codes, hashes } = generateBackupCodes();
    await pool.query(
      `UPDATE users SET mfa_enabled = true, mfa_enrolled_at = now(), mfa_backup_codes = $2
        WHERE id = $1`,
      [req.user.id, hashes]
    );
    // Returned exactly once — only hashes are stored, so these cannot be shown again.
    res.json({ enabled: true, backupCodes: codes });
  } catch (err) {
    console.error('[mfa] verify error:', err);
    // A constraint the request broke is the caller's to fix, not a server fault.
    if (sendDbError(res, err, 'Failed to enable two-factor authentication')) return;
    res.status(500).json({ error: 'Failed to enable two-factor authentication' });
  }
});

/**
 * Turn the factor off.
 *
 * Requires the current password AND a current code. Removing a second factor is exactly
 * what someone who has stolen a live session would want to do, so a session alone must not
 * be enough — and the practice policy can refuse it outright.
 */
router.post('/mfa/disable', authenticate, async (req, res) => {
  try {
    const pool = req.app.locals.pool;
    const { password, code } = req.body || {};
    const { rows } = await pool.query(
      `SELECT id, password_hash, mfa_enabled, mfa_secret, mfa_backup_codes, practice_id
         FROM users WHERE id = $1`, [req.user.id]);
    const user = rows[0];
    if (!user || !user.mfa_enabled) {
      return res.status(400).json({ error: 'Two-factor authentication is not enabled.' });
    }
    if (await mfaRequiredFor(pool, user)) {
      return res.status(403).json({
        error: 'Your practice requires two-factor authentication, so it cannot be turned off.',
      });
    }
    const passwordOk = user.password_hash && password
      && await bcrypt.compare(password, user.password_hash);
    if (!passwordOk) return res.status(401).json({ error: 'That password is not correct.' });
    if (!verifySecondFactor(user, code).ok) {
      return res.status(401).json({ error: 'That code is not valid.' });
    }

    await pool.query(
      `UPDATE users
          SET mfa_enabled = false, mfa_secret = NULL, mfa_enrolled_at = NULL,
              mfa_backup_codes = '{}'
        WHERE id = $1`,
      [req.user.id]
    );
    res.json({ enabled: false });
  } catch (err) {
    console.error('[mfa] disable error:', err);
    // A constraint the request broke is the caller's to fix, not a server fault.
    if (sendDbError(res, err, 'Failed to disable two-factor authentication')) return;
    res.status(500).json({ error: 'Failed to disable two-factor authentication' });
  }
});

/** Replace the recovery codes — the old ones stop working the moment this returns. */
router.post('/mfa/backup-codes', authenticate, async (req, res) => {
  try {
    const pool = req.app.locals.pool;
    const { code } = req.body || {};
    const { rows } = await pool.query(
      'SELECT mfa_enabled, mfa_secret, mfa_backup_codes FROM users WHERE id = $1', [req.user.id]);
    if (!rows[0] || !rows[0].mfa_enabled) {
      return res.status(400).json({ error: 'Two-factor authentication is not enabled.' });
    }
    // A current code, not just a session: otherwise a stolen session could mint itself a
    // permanent bypass and lock the owner out.
    if (!verifyTotp(rows[0].mfa_secret, code)) {
      return res.status(401).json({ error: 'That code is not valid.' });
    }
    const { codes, hashes } = generateBackupCodes();
    await pool.query('UPDATE users SET mfa_backup_codes = $2 WHERE id = $1', [req.user.id, hashes]);
    res.json({ backupCodes: codes });
  } catch (err) {
    console.error('[mfa] backup codes error:', err);
    // A constraint the request broke is the caller's to fix, not a server fault.
    if (sendDbError(res, err, 'Failed to regenerate recovery codes')) return;
    res.status(500).json({ error: 'Failed to regenerate recovery codes' });
  }
});

// Logout — server-side revocation (SEC-16). Bumping token_version invalidates every
// clinician JWT currently held for this account (this device and any other), and we
// clear any portal sessions too. The client still discards its local token, but this
// guarantees a stolen/old token cannot be replayed after logout.
// End this browser's session (SEC-40). Called when the app opens in a NEW browser session
// (a reopened browser or restored tab with no live AureonCare tab): per the session policy
// a fresh browser session starts signed out, and that must be true on the server as well,
// not just on screen.
//
// Unlike /logout this does NOT bump token_version, so the person's sessions on OTHER
// devices are unaffected — it ends only the session this browser holds. The session
// cookies are HttpOnly, so only the server can remove them. A portal session presented
// here is revoked outright (it is stored server-side); a staff JWT is stateless, and with
// its cookie gone this browser no longer holds it. No authentication is needed: it can
// only ever remove the caller's own cookies.
router.post('/session/end', async (req, res) => {
  try {
    const portalToken = getPortalCookie(req);
    if (portalToken) {
      const pool = req.app.locals.pool;
      const tokenHash = require('crypto').createHash('sha256').update(portalToken).digest('hex');
      try {
        const routed = await tenantForSession(pool, tokenHash);
        if (routed && routed.schemaName && routed.schemaName !== 'public') {
          await withTenant(pool, routed.schemaName, (c) =>
            c.query('DELETE FROM patient_portal_sessions WHERE session_token = $1', [tokenHash]));
        }
        await forgetSession(pool, tokenHash);
      } catch (e) {
        console.warn('[auth] could not revoke portal session on session end:', e.message);
      }
    }
    clearAuthCookies(res);
    res.json({ ended: true });
  } catch (error) {
    console.error('Error ending browser session:', error);
    clearAuthCookies(res);
    res.json({ ended: true });
  }
});

router.post('/logout', authenticate, async (req, res) => {
  try {
    const pool = req.app.locals.pool;
    const userId = req.user.id;

    await pool.query(
      'UPDATE users SET token_version = token_version + 1, updated_at = NOW() WHERE id = $1',
      [userId]
    );
    await revokePortalSessions(pool, userId); // in the user's tenant schema, not public

    // SEC-15: drop the browser's session + CSRF cookies as well as revoking server-side.
    clearAuthCookies(res);

    res.json({ message: 'Logged out successfully' });
  } catch (error) {
    console.error('Error during logout:', error);
    // A constraint the request broke is the caller's to fix, not a server fault.
    if (sendDbError(res, error, 'Failed to logout')) return;
    res.status(500).json({ error: 'Failed to logout' });
  }
});

// Forgot password - request reset token
router.post('/forgot-password', async (req, res) => {
  try {
    const { email } = req.body || {};

    if (!email) {
      return res.status(400).json({ error: 'Email is required' });
    }

    const pool = req.app.locals.pool;

    // Check if user exists
    const userResult = await pool.query(
      'SELECT * FROM users WHERE email = $1',
      [email]
    );

    if (userResult.rows.length === 0) {
      // Don't reveal whether the email exists or not
      return res.json({ message: 'If the email exists, a password reset link has been sent' });
    }

    // Generate reset token
    const resetToken = crypto.randomBytes(32).toString('hex');
    const resetTokenExpires = new Date(Date.now() + 3600000); // 1 hour from now

    // Save reset token
    await pool.query(
      'UPDATE users SET reset_token = $1, reset_token_expires = $2, updated_at = NOW() WHERE email = $3',
      [resetToken, resetTokenExpires, email]
    );

    // SEC-04: deliver the token out-of-band via email (Google SMTP relay) and
    // NEVER return it in the API response. If SMTP is unconfigured the send is a
    // no-op inside sendEmail; we still return the generic message either way so
    // the endpoint never reveals whether the email exists.
    const user = userResult.rows[0];
    const firstName = user.first_name || 'there';
    const frontendBase = (process.env.FRONTEND_URL || '').split(',')[0].trim();
    // Short link on our own domain; it dies with the reset token (1 hour).
    const resetLink = frontendBase
      ? await shorten(`${frontendBase}/reset-password?token=${resetToken}`, { expiresAt: resetTokenExpires, kind: 'password-reset' })
      : null;
    const html = renderPasswordResetEmail({ firstName, resetToken, resetLink });
    console.log(`[DEBUG sec04-email] sending reset email to ${email} (token ${resetToken.slice(0, 6)}…)`);
    await sendEmail(email, 'Reset your AureonCare password', html);

    res.json({
      message: 'If the email exists, a password reset link has been sent'
    });
  } catch (error) {
    console.error('Error requesting password reset:', error);
    // A constraint the request broke is the caller's to fix, not a server fault.
    if (sendDbError(res, error, 'Failed to process password reset request')) return;
    res.status(500).json({ error: 'Failed to process password reset request' });
  }
});

// Reset password with token
router.post('/reset-password', async (req, res) => {
  try {
    const { resetToken, newPassword } = req.body || {};

    if (!resetToken || !newPassword) {
      return res.status(400).json({ error: 'Reset token and new password are required' });
    }

    // SEC-12: enforce the shared password policy (length + complexity)
    const pwCheck = await checkNewPassword(newPassword);
    if (!pwCheck.valid) {
      return res.status(400).json({ error: pwCheck.message });
    }

    const pool = req.app.locals.pool;

    // Find user with valid reset token
    const userResult = await pool.query(
      'SELECT * FROM users WHERE reset_token = $1 AND reset_token_expires > NOW()',
      [resetToken]
    );

    if (userResult.rows.length === 0) {
      return res.status(400).json({ error: 'Invalid or expired reset token' });
    }

    const user = userResult.rows[0];

    // Hash new password
    const newPasswordHash = await bcrypt.hash(newPassword, BCRYPT_COST);

    // Update password and clear reset token.
    // SEC-18: a reset is a credential-recovery event — assume the old credentials are
    // compromised and revoke every outstanding session. Bumping token_version kills all
    // existing JWTs and we delete the account's portal sessions. The user must sign in
    // fresh, so (unlike change-password) we do NOT reissue a token here.
    await pool.query(
      'UPDATE users SET password_hash = $1, reset_token = NULL, reset_token_expires = NULL, token_version = token_version + 1, updated_at = NOW() WHERE id = $2',
      [newPasswordHash, user.id]
    );
    await revokePortalSessions(pool, user.id); // in the user's tenant schema, not public
    // Proving control of the mailbox unlocks the account.
    await lockout.clear(pool, 'staff', user.email);

    res.json({ message: 'Password reset successfully' });
  } catch (error) {
    console.error('Error resetting password:', error);
    // A constraint the request broke is the caller's to fix, not a server fault.
    if (sendDbError(res, error, 'Failed to reset password')) return;
    res.status(500).json({ error: 'Failed to reset password' });
  }
});

// Social login endpoint (Google, Microsoft, Facebook)
// SEC-20: extracted so the authorization-code exchange below can reuse this exact
// logic. All the social-account protections live here (SEC-07 verified-email
// linking, SEC-19 canonical-id matching, blocked/pending checks, cookie issuance),
// so the new flow must not reimplement them.
const socialLoginHandler = async (req, res) => {
  try {
    const pool = req.app.locals.pool;
    const {
      provider, // 'google', 'microsoft', or 'facebook'
      providerId,
      accessToken,
      refreshToken,
      email: clientEmail,
      firstName: clientFirstName,
      lastName: clientLastName,
      profileData,
      // Optional staff invite. When present and matching the provider-VERIFIED email, the
      // account is created bound to the inviting practice instead of unbound.
      inviteToken
    } = req.body;

    // SEC-19/SEC-20: providerId is no longer required. Since SEC-19 the canonical id
    // comes from the provider-verified token, so a client-supplied id is unused (it is
    // still accepted for backward compatibility). The authorization-code flow has no
    // client-side id at all, which is the point.
    if (!provider || !accessToken) {
      return res.status(400).json({ error: 'Provider, provider ID, and access token are required' });
    }

    // Validate the access token server-side with the provider's identity API.
    // This prevents account takeover by clients that forge providerId/email.
    let verified;
    try {
      verified = await validateSocialToken(provider, accessToken);
    } catch (validationErr) {
      return res.status(401).json({ error: 'Social provider token validation failed. Please sign in again.' });
    }

    // Use provider-verified identity; fall back to client-supplied names if provider omits them.
    // Note: canonicalProviderId always comes from the provider API (never from the client).
    // Microsoft personal accounts use a pairwise MSA id in homeAccountId that differs from
    // Graph's id, so we do not enforce an exact match between claimedId and verifiedId —
    // the token validation itself is the security gate.
    const email = verified.email || clientEmail;
    const firstName = verified.firstName || clientFirstName || '';
    const lastName = verified.lastName || clientLastName || '';
    const canonicalProviderId = verified.providerId;
    // SEC-07: true only when the PROVIDER itself vouches for the email. Used to
    // decide whether this social identity may attach to a pre-existing account.
    const providerEmailVerified = verified.emailVerified === true && Boolean(verified.email);

    if (!email) {
      return res.status(400).json({ error: 'Could not determine email from social provider' });
    }

    // Resolve a staff invite, if one was presented. Two conditions, both required:
    //   * the provider itself vouches for the email (providerEmailVerified), and
    //   * that verified email is the one the invite was issued to.
    // Without the first, anyone could claim an invite by asserting an address; without the
    // second, any valid invite token would bind any Google account to that practice.
    let invite = null;
    if (inviteToken) {
      const candidate = await findUsableInvite(pool, inviteToken);
      if (candidate && providerEmailVerified &&
          candidate.email.toLowerCase() === String(verified.email).toLowerCase()) {
        invite = candidate;
      }
    }

    // SEC-19: match ONLY on the provider-verified canonical id — never the
    // client-supplied providerId, which an attacker could set to a victim's id.
    // For not-yet-migrated Microsoft work/school rows still keyed by the MSAL
    // homeAccountId ("<oid>.<tenantId>"), we additionally match rows whose id begins
    // with the verified OID — still derived solely from verified data. Rows in other
    // legacy formats are recovered by the verified-email re-link just below.
    const socialAuthResult = await pool.query(
      `SELECT * FROM social_auth
       WHERE provider = $1
         AND (provider_user_id = $2
              OR ($1 = 'microsoft' AND provider_user_id LIKE $2 || '.%'))`,
      [provider, canonicalProviderId]
    );

    let socialRows = socialAuthResult.rows;

    // SEC-19 safe re-link: the lookup above intentionally ignores the client-supplied
    // providerId. That can miss a legacy row for an EXISTING user whose provider_user_id
    // was stored in a non-canonical format — notably Microsoft personal (MSA) accounts,
    // whose MSAL homeAccountId is a pairwise id unrelated to the Graph OID. To restore
    // those logins WITHOUT trusting client input, adopt an existing row only when the
    // PROVIDER-VERIFIED email (from the validated token, never the client) matches the
    // account the row is linked to, then re-key it to the canonical id so it self-heals.
    // SEC-48: only a PROVIDER-VERIFIED email may re-link. An unverified claim (a Microsoft
    // UPN with no mailbox, a mail attribute a foreign tenant's admin can set to anything)
    // re-keyed the victim's link to the attacker's account and signed them in as the victim.
    if (socialRows.length === 0 && verified.email && providerEmailVerified) {
      const relink = await pool.query(
        `SELECT sa.* FROM social_auth sa
         JOIN users u ON u.id = sa.user_id
         WHERE sa.provider = $1 AND LOWER(u.email) = LOWER($2)`,
        [provider, verified.email]
      );
      if (relink.rows.length > 0) {
        await pool.query(
          'UPDATE social_auth SET provider_user_id = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2',
          [canonicalProviderId, relink.rows[0].id]
        );
        socialRows = relink.rows;
        console.log(`[DEBUG sec19-relink] re-keyed legacy ${provider} social_auth to canonical id via verified email`);
      }
    }

    let user;
    let isNewUser = false;

    if (socialRows.length > 0) {
      // Existing social auth — user_id is the canonical identifier (= patients.id = users.id).
      // Migration 058 ensures all rows have user_id populated, so a single direct lookup suffices.
      const userId = socialRows[0].user_id;
      const userResult = await pool.query('SELECT * FROM users WHERE id = $1', [userId]);

      if (userResult.rows.length === 0) {
        return res.status(404).json({ error: 'No account found. Ask your practice to send you an invitation.' });
      }

      user = userResult.rows[0];

      // Check if user is blocked
      if (user.status === 'blocked') {
        return res.status(403).json({ error: 'Your account has been blocked. Please contact an administrator.' });
      }

      // Check if user is pending
      if (user.status === 'pending') {
        return res.status(403).json({ error: 'Your account is pending approval. Please wait for an administrator to approve your account.' });
      }

      // An existing but unbound account (created by social signup before invites existed)
      // adopts the practice when it presents a matching invite. Only ever fills a NULL —
      // an invite can never move a user from one practice to another.
      // Phase 1: an account that already works elsewhere joins this practice too.
      if (invite && user.practice_id) {
        const c = await pool.connect();
        try {
          await c.query('BEGIN');
          const added = await addMembershipFromInvite(c, user.id, invite);
          await c.query('COMMIT');
          if (added) user = added;
        } catch (e) {
          await c.query('ROLLBACK').catch(() => {});
          console.error('[auth] invite membership failed:', e.message);
        } finally { c.release(); }
      }
      if (invite && !user.practice_id) {
        const bindClient = await pool.connect();
        try {
          await bindClient.query('BEGIN');
          // Keeps only the identity signing in now; other links made before the email was
          // proved are dropped and earlier sessions revoked (see adoptUnboundAccount).
          const adopted = await adoptUnboundAccount(bindClient, user.id, invite, { keepSocialId: socialRows[0].id });
          if (adopted) user = adopted;
          await bindClient.query('COMMIT');
        } catch (bindErr) {
          await bindClient.query('ROLLBACK').catch(() => {});
          console.error('[auth] invite binding failed:', bindErr.message);
        } finally {
          bindClient.release();
        }
      }

      // Update tokens
      await pool.query(`
        UPDATE social_auth
        SET access_token = $1, refresh_token = $2, profile_data = $3, updated_at = CURRENT_TIMESTAMP
        WHERE id = $4
      `, [seal(accessToken), seal(refreshToken), JSON.stringify(profileData), socialRows[0].id]);

    } else {
      // No existing social auth — check if user exists by email
      const existingUserResult = await pool.query(
        'SELECT * FROM users WHERE email = $1',
        [email]
      );

      if (existingUserResult.rows.length > 0) {
        // SEC-07: a matching-email account may only be auto-linked when the
        // provider verified the email. Otherwise an attacker who sets an
        // unverified provider email to a victim's address could seize their
        // account. Require explicit, authenticated linking instead.
        if (!providerEmailVerified) {
          console.log(`[DEBUG sec07-link] refused auto-link: unverified provider email for ${email} (${provider})`);
          return res.status(409).json({
            error: 'An account with this email already exists. Please sign in with your password, then link your social account from settings.'
          });
        }

        // User exists — link social auth
        user = existingUserResult.rows[0];

        // Check if user is blocked
        if (user.status === 'blocked') {
          return res.status(403).json({ error: 'Your account has been blocked. Please contact an administrator.' });
        }

        // Check if user is pending
        if (user.status === 'pending') {
          return res.status(403).json({ error: 'Your account is pending approval. Please wait for an administrator to approve your account.' });
        }

        // An unbound leftover account (no practice) presented with a matching invite is
        // adopted by the invited person first, so they land in the practice instead of a
        // dead-end account. This also clears any identity linked before the email was proved.
        if (invite && user.practice_id) {
          const c = await pool.connect();
          try {
            await c.query('BEGIN');
            const added = await addMembershipFromInvite(c, user.id, invite);
            await c.query('COMMIT');
            if (added) user = added;
          } catch (e) {
            await c.query('ROLLBACK').catch(() => {});
            console.error('[auth] invite membership failed:', e.message);
          } finally { c.release(); }
        }
        if (invite && !user.practice_id) {
          const adoptClient = await pool.connect();
          try {
            await adoptClient.query('BEGIN');
            const adopted = await adoptUnboundAccount(adoptClient, user.id, invite);
            if (adopted) user = adopted;
            await adoptClient.query('COMMIT');
          } catch (adoptErr) {
            await adoptClient.query('ROLLBACK').catch(() => {});
            console.error('[auth] invite adoption failed:', adoptErr.message);
          } finally {
            adoptClient.release();
          }
        }

        // A patient account: no staff identity is attached; they go to their portal.
        if (!(await preferStaffMembership(pool, user))) {
          return answerPatientAccount(req, res, pool, user, providerEmailVerified ? verified.email : null);
        }

        await pool.query(`
          INSERT INTO social_auth (user_id, patient_id, provider, provider_user_id, access_token, refresh_token, profile_data)
          VALUES ($1, $1, $2, $3, $4, $5, $6)
        `, [user.id, provider, canonicalProviderId, seal(accessToken), seal(refreshToken), JSON.stringify(profileData)]);

      } else {
        // A NEW account is created only when something says which practice it belongs to:
        //   * a staff invitation (matched to the provider-verified email above), or
        //   * a provider-verified email at a domain a practice has claimed and verified.
        // Both halves of the second are required: a claim without a provider-verified
        // email would let anyone type a colleague's address, and a verified email at an
        // unclaimed domain says nothing about where they belong.
        //
        // Anything else used to fall through to a patient "self-registration" with no
        // practice — an account that could never reach a chart (SEC-39). Patients join
        // through their practice's portal invitation (routes/portalInvites.js), so an
        // unknown identity with neither is refused and nothing is written.
        const domainClaim = (!invite && providerEmailVerified)
          ? await resolveDomainClaim(pool, email)
          : null;
        if (!invite && !domainClaim) {
          return res.status(404).json({
            error: `No account found for ${email}. Ask your practice to send you an invitation.`,
            noAccount: true,
          });
        }
        const claimPending = Boolean(domainClaim) && domainClaim.join_policy === 'auto_request';

        isNewUser = true;
        // Create the user in a transaction so a failure in role/social_auth creation does
        // not leave an orphaned users row.
        const sl_client = await pool.connect();
        try {
          await sl_client.query('BEGIN');

          const sl_firstName = firstName || '';
          const sl_lastName = lastName || '';

          // An invite or a domain claim makes this a STAFF account with that practice's id
          // and role. practice_id set here is what binds every later request to a tenant.
          const newUserResult = await sl_client.query(`
            INSERT INTO users (id, email, first_name, last_name, role, status, avatar, practice_id, created_at, updated_at)
            VALUES (gen_random_uuid(), $1, $2, $3, $5, $7, $4, $6, NOW(), NOW())
            RETURNING *
          `, [
            email,
            sl_firstName,
            sl_lastName,
            `${(sl_firstName[0] || '')}${(sl_lastName[0] || '')}`.toUpperCase(),
            invite ? invite.role : domainClaim.default_role,
            invite ? invite.practice_id : domainClaim.practice_id,
            claimPending ? 'pending' : 'active'
          ]);

          user = newUserResult.rows[0];

          if (invite) {
            if (!(await claimInvite(sl_client, invite.id, user.id))) {
              throw new Error('This invite has already been used.');
            }
          }

          if (claimPending) {
            await sl_client.query(
              `INSERT INTO public.join_requests
                 (practice_id, user_id, email, requested_role, email_verified_via)
               VALUES ($1,$2,$3,$4,$5)`,
              [domainClaim.practice_id, user.id, email, domainClaim.default_role, `oauth:${provider}`]
            );
          }

          // Create social auth entry — set both user_id and patient_id to the same UUID
          // (patients.id = users.id in current schema, so both columns hold user.id)
          await sl_client.query(`
            INSERT INTO social_auth (user_id, patient_id, provider, provider_user_id, access_token, refresh_token, profile_data)
            VALUES ($1, $1, $2, $3, $4, $5, $6)
          `, [user.id, provider, canonicalProviderId, seal(accessToken), seal(refreshToken), JSON.stringify(profileData)]);

          await sl_client.query('COMMIT');
        } catch (txErr) {
          await sl_client.query('ROLLBACK');
          throw txErr;
        } finally {
          sl_client.release();
        }
      }
    }

    // Patients use the patient portal; a leftover 'patient' users row gets no staff session
    // (it could reach nothing — every staff route refuses it). An invite adopts it above.
    if (!(await preferStaffMembership(pool, user))) {
      return answerPatientAccount(req, res, pool, user, providerEmailVerified ? verified.email : null);
    }

    // Two-factor applies to Google and Microsoft sign-in exactly as to a password. The provider's
    // one-time code cannot be sent again, so the code (or the set-up) continues with a ticket.
    if (user.mfa_enabled) {
      return res.status(401).json({
        mfaRequired: true,
        mfaTicket: mfaSetupTicket.issue(user, 'verify'),
        error: 'Enter the code from your authenticator app.',
      });
    }
    if (await mfaRequiredFor(pool, user) && !(await startInPracticeWithoutMfaRule(pool, user))) {
      return res.status(403).json({
        mfaEnrolmentRequired: true,
        enrolmentToken: mfaSetupTicket.issue(user, 'setup'),
        error: 'Your practice requires two-factor authentication. Set it up now to finish signing in.',
      });
    }

    // Update last login
    await pool.query(
      'UPDATE users SET last_login = CURRENT_TIMESTAMP WHERE id = $1',
      [user.id]
    );

    // Don't send password_hash back to client
    const { password_hash, ...userData } = user;

    const token = signToken(user);

    const csrfToken = issueAuthCookies(res, token);

    // Same as the password path: a patient needs a portal session, not just the JWT.
    const portalSession = await issuePortalSession(pool, user, {
      ip: req.ip,
      userAgent: req.get('user-agent'),
    });

    if (portalSession) issuePortalCookies(res, portalSession.sessionToken, { expiresAt: portalSession.expiresAt, csrfToken });

    res.json({
      message: 'Social login successful',
      token,
      csrfToken,
      user: toCamelCase(userData),
      isNewUser,
      ...(portalSession ? { portalSessionToken: portalSession.sessionToken } : {})
    });

  } catch (error) {
    console.error('Error during social login:', error);
    res.status(500).json({ error: 'Social login failed' });
  }
};

// SEC-20: the legacy endpoint still accepts a provider access token minted in the
// browser, which is the vulnerability itself. It stays enabled by default so clients can
// migrate, but setting AC_DISABLE_LEGACY_SOCIAL_TOKEN=true closes it — that flip is what
// actually completes SEC-20 once every client uses /oauth/*/exchange.
const LEGACY_SOCIAL_DISABLED =
  String(process.env.AC_DISABLE_LEGACY_SOCIAL_TOKEN || '').toLowerCase() === 'true';

const legacySocialGuard = (req, res, next) => {
  if (LEGACY_SOCIAL_DISABLED) {
    return res.status(410).json({
      error: 'This sign-in method has been retired. Please update the app — sign-in now uses the authorization-code flow.',
    });
  }
  next();
};

router.post('/social-login', legacySocialGuard, socialLoginHandler);

// SEC-20: authorization-code exchange (server-side).
//
// The implicit flow hands the provider's ACCESS TOKEN to browser JavaScript and the SPA
// then forwards it here as a login credential — so any XSS can lift a live provider
// token. In the authorization-code flow the browser only ever sees a single-use code,
// which is worthless without the client secret held on the server.
//
// The redeemed token never leaves this process: after exchanging, the request is handed
// to socialLoginHandler unchanged, so every existing protection still applies
// (SEC-07 verified-email linking, SEC-19 canonical-id matching, blocked/pending checks).
//
// Requires AC_GG_CID / AC_GG_CSK, and REACT_APP_GG_CID in the SPA MUST be the same client
// id — a code issued to one client cannot be redeemed by another.
// SEC-20 (Microsoft): same server-side exchange. Uses the Azure app registration's Web
// platform secret (AC_MS_CID / AC_MS_CSK). The 'common' authority is used because the
// registration accepts both organizational and personal Microsoft accounts — the Teams
// telehealth integration keeps using the 'organizations' endpoint on the same app, which
// is unaffected.
router.post('/oauth/microsoft/exchange', async (req, res) => {
  try {
    const { code, redirectUri, codeVerifier } = req.body || {};
    const { accessToken, refreshToken } = await exchangeAuthCode('microsoft', { code, redirectUri, codeVerifier });

    // Delegate to the existing social-login path. providerId is intentionally omitted:
    // SEC-19 resolves the canonical id from the provider itself, never from the client.
    // Preserve the invite token: rebuilding req.body wholesale would drop it, and the
    // staff binding would be silently lost on the code-exchange path.
    req.body = { provider: 'microsoft', providerId: null, accessToken, refreshToken, profileData: {}, inviteToken: (req.body || {}).inviteToken };
    return socialLoginHandler(req, res);
  } catch (err) {
    if (err.statusCode) {
      // providerError is the short OAuth/AADSTS code, set by exchangeAuthCode. It is the
      // difference between "try again" and knowing the client secret is wrong.
      return res.status(err.statusCode).json({
        error: err.message,
        providerError: err.providerError || undefined,
      });
    }
    console.error('Error during microsoft code exchange:', err);
    // A constraint the request broke is the caller's to fix, not a server fault.
    if (sendDbError(res, err, 'Social login failed')) return;
    res.status(500).json({ error: 'Social login failed' });
  }
});

router.post('/oauth/google/exchange', async (req, res) => {
  try {
    const { code, redirectUri } = req.body || {};
    const { accessToken, refreshToken } = await exchangeAuthCode('google', { code, redirectUri });

    // Delegate to the existing social-login path. providerId is intentionally omitted:
    // SEC-19 resolves the canonical id from the provider itself, never from the client.
    req.body = { provider: 'google', providerId: null, accessToken, refreshToken, profileData: {}, inviteToken: (req.body || {}).inviteToken };
    return socialLoginHandler(req, res);
  } catch (err) {
    if (err.statusCode) {
      // providerError is the short OAuth/AADSTS code, set by exchangeAuthCode. It is the
      // difference between "try again" and knowing the client secret is wrong.
      return res.status(err.statusCode).json({
        error: err.message,
        providerError: err.providerError || undefined,
      });
    }
    console.error('Error during google code exchange:', err);
    // A constraint the request broke is the caller's to fix, not a server fault.
    if (sendDbError(res, err, 'Social login failed')) return;
    res.status(500).json({ error: 'Social login failed' });
  }
});

// ── Google / Microsoft sign-in from the mobile app (services/mobileOAuth.js) ──────────
// The server runs the provider sign-in and hands the app a one-time code over its own link;
// the app redeems it with its PKCE verifier and gets exactly what the web sign-in returns.
const mobileOAuth = require('../services/mobileOAuth');
const mobileErrorPage = (res, status, message) => {
  res.status(status).set('Cache-Control', 'no-store')
    .set('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'")
    .type('html').send(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Sign-in · AureonCare</title><style>body{margin:0;font-family:system-ui,sans-serif;background:#0F172A;color:#E2E8F0;display:flex;min-height:100vh;align-items:center;justify-content:center}
.c{max-width:420px;margin:24px;padding:24px;background:#1E293B;border-radius:14px;border-top:4px solid #08B39C}</style></head>
<body><main class="c"><h1 style="font-size:18px;margin-top:0">Sign-in did not complete</h1><p>${String(message).replace(/[&<>"']/g, '')}</p>
<p style="color:#94A3B8">Close this window and go back to the AureonCare app.</p></main></body></html>`);
};

// The exact addresses to register with Google and Microsoft for this server (public facts,
// no secrets): open it in a browser on the server's own address.
router.get('/mobile/oauth/setup', (req, res) => {
  res.set('Cache-Control', 'no-store').json({
    register: {
      google: { where: 'Google Cloud Console > APIs & Services > Credentials > the Web OAuth client > Authorized redirect URIs',
        redirectUri: mobileOAuth.callbackUrl(req, 'google'), configured: mobileOAuth.configured('google') },
      microsoft: { where: 'Microsoft Entra > App registrations > the app > Authentication > Web platform > Redirect URIs',
        redirectUri: mobileOAuth.callbackUrl(req, 'microsoft'), configured: mobileOAuth.configured('microsoft') },
    },
  });
});

router.get('/mobile/oauth/:provider/start', async (req, res) => {
  try {
    const r = await mobileOAuth.start(req.app.locals.pool, req, req.params.provider, {
      redirectUri: req.query.redirect_uri, codeChallenge: req.query.code_challenge, method: req.query.code_challenge_method,
    });
    if (r.error) return mobileErrorPage(res, r.status, r.error);
    res.set('Cache-Control', 'no-store').redirect(302, r.url);
  } catch (err) {
    console.error('[mobile-oauth] start failed:', err.message);
    mobileErrorPage(res, 500, err.code === '42P01' ? 'Mobile sign-in is not set up on this server yet.' : 'Sign-in could not start. Please try again.');
  }
});

router.get('/mobile/oauth/:provider/callback', async (req, res) => {
  try {
    const r = await mobileOAuth.callback(req.app.locals.pool, req, req.params.provider,
      { code: req.query.code, state: req.query.state, error: req.query.error }, exchangeAuthCode);
    if (r.error) return mobileErrorPage(res, r.status, r.error);
    res.set('Cache-Control', 'no-store').redirect(302, r.redirect);
  } catch (err) {
    console.error('[mobile-oauth] callback failed:', err.message);
    mobileErrorPage(res, 500, 'Sign-in could not complete. Please try again.');
  }
});

router.post('/mobile/oauth/redeem', async (req, res) => {
  try {
    const b = req.body || {};
    const r = await mobileOAuth.redeem(req.app.locals.pool, { code: b.code, codeVerifier: b.code_verifier || b.codeVerifier });
    if (r.error) return res.status(r.status).json({ error: r.error });
    // Exactly the web path from here: staff session, patient portal (or invitation
    // accepted), "no account", blocked, pending… all answered the same way.
    req.body = { provider: r.provider, providerId: null, accessToken: r.accessToken, refreshToken: r.refreshToken, profileData: {} };
    return socialLoginHandler(req, res);
  } catch (err) {
    console.error('[mobile-oauth] redeem failed:', err.message);
    if (sendDbError(res, err, 'Social login failed')) return;
    res.status(500).json({ error: 'Social login failed' });
  }
});

// Social self-registration (POST /social-register and the code-exchange
// POST /oauth/:provider/register) was removed with the public sign-up page it served
// (SEC-39). A visitor who signs up has no practice to belong to, so it could never create a
// working account; patients now join through a practice's portal invitation
// (routes/portalInvites.js) and staff through staff invitations (routes/invites.js).

// Link social account to existing user — requires a valid JWT; can only link to own account
// SEC-20: takes a provider token posted by the browser; no screen calls it. Closed with the
// other legacy social routes.
router.post('/link-social-account', authenticate, legacySocialGuard, async (req, res) => {
  try {
    const pool = req.app.locals.pool;
    // userId comes from the verified JWT, not the request body
    const userId = req.user.id;
    const { provider, providerId, accessToken, refreshToken, profileData } = req.body;

    if (!provider || !accessToken) {
      return res.status(400).json({ error: 'Provider and access token are required' });
    }

    // SEC-08: validate the access token with the provider and link ONLY the
    // provider-verified canonical id. Previously the client-supplied providerId
    // was stored unverified, letting a user claim someone else's social identity.
    let verified;
    try {
      verified = await validateSocialToken(provider, accessToken);
    } catch (validationErr) {
      console.log(`[DEBUG sec08-link] token validation failed on link for user ${userId} (${provider})`);
      return res.status(401).json({ error: 'Social provider token validation failed. Please try again.' });
    }
    const canonicalProviderId = verified.providerId;

    // Check if this social account is already linked to another user
    const existingSocialAuth = await pool.query(
      'SELECT * FROM social_auth WHERE provider = $1 AND provider_user_id = $2',
      [provider, canonicalProviderId]
    );

    if (existingSocialAuth.rows.length > 0 && String(existingSocialAuth.rows[0].user_id) !== String(userId)) {
      return res.status(409).json({ error: 'This social account is already linked to another user' });
    }

    // Create or update social auth — both user_id and patient_id hold the same UUID
    await pool.query(`
      INSERT INTO social_auth (user_id, patient_id, provider, provider_user_id, access_token, refresh_token, profile_data)
      VALUES ($1, $1, $2, $3, $4, $5, $6)
      ON CONFLICT (provider, provider_user_id)
      DO UPDATE SET
        user_id = $1,
        patient_id = $1,
        access_token = $4,
        refresh_token = $5,
        profile_data = $6,
        updated_at = CURRENT_TIMESTAMP
    `, [userId, provider, canonicalProviderId, seal(accessToken), seal(refreshToken), JSON.stringify(profileData)]);

    res.json({ message: 'Social account linked successfully' });

  } catch (error) {
    console.error('Error linking social account:', error);
    // A constraint the request broke is the caller's to fix, not a server fault.
    if (sendDbError(res, error, 'Failed to link social account')) return;
    res.status(500).json({ error: 'Failed to link social account' });
  }
});

// Unlink social account — requires a valid JWT; can only unlink own account
router.post('/unlink-social-account', authenticate, async (req, res) => {
  try {
    const pool = req.app.locals.pool;
    // userId comes from the verified JWT, not the request body
    const userId = req.user.id;
    const { provider } = req.body;

    if (!provider) {
      return res.status(400).json({ error: 'Provider is required' });
    }

    const result = await pool.query(
      'DELETE FROM social_auth WHERE user_id = $1 AND provider = $2 RETURNING id',
      [userId, provider]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Social account link not found' });
    }

    res.json({ message: 'Social account unlinked successfully' });

  } catch (error) {
    console.error('Error unlinking social account:', error);
    // A constraint the request broke is the caller's to fix, not a server fault.
    if (sendDbError(res, error, 'Failed to unlink social account')) return;
    res.status(500).json({ error: 'Failed to unlink social account' });
  }
});

// Get linked social accounts for a user — self or admin only
router.get('/social-accounts/:userId', authenticate, async (req, res) => {
  const { userId } = req.params;
  if (req.user.role !== 'admin' && String(req.user.id) !== String(userId)) {
    return res.status(403).json({ error: 'Access denied' });
  }
  try {
    const pool = req.app.locals.pool;

    const result = await pool.query(
      'SELECT id, provider, provider_user_id, created_at FROM social_auth WHERE user_id = $1',
      [userId]
    );

    res.json(result.rows);

  } catch (error) {
    console.error('Error fetching social accounts:', error);
    res.status(500).json({ error: 'Failed to fetch social accounts' });
  }
});

module.exports = router;
