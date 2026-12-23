// Psychiatry questionnaires, therapy / TCM / homeopathy forms, member pricing, deposits,
// no-show and late-cancellation fees, and gift vouchers (migration 116).
const path = require('path');
const crypto = require('crypto');

const BACKEND = path.join(__dirname, '..', '..');
process.env.PORT = process.env.TEST_PORT || '4894';
process.env.NODE_ENV = 'development';
process.env.AC_JWT_S = process.env.AC_JWT_S || crypto.randomBytes(48).toString('base64');
process.env.AC_TK_S = process.env.AC_TK_S || process.env.AC_JWT_S;
process.env.AC_PW_BREACH_CHECK = 'false';
process.env.FRONTEND_URL = 'https://app.example.test';
process.env.AC_MSG_KEY = process.env.AC_MSG_KEY || crypto.randomBytes(32).toString('base64');
const BASE = `http://127.0.0.1:${process.env.PORT}`;

const pool = require(path.join(BACKEND, 'db.js'));
const bcrypt = require(path.join(BACKEND, '..', 'node_modules', 'bcryptjs'));
const { provisionTenant } = require(path.join(BACKEND, 'services/tenantProvisioning.js'));
require(path.join(BACKEND, 'server.js'));

const results = [];
const check = (n, c) => results.push([n, !!c]);
const call = async (method, url, token, body) => {
  const r = await fetch(BASE + url, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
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
const hoursFromNow = (h) => new Date(Date.now() + h * 3600e3).toISOString();

(async () => {
  for (let i = 0; i < 40; i++) { try { await fetch(BASE + '/health'); break; } catch { await new Promise((r) => setTimeout(r, 250)); } }
  const RUN = crypto.randomBytes(3).toString('hex');
  const PW = 'A-Strong-Passphrase!23';
  const mk = async (label) => {
    const t = await provisionTenant(pool, { name: `${label} ${RUN}` });
    const u = {};
    for (const role of ['admin', 'doctor', 'receptionist']) {
      const email = `bx_${role}_${label.toLowerCase()}_${RUN}@example.com`;
      const { rows: [r] } = await pool.query(`INSERT INTO public.users (id,email,first_name,last_name,role,status,password_hash,practice_id,created_at)
        VALUES (gen_random_uuid(),$1,'Sam',$2,$3,'active',$4,$5,NOW()) RETURNING id`, [email, label, role, await bcrypt.hash(PW, 10), t.practiceId]);
      if (role === 'doctor') await pool.query('INSERT INTO public.providers (id, first_name, last_name, email, created_at, updated_at) VALUES ($1,$2,$3,$4,now(),now())', [r.id, 'Sam', label, email]);
      u[role] = { id: r.id, token: (await call('POST', '/api/auth/login', null, { email, password: PW })).body.token };
    }
    return { ...t, schema: t.tenant.schema_name, ...u };
  };
  const patient = async (P, name) => {
    const id = crypto.randomUUID();
    await pool.query(`INSERT INTO ${P.schema}.patients (id, first_name, last_name, mrn, date_of_birth, email) VALUES ($1,$2,'Test',$3,'1985-01-01',$4)`,
      [id, name, `MRN-${name}-${RUN}`, `${name.toLowerCase()}.${RUN}@example.com`]);
    return id;
  };

  // ── 1. Packs: questionnaires for psychiatry; therapy, TCM and homeopathy forms ───────────────
  const Ps = await mk('Psych');
  const ap = await call('POST', '/api/practice-setup/apply', Ps.admin.token, { specialtyCodes: ['psychiatry'], mode: 'seed', acknowledgeUnreviewed: true });
  check(`a psychiatry-only practice is set up (got ${ap.status})`, ap.status === 200);
  const slugs = (await pool.query(`SELECT slug FROM ${Ps.schema}.form_templates`)).rows.map((r) => r.slug);
  check('...and has PHQ-9, GAD-7 and the DAP / BIRP / therapy SOAP notes', ['phq9-depression-screening', 'gad7-anxiety-screening', 'dap-progress-note', 'birp-progress-note', 'therapy-soap-note'].every((s) => slugs.includes(s)));
  const PP = await patient(Ps, 'Noah');
  const opts = ['0 – Not at all', '1 – Several days', '2 – More than half the days', '3 – Nearly every day'];
  const phq = await call('POST', '/api/form-management/submissions', Ps.doctor.token, { template_slug: 'phq9-depression-screening', patient_id: PP, status: 'submitted',
    form_data: { patient_name: 'Noah Test', visit_date: new Date().toISOString().slice(0, 10), ...Object.fromEntries([2, 2, 1, 1, 1, 1, 0, 0, 0].map((v, i) => [`phq${i + 1}`, opts[v]])) } });
  const scored = (await pool.query(`SELECT total FROM ${Ps.schema}.outcome_scores WHERE submission_id = $1`, [phq.body && phq.body.id])).rows[0];
  check(`...where a PHQ-9 is submitted and scored (got ${phq.status}, total ${scored && scored.total})`, phq.status === 201 && scored && Number(scored.total) === 8);
  const Ci = await mk('Integ');
  await call('POST', '/api/practice-setup/apply', Ci.admin.token, { specialtyCodes: ['complementary_medicine'], mode: 'seed', acknowledgeUnreviewed: true });
  const cslugs = (await pool.query(`SELECT slug FROM ${Ci.schema}.form_templates`)).rows.map((r) => r.slug);
  check('a complementary-medicine practice gets TCM intake / follow-up and homeopathic case-taking / follow-up', ['tcm-intake', 'tcm-follow-up', 'homeopathic-case-taking', 'homeopathic-follow-up'].every((s) => cslugs.includes(s)));

  // ── 2. Member pricing ───────────────────────────────────────────────────────────────────────
  const A = await mk('Bill');
  const member = await patient(A, 'Mia');
  const other = await patient(A, 'Oli');
  const plan = await call('POST', '/api/memberships/plans', A.admin.token, { name: 'Wellness', price: 50, billing_interval: 'month', included_sessions: 1, discount_percent: 10 });
  await call('POST', `/api/memberships/patients/${member}`, A.receptionist.token, { plan_id: plan.body.id, billing_method: 'invoice', start_date: new Date().toISOString().slice(0, 10) });
  const line = (price) => [{ description: 'Consultation', quantity: 1, unitPrice: price, discountPercent: 0, total: price }];
  const inv1 = await call('POST', '/api/billing/invoices', A.admin.token, { patientId: member, status: 'sent', subtotal: 100, totalAmount: 100, items: line(100) });
  check(`a member's invoice gets the 10% member discount automatically (got ${inv1.status}, total ${inv1.body && inv1.body.totalAmount})`, inv1.status === 201 && Number(inv1.body.totalAmount) === 90
    && Number(inv1.body.discountAmount) === 10 && /Member discount 10%/.test(inv1.body.notes || ''));
  const inv2 = await call('POST', '/api/billing/invoices', A.admin.token, { patientId: member, status: 'sent', subtotal: 100, totalAmount: 100, items: line(100), applyMemberPricing: false });
  check('...unless member pricing is switched off for that invoice', Number(inv2.body.totalAmount) === 100);
  const inv3 = await call('POST', '/api/billing/invoices', A.admin.token, { patientId: other, status: 'sent', subtotal: 100, totalAmount: 100, items: line(100) });
  check('a non-member pays the full price', Number(inv3.body.totalAmount) === 100 && !(inv3.body.adjustments || []).length);
  await pool.query(`INSERT INTO ${A.schema}.appointment_types (name, duration_minutes) VALUES ('Consultation', 30), ('Massage', 60) ON CONFLICT DO NOTHING`);
  const visit = await call('POST', '/api/appointments', A.receptionist.token, { patient_id: member, provider_id: A.doctor.id, appointment_type: 'Massage', start_time: hoursFromNow(-2), end_time: hoursFromNow(-1), duration_minutes: 60 });
  await call('PATCH', `/api/appointments/${visit.body.id}/status`, A.doctor.token, { status: 'completed' });
  const inv4 = await call('POST', '/api/billing/invoices', A.admin.token, { patientId: member, status: 'sent', subtotal: 120, totalAmount: 120, appointmentId: visit.body.id,
    items: [{ description: 'Massage', quantity: 1, unitPrice: 80, total: 80 }, { description: 'Oil', quantity: 1, unitPrice: 40, total: 40 }] });
  const items4 = (await pool.query(`SELECT description, total FROM ${A.schema}.billing_invoice_items WHERE invoice_id = $1 ORDER BY sort_order`, [inv4.body.id])).rows;
  check(`a visit counted against the membership's included session is free, other lines get the discount (got total ${inv4.body.totalAmount})`,
    Number(inv4.body.totalAmount) === 36 && Number(items4[0].total) === 0 && /included in Wellness/.test(items4[0].description) && Number(items4[1].total) === 36);

  // ── 3. Deposits ─────────────────────────────────────────────────────────────────────────────
  const types = (await call('GET', '/api/appointment-fees/types', A.admin.token)).body;
  const consult = types.find((t) => t.name === 'Consultation');
  check('the receptionist cannot change deposits and fees', (await call('PUT', `/api/appointment-fees/types/${consult.id}`, A.receptionist.token, { deposit_amount: 30 })).status === 403);
  check('negative fees are refused', (await call('PUT', `/api/appointment-fees/types/${consult.id}`, A.admin.token, { no_show_fee: -5 })).status === 400);
  const set = await call('PUT', `/api/appointment-fees/types/${consult.id}`, A.admin.token, { deposit_amount: 30, deposit_scope: 'all', no_show_fee: 40, late_cancel_fee: 25, late_cancel_hours: 24 });
  check(`the admin sets a €30 deposit (all bookings), €40 no-show and €25 late-cancellation fee (got ${set.status})`, set.status === 200 && Number(set.body.deposit_amount) === 30);
  const book = (h, pid = other) => call('POST', '/api/appointments', A.receptionist.token, { patient_id: pid, provider_id: A.doctor.id, appointment_type: 'Consultation', start_time: hoursFromNow(h), end_time: hoursFromNow(h + 0.5), duration_minutes: 30 });
  const b1 = await book(48);
  check(`booking it raises a deposit invoice (got ${b1.status}, ${JSON.stringify(b1.body.deposit || null).slice(0, 80)})`, b1.status === 201 && b1.body.deposit && b1.body.deposit.amount === 30);
  const depInv = b1.body.deposit.invoiceId;
  check('...due as an invoice of €30', Number((await pool.query(`SELECT total_amount FROM ${A.schema}.billing_invoices WHERE id = $1`, [depInv])).rows[0].total_amount) === 30);
  // Paid at the desk.
  await pool.query(`UPDATE ${A.schema}.billing_invoices SET amount_paid = 30, balance_due = 0, status = 'paid' WHERE id = $1`, [depInv]);
  const st1 = (await call('GET', `/api/appointment-fees/appointments/${b1.body.id}`, A.receptionist.token)).body;
  check('once its invoice is paid the deposit shows as paid', st1.deposit_status === 'paid');
  await pool.query(`UPDATE ${A.schema}.appointments SET start_time = now() - interval '1 hour', end_time = now() - interval '30 minutes' WHERE id = $1`, [b1.body.id]);
  await call('PATCH', `/api/appointments/${b1.body.id}/status`, A.doctor.token, { status: 'completed' });
  const vinv = await call('POST', '/api/billing/invoices', A.admin.token, { patientId: other, status: 'sent', subtotal: 100, totalAmount: 100, items: line(100) });
  const vitems = (await pool.query(`SELECT description, total FROM ${A.schema}.billing_invoice_items WHERE invoice_id = $1 ORDER BY sort_order`, [vinv.body.id])).rows;
  check(`the visit invoice takes the paid deposit off (got total ${vinv.body.totalAmount})`, Number(vinv.body.totalAmount) === 70 && vitems.some((i) => /Less deposit paid/.test(i.description) && Number(i.total) === -30));
  check('...and the deposit is marked applied, so it is not used twice', (await call('GET', `/api/appointment-fees/appointments/${b1.body.id}`, A.admin.token)).body.deposit_status === 'applied'
    && Number((await call('POST', '/api/billing/invoices', A.admin.token, { patientId: other, status: 'sent', subtotal: 50, totalAmount: 50, items: line(50) })).body.totalAmount) === 50);

  // ── 4. No-show and late-cancellation fees ──────────────────────────────────────────────────
  const b2 = await book(48);
  await pool.query(`UPDATE ${A.schema}.billing_invoices SET amount_paid = 30, balance_due = 0, status = 'paid' WHERE id = $1`, [b2.body.deposit.invoiceId]);
  const early = await call('PATCH', `/api/appointments/${b2.body.id}/status`, A.receptionist.token, { status: 'no_show' });
  check('a no-show cannot be recorded before the appointment time', early.status === 409 && early.body.code === 'not_started');
  const bogus = await call('PATCH', `/api/appointments/${b2.body.id}/status`, A.receptionist.token, { status: 'vanished' });
  check('an unknown status is refused', bogus.status === 400);
  await pool.query(`UPDATE ${A.schema}.appointments SET start_time = now() - interval '2 hours', end_time = now() - interval '90 minutes' WHERE id = $1`, [b2.body.id]);
  const ns = await call('PATCH', `/api/appointments/${b2.body.id}/status`, A.receptionist.token, { status: 'No-Show' });
  check(`a no-show keeps the €30 deposit and invoices the other €10 of the €40 fee (got ${JSON.stringify(ns.body.fee || null).slice(0, 100)})`,
    ns.status === 200 && ns.body.fee && ns.body.fee.depositKept === 30 && ns.body.fee.fee === 40
    && Number((await pool.query(`SELECT total_amount FROM ${A.schema}.billing_invoices WHERE id = $1`, [ns.body.fee.invoiceId])).rows[0].total_amount) === 10);
  const nsState = (await call('GET', `/api/appointment-fees/appointments/${b2.body.id}`, A.receptionist.token)).body;
  check('...the deposit is marked forfeited', nsState.deposit_status === 'forfeited' && nsState.fee_kind === 'no_show');
  const w = await call('POST', `/api/appointment-fees/appointments/${b2.body.id}/waive`, A.receptionist.token);
  check('the fee can be waived: its invoice is cancelled and the deposit is owed back', w.status === 200 && w.body.deposit_status === 'refund_due'
    && (await pool.query(`SELECT status FROM ${A.schema}.billing_invoices WHERE id = $1`, [ns.body.fee.invoiceId])).rows[0].status === 'cancelled');
  const b3 = await book(3);
  const lc = await call('PATCH', `/api/appointments/${b3.body.id}/status`, A.receptionist.token, { status: 'cancelled' });
  check(`a cancellation 3 hours before raises the €25 late-cancellation fee (got ${JSON.stringify(lc.body.fee || null).slice(0, 80)})`, lc.body.fee && lc.body.fee.kind === 'late_cancel' && lc.body.fee.fee === 25);
  const b4 = await book(72);
  await pool.query(`UPDATE ${A.schema}.billing_invoices SET amount_paid = 30, balance_due = 0, status = 'paid' WHERE id = $1`, [b4.body.deposit.invoiceId]);
  const ok = await call('PATCH', `/api/appointments/${b4.body.id}/status`, A.receptionist.token, { status: 'cancelled' });
  check('a cancellation in good time raises no fee and marks the paid deposit for refund', ok.body.fee && ok.body.fee.depositRefundDue === 30 && !ok.body.fee.kind);

  // ── 5. Gift vouchers ────────────────────────────────────────────────────────────────────────
  const sold = await call('POST', '/api/gift-vouchers', A.receptionist.token, { amount: 50, purchaser_name: 'Jo Giver', purchaser_email: 'jo@example.com', recipient_name: 'Mia', paid_at_desk: 'cash' });
  check(`a €50 voucher is sold and paid at the desk (got ${sold.status} ${sold.body.voucher && sold.body.voucher.status})`, sold.status === 201 && sold.body.voucher.status === 'active'
    && /^GV-[A-Z2-9]{4}-[A-Z2-9]{4}$/.test(sold.body.voucher.code) && Number(sold.body.voucher.balance) === 50);
  const code = sold.body.voucher.code;
  check('its sale invoice is paid', (await pool.query(`SELECT status FROM ${A.schema}.billing_invoices WHERE id = $1`, [sold.body.invoiceId])).rows[0].status === 'paid');
  check('codes are found however they are typed', (await call('GET', `/api/gift-vouchers/code/${code.toLowerCase().replace(/-/g, ' ')}`, A.receptionist.token)).body.code === code);
  check('an unknown code is not found', (await call('GET', '/api/gift-vouchers/code/GV-AAAA-BBBB', A.receptionist.token)).status === 404);
  check('a voucher cannot pay for itself', (await call('POST', '/api/gift-vouchers/redeem', A.receptionist.token, { code, invoice_id: sold.body.invoiceId })).status === 409);
  const bill = await call('POST', '/api/billing/invoices', A.admin.token, { patientId: other, status: 'sent', subtotal: 70, totalAmount: 70, items: line(70), applyDeposits: false });
  const red = await call('POST', '/api/gift-vouchers/redeem', A.receptionist.token, { code, invoice_id: bill.body.id });
  const billAfter = (await pool.query(`SELECT status, amount_paid, balance_due FROM ${A.schema}.billing_invoices WHERE id = $1`, [bill.body.id])).rows[0];
  check(`redeeming pays €50 of a €70 invoice (got ${red.status} ${red.body.amount})`, red.status === 200 && red.body.amount === 50 && billAfter.status === 'partially_paid'
    && Number(billAfter.balance_due) === 20 && red.body.voucher.status === 'redeemed');
  check('...recorded as a gift_voucher payment', (await pool.query(`SELECT count(*)::int n FROM ${A.schema}.billing_payments WHERE invoice_id = $1 AND payment_method = 'gift_voucher' AND amount = 50`, [bill.body.id])).rows[0].n === 1);
  check('a used-up voucher cannot be used again', (await call('POST', '/api/gift-vouchers/redeem', A.receptionist.token, { code, invoice_id: bill.body.id })).status === 409);
  const rev = await call('POST', `/api/gift-vouchers/redemptions/${red.body.redemption.id}/reverse`, A.receptionist.token);
  check('reversing a redemption puts the value back and reopens the invoice', rev.status === 200 && Number(rev.body.balance) === 50 && rev.body.status === 'active'
    && Number((await pool.query(`SELECT balance_due FROM ${A.schema}.billing_invoices WHERE id = $1`, [bill.body.id])).rows[0].balance_due) === 70);
  const part = await call('POST', '/api/gift-vouchers/redeem', A.receptionist.token, { code, invoice_id: bill.body.id, amount: 15 });
  check('part of a voucher can be used', part.body.amount === 15 && Number(part.body.voucher.balance) === 35 && part.body.voucher.status === 'active');
  const unpaid = await call('POST', '/api/gift-vouchers', A.receptionist.token, { amount: 25, purchaser_patient_id: member });
  check('a voucher sold on an invoice waits for payment', unpaid.status === 201 && unpaid.body.voucher.status === 'pending_payment'
    && (await call('POST', '/api/gift-vouchers/redeem', A.receptionist.token, { code: unpaid.body.voucher.code, invoice_id: bill.body.id })).status === 409);
  await pool.query(`UPDATE ${A.schema}.billing_invoices SET amount_paid = 25, balance_due = 0, status = 'paid' WHERE id = $1`, [unpaid.body.invoiceId]);
  check('...and becomes usable once its invoice is paid', (await call('GET', `/api/gift-vouchers/code/${unpaid.body.voucher.code}`, A.receptionist.token)).body.status === 'active');
  const third = await call('POST', '/api/gift-vouchers', A.receptionist.token, { amount: 10, purchaser_name: 'X' });
  const v = await call('POST', `/api/gift-vouchers/${third.body.voucher.id}/void`, A.receptionist.token, { reason: 'Mistake' });
  check('an unused voucher can be voided (its unpaid sale invoice is cancelled)', v.body.status === 'void'
    && (await pool.query(`SELECT status FROM ${A.schema}.billing_invoices WHERE id = $1`, [third.body.invoiceId])).rows[0].status === 'cancelled');
  check('a used voucher cannot be voided', (await call('POST', `/api/gift-vouchers/${sold.body.voucher.id}/void`, A.receptionist.token, {})).status === 409);
  const B = await mk('Other');
  check('another practice cannot see or use the voucher', (await call('GET', `/api/gift-vouchers/code/${code}`, B.receptionist.token)).status === 404);
  report();
})().catch(report);
