/**
 * Gift vouchers (migration 116).
 *
 * Selling: a voucher is issued with a code and a value, on a sale invoice ("Gift voucher GV-…").
 * It becomes usable once that invoice is paid — by card from a link or the portal, or recorded at
 * the desk (`paidAtDesk`, which records the payment straight away).
 * Redeeming: the code pays (part of) any other invoice. The amount is recorded as a payment with
 * method gift_voucher and comes off the voucher's balance. A redemption can be reversed.
 * Vouchers expire on `expires_on` (none if empty) and can be voided while unused.
 */
const crypto = require('crypto');
const { round2, err, createInvoice, applyPaid, reversePaid, tryPayLink } = require('./invoiceHelpers');

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O, 1/I
const newCode = () => {
  const pick = () => Array.from(crypto.randomBytes(4), (b) => ALPHABET[b % ALPHABET.length]).join('');
  return `GV-${pick()}-${pick()}`;
};
const normCode = (c) => String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/^GV/, '').replace(/^(.{4})(.{4})$/, 'GV-$1-$2');
const emailOk = (e) => !e || /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(e));

/** Brings status up to date: paid sale invoice → active; past expiry → expired. */
async function refresh(db, v) {
  if (!v) return v;
  let status = v.status;
  if (status === 'pending_payment' && v.sale_invoice_id) {
    const { rows: [inv] } = await db.query('SELECT status FROM billing_invoices WHERE id = $1', [v.sale_invoice_id]);
    if (inv && inv.status === 'paid') status = 'active';
  }
  // An online purchase that was never paid (Checkout abandoned) lapses after two days.
  if (status === 'pending_payment' && v.source === 'online' && Date.now() - new Date(v.created_at).getTime() > 2 * 864e5) status = 'void';
  if (['active', 'pending_payment'].includes(status) && v.expires_on && new Date(`${String(v.expires_on).slice(0, 10)}T23:59:59Z`) < new Date()) status = 'expired';
  if (status === 'active' && Number(v.balance) <= 0) status = 'redeemed';
  if (status !== v.status) {
    const { rows: [u] } = await db.query('UPDATE gift_vouchers SET status = $2, updated_at = now() WHERE id = $1 RETURNING *', [v.id, status]);
    return u;
  }
  return v;
}

