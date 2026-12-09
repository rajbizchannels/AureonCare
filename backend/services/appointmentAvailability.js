/**
 * Whether a patient may have an appointment at a given time — one set of rules for booking in the
 * portal, rescheduling, and the slot list the portal and the app offer.
 *
 * Appointment times are practice-local WALL-CLOCK times (`timestamp without time zone`). Everything
 * here works on "YYYY-MM-DD HH:MM:SS" strings read with to_char, so neither the server's time zone
 * nor the JS Date parser ever shifts them. Strings of that one shape compare correctly as text.
 *
 * A time is refused when:
 *   provider  the provider has another appointment, or runs a group session, that overlaps it
 *   hours     the provider has working hours configured (doctor_availability) and it falls outside
 *             them, or the provider is on time off / rostered to a medical camp. A provider with no
 *             working hours configured is not limited to any hours.
 *   patient   the patient already has an appointment that overlaps it
 * `excludeAppointmentId` leaves one appointment out (the one being moved), so it never clashes
 * with itself.
 */
const { toWallClock, validZone } = require('../utils/wallClock');

const INACTIVE = `('cancelled','canceled','completed','no_show','no-show')`;
const MOVABLE = ['scheduled', 'confirmed', 'pending', 'booked', 'rescheduled'];
const WALL = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?$/;
const OFFSET = /(?:Z|[+-]\d{2}(?::?\d{2})?)$/i;
const DEFAULT_DAY = { start: '08:00:00', end: '18:00:00' };

const pad = (n) => String(n).padStart(2, '0');
const fmt = (d) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
/** A wall-clock string as a UTC Date, for arithmetic only (never displayed as an instant). */
const asUtc = (wall) => {
  const m = WALL.exec(String(wall || '').trim());
  if (!m) return null;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0)));
  // Reject 2026-02-31 and 25:00: Date.UTC rolls them over.
  if (d.getUTCFullYear() !== +m[1] || d.getUTCMonth() !== +m[2] - 1 || d.getUTCDate() !== +m[3] || d.getUTCHours() !== +m[4]) return null;
  return d;
};
const addMinutes = (wall, minutes) => fmt(new Date(asUtc(wall).getTime() + minutes * 60000));
const minutesBetween = (a, b) => Math.round((asUtc(b).getTime() - asUtc(a).getTime()) / 60000);
const timeOf = (wall) => wall.slice(11, 19);
const dateOf = (wall) => wall.slice(0, 10);
const dayOfWeek = (wall) => asUtc(wall).getUTCDay();

/**
 * A client's time as practice wall-clock "YYYY-MM-DD HH:MM:SS", or null when it is not a time.
 * An instant with an offset ("…Z", older app builds) is converted into `tz`.
 */
function normalizeStart(value, tz) {
  if (value == null || value === '') return null;
  let v = String(value).trim();
  if (OFFSET.test(v)) {
    if (Number.isNaN(new Date(v).getTime())) return null;
    v = toWallClock(v, validZone(tz) ? tz : 'UTC');
  }
  const d = asUtc(v);
  return d ? fmt(d) : null;
}

