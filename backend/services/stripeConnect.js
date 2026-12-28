// Card payments from patients, through Stripe Connect (migration 110).
//
// Each practice connects ITS OWN Stripe account (an Accounts v2 "merchant" with the full Stripe
// Dashboard — the v2 form of a Standard account): the practice
// is the merchant, its name is on the patient's card statement, the money lands in its own
// Stripe balance and it handles its own refunds and disputes in its own Stripe dashboard.
// AureonCare never holds patient money and never sees a card: the patient pays on Stripe's
// hosted Checkout page, created as a DIRECT CHARGE on the practice's account (the
// Stripe-Account header), so the platform is not the merchant of record.
//
// The platform's own account (services/platformBilling.js) stays what it was: practices paying
// for AureonCare. Both use the platform secret key; Connect calls add { stripeAccount }.
//
// Optional platform fee: AC_CONNECT_FEE_BPS (basis points of each payment, default 0) is taken
// as an application fee on the direct charge. Leave it 0 unless the pricing says otherwise.

const platformBilling = require('./platformBilling');
const { practiceCurrency } = require('./planCatalog');

// Stripe amounts are in the currency's smallest unit; these have none (or Stripe treats them so).
const ZERO_DECIMAL = new Set(['bif', 'clp', 'djf', 'gnf', 'jpy', 'kmf', 'krw', 'mga', 'pyg', 'rwf', 'ugx', 'vnd', 'vuv', 'xaf', 'xof', 'xpf']);
const THREE_DECIMAL = new Set(['bhd', 'jod', 'kwd', 'omr', 'tnd']);
const factor = (cur) => (ZERO_DECIMAL.has(cur) ? 1 : THREE_DECIMAL.has(cur) ? 1000 : 100);
const toMinor = (amount, cur) => {
  const f = factor(cur);
  const v = Math.round(Number(amount) * f);
  return THREE_DECIMAL.has(cur) ? Math.round(v / 10) * 10 : v; // Stripe wants the last digit 0
};
const fromMinor = (minor, cur) => Number(minor) / factor(cur);

const feeBps = () => {
  const n = parseInt(process.env.AC_CONNECT_FEE_BPS || '0', 10);
  return Number.isFinite(n) && n > 0 && n < 10000 ? n : 0;
};

const err = (status, message, code) => Object.assign(new Error(message), { statusCode: status, code });

async function loadPractice(pool, practiceId) {
  const { rows: [p] } = await pool.query(
    `SELECT id, name, email, country, stripe_account_id, stripe_charges_enabled, stripe_payouts_enabled,
            stripe_details_submitted, stripe_account_updated_at
       FROM public.practices WHERE id::text = $1::text`, [practiceId]);
  if (!p) throw err(404, 'Practice not found');
  return p;
}

/**
 * The practice's country (ISO 3166-1 alpha-2) for its Stripe account: Practice Settings, else its
 * primary location. Never guessed (a currency such as EUR spans many countries).
 */
async function practiceCountry(pool, p) {
  const { normaliseCountry } = require('../utils/practiceRegion');
  const own = normaliseCountry(p.country);
  if (own) return own;
  try {
    const { rows: [t] } = await pool.query("SELECT schema_name FROM control.tenants WHERE practice_id = $1 AND status = 'active'", [p.id]);
    if (t && /^[a-z_][a-z0-9_]*$/.test(t.schema_name)) {
      const { rows: [l] } = await pool.query(
        `SELECT country FROM ${t.schema_name}.locations WHERE country IS NOT NULL AND country <> '' ORDER BY is_primary DESC NULLS LAST, created_at LIMIT 1`);
      if (l) return normaliseCountry(l.country);
    }
  } catch (_) { /* no locations table */ }
  return null;
}

