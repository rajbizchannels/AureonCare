// Superbill and patient statement — what self-pay and out-of-network patients need.
//
// Superbill: an itemised receipt for ONE invoice that a patient sends to their insurer for
// reimbursement: practice and rendering provider identifiers (NPI, tax ID, licence), the patient,
// date and place of service, diagnosis codes (ICD-10), procedure codes (CPT / CDT / HCPCS) with
// fees, and what has been paid.
// Patient statement: the patient's account over a period — balance brought forward, every charge,
// payment and refund, the balance now, and how much of it is overdue (30 / 60 / 90+ days).

const PDFDocument = require('pdfkit');
const { formatAddress } = require('./sickNotes');
const { practiceCurrency } = require('./planCatalog');

const TEAL = '#068573';
const OPEN = "('draft', 'cancelled', 'canceled', 'void')";
const iso = (v) => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v || '').slice(0, 10));
const money = (n, cur) => {
  try { return new Intl.NumberFormat('en', { style: 'currency', currency: String(cur || 'EUR').toUpperCase() }).format(Number(n || 0)); } catch { return Number(n || 0).toFixed(2); }
};
const err = (status, message) => Object.assign(new Error(message), { statusCode: status });

async function practiceOf(pool, practiceId) {
  const { rows: [p] } = await pool.query('SELECT id, name, address, phone, email, website, tax_id, npi, country FROM public.practices WHERE id::text = $1::text', [practiceId]);
  return p || {};
}

/** Everything a superbill shows, for one invoice. */
async function superbillData(pool, db, practiceId, invoiceId) {
  const { rows: [inv] } = await db.query('SELECT * FROM billing_invoices WHERE id::text = $1::text', [invoiceId]);
  if (!inv) throw err(404, 'Invoice not found');
  if (['draft', 'cancelled', 'canceled', 'void'].includes(inv.status)) throw err(409, `A superbill is made from a sent invoice; this one is ${inv.status}.`);
  const [{ rows: items }, { rows: [patient] }, { rows: [provider] }] = await Promise.all([
    db.query('SELECT * FROM billing_invoice_items WHERE invoice_id = $1 ORDER BY sort_order, id', [inv.id]),
    db.query('SELECT id, mrn, first_name, last_name, date_of_birth, gender, phone, email, address, city, state, zip, country, insurance, insurance_id, insurance_info FROM patients WHERE id = $1', [inv.patient_id]),
    inv.provider_id ? db.query('SELECT id, first_name, last_name, npi, license_number, specialty FROM users WHERE id = $1', [inv.provider_id]) : { rows: [] },
  ]);
  // Diagnoses: those linked to the invoice, then any ICD-10 code written on a line.
  const dx = [];
  if (Array.isArray(inv.diagnosis_ids) && inv.diagnosis_ids.length) {
    const { rows } = await db.query('SELECT diagnosis_code AS code, diagnosis_name AS name FROM diagnosis WHERE id = ANY($1::uuid[])', [inv.diagnosis_ids]).catch(() => ({ rows: [] }));
    dx.push(...rows.filter((r) => r.code));
  }
  for (const it of items) if (it.icd_code && !dx.some((d) => d.code === it.icd_code)) dx.push({ code: it.icd_code, name: null });
  const { rows: pays } = await db.query(
    `SELECT payment_date, amount, payment_method, status, COALESCE(refunded_amount, 0) AS refunded FROM billing_payments
      WHERE invoice_id = $1 AND status IN ('completed', 'partially_refunded', 'refunded') ORDER BY payment_date`, [inv.id]);
  const paid = pays.reduce((n, p) => n + Number(p.amount) - Number(p.refunded || 0), 0);
  return {
    practice: await practiceOf(pool, practiceId), currency: (await practiceCurrency(pool, practiceId)) || 'eur',
    invoice: inv, items, patient: patient || {}, provider: provider || null, diagnoses: dx.slice(0, 12),
    payments: pays, paid: Math.round(paid * 100) / 100,
    placeOfService: '11', // office; telehealth (02) when the line says so
    part2Notice: await require('./part2').noticeFor(db, inv.patient_id),
  };
}

