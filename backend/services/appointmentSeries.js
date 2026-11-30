// Recurring appointments (migration 112): a series in recurring_appointments, and one ordinary
// appointment per occurrence (appointments.recurring_appointment_id + series_index), so every
// screen, reminder and invoice that understands appointments understands a series.
//
// Times are wall-clock ("YYYY-MM-DD HH:MM:SS", as appointments.start_time is stored), so a
// weekly 10:00 session stays at 10:00 across daylight-saving changes.

const MAX_OCCURRENCES = 104;          // two years of weekly sessions
const MAX_HORIZON_DAYS = 2 * 366;
const FREQUENCIES = ['daily', 'weekly', 'monthly'];
const ACTIVE = "('cancelled', 'canceled', 'completed', 'no_show', 'no-show')";

const err = (status, message, extra = {}) => Object.assign(new Error(message), { statusCode: status, ...extra });
const pad = (n) => String(n).padStart(2, '0');

/** "2026-12-07 10:00[:00]" or "2026-12-07T10:00" → { y, m, d, hh, mm }. */
function parseWall(value) {
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/.exec(String(value || ''));
  if (!m) return null;
  return { y: +m[1], m: +m[2], d: +m[3], hh: +m[4], mm: +m[5] };
}
// Calendar arithmetic in UTC, which has no daylight saving — the values are wall-clock anyway.
const toDate = (w) => new Date(Date.UTC(w.y, w.m - 1, w.d, w.hh, w.mm));
const fmt = (dt) => `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())} ${pad(dt.getUTCHours())}:${pad(dt.getUTCMinutes())}:00`;
const addMinutes = (dt, n) => new Date(dt.getTime() + n * 60000);

/**
 * Validates and normalises a recurrence rule.
 * { frequency: 'weekly', interval: 1, weekdays: [1,4], occurrences: 10 | untilDate: 'YYYY-MM-DD' }
 * weekdays: 0 = Sunday … 6 = Saturday (weekly only; default: the first session's weekday).
 */
function normaliseRule(input = {}, first) {
  const frequency = String(input.frequency || 'weekly').toLowerCase();
  if (!FREQUENCIES.includes(frequency)) throw err(400, 'Repeat must be daily, weekly or monthly.');
  const interval = Number(input.interval || input.intervalCount || 1);
  if (!Number.isInteger(interval) || interval < 1 || interval > 12) throw err(400, 'Repeat every 1 to 12 days, weeks or months.');
  let weekdays = null;
  if (frequency === 'weekly') {
    const raw = Array.isArray(input.weekdays) && input.weekdays.length ? input.weekdays : [toDate(first).getUTCDay()];
    weekdays = [...new Set(raw.map(Number))].sort();
    if (weekdays.some((d) => !Number.isInteger(d) || d < 0 || d > 6)) throw err(400, 'Weekdays are 0 (Sunday) to 6 (Saturday).');
  }
  const occurrences = input.occurrences == null || input.occurrences === '' ? null : Number(input.occurrences);
  const untilDate = input.untilDate || input.until_date || null;
  if (occurrences == null && !untilDate) throw err(400, 'Say how many sessions, or the date the series ends.');
  if (occurrences != null && (!Number.isInteger(occurrences) || occurrences < 1 || occurrences > MAX_OCCURRENCES)) {
    throw err(400, `A series has 1 to ${MAX_OCCURRENCES} sessions.`);
  }
  if (untilDate && !/^\d{4}-\d{2}-\d{2}$/.test(String(untilDate))) throw err(400, 'The end date must be YYYY-MM-DD.');
  return { frequency, interval, weekdays, occurrences, untilDate };
}

