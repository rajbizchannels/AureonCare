/**
 * Print a dental claim ONTO the pre-printed ADA Dental Claim Form (the red-ink sheets payers scan).
 * Only the data is printed — no lines, boxes or form text — at the positions in
 * data/adaForm/layout-2019.json, so the ADA's copyrighted layout is not reproduced.
 *
 *   renderOnForm(d, res, offsets)   d = adaClaimForm.adaData(); more than 10 services → more forms
 *   renderAlignment(res, offsets)   test page: a numbered cross at every field, to hold over a blank form
 *   offsetsFor(pool, practiceId) / saveOffsets(pool, practiceId, body)
 *
 * Printers feed paper slightly differently, so each practice sets an offset (millimetres, right/down
 * positive) from the alignment page. Print at 100 % ("actual size"), never "fit to page".
 */
const PDFDocument = require('pdfkit');
const CF = require('./claimFiles');
const LAYOUT = require('../data/adaForm/layout-2019.json');

const PT = 72;               // points per inch
const MM = 72 / 25.4;        // points per millimetre
const MAX_OFFSET_MM = 15;

const fmtDate = (d) => {
  if (!d) return '';
  const s = d instanceof Date ? d.toISOString().slice(0, 10) : String(d).slice(0, 10);
  const [y, m, day] = s.split('-');
  return y && m && day ? `${m}/${day}/${y}` : s;
};
const money = (n) => (n == null || n === '' || Number.isNaN(Number(n)) ? '' : Number(n).toFixed(2));
const nameOf = (p) => [p && p.lastName, [p && p.firstName].filter(Boolean).join(' ')].filter(Boolean).join(', ');
const cityLine = (p) => [p && p.city, [p && p.state, p && p.zip].filter(Boolean).join(' ')].filter(Boolean).join(', ');
const g = (v) => String(v || '').toLowerCase().charAt(0); // m | f | ''
const REL = (r) => {
  const s = String(r || 'self').toLowerCase();
  if (s === 'self') return 'self';
  if (s === 'spouse') return 'spouse';
  if (['child', 'dependent', 'dependant'].includes(s)) return 'dependent';
  return 'other';
};
const codeOf = (x) => String(x && typeof x === 'object' ? (x.code || x.value || '') : (x || '')).trim();

async function offsetsFor(pool, practiceId) {
  const { rows: [p] } = await pool.query('SELECT setup FROM public.practices WHERE id::text = $1::text', [practiceId]).catch(() => ({ rows: [] }));
  const a = (p && p.setup && p.setup.adaPrint) || {};
  const n = (v) => (Number.isFinite(Number(v)) ? Math.max(-MAX_OFFSET_MM, Math.min(MAX_OFFSET_MM, Number(v))) : 0);
  return { offsetXmm: n(a.offsetXmm), offsetYmm: n(a.offsetYmm), edition: LAYOUT.edition };
}

async function saveOffsets(pool, practiceId, body = {}) {
  const x = Number(body.offsetXmm); const y = Number(body.offsetYmm);
  if (!Number.isFinite(x) || !Number.isFinite(y) || Math.abs(x) > MAX_OFFSET_MM || Math.abs(y) > MAX_OFFSET_MM) {
    const e = new Error(`Offsets are millimetres between -${MAX_OFFSET_MM} and ${MAX_OFFSET_MM}.`); e.status = 400; throw e;
  }
  const v = { offsetXmm: Math.round(x * 10) / 10, offsetYmm: Math.round(y * 10) / 10 };
  await pool.query(
    `UPDATE public.practices SET setup = jsonb_set(COALESCE(setup, '{}'::jsonb), '{adaPrint}', $2::jsonb, true) WHERE id::text = $1::text`,
    [practiceId, JSON.stringify(v)]);
  return { ...v, edition: LAYOUT.edition };
}