async function sell(pool, db, practiceId, b, actorId, { source = 'desk', skipPayLink = false } = {}) {
  const amount = round2(b.amount);
  if (!(amount > 0) || amount > 10000) throw err(400, 'The voucher value must be more than zero (up to 10,000).');
  if (!emailOk(b.purchaser_email) || !emailOk(b.recipient_email)) throw err(400, 'Check the email addresses.');
  let purchaser = null;
  if (b.purchaser_patient_id) {
    const { rows: [p] } = await db.query('SELECT id, first_name, last_name, email FROM patients WHERE id::text = $1', [b.purchaser_patient_id]);
    if (!p) throw err(404, 'Patient not found');
    purchaser = p;
  }
  const purchaserName = String(b.purchaser_name || (purchaser ? `${purchaser.first_name} ${purchaser.last_name}` : '')).trim().slice(0, 160);
  if (!purchaser && !purchaserName) throw err(400, 'Say who is buying the voucher (a patient, or a name).');
  let expires = b.expires_on === undefined ? new Date(Date.now() + 365 * 864e5).toISOString().slice(0, 10) : (b.expires_on || null);
  if (expires && !/^\d{4}-\d{2}-\d{2}$/.test(String(expires))) throw err(400, 'The expiry date must be YYYY-MM-DD.');
  if (expires && new Date(expires) <= new Date()) throw err(400, 'The expiry date must be in the future.');
  const deskMethods = ['cash', 'credit_card', 'debit_card', 'check', 'other'];
  if (b.paid_at_desk && !deskMethods.includes(b.paid_at_desk)) throw err(400, `paid_at_desk is one of ${deskMethods.join(', ')}.`);

  let code = newCode();
  for (let i = 0; i < 5 && (await db.query('SELECT 1 FROM gift_vouchers WHERE code = $1', [code])).rowCount; i += 1) code = newCode();
  const inv = await createInvoice(db, {
    patientId: purchaser ? purchaser.id : null, status: 'sent', dueDate: new Date(),
    lines: [{ description: `Gift voucher ${code}`, unitPrice: amount }],
    notes: purchaser ? null : `Bought by ${purchaserName}${b.purchaser_email ? ` <${b.purchaser_email}>` : ''}.`,
  });
  const { rows: [v] } = await db.query(
    `INSERT INTO gift_vouchers (code, initial_amount, balance, status, purchaser_patient_id, purchaser_name, purchaser_email,
                                recipient_name, recipient_email, message, expires_on, sale_invoice_id, created_by, source)
     VALUES ($1, $2, $2, 'pending_payment', $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) RETURNING *`,
    [code, amount, purchaser ? purchaser.id : null, purchaserName || null, b.purchaser_email || (purchaser && purchaser.email) || null,
      String(b.recipient_name || '').slice(0, 160) || null, b.recipient_email || null, String(b.message || '').slice(0, 500) || null, expires, inv.id, actorId || null, source]);
  let payUrl = null;
  if (b.paid_at_desk) {
    const number = (await db.query('SELECT generate_billing_payment_number() AS num')).rows[0].num;
    await db.query(
      `INSERT INTO billing_payments (payment_number, invoice_id, patient_id, amount, payment_method, payment_date, status, reference_number, notes)
       VALUES ($1, $2, $3, $4, $5, now(), 'completed', $6, 'Gift voucher sale, paid at the desk')`,
      [number, inv.id, purchaser ? purchaser.id : null, amount, b.paid_at_desk, code]);
    await applyPaid(db, inv.id, amount);
  } else if (!skipPayLink) {
    payUrl = await tryPayLink(pool, db, practiceId, inv.id);
  }
  return { voucher: await refresh(db, v), invoiceId: inv.id, invoiceNumber: inv.invoice_number, payUrl };
}

async function byCode(db, code) {
  const c = normCode(code);
  if (!/^GV-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(c)) throw err(400, 'That is not a voucher code (GV-XXXX-XXXX).');
  const { rows: [v] } = await db.query('SELECT * FROM gift_vouchers WHERE code = $1', [c]);
  if (!v) throw err(404, 'No voucher with that code.');
  return refresh(db, v);
}

async function list(db, { status } = {}) {
  const { rows } = await db.query(
    `SELECT v.*, i.invoice_number AS sale_invoice_number,
            (SELECT COALESCE(sum(r.amount), 0) FROM gift_voucher_redemptions r WHERE r.voucher_id = v.id AND r.reversed_at IS NULL) AS redeemed
       FROM gift_vouchers v LEFT JOIN billing_invoices i ON i.id = v.sale_invoice_id ORDER BY v.created_at DESC LIMIT 500`);
  const out = [];
  for (const v of rows) out.push({ ...(await refresh(db, v)), sale_invoice_number: v.sale_invoice_number, redeemed: v.redeemed });
  return status ? out.filter((v) => v.status === status) : out;
}

async function detail(db, id) {
  const { rows: [v] } = await db.query('SELECT * FROM gift_vouchers WHERE id::text = $1', [id]);
  if (!v) throw err(404, 'Voucher not found');
  const { rows: redemptions } = await db.query(
    `SELECT r.*, i.invoice_number FROM gift_voucher_redemptions r LEFT JOIN billing_invoices i ON i.id = r.invoice_id
      WHERE r.voucher_id = $1 ORDER BY r.created_at`, [v.id]);
  return { ...(await refresh(db, v)), redemptions };
}

