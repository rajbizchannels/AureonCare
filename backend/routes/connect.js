/**
 * /api/connect — AureonCare Connect, cloud side (services/connectRelay.js,
 * docs/self-hosted/CONNECT.md). Not served by installed servers.
 *
 * Installation (Bearer relay token):
 *   POST /register          licence + X25519 public key → relay token (no token needed)
 *   GET  /events            sealed deliveries waiting      POST /events/ack  { ids }
 *   PUT  /services          { services: ['whatsapp','zoom'] }
 *   POST /sessions          { kind } → one-time link to open in the practice's browser
 *   POST /zoom/refresh      { refreshToken } → new Zoom tokens (Zoom needs AureonCare's secret)
 *   POST /disconnect        switch Connect off; waiting deliveries and routes are deleted
 *
 * In the practice's browser (one-time link, 30 minutes, used once):
 *   GET  /whatsapp?s=…      Meta's Embedded Signup on AureonCare's domain
 *   POST /whatsapp          { s, code, phoneNumberId, wabaId, pin } → token sealed to the installation
 *   GET  /zoom/start?s=…    → Zoom's sign-in        GET /zoom/callback → tokens sealed to the installation
 */
const express = require('express');
const axios = require('axios');
const relay = require('../services/connectRelay');

const router = express.Router();
router.use(express.json({ limit: '64kb' }));

router.use((req, res, next) => (process.env.AC_SELF_HOSTED === '1'
  ? res.status(404).json({ error: 'Not available on an installed server.' }) : next()));

const pool = (req) => req.app.locals.pool; // raw-pool-ok: platform tables in control.*, no tenant session

const fail = (res, e, what) => {
  if (e instanceof relay.ConnectError || (e && e.status && e.status < 500)) return res.status(e.status || 400).json({ error: e.message });
  if (e && e.code === '42P01') return res.status(503).json({ error: 'AureonCare Connect is not set up yet (migration 159).' });
  console.error(`[connect] ${what}:`, e && e.message);
  return res.status(500).json({ error: `Could not ${what}.` });
};

const cloudBase = (req) => (process.env.AC_BE_URL || `${req.protocol}://${req.get('host')}`).replace(/\/+$/, '');

// ── Installation ─────────────────────────────────────────────────────────────

router.post('/register', async (req, res) => {
  try {
    const b = req.body || {};
    const out = await relay.register(pool(req), {
      licence: b.licence, publicKey: b.publicKey, practiceName: b.practiceName,
      installationId: b.installationId, services: b.services, acceptedBy: b.acceptedBy,
    });
    res.status(201).json(out);
  } catch (e) { fail(res, e, 'register this installation'); }
});

const installation = async (req, res, next) => {
  try {
    const r = await relay.authenticate(pool(req), req.get('authorization'));
    if (!r) return res.status(401).json({ error: 'This installation is not connected (switched off, replaced by another computer, or the licence was withdrawn).' });
    req.relay = r;
    next();
  } catch (e) { fail(res, e, 'check this installation'); }
};

router.get('/events', installation, async (req, res) => {
  try { res.json({ events: await relay.pull(pool(req), req.relay, req.query.limit) }); } catch (e) { fail(res, e, 'read deliveries'); }
});

router.post('/events/ack', installation, async (req, res) => {
  try { res.json({ deleted: await relay.ack(pool(req), req.relay, (req.body || {}).ids) }); } catch (e) { fail(res, e, 'clear deliveries'); }
});

router.put('/services', installation, async (req, res) => {
  try { res.json({ services: await relay.setServices(pool(req), req.relay, (req.body || {}).services) }); } catch (e) { fail(res, e, 'save the services'); }
});

router.post('/disconnect', installation, async (req, res) => {
  try { await relay.disable(pool(req), req.relay); res.json({ ok: true }); } catch (e) { fail(res, e, 'switch Connect off'); }
});

