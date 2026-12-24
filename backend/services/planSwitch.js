// A practice switching its own plan from Settings → Subscription Plan.
//
// Billing changes from the NEXT billing period, never with a prorated charge:
//   upgrade    the new plan's features apply at once; the new price is billed from the next period.
//   downgrade  features and price both change at the start of the next period, so the practice
//              keeps what it has paid for this period. Until then the change is "scheduled".
//   trial      a practice on its free trial (not billed yet) switches at once; billing starts
//              when the trial ends, on whichever plan it is on then.
// "Next period" is the Stripe renewal date (current_period_end) when there is one, otherwise the
// first day of next month.
//
// Every switch is one row in control.subscription_changes, which the platform console shows in
// the tenant's Subscription panel, plus an audit entry (subscription.plan_change_requested /
// subscription.plan_changed). The daily job applies scheduled downgrades that have fallen due.

const billing = require('./platformBilling');
const { invalidateEntitlements } = require('./entitlements');
const { logPlatformAction } = require('./platformAudit');

const err = (statusCode, message, extra = {}) => Object.assign(new Error(message), { statusCode, ...extra });
const isListing = (p) => Boolean(p && p.features && (p.features.listing === true || p.features.listing === 'true'));

function firstOfNextMonth(now = new Date()) {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
}

/** When the next billing period starts for this subscription. */
function nextPeriodStart(sub, now = new Date()) {
  const trialing = sub.status === 'trialing' && !sub.stripe_subscription_id;
  if (trialing && sub.trial_end && new Date(sub.trial_end) > now) return new Date(sub.trial_end);
  if (sub.current_period_end && new Date(sub.current_period_end) > now) return new Date(sub.current_period_end);
  return firstOfNextMonth(now);
}

async function loadState(pool, practiceId, planId) {
  const { rows: [sub] } = await pool.query(
    `SELECT s.*, COALESCE((to_jsonb(s)->>'extra_locations')::int, 0) AS extra_locations_n,
            p.price AS old_price, p.name AS old_plan_name, p.display_name AS old_plan_display_name, p.features AS old_features,
            p.currency AS old_currency
       FROM control.subscriptions s LEFT JOIN public.subscription_plans p ON p.id = s.plan_id
      WHERE s.practice_id = $1 LIMIT 1`, [practiceId]);
  if (!sub) throw err(409, 'This practice has no subscription record. Contact support.');
  const { rows: [plan] } = await pool.query('SELECT * FROM public.subscription_plans WHERE id = $1 AND is_active = true', [planId]);
  if (!plan) throw err(404, 'Plan not found');
  const { rows: [scheduled] } = await pool.query(
    `SELECT * FROM control.subscription_changes WHERE tenant_id = $1 AND status = 'scheduled'`, [sub.tenant_id]).catch(() => ({ rows: [] }));
  return { sub, plan, scheduled: scheduled || null };
}

/** What switching to `planId` would do, without doing it. */
async function preview(pool, practiceId, planId, now = new Date()) {
  const { sub, plan, scheduled } = await loadState(pool, practiceId, planId);
  const stripeBilled = Boolean(sub.stripe_subscription_id && sub.status !== 'canceled');
  const trialing = sub.status === 'trialing' && !sub.stripe_subscription_id;
  const oldPrice = Number(sub.old_price || 0); const newPrice = Number(plan.price || 0);
  const direction = newPrice > oldPrice ? 'upgrade' : newPrice < oldPrice ? 'downgrade' : 'switch';
  const billingFrom = nextPeriodStart(sub, now);
  const accessFrom = trialing || direction !== 'downgrade' ? now : billingFrom;
  return {
    sub, plan, scheduled, direction, trialing, stripeBilled,
    billedVia: stripeBilled ? 'stripe' : trialing ? 'none' : 'manual',
    accessFrom, billingFrom, immediate: accessFrom <= now,
    fromPrice: oldPrice, toPrice: newPrice, currency: plan.currency || sub.old_currency || 'eur',
  };
}

