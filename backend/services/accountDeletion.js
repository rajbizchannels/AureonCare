/**
 * Self-service account deletion, for staff (DELETE /api/account) and patients
 * (POST /api/patient-portal/:pid/account/delete). Previewed by GET …/deletion.
 *
 * What goes: the ability to sign in and be contacted. The account row is kept but emptied —
 * email becomes deleted+<id>@deleted.invalid, the password, MFA secret and backup codes and every
 * social sign-in link are removed, status 'deleted' (authenticate refuses it, and token_version is
 * bumped, so every JWT ends at once). Memberships go. In each practice the person belongs to:
 * portal sessions (and their control routing entries), portal access and portal password,
 * notification preferences and WhatsApp alert numbers.
 *
 * What stays: the clinical chart, appointments, invoices and payments (practices must keep them),
 * and a provider row. A staff member's name stays, because the records they wrote must name them;
 * a patient-only account's name is cleared from the account (the chart keeps its own copy).
 *
 * Refused (409, blockers) for the last active admin of a practice, and for a practice's owner (its
 * first admin — there is no owner field) while it has a running paid subscription.
 */
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const lockout = require('./loginLockout');
const { withTenant } = require('../db/tenantClient');
const { logPlatformAction } = require('./platformAudit');
const { validateSocialToken } = require('../utils/socialTokenValidator');

const CONFIRM_PHRASE = 'DELETE MY ACCOUNT';
const SAFE_SCHEMA = /^[a-z_][a-z0-9_]*$/;

const DELETES = [
  'Your sign-in: email address, password, two-factor secret and backup codes',
  'Google and Microsoft sign-in links',
  'Your access to every practice (memberships) and every patient portal',
  'Open portal and app sessions — you are signed out everywhere at once',
  'Notification preferences and WhatsApp alert numbers',
];
const KEEPS = [
  'Medical records (your chart), appointments, invoices and payments — practices must keep these by law',
  'Your name on records you wrote, if you are staff (patient-only accounts have the name removed from the account)',
  'A provider listing row, without sign-in, where you were a provider',
  'Audit entries recording the deletion',
  'Encrypted backups, which roll over and are erased within 30 days',
];

const err = (status, message, extra = {}) => Object.assign(new Error(message), { statusCode: status, body: { error: message, ...extra } });

async function accountOf(pool, personId) {
  const { rows: [u] } = await pool.query('SELECT * FROM public.users WHERE id::text = $1::text', [personId]);
  return u || null;
}

/** The practices this person belongs to: memberships, the account's own practice, and `extra`. */
async function practicesOf(pool, personId, extraPracticeIds = []) {
  const { rows } = await pool.query(
    `SELECT DISTINCT p.id AS practice_id, p.name AS practice_name, t.id AS tenant_id, t.schema_name
       FROM public.practices p
       LEFT JOIN control.tenants t ON t.practice_id = p.id
      WHERE p.id IN (
        SELECT practice_id FROM public.memberships WHERE user_id::text = $1::text
        UNION SELECT practice_id FROM public.users WHERE id::text = $1::text AND practice_id IS NOT NULL
        UNION SELECT unnest($2::uuid[]))`,
    [personId, extraPracticeIds.filter(Boolean)]);
  return rows;
}

/** Why this account cannot be deleted now (empty when it can). */
async function blockersFor(pool, personId) {
  const blockers = [];
  const { rows: adminOf } = await pool.query(
    `SELECT m.practice_id, p.name AS practice_name FROM public.memberships m JOIN public.practices p ON p.id = m.practice_id
      WHERE m.user_id::text = $1::text AND m.role = 'admin' AND m.status = 'active'`, [personId]);
  for (const a of adminOf) {
    const { rows: [o] } = await pool.query(
      `SELECT count(*)::int AS n FROM public.memberships m JOIN public.users u ON u.id = m.user_id
        WHERE m.practice_id = $1 AND m.role = 'admin' AND m.status = 'active' AND COALESCE(u.status, 'active') = 'active'
          AND m.user_id::text <> $2::text`, [a.practice_id, personId]);
    if (!o.n) {
      blockers.push({ code: 'last_admin', practiceId: a.practice_id, practiceName: a.practice_name,
        message: `You are the only administrator of ${a.practice_name}. Make someone else an administrator first.` });
    }
    // The owner: the practice's first admin (there is no owner field).
    const { rows: [first] } = await pool.query(
      `SELECT user_id FROM public.memberships WHERE practice_id = $1 AND role = 'admin' ORDER BY created_at ASC, user_id ASC LIMIT 1`, [a.practice_id]);
    if (first && String(first.user_id) === String(personId)) {
      let paid = false;
      try {
        const { rows: subs } = await pool.query(
          `SELECT 1 FROM control.subscriptions s LEFT JOIN public.subscription_plans sp ON sp.id = s.plan_id
            WHERE s.practice_id = $1 AND s.status IN ('active', 'trialing')
              AND (COALESCE(sp.price, 0) > 0 OR COALESCE(sp.base_price_per_provider, 0) > 0 OR COALESCE(sp.extra_provider_price, 0) > 0)
            LIMIT 1`, [a.practice_id]);
        paid = subs.length > 0;
      } catch (e) { if (e.code !== '42P01') throw e; }
      if (paid) {
        blockers.push({ code: 'owner_subscription', practiceId: a.practice_id, practiceName: a.practice_name,
          message: `You own ${a.practice_name}, which has a running paid subscription. Cancel the subscription or hand the practice over first.` });
      }
    }
  }
  return blockers;
}

