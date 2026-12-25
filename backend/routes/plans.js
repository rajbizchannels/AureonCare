const express = require('express');
const { authenticate, authorize } = require('../middleware/auth');
const billing = require('../services/platformBilling');
const planSwitch = require('../services/planSwitch');
const { invalidateEntitlements } = require('../services/entitlements');
const { sendDbError } = require('../utils/dbErrors');
const planCatalog = require('../services/planCatalog');
const router = express.Router();
router.use(authenticate);

// Get all subscription plans
router.get('/', async (req, res) => {
  try {
    const pool = req.app.locals.pool;

    // Only plans that can actually be switched to: active, and with a Stripe price, so
    // the page never offers a plan the change endpoint would then refuse.
    // tier / is_tier_default are read through to_jsonb so this still works before migration 107.
    const result = await pool.query(`
      SELECT id, name, display_name, description, price, currency, billing_cycle,
             max_users, max_providers, max_patients, features, trial_days,
             (stripe_price_id IS NOT NULL) AS purchasable,
             COALESCE(to_jsonb(sp)->>'tier', name) AS tier,
             COALESCE((to_jsonb(sp)->>'is_tier_default')::boolean, true) AS is_tier_default,
              (to_jsonb(sp)->>'included_providers')::int AS included_providers,
              (to_jsonb(sp)->>'extra_provider_price')::numeric AS extra_provider_price,
              (to_jsonb(sp)->>'included_locations')::int AS included_locations,
              (to_jsonb(sp)->>'max_locations')::int AS max_locations,
              (to_jsonb(sp)->>'extra_location_price')::numeric AS extra_location_price,
              (to_jsonb(sp)->>'storage_gb')::int AS storage_gb
        FROM public.subscription_plans sp
       WHERE is_active = true
       ORDER BY price ASC NULLS FIRST, id
    `);

    // One plan per tier, in the clinic's currency when the platform offers it, else the tier's
    // default — and always the plan the practice is already on (services/planCatalog.js).
    const practiceId = (req.tenant && req.tenant.practiceId) || (req.user && req.user.practiceId) || null;
    const currency = await planCatalog.practiceCurrency(pool, practiceId);
    let currentPlanId = null;
    if (practiceId) {
      try { currentPlanId = (await pool.query('SELECT plan_id FROM control.subscriptions WHERE practice_id = $1', [practiceId])).rows[0]?.plan_id || null; } catch { /* no control plane */ }
    }
    res.json(planCatalog.pickForCurrency(result.rows, currency, { keepIds: [currentPlanId] }));
  } catch (error) {
    console.error('Error fetching plans:', error);
    res.status(500).json({ error: 'Failed to fetch plans' });
  }
});

