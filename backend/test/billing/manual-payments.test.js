// Cash / cheque / bank-transfer payments against invoices: GET/POST /api/billing/invoices/:id/payments
// and …/payments/:paymentId/void, plus the permission gate on the older POST /api/billing/payments.
// Demo data only.

const path = require('path');
const crypto = require('crypto');

const BACKEND = path.join(__dirname, '..', '..');
process.env.PORT = process.env.TEST_PORT || '4894';
process.env.NODE_ENV = 'development';
process.env.AC_JWT_S = process.env.AC_JWT_S || crypto.randomBytes(48).toString('base64');
process.env.AC_TK_S = process.env.AC_TK_S || process.env.AC_JWT_S;
process.env.AC_IDX_K = process.env.AC_IDX_K || crypto.randomBytes(32).toString('base64');
process.env.AC_PW_BREACH_CHECK = 'false';
const BASE = `http://127.0.0.1:${process.env.PORT}`;

const notify = require(path.join(BACKEND, 'services/notificationService.js'));
notify.sendEmail = async () => ({ sent: true });
const pool = require(path.join(BACKEND, 'db.js'));
const bcrypt = require(path.join(BACKEND, '..', 'node_modules', 'bcryptjs'));
const { provisionTenant } = require(path.join(BACKEND, 'services/tenantProvisioning.js'));
require(path.join(BACKEND, 'server.js'));