const view = (p) => ({
  connected: Boolean(p.stripe_account_id),
  accountId: p.stripe_account_id || null,
  chargesEnabled: Boolean(p.stripe_charges_enabled),
  payoutsEnabled: Boolean(p.stripe_payouts_enabled),
  detailsSubmitted: Boolean(p.stripe_details_submitted),
  // ready = patients can pay; anything else means "finish setting up in Stripe".
  ready: Boolean(p.stripe_account_id && p.stripe_charges_enabled),
  country: p._country !== undefined ? p._country : (p.country || null),
  updatedAt: p.stripe_account_updated_at || null,
  platformConfigured: platformBilling.isConfigured(),
  feeBps: feeBps(),
});

async function status(pool, practiceId) {
  const p = await loadPractice(pool, practiceId);
  if (!p.stripe_account_id) p._country = await practiceCountry(pool, p);
  return view(p);
}

// Stripe Accounts v2 (POST /v2/core/accounts): Stripe no longer accepts Accounts v1 for new Connect
// platforms. The practice's account is a "merchant" (it is the merchant of record for direct
// charges), with the full Stripe Dashboard, and Stripe collects its fees and covers losses — the
// v2 equivalent of a Standard account. Its acct_… id works with the v1 payment APIs as before.
const V2_INCLUDE = ['configuration.merchant', 'requirements'];

/** The account's state, from a v2 Account (or a v1 one, for an account connected before v2). */
function accountState(a) {
  if (!a) return null;
  if (a.object === 'v2.core.account' || a.configuration !== undefined || a.requirements?.entries !== undefined) {
    const caps = (a.configuration && a.configuration.merchant && a.configuration.merchant.capabilities) || {};
    const status = (c) => (c && c.status) || null;
    const entries = (a.requirements && a.requirements.entries) || [];
    return {
      id: a.id,
      charges: status(caps.card_payments) === 'active',
      payouts: status(caps.stripe_balance && caps.stripe_balance.payouts) === 'active',
      // Nothing left for the practice to fill in (Stripe may still be verifying).
      submitted: !entries.some((e) => e.awaiting_action_from === 'user'),
    };
  }
  return { id: a.id, charges: Boolean(a.charges_enabled), payouts: Boolean(a.payouts_enabled), submitted: Boolean(a.details_submitted) };
}

async function saveAccount(pool, account) {
  const st = accountState(account);
  if (!st || !st.id) return null;
  const { rows: [p] } = await pool.query(
    `UPDATE public.practices SET stripe_charges_enabled = $2, stripe_payouts_enabled = $3,
            stripe_details_submitted = $4, stripe_account_updated_at = now()
      WHERE stripe_account_id = $1 RETURNING *`,
    [st.id, st.charges, st.payouts, st.submitted]);
  return p || null;
}

/** Read the account from Stripe (v2) and store its state. */
async function fetchAndSave(pool, accountId) {
  const account = await platformBilling.stripe().v2.core.accounts.retrieve(accountId, { include: V2_INCLUDE });
  return saveAccount(pool, account);
}

/**
 * Connect (or finish connecting) the practice's Stripe account. Creates the account on first use,
 * then returns a one-time Stripe onboarding link where the practice enters its business and bank
 * details.
 */
async function startOnboarding(pool, practiceId, { returnUrl, refreshUrl, email, country: chosen } = {}) {
  const stripe = platformBilling.stripe();
  const p = await loadPractice(pool, practiceId);
  let accountId = p.stripe_account_id;
  if (!accountId) {
    // Stripe needs the country the practice is registered in before it can take payments, and it
    // cannot be changed later. Taken from the screen, else Practice Settings / the primary location.
    const { normaliseCountry } = require('../utils/practiceRegion');
    if (chosen && !normaliseCountry(chosen)) throw err(400, 'Choose the country your practice is registered in.', 'country_invalid');
    const country = normaliseCountry(chosen) || await practiceCountry(pool, p);
    if (!country) throw err(409, 'Choose the country your practice is registered in, then connect Stripe.', 'country_required');
    // Remember it in Practice Settings when none was set there.
    await pool.query("UPDATE public.practices SET country = $2 WHERE id::text = $1::text AND (country IS NULL OR country = '')", [practiceId, country]);
    const contact = email || p.email;
    const account = await stripe.v2.core.accounts.create({
      ...(p.name ? { display_name: p.name } : {}),
      ...(contact ? { contact_email: contact } : {}),
      identity: { country },
      dashboard: 'full',
      defaults: { responsibilities: { fees_collector: 'stripe', losses_collector: 'stripe' } },
      configuration: { merchant: { capabilities: { card_payments: { requested: true } } } },
      metadata: { practice_id: String(p.id) },
      include: V2_INCLUDE,
    });
    accountId = account.id;
    // Only set it if still empty, so two admins clicking at once keep the first account.
    const { rows } = await pool.query(
      `UPDATE public.practices SET stripe_account_id = $2, stripe_account_updated_at = now()
        WHERE id::text = $1::text AND stripe_account_id IS NULL RETURNING stripe_account_id`, [practiceId, accountId]);
    if (!rows[0]) accountId = (await loadPractice(pool, practiceId)).stripe_account_id;
    else await saveAccount(pool, account);
  }
  const link = await stripe.v2.core.accountLinks.create({
    account: accountId,
    use_case: {
      type: 'account_onboarding',
      account_onboarding: { configurations: ['merchant'], return_url: returnUrl, refresh_url: refreshUrl || returnUrl },
    },
  });
  return { url: link.url, accountId };
}