// The tenant's ACTUAL subscription.
//
// Reads control.subscriptions, which is authoritative, rather than the legacy global
// organization_settings row — that row is shared by every tenant, so on a multi-tenant
// install it showed one practice another practice's plan. Falls back to the legacy row
// only when no control-plane subscription exists (a pre-SEC-05 single-tenant install).
router.get('/current', async (req, res) => {
  try {
    const pool = req.app.locals.pool;
    const practiceId = req.user.practiceId || null;

    if (practiceId) {
      await planSwitch.applyDue(pool, { practiceId }).catch((e) => console.error('[plans] applying a due change failed:', e.message));
      const scheduledChange = await planSwitch.scheduledFor(pool, practiceId);
      const { rows } = await pool.query(
        `SELECT s.plan_id, s.plan_name, s.seats, s.trial_end, s.current_period_end,
                CASE WHEN s.status = 'trialing' AND s.stripe_subscription_id IS NULL AND s.trial_end < now()
                     THEN 'trial_expired' ELSE s.status END AS status,
                p.stripe_price_id IS NOT NULL AS plan_can_checkout,
                COALESCE(to_jsonb(p)->>'tier', p.name) AS tier,
                (s.stripe_subscription_id IS NOT NULL) AS billing_linked,
                p.display_name AS plan_display_name, p.description AS plan_description,
                p.price AS plan_price, p.currency, p.billing_cycle,
                p.max_users, p.max_providers, p.max_patients, p.features
           FROM control.subscriptions s
           LEFT JOIN public.subscription_plans p ON p.id = s.plan_id
          WHERE s.practice_id = $1
          LIMIT 1`,
        [practiceId]
      );
      if (rows.length) return res.json({ source: 'control_plane', ...rows[0], scheduled_change: scheduledChange, next_billing_from: planSwitch.nextPeriodStart(rows[0]).toISOString() });
    }

    const legacy = await pool.query(`
      SELECT os.*, sp.name as plan_name, sp.display_name as plan_display_name,
             sp.description as plan_description, sp.price as plan_price,
             sp.billing_cycle, sp.max_users, sp.max_patients, sp.features
        FROM organization_settings os
        JOIN subscription_plans sp ON os.current_plan_id = sp.id
       LIMIT 1
    `);
    if (legacy.rows.length === 0) {
      return res.status(404).json({ error: 'No subscription found for this practice' });
    }
    res.json({ source: 'legacy', ...legacy.rows[0] });
  } catch (error) {
    console.error('Error fetching current plan:', error);
    res.status(500).json({ error: 'Failed to fetch current plan' });
  }
});

/**
 * POST /api/plans/start-trial { plan_id } — a practice on the free Listing plan starts the free
 * trial of a paid plan (admin). Once per practice: a practice that has had a trial subscribes.
 */
router.post('/start-trial', authorize('admin'), async (req, res) => {
  const pool = req.app.locals.pool;
  const practiceId = req.user.practiceId;
  if (!practiceId) return res.status(403).json({ error: 'Your account is not linked to a practice.' });
  try {
    const { rows: [sub] } = await pool.query(
      `SELECT s.*, p.features AS from_features FROM control.subscriptions s LEFT JOIN public.subscription_plans p ON p.id = s.plan_id
        WHERE s.practice_id = $1`, [practiceId]);
    if (!sub) return res.status(409).json({ error: 'This practice has no subscription record. Contact support.' });
    const onListing = sub.from_features && (sub.from_features.listing === true || sub.from_features.listing === 'true');
    if (!onListing) return res.status(409).json({ error: 'A free trial starts from the free Listing plan.' });
    if (sub.trial_end) return res.status(409).json({ error: 'This practice has already had its free trial — subscribe to a plan instead.' });
    const { rows: [plan] } = await pool.query(
      'SELECT * FROM public.subscription_plans WHERE id = $1 AND is_active = true AND COALESCE(trial_days, 0) > 0 AND COALESCE(price, 0) > 0', [req.body && req.body.plan_id]);
    if (!plan) return res.status(400).json({ error: 'That plan has no free trial.' });
    const trialEnd = new Date(Date.now() + plan.trial_days * 86400000);
    await pool.query(
      `UPDATE control.subscriptions SET plan_id = $2, plan_name = $3, status = 'trialing', trial_end = $4, current_period_end = $4, updated_at = now()
        WHERE practice_id = $1`, [practiceId, plan.id, plan.name, trialEnd]);
    invalidateEntitlements(practiceId);
    await pool.query(
      `INSERT INTO control.audit_log (operator_id, action, target_type, target_id, tenant_id, detail)
       VALUES (NULL, 'tenant.listing_trial_start', 'tenant', $1, $1, $2)`,
      [sub.tenant_id, JSON.stringify({ by: req.user.email, plan: plan.name, trialEnd })]).catch(() => {});
    res.json({ plan_id: plan.id, plan_name: plan.name, status: 'trialing', trial_end: trialEnd });
  } catch (e) {
    console.error('Error starting a trial from Listing:', e.message);
    res.status(500).json({ error: 'Could not start the trial.' });
  }
});

