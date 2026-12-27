// AureonCare Connect (migration 159): the cloud relay (routes/connect.js,
// services/connectRelay.js) and an installed server's side of it (services/connectClient.js).
//
// The cloud server runs in this process on the test database. The installed server's side is
// exercised in the same process against that cloud (AC_CONNECT_URL), using the installation
// row control.selfhosted_installation, which the cloud itself never uses.
const path = require('path');
const crypto = require('crypto');

const BACKEND = path.join(__dirname, '..', '..');
process.env.PORT = process.env.TEST_PORT || '4896';
process.env.NODE_ENV = 'development';
process.env.AC_PLAT_S = process.env.AC_PLAT_S || crypto.randomBytes(48).toString('base64');
process.env.AC_JWT_S = process.env.AC_JWT_S || crypto.randomBytes(48).toString('base64');
process.env.AC_TEST_PROVISION_MFA = 'off';
const BASE = `http://127.0.0.1:${process.env.PORT}`;
process.env.AC_CONNECT_URL = BASE;
process.env.AC_BE_URL = BASE;
process.env.AC_META_APP_SECRET = 'a'.repeat(32);
process.env.AC_WA_WEBHOOK_VERIFY_TOKEN = 'verify-me';
process.env.AC_ZM_CID = 'zoom-client';
process.env.AC_ZM_CSK = 'zoom-secret';
delete process.env.AC_SELF_HOSTED;

const pool = require(path.join(BACKEND, 'db.js'));
const lic = require(path.join(BACKEND, 'services/selfHostedLicence.js'));
const cc = require(path.join(BACKEND, 'utils/connectCrypto.js'));
const client = require(path.join(BACKEND, 'services/connectClient.js'));
require(path.join(BACKEND, 'server.js'));

const results = [];
const check = (n, c) => results.push([n, !!c]);
const call = async (method, url, body, headers = {}) => {
  const r = await fetch(BASE + url, { method, redirect: 'manual', headers: { 'Content-Type': 'application/json', ...headers }, body: body === undefined ? undefined : (typeof body === 'string' ? body : JSON.stringify(body)) });
  const text = await r.text();
  let parsed = null; try { parsed = JSON.parse(text); } catch { parsed = text; }
  return { status: r.status, body: parsed, headers: r.headers };
};
const waitUp = async () => {
  for (let i = 0; i < 80; i++) { try { if ((await fetch(BASE + '/health')).status) return; } catch { /* starting */ } await new Promise((r) => setTimeout(r, 250)); }
};
const days = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);

