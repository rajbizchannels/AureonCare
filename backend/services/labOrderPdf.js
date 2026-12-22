/**
 * Printed lab requests: one locked A4 PDF of a lab order, on the practice's letterhead, for a
 * practice with no laboratory connected (or to hand to the patient). The patient takes it to any
 * laboratory, which reads the tests, specimen and clinical details from it. Built like the
 * printed prescription (services/prescriptionPdf.js).
 */
const crypto = require('crypto');
const PDFDocument = require('pdfkit');

const err = (status, message) => Object.assign(new Error(message), { statusCode: status });
const iso = (v) => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v || '').slice(0, 10));
const addressText = (a) => {
  if (!a) return '';
  if (typeof a === 'string') return a;
  return [a.street || a.line1, a.line2, a.city, a.postcode || a.postal_code || a.zip, a.country].filter(Boolean).join(', ');
};
const asList = (v) => {
  let x = v;
  if (typeof x === 'string') { try { x = JSON.parse(x); } catch { x = x.split(/[,;\n]+/); } }
  if (!Array.isArray(x)) x = x ? [x] : [];
  return x.map((i) => {
    if (i && typeof i === 'object') {
      const code = i.code || i.test_code || i.id || '';
      const name = i.name || i.display || i.description || i.test_name || '';
      return [code, name].filter(Boolean).join(' — ');
    }
    return String(i || '').trim();
  }).filter(Boolean);
};

async function load(pool, db, practiceId, id) {
  if (!/^[0-9a-f-]{36}$/i.test(String(id || ''))) throw err(400, 'Invalid lab order id.');
  const { rows: [order] } = await db.query('SELECT * FROM lab_orders WHERE id = $1', [id]);
  if (!order) throw err(404, 'Lab order not found');
  const { rows: [patient] } = await db.query('SELECT first_name, last_name, date_of_birth, gender, mrn, address, phone FROM patients WHERE id = $1', [order.patient_id]);
  const { rows: [practice] } = await pool.query('SELECT name, phone, email, address FROM public.practices WHERE id = $1', [practiceId]);
  const { rows: [provider] } = order.provider_id
    ? await pool.query('SELECT first_name, last_name FROM public.providers WHERE id::text = $1::text', [order.provider_id]).catch(() => ({ rows: [] }))
    : { rows: [] };
  const { rows: [lab] } = order.laboratory_id
    ? await db.query('SELECT * FROM laboratories WHERE id = $1', [order.laboratory_id]).catch(() => ({ rows: [] }))
    : { rows: [] };
  const diagnosisCodes = asList(order.diagnosis_codes);
  const part2Notice = await require('./part2').noticeFor(db, order.patient_id,
    { flagged: order.part2_protected === true, entries: order.linked_diagnosis_id ? [{ table: 'diagnosis', id: order.linked_diagnosis_id }] : [],
      diagnosisCodes: diagnosisCodes.map((d) => d.split(' — ')[0]) }).catch(() => null);
  return { order, patient: patient || {}, practice: practice || {}, provider: provider || null, lab: lab || null, part2Notice };
}

