// SEC-05 Model D — Step S10: control-plane console API (/api/platform).
//
// Super-admin surface, isolated from the tenant app. Operators authenticate against
// control.operators (separate secret), manage the tenant fleet and subscriptions, and
// have NO standing access to tenant PHI — reading a tenant's data requires an explicit,
// time-boxed, justified break-glass session, and every action is written to the
// append-only control.audit_log.

const express = require('express');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const rateLimit = require('express-rate-limit');
const { storeFor } = require('../middleware/rateLimitStore');
let speakeasy;
try { speakeasy = require('speakeasy'); } catch (_) { speakeasy = null; } // MFA optional if lib absent

// Express 4 does not catch rejections from `async` handlers: an unhandled rejection
// terminates the PROCESS, taking the clinical application down with it — a single missing
// column here would 500 the console and then kill the API for every patient-facing screen.
// Most handlers in this file were written without try/catch, so rather than rely on each
// one remembering, every handler registered on this router is wrapped once, here.
const baseRouter = express.Router();
const wrapHandler = (h) =>
  (typeof h === 'function' && h.length < 4
    ? (req, res, next) => { try { return Promise.resolve(h(req, res, next)).catch(next); } catch (e) { return next(e); } }
    : h);
const router = new Proxy(baseRouter, {
  get(target, prop, recv) {
    const orig = Reflect.get(target, prop, recv);
    if (typeof orig === 'function' && ['get', 'post', 'put', 'patch', 'delete', 'use', 'all'].includes(prop)) {
      return (...args) => orig.call(target, ...args.map(wrapHandler));
    }
    return typeof orig === 'function' ? orig.bind(target) : orig;
  },
});
const { signPlatformToken, requirePlatformAdmin, requireSecret, requireOperatorRole } = require('../middleware/platformAuth');
const { logPlatformAction } = require('../services/platformAudit');
const { withTenant } = require('../db/tenantClient');
const { BCRYPT_COST, checkNewPassword } = require('../utils/passwordPolicy');
const { invalidateEntitlements } = require('../services/entitlements');
const { provisionTenant } = require('../services/tenantProvisioning');
const billing = require('../services/platformBilling');
const planPricing = require('../services/planPricing'); // platform catalogue -> Stripe and practices
const ledger = require('../services/billingLedger');
const subscriptionChanges = require('../services/subscriptionChanges');
const { issuePlatformCookies, clearPlatformCookies } = require('../utils/authCookies');
const { sendDbError } = require('../utils/dbErrors');

const clientIp = (req) => req.ip || req.headers['x-forwarded-for'] || req.connection?.remoteAddress || null;

// ── Operator login (rate limited) ─────────────────────────────────────────────
const loginLimiter = rateLimit({
  store: storeFor('platform-login'),  // SEC-21: shared across instances
  windowMs: 15 * 60 * 1000, max: 10, standardHeaders: true, legacyHeaders: false,
  handler: (req, res) => res.status(429).json({ error: 'Too many attempts. Try again later.' }),
});

router.post('/login', loginLimiter, async (req, res) => {
  try {
    requireSecret();
    const pool = req.app.locals.pool;
    const { email, password, mfaCode } = req.body || {};
    if (!email || !password) return res.status(400).json({ error: 'Email and password are required' });

    const { rows } = await pool.query(
      'SELECT * FROM control.operators WHERE email = $1',
      [String(email).toLowerCase()]
    );
    const op = rows[0];
    // Constant-ish time: always run a compare (dummy when the operator is absent).
    const hash = op ? op.password_hash : '$2a$12$C6UzMDM.H6dfI/f/IKcEeO3z8kU0m9Yb0aH3mHqz9uJm8lTgqQG0K';
    const ok = await bcrypt.compare(password, hash);
    if (!op || !ok || op.status !== 'active') {
      return res.status(401).json({ error: 'Invalid credentials' });
    }
    if (op.mfa_enabled) {
      if (!speakeasy) return res.status(500).json({ error: 'MFA required but unavailable on server' });
      const valid = mfaCode && speakeasy.totp.verify({ secret: op.mfa_secret, encoding: 'base32', token: String(mfaCode), window: 1 });
      if (!valid) return res.status(401).json({ error: 'Valid MFA code required' });
    }

    // Bookkeeping only: a failure here (e.g. grant missing, see migration 097) must not block sign-in.
    try {
      await pool.query('UPDATE control.operators SET last_login = now() WHERE id = $1', [op.id]);
    } catch (e) {
      console.error('Operator last_login update failed (login continues):', e.message);
    }
    const token = signPlatformToken(op);
    await logPlatformAction(pool, { operatorId: op.id, action: 'operator.login', targetType: 'operator', targetId: op.id, ip: clientIp(req) });
    // Deliver the session as an HttpOnly cookie scoped to /api/platform so the console
    // never holds the token in JS-readable storage; csrfToken is echoed in X-CSRF-Token.
    const csrfToken = issuePlatformCookies(res, token);
    res.json({
      token,
      csrfToken,
      // Same shape as GET /me: the console renders its header and the alert toggle from
      // whichever of the two it happens to have, so they must not disagree.
      operator: {
        id: op.id, email: op.email, name: op.name, role: op.role,
        mfaEnabled: op.mfa_enabled,
        notifyPlatformEvents: op.notify_platform_events !== false,
      },
    });
  } catch (e) {
    if (e.statusCode === 503) return res.status(503).json({ error: e.message });
    console.error('Operator login error:', e);
    // A constraint the request broke is the caller's to fix, not a server fault.
    if (sendDbError(res, e, 'Login failed')) return;
    res.status(500).json({ error: 'Login failed' });
  }
});

// Everything below requires an authenticated operator.
router.use(requirePlatformAdmin);

// AureonCare's own books: double-entry ledger, invoices, payments, credit notes, reports.
router.use('/ledger', require('./platformLedger'));
// Licences for practices that run AureonCare on their own computer (the desktop installer).
router.use('/licences', require('./platformLicences'));

// Sign out: clear the operator cookies. Bumping token_version would additionally revoke
// every device for this operator; that is deliberately a separate admin action.
router.post('/logout', async (req, res) => {
  clearPlatformCookies(res);
  await logPlatformAction(req.app.locals.pool, {
    operatorId: req.operator.id, action: 'operator.logout',
    targetType: 'operator', targetId: req.operator.id, ip: clientIp(req),
  });
  res.json({ message: 'Signed out' });
});

// Who am I — lets the console restore its session after a reload without storing anything.
router.get('/me', async (req, res) => {
  const { rows } = await req.app.locals.pool.query(
    'SELECT notify_platform_events FROM control.operators WHERE id = $1', [req.operator.id]);
  res.json({
    operator: { ...req.operator, notifyPlatformEvents: rows[0] ? rows[0].notify_platform_events : true },
  });
});

/** Each operator controls their own alert preference; nobody sets it for anyone else. */
router.put('/me/notifications', async (req, res) => {
  const { enabled } = req.body || {};
  if (typeof enabled !== 'boolean') return res.status(400).json({ error: 'enabled must be true or false' });
  await req.app.locals.pool.query(
    'UPDATE control.operators SET notify_platform_events = $2, updated_at = now() WHERE id = $1',
    [req.operator.id, enabled]);
  res.json({ notifyPlatformEvents: enabled });
});

/** What has been emailed, and to whom — the evidence half of the alerting. */
router.get('/notifications', async (req, res) => {
  const { rows } = await req.app.locals.pool.query(
    `SELECT n.sent_at, n.action, n.severity, n.subject, n.recipients, t.name AS tenant_name
       FROM control.platform_notifications n
       LEFT JOIN control.tenants t ON t.id = n.tenant_id
      ORDER BY n.sent_at DESC LIMIT 100`);
  res.json(rows);
});

