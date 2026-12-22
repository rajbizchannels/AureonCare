/**
 * Payments received at the desk or by bank — cash, cheque, bank transfer, other — recorded against
 * an invoice, and voided when recorded in error. Card payments arrive from Stripe instead
 * (services/stripeConnect.js) and are refunded there, never voided here.
 *
 * A manual payment moves the invoice exactly as a card payment does: amount_paid and balance_due,
 * and status partially_paid / paid. Card payments post no accounting journal entries, so neither do
 * these. Statements and superbills list completed payments, so a manual payment appears there and a
 * voided one does not.
 *
 * `db` is the tenant-scoped handle (req.db): every table here is a practice table.
 */
const { round2, err, applyPaid, reversePaid } = require('./invoiceHelpers');
const { toWallClock, validZone } = require('../utils/wallClock');

// API method -> stored payment_method. 'check' is the stored spelling (the original CHECK list).
const METHODS = { cash: 'cash', cheque: 'check', check: 'check', bank_transfer: 'bank_transfer', other: 'other' };
const MANUAL_STORED = ['cash', 'check', 'bank_transfer', 'other'];
const CLOSED = ['paid', 'cancelled', 'canceled', 'void', 'voided'];
const apiMethod = (m) => (m === 'check' ? 'cheque' : m);

const isManual = (p) => MANUAL_STORED.includes(String(p.payment_method || ''))
  && !p.stripe_payment_intent_id && !p.stripe_checkout_session_id && !p.stripe_invoice_id;

const invoiceView = (i) => ({
  id: i.id,
  invoiceNumber: i.invoice_number,
  status: i.status,
  totalAmount: Number(i.total_amount || 0),
  amountPaid: Number(i.amount_paid || 0),
  balanceDue: round2(i.balance_due != null ? i.balance_due : Number(i.total_amount || 0) - Number(i.amount_paid || 0)),
});

const paymentView = (p) => ({
  id: p.id,
  paymentNumber: p.payment_number,
  amount: Number(p.amount || 0),
  method: apiMethod(p.payment_method),
  receivedOn: p.received_on || null,
  reference: p.reference_number || null,
  notes: p.notes || null,
  status: p.status,
  manual: isManual(p),
  voidedAt: p.voided_at || null,
  voidReason: p.void_reason || null,
  recordedBy: p.recorded_by_name || null,
  recordedById: p.recorded_by || null,
});

const PAYMENT_SELECT = `
  SELECT bp.*, to_char(bp.payment_date, 'YYYY-MM-DD') AS received_on,
         NULLIF(TRIM(CONCAT(u.first_name, ' ', u.last_name)), '') AS recorded_by_name
    FROM billing_payments bp LEFT JOIN users u ON u.id = bp.recorded_by`;

async function loadInvoice(db, invoiceId, { lock = false } = {}) {
  const { rows: [inv] } = await db.query(
    `SELECT * FROM billing_invoices WHERE id::text = $1::text${lock ? ' FOR UPDATE' : ''}`, [invoiceId]);
  if (!inv) throw err(404, 'Invoice not found');
  return inv;
}

/** The invoice's figures and every payment on it, newest first. */
async function list(db, invoiceId) {
  const inv = await loadInvoice(db, invoiceId);
  const { rows } = await db.query(`${PAYMENT_SELECT} WHERE bp.invoice_id = $1 ORDER BY bp.payment_date DESC, bp.created_at DESC`, [inv.id]);
  return { invoice: invoiceView(inv), payments: rows.map(paymentView) };
}