router.post('/sessions', installation, async (req, res) => {
  try {
    const kind = String((req.body || {}).kind || '');
    const token = await relay.createSession(pool(req), req.relay, kind);
    const url = kind === 'zoom'
      ? `${cloudBase(req)}/api/connect/zoom/start?s=${encodeURIComponent(token)}`
      : `${cloudBase(req)}/api/connect/whatsapp?s=${encodeURIComponent(token)}`;
    res.json({ url, expiresInMinutes: 30 });
  } catch (e) { fail(res, e, 'start the connection'); }
});

// ── Pages in the practice's browser ───────────────────────────────────────────

const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const STYLE = `body{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;background:#f8fafc;color:#0f172a;margin:0;display:flex;min-height:100vh;align-items:center;justify-content:center}
@media(prefers-color-scheme:dark){body{background:#0f172a;color:#e2e8f0}.card{background:#1e293b!important;border-color:#334155!important}input{background:#0f172a;color:#e2e8f0;border-color:#334155}}
.card{background:#fff;border:1px solid #e2e8f0;border-radius:12px;padding:32px;max-width:440px}h1{font-size:20px;margin:0 0 8px}p{color:#64748b;line-height:1.5;font-size:14px}
button{background:#2563eb;color:#fff;border:0;border-radius:8px;padding:10px 16px;font-size:14px;font-weight:600;cursor:pointer}button:disabled{opacity:.6}
input{border:1px solid #cbd5e1;border-radius:8px;padding:8px 10px;font-size:14px;width:120px}label{font-size:13px;color:#64748b;display:block;margin:12px 0 4px}.err{color:#dc2626}.ok{color:#16a34a}`;

function page(res, status, title, inner, { script = false, csp } = {}) {
  res.set('Content-Security-Policy', csp || "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'");
  res.set('Cache-Control', 'no-store');
  res.set('Referrer-Policy', 'no-referrer');
  res.status(status).type('html').send(`<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><style>${STYLE}</style></head><body><div class="card">${inner}</div>${script ? '<script src="/api/connect/whatsapp.js"></script>' : ''}</body></html>`);
}

const DONE = 'You can close this tab and go back to AureonCare. It shows the connection within a minute.';
const EXPIRED = 'This link has expired or was already used. In AureonCare, click Connect again.';

router.get('/whatsapp', async (req, res) => {
  try {
    const s = await relay.session(pool(req), String(req.query.s || ''), 'whatsapp');
    if (!s) return page(res, 410, 'Link expired', `<h1>Link expired</h1><p>${EXPIRED}</p>`);
    const es = require('../services/practiceWhatsApp').embeddedSignupConfig();
    if (!es) return page(res, 503, 'Not available', '<h1>WhatsApp sign-up is not available</h1><p>AureonCare has not finished setting up WhatsApp sign-up. Please contact AureonCare.</p>');
    page(res, 200, 'Connect WhatsApp',
      `<h1>Connect WhatsApp to ${esc(s.practice_name || 'your practice')}</h1>
<p>Meta's sign-up opens next. Choose or create your WhatsApp Business account and number. Messages to that number then reach your practice's AureonCare server through AureonCare Connect.</p>
<label for="pin">Two-step verification PIN (6 digits, only if your number already has one)</label><input id="pin" inputmode="numeric" maxlength="6" autocomplete="off">
<p><button id="go" type="button">Continue with Meta</button></p><p id="msg" role="status"></p>
<span id="cfg" hidden data-s="${esc(req.query.s)}" data-app="${esc(es.appId)}" data-config="${esc(es.configId)}" data-version="${esc(es.graphVersion)}"></span>`,
      { script: true, csp: "default-src 'none'; style-src 'unsafe-inline'; script-src 'self' https://connect.facebook.net; connect-src 'self' https://*.facebook.com https://*.facebook.net; frame-src https://*.facebook.com; img-src https://*.facebook.com https://*.fbcdn.net data:; base-uri 'none'; form-action 'none'" });
  } catch (e) { fail(res, e, 'open WhatsApp sign-up'); }
});

