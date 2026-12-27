/**
 * AureonCare desktop app.
 *
 * On the practice's main computer it runs AureonCare (see lib/controller.js) and opens it in a
 * window; on the practice's other computers it opens AureonCare from the main computer over the
 * office network, trusting exactly that computer's certificate. A first-run window asks which
 * of the two this computer is and walks through setup.
 *
 * Closing the window keeps AureonCare running in the tray (menu bar on a Mac), so the other
 * computers can keep working; Quit in the tray menu stops it.
 */
const { app, BrowserWindow, Tray, Menu, ipcMain, dialog, shell, nativeImage, session } = require('electron');
const fs = require('fs');
const path = require('path');
const { Controller } = require('./lib/controller');
const network = require('./lib/network');
const backup = require('./lib/backup');
const paths = require('./lib/paths');
const oauthReturn = require('./lib/oauthReturn');

app.setName('AureonCare');
if (!app.requestSingleInstanceLock()) { app.quit(); }

const dataDir = path.join(app.getPath('userData'), 'data');
const defaultBackupDir = path.join(app.getPath('documents'), 'AureonCare Backups');
const controller = new Controller(dataDir, { defaultBackupDir });

let setupWin = null;
let mainWin = null;
let tray = null;
let quitting = false;

const icon = () => nativeImage.createFromPath(path.join(__dirname, 'ui', process.platform === 'darwin' ? 'trayTemplate.png' : 'tray.png'));

// ── windows ──────────────────────────────────────────────────────────────────
function openSetup(page = 'setup.html') {
  if (setupWin) { setupWin.loadFile(path.join(paths.ui, page)); setupWin.show(); return setupWin; }
  setupWin = new BrowserWindow({
    width: 860, height: 680, minWidth: 720, minHeight: 560, title: 'AureonCare', show: false,
    icon: path.join(__dirname, 'ui', 'icon.png'), backgroundColor: '#f8fafc',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false },
  });
  setupWin.setMenuBarVisibility(false);
  setupWin.loadFile(path.join(paths.ui, page));
  setupWin.once('ready-to-show', () => setupWin.show());
  setupWin.on('close', (e) => {
    // Once set up, this window is the control panel: closing hides it.
    if (!quitting && controller.cfg && controller.cfg.setupComplete) { e.preventDefault(); setupWin.hide(); }
  });
  setupWin.on('closed', () => { setupWin = null; });
  return setupWin;
}

function appUrl() {
  const c = controller.cfg;
  if (!c) return null;
  return c.mode === 'client' ? c.client.url : `http://127.0.0.1:${c.ports.app}`;
}

function openApp() {
  const url = appUrl();
  if (!url) return openSetup();
  if (mainWin) { mainWin.show(); mainWin.focus(); return mainWin; }
  mainWin = new BrowserWindow({
    width: 1400, height: 900, minWidth: 1000, minHeight: 640, title: 'AureonCare', show: false,
    icon: path.join(__dirname, 'ui', 'icon.png'),
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false, partition: 'persist:aureoncare', spellcheck: false },
  });
  mainWin.setMenuBarVisibility(false);
  mainWin.loadURL(url);
  mainWin.once('ready-to-show', () => { mainWin.maximize(); mainWin.show(); });
  // Links to other sites open in the computer's own browser.
  mainWin.webContents.setWindowOpenHandler(({ url: u }) => {
    if (sameOrigin(u, url)) return { action: 'allow' };
    if (/^https?:|^mailto:|^tel:/i.test(u)) shell.openExternal(u);
    return { action: 'deny' };
  });
  mainWin.webContents.on('will-navigate', (e, u) => { if (!sameOrigin(u, url)) { e.preventDefault(); if (/^https?:/i.test(u)) shell.openExternal(u); } });
  mainWin.webContents.on('did-fail-load', (_e, code, desc, failedUrl) => {
    if (code === -3) return; // a navigation replaced by another
    mainWin.loadFile(path.join(paths.ui, 'offline.html'), { query: { url: failedUrl || url, reason: desc } });
  });
  mainWin.on('closed', () => { mainWin = null; });
  return mainWin;
}