/** Practice-local "now" as wall clock. Without a known zone, the server's own clock (as before). */
function nowWall(tz) {
  if (validZone(tz)) return toWallClock(new Date().toISOString(), tz);
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

/** The zones a booking is made in: the patient's own, the practice's. */
async function zonesFor(db, patientId, practiceId) {
  try {
    const { rows: [z] } = await db.query(
      `SELECT p.timezone AS patient_tz, pr.timezone AS practice_tz
         FROM (SELECT 1) one
         LEFT JOIN patients p ON p.id::text = $1::text
         LEFT JOIN public.practices pr ON pr.id::text = $2::text`, [patientId || null, practiceId || null]);
    const patientTz = validZone(z && z.patient_tz) ? z.patient_tz : null;
    const practiceTz = validZone(z && z.practice_tz) ? z.practice_tz : null;
    return { patientTz, practiceTz, inputTz: patientTz || practiceTz, clinicTz: practiceTz || patientTz };
  } catch (_) {
    return { patientTz: null, practiceTz: null, inputTz: null, clinicTz: null };
  }
}

/** The provider's own booking rules (provider_booking_config), else the practice's appointment settings. */
async function policyFor(db, providerId) {
  let cfg = null;
  if (providerId) {
    try { cfg = (await db.query('SELECT * FROM provider_booking_config WHERE provider_id::text = $1::text', [providerId])).rows[0] || null; } catch (_) { cfg = null; }
  }
  let clinic = null;
  try { clinic = (await db.query('SELECT * FROM clinic_appointment_settings ORDER BY id LIMIT 1')).rows[0] || null; } catch (_) { clinic = null; }
  const n = (v) => (v == null || v === '' ? null : Number(v));
  const clinicNotice = clinic ? n(clinic.cancellation_deadline) : null;
  return {
    allowRescheduling: cfg ? cfg.allow_rescheduling !== false : true,
    allowCancellation: cfg ? cfg.allow_cancellation !== false : true,
    rescheduleNoticeHours: cfg ? (n(cfg.reschedule_hours_before) ?? n(cfg.cancellation_hours_before) ?? 0) : (clinicNotice ?? 0),
    cancelNoticeHours: cfg ? (n(cfg.cancellation_hours_before) ?? 0) : (clinicNotice ?? 0),
    slotIntervalMinutes: (cfg && n(cfg.slot_interval_minutes)) || (clinic && n(clinic.slot_interval)) || 30,
  };
}

/** Hours from now until an appointment, both read as practice wall clock. */
const hoursUntil = (startWall, tz) => minutesBetween(nowWall(tz), startWall) / 60;

/**
 * Everything that decides availability between `from` and `to` (wall clock), loaded once so a whole
 * day of slots is judged without a query per slot.
 */
async function loadContext(db, { providerId, patientId, from, to, excludeAppointmentId = null }) {
  const W = (col) => `to_char(${col}, 'YYYY-MM-DD HH24:MI:SS')`;
  const ex = excludeAppointmentId ? String(excludeAppointmentId) : null;
  const ctx = { providerAppts: [], patientAppts: [], groupSessions: [], away: [], hours: null };
  if (providerId) {
    ctx.providerAppts = (await db.query(
      `SELECT id, ${W('start_time')} AS s, ${W('end_time')} AS e FROM appointments
        WHERE provider_id::text = $1::text AND status NOT IN ${INACTIVE}
          AND start_time < $3::timestamp AND end_time > $2::timestamp AND ($4::text IS NULL OR id::text <> $4::text)`,
      [providerId, from, to, ex])).rows;
    ctx.groupSessions = (await db.query(
      `SELECT title, ${W('start_time')} AS s, ${W('end_time')} AS e FROM group_sessions
        WHERE provider_id::text = $1::text AND status = 'scheduled' AND start_time < $3::timestamp AND end_time > $2::timestamp`,
      [providerId, from, to]).catch(() => ({ rows: [] }))).rows;
    const off = (await db.query(
      `SELECT ${W('start_date')} AS s, ${W('end_date')} AS e FROM doctor_time_off
        WHERE provider_id::text = $1::text AND start_date < $3::timestamp AND end_date > $2::timestamp`,
      [providerId, from, to]).catch(() => ({ rows: [] }))).rows;
    const camps = (await db.query(
      `SELECT ${W('c.starts_at')} AS s, ${W('c.ends_at')} AS e FROM camp_staff s JOIN camps c ON c.id = s.camp_id
        WHERE s.user_id::text = $1::text AND c.status IN ('published', 'in_progress')
          AND c.starts_at < $3::timestamp AND c.ends_at > $2::timestamp`,
      [providerId, from, to]).catch(() => ({ rows: [] }))).rows;
    ctx.away = [...off, ...camps];
    const avail = (await db.query(
      `SELECT day_of_week, is_available, to_char(start_time, 'HH24:MI:SS') AS s, to_char(end_time, 'HH24:MI:SS') AS e
         FROM doctor_availability WHERE provider_id::text = $1::text`, [providerId]).catch(() => ({ rows: [] }))).rows;
    // Working hours are enforced only for a provider who has configured them.
    if (avail.length) ctx.hours = avail.filter((a) => a.is_available !== false);
  }
  if (patientId) {
    ctx.patientAppts = (await db.query(
      `SELECT id, ${W('start_time')} AS s, ${W('end_time')} AS e FROM appointments
        WHERE patient_id::text = $1::text AND status NOT IN ${INACTIVE}
          AND start_time < $3::timestamp AND end_time > $2::timestamp AND ($4::text IS NULL OR id::text <> $4::text)`,
      [patientId, from, to, ex])).rows;
  }
  return ctx;
}

const overlaps = (s, e, r) => r.s < e && r.e > s;

/** null when [start, end) is free; otherwise { conflictType, error }. */
function evaluate(ctx, start, end) {
  if (ctx.providerAppts.some((r) => overlaps(start, end, r))) {
    return { conflictType: 'provider', error: 'That time is no longer available. Please choose another.' };
  }
  const gs = ctx.groupSessions.find((r) => overlaps(start, end, r));
  if (gs) return { conflictType: 'provider', error: `The provider is running the group session "${gs.title}" at that time.` };
  if (ctx.away.some((r) => overlaps(start, end, r))) {
    return { conflictType: 'hours', error: 'The provider is away at that time. Please choose another.' };
  }
  if (ctx.hours) {
    const dow = dayOfWeek(start);
    const sameDay = dateOf(start) === dateOf(end) || timeOf(end) === '00:00:00';
    const endT = timeOf(end) === '00:00:00' ? '24:00:00' : timeOf(end);
    const inside = sameDay && ctx.hours.some((h) => Number(h.day_of_week) === dow && h.s <= timeOf(start) && h.e >= endT);
    if (!inside) return { conflictType: 'hours', error: "That time is outside the provider's working hours." };
  }
  if (ctx.patientAppts.some((r) => overlaps(start, end, r))) {
    return { conflictType: 'patient', error: 'You already have an appointment at that time.' };
  }
  return null;
}

/** One time, checked on its own. */
async function checkSlot(db, { providerId, patientId, start, end, excludeAppointmentId = null }) {
  const ctx = await loadContext(db, { providerId, patientId, from: start, to: end, excludeAppointmentId });
  return evaluate(ctx, start, end);
}

/**
 * The free start times on one day for this provider and patient, in practice-local clock time:
 * [{ startTime: 'YYYY-MM-DDTHH:MM:SS', endTime, available: true }]. Candidates run through the
 * provider's working hours that day (08:00–18:00 when none are configured) at the slot interval;
 * past times are left out.
 */
async function slotsFor(db, { providerId, patientId, date, durationMinutes = 30, excludeAppointmentId = null, tz = null }) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date || '')) || !asUtc(`${date} 00:00:00`)) return null;
  const dayStart = `${date} 00:00:00`;
  const dayEnd = addMinutes(dayStart, 24 * 60);
  const ctx = await loadContext(db, { providerId, patientId, from: dayStart, to: addMinutes(dayEnd, durationMinutes), excludeAppointmentId });
  const policy = await policyFor(db, providerId);
  const step = Math.max(5, Math.min(240, Number(policy.slotIntervalMinutes) || 30));
  const dow = dayOfWeek(dayStart);
  const windows = ctx.hours
    ? ctx.hours.filter((h) => Number(h.day_of_week) === dow).map((h) => ({ start: h.s, end: h.e }))
    : [DEFAULT_DAY];
  const now = nowWall(tz);
  const seen = new Set();
  const out = [];
  for (const w of windows.sort((a, b) => (a.start < b.start ? -1 : 1))) {
    let s = `${date} ${w.start}`;
    const limit = w.end === '00:00:00' ? dayEnd : `${date} ${w.end}`;
    while (addMinutes(s, durationMinutes) <= limit) {
      const e = addMinutes(s, durationMinutes);
      if (s > now && !seen.has(s) && !evaluate(ctx, s, e)) {
        seen.add(s);
        out.push({ startTime: s.replace(' ', 'T'), endTime: e.replace(' ', 'T'), available: true });
      }
      s = addMinutes(s, step);
    }
  }
  return out.sort((a, b) => (a.startTime < b.startTime ? -1 : 1));
}

