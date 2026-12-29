// Billing emails from AureonCare to the practices it invoices: invoices and credit notes (PDF
// plus XRechnung XML), payment receipts, a reminder before the due date and two after it.
//
// Each is switched on or off in the ledger settings, and per practice ("no billing emails").
// Every email sent, failed or skipped is in control.gl_email_log; automatic emails go once per
// document and stage (unique index), so a re-run of the daily job cannot send twice.
//
// German practices (buyer and seller both in Germany) get no invoice without a valid
// XRechnung: from 2027/2028 a PDF alone is not an invoice there. The email is skipped, logged
// with what is missing, and the operators are told.
const pool = require('../db');
const E = require('./eInvoice');
const P = require('./platformDocPdf');

const ymd = (d) => (d instanceof Date ? d.toISOString().slice(0, 10) : String(d || '').slice(0, 10));
const today = () => new Date().toISOString().slice(0, 10);
const addDays = (d, n) => { const t = new Date(`${ymd(d)}T00:00:00Z`); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };
const h = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

async function L() { return require('./platformLedger'); }

/** Ledger settings switch for each stage. */
const SWITCH = { issued: 'email_invoices', credit_note: 'email_credit_notes', receipt: 'email_receipts',
  reminder: 'email_reminders', overdue_1: 'email_reminders', overdue_14: 'email_reminders' };

