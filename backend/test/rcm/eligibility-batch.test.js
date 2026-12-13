// Overnight insurance eligibility checks for the next day's appointments, and dental benefits.
//
// A stub gateway plays Optum. Proves: "tomorrow" follows the practice's time zone; every insured
// patient booked that day is checked once (dental practices ask for service type 35); patients
// with missing details are listed as such, not sent; problems sort first; "Check now" only does
// what is left; the dental 271 becomes annual maximum, coverage by category, frequency limits and
// waiting periods; non-US practices are left out.

const path = require('path');
const crypto = require('crypto');

const BACKEND = path.join(__dirname, '..', '..');
process.env.PORT = process.env.TEST_PORT || '4898';
process.env.NODE_ENV = 'development';
process.env.AC_JWT_S = process.env.AC_JWT_S || crypto.randomBytes(48).toString('base64');
process.env.AC_TK_S = process.env.AC_TK_S || process.env.AC_JWT_S;
process.env.AC_IDX_K = process.env.AC_IDX_K || crypto.randomBytes(32).toString('base64');
process.env.AC_PW_BREACH_CHECK = 'false';
process.env.FRONTEND_URL = 'https://app.example.test';
delete process.env.AC_ADMIN_EMAIL; delete process.env.AC_ADMIN_PHONE;
const BASE = `http://127.0.0.1:${process.env.PORT}`;

const outbox = [];
const notify = require(path.join(BACKEND, 'services/notificationService.js'));
notify.sendEmail = async (to, subject, html) => { outbox.push({ to, subject, html }); return { sent: true }; };
const waSent = [];
notify.sendWhatsAppTo = async (phone, text) => { waSent.push({ phone, text }); };
const pool = require(path.join(BACKEND, 'db.js'));
const bcrypt = require(path.join(BACKEND, '..', 'node_modules', 'bcryptjs'));
const { provisionTenant } = require(path.join(BACKEND, 'services/tenantProvisioning.js'));
require(path.join(BACKEND, 'server.js'));