function checkAllowed({ sub, plan, stripeBilled }) {
  if (sub.plan_id === plan.id) throw err(400, 'You are already on that plan.');
  if (isListing({ features: sub.old_features }) && Number(plan.price) > 0) {
    throw err(402, 'Start a free trial or subscribe to move from the free Listing plan.', { upgrade_required: true });
  }
  if (isListing(plan) && stripeBilled) {
    throw err(409, 'This practice is billed by Stripe. Cancel the subscription first (contact support), then move to the free Listing plan.');
  }
}
function checkBillable({ plan, stripeBilled }) {
  if (stripeBilled && !plan.stripe_price_id) throw err(409, 'That plan cannot be billed online yet. Please contact support to switch.');
}

/** Extras (providers, locations) carried to the new plan, trimmed to its room; refuses when usage does not fit. */
async function extrasFor(pool, db, practiceId, plan) {
  const addons = require('./planAddons');
  const now = await addons.usage(pool, db || pool, practiceId);
  const over = (kind, info, inc, cap) => (inc != null && cap != null && cap !== -1 && info.used > cap
    ? `${plan.display_name || plan.name} allows up to ${cap} ${kind}s and you have ${info.used} active. Deactivate some first.` : null);
  const tooBig = over('provider', now.providers, plan.included_providers, plan.max_providers)
    || over('location', now.locations, plan.included_locations, plan.max_locations);
  if (tooBig) throw err(409, tooBig);
  const roomFor = (inc, cap, price, extra, used) => {
    if (inc == null || !(Number(price) > 0)) return 0;
    const keep = Math.max(extra || 0, Math.max(0, used - inc));
    return cap == null || cap === -1 ? keep : Math.min(keep, Math.max(0, cap - inc));
  };
  return {
    provider: roomFor(plan.included_providers, plan.max_providers, plan.extra_provider_price, now.providers.extra, now.providers.used),
    location: roomFor(plan.included_locations, plan.max_locations, plan.extra_location_price, now.locations.extra, now.locations.used),
  };
}

async function setStripePrice(sub, plan, extras) {
  await billing.changeSubscriptionPlan({ subscriptionId: sub.stripe_subscription_id, newPriceId: plan.stripe_price_id, prorationBehavior: 'none' });
  await billing.setSubscriptionAddons({ subscriptionId: sub.stripe_subscription_id, prorationBehavior: 'none', addons: {
    provider: { priceId: plan.stripe_provider_price_id || null, quantity: extras.provider },
    location: { priceId: plan.stripe_location_price_id || null, quantity: extras.location },
  } });
}

async function applyPlan(pool, practiceId, plan, extras) {
  const { rows: [row] } = await pool.query(
    `UPDATE control.subscriptions
        SET plan_id = $2, plan_name = $3, seats = $4, extra_locations = $5, updated_at = now(),
            status = CASE WHEN $6::boolean THEN 'active' ELSE status END
      WHERE practice_id = $1 RETURNING plan_id, plan_name, status, current_period_end, trial_end`,
    [practiceId, plan.id, plan.name, extras.provider, extras.location, isListing(plan)]);
  invalidateEntitlements(practiceId);
  return row;
}

const planRef = (id, name, display) => (id ? { id, name: display || name } : null);

/**
 * Switch the practice's plan. ctx: { pool, db, practiceId, user, ip }.
 */
