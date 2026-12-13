/**
 * X12 837 claims, 5010: professional (837P, 005010X222A1) and dental (837D, 005010X224A2).
 *
 * Pure: takes the claim as plain data and returns the file text. services/claimFiles.js gathers the
 * data from the practice's records. Nothing is invented: missingFor() lists what is absent so the
 * user can fill it in, and generate837() refuses an incomplete claim.
 *
 * Covers: billing and rendering provider, subscriber and — when the patient is a dependant — the
 * patient loop (2000C), the payer, coordination of benefits when billing a secondary payer (2320/2330,
 * with the primary's paid amount), prior authorisation (REF*G1), attachments (PWK), diagnoses (HI) and
 * service lines (SV1 for 837P with diagnosis pointers; SV3 + TOO for 837D with Universal tooth numbers).
 */

const SEG = '~'; const EL = '*'; const SUB = ':'; const REP = '^';
const VERSION = { P: '005010X222A1', D: '005010X224A2' };

const clean = (v, max) => {
  const s = String(v == null ? '' : v).replace(/[~*:^\r\n]/g, ' ').replace(/\s+/g, ' ').trim().toUpperCase();
  return max ? s.slice(0, max) : s;
};
const digits = (v) => String(v == null ? '' : v).replace(/\D/g, '');
const money = (n) => { const v = Math.round(Number(n || 0) * 100) / 100; return Number.isInteger(v) ? String(v) : v.toFixed(2).replace(/0$/, ''); };
const d8 = (v) => {
  if (!v) return '';
  const d = v instanceof Date ? v : new Date(String(v).slice(0, 10) + 'T00:00:00Z');
  return Number.isNaN(d.getTime()) ? '' : d.toISOString().slice(0, 10).replace(/-/g, '');
};
const pad = (v, n) => String(v).padEnd(n, ' ').slice(0, n);
const zeroPad = (v, n) => String(v).padStart(n, '0').slice(-n);
const GENDER = (g) => { const s = String(g || '').toLowerCase(); return s.startsWith('m') ? 'M' : s.startsWith('f') ? 'F' : 'U'; };

/** Patient's relationship to the subscriber → X12 individual relationship code. */
const RELATIONSHIP = { self: '18', spouse: '01', child: '19', other: 'G8', '18': '18', '01': '01', '19': '19', G8: 'G8' };
const relCode = (r) => RELATIONSHIP[String(r || 'self').toLowerCase()] || RELATIONSHIP[String(r)] || 'G8';

/** PWK01 report types a dental/medical attachment commonly uses; PWK02 transmission codes. */
const PWK_TYPES = ['RB', 'OZ', 'B4', 'DA', 'DG', 'EB', 'OB', 'PN', 'RR', 'XP', '03', '04', '05', '06', '07', '08', '09', '10', '11', '13', '15', '21', 'A3', 'A4', 'AM', 'AS', 'B2', 'B3', 'BR', 'BS', 'BT', 'CB', 'CK', 'CT', 'D2', 'DB', 'DJ', 'DS', 'EA', 'HC', 'HR', 'I5', 'IR', 'LA', 'M1', 'MT', 'NN', 'OD', 'OE', 'OX', 'P4', 'P5', 'PE', 'PO', 'PQ', 'PY', 'PZ', 'RX', 'SG', 'V5', 'XP'];
const PWK_TRANSMISSION = ['AA', 'BM', 'EL', 'EM', 'FT', 'FX'];

/** FDI → Universal (JP): 18→1 … 11→8, 21→9 … 28→16, 38→17 … 31→24, 41→25 … 48→32; primary 55→A … 85→T. */
function universalTooth(fdi) {
  const s = String(fdi || '');
  if (!/^[1-8][1-8]$/.test(s)) return null;
  const q = Number(s[0]); const t = Number(s[1]);
  if (q <= 4 && t <= 8) return String([0, 9 - t, 8 + t, 25 - t, 24 + t][q]);
  if (t > 5) return null;
  return 'ABCDEFGHIJKLMNOPQRST'[[0, 0, 0, 0, 0, 5 - t, 4 + t, 15 - t, 14 + t][q]];
}
/** Charted surfaces (M O D B L I) → TOO03 codes. Buccal on a front tooth is Facial (F). */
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