// ── MFA enrollment ────────────────────────────────────────────────────────────
router.post('/mfa/enroll', async (req, res) => {
  if (!speakeasy) return res.status(500).json({ error: 'MFA library unavailable' });
  const pool = req.app.locals.pool;
  const secret = speakeasy.generateSecret({ name: `AureonCare Platform (${req.operator.email})` });
  await pool.query('UPDATE control.operators SET mfa_secret = $1 WHERE id = $2', [secret.base32, req.operator.id]);

  // Two ways to enrol, because they need DIFFERENT values and mixing them up is the usual
  // failure: a QR encodes the whole otpauth:// URL, while manual entry takes the base32
  // SECRET only. Pasting the URL into Google Authenticator's "setup key" field is rejected
  // as containing illegal characters — base32 is A-Z and 2-7, so ':' '/' '?' '=' are not
  // valid. The QR is rendered server-side as a data: URI; the console's CSP allows
  // img-src data: but not a third-party QR script.
  let qrDataUrl = null;
  try {
    qrDataUrl = await require('qrcode').toDataURL(secret.otpauth_url, { margin: 1, width: 220 });
  } catch (e) {
    console.warn('[platform] QR generation failed, manual entry still available:', e.message);
  }

  res.json({
    otpauthUrl: secret.otpauth_url,
    base32: secret.base32,
    qrDataUrl,
    account: req.operator.email,
    issuer: 'AureonCare Platform',
    note: 'Scan the QR, or type the base32 key manually. Then verify a code to enable.',
  });
});

router.post('/mfa/verify', async (req, res) => {
  if (!speakeasy) return res.status(500).json({ error: 'MFA library unavailable' });
  const pool = req.app.locals.pool;
  const { code } = req.body || {};
  const { rows } = await pool.query('SELECT mfa_secret FROM control.operators WHERE id = $1', [req.operator.id]);
  const valid = rows[0]?.mfa_secret && code &&
    speakeasy.totp.verify({ secret: rows[0].mfa_secret, encoding: 'base32', token: String(code), window: 1 });
  if (!valid) return res.status(400).json({ error: 'Invalid code' });
  await pool.query('UPDATE control.operators SET mfa_enabled = true WHERE id = $1', [req.operator.id]);
  await logPlatformAction(pool, { operatorId: req.operator.id, action: 'operator.mfa_enabled', targetType: 'operator', targetId: req.operator.id, ip: clientIp(req) });
  res.json({ message: 'MFA enabled' });
});

// ── Tenant fleet management ───────────────────────────────────────────────────
router.get('/tenants', async (req, res) => {
  const pool = req.app.locals.pool;
  const { rows } = await pool.query(
    `SELECT t.*, (SELECT count(*) FROM public.memberships m WHERE m.practice_id = t.practice_id AND m.status = 'active') AS user_count
       FROM control.tenants t ORDER BY t.created_at ASC`);
  res.json(rows);
});

router.get('/tenants/:id', async (req, res) => {
  const pool = req.app.locals.pool;
  const { rows } = await pool.query('SELECT * FROM control.tenants WHERE id = $1', [req.params.id]);
  if (rows.length === 0) return res.status(404).json({ error: 'Tenant not found' });
  res.json(rows[0]);
});

router.post('/tenants', requireOperatorRole('support'), async (req, res) => {
  const pool = req.app.locals.pool;
  const { name, planTier, planId, country, timezone } = req.body || {};
  if (!name) return res.status(400).json({ error: 'name is required' });

  try {
    // Shared with the self-serve signup path so an operator-created tenant is identical to
    // a customer-created one — including the control.subscriptions row, whose absence made
    // entitlement checks fall open to the legacy global settings.
    const { tenant } = await provisionTenant(pool, {
      name, planTier, planId, country, timezone,
    });
    await logPlatformAction(pool, { operatorId: req.operator.id, action: 'tenant.create',
      targetType: 'tenant', targetId: tenant.id, tenantId: tenant.id,
      detail: { name, schema: tenant.schema_name }, ip: clientIp(req) });
    res.status(201).json(tenant);
  } catch (e) {
    console.error('Tenant create error:', e);
    // A constraint the request broke is the caller's to fix, not a server fault.
    if (sendDbError(res, e, 'Failed to create tenant')) return;
    res.status(500).json({ error: 'Failed to create tenant' });
  }
});

async function setTenantStatus(req, res, status, action) {
  const pool = req.app.locals.pool;
  const { rows } = await pool.query(
    'UPDATE control.tenants SET status = $1, updated_at = now() WHERE id = $2 RETURNING *',
    [status, req.params.id]);
  if (rows.length === 0) return res.status(404).json({ error: 'Tenant not found' });
  await logPlatformAction(pool, { operatorId: req.operator.id, action, targetType: 'tenant', targetId: req.params.id, tenantId: req.params.id, ip: clientIp(req) });
  res.json(rows[0]);
}
router.post('/tenants/:id/suspend', requireOperatorRole('support'), (req, res) => setTenantStatus(req, res, 'suspended', 'tenant.suspend'));
router.post('/tenants/:id/resume', requireOperatorRole('support'), (req, res) => setTenantStatus(req, res, 'active', 'tenant.resume'));

// ── Platform audit log (read) ─────────────────────────────────────────────────
router.get('/audit', async (req, res) => {
  const pool = req.app.locals.pool;
  const limit = Math.min(parseInt(req.query.limit || '100', 10), 500);
  const offset = parseInt(req.query.offset || '0', 10);
  // `action` filters the trail to one kind of event — subscription.plan_changed being the
  // reason it exists: scrolling 500 mixed rows to find who moved a tenant between tiers is
  // not an audit trail anyone will actually use.
  const action = req.query.action ? String(req.query.action) : null;
  const tenantId = req.query.tenantId ? String(req.query.tenantId) : null;
  const { rows } = await pool.query(
    `SELECT a.*, o.email AS operator_email,
            -- Rows written before migration 086 have no actor_type; for those the only
            -- honest answer is derived from whether an operator is attached.
            COALESCE(a.actor_type,
                     CASE WHEN a.operator_id IS NOT NULL THEN 'operator' ELSE 'system' END) AS actor,
            COALESCE(a.actor_label, o.email) AS actor_email
       FROM control.audit_log a LEFT JOIN control.operators o ON o.id = a.operator_id
      WHERE ($3::text IS NULL OR a.action = $3)
        AND ($4::uuid IS NULL OR a.tenant_id = $4)
      ORDER BY a.created_at DESC LIMIT $1 OFFSET $2`, [limit, offset, action, tenantId]);
  res.json(rows);
});

// ── Break-glass: time-boxed, justified access to one tenant ───────────────────
router.post('/tenants/:id/break-glass', requireOperatorRole('support'), async (req, res) => {
  const pool = req.app.locals.pool;
  const { reason, ttlMinutes } = req.body || {};
  if (!reason || String(reason).trim().length < 8) {
    return res.status(400).json({ error: 'A justification (reason, >= 8 chars) is required' });
  }
  const ttl = Math.min(Math.max(parseInt(ttlMinutes || '30', 10), 1), 240); // 1..240 min
  const t = await pool.query("SELECT id FROM control.tenants WHERE id = $1", [req.params.id]);
  if (t.rows.length === 0) return res.status(404).json({ error: 'Tenant not found' });

  const { rows } = await pool.query(
    `INSERT INTO control.break_glass_sessions (operator_id, tenant_id, reason, expires_at)
     VALUES ($1, $2, $3, now() + ($4 || ' minutes')::interval) RETURNING *`,
    [req.operator.id, req.params.id, String(reason).trim(), String(ttl)]);
  await logPlatformAction(pool, { operatorId: req.operator.id, action: 'break_glass.start',
    targetType: 'tenant', targetId: req.params.id, tenantId: req.params.id, detail: { reason, ttlMinutes: ttl }, ip: clientIp(req) });
  res.status(201).json(rows[0]);
});

