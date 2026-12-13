const express = require('express');
const { authenticate, authorize } = require('../middleware/auth');
const S = require('../services/smsService');

/**
 * /api/sms — the practice's SMS account, used for appointment reminders.
 *   GET  /status     { active } (staff): whether texts can go out for this practice
 *   GET  /config     (admin) provider, values, secrets only as set / not set, the providers' fields
 *   PUT  /config     (admin) { provider: 'twilio' | 'vonage', enabled, values }
 *   POST /test       (admin) { to } send a test text
 */
const router = express.Router();
router.use(authenticate);
router.use((req, res, next) => (req.user && req.user.role === 'patient' ? res.status(403).json({ error: 'Not available' }) : next()));
router.use(require('../middleware/planEnforcement').enforceActiveBilling);
const admin = authorize('admin');

const fail = (res, e, what) => (e.statusCode
  ? res.status(e.statusCode).json({ error: e.message, ...(e.code ? { code: e.code } : {}), ...(e.problems ? { problems: e.problems } : {}) })
  : (console.error(`[sms] ${what}:`, e.message), res.status(500).json({ error: `Failed to ${what}` })));

router.get('/status', async (req, res) => {
  try { res.json({ active: !!(await S.activeConfig(req.db)) }); } catch (e) { fail(res, e, 'load SMS status'); }
});
router.get('/config', admin, async (req, res) => {
  try { res.json(await S.publicView(req.db)); } catch (e) { fail(res, e, 'load the SMS settings'); }
});
router.put('/config', admin, async (req, res) => {
  try { res.json(await S.saveConfig(req.db, req.body || {})); } catch (e) { fail(res, e, 'save the SMS settings'); }
});
router.post('/test', admin, async (req, res) => {
  try {
    const to = String((req.body && req.body.to) || '').trim();
    if (!to) return res.status(400).json({ error: 'Enter a mobile number to send the test to.' });
    return res.json(await S.testSend(req.db, to));
  } catch (e) { return fail(res, e, 'send the test text'); }
});

module.exports = router;
