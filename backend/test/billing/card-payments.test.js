// Billing per practice (migration 110) and card payments through Stripe Connect.
//
// Proves: invoices, payments and their numbers live in each practice's own schema — a practice
// that is not the default one invoices its own patients, and never sees another's invoices; a
// practice connects its OWN Stripe account (Accounts v2 merchant with the full dashboard, onboarding
// link; account changes arrive as v2 thin events and are re-read from Stripe), and only once Stripe has
// enabled charges can it make a pay link; the link is a Checkout Session created ON the
// practice's account (direct charge), for the balance, naming only the invoice number, with the
// optional platform fee; a new link expires the old one; the Connect webhook (own secret) records
// the payment once, marks the invoice paid, and ignores an event from an account that is not the
// practice's; refunds made in Stripe reduce what was paid, once each; the patient portal lists the patient's own invoices and starts a payment, for its
// own invoices only.

const path = require('path');
const crypto = require('crypto');
const Module = require('module');

const BACKEND = path.join(__dirname, '..', '..');
process.env.PORT = process.env.TEST_PORT || '4889';
process.env.NODE_ENV = 'development';
process.env.AC_JWT_S = process.env.AC_JWT_S || crypto.randomBytes(48).toString('base64');
process.env.AC_TK_S = process.env.AC_TK_S || process.env.AC_JWT_S;
process.env.AC_PW_BREACH_CHECK = 'false';
process.env.FRONTEND_URL = 'https://app.example.test';
process.env.AC_STRIPE_SK = 'sk_test_connect_stub';
process.env.AC_STRIPE_CONNECT_WHS = 'whsec_connect_test';
process.env.AC_STRIPE_CONNECT_THIN_WHS = 'whsec_connect_thin_test';
process.env.AC_CONNECT_FEE_BPS = '100';
const BASE = `http://127.0.0.1:${process.env.PORT}`;

const calls = [];
const accounts = {};
let failConnect = false;
const pms = {}; // saved cards, by PaymentMethod id
const intents = {}; // PaymentIntents, by id
const locations = {}; // Terminal locations, by id
const readers = { tmr_front: { id: 'tmr_front', label: 'Front desk', device_type: 'stripe_s700', status: 'online', action: null },
  tmr_back: { id: 'tmr_back', label: 'Back room', device_type: 'bbpos_wisepos_e', status: 'offline', action: null } };
const addPm = (customer, last4) => { const id = 'pm_' + crypto.randomBytes(5).toString('hex'); pms[id] = { id, customer, card: { brand: 'visa', last4, exp_month: 12, exp_year: 2030 } }; return id; };
// A v2 Account as Stripe returns it with include: configuration.merchant, requirements.
const v2Account = (id, cards, payouts, userDue) => ({ id, object: 'v2.core.account',
  configuration: { merchant: { applied: true, capabilities: { card_payments: { status: cards, status_details: [] }, stripe_balance: { payouts: { status: payouts, status_details: [] } } } } },
  requirements: { entries: userDue ? [{ awaiting_action_from: 'user', description: 'business details' }] : [] } });
const origRequire = Module.prototype.require;
Module.prototype.require = function (id) {
  if (id === 'stripe') {
    return function StripeStub() {
      return {
        // Stripe refuses Accounts v1 for new Connect platforms; the app must use v2.
        accounts: {
          create: async () => { const e = new Error('Stripe no longer recommends Accounts v1 for new Connect integrations. Create connected accounts with POST /v2/core/accounts instead.'); e.type = 'StripeInvalidRequestError'; e.statusCode = 400; throw e; },
        },
        v2: {
          core: {
            accounts: {
              create: async (p) => {
                if (failConnect) { const e = new Error("You can only create new accounts if you've signed up for Connect, which you can do at https://dashboard.stripe.com/connect."); e.type = 'StripeInvalidRequestError'; e.statusCode = 400; throw e; }
                const id = 'acct_' + crypto.randomBytes(5).toString('hex');
                accounts[id] = v2Account(id, 'pending', 'pending', true);
                calls.push(['v2.accounts.create', p]); return accounts[id];
              },
              retrieve: async (id, p) => { calls.push(['v2.accounts.retrieve', id, p]); return accounts[id]; },
            },
            accountLinks: { create: async (p) => { calls.push(['v2.accountLinks.create', p]); return { object: 'v2.core.account_link', url: `https://connect.stripe.example/setup/${p.account}` }; } },
          },
        },
        customers: {
          create: async (p, o) => { const id = 'cus_' + crypto.randomBytes(5).toString('hex'); calls.push(['customers.create', p, o]); return { id }; },
          listPaymentMethods: async (cus, p, o) => { calls.push(['customers.listPM', cus, o]); return { data: Object.values(pms).filter((m) => m.customer === cus) }; },
        },
        paymentMethods: {
          retrieve: async (id) => { if (!pms[id]) { const e = new Error('No such PaymentMethod'); e.type = 'StripeInvalidRequestError'; throw e; } return pms[id]; },
          detach: async (id, p, o) => { calls.push(['pm.detach', id, o]); const m = pms[id]; delete pms[id]; return { ...m, customer: null }; },
        },
        paymentIntents: {
          create: async (p, o) => {
            calls.push(['pi.create', p, o]);
            const id = 'pi_' + crypto.randomBytes(5).toString('hex');
            const card = pms[p.payment_method] && pms[p.payment_method].card.last4;
            if (card === '0002') { const e = new Error('Your card was declined.'); e.type = 'StripeCardError'; e.code = 'card_declined'; throw e; }
            if (card === '9995') { const e = new Error('Your card has insufficient funds.'); e.type = 'StripeCardError'; e.code = 'card_declined'; e.decline_code = 'insufficient_funds'; throw e; }
            if (card === '9979') { const e = new Error('Your card was declined.'); e.type = 'StripeCardError'; e.code = 'card_declined'; e.decline_code = 'stolen_card'; throw e; }
            // Off-session, a card whose bank wants 3-D Secure fails outright (as Stripe does).
            if (card === '3184' && p.off_session) { const e = new Error('This payment requires authentication.'); e.type = 'StripeCardError'; e.code = 'authentication_required'; throw e; }
            if (p.payment_method_types && p.payment_method_types[0] === 'card_present') {
              intents[id] = { id, client_secret: `${id}_secret_x`, status: 'requires_payment_method', amount: p.amount, currency: p.currency, metadata: p.metadata, account: o.stripeAccount };
              return intents[id];
            }
            return { id, status: card === '3184' ? 'requires_action' : 'succeeded', amount: p.amount, currency: p.currency };
          },
          retrieve: async (id, p, o) => { const i = intents[id]; if (!i || i.account !== o.stripeAccount) { const e = new Error('No such payment_intent'); e.type = 'StripeInvalidRequestError'; throw e; } return i; },
          cancel: async (id, p, o) => { calls.push(['pi.cancel', id, o]); if (intents[id]) intents[id].status = 'canceled'; return { id, status: 'canceled' }; },
        },
        terminal: {
          locations: {
            list: async (p, o) => { calls.push(['locations.list', o]); return { data: Object.values(locations).filter((l) => l.account === o.stripeAccount) }; },
            create: async (p, o) => { const id = 'tml_' + crypto.randomBytes(4).toString('hex'); calls.push(['locations.create', p, o]); locations[id] = { id, ...p, account: o.stripeAccount }; return locations[id]; },
          },
          connectionTokens: { create: async (p, o) => { calls.push(['tokens.create', p, o]); return { object: 'terminal.connection_token', secret: 'pst_test_' + crypto.randomBytes(6).toString('hex'), location: p.location }; } },
          readers: {
            list: async (p, o) => { calls.push(['readers.list', o]); return { data: Object.values(readers) }; },
            retrieve: async (id) => readers[id] || null,
            processPaymentIntent: async (id, p, o) => {
              calls.push(['readers.process', id, p, o]);
              readers[id].action = { type: 'process_payment_intent', status: 'in_progress', process_payment_intent: { payment_intent: p.payment_intent } };
              return readers[id];
            },
            cancelAction: async (id, p, o) => { calls.push(['readers.cancel', id, o]); readers[id].action = null; return readers[id]; },
          },
        },
        checkout: {
          sessions: {
            create: async (p, o) => { const id = 'cs_' + crypto.randomBytes(6).toString('hex'); calls.push(['checkout.create', p, o]); return { id, url: `https://checkout.stripe.example/${id}` }; },
            expire: async (id, p, o) => { calls.push(['checkout.expire', id, o]); return { id, status: 'expired' }; },
          },
        },
      };
    };
  }
  return origRequire.apply(this, arguments);
};

