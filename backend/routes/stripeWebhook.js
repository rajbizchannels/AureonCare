const express = require('express');
const crypto = require('crypto');
const router = express.Router();

// ─── Signature verification ───────────────────────────────────────────────────
// Stripe sends a `Stripe-Signature` header containing a timestamp and one or
// more HMAC-SHA256 signatures.  We must verify using the RAW request body
// (before any JSON parsing), which is why this route is mounted before
// express.json() in server.js.

const TOLERANCE_SECONDS = 300; // 5 minutes — Stripe's own default

/**
 * Resolve the active webhook secret.
 * Source: AC_STRIPE_WHS / STRIPE_WEBHOOK_SECRET. A secret left in the old settings row is
 * read only when neither is set (deprecated, logged).
 */
let legacyWarned = false;
async function resolveWebhookSecret(pool) {
  // The platform's own secret is the only supported source (SEC-38: the shared DB row used
  // to override it, which let whoever could edit that row sign forged events).
  const platformSecret = process.env.AC_STRIPE_WHS || process.env.STRIPE_WEBHOOK_SECRET || null;
  if (platformSecret) return platformSecret;
  // Deprecated fallback, for an install upgraded from when the secret was entered on the
  // Integrations screen. Nothing in the product can write this row any more, so it can
  // only hold what was saved before; move it to AC_STRIPE_WHS.
  try {
    const { rows } = await pool.query('SELECT webhook_secret FROM stripe_integration_settings LIMIT 1');
    const legacy = rows[0] && rows[0].webhook_secret;
    if (legacy) {
      if (!legacyWarned) {
        legacyWarned = true;
        console.warn('[stripe-webhook] using the legacy webhook secret stored in the database. '
          + 'Set AC_STRIPE_WHS instead; this fallback will be removed.');
      }
      return legacy;
    }
  } catch { /* table absent: no legacy value */ }
  return null;
}

/**
 * Verify the Stripe-Signature header against the raw body.
 * Returns the parsed event object or throws on failure.
 */
function verifyAndParseEvent(rawBody, sigHeader, secret) {
  if (!sigHeader) throw new Error('Missing Stripe-Signature header');
  if (!secret)    throw new Error('Webhook secret not configured');

  // Parse header: t=<timestamp>,v1=<sig>[,v1=<sig>...]
  const parts = {};
  sigHeader.split(',').forEach((part) => {
    const [key, value] = part.split('=');
    if (key === 'v1') {
      parts.v1 = parts.v1 || [];
      parts.v1.push(value);
    } else {
      parts[key] = value;
    }
  });

  if (!parts.t || !parts.v1) throw new Error('Invalid Stripe-Signature format');

  const timestamp = parseInt(parts.t, 10);
  const now = Math.floor(Date.now() / 1000);
  if (Math.abs(now - timestamp) > TOLERANCE_SECONDS) {
    throw new Error(`Webhook timestamp too old (${Math.abs(now - timestamp)}s)`);
  }

  const payload = `${parts.t}.${rawBody}`;
  const expected = crypto
    .createHmac('sha256', secret)
    .update(payload, 'utf8')
    .digest('hex');

  const matched = parts.v1.some((sig) =>
    crypto.timingSafeEqual(Buffer.from(sig, 'hex'), Buffer.from(expected, 'hex'))
  );
  if (!matched) throw new Error('Stripe signature mismatch');

  return JSON.parse(rawBody);
}

// ─── Event handlers ───────────────────────────────────────────────────────────

