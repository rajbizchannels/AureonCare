// SMS reminders (services/smsService.js, routes/sms.js, services/appointmentReminders.js).
//
// Texts go only to patients who switched SMS on, only when the practice has an SMS account, carry
// who and when but never the reason for the visit, end with "Reply STOP", go once per appointment,
// and a carrier STOP switches the patient's SMS off. Settings are admin-only and never return secrets.

const path = require('path');
const crypto = require('crypto');

const BACKEND = path.join(__dirname, '..', '..');
process.env.PORT = process.env.TEST_PORT || '4887';
process.env.NODE_ENV = 'development';
process.env.AC_JWT_S = process.env.AC_JWT_S || crypto.randomBytes(48).toString('base64');
process.env.AC_TK_S = process.env.AC_TK_S || process.env.AC_JWT_S;
process.env.AC_PW_BREACH_CHECK = 'false';
for (const k of ['AC_SMS_TWILIO_SID', 'AC_SMS_TWILIO_TOKEN', 'AC_SMS_TWILIO_FROM']) delete process.env[k];
const BASE = `http://127.0.0.1:${process.env.PORT}`;

const notify = require(path.join(BACKEND, 'services/notificationService.js'));
notify.sendEmail = async () => ({ sent: true });
notify.sendWhatsAppTo = async () => ({ sent: true });
require(path.join(BACKEND, 'services/pushNotifications.js'))._setSender(async (m) => ({ data: m.map(() => ({ status: 'ok' })) }));

const S = require(path.join(BACKEND, 'services/smsService.js'));
const texts = []; let optedOut = new Set();
S._setTransport(async ({ url, auth, form }) => {
  if (/twilio/.test(url)) {
    if (optedOut.has(form.To)) return { status: 400, json: { code: 21610, message: 'Attempt to send to unsubscribed recipient' } };
    texts.push({ provider: 'twilio', to: form.To, from: form.From || form.MessagingServiceSid, body: form.Body, auth });
    return { status: 201, json: { sid: `SM${crypto.randomBytes(16).toString('hex')}` } };
  }
  texts.push({ provider: 'vonage', to: form.to, from: form.from, body: form.text, key: form.api_key });
  return { status: 200, json: { messages: [{ status: '0', 'message-id': 'v-1' }] } };
});

const pool = require(path.join(BACKEND, 'db.js'));
const bcrypt = require(path.join(BACKEND, '..', 'node_modules', 'bcryptjs'));
const { provisionTenant } = require(path.join(BACKEND, 'services/tenantProvisioning.js'));
const { runReminders } = require(path.join(BACKEND, 'services/appointmentReminders.js'));
require(path.join(BACKEND, 'server.js'));

const results = [];
const check = (n, c) => results.push([n, !!c]);
const report = (err) => {
  let failed = 0;
  for (const [n, c] of results) { console.log(`  ${c ? 'ok  ' : 'FAIL'} ${n}`); if (!c) failed += 1; }
  if (err) { console.error(`\nSTOPPED: ${err.message || err}`); console.error(err); }
  else console.log(`\n${results.length - failed}/${results.length} checks passed.`);
  process.exit(err || failed ? 1 : 0);
};
const SID = `AC${'a1'.repeat(16)}`;

