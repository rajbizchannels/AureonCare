const express = require('express');
const { authenticate } = require('../middleware/auth');
const { requireModuleAccess } = require('../middleware/modulePermissions');
const M = require('../services/memberships');

/**
 * /api/memberships — recurring patient memberships.
 *   GET    /plans                         plans (?all=1 includes retired). Each plan is an offering of kind 'membership'
 *                                        (Offerings): name and description come from the offering, and a plan can be
 *                                        joined only while its offering is active.
 *   POST   /plans   PUT /plans/:id   DELETE /plans/:id (retire; members keep their plan)
 *          { name, description, price, billing_interval: month|quarter|year, included_sessions (empty = unlimited), offering_id,
 *            included_offering_ids[], discount_percent, signup_fee, min_term_periods, available_online }
 *   GET    /                              memberships (?status=)
 *   GET    /patients/:patientId           the patient's memberships
 *   GET    /patients/:patientId/benefits  discount and sessions left now
 *   POST   /patients/:patientId           { plan_id, billing_method: invoice|card, start_date } — card returns checkoutUrl
 *   POST   /:id/cancel                    { immediately, force } — default: at the end of the period, minimum term applies
 *   POST   /:id/use                       { appointment_id, note } — count a visit (completed visits are counted automatically)
 */
const router = express.Router();
router.use(authenticate);
router.use(require('../middleware/planEnforcement').enforceActiveBilling);

const schemaOf = (req) => {
  const s = req.tenant && req.tenant.schemaName;
  if (!s || !/^[a-z_][a-z0-9_]*$/.test(s)) throw Object.assign(new Error('No practice selected.'), { statusCode: 400 });
  return s;
};
const practiceOf = (req) => (req.tenant && req.tenant.practiceId) || (req.user && req.user.practice_id);
const appUrl = () => (process.env.FRONTEND_URL || 'http://localhost:3000').split(',')[0].trim().replace(/\/$/, '');
const fail = (res, e, what) => {
  if (e.statusCode) return res.status(e.statusCode).json({ error: e.message, ...(e.code ? { code: e.code } : {}), ...(e.until ? { until: e.until } : {}) });
  if (e.type && /^Stripe/.test(e.type)) { console.error(`[memberships] ${what}: Stripe ${e.message}`); return res.status(502).json({ error: 'Stripe could not complete this just now.' }); }
  console.error(`[memberships] ${what}:`, e.message);
  return res.status(500).json({ error: `Failed to ${what}` });
};
const PLAN_FIELDS = ['name', 'description', 'price', 'billing_interval', 'included_sessions', 'included_offering_ids', 'discount_percent', 'signup_fee', 'min_term_periods', 'available_online'];
const planValues = (b, cur = {}) => {
  const v = { ...cur, ...Object.fromEntries(PLAN_FIELDS.filter((k) => b[k] !== undefined).map((k) => [k, b[k]])) };
  v.included_sessions = v.included_sessions === '' || v.included_sessions == null ? null : Number(v.included_sessions);
  v.included_offering_ids = Array.isArray(v.included_offering_ids) ? v.included_offering_ids : [];
  v.billing_interval = v.billing_interval || 'month';
  v.discount_percent = Number(v.discount_percent || 0); v.signup_fee = Number(v.signup_fee || 0); v.min_term_periods = Number(v.min_term_periods || 1);
  v.available_online = Boolean(v.available_online);
  return v;
};