/** The occurrences of a rule from the first session's start, as wall-clock { start, end } pairs. */
function expand(firstStart, durationMinutes, rule) {
  const first = parseWall(firstStart);
  if (!first) throw err(400, 'start_time must be "YYYY-MM-DD HH:MM".');
  const duration = Number(durationMinutes);
  if (!Number.isInteger(duration) || duration < 5 || duration > 24 * 60) throw err(400, 'Duration must be 5 minutes to 24 hours.');
  const r = normaliseRule(rule, first);
  const start0 = toDate(first);
  const until = r.untilDate ? new Date(`${r.untilDate}T23:59:59Z`) : null;
  const horizon = addMinutes(start0, MAX_HORIZON_DAYS * 1440);
  const limit = Math.min(r.occurrences || MAX_OCCURRENCES, MAX_OCCURRENCES);
  const out = [];
  const push = (dt) => {
    if (dt < start0 || (until && dt > until) || dt > horizon || out.length >= limit) return false;
    out.push({ start: fmt(dt), end: fmt(addMinutes(dt, duration)) });
    return true;
  };
  if (r.frequency === 'daily') {
    for (let i = 0; out.length < limit; i += 1) {
      const dt = new Date(start0.getTime() + i * r.interval * 86400000);
      if ((until && dt > until) || dt > horizon) break;
      push(dt);
    }
  } else if (r.frequency === 'weekly') {
    // Week blocks starting on the first session's week (Sunday-based), every `interval` weeks.
    const weekStart = new Date(start0.getTime() - start0.getUTCDay() * 86400000);
    for (let w = 0; out.length < limit; w += r.interval) {
      const base = new Date(weekStart.getTime() + w * 7 * 86400000);
      if ((until && base > until) || base > horizon) break;
      for (const wd of r.weekdays) push(new Date(base.getTime() + wd * 86400000));
    }
  } else {
    // Monthly on the same day of the month; months without that day (31st, 30 Feb) are skipped.
    for (let k = 0; out.length < limit && k < 12 * 3; k += r.interval) {
      const dt = new Date(Date.UTC(first.y, first.m - 1 + k, first.d, first.hh, first.mm));
      if (dt.getUTCDate() !== first.d) continue;
      if ((until && dt > until) || dt > horizon) break;
      push(dt);
    }
  }
  if (!out.length) throw err(400, 'That rule gives no sessions — check the start and end dates.');
  return { rule: r, occurrences: out };
}

/** An RFC 5545 RRULE for the series (stored for calendar export / interoperability). */
function rrule(r) {
  const parts = [`FREQ=${r.frequency.toUpperCase()}`, `INTERVAL=${r.interval}`];
  if (r.weekdays) parts.push(`BYDAY=${r.weekdays.map((d) => ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'][d]).join(',')}`);
  if (r.occurrences) parts.push(`COUNT=${r.occurrences}`);
  if (r.untilDate) parts.push(`UNTIL=${r.untilDate.replace(/-/g, '')}T235959`);
  return parts.join(';');
}

/** For each occurrence, the first clashing appointment of the provider or the patient (or null). */
async function conflicts(db, occurrences, { providerId, patientId, ignoreIds = [] }) {
  const out = [];
  for (const o of occurrences) {
    const { rows } = await db.query(
      `SELECT a.id, a.start_time, a.end_time,
              CASE WHEN $1::text IS NOT NULL AND a.provider_id::text = $1::text THEN 'provider' ELSE 'patient' END AS who
         FROM appointments a
        WHERE (($1::text IS NOT NULL AND a.provider_id::text = $1::text) OR a.patient_id::text = $2::text)
          AND a.status NOT IN ${ACTIVE}
          AND a.start_time < $4 AND a.end_time > $3
          AND NOT (a.id::text = ANY($5::text[]))
       UNION ALL
       SELECT g.id, g.start_time, g.end_time, 'provider' FROM group_sessions g
        WHERE $1::text IS NOT NULL AND g.provider_id::text = $1::text AND g.status = 'scheduled' AND g.start_time < $4 AND g.end_time > $3
        ORDER BY 2 LIMIT 1`,
      [providerId || null, patientId, o.start, o.end, ignoreIds.map(String)]);
    out.push(rows[0] ? { start: o.start, end: o.end, conflictWith: rows[0].id, conflictType: rows[0].who } : null);
  }
  return out;
}

/**
 * Creates the series and its appointments in one transaction. Clashing sessions are skipped and
 * reported when skipConflicts is true; otherwise any clash refuses the whole series (409).
 */
