/**
 * Small, shared invoice operations for features that raise or settle invoices on their own
 * (deposits, no-show fees, gift vouchers). `db` is a tenant-scoped client or pool.
 */
const round2 = (n) => Math.round(Number(n) * 100) / 100;
const err = (status, message, code) => Object.assign(new Error(message), { statusCode: status, code });

/** A new invoice with its lines; totals are computed here. Returns the invoice row. */
async function createInvoice(db, { patientId = null, providerId = null, status = 'sent', dueDate = null, lines, notes = null, terms = null }) {
  if (!Array.isArray(lines) || !lines.length) throw err(400, 'An invoice needs at least one line.');
  const priced = lines.map((l, i) => {
    const qty = Number(l.quantity || 1);
    const unit = round2(l.unitPrice);
    const disc = Number(l.discountPercent || 0);
    return { ...l, qty, unit, disc, total: round2(qty * unit * (1 - disc / 100)), sort: i };
  });
  const subtotal = round2(priced.reduce((n, l) => n + l.qty * l.unit, 0));
  const total = round2(priced.reduce((n, l) => n + l.total, 0));
  if (total < 0) throw err(400, 'An invoice total cannot be negative.');
  const number = (await db.query('SELECT generate_invoice_number() AS num')).rows[0].num;
  const { rows: [inv] } = await db.query(
    `INSERT INTO billing_invoices (invoice_number, patient_id, provider_id, status, issue_date, due_date, subtotal, discount_amount, tax_amount,
                                   total_amount, amount_paid, balance_due, notes, terms, diagnosis_ids, offering_ids)
     VALUES ($1, $2, $3, $4, CURRENT_DATE, $5, $6, $7, 0, $8, 0, $8, $9, $10, '{}', '{}') RETURNING *`,
    [number, patientId, providerId, status, dueDate, subtotal, round2(subtotal - total), total, notes, terms]);
  for (const l of priced) {
    await db.query(
      `INSERT INTO billing_invoice_items (invoice_id, description, quantity, unit_price, discount_percent, total, offering_id, sort_order)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`, [inv.id, l.description, l.qty, l.unit, l.disc, l.total, l.offeringId || null, l.sort]);
  }
  return inv;
}

/** Records `amount` as paid on the invoice (status and balance follow). */
async function applyPaid(db, invoiceId, amount) {
  await db.query(
    `UPDATE billing_invoices SET
       amount_paid = amount_paid + $1,
       balance_due = GREATEST(total_amount - (amount_paid + $1), 0),
       status = CASE WHEN total_amount <= (amount_paid + $1) THEN 'paid' WHEN (amount_paid + $1) > 0 THEN 'partially_paid' ELSE status END,
       updated_at = now()
     WHERE id = $2`, [round2(amount), invoiceId]);
}

/** Takes a previously recorded amount back off the invoice. */
async function reversePaid(db, invoiceId, amount) {
  await db.query(
    `UPDATE billing_invoices SET
       amount_paid = GREATEST(amount_paid - $1, 0),
       balance_due = GREATEST(total_amount - GREATEST(amount_paid - $1, 0), 0),
       status = CASE WHEN GREATEST(amount_paid - $1, 0) <= 0 THEN (CASE WHEN status IN ('paid', 'partially_paid') THEN 'sent' ELSE status END)
                     WHEN total_amount > GREATEST(amount_paid - $1, 0) THEN 'partially_paid' ELSE status END,
       updated_at = now()
     WHERE id = $2`, [round2(amount), invoiceId]);
}

/** Tries to make a card pay link (practice's own Stripe account); null when card payments are not set up. */
async function tryPayLink(pool, db, practiceId, invoiceId) {
  if (!practiceId) return null;
  try {
    const base = (process.env.FRONTEND_URL || '').split(',')[0].trim().replace(/\/+$/, '');
    const out = await require('./stripeConnect').createPayLink(pool, db, practiceId, invoiceId, { successUrl: `${base}/pay/done?status=paid`, cancelUrl: `${base}/pay/done?status=cancelled` });
    return out && (out.url || out.payUrl) ? (out.url || out.payUrl) : null;
  } catch (_) { return null; }
}

module.exports = { round2, err, createInvoice, applyPaid, reversePaid, tryPayLink };