router.post('/break-glass/:sessionId/end', async (req, res) => {
  const pool = req.app.locals.pool;
  const { rows } = await pool.query(
    `UPDATE control.break_glass_sessions SET revoked_at = now()
      WHERE id = $1 AND operator_id = $2 AND revoked_at IS NULL RETURNING *`,
    [req.params.sessionId, req.operator.id]);
  if (rows.length === 0) return res.status(404).json({ error: 'Active session not found' });
  await logPlatformAction(pool, { operatorId: req.operator.id, action: 'break_glass.end',
    targetType: 'tenant', targetId: rows[0].tenant_id, tenantId: rows[0].tenant_id, ip: clientIp(req) });
  res.json(rows[0]);
});

// Read a tenant's OWN audit log — allowed ONLY with an active break-glass session, and
// the read itself is audited. This is how a super-admin reviews tenant activity.
router.get('/tenants/:id/tenant-audit', async (req, res) => {
  const pool = req.app.locals.pool;
  const bg = await pool.query(
    `SELECT 1 FROM control.break_glass_sessions
      WHERE operator_id = $1 AND tenant_id = $2 AND revoked_at IS NULL AND expires_at > now() LIMIT 1`,
    [req.operator.id, req.params.id]);
  if (bg.rows.length === 0) {
    return res.status(403).json({ error: 'An active break-glass session is required to read tenant data' });
  }
  const t = await pool.query('SELECT schema_name FROM control.tenants WHERE id = $1', [req.params.id]);
  if (t.rows.length === 0) return res.status(404).json({ error: 'Tenant not found' });

  await logPlatformAction(pool, { operatorId: req.operator.id, action: 'break_glass.read_audit',
    targetType: 'tenant', targetId: req.params.id, tenantId: req.params.id, ip: clientIp(req) });
  const out = await withTenant(pool, t.rows[0].schema_name, (c) =>
    c.query('SELECT id, action_type, resource_type, resource_name, user_email, created_at FROM audit_logs ORDER BY created_at DESC LIMIT 200'));
  res.json(out.rows);
});

// ── Subscriptions & entitlements (S11) ────────────────────────────────────────
const VALID_SUB_STATUS = new Set(['trialing', 'active', 'past_due', 'canceled']);

// Plan catalog (shared).
router.get('/plans', async (req, res) => {
  const pool = req.app.locals.pool;
  const { rows } = await pool.query(
    `SELECT id, name, display_name, description, price, currency, billing_cycle,
            max_users, max_patients, max_providers, features, is_active, self_serve,
            stripe_price_id, stripe_product_id, trial_days, free_months,
            COALESCE(to_jsonb(sp)->>'tier', name) AS tier,
            COALESCE((to_jsonb(sp)->>'is_tier_default')::boolean, true) AS is_tier_default,
            (to_jsonb(sp)->>'included_providers')::int AS included_providers,
            (to_jsonb(sp)->>'extra_provider_price')::numeric AS extra_provider_price,
            (to_jsonb(sp)->>'included_locations')::int AS included_locations,
            (to_jsonb(sp)->>'max_locations')::int AS max_locations,
            (to_jsonb(sp)->>'extra_location_price')::numeric AS extra_location_price,
            (to_jsonb(sp)->>'storage_gb')::int AS storage_gb,
            to_jsonb(sp)->>'stripe_provider_price_id' AS stripe_provider_price_id,
            to_jsonb(sp)->>'stripe_location_price_id' AS stripe_location_price_id
       FROM public.subscription_plans sp ORDER BY COALESCE(to_jsonb(sp)->>'tier', name), is_active DESC, price NULLS FIRST, id`);
  res.json(rows);
});

// Create a plan. Deactivated plans are still listed (is_active is a column, not a filter),
// so retiring a plan never breaks the tenants already subscribed to it.
router.post('/plans', requireOperatorRole('billing'), async (req, res) => {
  const pool = req.app.locals.pool;
  const {
    name, displayName, description, price, currency, billingCycle,
    maxUsers, maxProviders, maxPatients, trialDays, isActive, tier,
  } = req.body || {};

  const slug = String(name || '').trim().toLowerCase().replace(/[^a-z0-9_]+/g, '_');
  if (!slug) return res.status(400).json({ error: 'A plan name is required.' });
  if (!displayName || !String(displayName).trim()) {
    return res.status(400).json({ error: 'A display name is required.' });
  }
  if (price == null || Number.isNaN(Number(price)) || Number(price) < 0) {
    return res.status(400).json({ error: 'Price must be a non-negative number.' });
  }

  try {
    const dup = await pool.query('SELECT 1 FROM public.subscription_plans WHERE name = $1', [slug]);
    if (dup.rows.length) return res.status(409).json({ error: `A plan named "${slug}" already exists.` });

    const { rows } = await pool.query(
      `INSERT INTO public.subscription_plans
         (name, display_name, description, price, currency, billing_cycle,
          max_users, max_providers, max_patients, trial_days, is_active, self_serve)
       VALUES ($1,$2,$3,$4,COALESCE(LOWER($5),'eur'),COALESCE($6,'monthly'),
               COALESCE($7,-1),COALESCE($8,-1),COALESCE($9,-1),COALESCE($10,0),
               COALESCE($11,true), false)
       RETURNING *`,
      [slug, String(displayName).trim(), description || null, Number(price), currency || null,
       billingCycle || null,
       maxUsers == null ? null : Number(maxUsers),
       maxProviders == null ? null : Number(maxProviders),
       maxPatients == null ? null : Number(maxPatients),
       trialDays == null ? null : Number(trialDays),
       typeof isActive === 'boolean' ? isActive : null]
    );
    // A tier groups currency variants of one plan (migration 107). Without one the plan is its
    // own tier; the first variant of a tier becomes its default.
    const cleanTier = String(tier || '').trim().toLowerCase().replace(/[^a-z0-9_]+/g, '_');
    if (cleanTier && cleanTier !== rows[0].tier) {
      try {
        const { rows: [t] } = await pool.query(
          `UPDATE public.subscription_plans p SET tier = $2::text,
                  is_tier_default = NOT EXISTS (SELECT 1 FROM public.subscription_plans d WHERE d.tier = $2::text AND d.is_tier_default AND d.id <> p.id)
            WHERE id = $1 RETURNING *`, [rows[0].id, cleanTier]);
        rows[0] = t;
      } catch (te) {
        await pool.query('DELETE FROM public.subscription_plans WHERE id = $1', [rows[0].id]).catch(() => {});
        if (te.code === '23505') return res.status(409).json({ error: `Tier "${cleanTier}" already has an active plan in ${String(rows[0].currency).toUpperCase()}.` });
        throw te;
      }
    }
    // self_serve starts false on purpose: a plan is not sellable until it has a Stripe
    // price, which is a separate, deliberate step.
    await logPlatformAction(pool, { operatorId: req.operator.id, action: 'plan.create',
      targetType: 'plan', targetId: String(rows[0].id), detail: { name: slug, price }, ip: clientIp(req) });
    res.status(201).json(rows[0]);
  } catch (e) {
    console.error('Plan create error:', e);
    // A constraint the request broke is the caller's to fix, not a server fault.
    if (sendDbError(res, e, 'Failed to create plan')) return;
    res.status(500).json({ error: 'Failed to create plan' });
  }
});

/**
 * Create the plan's Product and Price in Stripe and record the ids.
 *
 * This is what removes the copy-and-paste step: an operator no longer has to build the
 * price in the Stripe dashboard and paste its id back. Stripe Prices are immutable, so a
 * push after a price change mints a NEW price and archives the old one — existing
 * subscribers keep billing at the price they agreed to; only new customers see the new one.
 */
