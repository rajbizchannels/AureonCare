// Group sessions with a capacity (migration 113): classes, group therapy, nutrition workshops.
//
// A session has a capacity and a roster. Each BOOKED attendee also gets an ordinary appointment
// (appointments.group_session_id), so the patient's calendar, reminders, portal and invoices work
// as for any visit. When the session is full, new attendees join a waitlist (if allowed); when a
// booked attendee cancels, the first on the waitlist is booked automatically.

const { expand } = require('./appointmentSeries');

const err = (status, message, extra = {}) => Object.assign(new Error(message), { statusCode: status, ...extra });
const CLOSED = "('cancelled', 'canceled', 'completed', 'no_show', 'no-show')";
const OCCUPYING = ['booked', 'attended', 'no_show'];

async function tx(pool, schema, fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`SET LOCAL search_path TO ${schema}, public, control`);
    const out = await fn(client);
    await client.query('COMMIT');
    return out;
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally { client.release(); }
}

/** Is the provider busy (an individual appointment or another group session) in [start, end)? */
async function providerBusy(db, providerId, start, end, ignoreSessionId = null) {
  if (!providerId) return null;
  const { rows: [a] } = await db.query(
    `SELECT 'appointment' AS kind, id FROM appointments
      WHERE provider_id::text = $1::text AND status NOT IN ${CLOSED} AND start_time < $3 AND end_time > $2
        AND (group_session_id IS NULL OR group_session_id::text IS DISTINCT FROM $4::text)
     UNION ALL
     SELECT 'group_session', id FROM group_sessions
      WHERE provider_id::text = $1::text AND status = 'scheduled' AND start_time < $3 AND end_time > $2 AND id::text IS DISTINCT FROM $4::text
     LIMIT 1`, [providerId, start, end, ignoreSessionId]);
  return a || null;
}

const counts = async (db, sessionId) => {
  const { rows: [c] } = await db.query(
    `SELECT count(*) FILTER (WHERE status = ANY($2::text[]))::int AS booked, count(*) FILTER (WHERE status = 'waitlisted')::int AS waitlisted
       FROM group_session_attendees WHERE session_id = $1`, [sessionId, OCCUPYING]);
  return c;
};

/**
 * Creates one session, or a series when `rule` is given (same rule format as appointment
 * series). Sessions that clash with the provider's diary are skipped and reported.
 */
async function createSessions(pool, schema, b, actorId) {
  const title = String(b.title || '').trim();
  if (!title) throw err(400, 'A group session needs a title.');
  const duration = Number(b.duration_minutes);
  let capacity = b.capacity == null || b.capacity === '' ? null : Number(b.capacity);
  return tx(pool, schema, async (db) => {
    if (capacity == null && b.appointment_type) {
      const { rows: [t] } = await db.query('SELECT max_participants FROM appointment_types WHERE name = $1', [b.appointment_type]);
      capacity = t && t.max_participants;
    }
    if (!Number.isInteger(capacity) || capacity < 1 || capacity > 500) throw err(400, 'Capacity is 1 to 500 places.');
    if (b.provider_id && !(await db.query('SELECT 1 FROM providers WHERE id::text = $1::text', [b.provider_id])).rowCount) throw err(400, 'Provider not found.');
    const occurrences = b.rule ? expand(b.start_time, duration, b.rule).occurrences : expand(b.start_time, duration, { frequency: 'daily', occurrences: 1 }).occurrences;
    const seriesId = occurrences.length > 1 ? (await db.query('SELECT gen_random_uuid() AS id')).rows[0].id : null;
    const created = []; const skipped = [];
    for (let i = 0; i < occurrences.length; i += 1) {
      const o = occurrences[i];
      const busy = await providerBusy(db, b.provider_id, o.start, o.end);
      if (busy) { skipped.push({ ...o, conflictWith: busy.id, conflictType: busy.kind }); continue; }
      const { rows: [s] } = await db.query(
        `INSERT INTO group_sessions (title, appointment_type, provider_id, location_id, offering_id, start_time, end_time, capacity, allow_waitlist,
                                     bookable_online, notes, series_id, series_index, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14) RETURNING *`,
        [title, b.appointment_type || null, b.provider_id || null, b.location_id || null, b.offering_id || null, o.start, o.end, capacity,
          b.allow_waitlist !== false, Boolean(b.bookable_online), b.notes || null, seriesId, seriesId ? i + 1 : null, actorId || null]);
      created.push(s);
    }
    if (!created.length) throw err(409, 'Every session clashes with the provider\'s diary.', { conflicts: skipped });
    return { sessions: created, skipped, seriesId };
  });
}

