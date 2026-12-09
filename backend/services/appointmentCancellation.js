// Cancelling an appointment, shared by the patient portal (POST …/cancel and the older DELETE)
// and POST /api/scheduling/cancel/:appointmentId.
//
// A cancellation is always SOFT: the row stays, with status 'cancelled' and who / when / why,
// because the chart, the invoices and the audit trail all point at it. The portal's DELETE used to
// remove the row outright, which also took any deposit link and fee history with it.
//
// Patients are held to the practice's rules (allow_cancellation and the notice period); staff
// with scheduling permission are not, because cancelling for the patient at the desk is
// exactly what those rules leave to staff. A cancellation inside the appointment type's
// late-cancel window raises the late-cancellation fee through services/appointmentFees.js,
// the same code the diary's status change uses, so the two can never charge differently.

const Avail = require('./appointmentAvailability');
const appointmentFees = require('./appointmentFees');

const CANCELLED = ['cancelled', 'canceled'];
const CLOSED = ['completed', 'no_show', 'no-show'];

const fail = (statusCode, body) => Object.assign(new Error(body.error), { statusCode, body });

/**
 * Loads an appointment with its start as practice wall clock. `patientId` limits it to that
 * patient's own appointments (anything else reads as not found).
 */
async function load(db, appointmentId, patientId = null) {
  const { rows: [a] } = await db.query(
    `SELECT a.*, to_char(a.start_time, 'YYYY-MM-DD HH24:MI:SS') AS start_wall
       FROM appointments a
      WHERE a.id::text = $1::text AND ($2::text IS NULL OR a.patient_id::text = $2::text)`,
    [String(appointmentId), patientId == null ? null : String(patientId)]);
  return a || null;
}

/**
 * Throws a 403 / 409 / 400 error (with `statusCode` and `body`) when a PATIENT may not cancel
 * this appointment now. Staff are not checked.
 */
async function checkPatientMayCancel(db, appt, practiceId) {
  if (CANCELLED.includes(String(appt.status))) {
    throw fail(409, { error: 'This appointment is already cancelled.', code: 'already_cancelled' });
  }
  if (CLOSED.includes(String(appt.status))) {
    throw fail(409, { error: 'This appointment can no longer be cancelled.', code: 'not_cancellable' });
  }
  const zones = await Avail.zonesFor(db, appt.patient_id, practiceId);
  const hours = Avail.hoursUntil(appt.start_wall, zones.clinicTz);
  if (hours <= 0) {
    throw fail(400, { error: 'This appointment has already started or passed.', code: 'past' });
  }
  const policy = await Avail.policyFor(db, appt.provider_id);
  if (!policy.allowCancellation) {
    throw fail(403, { error: 'This practice does not allow appointments to be cancelled online. Please contact the practice.', code: 'not_allowed' });
  }
  if (policy.cancelNoticeHours > 0 && hours < policy.cancelNoticeHours) {
    throw fail(403, {
      error: `Appointments must be cancelled at least ${policy.cancelNoticeHours} hours in advance. Please contact the practice.`,
      code: 'notice_period', noticeHours: policy.cancelNoticeHours,
    });
  }
}

async function audit(db, { actorId, actorRole, appt, reason, source, ip, userAgent, fee }) {
  try {
    await db.query(
      `INSERT INTO audit_logs (user_id, user_role, ip_address, user_agent, action_type, resource_type, resource_name, resource_id,
                               action_description, module, old_values, new_values, patient_id, appointment_id, status, metadata)
       VALUES ($1, $2, $3, $4, 'update', 'appointment', 'Appointment', $5::text, $6, $7, $8, $9, $10, $12::uuid, 'success', $11::jsonb)`,
      [actorId || null, actorRole, ip || null, userAgent || null, String(appt.id),
       `${actorRole === 'patient' ? 'Patient' : 'Staff'} cancelled the appointment on ${appt.start_wall}${reason ? ` (${reason})` : ''}`,
       actorRole === 'patient' ? 'Patient portal' : 'Scheduling',
       JSON.stringify({ status: appt.status }),
       JSON.stringify({ status: 'cancelled', cancellation_reason: reason || null, fee: fee ? fee.amount : null }),
       appt.patient_id, JSON.stringify({ source }), appt.id]);
  } catch (e) { console.error('[appointment-cancel] audit write failed:', e.message); }
}