// Plans: like the price list (Services & Pricing).
const plansAccess = requireModuleAccess('offerings', 'membership_plans');
router.get('/plans', plansAccess, async (req, res) => {
  try {
    const { rows } = await req.db.query(
      `SELECT x.*, (SELECT count(*)::int FROM patient_memberships m WHERE m.plan_id = x.id AND m.status IN ('active', 'past_due')) AS active_members
         FROM (${M.PLAN_SQL}) x WHERE ($1 OR x.available) AND ($2::text IS NULL OR x.offering_id::text = $2)
        ORDER BY x.available DESC, x.price`, [req.query.all === '1', req.query.offering_id || null]);
    res.json(rows);
  } catch (e) { fail(res, e, 'load plans'); }
});
router.post('/plans', plansAccess, async (req, res) => {
  try {
    const b = { ...(req.body || {}) };
    // From an existing offering in Offerings: the plan takes its name and description.
    let offering = null;
    if (b.offering_id) {
      ({ rows: [offering] } = await req.db.query('SELECT * FROM healthcare_offerings WHERE id::text = $1 AND deleted_at IS NULL', [b.offering_id]));
      if (!offering) return res.status(404).json({ error: 'Offering not found.' });
      const { rows: [taken] } = await req.db.query('SELECT id FROM membership_plans WHERE offering_id = $1', [offering.id]);
      if (taken) return res.status(409).json({ error: 'That offering already has membership terms. Edit them instead.' });
      if (!b.name) b.name = offering.name;
      if (b.description === undefined) b.description = offering.description;
    }
    const bad = M.validatePlan(b);
    if (bad) return res.status(400).json({ error: bad });
    const v = planValues(b);
    const { rows: [p] } = await req.db.query(
      `INSERT INTO membership_plans (${PLAN_FIELDS.join(', ')}, offering_id, created_by) VALUES (${PLAN_FIELDS.map((_, i) => `$${i + 1}`).join(', ')}, $${PLAN_FIELDS.length + 1}, $${PLAN_FIELDS.length + 2}) RETURNING *`,
      [...PLAN_FIELDS.map((k) => v[k] ?? null), offering ? offering.id : null, req.user.id]);
    const offeringId = await M.syncPlanOffering(req.db, p);
    res.status(201).json({ ...p, offering_id: offeringId });
  } catch (e) { fail(res, e, 'create the plan'); }
});
router.put('/plans/:id', plansAccess, async (req, res) => {
  try {
    const { rows: [cur] } = await req.db.query('SELECT * FROM membership_plans WHERE id::text = $1', [req.params.id]);
    if (!cur) return res.status(404).json({ error: 'Plan not found' });
    const v = planValues(req.body || {}, cur);
    const bad = M.validatePlan(v);
    if (bad) return res.status(400).json({ error: bad });
    // Existing members keep the price and terms they joined on; a change applies to new members.
    const { rows: [p] } = await req.db.query(
      `UPDATE membership_plans SET ${PLAN_FIELDS.map((k, i) => `${k} = $${i + 2}`).join(', ')}, is_active = COALESCE($${PLAN_FIELDS.length + 2}, is_active), updated_at = now() WHERE id = $1 RETURNING *`,
      [cur.id, ...PLAN_FIELDS.map((k) => v[k] ?? null), req.body.is_active == null ? null : Boolean(req.body.is_active)]);
    const offeringId = await M.syncPlanOffering(req.db, p);
    res.json({ ...p, offering_id: offeringId });
  } catch (e) { fail(res, e, 'update the plan'); }
});
router.delete('/plans/:id', plansAccess, async (req, res) => {
  try {
    const { rows: [p] } = await req.db.query('UPDATE membership_plans SET is_active = false, updated_at = now() WHERE id::text = $1 RETURNING *', [req.params.id]);
    if (!p) return res.status(404).json({ error: 'Plan not found' });
    if (p.offering_id) await req.db.query('UPDATE healthcare_offerings SET is_active = false, updated_at = now() WHERE id = $1', [p.offering_id]);
    res.json({ success: true });
  } catch (e) { fail(res, e, 'retire the plan'); }
});

// Patient memberships: front desk and clinicians (Patients).
const memberAccess = requireModuleAccess('patients', 'memberships');
router.get('/', memberAccess, async (req, res) => {
  try {
    const { rows } = await req.db.query(
      `SELECT m.*, COALESCE(o.name, p.name) AS plan_name, pt.first_name, pt.last_name, pt.mrn FROM patient_memberships m JOIN membership_plans p ON p.id = m.plan_id LEFT JOIN healthcare_offerings o ON o.id = p.offering_id
         JOIN patients pt ON pt.id = m.patient_id WHERE ($1::text IS NULL OR m.status = $1) ORDER BY m.created_at DESC LIMIT 500`, [req.query.status || null]);
    res.json(rows);
  } catch (e) { fail(res, e, 'load memberships'); }
});
router.get('/patients/:patientId', memberAccess, async (req, res) => {
  try { res.json(await M.forPatient(req.db, req.params.patientId)); } catch (e) { fail(res, e, 'load memberships'); }
});
router.get('/patients/:patientId/benefits', memberAccess, async (req, res) => {
  try { res.json(await M.benefits(req.db, req.params.patientId)); } catch (e) { fail(res, e, 'load benefits'); }
});
router.post('/patients/:patientId', memberAccess, async (req, res) => {
  try {
    const b = req.body || {};
    const back = `${appUrl()}/pay/done`;
    const out = await M.enroll(req.app.locals.pool, schemaOf(req), practiceOf(req), {
      patientId: req.params.patientId, planId: b.plan_id, billingMethod: b.billing_method || 'invoice', startDate: b.start_date,
      successUrl: `${back}?status=paid&kind=membership`, cancelUrl: `${back}?status=cancelled&kind=membership`, actorId: req.user.id,
    });
    res.status(201).json({ membership: out.membership, invoice: out.invoice, checkoutUrl: out.checkoutUrl || null });
  } catch (e) { fail(res, e, 'enrol the patient'); }
});
router.post('/:id/cancel', memberAccess, async (req, res) => {
  try {
    const b = req.body || {};
    res.json(await M.cancel(req.app.locals.pool, schemaOf(req), practiceOf(req), req.params.id, { immediately: Boolean(b.immediately), force: Boolean(b.force) }));
  } catch (e) { fail(res, e, 'cancel the membership'); }
});
router.post('/:id/use', memberAccess, async (req, res) => {
  try {
    const b = req.body || {};
    const { rows: [m] } = await req.db.query('SELECT * FROM patient_memberships WHERE id::text = $1', [req.params.id]);
    if (!m) return res.status(404).json({ error: 'Membership not found' });
    let appt = { id: null, patient_id: m.patient_id, offering_id: null };
    if (b.appointment_id) {
      const { rows: [a] } = await req.db.query('SELECT id, patient_id, offering_id FROM appointments WHERE id::text = $1 AND patient_id = $2', [b.appointment_id, m.patient_id]);
      if (!a) return res.status(404).json({ error: 'Appointment not found for this patient' });
      appt = a;
    }
    const used = await M.recordUse(req.db, appt, { membershipId: m.id, note: b.note });
    if (!used) return res.status(409).json({ error: 'Not counted: the membership is not active, or this visit is already counted.' });
    res.status(201).json(used);
  } catch (e) { fail(res, e, 'record the visit'); }
});

module.exports = router;
