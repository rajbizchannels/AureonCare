// German e-invoicing for AureonCare's own invoices to practices: XRechnung 3.0 (the German
// CIUS of EN 16931) in UBL 2.1 syntax, for invoices (380) and credit notes (381).
//
// Since 1 January 2025 every German business must be able to receive e-invoices, and B2B
// invoices between German businesses must be issued as e-invoices from 2027 (turnover over
// €800,000) and from 2028 (everyone) (§14 UStG, Wachstumschancengesetz). An e-invoice is the
// structured XML; a PDF is only a readable copy, and where both exist the XML is the invoice.
//
// Practices billing their patients are not covered: B2C invoices are excluded, and most medical
// care is exempt from VAT (§4 Nr. 14 UStG).
//
// Tax categories (UNCL 5305) used here:
//   S   standard rate (VAT charged)
//   Z   zero rated
//   E   exempt, including the small-business rule (§19 UStG); needs a reason
//   AE  reverse charge: B2B services to a business in another EU country (§13b UStG); both VAT
//       IDs required
//   O   not subject to German VAT: services to a business outside the EU; no VAT IDs allowed
// The category is chosen once, at issue, and kept with the document.

const EU = new Set(['AT', 'BE', 'BG', 'CY', 'CZ', 'DE', 'DK', 'EE', 'ES', 'FI', 'FR', 'GR', 'HR', 'HU', 'IE', 'IT',
  'LT', 'LU', 'LV', 'MT', 'NL', 'PL', 'PT', 'RO', 'SE', 'SI', 'SK']);

const CUSTOMIZATION = 'urn:cen.eu:en16931:2017#compliant#urn:xeinkauf.de:kosit:xrechnung_3.0';
const PROFILE = 'urn:fdc:peppol.eu:2017:poacc:billing:01:1.0';

const REASONS = {
  smallBusiness: 'Kein Ausweis von Umsatzsteuer, da Kleinunternehmer gemäß § 19 UStG. / No VAT charged: small business (§ 19 UStG).',
  AE: 'Steuerschuldnerschaft des Leistungsempfängers (Reverse Charge, § 13b UStG, Art. 196 MwStSystRL). / Reverse charge: VAT is due from the recipient.',
  O: 'Nicht im Inland steuerbare Leistung (Leistungsort außerhalb Deutschlands, § 3a Abs. 2 UStG). / Not subject to German VAT: place of supply outside Germany.',
  E: 'Steuerfreie Leistung. / VAT exempt.',
};

const ymd = (d) => (d instanceof Date ? d.toISOString().slice(0, 10) : String(d || '').slice(0, 10));
const amt = (minor) => (Number(minor || 0) / 100).toFixed(2);
const qty = (q) => { const n = Number(q); return Number.isInteger(n) ? String(n) : String(Number(n.toFixed(3))); };
const pct = (r) => { const n = Number(r || 0); return Number.isInteger(n) ? String(n) : String(Number(n.toFixed(3))); };
const x = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]))
  // XML 1.0 forbids most control characters.
  .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
const up = (s) => String(s || '').trim().toUpperCase();
const clean = (s) => String(s || '').replace(/\s+/g, '').toUpperCase();

/** The seller as it is now, from the ledger settings; kept on each document at issue. */
function sellerFrom(s) {
  return {
    name: s.company_name, street: s.company_street || null, postcode: s.company_postcode || null, city: s.company_city || null,
    country: up(s.company_country) || 'DE', vatId: clean(s.company_vat_id) || null, taxNumber: s.company_tax_id || null,
    registration: s.company_registration || null, contactName: s.company_contact_name || null, phone: s.company_phone || null,
    email: s.company_email || null, iban: clean(s.iban) || null, bic: clean(s.bic) || null, bankName: s.bank_name || null,
    smallBusiness: Boolean(s.small_business), addressText: s.company_address || null,
  };
}

