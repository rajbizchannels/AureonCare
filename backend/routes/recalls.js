const express = require('express');
const { authenticate } = require('../middleware/auth');
const { requireModuleAccess } = require('../middleware/modulePermissions');
const R = require('../services/recalls');

/**
 * /api/recalls — recall lists (services/recalls.js).
 *   GET    /?status=due|booked|done|dismissed|all&window=overdue|30|60|90|all
 *   POST   /                    { patient_id, rule_id | label, due_date, notes } — add one by hand
 *   PATCH  /:id                 { status, due_date, notes }
 *   POST   /:id/remind          email the patient now
 *   POST   /remind-due          email every recall that is due for a reminder
 *   GET    /rules   POST /rules   PUT /rules/:id    (admins)
 */
const router = express.Router();
router.use(authenticate);
router.use(require('../middleware/planEnforcement').enforceActiveBilling);
router.use(requireModuleAccess('appointments', 'appointments'));

const fail = (res, e, what) => {
  if (e.statusCode) return res.status(e.statusCode).json({ error: e.message });
  if (e.code === '42P01') return res.status(503).json({ error: 'Recall lists are not set up on this server yet (database migration 117).' });
  if (e.code === '22P02') return res.status(400).json({ error: 'Invalid id.' });
  console.error(`[recalls] ${what}:`, e.message);
  return res.status(500).json({ error: `Failed to ${what}` });
};
const adminOnly = (req, res, next) => (['admin'].includes(String(req.user.role)) ? next() : res.status(403).json({ error: 'Only administrators can change recall rules.' }));

router.get('/rules', async (req, res) => {
  try { res.json((await req.db.query('SELECT * FROM recall_rules ORDER BY is_active DESC, name')).rows); } catch (e) { fail(res, e, 'load recall rules'); }
});
router.post('/rules', adminOnly, async (req, res) => {
  try {
    const v = R.validateRule(req.body || {});
    const { rows: [r] } = await req.db.query(
      `INSERT INTO recall_rules (name, appointment_type, offering_id, interval_months, interval_days, remind_days_before, notify_patient, is_active, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
      [v.name, v.appointment_type, v.offering_id, v.interval_months, v.interval_days, v.remind_days_before, v.notify_patient, v.is_active, req.user.id]);
    res.status(201).json(r);
  } catch (e) { fail(res, e, 'save the recall rule'); }
});
router.put('/rules/:id', adminOnly, async (req, res) => {
  try {
    const { rows: [cur] } = await req.db.query('SELECT * FROM recall_rules WHERE id::text = $1', [req.params.id]);
    if (!cur) return res.status(404).json({ error: 'Recall rule not found' });
    const v = R.validateRule(req.body || {}, cur);
    const { rows: [r] } = await req.db.query(
      `UPDATE recall_rules SET name=$2, appointment_type=$3, offering_id=$4, interval_months=$5, interval_days=$6, remind_days_before=$7,
              notify_patient=$8, is_active=$9, updated_at=now() WHERE id = $1 RETURNING *`,
      [cur.id, v.name, v.appointment_type, v.offering_id, v.interval_months, v.interval_days, v.remind_days_before, v.notify_patient, v.is_active]);
    res.json(r);
  } catch (e) { fail(res, e, 'save the recall rule'); }
});

router.get('/', async (req, res) => {
  try { res.json(await R.list(req.db, { status: req.query.status || 'due', window: req.query.window || 'all', sort: req.query.sort === 'priority' ? 'priority' : 'due' })); } catch (e) { fail(res, e, 'load recalls'); }
});
router.post('/', async (req, res) => {
  try { res.status(201).json(await R.add(req.db, req.body || {}, req.user.id)); } catch (e) { fail(res, e, 'add the recall'); }
});
router.post('/remind-due', async (req, res) => {
  try { res.json(await R.remindDue(req.app.locals.pool, req.db, req.tenant && req.tenant.practiceId)); } catch (e) { fail(res, e, 'send recall reminders'); }
});
router.patch('/:id', async (req, res) => {
  try { res.json(await R.update(req.db, req.params.id, req.body || {})); } catch (e) { fail(res, e, 'update the recall'); }
});
// Contact log: a call, WhatsApp message or letter about a recall, and how it went.
router.get('/:id/contacts', async (req, res) => {
  try { res.json(await R.contacts(req.db, req.params.id)); } catch (e) { fail(res, e, 'load the contact history'); }
});
router.post('/:id/contacts', async (req, res) => {
  try { res.status(201).json(await R.logContact(req.db, req.params.id, req.body || {}, req.user.id)); } catch (e) { fail(res, e, 'record the contact'); }
});
router.post('/:id/remind', async (req, res) => {
  try { res.json(await R.remind(req.app.locals.pool, req.db, req.tenant && req.tenant.practiceId, req.params.id)); } catch (e) { fail(res, e, 'send the reminder'); }
});

module.exports = router;
