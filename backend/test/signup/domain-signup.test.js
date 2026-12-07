// A new practice cannot be signed up with an email at a domain another practice has VERIFIED;
// a domain that is only registered (unverified) blocks nobody, and several practices may
// register it. Only one practice can verify a domain (migration 127).
//
// DNS and Stripe are stubbed at the module boundary; the routes, the domain service and the
// database constraints are real.

const path = require('path');
const crypto = require('crypto');

const BACKEND = path.join(__dirname, '..', '..');
process.env.AC_JWT_S = process.env.AC_JWT_S || crypto.randomBytes(48).toString('base64');
process.env.AC_TK_S = process.env.AC_TK_S || process.env.AC_JWT_S;
const results = [];
const check = (name, cond) => results.push([name, !!cond]);

// ── DNS ──────────────────────────────────────────────────────────────────────
const dnsPath = require.resolve('dns');
const realDns = require('dns');
const TXT = {};
require.cache[dnsPath] = {
  id: dnsPath, filename: dnsPath, loaded: true,
  exports: { ...realDns, promises: { ...realDns.promises,
    resolveTxt: async (name) => { if (!(name in TXT)) { const e = new Error('nf'); e.code = 'ENOTFOUND'; throw e; } return TXT[name]; } } },
};

// ── Stripe ───────────────────────────────────────────────────────────────────
const billingPath = require.resolve(path.join(BACKEND, 'services/platformBilling.js'));
let checkouts = 0;
require.cache[billingPath] = {
  id: billingPath, filename: billingPath, loaded: true,
  exports: {
    isConfigured: () => true,
    async createSubscriptionCheckout(opts) {
      checkouts += 1;
      return { id: 'cs_test_' + crypto.randomBytes(8).toString('hex'), url: 'https://checkout.stripe.test/pay', client_reference_id: opts.clientReferenceId };
    },
    describePromotionCode: async () => null, findPromotionCode: async () => null, retrieveCheckoutSession: async () => null,
  },
};

// ── Mail ─────────────────────────────────────────────────────────────────────
const notify = require(path.join(BACKEND, 'services/notificationService.js'));
const outbox = [];
notify.sendEmail = async (to, subject, html) => { outbox.push({ to, subject, html }); return { sent: true }; };

const pool = require(path.join(BACKEND, 'db.js'));
const bcrypt = require(path.join(BACKEND, '..', 'node_modules', 'bcryptjs'));
const { provisionTenant } = require(path.join(BACKEND, 'services/tenantProvisioning.js'));

process.env.PORT = process.env.TEST_PORT || '4914';
process.env.NODE_ENV = 'development';
process.env.AC_COOKIE_INSECURE = 'true';
process.env.AC_RL_TEST_BYPASS = '1';
process.env.AC_PW_BREACH_CHECK = 'false';
process.env.AC_JWT_S = process.env.AC_JWT_S || crypto.randomBytes(48).toString('base64');
process.env.FRONTEND_URL = 'https://app.example.test';
const BASE = `http://127.0.0.1:${process.env.PORT}`;
require(path.join(BACKEND, 'server.js'));

const api = async (method, url, body, headers = {}) => {
  const res = await fetch(BASE + url, { method, redirect: 'manual',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body) });
  let json = null; try { json = await res.json(); } catch { /* redirect */ }
  return { status: res.status, body: json, location: res.headers.get('location') };
};
const PW = 'A-Strong-Passphrase!23';
const auth = (t) => ({ Authorization: `Bearer ${t}` });