async function bookAppointment(db, s, patientId) {
  const { rows: [a] } = await db.query(
    `INSERT INTO appointments (patient_id, provider_id, appointment_type, start_time, end_time, duration_minutes, reason, status,
                               offering_id, location_id, group_session_id, booking_source, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, 'scheduled', $8, $9, $10, 'group', NOW(), NOW()) RETURNING *`,
    [patientId, s.provider_id, s.appointment_type || 'Group session', s.start_time, s.end_time,
      Math.round((new Date(s.end_time) - new Date(s.start_time)) / 60000), s.title, s.offering_id, s.location_id, s.id]);
  return a;
}

/** Books the patient into the session, or onto its waitlist when it is full. */
async function addAttendee(pool, schema, sessionId, patientId, { via = 'staff', waitlistOk = true } = {}) {
  return tx(pool, schema, async (db) => {
    const { rows: [s] } = await db.query('SELECT * FROM group_sessions WHERE id::text = $1 FOR UPDATE', [sessionId]);
    if (!s) throw err(404, 'Session not found.');
    if (s.status !== 'scheduled') throw err(409, `This session is ${s.status}.`);
    if (new Date(s.end_time) < new Date()) throw err(409, 'This session is over.');
    if (!(await db.query('SELECT 1 FROM patients WHERE id::text = $1::text', [patientId])).rowCount) throw err(404, 'Patient not found.');
    const { rows: [existing] } = await db.query('SELECT * FROM group_session_attendees WHERE session_id = $1 AND patient_id::text = $2', [s.id, patientId]);
    if (existing && existing.status !== 'cancelled') throw err(409, existing.status === 'waitlisted' ? 'Already on the waitlist.' : 'Already booked.');
    // The patient must be free (their other appointments, not this session).
    const { rows: [clash] } = await db.query(
      `SELECT id FROM appointments WHERE patient_id::text = $1 AND status NOT IN ${CLOSED} AND start_time < $3 AND end_time > $2
          AND group_session_id IS DISTINCT FROM $4 LIMIT 1`, [patientId, s.start_time, s.end_time, s.id]);
    if (clash) throw err(409, 'The patient already has an appointment at that time.', { conflictWith: clash.id });
    const c = await counts(db, s.id);
    let status; let position = null; let appointment = null;
    if (c.booked < s.capacity) {
      status = 'booked';
      appointment = await bookAppointment(db, s, patientId);
    } else if (s.allow_waitlist && waitlistOk) {
      status = 'waitlisted';
      position = (await db.query("SELECT COALESCE(max(waitlist_position), 0) + 1 AS n FROM group_session_attendees WHERE session_id = $1 AND status = 'waitlisted'", [s.id])).rows[0].n;
    } else {
      throw err(409, 'This session is full.', { full: true });
    }
    const { rows: [row] } = existing
      ? await db.query(`UPDATE group_session_attendees SET status = $2, waitlist_position = $3, appointment_id = $4, booked_via = $5, booked_at = now(), cancelled_at = NULL
                         WHERE id = $1 RETURNING *`, [existing.id, status, position, appointment && appointment.id, via])
      : await db.query(`INSERT INTO group_session_attendees (session_id, patient_id, status, waitlist_position, appointment_id, booked_via)
                        VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`, [s.id, patientId, status, position, appointment && appointment.id, via]);
    return { attendee: row, appointment, session: s };
  });
}

/** Books waitlisted patients into free places, first come first served. Returns those booked. */
async function promote(db, s) {
  const promoted = [];
  const c = await counts(db, s.id);
  let free = s.capacity - c.booked;
  if (free <= 0 || s.status !== 'scheduled') return promoted;
  const { rows: waiting } = await db.query("SELECT * FROM group_session_attendees WHERE session_id = $1 AND status = 'waitlisted' ORDER BY waitlist_position, booked_at", [s.id]);
  for (const w of waiting) {
    if (free <= 0) break;
    const { rows: [clash] } = await db.query(
      `SELECT 1 FROM appointments WHERE patient_id = $1 AND status NOT IN ${CLOSED} AND start_time < $3 AND end_time > $2 AND group_session_id IS DISTINCT FROM $4 LIMIT 1`,
      [w.patient_id, s.start_time, s.end_time, s.id]);
    if (clash) continue; // booked elsewhere meanwhile: stays on the list
    const a = await bookAppointment(db, s, w.patient_id);
    await db.query("UPDATE group_session_attendees SET status = 'booked', waitlist_position = NULL, appointment_id = $2 WHERE id = $1", [w.id, a.id]);
    promoted.push({ attendeeId: w.id, patientId: w.patient_id, appointment: a });
    free -= 1;
  }
  // Close the gaps in the remaining queue.
  await db.query(`UPDATE group_session_attendees g SET waitlist_position = q.n FROM (
      SELECT id, row_number() OVER (ORDER BY waitlist_position, booked_at) AS n FROM group_session_attendees WHERE session_id = $1 AND status = 'waitlisted') q
    WHERE g.id = q.id`, [s.id]);
  return promoted;
}

