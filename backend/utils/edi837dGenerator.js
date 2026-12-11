/**
 * X12 837D (Health Care Claim: Dental), 5010 — implementation guide 005010X224A2.
 *
 * Pure: takes the claim as plain data and returns the file text. services/dentalClaims.js
 * gathers the data (dental chart procedures, patient, practice, payer, clearinghouse IDs).
 *
 * Teeth are charted in FDI notation and sent as Universal/National numbers (JP code list:
 * 1–32 permanent, A–T primary), which is what US dental payers read. Surfaces go in TOO03.
 */

const SEG = '~';
const EL = '*';
const SUB = ':';
const REP = '^';

/** Letters, digits and a few safe characters only: separators inside data would break the file. */
const clean = (v, max) => {
  const s = String(v == null ? '' : v).replace(/[~*:^\r\n]/g, ' ').replace(/\s+/g, ' ').trim().toUpperCase();
  return max ? s.slice(0, max) : s;
};
const digits = (v) => String(v == null ? '' : v).replace(/\D/g, '');
const money = (n) => {
  const v = Math.round(Number(n || 0) * 100) / 100;
  return Number.isInteger(v) ? String(v) : v.toFixed(2).replace(/0$/, '');
};
const d8 = (v) => {
  const d = v instanceof Date ? v : new Date(String(v).slice(0, 10) + 'T00:00:00Z');
  return Number.isNaN(d.getTime()) ? '' : d.toISOString().slice(0, 10).replace(/-/g, '');
};
const pad = (v, n) => String(v).padEnd(n, ' ').slice(0, n);
const zeroPad = (v, n) => String(v).padStart(n, '0').slice(-n);

/** FDI → Universal (JP): 18→1 … 11→8, 21→9 … 28→16, 38→17 … 31→24, 41→25 … 48→32; primary 55→A … 85→T. */
function universalTooth(fdi) {
  const s = String(fdi || '');
  if (!/^[1-8][1-8]$/.test(s)) return null;
  const q = Number(s[0]); const t = Number(s[1]);
  if (q <= 4 && t <= 8) return String([0, 9 - t, 8 + t, 25 - t, 24 + t][q]);
  if (t > 5) return null;
  const L = 'ABCDEFGHIJKLMNOPQRST';
  return L[[0, 0, 0, 0, 0, 5 - t, 4 + t, 15 - t, 14 + t][q]];
}

/** Charted surfaces (M O D B L I) → TOO03 surface codes. Buccal on front teeth is Facial (F). */
function surfaceCodes(fdi, surfaces) {
  const anterior = /^[1-8][1-3]$/.test(String(fdi || ''));
  const out = [];
  for (const s of surfaces || []) {
    let c = String(s).toUpperCase();
    if (c === 'B' && anterior) c = 'F';
    if (['M', 'O', 'D', 'B', 'L', 'I', 'F'].includes(c) && !out.includes(c)) out.push(c);
  }
  return out.slice(0, 5);
}

const GENDER = (g) => {
  const s = String(g || '').toLowerCase();
  if (s.startsWith('m')) return 'M';
  if (s.startsWith('f')) return 'F';
  return 'U';
};

/**
 * What the file needs and the practice has not filled in. Each item names where to fix it.
 * An empty list means the claim can be built.
 */
