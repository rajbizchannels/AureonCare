/**
 * Printed prescriptions: one locked A4 PDF (printing allowed, editing not) for one or more
 * prescriptions of the same patient, on the practice's letterhead, with a signature line.
 * Works for medicines chosen from the drug list and for prescriptions typed in by hand (no NDC),
 * such as herbal formulas or compounded items — whose composition is printed as written.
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

async function load(pool, db, practiceId, ids) {
  if (!Array.isArray(ids) || !ids.length || ids.length > 20) throw err(400, 'Choose 1 to 20 prescriptions to print.');
  if (ids.some((id) => !/^[0-9a-f-]{36}$/i.test(String(id)))) throw err(400, 'Invalid prescription id.');
  const { rows } = await db.query('SELECT * FROM prescriptions WHERE id = ANY($1::uuid[]) ORDER BY created_at', [ids]);
  if (rows.length !== ids.length) throw err(404, 'Prescription not found');
  const patients = new Set(rows.map((r) => String(r.patient_id)));
  if (patients.size !== 1) throw err(400, 'Print prescriptions for one patient at a time.');
  const { rows: [patient] } = await db.query('SELECT first_name, last_name, date_of_birth, mrn, address FROM patients WHERE id = $1', [rows[0].patient_id]);
  const { rows: [practice] } = await pool.query('SELECT name, phone, email, address FROM public.practices WHERE id = $1', [practiceId]);
  const { rows: [prescriber] } = rows[0].provider_id
    ? await pool.query('SELECT first_name, last_name FROM public.providers WHERE id::text = $1::text', [rows[0].provider_id]).catch(() => ({ rows: [] }))
    : { rows: [] };
  const part2Notice = await require('./part2').noticeFor(db, rows[0].patient_id,
    { entries: rows.map((r) => ({ table: 'prescriptions', id: r.id })), diagnosisCodes: rows.map((r) => r.diagnosis_code).filter(Boolean) });
  return { rows, patient: patient || {}, practice: practice || {}, prescriber: prescriber || null, part2Notice };
}

/** @returns {Promise<Buffer>} */
function render(ctx) {
  const { rows, patient, practice, prescriber } = ctx;
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4', margin: 56, pdfVersion: '1.7ext3', ownerPassword: crypto.randomBytes(24).toString('hex'),
      permissions: { printing: 'highResolution', modifying: false, copying: false, annotating: false, fillingForms: false, contentAccessibility: true, documentAssembly: false },
      info: { Title: 'Prescription', Author: practice.name || 'AureonCare', Creator: 'AureonCare' },
    });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c)); doc.on('end', () => resolve(Buffer.concat(chunks))); doc.on('error', reject);
    const left = 56; const W = doc.page.width - 112;
    // Letterhead
    doc.font('Helvetica-Bold').fontSize(16).fillColor('#111').text(practice.name || 'Practice', left, 56, { width: W * 0.55 });
    doc.font('Helvetica').fontSize(9).fillColor('#333').text([addressText(practice.address), practice.phone, practice.email].filter(Boolean).join('\n'), left + W * 0.55, 58, { width: W * 0.45, align: 'right' });
    const lineY = Math.max(doc.y, 92) + 8;
    doc.moveTo(left, lineY).lineTo(left + W, lineY).lineWidth(2).strokeColor('#068573').stroke();
    doc.y = lineY + 16;
    doc.font('Helvetica-Bold').fontSize(15).fillColor('#111').text('Prescription', left);
    doc.font('Courier').fontSize(9).fillColor('#333').text(`Date ${iso(rows[0].prescribed_date || rows[0].created_at)} · ${rows.length} item${rows.length === 1 ? '' : 's'}`);
    doc.moveDown(0.8);
    const row = (k, v) => { const y = doc.y; doc.font('Helvetica').fontSize(10.5).fillColor('#444').text(k, left, y, { width: W * 0.26 }); doc.font('Helvetica').fillColor('#111').text(v || '—', left + W * 0.28, y, { width: W * 0.72 }); doc.moveDown(0.25); };
    row('Patient', `${patient.first_name || ''} ${patient.last_name || ''}`.trim());
    row('Date of birth', iso(patient.date_of_birth));
    if (patient.mrn) row('Record number', patient.mrn);
    if (patient.address) row('Address', addressText(patient.address));
    doc.moveDown(0.6);
    rows.forEach((r, i) => {
      if (doc.y > doc.page.height - 200) doc.addPage();
      doc.moveTo(left, doc.y).lineTo(left + W, doc.y).lineWidth(0.5).strokeColor('#bbb').stroke();
      doc.moveDown(0.4);
      const strength = [r.drug_strength, r.drug_form].filter(Boolean).join(' ');
      doc.font('Helvetica-Bold').fontSize(12).fillColor('#111').text(`${i + 1}. ${r.medication_name}${strength ? ` ${strength}` : ''}`, left, doc.y, { width: W });
      if (r.cancelled_date || String(r.status || '').toLowerCase() === 'cancelled') doc.font('Helvetica-Bold').fontSize(9).fillColor('#b91c1c').text('CANCELLED');
      doc.font('Helvetica').fontSize(10.5).fillColor('#111');
      const lines = [
        ['Dose', r.dosage], ['How often', r.frequency], ['For', r.duration],
        ['Quantity', r.quantity ? String(r.quantity) : null], ['Repeats', r.refills != null ? String(r.refills) : null],
        ['Substitution', r.substitution_allowed === false ? 'Not allowed — dispense as written' : 'Allowed'],
      ].filter(([, v]) => v);
      for (const [k, v] of lines) row(k, v);
      if (r.instructions) { doc.font('Helvetica-Bold').fontSize(10.5).text('Directions', left); doc.font('Helvetica').text(r.instructions, left, doc.y, { width: W }); }
      if (r.notes_to_pharmacist) { doc.font('Helvetica-Bold').fontSize(10.5).text('Note to the pharmacist', left); doc.font('Helvetica').text(r.notes_to_pharmacist, left, doc.y, { width: W }); }
      const e = ctx.erx && ctx.erx[r.id];
      if (e) {
        if (doc.y > doc.page.height - 220) doc.addPage();
        const y = doc.y + 4;
        if (e.qr) doc.image(e.qr, left, y, { width: 96 });
        doc.font('Helvetica-Bold').fontSize(10.5).fillColor('#111').text(`${e.network}${e.simulated ? ' (sandbox, not valid)' : ''}`, left + (e.qr ? 108 : 0), y, { width: W - 108 });
        doc.font('Courier').fontSize(9).text(`Prescription no. ${e.reference}`, { width: W - 108 });
        if (e.accessCode && !e.qrText) doc.text(`Access code ${e.accessCode}${e.optionCode ? ` · option code ${e.optionCode}` : ''}`, { width: W - 108 });
        doc.font('Helvetica').fontSize(9).fillColor('#444').text('Show this code at any pharmacy.', { width: W - 108 });
        doc.y = Math.max(doc.y, y + (e.qr ? 100 : 0));
        doc.fillColor('#111');
      }
      doc.moveDown(0.6);
    });
    if (doc.y > doc.page.height - 140) doc.addPage();
    doc.moveDown(1.5);
    const name = prescriber ? `${prescriber.first_name || ''} ${prescriber.last_name || ''}`.trim() : '';
    doc.font('Helvetica').fontSize(10.5).fillColor('#111').text(`Prescriber: ${name || '________________________'}`, left);
    doc.moveDown(1.6);
    doc.text('Signature: ________________________        Date: ____________', left);
    if (ctx.part2Notice) doc.font('Helvetica-Bold').fontSize(8.5).fillColor('#111').text(ctx.part2Notice, left, doc.page.height - 100, { width: W, align: 'center' });
    doc.font('Helvetica').fontSize(8).fillColor('#666').text('Prepared with AureonCare. For the named patient only. Not valid for controlled drugs.', left, doc.page.height - 80, { width: W, align: 'center' });
    doc.end();
  });
}

/** Prescriptions sent to a European national service print with the patient's code as a QR. */
async function erxCodes(rows) {
  const out = {};
  const { open } = require('../utils/secretBox');
  for (const r of rows) {
    if (!r.erx_reference || r.erx_status !== 'sent' || !r.erx_network) continue;
    let codes = {};
    try { codes = r.erx_access_code ? JSON.parse(open(r.erx_access_code)) : {}; } catch (_) { codes = {}; }
    const qrText = codes.patientCode || null;
    let qr = null;
    try { qr = await require('qrcode').toBuffer(qrText || r.erx_reference, { margin: 1, width: 300 }); } catch (_) { qr = null; }
    out[r.id] = { network: r.erx_network, reference: r.erx_reference, simulated: !!r.erx_simulated, accessCode: codes.accessCode || null, optionCode: codes.optionCode || null, qrText, qr };
  }
  return out;
}

async function pdf(pool, db, practiceId, ids) {
  const ctx = await load(pool, db, practiceId, ids);
  ctx.erx = await erxCodes(ctx.rows);
  return render(ctx);
}

module.exports = { pdf, render, load, erxCodes };
