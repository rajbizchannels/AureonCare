// A brand-new practice: the admin adds a doctor, a receptionist and a patient from Admin ▸ Users,
// and each of them can sign in. The patient gets a chart in THIS practice (patients.id = users.id),
// the doctor a provider record, and everyone a membership of this practice. The trial's sample
// data comes with a sample clinician (a provider) and sample patients whose charts and accounts agree.

const path = require('path');
const crypto = require('crypto');

const BACKEND = path.join(__dirname, '..', '..');
process.env.PORT = process.env.TEST_PORT || '4919';
process.env.NODE_ENV = 'development';
process.env.AC_JWT_S = process.env.AC_JWT_S || crypto.randomBytes(48).toString('base64');
process.env.AC_TK_S = process.env.AC_TK_S || process.env.AC_JWT_S;
process.env.AC_PW_BREACH_CHECK = 'false';
process.env.AC_RL_TEST_BYPASS = '1';
const BASE = `http://127.0.0.1:${process.env.PORT}`;

const notify = require(path.join(BACKEND, 'services/notificationService.js'));
notify.sendEmail = async () => ({ sent: false, reason: 'test' });

const pool = require(path.join(BACKEND, 'db.js'));
const bcrypt = require(path.join(BACKEND, '..', 'node_modules', 'bcryptjs'));
const { provisionTenant } = require(path.join(BACKEND, 'services/tenantProvisioning.js'));
const sample = require(path.join(BACKEND, 'services/sampleData.js'));
require(path.join(BACKEND, 'server.js'));

