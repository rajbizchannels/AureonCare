// Claim files: a real 837P (no placeholder practice or patient details) and the 837D gaps.
//
// Proves: the 837P refuses to invent details and lists what is missing; once filled in it carries
// the practice's NPI/EIN/ZIP+4, per-line charges, units, modifiers and diagnosis pointers; a
// dependant gets the policyholder in 2000B and the patient in 2000C; a secondary plan appears as
// other coverage (2320/2330) and billing the secondary carries what the primary paid; prior auth
// (REF*G1) and attachments (PWK) are written; the same on an 837D from the dental chart; the ADA
// claim form data sheet downloads as a PDF; patients cannot read or edit insurance details.

const path = require('path');
const crypto = require('crypto');

const BACKEND = path.join(__dirname, '..', '..');
process.env.PORT = process.env.TEST_PORT || '4896';
process.env.NODE_ENV = 'development';
process.env.AC_JWT_S = process.env.AC_JWT_S || crypto.randomBytes(48).toString('base64');
process.env.AC_TK_S = process.env.AC_TK_S || process.env.AC_JWT_S;
process.env.AC_PW_BREACH_CHECK = 'false';
const BASE = `http://127.0.0.1:${process.env.PORT}`;

const pool = require(path.join(BACKEND, 'db.js'));
const bcrypt = require(path.join(BACKEND, '..', 'node_modules', 'bcryptjs'));
const { provisionTenant } = require(path.join(BACKEND, 'services/tenantProvisioning.js'));
const E = require(path.join(BACKEND, 'utils/edi837.js'));
require(path.join(BACKEND, 'server.js'));