/** Re-read the account from Stripe (after onboarding returns, or on "Refresh"). */
async function refresh(pool, practiceId) {
  const p = await loadPractice(pool, practiceId);
  if (!p.stripe_account_id) return view(p);
  return view((await fetchAndSave(pool, p.stripe_account_id)) || p);
}

/**
 * Stop taking card payments here. The Stripe account itself is the practice's and stays as it
 * is (payments, payouts and refunds carry on in its Stripe dashboard); open pay links stop working
 * the next time someone opens them, because the webhook no longer matches the practice.
 */
async function disconnect(pool, practiceId) {
  await pool.query(
    `UPDATE public.practices SET stripe_account_id = NULL, stripe_charges_enabled = false,
            stripe_payouts_enabled = false, stripe_details_submitted = false, stripe_account_updated_at = now()
      WHERE id::text = $1::text`, [practiceId]);
  return status(pool, practiceId);
}

/** The invoice, its currency and what is still owed in minor units; refuses one that cannot be paid. */
async function payableInvoice(pool, db, practiceId, invoiceId) {
  const { rows: [inv] } = await db.query(
    `SELECT i.*, pt.email AS patient_email FROM billing_invoices i LEFT JOIN patients pt ON pt.id = i.patient_id WHERE i.id = $1`, [invoiceId]);
  if (!inv) throw err(404, 'Invoice not found');
  if (['paid', 'cancelled', 'canceled', 'void', 'draft'].includes(String(inv.status))) {
    throw err(409, inv.status === 'draft' ? 'Send the invoice before asking for payment.' : `This invoice is ${inv.status}.`, 'not_payable');
  }
  const balance = Number(inv.balance_due != null ? inv.balance_due : Number(inv.total_amount) - Number(inv.amount_paid || 0));
  const currency = (await practiceCurrency(pool, practiceId)) || 'eur';
  const amount = toMinor(balance, currency);
  if (!(amount > 0)) throw err(409, 'Nothing is owed on this invoice.', 'not_payable');
  return { inv, currency, amount };
}

/** The practice, refusing one whose Stripe account cannot take cards yet. */
async function chargeablePractice(pool, practiceId) {
  const p = await loadPractice(pool, practiceId);
  if (!p.stripe_account_id) throw err(409, 'Card payments are not set up. An admin connects Stripe under Settings → Card payments.', 'not_connected');
  if (!p.stripe_charges_enabled) throw err(409, 'Stripe has not enabled card payments for this practice yet. Finish the Stripe setup under Settings → Card payments.', 'not_ready');
  return p;
}

/**
 * A Stripe Checkout link for what is still owed on an invoice, charged directly on the practice's
 * account. Any earlier open link for the invoice is expired first, so a patient cannot pay twice
 * through two links. `db` is the practice's tenant connection.
 */
