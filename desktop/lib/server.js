/**
 * The AureonCare server (backend/server.js), run as a child process with the Node runtime
 * built into this app (ELECTRON_RUN_AS_NODE). It listens on this computer only; other
 * computers reach it through lib/network.js.
 */
const fs = require('fs');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');
const paths = require('./paths');
const pg = require('./postgres');

const VERSION = (() => { try { return require('../package.json').version; } catch (_) { return null; } })();

let clientsCache;
function oauthClients() {
  if (clientsCache === undefined) {
    try { clientsCache = JSON.parse(fs.readFileSync(paths.oauthClients, 'utf8')) || {}; } catch (_) { clientsCache = {}; }
  }
  return clientsCache;
}

function baseEnv(dataDir, cfg) {
  const lanUrl = cfg.lanEnabled && cfg.lanHost ? `https://${cfg.lanHost}:${cfg.ports.lan}` : null;
  const localUrl = `http://127.0.0.1:${cfg.ports.app}`;
  const env = {
    ...process.env,
    ELECTRON_RUN_AS_NODE: '1',
    NODE_ENV: 'production',
    PORT: String(cfg.ports.app),
    HOST: '127.0.0.1',
    AC_SELF_HOSTED: '1',
    AC_APP_VERSION: VERSION || '',
    AC_WEB_DIR: paths.web,
    AC_UPLOADS_DIR: path.join(dataDir, 'uploads'),
    AC_LICENCE_PUBKEY_FILE: paths.licenceKey,
    FRONTEND_URL: [localUrl, `http://localhost:${cfg.ports.app}`, lanUrl].filter(Boolean).join(','),
    AC_FE_URL: lanUrl || localUrl,
    AC_BE_URL: lanUrl || localUrl,
    AC_PUBLIC_URL: lanUrl || localUrl,
    ...pg.env(cfg),
    ...cfg.secrets,
    CRON_SECRET: cfg.secrets.AC_CRON_S,
  };
  // Google and Microsoft connections sign in through AureonCare's desktop apps and come back
  // to this computer (http://127.0.0.1:<oauth port>/oauth/return), see lib/oauthReturn.js.
  const clients = oauthClients();
  if (clients.google || clients.microsoft) {
    env.AC_NATIVE_OAUTH = '1';
    env.AC_OAUTH_LOOPBACK_PORT = String((cfg.ports && cfg.ports.oauth) || 47314);
  }
  if (clients.google) {
    for (const k of ['AC_GM_CID', 'AC_GG_CID', 'REACT_APP_GG_CID']) env[k] = clients.google.id;
    for (const k of ['AC_GM_CSK', 'AC_GD_CSK']) env[k] = clients.google.secret || '';
  }
  if (clients.microsoft) {
    for (const k of ['AC_MS_CID', 'REACT_APP_MS_CID']) env[k] = clients.microsoft.id;
    for (const k of ['AC_MS_CSK', 'AC_OD_CSK']) delete env[k];
  }
  if (cfg.smtp && cfg.smtp.host) {
    Object.assign(env, { AC_SM_H: cfg.smtp.host, AC_SM_P: String(cfg.smtp.port || 587), AC_SM_U: cfg.smtp.user || '', AC_SM_W: cfg.smtp.pass || '', AC_ADMIN_EMAIL: cfg.smtp.from || '' });
  }
  // Nothing in the cloud configuration applies here.
  for (const k of ['VERCEL', 'AC_STRIPE_SK', 'AC_STRIPE_WHS', 'AC_RD_H', 'AC_RD_URL']) delete env[k];
  return env;
}

/** Run one of the server's scripts to completion. → { code, stdout, stderr } */
function runScript(dataDir, cfg, rel, { input, logName } = {}) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [path.join(paths.backend, rel)], { cwd: paths.backend, env: baseEnv(dataDir, cfg), windowsHide: true });
    let stdout = '', stderr = '';
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr += d; });
    if (input !== undefined) { child.stdin.write(input); }
    child.stdin.end();
    child.on('close', (code) => {
      if (logName) {
        fs.mkdirSync(path.join(dataDir, 'logs'), { recursive: true });
        fs.appendFileSync(path.join(dataDir, 'logs', logName), `\n=== ${new Date().toISOString()} ${rel} (exit ${code})\n${stdout}\n${stderr}`);
      }
      resolve({ code, stdout, stderr });
    });
  });
}