const results = [];
const check = (n, c) => results.push([n, !!c]);
const obj = (v) => v || {};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const api = async (method, url, token, body) => {
  const r = await fetch(BASE + '/api' + url, { method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await r.text(); let b = null; try { b = JSON.parse(t); } catch { b = t; }
  return { status: r.status, body: b };
};
const report = (err) => {
  let failed = 0;
  for (const [n, c] of results) { console.log(`  ${c ? 'ok  ' : 'FAIL'} ${n}`); if (!c) failed += 1; }
  if (err) { console.error(`\nSTOPPED: ${err.message || err}`); console.error(err); }
  else console.log(`\n${results.length - failed}/${results.length} checks passed.`);
  process.exit(err || failed ? 1 : 0);
};

const http = require('http');
(async () => {
  for (let i = 0; i < 40; i++) { try { await fetch(BASE + '/health'); break; } catch { await sleep(250); } }
  const B = require(path.join(BACKEND, 'services/eligibility/batch.js'));
  const D = require(path.join(BACKEND, 'services/eligibility/dentalBenefits.js'));

  // ── pure: tomorrow in the practice's time zone ──
  const at = new Date('2026-12-13T06:00:00Z'); // 01:00 in New York, 22:00 the day before in Los Angeles
  check('tomorrow follows the practice time zone', B.tomorrowIn('America/New_York', at) === '2026-12-14' && B.tomorrowIn('America/Los_Angeles', at) === '2026-12-13');

  const seen = [];
  const DENTAL = [
    { code: '1', name: 'Active Coverage', planCoverage: 'Dental PPO', serviceTypeCodes: ['35'] },
    { code: 'F', name: 'Limitations', serviceTypeCodes: ['35'], coverageLevelCode: 'IND', timeQualifierCode: '23', benefitAmount: '1500', inPlanNetworkIndicatorCode: 'Y' },
    { code: 'F', name: 'Limitations', serviceTypeCodes: ['35'], coverageLevelCode: 'IND', timeQualifierCode: '29', benefitAmount: '1100', inPlanNetworkIndicatorCode: 'Y' },
    { code: 'F', name: 'Limitations', serviceTypeCodes: ['35'], benefitAmount: '1500', timeQualifierCode: '23', inPlanNetworkIndicatorCode: 'N' },
    { code: 'C', name: 'Deductible', serviceTypeCodes: ['35'], coverageLevelCode: 'IND', timeQualifierCode: '23', benefitAmount: '50', inPlanNetworkIndicatorCode: 'Y' },
    { code: 'C', name: 'Deductible', serviceTypeCodes: ['35'], coverageLevelCode: 'IND', timeQualifierCode: '29', benefitAmount: '0', inPlanNetworkIndicatorCode: 'Y' },
    { code: 'A', name: 'Co-Insurance', serviceTypeCodes: ['41'], benefitPercent: '0', inPlanNetworkIndicatorCode: 'Y' },
    { code: 'A', name: 'Co-Insurance', serviceTypeCodes: ['25'], benefitPercent: '0.2', inPlanNetworkIndicatorCode: 'Y' },
    { code: 'A', name: 'Co-Insurance', serviceTypeCodes: ['36'], benefitPercent: '0.5', inPlanNetworkIndicatorCode: 'Y' },
    { code: 'A', name: 'Co-Insurance', serviceTypeCodes: ['38'], benefitPercent: '0.5', inPlanNetworkIndicatorCode: 'Y' },
    { code: 'F', name: 'Limitations', serviceTypeCodes: ['38'], timeQualifierCode: '32', benefitAmount: '2000', inPlanNetworkIndicatorCode: 'Y',
      additionalInformation: [{ description: 'Orthodontics covered to age 19' }] },
    { code: 'F', name: 'Limitations', serviceTypeCodes: ['41'], inPlanNetworkIndicatorCode: 'Y',
      compositeMedicalProcedureIdentifier: { productOrServiceIdQualifierCode: 'AD', procedureCode: 'D1110', description: 'Prophylaxis - adult' },
      benefitsServiceDelivery: [{ quantityQualifierCode: 'VS', quantity: '2', timePeriodQualifierCode: '23' }],
      benefitsDateInformation: { latestVisitOrConsultation: '20260611' } },
    { code: 'F', name: 'Limitations', serviceTypeCodes: ['23'], inPlanNetworkIndicatorCode: 'Y',
      compositeMedicalProcedureIdentifier: { procedureCode: 'D0210', description: 'Full mouth X-rays' },
      benefitsServiceDelivery: [{ quantity: '1', timePeriodQualifierCode: '21', numOfPeriods: '5' }] },
    { code: 'F', name: 'Limitations', serviceTypeCodes: ['36'], inPlanNetworkIndicatorCode: 'Y',
      additionalInformation: [{ description: '12 month waiting period applies to major services' }] },
  ];
  const stub = http.createServer((req, res) => {
    let data = ''; req.on('data', (c) => { data += c; });
    req.on('end', () => {
      const body = data ? JSON.parse(data) : {};
      seen.push({ url: req.url, body });
      res.setHeader('Content-Type', 'application/json');
      if (req.url === '/apip/auth/v2/token') return res.end(JSON.stringify({ access_token: 'tok-1', expires_in: 3600 }));
      const m = body.subscriber && body.subscriber.memberId;
      if (m === 'ACT123') return res.end(JSON.stringify({ controlNumber: body.controlNumber, payer: { name: 'Stub Dental' },
        planStatus: [{ statusCode: '1', status: 'Active Coverage', planDetails: 'Dental PPO', serviceTypeCodes: ['35'] }], benefitsInformation: DENTAL }));
      if (m === 'OLD456') return res.end(JSON.stringify({ planStatus: [{ statusCode: '6', status: 'Inactive' }], benefitsInformation: [{ code: '6', name: 'Inactive' }] }));
      res.statusCode = 400;
      return res.end(JSON.stringify({ errors: [{ description: 'Subscriber/Insured Not Found' }] }));
    });
  });
  await new Promise((r) => stub.listen(0, '127.0.0.1', r));
  const stubUrl = `http://127.0.0.1:${stub.address().port}`;

  // ── pure: the dental summary ──
  const dz = D.fromMedicalNetwork({ benefitsInformation: DENTAL });
  check('annual maximum: total and remaining, in network only', dz.annualMaximum.total === 1500 && dz.annualMaximum.remaining === 1100 && dz.annualMaximum.period === 'calendar year');
  const cat = (k) => dz.categories.find((c) => c.key === k) || {};
  check('coverage by category (100 / 80 / 50)', cat('preventive').coveragePercent === 100 && cat('restorative').coveragePercent === 80 && cat('crowns').coveragePercent === 50 && cat('crowns').group === 'major');
  check('orthodontics: lifetime max, coverage and age limit', dz.orthodontics.lifetimeMaximum === 2000 && dz.orthodontics.coveragePercent === 50 && /age 19/.test(dz.orthodontics.ageLimit));
  const f1 = dz.frequencies.find((f) => f.procedureCode === 'D1110') || {};
  const f2 = dz.frequencies.find((f) => f.procedureCode === 'D0210') || {};
  check(`frequency limits with last service date (got ${JSON.stringify(dz.frequencies)})`, f1.limit === '2 per calendar year' && f1.lastServiceDate === '2026-06-11' && f2.limit === '1 per 5 years');
  check('waiting period kept as the payer worded it', dz.waitingPeriods.length === 1 && /12 month/.test(dz.waitingPeriods[0]));
  check('dental deductible', dz.deductible.total === 50 && dz.deductible.remaining === 0);
  check('a medical-only answer has no dental summary', D.fromMedicalNetwork({ benefitsInformation: [{ code: '1', serviceTypeCodes: ['30'] }] }) === null);
  const av = D.fromAvaility({ benefits: [
    { type: '35', amounts: { maximums: { inNetwork: [{ level: 'Individual', amount: 1000, remaining: 400 }] } } },
    { type: '25', amounts: { coInsurance: { inNetwork: [{ level: 'Individual', amount: 20 }] } } },
  ] });
  check('Availity: annual maximum and category coverage', av.annualMaximum.remaining === 400 && av.categories[0].coveragePercent === 80);

  const RUN = crypto.randomBytes(3).toString('hex');
  const PW = 'A-Strong-Passphrase!23';
  const mk = async (label, roles) => {
    const t = await provisionTenant(pool, { name: `${label} ${RUN}` });
    const out = { t, T: t.tenant.schema_name };
    for (const role of roles) {
      const email = `${role}_${label}_${RUN}@example.com`.toLowerCase();
      const { rows: [u] } = await pool.query(`INSERT INTO public.users (id,email,first_name,last_name,role,status,password_hash,practice_id,created_at)
        VALUES (gen_random_uuid(),$1,'Ed','Batch',$2,'active',$3,$4,NOW()) RETURNING id`, [email, role, await bcrypt.hash(PW, 12), t.practiceId]);
      await pool.query(`INSERT INTO public.memberships (user_id, practice_id, role, status) VALUES ($1,$2,$3,'active') ON CONFLICT DO NOTHING`, [u.id, t.practiceId, role]);
      out[role] = { id: u.id, token: obj((await api('POST', '/auth/login', null, { email, password: PW })).body).token };
    }
    return out;
  };
  const A = await mk('Batch', ['admin', 'receptionist', 'doctor']);
  const E2 = await mk('Euro', ['admin']);
  await pool.query("UPDATE public.practices SET country = 'US', timezone = 'America/New_York', setup = jsonb_build_object('specialtyCodes', jsonb_build_array('dentistry')) WHERE id = $1", [A.t.practiceId]);
  await pool.query("UPDATE public.practices SET country = 'DE', timezone = 'Europe/Berlin' WHERE id = $1", [E2.t.practiceId]);
  await api('POST', '/clinic-settings', A.admin.token, { name: `Batch Clinic ${RUN}`, npi: '1234567893', country: 'US', address: '1 Main St' });
  const { rows: [payer] } = await pool.query(`INSERT INTO ${A.T}.insurance_payers (payer_id, name, electronic_payer_id, is_active) VALUES ('DEL', 'Stub Dental', '94276', true) RETURNING id`);
  const mkPatient = async (first, memberId, { dob = '1985-04-12', payerId = payer.id } = {}) => (await pool.query(
    `INSERT INTO ${A.T}.patients (id, first_name, last_name, mrn, date_of_birth, gender, insurance_id, insurance_payer_id)
     VALUES (gen_random_uuid(), $1, 'Batch', $2, $3, 'female', $4, $5) RETURNING id`, [first, `MRN-${first}-${RUN}`, dob, memberId, payerId])).rows[0].id;
  const pActive = await mkPatient('Ava', 'ACT123');
  const pOld = await mkPatient('Ola', 'OLD456');
  const pNoDob = await mkPatient('Nia', null); // payer on file, member ID missing
  const pCash = await mkPatient('Cal', null, { payerId: null });
  const pCancelled = await mkPatient('Cee', 'ACT123');
  const day = B.tomorrowIn('America/New_York');
  const appt = async (patient, time, extra = '') => pool.query(
    `INSERT INTO ${A.T}.appointments (id, patient_id, provider_id, appointment_type, status, start_time, end_time, duration_minutes ${extra ? ', cancelled_at' : ''})
     VALUES (gen_random_uuid(), $1, $2, 'Check-up', $3, $4::timestamp, $4::timestamp + interval '30 minutes', 30 ${extra ? ', now()' : ''})`,
    [patient, A.doctor.id, extra ? 'cancelled' : 'scheduled', `${day} ${time}`]);
  await appt(pActive, '09:00'); await appt(pActive, '15:00'); // two visits, one check
  await appt(pOld, '10:00'); await appt(pNoDob, '11:00'); await appt(pCash, '12:00'); await appt(pCancelled, '13:00', 'cancelled');

  // ── before the clearinghouse is connected ──
  const g0 = await api('GET', '/eligibility/batch', A.receptionist.token);
  check(`list defaults to tomorrow in the practice's zone (got ${obj(g0.body).date})`, g0.status === 200 && g0.body.date === day && g0.body.applicable === true && g0.body.clearinghouse === null);
  check('cancelled appointment left out; uninsured shown', g0.body.appointments.length === 5 && g0.body.appointments.some((r) => r.patientId === pCash && !r.insured));
  const p0 = await api('POST', '/eligibility/batch', A.receptionist.token, {});
  check(`run refused without a clearinghouse, saying where to connect it (got ${p0.status})`, p0.status === 409 && /Clearinghouse/.test(obj(p0.body).error));

  await pool.query(`INSERT INTO ${A.T}.vendor_integration_settings (vendor_type, is_enabled, client_id, client_secret, base_url, sandbox_mode, settings)
    VALUES ('optum', true, 'cid', 'csecret', $1, true, $2)`, [stubUrl, JSON.stringify({ token_path: '/apip/auth/v2/token' })]);

  // ── the nightly job ──
  const night = await B.runAll(pool, { practiceId: A.t.practiceId });
  check(`nightly job ran for the practice (got ${JSON.stringify(night)})`, night.practices === 1 && night.checked === 2 && night.problems === 2 && night.failed === 0);
  const sent = seen.filter((s) => s.url === '/medicalnetwork/eligibility/v3');
  check('dental practice asks for dental benefits (service type 35), one request per insured patient', sent.length === 2 && sent.every((s) => s.body.encounter.serviceTypeCodes[0] === '35' && s.body.encounter.dateOfService === day.replace(/-/g, '')));
  const g1 = await api('GET', '/eligibility/batch', A.receptionist.token);
  const rows = g1.body.appointments;
  check(`run recorded as overnight with totals (got ${JSON.stringify(g1.body.run)})`, g1.body.run && g1.body.run.trigger === 'nightly' && g1.body.run.totals.active === 1 && g1.body.run.totals.inactive === 1 && g1.body.run.totals.incomplete === 1);
  check(`problems first: inactive, then missing details; uninsured last (got ${rows.map((r) => r.check ? r.check.status : r.insured ? 'none' : 'cash').join(',')})`,
    rows[0].patientId === pOld && rows[0].check.status === 'inactive' && rows[1].patientId === pNoDob && rows[1].check.status === 'incomplete' && /member ID/.test(rows[1].check.message) && rows[rows.length - 1].patientId === pCash);
  const okRow = rows.find((r) => r.patientId === pActive);
  check('active patient carries the dental benefits for the desk', okRow.check.status === 'active' && okRow.check.coverage.dental.annualMaximum.remaining === 1100);
  check('both of the patient\'s visits show the same check', rows.filter((r) => r.patientId === pActive).every((r) => r.check && r.check.id === okRow.check.id));

  // ── "Check now" does only what is left ──
  const p1 = await api('POST', '/eligibility/batch', A.receptionist.token, {});
  const t1 = obj(obj(p1.body).totals);
  check(`manual run skips fresh results and retries only the incomplete one (got ${JSON.stringify(t1)})`, p1.status === 200 && t1.alreadyChecked === 2 && t1.checked === 0 && t1.incomplete === 1 && p1.body.run.trigger === 'manual' && p1.body.run.runBy === A.receptionist.id);
  check('no new payer requests for fresh results', seen.filter((s) => s.url === '/medicalnetwork/eligibility/v3').length === 2);
  check('clinicians can see the list but not start runs', (await api('GET', '/eligibility/batch', A.doctor.token)).status === 200 && (await api('POST', '/eligibility/batch', A.doctor.token, {})).status === 403);

  // ── other practices ──
  const ge = await api('GET', '/eligibility/batch', E2.admin.token);
  check('outside the US: not applicable, nothing listed', ge.status === 200 && ge.body.applicable === false && ge.body.appointments.length === 0);
  check('outside the US: a run is refused', (await api('POST', '/eligibility/batch', E2.admin.token, {})).status === 422);
  const nightAll = await B.runAll(pool, { practiceId: E2.t.practiceId });
  check('nightly job skips a non-US practice', nightAll.practices === 0 && nightAll.skipped === 1);
  check('cron endpoint needs the secret', (await fetch(`${BASE}/api/internal/cron/eligibility`)).status !== 200);

  stub.close();
  report();
})().catch((e) => report(e));
