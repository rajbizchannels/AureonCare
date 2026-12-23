// WhatsApp per practice, notify-only (migration 115).
//
// Proves: an admin connects the practice's OWN number (Meta checked, token stored encrypted, never
// returned); a number can't be claimed by two practices; non-admins can't connect. A colleague
// verifies their phone by sending "VERIFY <code>" to the practice number (signed webhook only);
// a new secure message then alerts them on WhatsApp WITHOUT any content, at most once per thread in
// 15 minutes; outside the 24-hour window only an approved template is used; STOP silences alerts;
// other inbound texts get one auto-reply; delivery statuses are recorded. Colleague messaging and
// the recipient lists stay inside the practice.

const path = require('path');
const crypto = require('crypto');

const BACKEND = path.join(__dirname, '..', '..');
process.env.PORT = process.env.TEST_PORT || '4893';
process.env.NODE_ENV = 'development';
process.env.AC_JWT_S = process.env.AC_JWT_S || crypto.randomBytes(48).toString('base64');
process.env.AC_TK_S = process.env.AC_TK_S || process.env.AC_JWT_S;
process.env.AC_PW_BREACH_CHECK = 'false';
process.env.FRONTEND_URL = 'https://app.example.test';
process.env.AC_MSG_KEY = process.env.AC_MSG_KEY || crypto.randomBytes(32).toString('base64');
process.env.AC_META_APP_SECRET = 'test-app-secret';
process.env.AC_WA_WEBHOOK_VERIFY_TOKEN = 'verify-me';
const BASE = `http://127.0.0.1:${process.env.PORT}`;

const pool = require(path.join(BACKEND, 'db.js'));
const bcrypt = require(path.join(BACKEND, '..', 'node_modules', 'bcryptjs'));
const { provisionTenant } = require(path.join(BACKEND, 'services/tenantProvisioning.js'));
const wa = require(path.join(BACKEND, 'services/practiceWhatsApp.js'));
const T = require(path.join(BACKEND, 'services/whatsappTemplates.js'));
const { withTenant } = require(path.join(BACKEND, 'db/tenantClient.js'));
process.env.AC_META_APP_ID = process.env.AC_META_APP_ID || '777000777';
require(path.join(BACKEND, 'server.js'));

// Fake Meta Graph API.
const sent = [];
let rejectToken = false;
let seq = 0;
const created = [];
wa.setTransport(async (method, p, { token, body } = {}) => {
  if (method === 'GET' && /^\d+$/.test(p)) {
    return rejectToken ? { ok: false, status: 401, body: { error: { message: 'Invalid OAuth access token' } } }
      : { ok: true, status: 200, body: { display_phone_number: '+44 20 7946 0000', verified_name: 'Alpha Clinic' } };
  }
  if (method === 'POST' && /subscribed_apps$/.test(p)) return { ok: true, status: 200, body: { success: true } };
  if (method === 'POST' && /\d+\/uploads$/.test(p)) return { ok: true, status: 200, body: { id: 'upload:abc' } };
  if (method === 'POST' && /^upload:/.test(p)) return { ok: true, status: 200, body: { h: 'example-handle' } };
  const same = method === 'POST' && /message_templates$/.test(p) && created.find((t) => t.name === body.name);
  if (same && same.category !== body.category) return { ok: false, status: 400, body: { error: { message: 'Invalid parameter', error_subcode: 2388026,
    error_user_msg: `The category ${body.category} doesn't match the one that's already associated with this template, ${same.category}.` } } };
  if (method === 'POST' && /^tpl\.\d+$/.test(p)) {
    const t = created.find((x) => x.id === p);
    if (!t || t.status === 'APPROVED') return { ok: false, status: 400, body: { error: { message: 'Cannot edit the category of an approved template' } } };
    Object.assign(t, body, { status: 'PENDING' }); return { ok: true, status: 200, body: { success: true } };
  }
  if (method === 'POST' && /message_templates$/.test(p) && created.some((t) => t.name === body.name)) return { ok: false, status: 400, body: { error: { message: 'Content in this language already exists', error_subcode: 2388024 } } };
  if (method === 'POST' && /message_templates$/.test(p)) { const id = `tpl.${++seq}`; created.push({ ...body, id, status: 'APPROVED' }); return { ok: true, status: 200, body: { id, status: 'PENDING' } }; }
  if (method === 'GET' && /message_templates$/.test(p)) return { ok: true, status: 200, body: { data: created.map((t) => ({ id: t.id, name: t.name, language: t.language, status: t.status, category: t.category })) } };
  if (method === 'POST' && /\/messages$/.test(p)) { sent.push({ token, ...body }); return { ok: true, status: 200, body: { messages: [{ id: `wamid.${++seq}` }] } }; }
  return { ok: false, status: 404, body: { error: { message: 'unexpected ' + p } } };
});