router.post('/plans/:id/stripe', requireOperatorRole('billing'), async (req, res) => {
  const pool = req.app.locals.pool;
  if (!billing.isConfigured()) {
    return res.status(503).json({ error: 'Platform billing is not configured (set AC_STRIPE_SK).' });
  }
  try {
    const { plan: updated, archivedPriceId } = await planPricing.pushPlanPrice(pool, req.params.id);
    await logPlatformAction(pool, { operatorId: req.operator.id, action: 'plan.push_to_stripe',
      targetType: 'plan', targetId: String(updated.id),
      detail: { priceId: updated.stripe_price_id, archived: archivedPriceId }, ip: clientIp(req) });
    res.json({ ...updated, archivedPriceId });
  } catch (e) {
    if (e.statusCode && !e.type) return res.status(e.statusCode).json({ error: e.message });
    // Surface Stripe's own message AND its classification. "Invalid API Key", "you do not
    // have permission" and "no such price" all need different fixes, and a bare 502 in the
    // browser console names none of them.
    console.error(`[platform] Stripe rejected plan push: ${e.type || 'unknown'} ${e.code || ''} — ${e.message}`);
    res.status(502).json({
      error: stripeErrorMessage(e),
      stripeType: e.type || null,
      stripeCode: e.code || null,
    });
  }
});

/**
 * Move the practices Stripe bills on this plan to its current price, from their next renewal
 * (no mid-period charge). Practices not billed by Stripe already follow the catalogue.
 */
router.post('/plans/:id/apply-to-subscribers', requireOperatorRole('billing'), async (req, res) => {
  const pool = req.app.locals.pool;
  if (!billing.isConfigured()) return res.status(503).json({ error: 'Platform billing is not configured (set AC_STRIPE_SK).' });
  try {
    const out = await planPricing.applyPriceToSubscribers(pool, req.params.id);
    await logPlatformAction(pool, { operatorId: req.operator.id, action: 'plan.apply_price_to_subscribers',
      targetType: 'plan', targetId: String(req.params.id), detail: { ...out, errors: out.errors.length }, ip: clientIp(req) });
    res.json(out);
  } catch (e) {
    if (e.statusCode && !e.type) return res.status(e.statusCode).json({ error: e.message });
    console.error('[platform] apply price failed:', e.message);
    res.status(502).json({ error: stripeErrorMessage(e) });
  }
});

// Make a plan buyable from the public signup page. This is the only platform-side step in
// self-serve onboarding: a plan needs a Stripe Price before a customer can check out. It
// is configured once per plan, not per customer — no operator is involved in a signup.
router.put('/plans/:id', requireOperatorRole('billing'), async (req, res) => {
  const pool = req.app.locals.pool;
  const {
    selfServe, stripePriceId, trialDays, isActive, displayName, description, price,
    currency, billingCycle, freeMonths,
    // Currency variants (migration 107): which tier this plan belongs to, and whether it is the
    // variant shown when a clinic's currency has none of its own.
    tier, isTierDefault,
    // Tier allowances (migration 108): included and maximum providers and locations, the price of
    // each extra one, and hosted storage. -1 = no limit; '' or null = unchanged.
    includedProviders, maxProviders, extraProviderPrice, includedLocations, maxLocations, extraLocationPrice, storageGb,
    // Renaming the KEY is separate from the display name: plan_name is snapshotted onto
    // control.subscriptions, so a rename has to carry through or the console shows one
    // name and the subscription another.
    name,
  } = req.body || {};
  // A plan key is an identifier: lower-case, underscore-separated, and unique.
  let cleanKey = null;
  if (name != null && String(name).trim() !== '') {
    cleanKey = String(name).trim().toLowerCase().replace(/[^a-z0-9_]+/g, '_');
    const clash = await req.app.locals.pool.query(
      'SELECT 1 FROM public.subscription_plans WHERE name = $1 AND id <> $2', [cleanKey, req.params.id]);
    if (clash.rows.length) return res.status(409).json({ error: `A plan named "${cleanKey}" already exists.` });
  }

  // Guard against the common mistake: ticking "sell self-serve" with no price attached
  // would leave the plan invisible on the signup page with no explanation.
  if (selfServe && !stripePriceId) {
    const { rows: cur } = await req.app.locals.pool.query(
      'SELECT stripe_price_id FROM public.subscription_plans WHERE id = $1', [req.params.id]);
    if (!cur.length || !cur[0].stripe_price_id) {
      return res.status(400).json({
        error: 'This plan has no Stripe price yet. Use "Create in Stripe" first, or paste a price id.',
      });
    }
  }
  try {
    const { rows: [before] } = await pool.query(
      `SELECT price, currency, billing_cycle, stripe_price_id, to_jsonb(sp)->>'tier' AS tier,
              (to_jsonb(sp)->>'extra_provider_price')::numeric AS extra_provider_price,
              (to_jsonb(sp)->>'extra_location_price')::numeric AS extra_location_price
         FROM public.subscription_plans sp WHERE id = $1`, [req.params.id]);
    const { rows } = await pool.query(
      `UPDATE public.subscription_plans
          SET self_serve = COALESCE($2, self_serve),
              stripe_price_id = CASE WHEN $3::text IS NOT NULL THEN NULLIF($3,'') ELSE stripe_price_id END,
              trial_days = COALESCE($4, trial_days),
              free_months = COALESCE($11, free_months),
              name = COALESCE($12, name),
              is_active = COALESCE($5, is_active),
              display_name = COALESCE($6, display_name),
              description = COALESCE($7, description),
              price = COALESCE($8, price),
              currency = COALESCE(LOWER($9), currency),
              billing_cycle = COALESCE($10, billing_cycle),
              updated_at = CURRENT_TIMESTAMP
        WHERE id = $1
        RETURNING *`,
      [req.params.id, typeof selfServe === 'boolean' ? selfServe : null,
       stripePriceId === undefined ? null : String(stripePriceId),
       trialDays === undefined || trialDays === null ? null : Number(trialDays),
       typeof isActive === 'boolean' ? isActive : null,
       displayName || null, description === undefined ? null : description,
       price == null || price === '' ? null : Number(price),
       currency || null, billingCycle || null,
       freeMonths == null || freeMonths === '' ? null : Number(freeMonths),
       cleanKey]
    );
    if (!rows.length) return res.status(404).json({ error: 'Plan not found' });

    // Tier allowances. A number must be a whole number >= -1 (counts) or >= 0 (prices).
    const allowance = { included_providers: includedProviders, max_providers: maxProviders, included_locations: includedLocations,
      max_locations: maxLocations, storage_gb: storageGb };
    const prices = { extra_provider_price: extraProviderPrice, extra_location_price: extraLocationPrice };
    const sets = []; const vals = [rows[0].id];
    for (const [col, v] of Object.entries(allowance)) {
      if (v === undefined || v === '' ) continue;
      if (v !== null && (!Number.isInteger(Number(v)) || Number(v) < -1)) return res.status(400).json({ error: `${col.replace(/_/g, ' ')} must be a whole number (-1 = no limit).` });
      vals.push(v === null ? null : Number(v)); sets.push(`${col} = $${vals.length}`);
    }
    for (const [col, v] of Object.entries(prices)) {
      if (v === undefined || v === '') continue;
      if (v !== null && !(Number(v) >= 0)) return res.status(400).json({ error: `${col.replace(/_/g, ' ')} must be 0 or more.` });
      vals.push(v === null ? null : Number(v)); sets.push(`${col} = $${vals.length}`);
    }
    if (sets.length) {
      const { rows: [t] } = await pool.query(`UPDATE public.subscription_plans SET ${sets.join(', ')}, updated_at = CURRENT_TIMESTAMP WHERE id = $1 RETURNING *`, vals);
      // Older screens read the per-seat price from base_price_per_provider; keep it in step.
      if (prices.extra_provider_price !== undefined && prices.extra_provider_price !== '') {
        await pool.query('UPDATE public.subscription_plans SET base_price_per_provider = extra_provider_price WHERE id = $1', [rows[0].id]);
      }
      rows[0] = t;
    }
    const cleanTier = tier == null || String(tier).trim() === '' ? null : String(tier).trim().toLowerCase().replace(/[^a-z0-9_]+/g, '_');
    if (cleanTier || typeof isTierDefault === 'boolean') {
      const c = await pool.connect();
      try {
        await c.query('BEGIN');
        const targetTier = cleanTier || rows[0].tier;
        if (isTierDefault === true) {
          await c.query('UPDATE public.subscription_plans SET is_tier_default = false WHERE tier = $1 AND id <> $2', [targetTier, rows[0].id]);
        }
        const { rows: [t] } = await c.query(
          `UPDATE public.subscription_plans SET tier = $2::text,
                  is_tier_default = CASE WHEN $3::boolean IS NULL THEN is_tier_default ELSE $3::boolean END
            WHERE id = $1 RETURNING *`, [rows[0].id, targetTier, typeof isTierDefault === 'boolean' ? isTierDefault : null]);
        // A tier always keeps exactly one default: if this left the old or new tier without one, its oldest variant takes it.
        await c.query(
          `UPDATE public.subscription_plans p SET is_tier_default = true
            WHERE p.id IN (SELECT min(q.id) FROM public.subscription_plans q WHERE q.tier = ANY($1::text[])
                            AND NOT EXISTS (SELECT 1 FROM public.subscription_plans d WHERE d.tier = q.tier AND d.is_tier_default) GROUP BY q.tier)`,
          [[targetTier, before && before.tier].filter(Boolean)]);
        await c.query('COMMIT');
        rows[0] = (await pool.query('SELECT * FROM public.subscription_plans WHERE id = $1', [rows[0].id])).rows[0] || t;
      } catch (te) {
        await c.query('ROLLBACK').catch(() => {});
        if (te.code === '23505') return res.status(409).json({ error: 'That tier already has an active plan in this currency, or already has a default.' });
        throw te;
      } finally { c.release(); }
    }
    if (cleanKey) {
      // Carry the rename onto every subscription holding the old snapshot, so the console
      // and the tenant's own settings page agree on what the plan is called.
      await pool.query(
        'UPDATE control.subscriptions SET plan_name = $2, updated_at = now() WHERE plan_id = $1',
        [req.params.id, cleanKey]);
    }
    await logPlatformAction(pool, { operatorId: req.operator.id, action: 'plan.update',
      targetType: 'plan', targetId: String(req.params.id),
      detail: { selfServe, stripePriceId, trialDays, isActive, price, currency, billingCycle, tier, isTierDefault }, ip: clientIp(req) });

    // The platform is the source of truth for prices: a price change on a plan already sold
    // through Stripe is pushed to Stripe now (new Price, old one archived), and practices see
    // the new catalogue price at once. Existing subscribers move only when an operator applies
    // it ("Apply to existing subscribers"), and then from their next renewal.
    planPricing.refreshPractices();
    let stripeSync = null;
    const after = rows[0];
    const priceChanged = before && (Number(before.price) !== Number(after.price) || before.currency !== after.currency
      || before.billing_cycle !== after.billing_cycle);
    const addonChanged = before && (String(before.extra_provider_price ?? '') !== String(after.extra_provider_price ?? '')
      || String(before.extra_location_price ?? '') !== String(after.extra_location_price ?? ''));
    // Push unless the operator pasted a different Stripe price id in the same save.
    const priceIdKept = stripePriceId === undefined || String(stripePriceId || '') === String((before && before.stripe_price_id) || '');
    if ((priceChanged || addonChanged) && after.stripe_price_id && priceIdKept) {
      if (!billing.isConfigured()) {
        stripeSync = { pushed: false, error: 'Stripe is not configured; the new price is not in Stripe yet.' };
      } else {
        try {
          const pushed = await planPricing.pushPlanPrice(pool, after.id, { base: priceChanged, addons: priceChanged || addonChanged });
          stripeSync = { pushed: true, priceId: pushed.plan.stripe_price_id, archivedPriceId: pushed.archivedPriceId };
          await logPlatformAction(pool, { operatorId: req.operator.id, action: 'plan.push_to_stripe',
            targetType: 'plan', targetId: String(after.id), detail: { priceId: stripeSync.priceId, archived: stripeSync.archivedPriceId, auto: true }, ip: clientIp(req) });
          return res.json({ ...pushed.plan, stripeSync });
        } catch (e) {
          // The catalogue keeps the new price either way; say plainly that Stripe did not follow.
          stripeSync = { pushed: false, error: stripeErrorMessage(e) };
        }
      }
    }
    res.json(stripeSync ? { ...after, stripeSync } : after);
  } catch (e) {
    console.error('Plan update error:', e);
    // A constraint the request broke is the caller's to fix, not a server fault.
    if (sendDbError(res, e, 'Failed to update plan')) return;
    res.status(500).json({ error: 'Failed to update plan' });
  }
});

