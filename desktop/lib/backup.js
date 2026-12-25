/**
 * Backups of the practice's data: the database, uploaded documents and this computer's keys,
 * in one file encrypted with the practice's recovery key (AES-256-GCM).
 *
 * The database is copied while it is stopped (a "cold" copy, which is always consistent), so
 * AureonCare pauses for a few seconds to a minute; the nightly backup runs at a quiet time.
 * Each backup is read back and checked after it is written. Restoring works on this computer
 * or a new one (with the recovery key).
 *
 * File: "ACBK1\n" | 12-byte IV | encrypted tar.gz | 16-byte tag
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { pipeline } = require('stream/promises');
const { Transform } = require('stream');
const zlib = require('zlib');
const { recoveryKeyBytes } = require('./config');

const MAGIC = Buffer.from('ACBK1\n');
const PARTS = ['pgdata', 'uploads', 'tls', 'config.json'];

function stamp(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
}

/** Write an encrypted backup of dataDir into backupDir. The database must be stopped. → file */
async function create(dataDir, backupDir, recoveryKey) {
  const tar = require('tar');
  fs.mkdirSync(backupDir, { recursive: true });
  const file = path.join(backupDir, `AureonCare-backup-${stamp()}.acbackup`);
  const tmp = file + '.part';
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', recoveryKeyBytes(recoveryKey), iv);
  const out = fs.createWriteStream(tmp, { mode: 0o600 });
  out.write(MAGIC); out.write(iv);
  const parts = PARTS.filter((p) => fs.existsSync(path.join(dataDir, p)));
  await pipeline(
    tar.c({ cwd: dataDir, portable: true, noMtime: false, filter: (p) => !/postmaster\.(pid|opts)$/.test(p) }, parts),
    zlib.createGzip({ level: 6 }),
    cipher,
    out,
  );
  fs.appendFileSync(tmp, cipher.getAuthTag());
  await verify(tmp, recoveryKey);
  fs.renameSync(tmp, file);
  return file;
}

/** A readable stream of the backup's tar.gz, decrypted; throws at the end if anything was changed. */
function decrypting(file, recoveryKey) {
  const size = fs.statSync(file).size;
  if (size < MAGIC.length + 12 + 16) throw new Error('This file is too small to be an AureonCare backup.');
  const fd = fs.openSync(file, 'r');
  const head = Buffer.alloc(MAGIC.length + 12);
  fs.readSync(fd, head, 0, head.length, 0);
  const tag = Buffer.alloc(16);
  fs.readSync(fd, tag, 0, 16, size - 16);
  fs.closeSync(fd);
  if (!head.subarray(0, MAGIC.length).equals(MAGIC)) throw new Error('This is not an AureonCare backup file.');
  const decipher = crypto.createDecipheriv('aes-256-gcm', recoveryKeyBytes(recoveryKey), head.subarray(MAGIC.length));
  decipher.setAuthTag(tag);
  const src = fs.createReadStream(file, { start: head.length, end: size - 17 });
  return { src, decipher };
}

// With the wrong key the decrypted bytes are noise, so unpacking fails before the final
// integrity check does; either way the answer is the same.
const friendly = (e) => (/^This (backup|is not)/.test(e.message) ? e
  : new Error('This backup cannot be opened with that recovery key, or the file is damaged.'));

/** Read the whole backup back and check it opens and holds a database. */
async function verify(file, recoveryKey) {
  const tar = require('tar');
  const { src, decipher } = decrypting(file, recoveryKey);
  const seen = new Set();
  try {
    await pipeline(src, decipher, zlib.createGunzip(), tar.t({ onentry: (e) => seen.add(String(e.path).split('/')[0]) }));
  } catch (e) { throw friendly(e); }
  if (!seen.has('pgdata') || !seen.has('config.json')) throw new Error('This backup is incomplete (no database in it).');
  return true;
}

/** Unpack a backup into dest (a new, empty folder). The caller swaps it in. */
async function extract(file, recoveryKey, dest) {
  const tar = require('tar');
  fs.mkdirSync(dest, { recursive: true });
  const { src, decipher } = decrypting(file, recoveryKey);
  try {
    await pipeline(src, decipher, zlib.createGunzip(), tar.x({ cwd: dest, preservePaths: false, strict: true }));
  } catch (e) { throw friendly(e); }
  if (!fs.existsSync(path.join(dest, 'pgdata', 'PG_VERSION'))) throw new Error('This backup is incomplete (no database in it).');
  return dest;
}

/** Keep the newest `keep` backups in the folder; remove older ones. */
function prune(backupDir, keep) {
  const files = fs.readdirSync(backupDir).filter((f) => /^AureonCare-backup-.*\.acbackup$/.test(f)).sort().reverse();
  const removed = [];
  for (const f of files.slice(Math.max(1, keep))) { fs.rmSync(path.join(backupDir, f), { force: true }); removed.push(f); }
  // Leftovers of a backup that was interrupted.
  for (const f of fs.readdirSync(backupDir).filter((x) => x.endsWith('.acbackup.part'))) fs.rmSync(path.join(backupDir, f), { force: true });
  return removed;
}

function list(backupDir) {
  if (!backupDir || !fs.existsSync(backupDir)) return [];
  return fs.readdirSync(backupDir).filter((f) => /^AureonCare-backup-.*\.acbackup$/.test(f)).sort().reverse()
    .map((f) => { const st = fs.statSync(path.join(backupDir, f)); return { file: path.join(backupDir, f), name: f, size: st.size, at: st.mtime.toISOString() }; });
}

module.exports = { create, verify, extract, prune, list, PARTS };