async function logged(docId, stage) {
  const { rows } = await pool.query(`SELECT 1 FROM control.gl_email_log WHERE doc_id = $1 AND stage = $2 AND status = 'sent' LIMIT 1`, [docId, stage]);
  return rows.length > 0;
}
async function log(row) {
  try {
    await pool.query(
      `INSERT INTO control.gl_email_log (tenant_id, doc_type, doc_id, stage, recipient, subject, status, detail, created_by_label)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [row.tenantId, row.docType, row.docId, row.stage, row.recipient || null, row.subject || null, row.status, row.detail || null, row.by || 'system']);
    return true;
  } catch (e) {
    if (e.code === '23505') return false; // sent by a concurrent run
    throw e;
  }
}

function wrap(seller, title, paragraphs) {
  const body = paragraphs.filter(Boolean).map((p) => `<p style="margin:0 0 12px">${p}</p>`).join('');
  const ids = [seller.name, seller.vatId && `USt-IdNr. ${seller.vatId}`, seller.email].filter(Boolean).map(h).join(' · ');
  return `<div style="font-family:system-ui,-apple-system,'Segoe UI',sans-serif;font-size:14px;line-height:1.5;color:#111827;max-width:560px">
<h2 style="color:#068573;font-size:18px;margin:0 0 16px">${h(title)}</h2>${body}
<p style="color:#6b7280;font-size:12px;margin-top:24px">${ids}</p></div>`;
}

async function send({ to, subject, html, attachments, bcc }) {
  const { sendEmail } = require('./notificationService');
  const r = await sendEmail(to, subject, html, { attachments });
  if (r && r.sent && bcc && bcc !== to) await sendEmail(bcc, `[Copy] ${subject}`, html, { attachments }).catch(() => {});
  return r || { sent: false };
}

function outcome(r) {
  if (r.sent) return { status: 'sent' };
  if (r.reason === 'smtp_not_configured') return { status: 'skipped', detail: 'Email is not set up (AC_SM_U / AC_SM_W).' };
  if (r.reason === 'rate_limited') return { status: 'failed', detail: 'Too many emails to this address; try again later.' };
  return { status: 'failed', detail: r.error || r.reason || 'Not delivered.' };
}

/** XML (or why not) and PDF for an invoice. */
const T = require('./invoiceTexts');
/**
 * An issued invoice keeps the buyer's details as they were. Address fields that were blank then
 * (street, postcode, city, country, email) are completed from the current billing details, and
 * saved, so the invoice, its PDF and its e-invoice agree. Filled-in values are never changed.
 */
const ADDRESS_KEYS = ['street', 'postcode', 'city', 'country', 'email'];
async function completeBuyer(inv) {
  const bt = inv.bill_to || {};
  const blank = ADDRESS_KEYS.filter((k) => !bt[k] || !String(bt[k]).trim());
  if (!blank.length || !inv.tenant_id) return inv;
  const Ledger = await L();
  const live = E.buyerFrom(await Ledger.billingProfile(inv.tenant_id));
  const add = {};
  for (const k of blank) if (live[k]) add[k] = live[k];
  if (!Object.keys(add).length) return inv;
  const next = { ...bt, ...add };
  await pool.query('UPDATE control.platform_invoices SET bill_to = $2::jsonb WHERE id = $1', [inv.id, JSON.stringify(next)]).catch(() => {});
  return { ...inv, bill_to: next };
}
async function invoiceFiles(inv, s) {
  inv = await completeBuyer(inv);
  const doc = E.invoiceDoc(inv, s);
  let xml = null; let missing = [];
  try { xml = E.buildXml('invoice', doc); } catch (e) { missing = e.missing || [e.message]; }
  const vars = { amount: P.money(inv.balance_minor != null ? inv.balance_minor : inv.total_minor, inv.currency), due: P.de(inv.due_date), number: inv.invoice_number };
  const pdf = await P.invoicePdf({ ...doc, paidMinor: inv.paid_minor, creditedMinor: inv.credited_minor,
    balanceMinor: inv.balance_minor, howToPayText: Number(inv.balance_minor) > 0 ? T.howToPay(s, vars) : null,
    footerText: T.footer(s, vars), xml: Boolean(xml) });
  return { doc, xml, pdf, missing };
}
async function creditNoteFiles(cn, s) {
  const Ledger = await L();
  const prof = await Ledger.billingProfile(cn.tenant_id);
  const inv = cn.invoice_id ? await Ledger.invoice(cn.invoice_id).catch(() => null) : null;
  const doc = E.creditNoteDoc(cn, s, E.buyerFrom(prof), inv);
  let xml = null; let missing = [];
  try { xml = E.buildXml('credit_note', doc); } catch (e) { missing = e.missing || [e.message]; }
  const pdf = await P.creditNotePdf({ ...doc, footerText: T.footer(s, { number: cn.credit_note_number }), xml: Boolean(xml) });
  return { doc, xml, pdf, missing };
}

/** A German buyer of a German seller must get a valid e-invoice. */
const needsEInvoice = (doc) => (doc.seller.country || 'DE') === 'DE' && (doc.buyer.country || 'DE') === 'DE';

async function tellOperators(subject, detail) {
  try { await require('./platformNotify').notify(pool, { action: 'billing.email_problem', detail, dedupeKey: `${subject}:${new Date().toISOString().slice(0, 10)}` }); } catch { /* best effort */ }
}

/**
 * Emails an invoice. stage: 'issued' (automatic, once), 'resend' (from the console), or a
 * reminder stage. → { status, recipient, detail }
 */
async function sendInvoice(invoiceId, { stage = 'issued', by } = {}) {
  const Ledger = await L();
  const s = await Ledger.settings();
  const inv = await Ledger.invoice(invoiceId);
  const prof = await Ledger.billingProfile(inv.tenant_id);
  const base = { tenantId: inv.tenant_id, docType: 'invoice', docId: inv.id, stage, by: (by && (by.label || by.email)) || 'system' };
  const auto = stage !== 'resend';
  if (auto && SWITCH[stage] && !s[SWITCH[stage]]) return { status: 'off' };
  if (auto && await logged(inv.id, stage)) return { status: 'already_sent' };
  if (inv.status === 'void' || (stage !== 'issued' && stage !== 'resend' && !['open', 'partially_paid'].includes(inv.status))) return { status: 'not_due' };
  if (auto && prof.no_billing_emails) { await log({ ...base, status: 'skipped', detail: 'This practice is set to receive no billing emails.' }); return { status: 'skipped' }; }
  const files = await invoiceFiles(inv, s);
  const to = (inv.bill_to && inv.bill_to.email) || prof.einvoice_email || prof.billing_email || prof.admin_email;
  if (!to) { await log({ ...base, status: 'skipped', detail: 'No billing email for this practice.' }); return { status: 'skipped', detail: 'No billing email' }; }
  if (!files.xml && needsEInvoice(files.doc)) {
    const detail = `No valid e-invoice (XRechnung), so not sent. Missing: ${files.missing.join(', ')}.`;
    await log({ ...base, recipient: to, status: 'skipped', detail });
    await tellOperators(`Invoice ${inv.invoice_number}`, { invoice: inv.invoice_number, practice: inv.tenant_name, missing: files.missing.join(', ') });
    return { status: 'skipped', detail, missing: files.missing };
  }
  const due = P.money(inv.balance_minor, inv.currency);
  const words = {
    issued: { subject: `Rechnung / Invoice ${inv.invoice_number} from ${s.company_name}`, title: 'Your invoice',
      lines: [`Please find attached invoice <strong>${h(inv.invoice_number)}</strong> for ${h(P.money(inv.total_minor, inv.currency))}, due on ${h(P.de(inv.due_date))}.`] },
    resend: { subject: `Rechnung / Invoice ${inv.invoice_number} from ${s.company_name}`, title: 'Your invoice',
      lines: [`As requested, invoice <strong>${h(inv.invoice_number)}</strong> is attached. Amount due: ${h(due)}, by ${h(P.de(inv.due_date))}.`] },
    reminder: { subject: `Zahlungserinnerung / Reminder: invoice ${inv.invoice_number} due ${P.de(inv.due_date)}`, title: 'Invoice due soon',
      lines: [`A friendly reminder that invoice <strong>${h(inv.invoice_number)}</strong> (${h(due)}) is due on ${h(P.de(inv.due_date))}.`, 'If you have already paid, thank you, and please ignore this email.'] },
    overdue_1: { subject: `Zahlungserinnerung / Overdue: invoice ${inv.invoice_number}`, title: 'Invoice overdue',
      lines: [`Invoice <strong>${h(inv.invoice_number)}</strong> was due on ${h(P.de(inv.due_date))} and ${h(due)} is still open.`, 'If you have already paid, thank you; payments can take a few days to arrive.'] },
    overdue_14: { subject: `2. Zahlungserinnerung / Second reminder: invoice ${inv.invoice_number}`, title: 'Invoice still unpaid',
      lines: [`Invoice <strong>${h(inv.invoice_number)}</strong> (${h(due)}) is now two weeks overdue.`, `Please pay it, or reply to ${h(s.company_email || 'this email')} if something is wrong with it.`] },
  }[stage] || { subject: `Invoice ${inv.invoice_number}`, title: 'Invoice', lines: [] };
  const payLine = files.doc.seller.iban ? `Bank transfer to IBAN ${h(files.doc.seller.iban)}${files.doc.seller.bic ? ` (BIC ${h(files.doc.seller.bic)})` : ''}, quoting <strong>${h(inv.invoice_number)}</strong>.` : null;
  const html = wrap(files.doc.seller, words.title, [`Hello ${h(files.doc.buyer.name || '')},`, ...words.lines, payLine,
    files.xml ? 'The e-invoice (XRechnung XML) is attached for your accounting software, with a PDF copy to read.' : null]);
  const attachments = [{ filename: `${inv.invoice_number}.pdf`, content: files.pdf, contentType: 'application/pdf' }];
  if (files.xml) attachments.push({ filename: `${inv.invoice_number}.xml`, content: Buffer.from(files.xml, 'utf8'), contentType: 'application/xml' });
  const r = outcome(await send({ to, subject: words.subject, html, attachments, bcc: s.email_bcc }));
  await log({ ...base, recipient: to, subject: words.subject, ...r });
  return { ...r, recipient: to, eInvoice: Boolean(files.xml), missing: files.missing };
}

async function sendCreditNote(creditNoteId, { stage = 'credit_note', by } = {}) {
  const Ledger = await L();
  const s = await Ledger.settings();
  const cn = await Ledger.creditNote(creditNoteId);
  const prof = await Ledger.billingProfile(cn.tenant_id);
  const base = { tenantId: cn.tenant_id, docType: 'credit_note', docId: cn.id, stage, by: (by && (by.label || by.email)) || 'system' };
  const auto = stage !== 'resend';
  if (auto && !s.email_credit_notes) return { status: 'off' };
  if (auto && await logged(cn.id, stage)) return { status: 'already_sent' };
  if (auto && prof.no_billing_emails) { await log({ ...base, status: 'skipped', detail: 'This practice is set to receive no billing emails.' }); return { status: 'skipped' }; }
  const files = await creditNoteFiles(cn, s);
  const to = files.doc.buyer.email || prof.einvoice_email || prof.billing_email || prof.admin_email;
  if (!to) { await log({ ...base, status: 'skipped', detail: 'No billing email for this practice.' }); return { status: 'skipped' }; }
  if (!files.xml && needsEInvoice(files.doc)) {
    const detail = `No valid e-invoice (XRechnung), so not sent. Missing: ${files.missing.join(', ')}.`;
    await log({ ...base, recipient: to, status: 'skipped', detail });
    await tellOperators(`Credit note ${cn.credit_note_number}`, { creditNote: cn.credit_note_number, practice: cn.tenant_name, missing: files.missing.join(', ') });
    return { status: 'skipped', detail, missing: files.missing };
  }
  const subject = `Gutschrift / Credit note ${cn.credit_note_number} from ${s.company_name}`;
  const html = wrap(files.doc.seller, 'Credit note', [`Hello ${h(files.doc.buyer.name || '')},`,
    `We have issued credit note <strong>${h(cn.credit_note_number)}</strong> for ${h(P.money(cn.total_minor, cn.currency))}${cn.invoice_number ? ` against invoice ${h(cn.invoice_number)}` : ''}.`,
    `Reason: ${h(cn.reason)}`,
    cn.invoice_number ? 'It has been taken off that invoice; anything left over is kept as credit for your next invoice.' : 'It is kept as credit and taken off your next invoice.',
    files.xml ? 'The e-invoice (XRechnung XML) is attached, with a PDF copy to read.' : null]);
  const attachments = [{ filename: `${cn.credit_note_number}.pdf`, content: files.pdf, contentType: 'application/pdf' }];
  if (files.xml) attachments.push({ filename: `${cn.credit_note_number}.xml`, content: Buffer.from(files.xml, 'utf8'), contentType: 'application/xml' });
  const r = outcome(await send({ to, subject, html, attachments, bcc: s.email_bcc }));
  await log({ ...base, recipient: to, subject, ...r });
  return { ...r, recipient: to, eInvoice: Boolean(files.xml) };
}

async function sendReceipt(paymentId, { stage = 'receipt', by } = {}) {
  const Ledger = await L();
  const s = await Ledger.settings();
  const p = await Ledger.payment(paymentId);
  const prof = await Ledger.billingProfile(p.tenant_id);
  const base = { tenantId: p.tenant_id, docType: 'payment', docId: p.id, stage, by: (by && (by.label || by.email)) || 'system' };
  const auto = stage !== 'resend';
  if (auto && !s.email_receipts) return { status: 'off' };
  if (auto && await logged(p.id, stage)) return { status: 'already_sent' };
  if (p.status === 'void') return { status: 'not_due' };
  if (auto && prof.no_billing_emails) { await log({ ...base, status: 'skipped', detail: 'This practice is set to receive no billing emails.' }); return { status: 'skipped' }; }
  const to = prof.einvoice_email || prof.billing_email || prof.admin_email;
  if (!to) { await log({ ...base, status: 'skipped', detail: 'No billing email for this practice.' }); return { status: 'skipped' }; }
  const seller = E.sellerFrom(s);
  const subject = `Zahlungseingang / Payment received: ${P.money(p.amount_minor, p.currency)}`;
  const applied = p.allocations.map((a) => `${h(a.invoice_number)} (${h(P.money(a.amount_minor, p.currency))})`).join(', ');
  const html = wrap(seller, 'Payment received', [`Hello ${h(prof.billing_name || prof.name)},`,
    `Thank you: we received <strong>${h(P.money(p.amount_minor, p.currency))}</strong> on ${h(P.de(p.received_on))}${p.reference ? ` (reference ${h(p.reference)})` : ''}.`,
    applied ? `It was applied to ${applied}.` : null,
    Number(p.unapplied_minor) > 0 ? `${h(P.money(p.unapplied_minor, p.currency))} is kept as credit and taken off your next invoice.` : null]);
  const r = outcome(await send({ to, subject, html, bcc: s.email_bcc }));
  await log({ ...base, recipient: to, subject, ...r });
  return { ...r, recipient: to };
}

/**
 * Daily: a reminder N days before the due date, and reminders 1 and 14 days after it, for
 * open invoices that were emailed when issued. A stage missed for a few days is still sent
 * once; one long past is not (no reminder for an invoice 3 months overdue on its first run).
 */
async function runReminders({ day = today() } = {}) {
  const Ledger = await L();
  const s = await Ledger.settings();
  const out = { reminder: 0, overdue_1: 0, overdue_14: 0, skipped: 0, failed: 0 };
  if (!s.email_reminders) return { ...out, off: true };
  const before = Number(s.reminder_days_before || 0);
  const { rows } = await pool.query(
    `SELECT i.id, i.due_date FROM control.platform_invoices i
      WHERE i.status IN ('open','partially_paid')
        AND EXISTS (SELECT 1 FROM control.gl_email_log l WHERE l.doc_id = i.id AND l.stage IN ('issued','resend') AND l.status = 'sent')
        AND i.due_date BETWEEN $1::date - 30 AND $1::date + $2::int
      ORDER BY i.due_date LIMIT 500`, [day, before]);
  for (const r of rows) {
    const due = ymd(r.due_date);
    let stage = null;
    if (before > 0 && day >= addDays(due, -before) && day < due) stage = 'reminder';
    else if (day >= addDays(due, 14) && day <= addDays(due, 30)) stage = 'overdue_14';
    else if (day >= addDays(due, 1) && day < addDays(due, 14)) stage = 'overdue_1';
    if (!stage) continue;
    try {
      const res = await sendInvoice(r.id, { stage });
      if (res.status === 'sent') out[stage] += 1;
      else if (res.status === 'failed') out.failed += 1;
      else if (res.status === 'skipped') out.skipped += 1;
    } catch (e) { out.failed += 1; console.error('[billing emails] reminder failed:', e.message); }
  }
  return out;
}

/** Runs an automatic email without failing the action that caused it. */
async function quietly(fn) {
  try { return await fn(); } catch (e) { console.error('[billing emails]', e.message); return { status: 'failed', detail: e.message }; }
}

async function emailLog({ tenantId, docId, limit = 100 } = {}) {
  const args = []; const where = [];
  if (tenantId) { args.push(tenantId); where.push(`tenant_id = $${args.length}`); }
  if (docId) { args.push(docId); where.push(`doc_id = $${args.length}`); }
  args.push(Math.min(Math.max(Number(limit) || 100, 1), 500));
  const { rows } = await pool.query(
    `SELECT * FROM control.gl_email_log ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY created_at DESC LIMIT $${args.length}`, args);
  return rows;
}

/** For the console: the XML, or what it is missing. */
async function invoiceXml(invoiceId) {
  const Ledger = await L();
  const inv = await completeBuyer(await Ledger.invoice(invoiceId));
  return E.buildXml('invoice', E.invoiceDoc(inv, await Ledger.settings()));
}
async function creditNoteXml(id) {
  const Ledger = await L();
  const s = await Ledger.settings();
  const cn = await Ledger.creditNote(id);
  const inv = cn.invoice_id ? await Ledger.invoice(cn.invoice_id).catch(() => null) : null;
  return E.buildXml('credit_note', E.creditNoteDoc(cn, s, E.buyerFrom(await Ledger.billingProfile(cn.tenant_id)), inv));
}
async function invoicePdf(invoiceId) {
  const Ledger = await L();
  return (await invoiceFiles(await Ledger.invoice(invoiceId), await Ledger.settings())).pdf;
}
async function creditNotePdf(id) {
  const Ledger = await L();
  return (await creditNoteFiles(await Ledger.creditNote(id), await Ledger.settings())).pdf;
}
/** What the e-invoice still needs, for a practice (or the seller alone when no practice). */
async function readiness(tenantId) {
  const Ledger = await L();
  const s = await Ledger.settings();
  const seller = E.sellerFrom(s);
  const buyer = tenantId ? E.buyerFrom(await Ledger.billingProfile(tenantId)) : { name: 'x', city: 'x', postcode: 'x', country: 'DE', email: 'x@x.x' };
  const rate = buyer.taxRate != null ? buyer.taxRate : Number(s.default_tax_rate);
  const { category } = E.taxCategory({ seller, buyer, rate });
  return { category, missing: E.problems({ seller, buyer, category, rate: category === 'S' ? Math.max(rate, 0.001) : 0 }) };
}

module.exports = { sendInvoice, sendCreditNote, sendReceipt, runReminders, quietly, emailLog, invoiceXml, creditNoteXml,
  invoicePdf, creditNotePdf, readiness, needsEInvoice };