/** @returns {Promise<Buffer>} */
function render(ctx) {
  const { order, patient, practice, provider, lab } = ctx;
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4', margin: 56, pdfVersion: '1.7ext3', ownerPassword: crypto.randomBytes(24).toString('hex'),
      permissions: { printing: 'highResolution', modifying: false, copying: false, annotating: false, fillingForms: false, contentAccessibility: true, documentAssembly: false },
      info: { Title: 'Lab request', Author: practice.name || 'AureonCare', Creator: 'AureonCare' },
    });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c)); doc.on('end', () => resolve(Buffer.concat(chunks))); doc.on('error', reject);
    const left = 56; const W = doc.page.width - 112;
    doc.font('Helvetica-Bold').fontSize(16).fillColor('#111').text(practice.name || 'Practice', left, 56, { width: W * 0.55 });
    doc.font('Helvetica').fontSize(9).fillColor('#333').text([addressText(practice.address), practice.phone, practice.email].filter(Boolean).join('\n'), left + W * 0.55, 58, { width: W * 0.45, align: 'right' });
    const lineY = Math.max(doc.y, 92) + 8;
    doc.moveTo(left, lineY).lineTo(left + W, lineY).lineWidth(2).strokeColor('#068573').stroke();
    doc.y = lineY + 16;
    doc.font('Helvetica-Bold').fontSize(15).fillColor('#111').text('Laboratory request', left);
    const priority = String(order.priority || 'routine');
    doc.font('Courier').fontSize(9).fillColor('#333').text(`${order.order_number || ''}${order.order_number ? ' · ' : ''}Date ${iso(order.created_at)} · Priority ${priority.toUpperCase()}`);
    if (/stat|urgent/i.test(priority)) doc.font('Helvetica-Bold').fontSize(10).fillColor('#b91c1c').text('URGENT');
    doc.moveDown(0.8);
    const row = (k, v) => { const y = doc.y; doc.font('Helvetica').fontSize(10.5).fillColor('#444').text(k, left, y, { width: W * 0.26 }); doc.font('Helvetica').fillColor('#111').text(v || '—', left + W * 0.28, y, { width: W * 0.72 }); doc.moveDown(0.25); };
    const section = (title) => { doc.moveDown(0.5); doc.moveTo(left, doc.y).lineTo(left + W, doc.y).lineWidth(0.5).strokeColor('#bbb').stroke(); doc.moveDown(0.4); doc.font('Helvetica-Bold').fontSize(11.5).fillColor('#111').text(title, left); doc.moveDown(0.2); };
    section('Patient');
    row('Name', `${patient.first_name || ''} ${patient.last_name || ''}`.trim());
    row('Date of birth', iso(patient.date_of_birth));
    if (patient.gender) row('Sex', String(patient.gender));
    if (patient.mrn) row('Record number', patient.mrn);
    if (patient.address) row('Address', addressText(patient.address));
    if (patient.phone) row('Phone', patient.phone);
    section('Tests requested');
    const tests = asList(order.test_codes);
    if (tests.length) tests.forEach((t, i) => { doc.font('Helvetica').fontSize(10.5).fillColor('#111').text(`${i + 1}. ${t}`, left, doc.y, { width: W }); });
    else doc.font('Helvetica').fontSize(10.5).fillColor('#111').text('—', left);
    doc.moveDown(0.3);
    if (order.specimen_type) row('Specimen', order.specimen_type);
    if (order.collection_date) row('Collect on', iso(order.collection_date));
    if (order.order_status && order.order_status !== 'one-time') row('Repeat', [order.order_status, order.frequency].filter(Boolean).join(' · '));
    const dx = asList(order.diagnosis_codes);
    if (dx.length || order.clinical_notes) {
      section('Clinical details');
      if (dx.length) row('Diagnosis', dx.join('; '));
      if (order.clinical_notes) row('Notes', order.clinical_notes);
    }
    if (order.special_instructions) { section('Instructions for the patient and laboratory'); doc.font('Helvetica').fontSize(10.5).fillColor('#111').text(order.special_instructions, left, doc.y, { width: W }); }
    section('Laboratory');
    row('Send to', lab ? [lab.name || lab.lab_name, addressText(lab.address), lab.phone].filter(Boolean).join(' · ') : 'Any accredited laboratory');
    row('Results to', [practice.name, practice.email || practice.phone].filter(Boolean).join(' · '));
    if (doc.y > doc.page.height - 150) doc.addPage();
    doc.moveDown(1.5);
    const name = provider ? `${provider.first_name || ''} ${provider.last_name || ''}`.trim() : '';
    doc.font('Helvetica').fontSize(10.5).fillColor('#111').text(`Requested by: ${name || '________________________'}`, left);
    doc.moveDown(1.6);
    doc.text('Signature: ________________________        Date: ____________', left);
    if (ctx.part2Notice) doc.font('Helvetica-Bold').fontSize(8.5).fillColor('#111').text(ctx.part2Notice, left, doc.page.height - 100, { width: W, align: 'center' });
    doc.font('Helvetica').fontSize(8).fillColor('#666').text('Prepared with AureonCare. For the named patient only.', left, doc.page.height - 80, { width: W, align: 'center' });
    doc.end();
  });
}

async function pdf(pool, db, practiceId, id) { return render(await load(pool, db, practiceId, id)); }

module.exports = { pdf, render, load, asList };
