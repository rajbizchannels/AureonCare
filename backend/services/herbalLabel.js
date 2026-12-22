/**
 * Dispensing label for a herbal formula: 100 × 70 mm, one label per page (continues on a
 * second label when the herb list is long). Practice name, patient, formula, form and days,
 * directions, each herb with the daily amount and the total made up, date and prescriber.
 */
const PDFDocument = require('pdfkit');
const H = require('./herbal');

const MM = 72 / 25.4;
const W = 100 * MM;
const HGT = 70 * MM;

async function load(pool, db, practiceId, id) {
  const formula = await H.getFormula(db, id);
  if (formula.status === 'voided') throw Object.assign(new Error('This formula was voided.'), { statusCode: 409 });
  if (formula.status === 'draft') throw Object.assign(new Error('Finalise the formula before printing a label.'), { statusCode: 409 });
  const { rows: [patient] } = await db.query('SELECT first_name, last_name, date_of_birth FROM patients WHERE id = $1', [formula.patient_id]);
  const { rows: [practice] } = await pool.query('SELECT name, phone FROM public.practices WHERE id::text = $1::text', [practiceId]).catch(() => ({ rows: [] }));
  return { formula, patient: patient || {}, practice: practice || {} };
}

function render({ formula, patient, practice }) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: [W, HGT], margin: 8, info: { Title: `Label: ${formula.name}`, Creator: 'AureonCare' } });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    const left = 8; const width = W - 16;
    const form = H.FORMS[formula.form] || { label: formula.form };
    const dob = patient.date_of_birth ? new Date(patient.date_of_birth).toISOString().slice(0, 10) : null;
    const when = new Date(formula.dispensed_at || formula.finalised_at || formula.created_at).toISOString().slice(0, 10);
    const header = () => {
      doc.font('Helvetica-Bold').fontSize(8).fillColor('#000').text(practice.name || 'Practice', left, 8, { width: width * 0.65 });
      if (practice.phone) doc.font('Helvetica').fontSize(6.5).text(practice.phone, left + width * 0.65, 9, { width: width * 0.35, align: 'right' });
      doc.moveTo(left, 19).lineTo(left + width, 19).lineWidth(0.5).stroke();
      doc.font('Helvetica-Bold').fontSize(8).text(`${[patient.first_name, patient.last_name].filter(Boolean).join(' ') || 'Patient'}${dob ? `  ·  DOB ${dob}` : ''}`, left, 22, { width });
    };
    header();
    doc.font('Helvetica-Bold').fontSize(9).text(formula.name, left, doc.y + 1, { width });
    doc.font('Helvetica').fontSize(7).text(`${form.label} · ${formula.days} day${formula.days === 1 ? '' : 's'}${formula.form === 'granules' && formula.granule_ratio ? ` · ${Number(formula.granule_ratio)}:1` : ''}`, { width });
    if (formula.directions) doc.font('Helvetica-Bold').fontSize(7.5).text(formula.directions, { width });
    doc.moveDown(0.2);
    const footerY = HGT - 18;
    const rows = H.totals(formula);
    doc.font('Helvetica').fontSize(6.5);
    for (const r of rows) {
      if (doc.y > footerY - 9) {
        doc.font('Helvetica-Oblique').fontSize(6).text('Continued on the next label', left, footerY - 8, { width });
        doc.addPage(); header(); doc.moveDown(0.3); doc.font('Helvetica').fontSize(6.5);
      }
      const y = doc.y;
      doc.text(`${r.name}${r.latin ? ` (${r.latin})` : ''}`, left, y, { width: width * 0.68, lineBreak: false, ellipsis: true });
      doc.text(`${r.amount} ${r.unit}/day · ${r.total} ${r.unit}`, left + width * 0.68, y, { width: width * 0.32, align: 'right', lineBreak: false });
      doc.y = y + 8;
    }
    doc.font('Helvetica').fontSize(6).fillColor('#333')
      .text(`${when}${formula.prescribed_by_name ? `  ·  ${formula.prescribed_by_name}` : ''}  ·  Keep out of the reach and sight of children.`, left, footerY, { width });
    doc.end();
  });
}

async function labelPdf(pool, db, practiceId, id) {
  return render(await load(pool, db, practiceId, id));
}

module.exports = { labelPdf, render };
