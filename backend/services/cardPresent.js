// Card-present payments for staff: Stripe Terminal smart readers (e.g. Stripe Reader S700,
// BBPOS WisePOS E) registered to the PRACTICE's own Stripe account.
//
// Server-driven: the app never talks to the reader or sees the card. Staff pick a reader and an
// amount; the server creates a card_present PaymentIntent on the practice's account (a direct
// charge, as for pay links) and hands it to the reader. The patient taps, inserts or swipes; the
// app polls until Stripe says succeeded or failed. The payment is recorded on the invoice once,
// either by that poll or by the payment_intent.succeeded webhook, whichever comes first.
//
// Readers are registered in the practice's Stripe dashboard (Terminal → Readers).
//
// Tap to Pay on the phone itself (no reader): the app runs Stripe's Terminal SDK, which needs a
// connection token and a Terminal location on the practice's account (both from here), and a
// card_present PaymentIntent whose client secret the phone collects against. Recording is the
// same as for readers: the status poll or the webhook, once.

const platformBilling = require('./platformBilling');
const C = require('./stripeConnect');

const err = (status, message, code) => Object.assign(new Error(message), { statusCode: status, code });
const READER = /^tmr_[A-Za-z0-9]+$/;
const INTENT = /^pi_[A-Za-z0-9]+$/;

const readerView = (r) => ({
  id: r.id,
  label: r.label || r.device_type || 'Card reader',
  deviceType: r.device_type || null,
  online: r.status === 'online',
  location: typeof r.location === 'string' ? r.location : (r.location && r.location.id) || null,
});

/** The practice's readers. enabled: false when the practice takes no cards yet. */
async function listReaders(pool, practiceId) {
  let p;
  try { p = await C.chargeablePractice(pool, practiceId); } catch (e) { if (e.statusCode === 409) return { enabled: false, readers: [], reason: e.message }; throw e; }
  const list = await platformBilling.stripe().terminal.readers.list({ limit: 50 }, { stripeAccount: p.stripe_account_id });
  return { enabled: true, readers: ((list && list.data) || []).map(readerView) };
}

/** A card_present PaymentIntent on the practice's account for an invoice's balance (or part of it). */
async function createCardPresentIntent(pool, db, practiceId, invoiceId, wanted, extraMeta = {}) {
  const p = await C.chargeablePractice(pool, practiceId);
  const { inv, currency, amount: owed } = await C.payableInvoice(pool, db, practiceId, invoiceId);
  let amount = owed;
  if (wanted !== undefined && wanted !== null && wanted !== '') {
    const n = Number(wanted);
    if (!Number.isFinite(n) || n <= 0) throw Object.assign(err(400, 'Enter an amount above zero', 'amount'), { field: 'amount' });
    amount = C.toMinor(n, currency);
    if (amount > owed) throw Object.assign(err(400, `That is more than the ${C.fromMinor(owed, currency)} still owed.`, 'overpayment'), { field: 'amount', balanceDue: C.fromMinor(owed, currency) });
  }
  const stripe = platformBilling.stripe();
  const onAccount = { stripeAccount: p.stripe_account_id };
  const fee = C.feeBps() ? Math.floor((amount * C.feeBps()) / 10000) : 0;
  const pi = await stripe.paymentIntents.create({
    amount, currency,
    payment_method_types: ['card_present'],
    capture_method: 'automatic',
    description: `Invoice ${inv.invoice_number || ''}`.trim(),
    metadata: { aureoncare_kind: 'invoice', practice_id: String(p.id), invoice_id: String(inv.id), invoice_number: String(inv.invoice_number || ''), card_present: 'true', ...extraMeta },
    ...(fee ? { application_fee_amount: fee } : {}),
  }, onAccount);
  return { p, pi, stripe, onAccount, amount, currency };
}

