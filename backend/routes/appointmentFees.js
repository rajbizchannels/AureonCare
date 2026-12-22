const express = require('express');
const { authenticate } = require('../middleware/auth');
const { requireModuleAccess } = require('../middleware/modulePermissions');
const F = require('../services/appointmentFees');

/**
 * /api/appointment-fees — deposit and no-show / late-cancellation settings per appointment type,
 * and waiving a fee (services/appointmentFees.js).
 *   GET  /types                 every appointment type with its fee settings
 *   PUT  /types/:id             { deposit_amount, deposit_scope: online|all, no_show_fee, late_cancel_fee, late_cancel_hours }
 *   GET  /appointments/:id      the appointment's deposit and fee state
 *   POST /appointments/:id/waive
 */
const router = express.Router();
router.use(authenticate);
router.use(require('../middleware/planEnforcement').enforceActiveBilling);

const fail = (res, e, what) => {
  if (e.statusCode) return res.status(e.statusCode).json({ error: e.message });
  if (e.code === '42703' || e.code === '42P01') return res.status(503).json({ error: 'Deposits and fees are not set up on this server yet (database migration 116).' });
  console.error(`[appointment-fees] ${what}:`, e.message);
  return res.status(500).json({ error: `Failed to ${what}` });
};
const COLS = 'id, name, duration_minutes, is_active, deposit_amount, deposit_scope, no_show_fee, late_cancel_fee, late_cancel_hours';

router.get('/types', requireModuleAccess('appointments', 'appointment_types'), async (req, res) => {
  try { res.json((await req.db.query(`SELECT ${COLS} FROM appointment_types WHERE deleted_at IS NULL ORDER BY display_order, name`)).rows); } catch (e) { fail(res, e, 'load fee settings'); }
});

router.put('/types/:id', requireModuleAccess('appointments', 'appointment_types'), async (req, res) => {
  try {
    if (!['admin', 'billing_manager'].includes(String(req.user.role)) && !req.user.isAdmin) {
      return res.status(403).json({ error: 'Only administrators can change deposits and fees.' });
    }
    const v = F.validateSettings(req.body || {});
    const keys = Object.keys(v);
    if (!keys.length) return res.status(400).json({ error: 'Nothing to change.' });
    const { rows: [t] } = await req.db.query(
      `UPDATE appointment_types SET ${keys.map((k, i) => `${k} = $${i + 2}`).join(', ')}, is_customised = true, updated_at = now()
        WHERE id::text = $1 RETURNING ${COLS}`, [req.params.id, ...keys.map((k) => v[k])]);
    if (!t) return res.status(404).json({ error: 'Appointment type not found' });
    res.json(t);
  } catch (e) { fail(res, e, 'save fee settings'); }
});

router.get('/appointments/:id', requireModuleAccess('appointments', 'appointments'), async (req, res) => {
  try {
    const { rows: [a] } = await req.db.query(
      `SELECT a.id, a.status, a.deposit_status, a.deposit_amount, a.deposit_invoice_id, a.deposit_applied_invoice_id, a.fee_kind, a.fee_amount, a.fee_invoice_id,
              di.invoice_number AS deposit_invoice_number, fi.invoice_number AS fee_invoice_number
         FROM appointments a LEFT JOIN billing_invoices di ON di.id = a.deposit_invoice_id LEFT JOIN billing_invoices fi ON fi.id = a.fee_invoice_id
        WHERE a.id::text = $1`, [req.params.id]);
    if (!a) return res.status(404).json({ error: 'Appointment not found' });
    if (a.deposit_status === 'requested') {
      const r = await F.refreshDeposit(req.db, { ...a, deposit_invoice_id: a.deposit_invoice_id });
      a.deposit_status = r.deposit_status;
    }
    res.json(a);
  } catch (e) { fail(res, e, 'load the appointment fees'); }
});

router.post('/appointments/:id/waive', requireModuleAccess('appointments', 'appointments'), async (req, res) => {
  try { res.json(await F.waiveFee(req.db, req.params.id)); } catch (e) { fail(res, e, 'waive the fee'); }
});

module.exports = router;
