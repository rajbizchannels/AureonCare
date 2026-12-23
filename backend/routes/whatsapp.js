const express = require('express');
const { authenticate, requireAdmin } = require('../middleware/auth');
const { resolveActor } = require('../middleware/messagingAuth');
const wa = require('../services/practiceWhatsApp');

/**
 * WhatsApp per practice, notify-only (services/practiceWhatsApp.js).
 *
 *   /api/whatsapp/connection   admins: connect the practice's own number (Embedded Signup or
 *                              their own token), choose the mode and the alert template, disconnect
 *   /api/whatsapp/me           any signed-in staff member or portal patient: verify their own
 *                              phone, turn alerts on/off, forget the number
 */
const practiceOf = (req) => (req.tenant && req.tenant.practiceId) || (req.user && (req.user.practiceId || req.user.practice_id)) || null;

const fail = (res, e, what) => {
  if (e instanceof wa.WhatsAppError) return res.status(e.status).json({ error: e.message, code: e.code });
  if (e && e.code === '42P01') return res.status(503).json({ error: 'WhatsApp is not set up on this server yet (database migration 115).' });
  console.error(`[whatsapp] ${what}:`, e && e.message);
  return res.status(500).json({ error: `Failed to ${what}` });
};

// ── admins: the practice's connection ───────────────────────────────────────────────────────────

// US practices: no WhatsApp (Meta signs no BAA). Reads say so; changes are refused.
const notForUS = async (req, res, next) => {
  if (await require('../services/whatsappPolicy').whatsappAllowedForPractice(req.app.locals.pool, practiceOf(req))) return next();
  if (req.method === 'GET') return res.json({ available: false, usPractice: true, reason: 'WhatsApp is not available for practices in the United States.' });
  return res.status(403).json({ error: 'WhatsApp is not available for practices in the United States.', code: 'whatsapp_us' });
};
const admin = express.Router();
admin.use(authenticate);
admin.use(requireAdmin);
admin.use(notForUS);

admin.get('/', async (req, res) => {
  try {
    // The connection row is in the shared public.practice_whatsapp table; the counts below go through req.db.
    let conn = await wa.loadConnection(req.app.locals.pool, practiceOf(req));
    // Where WhatsApp's review of the messages AureonCare created for the practice stands.
    let templates = conn ? await wa.templateStatus(conn, { pool: req.app.locals.pool, practiceId: practiceOf(req) }).catch(() => null) : null;
    // The alert was approved as Marketing (WhatsApp never changes that): move to the Utility replacement now.
    if (conn && templates && templates.alert && templates.alert.status === 'approved' && templates.alert.category && templates.alert.category !== 'utility'
        && conn.template_name === wa.PRACTICE_TEMPLATES.alert.name) {
      await wa.setupTemplates(req.app.locals.pool, practiceOf(req)).catch((e) => console.error('[whatsapp] alert switch failed:', e.message));
      conn = await wa.loadConnection(req.app.locals.pool, practiceOf(req));
      templates = await wa.templateStatus(conn, { pool: req.app.locals.pool, practiceId: practiceOf(req) }).catch(() => null);
    }
    const view = wa.publicView(conn);
    let stats = null;
    if (view.connected && req.db) {
      const { rows } = await req.db.query(
        `SELECT
           (SELECT count(*)::int FROM whatsapp_contacts WHERE verified_at IS NOT NULL AND opted_out_at IS NULL) AS verified_contacts,
           (SELECT count(*)::int FROM whatsapp_contacts WHERE opted_out_at IS NOT NULL) AS opted_out,
           (SELECT count(*)::int FROM whatsapp_events WHERE kind = 'message_alert' AND status IN ('sent','delivered','read') AND created_at > now() - interval '30 days') AS alerts_30d,
           (SELECT count(*)::int FROM whatsapp_events WHERE direction = 'out' AND status IN ('failed','skipped') AND created_at > now() - interval '30 days') AS problems_30d`);
      stats = rows[0];
    }
    res.json({ ...view, stats, templates, usingOwnAlertTemplate: !!(conn && conn.template_name && !wa.ALERT_NAMES.includes(conn.template_name)), embeddedSignup: wa.embeddedSignupConfig(), webhookReady: view.ownApp || wa.webhookConfigured(),
      webhookUrl: `${(process.env.FRONTEND_URL || process.env.AC_BE_URL || '').split(',')[0].trim().replace(/\/+$/, '').replace(/\/api$/, '')}/api/whatsapp-webhook` });
  } catch (e) { fail(res, e, 'load the WhatsApp connection'); }
});

admin.post('/', async (req, res) => {
  try {
    const { phoneNumberId, wabaId, accessToken, appSecret } = req.body || {};
    await wa.connect(req.app.locals.pool, practiceOf(req), { phoneNumberId, wabaId, accessToken, appSecret, via: 'manual', userId: req.user && req.user.id });
    await wa.setupTemplates(req.app.locals.pool, practiceOf(req)).catch((e) => console.error('[whatsapp] template setup failed:', e.message));
    res.json(wa.publicView(await wa.loadConnection(req.app.locals.pool, practiceOf(req))));
  } catch (e) { fail(res, e, 'connect WhatsApp'); }
});

admin.post('/embedded', async (req, res) => {
  try {
    const { code, phoneNumberId, wabaId, pin } = req.body || {};
    res.json(await wa.connectEmbedded(req.app.locals.pool, practiceOf(req), { code, phoneNumberId, wabaId, pin, userId: req.user && req.user.id }));
  } catch (e) { fail(res, e, 'connect WhatsApp'); }
});

