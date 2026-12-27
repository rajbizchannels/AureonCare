/**
 * This computer's AureonCare settings and keys, in config.json in the data folder.
 *
 * Generated once, at setup: the database password, the server's signing and encryption keys
 * and the recovery key that encrypts backups. They never leave this computer except inside an
 * encrypted backup. The file is readable by this user only.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const FILE = 'config.json';
const rand = (n, enc = 'base64') => crypto.randomBytes(n).toString(enc);

// Recovery key: 32 random bytes shown as 8 groups of 7 letters and digits (base32).
const B32 = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function newRecoveryKey() {
  const bytes = crypto.randomBytes(35); // 56 base32 characters
  let bits = '', out = '';
  for (const b of bytes) bits += b.toString(2).padStart(8, '0');
  for (let i = 0; i + 5 <= bits.length && out.length < 56; i += 5) out += B32[parseInt(bits.slice(i, i + 5), 2)];
  return out.match(/.{7}/g).join('-');
}
const normaliseRecoveryKey = (k) => String(k || '').toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/O/g, '0').replace(/I/g, '1');
/** The 32-byte encryption key behind a recovery key. */
const recoveryKeyBytes = (k) => crypto.createHash('sha256').update('aureoncare-backup-v1:' + normaliseRecoveryKey(k)).digest();

function defaults() {
  return {
    version: 1,
    mode: null,                 // 'server' (this computer runs AureonCare) or 'client' (connects to one)
    setupComplete: false,
    ports: { db: 54329, app: 47311, lan: 47312, oauth: 47314 },
    lanEnabled: false,
    dbPassword: rand(24, 'hex'),
    secrets: {
      AC_JWT_S: rand(48), AC_TK_S: rand(48), AC_PLAT_S: rand(48), AC_IDX_K: rand(32, 'hex'),
      AC_MSG_KEY: rand(32, 'hex'), AC_CRON_S: rand(24, 'hex'),
    },
    recoveryKey: newRecoveryKey(),
    backup: { dir: null, time: '02:00', keep: 14, lastAt: null, lastFile: null, lastError: null },
    smtp: null,                 // { host, port, user, pass, from }
    practiceName: null,
    client: null,               // { url, fingerprint, name }
  };
}

function load(dataDir) {
  const f = path.join(dataDir, FILE);
  if (!fs.existsSync(f)) return null;
  const cfg = JSON.parse(fs.readFileSync(f, 'utf8'));
  const d = defaults();
  return { ...d, ...cfg, ports: { ...d.ports, ...(cfg.ports || {}) }, backup: { ...d.backup, ...(cfg.backup || {}) }, secrets: { ...d.secrets, ...(cfg.secrets || {}) } };
}

function save(dataDir, cfg) {
  fs.mkdirSync(dataDir, { recursive: true });
  const f = path.join(dataDir, FILE);
  const tmp = f + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(cfg, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, f);
  try { fs.chmodSync(f, 0o600); } catch (_) { /* Windows: the user profile folder is already private */ }
  return cfg;
}

module.exports = { defaults, load, save, newRecoveryKey, normaliseRecoveryKey, recoveryKeyBytes };
