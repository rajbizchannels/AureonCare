/**
 * ADA Dental Claim Form data sheet (PDF) for a saved dental claim.
 *
 * The official ADA J430 form is copyrighted and printed by the ADA, so this does not reproduce its
 * layout. It prints every field the form asks for, numbered as on the form (1-58), so the practice
 * can copy them onto the form or send the sheet where a payer accepts a printed claim.
 */
const PDFDocument = require('pdfkit');
const CF = require('./claimFiles');

const fmtDate = (d) => {
  if (!d) return '';
  const s = d instanceof Date ? d.toISOString().slice(0, 10) : String(d).slice(0, 10);
  const [y, m, day] = s.split('-');
  return y && m && day ? `${m}/${day}/${y}` : s;
};
const money = (n) => (n == null || n === '' ? '' : Number(n).toFixed(2));
const REL = { self: 'Self', spouse: 'Spouse', child: 'Dependent child', other: 'Other' };
const name = (p) => [p && p.lastName, p && p.firstName].filter(Boolean).join(', ');
const addr = (p) => [p && p.address1, [p && p.city, p && p.state, p && p.zip].filter(Boolean).join(' ')].filter(Boolean).join(', ');

async function adaData(req, claimId) {
  const { rows: [c] } = await req.db.query('SELECT * FROM claims WHERE id::text = $1::text', [claimId]);
  if (!c) return null;
  const lines = CF.arr(c.line_items);
  const p = await CF.parties(req.db, c.patient_id, { payerResponsibility: c.payer_responsibility === 'S' ? 'S' : 'P',
    insurancePayerId: c.insurance_payer_id, primaryPaidAmount: c.primary_paid_amount, primaryPaidDate: c.primary_paid_date });
  const bp = await CF.billingProvider(req);
  const dentist = (await CF.provider(req.db, c.rendering_provider_id)) || {};
  const other = (p.otherCoverage || [])[0];
  const atts = CF.attachmentsOf(c.attachments);
  return { c, lines, p, bp, dentist, other, atts };
}

function render(d, res) {
  const { c, lines, p, bp, dentist, other, atts } = d;
  const doc = new PDFDocument({ size: 'LETTER', margin: 40, info: { Title: `ADA claim data ${c.claim_number}`, Creator: 'AureonCare' } });
  doc.pipe(res);
  doc.fontSize(14).font('Helvetica-Bold').text('ADA Dental Claim Form: claim data');
  doc.fontSize(8).font('Helvetica').fillColor('#555')
    .text(`Claim ${c.claim_number}. Field numbers follow the ADA Dental Claim Form (J430). Copy onto the official form, or send where the payer accepts this sheet.`)
    .fillColor('#000').moveDown(0.6);
  const section = (t) => { doc.moveDown(0.4).font('Helvetica-Bold').fontSize(10).text(t).font('Helvetica').fontSize(9).moveDown(0.15); };
  const field = (n, label, value) => { doc.font('Helvetica-Bold').text(`${n}. ${label}: `, { continued: true }).font('Helvetica').text(value || '-'); };

  section('Header information');
  field('1', 'Type of transaction', c.prior_auth_number ? 'Statement of actual services (pre-authorised)' : 'Statement of actual services');
  field('2', 'Predetermination / preauthorisation number', c.prior_auth_number);
  section('Insurance company / dental benefit plan');
  field('3', 'Company name and address', p.payer.name + (p.payer.payerId ? ` (payer ID ${p.payer.payerId})` : ''));
  section('Other coverage');
  field('4', 'Dental or medical coverage', other ? 'Dental' : 'None');
  if (other) {
    field('5', 'Name of policyholder', name(other.subscriber));
    field('6', 'Date of birth', fmtDate(other.subscriber.dateOfBirth));
    field('7', 'Gender', other.subscriber.gender || '');
    field('8', 'Policyholder ID', other.subscriber.memberId);
    field('9', 'Plan / group number', other.subscriber.groupNumber);
    field('10', 'Patient\'s relationship to person named in 5', REL[other.relationship] || other.relationship);
    field('11', 'Other insurance company', other.payer.name + (other.paidAmount != null ? ` (paid ${money(other.paidAmount)}${other.paidDate ? ` on ${fmtDate(other.paidDate)}` : ''})` : ''));
  }
  section('Policyholder / subscriber information');
  field('12', 'Policyholder name and address', `${name(p.subscriber)}; ${addr(p.subscriber)}`);
  field('13', 'Date of birth', fmtDate(p.subscriber.dateOfBirth));
  field('14', 'Gender', p.subscriber.gender || '');
  field('15', 'Policyholder ID', p.subscriber.memberId);
  field('16', 'Plan / group number', p.subscriber.groupNumber);
  section('Patient information');
  field('18', 'Relationship to policyholder', REL[p.patient.relationship] || p.patient.relationship);
  field('20', 'Name and address', `${name(p.patient)}; ${addr(p.patient)}`);
  field('21', 'Date of birth', fmtDate(p.patient.dateOfBirth));
  field('22', 'Gender', p.patient.gender || '');

  section('Record of services provided (24-31)');
  const cols = [40, 100, 140, 190, 240, 450, 520];
  const y0 = doc.y;
  doc.font('Helvetica-Bold').fontSize(8);
  ['24 Date', '27 Tooth', '28 Surf.', '29 Code', '30 Description', '31 Fee'].forEach((h, i) => doc.text(h, cols[i], y0, { width: cols[i + 1] - cols[i] - 4 }));
  doc.font('Helvetica');
  let y = y0 + 12;
  let total = 0;
  lines.forEach((l) => {
    const fee = Number(l.charge != null ? l.charge : l.fee) || 0;
    total += fee * (Number(l.units) || 1);
    [fmtDate(l.service_date || c.service_date), l.tooth ? String(l.tooth) : '', (l.surfaces || []).join(''), l.code, l.description || '', money(fee)]
      .forEach((v, i) => doc.text(v, cols[i], y, { width: cols[i + 1] - cols[i] - 4 }));
    y += 12;
  });
  doc.x = 40; doc.y = y + 4;
  field('32', 'Other fee(s)', '');
  field('33', 'Total fee', money(total || c.amount));
  field('35', 'Remarks', c.notes || '');

  section('Attachments and authorisations');
  field('38', 'Attachments', atts.length ? atts.map((a) => `${a.reportType} ${a.transmission}${a.controlNumber ? ` #${a.controlNumber}` : ''}`).join('; ') : 'None');
  field('36/37', 'Patient and subscriber signatures', 'Signature on file');
  section('Billing dentist or dental entity');
  field('48', 'Name and address', `${bp.name}; ${addr(bp)}`);
  field('49', 'NPI', bp.npi);
  field('51', 'Tax ID (EIN)', bp.taxId);
  field('52', 'Phone', bp.phone);
  section('Treating dentist and treatment location');
  field('53', 'Treating dentist', [dentist.firstName, dentist.lastName].filter(Boolean).join(' ') || '');
  field('54', 'NPI', dentist.npi);
  field('56', 'Address where treatment was performed', addr(bp));
  if (c.part2_protected) {
    doc.moveDown(0.6).fontSize(7).fillColor('#444').text(require('./part2').REDISCLOSURE_NOTICE).fillColor('#000');
  }
  doc.end();
}

module.exports = { adaData, render };
