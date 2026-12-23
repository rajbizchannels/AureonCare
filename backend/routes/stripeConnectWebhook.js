const express = require('express');
const { verifyAndParseEvent } = require('./stripeWebhook');
const connect = require('../services/stripeConnect');

const router = express.Router();

/**
 * POST /api/stripe-connect-webhook — events from practices' connected Stripe accounts.
 *
 * Registered in the Stripe dashboard as a CONNECT webhook ("Events on connected accounts"), with
 * its own signing secret in AC_STRIPE_CONNECT_WHS. Every event carries `account` (the practice's
 * acct_…). Handled:
 *   checkout.session.completed / checkout.session.async_payment_succeeded → payment on the invoice
 *   charge.refunded → the refund on the card payment and its invoice
 *   invoice.paid / invoice.payment_failed / customer.subscription.updated|deleted → card-billed memberships
 *   account.updated → whether the practice can take card payments yet
 *
 * Accounts v2 (how practices' accounts are created now) reports account changes as THIN events —
 * v2.core.account[...] — from a second Stripe event destination (payload style "Thin") pointed at
 * this same URL, with its own signing secret in AC_STRIPE_CONNECT_THIN_WHS. A thin event names only
 * the account, so its state is re-read from Stripe rather than taken from the payload.
 * Mounted with express.raw() before the JSON parser, for the signature check.
 */
router.post('/', async (req, res) => {
  const pool = req.app.locals.pool; // raw-pool-ok: no user session; services resolve the tenant schema from the event
  // One secret per Stripe destination (snapshot events, thin events); either may sign a delivery.
  const secrets = [process.env.AC_STRIPE_CONNECT_WHS, process.env.AC_STRIPE_CONNECT_THIN_WHS]
    .flatMap((v) => String(v || '').split(',')).map((v) => v.trim()).filter(Boolean);
  const raw = Buffer.isBuffer(req.body) ? req.body.toString('utf8') : String(req.body || '');
  let event;
  let lastError = new Error('Webhook secret not configured');
  for (const secret of secrets) {
    try { event = verifyAndParseEvent(raw, req.headers['stripe-signature'], secret); break; } catch (e) { lastError = e; }
  }
  if (!event) {
    console.error('[stripe-connect] verification failed:', lastError.message);
    return res.status(400).json({ error: lastError.message });
  }
  try {
    let result = { handled: false };
    // Accounts v2 thin event: re-read the account it names.
    if (event.object === 'v2.core.event' && /^v2\.core\.account/.test(String(event.type))) {
      const ref = event.related_object;
      const id = ref && ref.type === 'v2.core.account' ? ref.id : null;
      if (id && /^acct_[A-Za-z0-9]+$/.test(id)) {
        const known = (await pool.query('SELECT 1 FROM public.practices WHERE stripe_account_id = $1', [id])).rowCount > 0;
        if (known) { await connect.fetchAndSave(pool, id); result = { handled: true }; }
      }
      return res.json({ received: true, ...result });
    }
    switch (event.type) {
      case 'checkout.session.completed':
      case 'checkout.session.async_payment_succeeded':
        result = event.data.object && event.data.object.mode === 'subscription'
          ? await require('../services/memberships').onCheckoutCompleted(pool, event)
          : await connect.recordCheckoutPayment(pool, event);
        // A gift voucher bought online: email the code once its sale invoice is paid.
        if (result && result.recorded && result.invoiceId) {
          await require('../services/giftVouchers').onSalePaid(pool, ((event.data.object || {}).metadata || {}).practice_id, result.invoiceId);
        }
        break;
      // Saved-card and card-reader charges (recorded by the app too; idempotent on the intent).
      case 'payment_intent.succeeded':
        result = await require('../services/cardPresent').recordIntentSucceeded(pool, event);
        break;
      // Card-billed patient memberships (Stripe subscriptions on the practice's account).
      case 'invoice.paid':
        result = await require('../services/memberships').onInvoicePaid(pool, event);
        break;
      case 'invoice.payment_failed':
        result = await require('../services/memberships').onInvoiceFailed(pool, event);
        break;
      case 'customer.subscription.updated':
      case 'customer.subscription.deleted':
        result = await require('../services/memberships').onSubscriptionChanged(pool, event);
        break;
      case 'charge.refunded':
        result = await connect.recordRefund(pool, event);
        break;
      case 'account.updated':
        await connect.saveAccount(pool, event.data.object);
        result = { handled: true };
        break;
      default:
        break;
    }
    return res.json({ received: true, ...result });
  } catch (e) {
    // 500 so Stripe retries; recording is idempotent on the Checkout Session id.
    console.error('[stripe-connect] handling', event.type, 'failed:', e.message);
    return res.status(500).json({ error: 'Failed to process event' });
  }
});

module.exports = router;
