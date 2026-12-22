// Push notifications to the phone app (migration 133, services/pushNotifications.js, routes/push.js).
//
// Proves: staff (JWT) and patients (portal session) register a phone; a malformed token is refused;
// a token re-registered by someone else moves to them; a new secure message pushes to the other
// participants only, with no message text on the lock screen; a booked appointment pushes to the
// patient; Expo's DeviceNotRegistered disables the token; a signed-out phone gets nothing; and
// AC_PUSH_ENABLED=false sends nothing. The Expo push service is stubbed.

const path = require('path');
const crypto = require('crypto');

const BACKEND = path.join(__dirname, '..', '..');
process.env.PORT = process.env.TEST_PORT || '4931';
process.env.NODE_ENV = 'development';
process.env.AC_JWT_S = process.env.AC_JWT_S || crypto.randomBytes(48).toString('base64');
process.env.AC_TK_S = process.env.AC_TK_S || process.env.AC_JWT_S;
process.env.AC_PW_BREACH_CHECK = 'false';
process.env.AC_MSG_KEY = process.env.AC_MSG_KEY || crypto.randomBytes(32).toString('base64');
process.env.AC_PUSH_ENABLED = 'true';
const BASE = `http://127.0.0.1:${process.env.PORT}`;

const pool = require(path.join(BACKEND, 'db.js'));
const bcrypt = require(path.join(BACKEND, '..', 'node_modules', 'bcryptjs'));
const { provisionTenant } = require(path.join(BACKEND, 'services/tenantProvisioning.js'));
const { makeTenantDb } = require(path.join(BACKEND, 'db/requestTenantDb.js'));
const push = require(path.join(BACKEND, 'services/pushNotifications.js'));
const notify = require(path.join(BACKEND, 'services/notificationService.js'));
require(path.join(BACKEND, 'server.js'));

// The stubbed Expo push service: records every batch; tokens listed in `gone` answer DeviceNotRegistered.
const sentLog = []; const gone = new Set();
push._setSender(async (messages) => {
  sentLog.push(...messages);
  return { data: messages.map((m) => (gone.has(m.to) ? { status: 'error', details: { error: 'DeviceNotRegistered' } } : { status: 'ok', id: crypto.randomUUID() })) };
});
notify.sendEmail = async () => ({ success: true });

