'use strict';
// US practices get no WhatsApp: Meta signs no HIPAA BAA. The server refuses to send or enable
// it and tells the apps to hide it; practices elsewhere are unchanged.
const path = require('path');
const crypto = require('crypto');

const BACKEND = path.join(__dirname, '..', '..');
process.env.PORT = process.env.TEST_PORT || '4896';
const BASE = `http://127.0.0.1:${process.env.PORT}`;

const pool = require(path.join(BACKEND, 'db.js'));
const bcrypt = require(path.join(BACKEND, '..', 'node_modules', 'bcryptjs'));
const { provisionTenant } = require(path.join(BACKEND, 'services/tenantProvisioning.js'));
const policy = require(path.join(BACKEND, 'services/whatsappPolicy.js'));
const notify = require(path.join(BACKEND, 'services/notificationService.js'));
require(path.join(BACKEND, 'server.js'));

const results = [];
const check = (n, c) => results.push([n, !!c]);
const call = async (method, url, { token, body } = {}) => {
  const r = await fetch(BASE + url, { method,
    headers: { 'Content-Type': 'application/json', 'X-AureonCare-Client': 'mobile', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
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

(async () => {
  for (let i = 0; i < 40; i++) { try { await fetch(BASE + '/health'); break; } catch { await new Promise((r) => setTimeout(r, 250)); } }
  const RUN = crypto.randomBytes(3).toString('hex');
  const PW = 'A-Strong-Passphrase!23';
  const hash = await bcrypt.hash(PW, 12);
  const practice = async (country) => {
    const t = await provisionTenant(pool, { name: `WA ${country} ${RUN}`, country });
    const email = `admin_${country}_${RUN}@example.com`;
    await pool.query(`INSERT INTO public.users (id,email,first_name,last_name,role,status,password_hash,practice_id,created_at)
      VALUES (gen_random_uuid(),$1,'A','Admin','admin','active',$2,$3,NOW())`, [email, hash, t.practiceId]);
    const r = await call('POST', '/api/auth/login', { body: { email, password: PW } });
    if (!r.body.token) throw new Error(`login: ${JSON.stringify(r.body)}`);
    return { ...t, schema: t.tenant.schema_name, token: r.body.token };
  };
  const US = await practice('US');
  const IE = await practice('IE');

  check('the policy knows US spellings', policy.isUSCountry('US') && policy.isUSCountry('United States') && policy.isUSCountry('usa') && !policy.isUSCountry('IE'));
  const onSchema = async (schema, fn) => {
    const c = await pool.connect();
    try { await c.query(`SET search_path TO ${schema}, public`); return await fn(c); } finally { await c.query('RESET search_path'); c.release(); }
  };
  check('a US practice\'s connection is not allowed WhatsApp', (await onSchema(US.schema, (c) => policy.whatsappAllowed(c))) === false);
  check('...an Irish one is', (await onSchema(IE.schema, (c) => policy.whatsappAllowed(c))) === true);

  const meUS = await call('GET', '/api/auth/me', { token: US.token });
  const meIE = await call('GET', '/api/auth/me', { token: IE.token });
  check(`the apps are told to hide WhatsApp for the US practice only (got ${meUS.body.whatsappAvailable}, ${meIE.body.whatsappAvailable})`,
    meUS.body.whatsappAvailable === false && meIE.body.whatsappAvailable === true);
  const connUS = await call('GET', '/api/whatsapp/connection', { token: US.token });
  check('the US practice\'s WhatsApp page says it is not available', connUS.status === 200 && connUS.body.usPractice === true && connUS.body.available === false);
  check('...and connecting a number is refused', (await call('POST', '/api/whatsapp/connection', { token: US.token, body: { phoneNumberId: '1', wabaId: '2', accessToken: 'x' } })).status === 403);
  const connIE = await call('GET', '/api/whatsapp/connection', { token: IE.token });
  check('the Irish practice\'s WhatsApp page works as before', connIE.status === 200 && connIE.body.usPractice === undefined);

  const nsUS = await call('GET', '/api/notification-settings', { token: US.token });
  const nsIE = await call('GET', '/api/notification-settings', { token: IE.token });
  check('staff notification settings offer no WhatsApp column in the US', nsUS.status === 200 && !nsUS.body.channels.some((c) => c.key === 'whatsapp'));
  check('...but do elsewhere', nsIE.status === 200 && nsIE.body.channels.some((c) => c.key === 'whatsapp'));

  const pid = crypto.randomUUID();
  await pool.query(`INSERT INTO ${US.schema}.patients (id, first_name, last_name, mrn, date_of_birth) VALUES ($1,'Pat','Ent',$2,'1980-01-01')`, [pid, `WA-${RUN}`]);
  check('turning on a US patient\'s WhatsApp alerts is refused', (await call('POST', `/api/notification-preferences/${pid}`, { token: US.token,
    body: { channel_type: 'whatsapp', is_enabled: true, contact_info: '+15551234567' } })).status === 403);
  const sent = await onSchema(US.schema, (c) => notify.sendWhatsAppTo('+15551234567', 'Reminder', null, c));
  check('a WhatsApp send for the US practice is skipped by the server', sent && sent.skipped === 'us_practice');
})().then(() => report(), report);