async function createPayLink(pool, db, practiceId, invoiceId, { successUrl, cancelUrl } = {}) {
  const p = await loadPractice(pool, practiceId);
  if (!p.stripe_account_id) throw err(409, 'Card payments are not set up. An admin connects Stripe under Settings → Card payments.', 'not_connected');
  if (!p.stripe_charges_enabled) throw err(409, 'Stripe has not enabled card payments for this practice yet. Finish the Stripe setup under Settings → Card payments.', 'not_ready');

  const { inv, currency, amount } = await payableInvoice(pool, db, practiceId, invoiceId);

  const stripe = platformBilling.stripe();
  const onAccount = { stripeAccount: p.stripe_account_id };
  if (inv.pay_link_session_id && inv.pay_link_expires_at && new Date(inv.pay_link_expires_at) > new Date()) {
    try { await stripe.checkout.sessions.expire(inv.pay_link_session_id, {}, onAccount); } catch (_) { /* already completed or expired */ }
  }

  const meta = { aureoncare_kind: 'invoice', practice_id: String(p.id), invoice_id: String(inv.id), invoice_number: String(inv.invoice_number || '') };
  const fee = feeBps() ? Math.floor((amount * feeBps()) / 10000) : 0;
  const expiresAt = Math.floor(Date.now() / 1000) + 23 * 3600; // Checkout allows up to 24 h
  const session = await stripe.checkout.sessions.create({
    mode: 'payment',
    // The line says only "Invoice INV-…": a receipt should not name the care given.
    line_items: [{ quantity: 1, price_data: { currency, unit_amount: amount, product_data: { name: `Invoice ${inv.invoice_number || ''}`.trim() } } }],
    payment_intent_data: { metadata: meta, ...(fee ? { application_fee_amount: fee } : {}) },
    metadata: meta,
    client_reference_id: String(inv.id),
    ...(inv.patient_email ? { customer_email: inv.patient_email } : {}),
    success_url: successUrl,
    cancel_url: cancelUrl || successUrl,
    expires_at: expiresAt,
  }, onAccount);

  await db.query(
    `UPDATE billing_invoices SET pay_link_url = $2, pay_link_session_id = $3, pay_link_expires_at = to_timestamp($4), updated_at = now() WHERE id = $1`,
    [inv.id, session.url, session.id, expiresAt]);
  return { url: session.url, sessionId: session.id, expiresAt: new Date(expiresAt * 1000).toISOString(), amount: fromMinor(amount, currency), currency };
}

/**
 * A paid Checkout Session on a connected account → a billing payment on the invoice. Trusts the
 * session's metadata only when the account that sent the event is the one connected to that
 * practice. Idempotent: Stripe retries, and completed + async_payment_succeeded can both arrive.
 */
async function recordCheckoutPayment(pool, event) {
  const s = event.data && event.data.object;
  const m = (s && s.metadata) || {};
  if (!s || m.aureoncare_kind !== 'invoice' || s.payment_status !== 'paid') return { recorded: false, reason: 'not_invoice_payment' };
  const { rows: [p] } = await pool.query(
    'SELECT id FROM public.practices WHERE id::text = $1::text AND stripe_account_id = $2', [m.practice_id, event.account || '']);
  if (!p) { console.warn('[stripe-connect] payment for an account not connected to that practice; ignored', s.id); return { recorded: false, reason: 'account_mismatch' }; }
  const { rows: [t] } = await pool.query("SELECT schema_name FROM control.tenants WHERE practice_id = $1 AND status = 'active'", [p.id]);
  const schema = t && t.schema_name;
  if (!schema || !/^[a-z_][a-z0-9_]*$/.test(schema)) return { recorded: false, reason: 'no_tenant' };

  const currency = String(s.currency || 'eur').toLowerCase();
  const intent = typeof s.payment_intent === 'string' ? s.payment_intent : (s.payment_intent && s.payment_intent.id) || null;
  return applyCardPayment(pool, schema, { invoiceId: m.invoice_id, amount: fromMinor(s.amount_total, currency), intent, sessionId: s.id,
    notes: 'Paid online by card (Stripe)' });
}