const results = [];
const check = (n, c) => results.push([n, !!c]);
const MOBILE = { 'X-AureonCare-Client': 'mobile' };
const call = async (method, url, { token, body } = {}) => {
  const r = await fetch(BASE + url, { method,
    headers: { 'Content-Type': 'application/json', ...MOBILE, ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body) });
  const ct = r.headers.get('content-type') || '';
  if (ct.includes('pdf')) return { status: r.status, pdf: Buffer.from(await r.arrayBuffer()), headers: r.headers };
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
const segsOf = (edi) => String(edi || '').split('~').filter(Boolean);

(async () => {
  for (let i = 0; i < 40; i++) { try { await fetch(BASE + '/health'); break; } catch { await new Promise((r) => setTimeout(r, 250)); } }
  const RUN = crypto.randomBytes(3).toString('hex');
  const PW = 'A-Strong-Passphrase!23';
  const t = await provisionTenant(pool, { name: `Claims ${RUN}` });
  const S = t.tenant.schema_name;
  const hash = await bcrypt.hash(PW, 12);
  const login = async (role, extra = {}) => {
    const email = `${role}_${RUN}@example.com`;
    const { rows: [u] } = await pool.query(`INSERT INTO public.users (id,email,first_name,last_name,role,status,password_hash,practice_id,npi,created_at)
      VALUES (gen_random_uuid(),$1,'Dana',$2,$2,'active',$3,$4,$5,NOW()) RETURNING id`, [email, extra.last || role, hash, t.practiceId, extra.npi || null]);
    const r = await call('POST', '/api/auth/login', { body: { email, password: PW } });
    if (!r.body.token) throw new Error(`login ${role}: ${JSON.stringify(r.body)}`);
    return { token: r.body.token, id: u.id };
  };
  const admin = await login('admin');
  const doctor = await login('doctor', { npi: '1245319599', last: 'Molar' });

  // ── unit: the generator itself ─────────────────────────────────────────────────────
  {
    const base = {
      claimNumber: 'CLM-U1', billingProvider: { name: 'Oak Clinic', npi: '1234567893', taxId: '12-3456789', address1: '1 Clinic Way', city: 'Austin', state: 'TX', zip: '787011234', phone: '5125550100' },
      renderingProvider: { firstName: 'Dana', lastName: 'Molar', npi: '1245319599' },
      patient: { firstName: 'Kid', lastName: 'Lee', dateOfBirth: '2015-06-01', gender: 'male', address1: '5 Oak St', city: 'Austin', state: 'TX', zip: '78702', relationship: 'child' },
      subscriber: { firstName: 'Pat', lastName: 'Lee', dateOfBirth: '1980-01-02', gender: 'female', memberId: 'SUB9', groupNumber: 'GRP1', address1: '5 Oak St', city: 'Austin', state: 'TX', zip: '78702' },
      payer: { name: 'Stub Health', payerId: '60054' }, payerResponsibility: 'P',
      otherCoverage: [{ responsibility: 'S', relationship: 'self', payer: { name: 'Second Plan', payerId: '22222' }, subscriber: { firstName: 'Kid', lastName: 'Lee', memberId: 'SEC1', groupNumber: 'G2' } }],
      priorAuthNumber: 'PA-778', attachments: [{ reportType: 'B4', transmission: 'FX', controlNumber: 'ATT-1' }],
      diagnosisCodes: ['J06.9', 'R05.9'],
      lines: [{ code: '99213', fee: 120, quantity: 1, modifiers: ['25'], diagnosisPointers: [1, 2], serviceDate: '2026-12-01' },
        { code: '87880', fee: 30, quantity: 2, diagnosisPointers: [1], serviceDate: '2026-12-01' }],
    };
    const segs = E.generate837(base, { test: true, receiverId: 'RCV' }, 'P').segments;
    const has = (s) => segs.includes(s);
    check('837P: version 005010X222A1 and ISA version 00501', segs.some((s) => s.startsWith('GS*') && s.endsWith('*005010X222A1')) && segs[0].split('*')[12] === '00501');
    check('837P dependant: subscriber HL has a child, SBR without relationship, 2000C PAT*19 with the patient', has('HL*2*1*22*1') && has('SBR*P**GRP1******CI') && has('HL*3*2*23*0') && has('PAT*19')
      && segs.some((s) => /^NM1\*QC\*1\*LEE\*KID/.test(s)) && segs.some((s) => /^NM1\*IL\*1\*LEE\*PAT.*\*MI\*SUB9$/.test(s)));
    check('837P: per-line charges, units, modifier and diagnosis pointers; claim total 180', has('SV1*HC:99213:25*120*UN*1***1:2') && has('SV1*HC:87880*60*UN*2***1')
      && segs.find((s) => s.startsWith('CLM*')).split('*')[2] === '180' && has('HI*ABK:J069*ABF:R059'));
    check('837P: prior auth REF*G1 and attachment PWK', has('REF*G1*PA-778') && has('PWK*B4*FX***AC*ATT-1'));
    check('837P: secondary plan as other coverage (2320/2330)', has('SBR*S*18*G2******CI') && has('OI***Y***Y') && has('NM1*PR*2*SECOND PLAN*****PI*22222'));
    const sec = E.generate837({ ...base, payer: { name: 'Second Plan', payerId: '22222' }, payerResponsibility: 'S',
      otherCoverage: [{ responsibility: 'P', relationship: 'child', payer: { name: 'Stub Health', payerId: '60054' }, subscriber: { firstName: 'Pat', lastName: 'Lee', memberId: 'SUB9' }, paidAmount: 90, paidDate: '2026-12-05' }] }, {}, 'P').segments;
    check('837P billing the secondary: SBR*S, primary paid AMT*D and DTP*573', sec.some((s) => s.startsWith('SBR*S*')) && sec.includes('AMT*D*90') && sec.includes('DTP*573*D8*20261205'));
    let err = null;
    try { E.generate837({ ...base, payerResponsibility: 'S', otherCoverage: [] }, {}, 'P'); } catch (e) { err = e; }
    check('billing the secondary without what the primary paid is refused', err && err.code === 'CLAIM_INCOMPLETE' && err.missing.some((m) => /primary payer paid/.test(m)));
    const dsegs = E.generate837({ ...base, diagnosisCodes: [], lines: [{ code: 'D2392', fee: 120, tooth: '16', surfaces: ['M', 'O'], serviceDate: '2026-12-01' }] }, {}, 'D').segments;
    check('837D: dependant, prior auth, attachment and other coverage too', dsegs.includes('PAT*19') && dsegs.includes('REF*G1*PA-778') && dsegs.includes('PWK*B4*FX***AC*ATT-1')
      && dsegs.includes('SBR*S*18*G2******CI') && dsegs.includes('TOO*JP*3*M:O'));
  }

  // ── API: 837P from a saved claim ─────────────────────────────────────────────────────
  const pid = crypto.randomUUID();
  await pool.query(`INSERT INTO ${S}.patients (id, first_name, last_name, mrn, date_of_birth, gender, email)
    VALUES ($1,'Kid','Lee',$2,'2015-06-01','male',$3)`, [pid, `CF-${RUN}`, `kid_${RUN}@example.com`]);
  const claim = await call('POST', '/api/claims', { token: admin.token, body: {
    patient_id: pid, payer: 'Stub Health', amount: 180, service_date: '2026-12-01', diagnosis_codes: ['J06.9', 'R05.9'], procedure_codes: ['99213', '87880'],
    rendering_provider_id: doctor.id, prior_auth_number: 'PA-778', attachments: [{ report_type: 'b4', transmission: 'fx', control_number: 'ATT-1' }],
    line_items: [{ code: '99213', charge: 120, units: 1, modifiers: '25', diagnosis_pointers: [1, 2] }, { code: '87880', charge: 30, units: 2, diagnosis_pointers: [1] }],
  } });
  check(`a claim saves per-line charges, prior auth, attachments and the clinician (got ${claim.status})`, claim.status === 201 && claim.body.prior_auth_number === 'PA-778'
    && claim.body.line_items.length === 2 && claim.body.line_items[0].modifiers[0] === '25' && claim.body.attachments[0].report_type === 'B4' && claim.body.rendering_provider_id === doctor.id);
  const cid = claim.body.id;
  const g0 = await call('POST', `/api/edi/837/generate/${cid}`, { token: admin.token, body: {} });
  check(`the 837P is refused with a list instead of placeholder details (got ${g0.status})`, g0.status === 422 && Array.isArray(g0.body.missing)
    && g0.body.missing.some((m) => /tax ID/.test(m)) && g0.body.missing.some((m) => /member ID/.test(m)) && !/1234567890|AureonCare Medical Center/.test(JSON.stringify(g0.body)));

  // Insurance details: the policyholder (parent) and a secondary plan.
  await require('../claimReady')(pool, { schema: S, practiceId: t.practiceId, patientId: pid, memberId: 'SUB9' });
  const patTok = await (async () => {
    const pe = `pat_${RUN}@example.com`;
    await pool.query(`INSERT INTO public.users (id,email,first_name,last_name,role,status,password_hash,practice_id,created_at)
      VALUES (gen_random_uuid(),$1,'P','P','patient','active',$2,$3,NOW())`, [pe, hash, t.practiceId]);
    const r = await call('POST', '/api/auth/login', { body: { email: pe, password: PW } });
    return r.body.token;
  })();
  if (patTok) check('a patient cannot read insurance details through the staff route', (await call('GET', `/api/patients/${pid}/insurance-details`, { token: patTok })).status === 403);
  const ins = await call('PUT', `/api/patients/${pid}/insurance-details`, { token: admin.token, body: {
    group_number: 'GRP1', payer_id: '60054',
    subscriber: { relationship: 'child', first_name: 'Pat', last_name: 'Lee', date_of_birth: '1980-01-02', gender: 'female', member_id: 'SUB9' },
    secondary: { payer_name: 'Second Plan', payer_id: '22222', member_id: 'SEC1', group_number: 'G2', subscriber: { relationship: 'self' } },
  } });
  check(`staff save the policyholder and a secondary plan (got ${ins.status})`, ins.status === 200 && ins.body.subscriber.relationship === 'child' && ins.body.secondary.member_id === 'SEC1');
  const back = await call('GET', `/api/patients/${pid}/insurance-details`, { token: admin.token });
  check('...and read them back', back.status === 200 && back.body.group_number === 'GRP1' && back.body.secondary.payer_name === 'Second Plan');

  const g1 = await call('POST', `/api/edi/837/generate/${cid}`, { token: admin.token, body: { testMode: true } });
  const s1 = segsOf(g1.body.ediContent);
  check(`once filled in, the 837P is built from the practice's own details (got ${g1.status} ${g1.status !== 200 ? JSON.stringify(g1.body).slice(0, 200) : ''})`,
    g1.status === 200 && s1.includes('REF*EI*123456789') && s1.includes('N4*AUSTIN*TX*787011234') && !/1234567890|AUREONCARE MEDICAL CENTER|HEALTHCARE CITY/.test(g1.body.ediContent));
  check('...with the parent as policyholder and the child as patient', s1.includes('PAT*19') && s1.some((s) => /^NM1\*IL\*1\*LEE\*PAT.*\*MI\*SUB9$/.test(s)) && s1.includes('SBR*P**GRP1******CI'));
  check('...the lines, prior auth, attachment, clinician and other coverage', s1.includes('SV1*HC:99213:25*120*UN*1***1:2') && s1.includes('SV1*HC:87880*60*UN*2***1')
    && s1.includes('REF*G1*PA-778') && s1.includes('PWK*B4*FX***AC*ATT-1') && s1.some((s) => /^NM1\*82\*1\*MOLAR.*XX\*1245319599$/.test(s)) && s1.includes('NM1*PR*2*SECOND PLAN*****PI*22222'));

  // Billing the secondary after the primary paid.
  const up = await call('PUT', `/api/claims/${cid}`, { token: admin.token, body: { payer_responsibility: 'S', primary_paid_amount: 90, primary_paid_date: '2026-12-05' } });
  check(`the claim can be switched to the secondary with what the primary paid (got ${up.status})`, up.status === 200 && up.body.payer_responsibility === 'S' && Number(up.body.primary_paid_amount) === 90);
  const g2 = await call('POST', `/api/edi/837/generate/${cid}`, { token: admin.token, body: {} });
  const s2 = segsOf(g2.body.ediContent);
  check(`the secondary's 837P: billed to Second Plan, primary as other payer with AMT*D (got ${g2.status})`, g2.status === 200 && s2.includes('NM1*PR*2*SECOND PLAN*****PI*22222')
    && s2.includes('AMT*D*90') && s2.includes('DTP*573*D8*20261205') && s2.includes('NM1*PR*2*STUB HEALTH*****PI*60054'));
  const g3 = await call('PUT', `/api/claims/${cid}`, { token: admin.token, body: { primary_paid_amount: '' } });
  const g3b = await call('POST', `/api/edi/837/generate/${cid}`, { token: admin.token, body: {} });
  check('...and without the primary\'s payment it is refused', g3.status === 200 && g3b.status === 422 && g3b.body.missing.some((m) => /primary payer paid/.test(m)));

  // ── ADA claim form data sheet ─────────────────────────────────────────────────────
  const { rows: [dc] } = await pool.query(`INSERT INTO ${S}.claims (claim_number, patient_id, payer, amount, status, service_date, procedure_codes, line_items, rendering_provider_id, prior_auth_number)
    VALUES ($1,$2,'Stub Health',120,'pending','2026-12-01','{D2392}',$3::jsonb,$4,'PA-9') RETURNING id`,
  [`CLM-D-${RUN}`, pid, JSON.stringify([{ code: 'D2392', charge: 120, units: 1, tooth: '16', surfaces: ['M', 'O'] }]), doctor.id]);
  const ada = await call('GET', `/api/claims/${dc.id}/ada-form.pdf`, { token: admin.token });
  check(`the ADA claim form data sheet downloads as a PDF (got ${ada.status})`, ada.status === 200 && ada.pdf && ada.pdf.slice(0, 4).toString() === '%PDF' && ada.pdf.length > 1500);
  check('an unknown claim gives 404', (await call('GET', `/api/claims/${crypto.randomUUID()}/ada-form.pdf`, { token: admin.token })).status === 404);

  // ── printing onto the pre-printed ADA form ─────────────────────────────────────────
  const { execFileSync } = require('child_process');
  const fs = require('fs'); const os = require('os');
  const words = (buf) => { // [{ text, x, y (top), page }] from pdftotext -bbox, in points
    const f = path.join(os.tmpdir(), `ada-${RUN}-${Math.random().toString(36).slice(2)}.pdf`);
    fs.writeFileSync(f, buf);
    const html = execFileSync('pdftotext', ['-bbox', f, '-']).toString();
    fs.unlinkSync(f);
    const out = []; let page = 0;
    for (const line of html.split('\n')) {
      if (/<page /.test(line)) page += 1;
      const m = line.match(/<word xMin="([\d.]+)" yMin="([\d.]+)" xMax="[\d.]+" yMax="([\d.]+)">([^<]*)<\/word>/);
      if (m) out.push({ x: Number(m[1]), y: Number(m[2]), yMax: Number(m[3]), text: m[4], page });
    }
    return out;
  };
  const near = (a, b, tol = 3) => Math.abs(a - b) <= tol;
  const pf = await call('GET', `/api/claims/${dc.id}/ada-form.pdf?print=form`, { token: admin.token });
  const w0 = words(pf.pdf);
  const code = w0.find((w) => w.text === 'D2392');
  check(`print-on-form: the procedure code sits in column 29 of service line 1 (got ${code && `${code.x},${code.yMax}`})`, pf.status === 200 && code && near(code.x, 3.10 * 72) && near(code.yMax, 4.32 * 72, 4));
  check('...data only: no form captions printed (the ADA layout is not reproduced)', !w0.some((w) => /Policyholder|Dentist|Header/i.test(w.text)));
  check('...uppercase, with tooth system JP, tooth, surfaces, fee and the pre-auth number', ['JP', '16', 'MO', '120.00', 'PA-9'].every((t) => w0.some((w) => w.text === t)));
  check('a clinician cannot change the alignment', (await call('PUT', '/api/claims/ada-print/settings', { token: doctor.token, body: { offsetXmm: 1, offsetYmm: 1 } })).status === 403);
  check('offsets are limited to 15 mm', (await call('PUT', '/api/claims/ada-print/settings', { token: admin.token, body: { offsetXmm: 40, offsetYmm: 0 } })).status === 400);
  const so = await call('PUT', '/api/claims/ada-print/settings', { token: admin.token, body: { offsetXmm: 2.5, offsetYmm: -1.5 } });
  const sg = await call('GET', '/api/claims/ada-print/settings', { token: admin.token });
  check('the practice saves its alignment offset', so.status === 200 && sg.body.offsetXmm === 2.5 && sg.body.offsetYmm === -1.5 && sg.body.edition === '2019');
  const code2 = words((await call('GET', `/api/claims/${dc.id}/ada-form.pdf?print=form`, { token: admin.token })).pdf).find((w) => w.text === 'D2392');
  check(`...and the print moves by it (2.5 mm right, 1.5 mm up; got ${code2 && (code2.x - code.x).toFixed(1)}, ${code2 && (code2.yMax - code.yMax).toFixed(1)} pt)`,
    code2 && near(code2.x - code.x, 2.5 * 72 / 25.4, 0.6) && near(code2.yMax - code.yMax, -1.5 * 72 / 25.4, 0.6));
  const al = await call('GET', '/api/claims/ada-print/alignment.pdf', { token: admin.token });
  check('the alignment page downloads and names the offset in use', al.status === 200 && al.pdf.slice(0, 4).toString() === '%PDF' && /2\.5 mm right/.test(execFileSync('pdftotext', ['-', '-'], { input: al.pdf }).toString()));
  const many = Array.from({ length: 12 }, (_, i) => ({ code: `D${1000 + i}`, charge: 10, units: 1 }));
  const { rows: [dm] } = await pool.query(`INSERT INTO ${S}.claims (claim_number, patient_id, payer, amount, status, service_date, procedure_codes, line_items)
    VALUES ($1,$2,'Stub Health',120,'pending','2026-12-01','{D1000}',$3::jsonb) RETURNING id`, [`CLM-M-${RUN}`, pid, JSON.stringify(many)]);
  const wm = words((await call('GET', `/api/claims/${dm.id}/ada-form.pdf?print=form`, { token: admin.token })).pdf);
  check('more than 10 services continue on a second form, each with its own total and "form n of m"', wm.some((w) => w.text === 'D1011' && w.page === 2)
    && wm.some((w) => w.text === '100.00' && w.page === 1) && wm.some((w) => w.text === '20.00' && w.page === 2) && wm.filter((w) => w.text === 'FORM').length === 2);
  await call('PUT', '/api/claims/ada-print/settings', { token: admin.token, body: { offsetXmm: 0, offsetYmm: 0 } });

  report();
})().catch((e) => report(e));
