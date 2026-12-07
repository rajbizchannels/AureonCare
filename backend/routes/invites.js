// Staff invites — how a colleague joins an existing practice.
//
// This closes the gap where an OAuth-created account was never bound to a practice: such
// a user had practice_id NULL, resolved to the `public` schema (which holds no tenant
// tables after the SEC-05 cutover) and hit fail-closed guards everywhere. The invite
// carries the practice, so accepting it — by password OR by Google/Microsoft — creates the
// user with practice_id already set.
//
// Only the SHA-256 of the token is stored, so a database leak yields no usable invites.

const express = require('express');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const rateLimit = require('express-rate-limit');
const { authenticate, authorize } = require('../middleware/auth');
const { storeFor } = require('../middleware/rateLimitStore');
const { checkNewPassword, BCRYPT_COST } = require('../utils/passwordPolicy');
const { sendEmail } = require('../services/notificationService');
const { renderStaffInviteEmail } = require('../services/emailTemplates');
const { sendDbError } = require('../utils/dbErrors');
const { shorten } = require('../services/shortLinks');

const router = express.Router();

/**
 * Mail the invite to the person being invited.
 *
 * The link is the whole message — it carries the one-time token, and the token exists
 * nowhere else, so this mail cannot be regenerated later. That is why the caller reports
 * the send result to the admin instead of assuming it worked: a silently dropped invite
 * means a colleague who is simply never onboarded, with nothing on screen to say so.
 */
async function sendInviteEmail({ to, practiceName, inviterName, role, inviteUrl, expiresAt }) {
  const product = process.env.AC_CLN || 'AureonCare';
  const html = renderStaffInviteEmail({ practiceName, inviterName, role, inviteUrl, expiresAt });
  return sendEmail(to, `You have been invited to join ${practiceName} on ${product}`, html);
}

const hashToken = (t) => crypto.createHash('sha256').update(String(t)).digest('hex');

const acceptLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many attempts. Please try again later.' },
  store: storeFor('invite-accept'),
});

/**
 * Look up a usable invite by its raw token. Returns null for anything not currently
 * redeemable — unknown, revoked, already accepted, or expired — so callers cannot tell
 * those cases apart.
 */
async function findUsableInvite(pool, token) {
  if (!token || typeof token !== 'string') return null;
  const { rows } = await pool.query(
    `SELECT i.*, p.name AS practice_name
       FROM public.staff_invites i
       JOIN public.practices p ON p.id = i.practice_id
      WHERE i.token_hash = $1 AND i.status = 'pending' AND i.expires_at > now()`,
    [hashToken(token)]
  );
  return rows[0] || null;
}

/** Mark an invite accepted, but only if it is still pending — one redemption, ever. */
async function claimInvite(client, inviteId, userId) {
  const { rowCount } = await client.query(
    `UPDATE public.staff_invites
        SET status='accepted', accepted_by=$2, accepted_at=now()
      WHERE id=$1 AND status='pending' AND expires_at > now()`,
    [inviteId, userId]
  );
  return rowCount === 1;
}

/**
 * Adopt an UNBOUND account (practice_id NULL) for an invite.
 *
 * Such accounts were made by the old self-registration page and the old social sign-in
 * (SEC-39) and can reach nothing: no practice, no chart, and they never appear in User
 * Management, so no admin can remove them. Without this, the email they hold could never
 * be invited ("A user with that email already exists").
 *
 * The person redeeming the invite has proved they control the address (they hold the
 * emailed token, or a provider-verified email matching it). Anything attached to the old
 * account BEFORE that proof is not trusted: a pre-registered account could carry someone
 * else's Google/Microsoft identity (account pre-hijacking). So every social link is
 * removed (except `keepSocialId`, the identity redeeming right now) and token_version is
 * bumped so no earlier session survives.
 *
 * Only ever fills a NULL practice — an invite never moves a user between practices.
 * Returns the updated user row, or null if the account is not (or no longer) unbound or
 * the invite was already used. Run inside the caller's transaction.
 */