/**
 * GET /api/plans/usage — what the practice has and uses: providers and locations (included, extra
 * bought, limit, in use, price of one more) and hosted storage. Any signed-in staff member.
 */
router.get('/usage', async (req, res) => {
  try {
    if (!req.user.practiceId) return res.status(403).json({ error: 'Your account is not linked to a practice.' });
    res.json(await require('../services/planAddons').usage(req.app.locals.pool, req.db || req.app.locals.pool, req.user.practiceId));
  } catch (e) {
    if (e.status) return res.status(e.status).json({ error: e.message });
    console.error('Error reading plan usage:', e.message);
    res.status(500).json({ error: 'Could not read your plan usage.' });
  }
});

/**
 * PUT /api/plans/addons { extraProviders?, extraLocations? } — buy or remove extra providers and
 * locations (admin). Billed through Stripe for a Stripe-billed practice (prorated), else recorded.
 */
router.put('/addons', authorize('admin'), async (req, res) => {
  try {
    if (!req.user.practiceId) return res.status(403).json({ error: 'Your account is not linked to a practice.' });
    const A = require('../services/planAddons');
    const before = await A.usage(req.app.locals.pool, req.db || req.app.locals.pool, req.user.practiceId);
    const out = await A.setAddons(req.app.locals.pool, req.db || req.app.locals.pool, req.user.practiceId, req.body || {});
    await req.app.locals.pool.query(
      `INSERT INTO control.audit_log (operator_id, action, target_type, target_id, tenant_id, detail)
       SELECT NULL, 'tenant.addons_change', 'tenant', s.tenant_id, s.tenant_id, $2 FROM control.subscriptions s WHERE s.practice_id = $1`,
      [req.user.practiceId, JSON.stringify({ by: req.user.email, providers: [before.providers.extra, out.providers.extra], locations: [before.locations.extra, out.locations.extra] })])
      .catch(() => {});
    res.json(out);
  } catch (e) {
    if (e.status) return res.status(e.status).json({ error: e.message });
    if (e.statusCode && !e.type) return res.status(e.statusCode).json({ error: e.message });
    console.error('Error changing add-ons:', e.message);
    res.status(502).json({ error: 'The change could not be made. Nothing was charged or changed.' });
  }
});

/**
 * Subscribe this practice through Stripe Checkout — how a free trial (or any practice Stripe
 * does not bill yet) becomes a paying one. Returns the Checkout URL; the signed webhook
 * attaches the subscription to this practice when payment is set up (signup intent kind
 * 'upgrade'). Days left on a trial carry over, so nobody pays before their trial ends.
 */