async function preview(pool, personId) {
  const blockers = await blockersFor(pool, personId);
  return { canDelete: blockers.length === 0, blockers, confirmPhrase: CONFIRM_PHRASE, deletes: DELETES, keeps: KEEPS };
}

/**
 * Checks the confirm phrase and a fresh proof of identity. Throws 400/401/423.
 *   email        the address lockout is counted against
 *   hashes       password hashes that may match (account password, portal password)
 *   body.provider + accessToken (web), or body.mobileCode + codeVerifier (app: a fresh Google or
 *   Microsoft sign-in through the server's broker) prove a social account instead of a password
 */
async function verify(pool, body, { email, hashes, personId, scope }) {
  const b = body || {};
  if (String(b.confirm || '').trim() !== CONFIRM_PHRASE) {
    throw err(400, `Type ${CONFIRM_PHRASE} to confirm.`, { field: 'confirm' });
  }
  const lock = await lockout.status(pool, scope, email);
  if (lock.locked) throw err(423, lock.message, { locked: true });
  // The app confirms a Google/Microsoft account by signing in again through the server's broker
  // (services/mobileOAuth.js): it sends the one-time handoff code and its PKCE verifier, never a token.
  if (b.mobileCode && b.codeVerifier) {
    const r = await require('./mobileOAuth').redeem(pool, { code: b.mobileCode, codeVerifier: b.codeVerifier });
    if (r.error) throw err(401, 'That sign-in could not be confirmed. Please sign in with it again.');
    b.provider = r.provider; b.accessToken = r.accessToken;
  }
  if (b.provider && b.accessToken) {
    let verified;
    try { verified = await validateSocialToken(b.provider, b.accessToken); } catch (_) { verified = null; }
    const ok = verified && (await pool.query(
      `SELECT 1 FROM public.social_auth WHERE provider = $1
          AND (provider_user_id = $2 OR ($1 = 'microsoft' AND provider_user_id LIKE $2 || '.%'))
          AND (user_id::text = $3::text OR patient_id::text = $3::text) LIMIT 1`,
      [b.provider, verified.providerId, personId])).rows.length > 0;
    if (!ok) throw err(401, 'That sign-in could not be confirmed for this account. Please sign in with it again.');
    return;
  }
  if (!b.password) throw err(400, 'Enter your password to confirm.', { field: 'password' });
  let ok = false;
  for (const h of hashes.filter(Boolean)) {
    if (await bcrypt.compare(String(b.password), h)) { ok = true; break; }
  }
  if (!hashes.filter(Boolean).length) await bcrypt.compare(String(b.password), '$2a$12$C6UzMDM.H6dfI/f/IKcEeO3z8kU0m9Yb0aH3mHqz9uJm8lTgqQG0K');
  if (!ok) {
    const f = await lockout.recordFailure(pool, scope, email, 'That password is not correct.');
    throw err(f.locked ? 423 : 401, f.message, f.locked ? { locked: true } : {});
  }
  await lockout.clear(pool, scope, email);
}

async function sendConfirmation(email, firstName) {
  if (!email || /@deleted\.invalid$/i.test(email)) return;
  try {
    const notify = require('./notificationService');
    const html = notify.buildEmailHtml('Your account has been deleted', '#64748B',
      notify.escapeHtml(`Dear ${firstName || 'there'},`),
      notify.escapeHtml('Your AureonCare account has been deleted as you asked. You can no longer sign in, and you will receive no further messages at this address from your account. Practices keep the medical and billing records they are required to keep. If you did not ask for this, contact privacy@aureoncare.tech.'),
      '', null);
    await notify.sendEmail(email, 'Your account has been deleted', html);
  } catch (e) { console.error('[account-deletion] confirmation email failed:', e.message); }
}

/**
 * Deletes the account. `kind` 'staff' | 'patient'. Returns { deleted: true, message }.
 * The caller has already run verify() and checked blockers.
 */