/** Is this provider a member of the practice (and so bookable)? */
async function providerAtPractice(db, providerId, practiceId) {
  const { rows } = await db.query(
    `SELECT 1 FROM providers p JOIN public.users u ON u.id = p.id
      WHERE p.id::text = $1::text AND COALESCE(u.status, 'active') = 'active'
        AND EXISTS (SELECT 1 FROM public.memberships mem WHERE mem.user_id = u.id AND mem.practice_id::text = $2::text AND mem.status = 'active')`,
    [providerId, practiceId]);
  return rows.length > 0;
}

/** Duration of an appointment type, by name or id; null when unknown. */
async function typeDuration(db, appointmentType) {
  if (!appointmentType) return null;
  try {
    const { rows: [t] } = await db.query(
      `SELECT duration_minutes FROM appointment_types
        WHERE (lower(name) = lower($1) OR id::text = $1) AND deleted_at IS NULL ORDER BY is_active DESC LIMIT 1`, [String(appointmentType)]);
    return t && Number(t.duration_minutes) > 0 ? Number(t.duration_minutes) : null;
  } catch (_) { return null; }
}

const err = (status, message, extra = {}) => Object.assign(new Error(message), { statusCode: status, body: { error: message, ...extra } });

/** The wall-clock start / end of a stored appointment row. */
async function wallTimes(db, appointmentId) {
  const { rows: [r] } = await db.query(
    `SELECT to_char(start_time, 'YYYY-MM-DD HH24:MI:SS') AS s, to_char(end_time, 'YYYY-MM-DD HH24:MI:SS') AS e FROM appointments WHERE id = $1`,
    [appointmentId]);
  return r || { s: null, e: null };
}

