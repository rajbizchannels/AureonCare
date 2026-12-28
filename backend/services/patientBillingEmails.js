// Billing emails from a practice to its patients: a new invoice (with a link to pay in the
// portal), a refund, a membership charge (receipt) or failed charge, and an automatic card
// payment that failed after its last retry.
//
// Like the existing payment receipt, each names only the invoice number, amounts and dates, never
// the care given (an email can be read by others). A patient who switched email notifications
// off (notification_preferences, channel 'email') gets none. Every function is safe to call
// after the action it reports: it never throws.
//
// German e-invoicing does not apply here: invoices to private patients are B2C, and most medical
// care is VAT exempt (§4 Nr. 14 UStG).

const ymd = (d) => (d instanceof Date ? d.toISOString().slice(0, 10) : String(d || '').slice(0, 10));
const portalBase = () => (process.env.FRONTEND_URL || process.env.AC_FE_URL || 'http://localhost:3000').split(',')[0].trim().replace(/\/$/, '');

async function context(db, patientId) {
  const { rows: [pt] } = await db.query('SELECT id, first_name, email FROM patients WHERE id::text = $1::text', [String(patientId || '')]);
  if (!pt || !pt.email) return null;
  const { rows: [pref] } = await db.query(
    `SELECT is_enabled FROM notification_preferences WHERE patient_id::text = $1::text AND channel_type = 'email' ORDER BY is_enabled LIMIT 1`,
    [pt.id]).catch(() => ({ rows: [] }));
  if (pref && pref.is_enabled === false) return null;
  // The practice that owns this tenant schema.
  const { rows: [pr] } = await db.query(
    `SELECT p.name, p.currency, p.email FROM control.tenants t JOIN public.practices p ON p.id = t.practice_id
      WHERE t.schema_name = current_schema() LIMIT 1`).catch(() => ({ rows: [] }));
  return { patient: pt, practice: (pr && pr.name) || 'Your practice', currency: (pr && pr.currency) || 'EUR', practiceEmail: pr && pr.email };
}

function money(n, cur) {
  try { return new Intl.NumberFormat('en-GB', { style: 'currency', currency: String(cur || 'EUR').toUpperCase() }).format(Number(n || 0)); } catch { return Number(n || 0).toFixed(2); }
}

async function send(db, patientId, build) {
  try {
    const c = await context(db, patientId);
    if (!c) return { sent: false, reason: 'no_email_or_opted_out' };
    const N = require('./notificationService');
    const { subject, title, intro, rows, button } = build(c, N);
    const extra = button ? N.emailButton(button.href, button.label) : null;
    const html = N.buildEmailHtml(N.escapeHtml(title), '#068573', `Hello ${N.escapeHtml(c.patient.first_name || 'there')},`, intro,
      rows.filter((r) => r[1]).map(([k, v]) => N.detailRow(k, v)).join(''), extra);
    return await N.sendEmail(c.patient.email, subject, html);
  } catch (e) {
    console.error('[patient billing email]', e.message);
    return { sent: false, reason: e.message };
  }
}

/** A new invoice, issued (status 'sent'). Drafts, zero and paid invoices send nothing. */
async function invoiceIssued(db, inv) {
  if (!inv || inv.status !== 'sent' || !(Number(inv.balance_due) > 0)) return { sent: false, reason: 'not_due' };
  // With automatic payment on, the saved card is charged within a day: say so, ask for nothing.
  const { rows: [ap] } = await db.query('SELECT autopay_payment_method_id FROM patients WHERE id::text = $1::text', [String(inv.patient_id || '')])
    .catch(() => ({ rows: [] }));
  const auto = Boolean(ap && ap.autopay_payment_method_id);
  return send(db, inv.patient_id, (c, N) => ({
    subject: `New invoice ${inv.invoice_number} from ${c.practice}`,
    title: 'New invoice',
    intro: auto
      ? `${N.escapeHtml(c.practice)} has sent you an invoice. It will be paid automatically with your saved card; there is nothing you need to do.`
      : `${N.escapeHtml(c.practice)} has sent you an invoice. You can see it and pay it in your patient portal.`,
    rows: [['Invoice', inv.invoice_number], ['Amount due', money(inv.balance_due, c.currency)], ['Due by', auto ? null : ymd(inv.due_date)]],
    button: { href: `${portalBase()}/portal`, label: auto ? 'View invoice' : 'View and pay' },
  }));
}

/** A refund recorded (card refund in Stripe, or by staff). */
async function refundIssued(db, { patientId, amount, invoiceNumber, paymentNumber }) {
  return send(db, patientId, (c, N) => ({
    subject: `Refund of ${money(amount, c.currency)} from ${c.practice}`,
    title: 'Refund on its way',
    intro: `${N.escapeHtml(c.practice)} has refunded you ${N.escapeHtml(money(amount, c.currency))}. Card refunds usually reach your account within 5–10 working days.`,
    rows: [['Amount', money(amount, c.currency)], ['Invoice', invoiceNumber], ['Payment', paymentNumber]],
  }));
}

/** A membership period charged by card (Stripe) or invoiced. */
async function membershipCharged(db, { patientId, planName, amount, periodStart, periodEnd, invoiceNumber, paid }) {
  return send(db, patientId, (c, N) => ({
    subject: paid ? `Membership payment received: ${planName}` : `Membership invoice ${invoiceNumber || ''}: ${planName}`.trim(),
    title: paid ? 'Membership renewed' : 'Membership invoice',
    intro: paid
      ? `Thank you. Your ${N.escapeHtml(planName)} membership with ${N.escapeHtml(c.practice)} is paid for this period.`
      : `Your ${N.escapeHtml(planName)} membership with ${N.escapeHtml(c.practice)} has renewed. You can pay the invoice in your patient portal.`,
    rows: [['Plan', planName], ['Period', periodStart && periodEnd ? `${ymd(periodStart)} to ${ymd(periodEnd)}` : null],
      ['Amount', money(amount, c.currency)], ['Invoice', invoiceNumber]],
    button: paid ? null : { href: `${portalBase()}/portal`, label: 'View and pay' },
  }));
}

/** A membership card charge that failed (Stripe will retry; the card may need updating). */
async function membershipChargeFailed(db, { patientId, planName }) {
  return send(db, patientId, (c, N) => ({
    subject: `Payment for your ${planName} membership did not go through`,
    title: 'Membership payment failed',
    intro: `We could not take the payment for your ${N.escapeHtml(planName)} membership with ${N.escapeHtml(c.practice)}. Please check your card in the patient portal; we will try again.`,
    rows: [['Plan', planName]],
    button: { href: `${portalBase()}/portal`, label: 'Update card' },
  }));
}

/** Automatic card payment for an invoice failed after the last retry: the patient pays by hand. */
async function autopayFailed(db, { patientId, invoiceNumber, amount }) {
  return send(db, patientId, (c, N) => ({
    subject: `Payment needed: invoice ${invoiceNumber}`,
    title: 'Automatic payment failed',
    intro: `We tried to charge your saved card for invoice ${N.escapeHtml(invoiceNumber)} several times without success. Please pay it in your patient portal, or contact ${N.escapeHtml(c.practice)}.`,
    rows: [['Invoice', invoiceNumber], ['Amount due', amount != null ? money(amount, c.currency) : null]],
    button: { href: `${portalBase()}/portal`, label: 'Pay now' },
  }));
}

module.exports = { invoiceIssued, refundIssued, membershipCharged, membershipChargeFailed, autopayFailed };