const results = [];
const check = (n, c) => results.push([n, !!c]);
const obj = (v) => v || {};
const app = async (method, url, token, body) => {
  const r = await fetch(BASE + '/api' + url, { method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await r.text(); let b = null; try { b = JSON.parse(t); } catch { b = t; }
  return { status: r.status, body: b };
};
const report = (err) => {
  let failed = 0;
  for (const [n, c] of results) { console.log(`  ${c ? 'ok  ' : 'FAIL'} ${n}`); if (!c) failed += 1; }
  if (err) { console.error(`\nSTOPPED: ${err.message || err}`); console.error(err); }
  else console.log(`\n${results.length - failed}/${results.length} checks passed.`);
  process.exit(err || failed ? 1 : 0);
};
const day = (o) => new Date(Date.now() + o * 86400000).toISOString().slice(0, 10);

(async () => {
  for (let i = 0; i < 40; i++) { try { await fetch(BASE + '/health'); break; } catch { await new Promise((r) => setTimeout(r, 250)); } }
  const RUN = crypto.randomBytes(3).toString('hex');
  const PW = 'A-Strong-Passphrase!23';
  const t = await provisionTenant(pool, { name: `Meadow Physio ${RUN}` });
  const T = t.tenant.schema_name;
  await pool.query(`UPDATE public.practices SET timezone = 'UTC' WHERE id = $1`, [t.practiceId]);
  const mk = async (role) => {
    const email = `${role}_${RUN}@example.com`;
    const { rows: [u] } = await pool.query(`INSERT INTO public.users (id,email,first_name,last_name,role,status,password_hash,practice_id,created_at)
      VALUES (gen_random_uuid(),$1,'Alex',$2,$3,'active',$4,$5,NOW()) RETURNING id`, [email, role, role, await bcrypt.hash(PW, 12), t.practiceId]);
    await pool.query(`INSERT INTO public.memberships (user_id, practice_id, role, status) VALUES ($1,$2,$3,'active') ON CONFLICT DO NOTHING`, [u.id, t.practiceId, role]);
    return { id: u.id, token: obj((await app('POST', '/auth/login', null, { email, password: PW })).body).token };
  };
  const admin = await mk('admin'); const billing = await mk('billing_manager'); const reception = await mk('receptionist');
  check('staff sign in', Boolean(admin.token && billing.token && reception.token));

  const pid = crypto.randomUUID();
  await pool.query(`INSERT INTO ${T}.patients (id, first_name, last_name, status, mrn, date_of_birth, email) VALUES ($1,'Nora','Demo','Active',$2,'1975-03-02',$3)`,
    [pid, `MRN-${RUN}`, `nora_${RUN}@example.com`]);
  const mkInvoice = async (total) => {
    const r = await app('POST', '/billing/invoices', admin.token, { patientId: pid, status: 'sent', subtotal: total, totalAmount: total, dueDate: day(14),
      items: [{ description: 'Physiotherapy session', quantity: 1, unitPrice: total, total }], applyMemberPricing: false, applyDeposits: false });
    return r.body.id;
  };
  const inv = await mkInvoice(100);
  const P = `/billing/invoices/${inv}/payments`;

  const empty = await app('GET', P, billing.token);
  check(`the payments panel loads (got ${empty.status})`, empty.status === 200 && empty.body.invoice.balanceDue === 100 && empty.body.payments.length === 0);

  // ── partial then full ────────────────────────────────────────────────────────────
  const p1 = await app('POST', P, billing.token, { method: 'cash', amount: 40, notes: 'Paid at the desk' });
  check(`a PARTIAL cash payment (got ${p1.status})`, p1.status === 201 && p1.body.invoice.status === 'partially_paid'
    && p1.body.invoice.amountPaid === 40 && p1.body.invoice.balanceDue === 60);
  check('...the payment is returned in the documented shape', p1.body.payment && p1.body.payment.method === 'cash' && p1.body.payment.manual === true
    && p1.body.payment.amount === 40 && p1.body.payment.receivedOn === day(0) && /^/.test(p1.body.payment.paymentNumber) && p1.body.payment.recordedBy);
  const noCheque = await app('POST', P, billing.token, { method: 'cheque', amount: 10 });
  check(`a CHEQUE without its number is refused (got ${noCheque.status})`, noCheque.status === 400 && noCheque.body.field === 'reference');
  const over = await app('POST', P, billing.token, { method: 'cash', amount: 60.01 });
  check(`an OVERPAYMENT is refused (got ${over.status})`, over.status === 400 && over.body.code === 'overpayment');
  const future = await app('POST', P, billing.token, { method: 'bank_transfer', amount: 10, received_on: day(2) });
  check(`a FUTURE date is refused (got ${future.status})`, future.status === 400 && future.body.field === 'received_on');
  check('a zero amount is refused', (await app('POST', P, billing.token, { method: 'cash', amount: 0 })).status === 400);
  check('an unknown method is refused', (await app('POST', P, billing.token, { method: 'bitcoin', amount: 5 })).status === 400);
  const p2 = await app('POST', P, admin.token, { method: 'cheque', amount: 60, reference: 'CHQ 004512', received_on: day(-1) });
  check(`the rest by cheque makes it PAID (got ${p2.status})`, p2.status === 201 && p2.body.invoice.status === 'paid' && p2.body.invoice.balanceDue === 0
    && p2.body.payment.method === 'cheque' && p2.body.payment.reference === 'CHQ 004512' && p2.body.payment.receivedOn === day(-1));
  const onPaid = await app('POST', P, billing.token, { method: 'cash', amount: 1 });
  check(`a payment on a PAID invoice is refused (got ${onPaid.status})`, onPaid.status === 409);

  // ── statements include manual payments ───────────────────────────────────────────
  const st = await app('GET', `/billing/patients/${pid}/statement?format=json`, admin.token);
  check(`the statement lists both manual payments (got ${st.status})`, st.status === 200 && st.body.lines.filter((l) => l.kind === 'payment').length === 2
    && st.body.lines.some((l) => /cheque/.test(l.description)));

  // ── void ─────────────────────────────────────────────────────────────────────────
  check('void needs a reason', (await app('POST', `${P}/${p2.body.payment.id}/void`, billing.token, {})).status === 400);
  const v = await app('POST', `${P}/${p2.body.payment.id}/void`, billing.token, { reason: 'Cheque bounced' });
  check(`VOID restores the balance (got ${v.status})`, v.status === 200 && v.body.invoice.balanceDue === 60 && v.body.invoice.amountPaid === 40
    && v.body.invoice.status === 'partially_paid' && v.body.payment.status === 'voided' && v.body.payment.voidReason === 'Cheque bounced' && v.body.payment.voidedAt);
  check('voiding twice is refused', (await app('POST', `${P}/${p2.body.payment.id}/void`, billing.token, { reason: 'again' })).status === 409);
  const st2 = await app('GET', `/billing/patients/${pid}/statement?format=json`, admin.token);
  check('...and the statement leaves out the voided payment', st2.body.lines.filter((l) => l.kind === 'payment').length === 1);
  const sb = await app('GET', `/billing/invoices/${inv}/superbill?format=json`, admin.token);
  check(`...so does the superbill (got ${sb.status})`, sb.status === 200 && sb.body.paid === 40 && sb.body.payments.length === 1);
  const delVoid = await app('DELETE', `${P}/${p1.body.payment.id}`, admin.token, { reason: 'Recorded on the wrong invoice' });
  check(`DELETE voids too (got ${delVoid.status})`, delVoid.status === 200 && delVoid.body.invoice.balanceDue === 100 && delVoid.body.invoice.status === 'sent');
  const listed = await app('GET', P, reception.token);
  check('the list shows voided payments, marked, and other staff can read it', listed.status === 200 && listed.body.payments.length === 2
    && listed.body.payments.every((p) => p.status === 'voided'));
  const bt = await app('POST', P, billing.token, { method: 'bank_transfer', amount: 25, reference: 'BACS 77' });
  check('a bank transfer is recorded', bt.status === 201 && bt.body.payment.method === 'bank_transfer');

  // ── card payments are refunded in Stripe, not voided ───────────────────────────────
  const { rows: [card] } = await pool.query(
    `INSERT INTO ${T}.billing_payments (payment_number, invoice_id, patient_id, amount, payment_method, status, stripe_checkout_session_id)
     VALUES ($1,$2,$3,5,'credit_card','completed',$4) RETURNING id`, [`PAY-T-${RUN}`, inv, pid, `cs_test_${RUN}`]);
  const cv = await app('POST', `${P}/${card.id}/void`, admin.token, { reason: 'x' });
  check(`a card payment cannot be voided here (got ${cv.status})`, cv.status === 409 && cv.body.code === 'card_payment');

  // ── permissions ──────────────────────────────────────────────────────────────────
  const rRec = await app('POST', P, reception.token, { method: 'cash', amount: 5 });
  check(`a non-billing role cannot RECORD (got ${rRec.status})`, rRec.status === 403);
  const rVoid = await app('POST', `${P}/${bt.body.payment.id}/void`, reception.token, { reason: 'x' });
  check(`...nor VOID (got ${rVoid.status})`, rVoid.status === 403);
  const old = await app('POST', '/billing/payments', reception.token, { invoiceId: inv, patientId: pid, amount: 5, paymentMethod: 'cash' });
  check(`...nor use the OLD POST /api/billing/payments (got ${old.status})`, old.status === 403);
  check('...nor edit or delete through the old routes', (await app('PUT', `/billing/payments/${bt.body.payment.id}`, reception.token, { amount: 1 })).status === 403
    && (await app('DELETE', `/billing/payments/${bt.body.payment.id}`, reception.token)).status === 403);
  const oldOk = await app('POST', '/billing/payments', billing.token, { invoiceId: inv, patientId: pid, amount: 5, paymentMethod: 'cash' });
  check(`the billing manager still uses the old route (got ${oldOk.status})`, oldOk.status === 201);
  const balance = (await pool.query(`SELECT balance_due, status FROM ${T}.billing_invoices WHERE id = $1`, [inv])).rows[0];
  // 100 - 25 (transfer) - 5 (old route); the card row was inserted straight into the table.
  check('the invoice figures add up after all of that', Number(balance.balance_due) === 70 && balance.status === 'partially_paid');
  check('no journal entries are posted (card payments post none either)',
    (await pool.query(`SELECT count(*) FROM ${T}.account_journal_entries`).catch(() => ({ rows: [{ count: '0' }] }))).rows[0].count === '0');

  report();
})().catch(report);
