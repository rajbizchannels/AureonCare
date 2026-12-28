// PDF copies of AureonCare's invoices and credit notes to practices, sent with the XRechnung XML.
// The PDF carries everything §14 Abs. 4 UStG asks for (names and addresses, tax number or VAT
// ID, date, number, service and period, net amount, rate and tax, and the reason when no VAT is
// charged), so it is also a complete invoice where e-invoicing does not apply.
const PDFDocument = require('pdfkit');

const TEAL = '#068573';
const ymd = (d) => (d instanceof Date ? d.toISOString().slice(0, 10) : String(d || '').slice(0, 10));
const money = (minor, cur) => {
  try { return new Intl.NumberFormat('de-DE', { style: 'currency', currency: String(cur || 'EUR').toUpperCase() }).format(Number(minor || 0) / 100); } catch { return (Number(minor || 0) / 100).toFixed(2); }
};
const de = (d) => { const [y, m, dd] = ymd(d).split('-'); return y ? `${dd}.${m}.${y}` : ''; };

function render(build) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 50, info: { Producer: 'AureonCare', Creator: 'AureonCare' } });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c)); doc.on('end', () => resolve(Buffer.concat(chunks))); doc.on('error', reject);
    try { build(doc); doc.end(); } catch (e) { reject(e); }
  });
}

function addressLines(p) {
  if (p.street || p.city) return [p.street, [p.postcode, p.city].filter(Boolean).join(' '), p.country].filter(Boolean);
  return String(p.address || p.addressText || '').split(/\n/).map((l) => l.trim()).filter(Boolean);
}

function head(doc, s, title, number) {
  const W = doc.page.width - 100;
  doc.fillColor(TEAL).font('Helvetica-Bold').fontSize(16).text(s.name || 'AureonCare', 50, 50, { width: W / 2 });
  doc.fillColor('#555').font('Helvetica').fontSize(8)
    .text(addressLines(s).join(' · '), 50, doc.y + 2, { width: W / 2 });
  doc.fillColor('#111').font('Helvetica-Bold').fontSize(16).text(title, 50 + W / 2, 50, { width: W / 2, align: 'right' });
  doc.font('Helvetica').fontSize(10).text(number, 50 + W / 2, doc.y + 2, { width: W / 2, align: 'right' });
  doc.moveDown(2);
}

function parties(doc, s, b, meta) {
  const W = doc.page.width - 100; const top = Math.max(doc.y, 115);
  doc.fillColor('#555').fontSize(8).text('Rechnungsempfänger / Bill to', 50, top);
  doc.fillColor('#111').font('Helvetica-Bold').fontSize(10).text(b.name || '', 50, doc.y + 2, { width: W / 2 });
  doc.font('Helvetica').fontSize(10).text(addressLines(b).join('\n'), { width: W / 2 });
  if (b.vatId) doc.fontSize(9).text(`USt-IdNr. / VAT ID: ${b.vatId}`, { width: W / 2 });
  const leftEnd = doc.y;
  let y = top;
  for (const [k, v] of meta.filter((m) => m[1])) {
    doc.fillColor('#555').fontSize(8).text(k, 50 + W / 2, y, { width: W / 4 });
    doc.fillColor('#111').fontSize(9).text(v, 50 + (3 * W) / 4, y, { width: W / 4, align: 'right' });
    y += 14;
  }
  doc.y = Math.max(leftEnd, y) + 16;
}

function linesTable(doc, rows, cur) {
  const W = doc.page.width - 100; const L = 50;
  const cols = [W * 0.47, W * 0.14, W * 0.19, W * 0.2];
  let y = doc.y;
  doc.rect(L, y, W, 18).fill('#F1F5F4');
  doc.fillColor('#333').font('Helvetica-Bold').fontSize(8);
  ['Leistung / Description', 'Menge / Qty', 'Einzelpreis / Unit', 'Betrag / Amount'].forEach((t, i) => {
    const x = L + cols.slice(0, i).reduce((a, c) => a + c, 0);
    doc.text(t, x + 4, y + 5, { width: cols[i] - 8, align: i ? 'right' : 'left' });
  });
  y += 22; doc.font('Helvetica').fontSize(9).fillColor('#111');
  for (const r of rows) {
    const h = Math.max(doc.heightOfString(r.description, { width: cols[0] - 8 }), 12);
    if (y + h > doc.page.height - 120) { doc.addPage(); y = 50; }
    const vals = [r.description, String(Number(r.quantity)), money(r.unitMinor, cur), money(r.amountMinor, cur)];
    vals.forEach((t, i) => {
      const x = L + cols.slice(0, i).reduce((a, c) => a + c, 0);
      doc.text(t, x + 4, y, { width: cols[i] - 8, align: i ? 'right' : 'left' });
    });
    y += h + 6;
    doc.moveTo(L, y - 3).lineTo(L + W, y - 3).strokeColor('#E5E7EB').lineWidth(0.5).stroke();
  }
  doc.y = y + 4;
}

function totals(doc, rows) {
  const W = doc.page.width - 100;
  for (const [k, v, bold] of rows) {
    const y = doc.y;
    doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(bold ? 10 : 9).fillColor('#111')
      .text(k, 50 + W * 0.45, y, { width: W * 0.35, align: 'right' })
      .text(v, 50 + W * 0.8, y, { width: W * 0.2, align: 'right' });
    doc.y = y + (bold ? 16 : 13);
  }
  doc.moveDown(1);
}

