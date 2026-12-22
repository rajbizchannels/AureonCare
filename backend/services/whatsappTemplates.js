// WhatsApp message templates — the 24-hour rule.
//
// WhatsApp only lets a business send FREE-FORM text to someone who messaged it in the
// last 24 hours. Anything else (an appointment confirmation, a reminder, a join link) must
// use a TEMPLATE that Meta has approved in advance. Without templates those messages are
// refused (Meta error 131047, Twilio 63016) and only the email arrives.
//
// This is the catalogue of every message AureonCare sends on WhatsApp. Each one is
// registered once with the provider (npm run whatsapp:templates -- --register), approved by
// Meta, and then sent by reference with its {{n}} values filled in. A message whose
// template is not set up (or not approved yet) still goes out as free-form text, exactly
// as before — which works inside the 24-hour window.
//
// Rules Meta enforces, and this catalogue follows: category UTILITY (transactional, about
// something the person already has with the practice); the body may not start or end with
// a variable; variables carry no newlines; an example value per variable.

const CATALOGUE = {
  appointment_scheduled: {
    label: 'Appointment booked', use: 'Sent when an appointment is booked.',
    body: 'Hello {{1}}, your appointment with {{2}} is booked for {{3}} at {{4}}. Please contact the practice if you need to change it.',
    examples: ['Ana', 'Dr. Maya Patel', 'Monday, 7 December 2026', '10:30 AM'],
  },
  appointment_updated: {
    label: 'Appointment changed', use: 'Sent when the date or time changes.',
    body: 'Hello {{1}}, your appointment with {{2}} has changed. It is now on {{3}} at {{4}}. Please contact the practice if this time does not suit you.',
    examples: ['Ana', 'Dr. Maya Patel', 'Tuesday, 8 December 2026', '2:00 PM'],
  },
  appointment_cancelled: {
    label: 'Appointment cancelled', use: 'Sent when an appointment is cancelled.',
    body: 'Hello {{1}}, your appointment with {{2}} on {{3}} at {{4}} has been cancelled. Please contact the practice to book a new time.',
    examples: ['Ana', 'Dr. Maya Patel', 'Monday, 7 December 2026', '10:30 AM'],
  },
  appointment_status: {
    label: 'Appointment status', use: 'Checked in, completed, no-show and similar.',
    body: 'Hello {{1}}, your appointment with {{2}} on {{3}} is now marked as {{4}} in AureonCare.',
    examples: ['Ana', 'Dr. Maya Patel', 'Monday, 7 December 2026', 'checked in'],
  },
  appointment_reminder: {
    label: 'Appointment reminder', use: 'Sent before the appointment, at the reminder times you set.',
    body: 'Hello {{1}}, this is a reminder of your appointment with {{2}} on {{3}} at {{4}}. Please arrive a few minutes early.',
    examples: ['Ana', 'Dr. Maya Patel', 'Monday, 7 December 2026', '10:30 AM'],
  },
  // The same two messages with tap buttons (services/whatsappAppointmentActions.js). Used only
  // when the practice switched "Let patients confirm or cancel from WhatsApp" on and Meta has
  // approved them; otherwise the button-less versions above go out. Each button carries a
  // per-message token as its payload, filled in at send time. Meta Cloud API only: Twilio
  // practices keep the plain versions.
  appointment_reminder_buttons: {
    label: 'Reminder with Confirm / Reschedule / Cancel', use: 'Used when "Let patients confirm or cancel from WhatsApp" is on.',
    body: 'Hello {{1}}, this is a reminder of your appointment with {{2}} on {{3}} at {{4}}. Tap a button below to confirm, reschedule or cancel.',
    examples: ['Ana', 'Dr. Maya Patel', 'Monday, 7 December 2026', '10:30 AM'],
    buttons: [{ text: 'Confirm', action: 'c' }, { text: 'Reschedule', action: 'r' }, { text: 'Cancel', action: 'x' }],
    fallback: 'appointment_reminder',
    metaOnly: true,
  },
  appointment_scheduled_buttons: {
    label: 'Booking with Reschedule / Cancel', use: 'Used when "Let patients confirm or cancel from WhatsApp" is on.',
    body: 'Hello {{1}}, your appointment with {{2}} is booked for {{3}} at {{4}}. If you need to change it, tap a button below.',
    examples: ['Ana', 'Dr. Maya Patel', 'Monday, 7 December 2026', '10:30 AM'],
    buttons: [{ text: 'Reschedule', action: 'r' }, { text: 'Cancel', action: 'x' }],
    fallback: 'appointment_scheduled',
    metaOnly: true,
  },
  telehealth_session: {
    label: 'Video appointment link', use: 'The join link and its QR code.',
    // Header image: the QR code of the join link (/s/<code>/qr.png).
    header: 'IMAGE',
    body: 'Hello {{1}}, your video appointment with {{2}} is on {{3}} at {{4}}. Join here: {{5}} or scan the code above on your phone.',
    examples: ['Ana', 'Dr. Maya Patel', 'Monday, 7 December 2026', '10:30 AM', 'https://app.aureoncare.tech/s/Abc123Def456'],
  },
  // The next three carry no clinical detail: WhatsApp messages pass through Meta, which signs
  // no BAA, so the medicine, the test or the patient stays in AureonCare behind sign-in. Their
  // free-form fallback is this same wording (`private`), never the detailed email text.
  prescription_new: {
    label: 'New prescription', use: 'No medicine named; the patient signs in to see it.',
    body: 'Hello {{1}}, {{2}} has written a new prescription for you. Please sign in to AureonCare at {{3}} to see the details.',
    examples: ['Ana', 'Dr. Maya Patel', 'https://app.aureoncare.tech'],
    private: true,
    toVars: (v) => [v[0], v[1], signInUrl()],
  },
  lab_order_new: {
    label: 'New lab order', use: 'No test named; the patient signs in to see it.',
    body: 'Hello {{1}}, the practice has ordered a lab test for you. Please sign in to AureonCare at {{2}} to see how to prepare.',
    examples: ['Ana', 'https://app.aureoncare.tech'],
    private: true,
    toVars: (v) => [v[0], signInUrl()],
  },
  general_update: {
    label: 'Account notice', use: 'Claims, payments, tasks and other notices; no details included.',
    // Staff and admin notices (claims, payments, tasks, lab status) and anything else. The
    // caller's one-line summary is not sent: it can name a patient, a medicine or a test.
    //
    // Registered with Meta as aureoncare_account_notice: Meta filed an earlier
    // aureoncare_general_update as MARKETING, and a template's category cannot be changed by
    // re-creating it, so the UTILITY version needs a new name.
    metaName: 'account_notice',
    body: 'Hello {{1}}, there is a new notice about your account with the practice in AureonCare. Please sign in at {{2}} to read it.',
    examples: ['Sam', 'https://app.aureoncare.tech'],
    private: true,
    toVars: (v) => [v[0], signInUrl()],
  },
};