const pool = require(path.join(BACKEND, 'db.js'));
const bcrypt = require(path.join(BACKEND, '..', 'node_modules', 'bcryptjs'));
const { provisionTenant } = require(path.join(BACKEND, 'services/tenantProvisioning.js'));
require(path.join(BACKEND, 'server.js'));

const results = [];
const check = (n, c) => results.push([n, !!c]);
const call = async (method, url, token, body, headers = {}) => {
  const r = await fetch(BASE + url, { method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}), ...headers },
    body: body === undefined ? undefined : (typeof body === 'string' ? body : JSON.stringify(body)) });
  const t = await r.text(); let b = null; try { b = JSON.parse(t); } catch { b = t; }
  return { status: r.status, body: b };
};
const hook = (event, secret = 'whsec_connect_test') => {
  const raw = JSON.stringify(event);
  const t = Math.floor(Date.now() / 1000);
  const sig = crypto.createHmac('sha256', secret).update(`${t}.${raw}`).digest('hex');
  return call('POST', '/api/stripe-connect-webhook', null, raw, { 'Stripe-Signature': `t=${t},v1=${sig}` });
};
const report = (err) => {
  let failed = 0;
  for (const [n, c] of results) { console.log(`  ${c ? 'ok  ' : 'FAIL'} ${n}`); if (!c) failed += 1; }
  if (err) { console.error(`\nSTOPPED: ${err.message || err}`); console.error(err); }
  else console.log(`\n${results.length - failed}/${results.length} checks passed.`);
  process.exit(err || failed ? 1 : 0);
};