/** Cancels an attendee's place (and their appointment); the waitlist moves up. */
async function cancelAttendee(pool, schema, sessionId, patientId, { reason } = {}, actorId) {
  return tx(pool, schema, async (db) => {
    const { rows: [s] } = await db.query('SELECT * FROM group_sessions WHERE id::text = $1 FOR UPDATE', [sessionId]);
    if (!s) throw err(404, 'Session not found.');
    const { rows: [a] } = await db.query("SELECT * FROM group_session_attendees WHERE session_id = $1 AND patient_id::text = $2 AND status IN ('booked', 'waitlisted')", [s.id, patientId]);
    if (!a) throw err(404, 'Not booked on this session.');
    await db.query("UPDATE group_session_attendees SET status = 'cancelled', waitlist_position = NULL, cancelled_at = now() WHERE id = $1", [a.id]);
    if (a.appointment_id) {
      await db.query(`UPDATE appointments SET status = 'cancelled', cancelled_at = NOW(), cancelled_by = $2, cancellation_reason = $3, updated_at = NOW()
                       WHERE id = $1 AND status NOT IN ${CLOSED}`, [a.appointment_id, actorId || null, reason || 'Left the group session']);
    }
    const promoted = a.status === 'booked' ? await promote(db, s) : [];
    if (a.status === 'waitlisted') await promote(db, s); // renumbers the queue
    return { cancelled: a.id, promoted };
  });
}

/** Attendance: attended → appointment completed; no_show → appointment no_show. */
async function markAttendance(db, attendeeId, status) {
  if (!['attended', 'no_show', 'booked'].includes(status)) throw err(400, 'status is attended, no_show or booked.');
  const { rows: [a] } = await db.query("SELECT * FROM group_session_attendees WHERE id::text = $1 AND status IN ('booked', 'attended', 'no_show')", [attendeeId]);
  if (!a) throw err(404, 'Booked attendee not found.');
  await db.query('UPDATE group_session_attendees SET status = $2 WHERE id = $1', [a.id, status]);
  if (a.appointment_id) {
    await db.query('UPDATE appointments SET status = $2, updated_at = NOW() WHERE id = $1',
      [a.appointment_id, status === 'attended' ? 'completed' : status === 'no_show' ? 'no_show' : 'scheduled']);
  }
  return { ...a, status };
}

/** Change capacity, time, provider … ; more places book the waitlist. */
async function updateSession(pool, schema, sessionId, b) {
  return tx(pool, schema, async (db) => {
    const { rows: [s] } = await db.query('SELECT * FROM group_sessions WHERE id::text = $1 FOR UPDATE', [sessionId]);
    if (!s) throw err(404, 'Session not found.');
    if (s.status !== 'scheduled') throw err(409, `This session is ${s.status}.`);
    const capacity = b.capacity != null ? Number(b.capacity) : s.capacity;
    if (!Number.isInteger(capacity) || capacity < 1 || capacity > 500) throw err(400, 'Capacity is 1 to 500 places.');
    const c = await counts(db, s.id);
    if (capacity < c.booked) throw err(409, `${c.booked} people are booked; cancel some places before lowering the capacity to ${capacity}.`);
    const next = {
      title: b.title != null ? String(b.title).trim() || s.title : s.title,
      capacity, allow_waitlist: b.allow_waitlist != null ? Boolean(b.allow_waitlist) : s.allow_waitlist,
      bookable_online: b.bookable_online != null ? Boolean(b.bookable_online) : s.bookable_online,
      notes: b.notes !== undefined ? b.notes : s.notes, provider_id: b.provider_id !== undefined ? b.provider_id : s.provider_id,
    };
    if (next.provider_id && String(next.provider_id) !== String(s.provider_id)) {
      const busy = await providerBusy(db, next.provider_id, s.start_time, s.end_time, s.id);
      if (busy) throw err(409, 'That provider is busy at that time.');
    }
    const { rows: [u] } = await db.query(
      `UPDATE group_sessions SET title = $2, capacity = $3, allow_waitlist = $4, bookable_online = $5, notes = $6, provider_id = $7, updated_at = now()
        WHERE id = $1 RETURNING *`, [s.id, next.title, next.capacity, next.allow_waitlist, next.bookable_online, next.notes, next.provider_id]);
    if (String(next.provider_id) !== String(s.provider_id)) {
      await db.query(`UPDATE appointments SET provider_id = $2, updated_at = NOW() WHERE group_session_id = $1 AND status NOT IN ${CLOSED}`, [s.id, next.provider_id]);
    }
    const promoted = await promote(db, u);
    return { session: u, promoted };
  });
}