const sameOrigin = (a, b) => { try { return new URL(a).origin === new URL(b).origin; } catch (_) { return false; } };

// On the other computers: trust the main computer's certificate, and only that one.
function pinCertificate() {
  const c = controller.cfg;
  if (!c || c.mode !== 'client' || !c.client) return;
  const host = new URL(c.client.url).hostname;
  session.fromPartition('persist:aureoncare').setCertificateVerifyProc((req, cb) => {
    if (req.hostname !== host) return cb(-3); // use the normal checks for any other site
    try {
      const fp = network.fingerprintOf(new (require('crypto').X509Certificate)(req.certificate.data));
      cb(network.sameFingerprint(fp, c.client.fingerprint) ? 0 : -2);
    } catch (_) { cb(-2); }
  });
}

// ── tray ─────────────────────────────────────────────────────────────────────
function buildTray() {
  if (!tray) {
    tray = new Tray(icon());
    tray.setToolTip('AureonCare');
    tray.on('click', () => openApp());
  }
  const s = controller.status();
  const server = s.mode === 'server';
  const label = { running: 'AureonCare is running', starting: 'AureonCare is starting…', backing_up: 'Backing up…', restoring: 'Restoring…', stopped: 'AureonCare is stopped', error: 'AureonCare needs attention' }[s.state] || 'AureonCare';
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: server ? label : `Connected to ${controller.cfg && controller.cfg.client ? controller.cfg.client.name : 'your practice'}`, enabled: false },
    { type: 'separator' },
    { label: 'Open AureonCare', click: () => openApp() },
    ...(server ? [
      { label: 'Server and backups…', click: () => openSetup('control.html') },
      { label: 'Back up now', enabled: s.state === 'running', click: () => controller.backupNow('manual').catch((e) => dialog.showErrorBox('Backup', e.message)) },
    ] : [{ label: 'Connection…', click: () => openSetup('control.html') }]),
    { label: 'Start when this computer starts', type: 'checkbox', checked: app.getLoginItemSettings().openAtLogin, click: (i) => app.setLoginItemSettings({ openAtLogin: i.checked, openAsHidden: true, args: ['--hidden'] }) },
    { type: 'separator' },
    { label: server ? 'Quit (stops AureonCare for everyone)' : 'Quit', click: () => quit() },
  ]));
}

async function quit() {
  quitting = true;
  try { await controller.stop(); } catch (_) { /* best effort */ }
  app.exit(0);
}

// ── messages from the setup and control windows ──────────────────────────────
function handle(channel, fn) {
  ipcMain.handle(channel, async (event, ...args) => {
    // Only our own pages may ask.
    if (!event.senderFrame || !event.senderFrame.url.startsWith('file://')) throw new Error('Not allowed.');
    try { return { ok: true, value: await fn(event, ...args) }; } catch (e) { return { ok: false, error: e.message }; }
  });
}