/** Everything the form shows for one claim, keyed by layout field (pages split at 10 services). */
function fieldValues(d) {
  const { c, lines, p, bp, dentist, other } = d;
  const v = {};
  v['1_actual'] = true; // a claim for services done (any pre-auth number goes in 2)
  v['2'] = c.prior_auth_number || '';
  v['3'] = [p.payer.name, p.payer.address1, cityLine(p.payer)].filter(Boolean);
  if (other) {
    v['4_dental'] = true;
    v['5'] = nameOf(other.subscriber);
    v['6'] = fmtDate(other.subscriber.dateOfBirth);
    if (g(other.subscriber.gender)) v[`7_${g(other.subscriber.gender)}`] = true;
    v['8'] = other.subscriber.memberId || '';
    v['9'] = other.subscriber.groupNumber || '';
    v[`10_${REL(other.relationship)}`] = true;
    v['11'] = [other.payer.name, other.paidAmount != null ? `PAID ${money(other.paidAmount)}${other.paidDate ? ` ON ${fmtDate(other.paidDate)}` : ''}` : ''].filter(Boolean);
  }
  v['12'] = [nameOf(p.subscriber), p.subscriber.address1, cityLine(p.subscriber)].filter(Boolean);
  v['13'] = fmtDate(p.subscriber.dateOfBirth);
  if (g(p.subscriber.gender)) v[`14_${g(p.subscriber.gender)}`] = true;
  v['15'] = p.subscriber.memberId || '';
  v['16'] = p.subscriber.groupNumber || '';
  v[`18_${REL(p.patient.relationship)}`] = true;
  if (REL(p.patient.relationship) !== 'self') {
    v['20'] = [nameOf(p.patient), p.patient.address1, cityLine(p.patient)].filter(Boolean);
    v['21'] = fmtDate(p.patient.dateOfBirth);
    if (g(p.patient.gender)) v[`22_${g(p.patient.gender)}`] = true;
  }
  v['23'] = c.claim_number || '';
  const dx = CF.arr(c.diagnosis_codes).map(codeOf).filter(Boolean).slice(0, 4);
  if (dx.length) { v['34'] = 'AB'; ['A', 'B', 'C', 'D'].forEach((k, i) => { if (dx[i]) v[`34a_${k}`] = dx[i].replace('.', ''); }); }
  v['35'] = c.notes ? [String(c.notes).replace(/\s+/g, ' ').slice(0, 220)] : [];
  v['36'] = 'SIGNATURE ON FILE'; v['37'] = 'SIGNATURE ON FILE';
  v['38'] = '11';
  v['39'] = CF.attachmentsOf(c.attachments).length ? 'Y' : 'N';
  v['40_no'] = true; v['43_no'] = true;
  v['48'] = [bp.name, bp.address1, bp.address2, cityLine(bp)].filter(Boolean);
  v['49'] = bp.npi || ''; v['51'] = bp.taxId || ''; v['52'] = bp.phone || '';
  v['53'] = [dentist.firstName, dentist.lastName].filter(Boolean).join(' ') ? `${[dentist.firstName, dentist.lastName].filter(Boolean).join(' ')} - SIGNATURE ON FILE` : 'SIGNATURE ON FILE';
  v['53_date'] = fmtDate(new Date());
  v['54'] = dentist.npi || '';
  v['56'] = [bp.address1, cityLine(bp)].filter(Boolean);
  v['57'] = bp.phone || '';

  const services = lines.map((l) => {
    const fee = (Number(l.charge != null ? l.charge : l.fee) || 0) * (Number(l.units) || 1);
    const tooth = l.tooth != null && l.tooth !== '' ? String(l.tooth) : '';
    const ptr = Array.isArray(l.diagnosisPointers) ? l.diagnosisPointers.map((n) => 'ABCD'[Number(n) - 1] || '').join('') : (l.diagnosis_pointer || '');
    return {
      24: fmtDate(l.service_date || l.serviceDate || c.service_date), 25: l.area || l.oral_cavity_area || '',
      26: tooth ? 'JP' : '', 27: tooth, 28: Array.isArray(l.surfaces) ? l.surfaces.join('') : (l.surfaces || ''),
      29: l.code || '', '29a': ptr, '29b': Number(l.units) > 1 ? String(l.units) : '', 30: l.description || '', 31: money(fee), fee,
    };
  });
  return { v, services };
}

function makeDoc(res, title) {
  const doc = new PDFDocument({ size: 'LETTER', margin: 0, autoFirstPage: false, info: { Title: title, Creator: 'AureonCare' } });
  doc.pipe(res);
  return doc;
}