const results = [];
const check = (n, c) => results.push([n, !!c]);
const call = async (method, url, token, body, headers = {}) => {
  const r = await fetch(BASE + url, { method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}), ...headers },
    body: body === undefined ? undefined : (typeof body === 'string' ? body : JSON.stringify(body)) });
  const t = await r.text(); let b = null; try { b = JSON.parse(t); } catch { b = t; }
  return { status: r.status, body: b };
};
const hook = (payload, secret = 'test-app-secret') => {
  const raw = JSON.stringify(payload);
  const sig = 'sha256=' + crypto.createHmac('sha256', secret).update(raw).digest('hex');
  return call('POST', '/api/whatsapp-webhook', null, raw, { 'X-Hub-Signature-256': sig });
};
const inbound = (phoneId, from, text, id = crypto.randomUUID()) => ({ object: 'whatsapp_business_account', entry: [{ id: 'waba', changes: [{ field: 'messages',
  value: { messaging_product: 'whatsapp', metadata: { phone_number_id: phoneId }, messages: [{ id: `in.${id}`, from, type: 'text', text: { body: text } }] } }] }] });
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
    const staff = {};
    for (const role of ['admin', 'doctor']) {
      const email = `wa_${role}_${label.toLowerCase()}_${RUN}@example.com`;
      const { rows: [u] } = await pool.query(`INSERT INTO public.users (id,email,first_name,last_name,role,status,password_hash,practice_id,created_at)
        VALUES (gen_random_uuid(),$1,'Sam',$2,$3,'active',$4,$5,NOW()) RETURNING id`, [email, label, role, await bcrypt.hash(PW, 12), t.practiceId]);
      staff[role] = { id: u.id, token: (await call('POST', '/api/auth/login', null, { email, password: PW })).body.token };
    }
    const patient = crypto.randomUUID();
    await pool.query(`INSERT INTO ${t.tenant.schema_name}.patients (id, first_name, last_name, mrn, date_of_birth) VALUES ($1,'Pat',$2,$3,'1980-01-01')`,
      [patient, label, `MRN-WA-${label}-${RUN}`]);
    return { ...t, schema: t.tenant.schema_name, ...staff, patient };
  };
  const A = await mkPractice('Alpha');
  const B = await mkPractice('Beta');
  const PHONE_ID = String(100000000 + Math.floor(Math.random() * 899999999));
  const TOKEN = 'EAAG' + crypto.randomBytes(24).toString('hex');

  // ── connecting ──────────────────────────────────────────────────────────────────────────────
  check('a doctor (not admin) cannot connect a number', (await call('POST', '/api/whatsapp/connection', A.doctor.token, { phoneNumberId: PHONE_ID, accessToken: TOKEN })).status === 403);
  rejectToken = true;
  const bad = await call('POST', '/api/whatsapp/connection', A.admin.token, { phoneNumberId: PHONE_ID, accessToken: TOKEN });
  check(`details Meta rejects are refused (got ${bad.status} ${bad.body && bad.body.code})`, bad.status === 400 && bad.body.code === 'meta_rejected');
  rejectToken = false;
  const con = await call('POST', '/api/whatsapp/connection', A.admin.token, { phoneNumberId: PHONE_ID, wabaId: '200000000001', accessToken: TOKEN });
  check(`the admin connects the practice's own number (got ${con.status})`, con.status === 200 && con.body.connected && con.body.mode === 'notify_only' && con.body.verifiedName === 'Alpha Clinic');
  const row = (await pool.query('SELECT * FROM public.practice_whatsapp WHERE practice_id = $1', [A.practiceId])).rows[0];
  check('...the token is stored encrypted', row && !row.token_ciphertext.includes(TOKEN.slice(4, 20)));
  const got = await call('GET', '/api/whatsapp/connection', A.admin.token);
  check('...and never returned', got.status === 200 && !JSON.stringify(got.body).includes(TOKEN) && got.body.connected);
  // One-click: AureonCare creates its two messages in the practice's own WhatsApp account.
  const expectNames = ['aureoncare_connection_check', 'aureoncare_message_alert', ...T.KEYS.map((k) => wa.catalogueName(k))].sort().join(',');
  check(`...AureonCare's messages, all ${T.KEYS.length} catalogue ones included, are created in the practice's WhatsApp account, as Utility`,
    created.map((t) => t.name).sort().join(',') === expectNames && created.every((t) => t.category === 'UTILITY' && t.language === 'en'));
  const tele = created.find((t) => t.name === wa.catalogueName('telehealth_session'));
  const btn = created.find((t) => t.name === wa.catalogueName('appointment_reminder_buttons'));
  check('...with the video link\'s example image and the reminder\'s buttons',
    tele && tele.components[0].type === 'HEADER' && tele.components[0].example.header_handle[0] === 'example-handle'
    && btn && btn.components.some((c) => c.type === 'BUTTONS' && c.buttons.length === 3));
  check('...the general notice is created under its Utility name', created.some((t) => t.name === 'aureoncare_account_notice'));
  check('...the alert template is chosen automatically', got.body.templateName === 'aureoncare_message_alert' && got.body.templateLanguage === 'en');
  check('...and their review status is shown', got.body.templates && got.body.templates.alert.status === 'approved' && got.body.templates.test.status === 'approved');
  const again = await call('POST', '/api/whatsapp/connection/templates', A.admin.token);
  check(`"Set up again" works (got ${again.status})`, again.status === 200 && again.body.templates && again.body.templates.alert.status === 'approved');
  check('...and a doctor cannot run it', (await call('POST', '/api/whatsapp/connection/templates', A.doctor.token)).status === 403);

  // ── an alert already in the account as Marketing (Meta: "The category UTILITY doesn't match …") ──
  const alertTpl = created.find((t) => t.name === 'aureoncare_message_alert');
  Object.assign(alertTpl, { category: 'MARKETING', status: 'REJECTED' });
  let fixr = await call('POST', '/api/whatsapp/connection/templates', A.admin.token);
  check(`a rejected Marketing alert has its category changed to Utility (got ${fixr.status} ${JSON.stringify(fixr.body.problems || '')})`,
    fixr.status === 200 && fixr.body.ok && alertTpl.category === 'UTILITY' && alertTpl.status === 'PENDING' && fixr.body.alertName === 'aureoncare_message_alert');
  Object.assign(alertTpl, { category: 'MARKETING', status: 'APPROVED' });
  fixr = await call('POST', '/api/whatsapp/connection/templates', A.admin.token);
  const repl = created.find((t) => t.name === 'aureoncare_secure_message_notice');
  check(`an approved Marketing alert is replaced by a Utility one, with no error (got ${JSON.stringify(fixr.body.problems || '')})`,
    fixr.status === 200 && fixr.body.ok && repl && repl.category === 'UTILITY' && fixr.body.alertName === 'aureoncare_secure_message_notice');
  const after = await call('GET', '/api/whatsapp/connection', A.admin.token);
  check('...alerts now use it, the page shows its status, and it is not shown as "your own template"',
    after.body.templateName === 'aureoncare_secure_message_notice' && after.body.templates.alert.name === 'aureoncare_secure_message_notice'
    && after.body.templates.alert.status === 'approved' && after.body.usingOwnAlertTemplate === false && !after.body.lastError);
  const rerun = await call('POST', '/api/whatsapp/connection/templates', A.admin.token);
  check('..."Set up again" later stays on the replacement', rerun.body.ok && rerun.body.alertName === 'aureoncare_secure_message_notice'
    && created.filter((t) => t.name === 'aureoncare_secure_message_notice').length === 1);
  const cat = got.body.templates && got.body.templates.catalogue;
  check('the page lists every catalogue message, all chosen until the practice picks, with its status',
    Array.isArray(cat) && cat.length === T.KEYS.length && cat.every((c) => c.selected && c.status === 'approved' && c.label && c.use));
  check('Meta errors read as plain advice', /not finished approving/.test(wa.friendlySendError('(#132001) Template name does not exist in the translation'))
    && /no approved template called "hello_world" in language "en_US".*Leave "Advanced" empty/.test(wa.friendlySendError('(#132001) Template name does not exist in the translation', { name: 'hello_world', language: 'en_US' }))
    && !/approved template called/.test(wa.friendlySendError('(#100) Object with ID does not exist'))
    && /payment method/.test(wa.friendlySendError('(#131042) Business eligibility payment issue')));
  const taken = await call('POST', '/api/whatsapp/connection', B.admin.token, { phoneNumberId: PHONE_ID, accessToken: TOKEN });
  check(`another practice cannot claim the same number (got ${taken.status})`, taken.status === 409);
  check('another practice sees no connection', (await call('GET', '/api/whatsapp/connection', B.admin.token)).body.connected === false);
  // Test message (checking the connection; Meta App Review video).
  const before = sent.length;
  check('a doctor cannot send a test message', (await call('POST', '/api/whatsapp/connection/test', A.doctor.token, { to: '+49 176 1234567' })).status === 403);
  const tm = await call('POST', '/api/whatsapp/connection/test', A.admin.token, { to: '+49 176 1234567' });
  const last = sent.at(-1);
  check(`the admin sends AureonCare's own check message to the number typed in (got ${tm.status})`, tm.status === 200 && tm.body.sent === true
    && /^wamid\./.test(tm.body.messageId) && sent.length === before + 1 && last.to === '491761234567' && last.type === 'template'
    && last.template.name === 'aureoncare_connection_check' && last.template.language.code === 'en' && last.token === TOKEN);
  check('...and the reply masks the number', tm.body.to.endsWith('4567') && !tm.body.to.includes('1761'));
  const tm2 = await call('POST', '/api/whatsapp/connection/test', A.admin.token, { to: '+49 176 1234567', templateName: 'welcome2aureoncare', language: 'en_US' });
  check('a template the practice created can be used', tm2.status === 200 && sent.at(-1).template.name === 'welcome2aureoncare');
  check('a bad number or template name is refused, nothing sent', (await call('POST', '/api/whatsapp/connection/test', A.admin.token, { to: '12' })).status === 400
    && (await call('POST', '/api/whatsapp/connection/test', A.admin.token, { to: '+4917612345', templateName: 'Hello World!' })).status === 400 && sent.length === before + 2);
  check('a practice with no number connected cannot send', (await call('POST', '/api/whatsapp/connection/test', B.admin.token, { to: '+4917612345' })).status === 409);
  sent.splice(before);

  // ── AureonCare's messages from the practice's own number ───────────────────────────────────
  const vars = ['Pat', 'Dr. Maya Patel', 'Monday, 7 December 2026', '10:30 AM'];
  const viaA = (tpl) => withTenant(pool, A.schema, (db) => wa.sendCatalogue(db, '+49 176 1234567', tpl));
  const r1 = await viaA({ key: 'appointment_reminder', vars });
  const m1 = sent.at(-1);
  check('a chosen message goes out from the practice\'s own number, under its name in that account',
    r1 && r1.sent && r1.via === 'practice' && m1.token === TOKEN && m1.template.name === 'aureoncare_appointment_reminder'
    && m1.template.language.code === 'en' && m1.template.components[0].parameters.length === 4);
  check('a doctor cannot change the choice', (await call('PUT', '/api/whatsapp/connection/templates', A.doctor.token, { keys: [] })).status === 403);
  const pick = await call('PUT', '/api/whatsapp/connection/templates', A.admin.token, { keys: ['appointment_reminder', 'not_a_template'] });
  check(`the admin picks which messages to use (got ${pick.status})`, pick.status === 200 && pick.body.keys.join(',') === 'appointment_reminder'
    && pick.body.templates.catalogue.filter((c) => c.selected).map((c) => c.key).join(',') === 'appointment_reminder');
  const n = sent.length;
  check('a message not chosen is left to AureonCare\'s number', (await viaA({ key: 'appointment_cancelled', vars })) === null && sent.length === n);
  const r2 = await viaA({ key: 'appointment_reminder_buttons', vars, buttonPayloads: ['ac1:c:x', 'ac1:r:x', 'ac1:x:x'] });
  check('a button version not chosen falls back to the plain one', r2 && r2.sent && sent.at(-1).template.name === 'aureoncare_appointment_reminder');
  check('a practice with no number of its own uses AureonCare\'s', (await withTenant(pool, B.schema, (db) => wa.sendCatalogue(db, '+49 176 1234567', { key: 'appointment_reminder', vars }))) === null);
  const all = await call('PUT', '/api/whatsapp/connection/templates', A.admin.token, { keys: T.KEYS });
  check('choosing them all again works', all.status === 200 && all.body.keys.length === T.KEYS.length);
  // The daily job: a message missing from a connected practice's account is created again; nothing else is.
  const gone = created.findIndex((t) => t.name === 'aureoncare_lab_order_new');
  created.splice(gone, 1);
  const before2 = created.length;
  const sync = await wa.syncAllPractices(pool);
  check(`the daily job re-creates only what is missing (${JSON.stringify(sync)})`, created.length === before2 + 1 && created.at(-1).name === 'aureoncare_lab_order_new' && sync.created >= 1);
  sent.splice(before);
  check('two-way relay is refused for now', (await call('PATCH', '/api/whatsapp/connection', A.admin.token, { mode: 'relay' })).status === 400);

  // ── webhook ─────────────────────────────────────────────────────────────────────────────────
  const ch = await fetch(`${BASE}/api/whatsapp-webhook?hub.mode=subscribe&hub.verify_token=verify-me&hub.challenge=12345`);
  check("Meta's subscription check is answered", ch.status === 200 && (await ch.text()) === '12345');
  check('...but not with a wrong verify token', (await fetch(`${BASE}/api/whatsapp-webhook?hub.mode=subscribe&hub.verify_token=nope&hub.challenge=1`)).status === 403);
  check('an unsigned/forged delivery is rejected', (await hook(inbound(PHONE_ID, '447700900001', 'hi'), 'wrong-secret')).status === 401);

  // ── verification ────────────────────────────────────────────────────────────────────────────
  const v = await call('POST', '/api/whatsapp/me/verify', A.doctor.token);
  check(`a colleague gets a verification code and wa.me link (got ${v.status})`, v.status === 200 && /^\d{6}$/.test(v.body.code) && /^https:\/\/wa\.me\/442079460000\?text=VERIFY%20\d{6}$/.test(v.body.link));
  check('...B has no WhatsApp, so verification is refused there', (await call('POST', '/api/whatsapp/me/verify', B.doctor.token)).status === 409);
  sent.length = 0;
  await hook(inbound(PHONE_ID, '447700900001', 'VERIFY 000000'));
  check('a wrong code does not verify', !(await call('GET', '/api/whatsapp/me', A.doctor.token)).body.verified && sent.length === 1);
  const vin = await hook(inbound(PHONE_ID, '447700900001', `verify ${v.body.code}`, 'dup-1'));
  const me = (await call('GET', '/api/whatsapp/me', A.doctor.token)).body;
  check(`the right code from the phone verifies it (got ${vin.status})`, me.verified && me.phone && !me.phone.includes('900001') && sent.length === 2 && /verified/.test(sent[1].text.body));
  const prefs = async () => (await pool.query('SELECT preferences FROM public.users WHERE id = $1', [A.doctor.id])).rows[0].preferences || {};
  const p1 = await prefs();
  check(`...and becomes their WhatsApp number in My Preferences, notifications on (${JSON.stringify(p1)})`, p1.whatsappNumber === '+447700900001' && p1.whatsappNotifications === true);
  await hook(inbound(PHONE_ID, '447700900001', `verify ${v.body.code}`, 'dup-1'));
  check("Meta's retries of a delivery are processed once", sent.length === 2);
  check('the event log keeps no message text', (await pool.query(`SELECT count(*)::int n FROM ${A.schema}.whatsapp_events WHERE error ILIKE '%verify%'`)).rows[0].n === 0);

  // ── alerts ──────────────────────────────────────────────────────────────────────────────────
  sent.length = 0;
  const SECRET_TEXT = 'Biopsy result: malignant';
  const th = await call('POST', '/api/messages/threads', A.admin.token, { subject: 'Results', body: SECRET_TEXT, participants: [{ kind: 'user', id: A.doctor.id }] });
  check(`a new secure message alerts the colleague on WhatsApp (got ${th.status}, ${sent.length} sent)`, th.status === 201 && sent.length === 1 && sent[0].to === '447700900001' && sent[0].token === TOKEN);
  check('...with no content from the message', !JSON.stringify(sent).includes('Biopsy') && !JSON.stringify(sent).includes('Results') && /new secure message from Alpha/.test(sent[0].text.body));
  await call('POST', `/api/messages/threads/${th.body.id}/messages`, A.admin.token, { body: 'And another thing' });
  check('...only once per thread in 15 minutes', sent.length === 1);
  await call('POST', `/api/messages/threads/${th.body.id}/messages`, A.doctor.token, { body: 'Thanks' });
  check('the sender is never alerted about their own message', sent.length === 1);

  await pool.query(`UPDATE ${A.schema}.whatsapp_contacts SET last_inbound_at = now() - interval '2 days'`);
  await pool.query(`DELETE FROM ${A.schema}.whatsapp_events WHERE kind = 'message_alert'`);
  // As if AureonCare's alert template could not be created: no template at all.
  await pool.query('UPDATE public.practice_whatsapp SET template_name = NULL, template_language = NULL WHERE practice_id = $1', [A.practiceId]);
  await call('POST', `/api/messages/threads/${th.body.id}/messages`, A.admin.token, { body: 'Outside the window' });
  check('outside the 24-hour window with no template: nothing is sent', sent.length === 1
    && (await pool.query(`SELECT count(*)::int n FROM ${A.schema}.whatsapp_events WHERE kind = 'message_alert' AND status = 'skipped'`)).rows[0].n === 1);
  const tpl = await call('PATCH', '/api/whatsapp/connection', A.admin.token, { templateName: 'new_secure_message', templateLanguage: 'en_GB' });
  check(`the admin sets the approved alert template (got ${tpl.status})`, tpl.status === 200 && tpl.body.templateName === 'new_secure_message');
  await pool.query(`DELETE FROM ${A.schema}.whatsapp_events WHERE kind = 'message_alert'`);
  await call('POST', `/api/messages/threads/${th.body.id}/messages`, A.admin.token, { body: 'Template time' });
  check('...then outside the window the template is used', sent.length === 2 && sent[1].type === 'template' && sent[1].template.name === 'new_secure_message'
    && sent[1].template.language.code === 'en_GB' && !JSON.stringify(sent[1]).includes('Template time'));

  // Statuses
  await hook({ object: 'whatsapp_business_account', entry: [{ changes: [{ field: 'messages', value: { metadata: { phone_number_id: PHONE_ID },
    statuses: [{ id: 'wamid.' + seq, status: 'delivered' }] } }] }] });
  check('delivery statuses are recorded', (await pool.query(`SELECT status FROM ${A.schema}.whatsapp_events WHERE wa_message_id = $1`, ['wamid.' + seq])).rows[0].status === 'delivered');

  // Patient participant (verified directly) is alerted too
  await pool.query(`INSERT INTO ${A.schema}.whatsapp_contacts (person_kind, person_id, phone_e164, verified_at, opted_in_at, last_inbound_at) VALUES ('patient',$1,'+447700900002',now(),now(),now())`, [A.patient]);
  const pth = await call('POST', '/api/messages/threads', A.doctor.token, { subject: 'Your appointment', body: 'Hello', patientId: A.patient, participants: [{ kind: 'patient', id: A.patient }] });
  check(`a verified patient is alerted about a message to them (got ${pth.status})`, pth.status === 201 && sent.some((m) => m.to === '447700900002'));

  // Patients must accept the risk notice before verifying; the accepted version is recorded.
  const pat2 = crypto.randomUUID();
  await pool.query(`INSERT INTO ${A.schema}.patients (id, first_name, last_name, mrn, date_of_birth) VALUES ($1,'Pia','Alpha',$2,'1990-01-01')`, [pat2, `MRN-WA2-${RUN}`]);
  const st = await withTenant(pool, A.schema, (db) => wa.contactStatus(pool, db, A.practiceId, { kind: 'patient', id: pat2 }));
  check('a patient is shown the WhatsApp risk notice (Meta, visible on the phone, no content, STOP)', st.notice && st.notice.points.length === 5
    && /Meta/.test(st.notice.points[0]) && /notifications/.test(st.notice.points[1]) && /STOP/.test(st.notice.points[4]) && !st.noticeAccepted);
  let refused = null;
  try { await withTenant(pool, A.schema, (db) => wa.startVerification(pool, db, A.practiceId, { kind: 'patient', id: pat2 })); } catch (e) { refused = e.code; }
  check('...and cannot get a code without accepting it', refused === 'notice_required');
  const pv = await withTenant(pool, A.schema, (db) => wa.startVerification(pool, db, A.practiceId, { kind: 'patient', id: pat2 }, { acknowledgedNotice: wa.NOTICE_VERSION }));
  const rec = (await pool.query(`SELECT notice_version, notice_accepted_at FROM ${A.schema}.whatsapp_contacts WHERE person_kind = 'patient' AND person_id = $1`, [pat2])).rows[0];
  check('...accepting it gives a code and records which notice was accepted, and when', /^\d{6}$/.test(pv.code) && rec.notice_version === wa.NOTICE_VERSION && rec.notice_accepted_at);
  check('staff are not asked to accept the patient notice', (await call('GET', '/api/whatsapp/me', A.doctor.token)).body.notice === null);

  // STOP, auto-reply
  sent.length = 0;
  await hook(inbound(PHONE_ID, '447700900001', 'STOP'));
  check('STOP opts out and is confirmed', (await call('GET', '/api/whatsapp/me', A.doctor.token)).body.optedOut && sent.length === 1);
  check('...and switches WhatsApp notifications off in My Preferences, keeping the number', (await prefs()).whatsappNotifications === false && (await prefs()).whatsappNumber === '+447700900001');
  await pool.query(`DELETE FROM ${A.schema}.whatsapp_events WHERE kind = 'message_alert'`);
  await call('POST', `/api/messages/threads/${th.body.id}/messages`, A.admin.token, { body: 'After stop' });
  check('...and no more alerts are sent', sent.length === 1);
  await hook(inbound(PHONE_ID, '447700900003', 'Can I get my results?'));
  await hook(inbound(PHONE_ID, '447700900003', 'Hello??'));
  check('other texts get one notify-only auto-reply with the emergency note', sent.length === 2 && /not read/.test(sent[1].text.body) && /emergency/.test(sent[1].text.body));
  await hook(inbound(PHONE_ID, '447700900001', 'START'));
  check('START turns alerts back on', !(await call('GET', '/api/whatsapp/me', A.doctor.token)).body.optedOut);
  check('...and back on in My Preferences', (await prefs()).whatsappNotifications === true);
  const off = await call('PATCH', '/api/whatsapp/me', A.doctor.token, { notifyMessages: false });
  check('a person can turn their alerts off', off.status === 200 && off.body.notifyMessages === false);

  // ── within a practice only ──────────────────────────────────────────────────────────────────
  const recB = await call('GET', '/api/messages/recipients?q=Sam', B.admin.token);
  const ids = ((recB.body && recB.body.staff) || []).map((s) => s.id);
  check(`the staff directory lists only the practice's own colleagues (got ${recB.status})`, recB.status === 200 && ids.includes(B.doctor.id) && !ids.includes(A.doctor.id) && !ids.includes(A.admin.id));
  const cross = await call('POST', '/api/messages/threads', B.admin.token, { subject: 'x', body: 'y', participants: [{ kind: 'user', id: A.doctor.id }] });
  check(`a doctor cannot message a doctor of another practice (got ${cross.status})`, cross.status === 400);
  const ct = await call('GET', `/api/messages/care-team?patientId=${B.patient}`, B.admin.token);
  const ctIds = (Array.isArray(ct.body) ? ct.body : []).map((u) => u.id);
  check(`a patient's care team is the practice's own staff (got ${ct.status})`, ct.status === 200 && ctIds.includes(B.admin.id) && !ctIds.includes(A.admin.id));

  // ── a practice on its OWN Meta app ──────────────────────────────────────────────────────────
  const B_PHONE = String(100000000 + Math.floor(Math.random() * 899999999));
  const B_SECRET = crypto.randomBytes(16).toString('hex');
  check('an app secret in the wrong format is refused', (await call('POST', '/api/whatsapp/connection', B.admin.token,
    { phoneNumberId: B_PHONE, accessToken: TOKEN + 'b', appSecret: 'nope' })).status === 400);
  const ownApp = await call('POST', '/api/whatsapp/connection', B.admin.token, { phoneNumberId: B_PHONE, accessToken: TOKEN + 'b', appSecret: B_SECRET });
  check(`a practice connects with its own Meta app (got ${ownApp.status})`, ownApp.status === 200 && ownApp.body.ownApp && /^[0-9a-f]{48}$/.test(ownApp.body.webhookVerifyToken)
    && !JSON.stringify(ownApp.body).includes(B_SECRET));
  const bInfo = (await call('GET', '/api/whatsapp/connection', B.admin.token)).body;
  check('...and is shown the webhook URL and its verify token', bInfo.webhookUrl === 'https://app.example.test/api/whatsapp-webhook' && bInfo.webhookVerifyToken === ownApp.body.webhookVerifyToken);
  const bCh = await fetch(`${BASE}/api/whatsapp-webhook?hub.mode=subscribe&hub.verify_token=${ownApp.body.webhookVerifyToken}&hub.challenge=777`);
  check("Meta's subscription check passes with the practice's own verify token", bCh.status === 200 && (await bCh.text()) === '777');
  const bv = await call('POST', '/api/whatsapp/me/verify', B.doctor.token);
  sent.length = 0;
  const viaOwn = await hook(inbound(B_PHONE, '447700900009', `VERIFY ${bv.body.code}`), B_SECRET);
  check(`a delivery signed with the practice's own app secret is accepted (got ${viaOwn.status})`, viaOwn.status === 200
    && (await call('GET', '/api/whatsapp/me', B.doctor.token)).body.verified && sent.length === 1 && sent[0].token === TOKEN + 'b');
  await pool.query(`UPDATE public.practice_whatsapp SET mode = 'notify_only' WHERE practice_id = $1`, [A.practiceId]);
  const spoof = await hook({ object: 'whatsapp_business_account', entry: [
    { changes: [{ field: 'messages', value: { metadata: { phone_number_id: B_PHONE }, messages: [{ id: 'in.x1', from: '447700900010', type: 'text', text: { body: 'hi' } }] } }] },
    { changes: [{ field: 'messages', value: { metadata: { phone_number_id: PHONE_ID }, messages: [{ id: 'in.x2', from: '447700900001', type: 'text', text: { body: 'STOP' } }] } }] },
  ] }, B_SECRET);
  check("...but that secret cannot speak for another practice's number", spoof.status === 200 && spoof.body.ignored === 1
    && !(await call('GET', '/api/whatsapp/me', A.doctor.token)).body.optedOut);

  // ── off / disconnect ────────────────────────────────────────────────────────────────────────
  check('the admin can disconnect', (await call('DELETE', '/api/whatsapp/connection', A.admin.token)).body.disconnected === true
    && (await call('GET', '/api/whatsapp/connection', A.admin.token)).body.connected === false);
  report();
})().catch(report);
