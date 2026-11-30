/**
 * Herbal prescriptions sent to an outside herbal pharmacy (migration 117).
 *
 * The practitioner records the formula (herbs with grams per day, number of days, preparation,
 * dosage instructions, cautions) on the patient's record, prints it as a locked PDF, and sends it
 * by email to the herbal pharmacy that makes it up. The PDF goes as an attachment; the email body
 * says only that a prescription is attached. Nothing is dispensed from the practice's own stock.
 */
const crypto = require('crypto');
const PDFDocument = require('pdfkit');

const PREPARATIONS = {
  raw_decoction: 'Raw herbs for decoction', granules: 'Concentrated granules', powder: 'Powder', capsules: 'Capsules',
  tablets: 'Tablets', tincture: 'Tincture', other: 'Other',
};
const err = (status, message) => Object.assign(new Error(message), { statusCode: status });
const round2 = (n) => Math.round(Number(n) * 100) / 100;
const emailOk = (e) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(e || ''));

function validate(b, cur = {}) {
  const v = { ...cur };
  for (const k of ['formula_name', 'herbs', 'days', 'preparation', 'dosage_instructions', 'cautions', 'pharmacy_name', 'pharmacy_email']) if (b[k] !== undefined) v[k] = b[k];
  if (!Array.isArray(v.herbs) || !v.herbs.length) throw err(400, 'Add at least one herb.');
  if (v.herbs.length > 40) throw err(400, 'A formula has at most 40 herbs.');
  v.herbs = v.herbs.map((h, i) => {
    const name = String((h && h.name) || '').trim().slice(0, 120);
    if (!name) throw err(400, `Herb ${i + 1} needs a name.`);
    const g = Number(h.grams_per_day);
    if (!(g > 0) || g > 500) throw err(400, `${name}: grams per day must be more than 0 (up to 500).`);
    return { name, latin: h.latin ? String(h.latin).slice(0, 120) : null, grams_per_day: round2(g), notes: h.notes ? String(h.notes).slice(0, 200) : null };
  });
  v.days = Number(v.days ?? 7);
  if (!Number.isInteger(v.days) || v.days < 1 || v.days > 180) throw err(400, 'Days is 1 to 180.');
  v.preparation = v.preparation || 'granules';
  if (!PREPARATIONS[v.preparation]) throw err(400, `Preparation is one of: ${Object.keys(PREPARATIONS).join(', ')}.`);
  v.formula_name = v.formula_name ? String(v.formula_name).slice(0, 160) : null;
  if (v.pharmacy_email && !emailOk(v.pharmacy_email)) throw err(400, 'Check the pharmacy email address.');
  return v;
}

const totals = (rx) => rx.herbs.map((h) => ({ ...h, total_grams: round2(h.grams_per_day * rx.days) }));

