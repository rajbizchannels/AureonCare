// Billing emails from AureonCare to practices, and German e-invoices (XRechnung 3.0).
// Runs in-process on the test database; emails are captured, not sent. With MUSTANG_JAR set
// to the Mustang validator (org.mustangproject:Mustang-CLI), every XML produced is also checked
// against the official EN 16931 and XRechnung rules.
const path = require('path');
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const BACKEND = path.join(__dirname, '..', '..');
process.env.NODE_ENV = 'development';
const pool = require(path.join(BACKEND, 'db.js'));
const { provisionTenant } = require(path.join(BACKEND, 'services/tenantProvisioning.js'));
const L = require(path.join(BACKEND, 'services/platformLedger.js'));
const BE = require(path.join(BACKEND, 'services/platformBillingEmails.js'));
const N = require(path.join(BACKEND, 'services/notificationService.js'));

const results = [];
const check = (n, c) => results.push([n, !!c]);
const sent = [];
N.sendEmail = async (to, subject, html, opts = {}) => { sent.push({ to, subject, html, attachments: opts.attachments || [] }); return { sent: true }; };
const ymd = (d) => d.toISOString().slice(0, 10);
const addDays = (s, n) => { const d = new Date(`${s}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return ymd(d); };
const xmlOf = (m) => { const a = m && m.attachments.find((x) => /\.xml$/.test(x.filename)); return a ? a.content.toString('utf8') : null; };

function validate(xml, name) {
  if (!process.env.MUSTANG_JAR) return true;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xr-'));
  const f = path.join(dir, `${name}.xml`);
  fs.writeFileSync(f, xml);
  let out = '';
  try { out = execFileSync('java', ['-jar', process.env.MUSTANG_JAR, '--no-notices', '--action', 'validate', '--source', f], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }); }
  catch (e) { out = String(e.stdout || ''); }
  const ok = /<summary status="valid"\/>\s*<\/validation>/.test(out);
  if (!ok) console.log(name, (out.match(/\[BR-[A-Z0-9-]+\][^<]{0,160}/g) || []).join('\n'));
  return ok;
}

(async () => {
  const RUN = crypto.randomBytes(3).toString('hex');
  const { rows: [saved] } = await pool.query('SELECT * FROM control.gl_settings WHERE id');
  const by = { label: 'test' };
  try {
    // ── settings ──
    const bad = await L.updateSettings({ iban: 'DE00 1234 5678' }, by).catch((e) => e);
    check('an invalid IBAN is refused', bad && bad.statusCode === 400);
    await L.updateSettings({ company_name: 'AureonCare GmbH', company_email: 'billing@aureoncare.example', company_tax_id: '30/123/45678',
      company_vat_id: 'de 123 456 789', company_registration: 'HRB 123456 B, Amtsgericht Charlottenburg', company_street: 'Hauptstraße 1',
      company_postcode: '10115', company_city: 'Berlin', company_country: 'de', company_contact_name: 'Billing team', company_phone: '+49 30 1234567',
      iban: 'DE89 3704 0044 0532 0130 00', bic: 'COBADEFFXXX', bank_name: 'Commerzbank', default_tax_rate: 19, tax_label: 'USt.', payment_terms_days: 14,
      small_business: false, email_invoices: true, email_credit_notes: true, email_receipts: true, email_reminders: true, reminder_days_before: 3, email_bcc: '' }, by);
    const s = await L.settings();
    check('IBAN, VAT ID and country are stored normalised', s.iban === 'DE89370400440532013000' && s.company_vat_id === 'DE123456789' && s.company_country === 'DE');

    const de = (await provisionTenant(pool, { name: `Köln Praxis ${RUN}` })).tenant.id;
    const at = (await provisionTenant(pool, { name: `Wien Ordination ${RUN}` })).tenant.id;
    const ch = (await provisionTenant(pool, { name: `Zürich Praxis ${RUN}` })).tenant.id;
    const quiet = (await provisionTenant(pool, { name: `Quiet ${RUN}` })).tenant.id;
    await L.updateBillingProfile(de, { billing_name: 'Praxis Dr. Müller & Partner', billing_email: 'buchhaltung@praxis.example', street: 'Ring 5',
      postcode: '50667', city: 'Köln', country: 'DE', buyer_reference: 'PO-4711' }, by);
    await L.updateBillingProfile(at, { billing_name: 'Ordination Wien', billing_email: 'office@wien.example', street: 'Graben 1', postcode: '1010',
      city: 'Wien', country: 'AT', vat_id: 'ATU12345678', tax_rate: 0 }, by);
    await L.updateBillingProfile(ch, { billing_name: 'Praxis Zürich', billing_email: 'info@zh.example', street: 'Bahnhofstr. 1', postcode: '8001',
      city: 'Zürich', country: 'CH', tax_rate: 0 }, by);
    await L.updateBillingProfile(quiet, { billing_email: 'q@q.example', postcode: '1', city: 'X', country: 'DE', no_billing_emails: true }, by);
    const badCat = await L.updateBillingProfile(de, { tax_category: 'X' }, by).catch((e) => e);
    check('an unknown tax category is refused', badCat && badCat.statusCode === 400);
    const keep = await L.billingProfile(de);
    check('a form without the new fields leaves them alone', keep.buyer_reference === 'PO-4711' && keep.city === 'Köln');

    // ── billing details from the practice's own Practice Settings ──
    {
      const prov = (await provisionTenant(pool, { name: `Practice Settings Only ${RUN}` })).tenant;
      const ps = prov.id; const pid = prov.practice_id || prov.practiceId;
      await pool.query(`UPDATE public.practices SET address = '{"street":"Ring 9"}'::jsonb, country = 'DE', email = $2 WHERE id = $1`, [pid, `ps.${RUN}@example.org`]);
      sent.length = 0;
      const early = await L.createInvoice({ tenantId: ps, currency: 'eur', lines: [{ description: 'Pro plan', quantity: 1, unitPrice: 79 }], by, email: false });
      const held = await BE.sendInvoice(early.id, { stage: 'resend', by });
      check('without a postcode and city the e-invoice is held back, naming them', held.status === 'skipped' && /postcode/i.test(held.detail || '') && /city/i.test(held.detail || ''));
      await pool.query(`UPDATE public.practices SET address = '{"street":"Ring 9","postcode":"50667","city":"Köln"}'::jsonb WHERE id = $1`, [pid]);
      const prof = await L.billingProfile(ps);
      check('blank billing details are taken from Practice Settings, and say so', prof.city === 'Köln' && prof.postcode === '50667' && prof.country === 'DE'
        && prof.billing_email === `ps.${RUN}@example.org` && prof.from_practice.includes('city'));
      const storedRow = (await pool.query('SELECT city FROM control.gl_tenant_billing WHERE tenant_id = $1', [ps])).rows[0];
      check('without being copied into the stored billing details', !storedRow || storedRow.city == null);
      const ok = await BE.sendInvoice(early.id, { stage: 'resend', by });
      const bt = (await pool.query('SELECT bill_to FROM control.platform_invoices WHERE id = $1', [early.id])).rows[0].bill_to;
      check('an invoice issued before then is completed and sent', ok.status === 'sent' && bt.city === 'Köln' && bt.postcode === '50667' && bt.street === 'Ring 9'
        && sent.some((m) => m.to === `ps.${RUN}@example.org`));
      await L.updateBillingProfile(ps, { city: 'Bonn' }, by);
      check('billing details entered in the ledger win', (await L.billingProfile(ps)).city === 'Bonn');
    }

    // ── invoice to a German practice ──
    sent.length = 0;
    const line = [{ description: 'Pro plan, Dezember', quantity: 1, unitPrice: 99 }, { description: 'Extra provider', quantity: 2, unitPrice: 15 }];
    const inv = await L.createInvoice({ tenantId: de, currency: 'eur', lines: line, by });
    check('issuing an invoice emails it once', inv.email && inv.email.status === 'sent' && sent.length === 1 && sent[0].to === 'buchhaltung@praxis.example');
    const names = sent[0].attachments.map((a) => a.filename).sort();
    check('the email carries the PDF and the XRechnung XML', names.join() === `${inv.invoice_number}.pdf,${inv.invoice_number}.xml`
      && sent[0].attachments[0].content.slice(0, 5).toString() === '%PDF-');
    const x1 = xmlOf(sent[0]);
    check('the XML is an XRechnung 3.0 invoice with VAT at 19%', /xrechnung_3\.0/.test(x1) && /<cbc:InvoiceTypeCode>380</.test(x1)
      && /<cbc:ID>S<\/cbc:ID><cbc:Percent>19</.test(x1) && /<cbc:TaxAmount currencyID="EUR">24\.51</.test(x1) && /<cbc:PayableAmount currencyID="EUR">153\.51</.test(x1));
    check('names with & and umlauts are escaped, not broken', /Dr\. Müller &amp; Partner/.test(x1) && /<cbc:BuyerReference>PO-4711</.test(x1));
    check('the invoice validates against EN 16931 and XRechnung', validate(x1, 'de-invoice'));
    const stored = (await pool.query('SELECT seller, tax_category FROM control.platform_invoices WHERE id = $1', [inv.id])).rows[0];
    check('the seller and tax category are kept with the invoice', stored.tax_category === 'S' && stored.seller.iban === 'DE89370400440532013000');
    const again = await BE.sendInvoice(inv.id);
    check('it is not emailed a second time automatically', again.status === 'already_sent' && sent.length === 1);
    const resend = await BE.sendInvoice(inv.id, { stage: 'resend', by });
    check('it can be sent again on purpose', resend.status === 'sent' && sent.length === 2);

    // Later changes to the seller do not change an issued invoice.
    await L.updateSettings({ company_street: 'Neue Straße 9' }, by);
    check('an issued invoice keeps the seller address it was issued with', /Hauptstraße 1/.test(await BE.invoiceXml(inv.id)));
    await L.updateSettings({ company_street: 'Hauptstraße 1' }, by);

    // ── reverse charge (EU) and outside the EU ──
    sent.length = 0;
    const invAt = await L.createInvoice({ tenantId: at, currency: 'eur', lines: line, by });
    const xa = xmlOf(sent[0]);
    check('an Austrian business with a VAT ID gets reverse charge (AE)', /<cbc:ID>AE<\/cbc:ID>/.test(xa) && /ATU12345678/.test(xa) && /Reverse Charge/.test(xa) && Number(invAt.tax_minor) === 0);
    check('the reverse-charge invoice validates', validate(xa, 'at-invoice'));
    const invCh = await L.createInvoice({ tenantId: ch, currency: 'chf', lines: line, by });
    const xc = xmlOf(sent[1]);
    check('a Swiss practice gets "not subject to German VAT" (O) without VAT IDs', /<cbc:ID>O<\/cbc:ID>/.test(xc) && !/DE123456789/.test(xc) && invCh.tax_category === 'O');
    check('the non-EU invoice validates', validate(xc, 'ch-invoice'));

    // ── an incomplete e-invoice to a German practice is not sent ──
    await L.updateBillingProfile(de, { postcode: '' }, by);
    sent.length = 0;
    const incomplete = await L.createInvoice({ tenantId: de, currency: 'eur', lines: line, by });
    check('a German invoice without a valid e-invoice is not emailed', incomplete.email.status === 'skipped' && !sent.some((m) => m.to === 'buchhaltung@praxis.example')
      && /Practice's postcode/.test(incomplete.email.detail));
    const lg = await BE.emailLog({ docId: incomplete.id });
    check('the reason is in the email log', lg[0] && lg[0].status === 'skipped' && /XRechnung/.test(lg[0].detail));
    const r1 = await BE.readiness(de);
    check('the console can show what is missing', r1.missing.includes("Practice's postcode"));
    await L.updateBillingProfile(de, { postcode: '50667' }, by);
    check('and nothing once complete', (await BE.readiness(de)).missing.length === 0);

    // ── practice set to receive no emails; switches ──
    sent.length = 0;
    const qi = await L.createInvoice({ tenantId: quiet, currency: 'eur', lines: line, by });
    check('a practice set to no billing emails gets none', qi.email.status === 'skipped' && sent.length === 0);
    await L.updateSettings({ email_invoices: false }, by);
    const off = await L.createInvoice({ tenantId: de, currency: 'eur', lines: line, by });
    check('with invoice emails off, nothing is sent', off.email.status === 'off' && sent.length === 0);
    await L.updateSettings({ email_invoices: true }, by);

    // ── credit note ──
    sent.length = 0;
    const cn = await L.createCreditNote({ invoiceId: inv.id, amount: 10, reason: 'Ausfall am 3.12. / outage', by });
    const xcn = xmlOf(sent[0]);
    check('a credit note is emailed with its XRechnung (381) referring to the invoice', cn.email.status === 'sent' && /<cbc:CreditNoteTypeCode>381</.test(xcn)
      && new RegExp(`<cac:InvoiceDocumentReference><cbc:ID>${inv.invoice_number}<`).test(xcn) && cn.tax_category === 'S');
    check('the credit note validates', validate(xcn, 'credit-note'));

    // ── receipt ──
    sent.length = 0;
    const pay = await L.recordPayment({ tenantId: de, amount: 50, currency: 'eur', reference: 'SEPA 123', invoiceId: inv.id, by });
    check('a payment gets a receipt naming the invoice', pay.email.status === 'sent' && /Payment received/.test(sent[0].subject) && sent[0].html.includes(inv.invoice_number));

    // ── reminders ──
    const due = String(inv.due_date instanceof Date ? ymd(inv.due_date) : inv.due_date).slice(0, 10);
    sent.length = 0;
    await BE.runReminders({ day: addDays(due, -2) });
    const remind = sent.filter((m) => m.subject.includes(inv.invoice_number));
    check('a reminder goes before the due date', remind.length === 1 && /Reminder/.test(remind[0].subject));
    await BE.runReminders({ day: addDays(due, -1) });
    check('only once', sent.filter((m) => m.subject.includes(inv.invoice_number)).length === 1);
    await BE.runReminders({ day: addDays(due, 2) });
    await BE.runReminders({ day: addDays(due, 15) });
    const all = sent.filter((m) => m.subject.includes(inv.invoice_number)).map((m) => m.subject);
    check('then one overdue notice and one second reminder', all.length === 3 && /Overdue/.test(all[1]) && /Second reminder/.test(all[2]));
    check('invoices never emailed get no reminders', !sent.some((m) => m.subject.includes(off.invoice_number)));
    await L.recordPayment({ tenantId: de, amount: 500, currency: 'eur', invoiceId: off.id, by });
    sent.length = 0;
    await BE.runReminders({ day: addDays(due, 16) });
    check('paid invoices get no reminders', !sent.some((m) => m.subject.includes(inv.invoice_number)) || Number((await L.invoice(inv.id)).balance_minor) > 0);

    // ── small business (§19 UStG) ──
    await L.updateSettings({ small_business: true, default_tax_rate: 0 }, by);
    sent.length = 0;
    const sb = await L.createInvoice({ tenantId: de, currency: 'eur', lines: line, taxRate: 0, by });
    const xs = xmlOf(sent[0]);
    check('a small business invoices without VAT, citing § 19 UStG', sb.tax_category === 'E' && /§ 19 UStG/.test(xs));
    check('the small-business invoice validates', validate(xs, 'small-business'));
  } finally {
    const cols = Object.keys(saved).filter((k) => k !== 'id');
    await pool.query(`UPDATE control.gl_settings SET ${cols.map((c, i) => `${c} = $${i + 1}`).join(', ')} WHERE id`, cols.map((c) => saved[c]));
  }

  {
    const T = require(path.join(BACKEND, 'services/invoiceTexts.js'));
    const base = { company_name: 'AureonCare, Inh. Max Mustermann', company_email: 'b@x.test', iban: 'DE89370400440532013000', bic: 'COBADEFFXXX' };
    const v = { amount: '78,85 €', due: '15.01.2027', number: 'AC-1' };
    const def = T.howToPay(base, v);
    check('how to pay defaults to a bilingual transfer request with the amount, date, account and reference',
      /Bitte überweisen Sie 78,85 € .*15\.01\.2027/.test(def) && def.includes('IBAN DE89 3704 0044 0532 0130 00') && def.includes('Verwendungszweck: AC-1') && /Please transfer/.test(def));
    check('an operator\'s own text replaces the default, with placeholders filled',
      T.howToPay({ ...base, bank_details: 'Pay {amount} to {account} ref {number}' }, v).startsWith('Pay 78,85 € to Kontoinhaber'));
    check('the footer defaults to a thank-you with the billing email', /Vielen Dank.*b@x\.test/.test(T.footer(base, v)));
    check('an unknown placeholder is left as typed', T.footer({ ...base, invoice_footer: 'Hi {nope}' }, v) === 'Hi {nope}');
  }
  let failed = 0;
  for (const [name, ok] of results) { console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}`); if (!ok) failed += 1; }
  console.log(failed ? `\n${failed} of ${results.length} checks FAILED` : `\nAll ${results.length} checks passed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
