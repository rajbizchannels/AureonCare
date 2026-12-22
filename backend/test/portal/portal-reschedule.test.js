// Patient rescheduling from the portal and the app: POST …/appointments/:id/reschedule, the slot
// list (GET …/appointment-slots) and the portal PUT that moves an appointment. Requests are sent
// the way the mobile app sends them (Authorization: Bearer, JSON). Demo data only.

const path = require('path');
const crypto = require('crypto');

const BACKEND = path.join(__dirname, '..', '..');
process.env.PORT = process.env.TEST_PORT || '4893';
process.env.NODE_ENV = 'development';
process.env.AC_JWT_S = process.env.AC_JWT_S || crypto.randomBytes(48).toString('base64');
process.env.AC_TK_S = process.env.AC_TK_S || process.env.AC_JWT_S;
process.env.AC_IDX_K = process.env.AC_IDX_K || crypto.randomBytes(32).toString('base64');
process.env.AC_PW_BREACH_CHECK = 'false';
process.env.FRONTEND_URL = 'https://app.example.test';
const BASE = `http://127.0.0.1:${process.env.PORT}`;

const outbox = [];
const notify = require(path.join(BACKEND, 'services/notificationService.js'));
notify.sendEmail = async (to, subject, html) => { outbox.push({ to, subject, html }); return { sent: true }; };
const pool = require(path.join(BACKEND, 'db.js'));
const { expandLink, firstLinkIn, tokenOf } = require(path.join(__dirname, '..', 'helpers', 'links.js'));
const bcrypt = require(path.join(BACKEND, '..', 'node_modules', 'bcryptjs'));
const { provisionTenant } = require(path.join(BACKEND, 'services/tenantProvisioning.js'));
require(path.join(BACKEND, 'server.js'));

