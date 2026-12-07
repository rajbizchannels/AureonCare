// Integration secrets sealed at rest (utils/secretBox, migration 122) and no fallback video links.
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const BACKEND = path.join(__dirname, '..', '..');
process.env.PORT = process.env.TEST_PORT || '4898';
process.env.NODE_ENV = 'development';
process.env.AC_JWT_S = process.env.AC_JWT_S || crypto.randomBytes(48).toString('base64');
process.env.AC_TK_S = process.env.AC_TK_S || process.env.AC_JWT_S;
process.env.AC_PW_BREACH_CHECK = 'false';
process.env.AC_MSG_KEY = process.env.AC_MSG_KEY || crypto.randomBytes(32).toString('base64');
const BASE = `http://127.0.0.1:${process.env.PORT}`;
const pool = require(path.join(BACKEND, 'db.js'));
const bcrypt = require(path.join(BACKEND, '..', 'node_modules', 'bcryptjs'));
const { provisionTenant } = require(path.join(BACKEND, 'services/tenantProvisioning.js'));
const B = require(path.join(BACKEND, 'utils/secretBox.js'));
require(path.join(BACKEND, 'server.js'));

const results = [];
const check = (n, c) => results.push([n, !!c]);
const call = async (method, url, token, body) => {
  const r = await fetch(BASE + url, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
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

  // ── 1. The sealing helper ──────────────────────────────────────────────────────────────────
  const s1 = B.seal('ya29.secret-access-token');
  check('a secret is sealed (enc:v1:…) and opens back', B.isSealed(s1) && !s1.includes('ya29') && B.open(s1) === 'ya29.secret-access-token');
  check('sealing twice does not double-wrap; null and empty pass through', B.seal(s1) === s1 && B.seal(null) === null && B.seal('') === '');
  check('two seals of the same value differ (fresh IV)', B.seal('x') !== B.seal('x'));
  check('a plain value written before encryption still opens (change-over)', B.open('legacy-plain') === 'legacy-plain');
  const st = B.sealSettings({ access_token: 'a', refresh_token: 'r', expires_at: 5, site_url: 'https://x' });
  check('JSON settings: tokens sealed, other keys untouched', B.isSealed(st.access_token) && B.isSealed(st.refresh_token) && st.expires_at === 5 && st.site_url === 'https://x'
    && B.openSettings(st).access_token === 'a');
  const tampered = s1.slice(0, -4) + (s1.endsWith('AAAA') ? 'BBBB' : 'AAAA');
  check('a tampered value does not open (authenticated encryption)', B.open(tampered) === null);

  // ── 2. Through the API ─────────────────────────────────────────────────────────────────────
  const RUN = crypto.randomBytes(3).toString('hex');
  const PW = 'A-Strong-Passphrase!23';
  const t = await provisionTenant(pool, { name: `Sealed ${RUN}` });
  const S = t.tenant.schema_name;
  const email = `sealed_admin_${RUN}@example.com`;
  await pool.query(`INSERT INTO public.users (id,email,first_name,last_name,role,status,password_hash,practice_id,created_at)
    VALUES (gen_random_uuid(),$1,'Ada','Admin','admin','active',$2,$3,NOW())`, [email, await bcrypt.hash(PW, 10), t.practiceId]);
  const tok = (await call('POST', '/api/auth/login', null, { email, password: PW })).body.token;

  const save = await call('POST', '/api/telehealth-settings/zoom', tok, { is_enabled: false, client_id: 'zoom-client', client_secret: 'zoom-client-secret-123', api_key: 'zoom-key-1', webhook_secret: 'whsec-9', settings: { access_token: 'tok-in-settings' } });
  const row = (await pool.query(`SELECT * FROM ${S}.telehealth_provider_settings WHERE provider_type = 'zoom'`)).rows[0];
  check(`saving video-provider credentials stores them sealed (got ${save.status})`, save.status === 200 && row && B.isSealed(row.client_secret) && B.isSealed(row.api_key) && B.isSealed(row.webhook_secret)
    && B.isSealed(row.settings.access_token) && !JSON.stringify(row).includes('zoom-client-secret-123'));
  check('...the response never carries a secret, sealed or not', !JSON.stringify(save.body).includes('enc:v1:') && !JSON.stringify(save.body).includes('zoom-client-secret') && save.body.has_client_secret === true);
  const list = await call('GET', '/api/telehealth-settings', tok);
  const z = (list.body || []).find((r) => r.provider_type === 'zoom');
  check('the settings list shows the API key as entered, not ciphertext', z && z.api_key === 'zoom-key-1');
  const keep = await call('POST', '/api/telehealth-settings/zoom', tok, { client_secret: '' });
  const row2 = (await pool.query(`SELECT client_secret FROM ${S}.telehealth_provider_settings WHERE provider_type = 'zoom'`)).rows[0];
  check('saving with a blank secret keeps the stored one', keep.status === 200 && B.open(row2.client_secret) === 'zoom-client-secret-123');

  await pool.query(`UPDATE ${S}.telehealth_provider_settings SET is_enabled = true, access_token = $1, refresh_token = $2 WHERE provider_type = 'zoom'`, [B.seal('live-access'), B.seal('live-refresh')]);
  const Manager = require(path.join(BACKEND, 'services/telehealthProviders/index.js'));
  const { withTenant } = require(path.join(BACKEND, 'db/tenantClient.js'));
  const cfg = await withTenant(pool, S, (db) => new Manager(db).getProviderConfig('zoom'));
  check('the video provider receives the tokens opened', cfg && cfg.access_token === 'live-access' && cfg.refresh_token === 'live-refresh' && cfg.client_secret === 'zoom-client-secret-123');

  const vend = await call('POST', '/api/vendor-integration-settings/labcorp', tok, { api_key: 'lab-key', api_secret: 'lab-secret', password: 'lab-pass', client_id: 'lab-client' });
  const vrow = (await pool.query(`SELECT api_key, api_secret, password FROM ${S}.vendor_integration_settings WHERE vendor_type = 'labcorp'`)).rows[0];
  check(`vendor connector credentials are stored sealed (got ${vend.status})`, vend.status === 200 && vrow && [vrow.api_key, vrow.api_secret, vrow.password].every(B.isSealed));

  // ── 3. Values written before this change are sealed by the script ─────────────────────────
  await pool.query(`INSERT INTO ${S}.backup_provider_settings (provider_type, is_enabled, client_secret, settings) VALUES ('google_drive', true, 'plain-drive-secret', $1::jsonb)
                    ON CONFLICT (provider_type) DO UPDATE SET client_secret = EXCLUDED.client_secret, settings = EXCLUDED.settings`,
  [JSON.stringify({ access_token: 'plain-drive-access', refresh_token: 'plain-drive-refresh', expires_at: Date.now() + 3600e3 })]);
  const sid = `sealed-${RUN}`;
  const { rows: [adminRow] } = await pool.query('SELECT id FROM public.users WHERE email = $1', [email]);
  await pool.query(`INSERT INTO public.social_auth (user_id, patient_id, provider, provider_user_id, access_token, refresh_token, profile_data)
                    VALUES ($2, $2, 'google_calendar', $1, 'plain-cal-access', 'plain-cal-refresh', '{}')`, [sid, adminRow.id]);
  const env = { ...process.env };
  const dry = execFileSync('node', [path.join(BACKEND, 'scripts/encrypt-integration-secrets.js'), '--dry'], { env }).toString();
  const stillPlain = (await pool.query(`SELECT client_secret FROM ${S}.backup_provider_settings WHERE provider_type = 'google_drive'`)).rows[0].client_secret === 'plain-drive-secret';
  check('a dry run counts what it would seal and changes nothing', /Would seal/.test(dry) && stillPlain);
  execFileSync('node', [path.join(BACKEND, 'scripts/encrypt-integration-secrets.js')], { env });
  const brow = (await pool.query(`SELECT client_secret, settings FROM ${S}.backup_provider_settings WHERE provider_type = 'google_drive'`)).rows[0];
  const srow = (await pool.query('SELECT access_token, refresh_token FROM public.social_auth WHERE provider_user_id = $1', [sid])).rows[0];
  check('the script seals old cloud-storage secrets and tokens', B.isSealed(brow.client_secret) && B.isSealed(brow.settings.access_token) && B.isSealed(brow.settings.refresh_token) && brow.settings.expires_at > 0);
  check('...and old sign-in / calendar tokens', B.isSealed(srow.access_token) && B.isSealed(srow.refresh_token) && B.open(srow.refresh_token) === 'plain-cal-refresh');
  const again = execFileSync('node', [path.join(BACKEND, 'scripts/encrypt-integration-secrets.js'), '--dry'], { env }).toString();
  check('running it again finds nothing left in this practice', !again.includes(S) && !again.includes('public.social_auth'));
  const C = require(path.join(BACKEND, 'services/cloudBackupStorage.js'));
  const driveToken = await withTenant(pool, S, (db) => C.getAccessToken(db, 'google_drive')).catch((e) => `ERR ${e.message}`);
  check('cloud storage still gets a working (opened) token', driveToken === 'plain-drive-access');
  const conn = await withTenant(pool, S, (db) => C.getConfiguredProviders(db));
  check('...and still sees the provider as connected', conn.some((p) => p.provider === 'google_drive'));

  // ── 4. No fallback video links ──────────────────────────────────────────────────────────────
  await pool.query(`UPDATE ${S}.telehealth_provider_settings SET is_enabled = false`);
  const P = crypto.randomUUID();
  await pool.query(`INSERT INTO ${S}.patients (id, first_name, last_name, mrn, date_of_birth) VALUES ($1,'Tess','Tele',$2,'1990-01-01')`, [P, `MRN-${RUN}`]);
  const start = new Date(Date.now() + 2 * 864e5); start.setUTCHours(10, 0, 0, 0);
  const appt = await call('POST', '/api/appointments', tok, { patient_id: P, appointment_type: 'Telehealth', start_time: start.toISOString(), end_time: new Date(start.getTime() + 30 * 60e3).toISOString(), duration_minutes: 30 });
  check(`a telehealth booking without a connected video provider gets no made-up link (got ${appt.status})`, appt.status === 201 && !appt.body.meeting_url);
  check('no code path builds meet.aureoncare.tech links any more', !require('fs').readFileSync(path.join(BACKEND, 'services/telehealthProviders/index.js'), 'utf8').includes('meet.aureoncare'));
})().then(() => report(), report);
