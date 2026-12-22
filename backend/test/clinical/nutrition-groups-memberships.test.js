// Meal plans + food database, group sessions with capacity and waitlist, recurring patient
// memberships (invoice-billed and card-billed through the practice's Stripe) — migration 113.

const path = require('path');
const crypto = require('crypto');
const Module = require('module');

const BACKEND = path.join(__dirname, '..', '..');
process.env.PORT = process.env.TEST_PORT || '4892';
process.env.NODE_ENV = 'development';
process.env.AC_JWT_S = process.env.AC_JWT_S || crypto.randomBytes(48).toString('base64');
process.env.AC_TK_S = process.env.AC_TK_S || process.env.AC_JWT_S;
process.env.AC_PW_BREACH_CHECK = 'false';
process.env.FRONTEND_URL = 'https://app.example.test';
process.env.AC_STRIPE_SK = 'sk_test_stub';
process.env.AC_STRIPE_CONNECT_WHS = 'whsec_connect_test';
const BASE = `http://127.0.0.1:${process.env.PORT}`;

const calls = [];
const origRequire = Module.prototype.require;
Module.prototype.require = function (id) {
  if (id === 'stripe') {
    return function StripeStub() {
      return {
        checkout: { sessions: { create: async (p, o) => { const sid = 'cs_' + crypto.randomBytes(5).toString('hex'); calls.push(['checkout', p, o]); return { id: sid, url: `https://checkout.stripe.example/${sid}` }; } } },
        subscriptions: {
          update: async (id, p, o) => { calls.push(['sub.update', id, p, o]); return { id, ...p }; },
          cancel: async (id, p, o) => { calls.push(['sub.cancel', id, o]); return { id, status: 'canceled' }; },
        },
      };
    };
  }
  return origRequire.apply(this, arguments);
};

const pool = require(path.join(BACKEND, 'db.js'));
const bcrypt = require(path.join(BACKEND, '..', 'node_modules', 'bcryptjs'));
const { provisionTenant } = require(path.join(BACKEND, 'services/tenantProvisioning.js'));
const M = require(path.join(BACKEND, 'services/memberships.js'));
require(path.join(BACKEND, 'server.js'));

const results = [];
const check = (n, c) => results.push([n, !!c]);
const call = async (method, url, token, body, headers = {}) => {
  const r = await fetch(BASE + url, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}), ...headers },
    body: body === undefined ? undefined : (typeof body === 'string' ? body : JSON.stringify(body)) });
  const buf = Buffer.from(await r.arrayBuffer());
  let b = null; try { b = JSON.parse(buf.toString('utf8')); } catch { b = buf.toString('utf8'); }
  return { status: r.status, body: b, raw: buf };
};
const hook = (event) => {
  const raw = JSON.stringify(event); const t = Math.floor(Date.now() / 1000);
  const sig = crypto.createHmac('sha256', 'whsec_connect_test').update(`${t}.${raw}`).digest('hex');
  return call('POST', '/api/stripe-connect-webhook', null, raw, { 'Stripe-Signature': `t=${t},v1=${sig}` });
};
const report = (err) => {
  let failed = 0;
  for (const [n, c] of results) { console.log(`  ${c ? 'ok  ' : 'FAIL'} ${n}`); if (!c) failed += 1; }
  if (err) { console.error(`\nSTOPPED: ${err.message || err}`); console.error(err); }
  else console.log(`\n${results.length - failed}/${results.length} checks passed.`);
  process.exit(err || failed ? 1 : 0);
};
const day = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);