/**
 * A card payment that Stripe has taken → a billing payment on the invoice, in one transaction.
 * Idempotent on the Checkout Session (webhook retries) and on the PaymentIntent (saved-card charges).
 */
async function applyCardPayment(pool, schema, { invoiceId, amount, intent, sessionId = null, notes }) {
  if (!/^[a-z_][a-z0-9_]*$/.test(String(schema))) return { recorded: false, reason: 'no_tenant' };
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`SET LOCAL search_path TO ${schema}, public, control`);
    const { rows: [inv] } = await client.query('SELECT id, patient_id FROM billing_invoices WHERE id = $1 FOR UPDATE', [invoiceId]);
    if (!inv) { await client.query('ROLLBACK'); return { recorded: false, reason: 'no_invoice' }; }
    if (intent && !sessionId) {
      const dup = await client.query('SELECT id FROM billing_payments WHERE stripe_payment_intent_id = $1', [intent]);
      if (dup.rowCount) { await client.query('ROLLBACK'); return { recorded: false, reason: 'duplicate', paymentId: dup.rows[0].id }; }
    }
    const number = (await client.query('SELECT generate_billing_payment_number() AS num')).rows[0].num;
    const { rows: [pay] } = await client.query(
      `INSERT INTO billing_payments (payment_number, invoice_id, patient_id, amount, payment_method, payment_date, status,
                                     transaction_id, reference_number, notes, stripe_payment_intent_id, stripe_checkout_session_id)
       VALUES ($1, $2, $3, $4, 'credit_card', now(), 'completed', $5, $6, $7, $5, $6)
       ON CONFLICT (stripe_checkout_session_id) WHERE stripe_checkout_session_id IS NOT NULL DO NOTHING
       RETURNING id`, [number, inv.id, inv.patient_id, amount, intent, sessionId, notes]);
    if (!pay) { await client.query('ROLLBACK'); return { recorded: false, reason: 'duplicate' }; }
    await client.query(
      `UPDATE billing_invoices SET
         amount_paid = amount_paid + $1,
         balance_due = GREATEST(total_amount - (amount_paid + $1), 0),
         status = CASE WHEN total_amount <= (amount_paid + $1) THEN 'paid' WHEN (amount_paid + $1) > 0 THEN 'partially_paid' ELSE status END,
         pay_link_url = CASE WHEN $3::text IS NOT NULL AND pay_link_session_id = $3 THEN NULL ELSE pay_link_url END,
         pay_link_session_id = CASE WHEN $3::text IS NOT NULL AND pay_link_session_id = $3 THEN NULL ELSE pay_link_session_id END,
         pay_link_expires_at = CASE WHEN $3::text IS NOT NULL AND pay_link_session_id = $3 THEN NULL ELSE pay_link_expires_at END,
         updated_at = now()
       WHERE id = $2`, [amount, inv.id, sessionId]);
    await client.query('COMMIT');
    pool.query('SELECT practice_id FROM control.tenants WHERE schema_name = $1 LIMIT 1', [schema])
      .then(({ rows: [t] }) => t && require('./webhooks').emit(pool, t.practice_id, 'payment.received',
        { object: 'payment', id: pay.id, patient_id: inv.patient_id || null, invoice_id: inv.id }))
      .catch(() => {});
    return { recorded: true, paymentId: pay.id, invoiceId: inv.id, amount };
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

/**
 * A refund made in the practice's Stripe dashboard → the card payment and its invoice. Stripe sends
 * the charge with its running total refunded, so only the difference since the last event is applied:
 * repeats change nothing and several partial refunds add up.
 */
