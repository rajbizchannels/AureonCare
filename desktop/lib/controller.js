/**
 * Runs AureonCare on this computer: the database, the server, access for the practice's other
 * computers, the daily jobs and backups. Used by the desktop app (main.js); it has no window of
 * its own, so it can also be run and tested with plain Node.
 *
 * Events: 'status' (status()), 'log' (text).
 */
const fs = require('fs');
const path = require('path');
const EventEmitter = require('events');
const config = require('./config');
const pg = require('./postgres');
const { AppServer, migrate, runScript, runJob } = require('./server');
const network = require('./network');
const backup = require('./backup');
const paths = require('./paths');

class Controller extends EventEmitter {
  constructor(dataDir, { defaultBackupDir } = {}) {
    super();
    this.dataDir = dataDir;
    this.defaultBackupDir = defaultBackupDir || path.join(dataDir, 'backups');
    this.cfg = config.load(dataDir);
    this.app = null;
    this.proxy = null;
    this.discovery = null;
    this.tls = null;
    this.state = 'stopped';     // stopped | starting | running | backing_up | restoring | error
    this.message = '';
    this.timer = null;
    this.lastJobs = {};
    this.busy = Promise.resolve();
  }

  // ── state ──────────────────────────────────────────────────────────────────
  set(state, message = '') { this.state = state; this.message = message; this.emit('status', this.status()); }
  log(line) { this.emit('log', line); }

  status() {
    const c = this.cfg;
    return {
      state: this.state, message: this.message,
      configured: Boolean(c && c.setupComplete), mode: c && c.mode,
      practiceName: c && c.practiceName,
      localUrl: c ? `http://127.0.0.1:${c.ports.app}` : null,
      lan: c ? {
        enabled: Boolean(c.lanEnabled), running: Boolean(this.proxy),
        urls: c.lanEnabled ? [network.hostName(), ...network.lanAddresses()].map((h) => `https://${h}:${c.ports.lan}`) : [],
        fingerprint: this.tls ? this.tls.fingerprint : null,
      } : null,
      backup: c ? { ...c.backup, dir: c.backup.dir || this.defaultBackupDir, recent: backup.list(c.backup.dir || this.defaultBackupDir).slice(0, 5) } : null,
      smtp: c && c.smtp ? { host: c.smtp.host, port: c.smtp.port, user: c.smtp.user, from: c.smtp.from } : null,
      dataDir: this.dataDir,
    };
  }

  /** One thing at a time: setup, start, backup and restore never overlap. */
  exclusive(fn) {
    const run = this.busy.then(fn, fn);
    this.busy = run.catch(() => {});
    return run;
  }

  save() { config.save(this.dataDir, this.cfg); }

  // ── first run ──────────────────────────────────────────────────────────────
  /**
   * Set this computer up as the practice's AureonCare server.
   * answers: { practiceName, country, timezone, admin: {email, firstName, lastName, password},
   *            licence, lanEnabled, backupDir }
   */
  setupServer(answers, onProgress = () => {}) {
    return this.exclusive(async () => {
      const step = (n, text) => { onProgress({ step: n, of: 6, text }); this.log(`[setup] ${text}`); };
      if (this.cfg && this.cfg.setupComplete) throw new Error('AureonCare is already set up on this computer.');
      this.cfg = this.cfg || config.defaults();
      this.cfg.mode = 'server';
      this.cfg.practiceName = String(answers.practiceName || '').trim();
      this.cfg.lanEnabled = Boolean(answers.lanEnabled);
      this.cfg.backup.dir = answers.backupDir || this.defaultBackupDir;
      this.cfg.ports = await freePorts(this.cfg.ports);
      this.save();
      this.set('starting', 'Setting up AureonCare…');
      try {
        step(1, 'Creating the practice database');
        await pg.init(this.dataDir, this.cfg);
        step(2, 'Starting the database');
        await pg.start(this.dataDir, this.cfg);
        await pg.ensureDatabase(this.cfg);
        step(3, 'Preparing the database (a few minutes the first time)');
        await migrate(this.dataDir, this.cfg);
        step(4, 'Creating your practice and administrator');
        const r = await runScript(this.dataDir, this.cfg, 'scripts/selfhosted-setup.js', {
          input: JSON.stringify({ practiceName: answers.practiceName, country: answers.country, timezone: answers.timezone, admin: answers.admin, licence: answers.licence || '' }),
          logName: 'setup.log',
        });
        const line = (r.stdout.trim().split('\n').pop() || '{}');
        let res; try { res = JSON.parse(line); } catch (_) { res = { ok: false, error: 'Setup did not finish. Details are in logs/setup.log.' }; }
        if (!res.ok) throw new Error(res.error || 'Setup did not finish.');
        step(5, 'Starting AureonCare');
        this.cfg.setupComplete = true;
        this.save();
        await this.startInner();
        step(6, 'Ready');
        return { ...res, recoveryKey: this.cfg.recoveryKey, status: this.status() };
      } catch (e) {
        this.set('error', e.message);
        throw e;
      }
    });
  }

