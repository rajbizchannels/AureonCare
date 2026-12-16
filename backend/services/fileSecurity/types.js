// What may be uploaded, and where.
//
// The type of a file is decided from its contents (services/fileSecurity/detect.js), never
// from its name or the type the browser claims. These tables say which detected types each
// upload area accepts, what is refused everywhere, and what a stored file is served as.

const TYPES = {
  pdf: { label: 'PDF', mime: 'application/pdf', ext: ['pdf'] },
  jpeg: { label: 'JPEG image', mime: 'image/jpeg', ext: ['jpg', 'jpeg', 'jpe', 'jfif'] },
  png: { label: 'PNG image', mime: 'image/png', ext: ['png'] },
  heic: { label: 'HEIC photo (iPhone)', mime: 'image/heic', ext: ['heic', 'heif'] },
  tiff: { label: 'TIFF image (scans, faxes)', mime: 'image/tiff', ext: ['tif', 'tiff'] },
  docx: { label: 'Word document (.docx)', mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', ext: ['docx'] },
  xlsx: { label: 'Excel workbook (.xlsx)', mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', ext: ['xlsx'] },
  doc: { label: 'Old Word document (.doc), no macros', mime: 'application/msword', ext: ['doc'] },
  xls: { label: 'Old Excel workbook (.xls), no macros', mime: 'application/vnd.ms-excel', ext: ['xls'] },
  txt: { label: 'Plain text', mime: 'text/plain', ext: ['txt', 'text', 'log', 'md', 'edi', 'x12', '835', '837'] },
  csv: { label: 'CSV spreadsheet', mime: 'text/csv', ext: ['csv', 'tsv'] },
  dicom: { label: 'DICOM image (radiology)', mime: 'application/dicom', ext: ['dcm', 'dicom'] },
};

const TYPE_KEYS = Object.keys(TYPES);

/**
 * Upload areas.
 *
 * `configurable` areas take their allowed types from the practice's policy (Settings →
 * Security → File security); the others are fixed because their code only knows how to
 * handle those types. `quarantine` says whether a suspicious file is held for review there,
 * or simply refused: photos are re-encoded anyway, and a data import nobody is waiting on is
 * better refused with a reason than parked.
 */
const AREAS = {
  messages: {
    label: 'Secure messages',
    configurable: true,
    quarantine: true,
    defaults: ['pdf', 'jpeg', 'png', 'heic', 'tiff', 'docx', 'xlsx', 'doc', 'xls', 'txt', 'csv'],
  },
  medical_records: {
    label: 'Patient documents',
    configurable: true,
    quarantine: true,
    defaults: ['pdf', 'jpeg', 'png', 'heic', 'tiff', 'docx', 'xlsx', 'doc', 'xls', 'txt', 'dicom'],
  },
  images: {
    label: 'Photos and imaging (re-saved as clean JPEG or PNG)',
    configurable: false,
    quarantine: false,
    checkName: false, // converted in the browser (HEIC, DICOM → JPEG/PNG) under the original name
    defaults: ['jpeg', 'png'],
  },
  data_import: {
    label: 'Data imports and remittance files',
    configurable: false,
    quarantine: false,
    defaults: ['csv', 'txt'],
  },
};

/**
 * Refused in every area, whatever the policy says. Shown on the Policy tab so a practice can
 * see the list rather than discover it.
 */
const ALWAYS_REFUSED = [
  'Programs and installers (.exe, .dll, .msi, .apk, .app and similar)',
  'Scripts (.js, .vbs, .ps1, .bat, .sh, .py, .php and similar)',
  'Web pages and SVG images (they can run code in a browser)',
  'Macro-enabled Office files (.docm, .xlsm, .pptm) and any Office file containing macros',
  'Archives (.zip, .rar, .7z, .iso) — send the files inside instead',
  'Shortcuts and system files (.lnk, .url, .reg, .chm, .hta)',
  'Files matching known malware',
];

// Names a file may not carry, whatever is inside it. Content is what decides the type, but a
// file called invoice.pdf.exe tells you what its sender hoped someone would do with it.
const DANGEROUS_EXT = new Set([
  'exe', 'dll', 'com', 'scr', 'pif', 'cpl', 'msi', 'msp', 'mst', 'sys', 'drv', 'ocx',
  'bat', 'cmd', 'ps1', 'psm1', 'psd1', 'vbs', 'vbe', 'js', 'jse', 'mjs', 'cjs', 'wsf', 'wsh', 'wsc', 'hta',
  'sh', 'bash', 'zsh', 'py', 'pyw', 'pl', 'rb', 'php', 'phtml', 'asp', 'aspx', 'jsp', 'cgi',
  'html', 'htm', 'xhtml', 'shtml', 'svg', 'svgz', 'mht', 'mhtml', 'xml', 'xsl', 'xslt',
  'docm', 'dotm', 'xlsm', 'xltm', 'xlam', 'xla', 'pptm', 'potm', 'ppsm', 'ppam', 'sldm',
  'jar', 'class', 'apk', 'aab', 'app', 'ipa', 'deb', 'rpm', 'dmg', 'pkg',
  'zip', 'rar', '7z', 'gz', 'tgz', 'bz2', 'xz', 'tar', 'cab', 'iso', 'img', 'vhd', 'vhdx',
  'lnk', 'url', 'scf', 'reg', 'inf', 'chm', 'hlp', 'xll', 'one', 'onepkg', 'library-ms', 'settingcontent-ms',
]);

const extOf = (name) => {
  const m = /\.([A-Za-z0-9_-]{1,20})$/.exec(String(name || '').trim());
  return m ? m[1].toLowerCase() : '';
};

/** Every extension in the name, so "scan.pdf.exe" and "scan.exe.pdf" are both caught. */
const extsOf = (name) => String(name || '').toLowerCase().split('.').slice(1).map((e) => e.trim()).filter(Boolean);

module.exports = { TYPES, TYPE_KEYS, AREAS, ALWAYS_REFUSED, DANGEROUS_EXT, extOf, extsOf };