async function adoptUnboundAccount(client, userId, invite, { passwordHash, firstName, lastName, keepSocialId } = {}) {
  const { rows } = await client.query(
    `UPDATE public.users
        SET practice_id   = $2,
            role          = $3,
            status        = 'active',
            password_hash = COALESCE($4, password_hash),
            first_name    = COALESCE(NULLIF($5, ''), first_name),
            last_name     = COALESCE(NULLIF($6, ''), last_name),
            token_version = COALESCE(token_version, 0) + 1,
            updated_at    = NOW()
      WHERE id = $1 AND practice_id IS NULL
      RETURNING *`,
    [userId, invite.practice_id, invite.role, passwordHash || null, firstName || '', lastName || '']
  );
  if (!rows[0]) return null;
  await client.query(
    `DELETE FROM public.social_auth
      WHERE (user_id = $1 OR patient_id = $1) AND ($2::uuid IS NULL OR id <> $2::uuid)`,
    [userId, keepSocialId || null]
  );
  if (!(await claimInvite(client, invite.id, userId))) return null;
  return rows[0];
}

/**
 * Phase 1: add the inviting practice to an EXISTING account (someone who already works at
 * another practice). The caller has proved the person controls the account — its
 * password, or a provider-verified email matching the invite. The new practice becomes
 * where they start next. Returns the updated user row, or null if the invite was used.
 */
async function addMembershipFromInvite(client, userId, invite) {
  if (!(await claimInvite(client, invite.id, userId))) return null;
  await client.query(
    `INSERT INTO public.memberships (user_id, practice_id, role, last_used_at) VALUES ($1, $2, $3, now())
     ON CONFLICT (user_id, practice_id) DO UPDATE SET role = EXCLUDED.role, status = 'active', updated_at = now(), last_used_at = now()`,
    [userId, invite.practice_id, invite.role]);
  const { rows: [u] } = await client.query(
    `UPDATE public.users SET practice_id = $2, role = $3, updated_at = NOW() WHERE id = $1 RETURNING *`,
    [userId, invite.practice_id, invite.role]);
  return u;
}

// ── Admin: create and manage invites ─────────────────────────────────────────

/**
 * Create (or re-issue) a staff invitation and email it. Used by the Invite dialog and by
 * approving an "Ask to join" request from the practice's profile page.
 * @returns {{ status: number, body: object }}
 */
async function createStaffInvite(pool, { email, practiceId, role, invitedBy, inviterName }) {
  const cleanEmail = String(email || '').trim().toLowerCase();
  const inviteRole = ['admin', 'doctor', 'staff', 'nurse'].includes(role) ? role : 'staff';
  // An existing account blocks the invite only when it belongs to a practice. An unbound
  // one (practice_id NULL, left by the old self-registration) is adopted on acceptance —
  // see adoptUnboundAccount — so it no longer locks the address out for good.
  // Phase 1: someone who already works at ANOTHER practice can be invited too — accepting
  // adds this practice to their account. Only a membership HERE blocks the invite.
  const dup = await pool.query(
    `SELECT u.id, u.practice_id,
            EXISTS (SELECT 1 FROM public.memberships m WHERE m.user_id = u.id AND m.practice_id = $2 AND m.status = 'active') AS member_here
       FROM public.users u WHERE LOWER(u.email) = $1`, [cleanEmail, practiceId]);
  if (dup.rows.length && dup.rows[0].member_here) {
    return { status: 409, body: { error: 'That person already has an account in your practice. Find them in User Management.' } };
  }
  const existingAccount = Boolean(dup.rows.length && dup.rows[0].practice_id);

  // Supersede any outstanding invite for the same address at this practice.
  await pool.query(
    `UPDATE public.staff_invites SET status='revoked'
      WHERE LOWER(email)=$1 AND practice_id=$2 AND status='pending'`,
    [cleanEmail, practiceId]
  );

  const token = crypto.randomBytes(32).toString('base64url');
  const { rows } = await pool.query(
    `INSERT INTO public.staff_invites (token_hash, email, practice_id, role, invited_by)
     VALUES ($1,$2,$3,$4,$5)
     RETURNING id, email, role, status, expires_at, created_at`,
    [hashToken(token), cleanEmail, practiceId, inviteRole, invitedBy || null]
  );

  const base = (process.env.FRONTEND_URL || 'http://localhost:3000').split(',')[0].trim().replace(/\/$/, '');
  // Short link on our own domain; it stops working when the invite expires.
  const inviteUrl = await shorten(`${base}/accept-invite?token=${token}`,
    { expiresAt: rows[0].expires_at, kind: 'staff-invite' });

  const practice = await pool.query('SELECT name FROM public.practices WHERE id = $1', [practiceId]);
  const delivery = await sendInviteEmail({
    to: cleanEmail,
    practiceName: (practice.rows[0] && practice.rows[0].name) || process.env.AC_CLN || 'AureonCare',
    inviterName: inviterName || null,
    role: inviteRole,
    inviteUrl,
    expiresAt: rows[0].expires_at,
  });

  // The raw token is returned exactly once, here. It is not stored and cannot be
  // recovered — a lost invite must be reissued. The link is still returned even when the
  // mail went out, so an admin can hand it over directly if the invitee never sees it.
  return {
    status: 201,
    body: {
      ...rows[0],
      existingAccount,
      inviteUrl,
      emailed: delivery.sent,
      emailError: delivery.sent ? undefined : delivery.reason,
      // Shown to the practice admin who created the invite — they are the only person who
      // can act on a mail-server rejection, and without it the failure is undiagnosable
      // from anywhere but the server log.
      emailErrorDetail: delivery.sent ? undefined : delivery.detail,
    },
  };
}