const person = (p, label, { address = true, dob = true, member = false } = {}) => {
  const m = [];
  if (!p || !p.firstName || !p.lastName) m.push(`${label}: first and last name`);
  if (dob && !(p && p.dateOfBirth)) m.push(`${label}: date of birth`);
  if (member && !(p && p.memberId)) m.push(`${label}: insurance member ID`);
  if (address && !(p && p.address1 && p.city && p.state && p.zip)) m.push(`${label}: street, city, state and ZIP`);
  return m;
};

/** What the file needs and the practice has not filled in. Empty → the claim can be built. */
function missingFor(c, kind = 'D') {
  const m = [];
  const bp = c.billingProvider || {};
  if (!bp.name) m.push('Practice name (Practice Setup)');
  if (digits(bp.npi).length !== 10) m.push('Practice NPI, 10 digits (Practice Setup)');
  if (digits(bp.taxId).length !== 9) m.push('Practice tax ID (EIN), 9 digits (Practice Setup)');
  if (!bp.address1 || !bp.city || !bp.state || !bp.zip) m.push('Practice street, city, state and ZIP (Practice Setup → Locations, primary location)');
  if (bp.zip && digits(bp.zip).length !== 9) m.push('Practice ZIP+4 (9 digits): payers need it for the billing address');
  const self = relCode(c.patient && c.patient.relationship) === '18';
  m.push(...person(c.subscriber, self ? 'Patient' : 'Policyholder (subscriber)', { member: true }));
  if (!self) m.push(...person(c.patient, 'Patient'));
  const py = c.payer || {};
  if (!py.name || !py.payerId) m.push('Payer and its electronic payer ID (patient record → Insurance, and Billing → Payers)');
  if (c.payerResponsibility === 'S') {
    const o = (c.otherCoverage || [])[0];
    if (!o || !o.payer || !o.payer.name || !o.payer.payerId) m.push('The primary payer and its payer ID (billing the secondary needs the primary\'s details)');
    if (!o || !(o.subscriber && o.subscriber.memberId)) m.push('Member ID with the primary payer');
    if (!o || o.paidAmount == null || o.paidAmount === '') m.push('What the primary payer paid (amount and date)');
  }
  const rp = c.renderingProvider;
  if (kind === 'D' && (!rp || !rp.lastName || digits(rp.npi).length !== 10)) m.push('Treating dentist name and NPI (Admin → Users → the dentist)');
  if (kind === 'P' && rp && rp.lastName && digits(rp.npi).length !== 10) m.push('Rendering provider NPI, 10 digits (Admin → Users)');
  if (kind === 'P' && !(c.diagnosisCodes || []).filter(Boolean).length) m.push('At least one ICD-10 diagnosis');
  if (!Array.isArray(c.lines) || !c.lines.length) m.push(kind === 'D' ? 'At least one completed procedure' : 'At least one procedure');
  (c.lines || []).forEach((l, i) => {
    const code = String(l.code || l.cdtCode || '').toUpperCase();
    const n = `Line ${i + 1}${code ? ` (${code})` : ''}`;
    if (kind === 'D' && !/^D\d{4}$/.test(code)) m.push(`${n}: a CDT code (Dnnnn)`);
    if (kind === 'P' && !/^[A-Z0-9]{5}$/.test(code)) m.push(`${n}: a CPT/HCPCS code`);
    if (!(Number(l.fee) > 0)) m.push(`${n}: a charge above zero${kind === 'P' ? ' (enter each line\'s charge on the claim)' : ''}`);
    if (!l.serviceDate) m.push(`${n}: the date of service`);
  });
  if ((c.lines || []).length > 50) m.push('No more than 50 lines on one claim');
  for (const a of c.attachments || []) {
    if (!PWK_TYPES.includes(String(a.reportType || '').toUpperCase()) || !PWK_TRANSMISSION.includes(String(a.transmission || '').toUpperCase()) || !a.controlNumber) {
      m.push('Each attachment needs a report type, how it is sent (mail, fax, electronic) and its control number');
      break;
    }
  }
  return m;
}

