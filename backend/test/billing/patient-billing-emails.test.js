// Billing emails from a practice to its patients (services/patientBillingEmails.js).
// In-process on the test database; emails are captured, not sent.
const path = require('path');
const crypto = require('crypto');

const BACKEND = path.join(__dirname, '..', '..');
process.env.NODE_ENV = 'development';
process.env.AC_FE_URL = 'https://app.example.test';
const pool = require(path.join(BACKEND, 'db.js'));
const { provisionTenant } = require(path.join(BACKEND, 'services/tenantProvisioning.js'));
const { withTenant } = require(path.join(BACKEND, 'db/tenantClient.js'));
const PB = require(path.join(BACKEND, 'services/patientBillingEmails.js'));
const N = require(path.join(BACKEND, 'services/notificationService.js'));

const results = [];
const check = (n, c) => results.push([n, !!c]);
const sent = [];
N.sendEmail = async (to, subject, html) => { sent.push({ to, subject, html }); return { sent: true }; };

(async () => {
  const RUN = crypto.randomBytes(3).toString('hex');
  const { tenant } = await provisionTenant(pool, { name: `Billing Mail ${RUN}` });
  const schema = tenant.schema_name || tenant.schemaName;
  await withTenant(pool, schema, async (db) => {
    const mk = async (first, email) => (await db.query(
      `INSERT INTO patients (id, mrn, first_name, last_name, date_of_birth, email) VALUES (gen_random_uuid(), $1, $2, 'Test', '1980-01-01', $3) RETURNING id`,
      [`MRN-${RUN}-${first}`, first, email])).rows[0].id;
    const anna = await mk('Anna', `anna.${RUN}@example.org`);
    const ben = await mk('Ben', `ben.${RUN}@example.org`);
    const none = await mk('Cleo', null);
    await db.query(`INSERT INTO notification_preferences (patient_id, channel_type, is_enabled) VALUES ($1, 'email', false)`, [ben]);
    const inv = { invoice_number: `INV-${RUN}`, patient_id: anna, status: 'sent', balance_due: 120.5, due_date: '2027-01-15', notes: 'Root canal treatment, tooth 36' };

    sent.length = 0;
    await PB.invoiceIssued(db, inv);
    check('a new invoice is emailed to the patient', sent.length === 1 && sent[0].to === `anna.${RUN}@example.org` && sent[0].subject.includes(inv.invoice_number)
      && sent[0].subject.includes(`Billing Mail ${RUN}`));
    check('it links to the portal and shows the amount and due date', sent[0].html.includes('https://app.example.test/portal') && /120[.,]50/.test(sent[0].html) && sent[0].html.includes('2027-01-15'));
    check('it does not name the treatment', !/Root canal|tooth/i.test(sent[0].html));
    sent.length = 0;
    await PB.invoiceIssued(db, { ...inv, status: 'draft' });
    await PB.invoiceIssued(db, { ...inv, balance_due: 0 });
    check('drafts and paid invoices send nothing', sent.length === 0);
    await PB.invoiceIssued(db, { ...inv, patient_id: ben });
    await PB.invoiceIssued(db, { ...inv, patient_id: none });
    check('a patient who switched email off, or has no email, gets none', sent.length === 0);

    const hasAuto = (await db.query(`SELECT 1 FROM information_schema.columns WHERE table_schema = $1 AND table_name = 'patients' AND column_name = 'autopay_payment_method_id'`, [schema])).rowCount;
    if (hasAuto) {
      await db.query(`UPDATE patients SET autopay_payment_method_id = 'pm_test' WHERE id = $1`, [anna]);
      sent.length = 0;
      await PB.invoiceIssued(db, inv);
      check('with automatic payment on, it says the card will be charged', sent.length === 1 && /paid automatically with your saved card/.test(sent[0].html) && !/View and pay/.test(sent[0].html));
      await db.query(`UPDATE patients SET autopay_payment_method_id = NULL WHERE id = $1`, [anna]);
    }

    sent.length = 0;
    await PB.refundIssued(db, { patientId: anna, amount: 40, invoiceNumber: inv.invoice_number, paymentNumber: 'PAY-1' });
    check('a refund is confirmed with the amount', sent.length === 1 && /Refund of/.test(sent[0].subject) && /40[.,]00/.test(sent[0].subject));
    await PB.membershipCharged(db, { patientId: anna, planName: 'Gold', amount: 30, periodStart: '2027-01-01', periodEnd: '2027-02-01', invoiceNumber: 'INV-M', paid: true });
    check('a membership card payment gets a receipt', /Membership payment received: Gold/.test(sent[1].subject) && !/View and pay/.test(sent[1].html));
    await PB.membershipCharged(db, { patientId: anna, planName: 'Gold', amount: 30, periodStart: '2027-02-01', periodEnd: '2027-03-01', invoiceNumber: 'INV-M2', paid: false });
    check('an invoiced membership renewal asks to pay', /Membership invoice INV-M2/.test(sent[2].subject) && /View and pay/.test(sent[2].html));
    await PB.membershipChargeFailed(db, { patientId: anna, planName: 'Gold' });
    check('a failed membership charge asks to check the card', /did not go through/.test(sent[3].subject) && /Update card/.test(sent[3].html));
    await PB.autopayFailed(db, { patientId: anna, invoiceNumber: inv.invoice_number, amount: 120.5 });
    check('a failed automatic payment asks the patient to pay', /Payment needed/.test(sent[4].subject) && /Pay now/.test(sent[4].html));

    N.sendEmail = async () => { throw new Error('SMTP down'); };
    const r = await PB.invoiceIssued(db, inv);
    check('a mail failure never breaks the action that caused it', r && r.sent === false);
  });

  let failed = 0;
  for (const [name, ok] of results) { console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}`); if (!ok) failed += 1; }
  console.log(failed ? `\n${failed} of ${results.length} checks FAILED` : `\nAll ${results.length} checks passed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
