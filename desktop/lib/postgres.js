/**
 * The practice's PostgreSQL database, bundled with AureonCare and run by it: created on first
 * start in <data>/pgdata, listening on this computer only (127.0.0.1), password-protected.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile, spawn } = require('child_process');
const paths = require('./paths');

const DB_USER = 'aureoncare';
const DB_NAME = 'aureoncare';

function run(bin, args, opts = {}) {
  return new Promise((resolve, reject) => {
    execFile(paths.exe(bin), args, { windowsHide: true, maxBuffer: 16 * 1024 * 1024, timeout: 180000, ...opts }, (err, stdout, stderr) => {
      if (err) { err.message = `${bin} failed: ${(stderr || stdout || err.message).toString().trim().slice(-2000)}`; reject(err); }
      else resolve({ stdout: String(stdout), stderr: String(stderr) });
    });
  });
}

const pgdata = (dataDir) => path.join(dataDir, 'pgdata');
const logFile = (dataDir) => path.join(dataDir, 'logs', 'database.log');

/** Create the database cluster, the first time. */
async function init(dataDir, cfg) {
  const dir = pgdata(dataDir);
  if (fs.existsSync(path.join(dir, 'PG_VERSION'))) return false;
  fs.mkdirSync(path.join(dataDir, 'logs'), { recursive: true });
  const pw = path.join(os.tmpdir(), `ac-pw-${process.pid}-${Date.now()}`);
  fs.writeFileSync(pw, cfg.dbPassword, { mode: 0o600 });
  try {
    await run('initdb', ['-D', dir, '-U', DB_USER, `--pwfile=${pw}`, '-A', 'scram-sha-256', '-E', 'UTF8', '--locale=C']);
  } finally { fs.rmSync(pw, { force: true }); }
  fs.appendFileSync(path.join(dir, 'postgresql.conf'), [
    '', '# AureonCare',
    "listen_addresses = '127.0.0.1'",
    `port = ${cfg.ports.db}`,
    "unix_socket_directories = ''",
    'max_connections = 60',
    'shared_buffers = 128MB',
    "timezone = 'UTC'",
    '',
  ].join('\n'));
  return true;
}

async function isRunning(dataDir) {
  try { await run('pg_ctl', ['status', '-D', pgdata(dataDir)]); return true; } catch (_) { return false; }
}

/**
 * Start the database. pg_ctl is run with its output going nowhere rather than captured: the
 * server it launches inherits pg_ctl's output channels and keeps them open, so on Windows
 * anything waiting for that output to end would wait for ever. pg_ctl -w waits until the
 * database accepts connections; problems are in logs/database.log.
 */
function start(dataDir, cfg) {
  return isRunning(dataDir).then((running) => {
    if (running) return undefined;
    fs.mkdirSync(path.join(dataDir, 'logs'), { recursive: true });
    return new Promise((resolve, reject) => {
      const child = spawn(paths.exe('pg_ctl'), ['start', '-D', pgdata(dataDir), '-l', logFile(dataDir), '-w', '-t', '90', '-o', `-p ${cfg.ports.db}`],
        { stdio: 'ignore', windowsHide: true });
      const timer = setTimeout(() => reject(new Error('The database did not start within two minutes. Details are in logs/database.log.')), 120000);
      child.on('error', (e) => { clearTimeout(timer); reject(e); });
      child.on('exit', (code) => {
        clearTimeout(timer);
        if (code === 0) return resolve();
        let tail = '';
        try { tail = fs.readFileSync(logFile(dataDir), 'utf8').trim().split('\n').slice(-5).join('\n'); } catch (_) { /* no log yet */ }
        reject(new Error(`The database did not start.${tail ? `\n${tail}` : ' Details are in logs/database.log.'}`));
      });
    });
  });
}

async function stop(dataDir) {
  if (!(await isRunning(dataDir))) return;
  await run('pg_ctl', ['stop', '-D', pgdata(dataDir), '-m', 'fast', '-w', '-t', '90']);
}

/** Create the AureonCare database inside the cluster, the first time. */
async function ensureDatabase(cfg) {
  const { Client } = require('pg');
  const c = new Client({ host: '127.0.0.1', port: cfg.ports.db, user: DB_USER, password: cfg.dbPassword, database: 'postgres' });
  await c.connect();
  try {
    const { rows } = await c.query('SELECT 1 FROM pg_database WHERE datname = $1', [DB_NAME]);
    if (!rows.length) await c.query(`CREATE DATABASE ${DB_NAME} ENCODING 'UTF8' TEMPLATE template0`);
    // The extensions the migrations use, while connected as the owner.
  } finally { await c.end(); }
  const d = new Client({ host: '127.0.0.1', port: cfg.ports.db, user: DB_USER, password: cfg.dbPassword, database: DB_NAME });
  await d.connect();
  try { await d.query('CREATE EXTENSION IF NOT EXISTS pgcrypto'); } catch (_) { /* gen_random_uuid() is built in from PostgreSQL 13 */ }
  finally { await d.end(); }
}

function env(cfg) {
  return { AC_PG_URI: '', AC_DB_H: '127.0.0.1', AC_DB_P: String(cfg.ports.db), AC_DB_N: DB_NAME, AC_DB_U: DB_USER, AC_DB_W: cfg.dbPassword, AC_DB_S: 'false' };
}

module.exports = { init, start, stop, isRunning, ensureDatabase, env, pgdata, DB_USER, DB_NAME };