// Plan switches the practice made itself (Settings → Subscription Plan): requested, scheduled,
// applied or cancelled, with when the plan and its price start (services/planSwitch.js).
router.get('/tenants/:id/subscription-changes', async (req, res) => {
  try { res.json(await require('../services/planSwitch').history(req.app.locals.pool, req.params.id)); }
  catch (e) { if (e.code === '42P01') return res.json([]); console.error('[platform] plan change history:', e.message); res.status(500).json({ error: 'Could not load the plan changes.' }); }
});

router.get('/tenants/:id/subscription', async (req, res) => {
  const pool = req.app.locals.pool;
  const { rows } = await pool.query(
    `SELECT s.*, sp.display_name AS plan_display_name
       FROM control.subscriptions s
       LEFT JOIN public.subscription_plans sp ON sp.id = s.plan_id
      WHERE s.tenant_id = $1`, [req.params.id]);
  if (rows.length === 0) return res.status(404).json({ error: 'Subscription not found' });
  res.json(rows[0]);
});

// Assign/update a tenant's subscription (plan, status, seats, Stripe ids).
/**
 * What moving this tenant to `planId` costs right now, prorated. Read-only.
 * Lets an operator quote a customer before making the change.
 */
router.get('/tenants/:id/subscription/preview/:planId', async (req, res) => {
  const pool = req.app.locals.pool;
  const { rows } = await pool.query(
    `SELECT s.stripe_subscription_id, s.current_period_start, s.current_period_end,
            old.price AS old_price,
            p.id, p.name, p.display_name, p.price, p.currency, p.billing_cycle, p.stripe_price_id
       FROM control.subscriptions s
       CROSS JOIN public.subscription_plans p
       LEFT JOIN public.subscription_plans old ON old.id = s.plan_id
      WHERE s.tenant_id = $1 AND p.id = $2`,
    [req.params.id, req.params.planId]
  );
  if (!rows.length) return res.status(404).json({ error: 'Tenant or plan not found' });
  const r = rows[0];
  // Same quote function the change uses, so the operator is shown the number that will be
  // booked rather than one computed by a second code path.
  // An operator may date a correction to when it should have happened; a practice admin
  // may not. See resolveProrationDate.
  const quote = await subscriptionChanges.quotePlanChange({
    subscription: r, plan: r, prorationDate: req.query.at, allowBackdating: true,
  });
  res.json({
    prorated: quote.source !== 'none',
    source: quote.source,
    amountDue: quote.amountDue,
    prorationNet: quote.netMinor / 100,
    credit: quote.creditMinor / 100,
    charge: quote.chargeMinor / 100,
    currency: quote.currency,
    prorationDate: quote.prorationDate,
    effectiveAt: new Date(quote.prorationDate * 1000).toISOString(),
    ...(quote.reason ? { reason: quote.reason } : {}),
    lines: quote.lines.length ? quote.lines : [
      ...(quote.creditMinor ? [{ description: 'Unused time on the current plan', amount: quote.creditMinor / 100 }] : []),
      ...(quote.chargeMinor ? [{ description: `Remaining time on ${r.display_name || r.name}`, amount: quote.chargeMinor / 100 }] : []),
    ],
  });
});