  /** Set this computer up to use the practice's server on another computer. */
  setupClient({ url, fingerprint, name }) {
    this.cfg = this.cfg || config.defaults();
    Object.assign(this.cfg, { mode: 'client', setupComplete: true, client: { url, fingerprint, name: name || url } });
    // A client keeps no practice data and needs no keys.
    this.cfg.secrets = {}; this.cfg.dbPassword = null; this.cfg.recoveryKey = null;
    this.save();
    return this.cfg.client;
  }

  // ── running ────────────────────────────────────────────────────────────────
  start() { return this.exclusive(() => this.startInner()); }

  async startInner() {
    if (!this.cfg || this.cfg.mode !== 'server') return;
    this.set('starting', 'Starting AureonCare…');
    try {
      await pg.start(this.dataDir, this.cfg);
      await migrate(this.dataDir, this.cfg);
      this.app = this.app || new AppServer(this.dataDir, this.cfg, {
        onLog: (t) => this.log(t),
        onExit: ({ willRestart }) => this.set(willRestart ? 'starting' : 'error', willRestart ? 'AureonCare stopped unexpectedly and is restarting…' : 'AureonCare keeps stopping. Details are in logs/server.log.'),
      });
      this.app.cfg = this.cfg;
      if (!this.app.running()) await this.app.start();
      await this.applyLan();
      this.schedule();
      this.set('running', 'AureonCare is running.');
    } catch (e) {
      this.set('error', e.message);
      throw e;
    }
  }

  async applyLan() {
    if (this.proxy) { this.proxy.close(); this.proxy = null; }
    if (this.discovery) { try { this.discovery.close(); } catch (_) {} this.discovery = null; }
    if (!this.cfg.lanEnabled) return;
    this.tls = await network.ensureCertificate(this.dataDir);
    this.cfg.lanHost = network.hostName();
    this.proxy = await network.startProxy({ port: this.cfg.ports.lan, appPort: this.cfg.ports.app, key: this.tls.key, cert: this.tls.cert });
    this.discovery = network.startDiscoveryResponder(() => ({
      name: this.cfg.practiceName, host: network.hostName(), fingerprint: this.tls.fingerprint,
      url: `https://${network.lanAddresses()[0] || network.hostName()}:${this.cfg.ports.lan}`,
    }));
  }

  /** Switch access for the practice's other computers on or off. */
  setLan(enabled) {
    return this.exclusive(async () => {
      this.cfg.lanEnabled = Boolean(enabled);
      this.save();
      // The server's own addresses (for links in emails) follow the setting.
      if (this.app && this.app.running()) { await this.app.stop(); await this.app.start(); }
      await this.applyLan();
      this.set(this.state === 'error' ? 'error' : 'running', this.message);
      return this.status();
    });
  }

  saveSmtp(smtp) {
    return this.exclusive(async () => {
      this.cfg.smtp = smtp && smtp.host ? { host: String(smtp.host).trim(), port: Number(smtp.port) || 587, user: smtp.user || '', pass: smtp.pass || (this.cfg.smtp && this.cfg.smtp.pass) || '', from: smtp.from || '' } : null;
      this.save();
      if (this.app && this.app.running()) { await this.app.stop(); await this.app.start(); }
      return this.status();
    });
  }

  stop() {
    return this.exclusive(async () => {
      if (this.timer) { clearInterval(this.timer); this.timer = null; }
      if (this.proxy) { this.proxy.close(); this.proxy = null; }
      if (this.discovery) { try { this.discovery.close(); } catch (_) {} this.discovery = null; }
      if (this.app) await this.app.stop();
      if (this.cfg && this.cfg.mode === 'server') await pg.stop(this.dataDir).catch(() => {});
      this.set('stopped', 'AureonCare is stopped.');
    });
  }

  // ── schedule: daily jobs and the nightly backup ────────────────────────────
  schedule() {
    if (this.timer) return;
    this.timer = setInterval(() => this.tick().catch((e) => this.log(`[schedule] ${e.message}`)), 60 * 1000);
    if (this.timer.unref) this.timer.unref();
    setTimeout(() => this.tick().catch(() => {}), 30 * 1000).unref?.();
  }

