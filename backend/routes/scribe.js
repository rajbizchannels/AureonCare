const express = require('express');
const { authenticate, authorize } = require('../middleware/auth');
const STT = require('../services/speechToText');

/**
 * /api/scribe — visit recording for the AI scribe (services/speechToText.js).
 *   GET  /status                    { configured, provider, label, diarization } (clinical staff)
 *   GET  /config | PUT /config      (admin) the practice's speech-to-text account; keys only as set / not set
 *   POST /consents                  { patientId, method: verbal|written|portal, givenBy?, appointmentId? } → consent
 *   POST /consents/:id/withdraw     the patient changed their mind: no further segments are accepted
 *   POST /transcribe?patientId=&consentId=&segment=&language=   body: the audio segment (audio/webm, audio/mp4 …)
 *        → { text, utterances, seconds, diarization }   audio is not stored
 */
const router = express.Router();
router.use(authenticate);
router.use(require('../middleware/planEnforcement').enforceActiveBilling);
const clinical = authorize('admin', 'doctor', 'provider', 'nurse', 'therapist', 'psychologist', 'counsellor', 'staff');
const admin = authorize('admin');

const fail = (res, e, what) => (e.statusCode
  ? res.status(e.statusCode).json({ error: e.message, ...(e.problems ? { problems: e.problems } : {}) })
  : e.code === '42P01' ? res.status(503).json({ error: 'Visit recording needs migration 146.' })
    : (console.error(`[scribe] ${what}:`, e.message), res.status(500).json({ error: `Failed to ${what}` })));

router.get('/status', clinical, async (req, res) => {
  try { res.json(await STT.status(req.db)); } catch (e) { fail(res, e, 'load the recording status'); }
});
router.get('/config', admin, async (req, res) => {
  try { res.json(await STT.publicView(req.db)); } catch (e) { fail(res, e, 'load the speech-to-text settings'); }
});
router.put('/config', admin, async (req, res) => {
  try { res.json(await STT.saveConfig(req.db, req.body || {})); } catch (e) { fail(res, e, 'save the speech-to-text settings'); }
});
router.post('/consents', clinical, async (req, res) => {
  try { res.status(201).json(await STT.recordConsent(req, req.body || {})); } catch (e) { fail(res, e, 'record the consent'); }
});
router.post('/consents/:id/withdraw', clinical, async (req, res) => {
  try { res.json(await STT.withdrawConsent(req, req.params.id)); } catch (e) { fail(res, e, 'withdraw the consent'); }
});

router.post('/transcribe', clinical, express.raw({ type: (r) => STT.AUDIO_TYPES.test(String(r.headers['content-type'] || '')), limit: STT.MAX_BYTES + 1024 }),
  async (req, res) => {
    const patientId = String(req.query.patientId || '');
    const consentId = String(req.query.consentId || '');
    const segment = Math.max(0, Math.min(999, parseInt(req.query.segment, 10) || 0));
    try {
      const consent = await STT.validConsent(req.db, consentId, patientId);
      if (!consent) return res.status(403).json({ error: "Record the patient's consent before recording (consent lasts for one sitting and stops if withdrawn)." });
      if (!Buffer.isBuffer(req.body)) return res.status(415).json({ error: 'Send the audio as audio/webm, audio/mp4, audio/ogg, audio/mpeg or audio/wav.' });
      let out;
      try {
        out = await STT.transcribe(req.db, { audio: req.body, mimeType: req.headers['content-type'], language: req.query.language });
      } catch (e) {
        // Log only what reached the provider (or broke on the way); not set-up or upload refusals.
        if (!e.statusCode || e.statusCode >= 500) await STT.logUse(req.db, { consentId, patientId, userId: req.user && req.user.id, provider: 'unknown', segment, bytes: req.body.length, status: 'failed', error: e.message });
        throw e;
      }
      await STT.logUse(req.db, { consentId, patientId, userId: req.user && req.user.id, provider: out.provider, segment, bytes: req.body.length, seconds: out.seconds, status: 'ok' });
      res.json({ segment, text: out.text, utterances: out.utterances, seconds: out.seconds, diarization: out.diarization });
    } catch (e) { fail(res, e, 'transcribe the recording'); }
  });

// Body too large / wrong type from express.raw
router.use((err, req, res, next) => {
  if (err && err.type === 'entity.too.large') return res.status(413).json({ error: 'This recording segment is too large (over 4 MB).' });
  return next(err);
});

module.exports = router;