/** Pays (part of) an invoice with a voucher. `db` must be a transaction client. */
async function redeem(db, { code, invoiceId, amount }, actorId) {
  const v0 = await byCode(db, code);
  const { rows: [v] } = await db.query('SELECT * FROM gift_vouchers WHERE id = $1 FOR UPDATE', [v0.id]);
  const cur = await refresh(db, v);
  if (cur.status === 'pending_payment') throw err(409, 'This voucher has not been paid for yet.');
  if (cur.status !== 'active') throw err(409, `This voucher is ${cur.status.replace('_', ' ')}.`);
  const { rows: [inv] } = await db.query('SELECT * FROM billing_invoices WHERE id::text = $1 FOR UPDATE', [invoiceId]);
  if (!inv) throw err(404, 'Invoice not found');
  if (inv.id === cur.sale_invoice_id) throw err(409, 'A voucher cannot pay for itself.');
  if (['paid', 'cancelled', 'canceled', 'refunded', 'draft'].includes(String(inv.status))) throw err(409, inv.status === 'draft' ? 'Send the invoice before taking payment.' : `This invoice is ${inv.status}.`);
  const due = round2(inv.balance_due != null ? inv.balance_due : Number(inv.total_amount) - Number(inv.amount_paid || 0));
  const want = amount == null || amount === '' ? Infinity : round2(amount);
  if (!(want > 0)) throw err(400, 'The amount must be more than zero.');
  const take = round2(Math.min(Number(cur.balance), due, want));
  if (!(take > 0)) throw err(409, 'Nothing is owed on this invoice.');
  const number = (await db.query('SELECT generate_billing_payment_number() AS num')).rows[0].num;
  const { rows: [pay] } = await db.query(
    `INSERT INTO billing_payments (payment_number, invoice_id, patient_id, amount, payment_method, payment_date, status, reference_number, notes)
     VALUES ($1, $2, $3, $4, 'gift_voucher', now(), 'completed', $5, 'Paid with a gift voucher') RETURNING id`,
    [number, inv.id, inv.patient_id, take, cur.code]);
  await applyPaid(db, inv.id, take);
  const { rows: [after] } = await db.query(
    `UPDATE gift_vouchers SET balance = balance - $2, status = CASE WHEN balance - $2 <= 0 THEN 'redeemed' ELSE status END, updated_at = now()
      WHERE id = $1 RETURNING *`, [cur.id, take]);
  const { rows: [r] } = await db.query(
    'INSERT INTO gift_voucher_redemptions (voucher_id, invoice_id, payment_id, amount, created_by) VALUES ($1, $2, $3, $4, $5) RETURNING *',
    [cur.id, inv.id, pay.id, take, actorId || null]);
  return { redemption: r, voucher: after, amount: take, invoiceNumber: inv.invoice_number };
}

/** Undoes a redemption: the payment is marked refunded and the value returns to the voucher. */
async function reverse(db, redemptionId, actorId) {
  const { rows: [r] } = await db.query('SELECT * FROM gift_voucher_redemptions WHERE id::text = $1 FOR UPDATE', [redemptionId]);
  if (!r) throw err(404, 'Redemption not found');
  if (r.reversed_at) throw err(409, 'Already reversed.');
  if (r.payment_id) await db.query("UPDATE billing_payments SET status = 'refunded', refunded_amount = amount, updated_at = now() WHERE id = $1", [r.payment_id]);
  await reversePaid(db, r.invoice_id, Number(r.amount));
  await db.query(
    `UPDATE gift_vouchers SET balance = balance + $2, status = CASE WHEN status = 'redeemed' THEN 'active' ELSE status END, updated_at = now() WHERE id = $1`,
    [r.voucher_id, r.amount]);
  await db.query('UPDATE gift_voucher_redemptions SET reversed_at = now(), reversed_by = $2 WHERE id = $1', [r.id, actorId || null]);
  return detail(db, r.voucher_id);
}