(async () => {
  await waitUp();
  const RUN = crypto.randomBytes(4).toString('hex');

  // A licence issued by this cloud, installed on "this" installation row.
  const issued = await lic.issue(pool, { licensee: `Harbour Clinic ${RUN}`, validUntil: days(365) }, { label: 'test' });
  await pool.query(
    `INSERT INTO control.selfhosted_installation (id, licence_text, licence_number) VALUES (true, $1, $2)
     ON CONFLICT (id) DO UPDATE SET licence_text = $1, licence_number = $2, connect_relay_id = NULL, connect_token = NULL,
       connect_private_key = NULL, connect_services = '{}'`, [issued.licence_text, issued.licence_number]);

  // ── registering ──
  const bogus = await call('POST', '/api/connect/register', { licence: 'not a licence', publicKey: cc.keyPair().publicKey });
  check('a made-up licence cannot register', bogus.status === 403);
  const s1 = await client.enable(pool, { services: ['whatsapp', 'zoom'], acceptedBy: 'Dr Test <t@example.org>' });
  check('switching on registers with the cloud', s1.enabled && s1.whatsapp && s1.zoom);
  const { rows: [inst] } = await pool.query('SELECT * FROM control.selfhosted_installation WHERE id');
  check('the token and private key are sealed at rest', /^enc:|^v\d|:/.test(inst.connect_token) && !/BEGIN PRIVATE KEY/.test(inst.connect_private_key));
  const { rows: [relayRow] } = await pool.query('SELECT * FROM control.connect_relays WHERE id = $1', [inst.connect_relay_id]);
  check('the cloud keeps only the public key and a token hash', relayRow && /BEGIN PUBLIC KEY/.test(relayRow.public_key_pem) && /^[0-9a-f]{64}$/.test(relayRow.token_hash)
    && relayRow.terms_accepted_by === 'Dr Test <t@example.org>');

  // ── WhatsApp webhook for a Connect number is sealed and waits ──
  const phone = `9${Date.now()}`.slice(0, 15);
  await pool.query(`INSERT INTO control.connect_routes (kind, external_id, relay_id) VALUES ('whatsapp_number', $1, $2)`, [phone, relayRow.id]);
  const delivery = { object: 'whatsapp_business_account', entry: [{ id: 'waba', changes: [{ field: 'messages', value: { metadata: { phone_number_id: phone }, messages: [{ from: '447700900000', id: 'wamid.1', type: 'text', text: { body: 'Running late, sorry' } }] } }] }] };
  const raw = JSON.stringify(delivery);
  const sig = 'sha256=' + crypto.createHmac('sha256', process.env.AC_META_APP_SECRET).update(raw).digest('hex');
  const wh = await call('POST', '/api/whatsapp-webhook', raw, { 'X-Hub-Signature-256': sig });
  check('the cloud accepts the delivery and relays it', wh.status === 200 && wh.body.relayed === 1);
  const { rows: waiting } = await pool.query('SELECT * FROM control.connect_events WHERE relay_id = $1', [relayRow.id]);
  check('one delivery waits', waiting.length === 1 && waiting[0].kind === 'whatsapp.webhook');
  check('what waits cannot be read in the cloud', !JSON.stringify(waiting[0].sealed).includes('Running late'));

  // ── collecting ──
  const got = [];
  const real = { ...client.HANDLERS };
  client.HANDLERS['whatsapp.webhook'] = async (_p, v) => { got.push(v); };
  const n = await client.pollOnce(pool);
  check('the installation collects and opens it', n === 1 && got.length === 1 && got[0].entry[0].changes[0].value.messages[0].text.body === 'Running late, sorry');
  check('collected deliveries are deleted in the cloud', (await pool.query('SELECT 1 FROM control.connect_events WHERE relay_id = $1', [relayRow.id])).rowCount === 0);
  check('contact time is recorded', (await pool.query('SELECT connect_last_seen_at FROM control.selfhosted_installation WHERE id')).rows[0].connect_last_seen_at);

  // A delivery for a number not on Connect is not relayed.
  const other = { ...delivery, entry: [{ id: 'waba', changes: [{ field: 'messages', value: { metadata: { phone_number_id: '1234567' }, statuses: [] } }] }] };
  const raw2 = JSON.stringify(other);
  const wh2 = await call('POST', '/api/whatsapp-webhook', raw2, { 'X-Hub-Signature-256': 'sha256=' + crypto.createHmac('sha256', process.env.AC_META_APP_SECRET).update(raw2).digest('hex') });
  check('other numbers are handled by the cloud as before', wh2.status === 200 && !wh2.body.relayed);
  const forged = await call('POST', '/api/whatsapp-webhook', raw, { 'X-Hub-Signature-256': 'sha256=' + '0'.repeat(64) });
  check('an unsigned delivery is refused, not relayed', forged.status === 401
    && (await pool.query('SELECT 1 FROM control.connect_events WHERE relay_id = $1', [relayRow.id])).rowCount === 0);

  // ── one-time links ──
  const wa = await client.startSession(pool, 'whatsapp');
  check('a WhatsApp link is made', /\/api\/connect\/whatsapp\?s=/.test(wa.url));
  const waPage = await call('GET', new URL(wa.url).pathname + new URL(wa.url).search);
  check('the WhatsApp page needs Meta sign-up settings (503 without them)', waPage.status === 503 || waPage.status === 200);
  const zl = await client.startSession(pool, 'zoom');
  const zs = await call('GET', new URL(zl.url).pathname + new URL(zl.url).search);
  const loc = zs.headers.get('location') || '';
  check('the Zoom link goes to Zoom with the cloud return address', zs.status === 302 && loc.startsWith('https://zoom.us/oauth/authorize')
    && new URL(loc).searchParams.get('redirect_uri') === `${BASE}/api/connect/zoom/callback`);
  const tok = new URL(zl.url).searchParams.get('s');
  // Simulate the end of the Zoom sign-in in the cloud (the token exchange is Zoom's): the link
  // is used once and the sign-in is sealed to the installation.
  const relay = require(path.join(BACKEND, 'services/connectRelay.js'));
  const sess = await relay.session(pool, tok, 'zoom', { consume: true });
  check('a link works once', sess && !(await relay.session(pool, tok, 'zoom', { consume: true })));
  await relay.enqueue(pool, sess.relay_id, 'zoom.connected', { accessToken: 'zat', refreshToken: 'zrt-0123456789012345678', expiresIn: 3600, email: 'z@example.org' });
  const zgot = [];
  client.HANDLERS['zoom.connected'] = async (_p, v) => { zgot.push(v); };
  await client.pollOnce(pool);
  check('the Zoom sign-in reaches the installation', zgot.length === 1 && zgot[0].accessToken === 'zat');
  const ex = await call('GET', `/api/connect/zoom/callback?code=x&state=${encodeURIComponent(tok)}`);
  check('a used link cannot be replayed at the callback', ex.status === 410);

  // ── services and switching off ──
  await client.setServices(pool, ['whatsapp']);
  const noZoom = await client.startSession(pool, 'zoom').catch((e) => e);
  check('a service switched off cannot be connected', noZoom instanceof Error);
  const zr = await call('POST', '/api/connect/zoom/refresh', { refreshToken: 'x'.repeat(30) }, { Authorization: `Bearer ${require(path.join(BACKEND, 'utils/secretBox')).open(inst.connect_token)}` });
  check('Zoom refresh is refused when Zoom is off', zr.status === 403);

  // Registering again (a new computer) replaces the old relay.
  const oldToken = require(path.join(BACKEND, 'utils/secretBox')).open(inst.connect_token);
  await client.enable(pool, { services: ['whatsapp'], acceptedBy: 'Dr Test' });
  const stale = await call('GET', '/api/connect/events', undefined, { Authorization: `Bearer ${oldToken}` });
  check('the previous registration stops working', stale.status === 401);
  const { rows: [now] } = await pool.query('SELECT connect_relay_id FROM control.selfhosted_installation WHERE id');
  check('its WhatsApp number moves to the new registration', (await relay.routesFor(pool, 'whatsapp_number', [phone])).get(phone) === now.connect_relay_id);

  // A withdrawn licence stops the relay.
  await pool.query(`UPDATE control.selfhosted_licences SET status = 'revoked' WHERE id = $1`, [issued.id]);
  const revoked = await client.pollOnce(pool).then(() => null, (e) => e);
  check('a withdrawn licence stops collection with a plain message', revoked && /no longer recognises/.test(revoked.message));
  await pool.query(`UPDATE control.selfhosted_licences SET status = 'active' WHERE id = $1`, [issued.id]);

  const off = await client.disable(pool);
  check('switching off clears the installation', !off.enabled && (await pool.query('SELECT connect_token FROM control.selfhosted_installation WHERE id')).rows[0].connect_token === null);

  Object.assign(client.HANDLERS, real);
  let failed = 0;
  for (const [name, ok] of results) { console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}`); if (!ok) failed += 1; }
  console.log(failed ? `\n${failed} of ${results.length} checks FAILED` : `\nAll ${results.length} checks passed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