async function handlePaymentIntentSucceeded(pool, paymentIntent) {
  const { id, amount, charges } = paymentIntent;
  const charge = charges?.data?.[0];

  const amountDecimal = (amount / 100).toFixed(2);
  const cardLast4  = charge?.payment_method_details?.card?.last4   || null;
  const cardBrand  = charge?.payment_method_details?.card?.brand    || null;
  const receiptUrl = charge?.receipt_url                            || null;

  // Update any payment row that holds this PaymentIntent as its transaction_id
  const result = await pool.query(`
    UPDATE payments
    SET payment_status = 'completed',
        payment_date   = NOW(),
        card_last_four = COALESCE($1, card_last_four),
        card_brand     = COALESCE($2, card_brand),
        notes          = COALESCE(notes || ' | Receipt: ' || $3, notes),
        updated_at     = NOW()
    WHERE transaction_id = $4
    RETURNING id, patient_id, claim_id
  `, [cardLast4, cardBrand, receiptUrl, id]);

  if (result.rowCount === 0) {
    // No existing payment row — create one so the event isn't lost
    const paymentNumber = `STRIPE-${id.slice(-8).toUpperCase()}`;
    await pool.query(`
      INSERT INTO payments (
        payment_number, amount, payment_method, payment_status,
        transaction_id, card_last_four, card_brand, payment_date,
        description, created_at, updated_at
      ) VALUES ($1, $2, 'card', 'completed', $3, $4, $5, NOW(),
                'Stripe payment (webhook)', NOW(), NOW())
      ON CONFLICT (payment_number) DO NOTHING
    `, [paymentNumber, amountDecimal, id, cardLast4, cardBrand]);
  }

  // If this PaymentIntent is linked to a billing invoice, mark it paid
  if (result.rows[0]?.claim_id) {
    await pool.query(`
      UPDATE billing_invoices
      SET status     = 'paid',
          paid_date  = NOW(),
          updated_at = NOW()
      WHERE claim_id::text = $1::text AND status <> 'paid'
    `, [result.rows[0].claim_id]).catch(() => {}); // ignore if table doesn't exist
  }

  console.log(`[stripe-webhook] payment_intent.succeeded: ${id} ($${amountDecimal})`);
}

async function handlePaymentIntentFailed(pool, paymentIntent) {
  const { id, last_payment_error } = paymentIntent;
  const reason = last_payment_error?.message || 'Payment declined';

  await pool.query(`
    UPDATE payments
    SET payment_status = 'failed',
        notes          = COALESCE(notes || ' | Failure: ' || $1, 'Failure: ' || $1),
        updated_at     = NOW()
    WHERE transaction_id = $2
  `, [reason, id]);

  console.log(`[stripe-webhook] payment_intent.payment_failed: ${id} — ${reason}`);
}

/**
 * Self-serve signup completing: provision the tenant the customer just paid for.
 *
 * Provisioning is driven from here rather than from the browser hitting the success URL,
 * so a customer who closes the tab still gets their workspace and a forged redirect gets
 * nothing. Returns true if this session was a platform signup (and so is not a clinic
 * payment).
 *
 * Idempotent: Stripe retries webhooks, and the row is claimed with a conditional UPDATE so
 * two concurrent deliveries cannot both provision.
 */