async function voidVoucher(db, id, reason) {
  const v = await detail(db, id);
  if (v.redemptions.some((r) => !r.reversed_at)) throw err(409, 'This voucher has been used; reverse its redemptions first.');
  if (v.status === 'void') return v;
  await db.query("UPDATE gift_vouchers SET status = 'void', voided_at = now(), void_reason = $2, updated_at = now() WHERE id = $1", [v.id, String(reason || '').slice(0, 300) || null]);
  if (v.sale_invoice_id) {
    const { rows: [inv] } = await db.query('SELECT * FROM billing_invoices WHERE id = $1', [v.sale_invoice_id]);
    if (inv && Number(inv.amount_paid || 0) === 0 && !['cancelled', 'paid'].includes(inv.status)) {
      await db.query("UPDATE billing_invoices SET status = 'cancelled', balance_due = 0, updated_at = now() WHERE id = $1", [inv.id]);
    }
  }
  return detail(db, v.id);
}

// ── Selling online (public page /p/<slug>/gift-vouchers) ────────────────────────────────────────
const ONLINE_DEFAULTS = { enabled: false, amounts: [25, 50, 100], allow_custom: true, min: 10, max: 500, expiry_months: 12, terms: '' };

async function onlineSettings(pool, practiceId) {
  const { rows: [p] } = await pool.query('SELECT setup, stripe_charges_enabled, currency FROM public.practices WHERE id = $1', [practiceId]);
  const saved = (p && p.setup && p.setup.giftVouchersOnline) || {};
  return { ...ONLINE_DEFAULTS, ...saved, cardPaymentsReady: Boolean(p && p.stripe_charges_enabled), currency: (p && p.currency) || 'EUR' };
}

async function saveOnlineSettings(pool, practiceId, b) {
  const cur = await onlineSettings(pool, practiceId);
  const v = { enabled: b.enabled !== undefined ? Boolean(b.enabled) : cur.enabled };
  const amounts = b.amounts !== undefined ? b.amounts : cur.amounts;
  if (!Array.isArray(amounts) || amounts.length > 8 || amounts.some((a) => !(Number(a) >= 1 && Number(a) <= 10000))) throw err(400, 'Up to 8 preset amounts, each 1 to 10,000.');
  v.amounts = [...new Set(amounts.map((a) => round2(a)))].sort((a, c) => a - c);
  v.allow_custom = b.allow_custom !== undefined ? Boolean(b.allow_custom) : cur.allow_custom;
  v.min = round2(b.min ?? cur.min); v.max = round2(b.max ?? cur.max);
  if (!(v.min >= 1) || !(v.max >= v.min) || v.max > 10000) throw err(400, 'Custom amounts: minimum at least 1, maximum at least the minimum (up to 10,000).');
  v.expiry_months = Number(b.expiry_months ?? cur.expiry_months);
  if (!Number.isInteger(v.expiry_months) || v.expiry_months < 0 || v.expiry_months > 60) throw err(400, 'Expiry is 0 (never) to 60 months.');
  v.terms = String(b.terms ?? cur.terms ?? '').slice(0, 1000);
  if (v.enabled && !v.amounts.length && !v.allow_custom) throw err(400, 'Offer at least one amount.');
  await pool.query(`UPDATE public.practices SET setup = jsonb_set(COALESCE(setup, '{}'::jsonb), '{giftVouchersOnline}', $2::jsonb), updated_at = now() WHERE id = $1`,
    [practiceId, JSON.stringify(v)]);
  return onlineSettings(pool, practiceId);
}

