// "How to pay" and the invoice footer on AureonCare's own invoices (platform ledger).
// Both have a bilingual default, used until the operator saves their own text, and placeholders
// that are filled in per invoice. The legal details (address, tax number, VAT ID, bank, contact)
// are printed in every invoice's footer anyway, so these texts don't need to repeat them.

const PLACEHOLDERS = {
  amount: 'amount due',
  due: 'due date',
  number: 'invoice number',
  company: 'your company name',
  account: 'account holder, IBAN, BIC and bank',
  email: 'your billing email',
};

const DEFAULTS = {
  bank_details: [
    'Bitte überweisen Sie {amount} ohne Abzug bis zum {due} auf folgendes Konto:',
    '{account}',
    'Verwendungszweck: {number}',
    '',
    'Please transfer {amount} without deduction by {due} to the account above, quoting {number} as the payment reference.',
  ].join('\n'),
  invoice_footer: [
    'Vielen Dank für Ihr Vertrauen. Fragen zu dieser Rechnung beantworten wir gern unter {email}.',
    'Thank you for your business. For questions about this invoice, please contact {email}.',
  ].join('\n'),
};

const text = (s, key) => {
  const v = s && typeof s[key] === 'string' ? s[key].trim() : '';
  return v || DEFAULTS[key];
};

function account(s) {
  const iban = s.iban ? String(s.iban).replace(/\s+/g, '').replace(/(.{4})/g, '$1 ').trim() : null;
  return [s.company_name && `Kontoinhaber / Account holder: ${s.company_name}`, iban && `IBAN ${iban}`, s.bic && `BIC ${s.bic}`, s.bank_name]
    .filter(Boolean).join(' · ');
}

/** Fills the placeholders; unknown ones are left as typed. vars: { amount, due, number } */
function fill(template, s, vars = {}) {
  const v = { company: s.company_name || '', email: s.company_email || '', account: account(s), ...vars };
  return String(template || '')
    .replace(/\{(\w+)\}/g, (m, k) => (Object.prototype.hasOwnProperty.call(v, k) && v[k] != null ? String(v[k]) : m))
    .split('\n').filter((line, i, all) => line.trim() || (i > 0 && all[i - 1].trim())).join('\n').trim();
}

const howToPay = (s, vars) => fill(text(s, 'bank_details'), s, vars);
const footer = (s, vars) => fill(text(s, 'invoice_footer'), s, vars);

module.exports = { DEFAULTS, PLACEHOLDERS, howToPay, footer, account, fill };
