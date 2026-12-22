// ERA auto-fetch: 835 files pulled from the clearinghouse mailbox and posted as payments.
//
// A stub gateway plays Optum's reports API and a fake SFTP client plays SSI's server. Proves: new
// 835s are posted against the right claims; non-835 files (999s) are skipped; a second fetch takes
// nothing twice; an ERA already uploaded by hand is a duplicate, not posted again; a failed download
// is tried again next time; the manual upload still works through the shared importer; the nightly
// sweep fetches for every practice; Availity without its EDI sign-in says what to add; only billing
// staff can fetch; the fetch log is per practice.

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
const era835 = (icn, claimNo, paid, check) => [
  `ISA*00*          *00*          *ZZ*STUBPAYER      *ZZ*CLINIC         *261201*1200*^*00501*${icn}*0*P*:`,
  'GS*HP*STUBPAYER*CLINIC*20261201*1200*1*X*005010X221A1', 'ST*835*0001',
  `BPR*I*${paid}*C*ACH*CCP*01*999999999*DA*123456*1512345678**01*888888888*DA*654321*20261201`,
  `TRN*1*${check}*1512345678`, 'DTM*405*20261201', 'N1*PR*Stub Health', 'REF*2U*AET', 'N1*PE*Clinic*XX*1234567893',
  'LX*1', `CLP*${claimNo}*1*150*${paid}*30*12*PCN${icn}`, 'NM1*QC*1*CLAIMER*PIA****MI*PAID1',
  `SVC*HC:99213*150*${paid}**1`, 'CAS*PR*1*30', 'SE*14*0001', 'GE*1*1', `IEA*1*${icn}`].join('~') + '~';
const ack999 = 'ISA*00*          *00*          *ZZ*X*ZZ*Y*261201*1200*^*00501*000000777*0*P*:~ST*999*0001~AK1*HC*1~SE*3*0001~';