async function requestSwitch(ctx, planId, now = new Date()) {
  const { pool, db, practiceId, user, ip } = ctx;
  const pv = await preview(pool, practiceId, planId, now);
  const { sub, plan } = pv;
  checkAllowed(pv);
  const extras = await extrasFor(pool, db, practiceId, plan);
  checkBillable(pv);

  // Billing first: if Stripe refuses, nothing else changes.
  if (pv.stripeBilled) await setStripePrice(sub, plan, extras);

  // A change already waiting is replaced by this one.
  if (pv.scheduled) {
    await pool.query(`UPDATE control.subscription_changes SET status = 'cancelled', cancelled_at = now(), cancelled_by = $2, note = 'Replaced by a newer change'
                       WHERE id = $1`, [pv.scheduled.id, user && user.email || null]);
  }

  const status = pv.immediate ? 'applied' : 'scheduled';
  const { rows: [change] } = await pool.query(
    `INSERT INTO control.subscription_changes
       (tenant_id, practice_id, from_plan_id, from_plan_name, to_plan_id, to_plan_name, direction, requested_by_user_id, requested_by_email,
        access_from, billing_from, billed_via, from_price, to_price, currency, status, applied_at, note)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16, CASE WHEN $16 = 'applied' THEN now() END, $17)
     RETURNING *`,
    [sub.tenant_id, practiceId, sub.plan_id, sub.old_plan_display_name || sub.old_plan_name, plan.id, plan.display_name || plan.name, pv.direction,
      user && user.id || null, user && user.email || null, pv.accessFrom, pv.billingFrom, pv.billedVia, pv.fromPrice, pv.toPrice, pv.currency, status,
      JSON.stringify({ extras })]);

  let current = null;
  if (pv.immediate) current = await applyPlan(pool, practiceId, plan, extras);

  await logPlatformAction(pool, {
    actorType: 'tenant_user', actorLabel: user && user.email || null,
    action: pv.immediate ? 'subscription.plan_changed' : 'subscription.plan_change_scheduled',
    targetType: 'tenant', targetId: sub.tenant_id, tenantId: sub.tenant_id, ip,
    detail: {
      plan: { from: planRef(sub.plan_id, sub.old_plan_name, sub.old_plan_display_name), to: planRef(plan.id, plan.name, plan.display_name) },
      direction: pv.direction, accessFrom: pv.accessFrom.toISOString(), billingFrom: pv.billingFrom.toISOString(),
      billedVia: pv.billedVia, prorated: false, pushedToStripe: pv.stripeBilled, changeId: change.id,
    },
  }).catch((e) => console.error('[planSwitch] audit failed:', e.message));

  return { change, current, ...summary(pv) };
}

function summary(pv) {
  const name = pv.plan.display_name || pv.plan.name;
  const day = (d) => d.toISOString().slice(0, 10);
  let message;
  if (pv.trialing) message = `You are now on ${name}. Your free trial continues; billing starts when it ends (${day(pv.billingFrom)}).`;
  else if (pv.immediate) message = `You are now on ${name}. Its price applies from your next billing period (${day(pv.billingFrom)}); nothing is charged now.`;
  else message = `${name} starts on ${day(pv.accessFrom)}, with your next billing period. Until then you keep your current plan.`;
  if (!pv.trialing && pv.billedVia === 'manual') message += ' This practice is invoiced manually; the new price appears on your next invoice.';
  return {
    direction: pv.direction, immediate: pv.immediate, trialing: pv.trialing, billedVia: pv.billedVia,
    accessFrom: pv.accessFrom.toISOString(), billingFrom: pv.billingFrom.toISOString(),
    fromPrice: pv.fromPrice, toPrice: pv.toPrice, currency: pv.currency, message,
  };
}

async function previewSummary(pool, practiceId, planId) {
  const pv = await preview(pool, practiceId, planId);
  checkAllowed(pv); checkBillable(pv);
  return { ...summary(pv), replacesScheduled: pv.scheduled ? { toPlan: pv.scheduled.to_plan_name, accessFrom: pv.scheduled.access_from } : null };
}

/** The change waiting for this practice, if any. */
async function scheduledFor(pool, practiceId) {
  const { rows: [c] } = await pool.query(
    `SELECT id, to_plan_id, to_plan_name, from_plan_name, direction, access_from, billing_from, requested_at, requested_by_email
       FROM control.subscription_changes WHERE practice_id = $1 AND status = 'scheduled' LIMIT 1`, [practiceId]).catch(() => ({ rows: [] }));
  return c || null;
}

