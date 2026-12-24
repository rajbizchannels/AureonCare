// Tenant-facing plan changes: the practice's own subscription, admin-only, billed from the next
// billing period (no proration). Upgrades apply at once, downgrades with the next period.
//
// Stripe is stubbed at the SDK boundary so the real routes, the real proration wiring and
// the real entitlement update all run; only the network call is faked.

const path = require('path');
const crypto = require('crypto');
const Module = require('module');

const BACKEND = path.join(__dirname, '..', '..');
const stripeCalls = [];
const origRequire = Module.prototype.require;
Module.prototype.require = function (id) {
  if (id === 'stripe') {
    return function StripeStub() {
      return {
        subscriptions: {
          retrieve: async (id2) => ({ id: id2, customer: 'cus_stub', items: { data: [{ id: 'si_1' }] } }),
          update: async (id2, params) => { stripeCalls.push(['subscriptions.update', params]); return { id: id2, ...params }; },
        },
        invoices: {
          createPreview: async (params) => {
            stripeCalls.push(['invoices.createPreview', params]);
            return {
              amount_due: 4200, currency: 'usd',
              lines: { data: [
                { proration: true, description: 'Unused time on Essentials', amount: -1500 },
                { proration: true, description: 'Remaining time on Clinical Pro', amount: 5700 },
                { proration: false, description: 'not a proration line', amount: 999 },
              ] },
            };
          },
        },
        products: { create: async () => ({ id: 'prod_1' }), update: async (i) => ({ id: i }) },
        prices: { create: async () => ({ id: 'price_new' }), update: async (i) => ({ id: i }) },
        checkout: { sessions: { create: async () => ({ id: 'cs', url: '/x' }) } },
        promotionCodes: { list: async () => ({ data: [] }) },
      };
    };
  }
  return origRequire.apply(this, arguments);
};

process.env.PORT = process.env.TEST_PORT || '4812';
process.env.NODE_ENV = 'development';
process.env.AC_STRIPE_SK = 'sk_test_stub';
process.env.AC_JWT_S = process.env.AC_JWT_S || crypto.randomBytes(48).toString('base64');
const BASE = `http://127.0.0.1:${process.env.PORT}`;

const pool = require(path.join(BACKEND, 'db.js'));
const bcrypt = require(path.join(BACKEND, '..', 'node_modules', 'bcryptjs'));
const { provisionTenant } = require(path.join(BACKEND, 'services/tenantProvisioning.js'));
require(path.join(BACKEND, 'server.js'));

const results = [];
const check = (n, c) => results.push([n, !!c]);
const api = async (method, url, body, token) => {
  const r = await fetch(BASE + url, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: r.status, body: await r.json().catch(() => null) };
};

