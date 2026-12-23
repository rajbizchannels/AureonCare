/**
 * Deposits and no-show / late-cancellation fees (migration 116).
 *
 * Settings live on appointment_types (matched to an appointment by type id or name):
 *   deposit_amount + deposit_scope   'online' — asked for bookings made online or in the portal;
 *                                    'all' — also for bookings made by staff
 *   no_show_fee, late_cancel_fee, late_cancel_hours
 *
 * A deposit is its own invoice ("Deposit — <type> on <date>"), payable by card from the portal or a
 * link. Its state on the appointment (deposit_status): requested → paid → applied (taken off the
 * visit's invoice as a "Less deposit paid" line) | forfeited (kept against a no-show or late-
 * cancellation fee) | refund_due (cancelled in good time: the practice refunds it in Stripe or cash).
 *
 * A no-show, or a cancellation inside late_cancel_hours, raises the fee: a paid deposit is kept
 * towards it and only the rest is invoiced. Staff can waive an unpaid fee.
 */
const { round2, err, createInvoice, tryPayLink } = require('./invoiceHelpers');

const ONLINE_SOURCES = ['public', 'public_request', 'portal', 'online', 'patient_portal'];

// By name: online bookings carry an id from the separate online-booking type list
// (appointment_type_config), so the name is what ties a booking to its fee settings.
async function typeFor(db, appt) {
  if (!appt) return null;
  const { rows: [t] } = await db.query(
    `SELECT * FROM appointment_types
      WHERE lower(name) = lower($2) OR ($2 = '' AND $1::text IS NOT NULL AND id::text = $1::text)
      ORDER BY (lower(name) = lower($2)) DESC, (deleted_at IS NULL) DESC LIMIT 1`,
    [appt.appointment_type_id != null ? String(appt.appointment_type_id) : null, String(appt.appointment_type || '')]);
  return t || null;
}

const when = (d) => new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

/** The deposit's state, refreshed from its invoice (paid by card or at the desk). */
async function refreshDeposit(db, appt) {
  if (!appt || appt.deposit_status !== 'requested' || !appt.deposit_invoice_id) return appt;
  const { rows: [inv] } = await db.query('SELECT status FROM billing_invoices WHERE id = $1', [appt.deposit_invoice_id]);
  if (inv && inv.status === 'paid') {
    const { rows: [a] } = await db.query("UPDATE appointments SET deposit_status = 'paid', updated_at = now() WHERE id = $1 RETURNING *", [appt.id]);
    return a;
  }
  return appt;
}

/**
 * Asks for the deposit when the appointment's type has one and the booking is in scope.
 * `source`: 'online' (public booking / portal) or 'staff'. Never throws: booking must not fail
 * because a deposit could not be raised.
 */
async function requestDeposit(pool, db, practiceId, appt, { source = 'staff' } = {}) {
  try {
    if (!appt || !appt.patient_id || appt.deposit_invoice_id) return null;
    const t = await typeFor(db, appt);
    const amount = t && Number(t.deposit_amount || 0);
    if (!(amount > 0)) return null;
    const online = source === 'online' || ONLINE_SOURCES.includes(String(appt.booking_source || ''));
    if (t.deposit_scope !== 'all' && !online) return null;
    const inv = await createInvoice(db, {
      patientId: appt.patient_id, providerId: null, status: 'sent', dueDate: new Date(appt.start_time),
      lines: [{ description: `Deposit — ${t.name} on ${when(appt.start_time)}`, unitPrice: amount }],
      notes: 'Deposit to secure the appointment. It is taken off the bill for the visit.',
    });
    await db.query(
      `UPDATE appointments SET deposit_status = 'requested', deposit_amount = $2, deposit_invoice_id = $3, updated_at = now() WHERE id = $1`,
      [appt.id, amount, inv.id]);
    const payUrl = await tryPayLink(pool, db, practiceId, inv.id);
    return { invoiceId: inv.id, invoiceNumber: inv.invoice_number, amount, payUrl };
  } catch (e) {
    console.error('[appointment-fees] deposit not raised:', e.message);
    return null;
  }
}

/**
 * After a status change. A no-show, or a cancellation inside the notice period, raises the fee
 * (a paid deposit is kept towards it); a cancellation in good time marks a paid deposit refund_due.
 */
