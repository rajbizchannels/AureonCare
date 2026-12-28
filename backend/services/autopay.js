// Autopay: a patient lets their practice charge one of their saved cards for new invoices.
//
// Opt-in only, per patient, with the consent text and time stored (patients.autopay_*). The
// daily job (GET /api/internal/cron/memberships, or /autopay alone) charges each sent invoice
// with a balance once it is due (no due date: once it is sent), OFF-SESSION on the practice's
// own Stripe account. Each attempt is claimed before charging (autopay_attempted_at / status
// 'processing'), so overlapping runs never charge twice; a per-attempt Stripe idempotency key
// backs it up. A soft decline (insufficient funds, a bank error) is retried 1, 3 and 7 days later
// (autopay_attempts, autopay_next_attempt_at; migration 137), and the patient is told each time
// when the next try is. A card that cannot work (lost, stolen, expired, fraud) or a bank that wants
// the patient to confirm (3-D Secure) is not retried. Paying the invoice another way, or turning
// autopay off, stops the retries. Removing the card turns autopay off.

const platformBilling = require('./platformBilling');
const C = require('./stripeConnect');
const { makeTenantDb } = require('../db/requestTenantDb');

const err = (status, message, code) => Object.assign(new Error(message), { statusCode: status, code });
const PM = /^pm_[A-Za-z0-9_]+$/;

const consentText = (practiceName, label) =>
  `I authorise ${practiceName || 'my practice'} to charge ${label} for invoices they send me, on or after each invoice's due date, until I turn automatic payment off.`;

const cardOwner = (pm) => (typeof pm.customer === 'string' ? pm.customer : pm.customer && pm.customer.id);

/** The patient's autopay setting, with the card it uses. */
async function getAutopay(pool, db, practiceId, patientId) {
  const { rows: [pt] } = await db.query(
    'SELECT stripe_customer_id, autopay_payment_method_id, autopay_consented_at FROM patients WHERE id = $1', [patientId]);
  if (!pt) throw err(404, 'Patient not found');
  return { enabled: Boolean(pt.autopay_payment_method_id), cardId: pt.autopay_payment_method_id || null, consentedAt: pt.autopay_consented_at || null };
}

/** Turn autopay on with a saved card (consent required), or move it to another card. */
async function enableAutopay(pool, db, practiceId, patientId, { paymentMethodId, consent } = {}) {
  if (consent !== true) throw err(400, 'Please agree to automatic payments first.', 'consent');
  if (!PM.test(String(paymentMethodId || ''))) throw err(400, 'Choose a saved card', 'card');
  const p = await C.chargeablePractice(pool, practiceId);
  const { rows: [pt] } = await db.query('SELECT stripe_customer_id FROM patients WHERE id = $1', [patientId]);
  if (!pt || !pt.stripe_customer_id) throw err(404, 'Card not found');
  const stripe = platformBilling.stripe();
  const pm = await stripe.paymentMethods.retrieve(paymentMethodId, {}, { stripeAccount: p.stripe_account_id }).catch(() => null);
  if (!pm || cardOwner(pm) !== pt.stripe_customer_id) throw err(404, 'Card not found');
  const label = pm.card ? `my card ending ${pm.card.last4}` : 'my saved card';
  const text = consentText(p.name, label);
  await db.query(
    `UPDATE patients SET autopay_payment_method_id = $2, autopay_consented_at = now(), autopay_consent_text = $3, updated_at = now() WHERE id = $1`,
    [patientId, paymentMethodId, text]);
  return { enabled: true, cardId: paymentMethodId, consentText: text };
}

async function disableAutopay(db, patientId) {
  await db.query('UPDATE patients SET autopay_payment_method_id = NULL, updated_at = now() WHERE id = $1', [patientId]);
  return { enabled: false, cardId: null };
}

/** The consent wording for a card, so the app shows exactly what will be stored. */
function consentFor(practiceName, last4) {
  return consentText(practiceName, last4 ? `my card ending ${last4}` : 'my saved card');
}

/** Tell the patient: in the app (portal notifications) and on their phone. */
async function tellPatient(db, patientId, { type, message, title }) {
  await db.query('INSERT INTO notifications (user_id, type, message, read, created_at) VALUES ($1, $2, $3, false, NOW())', [patientId, type, message])
    .catch(() => {});
  await require('./pushNotifications').notifyUsers(db, [patientId], { title, body: 'Open AureonCare for the details.', data: { type: 'billing' } })
    .catch(() => {});
}