(async () => {
  for (let i = 0; i < 40; i++) { try { await fetch(BASE + '/health'); break; } catch { await sleep(250); } }
  const ERA = require(path.join(BACKEND, 'services/era/index.js'));
  check('looksLike835 tells an 835 from a 999', ERA.looksLike835(era835('000000001', 'X', '1', 'C')) && !ERA.looksLike835(ack999));

  const RUN = crypto.randomBytes(3).toString('hex');
  const PW = 'A-Strong-Passphrase!23';
  const mk = async (label, roles) => {
    const t = await provisionTenant(pool, { name: `${label} ${RUN}` });
    const out = { t, T: t.tenant.schema_name };
    for (const role of roles) {
      const email = `${role}_${label}_${RUN}@example.com`.toLowerCase();
      const { rows: [u] } = await pool.query(`INSERT INTO public.users (id,email,first_name,last_name,role,status,password_hash,practice_id,created_at)
        VALUES (gen_random_uuid(),$1,'Era','Fetch',$2,'active',$3,$4,NOW()) RETURNING id`, [email, role, await bcrypt.hash(PW, 12), t.practiceId]);
      await pool.query(`INSERT INTO public.memberships (user_id, practice_id, role, status) VALUES ($1,$2,$3,'active') ON CONFLICT DO NOTHING`, [u.id, t.practiceId, role]);
      out[role] = { id: u.id, token: obj((await api('POST', '/auth/login', null, { email, password: PW })).body).token };
    }
    return out;
  };
  const A = await mk('Eraa', ['admin', 'billing_manager', 'doctor']);
  const S = await mk('Eras', ['admin']);
  const icn = () => String(crypto.randomInt(100000000, 999999999));
  const { rows: [payer] } = await pool.query(`INSERT INTO ${A.T}.insurance_payers (payer_id, name, electronic_payer_id, is_active) VALUES ('AET', 'Stub Health', '60054', true) RETURNING id`);
  const patient = (await pool.query(`INSERT INTO ${A.T}.patients (id, first_name, last_name, mrn, date_of_birth, gender) VALUES (gen_random_uuid(), 'Pia', 'Claimer', $1, '1980-02-03', 'female') RETURNING id`, [`MRN-${RUN}`])).rows[0].id;
  const mkClaim = async (T, n) => (await pool.query(
    `INSERT INTO ${T}.claims (id, patient_id, claim_number, payer, service_date, amount, status, created_at, updated_at)
     VALUES (gen_random_uuid(), $1, $2, 'Stub Health', '2026-11-18', 150, 'Submitted', now(), now()) RETURNING id`, [T === A.T ? patient : null, n])).rows[0].id;
  const c1 = await mkClaim(A.T, `CLM-1-${RUN}`);
  const c2 = await mkClaim(A.T, `CLM-2-${RUN}`);

  const r0 = await api('POST', '/edi/835/fetch', A.billing_manager.token);
  check(`no clearinghouse: 409 saying where to switch one on (got ${r0.status})`, r0.status === 409 && /Clearinghouse/.test(obj(r0.body).error));
  check('a clinician cannot fetch remittances', (await api('POST', '/edi/835/fetch', A.doctor.token)).status === 403);

  // ── Optum reports mailbox ──
  const ICN1 = icn(), ICN2 = icn(), ICNUP = icn();
  const box = {
    'R1.835': era835(ICN1, `CLM-1-${RUN}`, '120.00', 'EFT111'),
    'ACK.999': ack999,
    'R2.835': era835(ICN2, `CLM-2-${RUN}`, '95.50', 'EFT222'),
    'UNKNOWN.835': era835(icn(), `NOPE-${RUN}`, '10.00', 'EFT333'),
  };
  let failOnce = 'R2.835';
  const gets = [];
  const stub = http.createServer((req, res) => {
    req.on('data', () => {}); req.on('end', () => {
      res.setHeader('Content-Type', 'application/json');
      if (req.url === '/apip/auth/v2/token') return res.end(JSON.stringify({ access_token: 'tok', expires_in: 3600 }));
      if (req.headers.authorization !== 'Bearer tok') { res.statusCode = 401; return res.end('{}'); }
      if (req.url === '/medicalnetwork/reports/v2') return res.end(JSON.stringify({ reports: Object.keys(box) }));
      const m = req.url.match(/^\/medicalnetwork\/reports\/v2\/(.+)$/);
      if (m) {
        const name = decodeURIComponent(m[1]); gets.push(name);
        if (name === failOnce) { failOnce = null; res.statusCode = 503; return res.end('{}'); }
        if (!(name in box)) { res.statusCode = 404; return res.end('{}'); }
        return res.end(JSON.stringify({ report_content: box[name] }));
      }
      res.statusCode = 404; res.end('{}');
    });
  });
  await new Promise((r) => stub.listen(0, '127.0.0.1', r));
  const stubUrl = `http://127.0.0.1:${stub.address().port}`;
  await pool.query(`INSERT INTO ${A.T}.vendor_integration_settings (vendor_type, is_enabled, client_id, client_secret, base_url, sandbox_mode, settings)
    VALUES ('optum', true, 'cid', 'csecret', $1, true, $2)`, [stubUrl, JSON.stringify({ token_path: '/apip/auth/v2/token' })]);

  // An ERA already uploaded by hand: the fetch must call it a duplicate, not post it twice.
  box['UP.835'] = era835(ICNUP, `CLM-1-${RUN}`, '5.00', 'EFTUP');
  const fd = new FormData(); fd.append('file', new Blob([box['UP.835']], { type: 'text/plain' }), 'up.835');
  const up = await fetch(BASE + '/api/edi/835/upload', { method: 'POST', headers: { Authorization: `Bearer ${A.billing_manager.token}` }, body: fd });
  const upBody = await up.json();
  check(`manual upload still posts through the shared importer (got ${up.status})`, up.status === 200 && obj(upBody.summary).importedPostings === 1);
  const up2 = await fetch(BASE + '/api/edi/835/upload', { method: 'POST', headers: { Authorization: `Bearer ${A.billing_manager.token}` }, body: fd });
  check(`same file uploaded again: 409 duplicate (got ${up2.status})`, up2.status === 409);

  const f1 = await api('POST', '/edi/835/fetch', A.billing_manager.token);
  const byName = Object.fromEntries((obj(f1.body).files || []).map((f) => [f.file_name, f]));
  check(`fetch: 200 from Optum (got ${f1.status} ${JSON.stringify(f1.body).slice(0, 200)})`, f1.status === 200 && obj(f1.body).source === 'optum');
  check('R1 posted against claim 1 with its check number and amount',
    obj(byName['R1.835']).status === 'imported' && obj(byName['R1.835']).postings === 1 && obj(byName['R1.835']).check_number === 'EFT111' && Number(obj(byName['R1.835']).total_amount) === 120);
  const { rows: p1 } = await pool.query(`SELECT * FROM ${A.T}.payment_postings WHERE era_number = $1`, [ICN1]);
  check('the posting is on claim 1, for the patient, with the payer and a note naming the file',
    p1.length === 1 && p1[0].claim_id === c1 && p1[0].patient_id === patient && p1[0].insurance_payer_id === payer.id && /Optum \(R1\.835\)/.test(p1[0].notes || ''));
  check('the 999 acknowledgement is skipped, not posted', obj(byName['ACK.999']).status === 'skipped');
  check('a download that failed is logged as failed', obj(byName['R2.835']).status === 'failed');
  check('an ERA for unknown claims is imported with them counted as unmatched', obj(byName['UNKNOWN.835']).status === 'imported' && obj(byName['UNKNOWN.835']).unmatched === 1 && obj(byName['UNKNOWN.835']).postings === 0);
  check('the hand-uploaded ERA is a duplicate, posted once', obj(byName['UP.835']).status === 'duplicate'
    && (await pool.query(`SELECT count(*)::int AS n FROM ${A.T}.payment_postings WHERE era_number = $1`, [ICNUP])).rows[0].n === 1);

  gets.length = 0;
  const f2 = await api('POST', '/edi/835/fetch', A.billing_manager.token);
  const f2files = obj(f2.body).files || [];
  check(`second fetch downloads only the failed file again (got ${JSON.stringify(gets)})`, gets.length === 1 && gets[0] === 'R2.835');
  check('...and now posts it against claim 2', f2files.length === 1 && f2files[0].status === 'imported'
    && (await pool.query(`SELECT claim_id FROM ${A.T}.payment_postings WHERE era_number = $1`, [ICN2])).rows[0].claim_id === c2);
  gets.length = 0;
  const f3 = await api('POST', '/edi/835/fetch', A.billing_manager.token);
  check('third fetch: nothing new, nothing downloaded', f3.status === 200 && (obj(f3.body).files || []).length === 0 && gets.length === 0);

  const h = await api('GET', '/edi/835/fetches', A.billing_manager.token);
  check('fetch history lists every file once', h.status === 200 && obj(h.body).available === true && (obj(h.body).fetches || []).length === 5
    && new Set(obj(h.body).fetches.map((f) => f.file_name)).size === 5);
  check('a clinician cannot read the fetch history', (await api('GET', '/edi/835/fetches', A.doctor.token)).status === 403);
  check("another practice's history is empty", (obj((await api('GET', '/edi/835/fetches', S.admin.token)).body).fetches || []).length === 0);

  // ── Availity needs its EDI (SFTP) sign-in ──
  await pool.query(`INSERT INTO ${S.T}.vendor_integration_settings (vendor_type, is_enabled, client_id, client_secret, sandbox_mode, settings) VALUES ('availity', true, 'cid', 'sec', true, '{}')`);
  const av = await api('POST', '/edi/835/fetch', S.admin.token);
  check(`Availity without an EDI username: 409 saying what to add (got ${av.status})`, av.status === 409 && /Availity EDI/.test(obj(av.body).error));

  // ── SSI Group over SFTP (fake client) ──
  const ICN3 = icn();
  const sClaim = await mkClaim(S.T, `SSI-1-${RUN}`);
  const sftpFiles = { 'era_1.835': era835(ICN3, `SSI-1-${RUN}`, '70.00', 'CHK9'), 'notes.txt': 'hello', 'half.835.part': 'x' };
  const sftpSeen = { connect: null, listed: [], got: [] };
  ERA._SftpClient = class {
    async connect(o) { sftpSeen.connect = o; }
    async list(dir) { sftpSeen.listed.push(dir); return Object.keys(sftpFiles).map((name, i) => ({ name, type: '-', size: 100, modifyTime: i })).concat([{ name: 'archive', type: 'd' }]); }
    async get(p) { sftpSeen.got.push(p); return Buffer.from(sftpFiles[p.split('/').pop()]); }
    async end() {}
  };
  await pool.query(`DELETE FROM ${S.T}.vendor_integration_settings`);
  await pool.query(`INSERT INTO ${S.T}.vendor_integration_settings (vendor_type, is_enabled, username, password, sandbox_mode, settings) VALUES ('ssi_group', true, 'ssiuser', 'ssipass', true, $1)`,
    [JSON.stringify({ submitter_id: 'SUB123', sftp_host: 'sftp.ssi.example', era_dir: '/remits' })]);

  // Nightly sweep for both practices.
  const night = await ERA.runAll(pool, { budgetMs: 20000 });
  check(`nightly sweep covers both practices (${JSON.stringify(night)})`, night.practices >= 2 && night.imported >= 1);
  check('SSI: signed in with the account and read the remittance folder', sftpSeen.connect && sftpSeen.connect.host === 'sftp.ssi.example' && sftpSeen.connect.username === 'ssiuser'
    && sftpSeen.listed.includes('/remits') && sftpSeen.got.includes('/remits/era_1.835'));
  check('SSI: partly-written files and folders are ignored', !sftpSeen.got.some((p) => /\.part$|archive/.test(p)));
  const { rows: sp } = await pool.query(`SELECT claim_id FROM ${S.T}.payment_postings WHERE era_number = $1`, [ICN3]);
  check('SSI: the ERA is posted against its claim', sp.length === 1 && sp[0].claim_id === sClaim);
  const { rows: sl } = await pool.query(`SELECT file_name, status, trigger FROM ${S.T}.era_fetches ORDER BY file_name`);
  check('SSI: logged as nightly, the text file skipped', sl.length === 2 && sl.every((r) => r.trigger === 'nightly') && sl.find((r) => r.file_name === 'notes.txt').status === 'skipped');
  check('practice A gained nothing new from the sweep', (await pool.query(`SELECT count(*)::int AS n FROM ${A.T}.era_fetches`)).rows[0].n === 5);

  stub.close();
  report();
})().catch(report);