router.post('/checkout', authorize('admin'), async (req, res) => {
  const pool = req.app.locals.pool;
  const planId = req.body && req.body.plan_id;
  const practiceId = req.user.practiceId;
  const tenantId = req.tenant && req.tenant.tenantId;
  if (!planId) return res.status(400).json({ error: 'Plan ID is required' });
  if (!practiceId || !tenantId) return res.status(403).json({ error: 'Your account is not linked to a practice.' });
  if (!billing.isConfigured()) return res.status(503).json({ error: 'Online payment is not available yet. Please contact support to subscribe.' });
  try {
    const { rows: [plan] } = await pool.query(
      'SELECT * FROM public.subscription_plans WHERE id = $1 AND is_active = true', [planId]);
    if (!plan) return res.status(404).json({ error: 'Plan not found' });
    if (!plan.stripe_price_id) return res.status(409).json({ error: 'That plan cannot be bought online yet. Please contact support.' });
    const { rows: [sub] } = await pool.query(
      `SELECT status, trial_end, stripe_subscription_id, seats, COALESCE((to_jsonb(s)->>'extra_locations')::int, 0) AS extra_locations
         FROM control.subscriptions s WHERE practice_id = $1`, [practiceId]);
    if (sub && sub.stripe_subscription_id && sub.status !== 'canceled') {
      return res.status(409).json({ error: 'This practice is already billed by Stripe — change plan instead.' });
    }
    const { rows: [pr] } = await pool.query('SELECT name FROM public.practices WHERE id = $1', [practiceId]);
    const trialLeft = sub && sub.trial_end ? Math.max(0, Math.floor((new Date(sub.trial_end) - Date.now()) / 86400000)) : 0;
    await pool.query(`UPDATE control.signup_intents SET status = 'expired' WHERE tenant_id = $1 AND kind = 'upgrade' AND status = 'pending'`, [tenantId]);
    await pool.query(`UPDATE control.signup_intents SET status = 'expired' WHERE LOWER(email) = LOWER($1) AND status = 'pending'`, [req.user.email]);
    const { rows: [intent] } = await pool.query(
      `INSERT INTO control.signup_intents (email, practice_name, first_name, last_name, password_hash, plan_id, kind, tenant_id, sample_data)
       VALUES ($1, $2, $3, $4, '', $5, 'upgrade', $6, false) RETURNING id`,
      [req.user.email, (pr && pr.name) || 'Practice', req.user.firstName || null, req.user.lastName || null, plan.id, tenantId]);
    const app = (process.env.FRONTEND_URL || 'http://localhost:3000').split(',')[0].trim().replace(/\/$/, '');
    const session = await billing.createSubscriptionCheckout({
      priceId: plan.stripe_price_id, email: req.user.email, clientReferenceId: intent.id, trialDays: trialLeft,
      // Extras the practice set up during its trial are billed from the start too.
      addons: [
        { priceId: plan.stripe_provider_price_id, quantity: (sub && sub.seats) || 0 },
        { priceId: plan.stripe_location_price_id, quantity: (sub && sub.extra_locations) || 0 },
      ],
      successUrl: `${app}/?subscribed=1`, cancelUrl: `${app}/`,
    });
    await pool.query('UPDATE control.signup_intents SET stripe_checkout_session_id = $2 WHERE id = $1', [intent.id, session.id]);
    res.status(201).json({ checkoutUrl: session.url });
  } catch (error) {
    console.error('Error starting subscription checkout:', error.message);
    res.status(502).json({ error: 'Could not start checkout. Please try again.' });
  }
});

/**
 * What switching to `planId` would do: when the new plan's features start, when its price is
 * billed from (the next billing period), and that nothing is charged now. Read-only.
 */
router.get('/preview/:planId', authorize('admin'), async (req, res) => {
  try {
    if (!req.user.practiceId) return res.status(403).json({ error: 'Your account is not linked to a practice.' });
    res.json(await planSwitch.previewSummary(req.app.locals.pool, req.user.practiceId, req.params.planId));
  } catch (e) {
    if (e.statusCode) return res.status(e.statusCode).json({ error: e.message, ...(e.upgrade_required ? { upgrade_required: true } : {}) });
    console.error('Plan preview error:', e.message);
    res.status(500).json({ error: 'Could not look up that plan change.' });
  }
});

/**
 * Switch the practice's plan (services/planSwitch.js). Billing changes from the next billing
 * period with no prorated charge; an upgrade's features apply at once, a downgrade's with that
 * next period. Recorded in control.subscription_changes and the platform audit log.
 * Admin-only; the practice comes from the session, never from the request.
 */
router.put('/current', authorize('admin'), async (req, res) => {
  const planId = req.body && req.body.plan_id;
  if (!planId) return res.status(400).json({ error: 'Plan ID is required' });
  if (!req.user.practiceId) return res.status(403).json({ error: 'Your account is not linked to a practice.' });
  try {
    const out = await planSwitch.requestSwitch({
      pool: req.app.locals.pool, db: req.db, practiceId: req.user.practiceId, user: req.user, ip: req.ip || null,
    }, planId);
    res.json({ ...(out.current || {}), ...out, prorated: false, scheduled: !out.immediate });
  } catch (e) {
    if (e.statusCode) return res.status(e.statusCode).json({ error: e.message, ...(e.upgrade_required ? { upgrade_required: true } : {}) });
    console.error('Error changing plan:', e.message);
    // Stripe's own message is actionable ("card declined"); a generic 500 is not.
    res.status(502).json({ error: e.message || 'Could not change the plan.' });
  }
});