router.put('/tenants/:id/subscription', requireOperatorRole('billing'), async (req, res) => {
  const pool = req.app.locals.pool;
  const {
    planId, status, seats, stripeCustomerId, stripeSubscriptionId, currentPeriodEnd,
    enforcementEnabled,
    // When true (the default for a plan change), the change is pushed to Stripe and
    // prorated rather than only recorded here. Set false to correct our records without
    // touching billing — for example when reconciling after a manual Stripe change.
    pushToStripe = true, prorationDate,
  } = req.body || {};
  if (status && !VALID_SUB_STATUS.has(status)) {
    return res.status(400).json({ error: `status must be one of ${[...VALID_SUB_STATUS].join(', ')}` });
  }
  const tenant = await pool.query('SELECT id, practice_id FROM control.tenants WHERE id = $1', [req.params.id]);
  if (tenant.rows.length === 0) return res.status(404).json({ error: 'Tenant not found' });
  const { practice_id } = tenant.rows[0];

  // The subscription as it stands, with the plan it is on, so the change can be described
  // and priced. Read once, before anything is written.
  const { rows: cur } = await pool.query(
    `SELECT s.*, p.price AS old_price, p.name AS old_plan_name,
            p.display_name AS old_plan_display_name
       FROM control.subscriptions s
       LEFT JOIN public.subscription_plans p ON p.id = s.plan_id
      WHERE s.tenant_id = $1`, [req.params.id]);
  const existing = cur[0] || null;

  let planName = null;
  let newPlan = null;
  let prorated = false;
  let quote = null;
  if (planId != null) {
    const p = await pool.query(
      `SELECT id, name, display_name, price, currency, billing_cycle, stripe_price_id
         FROM public.subscription_plans WHERE id = $1`, [planId]);
    if (p.rows.length === 0) return res.status(400).json({ error: 'Unknown planId' });
    newPlan = p.rows[0];
    planName = newPlan.name;

    const changingPlan = existing && existing.plan_id !== planId;
    const subId = stripeSubscriptionId || (existing && existing.stripe_subscription_id);

    if (changingPlan) {
      // Price it before applying it — see the same note on the tenant-facing route. The
      // quote is taken even when nothing is pushed to Stripe, so a tenant we invoice by
      // hand still gets a dated, prorated accounting entry instead of a bare plan_id edit.
      quote = await subscriptionChanges.quotePlanChange({
        subscription: { ...existing, stripe_subscription_id: pushToStripe ? subId : null },
        plan: newPlan,
        prorationDate,
        allowBackdating: true,
      });

      // Move the money first. Recording a plan the customer is not actually being billed for
      // is how a tenant ends up on a higher tier for free — the same ordering the
      // tenant-facing change uses.
      if (pushToStripe && subId && newPlan.stripe_price_id && billing.isConfigured()) {
        await billing.changeSubscriptionPlan({
          subscriptionId: subId,
          newPriceId: newPlan.stripe_price_id,
          prorationDate: quote.prorationDate,
        });
        prorated = true;
      }
    }
  }

  // Upsert the subscription; COALESCE keeps existing values when a field is omitted.
  const { rows } = await pool.query(
    `INSERT INTO control.subscriptions
       (tenant_id, practice_id, plan_id, plan_name, status, seats, stripe_customer_id,
        stripe_subscription_id, current_period_end, enforcement_enabled)
     VALUES ($1,$2,$3,$4,COALESCE($5,'active'),COALESCE($6,0),$7,$8,$9,COALESCE($10,true))
     ON CONFLICT (tenant_id) DO UPDATE SET
       plan_id = COALESCE($3, control.subscriptions.plan_id),
       plan_name = COALESCE($4, control.subscriptions.plan_name),
       status = COALESCE($5, control.subscriptions.status),
       seats = COALESCE($6, control.subscriptions.seats),
       stripe_customer_id = COALESCE($7, control.subscriptions.stripe_customer_id),
       stripe_subscription_id = COALESCE($8, control.subscriptions.stripe_subscription_id),
       current_period_end = COALESCE($9, control.subscriptions.current_period_end),
       enforcement_enabled = COALESCE($10, control.subscriptions.enforcement_enabled),
       updated_at = now()
     RETURNING *`,
    [req.params.id, practice_id, planId ?? null, planName, status ?? null,
     seats ?? null, stripeCustomerId ?? null, stripeSubscriptionId ?? null,
     currentPeriodEnd ?? null, enforcementEnabled ?? null]);

  invalidateEntitlements(practice_id);

  // One record of the change, through the same path the tenant-facing route uses, so the
  // two cannot drift again. It names the operator, says what the plan moved FROM as well
  // as to, and books the proration dated at the change.
  const { accountingError } = await subscriptionChanges.recordChange(pool, {
    tenantId: req.params.id,
    practiceId: practice_id,
    actor: { type: 'operator', id: req.operator.id, label: req.operator.email || null },
    ip: clientIp(req),
    fromPlan: existing && existing.plan_id
      ? { id: existing.plan_id, name: existing.old_plan_name, display_name: existing.old_plan_display_name }
      : null,
    toPlan: newPlan,
    quote,
    statusFrom: existing ? existing.status : null,
    statusTo: status ?? null,
    seatsFrom: existing ? existing.seats : null,
    seatsTo: seats ?? null,
    pushedToStripe: prorated,
  });

  res.json({
    ...rows[0],
    prorated,
    ...(quote ? {
      proration: {
        source: quote.source,
        effectiveAt: new Date(quote.prorationDate * 1000).toISOString(),
        credit: quote.creditMinor / 100,
        charge: quote.chargeMinor / 100,
        net: quote.netMinor / 100,
        currency: quote.currency,
        ...(quote.reason ? { reason: quote.reason } : {}),
      },
    } : {}),
    ...(accountingError ? { accountingWarning: accountingError } : {}),
  });
});

/**
 * Turn a Stripe rejection into something an operator can act on.
 *
 * Stripe's own message is usually good, but the two most common setup failures deserve
 * naming explicitly: a key that is not accepted at all, and a restricted key that lacks
 * write access to products and prices.
 */
function stripeErrorMessage(e) {
  const base = e.message || 'Stripe rejected the request.';
  if (e.type === 'StripeAuthenticationError') {
    return `${base} Check AC_STRIPE_SK — it may be for a different account, revoked, or truncated on paste.`;
  }
  if (e.type === 'StripePermissionError') {
    return `${base} If this is a restricted key (rk_...), it needs write access to Products and Prices.`;
  }
  if (e.type === 'StripeConnectionError' || e.type === 'StripeAPIError') {
    return `${base} This is Stripe or the network, not your data — retry, and check status.stripe.com.`;
  }
  return base;
}

// ── Billing & accounting ──────────────────────────────────────────────────────
// Revenue reporting reads the local ledger (control.billing_events) rather than querying
// Stripe per page: it is fast, it survives a rotated key, and it is what an accountant can
// reconcile against. Stripe stays the system of record for the money itself.

router.get('/billing/summary', async (req, res) => {
  res.json(await ledger.summary());
});

router.get('/billing/events', async (req, res) => {
  res.json(await ledger.events({
    tenantId: req.query.tenantId || null,
    limit: req.query.limit,
    offset: req.query.offset,
  }));
});