/** Sends an invoice's balance (or part of it) to a reader. */
async function startReaderPayment(pool, db, practiceId, invoiceId, { readerId, amount: wanted } = {}) {
  if (!READER.test(String(readerId || ''))) throw err(400, 'Choose a card reader', 'reader');
  const p0 = await C.chargeablePractice(pool, practiceId);
  const stripe0 = platformBilling.stripe();
  const reader = await stripe0.terminal.readers.retrieve(readerId, {}, { stripeAccount: p0.stripe_account_id }).catch(() => null);
  if (!reader || reader.deleted) throw err(404, 'Card reader not found', 'reader');
  if (reader.status && reader.status !== 'online') throw err(409, `${reader.label || 'The reader'} is offline. Check it is on and connected to the internet.`, 'reader_offline');

  const { pi, stripe, onAccount, amount, currency } = await createCardPresentIntent(pool, db, practiceId, invoiceId, wanted);
  try {
    await stripe.terminal.readers.processPaymentIntent(readerId, { payment_intent: pi.id }, onAccount);
  } catch (e) {
    try { await stripe.paymentIntents.cancel(pi.id, {}, onAccount); } catch (_) { /* nothing was taken */ }
    if (e && e.code === 'terminal_reader_busy') throw err(409, 'The reader is busy with another payment.', 'reader_busy');
    if (e && e.code === 'terminal_reader_offline') throw err(409, 'The reader is offline.', 'reader_offline');
    throw e;
  }
  return { intentId: pi.id, readerId, amount: C.fromMinor(amount, currency), currency, status: 'waiting' };
}

/**
 * The Terminal location Tap to Pay connects to, on the practice's own account: the one AureonCare
 * made earlier (metadata), else the practice's only one, else a new one from the practice address.
 */
async function terminalLocation(pool, p) {
  const stripe = platformBilling.stripe();
  const onAccount = { stripeAccount: p.stripe_account_id };
  const list = await stripe.terminal.locations.list({ limit: 20 }, onAccount);
  const locs = ((list && list.data) || []).filter((l) => !l.deleted);
  const ours = locs.find((l) => l.metadata && l.metadata.aureoncare === 'tap_to_pay') || (locs.length === 1 ? locs[0] : null) || locs[0];
  if (ours) return ours.id;
  const { rows: [row] } = await pool.query('SELECT name, address, country FROM public.practices WHERE id::text = $1::text', [p.id]);
  const a = (row && row.address && typeof row.address === 'object') ? row.address : {};
  const pick = (...k) => { for (const x of k) if (a[x] && String(a[x]).trim()) return String(a[x]).trim(); return undefined; };
  const address = {
    line1: pick('line1', 'address1', 'street', 'street1'),
    city: pick('city', 'town'),
    state: pick('state', 'region', 'county'),
    postal_code: pick('postcode', 'postal_code', 'postalCode', 'zip', 'zipCode'),
    country: String(pick('country') || (row && row.country) || p.country || '').trim().toUpperCase().slice(0, 2),
  };
  if (!address.line1 || !address.city || !/^[A-Z]{2}$/.test(address.country)) {
    throw err(409, 'Add the practice address (street, city and country) under Settings → Practice before using Tap to Pay.', 'address');
  }
  for (const k of Object.keys(address)) if (address[k] === undefined) delete address[k];
  const loc = await stripe.terminal.locations.create({
    display_name: String((row && row.name) || 'Practice').slice(0, 100), address, metadata: { aureoncare: 'tap_to_pay' },
  }, onAccount);
  return loc.id;
}

/** A Terminal connection token for the phone's SDK, plus the location to connect Tap to Pay to. */
async function connectionToken(pool, practiceId) {
  const p = await C.chargeablePractice(pool, practiceId);
  const locationId = await terminalLocation(pool, p);
  const t = await platformBilling.stripe().terminal.connectionTokens.create({ location: locationId }, { stripeAccount: p.stripe_account_id });
  return { secret: t.secret, locationId, merchantDisplayName: p.name || undefined };
}

/** Tap to Pay: the PaymentIntent the phone collects the card against. Status and cancel as for readers. */
async function startTapToPay(pool, db, practiceId, invoiceId, { amount: wanted } = {}) {
  const { pi, amount, currency } = await createCardPresentIntent(pool, db, practiceId, invoiceId, wanted, { tap_to_pay: 'true' });
  return { intentId: pi.id, clientSecret: pi.client_secret, amount: C.fromMinor(amount, currency), currency, status: 'waiting' };
}

async function intentFor(pool, practiceId, invoiceId, intentId) {
  if (!INTENT.test(String(intentId || ''))) throw err(404, 'Payment not found');
  const p = await C.chargeablePractice(pool, practiceId);
  const stripe = platformBilling.stripe();
  const pi = await stripe.paymentIntents.retrieve(intentId, {}, { stripeAccount: p.stripe_account_id }).catch(() => null);
  const m = (pi && pi.metadata) || {};
  if (!pi || m.card_present !== 'true' || String(m.invoice_id) !== String(invoiceId) || String(m.practice_id) !== String(p.id)) throw err(404, 'Payment not found');
  return { p, pi, stripe };
}

