// Clearinghouse vendors: Optum, Availity and SSI Group, one selected per practice.
//
// Proves: saving Availity settings seals the client secret at rest and never returns it; the
// Availity connection test hits only the token endpoint (axios mocked) and reports refused
// credentials; tokens are cached; switching the selected clearinghouse switches the others off
// and changes which client eligibility uses (a stub gateway plays Optum and Availity); SSI
// Group's fields are validated (format on save, completeness on test) and its password sealed;
// with SSI selected eligibility is refused and the 837 carries SSI's submitter ID; non-admins
// get 403 on every write and test.

const path = require('path');
const crypto = require('crypto');
const http = require('http');

const BACKEND = path.join(__dirname, '..', '..');
process.env.PORT = process.env.TEST_PORT || '4931';
process.env.NODE_ENV = 'development';
process.env.AC_JWT_S = process.env.AC_JWT_S || crypto.randomBytes(48).toString('base64');
process.env.AC_TK_S = process.env.AC_TK_S || process.env.AC_JWT_S;
process.env.AC_IDX_K = process.env.AC_IDX_K || crypto.randomBytes(32).toString('base64');
process.env.AC_PW_BREACH_CHECK = 'false';
delete process.env.AC_ADMIN_EMAIL; delete process.env.AC_ADMIN_PHONE;
const BASE = `http://127.0.0.1:${process.env.PORT}`;

const notify = require(path.join(BACKEND, 'services/notificationService.js'));
notify.sendEmail = async () => ({ sent: true });
notify.sendWhatsAppTo = async () => {};
const axios = require('axios'); // the same instance the vendor clients use
const pool = require(path.join(BACKEND, 'db.js'));
const bcrypt = require(path.join(BACKEND, '..', 'node_modules', 'bcryptjs'));
const { provisionTenant } = require(path.join(BACKEND, 'services/tenantProvisioning.js'));
const { makeTenantDb } = require(path.join(BACKEND, 'db/requestTenantDb.js'));
const { vendorsFor } = require(path.join(BACKEND, 'services/vendorIntegrations'));
require(path.join(BACKEND, 'server.js'));
// A fake SFTP server for SSI Group: records sign-ins and files, and can be told to refuse.
const SsiGroupService = require(path.join(BACKEND, 'services/vendorIntegrations/ssiGroupService.js'));
const sftpLog = { connects: [], files: {}, refuse: false };
SsiGroupService._SftpClient = class {
  async connect(o) { sftpLog.connects.push({ host: o.host, port: o.port, username: o.username, password: o.password }); if (sftpLog.refuse) throw new Error('All configured authentication methods failed'); }
  async list(dir) { return [{ name: 'x', dir }]; }
  async put(buf, p) { sftpLog.files[p] = buf.toString('utf8'); }
  async rename(a, b) { sftpLog.files[b] = sftpLog.files[a]; delete sftpLog.files[a]; }
  async end() {}
};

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

// ── axios mock for Availity's real host: the connection test must only touch the token endpoint ──
const AV_HOST = 'https://api.availity.com';
const mocked = [];
const realPost = axios.post.bind(axios);
const realRequest = axios.request.bind(axios);
const GOOD_SECRET = `av-secret-${crypto.randomBytes(4).toString('hex')}`;
axios.post = async (url, data, cfg) => {
  if (!String(url).startsWith(AV_HOST)) return realPost(url, data, cfg);
  const form = Object.fromEntries(new URLSearchParams(String(data)));
  mocked.push({ url, form });
  if (url === `${AV_HOST}/availity/v1/token` && form.grant_type === 'client_credentials' && form.client_secret === GOOD_SECRET) {
    return { status: 200, data: { access_token: 'av-mock-token', expires_in: 300 } };
  }
  const e = new Error('Request failed with status code 401'); e.response = { status: 401, data: { error: 'invalid_client' } }; throw e;
};
axios.request = async (cfg) => {
  if (String(cfg.url).startsWith(AV_HOST)) { mocked.push({ url: cfg.url, method: cfg.method }); throw new Error('unexpected Availity API call'); }
  return realRequest(cfg);
};

