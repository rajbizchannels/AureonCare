// Self-hosted licences (migration 158, services/selfHostedLicence.js) and the self-hosted
// server mode (AC_SELF_HOSTED=1): issued and signed in the cloud, checked offline by an
// installed server, which then sets the plan limits and read-only state.
//
// The cloud server runs in this process; an installed server is started as a child process
// on the same database with AC_SELF_HOSTED=1 and the cloud's public key.
const path = require('path');
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');
const { spawn } = require('child_process');

const BACKEND = path.join(__dirname, '..', '..');
process.env.PORT = process.env.TEST_PORT || '4894';
process.env.NODE_ENV = 'development';
process.env.AC_PLAT_S = process.env.AC_PLAT_S || crypto.randomBytes(48).toString('base64');
process.env.AC_JWT_S = process.env.AC_JWT_S || crypto.randomBytes(48).toString('base64');
process.env.AC_TEST_PROVISION_MFA = 'off';
const BASE = `http://127.0.0.1:${process.env.PORT}`;
const SH_PORT = String(Number(process.env.PORT) + 1);
const SH = `http://127.0.0.1:${SH_PORT}`;

const pool = require(path.join(BACKEND, 'db.js'));
const bcrypt = require(path.join(BACKEND, '..', 'node_modules', 'bcryptjs'));
const { provisionTenant } = require(path.join(BACKEND, 'services/tenantProvisioning.js'));
const lic = require(path.join(BACKEND, 'services/selfHostedLicence.js'));
require(path.join(BACKEND, 'server.js'));

