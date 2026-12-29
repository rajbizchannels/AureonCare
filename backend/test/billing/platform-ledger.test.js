// AureonCare's own books (services/platformLedger.js, routes/platformLedger.js, migration 157).
//
// Runs on a private currency (CHF) and its own plan, so the figures are exact whatever else
// is in the test database.
const path = require('path');
const crypto = require('crypto');

const BACKEND = path.join(__dirname, '..', '..');
process.env.PORT = process.env.TEST_PORT || '4893';
process.env.NODE_ENV = 'development';
process.env.AC_PLAT_S = process.env.AC_PLAT_S || crypto.randomBytes(48).toString('base64');
process.env.AC_JWT_S = process.env.AC_JWT_S || crypto.randomBytes(48).toString('base64');
const BASE = `http://127.0.0.1:${process.env.PORT}`;

const pool = require(path.join(BACKEND, 'db.js'));
const bcrypt = require(path.join(BACKEND, '..', 'node_modules', 'bcryptjs'));
const { provisionTenant } = require(path.join(BACKEND, 'services/tenantProvisioning.js'));
const L = require(path.join(BACKEND, 'services/platformLedger.js'));
require(path.join(BACKEND, 'server.js'));

const results = [];
const check = (n, c) => results.push([n, !!c]);
const api = async (method, url, body, token) => {
  const r = await fetch(BASE + url, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await r.text();
  let parsed = null; try { parsed = JSON.parse(text); } catch { parsed = text; }
  return { status: r.status, body: parsed };
};
const ymd = (d) => d.toISOString().slice(0, 10);
const today = ymd(new Date());
const monthStart = `${today.slice(0, 7)}-01`;
const lastMonth = (() => { const d = new Date(`${monthStart}T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() - 1); return ymd(d).slice(0, 7); })();
const C = 'chf';

(async () => {
  for (let i = 0; i < 40; i++) {
    try { await fetch(BASE + '/health'); break; } catch { await new Promise((r) => setTimeout(r, 250)); }
  }
  const RUN = crypto.randomBytes(4).toString('hex');
  const hash = await bcrypt.hash('A-Strong-Passphrase!23', 12);
  const mkOp = async (role) => {
    const email = `lop_${role}_${RUN}@example.com`;
    await pool.query(`INSERT INTO control.operators (email, password_hash, name, role, status) VALUES ($1,$2,'Op',$3,'active')`, [email, hash, role]);
    const l = await api('POST', '/api/platform/login', { email, password: 'A-Strong-Passphrase!23' });
    return l.body && l.body.token;
  };
  const owner = await mkOp('owner');
  const billingOp = await mkOp('billing');
  const readonly = await mkOp('readonly');
  check('operators signed in', owner && billingOp && readonly);

  // A CHF plan of our own: 100.00 a month, 20.00 per extra provider.
  const { rows: [plan] } = await pool.query(
    `INSERT INTO public.subscription_plans (name, display_name, price, billing_cycle, currency, is_active, tier, max_providers)
     VALUES ($1,'Ledger Test',100,'monthly','chf',false,$2,-1) RETURNING id`, [`ledger_test_${RUN}`, `ledgertest_${RUN}`]);
  await pool.query(`UPDATE public.subscription_plans SET extra_provider_price = 20 WHERE id = $1`, [plan.id]).catch(() => {});

  const manual = await provisionTenant(pool, { name: `Ledger Manual ${RUN}`, planId: plan.id });
  const striped = await provisionTenant(pool, { name: `Ledger Stripe ${RUN}`, planId: plan.id });
  const trial = await provisionTenant(pool, { name: `Ledger Trial ${RUN}`, planId: plan.id });
  const trialLong = await provisionTenant(pool, { name: `Ledger TrialLong ${RUN}`, planId: plan.id });
  const T = { manual: manual.tenant.id, striped: striped.tenant.id, trial: trial.tenant.id, trialLong: trialLong.tenant.id };
  await pool.query(`UPDATE control.subscriptions SET status='active', trial_end=NULL, stripe_subscription_id=NULL, seats=2, created_at = now() - interval '90 days' WHERE tenant_id=$1`, [T.manual]);
  await pool.query(`UPDATE control.subscriptions SET status='active', stripe_subscription_id='sub_${RUN}' WHERE tenant_id=$1`, [T.striped]);
  // Trial ends on the 11th of this month (or later this month): billed for the rest of it.
  const monthEnd = (() => { const d = new Date(`${monthStart}T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() + 1); d.setUTCDate(0); return ymd(d); })();
  const trialEnd = `${today.slice(0, 7)}-11`;
  await pool.query(`UPDATE control.subscriptions SET status='trialing', trial_end=$2, stripe_subscription_id=NULL, seats=0 WHERE tenant_id=$1`, [T.trial, `${trialEnd}T00:00:00Z`]);
  await pool.query(`UPDATE control.subscriptions SET status='trialing', trial_end=now() + interval '60 days', stripe_subscription_id=NULL WHERE tenant_id=$1`, [T.trialLong]);

  // ── settings ──
  const ro = await api('PUT', '/api/platform/ledger/settings', { default_tax_rate: 20 }, readonly);
  check('a read-only operator cannot change ledger settings', ro.status === 403);
  const st = await api('PUT', '/api/platform/ledger/settings', { company_name: 'AureonCare Test Ltd', default_tax_rate: 20, payment_terms_days: 14,
    bank_details: 'IBAN CH00 0000 0000', invoice_prefix: 'ACT' }, billingOp);
  check('billing can set company details, tax and terms', st.status === 200 && Number(st.body.default_tax_rate) === 20 && st.body.invoice_prefix === 'ACT');
  check('bad prefixes are refused', (await api('PUT', '/api/platform/ledger/settings', { invoice_prefix: 'a b' }, billingOp)).status === 400);

  // ── subscription invoicing ──
  const ids = [T.manual, T.striped, T.trial, T.trialLong];
  const dry = await api('POST', '/api/platform/ledger/invoices/run', { dryRun: true, tenantIds: ids }, billingOp);
  const byT = (r, id) => (r.body.results || []).find((x) => x.tenantId === id) || {};
  check('dry run drafts the manual practice: plan + 2 extra providers = 140.00',
    dry.status === 200 && byT(dry, T.manual).draft && byT(dry, T.manual).draft.subtotalMinor === 14000);
  check('dry run skips the Stripe-billed practice', /Stripe/.test(byT(dry, T.striped).skipped || ''));
  check('dry run skips a trial that runs past the month', /trial/i.test(byT(dry, T.trialLong).skipped || ''));
  const totalDays = Number(monthEnd.slice(8)); const billedDays = totalDays - 10;
  const trialDraft = byT(dry, T.trial).draft;
  check(`a trial ending on the 11th is billed for ${billedDays} of ${totalDays} days`,
    trialDraft && trialDraft.subtotalMinor === Math.round(10000 * billedDays / totalDays));
  check('a dry run issues nothing', (await pool.query('SELECT 1 FROM control.platform_invoices WHERE tenant_id = ANY($1)', [ids])).rows.length === 0);

  // A practice set "never invoice" is left out (AureonCare's own practice, say).
  const extra = await provisionTenant(pool, { name: `Ledger Internal ${RUN}`, planId: plan.id });
  await pool.query(`UPDATE control.subscriptions SET status='active', trial_end=NULL, stripe_subscription_id=NULL WHERE tenant_id=$1`, [extra.tenant.id]);
  const ex = await api('PUT', `/api/platform/ledger/practices/${extra.tenant.id}/billing`, { no_subscription_invoices: true }, billingOp);
  const exRun = await api('POST', '/api/platform/ledger/invoices/run', { dryRun: true, tenantIds: [extra.tenant.id] }, billingOp);
  check('a practice set never to be invoiced is skipped', ex.status === 200 && ex.body.no_subscription_invoices === true && /not to be invoiced/.test(byT(exRun, extra.tenant.id).skipped || ''));

  const nm = new Date(); nm.setUTCDate(1); nm.setUTCMonth(nm.getUTCMonth() + 1);
  const nextMonth = nm.toISOString().slice(0, 7);
  const nmDry = await api('POST', '/api/platform/ledger/invoices/run', { period: nextMonth, dryRun: true, tenantIds: ids }, billingOp);
  check('next month can be previewed', nmDry.status === 200 && nmDry.body.results.some((x) => x.draft && x.draft.periodStart === `${nextMonth}-01`));
  const nmIssue = await api('POST', '/api/platform/ledger/invoices/run', { period: nextMonth, dryRun: false, tenantIds: ids }, billingOp);
  check('but not issued before it begins', nmIssue.status === 400);
  const nm2 = new Date(nm); nm2.setUTCMonth(nm2.getUTCMonth() + 1);
  const farDry = await api('POST', '/api/platform/ledger/invoices/run', { period: nm2.toISOString().slice(0, 7), dryRun: true, tenantIds: ids }, billingOp);
  check('and the month after cannot be previewed', farDry.status === 400);
  const run = await api('POST', '/api/platform/ledger/invoices/run', { dryRun: false, tenantIds: ids }, billingOp);
  const inv1 = byT(run, T.manual);
  check('the run issues the manual practice its invoice', run.status === 200 && inv1.invoiceId && /^ACT-\d{4}-\d{4}$/.test(inv1.invoiceNumber));
  check('...with 20% tax: 168.00', inv1.totalMinor === 16800);
  const again = await api('POST', '/api/platform/ledger/invoices/run', { dryRun: false, tenantIds: ids }, billingOp);
  check('running it again does not invoice twice', /Already invoiced/.test(byT(again, T.manual).skipped || ''));

  const e1 = (await api('GET', `/api/platform/ledger/journal?source=invoice&tenantId=${T.manual}`, undefined, readonly)).body;
  const ent1 = (await api('GET', `/api/platform/ledger/journal/${e1[0].id}`, undefined, readonly)).body;
  const line = (e, acc) => e.lines.filter((l) => l.account_code === acc).reduce((a, l) => a + l.debit_minor - l.credit_minor, 0);
  check('the invoice posts Dr receivable 168.00', line(ent1, '1100') === 16800);
  check('...Cr plan revenue 100.00 and add-on revenue 40.00', line(ent1, '4000') === -10000 && line(ent1, '4010') === -4000);
  check('...Cr tax payable 28.00', line(ent1, '2100') === -2800);

  // ── payments and allocation ──
  const pay1 = await api('POST', '/api/platform/ledger/payments', { tenantId: T.manual, amount: 100, currency: C, method: 'bank_transfer', reference: 'TRX-1', invoiceId: inv1.invoiceId }, billingOp);
  check('a part payment is recorded', pay1.status === 201 && Number(pay1.body.amount_minor) === 10000);
  let i1 = (await api('GET', `/api/platform/ledger/invoices/${inv1.invoiceId}`, undefined, readonly)).body;
  check('...and the invoice is partially paid with 68.00 left', i1.status === 'partially_paid' && i1.balance_minor === 6800);
  check('a read-only operator cannot record payments', (await api('POST', '/api/platform/ledger/payments', { tenantId: T.manual, amount: 1, currency: C }, readonly)).status === 403);
  check('a payment dated in the future is refused', (await api('POST', '/api/platform/ledger/payments', { tenantId: T.manual, amount: 1, currency: C, receivedOn: '2999-01-01' }, billingOp)).status === 400);
  const pay2 = await api('POST', '/api/platform/ledger/payments', { tenantId: T.manual, amount: 100, currency: C, method: 'bank_transfer', reference: 'TRX-2' }, billingOp);
  i1 = (await api('GET', `/api/platform/ledger/invoices/${inv1.invoiceId}`, undefined, readonly)).body;
  check('an unallocated payment settles the oldest open invoice', i1.status === 'paid' && i1.balance_minor === 0);
  check('...and the 32.00 left over stays as credit on the payment', pay2.status === 201 && (await L.payment(pay2.body.id)).unapplied_minor === 3200);

  const man = await api('POST', '/api/platform/ledger/invoices', { tenantId: T.manual, currency: C, taxRate: 0,
    lines: [{ description: 'Data migration', quantity: 1, unitPrice: 50, account: '4090' }] }, billingOp);
  check('a one-off invoice can be issued', man.status === 201 && Number(man.body.total_minor) === 5000);
  check('...and the practice\'s credit is applied to it', man.body.status === 'partially_paid' && man.body.balance_minor === 1800);
  check('an invoice line must post to a revenue account',
    (await api('POST', '/api/platform/ledger/invoices', { tenantId: T.manual, currency: C, lines: [{ description: 'x', unitPrice: 5, account: '1000' }] }, billingOp)).status === 400);

  // ── credit notes ──
  const tooBig = await api('POST', '/api/platform/ledger/credit-notes', { invoiceId: man.body.id, amount: 60, taxRate: 0, reason: 'Too much credit' }, billingOp);
  check('a credit note cannot exceed the invoice', tooBig.status === 400);
  const cn = await api('POST', '/api/platform/ledger/credit-notes', { invoiceId: man.body.id, amount: 18, taxRate: 0, reason: 'Migration took less time' }, billingOp);
  const manAfter = (await api('GET', `/api/platform/ledger/invoices/${man.body.id}`, undefined, readonly)).body;
  check('a credit note settles what is left', cn.status === 201 && /^CN-/.test(cn.body.credit_note_number) && manAfter.status === 'paid');

  // ── void and write off ──
  check('an invoice with money applied cannot be voided', (await api('POST', `/api/platform/ledger/invoices/${man.body.id}/void`, { reason: 'Mistake here' }, billingOp)).status === 409);
  const v = await api('POST', '/api/platform/ledger/invoices', { tenantId: T.trialLong, currency: C, taxRate: 0, lines: [{ description: 'Setup', unitPrice: 30 }] }, billingOp);
  const vd = await api('POST', `/api/platform/ledger/invoices/${v.body.id}/void`, { reason: 'Issued in error' }, billingOp);
  check('an untouched invoice can be voided', vd.status === 200 && vd.body.status === 'void');
  const vEntries = await pool.query(`SELECT source FROM control.gl_journal_entries WHERE tenant_id = $1 ORDER BY entry_number`, [T.trialLong]);
  check('...by a reversing entry, not by deleting the original', vEntries.rows.map((r) => r.source).join(',') === 'invoice,invoice_void');
  const wo = await api('POST', '/api/platform/ledger/invoices', { tenantId: T.trialLong, currency: C, taxRate: 0, lines: [{ description: 'Training', unitPrice: 75 }] }, billingOp);
  const woDone = await api('POST', `/api/platform/ledger/invoices/${wo.body.id}/write-off`, { reason: 'Practice closed down' }, billingOp);
  check('an unpaid invoice can be written off', woDone.status === 200 && woDone.body.status === 'written_off' && Number(woDone.body.written_off_minor) === 7500);

  // Void a payment: its invoice opens up again.
  const trialInv = byT(run, T.trial);
  const tp = await api('POST', '/api/platform/ledger/payments', { tenantId: T.trial, amount: trialInv.totalMinor / 100, currency: C, invoiceId: trialInv.invoiceId }, billingOp);
  check('the trial practice pays its part-month invoice', (await L.invoice(trialInv.invoiceId)).status === 'paid');
  const tpv = await api('POST', `/api/platform/ledger/payments/${tp.body.id}/void`, { reason: 'Bounced transfer' }, billingOp);
  check('voiding the payment reopens the invoice', tpv.status === 200 && (await L.invoice(trialInv.invoiceId)).status === 'open');

  // ── manual journals ──
  const unbal = await api('POST', '/api/platform/ledger/journal', { date: today, currency: C, memo: 'Hosting bill',
    lines: [{ account: '6000', debit: 40 }, { account: '1000', credit: 39 }] }, billingOp);
  check('an unbalanced journal is refused', unbal.status === 400 && /balance/.test(unbal.body.error));
  const mj = await api('POST', '/api/platform/ledger/journal', { date: today, currency: C, memo: 'Hosting bill for the month',
    lines: [{ account: '6000', debit: 40 }, { account: '1000', credit: 40 }] }, billingOp);
  check('a balanced manual journal is posted', mj.status === 201 && mj.body.lines.length === 2);
  const rv = await api('POST', `/api/platform/ledger/journal/${mj.body.id}/reverse`, { reason: 'Wrong month' }, billingOp);
  check('it can be reversed', rv.status === 201 && rv.body.reverses_entry_id === mj.body.id);
  check('...only once', (await api('POST', `/api/platform/ledger/journal/${mj.body.id}/reverse`, { reason: 'Again please' }, billingOp)).status === 409);
  check('an invoice\'s entry cannot be reversed by hand', (await api('POST', `/api/platform/ledger/journal/${ent1.id}/reverse`, { reason: 'Not like this' }, billingOp)).status === 409);
  await api('POST', '/api/platform/ledger/journal', { date: today, currency: C, memo: 'Hosting bill for the month',
    lines: [{ account: '6000', debit: 40 }, { account: '1000', credit: 40 }] }, billingOp);
  let appendOnly = false;
  try { await pool.query(`UPDATE control.gl_journal_lines SET debit_minor = 1 WHERE entry_id = $1`, [mj.body.id]); } catch (e) { appendOnly = /append-only/.test(e.message); }
  check('the books cannot be edited in place', appendOnly);

  // ── Stripe events flow in ──
  await pool.query(
    `INSERT INTO control.billing_events (tenant_id, event_type, stripe_object_id, amount_minor, currency, description, detail, entry_kind)
     VALUES ($1,'invoice.paid',$2,12000,'chf','Invoice S-1',$3,'cash'), ($1,'charge.refunded',$4,-2000,'chf','Refund',NULL,'cash')`,
    [T.striped, `in_${RUN}`, JSON.stringify({ tax: 2000 }), `ch_${RUN}:refund:2000`]);
  const s1 = await L.syncBillingEvents();
  const s2 = await L.syncBillingEvents();
  check('Stripe payments and refunds are posted', s1.posted >= 2 && s2.posted === 0);
  const se = (await pool.query(`SELECT e.memo, l.account_code, l.debit_minor, l.credit_minor FROM control.gl_journal_entries e
     JOIN control.gl_journal_lines l ON l.entry_id = e.id WHERE e.tenant_id = $1 AND e.source = 'billing_event'`, [T.striped])).rows;
  const acct = (code) => se.filter((r) => r.account_code === code).reduce((a, r) => a + Number(r.debit_minor) - Number(r.credit_minor), 0);
  check('...Stripe balance up 120.00 less the 20.00 refund', acct('1010') === 10000);
  check('...revenue 100.00 and tax 20.00 split out', acct('4000') === -10000 && acct('2100') === -2000);

  // ── reports ──
  const tb = (await api('GET', `/api/platform/ledger/reports/trial-balance?currency=${C}`, undefined, readonly)).body;
  check('the trial balance balances', tb.balanced === true && tb.totals.debit > 0);
  const bs = (await api('GET', `/api/platform/ledger/reports/balance-sheet?currency=${C}`, undefined, readonly)).body;
  check('the balance sheet balances (assets = liabilities + equity)', bs.balanced === true);
  const pl = (await api('GET', `/api/platform/ledger/reports/profit-and-loss?currency=${C}&from=${monthStart}&to=${today}`, undefined, readonly)).body;
  check('profit and loss: net income = net revenue - expenses',
    pl.totals && pl.totals.netIncome === pl.totals.netRevenue - pl.totals.expenses && pl.totals.expenses >= 4000 + 7500);
  const ar = (await api('GET', `/api/platform/ledger/reports/receivables?currency=${C}`, undefined, readonly)).body;
  const arManual = ar.rows.find((r) => r.tenantId === T.manual);
  const stmt = (await api('GET', `/api/platform/ledger/practices/${T.manual}/statement?currency=${C}&from=${monthStart}`, undefined, readonly)).body;
  check('the manual practice owes nothing (credit used up) and drops off the receivables list', !arManual && stmt.closing === 0 && stmt.lines.length === 5);
  const arTrial = ar.rows.find((r) => r.tenantId === T.trial);
  check('the trial practice owes its part-month invoice again', arTrial && arTrial.balance === trialInv.totalMinor && arTrial.current === trialInv.totalMinor);
  const accL = (await api('GET', `/api/platform/ledger/reports/account/1000?currency=${C}&from=${monthStart}`, undefined, readonly)).body;
  check('the bank account ledger runs a balance', accL.lines.length >= 3 && accL.closing === accL.lines[accL.lines.length - 1].balance);
  const ov = (await api('GET', `/api/platform/ledger/overview?currency=${C}`, undefined, readonly)).body;
  check('the overview shows cash and receivables', ov.cash === (await L.balanceSheet({ currency: C })).assets.filter((a) => ['1000', '1010'].includes(a.code)).reduce((s, a) => s + a.balance, 0));

  // ── documents and export ──
  const pr = await fetch(`${BASE}/api/platform/ledger/invoices/${inv1.invoiceId}/print`, { headers: { Authorization: 'Bearer ' + readonly } });
  const prHtml = await pr.text();
  check('the invoice prints with its number and company, and asks for no payment once paid', pr.status === 200 && prHtml.includes(inv1.invoiceNumber)
    && prHtml.includes('AureonCare Test Ltd') && prHtml.includes('PAID') && !prHtml.includes('How to pay'));
  const sh = await fetch(`${BASE}/api/platform/ledger/practices/${T.trial}/statement.html?currency=${C}&from=${monthStart}`, { headers: { Authorization: 'Bearer ' + readonly } });
  check('a statement prints', sh.status === 200 && (await sh.text()).includes('Closing balance'));
  await api('POST', '/api/platform/ledger/journal', { date: today, currency: C, memo: '=HYPERLINK("http://x")',
    lines: [{ account: '6900', debit: 1 }, { account: '1000', credit: 1 }] }, billingOp);
  const csv = await fetch(`${BASE}/api/platform/ledger/export.csv?currency=${C}&from=${monthStart}`, { headers: { Authorization: 'Bearer ' + readonly } });
  const csvText = await csv.text();
  check('the journal exports to CSV for the accountant', csv.status === 200 && csvText.startsWith('entry_number,date,currency'));
  check('...with spreadsheet formulas defused', csvText.includes(`"'=HYPERLINK`) && !csvText.includes('"=HYPERLINK'));

  // ── closing a month ──
  check('the current month cannot be closed', (await api('POST', `/api/platform/ledger/periods/${today.slice(0, 7)}/close`, {}, billingOp)).status === 409);
  const close = await api('POST', `/api/platform/ledger/periods/${lastMonth}/close`, {}, billingOp);
  check('last month can be closed', close.status === 200);
  const late = await api('POST', '/api/platform/ledger/journal', { date: `${lastMonth}-15`, currency: C, memo: 'Late hosting bill',
    lines: [{ account: '6000', debit: 5 }, { account: '1000', credit: 5 }] }, billingOp);
  check('nothing can be posted into a closed month', late.status === 409);
  await pool.query(`INSERT INTO control.billing_events (tenant_id, event_type, stripe_object_id, amount_minor, currency, description, occurred_at, entry_kind)
     VALUES ($1,'invoice.paid',$2,500,'chf','Late Stripe invoice',$3,'cash')`, [T.striped, `in_late_${RUN}`, `${lastMonth}-20T12:00:00Z`]);
  await L.syncBillingEvents();
  const lateE = (await pool.query(`SELECT entry_date, memo FROM control.gl_journal_entries e JOIN control.billing_events b ON e.source_ref = b.id::text
     WHERE e.source = 'billing_event' AND b.stripe_object_id = $1`, [`in_late_${RUN}`])).rows[0];
  check('a Stripe event from a closed month is posted into the next open month, and says so',
    lateE && ymd(new Date(lateE.entry_date)) >= monthStart.slice(0, 8) + '01' && /closed/.test(lateE.memo));
  check('billing cannot reopen a month', (await api('POST', `/api/platform/ledger/periods/${lastMonth}/reopen`, { reason: 'Need to post a late bill' }, billingOp)).status === 403);
  check('the owner can reopen it with a reason', (await api('POST', `/api/platform/ledger/periods/${lastMonth}/reopen`, { reason: 'Need to post a late bill' }, owner)).status === 200);

  // ── chart of accounts ──
  const na = await api('POST', '/api/platform/ledger/accounts', { code: '6200', name: 'Marketing', type: 'expense' }, billingOp);
  check('an account can be added', na.status === 201 || (await api('GET', '/api/platform/ledger/accounts', undefined, readonly)).body.some((a) => a.code === '6200'));
  check('an account code must match its type', (await api('POST', '/api/platform/ledger/accounts', { code: '1999', name: 'Wrong', type: 'expense' }, billingOp)).status === 400);
  check('system accounts cannot be deactivated', (await api('PUT', '/api/platform/ledger/accounts/1100', { active: false }, billingOp)).status === 409);

  // ── the practice sees its own invoices in Settings → Subscription Plans ──
  const mkAdmin = async (practiceId, role = 'admin') => {
    const email = `ladm_${role}_${crypto.randomBytes(3).toString('hex')}@example.com`;
    await pool.query(`INSERT INTO public.users (id,email,first_name,last_name,role,status,password_hash,practice_id,created_at)
       VALUES (gen_random_uuid(),$1,'L','A',$2,'active',$3,$4,NOW())`, [email, role, hash, practiceId]);
    const l = await api('POST', '/api/auth/login', { email, password: 'A-Strong-Passphrase!23' });
    return l.body && l.body.token;
  };
  const mAdmin = await mkAdmin(manual.practiceId);
  const mine = await api('GET', '/api/plans/invoices', undefined, mAdmin);
  check('a practice admin sees the invoices AureonCare sent them', mine.status === 200 && mine.body.length === 2
    && mine.body.some((i) => i.number === inv1.invoiceNumber && i.status === 'paid'));
  const myPrint = await fetch(`${BASE}/api/plans/invoices/${inv1.invoiceId}/print`, { headers: { Authorization: 'Bearer ' + mAdmin } });
  check('...and can open one', myPrint.status === 200 && (await myPrint.text()).includes(inv1.invoiceNumber));
  const theirs = await fetch(`${BASE}/api/plans/invoices/${trialInv.invoiceId}/print`, { headers: { Authorization: 'Bearer ' + mAdmin } });
  check('another practice\'s invoice reads as not found', theirs.status === 404);
  const staffTok = await mkAdmin(manual.practiceId, 'staff');
  check('staff cannot see the practice\'s AureonCare invoices', (await api('GET', '/api/plans/invoices', undefined, staffTok)).status === 403);

  // ── audit ──
  const { rows: aud } = await pool.query(`SELECT action FROM control.audit_log WHERE tenant_id = $1 AND action LIKE 'ledger.%'`, [T.manual]);
  check('ledger changes are in the platform audit log', ['ledger.payment.recorded', 'ledger.invoice.issued', 'ledger.credit_note.issued'].every((a) => aud.some((r) => r.action === a)));

  let ok = 0;
  for (const [n, c] of results) { console.log(`  ${c ? 'ok  ' : 'FAIL'} ${n}`); if (c) ok++; }
  console.log(`\n${ok}/${results.length} checks passed.`);
  await pool.end();
  process.exit(ok === results.length ? 0 : 1);
})().catch((e) => { console.error('harness error:', e); process.exit(1); });
