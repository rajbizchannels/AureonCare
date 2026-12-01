// More outcome measures, gum charting, osteopathy starter content, recall lists, herbal
// prescriptions sent to a pharmacy, and gift vouchers bought online (migrations 117, 118).
const path = require('path');
const crypto = require('crypto');

const BACKEND = path.join(__dirname, '..', '..');
process.env.PORT = process.env.TEST_PORT || '4895';
process.env.NODE_ENV = 'development';
process.env.AC_JWT_S = process.env.AC_JWT_S || crypto.randomBytes(48).toString('base64');
process.env.AC_TK_S = process.env.AC_TK_S || process.env.AC_JWT_S;
process.env.AC_PW_BREACH_CHECK = 'false';
process.env.FRONTEND_URL = 'https://app.example.test';
process.env.AC_MSG_KEY = process.env.AC_MSG_KEY || crypto.randomBytes(32).toString('base64');
const BASE = `http://127.0.0.1:${process.env.PORT}`;

const pool = require(path.join(BACKEND, 'db.js'));
const bcrypt = require(path.join(BACKEND, '..', 'node_modules', 'bcryptjs'));
const { provisionTenant } = require(path.join(BACKEND, 'services/tenantProvisioning.js'));
// Outside services are stubbed: email and Stripe Checkout.
const N = require(path.join(BACKEND, 'services/notificationService.js'));
const mails = [];
N.sendEmail = async (to, subject, html, opts = {}) => { mails.push({ to, subject, html, attachments: opts.attachments || [] }); return { sent: true }; };
const SC = require(path.join(BACKEND, 'services/stripeConnect.js'));
SC.createPayLink = async (p, db, practiceId, invoiceId, urls) => ({ url: `https://checkout.stripe.test/${invoiceId}`, urls });
require(path.join(BACKEND, 'server.js'));