  async tick(now = new Date()) {
    if (this.state !== 'running') return;
    const today = now.toISOString().slice(0, 10);
    const hhmm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    // The cloud's daily jobs, at the same times of day (local time here).
    for (const [job, at] of [['memberships', '05:30'], ['reminders', '06:00']]) {
      if (hhmm >= at && this.lastJobs[job] !== today) {
        this.lastJobs[job] = today;
        const r = await runJob(this.cfg, job);
        this.log(`[jobs] ${job}: ${r.status}`);
      }
    }
    // Outgoing webhooks to other apps (Integration API), every 5 minutes.
    if (!this.lastJobs.webhooks || now - this.lastJobs.webhooks >= 5 * 60 * 1000) {
      this.lastJobs.webhooks = now;
      await runJob(this.cfg, 'webhooks');
    }
    // Nightly backup at the chosen time; if the computer was off then, at the next chance.
    const b = this.cfg.backup;
    const last = b.lastAt ? new Date(b.lastAt) : null;
    const dueToday = hhmm >= (b.time || '02:00');
    const doneToday = last && last.toISOString().slice(0, 10) === today && last.getHours() * 60 + last.getMinutes() >= toMinutes(b.time || '02:00');
    const overdue = !last || now - last > 26 * 3600 * 1000;
    if ((dueToday && !doneToday) || overdue) await this.backupNow('scheduled').catch(() => {});
  }

  // ── backups ────────────────────────────────────────────────────────────────
  backupNow(reason = 'manual') {
    return this.exclusive(async () => {
      const dir = this.cfg.backup.dir || this.defaultBackupDir;
      const was = this.state;
      this.set('backing_up', 'Backing up. AureonCare pauses for a moment…');
      let file = null, error = null;
      try {
        if (this.app) await this.app.stop();
        await pg.stop(this.dataDir);
        file = await backup.create(this.dataDir, dir, this.cfg.recoveryKey);
        backup.prune(dir, this.cfg.backup.keep || 14);
      } catch (e) {
        error = e.message;
      } finally {
        this.cfg.backup = { ...this.cfg.backup, lastAt: new Date().toISOString(), lastFile: file, lastError: error, lastReason: reason };
        this.save();
        try {
          await pg.start(this.dataDir, this.cfg);
          if (this.app) await this.app.start();
          this.set(was === 'error' ? 'error' : 'running', error ? `The backup failed: ${error}` : `Backed up to ${file}.`);
        } catch (e) {
          this.set('error', `AureonCare could not start again after the backup: ${e.message}`);
        }
      }
      if (error) throw new Error(error);
      return { file };
    });
  }

  setBackupOptions({ dir, time, keep }) {
    if (dir) { fs.mkdirSync(dir, { recursive: true }); fs.accessSync(dir, fs.constants.W_OK); this.cfg.backup.dir = dir; }
    if (time && /^\d{2}:\d{2}$/.test(time)) this.cfg.backup.time = time;
    if (keep && Number(keep) >= 1 && Number(keep) <= 365) this.cfg.backup.keep = Number(keep);
    this.save();
    return this.status();
  }

  /**
   * Restore a backup onto this computer: everything now on it is replaced. The current data is
   * kept beside it (data folder ".before-restore-<date>") until the restore has started.
   */
  restore(file, recoveryKey) {
    return this.exclusive(async () => {
      const key = recoveryKey || (this.cfg && this.cfg.recoveryKey);
      if (!key) throw new Error('Enter the recovery key that was shown when AureonCare was first set up.');
      await backup.verify(file, key);
      this.set('restoring', 'Restoring the backup…');
      const staging = path.join(this.dataDir, `.restore-${Date.now()}`);
      const aside = path.join(this.dataDir, `.before-restore-${Date.now()}`);
      try {
        await backup.extract(file, key, staging);
        if (this.app) await this.app.stop();
        if (this.cfg && this.cfg.mode === 'server') await pg.stop(this.dataDir).catch(() => {});
        fs.mkdirSync(aside, { recursive: true });
        for (const p of backup.PARTS) {
          if (fs.existsSync(path.join(this.dataDir, p))) fs.renameSync(path.join(this.dataDir, p), path.join(aside, p));
          if (fs.existsSync(path.join(staging, p))) fs.renameSync(path.join(staging, p), path.join(this.dataDir, p));
        }
        fs.rmSync(staging, { recursive: true, force: true });
        this.cfg = config.load(this.dataDir);
        // The restored practice keeps its keys; this computer's backup folder and network
        // setting apply from now on.
        this.cfg.mode = 'server'; this.cfg.setupComplete = true; this.cfg.recoveryKey = key;
        this.cfg.ports = await freePorts(this.cfg.ports);
        this.save();
        this.app = null;
        await this.startInner();
        return { aside };
      } catch (e) {
        this.set('error', `The restore did not finish: ${e.message}`);
        throw e;
      }
    });
  }
}

const toMinutes = (t) => { const [h, m] = String(t).split(':').map(Number); return h * 60 + m; };

/** Use the preferred ports, or the next free ones if something else on this computer has them. */
async function freePorts(ports) {
  const net = require('net');
  const free = (port) => new Promise((resolve) => {
    const s = net.createServer();
    s.once('error', () => resolve(false));
    s.listen(port, '127.0.0.1', () => s.close(() => resolve(true)));
  });
  const out = { ...ports };
  const taken = new Set();
  for (const k of ['db', 'app', 'lan']) {
    let p = out[k];
    while (taken.has(p) || !(await free(p))) p += 10;
    out[k] = p; taken.add(p);
  }
  return out;
}

module.exports = { Controller, paths };