const results = [];
const check = (n, c) => results.push([n, !!c]);
const obj = (v) => v || {};
const app = async (method, url, token, body) => {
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
const pad = (n) => String(n).padStart(2, '0');
// Wall-clock times in UTC (the test practice's zone is set to UTC).
const wall = (d) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:00`;
const dayAt = (offsetDays, hh, mm = 0) => {
  const d = new Date(Date.now() + offsetDays * 86400000);
  return wall(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), hh, mm)));
};

(async () => {
  for (let i = 0; i < 40; i++) { try { await fetch(BASE + '/health'); break; } catch { await new Promise((r) => setTimeout(r, 250)); } }
  const RUN = crypto.randomBytes(3).toString('hex');
  const PW = 'A-Strong-Passphrase!23';
  const t = await provisionTenant(pool, { name: `Harbour Clinic ${RUN}` });
  const T = t.tenant.schema_name;
  await pool.query(`UPDATE public.practices SET timezone = 'UTC' WHERE id = $1`, [t.practiceId]);
  const mk = async (role, provider, last = role) => {
    const email = `${role}_${last}_${RUN}@example.com`;
    const { rows: [u] } = await pool.query(`INSERT INTO public.users (id,email,first_name,last_name,role,status,password_hash,practice_id,created_at)
      VALUES (gen_random_uuid(),$1,'Sam',$2,$3,'active',$4,$5,NOW()) RETURNING id`, [email, last, role, await bcrypt.hash(PW, 12), t.practiceId]);
    await pool.query(`INSERT INTO public.memberships (user_id, practice_id, role, status) VALUES ($1,$2,$3,'active') ON CONFLICT DO NOTHING`, [u.id, t.practiceId, role]);
    if (provider) await pool.query(`INSERT INTO public.providers (id, first_name, last_name, specialization, license_number, email) VALUES ($1,'Sam',$2,'General Practice','GMC 1',$3)`, [u.id, last, email]);
    return { id: u.id, email, token: obj((await app('POST', '/auth/login', null, { email, password: PW })).body).token };
  };
  const admin = await mk('admin');
  const doctor = await mk('doctor', true, 'Okafor');
  const doctor2 = await mk('doctor', true, 'Lindqvist');

  const mkPatient = async (first) => {
    const pid = crypto.randomUUID(); const email = `pt_${first.toLowerCase()}_${RUN}@example.com`;
    await pool.query(`INSERT INTO public.users (id,email,first_name,last_name,role,status,practice_id,created_at) VALUES ($1,$2,$3,'Demo','patient','active',$4,NOW())`, [pid, email, first, t.practiceId]);
    await pool.query(`INSERT INTO ${T}.patients (id, first_name, last_name, status, mrn, date_of_birth, email) VALUES ($1,$2,'Demo','Active',$3,'1980-05-06',$4)`,
      [pid, first, `MRN-${first}-${RUN}`, email]);
    await app('POST', '/portal-invites', admin.token, { patientId: pid });
    const mail = outbox.filter((m) => m.to === email).pop();
    await app('POST', '/portal-invites/accept', null, { token: tokenOf(await expandLink(firstLinkIn(mail.html), BASE)), password: PW });
    const pl = await app('POST', '/patient-portal/login', null, { email, password: PW });
    return { id: pid, email, token: obj(pl.body).sessionToken };
  };
  const pat = await mkPatient('Rosa');
  const other = await mkPatient('Ivo');
  check('two demo patients sign in to the portal', Boolean(pat.token && other.token));

  const appt = async (patientId, providerId, start, minutes = 30, extra = {}) => {
    const end = wall(new Date(Date.parse(start.replace(' ', 'T') + 'Z') + minutes * 60000));
    const { rows: [a] } = await pool.query(
      `INSERT INTO ${T}.appointments (patient_id, provider_id, practice_id, appointment_type, start_time, end_time, duration_minutes, status, reason)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'Check-up') RETURNING id`,
      [patientId, providerId, t.practiceId, extra.type || 'Consultation', start, end, minutes, extra.status || 'scheduled']);
    return a.id;
  };
  const row = async (id) => (await pool.query(
    `SELECT *, to_char(start_time,'YYYY-MM-DD HH24:MI:SS') AS s, to_char(previous_start_time,'YYYY-MM-DD HH24:MI:SS') AS ps FROM ${T}.appointments WHERE id = $1`, [id])).rows[0];
  const P = `/patient-portal/${pat.id}`;
  const D = 9; // days ahead, outside any notice period
  const targetDay = dayAt(D, 0).slice(0, 10);
  const dow = new Date(`${targetDay}T00:00:00Z`).getUTCDay();

  // ── success ───────────────────────────────────────────────────────────────────
  const a1 = await appt(pat.id, doctor.id, dayAt(D, 10));
  await pool.query(`UPDATE ${T}.appointments SET reminder_sent_at = now() WHERE id = $1`, [a1]);
  await pool.query(`INSERT INTO ${T}.reminder_deliveries (kind, appointment_id, recipient_id, channel, for_date, status) VALUES ('patient',$1,$2,'email',CURRENT_DATE,'sent')`, [a1, pat.id]);
  outbox.length = 0;
  const ok = await app('POST', `${P}/appointments/${a1}/reschedule`, pat.token, { start_time: dayAt(D, 11), reason: 'Work clash' });
  const r1 = await row(a1);
  check(`the patient moves their appointment (got ${ok.status})`, ok.status === 200 && ok.body.id === a1 && r1.s === dayAt(D, 11));
  check('...the response carries previous_start_time', Boolean(ok.body.previous_start_time) && r1.ps === dayAt(D, 10));
  check('...and the move is recorded (rescheduled_at, rescheduled_by, reschedule_count)', r1.rescheduled_at && String(r1.rescheduled_by) === pat.id && r1.reschedule_count === 1);
  check('...the end time keeps the appointment length', (new Date(r1.end_time) - new Date(r1.start_time)) === 30 * 60000);
  check('...REMINDERS RESET: reminder_sent_at cleared and old reminder claims removed',
    r1.reminder_sent_at === null && (await pool.query(`SELECT 1 FROM ${T}.reminder_deliveries WHERE appointment_id = $1`, [a1])).rows.length === 0);
  const audit = (await pool.query(`SELECT * FROM ${T}.audit_logs WHERE appointment_id = $1 AND action_type = 'update'`, [a1])).rows;
  check('...it is audited in the practice', audit.length === 1 && /rescheduled/.test(audit[0].action_description));
  await new Promise((r) => setTimeout(r, 300));
  check('...and the patient and the provider are emailed', outbox.some((m) => m.to === pat.email && /Rescheduled/.test(m.subject))
    && outbox.some((m) => m.to === doctor.email && /Rescheduled/.test(m.subject)));

  // ── refusals ──────────────────────────────────────────────────────────────────
  const busy = await appt(other.id, doctor.id, dayAt(D, 14));
  const clash = await app('POST', `${P}/appointments/${a1}/reschedule`, pat.token, { start_time: dayAt(D, 14, 15) });
  check(`CLASH with the provider's other appointment -> 409 provider (got ${clash.status} ${obj(clash.body).conflictType})`, clash.status === 409 && clash.body.conflictType === 'provider');
  check('...and nothing moved', (await row(a1)).s === dayAt(D, 11));
  const mine = await appt(pat.id, doctor2.id, dayAt(D, 15));
  const pclash = await app('POST', `${P}/appointments/${a1}/reschedule`, pat.token, { start_time: dayAt(D, 15) });
  check(`the patient's own other appointment -> 409 patient (got ${pclash.status})`, pclash.status === 409 && pclash.body.conflictType === 'patient');
  check('the same time -> 400', (await app('POST', `${P}/appointments/${a1}/reschedule`, pat.token, { start_time: dayAt(D, 11) })).status === 400);
  check('a time in the past -> 400', (await app('POST', `${P}/appointments/${a1}/reschedule`, pat.token, { start_time: dayAt(-2, 11) })).status === 400);
  check('not a time -> 400', (await app('POST', `${P}/appointments/${a1}/reschedule`, pat.token, { start_time: 'next tuesday' })).status === 400);
  const theirs = await app('POST', `${P}/appointments/${busy}/reschedule`, pat.token, { start_time: dayAt(D, 16) });
  check(`ANOTHER PATIENT'S appointment -> 404 (got ${theirs.status})`, theirs.status === 404);
  check('...and it did not move', (await row(busy)).s === dayAt(D, 14));
  check('another patient\'s session on this patient\'s URL -> 403', (await app('POST', `${P}/appointments/${a1}/reschedule`, other.token, { start_time: dayAt(D, 16) })).status === 403);
  check('no session -> 401', (await app('POST', `${P}/appointments/${a1}/reschedule`, null, { start_time: dayAt(D, 16) })).status === 401);
  const done = await appt(pat.id, doctor.id, dayAt(D + 1, 9), 30, { status: 'cancelled' });
  check('a cancelled appointment cannot be moved -> 409', (await app('POST', `${P}/appointments/${done}/reschedule`, pat.token, { start_time: dayAt(D + 1, 10) })).status === 409);

  // ── an ISO instant is converted to practice clock time ───────────────────────────
  const iso = new Date(Date.parse(dayAt(D, 12).replace(' ', 'T') + 'Z')).toISOString();
  const isoR = await app('POST', `${P}/appointments/${a1}/reschedule`, pat.token, { start_time: iso });
  check(`an ISO instant is accepted and converted (got ${isoR.status})`, isoR.status === 200 && (await row(a1)).s === dayAt(D, 12));

  // ── working hours (only for a provider who has them) ────────────────────────────
  await pool.query(`INSERT INTO ${T}.doctor_availability (provider_id, day_of_week, start_time, end_time, is_available) VALUES ($1,$2,'09:00','17:00',true)`, [doctor.id, dow]);
  const late = await app('POST', `${P}/appointments/${a1}/reschedule`, pat.token, { start_time: dayAt(D, 19) });
  check(`OUTSIDE the provider's working hours -> 409 hours (got ${late.status} ${obj(late.body).conflictType})`, late.status === 409 && late.body.conflictType === 'hours');
  const slots = await app('GET', `${P}/appointment-slots?provider_id=${doctor.id}&date=${targetDay}&appointment_id=${a1}`, pat.token);
  const starts = Array.isArray(slots.body) ? slots.body.map((s) => s.startTime) : [];
  check(`the slot list answers in practice clock time (got ${slots.status}, ${starts.length} slots)`, slots.status === 200 && starts.length > 0
    && starts.every((s) => /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(s)) && slots.body.every((s) => s.available === true && s.endTime));
  check('...only inside working hours', starts.every((s) => s.slice(11, 16) >= '09:00' && s.slice(11, 16) <= '16:30'));
  check('...not over the provider\'s other appointment', !starts.includes(`${targetDay}T14:00:00`) && !starts.includes(`${targetDay}T13:45:00`));
  check('...not over the patient\'s own other appointment', !starts.includes(`${targetDay}T15:00:00`));
  check('...but the appointment being moved does not block its own time', starts.includes(`${targetDay}T12:00:00`));
  const viaSlot = starts.find((s) => s > `${targetDay}T09:59` && s < `${targetDay}T11:00`);
  check('a slot from the list can be booked by reschedule', (await app('POST', `${P}/appointments/${a1}/reschedule`, pat.token, { start_time: viaSlot.replace('T', ' ') })).status === 200);
  check('the slot list needs provider_id and a date', (await app('GET', `${P}/appointment-slots?date=${targetDay}`, pat.token)).status === 400
    && (await app('GET', `${P}/appointment-slots?provider_id=${doctor.id}&date=tomorrow`, pat.token)).status === 400);
  const freeDr2 = await app('GET', `${P}/appointment-slots?provider_id=${doctor2.id}&date=${targetDay}`, pat.token);
  check('a provider with no working hours configured is offered a full day', freeDr2.status === 200 && freeDr2.body.length > 10);
  // Booking follows the same rules.
  const bookLate = await app('POST', `${P}/appointments`, pat.token, { provider_id: doctor.id, start_time: dayAt(D, 20), end_time: dayAt(D, 20, 30), appointment_type: 'Consultation' });
  check(`BOOKING outside working hours is refused too (got ${bookLate.status} ${obj(bookLate.body).conflictType})`, bookLate.status === 409 && bookLate.body.conflictType === 'hours');
  const bookBusy = await app('POST', `${P}/appointments`, pat.token, { provider_id: doctor.id, start_time: dayAt(D, 14), end_time: dayAt(D, 14, 30) });
  check('...and over the provider\'s other appointment (409 provider)', bookBusy.status === 409 && bookBusy.body.conflictType === 'provider');

  // ── notice period and practice settings ──────────────────────────────────────────
  const soon = await appt(pat.id, doctor2.id, wall(new Date(Date.now() + 5 * 3600000)));
  await pool.query(`INSERT INTO ${T}.provider_booking_config (provider_id, reschedule_hours_before, cancellation_hours_before, allow_rescheduling) VALUES ($1, 24, 24, true)`, [doctor2.id]);
  const late2 = await app('POST', `${P}/appointments/${soon}/reschedule`, pat.token, { start_time: dayAt(D + 2, 10) });
  check(`inside the NOTICE PERIOD -> 403 notice_period (got ${late2.status} ${obj(late2.body).code})`, late2.status === 403 && late2.body.code === 'notice_period' && late2.body.noticeHours === 24);
  await pool.query(`UPDATE ${T}.provider_booking_config SET allow_rescheduling = false WHERE provider_id = $1`, [doctor2.id]);
  const na = await app('POST', `${P}/appointments/${mine}/reschedule`, pat.token, { start_time: dayAt(D + 2, 11) });
  check(`a practice that does not allow moves -> 403 not_allowed (got ${na.status} ${obj(na.body).code})`, na.status === 403 && na.body.code === 'not_allowed');
  await pool.query(`UPDATE ${T}.provider_booking_config SET allow_rescheduling = true WHERE provider_id = $1`, [doctor2.id]);

  // ── deposit carried over ─────────────────────────────────────────────────────────
  await pool.query(`INSERT INTO ${T}.appointment_types (name, duration_minutes, is_active, deposit_amount, deposit_scope) VALUES ('Implant Consult', 45, true, 50, 'online')`);
  const booked = await app('POST', `${P}/appointments`, pat.token, { provider_id: doctor2.id, start_time: dayAt(D + 3, 10), end_time: dayAt(D + 3, 10, 45), duration_minutes: 45, appointment_type: 'Implant Consult' });
  check(`a booking with a deposit (got ${booked.status})`, booked.status === 201 && obj(booked.body.deposit).amount === 50);
  const depAppt = booked.body.id;
  const before = await row(depAppt);
  const invCount = async () => Number((await pool.query(`SELECT count(*) FROM ${T}.billing_invoices WHERE patient_id = $1`, [pat.id])).rows[0].count);
  const n0 = await invCount();
  const dep = await app('POST', `${P}/appointments/${depAppt}/reschedule`, pat.token, { start_time: dayAt(D + 3, 13) });
  check(`DEPOSIT CARRIED OVER: same appointment, same deposit invoice (got ${dep.status})`, dep.status === 200 && dep.body.id === depAppt
    && obj(dep.body.deposit).carriedOver === true && dep.body.deposit.invoiceId === before.deposit_invoice_id && dep.body.deposit.amount === 50
    && dep.body.deposit.status === 'requested');
  check('...no second deposit invoice', (await invCount()) === n0);
  check('...the appointment keeps its 45-minute length', (new Date((await row(depAppt)).end_time) - new Date((await row(depAppt)).start_time)) === 45 * 60000);
  const depSlots = await app('GET', `${P}/appointment-slots?provider_id=${doctor2.id}&date=${dayAt(D + 3, 0).slice(0, 10)}&appointment_id=${depAppt}`, pat.token);
  check('...and its slots are 45 minutes long', depSlots.status === 200 && depSlots.body.length > 0
    && (Date.parse(depSlots.body[0].endTime + 'Z') - Date.parse(depSlots.body[0].startTime + 'Z')) === 45 * 60000);
  const typed = await app('GET', `${P}/appointment-slots?provider_id=${doctor2.id}&date=${dayAt(D + 4, 0).slice(0, 10)}&appointment_type=Implant%20Consult`, pat.token);
  check('a new booking\'s slots follow the appointment type\'s length', typed.status === 200
    && (Date.parse(typed.body[0].endTime + 'Z') - Date.parse(typed.body[0].startTime + 'Z')) === 45 * 60000);

  // ── the portal PUT ───────────────────────────────────────────────────────────────
  // doctor2 has no working hours configured, so any day is open.
  const a2 = await appt(pat.id, doctor2.id, dayAt(D + 5, 10));
  const putReason = await app('PUT', `${P}/appointments/${a2}`, pat.token, { reason: 'Follow-up on results' });
  const r2 = await row(a2);
  check(`PUT with only a reason changes only the reason (got ${putReason.status})`, putReason.status === 200 && r2.reason === 'Follow-up on results' && r2.s === dayAt(D + 5, 10) && r2.reschedule_count === 0);
  await appt(other.id, doctor2.id, dayAt(D + 5, 12));
  const putClash = await app('PUT', `${P}/appointments/${a2}`, pat.token, { startTime: dayAt(D + 5, 12), endTime: dayAt(D + 5, 12, 30) });
  check(`PUT that moves onto the provider's other appointment -> 409 (got ${putClash.status})`, putClash.status === 409 && putClash.body.conflictType === 'provider');
  const putPast = await app('PUT', `${P}/appointments/${a2}`, pat.token, { startTime: dayAt(-1, 12) });
  check('PUT into the past -> 400', putPast.status === 400);
  const putOk = await app('PUT', `${P}/appointments/${a2}`, pat.token, { startTime: dayAt(D + 5, 13), endTime: dayAt(D + 5, 13, 30) });
  const r3 = await row(a2);
  check(`PUT that moves to a free time is a recorded reschedule (got ${putOk.status})`, putOk.status === 200 && r3.s === dayAt(D + 5, 13) && r3.reschedule_count === 1 && r3.ps === dayAt(D + 5, 10));
  const putOther = await app('PUT', `/patient-portal/${pat.id}/appointments/${busy}`, pat.token, { reason: 'x' });
  check('PUT on another patient\'s appointment -> 404', putOther.status === 404);

  report();
})().catch(report);