// Days to wait before each retry; after the last one the patient pays by hand.
const RETRY_DAYS = [1, 3, 7];
// Decline codes no retry can fix.
const HARD_DECLINES = new Set(['lost_card', 'stolen_card', 'pickup_card', 'expired_card', 'incorrect_number', 'invalid_number',
  'invalid_account', 'card_not_supported', 'fraudulent', 'restricted_card', 'revocation_of_authorization', 'revocation_of_all_authorizations',
  'stop_payment_order', 'invalid_cvc', 'incorrect_cvc', 'currency_not_supported', 'security_violation', 'transaction_not_allowed']);

function retryable(e) {
  if (!e) return false;
  const code = e.code || (e.raw && e.raw.code);
  if (code === 'authentication_required' || code === 'expired_card' || code === 'incorrect_number') return false;
  const decline = e.decline_code || (e.raw && e.raw.decline_code);
  if (decline && HARD_DECLINES.has(decline)) return false;
  return true;
}

/** Charge one claimed invoice. → 'paid' | 'failed' | 'retrying' */
async function chargeInvoice(pool, db, schema, p, inv) {
  const currency = (await require('./planCatalog').practiceCurrency(pool, p.id)) || 'eur';
  const balance = Number(inv.balance_due != null ? inv.balance_due : Number(inv.total_amount) - Number(inv.amount_paid || 0));
  const amount = C.toMinor(balance, currency);
  const stripe = platformBilling.stripe();
  const fee = C.feeBps() ? Math.floor((amount * C.feeBps()) / 10000) : 0;
  const number = inv.invoice_number || '';
  try {
    const pi = await stripe.paymentIntents.create({
      amount, currency, customer: inv.stripe_customer_id, payment_method: inv.autopay_payment_method_id,
      payment_method_types: ['card'], off_session: true, confirm: true,
      description: `Invoice ${number}`.trim(),
      metadata: { aureoncare_kind: 'invoice', practice_id: String(p.id), invoice_id: String(inv.id), invoice_number: String(number), saved_card: 'true', autopay: 'true' },
      ...(fee ? { application_fee_amount: fee } : {}),
    }, { stripeAccount: p.stripe_account_id, idempotencyKey: inv.attempt > 1 ? `ac-autopay-${inv.id}-${inv.attempt}` : `ac-autopay-${inv.id}` });
    if (pi.status !== 'succeeded' && pi.status !== 'processing') throw Object.assign(new Error('The bank asked you to confirm this payment.'), { code: 'authentication_required' });
    await C.applyCardPayment(pool, schema, { invoiceId: inv.id, amount: C.fromMinor(amount, currency), intent: pi.id, notes: 'Paid automatically with a saved card (autopay)' });
    await db.query(`UPDATE billing_invoices SET autopay_status = 'paid', autopay_error = NULL, autopay_next_attempt_at = NULL WHERE id = $1`, [inv.id]);
    await tellPatient(db, inv.patient_id, { type: 'billing.autopay_paid', title: 'Invoice paid automatically',
      message: `Invoice ${number} was paid automatically with your saved card.` });
    return 'paid';
  } catch (e) {
    const needsYou = e && (e.code === 'authentication_required' || (e.raw && e.raw.code === 'authentication_required'));
    const why = needsYou ? 'Your bank asked you to confirm the payment.' : ((e && e.type === 'StripeCardError' && e.message) || 'The card payment did not go through.');
    if (!(e && (e.type === 'StripeCardError' || needsYou))) console.error('[autopay] charge failed:', e && e.message);
    const wait = RETRY_DAYS[inv.attempt - 1];
    if (wait && retryable(e)) {
      const { rows: [r] } = await db.query(
        `UPDATE billing_invoices SET autopay_status = 'retrying', autopay_error = $2, autopay_next_attempt_at = now() + make_interval(days => $3)
          WHERE id = $1 RETURNING autopay_next_attempt_at`, [inv.id, why.slice(0, 500), wait]);
      const when = new Date(r.autopay_next_attempt_at).toISOString().slice(0, 10);
      await tellPatient(db, inv.patient_id, { type: 'billing.autopay_retrying', title: 'Automatic payment did not go through',
        message: `We could not take automatic payment for invoice ${number}: ${why} We will try your card again on ${when}, or you can pay it now in the app or the patient portal.` });
      return 'retrying';
    }
    await db.query(`UPDATE billing_invoices SET autopay_status = 'failed', autopay_error = $2, autopay_next_attempt_at = NULL WHERE id = $1`, [inv.id, why.slice(0, 500)]);
    await require('./patientBillingEmails').autopayFailed(db, { patientId: inv.patient_id, invoiceNumber: number, amount: inv.balance_due });
    await tellPatient(db, inv.patient_id, { type: 'billing.autopay_failed', title: 'Payment needed',
      message: `We could not take automatic payment for invoice ${number}: ${why} Please pay it in the app or the patient portal.` });
    // And the practice's billing staff (My Notifications → Billing).
    await require('./staffNotifications').notifyEligible(db, p && p.id, 'billing.autopay_failed', {
      type: 'billing.autopay_failed',
      inApp: `Automatic payment failed for invoice ${number} after the last retry: ${why}`,
      subject: `Automatic payment failed: invoice ${number}`,
      html: `<p>Automatic card payment for invoice <strong>${number}</strong> failed after the last retry.</p><p>The patient has been asked to pay in the app or portal.</p>`,
      whatsappText: `Automatic payment failed for invoice ${number} after the last retry.`,
      whatsappSummary: `automatic payment failed for invoice ${number}`,
    }).catch(() => {});
    return 'failed';
  }
}