function placer(doc, offsets) {
  const dx = (offsets.offsetXmm || 0) * MM; const dy = (offsets.offsetYmm || 0) * MM;
  const size = LAYOUT.font.size;
  const up = (s) => (LAYOUT.font.uppercase ? String(s).toUpperCase() : String(s));
  return {
    text(f, value) {
      if (!f || value == null || value === '' || value === false) return;
      const linesOut = Array.isArray(value) ? value : [value];
      linesOut.slice(0, f.lines || 1).forEach((t, i) => {
        const y = (f.y + i * LAYOUT.lineHeight) * PT + dy - size; // layout y is the baseline
        if (f.check) { doc.text('X', f.x * PT + dx, y, { lineBreak: false }); return; }
        const w = (f.w || 2) * PT;
        if (f.right != null) doc.text(up(t), f.right * PT - w + dx, y, { width: w, align: 'right', lineBreak: false, ellipsis: true, height: size + 2 });
        else doc.text(up(t), f.x * PT + dx, y, { width: w, lineBreak: false, ellipsis: true, height: size + 2 });
      });
    },
  };
}

function renderOnForm(d, res, offsets = {}) {
  const { v, services } = fieldValues(d);
  const S = LAYOUT.fields.services;
  const pages = [];
  for (let i = 0; i < Math.max(1, services.length); i += S.rows) pages.push(services.slice(i, i + S.rows));
  const doc = makeDoc(res, `ADA claim ${d.c.claim_number} (print on form)`);
  pages.forEach((rows, pi) => {
    doc.addPage({ size: 'LETTER', margin: 0 });
    doc.font(LAYOUT.font.name).fontSize(LAYOUT.font.size).fillColor('#000');
    const put = placer(doc, offsets);
    for (const [key, val] of Object.entries(v)) {
      if (key === '35' && pages.length > 1) continue;
      put.text(LAYOUT.fields[key], LAYOUT.fields[key] && LAYOUT.fields[key].check ? (val ? 'X' : '') : val);
    }
    if (pages.length > 1) put.text(LAYOUT.fields['35'], [`FORM ${pi + 1} OF ${pages.length}`, ...(v['35'] || [])]);
    rows.forEach((r, ri) => {
      const y = S.firstRowY + ri * S.rowHeight;
      for (const [col, f] of Object.entries(S.columns)) put.text({ ...f, y }, r[col]);
    });
    put.text(LAYOUT.fields['32'], money(rows.reduce((s, r) => s + r.fee, 0) || (pages.length === 1 ? d.c.amount : 0)));
  });
  if (d.c.part2_protected) {
    // The 42 CFR Part 2 notice must travel with the disclosure: on its own page, never on the form.
    doc.addPage({ size: 'LETTER', margin: 54 }).font('Helvetica').fontSize(9).text(require('./part2').REDISCLOSURE_NOTICE);
  }
  doc.end();
}

/** A numbered cross at every field position, plus the offset in use and how to measure it. */
function renderAlignment(res, offsets = {}) {
  const doc = makeDoc(res, 'ADA claim form alignment page');
  doc.addPage({ size: 'LETTER', margin: 0 });
  const dx = (offsets.offsetXmm || 0) * MM; const dy = (offsets.offsetYmm || 0) * MM;
  doc.font('Helvetica').fontSize(6).fillColor('#000').strokeColor('#000').lineWidth(0.4);
  const cross = (x, y, label) => {
    const X = x * PT + dx; const Y = y * PT + dy;
    doc.moveTo(X - 4, Y).lineTo(X + 4, Y).moveTo(X, Y - 4).lineTo(X, Y + 4).stroke();
    doc.text(label, X + 3, Y - 8, { lineBreak: false });
  };
  for (const [key, f] of Object.entries(LAYOUT.fields)) {
    if (key === 'services') continue;
    cross(f.right != null ? f.right : f.x, f.y, key.replace('_', ' '));
  }
  const S = LAYOUT.fields.services;
  for (const [col, f] of Object.entries(S.columns)) cross(f.right != null ? f.right : f.x, S.firstRowY, col);
  cross(S.columns['24'].x, S.firstRowY + (S.rows - 1) * S.rowHeight, `24 row ${S.rows}`);
  doc.fontSize(8).text(
    `ALIGNMENT PAGE - ADA ${LAYOUT.edition} form. Offset in use: ${offsets.offsetXmm || 0} mm right, ${offsets.offsetYmm || 0} mm down. `
    + 'Print at 100% (actual size). Hold this page over a blank form against the light: each cross should sit at the start of its numbered box, on the writing line. '
    + 'Measure how far the crosses are from where they should be and enter it under Claims > ADA printing (right and down are positive).',
    0.5 * PT, 10.45 * PT, { width: 7.5 * PT });
  doc.end();
}

module.exports = { renderOnForm, renderAlignment, offsetsFor, saveOffsets, fieldValues, LAYOUT, MAX_OFFSET_MM };