/**
 * Where a reader payment stands: waiting (the patient has not paid yet), paid (recorded on the
 * invoice), failed (declined or cancelled; nothing taken) or cancelled.
 */
async function readerPaymentStatus(pool, practiceId, invoiceId, intentId, readerId) {
  const { p, pi, stripe } = await intentFor(pool, practiceId, invoiceId, intentId);
  const m = pi.metadata || {};
  const currency = String(pi.currency || 'eur').toLowerCase();
  if (pi.status === 'succeeded') {
    const schema = await C.tenantSchema(pool, p.id);
    const rec = await C.applyCardPayment(pool, schema, { invoiceId, amount: C.fromMinor(pi.amount_received || pi.amount, currency), intent: pi.id,
      notes: m.tap_to_pay === 'true' ? 'Card present (Tap to Pay on phone)' : 'Card present (Stripe Terminal reader)' });
    return { status: 'paid', amount: C.fromMinor(pi.amount_received || pi.amount, currency), paymentId: rec.paymentId || null };
  }
  if (pi.status === 'canceled') return { status: 'cancelled' };
  let message = pi.last_payment_error && pi.last_payment_error.message;
  if (READER.test(String(readerId || ''))) {
    const r = await stripe.terminal.readers.retrieve(readerId, {}, { stripeAccount: p.stripe_account_id }).catch(() => null);
    const a = r && r.action;
    if (a && a.status === 'failed' && a.process_payment_intent && a.process_payment_intent.payment_intent === pi.id) {
      message = message || a.failure_message || 'The payment did not go through.';
    }
  }
  if (message) return { status: 'failed', message };
  return { status: 'waiting' };
}

/** Stops a reader payment that has not been taken. A succeeded one is recorded instead. */
async function cancelReaderPayment(pool, practiceId, invoiceId, intentId, readerId) {
  const { p, pi, stripe } = await intentFor(pool, practiceId, invoiceId, intentId);
  const onAccount = { stripeAccount: p.stripe_account_id };
  if (pi.status === 'succeeded') return readerPaymentStatus(pool, practiceId, invoiceId, intentId, readerId);
  if (READER.test(String(readerId || ''))) { try { await stripe.terminal.readers.cancelAction(readerId, {}, onAccount); } catch (_) { /* reader already idle */ } }
  if (pi.status !== 'canceled') {
    try { await stripe.paymentIntents.cancel(pi.id, {}, onAccount); } catch (e) {
      // It may have just gone through while we were cancelling.
      const again = await stripe.paymentIntents.retrieve(pi.id, {}, onAccount).catch(() => null);
      if (again && again.status === 'succeeded') return readerPaymentStatus(pool, practiceId, invoiceId, intentId, readerId);
      throw e;
    }
  }
  return { status: 'cancelled' };
}

/**
 * payment_intent.succeeded from a connected account → the payment on the invoice, for reader and
 * saved-card charges (pay links are recorded from checkout.session.completed). Trusts metadata
 * only when the sending account is the practice's own. Idempotent on the intent.
 */
async function recordIntentSucceeded(pool, event) {
  const pi = event.data && event.data.object;
  const m = (pi && pi.metadata) || {};
  if (!pi || m.aureoncare_kind !== 'invoice' || (m.card_present !== 'true' && m.saved_card !== 'true')) return { recorded: false, reason: 'not_ours' };
  const { rows: [p] } = await pool.query('SELECT id FROM public.practices WHERE id::text = $1::text AND stripe_account_id = $2', [m.practice_id, event.account || '']);
  if (!p) return { recorded: false, reason: 'account_mismatch' };
  const schema = await C.tenantSchema(pool, p.id).catch(() => null);
  if (!schema) return { recorded: false, reason: 'no_tenant' };
  const currency = String(pi.currency || 'eur').toLowerCase();
  return C.applyCardPayment(pool, schema, { invoiceId: m.invoice_id, amount: C.fromMinor(pi.amount_received || pi.amount, currency), intent: pi.id,
    notes: m.tap_to_pay === 'true' ? 'Card present (Tap to Pay on phone)' : m.card_present === 'true' ? 'Card present (Stripe Terminal reader)' : 'Paid in the app with a saved card (Stripe)' });
}

module.exports = { listReaders, startReaderPayment, connectionToken, startTapToPay, readerPaymentStatus, cancelReaderPayment, recordIntentSucceeded };