async function createSeries(pool, schema, input, actorId) {
  const { patientId, providerId, startTime, durationMinutes, rule, appointmentType, offeringId, locationId, reason, notes, skipConflicts } = input;
  if (!patientId) throw err(400, 'patient_id is required.');
  // A course of sessions is with a clinician (recurring_appointments.provider_id is required).
  if (!providerId) throw err(400, 'Choose the provider for a repeating series.');
  const { rule: r, occurrences } = expand(startTime, durationMinutes, rule);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`SET LOCAL search_path TO ${schema}, public, control`);
    const { rows: [pt] } = await client.query('SELECT id FROM patients WHERE id::text = $1::text', [patientId]);
    if (!pt) throw err(404, 'Patient not found.');
    if (providerId) {
      const { rows: [pr] } = await client.query('SELECT id FROM providers WHERE id::text = $1::text', [providerId]);
      if (!pr) throw err(400, 'Provider not found.');
    }
    const clash = await conflicts(client, occurrences, { providerId, patientId });
    const clashing = clash.filter(Boolean);
    if (clashing.length && !skipConflicts) {
      throw err(409, `${clashing.length} of ${occurrences.length} sessions clash with existing appointments.`, { conflicts: clashing });
    }
    const last = occurrences[occurrences.length - 1];
    const { rows: [series] } = await client.query(
      `INSERT INTO recurring_appointments (patient_id, provider_id, recurrence_rule, start_date, end_date, duration_minutes, status,
              frequency, interval_count, weekdays, occurrences, until_date, appointment_type, offering_id, location_id, reason, notes, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, 'active', $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17) RETURNING *`,
      [patientId, providerId || null, rrule(r), occurrences[0].start, last.end, durationMinutes, r.frequency, r.interval, r.weekdays,
        r.occurrences, r.untilDate, appointmentType || null, offeringId || null, locationId || null, reason || null, notes || null, actorId || null]);
    const created = [];
    for (let i = 0; i < occurrences.length; i += 1) {
      if (clash[i]) continue;
      const o = occurrences[i];
      const { rows: [a] } = await client.query(
        `INSERT INTO appointments (patient_id, provider_id, appointment_type, start_time, end_time, duration_minutes, reason, notes,
                                   status, offering_id, location_id, recurring_appointment_id, series_index, booking_source, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'scheduled', $9, $10, $11, $12, 'series', NOW(), NOW()) RETURNING *`,
        [patientId, providerId || null, appointmentType || null, o.start, o.end, durationMinutes, reason || null, notes || null,
          offeringId || null, locationId || null, series.id, i + 1]);
      created.push(a);
    }
    if (!created.length) throw err(409, 'Every session clashes with an existing appointment.', { conflicts: clashing });
    // Same shape as GET /api/appointments (patient and doctor names), so a calendar can show
    // every session straight away.
    const { rows: full } = await client.query(
      `SELECT a.*, CONCAT(p.first_name, ' ', p.last_name) AS patient, CONCAT(pr.first_name, ' ', pr.last_name) AS doctor,
              pr.first_name AS provider_first_name, pr.last_name AS provider_last_name, pr.specialization AS provider_specialization
         FROM appointments a
         LEFT JOIN patients p ON a.patient_id::text = p.id::text
         LEFT JOIN providers pr ON a.provider_id::text = pr.id::text
        WHERE a.id = ANY($1::uuid[]) ORDER BY a.start_time`, [created.map((a) => a.id)]);
    await client.query('COMMIT');
    return { series, appointments: full, skipped: clashing };
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

/** The appointment `fromId` and the series' later, still-open sessions (or all open future ones). */
async function followingOpen(db, seriesId, fromId) {
  let from = null;
  if (fromId) {
    const { rows: [a] } = await db.query('SELECT start_time FROM appointments WHERE id::text = $1::text AND recurring_appointment_id::text = $2::text', [fromId, seriesId]);
    if (!a) throw err(404, 'That appointment is not part of this series.');
    from = a.start_time;
  }
  const { rows } = await db.query(
    `SELECT * FROM appointments WHERE recurring_appointment_id::text = $1::text AND status NOT IN ${ACTIVE}
        AND start_time >= COALESCE($2::timestamp, now()::timestamp) ORDER BY start_time`, [seriesId, from]);
  return rows;
}

/** Cancels this session and the following ones (or every open future one). */
async function cancelFollowing(pool, schema, seriesId, { fromAppointmentId, reason } = {}, actorId) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`SET LOCAL search_path TO ${schema}, public, control`);
    const { rows: [series] } = await client.query('SELECT * FROM recurring_appointments WHERE id::text = $1::text FOR UPDATE', [seriesId]);
    if (!series) throw err(404, 'Series not found.');
    const rows = await followingOpen(client, seriesId, fromAppointmentId);
    const ids = rows.map((a) => a.id);
    if (ids.length) {
      await client.query(
        `UPDATE appointments SET status = 'cancelled', cancelled_at = NOW(), cancelled_by = $2, cancellation_reason = $3, updated_at = NOW()
          WHERE id = ANY($1::uuid[])`, [ids, actorId || null, reason || 'Series cancelled']);
    }
    const { rows: [left] } = await client.query(
      `SELECT count(*)::int AS n FROM appointments WHERE recurring_appointment_id = $1 AND status NOT IN ${ACTIVE} AND start_time >= now()::timestamp`, [series.id]);
    if (!left.n) await client.query("UPDATE recurring_appointments SET status = 'ended', updated_at = NOW() WHERE id = $1", [series.id]);
    await client.query('COMMIT');
    return { cancelled: ids.length, appointmentIds: ids };
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