function generate837(c, env = {}, kind = 'D') {
  const missing = missingFor(c, kind);
  if (missing.length) {
    const e = new Error(`The claim is missing: ${missing.join('; ')}.`);
    e.code = 'CLAIM_INCOMPLETE'; e.missing = missing; e.status = 422;
    throw e;
  }
  const now = env.now ? new Date(env.now) : new Date();
  const ymd = d8(now);
  const hhmm = now.toISOString().slice(11, 16).replace(':', '');
  const icn = zeroPad(env.controlNumber || (Date.now() % 1e9), 9);
  const submitterId = clean(env.submitterId || 'AUREONCARE', 15);
  const receiverId = clean(env.receiverId || 'CLEARINGHOUSE', 15);
  const bp = c.billingProvider; const rp = c.renderingProvider; const sub = c.subscriber; const pt = c.patient || {}; const py = c.payer;
  const rel = relCode(pt.relationship);
  const pos = clean(c.placeOfService || '11', 2);
  const resp = c.payerResponsibility === 'S' ? 'S' : 'P';

  const env1 = []; const body = []; const trailer = [];
  const seg = (arr, list = body) => {
    const a = [...arr]; while (a.length > 1 && (a[a.length - 1] === '' || a[a.length - 1] == null)) a.pop();
    list.push(a.join(EL));
  };
  const nm1Person = (qual, p, idQual, id) => seg(['NM1', qual, '1', clean(p.lastName, 60), clean(p.firstName, 35), '', '', '', idQual || '', idQual ? clean(id, 80) : '']);
  const addr = (p) => { seg(['N3', clean(p.address1, 55), clean(p.address2, 55)]); seg(['N4', clean(p.city, 30), clean(p.state, 2), digits(p.zip)]); };

  seg(['ISA', '00', pad('', 10), '00', pad('', 10), 'ZZ', pad(submitterId, 15), 'ZZ', pad(receiverId, 15),
    ymd.slice(2), hhmm, REP, '00501', icn, '0', env.test ? 'T' : 'P', SUB], env1);
  seg(['GS', 'HC', submitterId, receiverId, ymd, hhmm, String(Number(icn)), 'X', VERSION[kind]], env1);

  seg(['ST', '837', '0001', VERSION[kind]]);
  seg(['BHT', '0019', '00', clean(c.claimNumber, 30), ymd, hhmm, 'CH']);
  seg(['NM1', '41', '2', clean(env.submitterName || bp.name, 60), '', '', '', '', '46', submitterId]);
  seg(['PER', 'IC', clean(env.contactName || 'BILLING', 60), 'TE', digits(env.contactPhone || bp.phone) || '0000000000']);
  seg(['NM1', '40', '2', clean(env.receiverName || receiverId, 60), '', '', '', '', '46', receiverId]);
  // 2000A billing provider
  seg(['HL', '1', '', '20', '1']);
  if (kind === 'D' || bp.taxonomy) seg(['PRV', 'BI', 'PXC', clean(bp.taxonomy || '1223G0001X', 10)]);
  seg(['NM1', '85', '2', clean(bp.name, 60), '', '', '', '', 'XX', digits(bp.npi)]);
  addr(bp);
  seg(['REF', 'EI', digits(bp.taxId)]);
  // 2000B subscriber
  seg(['HL', '2', '1', '22', rel === '18' ? '0' : '1']);
  seg(['SBR', resp, rel === '18' ? '18' : '', clean(sub.groupNumber, 50), '', '', '', '', '', 'CI']);
  nm1Person('IL', sub, 'MI', sub.memberId);
  addr(sub);
  seg(['DMG', 'D8', d8(sub.dateOfBirth), GENDER(sub.gender)]);
  seg(['NM1', 'PR', '2', clean(py.name, 60), '', '', '', '', 'PI', clean(py.payerId, 80)]);
  // 2000C patient, when the patient is not the subscriber
  if (rel !== '18') {
    seg(['HL', '3', '2', '23', '0']);
    seg(['PAT', rel]);
    nm1Person('QC', pt);
    addr(pt);
    seg(['DMG', 'D8', d8(pt.dateOfBirth), GENDER(pt.gender)]);
  }
  // 2300 claim
  const lineTotal = (l) => Number(l.fee) * (Number(l.quantity) || 1);
  const total = c.lines.reduce((n, l) => n + lineTotal(l), 0);
  seg(['CLM', clean(c.claimNumber, 38), money(total), '', '', [pos, 'B', '1'].join(SUB), 'Y', 'A', 'Y', 'Y']);
  for (const a of c.attachments || []) {
    seg(['PWK', clean(a.reportType, 2), clean(a.transmission, 2), '', '', 'AC', clean(a.controlNumber, 80)]);
  }
  if (c.priorAuthNumber) seg(['REF', 'G1', clean(c.priorAuthNumber, 50)]);
  const dx = (c.diagnosisCodes || []).map((d) => clean(d).replace(/\./g, '')).filter(Boolean).slice(0, kind === 'P' ? 12 : 4);
  if (dx.length) seg(['HI', ...dx.map((d, i) => [i === 0 ? 'ABK' : 'ABF', d].join(SUB))]);
  // 2310B rendering provider
  if (rp && rp.lastName && digits(rp.npi).length === 10) {
    nm1Person('82', rp, 'XX', digits(rp.npi));
    if (kind === 'D' || rp.taxonomy) seg(['PRV', 'PE', 'PXC', clean(rp.taxonomy || bp.taxonomy || '1223G0001X', 10)]);
  }
  // 2320/2330 other payer (coordination of benefits)
  for (const o of c.otherCoverage || []) {
    const orel = relCode(o.relationship || pt.relationship);
    seg(['SBR', o.responsibility || (resp === 'S' ? 'P' : 'S'), orel, clean(o.subscriber && o.subscriber.groupNumber, 50), '', '', '', '', '', 'CI']);
    if (o.paidAmount != null && o.paidAmount !== '') seg(['AMT', 'D', money(o.paidAmount)]);
    seg(['OI', '', '', 'Y', '', '', 'Y']);
    const os = o.subscriber || {};
    nm1Person('IL', { firstName: os.firstName || sub.firstName, lastName: os.lastName || sub.lastName }, 'MI', os.memberId);
    seg(['NM1', 'PR', '2', clean(o.payer.name, 60), '', '', '', '', 'PI', clean(o.payer.payerId, 80)]);
    if (o.paidDate) seg(['DTP', '573', 'D8', d8(o.paidDate)]);
  }
  // 2400 lines
  c.lines.forEach((l, i) => {
    seg(['LX', String(i + 1)]);
    const code = clean(l.code || l.cdtCode);
    if (kind === 'P') {
      const mods = (l.modifiers || []).map((x) => clean(x, 2)).filter(Boolean).slice(0, 4);
      const ptrs = (l.diagnosisPointers && l.diagnosisPointers.length ? l.diagnosisPointers : [1]).filter((n) => n >= 1 && n <= dx.length).slice(0, 4);
      seg(['SV1', ['HC', code, ...mods].join(SUB), money(lineTotal(l)), 'UN', String(Number(l.quantity) || 1), '', '', (ptrs.length ? ptrs : [1]).join(SUB)]);
    } else {
      seg(['SV3', ['AD', code].join(SUB), money(lineTotal(l)), '', '', '', String(Number(l.quantity) || 1)]);
      const tooth = universalTooth(l.tooth);
      if (tooth) seg(['TOO', 'JP', tooth, surfaceCodes(l.tooth, l.surfaces).join(SUB)]);
    }
    seg(['DTP', '472', 'D8', d8(l.serviceDate)]);
  });
  seg(['SE', String(body.length + 1), '0001']);
  seg(['GE', '1', String(Number(icn))], trailer);
  seg(['IEA', '1', icn], trailer);
  const segments = [...env1, ...body, ...trailer];
  return { content: segments.join(SEG) + SEG, segments };
}

module.exports = { generate837, missingFor, universalTooth, surfaceCodes, relCode, PWK_TYPES, PWK_TRANSMISSION, VERSION };
