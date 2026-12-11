// The mobile app's sessions: no cookies, no CSRF trap on signing in again, a real sign-out,
// and notifications that patients can read without being signed out.
//
// Proves: a sign-in from the app (X-AureonCare-Client: mobile) sets no cookies, while a browser
// sign-in still does; a stale session cookie with no CSRF token blocks a browser's sign-in (as
// designed) but not the app's; a page on another site cannot send the app's header (the CORS
// preflight is refused); the portal deletes the session named in the logout body; a patient
// reads and marks their own notifications through the portal, and gets 401 from the staff route
// (which the app used to call); staff read and clear only their own notifications.

const path = require('path');
const crypto = require('crypto');

const BACKEND = path.join(__dirname, '..', '..');
process.env.PORT = process.env.TEST_PORT || '4893';
process.env.NODE_ENV = 'development';
process.env.AC_JWT_S = process.env.AC_JWT_S || crypto.randomBytes(48).toString('base64');
process.env.AC_TK_S = process.env.AC_TK_S || process.env.AC_JWT_S;
process.env.AC_PW_BREACH_CHECK = 'false';
const BASE = `http://127.0.0.1:${process.env.PORT}`;

const pool = require(path.join(BACKEND, 'db.js'));
const bcrypt = require(path.join(BACKEND, '..', 'node_modules', 'bcryptjs'));
const { provisionTenant } = require(path.join(BACKEND, 'services/tenantProvisioning.js'));
require(path.join(BACKEND, 'server.js'));