router.post('/', authenticate, authorize('admin'), async (req, res) => {
  const pool = req.app.locals.pool;
  const { email, role } = req.body || {};
  const cleanEmail = String(email || '').trim().toLowerCase();

  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(cleanEmail)) {
    return res.status(400).json({ error: 'A valid email address is required' });
  }
  // An admin with no practice cannot bind anyone to one — fail closed rather than minting
  // an invite that would create another unbound user.
  if (!req.user.practiceId) {
    return res.status(403).json({ error: 'Your account is not linked to a practice.' });
  }
  const inviteRole = ['admin', 'doctor', 'staff', 'nurse'].includes(role) ? role : 'staff';

  try {
    const out = await createStaffInvite(pool, {
      email: cleanEmail, practiceId: req.user.practiceId, role: inviteRole, invitedBy: req.user.id,
      inviterName: [req.user.firstName, req.user.lastName].filter(Boolean).join(' ') || req.user.email,
    });
    res.status(out.status).json(out.body);
  } catch (err) {
    console.error('[invites] create error:', err);
    // A constraint the request broke is the caller's to fix, not a server fault.
    if (sendDbError(res, err, 'Failed to create invite')) return;
    res.status(500).json({ error: 'Failed to create invite' });
  }
});

router.get('/', authenticate, authorize('admin'), async (req, res) => {
  if (!req.user.practiceId) return res.json([]);
  try {
    const { rows } = await req.app.locals.pool.query(
      `SELECT id, email, role, status, expires_at, created_at, accepted_at
         FROM public.staff_invites WHERE practice_id = $1 ORDER BY created_at DESC LIMIT 200`,
      [req.user.practiceId]
    );
    res.json(rows);
  } catch (err) {
    console.error('[invites] list error:', err);
    res.status(500).json({ error: 'Failed to list invites' });
  }
});

router.delete('/:id', authenticate, authorize('admin'), async (req, res) => {
  if (!req.user.practiceId) return res.status(403).json({ error: 'Your account is not linked to a practice.' });
  try {
    // Scoped to the caller's practice: an admin cannot revoke another clinic's invite.
    const { rowCount } = await req.app.locals.pool.query(
      `UPDATE public.staff_invites SET status='revoked'
        WHERE id=$1 AND practice_id=$2 AND status='pending'`,
      [req.params.id, req.user.practiceId]
    );
    if (!rowCount) return res.status(404).json({ error: 'Invite not found' });
    res.json({ success: true });
  } catch (err) {
    console.error('[invites] revoke error:', err);
    // A constraint the request broke is the caller's to fix, not a server fault.
    if (sendDbError(res, err, 'Failed to revoke invite')) return;
    res.status(500).json({ error: 'Failed to revoke invite' });
  }
});

// ── Public: inspect and accept ───────────────────────────────────────────────

/** What the accept page shows before asking for a password. Deliberately minimal. */
router.get('/lookup/:token', acceptLimiter, async (req, res) => {
  try {
    const invite = await findUsableInvite(req.app.locals.pool, req.params.token);
    if (!invite) return res.status(404).json({ error: 'This invite is no longer valid.' });
    // existingAccount: the address already has an AureonCare account at another practice —
    // accepting adds this practice to it (with its own password, or Google/Microsoft).
    const { rows } = await req.app.locals.pool.query(
      'SELECT practice_id, (password_hash IS NOT NULL) AS has_password FROM public.users WHERE LOWER(email) = $1', [invite.email]);
    const existing = rows[0] && rows[0].practice_id ? rows[0] : null;
    res.json({ email: invite.email, role: invite.role, practiceName: invite.practice_name,
      existingAccount: Boolean(existing), hasPassword: Boolean(existing && existing.has_password) });
  } catch (err) {
    console.error('[invites] lookup error:', err);
    res.status(500).json({ error: 'Failed to check invite' });
  }
});