/**
 * Changes this session and the following ones: a new time of day ("HH:MM"), duration and/or
 * provider. Clashing sessions are left unchanged and reported (or refuse everything, as on create).
 */
async function updateFollowing(pool, schema, seriesId, { fromAppointmentId, startTime, durationMinutes, providerId, skipConflicts } = {}) {
  if (startTime != null && !/^\d{2}:\d{2}$/.test(String(startTime))) throw err(400, 'The new time must be HH:MM.');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`SET LOCAL search_path TO ${schema}, public, control`);
    const { rows: [series] } = await client.query('SELECT * FROM recurring_appointments WHERE id::text = $1::text FOR UPDATE', [seriesId]);
    if (!series) throw err(404, 'Series not found.');
    if (providerId) {
      const { rows: [pr] } = await client.query('SELECT id FROM providers WHERE id::text = $1::text', [providerId]);
      if (!pr) throw err(400, 'Provider not found.');
    }
    const rows = await followingOpen(client, seriesId, fromAppointmentId);
    const planned = rows.map((a) => {
      const s = toDate(parseWall(String(fmtTs(a.start_time))));
      const dur = durationMinutes != null ? Number(durationMinutes) : Math.round((new Date(a.end_time) - new Date(a.start_time)) / 60000);
      if (startTime) { const [hh, mm] = startTime.split(':').map(Number); s.setUTCHours(hh, mm, 0, 0); }
      return { id: a.id, start: fmt(s), end: fmt(addMinutes(s, dur)), duration: dur };
    });
    const pid = providerId || series.provider_id;
    const clash = await conflicts(client, planned, { providerId: pid, patientId: series.patient_id, ignoreIds: rows.map((a) => a.id) });
    const clashing = clash.filter(Boolean);
    if (clashing.length && !skipConflicts) throw err(409, `${clashing.length} of ${planned.length} sessions would clash.`, { conflicts: clashing });
    let updated = 0;
    for (let i = 0; i < planned.length; i += 1) {
      if (clash[i]) continue;
      const p = planned[i];
      await client.query(
        'UPDATE appointments SET start_time = $2, end_time = $3, duration_minutes = $4, provider_id = $5, updated_at = NOW() WHERE id = $1',
        [p.id, p.start, p.end, p.duration, pid]);
      updated += 1;
    }
    if (!fromAppointmentId || (rows[0] && planned.length === rows.length)) {
      await client.query('UPDATE recurring_appointments SET provider_id = $2, duration_minutes = COALESCE($3, duration_minutes), updated_at = NOW() WHERE id = $1',
        [series.id, pid, durationMinutes != null ? Number(durationMinutes) : null]);
    }
    await client.query('COMMIT');
    return { updated, skipped: clashing };
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

// pg returns `timestamp without time zone` as a JS Date in the server's zone; render it back to wall clock.
function fmtTs(v) {
  if (!(v instanceof Date)) return String(v);
  return `${v.getFullYear()}-${pad(v.getMonth() + 1)}-${pad(v.getDate())} ${pad(v.getHours())}:${pad(v.getMinutes())}`;
}

async function getSeries(db, seriesId) {
  const { rows: [series] } = await db.query('SELECT * FROM recurring_appointments WHERE id::text = $1::text', [seriesId]);
  if (!series) return null;
  const { rows } = await db.query(
    `SELECT a.*, CONCAT(pr.first_name, ' ', pr.last_name) AS doctor FROM appointments a
       LEFT JOIN providers pr ON pr.id = a.provider_id
      WHERE a.recurring_appointment_id = $1 ORDER BY a.start_time`, [series.id]);
  return { series, appointments: rows };
}

module.exports = { expand, normaliseRule, rrule, conflicts, createSeries, cancelFollowing, updateFollowing, getSeries, MAX_OCCURRENCES };