const results = [];
const check = (n, c) => results.push([n, !!c]);
const MOBILE = { 'X-AureonCare-Client': 'mobile' };
const call = async (method, url, { token, body, headers = {} } = {}) => {
  const r = await fetch(BASE + url, { method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await r.text(); let b = null; try { b = JSON.parse(t); } catch { b = t; }
  return { status: r.status, body: b, cookies: r.headers.getSetCookie() };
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
  const t = await provisionTenant(pool, { name: `Mobile ${RUN}` });
  const S = t.tenant.schema_name;
  const hash = await bcrypt.hash(PW, 12);
  const staff = async (role) => {
    const email = `${role}_${RUN}@example.com`;
    const { rows: [u] } = await pool.query(`INSERT INTO public.users (id,email,first_name,last_name,role,status,password_hash,practice_id,created_at)
      VALUES (gen_random_uuid(),$1,'S',$2,$2,'active',$3,$4,NOW()) RETURNING id`, [email, role, hash, t.practiceId]);
    return { id: u.id, email };
  };
  const admin = await staff('admin');
  const nurse = await staff('nurse');
  const pid = crypto.randomUUID();
  const pemail = `pat_${RUN}@example.com`;
  await pool.query(`INSERT INTO ${S}.patients (id, first_name, last_name, mrn, date_of_birth, email, portal_password_hash, portal_enabled)
    VALUES ($1,'Pat','Mobile',$2,'1980-01-01',$3,$4,true)`, [pid, `M-${RUN}`, pemail, hash]);
  // A patient's account row (same id) is how sign-in finds the practice.
  await pool.query(`INSERT INTO public.users (id,email,first_name,last_name,role,status,practice_id,created_at)
    VALUES ($1,$2,'Pat','Mobile','patient','active',$3,NOW())`, [pid, pemail, t.practiceId]);

  // ── no cookies for the app ───────────────────────────────────────────────────────
  const web = await call('POST', '/api/auth/login', { body: { email: admin.email, password: PW } });
  check(`a browser sign-in still gets its session cookies (got ${web.status})`, web.status === 200 && web.cookies.some((c) => /^ac_session=/.test(c)));
  const app = await call('POST', '/api/auth/login', { body: { email: admin.email, password: PW }, headers: MOBILE });
  check('a sign-in from the app gets a token and no cookies', app.status === 200 && app.body.token && app.cookies.length === 0);
  const papp = await call('POST', '/api/patient-portal/login', { body: { email: pemail, password: PW }, headers: MOBILE });
  check('...and so does a patient signing in from the app', papp.status === 200 && papp.body.sessionToken && papp.cookies.length === 0);

  // ── a stale cookie no longer blocks signing in again ─────────────────────────────
  const stale = web.cookies.filter((c) => /^ac_session=/.test(c)).map((c) => c.split(';')[0]).join('; ');
  const blocked = await call('POST', '/api/auth/login', { body: { email: admin.email, password: PW }, headers: { Cookie: stale } });
  check(`a browser carrying a session cookie but no CSRF token is still refused (got ${blocked.status})`, blocked.status === 403 && /CSRF/.test(blocked.body.error));
  const again = await call('POST', '/api/auth/login', { body: { email: admin.email, password: PW }, headers: { Cookie: stale, ...MOBILE } });
  check(`the app signs in again despite a cookie left on the phone (got ${again.status})`, again.status === 200 && again.body.token);
  const pagain = await call('POST', '/api/patient-portal/login', { body: { email: pemail, password: PW }, headers: { Cookie: `ac_portal=old; ac_csrf=x`, ...MOBILE } });
  check(`...and so does a patient (got ${pagain.status})`, pagain.status === 200);
  const pre = await fetch(BASE + '/api/auth/login', { method: 'OPTIONS', headers: { Origin: 'https://evil.example', 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'x-aureoncare-client,content-type' } });
  check(`a page on another site cannot send the app's header: its preflight is refused (got ${pre.status})`, pre.status >= 400 || !pre.headers.get('access-control-allow-origin'));

  // ── portal sign-out deletes the session named in the body ───────────────────────
  const ptok = pagain.body.sessionToken;
  const out = await call('POST', '/api/patient-portal/logout', { token: ptok, body: { sessionToken: ptok }, headers: MOBILE });
  check(`signing out of the app ends the portal session on the server (got ${out.status})`, out.status === 200
    && (await call('GET', `/api/patient-portal/${pid}/features`, { token: ptok, headers: MOBILE })).status === 401);

  // ── notifications ───────────────────────────────────────────────────────────────
  const tok = papp.body.sessionToken;
  const { rows: [n1] } = await pool.query(`INSERT INTO ${S}.notifications (user_id, type, message, read, created_at) VALUES ($1,'info','Your form is ready',false,NOW()) RETURNING id`, [pid]);
  const { rows: [nA] } = await pool.query(`INSERT INTO ${S}.notifications (user_id, type, message, read, created_at) VALUES ($1,'info','Admin only',false,NOW()) RETURNING id`, [admin.id]);
  const { rows: [nN] } = await pool.query(`INSERT INTO ${S}.notifications (user_id, type, message, read, created_at) VALUES ($1,'info','Nurse only',false,NOW()) RETURNING id`, [nurse.id]);
  const mine = await call('GET', `/api/patient-portal/${pid}/notifications`, { token: tok, headers: MOBILE });
  check(`a patient reads their own notifications through the portal (got ${mine.status})`, mine.status === 200 && mine.body.length === 1 && mine.body[0].message === 'Your form is ready');
  check('...and marks one read', (await call('PUT', `/api/patient-portal/${pid}/notifications/${n1.id}/read`, { token: tok, headers: MOBILE })).body.read === true);
  check("...but not someone else's", (await call('PUT', `/api/patient-portal/${pid}/notifications/${nA.id}/read`, { token: tok, headers: MOBILE })).status === 404);
  check('the staff route refuses a patient session with 401 (the app now asks before signing out)',
    (await call('GET', `/api/notifications?userId=${pid}`, { token: tok, headers: MOBILE })).status === 401
    && (await call('GET', `/api/patient-portal/${pid}/features`, { token: tok, headers: MOBILE })).status === 200);
  const ntok = (await call('POST', '/api/auth/login', { body: { email: nurse.email, password: PW }, headers: MOBILE })).body.token;
  const atok = again.body.token;
  const nl = await call('GET', `/api/notifications?userId=${admin.id}`, { token: ntok, headers: MOBILE });
  check("staff cannot read another person's notifications", nl.status === 200 && nl.body.every((x) => String(x.user_id) === String(nurse.id)) && nl.body.length === 1);
  check("...nor mark them read", (await call('PUT', `/api/notifications/${nA.id}/read`, { token: ntok, headers: MOBILE })).status === 404);
  await call('DELETE', '/api/notifications', { token: ntok, headers: MOBILE });
  const left = (await pool.query(`SELECT user_id::text u FROM ${S}.notifications`)).rows.map((r) => r.u);
  check("'clear all' clears only the caller's own", !left.includes(String(nurse.id)) && left.includes(String(admin.id)) && left.includes(pid));
  const al = await call('GET', `/api/notifications?userId=${pid}`, { token: atok, headers: MOBILE });
  check("an admin may still read another user's", al.status === 200 && al.body.length === 1);
  void nN;
  report();
})().catch(report);
