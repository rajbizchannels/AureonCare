const express = require('express');
const { authenticate } = require('../middleware/auth');
const { requireModuleAccess } = require('../middleware/modulePermissions');
const series = require('../services/appointmentSeries');
const notificationService = require('../services/notificationService');

/**
 * /api/appointment-series — recurring appointments (weekly therapy, chiropractic courses,
 * nutrition programmes). Same permissions as appointments.
 *   POST /preview          { start_time, duration_minutes, rule, patient_id, provider_id } → sessions + clashes
 *   POST /                 same body + appointment_type, offering_id, location_id, reason, notes, skip_conflicts
 *   GET  /:id              the series and its appointments
 *   PUT  /:id              { from_appointment_id, start_time: "HH:MM", duration_minutes, provider_id } — this and following
 *   POST /:id/cancel       { from_appointment_id, reason } — this and following (or every future session)
 * rule: { frequency: daily|weekly|monthly, interval, weekdays: [0-6], occurrences | until_date }
 */
const router = express.Router();
router.use(authenticate);
router.use(requireModuleAccess('appointments', 'appointments'));
router.use(require('../middleware/planEnforcement').enforceActiveBilling);

const schemaOf = (req) => {
  const s = req.tenant && req.tenant.schemaName;
  if (!s || !/^[a-z_][a-z0-9_]*$/.test(s)) throw Object.assign(new Error('No practice selected.'), { statusCode: 400 });
  return s;
};
const ruleOf = (b) => ({ ...(b.rule || {}), untilDate: (b.rule && (b.rule.untilDate || b.rule.until_date)) || undefined });
const fail = (res, e, what) => {
  if (e.statusCode) return res.status(e.statusCode).json({ error: e.message, ...(e.conflicts ? { conflicts: e.conflicts } : {}) });
  console.error(`[appointment-series] ${what}:`, e.message);
  return res.status(500).json({ error: `Failed to ${what}` });
};

router.post('/preview', async (req, res) => {
  try {
    const b = req.body || {};
    const { rule, occurrences } = series.expand(b.start_time, b.duration_minutes, ruleOf(b));
    const clash = b.patient_id ? await series.conflicts(req.db, occurrences, { providerId: b.provider_id, patientId: b.patient_id }) : occurrences.map(() => null);
    res.json({ rule, rrule: series.rrule(rule), sessions: occurrences.map((o, i) => ({ ...o, conflict: clash[i] })) });
  } catch (e) { fail(res, e, 'preview the series'); }
});

router.post('/', async (req, res) => {
  try {
    const b = req.body || {};
    const out = await series.createSeries(req.app.locals.pool, schemaOf(req), {
      patientId: b.patient_id, providerId: b.provider_id || null, startTime: b.start_time, durationMinutes: Number(b.duration_minutes),
      rule: ruleOf(b), appointmentType: b.appointment_type, offeringId: b.offering_id, locationId: b.location_id,
      reason: b.reason, notes: b.notes, skipConflicts: b.skip_conflicts === true,
    }, req.user && req.user.id);
    res.status(201).json(out);
    // One "booked" notice for the series (its first session), not one per session; each session
    // still gets its own reminder.
    notificationService.dispatch(req.db, 'appointment.created', { appointment: out.appointments[0], series: out.series }).catch(() => {});
  } catch (e) { fail(res, e, 'create the series'); }
});

router.get('/:id', async (req, res) => {
  try {
    const out = await series.getSeries(req.db, req.params.id);
    if (!out) return res.status(404).json({ error: 'Series not found' });
    res.json(out);
  } catch (e) { fail(res, e, 'load the series'); }
});

router.put('/:id', async (req, res) => {
  try {
    const b = req.body || {};
    res.json(await series.updateFollowing(req.app.locals.pool, schemaOf(req), req.params.id, {
      fromAppointmentId: b.from_appointment_id, startTime: b.start_time, durationMinutes: b.duration_minutes,
      providerId: b.provider_id, skipConflicts: b.skip_conflicts === true,
    }));
  } catch (e) { fail(res, e, 'change the series'); }
});

router.post('/:id/cancel', async (req, res) => {
  try {
    const b = req.body || {};
    res.json(await series.cancelFollowing(req.app.locals.pool, schemaOf(req), req.params.id,
      { fromAppointmentId: b.from_appointment_id, reason: b.reason }, req.user && req.user.id));
  } catch (e) { fail(res, e, 'cancel the series'); }
});

module.exports = router;
