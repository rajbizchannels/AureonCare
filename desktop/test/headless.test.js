// The desktop server app without its window (lib/controller.js), end to end on a real bundled
// PostgreSQL: first-run setup, the web app and licence, access from another computer over
// HTTPS with the pinned certificate, an encrypted backup, and restoring it on a "new computer".
//
// Needs: AC_DESKTOP_LICENCE_KEY (public key file), AC_TEST_LICENCE (a licence file signed by
// it), and a built web app (frontend/build or AC_DESKTOP_WEB). Run as a normal user
// (PostgreSQL refuses to run as root).
const fs = require('fs');
const os = require('os');
const path = require('path');
const https = require('https');
const crypto = require('crypto');
const { Controller } = require('../lib/controller');
const network = require('../lib/network');
const backupLib = require('../lib/backup');

const results = [];
const check = (n, c) => { results.push([n, !!c]); console.log(`${c ? 'ok  ' : 'FAIL'} ${n}`); };
const get = async (url, opts) => { const r = await fetch(url, opts); const t = await r.text(); let j = null; try { j = JSON.parse(t); } catch (_) {} return { status: r.status, text: t, json: j, headers: r.headers }; };
const pinnedGet = (url, fingerprint) => new Promise((resolve, reject) => {
  const req = https.get(url, { rejectUnauthorized: false }, (res) => {
    const cert = res.socket.getPeerX509Certificate();
    let b = ''; res.on('data', (d) => { b += d; });
    res.on('end', () => resolve({ status: res.statusCode, body: b, pinned: network.sameFingerprint(network.fingerprintOf(cert), fingerprint) }));
  });
  req.on('error', reject);
});