/** Per-tenant revenue: what each is contracted for, and what has actually been collected. */
router.get('/billing/tenants', async (req, res) => {
  res.json(await ledger.perTenantTotals());
});

/** A tenant's invoices, live from Stripe — the authoritative document list. */
router.get('/tenants/:id/invoices', async (req, res) => {
  const pool = req.app.locals.pool;
  const { rows } = await pool.query(
    'SELECT stripe_customer_id FROM control.subscriptions WHERE tenant_id = $1', [req.params.id]);
  if (!rows.length) return res.status(404).json({ error: 'Tenant not found' });
  const customerId = rows[0].stripe_customer_id;
  if (!customerId || !billing.isConfigured()) {
    return res.json({ linked: false, invoices: [] });
  }
  res.json({ linked: true, invoices: await billing.listInvoices(customerId) });
});

/** Outstanding balances — who owes money and how long it has been outstanding. */
/**
 * What this process can actually see. Answers "I set AC_STRIPE_SK in the dashboard but the
 * console says it is not configured" without anyone having to guess. Returns presence and
 * mode only — never key material.
 */
router.get('/billing/config', async (req, res) => {
  res.json(billing.configStatus());
});

router.get('/billing/aging', async (req, res) => {
  res.json(await ledger.aging());
});

/** One tenant's full billing picture: totals, ledger, and what has been granted. */
router.get('/tenants/:id/billing', async (req, res) => {
  res.json(await ledger.tenantDetail(req.params.id));
});