/**
 * Moves one of a patient's appointments. Every check the portal and the app rely on happens here;
 * throws an error carrying statusCode and body for the route to send.
 *
 *   db         tenant-scoped handle (req.db)
 *   actorId    who moved it (rescheduled_by)
 * Returns { appointment, previousStartTime, deposit }.
 */
async function reschedule(db, { patientId, appointmentId, practiceId, startTime, providerId = null, reason = null, actorId = null }) {
  const { rows: [appt] } = await db.query(
    'SELECT * FROM appointments WHERE id::text = $1::text AND patient_id::text = $2::text', [appointmentId, patientId]);
  if (!appt) throw err(404, 'Appointment not found');
  if (!MOVABLE.includes(String(appt.status || '').toLowerCase())) {
    throw err(409, `A ${appt.status} appointment cannot be moved.`, { code: 'not_movable' });
  }
  const zones = await zonesFor(db, patientId, practiceId);
  const start = normalizeStart(startTime, zones.inputTz);
  if (!start) throw err(400, 'start_time must be a date and time (YYYY-MM-DD HH:MM:SS).', { field: 'start_time' });

  const cur = await wallTimes(db, appt.id);
  const newProvider = providerId ? String(providerId) : (appt.provider_id ? String(appt.provider_id) : null);
  const providerChanged = newProvider !== (appt.provider_id ? String(appt.provider_id) : null);
  if (providerChanged && newProvider && !(await providerAtPractice(db, newProvider, practiceId))) {
    throw err(400, 'That provider is not available at this practice.', { field: 'provider_id' });
  }
  if (start === cur.s && !providerChanged) throw err(400, 'That is already the time of this appointment.', { code: 'same_time' });
  if (start <= nowWall(zones.clinicTz)) throw err(400, 'Please choose a time in the future.', { code: 'past' });

  const policy = await policyFor(db, appt.provider_id);
  if (!policy.allowRescheduling) {
    throw err(403, 'This practice does not allow appointments to be moved online. Please contact the practice.', { code: 'not_allowed' });
  }
  if (policy.rescheduleNoticeHours > 0 && cur.s && hoursUntil(cur.s, zones.clinicTz) < policy.rescheduleNoticeHours) {
    throw err(403, `Appointments can be moved online up to ${policy.rescheduleNoticeHours} hours before they start. Please contact the practice.`,
      { code: 'notice_period', noticeHours: policy.rescheduleNoticeHours });
  }

  const duration = Number(appt.duration_minutes) > 0 ? Number(appt.duration_minutes)
    : (cur.s && cur.e ? Math.max(5, minutesBetween(cur.s, cur.e)) : 30);
  const end = addMinutes(start, duration);

  await db.query('BEGIN');
  let updated;
  try {
    await db.query('SELECT id FROM appointments WHERE id = $1 FOR UPDATE', [appt.id]);
    const clash = await checkSlot(db, { providerId: newProvider, patientId, start, end, excludeAppointmentId: appt.id });
    if (clash) throw err(409, clash.error, { conflictType: clash.conflictType });
    ({ rows: [updated] } = await db.query(
      `UPDATE appointments SET
          previous_start_time = start_time,
          start_time = $2::timestamp, end_time = $3::timestamp, provider_id = $4,
          rescheduled_from = id, rescheduled_at = now(), rescheduled_by = $5,
          reschedule_count = COALESCE(reschedule_count, 0) + 1,
          reminder_sent_at = NULL,
          reason = COALESCE($6, reason),
          updated_at = now()
        WHERE id = $1 RETURNING *`,
      [appt.id, start, end, newProvider, actorId, reason ? String(reason).slice(0, 1000) : null]));
    // Reminders follow the appointment: what was claimed or sent for the old time no longer applies.
    await db.query('SAVEPOINT rd');
    try { await db.query('DELETE FROM reminder_deliveries WHERE appointment_id = $1', [appt.id]); await db.query('RELEASE SAVEPOINT rd'); }
    catch (_) { await db.query('ROLLBACK TO SAVEPOINT rd'); }
    await db.query('SAVEPOINT ar');
    try {
      await db.query(
        `UPDATE appointment_reminders SET scheduled_for = scheduled_for + ($2::timestamp - $3::timestamp)
          WHERE appointment_id = $1 AND delivery_status = 'pending' AND scheduled_for > now()`, [appt.id, start, cur.s]);
      await db.query('RELEASE SAVEPOINT ar');
    } catch (_) { await db.query('ROLLBACK TO SAVEPOINT ar'); }
    // A deposit still to be paid is due by the new time.
    if (appt.deposit_invoice_id) {
      await db.query(
        `UPDATE billing_invoices SET due_date = $2::date, updated_at = now() WHERE id = $1 AND status NOT IN ('paid', 'cancelled')`,
        [appt.deposit_invoice_id, dateOf(start)]);
    }
    await db.query('COMMIT');
  } catch (e) {
    await db.query('ROLLBACK').catch(() => {});
    throw e;
  }

  const deposit = updated.deposit_invoice_id ? {
    status: updated.deposit_status || null,
    amount: updated.deposit_amount != null ? Number(updated.deposit_amount) : null,
    invoiceId: updated.deposit_invoice_id,
    carriedOver: true,
  } : null;
  return { appointment: updated, previousStartTime: cur.s, newStartTime: start, deposit };
}

module.exports = {
  normalizeStart, nowWall, zonesFor, policyFor, hoursUntil, loadContext, evaluate, checkSlot, slotsFor,
  providerAtPractice, typeDuration, reschedule, addMinutes, MOVABLE,
};