async function recordRefund(pool, event) {
  const ch = event.data && event.data.object;
  const intent = ch && (typeof ch.payment_intent === 'string' ? ch.payment_intent : ch.payment_intent && ch.payment_intent.id);
  if (!ch || !intent || !event.account) return { recorded: false, reason: 'not_a_card_payment' };
  const { rows: [t] } = await pool.query(
    `SELECT t.schema_name FROM public.practices p JOIN control.tenants t ON t.practice_id = p.id AND t.status = 'active'
      WHERE p.stripe_account_id = $1`, [event.account]);
  const schema = t && t.schema_name;
  if (!schema || !/^[a-z_][a-z0-9_]*$/.test(schema)) return { recorded: false, reason: 'account_not_connected' };
  const refunded = fromMinor(ch.amount_refunded || 0, String(ch.currency || 'eur').toLowerCase());
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`SET LOCAL search_path TO ${schema}, public, control`);
    const { rows: [pay] } = await client.query(
      'SELECT id, invoice_id, amount, refunded_amount FROM billing_payments WHERE stripe_payment_intent_id = $1 FOR UPDATE', [intent]);
    if (!pay) { await client.query('ROLLBACK'); return { recorded: false, reason: 'no_payment' }; }
    const total = Math.min(refunded, Number(pay.amount));
    const delta = Math.round((total - Number(pay.refunded_amount || 0)) * 100) / 100;
    if (!(delta > 0)) { await client.query('ROLLBACK'); return { recorded: false, reason: 'already_recorded' }; }
    await client.query(
      `UPDATE billing_payments SET refunded_amount = $2,
              status = CASE WHEN $2 >= amount THEN 'refunded' ELSE 'partially_refunded' END,
              notes = concat_ws(E'\n', notes, $3::text), updated_at = now()
        WHERE id = $1`, [pay.id, total, `Refunded ${total} in Stripe`]);
    if (pay.invoice_id) {
      await client.query(
        `UPDATE billing_invoices SET
           amount_paid = GREATEST(amount_paid - $1, 0),
           balance_due = total_amount - GREATEST(amount_paid - $1, 0),
           status = CASE WHEN GREATEST(amount_paid - $1, 0) <= 0 THEN 'sent'
                         WHEN GREATEST(amount_paid - $1, 0) < total_amount THEN 'partially_paid' ELSE status END,
           updated_at = now()
         WHERE id = $2`, [delta, pay.invoice_id]);
    }
    await client.query('COMMIT');
    // Tell the patient (search_path is reset by COMMIT, so name the schema).
    try {
      const { rows: [info] } = await pool.query(
        `SELECT p.patient_id, p.payment_number, i.invoice_number FROM ${schema}.billing_payments p
           LEFT JOIN ${schema}.billing_invoices i ON i.id = p.invoice_id WHERE p.id = $1`, [pay.id]);
      if (info) {
        const { withTenant } = require('../db/tenantClient');
        await withTenant(pool, schema, (db) => require('./patientBillingEmails').refundIssued(db, {
          patientId: info.patient_id, amount: delta, invoiceNumber: info.invoice_number, paymentNumber: info.payment_number }));
      }
    } catch (e) { console.error('[refund email]', e.message); }
    return { recorded: true, paymentId: pay.id, refunded: total, delta };
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

// ── Saved cards (migration 134) ───────────────────────────────────────────────────────────────
// A patient can keep cards with the practice for later payments. The card itself stays at Stripe:
// each patient gets a Customer on the PRACTICE's account (patients.stripe_customer_id), cards are
// added on Stripe's hosted Checkout page in setup mode, and AureonCare only ever stores the
// customer id — never a card number. Paying with a saved card is a PaymentIntent on the practice's
// account, confirmed while the patient is in the app; if the bank asks for a check (3-D Secure),
// the charge is cancelled and the app falls back to the hosted pay link, where the check can run.

const tenantSchema = async (pool, practiceId) => {
  const { rows: [t] } = await pool.query("SELECT schema_name FROM control.tenants WHERE practice_id::text = $1::text AND status = 'active'", [practiceId]);
  if (!t || !/^[a-z_][a-z0-9_]*$/.test(t.schema_name)) throw err(409, 'Practice not found', 'no_tenant');
  return t.schema_name;
};

const cardView = (pm) => ({
  id: pm.id,
  brand: (pm.card && pm.card.brand) || 'card',
  last4: (pm.card && pm.card.last4) || '',
  expMonth: pm.card && pm.card.exp_month,
  expYear: pm.card && pm.card.exp_year,
});