(async () => {
  for (let i = 0; i < 40; i++) { try { await fetch(BASE + '/health'); break; } catch { await new Promise((r) => setTimeout(r, 250)); } }
  const RUN = crypto.randomBytes(3).toString('hex');
  const PW = 'A-Strong-Passphrase!23';
  const mkPractice = async (label) => {
    const t = await provisionTenant(pool, { name: `${label} ${RUN}` });
    await pool.query("UPDATE public.practices SET currency = 'eur', country = 'IE' WHERE id::text = $1", [t.practiceId]);
    const email = `admin_${label.toLowerCase()}_${RUN}@example.com`;
    const { rows: [u] } = await pool.query(`INSERT INTO public.users (id,email,first_name,last_name,role,status,password_hash,practice_id,created_at)
      VALUES (gen_random_uuid(),$1,'Ada','Admin','admin','active',$2,$3,NOW()) RETURNING id`, [email, await bcrypt.hash(PW, 12), t.practiceId]);
    const token = (await call('POST', '/api/auth/login', null, { email, password: PW })).body.token;
    const patient = crypto.randomUUID();
    await pool.query(`INSERT INTO ${t.tenant.schema_name}.patients (id, first_name, last_name, mrn, date_of_birth, email) VALUES ($1,'Pat',$2,$3,'1980-01-01',$4)`,
      [patient, label, `MRN-${label}-${RUN}`, `pat_${label.toLowerCase()}_${RUN}@example.com`]);
    return { ...t, schema: t.tenant.schema_name, adminId: u.id, token, patient };
  };
  const A = await mkPractice('Alpha');
  const B = await mkPractice('Beta');

  // ── billing lives in each practice ──────────────────────────────────────────────
  const invA = await call('POST', '/api/billing/invoices', A.token, { patientId: A.patient, status: 'draft', subtotal: 120, totalAmount: 120, items: [{ description: 'Consultation', quantity: 1, unitPrice: 120, total: 120 }] });
  check(`a (non-default) practice invoices its own patient (got ${invA.status} ${JSON.stringify(invA.body).slice(0, 80)})`, invA.status === 201 && invA.body.patientName === 'Pat Alpha');
  const invB = await call('POST', '/api/billing/invoices', B.token, { patientId: B.patient, status: 'sent', subtotal: 80, totalAmount: 80 });
  check('...and so does another practice', invB.status === 201);
  check('...each in its own schema, numbered from 1 in each', /-000001$/.test(invA.body.invoiceNumber) && /-000001$/.test(invB.body.invoiceNumber)
    && (await pool.query(`SELECT count(*)::int n FROM ${A.schema}.billing_invoices`)).rows[0].n === 1);
  const listA = (await call('GET', '/api/billing/invoices', A.token)).body;
  check("a practice lists only its own invoices", Array.isArray(listA) && listA.length === 1 && listA[0].id === invA.body.id);
  check("...and cannot open another's", (await call('GET', `/api/billing/invoices/${invB.body.id}`, A.token)).status === 404);
  check('...nor invoice a patient of another practice', (await call('POST', '/api/billing/invoices', A.token, { patientId: B.patient, totalAmount: 5 })).status >= 400);
  const payB = await call('POST', '/api/billing/payments', B.token, { invoiceId: invB.body.id, patientId: B.patient, amount: 30, paymentMethod: 'cash' });
  check(`a recorded payment updates the invoice (got ${payB.status})`, payB.status === 201
    && (await pool.query(`SELECT status, balance_due FROM ${B.schema}.billing_invoices WHERE id = $1`, [invB.body.id])).rows[0].status === 'partially_paid');
  check('...and is not visible to the other practice', (await call('GET', '/api/billing/payments', A.token)).body.length === 0);

  // ── connecting Stripe ───────────────────────────────────────────────────────────
  // The platform's Stripe account without Connect: Stripe answers 400; the admin gets a plain reason.
  failConnect = true;
  const off0 = await call('POST', '/api/card-payments/connect', A.token);
  failConnect = false;
  check(`a platform without Stripe Connect explains itself (got ${off0.status} ${JSON.stringify(off0.body)})`, off0.status === 503
    && off0.body.code === 'connect_not_enabled' && !/dashboard\.stripe/.test(off0.body.error)
    && (await pool.query('SELECT stripe_account_id FROM public.practices WHERE id::text = $1', [A.practiceId])).rows[0].stripe_account_id === null);
  const st0 = (await call('GET', '/api/card-payments', A.token)).body;
  check('card payments start off, not connected', st0.connected === false && st0.ready === false && st0.platformConfigured === true);
  const early = await call('POST', `/api/billing/invoices/${invA.body.id}/pay-link`, A.token);
  check(`no pay link before Stripe is connected (got ${early.status})`, early.status === 409 && early.body.code === 'not_connected');
  const con = await call('POST', '/api/card-payments/connect', A.token);
  const created = calls.find((c) => c[0] === 'v2.accounts.create');
  check(`connect makes an Accounts v2 merchant account for the practice and returns Stripe's onboarding page (got ${con.status} ${JSON.stringify(con.body).slice(0, 120)})`,
    con.status === 200 && /connect\.stripe\.example/.test(con.body.url) && created
    && created[1].configuration.merchant.capabilities.card_payments.requested === true && created[1].dashboard === 'full'
    && created[1].defaults.responsibilities.fees_collector === 'stripe' && created[1].defaults.responsibilities.losses_collector === 'stripe'
    && created[1].metadata.practice_id === String(A.practiceId) && created[1].identity.country === 'IE');
  const link = calls.find((c) => c[0] === 'v2.accountLinks.create');
  check('...onboarding the merchant configuration, returning to the Card payments screen', link && link[1].use_case.type === 'account_onboarding'
    && link[1].use_case.account_onboarding.configurations.includes('merchant') && /card_payments=1/.test(link[1].use_case.account_onboarding.return_url));
  await call('POST', '/api/card-payments/connect', A.token);
  check('connecting again re-uses the same account', calls.filter((c) => c[0] === 'v2.accounts.create' && c[1].metadata.practice_id === String(A.practiceId)).length === 1);
  const acct = con.body.accountId;
  // A practice with no country anywhere (production's case): Stripe needs one, the app never guesses.
  await pool.query("UPDATE public.practices SET country = NULL WHERE id::text = $1", [B.practiceId]);
  const noCountry = await call('POST', '/api/card-payments/connect', B.token);
  check(`without a country, connecting asks for one (got ${noCountry.status} ${JSON.stringify(noCountry.body)})`, noCountry.status === 409 && noCountry.body.code === 'country_required'
    && (await call('GET', '/api/card-payments', B.token)).body.country === null);
  const badCountry = await call('POST', '/api/card-payments/connect', B.token, { country: 'Germany!' });
  check('...a malformed country is refused', badCountry.status === 400 && badCountry.body.code === 'country_invalid');
  const withCountry = await call('POST', '/api/card-payments/connect', B.token, { country: 'de' });
  const createdB = calls.filter((c) => c[0] === 'v2.accounts.create').pop();
  check(`...the chosen country goes to Stripe and into Clinic Settings (got ${withCountry.status})`, withCountry.status === 200
    && createdB[1].identity.country === 'DE' && (await pool.query('SELECT country FROM public.practices WHERE id::text = $1', [B.practiceId])).rows[0].country === 'DE');
  check('a non-admin cannot change it', (await call('POST', '/api/card-payments/connect', null)).status === 401);
  const notReady = await call('POST', `/api/billing/invoices/${invA.body.id}/pay-link`, A.token);
  check('no pay link until Stripe enables charges', notReady.status === 409 && notReady.body.code === 'not_ready');
  const st1 = (await call('GET', '/api/card-payments', A.token)).body;
  check('...the screen says details are still needed', st1.connected === true && st1.ready === false && st1.detailsSubmitted === false);

  // Stripe enables card payments; it says so with an Accounts v2 THIN event (only the account id).
  accounts[acct] = v2Account(acct, 'active', 'active', false);
  const thin = (secret) => hook({ id: 'evt_v2_1', object: 'v2.core.event', type: 'v2.core.account[configuration.merchant].capability_status_updated',
    created: new Date().toISOString(), related_object: { id: acct, type: 'v2.core.account', url: `/v2/core/accounts/${acct}` } }, secret);
  check('a thin event signed with an unknown secret is refused', (await thin('whsec_wrong')).status === 400);
  const upd = await thin('whsec_connect_thin_test');
  const after = (await call('GET', '/api/card-payments', A.token)).body;
  check(`a v2 account event (thin, own destination secret) re-reads the account from Stripe (got ${upd.status} ${JSON.stringify(upd.body)})`, upd.status === 200 && upd.body.handled === true
    && calls.some((c) => c[0] === 'v2.accounts.retrieve' && c[1] === acct && c[2].include.includes('configuration.merchant'))
    && after.ready === true && after.payoutsEnabled === true && after.detailsSubmitted === true);
  check('a webhook with a wrong signature is refused', (await hook({ type: 'account.updated', account: acct, data: { object: {} } }, 'whsec_wrong')).status === 400);

  // ── pay links ───────────────────────────────────────────────────────────────────
  check('a draft invoice cannot be paid yet', (await call('POST', `/api/billing/invoices/${invA.body.id}/pay-link`, A.token)).status === 409);
  await pool.query(`UPDATE ${A.schema}.billing_invoices SET status = 'sent' WHERE id = $1`, [invA.body.id]);
  const pl = await call('POST', `/api/billing/invoices/${invA.body.id}/pay-link`, A.token);
  const cs = calls.filter((c) => c[0] === 'checkout.create').pop();
  check(`a pay link is made (got ${pl.status})`, pl.status === 200 && /checkout\.stripe\.example/.test(pl.body.url) && pl.body.amount === 120 && pl.body.currency === 'eur');
  check("...as a DIRECT charge on the practice's own account", cs && cs[2] && cs[2].stripeAccount === acct && cs[1].mode === 'payment');
  check('...for the balance, naming only the invoice number', cs[1].line_items[0].price_data.unit_amount === 12000
    && cs[1].line_items[0].price_data.product_data.name === `Invoice ${invA.body.invoiceNumber}` && !/Consultation/.test(JSON.stringify(cs[1])));
  check('...with the platform fee (1%) and the invoice in its metadata', cs[1].payment_intent_data.application_fee_amount === 120
    && cs[1].metadata.invoice_id === invA.body.id && cs[1].metadata.practice_id === String(A.practiceId));
  const firstSession = (await pool.query(`SELECT pay_link_session_id FROM ${A.schema}.billing_invoices WHERE id = $1`, [invA.body.id])).rows[0].pay_link_session_id;
  await call('POST', `/api/billing/invoices/${invA.body.id}/pay-link`, A.token);
  check('a new link expires the previous one (no paying twice)', calls.some((c) => c[0] === 'checkout.expire' && c[1] === firstSession && c[2].stripeAccount === acct));
  const session = (await pool.query(`SELECT pay_link_session_id FROM ${A.schema}.billing_invoices WHERE id = $1`, [invA.body.id])).rows[0].pay_link_session_id;
  check('the other practice cannot make a link for this invoice', (await call('POST', `/api/billing/invoices/${invA.body.id}/pay-link`, B.token)).status >= 404);

  // ── the payment arrives ─────────────────────────────────────────────────────────
  const paid = (account, id = session) => ({ id: 'evt_' + crypto.randomBytes(4).toString('hex'), type: 'checkout.session.completed', account,
    data: { object: { id, object: 'checkout.session', payment_status: 'paid', amount_total: 12000, currency: 'eur', payment_intent: 'pi_123',
      metadata: { aureoncare_kind: 'invoice', practice_id: String(A.practiceId), invoice_id: invA.body.id } } } });
  const forged = await hook(paid('acct_someone_else', 'cs_forged'));
  check("an event from an account that is not the practice's is ignored", forged.status === 200 && forged.body.recorded === false
    && (await pool.query(`SELECT count(*)::int n FROM ${A.schema}.billing_payments`)).rows[0].n === 0);
  const ok = await hook(paid(acct));
  const inv = (await pool.query(`SELECT * FROM ${A.schema}.billing_invoices WHERE id = $1`, [invA.body.id])).rows[0];
  check(`the payment is recorded on the invoice (got ${ok.status} ${JSON.stringify(ok.body)})`, ok.body.recorded === true
    && inv.status === 'paid' && Number(inv.amount_paid) === 120 && Number(inv.balance_due) === 0 && inv.pay_link_url === null);
  const pay = (await pool.query(`SELECT * FROM ${A.schema}.billing_payments WHERE invoice_id = $1`, [invA.body.id])).rows[0];
  check('...as a card payment carrying the Stripe ids', pay && pay.payment_method === 'credit_card' && pay.stripe_payment_intent_id === 'pi_123' && pay.stripe_checkout_session_id === session);
  const again = await hook(paid(acct));
  check('...once, however often Stripe sends it', again.body.recorded === false
    && (await pool.query(`SELECT count(*)::int n FROM ${A.schema}.billing_payments`)).rows[0].n === 1);
  check('a paid invoice gets no new link', (await call('POST', `/api/billing/invoices/${invA.body.id}/pay-link`, A.token)).status === 409);

  // ── refunds made in the practice's Stripe dashboard ──────────────────────────────
  const refund = (cents, account = acct) => hook({ id: 'evt_' + crypto.randomBytes(4).toString('hex'), type: 'charge.refunded', account,
    data: { object: { id: 'ch_1', object: 'charge', payment_intent: 'pi_123', amount: 12000, amount_refunded: cents, currency: 'eur' } } });
  const invRow = async () => (await pool.query(`SELECT i.status, i.amount_paid, i.balance_due, p.status AS pstatus, p.refunded_amount
    FROM ${A.schema}.billing_invoices i JOIN ${A.schema}.billing_payments p ON p.invoice_id = i.id WHERE i.id = $1`, [invA.body.id])).rows[0];
  check('a refund from another account changes nothing', (await refund(2000, 'acct_someone_else')).body.recorded === false && (await invRow()).status === 'paid');
  const r1 = await refund(2000);
  let row = await invRow();
  check(`a partial refund reopens the invoice for what was refunded (got ${JSON.stringify(r1.body)})`, r1.body.recorded === true
    && row.status === 'partially_paid' && Number(row.amount_paid) === 100 && Number(row.balance_due) === 20
    && row.pstatus === 'partially_refunded' && Number(row.refunded_amount) === 20);
  check('...the same event again changes nothing', (await refund(2000)).body.recorded === false && Number((await invRow()).amount_paid) === 100);
  await refund(12000);
  row = await invRow();
  check('a further refund (running total) refunds the rest', row.status === 'sent' && Number(row.amount_paid) === 0
    && Number(row.balance_due) === 120 && row.pstatus === 'refunded' && Number(row.refunded_amount) === 120);

  // ── patient portal ──────────────────────────────────────────────────────────────
  const inv2 = await call('POST', '/api/billing/invoices', A.token, { patientId: A.patient, status: 'sent', totalAmount: 45.5 });
  await call('POST', '/api/billing/invoices', A.token, { patientId: A.patient, status: 'draft', totalAmount: 9 });
  const other = crypto.randomUUID();
  await pool.query(`INSERT INTO ${A.schema}.patients (id, first_name, last_name, mrn, date_of_birth) VALUES ($1,'Oth','Er',$2,'1970-01-01')`, [other, `MRN-O-${RUN}`]);
  const invOther = await call('POST', '/api/billing/invoices', A.token, { patientId: other, status: 'sent', totalAmount: 10 });
  const raw = crypto.randomBytes(32).toString('hex');
  const hash = crypto.createHash('sha256').update(raw).digest('hex');
  await pool.query(`INSERT INTO ${A.schema}.patient_portal_sessions (patient_id, session_token, expires_at) VALUES ($1, $2, now() + interval '1 hour')`, [A.patient, hash]);
  await pool.query('SELECT control.register_portal_session($1, $2, now() + interval \'1 hour\')', [hash, A.tenant.id]);
  const mine = await call('GET', `/api/patient-portal/${A.patient}/invoices`, raw);
  check(`the portal lists the patient's own sent invoices and offers card payment (got ${mine.status})`, mine.status === 200 && mine.body.cardPayments === true
    && mine.body.invoices.length === 2 && mine.body.invoices.every((i) => i.status !== 'draft') && mine.body.invoices.some((i) => i.id === inv2.body.id));
  const portalPay = await call('POST', `/api/patient-portal/${A.patient}/invoices/${inv2.body.id}/pay`, raw);
  const pcs = calls.filter((c) => c[0] === 'checkout.create').pop();
  check(`...and the patient pays from the portal (got ${portalPay.status})`, portalPay.status === 200 && /checkout\.stripe\.example/.test(portalPay.body.url)
    && pcs[1].line_items[0].price_data.unit_amount === 4550 && pcs[1].customer_email === `pat_alpha_${RUN}@example.com` && /from=portal/.test(pcs[1].success_url));
  check("...but not another patient's invoice", (await call('POST', `/api/patient-portal/${A.patient}/invoices/${invOther.body.id}/pay`, raw)).status === 404);

  // ── saved cards (migration 134) ─────────────────────────────────────────────────
  const none = await call('GET', `/api/patient-portal/${A.patient}/cards`, raw);
  check(`a patient with no saved cards sees none, and that cards are on (got ${none.status})`, none.status === 200 && none.body.enabled === true && none.body.cards.length === 0);
  const setup = await call('POST', `/api/patient-portal/${A.patient}/cards/setup`, raw);
  const sc = calls.filter((c) => c[0] === 'checkout.create').pop();
  const cust = (await pool.query(`SELECT stripe_customer_id FROM ${A.schema}.patients WHERE id = $1`, [A.patient])).rows[0].stripe_customer_id;
  const cc = calls.filter((c) => c[0] === 'customers.create').pop();
  check(`adding a card opens Stripe's page in setup mode, for a customer on the practice's own account (got ${setup.status})`, setup.status === 200
    && /checkout\.stripe\.example/.test(setup.body.url) && sc[1].mode === 'setup' && sc[1].customer === cust && /^cus_/.test(cust || '')
    && sc[2].stripeAccount === cc[2].stripeAccount && cc[2].stripeAccount && /status=card_saved/.test(sc[1].success_url));
  await call('POST', `/api/patient-portal/${A.patient}/cards/setup`, raw);
  check('...and the same customer is reused the next time', calls.filter((c) => c[0] === 'customers.create').length === 1);
  const good = addPm(cust, '4242');
  const challenged = addPm(cust, '3184');
  const declined = addPm(cust, '0002');
  const strangers = addPm('cus_someone_else', '1111');
  const listed = await call('GET', `/api/patient-portal/${A.patient}/cards`, raw);
  check('the saved cards are listed with brand, last four and expiry only', listed.body.cards.length === 3
    && listed.body.cards.every((c) => /^pm_/.test(c.id) && c.brand === 'visa' && /^\d{4}$/.test(c.last4) && c.expYear === 2030 && Object.keys(c).length === 5));
  const inv3 = await call('POST', '/api/billing/invoices', A.token, { patientId: A.patient, status: 'sent', totalAmount: 60 });
  const ch = await call('POST', `/api/patient-portal/${A.patient}/invoices/${inv3.body.id}/pay-saved`, raw, { paymentMethodId: challenged });
  const pc = calls.filter((c) => c[0] === 'pi.cancel').length;
  check(`a card whose bank wants a check is not charged and the app falls back to the pay link (got ${ch.status} ${JSON.stringify(ch.body)})`,
    ch.status === 200 && ch.body.status === 'requires_action' && pc === 1
    && (await pool.query(`SELECT status FROM ${A.schema}.billing_invoices WHERE id = $1`, [inv3.body.id])).rows[0].status === 'sent');
  const dec = await call('POST', `/api/patient-portal/${A.patient}/invoices/${inv3.body.id}/pay-saved`, raw, { paymentMethodId: declined });
  check(`a declined card says so (got ${dec.status})`, dec.status === 402 && /declined/i.test(dec.body.error));
  check("another customer's card cannot be used", (await call('POST', `/api/patient-portal/${A.patient}/invoices/${inv3.body.id}/pay-saved`, raw, { paymentMethodId: strangers })).status === 404);
  const paidSaved = await call('POST', `/api/patient-portal/${A.patient}/invoices/${inv3.body.id}/pay-saved`, raw, { paymentMethodId: good });
  const pic = calls.filter((c) => c[0] === 'pi.create').pop();
  const row3 = (await pool.query(`SELECT i.status, i.amount_paid, p.payment_method, p.stripe_payment_intent_id FROM ${A.schema}.billing_invoices i
                                   JOIN ${A.schema}.billing_payments p ON p.invoice_id = i.id WHERE i.id = $1`, [inv3.body.id])).rows;
  check(`paying with a saved card charges the balance on the practice's account and records the payment at once (got ${paidSaved.status} ${JSON.stringify(paidSaved.body)})`,
    paidSaved.status === 200 && paidSaved.body.status === 'paid' && paidSaved.body.amount === 60
    && pic[1].amount === 6000 && pic[1].customer === cust && pic[1].confirm === true && pic[1].application_fee_amount === 60 && pic[2].stripeAccount === sc[2].stripeAccount
    && row3.length === 1 && row3[0].status === 'paid' && Number(row3[0].amount_paid) === 60 && row3[0].payment_method === 'credit_card' && /^pi_/.test(row3[0].stripe_payment_intent_id));
  check('...and a paid invoice cannot be charged again', (await call('POST', `/api/patient-portal/${A.patient}/invoices/${inv3.body.id}/pay-saved`, raw, { paymentMethodId: good })).status === 409);
  check("...nor can a patient pay another patient's invoice with their card", (await call('POST', `/api/patient-portal/${A.patient}/invoices/${invOther.body.id}/pay-saved`, raw, { paymentMethodId: good })).status === 404);
  check("removing someone else's card is refused", (await call('DELETE', `/api/patient-portal/${A.patient}/cards/${strangers}`, raw)).status === 404 && pms[strangers]);
  const rm = await call('DELETE', `/api/patient-portal/${A.patient}/cards/${declined}`, raw);
  check(`a patient removes a saved card (got ${rm.status})`, rm.status === 200 && !pms[declined]
    && (await call('GET', `/api/patient-portal/${A.patient}/cards`, raw)).body.cards.length === 2);
  check('the card routes need a portal session', (await call('GET', `/api/patient-portal/${A.patient}/cards`, null)).status === 401);
  check('only the customer id is stored, never card details', !(await pool.query(
    `SELECT 1 FROM information_schema.columns WHERE table_schema = $1 AND table_name = 'patients' AND column_name ~ '(card|last4|pan)'`, [A.schema])).rowCount);

  // ── autopay (migration 135) ─────────────────────────────────────────────────────
  const { runAutopay } = require(path.join(BACKEND, 'services/autopay.js'));
  check('autopay needs the patient to agree', (await call('PUT', `/api/patient-portal/${A.patient}/autopay`, raw, { paymentMethodId: good })).status === 400);
  check("...and one of their own cards", (await call('PUT', `/api/patient-portal/${A.patient}/autopay`, raw, { paymentMethodId: strangers, consent: true })).status === 404);
  const on = await call('PUT', `/api/patient-portal/${A.patient}/autopay`, raw, { paymentMethodId: good, consent: true });
  const stored = (await pool.query(`SELECT autopay_payment_method_id, autopay_consented_at, autopay_consent_text FROM ${A.schema}.patients WHERE id = $1`, [A.patient])).rows[0];
  check(`a patient turns autopay on with a saved card; the consent is stored (got ${on.status})`, on.status === 200 && on.body.enabled === true
    && stored.autopay_payment_method_id === good && stored.autopay_consented_at && /ending 4242/.test(stored.autopay_consent_text));
  check('the card list says which card autopay uses', (await call('GET', `/api/patient-portal/${A.patient}/cards`, raw)).body.autopayCardId === good);
  const later = await call('POST', '/api/billing/invoices', A.token, { patientId: A.patient, status: 'sent', totalAmount: 30, dueDate: new Date(Date.now() + 5 * 864e5).toISOString().slice(0, 10) });
  const dueNow = await call('POST', '/api/billing/invoices', A.token, { patientId: A.patient, status: 'sent', totalAmount: 25 });
  const piBefore = calls.filter((c) => c[0] === 'pi.create').length;
  const run1 = await runAutopay(pool, { practiceId: A.practiceId });
  const apc = calls.filter((c) => c[0] === 'pi.create').slice(piBefore);
  const apSt = async (id) => (await pool.query(`SELECT status, autopay_status, autopay_error, autopay_attempted_at FROM ${A.schema}.billing_invoices WHERE id = $1`, [id])).rows[0];
  check(`the daily run charges a due invoice off-session on the practice's account, once (got ${JSON.stringify(run1)})`, run1.paid >= 1
    && apc.some((c) => c[1].off_session === true && c[1].amount === 2500 && c[1].payment_method === good && c[2].stripeAccount === sc[2].stripeAccount && c[2].idempotencyKey === `ac-autopay-${dueNow.body.id}`)
    && (await apSt(dueNow.body.id)).status === 'paid' && (await apSt(dueNow.body.id)).autopay_status === 'paid');
  check('...but not an invoice that is not due yet', (await apSt(later.body.id)).autopay_attempted_at === null && !apc.some((c) => c[1].metadata.invoice_id === String(later.body.id)));
  check('...and tells the patient in the app, once per invoice paid', (await pool.query(`SELECT count(*)::int n FROM ${A.schema}.notifications WHERE user_id::text = $1 AND type = 'billing.autopay_paid'`, [A.patient])).rows[0].n === run1.paid
    && (await pool.query(`SELECT 1 FROM ${A.schema}.notifications WHERE user_id::text = $1 AND type = 'billing.autopay_paid' AND message LIKE $2`, [A.patient, `%${dueNow.body.invoiceNumber}%`])).rowCount === 1);
  const piMid = calls.filter((c) => c[0] === 'pi.create').length;
  await runAutopay(pool, { practiceId: A.practiceId });
  check('running again charges nothing twice', calls.filter((c) => c[0] === 'pi.create').length === piMid);
  await call('PUT', `/api/patient-portal/${A.patient}/autopay`, raw, { paymentMethodId: challenged, consent: true });
  const needs = await call('POST', '/api/billing/invoices', A.token, { patientId: A.patient, status: 'sent', totalAmount: 15 });
  const run2 = await runAutopay(pool, { practiceId: A.practiceId });
  const nf = await apSt(needs.body.id);
  check(`a card whose bank wants a check fails cleanly; the invoice stays open and the patient is asked to pay (got ${JSON.stringify(run2)})`, run2.failed >= 1
    && nf.status === 'sent' && nf.autopay_status === 'failed' && /confirm/.test(nf.autopay_error)
    && (await pool.query(`SELECT count(*)::int n FROM ${A.schema}.notifications WHERE user_id::text = $1 AND type = 'billing.autopay_failed'`, [A.patient])).rows[0].n === 1);
  const piAfter = calls.filter((c) => c[0] === 'pi.create').length;
  await runAutopay(pool, { practiceId: A.practiceId });
  check('...and is not retried', calls.filter((c) => c[0] === 'pi.create').length === piAfter);

  // Retries (migration 137): a soft decline is tried again 1, 3 and 7 days later, then left to the patient.
  { const pcount = () => calls.filter((c) => c[0] === 'pi.create').length;
    const st = async (id) => (await pool.query(`SELECT status, autopay_status, autopay_attempts, autopay_next_attempt_at, EXTRACT(EPOCH FROM autopay_next_attempt_at - now())::float / 86400 AS wait FROM ${A.schema}.billing_invoices WHERE id = $1`, [id])).rows[0];
    const dueNow = (id) => pool.query(`UPDATE ${A.schema}.billing_invoices SET autopay_next_attempt_at = now() - interval '1 minute' WHERE id = $1`, [id]);
    const soft = addPm(cust, '9995');
    await call('PUT', `/api/patient-portal/${A.patient}/autopay`, raw, { paymentMethodId: soft, consent: true });
    const inv = await call('POST', '/api/billing/invoices', A.token, { patientId: A.patient, status: 'sent', totalAmount: 12 });
    const r1 = await runAutopay(pool, { practiceId: A.practiceId });
    const s1 = await st(inv.body.id);
    check(`a soft decline (insufficient funds) is scheduled for a retry in 1 day (got ${JSON.stringify(r1)})`, r1.retrying >= 1 && s1.autopay_status === 'retrying'
      && s1.autopay_attempts === 1 && s1.wait > 0.95 && s1.wait <= 1.01);
    check('...the patient is told when the next try is', (await pool.query(`SELECT 1 FROM ${A.schema}.notifications WHERE user_id::text = $1 AND type = 'billing.autopay_retrying' AND message LIKE $2`,
      [A.patient, `%${inv.body.invoiceNumber}%try your card again%`])).rowCount === 1);
    const before = pcount();
    await runAutopay(pool, { practiceId: A.practiceId });
    check('...and nothing is charged before then', pcount() === before);
    await dueNow(inv.body.id);
    await runAutopay(pool, { practiceId: A.practiceId });
    const s2 = await st(inv.body.id);
    const keys = calls.filter((c) => c[0] === 'pi.create' && c[1].metadata.invoice_id === String(inv.body.id)).map((c) => c[2].idempotencyKey);
    check('the retry charges again with its own idempotency key, then waits 3 days', pcount() === before + 1 && keys.includes(`ac-autopay-${inv.body.id}-2`)
      && s2.autopay_attempts === 2 && s2.autopay_status === 'retrying' && s2.wait > 2.95 && s2.wait <= 3.01);
    await dueNow(inv.body.id); await runAutopay(pool, { practiceId: A.practiceId });
    const s3 = await st(inv.body.id);
    await dueNow(inv.body.id); await runAutopay(pool, { practiceId: A.practiceId });
    const s4 = await st(inv.body.id);
    check('after the third retry (7 days) it stops: failed, invoice still open, patient asked to pay', s3.autopay_attempts === 3 && s3.wait > 6.95 && s3.wait <= 7.01
      && s4.autopay_attempts === 4 && s4.autopay_status === 'failed' && s4.autopay_next_attempt_at === null && s4.status === 'sent');
    const after = pcount();
    await runAutopay(pool, { practiceId: A.practiceId });
    check('...and is not tried a fifth time', pcount() === after);

    // Paid another way while waiting: the retry does not charge.
    const inv2 = await call('POST', '/api/billing/invoices', A.token, { patientId: A.patient, status: 'sent', totalAmount: 8 });
    await runAutopay(pool, { practiceId: A.practiceId });
    await pool.query(`UPDATE ${A.schema}.billing_invoices SET status = 'paid', amount_paid = total_amount, balance_due = 0 WHERE id = $1`, [inv2.body.id]);
    await dueNow(inv2.body.id);
    const b2 = pcount();
    await runAutopay(pool, { practiceId: A.practiceId });
    check('an invoice paid another way while a retry waits is not charged again', pcount() === b2);

    // A card that can never work is not retried.
    const stolen = addPm(cust, '9979');
    await call('PUT', `/api/patient-portal/${A.patient}/autopay`, raw, { paymentMethodId: stolen, consent: true });
    const inv3 = await call('POST', '/api/billing/invoices', A.token, { patientId: A.patient, status: 'sent', totalAmount: 9 });
    await runAutopay(pool, { practiceId: A.practiceId });
    const h = await st(inv3.body.id);
    check('a hard decline (stolen card) fails at once with no retry', h.autopay_status === 'failed' && h.autopay_attempts === 1 && h.autopay_next_attempt_at === null);
    await call('DELETE', `/api/patient-portal/${A.patient}/autopay`, raw);
  }
  await call('DELETE', `/api/patient-portal/${A.patient}/cards/${challenged}`, raw);
  check('removing the card autopay uses turns autopay off', (await pool.query(`SELECT autopay_payment_method_id FROM ${A.schema}.patients WHERE id = $1`, [A.patient])).rows[0].autopay_payment_method_id === null);
  await call('PUT', `/api/patient-portal/${A.patient}/autopay`, raw, { paymentMethodId: good, consent: true });
  const apOff = await call('DELETE', `/api/patient-portal/${A.patient}/autopay`, raw);
  check('a patient turns autopay off', apOff.status === 200 && apOff.body.enabled === false
    && (await call('GET', `/api/patient-portal/${A.patient}/cards`, raw)).body.autopayCardId === null);

  // ── card-present: Stripe Terminal readers ──────────────────────────────────────
  const rd = await call('GET', '/api/billing/card-readers', A.token);
  check(`staff list the practice's card readers, online or not (got ${rd.status})`, rd.status === 200 && rd.body.enabled === true
    && rd.body.readers.length === 2 && rd.body.readers.find((r) => r.id === 'tmr_front').online === true && rd.body.readers.find((r) => r.id === 'tmr_back').online === false
    && calls.filter((c) => c[0] === 'readers.list').pop()[1].stripeAccount === sc[2].stripeAccount);
  const inv4 = await call('POST', '/api/billing/invoices', A.token, { patientId: A.patient, status: 'sent', totalAmount: 90 });
  check('an offline reader is refused', (await call('POST', `/api/billing/invoices/${inv4.body.id}/card-present`, A.token, { readerId: 'tmr_back' })).status === 409);
  check('...and so is more than is owed', (await call('POST', `/api/billing/invoices/${inv4.body.id}/card-present`, A.token, { readerId: 'tmr_front', amount: 95 })).status === 400);
  const st = await call('POST', `/api/billing/invoices/${inv4.body.id}/card-present`, A.token, { readerId: 'tmr_front', amount: 40 });
  const rp = calls.filter((c) => c[0] === 'readers.process').pop();
  const ipi = intents[st.body.intentId];
  check(`a part payment is sent to the reader as a card-present charge on the practice's account (got ${st.status} ${JSON.stringify(st.body)})`, st.status === 201
    && st.body.status === 'waiting' && st.body.amount === 40 && ipi && ipi.amount === 4000 && ipi.account === sc[2].stripeAccount
    && rp[1] === 'tmr_front' && rp[2].payment_intent === st.body.intentId);
  const w = await call('GET', `/api/billing/invoices/${inv4.body.id}/card-present/${st.body.intentId}?readerId=tmr_front`, A.token);
  check('while the patient has not paid, it is waiting', w.status === 200 && w.body.status === 'waiting');
  readers.tmr_front.action.status = 'failed'; readers.tmr_front.action.failure_message = 'Card declined';
  const f = await call('GET', `/api/billing/invoices/${inv4.body.id}/card-present/${st.body.intentId}?readerId=tmr_front`, A.token);
  check('a declined card shows as failed with the reason, nothing recorded', f.body.status === 'failed' && f.body.message === 'Card declined'
    && (await pool.query(`SELECT count(*)::int n FROM ${A.schema}.billing_payments WHERE invoice_id = $1`, [inv4.body.id])).rows[0].n === 0);
  const st2 = await call('POST', `/api/billing/invoices/${inv4.body.id}/card-present`, A.token, { readerId: 'tmr_front', amount: 40 });
  check("another invoice's number cannot read this payment", (await call('GET', `/api/billing/invoices/${inv3.body.id}/card-present/${st2.body.intentId}`, A.token)).status === 404);
  check("...nor can another practice", (await call('GET', `/api/billing/invoices/${inv4.body.id}/card-present/${st2.body.intentId}`, B.token)).status >= 400);
  intents[st2.body.intentId].status = 'succeeded'; intents[st2.body.intentId].amount_received = 4000;
  const ok1 = await call('GET', `/api/billing/invoices/${inv4.body.id}/card-present/${st2.body.intentId}?readerId=tmr_front`, A.token);
  const wh = await hook({ id: 'evt_' + RUN + 'pi', type: 'payment_intent.succeeded', account: sc[2].stripeAccount, data: { object: { ...intents[st2.body.intentId] } } });
  const row4 = (await pool.query(`SELECT i.status, i.amount_paid, i.balance_due, (SELECT count(*)::int FROM ${A.schema}.billing_payments p WHERE p.invoice_id = i.id) n
                                    FROM ${A.schema}.billing_invoices i WHERE i.id = $1`, [inv4.body.id])).rows[0];
  check(`once the patient pays, it is recorded on the invoice once, even when the webhook also arrives (got ${ok1.body.status}, ${row4.n} payment(s))`,
    ok1.body.status === 'paid' && ok1.body.amount === 40 && wh.status === 200 && row4.n === 1 && row4.status === 'partially_paid' && Number(row4.balance_due) === 50);
  const st3 = await call('POST', `/api/billing/invoices/${inv4.body.id}/card-present`, A.token, { readerId: 'tmr_front' });
  check('the next payment defaults to the remaining balance', st3.status === 201 && st3.body.amount === 50);
  const cx = await call('POST', `/api/billing/invoices/${inv4.body.id}/card-present/${st3.body.intentId}/cancel`, A.token, { readerId: 'tmr_front' });
  check('staff can cancel a payment waiting on the reader', cx.status === 200 && cx.body.status === 'cancelled' && intents[st3.body.intentId].status === 'canceled'
    && calls.some((c) => c[0] === 'readers.cancel'));
  const st4 = await call('POST', `/api/billing/invoices/${inv4.body.id}/card-present`, A.token, { readerId: 'tmr_front' });
  intents[st4.body.intentId].status = 'succeeded';
  const wh2 = await hook({ id: 'evt_' + RUN + 'pi2', type: 'payment_intent.succeeded', account: sc[2].stripeAccount, data: { object: { ...intents[st4.body.intentId] } } });
  check('a reader payment is recorded from the webhook alone, if the app was closed', wh2.status === 200
    && (await pool.query(`SELECT status FROM ${A.schema}.billing_invoices WHERE id = $1`, [inv4.body.id])).rows[0].status === 'paid');
  const forgedPi = await hook({ id: 'evt_' + RUN + 'pi3', type: 'payment_intent.succeeded', account: 'acct_someone_else',
    data: { object: { id: 'pi_forged', status: 'succeeded', amount: 4500, currency: 'eur', metadata: { aureoncare_kind: 'invoice', card_present: 'true', practice_id: A.practiceId, invoice_id: inv2.body.id } } } });
  check("...but not from an account that is not the practice's", forgedPi.status === 200
    && (await pool.query(`SELECT count(*)::int n FROM ${A.schema}.billing_payments WHERE stripe_payment_intent_id = 'pi_forged'`)).rows[0].n === 0);
  // ── Tap to Pay on the phone ────────────────────────────────────────────────────
  await pool.query("UPDATE public.practices SET address = NULL WHERE id::text = $1", [A.practiceId]);
  const noAddr = await call('POST', '/api/billing/terminal/connection-token', A.token);
  check(`Tap to Pay needs the practice address for its Stripe location (got ${noAddr.status})`, noAddr.status === 409);
  await pool.query(`UPDATE public.practices SET address = '{"street":"1 Main Street","city":"Dublin","postcode":"D02 X285"}'::jsonb WHERE id::text = $1`, [A.practiceId]);
  const tk = await call('POST', '/api/billing/terminal/connection-token', A.token);
  const lc = calls.filter((c) => c[0] === 'locations.create').pop();
  const tc = calls.filter((c) => c[0] === 'tokens.create').pop();
  check(`a connection token and a location are made on the practice's own account (got ${tk.status} ${JSON.stringify(tk.body)})`, tk.status === 200
    && /^pst_test_/.test(tk.body.secret) && /^tml_/.test(tk.body.locationId) && lc && lc[2].stripeAccount === sc[2].stripeAccount
    && lc[1].address.line1 === '1 Main Street' && lc[1].address.country === 'IE' && tc[1].location === tk.body.locationId && tc[2].stripeAccount === sc[2].stripeAccount);
  const tk2 = await call('POST', '/api/billing/terminal/connection-token', A.token);
  check('...and the location is reused next time', tk2.body.locationId === tk.body.locationId && calls.filter((c) => c[0] === 'locations.create').length === 1);
  const inv5 = await call('POST', '/api/billing/invoices', A.token, { patientId: A.patient, status: 'sent', totalAmount: 30 });
  check('Tap to Pay refuses more than is owed', (await call('POST', `/api/billing/invoices/${inv5.body.id}/tap-to-pay`, A.token, { amount: 31 })).status === 400);
  const tp = await call('POST', `/api/billing/invoices/${inv5.body.id}/tap-to-pay`, A.token, {});
  const tpi = intents[tp.body.intentId];
  check(`Tap to Pay gives the phone a card-present intent's client secret for the balance (got ${tp.status})`, tp.status === 201 && tp.body.amount === 30
    && tp.body.clientSecret === `${tp.body.intentId}_secret_x` && tpi && tpi.metadata.tap_to_pay === 'true' && tpi.account === sc[2].stripeAccount);
  tpi.status = 'succeeded'; tpi.amount_received = 3000;
  const tps = await call('GET', `/api/billing/invoices/${inv5.body.id}/card-present/${tp.body.intentId}`, A.token);
  const tpRow = (await pool.query(`SELECT notes FROM ${A.schema}.billing_payments WHERE invoice_id = $1`, [inv5.body.id])).rows;
  check(`...and once the phone confirms it, the payment is recorded as Tap to Pay (got ${tps.body.status})`, tps.body.status === 'paid' && tpRow.length === 1 && /Tap to Pay/.test(tpRow[0].notes || ''));
  check('another practice cannot start Tap to Pay on this invoice', (await call('POST', `/api/billing/invoices/${inv5.body.id}/tap-to-pay`, B.token, {})).status >= 400);

  const docTok = (await (async () => {
    const email = `nurse_${RUN}@example.com`;
    await pool.query(`INSERT INTO public.users (id,email,first_name,last_name,role,status,password_hash,practice_id,created_at)
      VALUES (gen_random_uuid(),$1,'Nia','Nurse','nurse','active',$2,$3,NOW())`, [email, await bcrypt.hash(PW, 12), A.practiceId]);
    return (await call('POST', '/api/auth/login', null, { email, password: PW })).body.token;
  })());
  check('staff without payment permission cannot use the readers', (await call('GET', '/api/billing/card-readers', docTok)).status === 403);
  check('...or Tap to Pay', (await call('POST', '/api/billing/terminal/connection-token', docTok)).status === 403);

  // ── disconnecting ───────────────────────────────────────────────────────────────
  const off = await call('DELETE', '/api/card-payments', A.token);
  check('disconnecting stops new pay links', off.status === 200 && off.body.connected === false
    && (await call('POST', `/api/billing/invoices/${inv2.body.id}/pay-link`, A.token)).status === 409);
  check("...and the portal stops offering card payment", (await call('GET', `/api/patient-portal/${A.patient}/invoices`, raw)).body.cardPayments === false);
  check('...or saved cards', (await call('GET', `/api/patient-portal/${A.patient}/cards`, raw)).body.enabled === false);

  report();
})().catch(report);