/**
 * Accept with a password. The account is created with practice_id from the INVITE, never
 * from anything the client sent.
 */
router.post('/accept', acceptLimiter, async (req, res) => {
  const pool = req.app.locals.pool;
  const { token, password, firstName, lastName } = req.body || {};
  // Phase 1: an existing account (another practice) accepts with its CURRENT password,
  // which is checked, not replaced — so the new-password rules do not apply to it.
  {
    const inv = await findUsableInvite(pool, token);
    if (inv) {
      const { rows: [acct] } = await pool.query(
        'SELECT id, practice_id, password_hash FROM public.users WHERE LOWER(email) = $1', [inv.email]);
      if (acct && acct.practice_id) {
        if (!acct.password_hash) {
          return res.status(409).json({ error: 'This account signs in with Google or Microsoft. Use that button to accept the invitation.' });
        }
        if (!password || !(await bcrypt.compare(String(password), acct.password_hash))) {
          return res.status(401).json({ error: 'That is not the password for your existing AureonCare account.' });
        }
        const c = await pool.connect();
        try {
          await c.query('BEGIN');
          const u = await addMembershipFromInvite(c, acct.id, inv);
          if (!u) { await c.query('ROLLBACK'); return res.status(409).json({ error: 'This invite has already been used.' }); }
          await c.query('COMMIT');
          return res.status(201).json({ success: true, addedToPractice: true,
            user: { id: u.id, email: u.email, first_name: u.first_name, last_name: u.last_name, role: u.role } });
        } catch (e) {
          await c.query('ROLLBACK').catch(() => {});
          throw e;
        } finally { c.release(); }
      }
    }
  }
  const pw = await checkNewPassword(password);
  if (!pw.valid) return res.status(400).json({ error: pw.message });

  const client = await pool.connect();
  try {
    const invite = await findUsableInvite(pool, token);
    if (!invite) return res.status(404).json({ error: 'This invite is no longer valid.' });

    await client.query('BEGIN');
    const hash = await bcrypt.hash(password, BCRYPT_COST);
    const dup = await client.query(
      'SELECT id, practice_id FROM public.users WHERE LOWER(email) = $1 FOR UPDATE', [invite.email]);
    if (dup.rows.length) {
      // An unbound leftover account is taken over by the person who holds the invite.
      const adopted = !dup.rows[0].practice_id
        ? await adoptUnboundAccount(client, dup.rows[0].id, invite, { passwordHash: hash, firstName, lastName })
        : null;
      if (!adopted) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'An account with that email already exists. Please sign in.' });
      }
      await client.query('COMMIT');
      // The adopted account may already have a chart or provider record: names follow it.
      await require('../services/identitySync').propagateIdentity(pool, adopted.id,
        { first_name: adopted.first_name, last_name: adopted.last_name }, { skip: { user: true } })
        .catch((e) => console.error('[invites] identity sync failed:', e.message));
      const { id, email, first_name, last_name, role } = adopted;
      return res.status(201).json({ success: true, user: { id, email, first_name, last_name, role } });
    }

    const { rows } = await client.query(
      `INSERT INTO public.users
         (id, email, first_name, last_name, role, status, password_hash, practice_id, created_at)
       VALUES (gen_random_uuid(), $1, $2, $3, $4, 'active', $5, $6, NOW())
       RETURNING id, email, first_name, last_name, role`,
      // users.first_name / last_name are NOT NULL.
      [invite.email, firstName || '', lastName || '', invite.role, hash, invite.practice_id]
    );
    if (!(await claimInvite(client, invite.id, rows[0].id))) {
      // Someone redeemed it between the lookup and here.
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'This invite has already been used.' });
    }
    await client.query('COMMIT');
    res.status(201).json({ success: true, user: rows[0] });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('[invites] accept error:', err);
    // A constraint the request broke is the caller's to fix, not a server fault.
    if (sendDbError(res, err, 'Failed to accept invite')) return;
    res.status(500).json({ error: 'Failed to accept invite' });
  } finally {
    client.release();
  }
});

module.exports = { router, findUsableInvite, claimInvite, adoptUnboundAccount, addMembershipFromInvite, createStaffInvite, hashToken };