(async () => {
  // Phone numbers
  check('toE164: +44 kept', S.toE164('+44 7700 900123', 'GB') === '+447700900123');
  check('toE164: 00 → +', S.toE164('0049 1512 3456789', 'DE') === '+4915123456789');
  check('toE164: US 10 digits gets +1', S.toE164('(555) 201-3344', 'US') === '+15552013344');
  check('toE164: UK national 07… drops the 0', S.toE164('07700 900123', 'GB') === '+447700900123');
  check('toE164: Italy keeps the 0 of a landline', S.toE164('06 1234 5678', 'IT') === '+390612345678');
  check('toE164: no country, no +: refused', S.toE164('07700900123', null) === null);
  check('withStop adds the opt-out line once', S.withStop('Hi.') === 'Hi. Reply STOP to opt out.' && S.withStop('Reply STOP now') === 'Reply STOP now');

  for (let i = 0; i < 40; i++) { try { await fetch(BASE + '/health'); break; } catch { await new Promise((r) => setTimeout(r, 250)); } }
  const RUN = crypto.randomBytes(3).toString('hex');
  const A = await provisionTenant(pool, { name: `SMS Clinic ${RUN}`, timezone: 'UTC', country: 'GB' });
  const SA = (await pool.query('SELECT schema_name FROM control.tenants WHERE practice_id = $1', [A.practiceId])).rows[0].schema_name;
  const hash = await bcrypt.hash('A-Strong-Passphrase!23', 4);
  const mk = async (role) => {
    const email = `${role}.${RUN}@aureon-qa.net`;
    const { rows: [u] } = await pool.query(`INSERT INTO public.users (id,email,first_name,last_name,role,status,password_hash,practice_id,created_at)
      VALUES (gen_random_uuid(),$1,'Dora','Test',$2,'active',$3,$4,NOW()) RETURNING id`, [email, role, hash, A.practiceId]);
    if (role === 'doctor') await pool.query('INSERT INTO public.providers (id, first_name, last_name, email) VALUES ($1,$2,$3,$4) ON CONFLICT (id) DO NOTHING', [u.id, 'Dora', 'Test', email]);
    const r = await fetch(`${BASE}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: 'A-Strong-Passphrase!23' }) });
    const j = await r.json();
    return { id: u.id, token: j.token };
  };
  const doc = await mk('doctor'); const admin = await mk('admin'); const desk = await mk('receptionist');
  const api = (who, method, p, body) => fetch(`${BASE}/api${p}`, { method, headers: { Authorization: `Bearer ${who.token}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })
    .then(async (r) => ({ status: r.status, json: await r.json().catch(() => ({})) }));

  const patient = async (mrn, phone) => (await pool.query(
    `INSERT INTO ${SA}.patients (id, mrn, first_name, last_name, date_of_birth, phone, status) VALUES (gen_random_uuid(), $1, 'Pat', 'Patient', '1980-01-01', $2, 'active') RETURNING id`,
    [mrn, phone])).rows[0].id;
  const pOn = await patient(`ON-${RUN}`, '07700 900111');       // SMS on, number from the record (UK national format)
  const pOwn = await patient(`OWN-${RUN}`, '07700 900222');     // SMS on with its own number
  const pOff = await patient(`OFF-${RUN}`, '07700 900333');     // never switched SMS on
  const pStop = await patient(`STOP-${RUN}`, '+447700900444');  // replied STOP at the carrier
  await pool.query(`INSERT INTO ${SA}.notification_preferences (patient_id, channel_type, is_enabled, contact_info) VALUES
    ($1,'sms',true,NULL), ($2,'sms',true,'+447700900999'), ($3,'sms',true,NULL), ($1,'email',false,NULL), ($2,'email',false,NULL), ($3,'email',false,NULL), ($4,'email',false,NULL)`, [pOn, pOwn, pStop, pOff]);
  const appt = async (pid, hours) => (await pool.query(
    `INSERT INTO ${SA}.appointments (patient_id, provider_id, start_time, end_time, duration_minutes, status, appointment_type, timezone)
     VALUES ($1, $2, (now() + make_interval(hours => $3)) AT TIME ZONE 'UTC', (now() + make_interval(hours => $3) + interval '30 minutes') AT TIME ZONE 'UTC', 30, 'scheduled', 'Methadone review', 'UTC') RETURNING id`,
    [pid, doc.id, hours])).rows[0].id;
  await appt(pOn, 3); await appt(pOwn, 5); await appt(pOff, 6); const aStop = await appt(pStop, 7);
  optedOut = new Set(['+447700900444']);

  // No SMS account yet: nothing is texted, and nothing is claimed (so it goes once one is set up).
  await runReminders(pool, { practiceId: A.practiceId });
  check('no SMS account: no texts', texts.length === 0);
  check('...and no SMS claims left behind', (await pool.query(`SELECT count(*)::int n FROM ${SA}.reminder_deliveries WHERE channel = 'sms'`)).rows[0].n === 0);

  // Settings
  check('front desk cannot read the SMS settings', (await api(desk, 'GET', '/sms/config')).status === 403);
  const bad = await api(admin, 'PUT', '/sms/config', { provider: 'twilio', enabled: true, values: { account_sid: 'nope', auth_token: 'x', from: '+447700900000' } });
  check('a malformed Account SID is refused', bad.status === 400 && /Account SID/.test(bad.json.error));
  const saved = await api(admin, 'PUT', '/sms/config', { provider: 'twilio', enabled: true, values: { account_sid: SID, auth_token: 'tok-secret-123', from: '+447700900000' } });
  check('admin saves Twilio', saved.status === 200 && saved.json.enabled && saved.json.provider === 'twilio' && saved.json.active);
  check('the token is never returned, only "set"', saved.json.secretsSet.auth_token === true && !JSON.stringify(saved.json).includes('tok-secret-123'));
  const row = (await pool.query(`SELECT client_secret FROM ${SA}.vendor_integration_settings WHERE vendor_type = 'sms'`)).rows[0];
  check('the token is sealed at rest', row && row.client_secret && !row.client_secret.includes('tok-secret-123'));
  const again = await api(admin, 'PUT', '/sms/config', { provider: 'twilio', enabled: true, values: { account_sid: SID, auth_token: '', from: '+447700900000' } });
  check('saving with a blank token keeps the stored one', again.status === 200 && again.json.secretsSet.auth_token === true);
  check('staff can see that SMS is active', (await api(desk, 'GET', '/sms/status')).json.active === true);

  // Reminders
  const out = await runReminders(pool, { practiceId: A.practiceId });
  check(`the run had no failures (${JSON.stringify(out)})`, out.failed === 0);
  const t1 = texts.find((t) => t.to === '+447700900111');
  check('SMS-on patient texted at the record number, put in international form', !!t1 && t1.from === '+447700900000' && t1.auth.username === SID && t1.auth.password === 'tok-secret-123');
  check('the text says who and when, and the practice', t1 && /SMS Clinic/.test(t1.body) && /Dora Test/.test(t1.body) && /reminder of your appointment/.test(t1.body));
  check('...never the reason for the visit', texts.every((t) => !/Methadone/i.test(t.body)));
  check('...and ends with the opt-out line', t1 && /Reply STOP to opt out\.$/.test(t1.body));
  check("a patient's own SMS number wins over the record", texts.some((t) => t.to === '+447700900999') && !texts.some((t) => t.to === '+447700900222'));
  check('a patient who never switched SMS on gets no text', !texts.some((t) => t.to === '+447700900333'));
  const stopPref = (await pool.query(`SELECT is_enabled, opted_out_at FROM ${SA}.notification_preferences WHERE patient_id = $1 AND channel_type = 'sms'`, [pStop])).rows[0];
  check('a carrier STOP switches the patient\'s SMS off and records when', stopPref.is_enabled === false && stopPref.opted_out_at);
  check('...and its claim is kept, so it is not retried', (await pool.query(`SELECT count(*)::int n FROM ${SA}.reminder_deliveries WHERE appointment_id = $1 AND channel = 'sms'`, [aStop])).rows[0].n === 1);
  const before = texts.length;
  await runReminders(pool, { practiceId: A.practiceId });
  check('running again sends nothing twice', texts.length === before);

  // Switched off: nothing new goes, even for a newly due appointment.
  await api(admin, 'PUT', '/sms/config', { provider: 'twilio', enabled: false, values: { account_sid: SID, from: '+447700900000' } });
  await appt(pOn, 8);
  await runReminders(pool, { practiceId: A.practiceId });
  check('practice switched SMS off: no texts', texts.length === before);

  // Platform account (server env) when the practice has none switched on.
  process.env.AC_SMS_TWILIO_SID = `AC${'b2'.repeat(16)}`; process.env.AC_SMS_TWILIO_TOKEN = 'plat-token'; process.env.AC_SMS_TWILIO_FROM = 'MG' + 'c3'.repeat(16);
  await runReminders(pool, { practiceId: A.practiceId });
  const plat = texts.slice(before);
  check('the platform account is used when the practice has none switched on', plat.length === 1 && plat[0].auth.username === process.env.AC_SMS_TWILIO_SID && plat[0].from.startsWith('MG'));
  for (const k of ['AC_SMS_TWILIO_SID', 'AC_SMS_TWILIO_TOKEN', 'AC_SMS_TWILIO_FROM']) delete process.env[k];

  // Vonage and the test text
  const v = await api(admin, 'PUT', '/sms/config', { provider: 'vonage', enabled: true, values: { api_key: 'abcd1234', api_secret: 'vsecret', from: 'Clinic' } });
  check('admin switches to Vonage with a sender ID', v.status === 200 && v.json.provider === 'vonage' && v.json.secretsSet.api_secret);
  const tst = await api(admin, 'POST', '/sms/test', { to: '07700 900555' });
  const last = texts[texts.length - 1];
  check('test text goes through Vonage, number without the +', tst.status === 200 && last.provider === 'vonage' && last.to === '447700900555' && last.from === 'Clinic' && last.key === 'abcd1234');
  check('front desk cannot send a test', (await api(desk, 'POST', '/sms/test', { to: '+447700900555' })).status === 403);
  const noNum = await api(admin, 'POST', '/sms/test', { to: '12' });
  check('an unreadable number is refused with a clear message', noNum.status === 422 && noNum.json.code === 'bad_number');
  report();
})().catch(report);