(async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ac-desktop-'));
  const dataA = path.join(root, 'computer-a');
  const dataB = path.join(root, 'computer-b');
  const backups = path.join(root, 'backups');
  const licence = fs.readFileSync(process.env.AC_TEST_LICENCE, 'utf8');
  const a = new Controller(dataA, { defaultBackupDir: backups });
  a.on('log', (t) => { if (process.env.VERBOSE) process.stdout.write(t); });

  const steps = [];
  const t0 = Date.now();
  const res = await a.setupServer({
    practiceName: 'Riverside Physio', country: 'GB', timezone: 'Europe/London', lanEnabled: true, backupDir: backups,
    admin: { email: 'owner@riverside.example', firstName: 'Rae', lastName: 'Owner', password: 'A-Strong-Passphrase!23' }, licence,
  }, (p) => { steps.push(p.step); console.log(`     setup ${p.step}/${p.of}: ${p.text}`); });
  check(`first-run setup completes from nothing (${Math.round((Date.now() - t0) / 1000)} s)`, res.ok && a.status().state === 'running');
  check('setup reports each step', [1, 2, 3, 4, 5, 6].every((s) => steps.includes(s)));
  check('a recovery key is made for the backups', /^[A-Z0-9]{7}(-[A-Z0-9]{7}){7}$/.test(res.recoveryKey));
  const cfgFile = path.join(dataA, 'config.json');
  check('the settings file is private to this user', process.platform === 'win32' || (fs.statSync(cfgFile).mode & 0o077) === 0);

  const st = a.status();
  const home = await get(st.localUrl + '/');
  check('the web app opens on this computer', home.status === 200 && /<div id="root">/.test(home.text));
  const sh = await get(st.localUrl + '/api/self-hosted');
  check('it is an installed server with a valid licence', sh.json && sh.json.selfHosted === true && sh.json.licenceState === 'valid');
  const login = await get(st.localUrl + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'owner@riverside.example', password: 'A-Strong-Passphrase!23' }) });
  const signsIn = (r) => r.status === 403 && r.json && r.json.mfaEnrolmentRequired === true && Boolean(r.json.enrolmentToken);
  check('the administrator\'s password is accepted, and 2FA must be set up to finish', signsIn(login));
  check('the database listens on this computer only', !network.lanAddresses().length || await new Promise((r) => {
    const s = require('net').connect(a.cfg.ports.db, network.lanAddresses()[0]); s.on('connect', () => { s.destroy(); r(false); }); s.on('error', () => r(true));
  }));
  check('the server itself listens on this computer only', !network.lanAddresses().length || (await get(`http://${network.lanAddresses()[0]}:${a.cfg.ports.app}/health`).catch(() => ({ status: 0 }))).status === 0);

  // Another computer in the practice.
  check('other computers: HTTPS with a certificate fingerprint', st.lan.enabled && st.lan.running && /^[0-9A-F]{4}( [0-9A-F]{4}){7}$/.test(st.lan.fingerprint));
  const lanUrl = `https://127.0.0.1:${a.cfg.ports.lan}`;
  const viaLan = await pinnedGet(lanUrl + '/api/self-hosted', st.lan.fingerprint);
  check('...they reach AureonCare over HTTPS, and the certificate matches the one shown', viaLan.status === 200 && viaLan.pinned && JSON.parse(viaLan.body).selfHosted);
  const probed = await network.probe(`127.0.0.1:${a.cfg.ports.lan}`);
  check(`...entering this computer's address finds it and shows the same fingerprint (${probed.fingerprint} / ${st.lan.fingerprint})`, network.sameFingerprint(probed.fingerprint, st.lan.fingerprint));
  const found = await network.discover(2500);
  check(`...and it is found on the network automatically (${found.length} found)`, found.some((f) => network.sameFingerprint(f.fingerprint, st.lan.fingerprint)) || !network.lanAddresses().length);

  // Backups.
  const t1 = Date.now();
  const { file } = await a.backupNow('test');
  check(`a backup is made, checked and encrypted (${Math.round((Date.now() - t1) / 1000)} s, ${Math.round(fs.statSync(file).size / 1048576)} MB)`, fs.existsSync(file) && a.status().state === 'running');
  check('AureonCare is back after the backup', (await get(st.localUrl + '/api/self-hosted')).status === 200);
  const raw = fs.readFileSync(file);
  check('the backup holds no readable data', !raw.includes(Buffer.from('Riverside Physio')) && !raw.includes(Buffer.from('owner@riverside.example')));
  let wrong = null; try { await backupLib.verify(file, 'AAAAAAA-AAAAAAA-AAAAAAA-AAAAAAA-AAAAAAA-AAAAAAA-AAAAAAA-AAAAAAA'); } catch (e) { wrong = e.message; }
  check('the wrong recovery key cannot open it', /cannot be opened/.test(wrong || ''));
  const recoveryKey = a.cfg.recoveryKey;
  await a.stop();
  check('stopping stops the database too', !(await require('../lib/postgres').isRunning(dataA)));

  // A new computer: restore the backup with the recovery key.
  const b = new Controller(dataB, { defaultBackupDir: path.join(root, 'backups-b') });
  await b.restore(file, recoveryKey.toLowerCase().replace(/-/g, ' '));
  const sb = b.status();
  check('a backup restores onto a new computer with the recovery key', sb.state === 'running' && b.cfg.practiceName === 'Riverside Physio');
  const login2 = await get(sb.localUrl + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'owner@riverside.example', password: 'A-Strong-Passphrase!23' }) });
  check('...with the practice, its people and its licence', signsIn(login2) && (await get(sb.localUrl + '/api/self-hosted')).json.licenceState === 'valid');
  await b.stop();
  fs.rmSync(root, { recursive: true, force: true });
})()
  .catch((e) => { console.error('harness error', e); results.push(['harness', false]); })
  .finally(() => {
    const failed = results.filter(([, ok]) => !ok);
    console.log(failed.length ? `\n${failed.length} of ${results.length} checks FAILED.` : `\n${results.length}/${results.length} checks passed.`);
    process.exit(failed.length ? 1 : 0);
  });
