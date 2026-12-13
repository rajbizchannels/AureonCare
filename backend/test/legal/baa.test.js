'use strict';
// The practice Business Associate Agreement: US practices sign it at sign-up (trial here; the paid
// path stores it the same way and records it from the Stripe webhook), and admins can sign or
// re-sign it under Settings. Other countries are not asked.
const path = require('path');
const crypto = require('crypto');

const BACKEND = path.join(__dirname, '..', '..');
process.env.PORT = process.env.TEST_PORT || '4897';
process.env.NODE_ENV = 'development';
process.env.AC_PW_BREACH_CHECK = 'false';
process.env.FRONTEND_URL = 'https://app.example.test';
const BASE = `http://127.0.0.1:${process.env.PORT}`;

const outbox = [];
const notify = require(path.join(BACKEND, 'services/notificationService.js'));
notify.sendEmail = async (to, subject, html) => { outbox.push({ to, subject, html }); return { sent: true }; };
const pool = require(path.join(BACKEND, 'db.js'));
require(path.join(BACKEND, 'server.js'));

const results = [];
const check = (n, c) => results.push([n, !!c]);
const call = async (method, url, token, body) => {
  const r = await fetch(BASE + url, { method, redirect: 'manual',
    headers: { 'Content-Type': 'application/json', 'X-AureonCare-Client': 'mobile', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await r.text(); let b = null; try { b = JSON.parse(t); } catch { b = t; }
  return { status: r.status, body: b, location: r.headers.get('location') };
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
  const { rows: [plan] } = await pool.query(
    `INSERT INTO public.subscription_plans (name, display_name, price, currency, billing_cycle, trial_days, is_active, self_serve, max_users, max_providers, max_patients, features)
     VALUES ($1, 'BAA Trial', 79, 'usd', 'monthly', 14, true, false, -1, -1, -1, '{}') RETURNING id`, [`baa_trial_${RUN}`]);

  const email = `baa_${RUN}@example.com`;
  const base = { practiceName: `Main Street Clinic ${RUN}`, email, password: PW, firstName: 'Una', lastName: 'Owner', planId: plan.id, country: 'US' };
  const none = await call('POST', '/api/signup/trial', null, base);
  check(`a US sign-up without the BAA is refused (got ${none.status})`, none.status === 400 && none.body.code === 'baa_required');
  const unsigned = await call('POST', '/api/signup/trial', null, { ...base, baa: { entity_address: '1 Main St, Springfield, IL 62701', signer_title: 'Owner' } });
  check('...and so is one that does not tick acceptance', unsigned.status === 400 && unsigned.body.code === 'baa_confirm');
  const noTitle = await call('POST', '/api/signup/trial', null, { ...base, baa: { entity_address: '1 Main St', confirm: true } });
  check('...or leaves out the signer\'s title', noTitle.status === 400 && noTitle.body.code === 'baa_signer');
  outbox.length = 0;
  const ok = await call('POST', '/api/signup/trial', null, { ...base,
    baa: { baa_version: '1.0', entity_address: '1 Main St, Springfield, IL 62701', signer_title: 'Practice owner', part2_program: true, confirm: true } });
  check(`a US sign-up with the BAA signed is accepted (got ${ok.status})`, ok.status === 202);
  const intent = (await pool.query("SELECT baa FROM control.signup_intents WHERE email = $1 AND kind = 'trial' AND status = 'pending'", [email])).rows[0];
  check('...the signature waits on the sign-up, with the signer from the form', intent && intent.baa && intent.baa.signer_name === 'Una Owner'
    && intent.baa.entity_name === base.practiceName && intent.baa.notice_email === email && intent.baa.part2_program === true);
  const mail = outbox.find((m) => m.to === email);
  const link = mail && (/href="([^"]+trial\/verify\?t=[^"]+)"/.exec(mail.html) || [])[1];
  const v = await call('GET', new URL(link).pathname + new URL(link).search);
  check(`confirming the email creates the practice (got ${v.status})`, v.status === 303 && /trial=ready/.test(v.location || ''));
  const { rows: [u] } = await pool.query('SELECT id, practice_id FROM public.users WHERE email = $1', [email]);
  const { rows: acc } = await pool.query('SELECT * FROM public.baa_acceptances WHERE practice_id = $1', [u.practice_id]);
  check('...and records the BAA for it, signed by its first admin at sign-up', acc.length === 1 && acc[0].source === 'signup'
    && String(acc[0].accepted_by) === String(u.id) && acc[0].baa_version === '1.0' && acc[0].signer_title === 'Practice owner' && acc[0].part2_program === true);

  const ieEmail = `baa_ie_${RUN}@example.com`;
  const ie = await call('POST', '/api/signup/trial', null, { ...base, email: ieEmail, country: 'IE' });
  check('a practice outside the US is not asked for the BAA', ie.status === 202
    && (await pool.query("SELECT baa FROM control.signup_intents WHERE email = $1", [ieEmail])).rows[0].baa === null);

  // ── Settings ─────────────────────────────────────────────────────────────────────
  const login = await call('POST', '/api/auth/login', null, { email, password: PW });
  const token = login.body.token;
  const st = await call('GET', '/api/legal/baa', token);
  check(`the admin sees the signed BAA in Settings (got ${st.status})`, st.status === 200 && st.body.required === true && st.body.current && st.body.current.source === 'signup');
  check('signing again needs the current version', (await call('POST', '/api/legal/baa/accept', token, { baa_version: '0.9', confirm: true })).status === 409);
  const again = await call('POST', '/api/legal/baa/accept', token, { baa_version: '1.0', entity_name: 'Main Street Clinic LLC',
    entity_address: '2 Main St, Springfield, IL 62701', signer_name: 'Una Owner', signer_title: 'Managing member', notice_email: 'privacy@example.com', confirm: true });
  check(`...and records a new acceptance, keeping the first (got ${again.status})`, again.status === 201
    && (await pool.query('SELECT count(*)::int n FROM public.baa_acceptances WHERE practice_id = $1', [u.practice_id])).rows[0].n === 2);
  const desk = `desk_${RUN}@example.com`;
  await pool.query(`INSERT INTO public.users (id,email,first_name,last_name,role,status,password_hash,practice_id,created_at)
    VALUES (gen_random_uuid(),$1,'D','Desk','receptionist','active',(SELECT password_hash FROM public.users WHERE email = $2),$3,NOW())`, [desk, email, u.practice_id]);
  const deskTok = (await call('POST', '/api/auth/login', null, { email: desk, password: PW })).body.token;
  check('reception cannot sign it', (await call('POST', '/api/legal/baa/accept', deskTok, { baa_version: '1.0', confirm: true })).status === 403);
})().then(() => report(), report);