function missingFor(c) {
  const m = [];
  const bp = c.billingProvider || {};
  if (!bp.name) m.push('Practice name (Practice Setup)');
  if (digits(bp.npi).length !== 10) m.push('Practice NPI, 10 digits (Practice Setup)');
  if (digits(bp.taxId).length !== 9) m.push('Practice tax ID (EIN), 9 digits (Practice Setup)');
  if (!bp.address1 || !bp.city || !bp.state || !bp.zip) m.push('Practice street, city, state and ZIP (Practice Setup → Locations, primary location)');
  if (bp.zip && digits(bp.zip).length !== 9) m.push('Practice ZIP+4 (9 digits): payers need it for the billing address');
  const p = c.patient || {};
  if (!p.firstName || !p.lastName) m.push('Patient first and last name');
  if (!p.dateOfBirth) m.push('Patient date of birth');
  if (!p.memberId) m.push("Patient's insurance member ID (patient record → Insurance)");
  if (!p.address1 || !p.city || !p.state || !p.zip) m.push("Patient's street, city, state and ZIP");
  const py = c.payer || {};
  if (!py.name || !py.payerId) m.push("Payer and its electronic payer ID (patient record → Insurance, and Billing → Payers)");
  const rp = c.renderingProvider || {};
  if (!rp.lastName || digits(rp.npi).length !== 10) m.push('Treating dentist name and NPI (Admin → Users → the dentist)');
  if (!Array.isArray(c.lines) || !c.lines.length) m.push('At least one completed procedure');
  (c.lines || []).forEach((l, i) => {
    if (!/^D\d{4}$/.test(String(l.cdtCode || '').toUpperCase())) m.push(`Procedure ${i + 1}: a CDT code (Dnnnn)`);
    if (!(Number(l.fee) > 0)) m.push(`Procedure ${i + 1}${l.cdtCode ? ` (${l.cdtCode})` : ''}: a fee above zero`);
    if (!l.serviceDate) m.push(`Procedure ${i + 1}${l.cdtCode ? ` (${l.cdtCode})` : ''}: the date it was done`);
  });
  if ((c.lines || []).length > 50) m.push('No more than 50 procedures on one dental claim');
  return m;
}

/**
 * @param {object} c  { claimNumber, billingProvider{name,npi,taxId,address1,address2,city,state,zip,taxonomy},
 *   renderingProvider{firstName,lastName,npi,taxonomy}, patient{firstName,lastName,dateOfBirth,gender,memberId,groupNumber,
 *   address1,city,state,zip}, payer{name,payerId}, placeOfService, lines[{cdtCode,fee,tooth,surfaces,serviceDate,quantity}],
 *   diagnosisCodes[] }
 * @param {object} env  { submitterId, submitterName, receiverId, receiverName, contactName, contactPhone, test, now, controlNumber }
 * @returns {{ content: string, segments: string[] }}
 */
