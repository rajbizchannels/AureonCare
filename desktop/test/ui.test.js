// The packaged desktop app, driven like a person would: first-run wizard as the practice's main
// computer, the recovery key, opening AureonCare, the control window, and a second install
// connecting to the first as "another computer in the practice".
//
//   AC_APP=dist/linux-unpacked/aureoncare-server AC_TEST_LICENCE=… SHOTS=dir node test/ui.test.js
// Needs a display (xvfb-run) and a normal user (PostgreSQL refuses to run as root).
const fs = require('fs');
const os = require('os');
const path = require('path');
const { _electron: electron } = require('playwright');

const results = [];
const check = (n, c) => { results.push([n, !!c]); console.log(`${c ? 'ok  ' : 'FAIL'} ${n}`); };
const shots = process.env.SHOTS;
let n = 0;
const shot = async (win, name) => { if (shots) await win.screenshot({ path: path.join(shots, `${String(++n).padStart(2, '0')}-${name}.png`) }); };

async function launch(home) {
  fs.mkdirSync(home, { recursive: true });
  return electron.launch({
    executablePath: path.resolve(process.env.AC_APP),
    args: ['--no-sandbox'],
    env: { ...process.env, HOME: home, XDG_CONFIG_HOME: path.join(home, '.config') },
    timeout: 60000,
  });
}