// "Set up again": re-create AureonCare's messages in the practice's WhatsApp account.
admin.post('/templates', async (req, res) => {
  try {
    const out = await wa.setupTemplates(req.app.locals.pool, practiceOf(req));
    const conn = await wa.loadConnection(req.app.locals.pool, practiceOf(req));
    res.json({ ...out, templates: conn ? await wa.templateStatus(conn, { pool: req.app.locals.pool, practiceId: practiceOf(req) }).catch(() => null) : null });
  } catch (e) { fail(res, e, 'set up the WhatsApp messages'); }
});

// Which of AureonCare's messages the practice sends from its own number. Newly chosen ones are
// created in its WhatsApp account; one switched off stays there unused (WhatsApp keeps a deleted
// name blocked for weeks, so switching it back on later would fail).
admin.put('/templates', async (req, res) => {
  try {
    const pool = req.app.locals.pool; // raw-pool-ok: public WhatsApp connection; audit via req.db
    const keys = await wa.setSelection(pool, practiceOf(req), (req.body || {}).keys);
    const out = await wa.setupTemplates(pool, practiceOf(req));
    const conn = await wa.loadConnection(pool, practiceOf(req));
    res.json({ ...out, keys, templates: conn ? await wa.templateStatus(conn, { pool, practiceId: practiceOf(req) }).catch(() => null) : null });
  } catch (e) { fail(res, e, 'save the WhatsApp messages'); }
});

// "Let patients confirm or cancel from WhatsApp" (services/whatsappAppointmentActions.js).
// Off by default. templatesApproved: how many of the two button templates are approved (0–2).
admin.get('/appointment-buttons', async (req, res) => {
  try { res.json(await require('../services/whatsappAppointmentActions').getSetting(req.app.locals.pool, practiceOf(req))); }
  catch (e) { fail(res, e, 'load the appointment buttons setting'); }
});
admin.put('/appointment-buttons', async (req, res) => {
  try {
    if (typeof (req.body && req.body.enabled) !== 'boolean') return res.status(400).json({ error: 'enabled must be true or false' });
    const out = await require('../services/whatsappAppointmentActions').setSetting(req.app.locals.pool, practiceOf(req), req.body.enabled);
    if (req.db) {
      await req.db.query(
        `INSERT INTO audit_logs (user_id, user_role, action_type, resource_type, resource_name, action_description, module, new_values, status)
         VALUES ($1, $2, 'update', 'settings', 'WhatsApp appointment buttons', $3, 'Settings', $4::jsonb, 'success')`,
        [req.user && req.user.id, req.user && req.user.role, `${req.body.enabled ? 'Turned on' : 'Turned off'} WhatsApp appointment buttons`,
         JSON.stringify({ enabled: req.body.enabled })]).catch(() => {});
    }
    res.json(out);
  } catch (e) { fail(res, e, 'save the appointment buttons setting'); }
});

admin.patch('/', async (req, res) => {
  try {
    const { mode, templateName, templateLanguage } = req.body || {};
    res.json(await wa.updateSettings(req.app.locals.pool, practiceOf(req), { mode, templateName, templateLanguage }));
  } catch (e) { fail(res, e, 'save WhatsApp settings'); }
});

// Send a test template to a number the admin types in (checking the connection; Meta App Review video).
admin.post('/test', async (req, res) => {
  try {
    const { to, templateName, language } = req.body || {};
    res.json(await wa.sendTestMessage(req.app.locals.pool, practiceOf(req), { to, templateName, language }));
  } catch (e) { fail(res, e, 'send the test message'); }
});

admin.delete('/', async (req, res) => {
  try { res.json(await wa.disconnect(req.app.locals.pool, practiceOf(req))); } catch (e) { fail(res, e, 'disconnect WhatsApp'); }
});

// ── everyone: their own phone ───────────────────────────────────────────────────────────────────
const me = express.Router();
me.use(resolveActor);
me.use(notForUS);

const actorContext = async (req) => {
  if (!req.db || !req.tenant) throw new wa.WhatsAppError('Your practice could not be found for this session.', 409, 'no_practice');
  let practiceId = req.tenant.practiceId;
  if (!practiceId && req.tenant.tenantId) {
    const { rows: [t] } = await req.app.locals.pool.query('SELECT practice_id FROM control.tenants WHERE id = $1', [req.tenant.tenantId]);
    practiceId = t && t.practice_id;
  }
  if (!practiceId) throw new wa.WhatsAppError('Your practice could not be found for this session.', 409, 'no_practice');
  return { pool: req.app.locals.pool, db: req.db, practiceId, person: { kind: req.actor.kind, id: req.actor.id } };
};

me.get('/', async (req, res) => {
  try { const c = await actorContext(req); res.json(await wa.contactStatus(c.pool, c.db, c.practiceId, c.person)); } catch (e) { fail(res, e, 'load your WhatsApp alerts'); }
});
me.post('/verify', async (req, res) => {
  try { const c = await actorContext(req); res.json(await wa.startVerification(c.pool, c.db, c.practiceId, c.person, { acknowledgedNotice: (req.body || {}).acknowledgedNotice })); } catch (e) { fail(res, e, 'start WhatsApp verification'); }
});
me.patch('/', async (req, res) => {
  try {
    const c = await actorContext(req);
    if (typeof (req.body || {}).notifyMessages !== 'boolean') return res.status(400).json({ error: 'notifyMessages must be true or false' });
    await wa.setNotify(c.db, c.person, req.body.notifyMessages);
    res.json(await wa.contactStatus(c.pool, c.db, c.practiceId, c.person));
  } catch (e) { fail(res, e, 'save your WhatsApp alerts'); }
});
me.delete('/', async (req, res) => {
  try { const c = await actorContext(req); await wa.forget(c.db, c.person); res.json(await wa.contactStatus(c.pool, c.db, c.practiceId, c.person)); } catch (e) { fail(res, e, 'remove your WhatsApp number'); }
});

module.exports = { admin, me };
