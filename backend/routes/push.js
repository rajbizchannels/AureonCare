// Phones that receive push notifications (services/pushNotifications.js).
// Staff (JWT) and patients (portal session) both register here: resolveActor accepts either.
const express = require('express');
const { resolveActor } = require('../middleware/messagingAuth');
const push = require('../services/pushNotifications');

const router = express.Router();
router.use(resolveActor);

const practiceOf = async (req) => {
  try {
    const { rows: [u] } = await req.app.locals.pool.query('SELECT practice_id FROM public.users WHERE id = $1', [req.actor.id]);
    return (u && u.practice_id) || null;
  } catch { return null; }
};

// POST /api/push/devices { token, platform, appVersion } — this phone, for the signed-in account.
router.post('/devices', async (req, res) => {
  try {
    const { token, platform, appVersion } = req.body || {};
    const row = await push.registerDevice(req.app.locals.pool, {
      userId: req.actor.id, practiceId: await practiceOf(req), token, platform, appVersion,
    });
    res.status(201).json({ id: row.id, platform: row.platform, registeredAt: row.created_at });
  } catch (e) {
    if (e.status === 400) return res.status(400).json({ error: e.message });
    console.error('push register failed:', e.message);
    res.status(500).json({ error: 'Could not register this device for notifications.' });
  }
});

// DELETE /api/push/devices { token } — stop pushing to this phone (sign-out, or turned off).
router.delete('/devices', async (req, res) => {
  try {
    const removed = await push.unregisterDevice(req.app.locals.pool, { userId: req.actor.id, token: (req.body || {}).token });
    res.json({ removed });
  } catch (e) {
    console.error('push unregister failed:', e.message);
    res.status(500).json({ error: 'Could not turn notifications off for this device.' });
  }
});

module.exports = router;