async function onStatusChange(pool, db, practiceId, before, after) {
  try {
    if (!after || !after.patient_id || String(before.status).toLowerCase() === String(after.status).toLowerCase()) return null;
    const status = String(after.status).toLowerCase();
    let appt = await refreshDeposit(db, after);
    const t = await typeFor(db, appt);
    if (!t) return null;
    let kind = null; let fee = 0;
    if (status === 'no_show' || status === 'no-show') { kind = 'no_show'; fee = Number(t.no_show_fee || 0); }
    else if (['cancelled', 'canceled'].includes(status)) {
      const hoursBefore = (new Date(appt.start_time).getTime() - Date.now()) / 3600000;
      if (hoursBefore < Number(t.late_cancel_hours ?? 24)) { kind = 'late_cancel'; fee = Number(t.late_cancel_fee || 0); }
      else if (appt.deposit_status === 'paid') {
        await db.query("UPDATE appointments SET deposit_status = 'refund_due', updated_at = now() WHERE id = $1", [appt.id]);
        return { depositRefundDue: Number(appt.deposit_amount) };
      }
    }
    if (!kind || !(fee > 0) || appt.fee_invoice_id || appt.fee_kind) return null;
    const deposit = appt.deposit_status === 'paid' ? Number(appt.deposit_amount || 0) : 0;
    const kept = Math.min(deposit, fee);
    const rest = round2(fee - kept);
    let inv = null;
    if (rest > 0) {
      inv = await createInvoice(db, {
        patientId: appt.patient_id, status: 'sent', dueDate: new Date(Date.now() + 14 * 864e5),
        lines: [{ description: `${kind === 'no_show' ? 'Missed appointment fee' : 'Late cancellation fee'} — ${t.name} on ${when(appt.start_time)}`, unitPrice: fee },
          ...(kept > 0 ? [{ description: 'Less deposit already paid', unitPrice: -kept }] : [])],
      });
    }
    await db.query(
      `UPDATE appointments SET fee_kind = $2, fee_amount = $3, fee_invoice_id = $4,
              deposit_status = CASE WHEN $5::numeric > 0 THEN 'forfeited' ELSE deposit_status END, updated_at = now() WHERE id = $1`,
      [appt.id, kind, fee, inv ? inv.id : null, kept]);
    const payUrl = inv ? await tryPayLink(pool, db, practiceId, inv.id) : null;
    return { kind, fee, depositKept: kept, invoiceId: inv && inv.id, invoiceNumber: inv && inv.invoice_number, payUrl };
  } catch (e) {
    console.error('[appointment-fees] fee not raised:', e.message);
    return null;
  }
}

/** Waives an appointment's fee: its invoice is cancelled if nothing was paid on it. */
async function waiveFee(db, appointmentId) {
  const { rows: [a] } = await db.query('SELECT * FROM appointments WHERE id::text = $1', [appointmentId]);
  if (!a) throw err(404, 'Appointment not found');
  if (!a.fee_kind) throw err(409, 'There is no fee on this appointment.');
  if (a.fee_invoice_id) {
    const { rows: [inv] } = await db.query('SELECT * FROM billing_invoices WHERE id = $1', [a.fee_invoice_id]);
    if (inv && Number(inv.amount_paid || 0) > 0) throw err(409, 'Part of this fee has been paid; refund it instead of waiving.');
    if (inv) await db.query("UPDATE billing_invoices SET status = 'cancelled', balance_due = 0, notes = trim(both from COALESCE(notes, '') || ' Fee waived.'), updated_at = now() WHERE id = $1", [inv.id]);
  }
  const back = a.deposit_status === 'forfeited' ? 'refund_due' : a.deposit_status;
  const { rows: [out] } = await db.query(
    "UPDATE appointments SET fee_kind = 'waived', deposit_status = $2, updated_at = now() WHERE id = $1 RETURNING *", [a.id, back]);
  return out;
}

/**
 * Paid, unused deposits of this patient's appointments up to `untilDate`, as negative invoice lines
 * for a new visit invoice. `appointmentId` limits it to one appointment.
 */
async function depositsToApply(db, patientId, { appointmentId = null } = {}) {
  const { rows: requested } = await db.query(
    `SELECT a.* FROM appointments a WHERE a.patient_id = $1 AND a.deposit_status = 'requested' AND ($2::text IS NULL OR a.id::text = $2)`,
    [patientId, appointmentId]);
  for (const a of requested) await refreshDeposit(db, a);
  const { rows } = await db.query(
    `SELECT a.*, i.invoice_number AS deposit_invoice_number FROM appointments a
       LEFT JOIN billing_invoices i ON i.id = a.deposit_invoice_id
      WHERE a.patient_id = $1 AND a.deposit_status = 'paid' AND a.status NOT IN ('cancelled', 'canceled')
        AND ($2::text IS NULL OR a.id::text = $2) AND a.start_time <= now() + interval '1 day'
      ORDER BY a.start_time`, [patientId, appointmentId]);
  return rows;
}

async function markApplied(db, appointmentIds, invoiceId) {
  if (!appointmentIds.length) return;
  await db.query("UPDATE appointments SET deposit_status = 'applied', deposit_applied_invoice_id = $2, updated_at = now() WHERE id = ANY($1::uuid[])", [appointmentIds, invoiceId]);
}

/** Fee settings of an appointment type. */
function validateSettings(b) {
  const out = {};
  for (const k of ['deposit_amount', 'no_show_fee', 'late_cancel_fee']) {
    if (b[k] === undefined) continue;
    if (b[k] === null || b[k] === '') { out[k] = null; continue; }
    const n = Number(b[k]);
    if (!Number.isFinite(n) || n < 0 || n > 100000) throw err(400, `${k.replace(/_/g, ' ')} must be zero or more.`);
    out[k] = round2(n);
  }
  if (b.deposit_scope !== undefined) {
    if (!['online', 'all'].includes(b.deposit_scope)) throw err(400, 'deposit_scope is online or all.');
    out.deposit_scope = b.deposit_scope;
  }
  if (b.late_cancel_hours !== undefined) {
    const h = Number(b.late_cancel_hours);
    if (!Number.isInteger(h) || h < 0 || h > 336) throw err(400, 'Late cancellation notice is 0 to 336 hours.');
    out.late_cancel_hours = h;
  }
  return out;
}

module.exports = { typeFor, refreshDeposit, requestDeposit, onStatusChange, waiveFee, depositsToApply, markApplied, validateSettings, ONLINE_SOURCES };