router.get('/whatsapp.js', (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.type('application/javascript').send(`(function(){
var c=document.getElementById('cfg'),msg=document.getElementById('msg'),go=document.getElementById('go'),session=null;
function say(t,k){msg.textContent=t;msg.className=k||'';}
window.addEventListener('message',function(ev){try{if(!/(^|\\.)facebook\\.com$/.test(new URL(ev.origin).hostname))return;var d=typeof ev.data==='string'?JSON.parse(ev.data):ev.data;if(d&&d.type==='WA_EMBEDDED_SIGNUP'&&d.event==='FINISH'&&d.data)session=d.data;}catch(e){}});
window.fbAsyncInit=function(){FB.init({appId:c.dataset.app,autoLogAppEvents:true,xfbml:false,version:c.dataset.version});};
var s=document.createElement('script');s.src='https://connect.facebook.net/en_US/sdk.js';s.async=true;s.crossOrigin='anonymous';document.body.appendChild(s);
go.addEventListener('click',function(){
 var pin=document.getElementById('pin').value.trim();
 if(pin&&!/^\\d{6}$/.test(pin)){say('The PIN is 6 digits.','err');return;}
 if(!window.FB){say('Meta\\'s sign-up is still loading. Try again in a moment.','err');return;}
 go.disabled=true;say('Waiting for Meta…');
 FB.login(function(r){
  if(!r||!r.authResponse||!r.authResponse.code){go.disabled=false;say('WhatsApp sign-up was cancelled.','err');return;}
  var code=r.authResponse.code,tries=0;
  (function wait(){ if(!session&&tries++<20){setTimeout(wait,150);return;}
   if(!session||!session.phone_number_id){go.disabled=false;say('Meta did not say which number was chosen. Please try again.','err');return;}
   say('Connecting…');
   fetch('/api/connect/whatsapp',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({s:c.dataset.s,code:code,phoneNumberId:session.phone_number_id,wabaId:session.waba_id,pin:pin||undefined})})
   .then(function(x){return x.json().then(function(j){return {ok:x.ok,j:j};});})
   .then(function(o){ if(o.ok){go.hidden=true;say('Connected. ${DONE}','ok');} else {go.disabled=false;say(o.j.error||'That did not work. Please try again.','err');} })
   .catch(function(){go.disabled=false;say('Could not reach AureonCare. Please try again.','err');});
  })();
 },{config_id:c.dataset.config,response_type:'code',override_default_response_type:true,extras:{setup:{},sessionInfoVersion:'3'}});
});
})();`);
});

router.post('/whatsapp', async (req, res) => {
  const b = req.body || {};
  try {
    const s = await relay.session(pool(req), String(b.s || ''), 'whatsapp', { consume: true });
    if (!s) return res.status(410).json({ error: EXPIRED });
    const wa = require('../services/practiceWhatsApp');
    const phoneNumberId = String(b.phoneNumberId || '').replace(/\D/g, '');
    const wabaId = String(b.wabaId || '').replace(/\D/g, '') || null;
    if (phoneNumberId.length < 6) return res.status(400).json({ error: 'Meta did not say which number was chosen. Please try again.' });
    // The cloud does only what needs AureonCare's Meta app secret; the installation saves the
    // connection, subscribes the account and creates its messages itself.
    const accessToken = await wa.exchangeEmbedded({ code: b.code, phoneNumberId, pin: b.pin });
    await relay.addRoute(pool(req), s.relay_id, 'whatsapp_number', phoneNumberId);
    await relay.enqueue(pool(req), s.relay_id, 'whatsapp.connected', { phoneNumberId, wabaId, accessToken });
    res.json({ ok: true });
  } catch (e) {
    if (e && e.name === 'WhatsAppError') return res.status(e.status || 400).json({ error: e.message });
    fail(res, e, 'connect WhatsApp');
  }
});

// ── Zoom ──────────────────────────────────────────────────────────────────────

const ZOOM_SCOPES = 'meeting:write:meeting meeting:read:meeting user:read:user user:read:zak';
const zoomClient = () => (process.env.AC_ZM_CID && process.env.AC_ZM_CSK ? { id: process.env.AC_ZM_CID, secret: process.env.AC_ZM_CSK } : null);
const zoomRedirect = (req) => `${cloudBase(req)}/api/connect/zoom/callback`;
const basic = (c) => `Basic ${Buffer.from(`${c.id}:${c.secret}`).toString('base64')}`;