/** DELETE /api/plans/scheduled — cancel a plan change that has not started yet. */
router.delete('/scheduled', authorize('admin'), async (req, res) => {
  if (!req.user.practiceId) return res.status(403).json({ error: 'Your account is not linked to a practice.' });
  try {
    res.json(await planSwitch.cancelScheduled({ pool: req.app.locals.pool, practiceId: req.user.practiceId, user: req.user, ip: req.ip || null }));
  } catch (e) {
    if (e.statusCode) return res.status(e.statusCode).json({ error: e.message });
    console.error('Error cancelling plan change:', e.message);
    res.status(502).json({ error: e.message || 'Could not cancel the plan change.' });
  }
});

// Invoices AureonCare has issued to this practice (practices invoiced by AureonCare, not by
// Stripe; Stripe-billed practices get Stripe's own invoices by email). Admin only.
async function ownTenantId(req) {
  const { rows: [t] } = await req.app.locals.pool.query('SELECT id FROM control.tenants WHERE practice_id = $1', [req.user.practiceId]);
  return t ? t.id : null;
}
router.get('/invoices', authorize('admin'), async (req, res) => {
  try {
    const tenantId = await ownTenantId(req);
    if (!tenantId) return res.json([]);
    const list = await require('../services/platformLedger').invoices({ tenantId, limit: 100 });
    res.json(list.filter((i) => i.status !== 'void').map((i) => ({
      id: i.id, number: i.invoice_number, issueDate: i.issue_date, dueDate: i.due_date, periodStart: i.period_start, periodEnd: i.period_end,
      currency: i.currency, total: Number(i.total_minor) / 100, balance: Number(i.balance_minor) / 100, status: i.status })));
  } catch (e) {
    if (e.code === '42P01') return res.json([]);
    console.error('Error listing AureonCare invoices:', e.message);
    res.status(500).json({ error: 'Could not load invoices.' });
  }
});
router.get('/invoices/:id/print', authorize('admin'), async (req, res) => {
  try {
    if (!/^[0-9a-f-]{36}$/i.test(req.params.id)) return res.status(400).json({ error: 'Invalid id.' });
    const L = require('../services/platformLedger');
    const tenantId = await ownTenantId(req);
    const inv = await L.invoice(req.params.id).catch(() => null);
    // Another practice's invoice reads as not found.
    if (!tenantId || !inv || inv.tenant_id !== tenantId || inv.status === 'void') return res.status(404).json({ error: 'Invoice not found.' });
    res.set('Content-Type', 'text/html; charset=utf-8');
    res.set('Cache-Control', 'no-store');
    res.send(await L.invoiceHtml(inv.id));
  } catch (e) {
    console.error('Error printing AureonCare invoice:', e.message);
    res.status(500).json({ error: 'Could not load the invoice.' });
  }
});