(async () => {
  for (let i = 0; i < 40; i++) { try { await fetch(BASE + '/health'); break; } catch { await sleep(250); } }

  // Stub gateway: plays Optum (token + eligibility v3) and Availity (token + coverages).
  const seen = [];
  const stub = http.createServer((req, res) => {
    let raw = ''; req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      const isForm = /urlencoded/.test(req.headers['content-type'] || '');
      let body = {};
      try { body = isForm ? Object.fromEntries(new URLSearchParams(raw)) : (raw ? JSON.parse(raw) : {}); } catch { body = {}; }
      seen.push({ method: req.method, url: req.url, body, auth: req.headers.authorization });
      res.setHeader('Content-Type', 'application/json');
      if (req.url === '/apip/auth/v2/token') return res.end(JSON.stringify({ access_token: 'optum-tok', expires_in: 3600 }));
      if (req.url === '/medicalnetwork/eligibility/v3') {
        return res.end(JSON.stringify({ planStatus: [{ statusCode: '1', status: 'Active Coverage', planDetails: 'Optum Plan' }], benefitsInformation: [{ code: '1' }] }));
      }
      if (req.url === '/availity/v1/token') return res.end(JSON.stringify({ access_token: 'av-tok', expires_in: 300 }));
      if (req.headers.authorization !== 'Bearer av-tok') { res.statusCode = 401; return res.end('{}'); }
      const active = { id: 'cov-1', statusCode: '4', status: 'Complete', payer: { name: 'Stub Health' },
        plans: [{ statusCode: '1', status: 'Active Coverage', groupNumber: 'AV-GRP', groupName: 'Availity Gold', coverageStartDate: '2026-01-01T00:00:00.000+0000',
          benefits: [{ type: '30', name: 'Health Benefit Plan Coverage', amounts: {
            coPayment: { inNetwork: [{ amount: '25.00', level: 'Individual' }] },
            coInsurance: { inNetwork: [{ amount: '20' }] },
            deductibles: { inNetwork: [{ amount: '3000.00', remaining: '2500.00', level: 'Family' }, { amount: '1000.00', remaining: '750.00', level: 'Individual' }] },
            outOfPocket: { inNetwork: [{ amount: '5000.00', remaining: '4200.00', level: 'Individual' }] } } }] }] };
      if (req.method === 'POST' && req.url === '/availity/development-partner/v1/coverages') {
        if (body.memberId === 'POLL1') return res.end(JSON.stringify({ id: 'cov-2', statusCode: '0', status: 'In Progress' }));
        return res.end(JSON.stringify(active));
      }
      if (req.method === 'GET' && req.url === '/availity/development-partner/v1/coverages/cov-2') return res.end(JSON.stringify({ ...active, id: 'cov-2' }));
      if (req.method === 'POST' && req.url === '/availity/development-partner/v1/service-reviews') {
        if (/DENYME/.test(JSON.stringify(body))) { res.statusCode = 400; return res.end(JSON.stringify({ validationMessages: [{ errorMessage: 'Procedure code is not valid for this payer' }] })); }
        return res.end(JSON.stringify({ id: 'sr-1', statusCode: '0', status: 'In Progress' }));
      }
      if (req.method === 'GET' && req.url === '/availity/development-partner/v1/service-reviews/sr-1') {
        return res.end(JSON.stringify({ id: 'sr-1', statusCode: '4', status: 'Certified', certificationActionCode: 'A1', certificationNumber: 'AUTH777' }));
      }
      res.statusCode = 404; return res.end('{}');
    });
  });
  await new Promise((r) => stub.listen(0, '127.0.0.1', r));
  const stubUrl = `http://127.0.0.1:${stub.address().port}`;

  const RUN = crypto.randomBytes(3).toString('hex');
  const PW = 'A-Strong-Passphrase!23';
  const t = await provisionTenant(pool, { name: `Clearinghouse ${RUN}` });
  const T = t.tenant.schema_name;
  const users = {};
  for (const role of ['admin', 'receptionist', 'billing_manager']) {
    const email = `${role}_ch_${RUN}@example.com`;
    const { rows: [u] } = await pool.query(`INSERT INTO public.users (id,email,first_name,last_name,role,status,password_hash,practice_id,created_at)
      VALUES (gen_random_uuid(),$1,'Cee','House',$2,'active',$3,$4,NOW()) RETURNING id`, [email, role, await bcrypt.hash(PW, 12), t.practiceId]);
    await pool.query(`INSERT INTO public.memberships (user_id, practice_id, role, status) VALUES ($1,$2,$3,'active') ON CONFLICT DO NOTHING`, [u.id, t.practiceId, role]);
    users[role] = { id: u.id, token: obj((await api('POST', '/auth/login', null, { email, password: PW })).body).token };
  }
  const A = users.admin.token; const R = users.receptionist.token;
  const fakeReq = () => ({ tenant: { schemaName: T }, db: makeTenantDb(pool, T) });
  const raw = async (vendor) => (await pool.query(`SELECT * FROM ${T}.vendor_integration_settings WHERE vendor_type = $1`, [vendor])).rows[0];

  // ── non-admins: 403 on every write and test ──
  for (const role of ['receptionist', 'billing_manager']) {
    const tok = users[role].token;
    const s = await api('POST', '/vendor-integration-settings/availity', tok, { client_id: 'x', client_secret: 'y' });
    const tg = await api('PATCH', '/vendor-integration-settings/availity/toggle', tok, { is_enabled: true });
    const ts = await api('POST', '/vendor-integration-settings/availity/test', tok);
    const ss = await api('POST', '/vendor-integration-settings/ssi_group', tok, { username: 'u' });
    check(`${role}: 403 on save / toggle / test / SSI save (got ${s.status}/${tg.status}/${ts.status}/${ss.status})`,
      [s, tg, ts, ss].every((r) => r.status === 403));
  }
  check('nothing was stored by the refused writes', !(await raw('availity')) && !(await raw('ssi_group')));
  check('an unknown vendor type is refused (400)', (await api('POST', '/vendor-integration-settings/acme', A, { client_id: 'x' })).status === 400);

  // ── Availity: save seals the secret ──
  const sv = await api('POST', '/vendor-integration-settings/availity', A, { client_id: 'av-client', client_secret: GOOD_SECRET, sandbox_mode: true });
  const row = await raw('availity');
  check(`admin saves Availity (got ${sv.status})`, sv.status === 200);
  check('THE CLIENT SECRET IS SEALED AT REST (enc:v1:, not the plain value)', row && /^enc:v1:/.test(row.client_secret) && !row.client_secret.includes(GOOD_SECRET));
  check('the response never carries the secret, only has_client_secret', obj(sv.body).has_client_secret === true && !('client_secret' in obj(sv.body)) && !JSON.stringify(sv.body).includes(GOOD_SECRET));
  const listed = await api('GET', '/vendor-integration-settings', A);
  check('the settings list does not leak it either', listed.status === 200 && !JSON.stringify(listed.body).includes(GOOD_SECRET));
  const blank = await api('POST', '/vendor-integration-settings/availity', A, { client_id: 'av-client', client_secret: '' });
  check('saving with a blank secret keeps the stored one', blank.status === 200 && (await raw('availity')).client_secret === row.client_secret);

  // ── Availity: connection test (mocked token endpoint) ──
  mocked.length = 0;
  const tc = await api('POST', '/vendor-integration-settings/availity/test', A);
  check(`connection test succeeds against the token endpoint (got ${tc.status} ${JSON.stringify(tc.body).slice(0, 100)})`, tc.status === 200 && obj(tc.body).success === true);
  check('the test called ONLY the token endpoint, as a client-credentials form post with the opened secret',
    mocked.length === 1 && mocked[0].url === `${AV_HOST}/availity/v1/token` && mocked[0].form.client_id === 'av-client' && mocked[0].form.client_secret === GOOD_SECRET);
  check('the result is recorded on the settings row', (await raw('availity')).test_status === 'success');
  await api('POST', '/vendor-integration-settings/availity', A, { client_secret: 'wrong-secret' });
  const bad = await api('POST', '/vendor-integration-settings/availity/test', A);
  check('wrong credentials: the test fails and says so', obj(bad.body).success === false && /refused/i.test(obj(bad.body).message || ''));
  await api('POST', '/vendor-integration-settings/availity', A, { client_secret: GOOD_SECRET });
  mocked.length = 0;
  const avClient = (await vendorsFor(fakeReq())).clientForTest('availity');
  await avClient.getToken(); await avClient.getToken();
  check('tokens are cached: two getToken() calls, one token request', mocked.length === 1);

  // ── eligibility follows the selected clearinghouse ──
  await pool.query("UPDATE public.practices SET country = 'US' WHERE id = $1", [t.practiceId]);
  await api('POST', '/clinic-settings', A, { name: `CH Clinic ${RUN}`, npi: '1234567893', country: 'US', address: '1 Main St' });
  const { rows: [payer] } = await pool.query(`INSERT INTO ${T}.insurance_payers (payer_id, name, electronic_payer_id, is_active) VALUES ('STB','Stub Health','87726',true) RETURNING id`);
  const mkPatient = async (memberId, first) => (await pool.query(
    `INSERT INTO ${T}.patients (id, first_name, last_name, mrn, date_of_birth, gender, insurance_id, insurance_payer_id)
     VALUES (gen_random_uuid(), $1, 'Lopez', $2, '1985-04-12', 'female', $3, $4) RETURNING id`, [first, `MRN-${first}-${RUN}`, memberId, payer.id])).rows[0].id;
  const pat = await mkPatient('ACT123', 'Maria');

  await pool.query(`INSERT INTO ${T}.vendor_integration_settings (vendor_type, is_enabled, client_id, client_secret, base_url, sandbox_mode, settings)
    VALUES ('optum', true, 'cid', 'csecret', $1, true, $2)`, [stubUrl, JSON.stringify({ token_path: '/apip/auth/v2/token' })]);
  const e1 = await api('POST', '/eligibility/check', R, { patientId: pat, serviceDate: '2026-11-25' });
  check(`Optum selected: eligibility goes to Optum (got ${e1.status})`, e1.status === 200 && seen.some((s) => s.url === '/medicalnetwork/eligibility/v3')
    && !seen.some((s) => /coverages/.test(s.url)));

  // Point Availity at the stub (base_url is written directly: the API only accepts public https).
  await pool.query(`UPDATE ${T}.vendor_integration_settings SET base_url = $1 WHERE vendor_type = 'availity'`, [stubUrl]);
  const sw = await api('PATCH', '/vendor-integration-settings/availity/toggle', A, { is_enabled: true });
  check(`admin switches the clearinghouse to Availity (got ${sw.status})`, sw.status === 200 && obj(sw.body).is_enabled === true);
  check('SWITCHING ON AVAILITY SWITCHED OPTUM OFF (one clearinghouse)', (await raw('optum')).is_enabled === false);
  const ch = (await vendorsFor(fakeReq())).clearinghouse();
  check('the selected clearinghouse is Availity', ch && ch.type === 'availity' && ch.client.constructor.name === 'AvailityService');

  seen.length = 0;
  const e2 = await api('POST', '/eligibility/check', R, { patientId: pat, serviceDate: '2026-11-25', serviceType: '98' });
  const c2 = obj(obj(e2.body).check);
  const cov = seen.find((s) => s.method === 'POST' && s.url === '/availity/development-partner/v1/coverages');
  check(`ELIGIBILITY NOW USES AVAILITY (got ${e2.status} ${JSON.stringify(e2.body).slice(0, 120)})`, e2.status === 200 && cov && !seen.some((s) => /medicalnetwork/.test(s.url)));
  check('the coverage request carries payer ID, NPI, member, name, DOB, service type and date (sandbox prefix)', cov
    && cov.body.payerId === '87726' && cov.body.providerNpi === '1234567893' && cov.body.memberId === 'ACT123'
    && cov.body.patientLastName === 'Lopez' && cov.body.patientBirthDate === '1985-04-12' && cov.body.serviceType === '98' && cov.body.asOfDate === '2026-11-25');
  check("Availity's reply is summarised: active, group, plan, start date", c2.status === 'active' && c2.coverage.groupNumber === 'AV-GRP'
    && c2.coverage.planName === 'Availity Gold' && c2.coverage.coverageStart === '2026-01-01');
  check(`Availity benefit amounts are mapped: copay, coinsurance, individual deductible and out-of-pocket (got ${JSON.stringify({ c: c2.coverage.copay, i: c2.coverage.coinsurancePercent, d: c2.coverage.deductible, o: c2.coverage.outOfPocket })})`,
    c2.coverage.copay === 25 && c2.coverage.coinsurancePercent === 20 && c2.coverage.deductible && c2.coverage.deductible.total === 1000
    && c2.coverage.deductible.remaining === 750 && c2.coverage.outOfPocket && c2.coverage.outOfPocket.remaining === 4200);
  const { rows: logs } = await pool.query(`SELECT vendor_type FROM ${T}.vendor_transaction_log WHERE transaction_type = 'eligibility_check' ORDER BY created_at`);
  check('transactions are logged under the vendor that handled them', logs.map((l) => l.vendor_type).join(',') === 'optum,availity');
  const poll = await mkPatient('POLL1', 'Pia');
  const e3 = await api('POST', '/eligibility/check', R, { patientId: poll, serviceDate: '2026-11-25' });
  check('an in-progress coverage is polled until complete', obj(obj(e3.body).check).status === 'active'
    && seen.some((s) => s.method === 'GET' && s.url.endsWith('/coverages/cov-2')));

  // ── prior authorisation through Availity (278 service review) ──
  seen.length = 0;
  const PA = users.billing_manager.token;
  const pa1 = await api('POST', '/preapprovals', PA, { patient_id: pat, insurance_payer_id: payer.id, requested_service: 'MRI lumbar spine',
    service_start_date: '2026-12-15', diagnosis_codes: ['M54.50'], procedure_codes: [{ code: '72148', quantity: 1 }], submitToClearinghouse: true });
  const sr = seen.find((x) => x.method === 'POST' && x.url === '/availity/development-partner/v1/service-reviews');
  check(`PRE-AUTH GOES TO AVAILITY AS A SERVICE REVIEW (got ${pa1.status} ${JSON.stringify(pa1.body).slice(0, 160)})`, pa1.status === 201 && Boolean(sr) && !seen.some((x) => /medicalnetwork/.test(x.url)));
  check('the review carries payer, member, dates, diagnosis and procedure', sr && sr.body.payer.id === '87726' && sr.body.subscriber.memberId === 'ACT123'
    && sr.body.fromDate === '2026-12-15' && sr.body.diagnoses[0].code === 'M5450' && sr.body.procedures[0].code === '72148');
  check(`Availity's certification comes back on the pre-approval: approved, with the authorisation number (got ${obj(pa1.body).status} / ${obj(pa1.body).authorization_number})`,
    obj(pa1.body).status === 'Approved' && obj(pa1.body).authorization_number === 'AUTH777' && obj(pa1.body).clearinghouse_status === 'approved');
  const pa2 = await api('POST', '/preapprovals', PA, { patient_id: pat, insurance_payer_id: payer.id, requested_service: 'Bad code',
    service_start_date: '2026-12-15', procedure_codes: ['DENYME'], submitToClearinghouse: true });
  check(`a refused review keeps the pre-approval and says why (got ${pa2.status} ${obj(pa2.body).clearinghouse_error})`, pa2.status === 201 && /not valid/.test(obj(pa2.body).clearinghouse_error || '') && obj(pa2.body).status !== 'Approved');

  // ── SSI Group ──
  const v1 = await api('POST', '/vendor-integration-settings/ssi_group', A, { settings: { submitter_id: 'bad id!' } });
  check(`SSI: a malformed submitter ID is refused (got ${v1.status})`, v1.status === 400 && /Submitter ID/.test(obj(v1.body).error));
  const v2 = await api('POST', '/vendor-integration-settings/ssi_group', A, { settings: { submitter_id: 'SUB123', sftp_port: 70000 } });
  check('SSI: an out-of-range SFTP port is refused', v2.status === 400 && /port/.test(obj(v2.body).error));
  const v3 = await api('POST', '/vendor-integration-settings/ssi_group', A, { settings: { submitter_id: 'SUB123', sftp_host: 'https://x/y' } });
  check('SSI: an SFTP host with a scheme/path is refused', v3.status === 400 && /host/.test(obj(v3.body).error));
  const v4 = await api('POST', '/vendor-integration-settings/ssi_group', A, { username: 'ssi-user', sandbox_mode: true, settings: { submitter_id: 'SUB123', sftp_host: 'sftp.ssigroup.example', sftp_port: 22 } });
  check(`SSI: a valid partial save is accepted (got ${v4.status})`, v4.status === 200);
  const t1 = await api('POST', '/vendor-integration-settings/ssi_group/test', A);
  check('SSI test with no password: fails naming it', obj(t1.body).success === false && /Password is missing/.test(obj(t1.body).message));
  const SSI_PW = `ssi-pw-${RUN}`;
  await api('POST', '/vendor-integration-settings/ssi_group', A, { password: SSI_PW });
  const ssiRow = await raw('ssi_group');
  check('SSI password is sealed at rest', /^enc:v1:/.test(ssiRow.password) && !ssiRow.password.includes(SSI_PW));
  check('SSI settings were merged, not replaced', ssiRow.settings.submitter_id === 'SUB123' && ssiRow.settings.sftp_host === 'sftp.ssigroup.example');
  const v5 = await api('POST', '/vendor-integration-settings/ssi_group', A, { settings: { receiver_id: 'bad id!' } });
  check('SSI: a malformed receiver ID is refused', v5.status === 400 && /Receiver ID/.test(obj(v5.body).error));
  const v6 = await api('POST', '/vendor-integration-settings/ssi_group', A, { settings: { sftp_dir: '../etc' } });
  check('SSI: an upload folder that climbs out is refused', v6.status === 400 && /Upload folder/.test(obj(v6.body).error));
  sftpLog.refuse = true;
  const t2x = await api('POST', '/vendor-integration-settings/ssi_group/test', A);
  check('SSI test with an SFTP host: a refused sign-in is reported', obj(t2x.body).success === false && /SFTP/.test(obj(t2x.body).message));
  sftpLog.refuse = false;
  const t2 = await api('POST', '/vendor-integration-settings/ssi_group/test', A);
  check(`SSI test with an SFTP host: signs in with the sealed password and reaches the folder (got ${JSON.stringify(t2.body).slice(0, 120)})`, obj(t2.body).success === true
    && sftpLog.connects.slice(-1)[0].host === 'sftp.ssigroup.example' && sftpLog.connects.slice(-1)[0].password === SSI_PW);

  await api('PATCH', '/vendor-integration-settings/ssi_group/toggle', A, { is_enabled: true });
  check('switching to SSI Group switches Availity off', (await raw('availity')).is_enabled === false && (await raw('ssi_group')).is_enabled === true);
  const e4 = await api('POST', '/eligibility/check', R, { patientId: pat });
  check(`SSI selected: eligibility is refused, saying SSI is for claim files (got ${e4.status})`, e4.status === 409 && /SSI Group/.test(obj(e4.body).error));

  await require('../claimReady')(pool, { schema: T, practiceId: t.practiceId, patientId: pat });
  const { rows: [claim] } = await pool.query(`INSERT INTO ${T}.claims (claim_number, patient_id, payer, amount, status, service_date, diagnosis_codes, procedure_codes)
    VALUES ($1, $2, 'Stub Health', 120, 'pending', '2026-11-25', '{Z00.00}', '{99213}') RETURNING id`, [`CLM-CH-${RUN}`, pat]);
  const gen = await api('POST', `/edi/837/generate/${claim.id}`, users.billing_manager.token, {});
  check(`the 837 export carries SSI's submitter ID (got ${gen.status})`, gen.status === 200 && /\*SUB123\s*\*/.test(obj(gen.body).ediContent || ''));
  // Mark the claim checked (the claim-scrub gate is covered by its own tests).
  await pool.query(`UPDATE ${T}.claims SET scrub_status = 'passed', scrubbed_at = NOW() + interval '1 minute' WHERE id = $1`, [claim.id]);
  // With an SFTP host but no receiver ID: refused, nothing uploaded.
  const sub0 = await api('POST', `/edi/837/submit/${claim.id}`, users.billing_manager.token, {});
  check(`837 submit to SSI without a receiver ID is refused (got ${sub0.status})`, sub0.status === 400 && /receiver ID/.test(obj(sub0.body).error) && Object.keys(sftpLog.files).length === 0);
  await api('POST', '/vendor-integration-settings/ssi_group', A, { settings: { receiver_id: 'SSIRCV01', sftp_dir: '/inbound' } });
  const sub1 = await api('POST', `/edi/837/submit/${claim.id}`, users.billing_manager.token, {});
  const upPath = Object.keys(sftpLog.files).find((k) => k.startsWith('/inbound/837_'));
  check(`837 submit with SSI SFTP: uploaded to the folder (got ${sub1.status} ${JSON.stringify(sub1.body).slice(0, 120)})`, sub1.status === 200 && obj(sub1.body).status === 'submitted' && Boolean(upPath));
  check('...the uploaded file carries SSI\'s submitter and receiver IDs', upPath && /\*SUB123\s*\*/.test(sftpLog.files[upPath]) && /SSIRCV01/.test(sftpLog.files[upPath]));
  check('...no half-written .part file is left', !Object.keys(sftpLog.files).some((k) => k.endsWith('.part')));
  check('...and the claim is marked submitted', (await pool.query(`SELECT status FROM ${T}.claims WHERE id = $1`, [claim.id])).rows[0].status === 'Submitted');
  await pool.query(`UPDATE ${T}.claims SET status = 'pending' WHERE id = $1`, [claim.id]);
  // Without an SFTP host, SSI still takes files by hand.
  await api('POST', '/vendor-integration-settings/ssi_group', A, { settings: { sftp_host: '' } });
  const t3 = await api('POST', '/vendor-integration-settings/ssi_group/test', A);
  check('SSI test with no SFTP host: a field check only (no network)', obj(t3.body).success === true && obj(t3.body).fieldCheckOnly === true);
  const sub = await api('POST', `/edi/837/submit/${claim.id}`, users.billing_manager.token, {});
  check(`837 submit with SSI and no SFTP host: not sent, "export the file for upload" (got ${sub.status} ${JSON.stringify(sub.body).slice(0, 100)})`,
    sub.status === 409 && obj(sub.body).exportRequired === true && obj(sub.body).downloadAvailable === true && /upload/.test(obj(sub.body).message));
  check('...and the claim is NOT marked submitted', (await pool.query(`SELECT status FROM ${T}.claims WHERE id = $1`, [claim.id])).rows[0].status === 'pending');

  // Optum still works when chosen again (and switches SSI off).
  await api('PATCH', '/vendor-integration-settings/optum/toggle', A, { is_enabled: true });
  check('back to Optum: SSI off, Optum selected', (await raw('ssi_group')).is_enabled === false
    && obj((await vendorsFor(fakeReq())).clearinghouse()).type === 'optum');

  stub.close();
  report();
})().catch((e) => report(e));