/** The buyer from a practice's billing profile; kept on each document at issue. */
function buyerFrom(prof) {
  return {
    name: prof.billing_name || prof.name, email: prof.einvoice_email || prof.billing_email || prof.admin_email || null,
    address: prof.billing_address || null, street: prof.street || null, postcode: prof.postcode || null, city: prof.city || null,
    country: up(prof.country) || null, vatId: clean(prof.vat_id) || null, taxId: prof.tax_id || null, taxNote: prof.tax_note || null,
    buyerReference: prof.buyer_reference || null, taxCategory: prof.tax_category || null,
  };
}

/** → { category, reason } for a document with this tax rate. */
function taxCategory({ seller, buyer, rate }) {
  const r = Number(rate || 0);
  if (buyer && buyer.taxCategory) {
    const c = buyer.taxCategory;
    return { category: c, reason: c === 'S' || c === 'Z' ? null : (c === 'E' ? (buyer.taxNote || REASONS.E) : REASONS[c] || buyer.taxNote || null) };
  }
  if (seller && seller.smallBusiness) return { category: 'E', reason: REASONS.smallBusiness };
  if (r > 0) return { category: 'S', reason: null };
  const home = (seller && seller.country) || 'DE';
  const there = buyer && buyer.country;
  if (there && there !== home && EU.has(there) && buyer.vatId) return { category: 'AE', reason: REASONS.AE };
  if (there && !EU.has(there)) return { category: 'O', reason: REASONS.O };
  return { category: 'E', reason: (buyer && buyer.taxNote) || REASONS.E };
}

function ibanOk(iban) {
  const s = clean(iban);
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(s)) return false;
  const moved = (s.slice(4) + s.slice(0, 4)).replace(/[A-Z]/g, (c) => String(c.charCodeAt(0) - 55));
  let rem = 0;
  for (const d of moved) rem = (rem * 10 + Number(d)) % 97;
  return rem === 1;
}

/**
 * What is missing for a valid XRechnung, in plain words; empty when complete.
 * doc: { seller, buyer, category, rate }
 */
function problems({ seller: s, buyer: b, category, rate }) {
  const out = [];
  if (!s) return ['Company details'];
  if (!s.name) out.push('Company name');
  if (!s.street) out.push('Company street');
  if (!s.postcode) out.push('Company postcode');
  if (!s.city) out.push('Company city');
  if (!s.country) out.push('Company country');
  if (!s.contactName) out.push('Contact name');
  if (!s.phone) out.push('Contact phone');
  if (!s.email) out.push('Company email');
  if (!s.iban) out.push('IBAN');
  else if (!ibanOk(s.iban)) out.push('IBAN (not a valid IBAN)');
  if (category !== 'O' && !s.vatId && !s.taxNumber) out.push('VAT ID or tax number (Steuernummer)');
  // Without VAT IDs (category O), the seller is identified by its commercial register entry or, for a
  // business not in the register (a sole trader), by its tax number (BR-CO-26).
  if (category === 'O' && !s.registration && !s.taxNumber) out.push('Tax number (Steuernummer) or commercial register number, needed for practices outside the EU');
  if (category === 'AE' && !s.vatId) out.push('Company VAT ID (needed for reverse charge)');
  if (!b) return out.concat(['Practice billing details']);
  if (!b.name) out.push("Practice's billing name");
  if (!b.city) out.push("Practice's city");
  if (!b.postcode) out.push("Practice's postcode");
  if (!b.country) out.push("Practice's country");
  if (!b.email) out.push("Practice's billing email");
  if (category === 'AE' && !b.vatId) out.push("Practice's VAT ID (needed for reverse charge)");
  if (category === 'S' && !(Number(rate) > 0)) out.push('A tax rate above 0 for standard-rated VAT');
  if (category !== 'S' && Number(rate) > 0) out.push(`A tax rate of 0 (category ${category} charges no VAT)`);
  return out;
}