/** The daily run, every practice that takes cards. */
async function runAutopay(pool, { practiceId = null } = {}) {
  const totals = { practices: 0, paid: 0, failed: 0, retrying: 0, skipped: 0 };
  const { rows: practices } = await pool.query(
    `SELECT p.id, p.name, p.stripe_account_id, t.schema_name
       FROM public.practices p JOIN control.tenants t ON t.practice_id = p.id AND t.status = 'active'
      WHERE p.stripe_account_id IS NOT NULL AND p.stripe_charges_enabled = true
        AND ($1::uuid IS NULL OR p.id = $1)`, [practiceId]);
  for (const p of practices) {
    if (!/^[a-z_][a-z0-9_]*$/.test(String(p.schema_name))) continue;
    const db = makeTenantDb(pool, p.schema_name);
    try {
      const has = (await db.query(
        `SELECT 1 FROM information_schema.columns WHERE table_schema = $1 AND table_name = 'billing_invoices' AND column_name = 'autopay_next_attempt_at'`, [p.schema_name])).rowCount;
      if (!has) { totals.skipped += 1; continue; } // migrations 135/137 not run
      totals.practices += 1;
      const { rows: due } = await db.query(
        `SELECT i.id FROM billing_invoices i JOIN patients pt ON pt.id = i.patient_id
          WHERE pt.autopay_payment_method_id IS NOT NULL AND pt.stripe_customer_id IS NOT NULL
            AND (i.autopay_attempted_at IS NULL OR (i.autopay_status = 'retrying' AND i.autopay_next_attempt_at <= now()))
            AND i.status IN ('sent', 'partially_paid', 'overdue')
            AND COALESCE(i.balance_due, i.total_amount - COALESCE(i.amount_paid, 0)) > 0
            AND (i.due_date IS NULL OR i.due_date <= CURRENT_DATE)
          ORDER BY i.created_at LIMIT 500`);
      for (const { id } of due) {
        // Claim first: a second run (or an overlapping one) finds it taken.
        const { rows: [inv] } = await db.query(
          `UPDATE billing_invoices i SET autopay_attempted_at = now(), autopay_status = 'processing',
                  autopay_attempts = COALESCE(i.autopay_attempts, 0) + 1, autopay_next_attempt_at = NULL
             FROM patients pt
            WHERE i.id = $1 AND pt.id = i.patient_id
              AND (i.autopay_attempted_at IS NULL OR (i.autopay_status = 'retrying' AND i.autopay_next_attempt_at <= now()))
            RETURNING i.id, i.autopay_attempts AS attempt, i.invoice_number, i.patient_id, i.total_amount, i.amount_paid, i.balance_due,
                      pt.stripe_customer_id, pt.autopay_payment_method_id`, [id]);
        if (!inv) continue;
        const r = await chargeInvoice(pool, db, p.schema_name, p, inv);
        totals[r] += 1;
      }
    } catch (e) {
      console.error(`[autopay] practice ${p.id} failed:`, e.message);
      totals.skipped += 1;
    } finally {
      db.release();
    }
  }
  return totals;
}

module.exports = { getAutopay, enableAutopay, disableAutopay, consentFor, runAutopay, RETRY_DAYS, retryable };