/** Today in the practice's own zone, as YYYY-MM-DD. */
function today(tz) {
  if (validZone(tz)) return toWallClock(new Date().toISOString(), tz).slice(0, 10);
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

async function audit(db, actor, { action, invoice, payment, description }) {
  try {
    await db.query(
      `INSERT INTO audit_logs (user_id, user_email, user_role, ip_address, action_type, resource_type, resource_name, resource_id,
                               action_description, module, new_values, patient_id, status, metadata)
       VALUES ($1, $2, $3, $4, $5, 'billing_payment', $6, $7, $8, 'Billing', $9, $10, 'success', '{}'::jsonb)`,
      [actor.id || null, actor.email || null, actor.role || null, actor.ip || null, action,
       `Payment ${payment.payment_number} on ${invoice.invoice_number}`, String(payment.id), description,
       JSON.stringify({ amount: Number(payment.amount), method: apiMethod(payment.payment_method), status: payment.status }), invoice.patient_id || null]);
  } catch (e) { console.error('[manual-payments] audit write failed:', e.message); }
}

/**
 * Records a payment. body: { method, amount, received_on?, reference?, notes? }.
 * Refused: an unknown method, amount <= 0 or more than the balance, a cheque without its number,
 * a date in the future, a paid or cancelled invoice.
 */
async function record(db, invoiceId, body, actor = {}, { tz = null } = {}) {
  const b = body || {};
  const method = METHODS[String(b.method || '').toLowerCase()];
  if (!method) throw Object.assign(err(400, 'Choose how it was paid: cash, cheque, bank transfer or other.'), { field: 'method' });
  const amount = round2(b.amount);
  if (!Number.isFinite(Number(b.amount)) || !(amount > 0)) throw Object.assign(err(400, 'The amount must be more than zero.'), { field: 'amount' });
  const reference = b.reference != null ? String(b.reference).trim().slice(0, 200) : '';
  if (method === 'check' && !reference) throw Object.assign(err(400, 'Enter the cheque number as the reference.'), { field: 'reference' });
  const receivedOn = b.received_on || b.receivedOn ? String(b.received_on || b.receivedOn).slice(0, 10) : today(tz);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(receivedOn) || Number.isNaN(Date.parse(`${receivedOn}T00:00:00Z`))) {
    throw Object.assign(err(400, 'The date received must be a date (YYYY-MM-DD).'), { field: 'received_on' });
  }
  if (receivedOn > today(tz)) throw Object.assign(err(400, 'The date received cannot be in the future.'), { field: 'received_on' });
  const notes = b.notes != null ? String(b.notes).trim().slice(0, 2000) : null;

  await db.query('BEGIN');
  try {
    const inv = await loadInvoice(db, invoiceId, { lock: true });
    if (CLOSED.includes(String(inv.status))) throw Object.assign(err(409, `This invoice is ${inv.status}; no further payment can be recorded.`), { code: 'invoice_closed' });
    const balance = invoiceView(inv).balanceDue;
    if (amount > balance) {
      throw Object.assign(err(400, `The amount is more than the balance due (${balance.toFixed(2)}).`), { field: 'amount', code: 'overpayment', balanceDue: balance });
    }
    const number = (await db.query('SELECT generate_billing_payment_number() AS num')).rows[0].num;
    const { rows: [pay] } = await db.query(
      `INSERT INTO billing_payments (payment_number, invoice_id, patient_id, amount, payment_method, payment_date, status,
                                     reference_number, notes, recorded_by)
       VALUES ($1, $2, $3, $4, $5, $6::date, 'completed', $7, $8, $9) RETURNING *`,
      [number, inv.id, inv.patient_id, amount, method, receivedOn, reference || null, notes || null, actor.id || null]);
    await applyPaid(db, inv.id, amount);
    await db.query('COMMIT');
    await audit(db, actor, { action: 'create', invoice: inv, payment: pay, description: `Recorded a ${apiMethod(method).replace('_', ' ')} payment of ${amount.toFixed(2)}` });
    const { rows: [full] } = await db.query(`${PAYMENT_SELECT} WHERE bp.id = $1`, [pay.id]);
    require('./staffNotifications').practiceIdOf(db)
      .then((practiceId) => require('./webhooks').emit(require('../db'), practiceId, 'payment.received',
        { object: 'payment', id: pay.id, patient_id: pay.patient_id || null, invoice_id: inv.id }))
      .catch(() => {});
    return { payment: paymentView(full), invoice: invoiceView(await loadInvoice(db, inv.id)) };
  } catch (e) {
    await db.query('ROLLBACK').catch(() => {});
    throw e;
  }
}

/** Voids a manual payment recorded in error; the invoice's balance comes back. */
async function voidPayment(db, invoiceId, paymentId, reason, actor = {}) {
  const why = String(reason || '').trim().slice(0, 500);
  if (!why) throw Object.assign(err(400, 'Give a reason for voiding the payment.'), { field: 'reason' });
  await db.query('BEGIN');
  try {
    const inv = await loadInvoice(db, invoiceId, { lock: true });
    const { rows: [pay] } = await db.query(
      'SELECT * FROM billing_payments WHERE id::text = $1::text AND invoice_id = $2 FOR UPDATE', [paymentId, inv.id]);
    if (!pay) throw err(404, 'Payment not found on this invoice');
    if (!isManual(pay)) {
      throw Object.assign(err(409, 'Card payments are refunded in Stripe, not voided here.'), { code: 'card_payment' });
    }
    if (pay.status !== 'completed') throw Object.assign(err(409, `This payment is already ${pay.status}.`), { code: 'not_completed' });
    const { rows: [v] } = await db.query(
      `UPDATE billing_payments SET status = 'voided', voided_at = now(), voided_by = $2, void_reason = $3, updated_at = now()
        WHERE id = $1 RETURNING *`, [pay.id, actor.id || null, why]);
    await reversePaid(db, inv.id, Number(pay.amount));
    await db.query('COMMIT');
    await audit(db, actor, { action: 'delete', invoice: inv, payment: v, description: `Voided payment ${pay.payment_number} (${Number(pay.amount).toFixed(2)}): ${why}` });
    const { rows: [full] } = await db.query(`${PAYMENT_SELECT} WHERE bp.id = $1`, [pay.id]);
    return { payment: paymentView(full), invoice: invoiceView(await loadInvoice(db, inv.id)) };
  } catch (e) {
    await db.query('ROLLBACK').catch(() => {});
    throw e;
  }
}

module.exports = { list, record, voidPayment, METHODS, isManual, paymentView, invoiceView };