/** Bring the database's structure up to date (every start: already-applied steps are skipped). */
async function migrate(dataDir, cfg) {
  for (const rel of ['run-migrations.js', 'run-tenant-migrations.js']) {
    const r = await runScript(dataDir, cfg, rel, { logName: 'updates.log' });
    if (r.code !== 0) throw new Error(`Updating the database failed (${rel}). Details are in logs/updates.log.\n${(r.stderr || r.stdout).trim().split('\n').slice(-6).join('\n')}`);
  }
}

class AppServer {
  constructor(dataDir, cfg, { onLog, onExit } = {}) {
    this.dataDir = dataDir; this.cfg = cfg; this.child = null; this.stopping = false;
    this.onLog = onLog || (() => {}); this.onExit = onExit || (() => {});
    this.restarts = [];
  }

  url() { return `http://127.0.0.1:${this.cfg.ports.app}`; }

  start() {
    this.stopping = false;
    fs.mkdirSync(path.join(this.dataDir, 'logs'), { recursive: true });
    fs.mkdirSync(path.join(this.dataDir, 'uploads'), { recursive: true });
    const log = fs.createWriteStream(path.join(this.dataDir, 'logs', 'server.log'), { flags: 'a' });
    rotate(path.join(this.dataDir, 'logs', 'server.log'));
    const child = spawn(process.execPath, [path.join(paths.backend, 'server.js')], { cwd: paths.backend, env: baseEnv(this.dataDir, this.cfg), windowsHide: true });
    this.child = child;
    const pipe = (d) => { log.write(d); this.onLog(String(d)); };
    child.stdout.on('data', pipe); child.stderr.on('data', pipe);
    child.on('exit', (code, signal) => {
      log.end(`\n=== server exited (${code ?? signal}) ${new Date().toISOString()}\n`);
      this.child = null;
      if (this.stopping) return;
      // Crashed: start again, unless it keeps crashing (5 times in 5 minutes).
      const now = Date.now();
      this.restarts = this.restarts.filter((t) => now - t < 5 * 60 * 1000).concat(now);
      if (this.restarts.length <= 5) setTimeout(() => this.start(), 2000);
      this.onExit({ code, signal, willRestart: this.restarts.length <= 5 });
    });
    return this.waitReady();
  }

  waitReady(timeoutMs = 120000) {
    const until = Date.now() + timeoutMs;
    return new Promise((resolve, reject) => {
      const tryOnce = () => {
        const req = http.get(this.url() + '/health', (res) => { res.resume(); resolve(); });
        req.on('error', () => {
          if (!this.child) return reject(new Error('The AureonCare server stopped while starting. Details are in logs/server.log.'));
          if (Date.now() > until) return reject(new Error('The AureonCare server did not start in time. Details are in logs/server.log.'));
          setTimeout(tryOnce, 500);
        });
        req.setTimeout(3000, () => req.destroy());
      };
      tryOnce();
    });
  }

  stop() {
    this.stopping = true;
    const c = this.child;
    if (!c) return Promise.resolve();
    return new Promise((resolve) => {
      const t = setTimeout(() => { try { c.kill('SIGKILL'); } catch (_) {} resolve(); }, 10000);
      c.once('exit', () => { clearTimeout(t); resolve(); });
      try { c.kill('SIGTERM'); } catch (_) { resolve(); }
    });
  }

  running() { return Boolean(this.child); }
}

/** Keep a log under 10 MB: the old one becomes .1. */
function rotate(file) {
  try { if (fs.statSync(file).size > 10 * 1024 * 1024) fs.renameSync(file, file + '.1'); } catch (_) { /* no file yet */ }
}

/** Ask the server to run one of its daily jobs, as the cloud's scheduler does. */
function runJob(cfg, job) {
  return new Promise((resolve) => {
    const req = http.request(`http://127.0.0.1:${cfg.ports.app}/api/internal/cron/${job}`, {
      method: 'GET', headers: { Authorization: `Bearer ${cfg.secrets.AC_CRON_S}` },
    }, (res) => { let b = ''; res.on('data', (d) => { b += d; }); res.on('end', () => resolve({ status: res.statusCode, body: b.slice(0, 2000) })); });
    req.on('error', (e) => resolve({ status: 0, body: e.message }));
    req.setTimeout(10 * 60 * 1000, () => req.destroy(new Error('timed out')));
    req.end();
  });
}

module.exports = { oauthClients, AppServer, migrate, runScript, runJob, baseEnv, VERSION };