/** A purchase from the public page: a pending voucher, its sale invoice, and a Stripe Checkout link. */
async function sellOnline(pool, db, practiceId, form, { successUrl, cancelUrl }) {
  const cfg = await onlineSettings(pool, practiceId);
  if (!cfg.enabled) throw err(404, 'This practice does not sell gift vouchers online.');
  if (!cfg.cardPaymentsReady) throw err(409, 'Online payment is not available at the moment.');
  const amount = round2(form.amount);
  const preset = cfg.amounts.includes(amount);
  if (!preset && !(cfg.allow_custom && amount >= cfg.min && amount <= cfg.max)) throw err(400, 'Choose one of the amounts offered.');
  const name = String(form.purchaser_name || '').trim();
  if (!name || !emailOk(form.purchaser_email) || !form.purchaser_email) throw err(400, 'Give your name and email address — the voucher is emailed to you.');
  if (form.recipient_email && !emailOk(form.recipient_email)) throw err(400, 'Check the recipient’s email address.');
  const expires = cfg.expiry_months ? new Date(Date.now() + cfg.expiry_months * 30.44 * 864e5).toISOString().slice(0, 10) : null;
  const out = await sell(pool, db, practiceId, {
    amount, purchaser_name: name.slice(0, 160), purchaser_email: form.purchaser_email, recipient_name: form.recipient_name,
    recipient_email: form.recipient_email || null, message: form.message, expires_on: expires,
  }, null, { source: 'online', skipPayLink: true });
  const link = await require('./stripeConnect').createPayLink(pool, db, practiceId, out.invoiceId, { successUrl, cancelUrl });
  return { voucherId: out.voucher.id, url: link.url };
}

/** After a sale invoice is paid by card (Stripe webhook): email the voucher to the buyer (and recipient). */
async function onSalePaid(pool, practiceId, invoiceId) {
  try {
    const { rows: [t] } = await pool.query("SELECT schema_name FROM control.tenants WHERE practice_id::text = $1 AND status = 'active'", [String(practiceId || '')]);
    if (!t) return null;
    const { withTenant } = require('../db/tenantClient');
    return await withTenant(pool, t.schema_name, async (db) => {
      const { rows: [v0] } = await db.query('SELECT * FROM gift_vouchers WHERE sale_invoice_id = $1', [invoiceId]);
      if (!v0 || v0.emailed_at || !v0.purchaser_email) return null;
      const v = await refresh(db, v0);
      if (v.status !== 'active') return null;
      const { rows: [pr] } = await pool.query('SELECT name, currency FROM public.practices WHERE id = $1', [practiceId]);
      const N = require('./notificationService');
      const money = new Intl.NumberFormat('en-GB', { style: 'currency', currency: (pr && pr.currency) || 'EUR' }).format(Number(v.initial_amount));
      const practice = (pr && pr.name) || 'The practice';
      const rows = [['Voucher code', `<strong style="font-size:18px;letter-spacing:1px">${v.code}</strong>`], ['Value', money],
        ...(v.expires_on ? [['Valid until', String(v.expires_on).slice(0, 10)]] : []), ...(v.recipient_name ? [['For', N.escapeHtml(v.recipient_name)]] : [])];
      const html = (to) => N.buildEmailHtml(`A gift voucher from ${N.escapeHtml(practice)}`, '#0f766e', `Hello ${N.escapeHtml(to)},`,
        `${v.message ? `“${N.escapeHtml(v.message)}”<br><br>` : ''}Show this code when you pay at ${N.escapeHtml(practice)}; it can pay all or part of any bill.`, rows);
      await N.sendEmail(v.purchaser_email, `Your gift voucher for ${practice}`, html(v.purchaser_name || 'there'));
      if (v.recipient_email && v.recipient_email !== v.purchaser_email) await N.sendEmail(v.recipient_email, `A gift voucher for ${practice}`, html(v.recipient_name || 'there'));
      await db.query('UPDATE gift_vouchers SET emailed_at = now(), updated_at = now() WHERE id = $1', [v.id]);
      return { emailed: true, voucherId: v.id };
    });
  } catch (e) {
    console.error('[gift-vouchers] voucher email failed:', e.message);
    return null;
  }
}

module.exports = { sell, byCode, list, detail, redeem, reverse, voidVoucher, normCode, refresh, onlineSettings, saveOnlineSettings, sellOnline, onSalePaid };