async function create(db, patientId, b, userId) {
  const { rows: [p] } = await db.query('SELECT id FROM patients WHERE id::text = $1', [patientId]);
  if (!p) throw err(404, 'Patient not found');
  const v = validate(b);
  const { rows: [r] } = await db.query(
    `INSERT INTO herbal_prescriptions (patient_id, prescriber_id, formula_name, herbs, days, preparation, dosage_instructions, cautions, pharmacy_name, pharmacy_email)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
    [p.id, userId || null, v.formula_name, JSON.stringify(v.herbs), v.days, v.preparation, v.dosage_instructions || null, v.cautions || null, v.pharmacy_name || null, v.pharmacy_email || null]);
  return { ...r, herbs_with_totals: totals(r) };
}

async function get(db, id) {
  const { rows: [r] } = await db.query('SELECT * FROM herbal_prescriptions WHERE id::text = $1', [id]);
  if (!r) throw err(404, 'Herbal prescription not found');
  return { ...r, herbs_with_totals: totals(r) };
}

async function list(db, patientId) {
  const { rows } = await db.query('SELECT * FROM herbal_prescriptions WHERE patient_id::text = $1 ORDER BY created_at DESC', [patientId]);
  return rows.map((r) => ({ ...r, herbs_with_totals: totals(r) }));
}

async function update(db, id, b) {
  const cur = await get(db, id);
  if (cur.status !== 'draft') throw err(409, 'A sent prescription cannot be changed; copy it to a new one instead.');
  const v = validate(b, cur);
  const { rows: [r] } = await db.query(
    `UPDATE herbal_prescriptions SET formula_name=$2, herbs=$3, days=$4, preparation=$5, dosage_instructions=$6, cautions=$7, pharmacy_name=$8, pharmacy_email=$9, updated_at=now()
      WHERE id = $1 RETURNING *`,
    [cur.id, v.formula_name, JSON.stringify(v.herbs), v.days, v.preparation, v.dosage_instructions || null, v.cautions || null, v.pharmacy_name || null, v.pharmacy_email || null]);
  return { ...r, herbs_with_totals: totals(r) };
}

async function cancel(db, id) {
  const cur = await get(db, id);
  const { rows: [r] } = await db.query("UPDATE herbal_prescriptions SET status = 'cancelled', updated_at = now() WHERE id = $1 RETURNING *", [cur.id]);
  return r;
}

async function context(pool, db, practiceId, rx) {
  const { rows: [patient] } = await db.query('SELECT first_name, last_name, date_of_birth, mrn, address, phone FROM patients WHERE id = $1', [rx.patient_id]);
  const { rows: [practice] } = await pool.query('SELECT name, phone, email, address FROM public.practices WHERE id = $1', [practiceId]);
  const { rows: [prescriber] } = rx.prescriber_id ? await pool.query('SELECT first_name, last_name FROM public.users WHERE id = $1', [rx.prescriber_id]) : { rows: [] };
  return { patient: patient || {}, practice: practice || {}, prescriber: prescriber || null };
}

const iso = (v) => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v || '').slice(0, 10));
const addressText = (a) => {
  if (!a) return '';
  if (typeof a === 'string') return a;
  return [a.street || a.line1, a.line2, a.city, a.postcode || a.zip, a.country].filter(Boolean).join(', ');
};

/** The prescription as a locked A4 PDF (printing allowed, editing not). @returns {Promise<Buffer>} */
function renderPdf(rx, { patient, practice, prescriber }) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4', margin: 56, pdfVersion: '1.7ext3', ownerPassword: crypto.randomBytes(24).toString('hex'),
      permissions: { printing: 'highResolution', modifying: false, copying: false, annotating: false, fillingForms: false, contentAccessibility: true, documentAssembly: false },
      info: { Title: 'Herbal prescription', Author: practice.name || 'AureonCare', Creator: 'AureonCare' },
    });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c)); doc.on('end', () => resolve(Buffer.concat(chunks))); doc.on('error', reject);
    const left = 56; const W = doc.page.width - 112;
    doc.font('Helvetica-Bold').fontSize(16).fillColor('#111').text(practice.name || 'Practice', left, 56, { width: W * 0.55 });
    doc.font('Helvetica').fontSize(9).fillColor('#333').text([addressText(practice.address), practice.phone, practice.email].filter(Boolean).join('\n'), left + W * 0.55, 58, { width: W * 0.45, align: 'right' });
    const lineY = Math.max(doc.y, 92) + 8;
    doc.moveTo(left, lineY).lineTo(left + W, lineY).lineWidth(2).strokeColor('#068573').stroke();
    doc.y = lineY + 16;
    doc.font('Helvetica-Bold').fontSize(15).fillColor('#111').text(`Herbal prescription${rx.formula_name ? ` — ${rx.formula_name}` : ''}`, left);
    doc.font('Courier').fontSize(9).fillColor('#333').text(`Ref ${String(rx.id).slice(0, 8).toUpperCase()} · ${iso(rx.created_at)}${rx.status === 'cancelled' ? ' · CANCELLED' : ''}`);
    doc.moveDown(0.8);
    const row = (k, v) => { const y = doc.y; doc.font('Helvetica').fontSize(10.5).fillColor('#444').text(k, left, y, { width: W * 0.3 }); doc.font('Helvetica').fillColor('#111').text(v || '—', left + W * 0.32, y, { width: W * 0.68 }); doc.moveDown(0.3); };
    row('Patient', `${patient.first_name || ''} ${patient.last_name || ''}`.trim());
    row('Date of birth', iso(patient.date_of_birth));
    if (patient.mrn) row('Record number', patient.mrn);
    row('Preparation', PREPARATIONS[rx.preparation]);
    row('Course', `${rx.days} day${rx.days === 1 ? '' : 's'}`);
    if (rx.pharmacy_name) row('Dispensing pharmacy', rx.pharmacy_name);
    doc.moveDown(0.6);
    // Table
    const cols = [W * 0.38, W * 0.28, W * 0.17, W * 0.17];
    const head = ['Herb', 'Latin / pharmaceutical name', 'g per day', `Total (${rx.days} d)`];
    let x = left; const hy = doc.y;
    doc.font('Helvetica-Bold').fontSize(10).fillColor('#111');
    head.forEach((h, i) => { doc.text(h, x, hy, { width: cols[i] - 6, align: i >= 2 ? 'right' : 'left' }); x += cols[i]; });
    doc.moveTo(left, doc.y + 2).lineTo(left + W, doc.y + 2).lineWidth(0.5).strokeColor('#999').stroke();
    doc.moveDown(0.4);
    let total = 0;
    for (const h of totals(rx)) {
      const y = doc.y; x = left;
      doc.font('Helvetica').fontSize(10).fillColor('#111');
      [h.name + (h.notes ? ` (${h.notes})` : ''), h.latin || '', String(h.grams_per_day), String(h.total_grams)].forEach((t, i) => { doc.text(t, x, y, { width: cols[i] - 6, align: i >= 2 ? 'right' : 'left' }); x += cols[i]; });
      total += h.grams_per_day;
      doc.moveDown(0.2);
    }
    doc.moveTo(left, doc.y + 2).lineTo(left + W, doc.y + 2).lineWidth(0.5).strokeColor('#999').stroke();
    doc.moveDown(0.4);
    doc.font('Helvetica-Bold').fontSize(10).text(`Total per day: ${round2(total)} g   ·   Total for the course: ${round2(total * rx.days)} g`, left);
    doc.moveDown(0.8);
    if (rx.dosage_instructions) { doc.font('Helvetica-Bold').fontSize(10.5).text('Directions', left); doc.font('Helvetica').text(rx.dosage_instructions, { width: W }); doc.moveDown(0.5); }
    if (rx.cautions) { doc.font('Helvetica-Bold').fontSize(10.5).text('Cautions', left); doc.font('Helvetica').text(rx.cautions, { width: W }); doc.moveDown(0.5); }
    doc.moveDown(1.5);
    doc.font('Helvetica').fontSize(10.5).fillColor('#111').text(`Prescribed by ${prescriber ? `${prescriber.first_name || ''} ${prescriber.last_name || ''}`.trim() : '________________'}`, left);
    doc.moveDown(2);
    doc.font('Helvetica').fontSize(8).fillColor('#666').text('Prepared with AureonCare. This prescription is for the named patient only.', left, doc.page.height - 80, { width: W, align: 'center' });
    doc.end();
  });
}

async function pdf(pool, db, practiceId, id) {
  const rx = await get(db, id);
  return { rx, buffer: await renderPdf(rx, await context(pool, db, practiceId, rx)) };
}

/** Emails the PDF to the pharmacy (b.pharmacy_email overrides the stored one) and marks it sent. */
async function send(pool, db, practiceId, id, b = {}) {
  const rx = await get(db, id);
  if (rx.status === 'cancelled') throw err(409, 'This prescription was cancelled.');
  const to = String(b.pharmacy_email || rx.pharmacy_email || '').trim();
  if (!emailOk(to)) throw err(400, 'Add the pharmacy’s email address first.');
  const ctx = await context(pool, db, practiceId, rx);
  const buffer = await renderPdf(rx, ctx);
  const N = require('./notificationService');
  const practice = ctx.practice.name || 'A practice';
  const html = N.buildEmailHtml('Herbal prescription', '#0f766e', `Hello${rx.pharmacy_name ? ` ${N.escapeHtml(rx.pharmacy_name)}` : ''},`,
    `${N.escapeHtml(practice)} has sent a herbal prescription for you to make up. It is attached as a PDF. Please reply to ${N.escapeHtml(ctx.practice.email || 'the practice')} with any questions.`, []);
  const out = await N.sendEmail(to, `Herbal prescription from ${practice}`, html, {
    attachments: [{ filename: `herbal-prescription-${String(rx.id).slice(0, 8)}.pdf`, content: buffer, contentType: 'application/pdf' }],
  });
  if (out && out.sent === false) throw err(503, out.reason === 'smtp_not_configured' ? 'Email is not set up on this server, so the prescription was not sent. Print it instead.' : `Not sent: ${out.reason}`);
  const { rows: [r] } = await db.query(
    `UPDATE herbal_prescriptions SET status = 'sent', sent_at = now(), sent_to = $2, pharmacy_email = COALESCE(pharmacy_email, $2), updated_at = now() WHERE id = $1 RETURNING *`,
    [rx.id, to]);
  return { ...r, herbs_with_totals: totals(r) };
}

module.exports = { PREPARATIONS, validate, create, get, list, update, cancel, pdf, send, renderPdf };