const results = [];
const check = (n, c) => results.push([n, !!c]);
const call = async (method, url, token, body, raw) => {
  const r = await fetch(BASE + url, { method, redirect: 'manual', headers: { ...(raw ? { 'Content-Type': 'application/x-www-form-urlencoded' } : { 'Content-Type': 'application/json' }), ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    body: body === undefined ? undefined : raw ? new URLSearchParams(body).toString() : JSON.stringify(body) });
  const t = await r.text(); let b = null; try { b = JSON.parse(t); } catch { b = t; }
  return { status: r.status, body: b, headers: r.headers };
};
const report = (err) => {
  let failed = 0;
  for (const [n, c] of results) { console.log(`  ${c ? 'ok  ' : 'FAIL'} ${n}`); if (!c) failed += 1; }
  if (err) { console.error(`\nSTOPPED: ${err.message || err}`); console.error(err); }
  else console.log(`\n${results.length - failed}/${results.length} checks passed.`);
  process.exit(err || failed ? 1 : 0);
};
const hoursFromNow = (h) => new Date(Date.now() + h * 3600e3).toISOString();

(async () => {
  for (let i = 0; i < 40; i++) { try { await fetch(BASE + '/health'); break; } catch { await new Promise((r) => setTimeout(r, 250)); } }
  const RUN = crypto.randomBytes(3).toString('hex');
  const PW = 'A-Strong-Passphrase!23';
  const mk = async (label, codes) => {
    const t = await provisionTenant(pool, { name: `${label} ${RUN}` });
    const u = {};
    for (const role of ['admin', 'doctor', 'receptionist']) {
      const email = `px_${role}_${label.toLowerCase()}_${RUN}@example.com`;
      const { rows: [r] } = await pool.query(`INSERT INTO public.users (id,email,first_name,last_name,role,status,password_hash,practice_id,created_at)
        VALUES (gen_random_uuid(),$1,'Sam',$2,$3,'active',$4,$5,NOW()) RETURNING id`, [email, label, role, await bcrypt.hash(PW, 10), t.practiceId]);
      if (role === 'doctor') await pool.query('INSERT INTO public.providers (id, first_name, last_name, email, created_at, updated_at) VALUES ($1,$2,$3,$4,now(),now())', [r.id, 'Sam', label, email]);
      u[role] = { id: r.id, token: (await call('POST', '/api/auth/login', null, { email, password: PW })).body.token };
    }
    if (codes) await call('POST', '/api/practice-setup/apply', u.admin.token, { specialtyCodes: codes, mode: 'seed', acknowledgeUnreviewed: true });
    const patient = crypto.randomUUID();
    await pool.query(`INSERT INTO ${t.tenant.schema_name}.patients (id, first_name, last_name, mrn, date_of_birth, email) VALUES ($1,'Ola',$2,$3,'1980-01-01',$4)`,
      [patient, label, `MRN-${label}-${RUN}`, `ola.${label.toLowerCase()}.${RUN}@example.com`]);
    return { ...t, schema: t.tenant.schema_name, ...u, patient };
  };

  // ── 1. Outcome measures ─────────────────────────────────────────────────────────────────────
  const O = await mk('Osteo', ['osteopathy']);
  const forms = (await pool.query(`SELECT slug FROM ${O.schema}.form_templates`)).rows.map((r) => r.slug);
  check('every new practice gets the PCL-5, AUDIT, K10, WHO-5, EPDS, pain-rating and PSFS forms',
    ['pcl5-ptsd-checklist', 'audit-alcohol-use', 'k10-psychological-distress', 'who5-wellbeing-index', 'epds-perinatal-depression', 'nprs-pain-rating', 'psfs-functional-scale'].every((s) => forms.includes(s)));
  const submit = (slug, data) => call('POST', '/api/form-management/submissions', O.doctor.token, { template_slug: slug, patient_id: O.patient, status: 'submitted', form_data: { patient_name: 'Ola Osteo', visit_date: new Date().toISOString().slice(0, 10), ...data } });
  const n1 = await submit('nprs-pain-rating', { nprs: '7', pain_location: 'Low back' });
  await pool.query(`UPDATE ${O.schema}.outcome_scores SET administered_at = now() - interval '4 weeks' WHERE submission_id = $1`, [n1.body.id]);
  await submit('nprs-pain-rating', { nprs: '3', pain_location: 'Low back' });
  await submit('psfs-functional-scale', { psfs1_activity: 'Gardening', psfs1: '4', psfs2_activity: 'Lifting', psfs2: '5', psfs3_activity: 'Driving', psfs3: '7' });
  const om = await call('GET', `/api/outcome-measures/patients/${O.patient}`, O.doctor.token);
  const nprs = (om.body || []).find((m) => m.measure === 'NPRS'); const psfs = (om.body || []).find((m) => m.measure === 'PSFS');
  check(`an osteopathy practice sees outcome measures (got ${om.status})`, om.status === 200);
  check('the pain rating is scored, banded and shows a response (7 → 3)', nprs && nprs.latest.total === 3 && nprs.latest.severity === 'Mild' && nprs.change === -4 && nprs.response === true);
  check('the PSFS is the mean of three activities (4, 5, 7 → 5.3)', psfs && psfs.latest.total === 5.3 && psfs.direction === 'higher_better');

  // ── 2. Osteopathy starter content ──────────────────────────────────────────────────────────
  const offerings = (await pool.query(`SELECT name FROM ${O.schema}.healthcare_offerings`)).rows.map((r) => r.name);
  check('osteopathy starter content: services, consent and treatment-note forms', offerings.includes('Cranial Osteopathy')
    && ['osteopathic-case-history', 'osteopathy-treatment-consent', 'osteopathic-treatment-note'].every((s) => forms.includes(s)));
  check('osteopathy turns on the body chart', (await call('GET', `/api/body-chart/patients/${O.patient}`, O.doctor.token)).status === 200);

  // ── 3. Gum charting ─────────────────────────────────────────────────────────────────────────
  const D = await mk('Dent', ['dentistry']);
  check('a non-dental practice cannot open gum charts', (await call('GET', `/api/dental-chart/patients/${O.patient}/perio`, O.doctor.token)).status === 403);
  const t16 = { pd: [3, 2, 5, 4, 3, 6], rec: [1, 0, 1, 0, 0, 2], bop: [false, false, true, true, false, true], plaque: [true, false, false, false, false, false], mobility: 1, furcation: 1 };
  const t11 = { pd: [2, 2, 2, 2, 2, 2], rec: [0, 0, 0, 0, 0, 0], bop: [false, false, false, false, false, false], plaque: [false, false, false, false, false, false] };
  check('an impossible depth is refused', (await call('POST', `/api/dental-chart/patients/${D.patient}/perio`, D.doctor.token, { teeth: { 16: { ...t16, pd: [3, 2, 25, 4, 3, 6] } } })).status === 400);
  check('a primary tooth is refused in a gum chart', (await call('POST', `/api/dental-chart/patients/${D.patient}/perio`, D.doctor.token, { teeth: { 55: t11 } })).status === 400);
  const e1 = await call('POST', `/api/dental-chart/patients/${D.patient}/perio`, D.doctor.token, { exam_date: new Date(Date.now() - 90 * 864e5).toISOString().slice(0, 10), teeth: { 16: t16, 11: t11, 18: { missing: true } } });
  check(`a gum chart is saved with its summary (got ${e1.status})`, e1.status === 201 && e1.body.summary.sitesMeasured === 12 && e1.body.summary.sites4plus === 3
    && e1.body.summary.sites6plus === 1 && e1.body.summary.bleedingPct === 25 && e1.body.summary.meanPd === 2.9 && e1.body.summary.deepest[0].pd === 6);
  const e2 = await call('POST', `/api/dental-chart/patients/${D.patient}/perio`, D.doctor.token, { teeth: { 16: { ...t16, pd: [3, 2, 4, 3, 3, 4], bop: [false, false, false, true, false, false] }, 11: t11 } });
  check('the next one is compared with the last', e2.body.change && e2.body.change.sites6plus === -1 && e2.body.change.bleedingPct < 0 && e2.body.previous.id === e1.body.id);
  const lst = await call('GET', `/api/dental-chart/patients/${D.patient}/perio`, D.doctor.token);
  check('the list shows both, newest first, with change', lst.body.length === 2 && lst.body[0].id === e2.body.id && lst.body[0].change.sites4plus === -1);
  check('the receptionist cannot see gum charts (clinical records)', (await call('GET', `/api/dental-chart/patients/${D.patient}/perio`, D.receptionist.token)).status === 403);

  // ── 4. Recall lists ─────────────────────────────────────────────────────────────────────────
  await pool.query(`INSERT INTO ${D.schema}.appointment_types (name, duration_minutes) VALUES ('Scale and Polish', 30) ON CONFLICT DO NOTHING`);
  check('only admins create recall rules', (await call('POST', '/api/recalls/rules', D.receptionist.token, { name: 'X', appointment_type: 'Scale and Polish' })).status === 403);
  const rule = await call('POST', '/api/recalls/rules', D.admin.token, { name: 'Six-month scale and polish', appointment_type: 'Scale and Polish', interval_months: 6, remind_days_before: 14 });
  check(`an admin creates a recall rule (got ${rule.status})`, rule.status === 201);
  const visit = await call('POST', '/api/appointments', D.receptionist.token, { patient_id: D.patient, provider_id: D.doctor.id, appointment_type: 'Scale and Polish', start_time: hoursFromNow(-3), end_time: hoursFromNow(-2.5), duration_minutes: 30 });
  await call('PATCH', `/api/appointments/${visit.body.id}/status`, D.doctor.token, { status: 'completed' });
  const due6 = new Date(visit.body.start_time); due6.setUTCMonth(due6.getUTCMonth() + 6);
  const recs = (await call('GET', '/api/recalls?status=due&window=all', D.receptionist.token)).body;
  const rc = recs.find((r) => r.patient_id === D.patient);
  check('completing the visit creates a recall due in six months', rc && String(rc.due_date).slice(0, 7) === due6.toISOString().slice(0, 7) && rc.label === 'Six-month scale and polish');
  check('...not in the overdue list yet', !(await call('GET', '/api/recalls?status=due&window=overdue', D.receptionist.token)).body.some((r) => r.id === rc.id));
  const booked = await call('POST', '/api/appointments', D.receptionist.token, { patient_id: D.patient, provider_id: D.doctor.id, appointment_type: 'Scale and Polish', start_time: hoursFromNow(24 * 170), end_time: hoursFromNow(24 * 170 + 0.5), duration_minutes: 30 });
  check('booking the next visit marks the recall booked', (await call('GET', '/api/recalls?status=booked', D.receptionist.token)).body.some((r) => r.id === rc.id && r.booked_appointment_id === booked.body.id));
  await call('PATCH', `/api/appointments/${booked.body.id}/status`, D.receptionist.token, { status: 'cancelled' });
  check('cancelling that booking puts the recall back to due', (await call('GET', '/api/recalls?status=due', D.receptionist.token)).body.some((r) => r.id === rc.id));
  await pool.query(`UPDATE ${D.schema}.patient_recalls SET due_date = CURRENT_DATE + 7 WHERE id = $1`, [rc.id]);
  mails.length = 0;
  const bulk = await call('POST', '/api/recalls/remind-due', D.receptionist.token);
  const recallMails = mails.filter((m) => /time to book/i.test(m.subject));
  check(`due reminders are emailed, without clinical detail (got ${JSON.stringify(bulk.body)})`, bulk.body.sent === 1 && recallMails.length === 1 && /time to book your six-month scale and polish/i.test(recallMails[0].subject));
  check('...and not again straight away', (await call('POST', '/api/recalls/remind-due', D.receptionist.token)).body.sent === 0);
  const dis = await call('PATCH', `/api/recalls/${rc.id}`, D.receptionist.token, { status: 'dismissed' });
  check('a recall can be dismissed', dis.body.status === 'dismissed');
  const manual = await call('POST', '/api/recalls', D.receptionist.token, { patient_id: D.patient, label: 'Annual X-ray', due_date: new Date().toISOString().slice(0, 10) });
  check('a recall can be added by hand', manual.status === 201 && manual.body.label === 'Annual X-ray');

  // ── 5. Typed prescriptions (e.g. a herbal formula) in ePrescribe, printed ─────────────────
  const C = await mk('Herb', ['complementary_medicine']);
  const typed = await call('POST', '/api/prescriptions', C.doctor.token, {
    patientId: C.patient, providerId: C.doctor.id, medicationName: 'Gui Pi Tang (granules)', dosage: '6 g', frequency: 'Twice a day',
    duration: '14 days', quantity: 1, refills: 0, status: 'Active', substitutionAllowed: false,
    instructions: 'Dissolve in warm water after food.\nComposition:\nHuang Qi 12 g\nDang Shen 9 g\nBai Zhu 9 g' });
  check(`a prescription typed in by hand is saved without a drug-list code (got ${typed.status})`, typed.status === 201 && typed.body && !typed.body.ndc_code);
  const listed = await call('POST', '/api/prescriptions', C.doctor.token, { patientId: C.patient, providerId: C.doctor.id, medicationName: 'Amoxicillin 500 mg capsules', ndcCode: '00093-3109-01', dosage: '500 mg', frequency: 'Three times a day', duration: '7 days', quantity: 21, refills: 0, status: 'Active' });
  const pdf = await fetch(`${BASE}/api/prescriptions/print?ids=${typed.body.id},${listed.body.id}`, { headers: { Authorization: `Bearer ${C.doctor.token}` } });
  const pdfBuf = Buffer.from(await pdf.arrayBuffer());
  check(`both print together as one PDF (got ${pdf.status})`, pdf.status === 200 && pdf.headers.get('content-type') === 'application/pdf' && pdfBuf.slice(0, 4).toString() === '%PDF');
  const other = await call('POST', '/api/prescriptions', D.doctor.token, { patientId: D.patient, providerId: D.doctor.id, medicationName: 'X', dosage: '1', frequency: 'daily', duration: '1 day', status: 'Active' });
  check('another practice cannot print them', (await fetch(`${BASE}/api/prescriptions/print?ids=${typed.body.id}`, { headers: { Authorization: `Bearer ${D.doctor.token}` } })).status === 404 && other.status === 201);
  const erx = await call('POST', `/api/prescriptions/${typed.body.id}/send-erx`, C.doctor.token, {});
  check(`a typed prescription is not sent electronically (got ${erx.status})`, [422, 501].includes(erx.status));

  // ── 6. Gift vouchers bought online ─────────────────────────────────────────────────────────
  const slug = `herb-${RUN}`;
  await pool.query(`INSERT INTO public.practice_profiles (practice_id, visibility, slug) VALUES ($1, 'link', $2)
                    ON CONFLICT (practice_id) DO UPDATE SET visibility = 'link', slug = EXCLUDED.slug`, [C.practiceId, slug]);
  check('the voucher page does not exist until online sales are switched on', (await call('GET', `/p/${slug}/gift-vouchers`)).status === 404);
  check('only an admin switches online sales on', (await call('PUT', '/api/gift-vouchers/online-settings', C.receptionist.token, { enabled: true })).status === 403);
  const cfg = await call('PUT', '/api/gift-vouchers/online-settings', C.admin.token, { enabled: true, amounts: [25, 50], allow_custom: true, min: 10, max: 200, expiry_months: 12, terms: 'Non-refundable.' });
  check(`the admin switches online sales on (got ${cfg.status})`, cfg.status === 200 && cfg.body.enabled && cfg.body.amounts.join() === '25,50');
  const pg0 = await call('GET', `/p/${slug}/gift-vouchers`);
  check('without card payments the page says vouchers cannot be bought online', pg0.status === 200 && /cannot be bought online/.test(pg0.body));
  await pool.query('UPDATE public.practices SET stripe_account_id = $2, stripe_charges_enabled = true WHERE id = $1', [C.practiceId, `acct_test${RUN}`]);
  const pg = await call('GET', `/p/${slug}/gift-vouchers`);
  check('with card payments ready the page offers the amounts', pg.status === 200 && /Continue to secure payment/.test(pg.body) && /€25\.00/.test(pg.body));
  check('the public profile links to it', /gift-vouchers/.test((await call('GET', `/p/${slug}`)).body));
  const bad = await call('POST', `/p/${slug}/gift-vouchers`, null, { amount: '999', purchaser_name: 'Jo', purchaser_email: 'jo@example.com' }, true);
  check('an amount that is not offered is refused', bad.status === 400 && /amounts offered/.test(bad.body));
  const buy = await call('POST', `/p/${slug}/gift-vouchers`, null, { amount: 'custom', custom_amount: '40', purchaser_name: 'Jo Giver', purchaser_email: 'jo@example.com', recipient_name: 'Ola', recipient_email: 'ola@example.com', message: 'Happy birthday' }, true);
  check(`buying sends the buyer to Stripe Checkout (got ${buy.status})`, buy.status === 303 && /^https:\/\/checkout\.stripe\.test\//.test(buy.headers.get('location')));
  const { rows: [v] } = await pool.query(`SELECT * FROM ${C.schema}.gift_vouchers WHERE source = 'online' ORDER BY created_at DESC LIMIT 1`);
  check('...with a voucher waiting for payment', v && v.status === 'pending_payment' && Number(v.initial_amount) === 40 && v.purchaser_email === 'jo@example.com');
  // The Stripe webhook records the payment on the sale invoice, then emails the code.
  await pool.query(`UPDATE ${C.schema}.billing_invoices SET amount_paid = total_amount, balance_due = 0, status = 'paid' WHERE id = $1`, [v.sale_invoice_id]);
  mails.length = 0;
  const done = await require(path.join(BACKEND, 'services/giftVouchers.js')).onSalePaid(pool, C.practiceId, v.sale_invoice_id);
  const vMails = mails.filter((m) => /gift voucher/i.test(m.subject));
  check('once paid the voucher is active and its code emailed to the buyer and the recipient', done && done.emailed && vMails.length === 2
    && vMails.every((m) => m.html.includes(v.code)) && vMails.map((m) => m.to).sort().join() === 'jo@example.com,ola@example.com');
  check('...only once', (await require(path.join(BACKEND, 'services/giftVouchers.js')).onSalePaid(pool, C.practiceId, v.sale_invoice_id)) === null);
  check('the voucher can now be used at the desk', (await call('GET', `/api/gift-vouchers/code/${v.code}`, C.receptionist.token)).body.status === 'active');
  await call('POST', `/p/${slug}/gift-vouchers`, null, { amount: '25', purchaser_name: 'Al', purchaser_email: 'al@example.com' }, true);
  await pool.query(`UPDATE ${C.schema}.gift_vouchers SET created_at = now() - interval '3 days' WHERE source = 'online' AND status = 'pending_payment'`);
  const list = (await call('GET', '/api/gift-vouchers', C.receptionist.token)).body;
  check('an abandoned online purchase lapses after two days', list.some((x) => x.purchaser_email === 'al@example.com' && x.status === 'void'));
  // ── 7. Photos on body-chart findings ───────────────────────────────────────────────────────
  const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
  const mole = await call('POST', `/api/body-chart/patients/${O.patient}`, O.doctor.token, { body_view: 'front', region: 'left_forearm', finding_type: 'mole', size_mm: 5 });
  check('a file that is not an image is refused', (await call('POST', `/api/body-chart/findings/${mole.body.id}/photos`, O.doctor.token, { contentBase64: Buffer.from('not an image').toString('base64') })).status === 400);
  const ph1 = await call('POST', `/api/body-chart/findings/${mole.body.id}/photos`, O.doctor.token, { contentBase64: PNG, taken_on: new Date(Date.now() - 180 * 864e5).toISOString().slice(0, 10), caption: 'baseline' });
  const ph2 = await call('POST', `/api/body-chart/findings/${mole.body.id}/photos`, O.doctor.token, { contentBase64: `data:image/png;base64,${PNG}` });
  check(`photos are added to a finding (got ${ph1.status}/${ph2.status})`, ph1.status === 201 && ph2.status === 201 && ph1.body.mime_type === 'image/png');
  const stored = (await pool.query(`SELECT content_ciphertext FROM ${O.schema}.body_chart_photos WHERE id = $1`, [ph1.body.id])).rows[0];
  check('...stored encrypted', stored && !stored.content_ciphertext.startsWith('iVBOR'));
  const plist = await call('GET', `/api/body-chart/findings/${mole.body.id}/photos`, O.doctor.token);
  check('they are listed oldest first for comparison', plist.body.length === 2 && plist.body[0].id === ph1.body.id && plist.body[0].caption === 'baseline');
  const img = await fetch(`${BASE}/api/body-chart/photos/${ph2.body.id}`, { headers: { Authorization: `Bearer ${O.doctor.token}` } });
  const imgBuf = Buffer.from(await img.arrayBuffer());
  check('a photo is served back as the image', img.status === 200 && img.headers.get('content-type') === 'image/png' && imgBuf.slice(1, 4).toString() === 'PNG');
  const fl = (await call('GET', `/api/body-chart/patients/${O.patient}`, O.doctor.token)).body.findings.find((f) => f.id === mole.body.id);
  check('the finding shows its photo count', fl && fl.photo_count === 2);
  check('reception cannot see clinical photos', (await fetch(`${BASE}/api/body-chart/photos/${ph2.body.id}`, { headers: { Authorization: `Bearer ${O.receptionist.token}` } })).status === 403);
  check('another practice cannot see them', (await fetch(`${BASE}/api/body-chart/photos/${ph2.body.id}`, { headers: { Authorization: `Bearer ${C.doctor.token}` } })).status === 404);
  check('a photo can be removed', (await call('DELETE', `/api/body-chart/photos/${ph2.body.id}`, O.doctor.token)).status === 200
    && (await call('GET', `/api/body-chart/findings/${mole.body.id}/photos`, O.doctor.token)).body.length === 1);

  // ── 8. Emailing prescriptions ───────────────────────────────────────────────────────────────
  mails.length = 0;
  check('a bad address is refused', (await call('POST', '/api/prescriptions/email', C.doctor.token, { ids: [typed.body.id], to: 'nope' })).status === 400);
  const em = await call('POST', '/api/prescriptions/email', C.doctor.token, { ids: [typed.body.id, listed.body.id], to: 'dispensary@example.com', recipient: 'pharmacy', note: 'Please call when ready.' });
  const rxMail = mails.find((m) => m.to === 'dispensary@example.com');
  check(`prescriptions are emailed to the pharmacy as a PDF (got ${em.status})`, em.status === 200 && rxMail && rxMail.attachments[0].contentType === 'application/pdf'
    && rxMail.attachments[0].content.slice(0, 4).toString() === '%PDF' && !/Gui Pi Tang|Amoxicillin/.test(rxMail.html) && /call when ready/.test(rxMail.html));
  const em2 = await call('POST', '/api/prescriptions/email', C.doctor.token, { ids: [typed.body.id], to: 'patient@example.com', recipient: 'patient' });
  check('...or to the patient', em2.status === 200 && mails.some((m) => m.to === 'patient@example.com'));
  check('every email is audited', (await pool.query(`SELECT count(*)::int n FROM ${C.schema}.audit_logs WHERE resource_type = 'prescription' AND action_type = 'email'`)).rows[0].n === 2);
  check('another practice cannot email them', (await call('POST', '/api/prescriptions/email', D.doctor.token, { ids: [typed.body.id], to: 'x@example.com' })).status === 404);

  report();
})().catch(report);
