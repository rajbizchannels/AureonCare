// Upload scanning: decide what each uploaded file really is, whether it is allowed where it
// was sent, and whether it is safe — then pass it, clean it, hold it for review, or refuse it.
//
// Everything runs inside this server. No file, and nothing about a file, is sent anywhere;
// the only network traffic is the optional download of a public list of known-malware
// fingerprints (see ./fingerprints.js), which brings data in and sends nothing out.
//
// The pipeline, once per file, at upload:
//   1. Fingerprint (SHA-256) against the practice's blocklist and, if switched on, the
//      known-malware list.                                            → refused
//   2. Real type from the file's header and Magika's model; checked against the area's
//      allowed types and the always-refused list.                     → refused
//   3. Structure checks: macros, embedded objects, remote templates, zip bombs; PDFs are
//      rewritten without scripts, launch actions and attached files.  → cleaned / held / refused
//   4. YARA-X rules for known test files, hidden programs and script payloads.
//                                                                     → refused / held
// Every outcome is written to file_scan_events with who uploaded the file and when.

const crypto = require('crypto');
const { TYPES, TYPE_KEYS, AREAS, ALWAYS_REFUSED, DANGEROUS_EXT, extOf } = require('./types');
const engines = require('./engines');
const { cleanPdf, inspectZip, inspectCfb } = require('./inspect');

const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

// Magika labels that are text we accept, and labels that mean code or markup.
const TEXT_OK = new Set(['txt', 'markdown', 'randomtxt', 'csv', 'tsv', 'rst', 'srt', 'vtt', 'unknown']);
const CSV_LABELS = new Set(['csv', 'tsv']);
const EXECUTABLE_LABELS = new Set(['pebin', 'elf', 'macho', 'msi', 'apk', 'dex', 'jar', 'javabytecode', 'pythonbytecode', 'wasm', 'coff', 'lnk', 'chm', 'hlp', 'crx', 'xpi', 'deb', 'rpm', 'dmg', 'swf']);
const SCRIPT_LABELS = new Set(['javascript', 'typescript', 'html', 'svg', 'xml', 'vba', 'powershell', 'batch', 'shell', 'python', 'php', 'perl', 'ruby', 'asp', 'autoit', 'autohotkey', 'lua', 'internetshortcut', 'htaccess', 'mht', 'winregistry', 'hta']);

// ── Detection ────────────────────────────────────────────────────────────────────────────

function headerType(b) {
  const at = (i, s) => b.length >= i + s.length && b.subarray(i, i + s.length).toString('latin1') === s;
  if (at(0, 'MZ') || at(0, '\x7fELF') || [0xfeedface, 0xfeedfacf, 0xcefaedfe, 0xcffaedfe].includes(b.length >= 4 ? b.readUInt32BE(0) : 0)) return 'executable';
  if (b.subarray(0, 1024).toString('latin1').includes('%PDF-')) return 'pdf';
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpeg';
  if (at(0, '\x89PNG\r\n\x1a\n')) return 'png';
  if (at(0, 'II*\x00') || at(0, 'MM\x00*')) return 'tiff';
  if (at(4, 'ftyp') && /^(heic|heix|hevc|hevx|heim|heis|mif1|msf1)$/.test(b.subarray(8, 12).toString('latin1'))) return 'heic';
  if (at(128, 'DICM')) return 'dicom';
  if (at(0, 'PK\x03\x04')) return 'zip';
  if (at(0, '\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1')) return 'cfb';
  if (at(0, 'Rar!') || at(0, '7z\xbc\xaf\x27\x1c') || (b[0] === 0x1f && b[1] === 0x8b) || at(0, 'MSCF') || at(257, 'ustar')) return 'archive';
  if (at(0, 'GIF8') || at(0, 'BM') || at(8, 'WEBP')) return 'other_image';
  return null;
}

function looksLikeText(b) {
  const sample = b.subarray(0, Math.min(b.length, 64 * 1024));
  if (sample.includes(0)) return false;
  try { new TextDecoder('utf-8', { fatal: true }).decode(sample.length === b.length ? sample : sample.subarray(0, sample.length - 4)); return true; } catch { /* not UTF-8 */ }
  // Windows-1252 text from older systems: mostly printable bytes.
  let printable = 0;
  for (const c of sample) if (c === 9 || c === 10 || c === 13 || (c >= 32 && c !== 127)) printable++;
  return printable / Math.max(1, sample.length) > 0.97;
}

