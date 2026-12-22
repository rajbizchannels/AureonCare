// Serves the frontend build + in-process backend, and seeds one synthetic demo practice per brochure audience.
// Usage: node docs/marketing/review-sites/src/demo-server.js frontend/build 5199
// Seeds eight synthetic demo practices (invented clinicians and patients) into the local database and
// writes their sign-ins to src/demo-<port>.json (git-ignored by name: never commit it).
const path = require('path'); const fs = require('fs'); const http = require('http'); const crypto = require('crypto');
const [buildDir, port] = [path.resolve(process.argv[2]), Number(process.argv[3])];
const BE = 4940 + (port % 10);
process.env.PORT = String(BE); process.env.NODE_ENV = 'development';
process.env.AC_COOKIE_INSECURE = 'true';
process.env.AC_IDX_K = process.env.AC_IDX_K || 'smoke-index-key-smoke-index-key-123456';
process.env.AC_PW_BREACH_CHECK = 'false';
const ROOT = path.join(__dirname, '..', '..', '..', '..');
const B = path.join(ROOT, 'backend');
const pool = require(path.join(B, 'db.js'));
const bcrypt = require(path.join(ROOT, 'node_modules', 'bcryptjs'));
const { provisionTenant } = require(path.join(B, 'services/tenantProvisioning.js'));
require(path.join(B, 'server.js'));
const API = `http://127.0.0.1:${BE}`;
const PW = 'A-Strong-Passphrase!23';
const call = async (method, url, token, body) => {
  const r = await fetch(API + url, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await r.text(); let b = null; try { b = JSON.parse(t); } catch { b = t; }
  if (r.status >= 400) console.warn('  !', method, url, r.status, JSON.stringify(b).slice(0, 160));
  return { status: r.status, body: b };
};
const day = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
const at = (n, hm) => { const d = new Date(Date.now() + n * 864e5); const [h, m] = hm.split(':'); d.setHours(+h, +m, 0, 0); return d.toISOString(); };

async function practice(key, name, codes, clinician, patients) {
  const RUN = crypto.randomBytes(2).toString('hex');
  const t = await provisionTenant(pool, { name });
  const schema = t.tenant.schema_name;
  const users = {};
  for (const [role, first, last] of [['admin', 'Sam', 'Reyes'], ['doctor', clinician[0], clinician[1]]]) {
    const email = `${key}_${role}_${RUN}@demo.aureoncare.test`;
    const { rows: [u] } = await pool.query(`INSERT INTO public.users (id,email,first_name,last_name,role,status,password_hash,practice_id,created_at)
      VALUES (gen_random_uuid(),$1,$2,$3,$4,'active',$5,$6,NOW()) RETURNING id`, [email, first, last, role, await bcrypt.hash(PW, 10), t.practiceId]);
    if (role === 'doctor') await pool.query(`INSERT INTO public.providers (id, first_name, last_name, specialization, email, created_at, updated_at) VALUES ($1,$2,$3,$4,$5,now(),now()) ON CONFLICT DO NOTHING`, [u.id, first, last, codes[0], email]);
    users[role] = { id: u.id, email, token: (await call('POST', '/api/auth/login', null, { email, password: PW })).body.token };
  }
  await pool.query(`UPDATE public.practices SET country = 'GB', timezone = 'Europe/London', currency = 'EUR' WHERE id = $1`, [t.practiceId]);
  const ap = await call('POST', '/api/practice-setup/apply', users.admin.token, { specialtyCodes: codes, mode: 'seed', acknowledgeUnreviewed: true });
  if (ap.status >= 400) await pool.query(`UPDATE public.practices SET setup = jsonb_set(COALESCE(setup,'{}'::jsonb), '{specialtyCodes}', $2::jsonb) WHERE id = $1`, [t.practiceId, JSON.stringify(codes)]);
  const ids = [];
  for (const [i, [first, last, dob, sex]] of patients.entries()) {
    const id = crypto.randomUUID();
    await pool.query(`INSERT INTO ${schema}.patients (id, first_name, last_name, mrn, date_of_birth, gender, email, phone, portal_enabled)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,true)`, [id, first, last, `MRN-${key.toUpperCase()}-${1001 + i}`, dob, sex, `${first.toLowerCase()}.${last.toLowerCase()}@example.com`, `+44 7700 900${String(100 + i)}`]);
    ids.push(id);
  }
  const patientNames = patients.map((p) => `${p[0]} ${p[1]}`);
  return { key, name, schema, patientNamesX: patientNames, practiceId: t.practiceId, users, patients: ids, patientNames: patients.map((p) => `${p[0]} ${p[1]}`) };
}

async function submitForm(P, tok, patientId, slug, data, weeksAgo) {
  const r = await call('POST', '/api/form-management/submissions', tok, { template_slug: slug, patient_id: patientId, status: 'submitted', form_data: { patient_name: P.patientNames[0], visit_date: day(-7 * weeksAgo), ...data } });
  if (r.body && r.body.id) {
    await pool.query(`UPDATE ${P.schema}.form_submissions SET submitted_at = now() - make_interval(weeks => $2) WHERE id = $1`, [r.body.id, weeksAgo]);
    await pool.query(`UPDATE ${P.schema}.outcome_scores SET administered_at = now() - make_interval(weeks => $2) WHERE submission_id = $1`, [r.body.id, weeksAgo]);
  }
}
const OPTS = ['0 – Not at all', '1 – Several days', '2 – More than half the days', '3 – Nearly every day'];
const phq = (v) => Object.fromEntries(v.map((x, i) => [`phq${i + 1}`, OPTS[x]]));
const gad = (v) => Object.fromEntries(v.map((x, i) => [`gad${i + 1}`, OPTS[x]]));

async function seed() {
  const out = {};
  // 1. Self-pay
  const sp = await practice('selfpay', 'Harbour Lane Clinic', ['general_practice'], ['Dr Amira', 'Hassan'], [['Olivia', 'Bennett', '1986-04-12', 'female'], ['James', 'Okafor', '1979-09-03', 'male'], ['Sofia', 'Marchetti', '1992-01-25', 'female'], ['Liam', 'Walsh', '1968-07-19', 'male']]);
  const mp = await call('POST', '/api/memberships/plans', sp.users.admin.token, { name: 'Wellness Monthly', price: 59, billing_interval: 'month', included_sessions: 1, discount_percent: 10, signup_fee: 0, min_term_periods: 3, available_online: true });
  await call('POST', '/api/memberships/plans', sp.users.admin.token, { name: 'Family Annual', price: 590, billing_interval: 'year', included_sessions: 8, discount_percent: 15, available_online: true });
  for (const p of sp.patients.slice(0, 3)) await call('POST', `/api/memberships/patients/${p}`, sp.users.admin.token, { plan_id: mp.body.id, billing_method: 'invoice', start_date: day(-40) });
  for (let w = 0; w < 6; w++) await call('POST', `/api/vitals/patients/${sp.patients[0]}`, sp.users.doctor.token, { measured_at: new Date(Date.now() - (50 - w * 9) * 864e5).toISOString(), systolic: 142 - w * 3, diastolic: 92 - w * 2, heart_rate: 78 - w, weight: 82 - w * 0.6, height: 168 });
  out.selfpay = sp;
  // 2. Dermatology
  const de = await practice('derm', 'Northgate Skin Clinic', ['dermatology'], ['Dr Helena', 'Ward'], [['Grace', 'Lindqvist', '1975-05-30', 'female'], ['Marcus', 'Adeyemi', '1988-11-14', 'male']]);
  for (const f of [
    { body_view: 'front', region: 'left_forearm', x: 31, y: 46, finding_type: 'mole', label: 'Irregular border, monitor', size_mm: 6, severity: 3 },
    { body_view: 'front', region: 'chest', x: 44, y: 27, finding_type: 'mole', label: 'Benign naevus', size_mm: 3 },
    { body_view: 'front', region: 'face', x: 52, y: 8, finding_type: 'lesion', label: 'Actinic keratosis, cryo given', size_mm: 4 },
    { body_view: 'back', region: 'upper_back', x: 58, y: 24, finding_type: 'mole', label: 'Excision planned', size_mm: 8, severity: 5 },
    { body_view: 'front', region: 'right_elbow', x: 72, y: 38, finding_type: 'rash', label: 'Psoriasis plaque', size_mm: 30, severity: 4 },
  ]) await call('POST', `/api/body-chart/patients/${de.patients[0]}`, de.users.doctor.token, { observed_on: day(-14), ...f });
  out.derm = de;
  // 3. Dental
  const dn = await practice('dental', 'Riverside Dental Care', ['dentistry'], ['Dr Tomas', 'Novak'], [['Emily', 'Carter', '1990-03-08', 'female'], ['Daniel', 'Moreau', '1983-12-01', 'male']]);
  const DP = dn.patients[0]; const dt = dn.users.doctor.token;
  for (const e of [
    { tooth: '16', surfaces: ['M', 'O'], entry_type: 'condition', condition: 'caries' },
    { tooth: '16', surfaces: ['M', 'O'], entry_type: 'planned', cdt_code: 'D2392', fee: 140 },
    { tooth: '36', entry_type: 'existing', condition: 'crown' },
    { tooth: '46', entry_type: 'completed', cdt_code: 'D3330', fee: 780, performed_on: day(-30) },
    { tooth: '18', entry_type: 'condition', condition: 'missing' },
    { tooth: '25', surfaces: ['O'], entry_type: 'existing', condition: 'filling' },
    { tooth: '24', surfaces: ['D'], entry_type: 'condition', condition: 'caries' },
    { tooth: '24', surfaces: ['D'], entry_type: 'planned', cdt_code: 'D2391', fee: 110 },
    { tooth: '11', entry_type: 'planned', cdt_code: 'D2740', fee: 950 },
    { tooth: '47', entry_type: 'completed', cdt_code: 'D1110', fee: 85, performed_on: day(-30) },
  ]) await call('POST', `/api/dental-chart/patients/${DP}`, dt, e);
  out.dental = dn;
  // 4. Chiropractic
  const ch = await practice('chiro', 'Spine & Motion Chiropractic', ['chiropractic'], ['Dr Ryan', 'Fletcher'], [['Hannah', 'Schultz', '1981-08-22', 'female'], ['Kwame', 'Mensah', '1974-02-17', 'male']]);
  for (const f of [
    { body_view: 'back', region: 'lumbar_spine', finding_type: 'subluxation', label: 'L4/L5', severity: 6 },
    { body_view: 'back', region: 'right_si_joint', finding_type: 'pain', label: 'Sharp on flexion', severity: 5 },
    { body_view: 'back', region: 'cervical_spine', finding_type: 'restriction', label: 'Left rotation 50%', severity: 4 },
    { body_view: 'back', region: 'upper_back', finding_type: 'trigger_point', label: 'Upper trapezius', severity: 3 },
    { body_view: 'back', region: 'right_hamstring', finding_type: 'spasm', label: 'Guarding', severity: 3 },
  ]) await call('POST', `/api/body-chart/patients/${ch.patients[0]}`, ch.users.doctor.token, { observed_on: day(-3), ...f });
  await call('POST', '/api/appointment-series', ch.users.doctor.token, { patient_id: ch.patients[0], provider_id: ch.users.doctor.id, start_time: at(1, '09:00'), duration_minutes: 30, appointment_type: 'Adjustment', reason: 'Corrective care plan', rule: { frequency: 'weekly', interval: 1, occurrences: 8, weekdays: [1, 4] }, skip_conflicts: true });
  out.chiro = ch;
  // 5. Nutrition
  const nu = await practice('nutrition', 'Fresh Start Nutrition', ['nutrition'], ['Claire', 'Dubois'], [['Aisha', 'Rahman', '1987-06-05', 'female'], ['Peter', 'Novak', '1970-10-28', 'male']]);
  const nt = nu.users.doctor.token; const NP = nu.patients[0];
  const plan = await call('POST', `/api/meal-plans/patients/${NP}`, nt, { title: 'Blood-sugar friendly week', days: 3, target_kcal: 1700, target_protein_g: 95, target_carbs_g: 170, target_fat_g: 60, goal: 'Steady energy, HbA1c down, lose 0.5 kg a week', shared_with_patient: true, status: 'active' });
  const foods = async (name) => { const r = ((await call('GET', `/api/meal-plans/foods?q=${encodeURIComponent(name)}`, nt)).body || []); return r.find((f) => f.name === name) || r[0]; };
  const lines = [
    ['breakfast', 0, 'Oats, rolled, dry', 50], ['breakfast', 0, 'Yogurt, Greek, plain, fat-free', 150], ['breakfast', 0, 'Blueberries, raw', 80],
    ['morning_snack', 0, 'Apple, raw', 180], ['afternoon_snack', 0, 'Almonds', 25],
    ['lunch', 1, 'Chicken breast, grilled, no skin', 140], ['lunch', 1, 'Quinoa, cooked', 160], ['lunch', 1, 'Tomato, raw', 120], ['lunch', 1, 'Olive oil', 10],
    ['dinner', 1, 'Salmon, baked', 140], ['dinner', 1, 'Sweet potato, baked', 200], ['dinner', 1, 'Broccoli, boiled', 120],
    ['lunch', 2, 'Lentils, boiled', 200], ['lunch', 2, 'Bread, wholemeal', 72], ['lunch', 2, 'Hummus', 30], ['lunch', 2, 'Cucumber, raw', 100],
    ['dinner', 2, 'Turkey breast, roasted', 150], ['dinner', 2, 'Rice, brown, cooked', 180], ['dinner', 2, 'Green beans, boiled', 120], ['dinner', 2, 'Olive oil', 10],
    ['lunch', 3, 'Tuna, canned in water, drained', 120], ['lunch', 3, 'Pasta, wholewheat, cooked', 180], ['lunch', 3, 'Pepper (bell), red, raw', 120], ['lunch', 3, 'Olive oil', 10],
    ['dinner', 3, 'Tofu, firm', 180], ['dinner', 3, 'Rice, brown, cooked', 150], ['dinner', 3, 'Broccoli, boiled', 120],
  ];
  for (const [meal, d, q, g] of lines) { const f = await foods(q); if (f && plan.body && plan.body.id) await call('POST', `/api/meal-plans/${plan.body.id}/items`, nt, { meal, day_number: d, food_source: f.source || 'catalogue', food_id: f.id, quantity_g: g }); else console.warn('  ! food not found', q); }
  for (let w = 0; w < 8; w++) await call('POST', `/api/vitals/patients/${NP}`, nt, { measured_at: new Date(Date.now() - (56 - w * 7) * 864e5).toISOString(), weight: 91.5 - w * 0.55 - (w % 2) * 0.2, height: 165, waist: 104 - w * 0.8 });
  await call('POST', '/api/group-sessions', nu.users.admin.token, { title: 'Healthy eating workshop', appointment_type: 'Group Session', provider_id: nu.users.doctor.id, start_time: at(6, '18:00'), duration_minutes: 90, capacity: 12, bookable_online: true });
  out.nutrition = nu;
  // 6. Psychiatry
  const ps = await practice('psych', 'Clearview Psychiatry', ['psychiatry', 'behavioral_health'], ['Dr Maya', 'Lindgren'], [['Noah', 'Fischer', '1994-02-14', 'male'], ['Isabel', 'Costa', '1989-09-30', 'female']]);
  for (const [w, v] of [[12, [3, 2, 2, 3, 2, 2, 2, 1, 0]], [8, [2, 2, 2, 2, 1, 2, 1, 1, 0]], [4, [1, 1, 2, 1, 1, 1, 1, 0, 0]], [0, [1, 0, 1, 1, 0, 0, 1, 0, 0]]]) await submitForm(ps, ps.users.doctor.token, ps.patients[0], 'phq9-depression-screening', phq(v), w);
  for (const [w, v] of [[12, [2, 3, 2, 2, 1, 2, 2]], [6, [1, 2, 1, 1, 1, 1, 1]], [0, [1, 1, 0, 1, 0, 1, 0]]]) await submitForm(ps, ps.users.doctor.token, ps.patients[0], 'gad7-anxiety-screening', gad(v), w);
  await call('POST', `/api/psychotherapy-notes/patients/${ps.patients[0]}`, ps.users.doctor.token, { session_date: day(0), body: 'Process notes kept separately from the record. (Synthetic demo text.)' });
  out.psych = ps;
  // 7. Mental health
  const mh = await practice('mental', 'Open Door Counselling', ['behavioral_health'], ['Jordan', 'Ellis'], [['Chloe', 'Martin', '1998-07-07', 'female'], ['Ben', 'Hartley', '1985-04-21', 'male'], ['Priya', 'Nair', '1991-12-12', 'female']]);
  for (const [w, v] of [[10, [2, 3, 2, 2, 1, 2, 2]], [5, [2, 2, 1, 1, 1, 1, 1]], [0, [1, 1, 1, 0, 0, 1, 0]]]) await submitForm(mh, mh.users.doctor.token, mh.patients[0], 'gad7-anxiety-screening', gad(v), w);
  for (const [w, v] of [[10, [2, 2, 1, 2, 1, 1, 1, 1, 0]], [5, [1, 1, 1, 2, 1, 1, 1, 0, 0]], [0, [1, 0, 1, 1, 0, 0, 0, 0, 0]]]) await submitForm(mh, mh.users.doctor.token, mh.patients[0], 'phq9-depression-screening', phq(v), w);
  await call('POST', `/api/psychotherapy-notes/patients/${mh.patients[0]}`, mh.users.doctor.token, { session_date: day(0), body: 'Session process notes — visible only to the author. (Synthetic demo text.)' });
  const gs = await call('POST', '/api/group-sessions', mh.users.admin.token, { title: 'Anxiety skills group (6 weeks)', appointment_type: 'Group Session', provider_id: mh.users.doctor.id, start_time: at(4, '18:30'), duration_minutes: 90, capacity: 8, bookable_online: true });
  if (gs.body && gs.body.id) for (const p of mh.patients) await call('POST', `/api/group-sessions/${gs.body.id}/attendees`, mh.users.admin.token, { patient_id: p });
  out.mental = mh;
  // 8. Complementary
  const cm = await practice('integrative', 'Lotus Integrative Health', ['complementary_medicine'], ['Mei', 'Chen'], [['Laura', 'Fernandes', '1984-03-19', 'female'], ['Tom', 'Becker', '1976-08-08', 'male']]);
  for (const f of [
    { body_view: 'back', region: 'lower_back', finding_type: 'acupuncture_point', label: 'BL23 Shenshu (bilateral)' },
    { body_view: 'back', region: 'lumbar_spine', finding_type: 'acupuncture_point', label: 'GV4 Mingmen' },
    { body_view: 'front', region: 'right_lower_leg', finding_type: 'acupuncture_point', label: 'ST36 Zusanli' },
    { body_view: 'front', region: 'left_hand', finding_type: 'acupuncture_point', label: 'LI4 Hegu' },
    { body_view: 'back', region: 'neck_back', finding_type: 'tenderness', label: 'GB20 region tender', severity: 4 },
  ]) await call('POST', `/api/body-chart/patients/${cm.patients[0]}`, cm.users.doctor.token, { observed_on: day(-2), ...f });
  const cmp = await call('POST', '/api/memberships/plans', cm.users.admin.token, { name: 'Wellbeing Membership', price: 75, billing_interval: 'month', included_sessions: 1, discount_percent: 10, available_online: true });
  for (const p of cm.patients) await call('POST', `/api/memberships/patients/${p}`, cm.users.admin.token, { plan_id: cmp.body.id, billing_method: 'invoice', start_date: day(-20) });
  out.integrative = cm;
  return out;
}

const TYPES = { '.js': 'application/javascript', '.css': 'text/css', '.html': 'text/html', '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json', '.ico': 'image/x-icon' };
http.createServer((req, res) => {
  if (req.url.startsWith('/api/') || req.url.startsWith('/s/') || req.url.startsWith('/p/') || req.url === '/health') {
    const p = http.request({ host: '127.0.0.1', port: BE, path: req.url, method: req.method, headers: req.headers }, (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
    p.on('error', (e) => { res.writeHead(502); res.end(e.message); }); req.pipe(p); return;
  }
  let f = path.join(buildDir, decodeURIComponent(req.url.split('?')[0]));
  if (!f.startsWith(buildDir) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) f = path.join(buildDir, 'index.html');
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(res);
}).listen(port, async () => {
  for (let i = 0; i < 40; i++) { try { await fetch(API + '/health'); break; } catch { await new Promise((r) => setTimeout(r, 250)); } }
  const out = await seed();
  const creds = Object.fromEntries(Object.entries(out).map(([k, v]) => [k, { name: v.name, admin: v.users.admin.email, doctor: v.users.doctor.email, password: PW, patients: v.patientNames }]));
  fs.writeFileSync(path.join(__dirname, `demo-${port}.json`), JSON.stringify(creds, null, 1));
  console.log('READY', port);
});