async function performDeletion(pool, personId, { kind, extraPracticeIds = [], ip = null, oldEmail = null, firstName = null }) {
  const account = await accountOf(pool, personId);
  const practices = await practicesOf(pool, personId, extraPracticeIds);
  const staffRoles = account ? (await pool.query(
    `SELECT 1 FROM public.memberships WHERE user_id::text = $1::text AND role <> 'patient' LIMIT 1`, [personId])).rows.length > 0 : false;
  const staff = kind === 'staff' || staffRoles || (account && account.role && account.role !== 'patient');
  const email = oldEmail || (account && account.email) || null;

  // Confirmation to the old address, before it is replaced.
  await sendConfirmation(email, firstName || (account && account.first_name));

  // Each practice: sessions (and their routing), portal access, notification choices, WhatsApp
  // numbers; then an audit entry there.
  for (const p of practices) {
    if (!p.schema_name || !SAFE_SCHEMA.test(p.schema_name)) continue;
    try {
      await withTenant(pool, p.schema_name, async (c) => {
        const has = async (t) => (await c.query('SELECT to_regclass($1) AS t', [t])).rows[0].t;
        if (await has('patient_portal_sessions')) {
          const { rows: sess } = await c.query('DELETE FROM patient_portal_sessions WHERE patient_id::text = $1::text RETURNING session_token', [personId]);
          for (const s of sess) {
            try { await c.query('SELECT control.forget_portal_session($1)', [s.session_token]); } catch (e) { /* routing optional */ }
          }
        }
        if (await has('patients')) {
          await c.query('UPDATE patients SET portal_enabled = false, portal_password_hash = NULL, updated_at = now() WHERE id::text = $1::text', [personId]);
        }
        if (await has('notification_preferences')) await c.query('DELETE FROM notification_preferences WHERE patient_id::text = $1::text', [personId]);
        if (await has('staff_notification_preferences')) await c.query('DELETE FROM staff_notification_preferences WHERE user_id::text = $1::text', [personId]);
        if (await has('whatsapp_contacts')) await c.query('DELETE FROM whatsapp_contacts WHERE person_id::text = $1::text', [personId]);
        if (await has('audit_logs')) {
          await c.query(
            `INSERT INTO audit_logs (user_id, user_role, ip_address, action_type, resource_type, resource_name, resource_id,
                                     action_description, module, patient_id, status, metadata)
             VALUES ($1, $2, $3, 'delete', 'user_account', 'Account', $7, $4, 'Account', $5, 'success', $6::jsonb)`,
            [personId, staff ? 'staff' : 'patient', ip,
             'The account holder deleted their own account. Records are kept; sign-in, portal access and contact preferences were removed.',
             staff ? null : personId, JSON.stringify({ self_service: true, kind: staff ? 'staff' : 'patient' }), String(personId)]);
        }
      });
    } catch (e) {
      console.error(`[account-deletion] cleanup in ${p.schema_name} failed:`, e.message);
    }
  }

  // The shared account.
  await pool.query('DELETE FROM public.social_auth WHERE user_id::text = $1::text OR patient_id::text = $1::text', [personId]);
  // Phones registered for push notifications stop receiving them (migration 133).
  await pool.query(`UPDATE public.push_devices SET disabled_at = now(), disabled_reason = 'account_deleted'
                     WHERE user_id::text = $1::text AND disabled_at IS NULL`, [personId]).catch(() => undefined);
  if (account) {
    await pool.query(
      `UPDATE public.users SET
          email = $2, password_hash = NULL, reset_token = NULL, reset_token_expires = NULL,
          mfa_secret = NULL, mfa_backup_codes = '{}', mfa_enabled = false,
          status = 'deleted', deleted_at = now(), token_version = COALESCE(token_version, 0) + 1,
          first_name = CASE WHEN $3 THEN first_name ELSE '' END,
          last_name = CASE WHEN $3 THEN last_name ELSE '' END,
          name = CASE WHEN $3 THEN name ELSE NULL END,
          phone = CASE WHEN $3 THEN phone ELSE NULL END,
          avatar = CASE WHEN $3 THEN avatar ELSE NULL END,
          updated_at = now()
        WHERE id::text = $1::text`,
      [personId, `deleted+${personId}@deleted.invalid`, Boolean(staff)]);
  }
  await pool.query('DELETE FROM public.memberships WHERE user_id::text = $1::text', [personId]);

  await logPlatformAction(pool, {
    action: 'account.self_deleted', targetType: 'user', targetId: String(personId), actorType: 'tenant_user',
    actorLabel: staff ? 'staff' : 'patient', ip,
    tenantId: (practices[0] && practices[0].tenant_id) || null,
    detail: { kind: staff ? 'staff' : 'patient', practices: practices.length, ref: crypto.createHash('sha256').update(String(personId)).digest('hex').slice(0, 12) },
  });
  return { deleted: true, message: 'Your account has been deleted. You have been signed out everywhere.' };
}

module.exports = { CONFIRM_PHRASE, DELETES, KEEPS, preview, blockersFor, verify, performDeletion, accountOf, err };