router.get('/zoom/start', async (req, res) => {
  try {
    const s = await relay.session(pool(req), String(req.query.s || ''), 'zoom');
    if (!s) return page(res, 410, 'Link expired', `<h1>Link expired</h1><p>${EXPIRED}</p>`);
    const c = zoomClient();
    if (!c) return page(res, 503, 'Not available', '<h1>Zoom is not available</h1><p>AureonCare has not finished setting up Zoom. Please contact AureonCare.</p>');
    const u = new URL('https://zoom.us/oauth/authorize');
    u.searchParams.set('response_type', 'code');
    u.searchParams.set('client_id', c.id);
    u.searchParams.set('redirect_uri', zoomRedirect(req));
    u.searchParams.set('scope', ZOOM_SCOPES);
    u.searchParams.set('state', String(req.query.s));
    res.redirect(302, u.toString());
  } catch (e) { fail(res, e, 'open Zoom sign-in'); }
});

router.get('/zoom/callback', async (req, res) => {
  try {
    if (req.query.error) return page(res, 400, 'Not connected', `<h1>Zoom was not connected</h1><p>${esc(req.query.error_description || req.query.error)}</p>`);
    const s = await relay.session(pool(req), String(req.query.state || ''), 'zoom', { consume: true });
    if (!s) return page(res, 410, 'Link expired', `<h1>Link expired</h1><p>${EXPIRED}</p>`);
    const c = zoomClient();
    const tok = await axios.post('https://zoom.us/oauth/token', new URLSearchParams({
      grant_type: 'authorization_code', code: String(req.query.code || ''), redirect_uri: zoomRedirect(req),
    }).toString(), { headers: { Authorization: basic(c), 'Content-Type': 'application/x-www-form-urlencoded' }, timeout: 20000 });
    const t = tok.data || {};
    let me = {};
    try { me = (await axios.get('https://api.zoom.us/v2/users/me', { headers: { Authorization: `Bearer ${t.access_token}` }, timeout: 15000 })).data || {}; } catch (_) { /* profile is optional */ }
    await relay.enqueue(pool(req), s.relay_id, 'zoom.connected', {
      accessToken: t.access_token, refreshToken: t.refresh_token || null, expiresIn: t.expires_in || 3600,
      scope: t.scope || ZOOM_SCOPES, tokenType: t.token_type || 'Bearer',
      userId: me.id || null, email: me.email || null, accountId: me.account_id || null,
    });
    page(res, 200, 'Zoom connected', `<h1 class="ok">Zoom connected</h1><p>${DONE}</p>`);
  } catch (e) {
    console.error('[connect] zoom callback:', (e.response && e.response.data) || e.message);
    page(res, 502, 'Not connected', '<h1>Zoom was not connected</h1><p>Zoom did not accept the sign-in. In AureonCare, click Connect again.</p>');
  }
});

// Zoom tokens are refreshed with AureonCare's Zoom secret, so the installation asks here. The
// new tokens are returned and not kept.
router.post('/zoom/refresh', installation, async (req, res) => {
  try {
    if (!req.relay.services.includes('zoom')) return res.status(403).json({ error: 'Zoom is switched off under AureonCare Connect.' });
    const c = zoomClient();
    if (!c) return res.status(503).json({ error: 'Zoom is not set up at AureonCare.' });
    const rt = String((req.body || {}).refreshToken || '');
    if (rt.length < 20) return res.status(400).json({ error: 'No refresh token.' });
    const r = await axios.post('https://zoom.us/oauth/token', new URLSearchParams({ grant_type: 'refresh_token', refresh_token: rt }).toString(),
      { headers: { Authorization: basic(c), 'Content-Type': 'application/x-www-form-urlencoded' }, timeout: 20000 });
    const t = r.data || {};
    res.json({ accessToken: t.access_token, refreshToken: t.refresh_token || rt, expiresIn: t.expires_in || 3600, scope: t.scope || null, tokenType: t.token_type || 'Bearer' });
  } catch (e) {
    console.error('[connect] zoom refresh:', (e.response && e.response.data) || e.message);
    res.status(502).json({ error: 'Zoom did not refresh the sign-in. Connect Zoom again.' });
  }
});

module.exports = router;