const results = [];
const check = (n, c) => results.push([n, !!c]);
const call = async (method, url, token, body) => {
  const r = await fetch(BASE + url, { method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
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
const tok = (s) => `ExponentPushToken[${s}${crypto.randomBytes(8).toString('hex')}]`;

(async () => {
  for (let i = 0; i < 40; i++) { try { await fetch(BASE + '/health'); break; } catch { await new Promise((r) => setTimeout(r, 250)); } }
  const RUN = crypto.randomBytes(3).toString('hex');
  const PW = 'A-Strong-Passphrase!23';
  const t = await provisionTenant(pool, { name: `Push ${RUN}` });
  const S = t.tenant.schema_name;
  const staff = {};
  for (const role of ['admin', 'doctor']) {
    const email = `${role}_push_${RUN}@example.com`;
    const { rows: [u] } = await pool.query(`INSERT INTO public.users (id,email,first_name,last_name,role,status,password_hash,practice_id,created_at)
      VALUES (gen_random_uuid(),$1,'Sam',$2,$3,'active',$4,$5,NOW()) RETURNING id`, [email, role, role, await bcrypt.hash(PW, 12), t.practiceId]);
    staff[role] = { id: u.id, token: (await call('POST', '/api/auth/login', null, { email, password: PW })).body.token };
  }
  // A portal patient (users row + patients row, a portal password).
  const pid = crypto.randomUUID(); const pEmail = `pt_push_${RUN}@example.com`;
  await pool.query(`INSERT INTO public.users (id,email,first_name,last_name,role,status,practice_id,created_at) VALUES ($1,$2,'Pat','Push','patient','active',$3,NOW())`, [pid, pEmail, t.practiceId]);
  await pool.query(`INSERT INTO ${S}.patients (id, first_name, last_name, status, mrn, date_of_birth, email, portal_password_hash, portal_enabled)
    VALUES ($1,'Pat','Push','Active',$2,'1980-01-01',$3,$4,true)`, [pid, `MRN-P-${RUN}`, pEmail, await bcrypt.hash(PW, 12)]);
  const pLogin = await call('POST', '/api/patient-portal/login', null, { email: pEmail, password: PW });
  const patientToken = pLogin.body && pLogin.body.sessionToken;
  check('staff and the patient sign in', Boolean(staff.admin.token && staff.doctor.token && patientToken));

  // ── registering phones ──
  check('no sign-in -> 401', (await call('POST', '/api/push/devices', null, { token: tok('a') })).status === 401);
  check('a malformed token is refused', (await call('POST', '/api/push/devices', staff.doctor.token, { token: 'not-a-token' })).status === 400);
  const docPhone = tok('doc'); const patPhone = tok('pat'); const adminPhone = tok('adm');
  const r1 = await call('POST', '/api/push/devices', staff.doctor.token, { token: docPhone, platform: 'ios', appVersion: '1.0.0' });
  const r2 = await call('POST', '/api/push/devices', patientToken, { token: patPhone, platform: 'android' });
  const r3 = await call('POST', '/api/push/devices', staff.admin.token, { token: adminPhone, platform: 'ios' });
  check(`a clinician registers a phone with a staff sign-in (got ${r1.status})`, r1.status === 201);
  check(`a patient registers a phone with a portal sign-in (got ${r2.status} ${JSON.stringify(r2.body).slice(0, 80)})`, r2.status === 201);
  const owner = async (token) => (await pool.query('SELECT user_id::text u, disabled_at, disabled_reason FROM public.push_devices WHERE token = $1', [token])).rows[0];
  check('the patient\'s phone belongs to the patient', (await owner(patPhone)).u === pid);
  const shared = tok('shared');
  await call('POST', '/api/push/devices', staff.admin.token, { token: shared });
  await call('POST', '/api/push/devices', staff.doctor.token, { token: shared });
  check('a phone someone else signs in on moves to them', (await owner(shared)).u === staff.doctor.id);
  await call('DELETE', '/api/push/devices', staff.doctor.token, { token: shared });

  // ── a secure message pushes to the other participants, without its text ──
  sentLog.length = 0;
  const SECRET = `Biopsy result ${RUN}`;
  const th = await call('POST', '/api/messages/threads', staff.admin.token, { subject: 'Results', body: 'Hello', patientId: pid,
    participants: [{ kind: 'user', id: staff.doctor.id }, { kind: 'patient', id: pid }] });
  const threadId = th.body && (th.body.id || (th.body.thread && th.body.thread.id));
  sentLog.length = 0;
  const reply = await call('POST', `/api/messages/threads/${threadId}/messages`, staff.admin.token, { body: SECRET });
  check(`a message is sent (got ${reply.status})`, reply.status === 201);
  const to = new Set(sentLog.map((m) => m.to));
  check(`THE OTHER PARTICIPANTS' PHONES ARE PUSHED (got ${[...to].length})`, to.has(docPhone) && to.has(patPhone));
  check('...not the sender\'s own phone', !to.has(adminPhone));
  check('...and the lock screen shows no message text', sentLog.every((m) => !JSON.stringify(m).includes(SECRET)) && sentLog.every((m) => m.title === 'New secure message'));
  check('...with the thread to open', sentLog.every((m) => m.data && m.data.type === 'message' && m.data.threadId === threadId));

  // ── an appointment event pushes to the patient ──
  sentLog.length = 0;
  await notify.dispatch(makeTenantDb(pool, S), 'appointment.created', { appointment: { id: crypto.randomUUID(), patient_id: pid, provider_id: staff.doctor.id,
    start_time: new Date(Date.now() + 86400000).toISOString(), appointment_type: 'Check-up', reason: 'Chest pain', duration_minutes: 30 } });
  const apptPush = sentLog.find((m) => m.to === patPhone);
  check(`a booked appointment pushes to the patient (got ${sentLog.length} pushes)`, apptPush && apptPush.title === 'Appointment booked' && apptPush.data.type === 'appointment');
  check('...without the reason or type', !JSON.stringify(apptPush || {}).includes('Chest pain') && !JSON.stringify(apptPush || {}).includes('Check-up'));

  // ── Expo says a phone is gone: the token is disabled ──
  gone.add(patPhone); sentLog.length = 0;
  const out = await push.notifyUsers(pool, [pid], { title: 'x', body: 'y' });
  check('DeviceNotRegistered disables the token', out.disabled === 1 && (await owner(patPhone)).disabled_reason === 'not_registered');
  sentLog.length = 0;
  await push.notifyUsers(pool, [pid], { title: 'x', body: 'y' });
  check('...and it is not pushed again', sentLog.length === 0);
  gone.delete(patPhone);
  await call('POST', '/api/push/devices', patientToken, { token: patPhone, platform: 'android' });
  check('registering again turns it back on', (await owner(patPhone)).disabled_at === null);

  // ── signing out stops pushes; only the owner can switch a phone off ──
  const notMine = await call('DELETE', '/api/push/devices', staff.admin.token, { token: docPhone });
  check('another account cannot switch off someone\'s phone', notMine.body && notMine.body.removed === false && (await owner(docPhone)).disabled_at === null);
  const off = await call('DELETE', '/api/push/devices', staff.doctor.token, { token: docPhone });
  check('signing out switches the phone off', off.body && off.body.removed === true);
  sentLog.length = 0;
  await push.notifyUsers(pool, [staff.doctor.id], { title: 'x', body: 'y' });
  check('...and it gets nothing', sentLog.length === 0);

  // ── the kill switch ──
  process.env.AC_PUSH_ENABLED = 'false'; sentLog.length = 0;
  await push.notifyUsers(pool, [pid], { title: 'x', body: 'y' });
  check('AC_PUSH_ENABLED=false sends nothing', sentLog.length === 0);
  process.env.AC_PUSH_ENABLED = 'true';

  report();
})().catch(report);