/**
 * Cancels `appointmentId`.
 *
 *   pool        the shared pool (fee pay-links, group-session follow-up)
 *   db          the tenant-scoped handle (req.db)
 *   schemaName  the tenant schema, for the group-session follow-up
 *   patientId   set for a portal patient: the appointment must be theirs and the practice's
 *               rules apply
 *   actorId / actorRole ('patient' | the staff role)
 *
 * Returns { appointment, fee? : { amount, invoiceId, kind, invoiceNumber, payUrl } }.
 * Throws errors carrying `statusCode` and `body`.
 */
async function cancelAppointment(pool, db, {
  appointmentId, practiceId = null, schemaName = null, patientId = null,
  actorId = null, actorRole = 'patient', reason = null, source = 'patient_portal', ip = null, userAgent = null,
}) {
  const before = await load(db, appointmentId, patientId);
  if (!before) throw fail(404, { error: 'Appointment not found' });
  const why = reason == null ? null : String(reason).trim().slice(0, 1000) || null;

  if (patientId != null) {
    await checkPatientMayCancel(db, before, practiceId);
  } else if (CANCELLED.includes(String(before.status))) {
    throw fail(400, { error: 'Appointment is already cancelled', code: 'already_cancelled' });
  }

  const { rows: [after] } = await db.query(
    `UPDATE appointments
        SET status = 'cancelled', cancelled_at = now(), cancelled_by = $2::uuid,
            cancellation_reason = $3, updated_at = now()
      WHERE id = $1 AND status NOT IN ('cancelled', 'canceled')
      RETURNING *`,
    [before.id, actorId || null, why || '']);
  if (!after) throw fail(409, { error: 'This appointment is already cancelled.', code: 'already_cancelled' });

  // Pending reminders must not go out for a visit that is not happening.
  await db.query(
    `UPDATE appointment_reminders SET delivery_status = 'cancelled'
      WHERE appointment_id = $1 AND delivery_status = 'pending'`, [after.id]).catch(() => {});

  // Late-cancellation fee (or a paid deposit marked for refund) — the diary's own rule.
  const outcome = await appointmentFees.onStatusChange(pool, db, practiceId, before, after);
  const fee = outcome && outcome.kind === 'late_cancel'
    ? { amount: outcome.fee, invoiceId: outcome.invoiceId || null, kind: outcome.kind,
        invoiceNumber: outcome.invoiceNumber || null, payUrl: outcome.payUrl || null, depositKept: outcome.depositKept || 0 }
    : null;

  // A group-session place frees up (the waitlist moves up); recalls hear about it.
  try {
    if (after.group_session_id && schemaName) {
      await require('./groupSessions').cancelAttendee(pool, schemaName, after.group_session_id, after.patient_id, { reason: why || 'Cancelled' }, actorId)
        .catch((e) => { if (e.statusCode !== 404) throw e; });
    }
  } catch (e) { console.error('[appointment-cancel] group follow-up failed:', e.message); }
  try { await require('./recalls').onAppointment(db, after, 'status'); } catch (e) { /* best effort */ }

  await audit(db, { actorId, actorRole, appt: before, reason: why, source, ip, userAgent, fee });

  const { rows: [fresh] } = await db.query('SELECT * FROM appointments WHERE id = $1', [after.id]);
  const appointment = fresh || after;

  require('./notificationService').dispatch(db, 'appointment.cancelled', { appointment }).catch(() => {});
  try { require('../routes/calendar-sync').removeSyncedEvent(db, appointment).catch(() => {}); } catch (_) { /* optional */ }

  return fee ? { appointment, fee } : { appointment };
}

module.exports = { cancelAppointment, checkPatientMayCancel, load };