handle('status', () => ({ ...controller.status(), version: app.getVersion(), platform: process.platform, hostname: network.hostName(), openAtLogin: app.getLoginItemSettings().openAtLogin, client: controller.cfg && controller.cfg.client, recoveryKey: controller.cfg && controller.cfg.mode === 'server' ? controller.cfg.recoveryKey : null }));
handle('defaults', () => ({
  timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  country: (app.getLocaleCountryCode && app.getLocaleCountryCode()) || '',
  backupDir: defaultBackupDir,
}));
handle('pick-file', async (_e, { title, extensions }) => {
  const r = await dialog.showOpenDialog(setupWin, { title, properties: ['openFile'], filters: [{ name: title, extensions }, { name: 'All files', extensions: ['*'] }] });
  if (r.canceled || !r.filePaths[0]) return null;
  const file = r.filePaths[0];
  return { file, text: /\.(aclicence|txt|lic)$/i.test(file) ? fs.readFileSync(file, 'utf8').slice(0, 20000) : null };
});
handle('pick-folder', async (_e, { title }) => {
  const r = await dialog.showOpenDialog(setupWin, { title, properties: ['openDirectory', 'createDirectory'] });
  return r.canceled ? null : r.filePaths[0];
});
handle('setup-server', (event, answers) => controller.setupServer(answers, (p) => event.sender.send('progress', p)).then((r) => {
  app.setLoginItemSettings({ openAtLogin: true, openAsHidden: true, args: ['--hidden'] });
  buildTray();
  return r;
}));
handle('discover', () => network.discover(3000));
handle('probe', (_e, address) => network.probe(address));
handle('setup-client', (_e, server) => { const c = controller.setupClient(server); pinCertificate(); app.setLoginItemSettings({ openAtLogin: true, openAsHidden: true, args: ['--hidden'] }); buildTray(); return c; });
handle('open-app', () => { openApp(); if (setupWin) setupWin.hide(); return true; });
handle('backup-now', () => controller.backupNow('manual'));
handle('backup-options', (_e, o) => controller.setBackupOptions(o));
handle('backups', () => backup.list(controller.cfg.backup.dir || defaultBackupDir));
handle('restore', async (_e, { file, recoveryKey }) => {
  const r = await controller.restore(file, recoveryKey);
  if (mainWin) mainWin.reload();
  buildTray();
  return r;
});
handle('set-lan', (_e, on) => controller.setLan(on));
handle('save-smtp', (_e, smtp) => controller.saveSmtp(smtp));
handle('open-folder', (_e, which) => shell.openPath(which === 'logs' ? path.join(dataDir, 'logs') : (controller.cfg.backup.dir || defaultBackupDir)));
handle('set-autostart', (_e, on) => { app.setLoginItemSettings({ openAtLogin: Boolean(on), openAsHidden: true, args: ['--hidden'] }); buildTray(); return on; });
handle('forget-server', () => { controller.cfg.mode = null; controller.cfg.setupComplete = false; controller.cfg.client = null; controller.save(); if (mainWin) mainWin.destroy(); return true; });
handle('retry', () => controller.start());

controller.on('status', (s) => {
  buildTray();
  for (const w of [setupWin, mainWin]) if (w && !w.isDestroyed()) w.webContents.send('status', s);
});

// ── start ────────────────────────────────────────────────────────────────────
app.on('second-instance', () => (controller.cfg && controller.cfg.setupComplete ? openApp() : openSetup()));
app.on('window-all-closed', (e) => { if (!quitting && controller.cfg && controller.cfg.setupComplete) e.preventDefault?.(); });
app.on('before-quit', (e) => { if (!quitting) { e.preventDefault(); quit(); } });
app.on('activate', () => openApp());

app.whenReady().then(async () => {
  // Nothing is fetched from outside by the app itself: no spell-check dictionaries from Google.
  for (const ses of [session.defaultSession, session.fromPartition('persist:aureoncare')]) {
    ses.setSpellCheckerEnabled(false);
    ses.setSpellCheckerDictionaryDownloadURL('http://127.0.0.1:9/');
  }
  // AureonCare's window only ever talks to the practice's own server (this computer or one on
  // the office network), so never through a proxy configured for the internet.
  await session.fromPartition('persist:aureoncare').setProxy({ mode: 'direct' });
  if (process.platform === 'darwin' && app.dock) app.dock.setIcon(path.join(__dirname, 'ui', 'icon.png'));
  // Google and Microsoft sign-ins started from this computer come back here (lib/oauthReturn.js).
  oauthReturn.start(() => {
    const k = controller.cfg;
    if (!k || !k.setupComplete) return null;
    if (k.mode === 'client' && k.client) return { url: k.client.url, fingerprint: k.client.fingerprint };
    return k.mode === 'server' ? { url: `http://127.0.0.1:${k.ports.app}` } : null;
  }, { log: (m) => console.warn(`[aureoncare] ${m}`) });
  const hidden = process.argv.includes('--hidden') || app.getLoginItemSettings().wasOpenedAsHidden;
  const c = controller.cfg;
  if (!c || !c.setupComplete) { openSetup(); return; }
  buildTray();
  if (c.mode === 'client') { pinCertificate(); if (!hidden) openApp(); return; }
  if (!hidden) openSetup('control.html');
  try {
    await controller.start();
    if (!hidden) openApp();
  } catch (e) {
    openSetup('control.html');
  }
});