async function handleSignupCheckout(pool, session) {
  const intentId = session.client_reference_id;
  if (!intentId) return false;

  // Claim the intent. Only the delivery that flips pending -> provisioning proceeds.
  const { rows } = await pool.query(
    `UPDATE control.signup_intents
        SET status = 'provisioning',
            stripe_customer_id = COALESCE($2, stripe_customer_id),
            stripe_subscription_id = COALESCE($3, stripe_subscription_id)
      WHERE id = $1 AND status = 'pending'
      RETURNING *`,
    [intentId,
     typeof session.customer === 'string' ? session.customer : session.customer?.id || null,
     typeof session.subscription === 'string' ? session.subscription : session.subscription?.id || null]
  );
  if (rows.length === 0) {
    // Either not one of ours, or already handled — check which, so a genuine clinic
    // payment still falls through to the payments path below.
    const { rows: known } = await pool.query(
      'SELECT 1 FROM control.signup_intents WHERE id = $1', [intentId]
    );
    if (known.length) {
      console.log(`[stripe-webhook] signup ${intentId} already provisioned, ignoring retry`);
      return true;
    }
    return false;
  }
  const intent = rows[0];

  // A practice that already exists (usually at the end of a free trial) subscribing from
  // Settings → Subscription Plans: attach the Stripe subscription to it.
  if (intent.kind === 'upgrade') {
    try {
      const { rows: [plan] } = await pool.query('SELECT id, name FROM public.subscription_plans WHERE id = $1', [intent.plan_id]);
      await pool.query(
        `UPDATE control.subscriptions
            SET plan_id = $2, plan_name = $3, status = 'active', stripe_customer_id = $4, stripe_subscription_id = $5,
                trial_end = NULL, updated_at = now()
          WHERE tenant_id = $1`,
        [intent.tenant_id, plan ? plan.id : intent.plan_id, plan ? plan.name : null, intent.stripe_customer_id, intent.stripe_subscription_id]);
      await pool.query(`UPDATE control.signup_intents SET status='completed', completed_at=now() WHERE id=$1`, [intentId]);
      try { require('../services/entitlements').invalidateEntitlements(); } catch { /* cache only */ }
      await pool.query(
        `INSERT INTO control.audit_log (operator_id, action, target_type, target_id, tenant_id, detail)
         VALUES (NULL, 'tenant.self_serve_subscribe', 'tenant', $1, $1, $2)`,
        [intent.tenant_id, JSON.stringify({ email: intent.email, planId: intent.plan_id })]).catch(() => {});
      console.log(`[stripe-webhook] tenant ${intent.tenant_id} subscribed (plan ${intent.plan_id})`);
    } catch (err) {
      await pool.query(`UPDATE control.signup_intents SET status='failed', failure_reason=$2 WHERE id=$1`, [intentId, String(err.message).slice(0, 500)]).catch(() => {});
      console.error(`[stripe-webhook] SUBSCRIBE FAILED for paid upgrade ${intentId}:`, err);
    }
    return true;
  }

  try {
    const { provisionTenant } = require('../services/tenantProvisioning');
    const { tenant, adminUserId } = await provisionTenant(pool, {
      name: intent.practice_name,
      planId: intent.plan_id,
      country: intent.country,
      timezone: intent.timezone,
      subscription: {
        status: 'active',
        stripeCustomerId: intent.stripe_customer_id,
        stripeSubscriptionId: intent.stripe_subscription_id,
      },
      admin: {
        email: intent.email,
        passwordHash: intent.password_hash,
        firstName: intent.first_name,
        lastName: intent.last_name,
      },
    });

    await pool.query(
      `UPDATE control.signup_intents
          SET status='completed', tenant_id=$2, completed_at=now() WHERE id=$1`,
      [intentId, tenant.id]
    );
    await require('../services/baa').recordFromSignup(pool, intent, tenant.practice_id, adminUserId);

    // The platform trail records tenants appearing without an operator having acted.
    await pool.query(
      `INSERT INTO control.audit_log (operator_id, action, target_type, target_id, tenant_id, detail)
       VALUES (NULL, 'tenant.self_serve_create', 'tenant', $1, $1, $2)`,
      [tenant.id, JSON.stringify({ email: intent.email, practice: intent.practice_name, adminUserId })]
    ).catch((e) => console.error('[stripe-webhook] signup audit failed:', e.message));

    console.log(`[stripe-webhook] provisioned tenant ${tenant.slug} for ${intent.email}`);

    // A plan bought with a free trial starts with sample data, like the no-card trial.
    const { rows: [bought] } = await pool.query('SELECT trial_days FROM public.subscription_plans WHERE id = $1', [intent.plan_id]).catch(() => ({ rows: [] }));
    if (intent.sample_data !== false && bought && Number(bought.trial_days) > 0) {
      await require('../services/sampleData').seedSampleData(pool, { practiceId: tenant.practice_id, schemaName: tenant.schema_name, userId: adminUserId })
        .catch((e) => console.error('[stripe-webhook] sample data failed (the workspace is fine):', e.message));
    }
  } catch (err) {
    // Leave a durable trace: the customer has paid, so this needs operator attention
    // rather than a silent failure.
    await pool.query(
      `UPDATE control.signup_intents SET status='failed', failure_reason=$2 WHERE id=$1`,
      [intentId, String(err.message).slice(0, 500)]
    ).catch(() => {});
    console.error(`[stripe-webhook] PROVISIONING FAILED for paid signup ${intentId}:`, err);
  }
  return true;
}

// ── Platform billing ledger ───────────────────────────────────────────────────
// A local, append-only record of what each tenant was invoiced and paid, so the console
// can report revenue without querying Stripe on every page — and so the history survives
// a rotated key or a closed account. recordEvent is idempotent on the Stripe object id,
// which is what makes a webhook retry safe.