/** Everything a statement shows, for one patient over [from, to]. */
async function statementData(pool, db, practiceId, patientId, { from, to } = {}) {
  const end = to || new Date().toISOString().slice(0, 10);
  const start = from || `${end.slice(0, 4)}-01-01`;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || !/^\d{4}-\d{2}-\d{2}$/.test(end) || start > end) throw err(400, 'from and to are dates (YYYY-MM-DD), from before to.');
  const { rows: [patient] } = await db.query('SELECT id, mrn, first_name, last_name, date_of_birth, address, city, state, zip, country, email FROM patients WHERE id::text = $1::text', [patientId]);
  if (!patient) throw err(404, 'Patient not found');
  const [{ rows: invoices }, { rows: pays }] = await Promise.all([
    db.query(`SELECT id, invoice_number, issue_date, due_date, total_amount, balance_due, status FROM billing_invoices
               WHERE patient_id = $1 AND status NOT IN ${OPEN} AND issue_date <= $2 ORDER BY issue_date, invoice_number`, [patient.id, end]),
    db.query(`SELECT p.id, p.payment_number, p.payment_date, p.amount, COALESCE(p.refunded_amount, 0) AS refunded, p.payment_method, p.status, i.invoice_number
                FROM billing_payments p LEFT JOIN billing_invoices i ON i.id = p.invoice_id
               WHERE p.patient_id = $1 AND p.status IN ('completed', 'partially_refunded', 'refunded') AND p.payment_date::date <= $2
               ORDER BY p.payment_date`, [patient.id, end]),
  ]);
  const before = (d) => iso(d) < start;
  let opening = 0;
  const lines = [];
  for (const i of invoices) {
    if (before(i.issue_date)) opening += Number(i.total_amount);
    else lines.push({ date: iso(i.issue_date), kind: 'charge', reference: i.invoice_number, description: `Invoice ${i.invoice_number}`, amount: Number(i.total_amount) });
  }
  for (const p of pays) {
    const net = Number(p.amount);
    if (before(p.payment_date)) { opening -= net - Number(p.refunded); continue; }
    lines.push({ date: iso(p.payment_date), kind: 'payment', reference: p.payment_number, description: `Payment${p.invoice_number ? ` — ${p.invoice_number}` : ''} (${p.payment_method === 'check' ? 'cheque' : String(p.payment_method || '').replace(/_/g, ' ')})`, amount: -net });
    if (Number(p.refunded) > 0) lines.push({ date: iso(p.payment_date), kind: 'refund', reference: p.payment_number, description: `Refund — ${p.payment_number}`, amount: Number(p.refunded) });
  }
  lines.sort((a, b) => a.date.localeCompare(b.date) || (a.kind === 'charge' ? -1 : 1));
  let running = Math.round(opening * 100) / 100;
  for (const l of lines) { running = Math.round((running + l.amount) * 100) / 100; l.balance = running; }
  // Ageing of what is still owed, by due date (or issue date) as of the statement date.
  const ageing = { current: 0, days30: 0, days60: 0, days90: 0 };
  for (const i of invoices) {
    const owed = Number(i.balance_due || 0);
    if (owed <= 0) continue;
    const ref = new Date(`${iso(i.due_date || i.issue_date)}T00:00:00Z`);
    const days = Math.floor((new Date(`${end}T00:00:00Z`) - ref) / 86400000);
    ageing[days <= 30 ? 'current' : days <= 60 ? 'days30' : days <= 90 ? 'days60' : 'days90'] += owed;
  }
  for (const k of Object.keys(ageing)) ageing[k] = Math.round(ageing[k] * 100) / 100;
  const part2Notice = await require('./part2').noticeFor(db, patient.id);
  return {
    part2Notice,
    practice: await practiceOf(pool, practiceId), currency: (await practiceCurrency(pool, practiceId)) || 'eur',
    patient, from: start, to: end, openingBalance: Math.round(opening * 100) / 100, lines,
    closingBalance: running, amountDue: Math.round(Object.values(ageing).reduce((a, b) => a + b, 0) * 100) / 100, ageing,
    statementDate: new Date().toISOString().slice(0, 10),
  };
}

