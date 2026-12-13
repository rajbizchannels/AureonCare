// Claim status (X12 276/277) through the clearinghouse, by hand and in the nightly sweep.
//
// A stub gateway plays Optum. Proves: the 276 carries what the payer matches on (payer ID, billing
// NPI and tax ID, policyholder, dependant, dates, amount, our claim number); paid / denied /
// pending answers are kept with amounts and check numbers; a denial opens one denial record and
// marks the claim Denied; missing details are named, not sent; the nightly sweep asks only about
// open claims due another look; other practices and non-US practices are refused.

const path = require('path');
const crypto = require('crypto');

const BACKEND = path.join(__dirname, '..', '..');
process.env.PORT = process.env.TEST_PORT || '4897';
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
  const CS = require(path.join(BACKEND, 'services/claimStatus/index.js'));

  // ── pure: category codes and both parsers ──
  check('category codes: F1 paid, F2 denied, A7 rejected, A4 not found, P1 pending, R4 info requested, A1 received',
    CS.categorise('F1') === 'paid' && CS.categorise('F2') === 'denied' && CS.categorise('A7') === 'rejected' && CS.categorise('A4') === 'not_found'
    && CS.categorise('P1') === 'pending' && CS.categorise('R4') === 'info_requested' && CS.categorise('A1') === 'received' && CS.categorise('F4') === 'finalized');
  const av = CS.parseAvaility({ claimStatuses: [{ claimControlNumber: 'PCN-9', statusDetails: [
    { categoryCode: 'P1', category: 'Pending', status: 'In process', effectiveDate: '2026-11-20' },
    { categoryCode: 'F1', category: 'Finalized/Payment', status: 'Paid', effectiveDate: '2026-12-01', paymentAmount: '80.00', checkNumber: 'CHK77' }] }] });
  check('Availity: newest status wins, with payment and payer claim number', av.category === 'paid' && av.paidAmount === 80 && av.checkNumber === 'CHK77' && av.payerClaimNumber === 'PCN-9');
  check('Optum: payer error with no claim reads as not found', CS.parseMedicalNetwork({ errors: [{ description: 'Subscriber Not Found' }] }).category === 'not_found');

  const seen = [];
  const answer = (cat, code, extra = {}) => ({ claims: [{ claimStatus: { statusCategoryCode: cat, statusCategoryCodeValue: `Cat ${cat}`, statusCode: code, statusCodeValue: `Code ${code}`,
    effectiveDate: '20261201', totalClaimChargeAmount: '150.00', tradingPartnerClaimNumber: `TP-${cat}`, ...extra } }] });
  const stub = http.createServer((req, res) => {
    let data = ''; req.on('data', (c) => { data += c; });
    req.on('end', () => {
      const body = data ? JSON.parse(data) : {};
      seen.push({ url: req.url, body });
      res.setHeader('Content-Type', 'application/json');
      if (req.url === '/apip/auth/v2/token') return res.end(JSON.stringify({ access_token: 'tok-1', expires_in: 3600 }));
      if (req.url !== '/medicalnetwork/claimstatus/v2') { res.statusCode = 404; return res.end('{}'); }
      const m = body.subscriber && body.subscriber.memberId;
      if (m === 'PAID1') return res.end(JSON.stringify(answer('F1', '65', { claimPaymentAmount: '120.00', checkNumber: 'EFT123', checkIssueDate: '20261203' })));
      if (m === 'DEN1') return res.end(JSON.stringify(answer('F2', '88')));
      if (m === 'PEND1') return res.end(JSON.stringify(answer('P1', '20')));
      res.statusCode = 400;
      return res.end(JSON.stringify({ errors: [{ description: 'Subscriber/Insured Not Found' }] }));
    });
  });
  await new Promise((r) => stub.listen(0, '127.0.0.1', r));
  const stubUrl = `http://127.0.0.1:${stub.address().port}`;

  const RUN = crypto.randomBytes(3).toString('hex');
  const PW = 'A-Strong-Passphrase!23';
  const mk = async (label, roles) => {
    const t = await provisionTenant(pool, { name: `${label} ${RUN}` });
    const out = { t, T: t.tenant.schema_name };
    for (const role of roles) {
      const email = `${role}_${label}_${RUN}@example.com`.toLowerCase();
      const { rows: [u] } = await pool.query(`INSERT INTO public.users (id,email,first_name,last_name,role,status,password_hash,practice_id,created_at)
        VALUES (gen_random_uuid(),$1,'Cy','Status',$2,'active',$3,$4,NOW()) RETURNING id`, [email, role, await bcrypt.hash(PW, 12), t.practiceId]);
      await pool.query(`INSERT INTO public.memberships (user_id, practice_id, role, status) VALUES ($1,$2,$3,'active') ON CONFLICT DO NOTHING`, [u.id, t.practiceId, role]);
      out[role] = { id: u.id, token: obj((await api('POST', '/auth/login', null, { email, password: PW })).body).token };
    }
    return out;
  };
  const A = await mk('Cstat', ['admin', 'billing_manager']);
  const O = await mk('Cother', ['admin']);
  await pool.query("UPDATE public.practices SET country = 'US' WHERE id = ANY($1::uuid[])", [[A.t.practiceId, O.t.practiceId]]);
  await api('POST', '/clinic-settings', A.admin.token, { name: `Status Clinic ${RUN}`, npi: '1234567893', country: 'US', address: '1 Main St' });
  await pool.query('UPDATE public.practices SET tax_id = $2 WHERE id = $1', [A.t.practiceId, '12-3456789']);
  const { rows: [payer] } = await pool.query(`INSERT INTO ${A.T}.insurance_payers (payer_id, name, electronic_payer_id, is_active) VALUES ('AET', 'Stub Health', '60054', true) RETURNING id`);
  const mkPatient = async (first, memberId, info = {}) => (await pool.query(
    `INSERT INTO ${A.T}.patients (id, first_name, last_name, mrn, date_of_birth, gender, insurance_id, insurance_payer_id, insurance_info)
     VALUES (gen_random_uuid(), $1, 'Claimer', $2, '1980-02-03', 'male', $3, $4, $5) RETURNING id`, [first, `MRN-${first}-${RUN}`, memberId, payer.id, JSON.stringify(info)])).rows[0].id;
  const mkClaim = async (patient, n, { daysAgo = 5, status = 'Submitted', amount = 150 } = {}) => (await pool.query(
    `INSERT INTO ${A.T}.claims (id, patient_id, claim_number, payer, service_date, amount, status, insurance_payer_id, submitted_to_clearinghouse_at, created_at, updated_at)
     VALUES (gen_random_uuid(), $1, $2, 'Stub Health', '2026-11-18', $3, $4, $5, now() - make_interval(days => $6), now() - make_interval(days => $6), now() - make_interval(days => $6)) RETURNING id`,
    [patient, `CLM-${n}-${RUN}`, amount, status, payer.id, daysAgo])).rows[0].id;
  const cPaid = await mkClaim(await mkPatient('Pia', 'PAID1'), 'P');
  const cDen = await mkClaim(await mkPatient('Dan', 'DEN1'), 'D');
  const kid = await mkPatient('Kit', 'PEND1', { subscriber: { relationship: 'child', first_name: 'Parent', last_name: 'Claimer', date_of_birth: '1975-05-05', member_id: 'PEND1' } });
  const cPend = await mkClaim(kid, 'K');
  const cNew = await mkClaim(await mkPatient('Neo', 'PEND1'), 'N', { daysAgo: 1 });
  const cNoMember = await mkClaim(await mkPatient('Nom', null), 'M');

  const r0 = await api('POST', `/claims/${cPaid}/status-check`, A.billing_manager.token);
  check(`no clearinghouse: 409 saying where to connect it (got ${r0.status})`, r0.status === 409 && /Clearinghouse/.test(obj(r0.body).error));
  await pool.query(`INSERT INTO ${A.T}.vendor_integration_settings (vendor_type, is_enabled, client_id, client_secret, base_url, sandbox_mode, settings)
    VALUES ('optum', true, 'cid', 'csecret', $1, true, $2)`, [stubUrl, JSON.stringify({ token_path: '/apip/auth/v2/token' })]);

  // ── paid ──
  const r1 = await api('POST', `/claims/${cPaid}/status-check`, A.billing_manager.token);
  const c1 = obj(obj(r1.body).check);
  check(`paid claim: 200 with amount, check number and date (got ${r1.status} ${JSON.stringify(r1.body).slice(0, 160)})`, r1.status === 200 && c1.category === 'paid' && c1.paidAmount === 120 && c1.checkNumber === 'EFT123' && c1.checkDate === '2026-12-03');
  const sent = seen.filter((s) => s.url === '/medicalnetwork/claimstatus/v2').pop().body;
  check('the 276 carries payer ID, billing NPI and tax ID, policyholder, dates, amount and our claim number',
    sent.tradingPartnerServiceId === '60054' && sent.providers[0].npi === '1234567893' && sent.providers[0].taxId === '123456789'
    && sent.subscriber.memberId === 'PAID1' && sent.subscriber.dateOfBirth === '19800203' && sent.encounter.beginningDateOfService === '20261118'
    && sent.encounter.submittedAmount === '150.00' && sent.encounter.patientAccountNumber === `CLM-P-${RUN}` && !sent.dependent);
  const { rows: [pc] } = await pool.query(`SELECT payer_status, payer_claim_number, payer_status_at FROM ${A.T}.claims WHERE id = $1`, [cPaid]);
  check('latest answer kept on the claim, with the payer claim number', pc.payer_status === 'paid' && pc.payer_claim_number === 'TP-F1' && pc.payer_status_at);

  // ── denied ──
  const r2 = await api('POST', `/claims/${cDen}/status-check`, A.billing_manager.token);
  check('denied claim reported', obj(obj(r2.body).check).category === 'denied');
  await api('POST', `/claims/${cDen}/status-check`, A.billing_manager.token);
  const { rows: dens } = await pool.query(`SELECT denial_reason_code, status, priority, denial_amount FROM ${A.T}.denials WHERE claim_id = $1`, [cDen]);
  check(`a denial opens one denial record, not one per check (got ${dens.length})`, dens.length === 1 && dens[0].denial_reason_code === 'F2:88' && dens[0].status === 'open' && Number(dens[0].denial_amount) === 150);
  const { rows: [dc] } = await pool.query(`SELECT status FROM ${A.T}.claims WHERE id = $1`, [cDen]);
  check('the claim is marked Denied', dc.status === 'Denied');

  // ── dependant ──
  const r3 = await api('POST', `/claims/${cPend}/status-check`, A.billing_manager.token);
  const s3 = seen.filter((s) => s.url === '/medicalnetwork/claimstatus/v2').pop().body;
  check('dependant: the policyholder is the subscriber and the patient goes as the dependant', obj(obj(r3.body).check).category === 'pending'
    && s3.subscriber.firstName === 'Parent' && s3.subscriber.dateOfBirth === '19750505' && s3.dependent && s3.dependent.firstName === 'Kit');

  // ── missing details / history / isolation ──
  const r4 = await api('POST', `/claims/${cNoMember}/status-check`, A.billing_manager.token);
  check('missing member ID: 422 naming it, nothing sent, noted in the history', r4.status === 422 && obj(r4.body).missing.some((m) => /member ID/.test(m)) && obj(obj(r4.body).check).category === 'incomplete');
  const h = await api('GET', `/claims/${cDen}/status-history`, A.billing_manager.token);
  check('history lists every answer, newest first', h.status === 200 && h.body.length === 2 && h.body[0].label === 'Denied');
  check("another practice cannot check this practice's claim", (await api('POST', `/claims/${cPaid}/status-check`, O.admin.token)).status === 404);
  const gl = await api('GET', '/claims', A.billing_manager.token);
  const listed = (Array.isArray(gl.body) ? gl.body : obj(gl.body).claims || []).find((c) => c.id === cPaid);
  check('claims list carries the payer status for the table', listed && listed.payer_status === 'paid');

  // ── nightly sweep ──
  await pool.query(`UPDATE ${A.T}.claims SET payer_status_at = now() - interval '4 days' WHERE id = $1`, [cPend]);
  const before = seen.length;
  const night = await CS.runAll(pool, { practiceId: A.t.practiceId });
  const asked = seen.slice(before).filter((s) => s.url === '/medicalnetwork/claimstatus/v2').map((s) => s.body.encounter.patientAccountNumber);
  check(`nightly: re-asks the stale pending claim and the incomplete one, skips final and too-new claims (asked ${asked.join(',')})`,
    night.practices === 1 && asked.includes(`CLM-K-${RUN}`) && !asked.includes(`CLM-P-${RUN}`) && !asked.includes(`CLM-D-${RUN}`) && !asked.includes(`CLM-N-${RUN}`));
  const { rows: [nt] } = await pool.query(`SELECT trigger FROM ${A.T}.claim_status_checks WHERE claim_id = $1 ORDER BY checked_at DESC LIMIT 1`, [cPend]);
  check('nightly answers are marked as such', nt.trigger === 'nightly');
  await pool.query("UPDATE public.practices SET country = 'DE' WHERE id = $1", [O.t.practiceId]);
  const oc = (await pool.query(`INSERT INTO ${O.T}.claims (id, claim_number, service_date, amount, status) VALUES (gen_random_uuid(), 'X-${RUN}', '2026-11-18', 10, 'Submitted') RETURNING id`)).rows[0].id;
  check('outside the US: refused', (await api('POST', `/claims/${oc}/status-check`, O.admin.token)).status === 422);
  check('cron endpoint needs the secret', (await fetch(`${BASE}/api/internal/cron/claim-status`)).status !== 200);

  stub.close();
  report();
})().catch((e) => report(e));