const ledger = require('../services/billingLedger');
const platformNotify = require('../services/platformNotify');

async function recordInvoiceEvent(pool, event) {
  const inv = event.data.object;
  const customerId = typeof inv.customer === 'string' ? inv.customer : inv.customer?.id;
  const { tenant_id, practice_id } = await ledger.tenantForCustomer(customerId);
  const paid = event.type === 'invoice.paid' || event.type === 'invoice.payment_succeeded';
  await ledger.recordEvent({
    tenantId: tenant_id || null,
    practiceId: practice_id || null,
    eventType: paid ? 'invoice.paid' : 'invoice.payment_failed',
    // The invoice id, not the event id: Stripe sends invoice.paid AND
    // invoice.payment_succeeded for the same invoice, and booking both would double the
    // revenue. Keying on the invoice makes the second one a no-op.
    stripeObjectId: paid ? inv.id : `${inv.id}:failed:${inv.attempt_count || 0}`,
    stripeCustomerId: customerId || null,
    amountMinor: paid ? (inv.amount_paid || 0) : 0,
    currency: inv.currency || null,
    description: inv.number ? `Invoice ${inv.number}` : 'Invoice',
    occurredAt: inv.status_transitions?.paid_at || inv.created,
    detail: { hosted_invoice_url: inv.hosted_invoice_url || null, amount_due: inv.amount_due },
  });

  // A failed payment is the one invoice outcome someone must act on. Keyed on the invoice
  // and attempt so Stripe's retries of the SAME attempt do not re-alert, while a genuine
  // second attempt failing does.
  if (!paid) {
    platformNotify.notifyAsync(pool, {
      action: 'payment.failed',
      tenantId: tenant_id || null,
      dedupeKey: `payment.failed:${inv.id}:${inv.attempt_count || 0}`,
      detail: {
        invoice: inv.number || inv.id,
        amountDue: ((inv.amount_due || 0) / 100).toFixed(2),
        currency: (inv.currency || '').toUpperCase(),
        attempt: inv.attempt_count || 1,
        invoiceUrl: inv.hosted_invoice_url || null,
      },
    });
  }
}

async function recordRefundEvent(pool, event) {
  const charge = event.data.object;
  const customerId = typeof charge.customer === 'string' ? charge.customer : charge.customer?.id;
  const { tenant_id, practice_id } = await ledger.tenantForCustomer(customerId);
  await ledger.recordEvent({
    tenantId: tenant_id || null,
    practiceId: practice_id || null,
    eventType: 'charge.refunded',
    // Keyed on the charge plus the refunded total, so a SECOND partial refund on the same
    // charge is recorded rather than swallowed as a duplicate.
    stripeObjectId: `${charge.id}:refund:${charge.amount_refunded}`,
    stripeCustomerId: customerId || null,
    amountMinor: -(charge.amount_refunded || 0),
    currency: charge.currency || null,
    description: 'Refund',
    occurredAt: charge.created,
  });
}

async function handleCheckoutSessionCompleted(pool, session) {
  // A platform signup is not a clinic payment — it has no `payments` row to reconcile.
  if (await handleSignupCheckout(pool, session)) return;

  const { id, payment_intent, amount_total, customer_details } = session;
  const amountDecimal = ((amount_total || 0) / 100).toFixed(2);

  // If we stored the session ID as the transaction_id, update it now
  // and replace with the real PaymentIntent ID for future lookups.
  await pool.query(`
    UPDATE payments
    SET payment_status = 'completed',
        payment_date   = NOW(),
        transaction_id = COALESCE($1, transaction_id),
        notes          = COALESCE(notes || ' | Checkout: ' || $2, 'Checkout: ' || $2),
        updated_at     = NOW()
    WHERE transaction_id = $3 OR transaction_id = $1
  `, [payment_intent, id, id]);

  console.log(`[stripe-webhook] checkout.session.completed: ${id} ($${amountDecimal})`);
}