function party(p, { seller }) {
  const addr = `<cac:PostalAddress>${p.street ? `<cbc:StreetName>${x(p.street)}</cbc:StreetName>` : ''}<cbc:CityName>${x(p.city)}</cbc:CityName><cbc:PostalZone>${x(p.postcode)}</cbc:PostalZone><cac:Country><cbc:IdentificationCode>${x(p.country)}</cbc:IdentificationCode></cac:Country></cac:PostalAddress>`;
  return { addr };
}

/** UBL XML for an invoice or credit note. Throws (statusCode 422) when data is missing. */
function buildXml(kind, d) {
  const { seller: s, buyer: b, category, reason } = d;
  const missing = problems(d);
  if (missing.length) throw Object.assign(new Error(`The e-invoice is missing: ${missing.join(', ')}.`), { statusCode: 422, missing });
  const isCredit = kind === 'credit_note';
  const root = isCredit ? 'CreditNote' : 'Invoice';
  const c = up(d.currency);
  const noVatIds = category === 'O';
  const ref = b.buyerReference || d.number;
  const sp = party(s, { seller: true }); const bp = party(b, {});
  // Category O: no rate on lines (BR-O-05), rate 0 in the VAT breakdown (BR-DE-14).
  const taxCat = (tag) => `<cac:${tag}><cbc:ID>${category}</cbc:ID>${category === 'O' && tag !== 'TaxCategory' ? '' : `<cbc:Percent>${pct(d.rate)}</cbc:Percent>`}${tag === 'TaxCategory' && reason ? `<cbc:TaxExemptionReason>${x(reason)}</cbc:TaxExemptionReason>` : ''}<cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme></cac:${tag}>`;
  const lineTag = isCredit ? 'CreditNoteLine' : 'InvoiceLine';
  const qtyTag = isCredit ? 'CreditedQuantity' : 'InvoicedQuantity';
  const lines = d.lines.map((l, i) => `<cac:${lineTag}><cbc:ID>${i + 1}</cbc:ID><cbc:${qtyTag} unitCode="C62">${qty(l.quantity)}</cbc:${qtyTag}><cbc:LineExtensionAmount currencyID="${c}">${amt(l.amountMinor)}</cbc:LineExtensionAmount><cac:Item><cbc:Name>${x(String(l.description).slice(0, 200))}</cbc:Name>${taxCat('ClassifiedTaxCategory')}</cac:Item><cac:Price><cbc:PriceAmount currencyID="${c}">${amt(l.unitMinor)}</cbc:PriceAmount></cac:Price></cac:${lineTag}>`).join('');
  const lineSum = d.lines.reduce((a, l) => a + Number(l.amountMinor), 0);
  const prepaid = Number(d.prepaidMinor || 0);
  const notes = [d.note].filter(Boolean);
  return `<?xml version="1.0" encoding="UTF-8"?>
<ubl:${root} xmlns:ubl="urn:oasis:names:specification:ubl:schema:xsd:${root}-2" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">
<cbc:CustomizationID>${CUSTOMIZATION}</cbc:CustomizationID>
<cbc:ProfileID>${PROFILE}</cbc:ProfileID>
<cbc:ID>${x(d.number)}</cbc:ID>
<cbc:IssueDate>${ymd(d.issueDate)}</cbc:IssueDate>
${!isCredit && d.dueDate ? `<cbc:DueDate>${ymd(d.dueDate)}</cbc:DueDate>` : ''}
<cbc:${isCredit ? 'CreditNoteTypeCode' : 'InvoiceTypeCode'}>${isCredit ? '381' : '380'}</cbc:${isCredit ? 'CreditNoteTypeCode' : 'InvoiceTypeCode'}>
${notes.map((n) => `<cbc:Note>${x(n)}</cbc:Note>`).join('')}
<cbc:DocumentCurrencyCode>${c}</cbc:DocumentCurrencyCode>
<cbc:BuyerReference>${x(ref)}</cbc:BuyerReference>
${d.periodStart && d.periodEnd ? `<cac:InvoicePeriod><cbc:StartDate>${ymd(d.periodStart)}</cbc:StartDate><cbc:EndDate>${ymd(d.periodEnd)}</cbc:EndDate></cac:InvoicePeriod>` : ''}
${d.invoiceRef ? `<cac:BillingReference><cac:InvoiceDocumentReference><cbc:ID>${x(d.invoiceRef.number)}</cbc:ID>${d.invoiceRef.issueDate ? `<cbc:IssueDate>${ymd(d.invoiceRef.issueDate)}</cbc:IssueDate>` : ''}</cac:InvoiceDocumentReference></cac:BillingReference>` : ''}
<cac:AccountingSupplierParty><cac:Party>
<cbc:EndpointID schemeID="EM">${x(s.email)}</cbc:EndpointID>
${noVatIds && !s.registration && s.taxNumber ? `<cac:PartyIdentification><cbc:ID>${x(s.taxNumber)}</cbc:ID></cac:PartyIdentification>` : ''}
<cac:PartyName><cbc:Name>${x(s.name)}</cbc:Name></cac:PartyName>
${sp.addr}
${!noVatIds && s.vatId ? `<cac:PartyTaxScheme><cbc:CompanyID>${x(s.vatId)}</cbc:CompanyID><cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme></cac:PartyTaxScheme>` : ''}
${s.taxNumber ? `<cac:PartyTaxScheme><cbc:CompanyID>${x(s.taxNumber)}</cbc:CompanyID><cac:TaxScheme><cbc:ID>FC</cbc:ID></cac:TaxScheme></cac:PartyTaxScheme>` : ''}
<cac:PartyLegalEntity><cbc:RegistrationName>${x(s.name)}</cbc:RegistrationName>${s.registration ? `<cbc:CompanyID>${x(s.registration)}</cbc:CompanyID>` : ''}</cac:PartyLegalEntity>
<cac:Contact><cbc:Name>${x(s.contactName)}</cbc:Name><cbc:Telephone>${x(s.phone)}</cbc:Telephone><cbc:ElectronicMail>${x(s.email)}</cbc:ElectronicMail></cac:Contact>
</cac:Party></cac:AccountingSupplierParty>
<cac:AccountingCustomerParty><cac:Party>
<cbc:EndpointID schemeID="EM">${x(b.email)}</cbc:EndpointID>
<cac:PartyName><cbc:Name>${x(b.name)}</cbc:Name></cac:PartyName>
${bp.addr}
${!noVatIds && b.vatId ? `<cac:PartyTaxScheme><cbc:CompanyID>${x(b.vatId)}</cbc:CompanyID><cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme></cac:PartyTaxScheme>` : ''}
<cac:PartyLegalEntity><cbc:RegistrationName>${x(b.name)}</cbc:RegistrationName></cac:PartyLegalEntity>
</cac:Party></cac:AccountingCustomerParty>
${!(d.periodStart && d.periodEnd) && d.deliveryDate ? `<cac:Delivery><cbc:ActualDeliveryDate>${ymd(d.deliveryDate)}</cbc:ActualDeliveryDate></cac:Delivery>` : ''}
<cac:PaymentMeans><cbc:PaymentMeansCode>58</cbc:PaymentMeansCode><cbc:PaymentID>${x(d.number)}</cbc:PaymentID><cac:PayeeFinancialAccount><cbc:ID>${x(s.iban)}</cbc:ID><cbc:Name>${x(s.name)}</cbc:Name>${s.bic ? `<cac:FinancialInstitutionBranch><cbc:ID>${x(s.bic)}</cbc:ID></cac:FinancialInstitutionBranch>` : ''}</cac:PayeeFinancialAccount></cac:PaymentMeans>
${d.paymentTerms ? `<cac:PaymentTerms><cbc:Note>${x(d.paymentTerms)}</cbc:Note></cac:PaymentTerms>` : ''}
<cac:TaxTotal><cbc:TaxAmount currencyID="${c}">${amt(d.taxMinor)}</cbc:TaxAmount><cac:TaxSubtotal><cbc:TaxableAmount currencyID="${c}">${amt(lineSum)}</cbc:TaxableAmount><cbc:TaxAmount currencyID="${c}">${amt(d.taxMinor)}</cbc:TaxAmount>${taxCat('TaxCategory')}</cac:TaxSubtotal></cac:TaxTotal>
<cac:LegalMonetaryTotal><cbc:LineExtensionAmount currencyID="${c}">${amt(lineSum)}</cbc:LineExtensionAmount><cbc:TaxExclusiveAmount currencyID="${c}">${amt(lineSum)}</cbc:TaxExclusiveAmount><cbc:TaxInclusiveAmount currencyID="${c}">${amt(lineSum + Number(d.taxMinor))}</cbc:TaxInclusiveAmount>${prepaid ? `<cbc:PrepaidAmount currencyID="${c}">${amt(prepaid)}</cbc:PrepaidAmount>` : ''}<cbc:PayableAmount currencyID="${c}">${amt(lineSum + Number(d.taxMinor) - prepaid)}</cbc:PayableAmount></cac:LegalMonetaryTotal>
${lines}
</ubl:${root}>
`.replace(/\n{2,}/g, '\n').replace(/^\n/gm, '');
}