const results = [];
const check = (n, c) => results.push([n, !!c]);
const call = async (method, url, token, body) => {
  const r = await fetch(BASE + url, { method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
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

(async () => {
  for (let i = 0; i < 40; i++) { try { await fetch(BASE + '/health'); break; } catch { await new Promise((r) => setTimeout(r, 250)); } }
  const RUN = crypto.randomBytes(3).toString('hex');
  const PW = 'A-Strong-Passphrase!23';
  const t = await provisionTenant(pool, { name: `Fresh ${RUN}` });
  const S = t.tenant.schema_name;
  const adminEmail = `adm_${RUN}@example.com`;
  const { rows: [adm] } = await pool.query(`INSERT INTO public.users (id,email,first_name,last_name,role,status,password_hash,practice_id,created_at)
    VALUES (gen_random_uuid(),$1,'Ada','Owner','admin','active',$2,$3,NOW()) RETURNING id`, [adminEmail, await bcrypt.hash(PW, 12), t.practiceId]);
  const admin = (await call('POST', '/api/auth/login', null, { email: adminEmail, password: PW })).body.token;
  check('the new practice admin signs in', Boolean(admin));

  // ── Admin ▸ Users creates staff and a patient ────────────────────────────────
  const mk = async (role, first) => call('POST', '/api/users', admin, { firstName: first, lastName: 'New', email: `${role}_${RUN}@example.com`, role, password: PW, phone: '+44 7700 900123' });
  const doc = await mk('doctor', 'Dora'); const desk = await mk('receptionist', 'Rita'); const pat = await mk('patient', 'Paula');
  check(`the admin creates a doctor, a receptionist and a patient (got ${doc.status}/${desk.status}/${pat.status})`, doc.status === 201 && desk.status === 201 && pat.status === 201);
  const mem = async (id) => (await pool.query('SELECT role, status FROM public.memberships WHERE user_id = $1 AND practice_id::text = $2', [id, String(t.practiceId)])).rows[0];
  check('each staff member is a member of this practice', (await mem(doc.body.id)) && (await mem(desk.body.id)));
  const docLogin = await call('POST', '/api/auth/login', null, { email: `doctor_${RUN}@example.com`, password: PW });
  const deskLogin = await call('POST', '/api/auth/login', null, { email: `receptionist_${RUN}@example.com`, password: PW });
  check(`the new doctor signs in (got ${docLogin.status} ${JSON.stringify(docLogin.body).slice(0, 120)})`, docLogin.status === 200 && docLogin.body.token);
  check(`the new receptionist signs in (got ${deskLogin.status} ${JSON.stringify(deskLogin.body).slice(0, 120)})`, deskLogin.status === 200 && deskLogin.body.token);
  const me = await call('GET', '/api/auth/me', docLogin.body.token);
  check(`...into this practice (got ${me.status})`, me.status === 200 && String(me.body.practiceId || me.body.practice_id || (me.body.user && (me.body.user.practiceId || me.body.user.practice_id))) === String(t.practiceId));
  const prov = (await pool.query('SELECT id FROM public.providers WHERE id = $1', [doc.body.id])).rows[0];
  check('the doctor has a provider record with the same id', Boolean(prov));
  const chart = (await pool.query(`SELECT id, first_name, email FROM ${S}.patients WHERE id = $1`, [pat.body.id])).rows[0];
  check('the patient has a chart in THIS practice with the account\'s id', chart && chart.email === `patient_${RUN}@example.com`);
  const pLogin = await call('POST', '/api/patient-portal/login', null, { email: `patient_${RUN}@example.com`, password: PW });
  check(`the new patient signs in to the portal (got ${pLogin.status} ${JSON.stringify(pLogin.body).slice(0, 140)})`, pLogin.status === 200);
  const ptok = pLogin.body && (pLogin.body.sessionToken || pLogin.body.token);
  const pf = await call('GET', `/api/patient-portal/${pat.body.id}/features`, ptok);
  check(`a practice with no specialty chosen shows no Classes or Meal plan in the portal (got ${pf.status} ${JSON.stringify(pf.body)})`, pf.status === 200 && pf.body.groupClasses === false && pf.body.mealPlans === false && pf.body.foodDiary === false);
  const viaStaff = await call('POST', '/api/auth/login', null, { email: `patient_${RUN}@example.com`, password: PW });
  check(`...and the staff sign-in page hands the patient to the portal (got ${viaStaff.status})`, viaStaff.status === 401 && viaStaff.body.patientAccount === true);
  const providers = await call('GET', '/api/providers', admin);
  check('the doctor is listed among the practice\'s providers', providers.status === 200 && (Array.isArray(providers.body) ? providers.body : providers.body.providers || []).some((p) => p.id === doc.body.id));

  // ── Trial sample data ────────────────────────────────────────────────────────
  const t2 = await provisionTenant(pool, { name: `Trial ${RUN}` });
  const S2 = t2.tenant.schema_name;
  const { rows: [adm2] } = await pool.query(`INSERT INTO public.users (id,email,first_name,last_name,role,status,password_hash,practice_id,created_at)
    VALUES (gen_random_uuid(),$1,'Tess','Trial','admin','active',$2,$3,NOW()) RETURNING id`, [`adm2_${RUN}@example.com`, await bcrypt.hash(PW, 12), t2.practiceId]);
  const seeded = await sample.seedSampleData(pool, { practiceId: t2.practiceId, schemaName: S2, userId: adm2.id });
  check(`sample data is seeded (got ${JSON.stringify(seeded.created)})`, seeded.created.patients === 8 && seeded.created.appointments === 10);
  const sp = (await pool.query(`SELECT p.id, p.email, p.first_name, u.id AS uid, u.email AS uemail, u.first_name AS ufirst, u.role, u.password_hash
    FROM ${S2}.patients p LEFT JOIN public.users u ON u.id = p.id WHERE p.mrn LIKE 'SAMPLE-%'`)).rows;
  check(`every sample patient has an account with the same id, name and email (${sp.filter((r) => r.uid).length}/${sp.length})`,
    sp.length === 8 && sp.every((r) => r.uid && r.uemail === r.email && r.ufirst === r.first_name && r.role === 'patient'));
  check('...that cannot be signed in to (no password)', sp.every((r) => !r.password_hash));
  const clin = (await pool.query(`SELECT u.id, u.role, u.email, pr.id AS pid FROM public.users u JOIN public.providers pr ON pr.id = u.id
    JOIN public.memberships m ON m.user_id = u.id AND m.practice_id::text = $1 WHERE u.email LIKE 'sample.clinician%'`, [String(t2.practiceId)])).rows;
  check(`the sample data includes a sample clinician with a provider record in this practice (${clin.length})`, clin.length === 1 && clin[0].role === 'doctor');
  const ap = (await pool.query(`SELECT count(*)::int AS n, count(provider_id)::int AS withp FROM ${S2}.appointments`)).rows[0];
  check(`every sample appointment has the sample clinician (${ap.withp}/${ap.n})`, ap.n === 10 && ap.withp === 10);
  const plan = await pool.query(`SELECT count(*)::int AS n FROM public.memberships m JOIN public.users u ON u.id = m.user_id
    WHERE m.practice_id::text = $1 AND m.role = 'doctor' AND NOT u.is_sample`, [String(t2.practiceId)]);
  check('the sample clinician does not take a provider seat', plan.rows[0].n === 0);
  // No provider from another practice shows up here (providers is one table shared by all practices).
  const adm2tok = (await call('POST', '/api/auth/login', null, { email: `adm2_${RUN}@example.com`, password: PW })).body.token;
  const plist = await call('GET', '/api/providers', adm2tok);
  const pl = Array.isArray(plist.body) ? plist.body : [];
  check(`the trial practice lists the sample clinician as its provider (${pl.map((x) => x.firstName).join(', ')})`, pl.some((x) => x.id === clin[0].id));
  check("...and not the other practice's doctor", !pl.some((x) => x.id === doc.body.id));
  const range = 'startDate=2000-01-01&endDate=2100-01-01';
  for (const r of ['/api/reports/operational/provider-utilization', '/api/reports/provider/productivity', '/api/reports/provider/appointment-volume', '/api/reports/provider/revenue']) {
    const rr = await call('GET', `${r}?${range}`, adm2tok);
    const rows = (rr.body && (rr.body.byProvider || rr.body.summary)) || [];
    const names = rows.map((x) => x.provider_name);
    check(`${r.split('/').pop()} report: only this practice's providers (got ${rr.status}, ${names.join(', ')})`,
      rr.status === 200 && names.includes('Sam Sample') && !names.some((n) => /Dora/.test(n || '')));
  }
  const srch = await call('GET', '/api/search?q=Dora', adm2tok);
  const hits = JSON.stringify(srch.body || {});
  check(`search does not find the other practice's doctor (got ${srch.status})`, srch.status === 200 && !hits.includes(doc.body.id));
  const seed2 = await sample.seedSampleData(pool, { practiceId: t.practiceId, schemaName: S, userId: adm.id });
  check(`a second practice gets its own sample accounts (no email clash) (${JSON.stringify(seed2.created)})`, seed2.created.accounts === 8 && seed2.created.clinicians === 1);
  const rm = await sample.removeSampleData(pool, { schemaName: S2 });
  const left = (await pool.query(`SELECT (SELECT count(*)::int FROM ${S2}.patients WHERE mrn LIKE 'SAMPLE-%') AS p,
      (SELECT count(*)::int FROM public.users u WHERE u.id = ANY($1::uuid[])) AS u,
      (SELECT count(*)::int FROM public.users WHERE email LIKE 'sample.clinician%' AND practice_id::text = $2) AS c`, [sp.map((r) => r.id), String(t2.practiceId)])).rows[0];
  check(`removing sample data removes the sample accounts and clinician too (${JSON.stringify(left)}, ${JSON.stringify(rm.removed)})`, left.p === 0 && left.u === 0 && left.c === 0);
  report();
})().catch(report);
