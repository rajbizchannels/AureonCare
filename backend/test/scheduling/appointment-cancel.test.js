// Cancelling appointments: POST /api/scheduling/cancel/:id now needs a staff session that may
// edit appointments or the portal session of the appointment's own patient; the portal's
// POST …/appointments/:id/cancel applies the practice's rules and the late-cancellation fee; the
// portal DELETE cancels instead of removing the row. Demo data only.

const path = require('path');
const crypto = require('crypto');

const BACKEND = path.join(__dirname, '..', '..');
process.env.PORT = process.env.TEST_PORT || '4894';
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
const hoursFromNow = (h) => wall(new Date(Date.now() + h * 3600000));

(async () => {
  for (let i = 0; i < 40; i++) { try { await fetch(BASE + '/health'); break; } catch { await new Promise((r) => setTimeout(r, 250)); } }
  const RUN = crypto.randomBytes(3).toString('hex');
  const PW = 'A-Strong-Passphrase!23';
  const t = await provisionTenant(pool, { name: `Quayside Clinic ${RUN}` });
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
  const billing = await mk('billing_manager');
  check('staff sign in', Boolean(admin.token && doctor.token && billing.token));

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

  const appt = async (patientId, providerId, start, extra = {}) => {
    const end = wall(new Date(Date.parse(start.replace(' ', 'T') + 'Z') + 30 * 60000));
    const { rows: [a] } = await pool.query(
      `INSERT INTO ${T}.appointments (patient_id, provider_id, practice_id, appointment_type, start_time, end_time, duration_minutes, status, reason)
       VALUES ($1,$2,$3,$4,$5,$6,30,$7,'Check-up') RETURNING id`,
      [patientId, providerId, t.practiceId, extra.type || 'Consultation', start, end, extra.status || 'scheduled']);
    return a.id;
  };
  const row = async (id) => (await pool.query(`SELECT * FROM ${T}.appointments WHERE id = $1`, [id])).rows[0];
  const P = `/patient-portal/${pat.id}`;
  const D = 9;

  // ── POST /api/scheduling/cancel/:id — who may call it ────────────────────────────
  const s1 = await appt(pat.id, doctor.id, dayAt(D, 9));
  const anon = await app('POST', `/scheduling/cancel/${s1}`, null, { cancellationReason: 'prank' });
  check(`UNAUTHENTICATED cancel -> 401 (got ${anon.status})`, anon.status === 401);
  check('...and the appointment is untouched', (await row(s1)).status === 'scheduled');
  check('a made-up bearer token -> 401', (await app('POST', `/scheduling/cancel/${s1}`, 'not-a-real-token', {})).status === 401);
  const noPerm = await app('POST', `/scheduling/cancel/${s1}`, billing.token, {});
  check(`a staff role that may not edit appointments -> 403 (got ${noPerm.status})`, noPerm.status === 403);
  const foreign = await app('POST', `/scheduling/cancel/${s1}`, other.token, {});
  check(`ANOTHER PATIENT'S portal session -> 403 (got ${foreign.status})`, foreign.status === 403);
  check('...and the appointment is still scheduled', (await row(s1)).status === 'scheduled');
  const own = await app('POST', `/scheduling/cancel/${s1}`, pat.token, { cancellationReason: 'Feeling better', cancelledBy: other.id });
  const rs1 = await row(s1);
  check(`the patient's own portal session cancels it (got ${own.status})`, own.status === 200 && own.body.success === true && rs1.status === 'cancelled');
  check('...recording the signed-in patient, not an id from the body', String(rs1.cancelled_by) === pat.id && rs1.cancellation_reason === 'Feeling better' && rs1.cancelled_at);
  check('cancelling it again -> 400', (await app('POST', `/scheduling/cancel/${s1}`, pat.token, {})).status === 400);

  const s2 = await appt(other.id, doctor.id, dayAt(D, 10));
  const staff = await app('POST', `/scheduling/cancel/${s2}`, doctor.token, { cancellationReason: 'Clinic closed' });
  const rs2 = await row(s2);
  check(`STAFF with scheduling permission cancel (got ${staff.status})`, staff.status === 200 && rs2.status === 'cancelled' && String(rs2.cancelled_by) === doctor.id);
  const staffAudit = (await pool.query(`SELECT * FROM ${T}.audit_logs WHERE appointment_id = $1`, [s2])).rows;
  check('...and it is audited', staffAudit.length === 1 && /cancelled/.test(staffAudit[0].action_description));
  check('an unknown appointment -> 404 for staff', (await app('POST', `/scheduling/cancel/${crypto.randomUUID()}`, doctor.token, {})).status === 404);

  // ── the portal's own cancel ──────────────────────────────────────────────────────
  const c1 = await appt(pat.id, doctor.id, dayAt(D, 11));
  outbox.length = 0;
  const pc = await app('POST', `${P}/appointments/${c1}/cancel`, pat.token, { reason: 'Travelling' });
  const rc1 = await row(c1);
  check(`the portal cancel works (got ${pc.status})`, pc.status === 200 && obj(pc.body.appointment).id === c1 && pc.body.appointment.status === 'cancelled');
  check('...sets cancelled_at, cancelled_by and cancellation_reason', rc1.status === 'cancelled' && rc1.cancelled_at && String(rc1.cancelled_by) === pat.id && rc1.cancellation_reason === 'Travelling');
  check('...no fee outside the late-cancel window', !('fee' in pc.body));
  const pAudit = (await pool.query(`SELECT * FROM ${T}.audit_logs WHERE appointment_id = $1`, [c1])).rows;
  check('...is audited as the patient', pAudit.length === 1 && pAudit[0].user_role === 'patient');
  await new Promise((r) => setTimeout(r, 300));
  check('...and the patient and the provider are emailed', outbox.some((m) => m.to === pat.email && /Cancelled/.test(m.subject))
    && outbox.some((m) => m.to === doctor.email && /Cancelled/.test(m.subject)));
  check('cancelling it twice -> 409', (await app('POST', `${P}/appointments/${c1}/cancel`, pat.token, {})).status === 409);

  const c2 = await appt(other.id, doctor.id, dayAt(D, 12));
  const notMine = await app('POST', `${P}/appointments/${c2}/cancel`, pat.token, {});
  check(`another patient's appointment on the portal -> 404 (got ${notMine.status})`, notMine.status === 404 && (await row(c2)).status === 'scheduled');
  check('another patient\'s session on this URL -> 403', (await app('POST', `${P}/appointments/${c1}/cancel`, other.token, {})).status === 403);
  check('no session -> 401', (await app('POST', `${P}/appointments/${c1}/cancel`, null, {})).status === 401);
  const past = await appt(pat.id, doctor.id, dayAt(-2, 10));
  check('an appointment in the past -> 400', (await app('POST', `${P}/appointments/${past}/cancel`, pat.token, {})).status === 400);

  // ── the practice's rules ─────────────────────────────────────────────────────────
  await pool.query(`INSERT INTO ${T}.provider_booking_config (provider_id, cancellation_hours_before, allow_cancellation) VALUES ($1, 24, true)`, [doctor2.id]);
  const soon = await appt(pat.id, doctor2.id, hoursFromNow(5));
  const notice = await app('POST', `${P}/appointments/${soon}/cancel`, pat.token, {});
  check(`inside the NOTICE PERIOD -> 403 notice_period (got ${notice.status} ${obj(notice.body).code})`,
    notice.status === 403 && notice.body.code === 'notice_period' && notice.body.noticeHours === 24);
  check('...and it stays booked', (await row(soon)).status === 'scheduled');
  const viaOld = await app('POST', `/scheduling/cancel/${soon}`, pat.token, {});
  check('the old route holds the patient to the same notice period', viaOld.status === 403 && viaOld.body.code === 'notice_period');
  await pool.query(`UPDATE ${T}.provider_booking_config SET allow_cancellation = false WHERE provider_id = $1`, [doctor2.id]);
  const later = await appt(pat.id, doctor2.id, dayAt(D, 13));
  const off = await app('POST', `${P}/appointments/${later}/cancel`, pat.token, {});
  check(`online cancellation switched off -> 403 not_allowed (got ${off.status})`, off.status === 403 && off.body.code === 'not_allowed');
  const deskCancel = await app('POST', `/scheduling/cancel/${soon}`, admin.token, { cancellationReason: 'Called the desk' });
  check('staff can still cancel inside the notice period', deskCancel.status === 200 && (await row(soon)).status === 'cancelled');

  // ── late-cancellation fee ────────────────────────────────────────────────────────
  await pool.query(`INSERT INTO ${T}.appointment_types (name, duration_minutes, is_active, late_cancel_fee, late_cancel_hours) VALUES ('Physio Session', 30, true, 40, 72)`);
  const f1 = await appt(pat.id, doctor.id, dayAt(2, 10), { type: 'Physio Session' });
  const feeOut = await app('POST', `${P}/appointments/${f1}/cancel`, pat.token, { reason: 'Clash' });
  const fee = obj(obj(feeOut.body).fee);
  check(`a cancellation inside the late window carries the FEE (got ${feeOut.status} ${JSON.stringify(fee)})`, feeOut.status === 200 && fee.amount === 40 && fee.invoiceId);
  const inv = fee.invoiceId ? (await pool.query(`SELECT * FROM ${T}.billing_invoices WHERE id = $1`, [fee.invoiceId])).rows[0] : null;
  check('...on an invoice to the patient', inv && String(inv.patient_id) === pat.id && Number(inv.total_amount) === 40);
  const rf1 = await row(f1);
  check('...and the appointment records it', rf1.fee_kind === 'late_cancel' && Number(rf1.fee_amount) === 40);
  const f2 = await appt(pat.id, doctor.id, dayAt(D, 15), { type: 'Physio Session' });
  const noFee = await app('POST', `${P}/appointments/${f2}/cancel`, pat.token, {});
  check('outside the late window there is no fee', noFee.status === 200 && !('fee' in noFee.body) && !(await row(f2)).fee_kind);

  // ── the portal DELETE is a cancellation now ──────────────────────────────────────
  const d1 = await appt(pat.id, doctor.id, dayAt(D, 16));
  const del = await app('DELETE', `${P}/appointments/${d1}`, pat.token);
  const rd1 = await row(d1);
  check(`DELETE answers 200 (got ${del.status})`, del.status === 200 && typeof del.body.message === 'string');
  check('...and NO LONGER REMOVES THE ROW: it is cancelled', rd1 && rd1.status === 'cancelled' && String(rd1.cancelled_by) === pat.id);
  const d2 = await appt(other.id, doctor.id, dayAt(D, 17));
  check('DELETE on another patient\'s appointment -> 404, row kept', (await app('DELETE', `${P}/appointments/${d2}`, pat.token)).status === 404 && (await row(d2)).status === 'scheduled');
  const dSoon = await appt(pat.id, doctor2.id, hoursFromNow(6));
  await pool.query(`UPDATE ${T}.provider_booking_config SET allow_cancellation = true WHERE provider_id = $1`, [doctor2.id]);
  const dNotice = await app('DELETE', `${P}/appointments/${dSoon}`, pat.token);
  check('DELETE keeps to the notice period too', dNotice.status === 403 && dNotice.body.code === 'notice_period' && (await row(dSoon)).status === 'scheduled');

  // ── the confirmation email points at the portal, not at a POST-only API route ──────
  {
    const { renderAppointmentConfirmationEmail } = require('../../services/emailTemplates');
    const html = renderAppointmentConfirmationEmail({
      appointment: { id: 'apt-123', start_time: new Date().toISOString(), appointment_type: 'Check-up', duration_minutes: 30, reason: 'x' },
      patient: { first_name: 'A', last_name: 'B' }, provider: { first_name: 'C', last_name: 'D' }, frontendUrl: 'https://app.example.test/',
    });
    check('email Cancel button opens the portal cancel dialog', html.includes('https://app.example.test/?type=patient&amp;appointment=apt-123&amp;action=cancel') || html.includes('https://app.example.test/?type=patient&appointment=apt-123&action=cancel'));
    check('email offers Reschedule through the portal too', html.includes('action=reschedule'));
    check('email no longer links to /api/scheduling/cancel', !html.includes('/api/scheduling/cancel'));
  }

  // ── the old reschedule route is no longer open either ─────────────────────────────
  const r1 = await appt(pat.id, doctor.id, dayAt(D, 8));
  check('UNAUTHENTICATED /scheduling/reschedule -> 401', (await app('POST', `/scheduling/reschedule/${r1}`, null, { newStartTime: dayAt(D, 7) })).status === 401);
  check('another patient on /scheduling/reschedule -> 403', (await app('POST', `/scheduling/reschedule/${r1}`, other.token, { newStartTime: dayAt(D, 7) })).status === 403);

  report();
})().catch(report);