function generate837D(c, env = {}) {
  const missing = missingFor(c);
  if (missing.length) {
    const e = new Error(`The dental claim is missing: ${missing.join('; ')}.`);
    e.code = 'CLAIM_INCOMPLETE'; e.missing = missing;
    throw e;
  }
  const now = env.now ? new Date(env.now) : new Date();
  const ymd = d8(now);
  const hhmm = now.toISOString().slice(11, 16).replace(':', '');
  const icn = zeroPad(env.controlNumber || (Date.now() % 1e9), 9);
  const submitterId = clean(env.submitterId || 'AUREONCARE', 15);
  const receiverId = clean(env.receiverId || 'CLEARINGHOUSE', 15);
  const bp = c.billingProvider; const rp = c.renderingProvider; const p = c.patient; const py = c.payer;
  const pos = clean(c.placeOfService || '11', 2);

  const env1 = [];
  const body = [];
  const seg = (arr, list = body) => {
    // Trailing empty elements are dropped, as X12 requires.
    const a = [...arr]; while (a.length > 1 && (a[a.length - 1] === '' || a[a.length - 1] == null)) a.pop();
    list.push(a.join(EL));
  };

  seg(['ISA', '00', pad('', 10), '00', pad('', 10), 'ZZ', pad(submitterId, 15), 'ZZ', pad(receiverId, 15),
    ymd.slice(2), hhmm, REP, '00501', icn, '0', env.test ? 'T' : 'P', SUB], env1);
  seg(['GS', 'HC', submitterId, receiverId, ymd, hhmm, String(Number(icn)), 'X', '005010X224A2'], env1);

  seg(['ST', '837', '0001', '005010X224A2']);
  seg(['BHT', '0019', '00', clean(c.claimNumber, 30), ymd, hhmm, 'CH']);
  // 1000A submitter, 1000B receiver
  seg(['NM1', '41', '2', clean(env.submitterName || bp.name, 60), '', '', '', '', '46', submitterId]);
  seg(['PER', 'IC', clean(env.contactName || 'BILLING', 60), 'TE', digits(env.contactPhone || bp.phone) || '0000000000']);
  seg(['NM1', '40', '2', clean(env.receiverName || receiverId, 60), '', '', '', '', '46', receiverId]);
  // 2000A billing provider
  seg(['HL', '1', '', '20', '1']);
  seg(['PRV', 'BI', 'PXC', clean(bp.taxonomy || '1223G0001X', 10)]);
  seg(['NM1', '85', '2', clean(bp.name, 60), '', '', '', '', 'XX', digits(bp.npi)]);
  seg(['N3', clean(bp.address1, 55), clean(bp.address2, 55)]);
  seg(['N4', clean(bp.city, 30), clean(bp.state, 2), digits(bp.zip)]);
  seg(['REF', 'EI', digits(bp.taxId)]);
  // 2000B subscriber (the patient is the subscriber: relationship 18, self)
  seg(['HL', '2', '1', '22', '0']);
  seg(['SBR', 'P', '18', clean(p.groupNumber, 50), '', '', '', '', '', 'CI']);
  seg(['NM1', 'IL', '1', clean(p.lastName, 60), clean(p.firstName, 35), '', '', '', 'MI', clean(p.memberId, 80)]);
  seg(['N3', clean(p.address1, 55)]);
  seg(['N4', clean(p.city, 30), clean(p.state, 2), digits(p.zip)]);
  seg(['DMG', 'D8', d8(p.dateOfBirth), GENDER(p.gender)]);
  seg(['NM1', 'PR', '2', clean(py.name, 60), '', '', '', '', 'PI', clean(py.payerId, 80)]);
  // 2300 claim
  const total = c.lines.reduce((n, l) => n + Number(l.fee) * (Number(l.quantity) || 1), 0);
  seg(['CLM', clean(c.claimNumber, 38), money(total), '', '', [pos, 'B', '1'].join(SUB), 'Y', 'A', 'Y', 'Y']);
  const dx = (c.diagnosisCodes || []).map((d) => clean(d).replace(/\./g, '')).filter(Boolean).slice(0, 4);
  if (dx.length) seg(['HI', ...dx.map((d, i) => [i === 0 ? 'ABK' : 'ABF', d].join(SUB))]);
  // 2310B rendering dentist
  seg(['NM1', '82', '1', clean(rp.lastName, 60), clean(rp.firstName, 35), '', '', '', 'XX', digits(rp.npi)]);
  seg(['PRV', 'PE', 'PXC', clean(rp.taxonomy || bp.taxonomy || '1223G0001X', 10)]);
  // 2400 service lines
  c.lines.forEach((l, i) => {
    seg(['LX', String(i + 1)]);
    seg(['SV3', ['AD', clean(l.cdtCode)].join(SUB), money(Number(l.fee) * (Number(l.quantity) || 1)), '', '', '', String(Number(l.quantity) || 1)]);
    const tooth = universalTooth(l.tooth);
    if (tooth) {
      const surf = surfaceCodes(l.tooth, l.surfaces);
      seg(['TOO', 'JP', tooth, surf.join(SUB)]);
    }
    seg(['DTP', '472', 'D8', d8(l.serviceDate)]);
  });
  seg(['SE', String(body.length + 1), '0001']);
  const trailer = [];
  seg(['GE', '1', String(Number(icn))], trailer);
  seg(['IEA', '1', icn], trailer);
  const segments = [...env1, ...body, ...trailer];
  return { content: segments.join(SEG) + SEG, segments };
}

module.exports = { generate837D, missingFor, universalTooth, surfaceCodes };