/** Cancel the waiting change; on Stripe the price goes back to the current plan's. */
async function cancelScheduled(ctx) {
  const { pool, practiceId, user, ip } = ctx;
  const c = await scheduledFor(pool, practiceId);
  if (!c) throw err(404, 'There is no plan change waiting.');
  const { rows: [sub] } = await pool.query(
    `SELECT s.*, p.stripe_price_id, p.stripe_provider_price_id, p.stripe_location_price_id, COALESCE((to_jsonb(s)->>'extra_locations')::int, 0) AS extra_locations_n
       FROM control.subscriptions s LEFT JOIN public.subscription_plans p ON p.id = s.plan_id WHERE s.practice_id = $1`, [practiceId]);
  if (sub.stripe_subscription_id && sub.status !== 'canceled' && sub.stripe_price_id) {
    await setStripePrice(sub, sub, { provider: sub.seats || 0, location: sub.extra_locations_n || 0 });
  }
  await pool.query(`UPDATE control.subscription_changes SET status = 'cancelled', cancelled_at = now(), cancelled_by = $2 WHERE id = $1`,
    [c.id, user && user.email || null]);
  await logPlatformAction(pool, {
    actorType: 'tenant_user', actorLabel: user && user.email || null, action: 'subscription.plan_change_cancelled',
    targetType: 'tenant', targetId: sub.tenant_id, tenantId: sub.tenant_id, ip, detail: { changeId: c.id, toPlan: c.to_plan_name, accessFrom: c.access_from },
  }).catch(() => {});
  return { cancelled: true };
}

/** Apply scheduled changes that have fallen due (the daily job; also on reading the current plan). */
async function applyDue(pool, { practiceId = null, now = new Date() } = {}) {
  const out = { applied: 0, failed: 0 };
  let due = [];
  try {
    ({ rows: due } = await pool.query(
      `SELECT c.*, p.name AS plan_name_raw FROM control.subscription_changes c JOIN public.subscription_plans p ON p.id = c.to_plan_id
        WHERE c.status = 'scheduled' AND c.access_from <= $1 AND ($2::uuid IS NULL OR c.practice_id = $2) ORDER BY c.access_from LIMIT 200`, [now, practiceId]));
  } catch (e) { if (e.code === '42P01') return out; throw e; }
  for (const c of due) {
    try {
      const { rows: [plan] } = await pool.query('SELECT * FROM public.subscription_plans WHERE id = $1', [c.to_plan_id]);
      let extras = { provider: 0, location: 0 };
      try { extras = (JSON.parse(c.note || '{}').extras) || extras; } catch (_) { /* keep defaults */ }
      await applyPlan(pool, c.practice_id, plan, extras);
      await pool.query(`UPDATE control.subscription_changes SET status = 'applied', applied_at = now() WHERE id = $1`, [c.id]);
      await logPlatformAction(pool, {
        actorType: 'system', actorLabel: 'scheduled plan change', action: 'subscription.plan_changed',
        targetType: 'tenant', targetId: c.tenant_id, tenantId: c.tenant_id,
        detail: { plan: { from: planRef(c.from_plan_id, c.from_plan_name), to: planRef(c.to_plan_id, c.to_plan_name) }, direction: c.direction, changeId: c.id, scheduled: true, prorated: false },
      }).catch(() => {});
      out.applied += 1;
    } catch (e) { out.failed += 1; console.error(`[planSwitch] could not apply change ${c.id}:`, e.message); }
  }
  return out;
}

/** History for the platform console. */
async function history(pool, tenantId, limit = 50) {
  const { rows } = await pool.query(
    `SELECT id, from_plan_name, to_plan_name, direction, status, requested_by_email, requested_at, access_from, billing_from,
            billed_via, from_price, to_price, currency, applied_at, cancelled_at, cancelled_by
       FROM control.subscription_changes WHERE tenant_id = $1 ORDER BY requested_at DESC LIMIT $2`, [tenantId, limit]);
  return rows;
}

module.exports = { requestSwitch, previewSummary, scheduledFor, cancelScheduled, applyDue, history, nextPeriodStart, firstOfNextMonth };
