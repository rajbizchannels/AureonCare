// Self-serve Data Processing Agreement and the subprocessor list (migration 121).
const path = require('path');
const crypto = require('crypto');
const fs = require('fs');

const BACKEND = path.join(__dirname, '..', '..');
process.env.PORT = process.env.TEST_PORT || '4897';
process.env.NODE_ENV = 'development';
process.env.AC_JWT_S = process.env.AC_JWT_S || crypto.randomBytes(48).toString('base64');
process.env.AC_TK_S = process.env.AC_TK_S || process.env.AC_JWT_S;
process.env.AC_PW_BREACH_CHECK = 'false';
const BASE = `http://127.0.0.1:${process.env.PORT}`;
const pool = require(path.join(BACKEND, 'db.js'));
const bcrypt = require(path.join(BACKEND, '..', 'node_modules', 'bcryptjs'));
const { provisionTenant } = require(path.join(BACKEND, 'services/tenantProvisioning.js'));
require(path.join(BACKEND, 'server.js'));
const LIST = require(path.join(BACKEND, 'data/legal/subprocessors.json'));

const results = [];
const check = (n, c) => results.push([n, !!c]);
const call = async (method, url, token, body) => {
  const r = await fetch(BASE + url, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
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

(async () => {
  for (let i = 0; i < 40; i++) { try { await fetch(BASE + '/health'); break; } catch { await new Promise((r) => setTimeout(r, 250)); } }
  const RUN = crypto.randomBytes(3).toString('hex');
  const PW = 'A-Strong-Passphrase!23';
  const t = await provisionTenant(pool, { name: `DPA ${RUN}` });
  const u = {};
  for (const role of ['admin', 'doctor']) {
    const email = `dpa_${role}_${RUN}@example.com`;
    await pool.query(`INSERT INTO public.users (id,email,first_name,last_name,role,status,password_hash,practice_id,created_at)
      VALUES (gen_random_uuid(),$1,'Ada','Lovelace',$2,'active',$3,$4,NOW())`, [email, role, await bcrypt.hash(PW, 10), t.practiceId]);
    u[role] = (await call('POST', '/api/auth/login', null, { email, password: PW })).body.token;
  }

  const pub = await call('GET', '/api/legal/subprocessors');
  check('anyone can read the subprocessor list', pub.status === 200 && pub.body.version === LIST.version && pub.body.core.length === LIST.core.length);
  check('the core list names the database, hosting, email and billing providers', ['Supabase', 'Vercel', 'Google', 'Stripe'].every((n) => pub.body.core.some((s) => s.name.includes(n))));

  const html = fs.readFileSync(path.join(BACKEND, '..', 'frontend', 'public', 'subprocessors.html'), 'utf8');
  check('the public page is built from the same list (every subprocessor and the version)', [...LIST.core, ...LIST.optional].every((s) => html.includes(s.name.replace(/&/g, '&amp;'))) && html.includes(LIST.version));
  const dpa = fs.readFileSync(path.join(BACKEND, '..', 'frontend', 'public', 'dpa.html'), 'utf8');
  check('the DPA page carries its version and the Article 28 essentials', dpa.includes(`Version ${LIST.dpaVersion}`) && /48 hours/.test(dpa) && /30 days' notice/.test(dpa) && /Annex 2/.test(dpa) && /Standard Contractual Clauses/.test(dpa));
  const terms = fs.readFileSync(path.join(BACKEND, '..', 'frontend', 'public', 'terms.html'), 'utf8');
  check('the Terms point to the DPA and the list instead of "on request"', terms.includes('/dpa.html') && terms.includes('/subprocessors.html') && !/DPA is available upon request/.test(terms));

  const before = await call('GET', '/api/legal/dpa', u.admin);
  check('an administrator sees the practice has not accepted yet', before.status === 200 && before.body.current === null && before.body.dpaVersion === LIST.dpaVersion);
  check('a clinician cannot open the agreement settings', (await call('GET', '/api/legal/dpa', u.doctor)).status === 403);
  const form = { entity_name: `Praxis Lovelace ${RUN} GmbH`, entity_address: 'Hauptstraße 1, 97816 Lohr am Main, Germany', signer_name: 'Ada Lovelace', signer_title: 'Owner', notice_email: `privacy_${RUN}@example.com`, dpa_version: LIST.dpaVersion, confirm: true };
  check('acceptance needs the authority confirmation', (await call('POST', '/api/legal/dpa/accept', u.admin, { ...form, confirm: false })).status === 400);
  check('...a valid notice address', (await call('POST', '/api/legal/dpa/accept', u.admin, { ...form, notice_email: 'nope' })).status === 400);
  check('...and the current version (an old page cannot accept)', (await call('POST', '/api/legal/dpa/accept', u.admin, { ...form, dpa_version: '0.9' })).status === 409);
  const ok = await call('POST', '/api/legal/dpa/accept', u.admin, form);
  check('an administrator accepts for the practice', ok.status === 201 && ok.body.entity_name === form.entity_name && ok.body.subprocessors_version === LIST.version);
  const after = await call('GET', '/api/legal/dpa', u.admin);
  check('the acceptance is recorded with who and when', after.body.current && after.body.current.signer_name === 'Ada Lovelace' && after.body.current.accepted_by_name.includes('Ada') && after.body.current.accepted_at);
  await call('POST', '/api/legal/dpa/accept', u.admin, { ...form, notice_email: `dpo_${RUN}@example.com` });
  const hist = await call('GET', '/api/legal/dpa', u.admin);
  check('a new acceptance is added, never overwriting the earlier one', hist.body.history.length === 2 && hist.body.current.notice_email === `dpo_${RUN}@example.com`);
  check('a clinician cannot accept', (await call('POST', '/api/legal/dpa/accept', u.doctor, form)).status === 403);

  // Data minimisation promised in the DPA: video meetings and calendar events carry no patient details.
  const src = (f) => fs.readFileSync(path.join(BACKEND, f), 'utf8');
  check('video-meeting titles never include the patient name', !/patientName/.test(src('routes/telehealth.js'))
    && ['zoomService.js', 'googleMeetService.js', 'teamsService.js', 'webexService.js'].every((f) => !/Telehealth Session - \$\{/.test(src(`services/telehealthProviders/${f}`))));
  check('calendar events never include the visit reason', !/appointment\.reason/.test(src('routes/calendar-sync.js')));
})().then(() => report(), report);