async function handleChargeRefunded(pool, charge) {
  const { payment_intent, amount_refunded } = charge;
  const refundDecimal = ((amount_refunded || 0) / 100).toFixed(2);

  await pool.query(`
    UPDATE payments
    SET payment_status = 'refunded',
        notes          = COALESCE(notes || $1, $1),
        updated_at     = NOW()
    WHERE transaction_id = $2
  `, [` | Refunded $${refundDecimal} via Stripe`, payment_intent]);

  console.log(`[stripe-webhook] charge.refunded: pi=${payment_intent} refund=$${refundDecimal}`);
}

async function handleDisputeCreated(pool, dispute) {
  const { id, charge, amount, reason } = dispute;
  const amountDecimal = ((amount || 0) / 100).toFixed(2);

  // Append a dispute note to the payment record — do NOT auto-flip status,
  // disputes can be won.
  await pool.query(`
    UPDATE payments
    SET notes      = COALESCE(notes || $1, $1),
        updated_at = NOW()
    FROM (
      SELECT id AS payment_id FROM payments WHERE transaction_id = $2 LIMIT 1
    ) sub
    WHERE payments.id = sub.payment_id
  `, [` | DISPUTE ${id}: ${reason} ($${amountDecimal}) — action required`, charge])
    .catch(() => {}); // charge ID lookup; best-effort

  console.warn(`[stripe-webhook] charge.dispute.created: ${id} ($${amountDecimal}) reason=${reason}`);
}

// ─── Route ────────────────────────────────────────────────────────────────────

/**
 * SEC-05 (S11): keep control.subscriptions in step with Stripe.
 *
 * Billing is per tenant, so a subscription event is matched to its tenant by the Stripe
 * customer id recorded on the subscription row. Events for an unknown customer are
 * ignored (they belong to another system or a not-yet-linked tenant) rather than
 * guessed at — mapping a payment event to the wrong clinic would be worse than dropping
 * it, and the platform console can link the customer id explicitly.
 *
 * Stripe status values map onto ours directly: trialing / active keep the workspace
 * writable; past_due / unpaid / canceled make it read-only via enforceActiveBilling.
 */
const STRIPE_STATUS_MAP = {
  trialing: 'trialing',
  active: 'active',
  past_due: 'past_due',
  unpaid: 'past_due',
  canceled: 'canceled',
  incomplete_expired: 'canceled',
};

async function handleSubscriptionChange(pool, subscription) {
  const customerId = typeof subscription.customer === 'string'
    ? subscription.customer
    : subscription.customer?.id;
  if (!customerId) return;

  const status = STRIPE_STATUS_MAP[subscription.status] || null;
  if (!status) {
    console.warn(`[stripe-webhook] unmapped subscription status "${subscription.status}" — ignoring`);
    return;
  }

  const periodEnd = subscription.current_period_end
    ? new Date(subscription.current_period_end * 1000)
    : null;
  // Stripe sends both ends of the period. Storing the start too is what lets a mid-period
  // change be prorated against the real period rather than one inferred from the billing
  // cycle, which is only approximate across months of unequal length.
  const periodStart = subscription.current_period_start
    ? new Date(subscription.current_period_start * 1000)
    : null;

  const { rows } = await pool.query(
    `UPDATE control.subscriptions
        SET status = $1,
            stripe_subscription_id = COALESCE($2, stripe_subscription_id),
            current_period_end = COALESCE($3, current_period_end),
            current_period_start = COALESCE($5, current_period_start),
            updated_at = now()
      WHERE stripe_customer_id = $4
      RETURNING tenant_id, practice_id`,
    [status, subscription.id || null, periodEnd, customerId, periodStart]
  );

  if (rows.length === 0) {
    console.warn(`[stripe-webhook] no tenant linked to Stripe customer ${customerId} — ignoring`);
    return;
  }

  // Extra providers / locations changed in Stripe (or confirmed after a change in the app).
  await require('../services/planAddons').syncFromStripe(pool, subscription)
    .catch((e) => console.error('[stripe-webhook] add-on sync failed:', e.message));

  // A cancellation is revenue walking out of the door — somebody should hear about it.
  // Keyed on the subscription and status so Stripe's retries of the same transition do not
  // re-alert, while a later re-cancellation does.
  if (status === 'canceled') {
    platformNotify.notifyAsync(pool, {
      action: 'subscription.canceled',
      tenantId: rows[0].tenant_id,
      dedupeKey: `subscription.canceled:${subscription.id}`,
      detail: { subscription: subscription.id, endedAt: periodEnd ? periodEnd.toISOString() : null },
    });
  }

  // Entitlements are cached per practice; drop the entry so the new status takes effect
  // on the next request rather than after the TTL.
  try {
    const { invalidateEntitlements } = require('../services/entitlements');
    invalidateEntitlements(rows[0].practice_id);
  } catch (_) { /* cache is best-effort */ }

  try {
    const { logPlatformAction } = require('../services/platformAudit');
    await logPlatformAction(pool, {
      action: 'subscription.stripe_sync',
      actorType: 'stripe',
      actorLabel: 'stripe webhook',
      targetType: 'tenant',
      targetId: rows[0].tenant_id,
      tenantId: rows[0].tenant_id,
      detail: { status, stripeCustomerId: customerId, stripeStatus: subscription.status },
    });
  } catch (_) { /* audit is best-effort */ }

  console.log(`[stripe-webhook] tenant ${rows[0].tenant_id} subscription -> ${status}`);
}

