// Structure checks and cleaning for the document types the app accepts.
//
// Each check returns findings rather than throwing:
//   { type, refuse: [reasons], hold: [reasons], cleaned: [what was removed], bytes }
// `refuse` means the file is never accepted (macros, archives in disguise, zip bombs);
// `hold` means a person should look before it is delivered; `bytes` is set when the file
// was rewritten without its active content.

const { unzipSync, strFromU8 } = require('fflate');

const MAX_UNPACKED = 200 * 1024 * 1024; // a document that unpacks past this is refused
const MAX_RATIO = 150;                   // ... or that unpacks to 150× its packed size

// ── PDF ──────────────────────────────────────────────────────────────────────────────────

const PDF_DANGEROUS_ACTIONS = new Set(['JavaScript', 'Launch', 'SubmitForm', 'ImportData', 'GoToE', 'RichMediaExecute', 'Rendition', 'ResetForm']);

/**
 * Remove scripts, automatic actions, launch actions, embedded files and form submission
 * from a PDF. The page content is untouched.
 *
 * A PDF with nothing to remove is returned as it came, byte for byte, so digitally signed
 * documents (lab reports, referrals) keep a valid signature.
 */
async function cleanPdf(bytes) {
  const out = { type: 'pdf', refuse: [], hold: [], cleaned: [], bytes: null };
  const head = bytes.subarray(0, Math.min(bytes.length, 4096)).toString('latin1');
  const tail = bytes.subarray(Math.max(0, bytes.length - 4096)).toString('latin1');
  if (/\/Encrypt\b/.test(head + tail) || /\/Encrypt\s/.test(bytes.toString('latin1'))) {
    out.hold.push('Password-protected or encrypted PDF: its contents cannot be checked');
    return out;
  }
  let PDFDocument; let PDFName; let PDFDict; let PDFArray; let PDFRef;
  try {
    ({ PDFDocument, PDFName, PDFDict, PDFArray, PDFRef } = require('pdf-lib'));
  } catch (err) {
    out.hold.push('PDF checker unavailable');
    return out;
  }
  let doc;
  try {
    doc = await PDFDocument.load(bytes, { updateMetadata: false, throwOnInvalidObject: false });
  } catch (err) {
    out.hold.push('PDF is damaged or unusual and could not be checked for active content');
    return out;
  }
  const ctx = doc.context;
  const N = (s) => PDFName.of(s);
  const resolve = (v) => (v instanceof PDFRef ? ctx.lookup(v) : v);
  const isDangerousAction = (v) => {
    const d = resolve(v);
    if (!(d instanceof PDFDict)) return false;
    const s = d.get(N('S'));
    return s && PDFDangerousName(s);
  };
  function PDFDangerousName(s) {
    const name = String(s).replace(/^\//, '');
    return PDF_DANGEROUS_ACTIONS.has(name);
  }
  const removed = new Set();
  const drop = (dict, key, what) => {
    if (dict.has(N(key))) { dict.delete(N(key)); removed.add(what); }
  };

  // Catalog-level: open actions, document scripts, embedded files, XFA forms.
  const catalog = doc.catalog;
  if (catalog.has(N('OpenAction')) && isDangerousAction(catalog.get(N('OpenAction')))) drop(catalog, 'OpenAction', 'automatic action on opening');
  drop(catalog, 'AA', 'automatic actions');
  const names = resolve(catalog.get(N('Names')));
  if (names instanceof PDFDict) {
    drop(names, 'JavaScript', 'document scripts');
    drop(names, 'EmbeddedFiles', 'embedded files');
  }
  const acro = resolve(catalog.get(N('AcroForm')));
  if (acro instanceof PDFDict) drop(acro, 'XFA', 'XFA form scripts');

  // Every object: additional actions, scripts, dangerous actions, attached files.
  for (const [, obj] of ctx.enumerateIndirectObjects()) {
    const dict = obj instanceof PDFDict ? obj : (obj && obj.dict instanceof PDFDict ? obj.dict : null);
    if (!dict) continue;
    drop(dict, 'AA', 'automatic actions');
    drop(dict, 'JS', 'scripts');
    // The action object itself, so nothing reachable or orphaned still names a script.
    const s = dict.get(N('S'));
    if (s && PDFDangerousName(s)) {
      for (const k of ['S', 'JS', 'F', 'Win', 'Mac', 'Unix', 'Fields', 'Next']) dict.delete(N(k));
      removed.add('scripts and launch actions');
    }
    for (const key of ['A', 'Next']) {
      const v = dict.get(N(key));
      if (!v) continue;
      if (isDangerousAction(v)) { dict.delete(N(key)); removed.add('scripts and launch actions'); }
      else if (v instanceof PDFArray) {
        for (let i = v.size() - 1; i >= 0; i--) if (isDangerousAction(v.get(i))) { v.remove(i); removed.add('scripts and launch actions'); }
      }
    }
    const type = dict.get(N('Type'));
    const subtype = dict.get(N('Subtype'));
    if ((subtype && String(subtype) === '/FileAttachment') || (type && String(type) === '/EmbeddedFile')) {
      drop(dict, 'FS', 'attached files');
      if (type && String(type) === '/EmbeddedFile' && obj.contents) removed.add('attached files');
    }
    if (subtype && ['/RichMedia', '/Screen', '/Movie', '/3D'].includes(String(subtype))) {
      drop(dict, 'RichMediaContent', 'embedded media');
      drop(dict, 'RichMediaSettings', 'embedded media');
    }
    if (type && String(type) === '/EmbeddedFile') {
      // Drop the attached file's bytes by emptying the stream.
      try {
        const ref = [...ctx.enumerateIndirectObjects()].find(([, o]) => o === obj);
        if (ref) ctx.assign(ref[0], ctx.flateStream(new Uint8Array(0)));
      } catch { /* the catalog link is already gone */ }
    }
  }

  if (removed.size === 0) return out;
  try {
    const saved = await doc.save({ useObjectStreams: false, addDefaultPage: false, updateFieldAppearances: false });
    out.bytes = Buffer.from(saved);
    out.cleaned = [...removed];
  } catch (err) {
    out.hold.push('PDF contains active content that could not be removed safely');
  }
  return out;
}

// ── Office Open XML (.docx / .xlsx) ──────────────────────────────────────────────────────

function inspectZip(bytes) {
  const out = { type: null, refuse: [], hold: [], cleaned: [], bytes: null };
  const entries = [];
  try {
    unzipSync(bytes, { filter: (f) => { entries.push({ name: f.name, size: f.size, originalSize: f.originalSize }); return false; } });
  } catch (err) {
    out.refuse.push('Damaged or unusual archive');
    return out;
  }
  const unpacked = entries.reduce((n, e) => n + (e.originalSize || 0), 0);
  if (unpacked > MAX_UNPACKED || (unpacked > 10 * 1024 * 1024 && unpacked / Math.max(1, bytes.length) > MAX_RATIO)) {
    out.refuse.push('Compressed far beyond normal (possible "zip bomb")');
    return out;
  }
  const names = entries.map((e) => e.name);
  const has = (re) => names.some((n) => re.test(n));
  if (!names.includes('[Content_Types].xml')) {
    out.type = 'zip';
    out.refuse.push('Archives are not accepted; send the files inside instead');
    return out;
  }
  if (has(/^word\/document\.xml$/)) out.type = 'docx';
  else if (has(/^xl\/workbook\.xml$/)) out.type = 'xlsx';
  else if (has(/^ppt\//)) out.type = 'pptx';
  else { out.type = 'ooxml'; }

  // Read only the small parts that matter: content types and relationships.
  let small = {};
  try {
    small = unzipSync(bytes, { filter: (f) => f.name === '[Content_Types].xml' || /\.rels$/.test(f.name) || (f.name === 'word/document.xml' && f.originalSize < 20 * 1024 * 1024) });
  } catch { /* listed above, so it reads */ }
  const contentTypes = small['[Content_Types].xml'] ? strFromU8(small['[Content_Types].xml']) : '';

  if (has(/vbaProject\.bin$/i) || has(/vbaData\.xml$/i) || /macroEnabled/i.test(contentTypes)) {
    out.refuse.push('Contains macros');
    return out;
  }
  if (has(/\/embeddings\//i) || has(/\/activeX\//i) || /oleObject/i.test(contentTypes)) {
    out.hold.push('Contains embedded objects (another file or program inside the document)');
  }
  if (has(/^xl\/externalLinks\//)) out.hold.push('Links to data in other workbooks');
  for (const [name, data] of Object.entries(small)) {
    if (!/\.rels$/.test(name)) continue;
    const xml = strFromU8(data);
    const rels = xml.match(/<Relationship\b[^>]*>/g) || [];
    for (const r of rels) {
      if (!/TargetMode\s*=\s*"External"/i.test(r)) continue;
      if (/\/(attachedTemplate|oleObject|subDocument|frame|externalLinkPath|package)"/i.test(r)) {
        out.hold.push('Loads a template or object from the internet when opened');
        break;
      }
    }
  }
  const body = small['word/document.xml'] ? strFromU8(small['word/document.xml']) : '';
  if (/DDEAUTO|\bDDE\b\s/i.test(body)) out.hold.push('Contains a DDE field that can run commands');
  return out;
}

// ── Old Office (.doc / .xls), Compound File Binary ───────────────────────────────────────

function inspectCfb(bytes) {
  const out = { type: null, refuse: [], hold: [], cleaned: [], bytes: null };
  let CFB;
  try { CFB = require('cfb'); } catch { out.hold.push('Old-format Office checker unavailable'); return out; }
  let container;
  try {
    container = CFB.read(bytes, { type: 'buffer' });
  } catch (err) {
    out.hold.push('Old-format Office file is damaged and could not be checked');
    return out;
  }
  const paths = container.FullPaths.map((p) => p.toLowerCase());
  const has = (re) => paths.some((p) => re.test(p));
  if (has(/\/wordDocument$/i)) out.type = 'doc';
  else if (has(/\/(workbook|book)$/i)) out.type = 'xls';
  else if (has(/\/powerpoint document$/i)) out.type = 'ppt';
  else if (has(/__substg1\.0_/)) out.type = 'msg';
  else out.type = 'cfb';

  if (has(/\/encryptedpackage$/) || has(/\/encryptioninfo$/)) {
    out.hold.push('Password-protected Office file: its contents cannot be checked');
  }
  if (has(/\/macros\//) || has(/\/_vba_project_cur\//) || has(/\/vba\//) || has(/\/_vba_project$/)) {
    out.refuse.push('Contains macros');
    return out;
  }
  if (has(/\/objectpool\//) || has(/\/mbd[0-9a-f]{8}\//)) {
    out.hold.push('Contains embedded objects (another file or program inside the document)');
  }
  return out;
}

module.exports = { cleanPdf, inspectZip, inspectCfb, MAX_UNPACKED };