/** Cancels the session: every place and appointment is cancelled. */
async function cancelSession(pool, schema, sessionId, { reason } = {}, actorId) {
  return tx(pool, schema, async (db) => {
    const { rows: [s] } = await db.query("UPDATE group_sessions SET status = 'cancelled', cancelled_at = now(), cancellation_reason = $2, updated_at = now() WHERE id::text = $1 AND status = 'scheduled' RETURNING *", [sessionId, reason || null]);
    if (!s) throw err(404, 'Scheduled session not found.');
    const { rows } = await db.query("UPDATE group_session_attendees SET status = 'cancelled', waitlist_position = NULL, cancelled_at = now() WHERE session_id = $1 AND status IN ('booked', 'waitlisted') RETURNING patient_id", [s.id]);
    await db.query(`UPDATE appointments SET status = 'cancelled', cancelled_at = NOW(), cancelled_by = $2, cancellation_reason = $3, updated_at = NOW()
                     WHERE group_session_id = $1 AND status NOT IN ${CLOSED}`, [s.id, actorId || null, reason || 'Group session cancelled']);
    return { session: s, cancelledAttendees: rows.length };
  });
}

async function listSessions(db, { from, to, onlineOnly = false, patientId = null } = {}) {
  const { rows } = await db.query(
    `SELECT s.*, CONCAT(pr.first_name, ' ', pr.last_name) AS provider_name,
            (SELECT count(*) FROM group_session_attendees a WHERE a.session_id = s.id AND a.status IN ('booked', 'attended', 'no_show'))::int AS booked,
            (SELECT count(*) FROM group_session_attendees a WHERE a.session_id = s.id AND a.status = 'waitlisted')::int AS waitlisted,
            (SELECT a.status FROM group_session_attendees a WHERE a.session_id = s.id AND a.patient_id::text = $4::text) AS my_status,
            (SELECT a.waitlist_position FROM group_session_attendees a WHERE a.session_id = s.id AND a.patient_id::text = $4::text) AS my_waitlist_position
       FROM group_sessions s LEFT JOIN providers pr ON pr.id = s.provider_id
      WHERE s.start_time >= COALESCE($1::timestamp, now()::timestamp - interval '1 day') AND s.start_time <= COALESCE($2::timestamp, now()::timestamp + interval '90 days')
        AND ($3::boolean IS FALSE OR (s.bookable_online AND s.status = 'scheduled'))
      ORDER BY s.start_time`, [from || null, to || null, onlineOnly, patientId]);
  return rows.map((s) => ({ ...s, spots_left: Math.max(0, s.capacity - s.booked) }));
}

async function getSession(db, id) {
  const { rows: [s] } = await db.query(`SELECT s.*, CONCAT(pr.first_name, ' ', pr.last_name) AS provider_name FROM group_sessions s LEFT JOIN providers pr ON pr.id = s.provider_id WHERE s.id::text = $1`, [id]);
  if (!s) return null;
  const { rows: roster } = await db.query(
    `SELECT a.*, p.first_name, p.last_name, p.mrn FROM group_session_attendees a JOIN patients p ON p.id = a.patient_id
      WHERE a.session_id = $1 ORDER BY (a.status = 'cancelled'), (a.status = 'waitlisted'), a.waitlist_position, a.booked_at`, [s.id]);
  const booked = roster.filter((r) => OCCUPYING.includes(r.status)).length;
  return { session: { ...s, booked, spots_left: Math.max(0, s.capacity - booked), waitlisted: roster.filter((r) => r.status === 'waitlisted').length }, roster };
}

module.exports = { createSessions, addAttendee, cancelAttendee, markAttendance, updateSession, cancelSession, listSessions, getSession, providerBusy, promote };