// NOTE: This route MUST receive the raw body for signature verification.
// It is mounted in server.js BEFORE express.json() with express.raw().
router.post('/', async (req, res) => {
  const pool = req.app.locals.pool;
  const rawBody = req.body; // Buffer (set by express.raw in server.js)
  const sigHeader = req.headers['stripe-signature'];

  let event;
  try {
    const secret = await resolveWebhookSecret(pool);
    event = verifyAndParseEvent(rawBody.toString('utf8'), sigHeader, secret);
  } catch (err) {
    console.error('[stripe-webhook] Verification failed:', err.message);
    return res.status(400).json({ error: err.message });
  }

  // Respond immediately — Stripe expects a 2xx within 30 s
  res.json({ received: true });

  // Process asynchronously so a slow DB write doesn't time out Stripe
  try {
    switch (event.type) {
      case 'payment_intent.succeeded':
        await handlePaymentIntentSucceeded(pool, event.data.object);
        break;
      case 'payment_intent.payment_failed':
        await handlePaymentIntentFailed(pool, event.data.object);
        break;
      case 'checkout.session.completed':
        await handleCheckoutSessionCompleted(pool, event.data.object);
        break;
      case 'charge.refunded':
        // Ledger FIRST, and independently: this is the platform's accounting record, and
        // it must not be lost because the unrelated clinic-payments reconciliation below
        // threw (its `payments` table may not even exist on a platform-only deployment).
        await recordRefundEvent(pool, event);
        await handleChargeRefunded(pool, event.data.object);
        break;
      case 'charge.dispute.created':
        await handleDisputeCreated(pool, event.data.object);
        break;
      // SEC-05 (S11): per-tenant subscription lifecycle -> control.subscriptions
      case 'customer.subscription.created':
      case 'customer.subscription.updated':
      case 'customer.subscription.deleted':
      case 'customer.subscription.paused':
      case 'customer.subscription.resumed':
        await handleSubscriptionChange(pool, event.data.object);
        break;
      case 'invoice.paid':
      case 'invoice.payment_failed':
      case 'invoice.payment_succeeded':
        // Ledger first, for the same reason as charge.refunded.
        await recordInvoiceEvent(pool, event);
        // The invoice carries the subscription's customer; re-read status from the
        // subscription object when Stripe expanded it, otherwise let the paired
        // customer.subscription.updated event carry the change.
        if (event.data.object.subscription && typeof event.data.object.subscription === 'object') {
          await handleSubscriptionChange(pool, event.data.object.subscription);
        }
        break;
      default:
        // Unhandled event types are silently acknowledged
        break;
    }
  } catch (err) {
    // Log but don't re-send a response — we already replied 200
    console.error(`[stripe-webhook] Error processing ${event.type}:`, err);
  }
});

module.exports = router;
module.exports.verifyAndParseEvent = verifyAndParseEvent;