/**
 * What is this file, really?
 * @returns {Promise<{type: string, magika: object|null, inspection: object|null}>}
 *   `type` is a key of TYPES, or one of: executable, script, archive, zip, cfb, other.
 */
async function detect(bytes) {
  const head = headerType(bytes);
  const ml = await engines.magika(bytes);
  let type = head;
  let inspection = null;
  let text = false;
  if (head === 'zip') {
    inspection = inspectZip(bytes);
    type = inspection.type || 'zip';
  } else if (head === 'cfb') {
    inspection = inspectCfb(bytes);
    type = inspection.type || 'cfb';
  } else if (head === 'other_image') {
    type = 'other';
  } else if (!head) {
    if (looksLikeText(bytes)) {
      text = true;
      const label = ml ? ml.label : 'txt';
      if (SCRIPT_LABELS.has(label) && (!ml || ml.score >= 0.6)) type = 'script';
      else if (CSV_LABELS.has(label)) type = 'csv';
      else if (TEXT_OK.has(label) || !ml || ml.score < 0.6) type = 'txt';
      else type = 'other';
    } else if (ml && EXECUTABLE_LABELS.has(ml.label) && ml.score >= 0.8) {
      type = 'executable';
    } else {
      type = 'other';
    }
  }
  return { type, magika: ml, inspection, text };
}

// ── Settings ─────────────────────────────────────────────────────────────────────────────

const DEFAULT_SETTINGS = {
  allowed_types: {},
  recheck_on_release: true,
  fingerprint_list_enabled: true,
  fingerprint_frequency: 'daily',
  compare_new_fingerprints: true,
  community_rules_enabled: true,
  last_fingerprint_sync_at: null,
  last_compare_at: null,
};

async function getSettings(db) {
  try {
    const { rows } = await db.query('SELECT * FROM file_scan_settings LIMIT 1');
    return { ...DEFAULT_SETTINGS, ...(rows[0] || {}), installed: true };
  } catch (err) {
    if (err.code === '42P01') return { ...DEFAULT_SETTINGS, installed: false };
    throw err;
  }
}

// Text formats share extensions: a CSV may be detected as plain text and the other way round.
const TEXT_FAMILY = new Set(['txt', 'csv']);

/** Why the file's name is not acceptable here, or null. */
function extensionProblem(ext, type, allowed) {
  if (!ext) return null;
  const allowedExts = new Set(allowed.flatMap((t) => (TYPES[t] ? TYPES[t].ext : [])));
  if (!allowedExts.has(ext)) return `Files ending .${ext} are not accepted here`;
  const fits = (t) => TYPES[t] && TYPES[t].ext.includes(ext);
  if (fits(type)) return null;
  if (TEXT_FAMILY.has(type) && [...TEXT_FAMILY].some((t) => allowed.includes(t) && fits(t))) return null;
  return `The name ends .${ext} but the file is ${TYPES[type] ? TYPES[type].label : 'something else'}`;
}

/** Extensions and media types each area accepts, for file pickers (`accept` attributes). */
function acceptLists(settings) {
  const out = {};
  for (const area of Object.keys(AREAS)) {
    const types = allowedFor(settings, area);
    const exts = [...new Set(types.flatMap((t) => TYPES[t].ext))];
    const mimes = [...new Set(types.map((t) => TYPES[t].mime))];
    out[area] = { types, extensions: exts, mimes, accept: [...exts.map((e) => `.${e}`), ...mimes].join(',') };
  }
  return out;
}

function allowedFor(settings, area) {
  const def = AREAS[area];
  if (!def) return [];
  if (!def.configurable) return def.defaults;
  const chosen = settings.allowed_types && settings.allowed_types[area];
  const list = Array.isArray(chosen) ? chosen : def.defaults;
  return list.filter((t) => TYPE_KEYS.includes(t));
}

// ── Logging ──────────────────────────────────────────────────────────────────────────────