const fmtDate = (d) => { const [y, m, dd] = ymd(d).split('-'); return `${dd}.${m}.${y}`; };

/** The data an invoice row gives the XML. */
function invoiceDoc(inv, liveSettings) {
  const seller = inv.seller || sellerFrom(liveSettings);
  const buyer = inv.bill_to || {};
  const cat = inv.tax_category ? { category: inv.tax_category, reason: inv.tax_exemption_reason } : taxCategory({ seller, buyer, rate: inv.tax_rate });
  return {
    number: inv.invoice_number, issueDate: inv.issue_date, dueDate: inv.due_date, currency: inv.currency,
    periodStart: inv.period_start, periodEnd: inv.period_end, deliveryDate: inv.issue_date, seller, buyer, category: cat.category, reason: cat.reason,
    rate: inv.tax_rate, taxMinor: inv.tax_minor, note: inv.notes || null,
    paymentTerms: `Zahlbar ohne Abzug bis ${fmtDate(inv.due_date)}. Verwendungszweck: ${inv.invoice_number}. / Payable without deduction by ${ymd(inv.due_date)}, quoting ${inv.invoice_number}.`,
    lines: (inv.lines || []).map((l) => ({ description: l.description, quantity: l.quantity, unitMinor: l.unit_minor, amountMinor: l.amount_minor })),
  };
}