(async () => {
  for (let i = 0; i < 40; i++) { try { await fetch(BASE + '/health'); break; } catch { await new Promise((r) => setTimeout(r, 250)); } }
  const RUN = crypto.randomBytes(3).toString('hex');
  const PW = 'A-Strong-Passphrase!23';
  const t = await provisionTenant(pool, { name: `Wellness ${RUN}` });
  const S = t.tenant.schema_name;
  await pool.query("UPDATE public.practices SET currency = 'eur', country = 'IE' WHERE id::text = $1", [t.practiceId]);
  const mk = async (role, first) => {
    const email = `${role}_${first}_${RUN}@example.com`.toLowerCase();
    const { rows: [u] } = await pool.query(`INSERT INTO public.users (id,email,first_name,last_name,role,status,password_hash,practice_id,created_at)
      VALUES (gen_random_uuid(),$1,$2,'Test',$3,'active',$4,$5,NOW()) RETURNING id`, [email, first, role, await bcrypt.hash(PW, 12), t.practiceId]);
    if (role === 'doctor') await pool.query('INSERT INTO public.providers (id, first_name, last_name, specialization) VALUES ($1,$2,\'Test\',\'Nutrition\') ON CONFLICT (id) DO NOTHING', [u.id, first]);
    return { id: u.id, token: (await call('POST', '/api/auth/login', null, { email, password: PW })).body.token };
  };
  const doc = await mk('doctor', 'Nia');
  const admin = await mk('admin', 'Ada');
  const desk = await mk('receptionist', 'Ray');
  // Meal plans are switched on by the practice's specialties (Practice Setup → nutrition).
  await call('PUT', '/api/practice-setup/state', admin.token, { specialtyCodes: ['nutrition'] });
  const pts = [];
  for (const n of ['Ann', 'Ben', 'Cal', 'Dee', 'Eve']) {
    const id = crypto.randomUUID();
    await pool.query(`INSERT INTO ${S}.patients (id, first_name, last_name, mrn, date_of_birth, email, allergies) VALUES ($1,$2,'Lee',$3,'1980-01-01',$4,$5)`,
      [id, n, `MRN-${n}-${RUN}`, `${n.toLowerCase()}_${RUN}@example.com`, n === 'Ann' ? 'Gluten intolerance (coeliac)' : null]);
    pts.push(id);
  }
  const [A, B, C, D, E] = pts;

  // ── 1. meal plans + food database ────────────────────────────────────────────────
  const oats = (await call('GET', '/api/meal-plans/foods?q=oats', doc.token)).body.find((f) => f.name.startsWith('Oats, rolled'));
  check('the food catalogue is searchable', oats && oats.source === 'catalogue' && Number(oats.kcal) === 379 && oats.allergens.includes('gluten'));
  check('a practice food with impossible values is refused', (await call('POST', '/api/meal-plans/foods', doc.token, { name: 'Bad', protein_g: 150 })).status === 400);
  const shake = await call('POST', '/api/meal-plans/foods', doc.token, { name: 'Clinic Recovery Shake', brand: 'NutriCo', category: 'Snacks & sweets', kcal: 380, protein_g: 30, carbs_g: 40, fat_g: 8, default_serving_g: 40, serving_label: '1 scoop', allergens: ['milk'] });
  check(`the practice adds its own product (got ${shake.status})`, shake.status === 201 && (await call('GET', '/api/meal-plans/foods?q=recovery', doc.token)).body[0].source === 'practice');
  const plan = await call('POST', `/api/meal-plans/patients/${A}`, doc.token, { title: 'Weight-loss week 1', days: 2, target_kcal: 1800, target_protein_g: 100, goal: 'Lose 0.5 kg a week' });
  check(`a plan is created (got ${plan.status})`, plan.status === 201 && plan.body.status === 'draft');
  const P = plan.body.id;
  const chicken = (await call('GET', '/api/meal-plans/foods?q=chicken breast grilled', doc.token)).body.find((f) => f.name === 'Chicken breast, grilled, no skin');
  const banana = (await call('GET', '/api/meal-plans/foods?q=banana', doc.token)).body[0];
  const i1 = await call('POST', `/api/meal-plans/${P}/items`, doc.token, { meal: 'breakfast', day_number: 0, food_source: 'catalogue', food_id: oats.id, quantity_g: 40 });
  const i2 = await call('POST', `/api/meal-plans/${P}/items`, doc.token, { meal: 'lunch', day_number: 1, food_source: 'catalogue', food_id: chicken.id, quantity_g: 150 });
  const i3 = await call('POST', `/api/meal-plans/${P}/items`, doc.token, { meal: 'afternoon_snack', day_number: 1, food_source: 'catalogue', food_id: banana.id, servings: 1 });
  const i4 = await call('POST', `/api/meal-plans/${P}/items`, doc.token, { meal: 'dinner', day_number: 2, food_source: 'free', name: 'Grandma\'s stew', quantity_g: 300, kcal: 120, protein_g: 8 });
  check('lines scale nutrients to the quantity (oats 40 g = 151.6 kcal; banana 1 serving = 120 g)', Number(i1.body.kcal) === 151.6 && Number(i3.body.quantity_g) === 120 && i3.body.serving_note === '1 × 1 medium' && Number(i4.body.kcal) === 360);
  check('a line on a day the plan does not have is refused', (await call('POST', `/api/meal-plans/${P}/items`, doc.token, { meal: 'lunch', day_number: 5, food_source: 'catalogue', food_id: oats.id, quantity_g: 10 })).status === 400);
  const full = (await call('GET', `/api/meal-plans/${P}`, doc.token)).body;
  const d1 = full.summary.days[0].totals.kcal; const d2 = full.summary.days[1].totals.kcal;
  check(`daily totals count "every day" lines on each day (day 1 ${d1}, day 2 ${d2})`, d1 === Math.round((151.6 + 247.5 + 106.8) * 10) / 10 && d2 === Math.round((151.6 + 360) * 10) / 10);
  check('...with the average against the targets', full.summary.vsTarget.kcal && full.summary.vsTarget.kcal.target === 1800 && full.summary.energySplit);
  check('the patient\'s recorded gluten intolerance flags the oats', full.allergyWarnings.some((w) => w.allergen === 'gluten' && w.food.startsWith('Oats')));
  const upd = await call('PUT', `/api/meal-plans/items/${i2.body.id}`, doc.token, { quantity_g: 100 });
  check('changing a quantity recalculates the line', upd.status === 200 && Number(upd.body.kcal) === 165);
  const copy = await call('POST', `/api/meal-plans/${P}/copy`, doc.token, { patient_id: B, title: 'Template week' });
  check('a plan is reused for another patient as a draft', copy.status === 201 && copy.body.plan.patient_id === B && copy.body.items.length === 4 && copy.body.plan.status === 'draft');
  check('the plan prints as a PDF', (await call('GET', `/api/meal-plans/${P}/pdf`, doc.token)).raw.slice(0, 4).toString() === '%PDF');
  check('reception cannot open meal plans', (await call('GET', `/api/meal-plans/patients/${A}`, desk.token)).status === 403);
  const raw = crypto.randomBytes(32).toString('hex'); const hash = crypto.createHash('sha256').update(raw).digest('hex');
  await pool.query(`INSERT INTO ${S}.patient_portal_sessions (patient_id, session_token, expires_at) VALUES ($1, $2, now() + interval '1 hour')`, [A, hash]);
  await pool.query("SELECT control.register_portal_session($1, $2, now() + interval '1 hour')", [hash, t.tenant.id]);
  check('the portal shows no plan until it is shared and active', (await call('GET', `/api/patient-portal/${A}/meal-plans`, raw)).body.length === 0);
  await call('PUT', `/api/meal-plans/${P}`, doc.token, { status: 'active', shared_with_patient: true });
  const portalPlans = (await call('GET', `/api/patient-portal/${A}/meal-plans`, raw)).body;
  check('...then the patient sees it and can print it', portalPlans.length === 1 && portalPlans[0].items.length === 4
    && (await call('GET', `/api/patient-portal/${A}/meal-plans/${P}/pdf`, raw)).raw.slice(0, 4).toString() === '%PDF');

  // ── 2. group sessions ────────────────────────────────────────────────────────────
  const at = (d, h) => `${day(d)} ${h}`;
  const gs = await call('POST', '/api/group-sessions', desk.token, { title: 'Healthy eating workshop', appointment_type: 'Group Session', provider_id: doc.id, start_time: at(5, '18:00'), duration_minutes: 90, capacity: 2, bookable_online: true });
  check(`a group session with 2 places is created (got ${gs.status})`, gs.status === 201 && gs.body.sessions.length === 1);
  const G = gs.body.sessions[0].id;
  const add = (p) => call('POST', `/api/group-sessions/${G}/attendees`, desk.token, { patient_id: p });
  const ra = await add(A); const rb = await add(B); const rc = await add(C); const rd = await add(D);
  check('the first two are booked, each with an appointment', ra.body.attendee.status === 'booked' && rb.body.attendee.status === 'booked' && ra.body.appointment && ra.body.appointment.group_session_id === G);
  check('...then the waitlist fills in order', rc.body.attendee.status === 'waitlisted' && rc.body.attendee.waitlist_position === 1 && rd.body.attendee.waitlist_position === 2);
  check('booking the same patient twice is refused', (await add(A)).status === 409);
  const leave = await call('POST', `/api/group-sessions/${G}/attendees/${A}/cancel`, desk.token, {});
  const roster = (await call('GET', `/api/group-sessions/${G}`, desk.token)).body;
  const st = (p) => roster.roster.find((r) => r.patient_id === p);
  check(`a cancelled place goes to the first on the waitlist (got ${leave.status} ${JSON.stringify(leave.body).slice(0, 200)})`, leave.status === 200 && leave.body.promoted.length === 1
    && st(C).status === 'booked' && st(C).appointment_id && st(D).waitlist_position === 1 && st(A).status === 'cancelled');
  check('...and the leaver\'s appointment is cancelled', (await pool.query(`SELECT status FROM ${S}.appointments WHERE id = $1`, [ra.body.appointment.id])).rows[0].status === 'cancelled');
  check('capacity cannot drop below the people booked', (await call('PUT', `/api/group-sessions/${G}`, desk.token, { capacity: 1 })).status === 409);
  const grow = await call('PUT', `/api/group-sessions/${G}`, desk.token, { capacity: 3 });
  check('raising the capacity books the waitlist', grow.status === 200 && grow.body.promoted.length === 1 && grow.body.session.capacity === 3);
  const solo = await call('POST', '/api/appointments', desk.token, { patient_id: E, provider_id: doc.id, start_time: `${at(5, '18:30')}:00`, end_time: `${at(5, '19:00')}:00`, duration_minutes: 30 });
  check(`the provider cannot be double-booked during the session (got ${solo.status})`, solo.status === 409);
  const empty = await call('POST', '/api/group-sessions', desk.token, { title: 'Empty class', provider_id: doc.id, start_time: at(6, '09:00'), duration_minutes: 60, capacity: 5 });
  check('...even when nobody has booked it yet', (await call('POST', '/api/appointments', desk.token, { patient_id: E, provider_id: doc.id, start_time: `${at(6, '09:15')}:00`, end_time: `${at(6, '09:45')}:00`, duration_minutes: 30 })).status === 409);
  const bRow = (await call('GET', `/api/group-sessions/${G}`, desk.token)).body.roster.find((r) => r.patient_id === B);
  await call('PUT', `/api/group-sessions/attendees/${bRow.id}`, desk.token, { status: 'attended' });
  check('attendance completes the attendee\'s appointment', (await pool.query(`SELECT status FROM ${S}.appointments WHERE id = $1`, [bRow.appointment_id])).rows[0].status === 'completed');
  const cRow = (await call('GET', `/api/group-sessions/${G}`, desk.token)).body.roster.find((r) => r.patient_id === C);
  await call('PATCH', `/api/appointments/${cRow.appointment_id}/status`, desk.token, { status: 'cancelled' });
  check('cancelling the appointment from the diary frees the place', (await call('GET', `/api/group-sessions/${G}`, desk.token)).body.roster.find((r) => r.patient_id === C).status === 'cancelled');
  const series = await call('POST', '/api/group-sessions', desk.token, { title: 'Yoga for back pain', provider_id: doc.id, start_time: at(8, '07:00'), duration_minutes: 60, capacity: 8, rule: { frequency: 'weekly', occurrences: 3 } });
  check('a weekly class is created as a series', series.status === 201 && series.body.sessions.length === 3 && series.body.sessions.every((s) => s.series_id === series.body.seriesId));
  // portal
  const raE = crypto.randomBytes(32).toString('hex'); const hE = crypto.createHash('sha256').update(raE).digest('hex');
  await pool.query(`INSERT INTO ${S}.patient_portal_sessions (patient_id, session_token, expires_at) VALUES ($1, $2, now() + interval '1 hour')`, [E, hE]);
  await pool.query("SELECT control.register_portal_session($1, $2, now() + interval '1 hour')", [hE, t.tenant.id]);
  const feats = (await call('GET', `/api/patient-portal/${E}/features`, raE)).body;
  check(`a nutrition practice's portal shows Classes, Meal plan and Food diary (${JSON.stringify(feats)})`, feats.groupClasses === true && feats.mealPlans === true && feats.foodDiary === true);
  const list = (await call('GET', `/api/patient-portal/${E}/group-sessions`, raE)).body;
  check('the portal lists sessions bookable online with places left', list.some((s) => s.id === G && s.spotsLeft === 1) && !list.some((s) => s.id === empty.body.sessions[0].id));
  const j = await call('POST', `/api/patient-portal/${E}/group-sessions/${G}/join`, raE);
  check(`a patient books themselves in (got ${j.status} ${JSON.stringify(j.body)})`, j.status === 201 && j.body.status === 'booked');
  check('...and can leave again', (await call('POST', `/api/patient-portal/${E}/group-sessions/${G}/leave`, raE)).status === 200);
  check('a session not offered online cannot be joined from the portal', (await call('POST', `/api/patient-portal/${E}/group-sessions/${empty.body.sessions[0].id}/join`, raE)).status === 404);
  const cs = await call('POST', `/api/group-sessions/${G}/cancel`, desk.token, { reason: 'Room flooded' });
  check('cancelling the session cancels every place and appointment', cs.status === 200
    && (await pool.query(`SELECT count(*)::int n FROM ${S}.appointments WHERE group_session_id = $1 AND status NOT IN ('cancelled', 'completed')`, [G])).rows[0].n === 0);

  // ── 3. memberships ───────────────────────────────────────────────────────────────
  check('periods add by calendar month (31 Jan → 28 Feb; quarter; year)', M.addInterval('2026-01-31', 'month') === '2026-02-28' && M.addInterval('2026-01-15', 'quarter') === '2026-04-15' && M.addInterval('2024-02-29', 'year') === '2025-02-28');
  check('an invalid plan is refused', (await call('POST', '/api/memberships/plans', admin.token, { name: 'X', price: -1 })).status === 400);
  const { rows: [svc] } = await pool.query(`INSERT INTO ${S}.healthcare_offerings (name, duration_minutes) VALUES ('Nutrition follow-up', 30) RETURNING id`).catch(async () => (await pool.query(`SELECT id FROM ${S}.healthcare_offerings LIMIT 1`)));
  const mp = await call('POST', '/api/memberships/plans', admin.token, { name: 'Wellness Monthly', price: 60, billing_interval: 'month', included_sessions: 2, discount_percent: 10, signup_fee: 20, min_term_periods: 3, available_online: true });
  check(`a plan is created (got ${mp.status} ${JSON.stringify(mp.body).slice(0, 80)})`, mp.status === 201);
  const PLAN = mp.body.id;
  // Plans live in Services & Offerings (migration 129): each plan is a 'membership' offering.
  const planRow = (await pool.query(`SELECT offering_id FROM ${S}.membership_plans WHERE id = $1`, [PLAN])).rows[0];
  const off = planRow.offering_id && (await pool.query(`SELECT o.name, o.offering_kind, o.available_online, (SELECT count(*)::int FROM ${S}.offering_pricing p WHERE p.offering_id = o.id AND p.pricing_type = 'membership' AND p.final_price = 60) AS priced FROM ${S}.healthcare_offerings o WHERE o.id = $1`, [planRow.offering_id])).rows[0];
  check(`creating a plan creates its offering, priced as a membership (got ${JSON.stringify(off)})`, off && off.name === 'Wellness Monthly' && off.offering_kind === 'membership' && off.available_online === true && off.priced === 1);
  const offList = (await call('GET', '/api/offerings', admin.token)).body;
  const listed = (Array.isArray(offList) ? offList : offList.offerings || []).find((o) => o.id === planRow.offering_id);
  check('the offerings list shows the membership with its terms', listed && listed.membership_plan && Number(listed.membership_plan.price) === 60 && listed.membership_plan.billing_interval === 'month');
  check('a second plan on the same offering is refused', (await call('POST', '/api/memberships/plans', admin.token, { offering_id: planRow.offering_id, price: 10 })).status === 409);
  const ren = await call('PUT', `/api/offerings/${planRow.offering_id}`, admin.token, { name: 'Wellness Monthly Plus' });
  check(`renaming the offering renames the plan (got ${ren.status})`, ren.status === 200 && (await call('GET', '/api/memberships/plans', admin.token)).body.some((p) => p.id === PLAN && p.name === 'Wellness Monthly Plus'));
  const pu = await call('PUT', `/api/memberships/plans/${PLAN}`, admin.token, { name: 'Wellness Monthly', price: 60, billing_interval: 'month', included_sessions: 2, discount_percent: 10, signup_fee: 20, min_term_periods: 3, available_online: true });
  check(`editing the plan renames its offering back (got ${pu.status})`, pu.status === 200 && (await pool.query(`SELECT name FROM ${S}.healthcare_offerings WHERE id = $1`, [planRow.offering_id])).rows[0].name === 'Wellness Monthly');
  // A plan built on an existing offering, then that offering switched off or deleted.
  const { rows: [vip] } = await pool.query(`INSERT INTO ${S}.healthcare_offerings (name, description, offering_kind) VALUES ('VIP Care', 'All-inclusive', 'membership') RETURNING id`);
  const vp = await call('POST', '/api/memberships/plans', admin.token, { offering_id: vip.id, price: 99, available_online: true });
  check(`a plan can be made from an existing offering, taking its name (got ${vp.status} ${JSON.stringify(vp.body).slice(0, 80)})`, vp.status === 201 && vp.body.name === 'VIP Care');
  await pool.query(`UPDATE ${S}.healthcare_offerings SET is_active = false WHERE id = $1`, [vip.id]);
  const offEn = await call('POST', `/api/memberships/patients/${C}`, desk.token, { plan_id: vp.body.id, billing_method: 'invoice' });
  check(`nobody can join while its offering is switched off (got ${offEn.status})`, offEn.status >= 400 && offEn.status < 500
    && (await call('GET', '/api/memberships/plans?all=1', admin.token)).body.some((p) => p.id === vp.body.id && p.available === false)
    && !(await call('GET', '/api/memberships/plans', admin.token)).body.some((p) => p.id === vp.body.id && p.available));
  await pool.query(`UPDATE ${S}.healthcare_offerings SET is_active = true WHERE id = $1`, [vip.id]);
  const del = await call('DELETE', `/api/offerings/${vip.id}`, admin.token);
  check(`deleting the offering retires the plan (got ${del.status})`, del.status === 200 && (await pool.query(`SELECT is_active FROM ${S}.membership_plans WHERE id = $1`, [vp.body.id])).rows[0].is_active === false);
  const en = await call('POST', `/api/memberships/patients/${A}`, desk.token, { plan_id: PLAN, billing_method: 'invoice', start_date: '2026-01-31' });
  check(`reception enrols a patient billed by invoice (got ${en.status} ${JSON.stringify(en.body).slice(0, 120)})`, en.status === 201 && en.body.membership.status === 'active'
    && String(en.body.membership.current_period_end).slice(0, 10) === '2026-02-28' && Number(en.body.invoice.total_amount) === 80);
  const MID = en.body.membership.id;
  check('the same plan twice is refused', (await call('POST', `/api/memberships/patients/${A}`, desk.token, { plan_id: PLAN })).status === 409);
  const ben = (await call('GET', `/api/memberships/patients/${A}/benefits`, desk.token)).body;
  check('benefits: 10% off and 2 sessions left', ben.member && ben.discountPercent === 10 && ben.memberships[0].sessionsLeft === 2);
  const { rows: [ap] } = await pool.query(`INSERT INTO ${S}.appointments (patient_id, provider_id, start_time, end_time, duration_minutes, status, offering_id) VALUES ($1,$2,$3,$4,30,'scheduled',$5) RETURNING id`,
    [A, doc.id, `${day(-2)} 10:00:00`, `${day(-2)} 10:30:00`, svc && svc.id]);
  await call('PATCH', `/api/appointments/${ap.id}/status`, desk.token, { status: 'completed' });
  await call('PATCH', `/api/appointments/${ap.id}/status`, desk.token, { status: 'completed' });
  check('a completed visit counts against the membership, once', (await pool.query(`SELECT sessions_used FROM ${S}.patient_memberships WHERE id = $1`, [MID])).rows[0].sessions_used === 1);
  const r1 = await M.runBilling(pool, { today: '2026-03-01' });
  const invs = (await pool.query(`SELECT membership_period_start, total_amount FROM ${S}.billing_invoices WHERE membership_id = $1 ORDER BY membership_period_start`, [MID])).rows;
  check(`the daily job issues the next period's invoice and resets the allowance (renewed ${r1.renewed})`, invs.length === 2 && String(invs[1].membership_period_start).length > 0 && Number(invs[1].total_amount) === 60
    && (await pool.query(`SELECT sessions_used, current_period_end FROM ${S}.patient_memberships WHERE id = $1`, [MID])).rows[0].sessions_used === 0);
  await M.runBilling(pool, { today: '2026-03-01' });
  check('...once (running it again issues nothing)', (await pool.query(`SELECT count(*)::int n FROM ${S}.billing_invoices WHERE membership_id = $1`, [MID])).rows[0].n === 2);
  await M.runBilling(pool, { today: '2026-03-20' });
  check('an invoice 14+ days overdue makes the membership past due (benefits pause)', (await pool.query(`SELECT status FROM ${S}.patient_memberships WHERE id = $1`, [MID])).rows[0].status === 'past_due'
    && (await call('GET', `/api/memberships/patients/${A}/benefits`, desk.token)).body.member === false);
  await pool.query(`UPDATE ${S}.billing_invoices SET status = 'paid', amount_paid = total_amount, balance_due = 0 WHERE membership_id = $1`, [MID]);
  await M.runBilling(pool, { today: '2026-03-20' });
  check('...and active again once paid', (await pool.query(`SELECT status FROM ${S}.patient_memberships WHERE id = $1`, [MID])).rows[0].status === 'active');
  const early = await call('POST', `/api/memberships/${MID}/cancel`, desk.token, {});
  check(`cancelling inside the minimum term is refused, saying from when (got ${early.status} ${JSON.stringify(early.body)})`, early.status === 409 && early.body.code === 'min_term' && early.body.until === '2026-04-30');
  const forced = await call('POST', `/api/memberships/${MID}/cancel`, desk.token, { force: true });
  check('staff can override: it ends at the end of the period', forced.status === 200 && forced.body.cancel_at_period_end === true && forced.body.status === 'active');
  await M.runBilling(pool, { today: '2026-03-28' });
  check('...and the daily job ends it then, with no further invoice', (await pool.query(`SELECT status FROM ${S}.patient_memberships WHERE id = $1`, [MID])).rows[0].status === 'ended'
    && (await pool.query(`SELECT count(*)::int n FROM ${S}.billing_invoices WHERE membership_id = $1`, [MID])).rows[0].n === 2);
  // card billing
  check('card billing needs card payments set up', (await call('POST', `/api/memberships/patients/${B}`, desk.token, { plan_id: PLAN, billing_method: 'card' })).status === 409);
  const acct = 'acct_' + crypto.randomBytes(5).toString('hex');
  await pool.query('UPDATE public.practices SET stripe_account_id = $2, stripe_charges_enabled = true WHERE id::text = $1', [t.practiceId, acct]);
  const card = await call('POST', `/api/memberships/patients/${B}`, desk.token, { plan_id: PLAN, billing_method: 'card' });
  const co = calls.filter((c) => c[0] === 'checkout').pop();
  check(`card billing starts a Stripe subscription checkout on the practice's account (got ${card.status})`, card.status === 201 && /checkout\.stripe\.example/.test(card.body.checkoutUrl)
    && co[1].mode === 'subscription' && co[2].stripeAccount === acct && co[1].line_items[0].price_data.recurring.interval === 'month' && co[1].line_items[0].price_data.unit_amount === 6000
    && co[1].line_items[1].price_data.unit_amount === 2000 && card.body.membership.status === 'pending_payment');
  const BM = card.body.membership.id;
  const subId = 'sub_' + RUN;
  await hook({ id: 'evt_c1', type: 'checkout.session.completed', account: acct, data: { object: { id: 'cs_x', mode: 'subscription', subscription: subId, customer: 'cus_1', metadata: { aureoncare_kind: 'membership', practice_id: String(t.practiceId), membership_id: BM } } } });
  check('completing Stripe\'s page activates the membership', (await pool.query(`SELECT status, stripe_subscription_id FROM ${S}.patient_memberships WHERE id = $1`, [BM])).rows[0].stripe_subscription_id === subId);
  const ps = Math.floor(Date.UTC(2026, 11, 1) / 1000); const pe = Math.floor(Date.UTC(2027, 0, 1) / 1000);
  const paidEvt = { id: 'evt_i1', type: 'invoice.paid', account: acct, data: { object: { id: 'in_' + RUN, object: 'invoice', amount_paid: 8000, currency: 'eur', parent: { subscription_details: { subscription: subId } }, lines: { data: [{ period: { start: ps, end: pe } }] } } } };
  const ip = await hook(paidEvt); await hook(paidEvt);
  const binv = (await pool.query(`SELECT i.status, i.total_amount, (SELECT count(*)::int FROM ${S}.billing_payments p WHERE p.invoice_id = i.id) AS pays FROM ${S}.billing_invoices i WHERE membership_id = $1`, [BM])).rows;
  check(`each paid renewal is recorded once as a paid invoice with a card payment (got ${ip.status} ${JSON.stringify(binv)})`, binv.length === 1 && binv[0].status === 'paid' && Number(binv[0].total_amount) === 80 && binv[0].pays === 1);
  // portal
  const raB = crypto.randomBytes(32).toString('hex'); const hB = crypto.createHash('sha256').update(raB).digest('hex');
  await pool.query(`INSERT INTO ${S}.patient_portal_sessions (patient_id, session_token, expires_at) VALUES ($1, $2, now() + interval '1 hour')`, [B, hB]);
  await pool.query("SELECT control.register_portal_session($1, $2, now() + interval '1 hour')", [hB, t.tenant.id]);
  const pm = (await call('GET', `/api/patient-portal/${B}/memberships`, raB)).body;
  check('the portal shows the patient\'s membership and plans to join', pm.memberships.some((m) => m.id === BM && m.status === 'active') && pm.plans.some((p) => p.id === PLAN) && pm.cardPayments === true);
  check('the patient cannot cancel inside the minimum term', (await call('POST', `/api/patient-portal/${B}/memberships/${BM}/cancel`, raB)).status === 409);
  const joinE = await call('POST', `/api/patient-portal/${E}/memberships/join`, raE, { plan_id: PLAN });
  check('a patient joins online by card', joinE.status === 201 && /checkout\.stripe\.example/.test(joinE.body.checkoutUrl));
  const forcedB = await call('POST', `/api/memberships/${BM}/cancel`, desk.token, { force: true });
  check('cancelling a card membership tells Stripe (at period end)', forcedB.status === 200 && calls.some((c) => c[0] === 'sub.update' && c[1] === subId && c[2].cancel_at_period_end === true && c[3].stripeAccount === acct));
  await hook({ id: 'evt_s1', type: 'customer.subscription.deleted', account: acct, data: { object: { id: subId, status: 'canceled', cancel_at_period_end: false } } });
  check('Stripe ending the subscription ends the membership', (await pool.query(`SELECT status FROM ${S}.patient_memberships WHERE id = $1`, [BM])).rows[0].status === 'ended');
  report();
})().catch(report);