const results = [];
const check = (n, c) => results.push([n, !!c]);
const call = async (base, method, url, body, token, raw) => {
  const r = await fetch(base + url, {
    method,
    headers: { 'Content-Type': raw ? 'text/plain' : 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    body: body === undefined ? undefined : (raw ? body : JSON.stringify(body)),
  });
  const text = await r.text();
  let parsed = null; try { parsed = JSON.parse(text); } catch { parsed = text; }
  return { status: r.status, body: parsed, headers: r.headers };
};
const api = (...a) => call(BASE, ...a);
const sh = (...a) => call(SH, ...a);
const waitUp = async (base) => {
  for (let i = 0; i < 80; i++) {
    try { const r = await fetch(base + '/health'); if (r.status) return true; } catch { /* starting */ }
    await new Promise((r) => setTimeout(r, 250));
  }
  return false;
};
const ymd = (d) => d.toISOString().slice(0, 10);
const days = (n) => ymd(new Date(Date.now() + n * 86400000));

let child = null;
(async () => {
  await waitUp(BASE);
  const RUN = crypto.randomBytes(4).toString('hex');
  const hash = await bcrypt.hash('A-Strong-Passphrase!23', 12);
  const mkOp = async (role) => {
    const email = `licop_${role}_${RUN}@example.com`;
    await pool.query(`INSERT INTO control.operators (email, password_hash, name, role, status) VALUES ($1,$2,'Op',$3,'active')`, [email, hash, role]);
    return (await api('POST', '/api/platform/login', { email, password: 'A-Strong-Passphrase!23' })).body.token;
  };
  const billingOp = await mkOp('billing');
  const readonly = await mkOp('readonly');

  // ── cloud: the public key and issuing ──
  const pk = await api('GET', '/api/self-hosted/public-key');
  check('the cloud publishes its licence public key', pk.status === 200 && /BEGIN PUBLIC KEY/.test(pk.body));
  check('the cloud says it is not an installed server', (await api('GET', '/api/self-hosted')).body.selfHosted === false);

  check('a read-only operator cannot issue licences',
    (await api('POST', '/api/platform/licences', { licensee: 'X', validUntil: days(365) }, readonly)).status === 403);
  const bad = await api('POST', '/api/platform/licences', { licensee: 'X Practice', validFrom: days(10), validUntil: days(5) }, billingOp);
  check('a licence cannot end before it starts', bad.status === 400);
  const issued = await api('POST', '/api/platform/licences', { licensee: `Lakeside Clinic ${RUN}`, contactEmail: 'admin@lakeside.example',
    maxProviders: 2, maxLocations: 1, validUntil: days(365), notes: 'test' }, billingOp);
  check('billing issues a signed licence', issued.status === 201 && /^LIC-\d{4}-\d{4}$/.test(issued.body.number)
    && issued.body.licenceText.includes('BEGIN AUREONCARE LICENCE') && issued.body.maxProviders === 2);
  const listed = await api('GET', '/api/platform/licences', undefined, readonly);
  check('any operator sees the licences issued', listed.status === 200 && listed.body.some((l) => l.id === issued.body.id));
  const dl = await api('GET', `/api/platform/licences/${issued.body.id}/download`, undefined, readonly);
  check('the licence downloads as a file', dl.status === 200 && /attachment; filename="AureonCare-LIC-/.test(dl.headers.get('content-disposition') || '') && dl.body.includes(issued.body.number));
  const { rows: [aud] } = await pool.query(`SELECT count(*)::int n FROM control.audit_log WHERE action IN ('licence.issue','licence.download') AND target_id = $1`, [issued.body.id]);
  check('issuing and downloading are in the platform audit log', aud.n === 2);

  // ── checking ──
  const pub = crypto.createPublicKey(pk.body);
  const v = lic.verify(issued.body.licenceText, pub);
  check('the licence verifies with the public key', v.ok && v.payload.licensee === `Lakeside Clinic ${RUN}` && v.payload.maxProviders === 2);
  const token = lic.tokenOf(issued.body.licenceText);
  const [b, s] = token.split('.');
  const forged = Buffer.from(JSON.stringify({ ...v.payload, maxProviders: -1 })).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  check('a changed licence is refused', !lic.verify(`${forged}.${s}`, pub).ok);
  check('a licence signed by another key is refused', !lic.verify(issued.body.licenceText, crypto.generateKeyPairSync('ed25519').publicKey).ok);
  check('pasted text that is not a licence is explained', /not an AureonCare licence/.test(lic.verify('hello', pub).reason));
  check('only the token line counts', lic.verify(`some email text\n\n${b}.${s}\nthanks`, pub).ok);
  const st = (until) => lic.standing({ validFrom: days(-400), validUntil: until }).state;
  check('dates: valid, ending soon, in grace, then expired', st(days(100)) === 'valid' && st(days(10)) === 'expiring' && st(days(-5)) === 'grace' && st(days(-31)) === 'expired');

  const rv = await api('POST', `/api/platform/licences/${issued.body.id}/revoke`, { reason: 'x' }, billingOp);
  check('revoking needs a reason', rv.status === 400);

  // ── an installed server ──
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ac-sh-'));
  const pubFile = path.join(tmp, 'licence-public-key.pem'); fs.writeFileSync(pubFile, pk.body);
  const webDir = path.join(tmp, 'web'); fs.mkdirSync(path.join(webDir, 'static'), { recursive: true });
  fs.writeFileSync(path.join(webDir, 'index.html'), '<!doctype html><title>AureonCare app</title>');
  fs.writeFileSync(path.join(webDir, 'static', 'main.abc.js'), 'console.log(1)');
  const uploads = path.join(tmp, 'uploads');

  await pool.query('DELETE FROM control.selfhosted_installation');
  const practice = await provisionTenant(pool, { name: `Installed ${RUN}`, planTier: 'onprem', subscription: { status: 'active' },
    admin: { email: `shadmin_${RUN}@example.com`, passwordHash: hash, firstName: 'Sam', lastName: 'Admin' } });
  await pool.query(`INSERT INTO public.users (id,email,first_name,last_name,role,status,password_hash,practice_id,created_at)
     VALUES (gen_random_uuid(),$1,'Staff','Member','staff','active',$2,$3,NOW())`, [`shstaff_${RUN}@example.com`, hash, practice.practiceId]);

  child = spawn(process.execPath, [path.join(BACKEND, 'server.js')], {
    env: { ...process.env, PORT: SH_PORT, AC_SELF_HOSTED: '1', AC_LICENCE_PUBKEY_FILE: pubFile, AC_WEB_DIR: webDir, AC_UPLOADS_DIR: uploads },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let out = ''; child.stdout.on('data', (d) => { out += d; }); child.stderr.on('data', (d) => { out += d; });
  check('the installed server starts', await waitUp(SH));
  check('...and says at start that it has no licence', /Licence: missing/.test(out));

  const me = await sh('GET', '/api/self-hosted');
  check('it reports itself as an installed server', me.body.selfHosted === true && me.body.licenceState === 'missing');
  check('the platform console is not served', (await sh('GET', '/api/platform/licences')).status === 404 && (await sh('GET', '/platform/')).status === 404);
  check('public sign-up is not served', (await sh('GET', '/api/signup/plans')).status === 404);
  check('the web app is served, with page paths falling back to it', (await sh('GET', '/')).body.includes('AureonCare app') && (await sh('GET', '/patients/123')).body.includes('AureonCare app'));
  const asset = await fetch(SH + '/static/main.abc.js');
  check('build files are cached for good', asset.status === 200 && /immutable/.test(asset.headers.get('cache-control') || ''));
  check('the API is not shadowed by the web app', (await sh('GET', '/api/does-not-exist')).status === 404 && typeof (await sh('GET', '/api/self-hosted')).body === 'object');

  const login = async (email) => (await sh('POST', '/api/auth/login', { email, password: 'A-Strong-Passphrase!23' })).body.token;
  const adminTok = await login(`shadmin_${RUN}@example.com`);
  const staffTok = await login(`shstaff_${RUN}@example.com`);
  check('the practice signs in on its own server', !!adminTok && !!staffTok);
  const blocked = await sh('POST', '/api/medical-records', {}, adminTok);
  check('without a licence the workspace is read-only, and says how to fix it', blocked.status === 402 && /licence/i.test(blocked.body.message || ''));
  check('plans cannot be bought or switched on an installed server', (await sh('PUT', '/api/plans/current', { planId: 1 }, adminTok)).status === 404);

  check('staff cannot add a licence', (await sh('PUT', '/api/self-hosted/licence', issued.body.licenceText, staffTok, true)).status === 403);
  const wrong = await sh('PUT', '/api/self-hosted/licence', issued.body.licenceText.replace(s, s.split('').reverse().join('')), adminTok, true);
  check('a damaged licence is refused with a reason', wrong.status === 400 && /not issued by AureonCare|changed/.test(wrong.body.error));
  const added = await sh('PUT', '/api/self-hosted/licence', issued.body.licenceText, adminTok, true);
  check('the admin adds the licence', added.status === 200 && added.body.state === 'valid' && added.body.licence.number === issued.body.number);
  const status = await sh('GET', '/api/self-hosted/licence', undefined, staffTok);
  check('staff can see the licence and its end date', status.status === 200 && status.body.licence.validUntil === days(365) && status.body.licence.maxProviders === 2);
  const after = await sh('POST', '/api/medical-records', {}, adminTok);
  check('with a licence the workspace is no longer read-only', after.status !== 402);
  const usage = await sh('GET', '/api/plans/usage', undefined, adminTok);
  check('the licence sets the provider limit', usage.status === 200 && Number(usage.body.providers.limit) === 2 && usage.body.providers.canBuy === false && usage.body.licensed === true);

  const old = await api('POST', '/api/platform/licences', { licensee: `Old ${RUN}`, validFrom: days(-500), validUntil: days(-40) }, billingOp);
  const refused = await sh('PUT', '/api/self-hosted/licence', old.body.licenceText, adminTok, true);
  check('a licence that has already ended is refused', refused.status === 400 && /ended/.test(refused.body.error));
  const { rows: [shAud] } = await pool.query(`SELECT count(*)::int n FROM control.audit_log WHERE action = 'selfhosted.licence_added' AND target_id = $1`, [issued.body.number]);
  check('adding the licence is audited', shAud.n >= 1);

  const rv2 = await api('POST', `/api/platform/licences/${issued.body.id}/revoke`, { reason: 'Practice closed' }, billingOp);
  check('a licence can be revoked in the console', rv2.status === 200 && rv2.body.status === 'revoked');

  await pool.query('DELETE FROM control.selfhosted_installation');
  fs.rmSync(tmp, { recursive: true, force: true });
})()
  .catch((e) => { console.error('harness error', e); results.push(['harness', false]); })
  .finally(async () => {
    if (child) child.kill();
    const failed = results.filter(([, ok]) => !ok);
    results.forEach(([n, ok]) => console.log(`${ok ? 'ok  ' : 'FAIL'} ${n}`));
    console.log(failed.length ? `\n${failed.length} of ${results.length} checks FAILED.` : `\n${results.length}/${results.length} checks passed.`);
    await pool.end().catch(() => {});
    process.exit(failed.length ? 1 : 0);
  });