function creditNoteDoc(cn, liveSettings, liveBuyer, inv) {
  const seller = cn.seller || sellerFrom(liveSettings);
  const buyer = cn.bill_to || liveBuyer || {};
  const cat = cn.tax_category ? { category: cn.tax_category, reason: cn.tax_exemption_reason } : taxCategory({ seller, buyer, rate: cn.tax_rate });
  return {
    number: cn.credit_note_number, issueDate: cn.issue_date, currency: cn.currency, seller, buyer,
    category: cat.category, reason: cat.reason, rate: cn.tax_rate, taxMinor: cn.tax_minor, note: cn.reason,
    invoiceRef: inv ? { number: inv.invoice_number, issueDate: inv.issue_date } : null,
    // The service the credit relates to: the invoice's period, or else the credit note's date.
    periodStart: inv && inv.period_start, periodEnd: inv && inv.period_end, deliveryDate: (inv && inv.issue_date) || cn.issue_date,
    lines: [{ description: `Gutschrift / Credit: ${cn.reason}`, quantity: 1, unitMinor: cn.subtotal_minor, amountMinor: cn.subtotal_minor }],
  };
}

module.exports = { EU, REASONS, sellerFrom, buyerFrom, taxCategory, problems, ibanOk, buildXml, invoiceDoc, creditNoteDoc, CUSTOMIZATION };