/** The ledger as CSV, for an accountant. Read-only, so any operator may take it. */
router.get('/billing/export.csv', async (req, res) => {
  const csv = await ledger.exportCsv({ from: req.query.from || null, to: req.query.to || null });
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="billing-${new Date().toISOString().slice(0, 10)}.csv"`);
  res.send(csv);
});

/**
 * Post a manual credit or debit — a goodwill credit, a written-off invoice, an
 * out-of-band bank transfer.
 *
 * This does NOT move money in Stripe: it records that money moved, so the books reconcile.
 * A reason is mandatory and the operator is recorded, because an adjustment nobody signed
 * for is not an accounting record. Uses the strict writer so a failure is reported rather
 * than swallowed.
 */
router.post('/billing/adjustments', requireOperatorRole('billing'), async (req, res) => {
  const pool = req.app.locals.pool;
  const { tenantId, amount, currency = 'usd', reason, kind = 'credit' } = req.body || {};
  if (!tenantId) return res.status(400).json({ error: 'tenantId is required' });
  if (!reason || String(reason).trim().length < 10) {
    return res.status(400).json({ error: 'A reason of at least 10 characters is required.' });
  }
  const value = Number(amount);
  if (!Number.isFinite(value) || value <= 0) {
    return res.status(400).json({ error: 'Amount must be a positive number.' });
  }
  if (!['credit', 'debit'].includes(kind)) {
    return res.status(400).json({ error: "kind must be 'credit' or 'debit'." });
  }

  const t = await pool.query('SELECT practice_id FROM control.tenants WHERE id = $1', [tenantId]);
  if (!t.rows.length) return res.status(404).json({ error: 'Tenant not found' });

  // A credit REDUCES what the tenant owes us, so it is negative in the ledger — the same
  // sign convention as a refund. A debit is money in.
  const minor = Math.round(value * 100) * (kind === 'credit' ? -1 : 1);
  const row = await ledger.recordEventStrict({
    tenantId, practiceId: t.rows[0].practice_id,
    eventType: `adjustment.${kind}`,
    stripeObjectId: `adj_${crypto.randomUUID()}`,
    amountMinor: minor, currency: String(currency).toLowerCase(),
    description: String(reason).trim().slice(0, 500),
    operatorId: req.operator.id,
  });
  await logPlatformAction(pool, { operatorId: req.operator.id, action: `billing.adjustment.${kind}`,
    targetType: 'tenant', targetId: tenantId, tenantId,
    detail: { amount: value, currency, reason }, ip: clientIp(req) });
  res.status(201).json({ ...row, amount: minor / 100, kind });
});

// ── Coupons ───────────────────────────────────────────────────────────────────

router.get('/coupons', async (req, res) => {
  if (!billing.isConfigured()) return res.json({ configured: false, coupons: [] });
  res.json({ configured: true, coupons: await billing.listCoupons() });
});

/**
 * Create a coupon and its promotion code, optionally restricted to specific plans.
 * Restriction is by Stripe product, which is why a plan must have been pushed to Stripe
 * before it can be named here.
 */
router.post('/coupons', requireOperatorRole('billing'), async (req, res) => {
  const pool = req.app.locals.pool;
  if (!billing.isConfigured()) {
    return res.status(503).json({ error: 'Platform billing is not configured (set AC_STRIPE_SK).' });
  }
  const { code, percentOff, amountOff, currency, duration, durationInMonths,
          maxRedemptions, expiresAt, planIds = [], name } = req.body || {};
  if (!code || !/^[A-Za-z0-9_-]{3,40}$/.test(String(code).trim())) {
    return res.status(400).json({ error: 'Code must be 3-40 characters, letters, digits, - or _.' });
  }

  let productIds = [];
  if (Array.isArray(planIds) && planIds.length) {
    const { rows } = await pool.query(
      'SELECT id, display_name, stripe_product_id FROM public.subscription_plans WHERE id = ANY($1)',
      [planIds.map(Number)]);
    const missing = rows.filter((r) => !r.stripe_product_id);
    if (missing.length) {
      return res.status(400).json({
        error: `These plans have no Stripe product yet — use "Create in Stripe" first: ${missing.map((m) => m.display_name).join(', ')}`,
      });
    }
    productIds = rows.map((r) => r.stripe_product_id);
  }

  const out = await billing.createCoupon({
    code, percentOff, amountOff, currency, duration, durationInMonths,
    maxRedemptions, expiresAt, productIds, name,
  });
  await logPlatformAction(pool, { operatorId: req.operator.id, action: 'coupon.create',
    targetType: 'coupon', targetId: out.couponId,
    detail: { code: out.code, percentOff, amountOff, duration, planIds }, ip: clientIp(req) });
  res.status(201).json(out);
});

router.post('/coupons/:promotionCodeId/deactivate', requireOperatorRole('billing'), async (req, res) => {
  const pool = req.app.locals.pool;
  if (!billing.isConfigured()) return res.status(503).json({ error: 'Platform billing is not configured.' });
  await billing.deactivateCoupon(req.params.promotionCodeId);
  await logPlatformAction(pool, { operatorId: req.operator.id, action: 'coupon.deactivate',
    targetType: 'coupon', targetId: req.params.promotionCodeId, ip: clientIp(req) });
  res.json({ success: true });
});

// ── Free months ───────────────────────────────────────────────────────────────

/**
 * Give a tenant N months free. Applied in Stripe as a 100%-off discount on their
 * subscription and recorded locally with the reason and the operator who granted it.
 */
router.post('/tenants/:id/free-months', requireOperatorRole('billing'), async (req, res) => {
  const pool = req.app.locals.pool;
  const { months, reason } = req.body || {};
  if (!reason || String(reason).trim().length < 10) {
    return res.status(400).json({ error: 'A reason of at least 10 characters is required.' });
  }
  const { rows } = await pool.query(
    'SELECT stripe_subscription_id FROM control.subscriptions WHERE tenant_id = $1', [req.params.id]);
  if (!rows.length) return res.status(404).json({ error: 'Tenant has no subscription record.' });
  const subId = rows[0].stripe_subscription_id;
  if (!subId || !billing.isConfigured()) {
    return res.status(409).json({
      error: 'This tenant is not billed through Stripe, so there is nothing to discount.',
    });
  }

  const out = await billing.grantFreeMonths({ subscriptionId: subId, months, reason });
  await pool.query(
    `INSERT INTO control.subscription_grants (tenant_id, grant_type, months, stripe_coupon_id, reason, operator_id)
     VALUES ($1,'free_months',$2,$3,$4,$5)`,
    [req.params.id, out.months, out.couponId, String(reason).trim(), req.operator.id]);
  await logPlatformAction(pool, { operatorId: req.operator.id, action: 'subscription.free_months',
    targetType: 'tenant', targetId: req.params.id, tenantId: req.params.id,
    detail: { months: out.months, reason, couponId: out.couponId }, ip: clientIp(req) });
  res.status(201).json(out);
});

// ── Operators ─────────────────────────────────────────────────────────────────
// Owner-only. Managing who can reach the console — and with what power — is the one thing
// a billing or support operator must not be able to do for themselves.

router.get('/operators', requireOperatorRole('owner'), async (req, res) => {
  const { rows } = await req.app.locals.pool.query(
    `SELECT id, email, name, role, status, mfa_enabled, notify_platform_events,
            last_login, created_at
       FROM control.operators ORDER BY created_at`);
  res.json(rows);
});

router.post('/operators', requireOperatorRole('owner'), async (req, res) => {
  const pool = req.app.locals.pool;
  const { email, password, name, role = 'readonly' } = req.body || {};
  if (!['owner', 'billing', 'support', 'readonly'].includes(role)) {
    return res.status(400).json({ error: 'Unknown role.' });
  }
  const clean = String(email || '').trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(clean)) {
    return res.status(400).json({ error: 'A valid email address is required.' });
  }
  const pw = await checkNewPassword(password);
  if (!pw.valid) return res.status(400).json({ error: pw.message });

  const hash = await bcrypt.hash(password, BCRYPT_COST);
  const { rows } = await pool.query(
    `INSERT INTO control.operators (email, password_hash, name, role, status)
     VALUES ($1,$2,$3,$4,'active')
     ON CONFLICT (email) DO NOTHING
     RETURNING id, email, name, role, status, created_at`,
    [clean, hash, name || null, role]);
  if (!rows.length) return res.status(409).json({ error: 'An operator with that email already exists.' });

  await logPlatformAction(pool, { operatorId: req.operator.id, action: 'operator.create',
    targetType: 'operator', targetId: rows[0].id, detail: { email: clean, role }, ip: clientIp(req) });
  res.status(201).json(rows[0]);
});

router.put('/operators/:id', requireOperatorRole('owner'), async (req, res) => {
  const pool = req.app.locals.pool;
  const { role, status } = req.body || {};
  if (role && !['owner', 'billing', 'support', 'readonly'].includes(role)) {
    return res.status(400).json({ error: 'Unknown role.' });
  }
  if (status && !['active', 'disabled'].includes(status)) {
    return res.status(400).json({ error: "status must be 'active' or 'disabled'." });
  }

  // Never let the last active owner be demoted or disabled — that would lock everyone out
  // of operator management permanently, with no way back short of database surgery.
  if ((role && role !== 'owner') || status === 'disabled') {
    const { rows: owners } = await pool.query(
      "SELECT id FROM control.operators WHERE role = 'owner' AND status = 'active'");
    if (owners.length === 1 && owners[0].id === req.params.id) {
      return res.status(409).json({ error: 'This is the last active owner. Promote another operator first.' });
    }
  }

  const { rows } = await pool.query(
    `UPDATE control.operators
        SET role = COALESCE($2, role),
            status = COALESCE($3, status),
            -- Any change to role or status revokes that operator's live sessions: a
            -- demotion that leaves an 8-hour token holding the old power is not a demotion.
            token_version = token_version + 1,
            updated_at = now()
      WHERE id = $1
      RETURNING id, email, name, role, status`,
    [req.params.id, role || null, status || null]);
  if (!rows.length) return res.status(404).json({ error: 'Operator not found' });

  await logPlatformAction(pool, { operatorId: req.operator.id, action: 'operator.update',
    targetType: 'operator', targetId: req.params.id, detail: { role, status }, ip: clientIp(req) });
  res.json(rows[0]);
});

// Anything a handler throws lands here as JSON, not as Express's HTML error page — and,
// critically, not as a process exit. A missing column almost always means a migration has
// not been applied, so say that rather than emitting a bare 500.
// ── Code catalogue: ICD-10, CPT and CDT codes shared by every practice ───────────────
// The console parses the CSV / XLSX file in the browser and sends rows in batches (a full
// ICD-10-CM release is ~74,000 codes; the hosting platform caps a request body at ~4.5 MB).
router.get('/codes', async (req, res) => {
  res.json(await require('../services/codeImport').summary(req.app.locals.pool));
});
router.post('/codes/import', requireOperatorRole('support'), async (req, res) => {
  const CI = require('../services/codeImport');
  const b = req.body || {};
  const rows = Array.isArray(b.rows) ? b.rows : [];
  if (!rows.length) return res.status(400).json({ error: 'No rows to import.' });
  if (rows.length > 5000) return res.status(413).json({ error: 'Send at most 5,000 rows per request.' });
  const source = b.source ? String(b.source).trim().slice(0, 160) : null;
  const version = b.version ? String(b.version).trim().slice(0, 40) : null;
  const { records, skipped, duplicates, columns } = CI.normaliseRows(b.code_type, rows, { source });
  const out = await CI.importRecords(req.app.locals.pool, b.code_type, records, {
    source, version, mode: b.mode || 'upsert', dryRun: b.dry_run === true, operatorId: req.operator.id,
    filename: b.filename ? String(b.filename).slice(0, 255) : null, skipped, duplicates,
  });
  if (!out.dryRun) {
    await logPlatformAction(req.app.locals.pool, { operatorId: req.operator.id, action: 'codes.import', targetType: 'medical_codes', ip: clientIp(req),
      detail: { codeType: out.codeType, source, version, filename: b.filename || null, inserted: out.inserted, updated: out.updated, skipped: skipped.length } });
  }
  res.json({ ...out, columns, skipped: out.skipped.slice(0, 200) });
});

baseRouter.use((err, req, res, _next) => {
  const missingSchema = err && (err.code === '42703' || err.code === '42P01');
  if (missingSchema) {
    console.error(`[platform] schema out of date (${err.code}): ${err.message}\n` +
      '  Run: node backend/run-migrations.js');
    // Name the missing object. This route is operator-only and already authenticated, so
    // the detail leaks nothing a platform admin cannot see — and without it the message is
    // unactionable, especially after `--adopt`, which marks migrations applied WITHOUT
    // running them and so can hide a file the database never actually received.
    return res.status(503).json({
      error: `The database schema is out of date: ${err.message}. ` +
        'Run the pending migrations (node backend/run-migrations.js). If that reports ' +
        'nothing to do, an earlier migration was recorded by --adopt but never applied — ' +
        're-run that file directly.',
      pgCode: err.code,
    });
  }
  // Validation and conflict errors thrown from the billing service carry a statusCode.
  // Without this they surfaced as a bare 500, so "a repeating coupon needs
  // durationInMonths" looked like a server fault rather than a correctable mistake.
  if (err && err.statusCode >= 400 && err.statusCode < 500) {
    return res.status(err.statusCode).json({ error: err.message });
  }
  console.error('[platform] unhandled error:', err);
  // Stripe rejections are actionable ("No such coupon"), so pass the message through as a
  // 502 rather than hiding it — this route is operator-only and already authenticated.
  if (err && (err.type || '').startsWith('Stripe')) {
    return res.status(502).json({
      error: stripeErrorMessage(err), stripeType: err.type, stripeCode: err.code || null,
    });
  }
  res.status(500).json({ error: 'Internal server error' });
});

module.exports = baseRouter;