/** The patient's Stripe Customer on the practice's account, made on first use. */
async function ensureCustomer(pool, db, practiceId, patientId) {
  const p = await chargeablePractice(pool, practiceId);
  const { rows: [pt] } = await db.query('SELECT id, first_name, last_name, email, stripe_customer_id FROM patients WHERE id = $1', [patientId]);
  if (!pt) throw err(404, 'Patient not found');
  if (pt.stripe_customer_id) return { p, customer: pt.stripe_customer_id };
  const stripe = platformBilling.stripe();
  const c = await stripe.customers.create({
    name: [pt.first_name, pt.last_name].filter(Boolean).join(' ') || undefined,
    ...(pt.email ? { email: pt.email } : {}),
    metadata: { aureoncare_kind: 'patient', practice_id: String(p.id), patient_id: String(pt.id) },
  }, { stripeAccount: p.stripe_account_id, idempotencyKey: `ac-patient-customer-${p.id}-${pt.id}` });
  // Another request may have saved one meanwhile: keep the first.
  const { rows: [kept] } = await db.query(
    `UPDATE patients SET stripe_customer_id = COALESCE(stripe_customer_id, $2) WHERE id = $1 RETURNING stripe_customer_id`, [pt.id, c.id]);
  return { p, customer: kept.stripe_customer_id };
}

/** The patient's saved cards. Empty when the practice takes no cards or the patient saved none. */
async function listCards(pool, db, practiceId, patientId) {
  const p = await loadPractice(pool, practiceId);
  if (!p.stripe_account_id || !p.stripe_charges_enabled) return { enabled: false, cards: [] };
  const { rows: [pt] } = await db.query('SELECT * FROM patients WHERE id = $1', [patientId]);
  if (!pt || !pt.stripe_customer_id) return { enabled: true, cards: [], autopayCardId: null };
  const stripe = platformBilling.stripe();
  const list = await stripe.customers.listPaymentMethods(pt.stripe_customer_id, { type: 'card', limit: 20 }, { stripeAccount: p.stripe_account_id });
  const cards = ((list && list.data) || []).map(cardView);
  // Autopay only counts while its card is still saved.
  const autopay = pt.autopay_payment_method_id && cards.some((c) => c.id === pt.autopay_payment_method_id) ? pt.autopay_payment_method_id : null;
  return { enabled: true, cards, autopayCardId: autopay, practiceName: p.name };
}

/** A Stripe-hosted page (Checkout, setup mode) where the patient adds a card. */
async function startCardSetup(pool, db, practiceId, patientId, { successUrl, cancelUrl } = {}) {
  const { p, customer } = await ensureCustomer(pool, db, practiceId, patientId);
  const currency = (await practiceCurrency(pool, practiceId)) || 'eur';
  const stripe = platformBilling.stripe();
  const session = await stripe.checkout.sessions.create({
    mode: 'setup',
    customer,
    currency,
    payment_method_types: ['card'],
    metadata: { aureoncare_kind: 'card_setup', practice_id: String(p.id), patient_id: String(patientId) },
    success_url: successUrl,
    cancel_url: cancelUrl || successUrl,
  }, { stripeAccount: p.stripe_account_id });
  return { url: session.url, sessionId: session.id };
}

/** Removes a saved card, only if it belongs to this patient. */
async function removeCard(pool, db, practiceId, patientId, paymentMethodId) {
  if (!/^pm_[A-Za-z0-9_]+$/.test(String(paymentMethodId || ''))) throw err(400, 'Unknown card');
  const p = await loadPractice(pool, practiceId);
  const { rows: [pt] } = await db.query('SELECT stripe_customer_id FROM patients WHERE id = $1', [patientId]);
  if (!p.stripe_account_id || !pt || !pt.stripe_customer_id) throw err(404, 'Card not found');
  const stripe = platformBilling.stripe();
  const onAccount = { stripeAccount: p.stripe_account_id };
  const pm = await stripe.paymentMethods.retrieve(paymentMethodId, {}, onAccount).catch(() => null);
  if (!pm || (typeof pm.customer === 'string' ? pm.customer : pm.customer && pm.customer.id) !== pt.stripe_customer_id) throw err(404, 'Card not found');
  await stripe.paymentMethods.detach(paymentMethodId, {}, onAccount);
  // Removing the card autopay uses turns autopay off.
  await db.query(`UPDATE patients SET autopay_payment_method_id = NULL WHERE id = $1 AND autopay_payment_method_id = $2`, [patientId, paymentMethodId])
    .catch((e) => { if (e.code !== '42703') throw e; });
  return { removed: true };
}