(async () => {
  if (shots) fs.mkdirSync(shots, { recursive: true });
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ac-ui-'));
  const licence = fs.readFileSync(process.env.AC_TEST_LICENCE, 'utf8');

  // ── the practice's main computer ──
  const app = await launch(path.join(root, 'main'));
  const win = await app.firstWindow();
  await win.setViewportSize({ width: 860, height: 680 }).catch(() => {});
  await win.waitForSelector('#cServer');
  await shot(win, 'welcome');
  check('the first window asks what this computer is', (await win.textContent('main')).includes('main computer'));
  await win.click('#cServer');
  await win.click('text=Continue');
  check('a licence that is not one is refused, in plain words', (await win.textContent('#err')).includes('does not look like an AureonCare licence'));
  await win.fill('#lic', licence);
  await shot(win, 'licence');
  await win.click('text=Continue');
  await win.fill('#pn', 'Harbour Dental');
  await win.selectOption('#pc', 'IE');
  await win.selectOption('#pt', 'Europe/Dublin');
  await shot(win, 'practice');
  await win.click('text=Continue');
  await win.fill('#fn', 'Niamh'); await win.fill('#ln', 'Byrne'); await win.fill('#em', 'niamh@harbour.example');
  await win.fill('#pw', 'short'); await win.fill('#pw2', 'short');
  await win.click('text=Continue');
  check('a weak password is refused before anything is set up', (await win.textContent('#err')).includes('at least 12 characters'));
  await win.fill('#pw', 'Harbour-Dental-2026!'); await win.fill('#pw2', 'Harbour-Dental-2026!');
  await shot(win, 'administrator');
  await win.click('text=Continue');
  await win.waitForSelector('#lan', { state: 'attached' });
  await shot(win, 'network-backups');
  check('other computers are allowed by default; backups go to a folder', await win.isChecked('#lan') && (await win.inputValue('#bd')).includes('AureonCare Backups'));
  const t0 = Date.now();
  await win.click('text=Set up AureonCare');
  await win.waitForSelector('#prog li.now', { timeout: 20000 }).catch(() => {});
  await shot(win, 'installing');
  await win.waitForSelector('#key', { timeout: 300000 });
  const key = (await win.textContent('#key')).trim();
  check(`setup finishes and shows the recovery key (${Math.round((Date.now() - t0) / 1000)} s)`, /^[A-Z0-9]{7}(-[A-Z0-9]{7}){7}$/.test(key));
  await shot(win, 'recovery-key');
  check('Finish waits until the key is confirmed as saved', await win.isDisabled('#finish'));
  await win.click('label.toggle');
  await win.click('#finish');
  await win.waitForSelector('text=AureonCare is ready');
  await shot(win, 'ready');

  const [appWin] = await Promise.all([app.waitForEvent('window'), win.click('text=Open AureonCare')]);
  await appWin.waitForLoadState('domcontentloaded');
  await appWin.waitForSelector('input[type="password"]', { timeout: 60000 });
  await appWin.setViewportSize({ width: 1280, height: 800 }).catch(() => {});
  await shot(appWin, 'aureoncare-sign-in');
  check('Open AureonCare shows the sign-in page, served by this computer', (await appWin.url()).startsWith('http://127.0.0.1:'));
  await appWin.fill('input[type="email"], input[name="email"]', 'niamh@harbour.example');
  await appWin.fill('input[type="password"]', 'Harbour-Dental-2026!');
  await appWin.keyboard.press('Enter');
  await appWin.waitForTimeout(4000);
  await shot(appWin, 'aureoncare-2fa');
  check('signing in leads to setting up two-factor sign-in', /authenticator|two-factor|2FA|QR/i.test(await appWin.textContent('body')));

  // The control window (tray → Server and backups) is the setup window after setup.
  // As the tray menu's "Server and backups…" does: the window is shown again with the control page.
  await app.evaluate(({ BrowserWindow }) => { for (const w of BrowserWindow.getAllWindows()) if (w.webContents.getURL().startsWith('file:')) w.show(); });
  await win.evaluate(() => { location.href = 'control.html'; });
  await win.waitForSelector('#bnow');
  await shot(win, 'control');
  const fp = (await win.textContent('.key.fp')).trim();
  check('the control window shows the addresses and security code for other computers', /^[0-9A-F]{4}( [0-9A-F]{4}){7}$/.test(fp));
  await win.click('#bnow');
  await win.waitForSelector('text=Backup made and checked', { timeout: 180000 });
  await shot(win, 'backed-up');
  check('Back up now makes and checks a backup', (await win.textContent('#msg')).includes('Backup made'));
  check('...and AureonCare is running again afterwards', (await win.textContent('h1')).includes('Running'));
  const lanPort = await app.evaluate(() => 0).catch(() => 0) || null;

  // ── another computer in the practice ──
  const app2 = await launch(path.join(root, 'reception'));
  const w2 = await app2.firstWindow();
  await w2.waitForSelector('#cClient');
  await w2.click('#cClient');
  await w2.waitForSelector('#addr', { timeout: 20000 });
  await shot(w2, 'client-find');
  const foundAuto = await w2.$('.choice[data-i]');
  if (foundAuto) await foundAuto.click();
  else { await w2.fill('#addr', '127.0.0.1:47312'); await w2.click('#go'); }
  await w2.waitForSelector('text=The codes match');
  await shot(w2, 'client-confirm');
  check(`the other computer ${foundAuto ? 'finds the main computer by itself' : 'reaches it by address'} and shows the same security code`, (await w2.textContent('.key.fp')).trim() === fp);
  const [w2app] = await Promise.all([app2.waitForEvent('window'), w2.click('text=The codes match')]);
  await w2app.waitForSelector('input[type="password"]', { timeout: 60000 });
  await w2app.setViewportSize({ width: 1280, height: 800 }).catch(() => {});
  await shot(w2app, 'client-sign-in');
  check('...and opens AureonCare from it over HTTPS', (await w2app.url()).startsWith('https://'));
  await app2.close();
  void lanPort;

  await app.evaluate(({ app: a }) => { a.emit('before-quit', { preventDefault() {} }); });
  await app.waitForEvent('close', { timeout: 60000 }).catch(() => {});
  const pgLeft = require('child_process').spawnSync('pgrep', ['-f', path.join(root, 'main')]).stdout.toString().trim();
  check('quitting stops AureonCare and its database', !pgLeft);
  fs.rmSync(root, { recursive: true, force: true });
})()
  .catch((e) => { console.error('harness error', e); results.push(['harness', false]); })
  .finally(() => {
    const failed = results.filter(([, ok]) => !ok);
    console.log(failed.length ? `\n${failed.length} of ${results.length} checks FAILED.` : `\n${results.length}/${results.length} checks passed.`);
    process.exit(failed.length ? 1 : 0);
  });