(async () => {
  for (let i = 0; i < 40; i++) {
    try { await fetch(BASE + '/health'); break; } catch { await new Promise(r => setTimeout(r, 250)); }
  }

  // Two plans with Stripe prices.
  await pool.query(`UPDATE public.subscription_plans SET stripe_price_id = 'price_' || id, self_serve = true`);
  const { rows: plans } = await pool.query(
    // Not the free Listing plan (migration 109): it is moved to only through its own rules.
    "SELECT id, name FROM public.subscription_plans WHERE is_active = true AND COALESCE(features->>'listing', 'false') <> 'true' ORDER BY price ASC NULLS FIRST, id");
  const planA = plans[0], planB = plans[1];

  // A practice with its own subscription, billed through Stripe.
  const t = await provisionTenant(pool, { name: 'Plan Test Clinic ' + crypto.randomBytes(3).toString('hex'), planId: planA.id });
  // A unique customer id per run: control.subscriptions now enforces one tenant per Stripe
  // customer, so a hardcoded value collides with any other tenant in the same database.
  const CUS = 'cus_' + crypto.randomBytes(6).toString('hex');
  const PERIOD_END = new Date(Date.now() + 10 * 86400000);
  await pool.query(
    `UPDATE control.subscriptions SET stripe_subscription_id = 'sub_1', stripe_customer_id = $2, status = 'active', current_period_end = $3
      WHERE practice_id = $1`, [t.practiceId, CUS, PERIOD_END]);

  const hash = await bcrypt.hash('A-Strong-Passphrase!23', 12);
  const mk = async (role, practiceId = t.practiceId) => {
    const email = `${role}_${crypto.randomBytes(4).toString('hex')}@example.com`;
    await pool.query(
      `INSERT INTO public.users (id,email,first_name,last_name,role,status,password_hash,practice_id,created_at)
       VALUES (gen_random_uuid(),$1,'T','U',$2,'active',$3,$4,NOW())`, [email, role, hash, practiceId]);
    await pool.query(`INSERT INTO public.memberships (user_id, practice_id, role, status) SELECT id, $2, $3, 'active' FROM public.users WHERE email = $1 ON CONFLICT DO NOTHING`, [email, practiceId, role]).catch(() => {});
    const l = await api('POST', '/api/auth/login', { email, password: 'A-Strong-Passphrase!23' });
    return l.body && l.body.token;
  };
  const adminTok = await mk('admin');
  const staffTok = await mk('staff');

  // ── current subscription comes from the control plane, not the shared legacy row ──
  const cur = await api('GET', '/api/plans/current', undefined, adminTok);
  check('current plan is read from the control plane', cur.status === 200 && cur.body.source === 'control_plane');
  check('current plan is the practice\'s own', cur.body.plan_id === planA.id);
  check('current plan reports Stripe billing is linked', cur.body.billing_linked === true);

  const day = (d) => new Date(d).toISOString().slice(0, 10);
  const changes = async (practiceId) => (await pool.query('SELECT * FROM control.subscription_changes WHERE practice_id = $1 ORDER BY requested_at', [practiceId])).rows;
  const subOf = async (practiceId) => (await pool.query('SELECT plan_id, plan_name FROM control.subscriptions WHERE practice_id = $1', [practiceId])).rows[0];
  const lastUpdate = () => stripeCalls.filter((c) => c[0] === 'subscriptions.update').at(-1);

  // ── preview: when it starts and when it is billed; nothing charged now ──
  const prev = await api('GET', `/api/plans/preview/${planB.id}`, undefined, adminTok);
  check('preview of an upgrade: features now, billed from the next period, nothing now',
    prev.status === 200 && prev.body.direction === 'upgrade' && prev.body.immediate === true && day(prev.body.billingFrom) === day(PERIOD_END) && !prev.body.prorated);
  check('preview no longer asks Stripe for a proration', !stripeCalls.some((c) => c[0] === 'invoices.createPreview'));

  // ── non-admins cannot see or change billing ──
  check('staff cannot preview a change', (await api('GET', `/api/plans/preview/${planB.id}`, undefined, staffTok)).status === 403);
  check('staff cannot change the plan', (await api('PUT', '/api/plans/current', { plan_id: planB.id }, staffTok)).status === 403);
  check('the rejected attempt changed nothing', (await subOf(t.practiceId)).plan_id === planA.id);

  // ── upgrade ──
  const before = stripeCalls.filter(c => c[0] === 'subscriptions.update').length;
  const changed = await api('PUT', '/api/plans/current', { plan_id: planB.id }, adminTok);
  check(`admin can upgrade (got ${changed.status} ${changed.body && changed.body.error})`, changed.status === 200 && changed.body.immediate === true && changed.body.prorated === false);
  check('Stripe got the new price with no proration', stripeCalls.filter(c => c[0] === 'subscriptions.update').length > before
    && stripeCalls.some((c) => c[0] === 'subscriptions.update' && c[1].items && c[1].items[0].price === 'price_' + planB.id && c[1].proration_behavior === 'none' && !c[1].proration_date));
  const afterUp = await subOf(t.practiceId);
  check('the upgrade applies at once', afterUp.plan_id === planB.id && afterUp.plan_name === planB.name);
  let ch = await changes(t.practiceId);
  check('the change is recorded for tenant management (applied, billed from the next period, via Stripe)',
    ch.length === 1 && ch[0].status === 'applied' && ch[0].direction === 'upgrade' && day(ch[0].billing_from) === day(PERIOD_END) && ch[0].billed_via === 'stripe' && ch[0].requested_by_email);
  const { rows: aud } = await pool.query(`SELECT action FROM control.audit_log WHERE tenant_id = $1 AND action LIKE 'subscription.plan_%' ORDER BY created_at`, [t.tenant.id]);
  check('and in the platform audit log', aud.some((r) => r.action === 'subscription.plan_changed'));

  // ── downgrade: waits for the next period ──
  const down = await api('PUT', '/api/plans/current', { plan_id: planA.id }, adminTok);
  check('a downgrade is scheduled for the next billing period', down.status === 200 && down.body.immediate === false && day(down.body.accessFrom) === day(PERIOD_END));
  check('...the practice keeps the higher plan until then', (await subOf(t.practiceId)).plan_id === planB.id);
  check('...Stripe bills the lower price from the next invoice', lastUpdate() && lastUpdate()[1].items && lastUpdate()[1].items[0].price === 'price_' + planA.id && lastUpdate()[1].proration_behavior === 'none');
  let cur2 = await api('GET', '/api/plans/current', undefined, adminTok);
  check('the plan page shows the waiting change', cur2.body.scheduled_change && cur2.body.scheduled_change.to_plan_id === planA.id);

  // ── cancel it ──
  const cancel = await api('DELETE', '/api/plans/scheduled', undefined, adminTok);
  check('the admin can cancel the waiting change', cancel.status === 200 && (await changes(t.practiceId)).some((c) => c.status === 'cancelled'));
  check('...and Stripe goes back to the current price', lastUpdate()[1].items[0].price === 'price_' + planB.id);
  check('staff cannot cancel one', (await api('DELETE', '/api/plans/scheduled', undefined, staffTok)).status === 403);

  // ── schedule again; the daily job applies it when due ──
  await api('PUT', '/api/plans/current', { plan_id: planA.id }, adminTok);
  const planSwitch = require(path.join(BACKEND, 'services/planSwitch.js'));
  const early = await planSwitch.applyDue(pool, { practiceId: t.practiceId });
  check('nothing is applied before the date', early.applied === 0 && (await subOf(t.practiceId)).plan_id === planB.id);
  const due = await planSwitch.applyDue(pool, { practiceId: t.practiceId, now: new Date(PERIOD_END.getTime() + 60000) });
  check('on the date the downgrade applies', due.applied === 1 && (await subOf(t.practiceId)).plan_id === planA.id);
  ch = await changes(t.practiceId);
  check('...and the record says so', ch.filter((c) => c.status === 'applied').length === 2 && ch.filter((c) => c.status === 'cancelled').length === 1);
  const hist = await planSwitch.history(pool, t.tenant.id);
  check('the console history lists all of them, newest first', hist.length === 3 && new Date(hist[0].requested_at) >= new Date(hist[2].requested_at));

  // ── another practice is untouched ──
  const other = await provisionTenant(pool, { name: 'Other Clinic ' + crypto.randomBytes(3).toString('hex'), planId: planA.id });
  check('a different practice keeps its own plan', (await subOf(other.practiceId)).plan_id === planA.id);
  check('changing to the same plan is refused', (await api('PUT', '/api/plans/current', { plan_id: planA.id }, adminTok)).status === 400);

  // ── a manually invoiced practice can switch to a plan with no Stripe price ──
  const planC = plans[2];
  await pool.query('UPDATE public.subscription_plans SET stripe_price_id = NULL WHERE id = $1', [planC.id]);
  await pool.query(`UPDATE control.subscriptions SET status = 'active', current_period_end = NULL, trial_end = NULL, stripe_subscription_id = NULL WHERE practice_id = $1`, [other.practiceId]);
  const otherAdmin = await mk('admin', other.practiceId);
  const man = await api('PUT', '/api/plans/current', { plan_id: planC.id }, otherAdmin);
  const firstNext = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth() + 1, 1));
  check(`a manually invoiced practice switches without a Stripe price (got ${man.status} ${man.body && man.body.error})`,
    man.status === 200 && man.body.billedVia === 'manual' && day(man.body.billingFrom) === day(firstNext) && (await subOf(other.practiceId)).plan_id === planC.id);
  check('a Stripe-billed practice cannot switch to a plan Stripe cannot bill', (await api('PUT', '/api/plans/current', { plan_id: planC.id }, adminTok)).status === 409);

  // ── a practice on its free trial switches at once; billing starts when the trial ends ──
  const TRIAL_END = new Date(Date.now() + 5 * 86400000);
  await pool.query(`UPDATE control.subscriptions SET status = 'trialing', trial_end = $2, current_period_end = $2 WHERE practice_id = $1`, [other.practiceId, TRIAL_END]);
  const tr = await api('PUT', '/api/plans/current', { plan_id: planA.id }, otherAdmin);
  check('on a trial, even a downgrade applies at once and billing starts at the trial end',
    tr.status === 200 && tr.body.immediate === true && tr.body.trialing === true && day(tr.body.billingFrom) === day(TRIAL_END) && (await subOf(other.practiceId)).plan_id === planA.id);
  await pool.query('UPDATE public.subscription_plans SET stripe_price_id = \'price_\' || id WHERE id = $1', [planC.id]);

  let ok = 0;
  for (const [n, c] of results) { console.log(`  ${c ? 'ok  ' : 'FAIL'} ${n}`); if (c) ok++; }
  console.log(`\n${ok}/${results.length} checks passed.`);
  await pool.end();
  process.exit(ok === results.length ? 0 : 1);
})().catch(e => { console.error('harness error:', e); process.exit(1); });
