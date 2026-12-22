const express = require('express');
const { authenticate } = require('../middleware/auth');
const { requireModuleAccess } = require('../middleware/modulePermissions');
const { withTenant } = require('../db/tenantClient');
const V = require('../services/giftVouchers');

/**
 * /api/gift-vouchers — sell, look up, redeem and void gift vouchers (services/giftVouchers.js).
 *   GET    /                    list (?status=)
 *   POST   /                    sell { amount, purchaser_patient_id | purchaser_name, purchaser_email, recipient_name,
 *                                      recipient_email, message, expires_on, paid_at_desk: cash|credit_card|debit_card|check|other }
 *   GET    /code/:code          balance and status by code
 *   GET    /:id                 one voucher with its redemptions
 *   POST   /redeem              { code, invoice_id, amount? } — pays (part of) an invoice
 *   POST   /redemptions/:id/reverse
 *   POST   /:id/void            { reason } — only while unused
 */
const router = express.Router();
router.use(authenticate);
router.use(require('../middleware/planEnforcement').enforceActiveBilling);
router.use(requireModuleAccess('patients', 'gift_vouchers'));

const schemaOf = (req) => {
  const s = req.tenant && req.tenant.schemaName;
  if (!s || !/^[a-z_][a-z0-9_]*$/.test(s)) throw Object.assign(new Error('No practice selected.'), { statusCode: 400 });
  return s;
};
const fail = (res, e, what) => {
  if (e.statusCode) return res.status(e.statusCode).json({ error: e.message });
  if (e.code === '42P01') return res.status(503).json({ error: 'Gift vouchers are not set up on this server yet (database migration 116).' });
  console.error(`[gift-vouchers] ${what}:`, e.message);
  return res.status(500).json({ error: `Failed to ${what}` });
};
const tx = (req, fn) => withTenant(req.app.locals.pool, schemaOf(req), async (db) => {
  await db.query('BEGIN');
  try { const out = await fn(db); await db.query('COMMIT'); return out; } catch (e) { await db.query('ROLLBACK').catch(() => {}); throw e; }
});

router.get('/', async (req, res) => {
  try { res.json(await V.list(req.db, { status: req.query.status })); } catch (e) { fail(res, e, 'load gift vouchers'); }
});
router.post('/', async (req, res) => {
  try {
    const out = await tx(req, (db) => V.sell(req.app.locals.pool, db, req.tenant.practiceId, req.body || {}, req.user.id));
    res.status(201).json(out);
  } catch (e) { fail(res, e, 'sell the gift voucher'); }
});
// Online sales settings (admins): GET/PUT /online-settings
router.get('/online-settings', async (req, res) => {
  try {
    const out = await V.onlineSettings(req.app.locals.pool, req.tenant.practiceId);
    const { rows: [pp] } = await req.app.locals.pool.query('SELECT slug, random_slug, use_random_link, visibility FROM public.practice_profiles WHERE practice_id = $1', [req.tenant.practiceId]).catch(() => ({ rows: [] }));
    const slug = pp && pp.visibility !== 'off' ? (pp.use_random_link ? pp.random_slug : pp.slug) : null;
    res.json({ ...out, publicUrl: slug ? `/p/${slug}/gift-vouchers` : null, profileOff: !slug });
  } catch (e) { fail(res, e, 'load online voucher settings'); }
});
router.put('/online-settings', async (req, res) => {
  try {
    if (String(req.user.role) !== 'admin') return res.status(403).json({ error: 'Only administrators can change online voucher sales.' });
    res.json(await V.saveOnlineSettings(req.app.locals.pool, req.tenant.practiceId, req.body || {}));
  } catch (e) { fail(res, e, 'save online voucher settings'); }
});
router.get('/code/:code', async (req, res) => {
  try { res.json(await V.byCode(req.db, req.params.code)); } catch (e) { fail(res, e, 'look up the voucher'); }
});
router.post('/redeem', async (req, res) => {
  try {
    const b = req.body || {};
    res.json(await tx(req, (db) => V.redeem(db, { code: b.code, invoiceId: b.invoice_id || b.invoiceId, amount: b.amount }, req.user.id)));
  } catch (e) { fail(res, e, 'redeem the voucher'); }
});
router.post('/redemptions/:id/reverse', async (req, res) => {
  try { res.json(await tx(req, (db) => V.reverse(db, req.params.id, req.user.id))); } catch (e) { fail(res, e, 'reverse the redemption'); }
});
router.get('/:id', async (req, res) => {
  try { res.json(await V.detail(req.db, req.params.id)); } catch (e) { fail(res, e, 'load the voucher'); }
});
router.post('/:id/void', async (req, res) => {
  try { res.json(await tx(req, (db) => V.voidVoucher(db, req.params.id, (req.body || {}).reason))); } catch (e) { fail(res, e, 'void the voucher'); }
});

module.exports = router;
