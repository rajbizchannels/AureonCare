const express = require('express');
const wa = require('../services/practiceWhatsApp');

/**
 * /api/whatsapp-webhook — Meta's WhatsApp Cloud API webhook (one URL for every practice's number;
 * each change names its phone_number_id, which routes it to the practice).
 *
 *   GET   Meta's subscription check: hub.verify_token must equal AC_WA_WEBHOOK_VERIFY_TOKEN, or the
 *         verify token of a practice connected with its own Meta app (shown in its settings).
 *   POST  Deliveries, signed (X-Hub-Signature-256) with AureonCare's Meta app secret (AC_META_APP_SECRET)
 *         — or with a practice's own app secret, which then only speaks for that practice's number.
 *         Mounted with express.raw() before the JSON parser, for the signature check.
 */
const router = express.Router();

router.get('/', async (req, res) => {
  if (req.query['hub.mode'] === 'subscribe' && await wa.verifyTokenMatches(req.app.locals.pool, req.query['hub.verify_token'])) {
    return res.status(200).type('text/plain').send(String(req.query['hub.challenge'] || ''));
  }
  return res.sendStatus(403);
});

router.post('/', async (req, res) => {
  const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.from(String(req.body || ''));
  if (!/^sha256=[0-9a-f]{64}$/i.test(String(req.headers['x-hub-signature-256'] || ''))) return res.sendStatus(401);
  let payload;
  try { payload = JSON.parse(raw.toString('utf8')); } catch { return res.sendStatus(400); }
  try {
    // AureonCare's app secret, or the own-app secret of the practice whose number the delivery names.
    const allowed = await wa.authorisedNumbers(req.app.locals.pool, raw, req.headers['x-hub-signature-256'], payload);
    if (!allowed) return res.sendStatus(401);
    const out = await wa.handleWebhook(req.app.locals.pool, payload, allowed);
    res.json({ received: true, ...out });
  } catch (e) {
    console.error('[whatsapp-webhook] failed:', e.message);
    res.sendStatus(500); // Meta retries
  }
});

module.exports = router;