/** Who did it, in the shape the log stores. Accepts req.actor, req.user or a plain object. */
function actorOf(src) {
  if (!src) return { id: null, kind: 'system', name: 'System' };
  if (src.kind && src.displayName !== undefined) {
    return { id: src.id || null, kind: src.kind === 'patient' ? 'patient' : 'user', name: src.displayName || src.email || null };
  }
  if (src.kind === 'system') return { id: null, kind: 'system', name: src.name || 'System' };
  const name = [src.firstName || src.first_name, src.lastName || src.last_name].filter(Boolean).join(' ') || src.email || src.name || null;
  return { id: src.id || null, kind: src.role === 'patient' ? 'patient' : (src.kind || 'user'), name };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function logEvent(db, { event, area, fileName, sha, quarantineId, actor, detail }) {
  const a = actorOf(actor);
  try {
    await db.query(
      `INSERT INTO file_scan_events (event, area, file_name, sha256, quarantine_id, actor_id, actor_kind, actor_name, detail)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [event, area || null, fileName ? String(fileName).slice(0, 255) : null, sha || null, quarantineId || null,
        a.id && UUID.test(String(a.id)) ? a.id : null, a.kind, a.name ? String(a.name).slice(0, 200) : null, JSON.stringify(detail || {})]);
  } catch (err) {
    if (err.code !== '42P01') console.error('[fileSecurity] could not write event:', err.message);
  }
}

// ── Lookups ──────────────────────────────────────────────────────────────────────────────

async function blocked(db, sha) {
  try {
    const { rows } = await db.query('SELECT reason, blocked_at FROM file_blocklist WHERE sha256 = $1', [sha]);
    return rows[0] || null;
  } catch (err) { if (err.code === '42P01') return null; throw err; }
}

async function knownMalware(db, sha) {
  try {
    const { rows } = await db.query('SELECT source, signature FROM public.malware_fingerprints WHERE sha256 = $1', [sha]);
    return rows[0] || null;
  } catch (err) { if (err.code === '42P01') return null; throw err; }
}

async function addToBlocklist(db, { sha, fileName, type, size, area, reason, source, quarantineId, uploader, uploadedAt, by, sweep = true }) {
  const u = actorOf(uploader);
  const b = actorOf(by);
  try {
    await db.query(
      `INSERT INTO file_blocklist (sha256, file_name, detected_type, size_bytes, area, reason, source, quarantine_id,
                                   uploaded_by, uploaded_by_name, uploaded_at, blocked_by, blocked_by_name)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
       ON CONFLICT (sha256) DO NOTHING`,
      [sha, fileName ? String(fileName).slice(0, 255) : null, type || null, size || null, area || null, reason || null, source, quarantineId || null,
        u.id && UUID.test(String(u.id)) ? u.id : null, u.name, uploadedAt || new Date(),
        b.id && UUID.test(String(b.id)) ? b.id : null, b.name]);
  } catch (err) { if (err.code !== '42P01') throw err; return; }
  // A file blocked by the scan may already be stored from before (for example when a new rule
  // catches it): delete those copies too, including cloud copies, and log it.
  if (!sweep) return;
  try {
    const removed = await removeStoredCopies(db, sha);
    if (removed.length) {
      await logEvent(db, { event: 'blocked', area, fileName, sha, actor: null,
        detail: { note: 'Stored copies of a file blocked by the scan were removed', reason: reason || null, removed } });
    }
  } catch (err) { console.error('[fileSecurity] could not remove stored copies:', err.message); }
}

// ── The scan ─────────────────────────────────────────────────────────────────────────────

/**
 * Scan one uploaded file.
 *
 * @param {object} o
 * @param {object} o.db        tenant-scoped db (req.db). Must NOT be inside an open
 *                              transaction: a failed lookup would abort it.
 * @param {string} o.area      key of AREAS
 * @param {string} o.fileName  name as uploaded
 * @param {string} [o.claimedType] MIME type the client claimed (logged, never trusted)
 * @param {Buffer} o.bytes
 * @param {object} o.actor     who uploaded it (req.actor / req.user / {kind:'system', name})
 * @param {object} [o.context] where the file was going; kept with a held file so release can deliver it
 * @param {boolean} [o.logUpload=true]
 * @returns {Promise<{verdict: 'clean'|'quarantined'|'refused', bytes: Buffer, sha256: string,
 *   type: string, mime: string, reasons: string[], cleaned: string[], message: string, quarantineId?: string}>}
 */
async function scanUpload(o) {
  const { db, area, fileName, claimedType, actor, context } = o;
  const bytes = Buffer.isBuffer(o.bytes) ? o.bytes : Buffer.from(o.bytes || []);
  const sha = sha256(bytes);
  const settings = await getSettings(db);
  const areaDef = AREAS[area] || AREAS.messages;
  const base = { sha256: sha, bytes, cleaned: [], reasons: [], type: null, mime: 'application/octet-stream' };
  const finish = async (res) => {
    const out = { ...base, ...res };
    if (out.verdict === 'quarantined' && !areaDef.quarantine) out.verdict = 'refused';
    if (out.verdict === 'quarantined') {
      if (!settings.installed) {
        out.verdict = 'refused';
        out.reasons = [...out.reasons, 'Quarantine is not set up yet'];
      } else {
        out.quarantineId = await hold(db, { area, fileName, claimedType, bytes: o.bytes, sha, type: out.type, reasons: out.reasons, actor, context });
      }
    }
    out.message = messageFor(out, fileName);
    await logEvent(db, {
      event: out.verdict === 'clean' ? (out.cleaned.length ? 'cleaned' : 'passed') : out.verdict,
      area, fileName, sha, quarantineId: out.quarantineId, actor,
      detail: { type: out.type, size: bytes.length, claimedType: claimedType || null, reasons: out.reasons, cleaned: out.cleaned, magika: res.magika || null },
    });
    delete out.magika;
    return out;
  };

  if (o.logUpload !== false) {
    await logEvent(db, { event: 'uploaded', area, fileName, sha, actor, detail: { size: bytes.length, claimedType: claimedType || null } });
  }

  if (bytes.length === 0) return finish({ verdict: 'refused', reasons: ['The file is empty'] });

  // 1. Fingerprints.
  const onBlocklist = await blocked(db, sha);
  if (onBlocklist) return finish({ verdict: 'refused', reasons: ['This exact file was blocked permanently by the practice'] });
  if (settings.fingerprint_list_enabled) {
    const known = await knownMalware(db, sha);
    if (known) {
      await addToBlocklist(db, { sha, fileName, size: bytes.length, area, reason: `Known malware${known.signature ? ` (${known.signature})` : ''}`, source: 'fingerprint_list', uploader: actor });
      return finish({ verdict: 'refused', reasons: [`Matches known malware${known.signature ? ` (${known.signature})` : ''}`] });
    }
  }

  // Known-bad content (the EICAR test file, for one) is refused and its fingerprint blocked
  // before anything else, so it lands on the blocklist whatever it pretends to be.
  const yaraOpts = { community: settings.community_rules_enabled !== false };
  const early = await engines.yara(bytes, yaraOpts);
  const knownBad = (early || []).filter((m) => m.action === 'block');
  if (knownBad.length) {
    const reason = knownBad.map((m) => m.description).join('; ');
    await addToBlocklist(db, { sha, fileName, size: bytes.length, area, reason, source: 'scan', uploader: actor });
    return finish({ verdict: 'refused', reasons: [reason] });
  }

  // 2. Name and real type.
  const ext = extOf(fileName);
  if (DANGEROUS_EXT.has(ext)) return finish({ verdict: 'refused', reasons: [`Files ending .${ext} are not accepted`] });
  const found = await detect(bytes);
  // Data files (X12 remittances, CSV exports) are plain text in formats the model has no
  // label for; any text that is not code is fine there, because it is parsed, never opened.
  const type = area === 'data_import' && found.text && found.type === 'other' ? 'txt' : found.type;
  base.type = type;
  base.mime = TYPES[type] ? TYPES[type].mime : 'application/octet-stream';
  const magikaInfo = found.magika ? { label: found.magika.label, score: Math.round(found.magika.score * 1000) / 1000 } : null;

  if (type === 'executable') return finish({ verdict: 'refused', reasons: ['Programs are not accepted'], magika: magikaInfo });
  if (type === 'script') return finish({ verdict: 'refused', reasons: [`Code or web pages are not accepted (looks like ${found.magika ? found.magika.label : 'a script'})`], magika: magikaInfo });
  if (found.inspection && found.inspection.refuse.length) return finish({ verdict: 'refused', reasons: found.inspection.refuse, magika: magikaInfo });
  if (type === 'archive' || type === 'zip') return finish({ verdict: 'refused', reasons: ['Archives are not accepted; send the files inside instead'], magika: magikaInfo });
  const allowed = allowedFor(settings, area);
  if (!allowed.includes(type)) {
    const what = TYPES[type] ? TYPES[type].label : (found.magika && found.magika.label !== 'unknown' ? found.magika.label.toUpperCase() : 'this kind of file');
    return finish({ verdict: 'refused', reasons: [`${what} is not accepted here`], magika: magikaInfo });
  }
  // The name has to agree: only extensions of the allowed types, and one that fits what the
  // file really is. A name with no extension (a camera capture, a pasted image) is judged by
  // content alone. Photos are exempt: the browser converts HEIC and DICOM to JPEG or PNG
  // before sending, keeping the original name, and the server re-saves them anyway.
  const nameIssue = AREAS[area].checkName === false ? null : extensionProblem(ext, type, allowed);
  if (nameIssue) return finish({ verdict: 'refused', reasons: [nameIssue], magika: magikaInfo });

  const toHold = [];
  if (found.inspection) toHold.push(...found.inspection.hold);
  // A file whose header says one thing and whose content another is a known trick.
  if (found.magika && found.magika.score >= 0.95 && (EXECUTABLE_LABELS.has(found.magika.label) || ['html', 'javascript', 'vba', 'powershell'].includes(found.magika.label)) && !['txt', 'csv'].includes(type)) {
    toHold.push(`Looks like ${TYPES[type].label} but its content looks like ${found.magika.label}`);
  }

  // 3. PDFs: remove active content.
  let finalBytes = bytes;
  const cleaned = [];
  if (type === 'pdf') {
    const pdf = await cleanPdf(bytes);
    toHold.push(...pdf.hold);
    if (pdf.bytes) { finalBytes = pdf.bytes; cleaned.push(...pdf.cleaned); }
  }

  // 4. Rules.
  const matches = finalBytes === bytes ? early : await engines.yara(finalBytes, yaraOpts);
  if (matches === null) {
    toHold.push('Malware rules could not run');
  } else {
    const blocking = matches.filter((m) => m.action === 'block');
    if (blocking.length) {
      const reason = blocking.map((m) => m.description).join('; ');
      await addToBlocklist(db, { sha, fileName, type, size: bytes.length, area, reason, source: 'scan', uploader: actor });
      return finish({ verdict: 'refused', reasons: [reason], magika: magikaInfo });
    }
    // Scanned after cleaning, so a PDF rule match means something could not be removed.
    for (const m of matches) toHold.push(m.description);
  }

  if (toHold.length) return finish({ verdict: 'quarantined', reasons: [...new Set(toHold)], magika: magikaInfo });
  return finish({ verdict: 'clean', bytes: finalBytes, cleaned, magika: magikaInfo });
}

function messageFor(r, fileName) {
  const name = `"${String(fileName || 'file').slice(0, 120)}"`;
  if (r.verdict === 'quarantined') return `${name} is being held for a security review. The practice will release it or remove it; you don't need to send it again.`;
  if (r.verdict === 'refused') return `${name} was not accepted: ${r.reasons.join('; ')}.`;
  if (r.cleaned && r.cleaned.length) return `${name} was accepted with active content removed (${r.cleaned.join(', ')}).`;
  return `${name} passed the security scan.`;
}

// ── Quarantine ───────────────────────────────────────────────────────────────────────────

async function hold(db, { area, fileName, claimedType, bytes, sha, type, reasons, actor, context }) {
  const { encrypt } = require('../../utils/messageCrypto');
  const enc = encrypt(Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes));
  const a = actorOf(actor);
  const { rows } = await db.query(
    `INSERT INTO file_quarantine (area, file_name, claimed_type, detected_type, size_bytes, sha256, reasons,
                                  content_ciphertext, content_iv, content_tag, key_version, context,
                                  uploaded_by, uploaded_by_kind, uploaded_by_name)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) RETURNING id`,
    [area, String(fileName || 'file').slice(0, 255), claimedType ? String(claimedType).slice(0, 120) : null, type || null,
      (bytes && bytes.length) || 0, sha, JSON.stringify(reasons || []), enc.ciphertext, enc.iv, enc.tag, enc.keyVersion,
      JSON.stringify(context || {}), a.id && UUID.test(String(a.id)) ? a.id : null, a.kind, a.name]);
  // Tell the reviewers (My Notifications → Security). The email leaves out the file name.
  await require('../staffNotifications').notifyEligible(db, null, 'file_security.quarantined', {
    type: 'file_security.quarantined',
    inApp: `"${String(fileName || 'file').slice(0, 120)}"${a.name ? ` from ${a.name}` : ''} is held for a security review (Settings → Security).`,
    subject: 'A file is held for a security review',
    html: '<p>An uploaded file is held for a security review in AureonCare. Review it under Settings → Security → File security.</p>',
    whatsappText: 'An uploaded file is held for a security review in AureonCare (Settings → Security).',
    whatsappSummary: 'an uploaded file is held for a security review',
  }).catch(() => {});
  return rows[0].id;
}

// Release handlers by area: each delivers a released file to where it was going.
const deliveries = {};
function registerDelivery(area, fn) { deliveries[area] = fn; }

class ReviewError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

async function loadItem(db, id) {
  if (!UUID.test(String(id))) throw new ReviewError(404, 'Not found');
  const { rows } = await db.query('SELECT * FROM file_quarantine WHERE id = $1', [id]);
  if (!rows[0]) throw new ReviewError(404, 'Not found');
  return rows[0];
}

/**
 * Release a held file: re-check it (if switched on), deliver it, record who released it.
 * A file that has meanwhile become known malware is blocked instead, and the caller told.
 */
async function release(db, id, { reviewer, note, req }) {
  const item = await loadItem(db, id);
  if (item.status !== 'quarantined') throw new ReviewError(409, `Already ${item.status}`);
  const settings = await getSettings(db);

  if (item.origin === 'fingerprint_match') {
    await db.query("UPDATE file_fingerprints SET status = 'ok' WHERE (ref_table, ref_id) = ($1, $2)", [item.stored_ref && item.stored_ref.ref_table, item.stored_ref && item.stored_ref.ref_id]);
    await finishReview(db, item, 'released', reviewer, note, null);
    return { status: 'released', message: 'Marked safe. The stored file is available again.' };
  }

  const { decryptToBuffer } = require('../../utils/messageCrypto');
  let bytes = decryptToBuffer({ ciphertext: item.content_ciphertext, iv: item.content_iv, tag: item.content_tag });

  if (settings.recheck_on_release) {
    const known = (await blocked(db, item.sha256)) || (settings.fingerprint_list_enabled ? await knownMalware(db, item.sha256) : null);
    const matches = (await engines.yara(bytes, { community: settings.community_rules_enabled !== false })) || [];
    const blocking = matches.filter((m) => m.action === 'block');
    await logEvent(db, { event: 'rechecked', area: item.area, fileName: item.file_name, sha: item.sha256, quarantineId: item.id, actor: reviewer,
      detail: { knownMalware: !!known, rules: matches.map((m) => m.rule) } });
    if (known || blocking.length) {
      const reason = known ? 'Now matches known malware' : blocking.map((m) => m.description).join('; ');
      await block(db, id, { reviewer, note: `Blocked automatically on release: ${reason}`, automatic: true });
      throw new ReviewError(409, `Not released: the re-check found ${reason.toLowerCase()}. The file has been blocked.`);
    }
    if (item.detected_type === 'pdf') {
      const pdf = await cleanPdf(bytes);
      if (pdf.bytes) bytes = pdf.bytes;
    }
  }

  const deliver = deliveries[item.area];
  if (!deliver) throw new ReviewError(500, 'No delivery for this area');
  const delivered = await deliver({ db, item, bytes, req, reviewer });
  await finishReview(db, item, 'released', reviewer, note, delivered || null);
  return { status: 'released', delivered: delivered || null, message: 'Released and delivered.' };
}

/** Block a held file permanently: delete its contents, keep its details and fingerprint. */
async function block(db, id, { reviewer, note, automatic = false }) {
  const item = await loadItem(db, id);
  if (item.status !== 'quarantined') throw new ReviewError(409, `Already ${item.status}`);
  await addToBlocklist(db, {
    sha: item.sha256, fileName: item.file_name, type: item.detected_type, size: item.size_bytes, area: item.area,
    reason: note || (item.reasons || []).join('; ') || 'Blocked by reviewer', source: automatic ? 'scan' : 'review',
    quarantineId: item.id, uploader: { id: item.uploaded_by, kind: item.uploaded_by_kind, name: item.uploaded_by_name }, uploadedAt: item.uploaded_at, by: reviewer,
    sweep: false,
  });
  await db.query(
    `UPDATE file_quarantine SET content_ciphertext = NULL, content_iv = NULL, content_tag = NULL WHERE id = $1`, [item.id]);
  const removed = await removeStoredCopies(db, item.sha256);
  // Other held copies of the same file have nothing left to release: close them as blocked too.
  const { rows: others } = await db.query(
    `SELECT * FROM file_quarantine WHERE sha256 = $1 AND status = 'quarantined' AND id <> $2`, [item.sha256, item.id]);
  for (const other of others) {
    await db.query(`UPDATE file_quarantine SET content_ciphertext = NULL, content_iv = NULL, content_tag = NULL WHERE id = $1`, [other.id]);
    await finishReview(db, other, 'blocked', reviewer, 'Same file as one blocked permanently', null, null);
  }
  await finishReview(db, item, 'blocked', reviewer, note, null, removed.length ? { removed } : null);
  const cloud = removed.flatMap((r) => (r.result && r.result.cloud) || []);
  const failed = cloud.filter((c) => c.outcome === 'failed').length;
  let message = 'Blocked permanently. The file has been deleted and the same file will be refused if uploaded again.';
  if (removed.length) message += ` ${removed.length} stored ${removed.length === 1 ? 'copy was' : 'copies were'} removed`
    + (cloud.length ? `, including ${cloud.length - failed} cloud ${cloud.length - failed === 1 ? 'copy' : 'copies'}` : '') + '.';
  if (failed) message += ` ${failed} cloud ${failed === 1 ? 'copy' : 'copies'} could not be deleted; see the activity log.`;
  return { status: 'blocked', message, removed };
}

/**
 * Delete every stored copy of a blocked file: each place the same fingerprint was stored
 * (a patient document on disk and its Google Drive / OneDrive copies, a message attachment).
 * Each area registers an `${area}:remove` delivery that does the deleting and reports back.
 */
async function removeStoredCopies(db, sha) {
  const { rows } = await db.query(
    `UPDATE file_fingerprints SET status = 'blocked' WHERE sha256 = $1 AND status <> 'blocked'
      RETURNING area, ref_table, ref_id, file_name`, [sha]);
  const out = [];
  for (const fp of rows) {
    const remove = deliveries[`${fp.area}:remove`];
    const entry = { area: fp.area, fileName: fp.file_name, ref: `${fp.ref_table}:${fp.ref_id}` };
    if (remove) {
      try {
        entry.result = await remove({ db, item: { area: fp.area, file_name: fp.file_name, stored_ref: { ref_table: fp.ref_table, ref_id: fp.ref_id } } }) || null;
      } catch (err) {
        entry.error = String(err.message || err).slice(0, 300);
        console.error('[fileSecurity] could not remove stored file:', err.message);
      }
    }
    out.push(entry);
  }
  return out;
}

async function finishReview(db, item, status, reviewer, note, delivered, extra) {
  const r = actorOf(reviewer);
  await db.query(
    `UPDATE file_quarantine SET status = $2, reviewed_by = $3, reviewed_by_name = $4, reviewed_at = now(), review_note = $5, delivered_ref = $6
      WHERE id = $1`,
    [item.id, status, r.id && UUID.test(String(r.id)) ? r.id : null, r.name, note ? String(note).slice(0, 2000) : null, delivered ? JSON.stringify(delivered) : null]);
  await logEvent(db, { event: status, area: item.area, fileName: item.file_name, sha: item.sha256, quarantineId: item.id, actor: reviewer,
    detail: { note: note || null, uploadedBy: item.uploaded_by_name, origin: item.origin, delivered: delivered || null, ...(extra || {}) } });
}

// ── Stored-file fingerprints ─────────────────────────────────────────────────────────────

/** Remember the fingerprint of a stored file, so a later malware list can be checked against it. */
async function remember(db, { sha, area, refTable, refId, fileName }) {
  try {
    await db.query(
      `INSERT INTO file_fingerprints (sha256, area, ref_table, ref_id, file_name) VALUES ($1,$2,$3,$4,$5)
       ON CONFLICT (ref_table, ref_id) DO UPDATE SET sha256 = EXCLUDED.sha256, status = 'ok'`,
      [sha, area, refTable, String(refId).slice(0, 255), fileName ? String(fileName).slice(0, 255) : null]);
  } catch (err) { if (err.code !== '42P01') console.error('[fileSecurity] could not record fingerprint:', err.message); }
}

/** Is a stored file held or blocked? Downloads refuse it if so. */
async function storedStatus(db, refTable, refId) {
  try {
    const { rows } = await db.query('SELECT status FROM file_fingerprints WHERE ref_table = $1 AND ref_id = $2', [refTable, String(refId)]);
    return rows[0] ? rows[0].status : 'ok';
  } catch (err) { if (err.code === '42P01') return 'ok'; throw err; }
}

/**
 * Photos: they are re-saved as clean JPEG or PNG afterwards (utils/imageSanitize), so here
 * only the fingerprint, the real type and the known-bad rules matter. Throws ImageRejected
 * (the routes already answer that with 400) when the scan refuses the file.
 */
async function screenImage({ db, bytes, fileName, actor, area = 'images' }) {
  const { ImageRejected } = require('../../utils/imageSanitize');
  const scan = await scanUpload({ db, area, fileName: fileName || 'photo', bytes, actor });
  if (scan.verdict !== 'clean') throw new ImageRejected(scan.message);
  return scan;
}

/** Data files that are parsed, not stored: refused unless clean. Returns the scan. */
async function screenData({ db, bytes, fileName, actor }) {
  const scan = await scanUpload({ db, area: 'data_import', fileName, bytes: Buffer.isBuffer(bytes) ? bytes : Buffer.from(String(bytes || ''), 'utf8'), actor });
  return scan;
}

// ── Helpers for routes ───────────────────────────────────────────────────────────────────

/** Headers that stop a browser treating a stored file as anything other than a download. */
function safeDownloadHeaders(res, { fileName, mime, inline = false }) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  const viewable = /^(image\/(jpeg|png)|application\/pdf)$/.test(String(mime || ''));
  const disposition = inline && viewable ? 'inline' : 'attachment';
  const safe = String(fileName || 'file').replace(/["\\\r\n]/g, '').slice(0, 200);
  res.setHeader('Content-Disposition', `${disposition}; filename="${safe}"`);
  if (!viewable) res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'");
}

function describePolicy(settings) {
  return {
    types: Object.entries(TYPES).map(([key, t]) => ({ key, label: t.label, extensions: t.ext })),
    areas: Object.entries(AREAS).map(([key, a]) => ({
      key, label: a.label, configurable: a.configurable, quarantine: a.quarantine, defaults: a.defaults, allowed: allowedFor(settings, key),
    })),
    alwaysRefused: ALWAYS_REFUSED,
  };
}

module.exports = {
  scanUpload, screenImage, screenData, detect, getSettings, allowedFor, acceptLists, extensionProblem, describePolicy, logEvent, actorOf,
  release, block, registerDelivery, ReviewError, remember, storedStatus, safeDownloadHeaders,
  addToBlocklist, sha256, DEFAULT_SETTINGS, UUID,
};