(async () => {
  for (let i = 0; i < 40; i++) { try { await fetch(BASE + '/health'); break; } catch { await new Promise((r) => setTimeout(r, 250)); } }
  const RUN = crypto.randomBytes(4).toString('hex');
  const DOMAIN = `vanity-${RUN}.example`;

  const { rows: [trialPlan] } = await pool.query(
    `INSERT INTO public.subscription_plans (name, display_name, price, currency, billing_cycle, trial_days, is_active, self_serve, stripe_price_id, max_users, max_providers, max_patients, features)
     VALUES ($1, 'Domain Pro', 79, 'eur', 'monthly', 14, true, true, $2, -1, -1, -1, '{}') RETURNING id`,
    [`domain_pro_${RUN}`, `price_test_${RUN}`]);

  const mkPractice = async (label) => {
    const { practiceId } = await provisionTenant(pool, { name: `${label} ${RUN}` });
    const email = `admin_${label}_${RUN}@admins-${RUN}.example`;
    const { rows } = await pool.query(
      `INSERT INTO public.users (id,email,first_name,last_name,role,status,password_hash,practice_id,created_at)
       VALUES (gen_random_uuid(),$1,'Ada','Admin','admin','active',$2,$3,NOW()) RETURNING id`,
      [email, await bcrypt.hash(PW, 12), practiceId]);
    const login = await api('POST', '/api/auth/login', { email, password: PW });
    return { practiceId, userId: rows[0].id, token: login.body && login.body.token };
  };
  const A = await mkPractice('Alpha');
  const B = await mkPractice('Bravo');
  check('two practice admins can sign in', Boolean(A.token && B.token));

  const signupBody = (local) => ({ practiceName: `New ${local} ${RUN}`, email: `${local}_${RUN}@${DOMAIN}`, password: PW, firstName: 'N', lastName: 'Ew', planId: trialPlan.id });

  // ── Unregistered and unverified domains block nobody ─────────────────────────
  const free1 = await api('POST', '/api/signup/trial', signupBody('first'));
  check('sign-up at an unclaimed domain is accepted (trial)', free1.status === 202);

  const claimA = await api('POST', '/api/team-access/domains', { domain: DOMAIN }, auth(A.token));
  check('practice A registers the domain', claimA.status === 201 && claimA.body.verified_at === null);
  const claimB = await api('POST', '/api/team-access/domains', { domain: DOMAIN }, auth(B.token));
  check('practice B may register the same unverified domain', claimB.status === 201);
  const claimA2 = await api('POST', '/api/team-access/domains', { domain: DOMAIN.toUpperCase() }, auth(A.token));
  check('a practice cannot register the same domain twice', claimA2.status === 409);

  const t2 = await api('POST', '/api/signup/trial', signupBody('second'));
  const t3 = await api('POST', '/api/signup/trial', signupBody('third'));
  check('several trial sign-ups may share a registered but unverified domain', t2.status === 202 && t3.status === 202);
  const before = checkouts;
  const p1 = await api('POST', '/api/signup', signupBody('paid1'));
  const p2 = await api('POST', '/api/signup', signupBody('paid2'));
  check('several paid sign-ups may share an unverified domain', p1.status === 201 && p2.status === 201 && checkouts === before + 2);

  // A trial requested while unverified, confirmed after verification, is refused at the click.
  const lateLink = (outbox.filter((m) => m.to === signupBody('third').email).pop() || {}).html || '';
  const lateToken = (/verify\?t=([A-Za-z0-9_-]+)/.exec(lateLink) || [])[1];

  // ── Verification: one practice only ──────────────────────────────────────────
  TXT[DOMAIN] = [[claimA.body.verification_token], [claimB.body.verification_token]];
  const vA = await api('POST', `/api/team-access/domains/${claimA.body.id}/verify`, {}, auth(A.token));
  check('practice A verifies the domain', vA.status === 200 && Boolean(vA.body.verified_at));
  const vB = await api('POST', `/api/team-access/domains/${claimB.body.id}/verify`, {}, auth(B.token));
  check('practice B cannot verify a domain A already verified', vB.status === 409 && vB.body.code === 'domain_verified_elsewhere');
  check('and is not told which practice holds it', !JSON.stringify(vB.body).includes(`Alpha ${RUN}`));
  const claimC = await api('POST', '/api/team-access/domains', { domain: DOMAIN }, auth(B.token));
  check('a new registration of a verified domain by another practice is refused', claimC.status === 409);
  const vA2 = await api('POST', `/api/team-access/domains/${claimA.body.id}/verify`, {}, auth(A.token));
  check('the owner can re-verify its own domain', vA2.status === 200);

  // The database itself holds the rule, whatever a route does.
  let dbCode = null;
  try { await pool.query('UPDATE public.practice_domains SET verified_at = now() WHERE id = $1', [claimB.body.id]); }
  catch (e) { dbCode = e.code; }
  check('the partial unique index refuses a second verified row', dbCode === '23505');

  // ── Sign-up with a verified domain is refused, with something to show ────────
  const blockedTrial = await api('POST', '/api/signup/trial', signupBody('fourth'));
  check('trial sign-up at a verified domain is refused (409)', blockedTrial.status === 409);
  check('...with a code the sign-up page recognises', blockedTrial.body && blockedTrial.body.code === 'domain_verified_elsewhere');
  check('...and a message suggesting an invitation or "Ask to join"', /invite/i.test(blockedTrial.body.error) && /Ask to join/.test(blockedTrial.body.error));
  check('...naming the practice that accepts join requests', blockedTrial.body.practiceName === `Alpha ${RUN}` && blockedTrial.body.canRequestJoin === true);
  const beforePaid = checkouts;
  const blockedPaid = await api('POST', '/api/signup', signupBody('paid3'));
  check('paid sign-up at a verified domain is refused before Stripe is called', blockedPaid.status === 409 && checkouts === beforePaid);
  const upper = await api('POST', '/api/signup/trial', { ...signupBody('case'), email: `Case_${RUN}@${DOMAIN.toUpperCase()}` });
  check('the domain match ignores case', upper.status === 409);
  const other = await api('POST', '/api/signup/trial', { ...signupBody('elsewhere'), email: `x_${RUN}@other-${RUN}.example` });
  check('other domains are unaffected', other.status === 202);

  if (lateToken) {
    const late = await api('GET', `/api/signup/trial/verify?t=${lateToken}`);
    check('a trial confirmed after the domain was verified elsewhere is not provisioned', late.status === 303 && /trial=domain/.test(late.location || ''));
    const { rows: made } = await pool.query('SELECT 1 FROM public.users WHERE LOWER(email) = $1', [signupBody('third').email]);
    check('...and no account was created', made.length === 0);
  } else {
    check('the third trial e-mail carried a confirmation link', false);
  }

  // A practice that holds the domain with joining disabled is not named.
  await api('PATCH', `/api/team-access/domains/${claimA.body.id}`, { joinPolicy: 'disabled' }, auth(A.token));
  const hidden = await api('POST', '/api/signup/trial', signupBody('fifth'));
  check('a domain held with joining disabled still refuses sign-up', hidden.status === 409);
  check('...without naming the practice or offering to join', hidden.body.practiceName === undefined && hidden.body.canRequestJoin === false
    && !hidden.body.error.includes(`Alpha ${RUN}`));

  // Removing the verified claim frees the domain again.
  await api('DELETE', `/api/team-access/domains/${claimA.body.id}`, undefined, auth(A.token));
  const freed = await api('POST', '/api/signup/trial', signupBody('sixth'));
  check('once the verified claim is removed, sign-up is allowed again', freed.status === 202);
  const vB2 = await api('POST', `/api/team-access/domains/${claimB.body.id}/verify`, {}, auth(B.token));
  check('...and the other practice can now verify it', vB2.status === 200);

  let failed = 0;
  for (const [n, ok] of results) { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${n}`); if (!ok) failed += 1; }
  console.log(`\n${results.length - failed}/${results.length} checks passed.`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