/**
 * Pays what is owed on an invoice with one of the patient's saved cards. Returns
 * { status: 'paid' } once Stripe has taken the money (the payment is recorded at once), or
 * { status: 'requires_action' } when the bank wants the patient to confirm: nothing is charged and
 * the app sends the patient to the hosted pay link instead.
 */
async function payWithSavedCard(pool, db, practiceId, patientId, invoiceId, paymentMethodId) {
  if (!/^pm_[A-Za-z0-9_]+$/.test(String(paymentMethodId || ''))) throw err(400, 'Choose a saved card');
  const p = await chargeablePractice(pool, practiceId);
  const { inv, currency, amount } = await payableInvoice(pool, db, practiceId, invoiceId);
  if (String(inv.patient_id) !== String(patientId)) throw err(404, 'Invoice not found');
  const { rows: [pt] } = await db.query('SELECT stripe_customer_id FROM patients WHERE id = $1', [patientId]);
  if (!pt || !pt.stripe_customer_id) throw err(404, 'Card not found');
  const stripe = platformBilling.stripe();
  const onAccount = { stripeAccount: p.stripe_account_id };
  const pm = await stripe.paymentMethods.retrieve(paymentMethodId, {}, onAccount).catch(() => null);
  if (!pm || (typeof pm.customer === 'string' ? pm.customer : pm.customer && pm.customer.id) !== pt.stripe_customer_id) throw err(404, 'Card not found');

  const meta = { aureoncare_kind: 'invoice', practice_id: String(p.id), invoice_id: String(inv.id), invoice_number: String(inv.invoice_number || ''), saved_card: 'true' };
  const fee = feeBps() ? Math.floor((amount * feeBps()) / 10000) : 0;
  let pi;
  try {
    pi = await stripe.paymentIntents.create({
      amount, currency, customer: pt.stripe_customer_id, payment_method: paymentMethodId,
      payment_method_types: ['card'], confirm: true,
      description: `Invoice ${inv.invoice_number || ''}`.trim(),
      metadata: meta, ...(fee ? { application_fee_amount: fee } : {}),
    }, { ...onAccount, idempotencyKey: `ac-saved-card-${inv.id}-${paymentMethodId}-${amount}-${Math.floor(Date.now() / 60000)}` });
  } catch (e) {
    if (e && (e.type === 'StripeCardError' || e.code === 'card_declined')) throw err(402, e.message || 'The card was declined.', 'card_declined');
    throw e;
  }
  if (pi.status === 'requires_action' || pi.status === 'requires_payment_method' || pi.status === 'requires_confirmation') {
    try { await stripe.paymentIntents.cancel(pi.id, {}, onAccount); } catch (_) { /* nothing was taken */ }
    return { status: 'requires_action' };
  }
  if (pi.status !== 'succeeded' && pi.status !== 'processing') throw err(402, 'The payment did not go through.', 'card_declined');
  const schema = await tenantSchema(pool, p.id);
  const rec = await applyCardPayment(pool, schema, { invoiceId: inv.id, amount: fromMinor(amount, currency), intent: pi.id,
    notes: 'Paid in the app with a saved card (Stripe)' });
  return { status: 'paid', amount: fromMinor(amount, currency), currency, paymentId: rec.paymentId };
}

module.exports = { payableInvoice, chargeablePractice, tenantSchema, listCards, startCardSetup, removeCard, payWithSavedCard, ensureCustomer, applyCardPayment, recordRefund, fetchAndSave, accountState, status, startOnboarding, refresh, disconnect, createPayLink, recordCheckoutPayment, saveAccount, toMinor, fromMinor, feeBps };