function signInUrl(e = process.env) {
  return ((e.FRONTEND_URL || '').split(',')[0].trim().replace(/\/+$/, '')) || 'https://app.aureoncare.tech';
}

const KEYS = Object.keys(CATALOGUE);
/** The template's name at the provider (after the prefix): its key, unless it was renamed. */
const nameOf = (key) => (CATALOGUE[key] && CATALOGUE[key].metaName) || key;
const varCount = (key) => (CATALOGUE[key].body.match(/\{\{\d+\}\}/g) || []).length;

/** A variable value WhatsApp will accept: one line, no runs of spaces, not empty, ≤ 1024. */
function cleanVar(v) {
  const s = String(v == null ? '' : v).replace(/[\r\n\t]+/g, ' ').replace(/ {2,}/g, ' ').trim();
  return (s || '—').slice(0, 1024);
}

/**
 * The template configuration from the environment, or null when templates are off.
 *   Meta:   AC_WA_TEMPLATES = all | key,key,…   (which templates are APPROVED)
 *           AC_WA_TEMPLATE_PREFIX (default 'aureoncare_'), AC_WA_TEMPLATE_LANG (default 'en')
 *   Twilio: AC_WA_TWILIO_CONTENT_SIDS = {"appointment_scheduled":"HX…", …}
 *           (a key with a Content SID is in use; printed by the registration script)
 */