// ── PDF rendering ───────────────────────────────────────────────────────────────
function newDoc(title, author) {
  const doc = new PDFDocument({ size: 'A4', margin: 48, info: { Title: title, Author: author || 'AureonCare', Creator: 'AureonCare' } });
  const chunks = [];
  const done = new Promise((resolve, reject) => { doc.on('data', (c) => chunks.push(c)); doc.on('end', () => resolve(Buffer.concat(chunks))); doc.on('error', reject); });
  return { doc, done };
}
/** 42 CFR 2.32 redisclosure notice, for a patient whose records are Part 2 protected. */
function part2Footer(doc, d) {
  if (!d.part2Notice) return;
  const left = 48; const W = doc.page.width - 96;
  if (doc.y > doc.page.height - 110) doc.addPage();
  doc.moveDown(1);
  doc.font('Helvetica-Bold').fontSize(8.5).fillColor('#111').text(d.part2Notice, left, doc.y, { width: W });
}
function letterhead(doc, practice, title, subtitle) {
  const left = 48; const W = doc.page.width - 96;
  doc.font('Helvetica-Bold').fontSize(15).fillColor('#111').text(practice.name || 'Practice', left, 48, { width: W * 0.6 });
  const meta = [formatAddress(practice.address), practice.phone, practice.email,
    practice.tax_id ? `Tax ID: ${practice.tax_id}` : null, practice.npi ? `NPI: ${practice.npi}` : null].filter(Boolean).join('\n');
  doc.font('Helvetica').fontSize(8.5).fillColor('#333').text(meta, left + W * 0.55, 50, { width: W * 0.45, align: 'right' });
  const y = Math.max(doc.y, 96) + 6;
  doc.moveTo(left, y).lineTo(left + W, y).lineWidth(2).strokeColor(TEAL).stroke();
  doc.y = y + 12;
  doc.font('Helvetica-Bold').fontSize(14).fillColor('#111').text(title, left);
  if (subtitle) doc.font('Helvetica').fontSize(9).fillColor('#555').text(subtitle, left);
  doc.moveDown(0.6);
  return { left, W };
}
function kv(doc, left, W, pairs) {
  const colW = W / 2;
  let maxY = doc.y;
  const startY = doc.y;
  pairs.forEach(([k, v], idx) => {
    const col = idx % 2; const row = Math.floor(idx / 2);
    const x = left + col * colW; const y = startY + row * 26;
    doc.font('Helvetica').fontSize(7.5).fillColor('#666').text(k.toUpperCase(), x, y, { width: colW - 8 });
    doc.font('Helvetica').fontSize(9.5).fillColor('#111').text(v || '—', x, y + 9, { width: colW - 8 });
    maxY = Math.max(maxY, doc.y);
  });
  doc.y = maxY + 8;
}
function table(doc, left, W, cols, rows) {
  const header = () => {
    const y = doc.y;
    doc.rect(left, y - 2, W, 16).fill('#eef6f5');
    let x = left;
    for (const c of cols) { doc.font('Helvetica-Bold').fontSize(8).fillColor('#111').text(c.label, x + 3, y + 2, { width: c.w * W - 6, align: c.align || 'left' }); x += c.w * W; }
    doc.y = y + 18;
  };
  header();
  for (const r of rows) {
    if (doc.y > doc.page.height - 110) { doc.addPage(); header(); }
    const y = doc.y; let x = left; let h = 12;
    for (const c of cols) {
      doc.font(r.bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(8.5).fillColor('#111').text(String(r[c.key] == null ? '' : r[c.key]), x + 3, y, { width: c.w * W - 6, align: c.align || 'left' });
      h = Math.max(h, doc.y - y); x += c.w * W;
    }
    doc.y = y + h + 4;
    doc.moveTo(left, doc.y - 2).lineTo(left + W, doc.y - 2).lineWidth(0.3).strokeColor('#ddd').stroke();
  }
  doc.moveDown(0.4);
}
const fullName = (p) => [p && p.first_name, p && p.last_name].filter(Boolean).join(' ');
const patientAddress = (p) => formatAddress(p.address) || [p.city, p.state, p.zip, p.country].filter(Boolean).join(', ');

async function renderSuperbill(d) {
  const { doc, done } = newDoc(`Superbill ${d.invoice.invoice_number}`, d.practice.name);
  const { left, W } = letterhead(doc, d.practice, 'Superbill', `For submission to your insurer for reimbursement · Invoice ${d.invoice.invoice_number}`);
  const pr = d.provider;
  kv(doc, left, W, [
    ['Patient', fullName(d.patient)], ['Date of birth', iso(d.patient.date_of_birth)],
    ['Patient address', patientAddress(d.patient)], ['Patient account (MRN)', d.patient.mrn],
    ['Insurance', d.patient.insurance || (d.patient.insurance_info && d.patient.insurance_info.provider) || ''], ['Member ID', d.patient.insurance_id || (d.patient.insurance_info && d.patient.insurance_info.memberId) || ''],
    ['Rendering provider', pr ? `${fullName(pr)}${pr.specialty ? `, ${pr.specialty}` : ''}` : ''], ['Provider NPI / licence', pr ? [pr.npi && `NPI ${pr.npi}`, pr.license_number && `Lic. ${pr.license_number}`].filter(Boolean).join(' · ') : ''],
    ['Date of service', iso(d.invoice.issue_date)], ['Place of service', d.placeOfService === '02' ? '02 — Telehealth' : '11 — Office'],
  ]);
  doc.font('Helvetica-Bold').fontSize(10).fillColor('#111').text('Diagnoses (ICD-10)', left); doc.moveDown(0.2);
  if (d.diagnoses.length) {
    d.diagnoses.forEach((x, i) => doc.font('Helvetica').fontSize(9).text(`${String.fromCharCode(65 + i)}. ${x.code}${x.name ? ` — ${x.name}` : ''}`, left));
  } else doc.font('Helvetica-Oblique').fontSize(9).fillColor('#a00').text('No diagnosis code on this invoice — most insurers need one. Add it to the invoice and print again.', left);
  doc.moveDown(0.6);
  table(doc, left, W, [
    { key: 'date', label: 'Date', w: 0.12 }, { key: 'code', label: 'Code', w: 0.12 }, { key: 'description', label: 'Service', w: 0.44 },
    { key: 'dx', label: 'Dx', w: 0.07 }, { key: 'units', label: 'Units', w: 0.08, align: 'right' }, { key: 'fee', label: 'Fee', w: 0.17, align: 'right' },
  ], d.items.map((it) => ({
    date: iso(d.invoice.issue_date), code: it.cpt_code || '', description: it.description || '',
    dx: it.icd_code ? String.fromCharCode(65 + Math.max(0, d.diagnoses.findIndex((x) => x.code === it.icd_code))) : (d.diagnoses.length ? 'A' : ''),
    units: Number(it.quantity || 1), fee: money(it.total, d.currency),
  })));
  const inv = d.invoice;
  const totals = [['Total charges', money(inv.total_amount, d.currency)], ['Amount paid', money(d.paid, d.currency)], ['Balance due', money(inv.balance_due, d.currency)]];
  for (const [k, v] of totals) {
    const y = doc.y;
    doc.font(k === 'Balance due' ? 'Helvetica-Bold' : 'Helvetica').fontSize(10).fillColor('#111').text(k, left + W * 0.55, y, { width: W * 0.25 });
    doc.text(v, left + W * 0.8, y, { width: W * 0.2, align: 'right' });
    doc.moveDown(0.2);
  }
  doc.moveDown(1.2);
  doc.font('Helvetica').fontSize(8.5).fillColor('#444').text(
    'I certify that the services listed above were provided to the patient named. The patient has paid the amount shown and may submit '
    + 'this superbill to their insurer for reimbursement; the practice has not billed the insurer for these services.', left, doc.y, { width: W });
  doc.moveDown(2);
  doc.moveTo(left, doc.y).lineTo(left + 220, doc.y).lineWidth(0.6).strokeColor('#333').stroke();
  doc.font('Helvetica').fontSize(8).fillColor('#555').text(`Provider signature${pr ? ` — ${fullName(pr)}` : ''}            Date`, left, doc.y + 3);
  part2Footer(doc, d);
  doc.end();
  return done;
}

async function renderStatement(d) {
  const { doc, done } = newDoc(`Statement ${fullName(d.patient)} ${d.to}`, d.practice.name);
  const { left, W } = letterhead(doc, d.practice, 'Patient statement', `Statement date ${d.statementDate} · Period ${d.from} to ${d.to}`);
  kv(doc, left, W, [
    ['Patient', fullName(d.patient)], ['Account (MRN)', d.patient.mrn],
    ['Address', patientAddress(d.patient)], ['Amount due', money(d.amountDue, d.currency)],
  ]);
  table(doc, left, W, [
    { key: 'date', label: 'Date', w: 0.14 }, { key: 'description', label: 'Description', w: 0.46 },
    { key: 'charge', label: 'Charges', w: 0.13, align: 'right' }, { key: 'credit', label: 'Payments', w: 0.13, align: 'right' }, { key: 'balance', label: 'Balance', w: 0.14, align: 'right' },
  ], [
    { date: d.from, description: 'Balance brought forward', charge: '', credit: '', balance: money(d.openingBalance, d.currency), bold: true },
    ...d.lines.map((l) => ({ date: l.date, description: l.description, charge: l.amount > 0 ? money(l.amount, d.currency) : '', credit: l.amount < 0 ? money(-l.amount, d.currency) : '', balance: money(l.balance, d.currency) })),
    { date: d.to, description: 'Balance at end of period', charge: '', credit: '', balance: money(d.closingBalance, d.currency), bold: true },
  ]);
  doc.font('Helvetica-Bold').fontSize(10).fillColor('#111').text('What is owed, by age', left); doc.moveDown(0.3);
  table(doc, left, W, [
    { key: 'a', label: 'Current (0–30 days)', w: 0.2, align: 'right' }, { key: 'b', label: '31–60 days', w: 0.2, align: 'right' },
    { key: 'c', label: '61–90 days', w: 0.2, align: 'right' }, { key: 'd', label: 'Over 90 days', w: 0.2, align: 'right' }, { key: 'e', label: 'Amount due', w: 0.2, align: 'right' },
  ], [{ a: money(d.ageing.current, d.currency), b: money(d.ageing.days30, d.currency), c: money(d.ageing.days60, d.currency), d: money(d.ageing.days90, d.currency), e: money(d.amountDue, d.currency), bold: true }]);
  doc.font('Helvetica').fontSize(8.5).fillColor('#444').text(
    `Please pay the amount due${d.practice.phone ? ` or call us on ${d.practice.phone}` : ''}. You can see your bills and pay online in your patient portal. `
    + 'For reimbursement from your insurer, ask us for a superbill for each visit.', left, doc.y + 6, { width: W });
  part2Footer(doc, d);
  doc.end();
  return done;
}

/**
 * A plain invoice for the patient: who is billed, each line with quantity and price, the totals,
 * what has been paid and how to pay the rest. Unlike the superbill it carries no codes or
 * provider identifiers for an insurer. Uses the same data as the superbill.
 */
async function renderInvoice(d) {
  const inv = d.invoice;
  const { doc, done } = newDoc(`Invoice ${inv.invoice_number}`, d.practice.name);
  const { left, W } = letterhead(doc, d.practice, 'Invoice', `Invoice ${inv.invoice_number}`);
  const status = String(inv.status || '').replace(/_/g, ' ');
  kv(doc, left, W, [
    ['Bill to', fullName(d.patient)], ['Invoice number', inv.invoice_number],
    ['Address', patientAddress(d.patient)], ['Issue date', iso(inv.issue_date || inv.created_at)],
    ['Account (MRN)', d.patient.mrn], ['Due date', inv.due_date ? iso(inv.due_date) : 'On receipt'],
    ['Provider', d.provider ? fullName(d.provider) : ''], ['Status', status ? status.charAt(0).toUpperCase() + status.slice(1) : ''],
  ]);
  const rows = d.items.length ? d.items.map((it) => ({
    description: it.description || 'Service', qty: Number(it.quantity || 1),
    unit: money(it.unit_price != null ? it.unit_price : Number(it.total || 0) / Number(it.quantity || 1), d.currency),
    amount: money(it.total != null ? it.total : Number(it.unit_price || 0) * Number(it.quantity || 1), d.currency),
  })) : [{ description: inv.notes || 'Services', qty: 1, unit: money(inv.subtotal != null ? inv.subtotal : inv.total_amount, d.currency), amount: money(inv.subtotal != null ? inv.subtotal : inv.total_amount, d.currency) }];
  table(doc, left, W, [
    { key: 'description', label: 'Description', w: 0.52 }, { key: 'qty', label: 'Qty', w: 0.1, align: 'right' },
    { key: 'unit', label: 'Unit price', w: 0.19, align: 'right' }, { key: 'amount', label: 'Amount', w: 0.19, align: 'right' },
  ], rows);
  const lines = [['Subtotal', money(inv.subtotal != null ? inv.subtotal : inv.total_amount, d.currency)]];
  if (Number(inv.discount_amount) > 0) lines.push(['Discount', `-${money(inv.discount_amount, d.currency)}`]);
  if (Number(inv.tax_amount) > 0) lines.push(['Tax', money(inv.tax_amount, d.currency)]);
  lines.push(['Total', money(inv.total_amount, d.currency)], ['Paid', money(d.paid, d.currency)], ['Balance due', money(inv.balance_due, d.currency)]);
  for (const [k, v] of lines) {
    const y = doc.y; const strong = k === 'Balance due' || k === 'Total';
    doc.font(strong ? 'Helvetica-Bold' : 'Helvetica').fontSize(10).fillColor('#111').text(k, left + W * 0.55, y, { width: W * 0.25 });
    doc.text(v, left + W * 0.8, y, { width: W * 0.2, align: 'right' });
    doc.moveDown(0.2);
  }
  if (d.payments.length) {
    doc.moveDown(0.8);
    doc.font('Helvetica-Bold').fontSize(10).fillColor('#111').text('Payments received', left); doc.moveDown(0.3);
    const METHOD = { credit_card: 'Card', cash: 'Cash', cheque: 'Cheque', check: 'Cheque', bank_transfer: 'Bank transfer' };
    table(doc, left, W, [
      { key: 'date', label: 'Date', w: 0.25 }, { key: 'method', label: 'Method', w: 0.45 }, { key: 'amount', label: 'Amount', w: 0.3, align: 'right' },
    ], d.payments.map((p) => ({ date: iso(p.payment_date), method: METHOD[p.payment_method] || String(p.payment_method || '').replace(/_/g, ' '),
      amount: money(Number(p.amount) - Number(p.refunded || 0), d.currency) })));
  }
  doc.moveDown(1);
  const owed = Number(inv.balance_due) > 0.004;
  doc.font('Helvetica').fontSize(8.5).fillColor('#444').text(
    (owed ? `Please pay ${money(inv.balance_due, d.currency)}${inv.due_date ? ` by ${iso(inv.due_date)}` : ''}. You can pay online in your patient portal or the AureonCare app`
      + `${d.practice.phone ? `, or call us on ${d.practice.phone}` : ''}. ` : 'Thank you: this invoice is paid in full. ')
    + (inv.terms ? `\n${inv.terms}` : ''), left, doc.y, { width: W });
  part2Footer(doc, d);
  doc.end();
  return done;
}

module.exports = { superbillData, statementData, renderSuperbill, renderStatement, renderInvoice, invoiceData: superbillData };