// Get plan features and limits (includes provider seats)
router.get('/features', async (req, res) => {
  try {
    const pool = req.app.locals.pool;

    const result = await pool.query(`
      SELECT
        sp.name                    AS plan_name,
        sp.display_name            AS plan_display_name,
        sp.features,
        sp.max_users,
        sp.max_patients,
        sp.max_providers,
        sp.base_price_per_provider,
        os.provider_seats_purchased,
        os.is_trial,
        os.trial_end_date,
        os.plan_end_date,
        os.auto_renew,
        os.enforcement_enabled,
        -- users is shared by every practice: count this practice's active members only (sample accounts excluded).
        (SELECT COUNT(*) FROM public.users u JOIN public.memberships m ON m.user_id = u.id AND m.practice_id::text = $1::text AND m.status = 'active'
          WHERE u.status = 'active' AND m.role <> 'patient' AND NOT COALESCE(u.is_sample, false)) AS current_users,
        (SELECT COUNT(*) FROM public.users u JOIN public.memberships m ON m.user_id = u.id AND m.practice_id::text = $1::text AND m.status = 'active'
          WHERE u.status = 'active' AND m.role = 'doctor' AND NOT COALESCE(u.is_sample, false)) AS current_providers
      FROM organization_settings os
      JOIN subscription_plans sp ON os.current_plan_id = sp.id
      LIMIT 1
    `, [(req.tenant && req.tenant.practiceId) || (req.user && req.user.practiceId) || null]);

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'No plan configured' });
    }

    const d = result.rows[0];
    // Patients live in the practice's own schema, so count them through the request's tenant
    // handle. On the shared pool this would count the default tenant's patients for everyone.
    d.current_patients = 0;
    if (req.db) {
      const { rows: pc } = await req.db.query(`SELECT COUNT(*)::int AS n FROM patients WHERE status = 'Active'`);
      d.current_patients = pc[0] ? pc[0].n : 0;
    }
    const effectiveProviderLimit =
      d.max_providers === -1 ? -1
        : d.max_providers + (d.provider_seats_purchased || 0);

    res.json({
      plan: {
        name:        d.plan_name,
        displayName: d.plan_display_name,
        isTrial:     d.is_trial,
        trialEndDate: d.trial_end_date,
        endDate:     d.plan_end_date,
        autoRenew:   d.auto_renew,
        enforcementEnabled: d.enforcement_enabled,
      },
      features: d.features || {},
      limits: {
        users: {
          max:       d.max_users,
          current:   parseInt(d.current_users, 10),
          unlimited: d.max_users === -1,
        },
        patients: {
          max:       d.max_patients,
          current:   parseInt(d.current_patients, 10),
          unlimited: d.max_patients === -1,
        },
        providers: {
          included:  d.max_providers,
          purchased: d.provider_seats_purchased || 0,
          effective: effectiveProviderLimit,
          current:   parseInt(d.current_providers, 10),
          unlimited: d.max_providers === -1,
          additionalSeatPrice: d.base_price_per_provider,
        },
      },
    });
  } catch (error) {
    console.error('Error fetching plan features:', error);
    res.status(500).json({ error: 'Failed to fetch plan features' });
  }
});

// Purchase additional provider seats (admin only).
//
// Same defect as PUT /current: it increments purchased seats on the shared
// organization_settings row with no authorization at all, so any signed-in user could
// grant themselves capacity nobody paid for.
router.post('/provider-seats', authorize('admin'), async (req, res) => {
  try {
    const pool = req.app.locals.pool;
    const { additionalSeats } = req.body;

    if (!additionalSeats || additionalSeats < 1) {
      return res.status(400).json({ error: 'additionalSeats must be a positive integer' });
    }

    const result = await pool.query(`
      UPDATE organization_settings
      SET provider_seats_purchased = provider_seats_purchased + $1,
          updated_at = NOW()
      WHERE id = (SELECT id FROM organization_settings LIMIT 1)
      RETURNING provider_seats_purchased
    `, [parseInt(additionalSeats, 10)]);

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Organization settings not found' });
    }

    res.json({
      message: `${additionalSeats} provider seat(s) added.`,
      totalPurchasedSeats: result.rows[0].provider_seats_purchased,
    });
  } catch (error) {
    console.error('Error adding provider seats:', error);
    // A constraint the request broke is the caller's to fix, not a server fault.
    if (sendDbError(res, error, 'Failed to add provider seats')) return;
    res.status(500).json({ error: 'Failed to add provider seats' });
  }
});

module.exports = router;