function templateConfig(e = process.env) {
  const provider = String(e.AC_WA_PROVIDER || '').trim().toLowerCase();
  if (provider === 'twilio') {
    let sids = {};
    try { sids = JSON.parse(e.AC_WA_TWILIO_CONTENT_SIDS || '{}') || {}; } catch {
      console.warn('[whatsapp] AC_WA_TWILIO_CONTENT_SIDS is not valid JSON — templates are off');
      return null;
    }
    const ready = Object.fromEntries(Object.entries(sids).filter(([k, v]) => CATALOGUE[k] && /^HX[0-9a-f]{32}$/i.test(String(v))));
    return Object.keys(ready).length ? { provider: 'twilio', sids: ready } : null;
  }
  if (provider === 'whatsapp_business' || provider === 'meta') {
    const raw = String(e.AC_WA_TEMPLATES || '').trim();
    if (!raw) return null;
    const keys = raw.toLowerCase() === 'all' ? KEYS : raw.split(',').map((s) => s.trim()).filter((k) => CATALOGUE[k]);
    if (!keys.length) return null;
    return {
      provider: 'whatsapp_business',
      keys: new Set(keys),
      prefix: (e.AC_WA_TEMPLATE_PREFIX || 'aureoncare_').trim(),
      lang: (e.AC_WA_TEMPLATE_LANG || 'en').trim(),
    };
  }
  return null;
}

/** Is template `key` ready to send under this configuration? */
function isReady(cfg, key) {
  if (!cfg || !CATALOGUE[key]) return false;
  return cfg.provider === 'twilio' ? Boolean(cfg.sids[key]) : cfg.keys.has(key);
}

/** The Meta Cloud API `template` object for a send. */
function metaTemplatePayload(cfg, key, vars, { headerImageUrl, buttonPayloads } = {}) {
  const t = CATALOGUE[key];
  const components = [];
  if (t.header === 'IMAGE') components.push({ type: 'header', parameters: [{ type: 'image', image: { link: headerImageUrl } }] });
  components.push({ type: 'body', parameters: vars.map((v) => ({ type: 'text', text: cleanVar(v) })) });
  // Quick-reply buttons: each one's payload comes back on the webhook when it is tapped.
  if (Array.isArray(t.buttons) && Array.isArray(buttonPayloads)) {
    t.buttons.forEach((b, i) => {
      if (buttonPayloads[i]) components.push({ type: 'button', sub_type: 'quick_reply', index: String(i), parameters: [{ type: 'payload', payload: String(buttonPayloads[i]) }] });
    });
  }
  return { name: `${cfg.prefix}${nameOf(key)}`, language: { code: cfg.lang }, components };
}

/** The components Meta's create-template call takes for catalogue template `key`. */
function metaComponents(key, headerHandle) {
  const t = CATALOGUE[key];
  const c = [];
  if (t.header === 'IMAGE') c.push({ type: 'HEADER', format: 'IMAGE', example: { header_handle: [headerHandle] } });
  c.push({ type: 'BODY', text: t.body, example: { body_text: [t.examples] } });
  if (Array.isArray(t.buttons)) c.push({ type: 'BUTTONS', buttons: t.buttons.map((b) => ({ type: 'QUICK_REPLY', text: b.text })) });
  return c;
}

/** Twilio ContentVariables for a send: {"1": …, "2": …} (+ the QR code's short code). */
function twilioVariables(key, vars, { shortCode } = {}) {
  const out = {};
  vars.forEach((v, i) => { out[String(i + 1)] = cleanVar(v); });
  if (CATALOGUE[key].header === 'IMAGE') out[String(vars.length + 1)] = shortCode || '';
  return out;
}

/** The values a template is sent with: a private template keeps only what its wording needs. */
function valuesFor(key, vars = []) {
  const def = CATALOGUE[key];
  const given = def && def.toVars ? def.toVars(vars) : vars;
  return Array.from({ length: varCount(key) }, (_, i) => given[i]);
}

/** The template's wording with its values filled in, as plain text. */
function render(key, vars = []) {
  const values = valuesFor(key, vars);
  return CATALOGUE[key].body.replace(/\{\{(\d+)\}\}/g, (_, n) => cleanVar(values[Number(n) - 1]));
}

module.exports = { metaComponents, nameOf, valuesFor, render, signInUrl, CATALOGUE, KEYS, varCount, cleanVar, templateConfig, isReady, metaTemplatePayload, twilioVariables };