function footer(doc, s, extra) {
  doc.font('Helvetica').fontSize(8).fillColor('#555');
  for (const t of extra.filter(Boolean)) doc.text(t, 50, doc.y, { width: doc.page.width - 100 }).moveDown(0.4);
  const ids = [s.vatId && `USt-IdNr. ${s.vatId}`, s.taxNumber && `Steuernummer ${s.taxNumber}`, s.registration].filter(Boolean).join(' · ');
  const bank = [s.bankName, s.iban && `IBAN ${s.iban}`, s.bic && `BIC ${s.bic}`].filter(Boolean).join(' · ');
  const contact = [s.contactName, s.phone, s.email].filter(Boolean).join(' · ');
  doc.moveDown(0.6).fillColor('#777').fontSize(7.5);
  for (const t of [ids, bank, contact].filter(Boolean)) doc.text(t, { width: doc.page.width - 100, align: 'center' });
}

const CATEGORY_LABEL = { S: null, Z: 'Nullsatz / Zero rated', E: null, AE: null, O: null };

/** d: eInvoice.invoiceDoc(...) plus { paidMinor, creditedMinor, balanceMinor, status, footerText, xml } */
function invoicePdf(d) {
  return render((doc) => {
    const s = d.seller; const b = d.buyer; const cur = d.currency;
    head(doc, s, 'Rechnung / Invoice', d.number);
    parties(doc, s, b, [
      ['Rechnungsdatum / Date', de(d.issueDate)],
      ['Leistungszeitraum / Period', d.periodStart && d.periodEnd ? `${de(d.periodStart)} – ${de(d.periodEnd)}` : null],
      ['Leistungsdatum / Service date', d.periodStart ? null : de(d.issueDate)],
      ['Fällig / Due', de(d.dueDate)],
      ['Ihre Referenz / Your reference', b.buyerReference],
    ]);
    linesTable(doc, d.lines, cur);
    const net = d.lines.reduce((a, l) => a + Number(l.amountMinor), 0);
    const rows = [['Nettobetrag / Net', money(net, cur)],
      [`USt. / VAT ${Number(d.rate)}%${CATEGORY_LABEL[d.category] ? ` (${CATEGORY_LABEL[d.category]})` : ''}`, money(d.taxMinor, cur)],
      ['Gesamtbetrag / Total', money(net + Number(d.taxMinor), cur), true]];
    if (Number(d.paidMinor)) rows.push(['Bezahlt / Paid', `−${money(d.paidMinor, cur)}`]);
    if (Number(d.creditedMinor)) rows.push(['Gutgeschrieben / Credited', `−${money(d.creditedMinor, cur)}`]);
    if (d.balanceMinor != null && d.balanceMinor !== net + Number(d.taxMinor)) rows.push(['Offener Betrag / Amount due', money(d.balanceMinor, cur), true]);
    totals(doc, rows);
    footer(doc, s, [
      d.reason,
      d.note,
      d.howToPayText !== undefined ? d.howToPayText : s.iban ? `Bitte überweisen Sie ${money(d.balanceMinor != null ? d.balanceMinor : net + Number(d.taxMinor), cur)} bis ${de(d.dueDate)} unter Angabe von ${d.number}. / Please pay by ${ymd(d.dueDate)}, quoting ${d.number}.` : null,
      d.xml ? 'Diese Rechnung liegt auch als E-Rechnung (XRechnung, XML) bei; maßgeblich ist die XML-Datei. / This invoice is also attached as an e-invoice (XRechnung XML), which is the legal invoice.' : null,
      d.footerText,
    ]);
  });
}

function creditNotePdf(d) {
  return render((doc) => {
    const s = d.seller; const b = d.buyer; const cur = d.currency;
    head(doc, s, 'Gutschrift / Credit note', d.number);
    parties(doc, s, b, [
      ['Datum / Date', de(d.issueDate)],
      ['Zur Rechnung / Against invoice', d.invoiceRef && `${d.invoiceRef.number}${d.invoiceRef.issueDate ? ` (${de(d.invoiceRef.issueDate)})` : ''}`],
      ['Leistungszeitraum / Period', d.periodStart && d.periodEnd ? `${de(d.periodStart)} – ${de(d.periodEnd)}` : null],
      ['Ihre Referenz / Your reference', b.buyerReference],
    ]);
    linesTable(doc, d.lines, cur);
    const net = d.lines.reduce((a, l) => a + Number(l.amountMinor), 0);
    totals(doc, [['Nettobetrag / Net', money(net, cur)], [`USt. / VAT ${Number(d.rate)}%`, money(d.taxMinor, cur)],
      ['Gutschrift gesamt / Total credited', money(net + Number(d.taxMinor), cur), true]]);
    footer(doc, s, [d.reason,
      d.xml ? 'Diese Gutschrift liegt auch als E-Rechnung (XRechnung, XML) bei; maßgeblich ist die XML-Datei. / Also attached as an e-invoice (XRechnung XML).' : null,
      d.footerText]);
  });
}

module.exports = { invoicePdf, creditNotePdf, money, de };
