/**
 * Catches Google and Microsoft sign-ins coming back to this computer and hands them to the
 * practice's AureonCare server.
 *
 * On an installed server, Connect (Google Meet, Google Drive, Microsoft Teams, OneDrive) signs in
 * through AureonCare's desktop sign-in apps in the person's own browser, which then returns to
 * http://127.0.0.1:47314/oauth/return on the computer they clicked Connect on (RFC 8252). This
 * listens there, on this computer only, and passes the return to the server:
 *   - on the main computer, to AureonCare running here (http://127.0.0.1:<app port>);
 *   - on another computer, to the main computer over the network, checking its certificate
 *     against the one this computer trusted when it was set up (as the app window does).
 *
 * It forwards only /oauth/return. The server checks the signed state and the PKCE verifier it
 * kept (backend/services/nativeOAuth.js), so a return that did not start there is refused.
 */
const http = require('http');
const https = require('https');
const { fingerprintOf, sameFingerprint } = require('./network');

const PORT = 47314;
const MAX_QUERY = 8192;

function page(res, status, title, text) {
  res.writeHead(status, {
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'",
    'Cache-Control': 'no-store',
  });
  res.end(`<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>${title}</title>
<style>body{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;display:flex;align-items:center;justify-content:center;height:100vh;margin:0;background:#f8fafc;color:#0f172a}
@media(prefers-color-scheme:dark){body{background:#0f172a;color:#e2e8f0}}div{max-width:360px;text-align:center}h1{font-size:20px}p{color:#64748b;line-height:1.5}</style>
</head><body><div><h1>${title}</h1><p>${text}</p></div></body></html>`);
}

/** GET a path on the server, pinning its certificate when it is another computer. */
function forward(target, pathAndQuery) {
  return new Promise((resolve, reject) => {
    const u = new URL(pathAndQuery, target.url);
    const secure = u.protocol === 'https:';
    const opts = { method: 'GET', host: u.hostname, port: u.port, path: u.pathname + u.search, timeout: 30000, agent: false };
    if (secure) opts.rejectUnauthorized = false; // checked against the pinned fingerprint below
    const req = (secure ? https : http).request(opts, (res) => {
      if (secure) {
        const cert = res.socket.getPeerX509Certificate && res.socket.getPeerX509Certificate();
        if (!cert || !sameFingerprint(fingerprintOf(cert), target.fingerprint)) {
          res.destroy();
          return reject(new Error('The practice server did not present the certificate this computer trusts.'));
        }
      }
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (d) => { if (body.length < 200000) body += d; });
      res.on('end', () => resolve({ status: res.statusCode, type: res.headers['content-type'] || 'text/html; charset=utf-8', body }));
    });
    req.on('timeout', () => req.destroy(new Error('The practice server did not answer.')));
    req.on('error', reject);
    req.end();
  });
}

/**
 * Start listening. `target()` returns { url, fingerprint? } for the server, or null when this
 * computer is not set up yet. → { close, port } or null when the port is taken.
 */
function start(target, { log = () => {} } = {}) {
  const server = http.createServer(async (req, res) => {
    let u;
    try { u = new URL(req.url, `http://127.0.0.1:${PORT}`); } catch (_) { res.writeHead(400); return res.end(); }
    if (req.method !== 'GET' || u.pathname !== '/oauth/return') { res.writeHead(404); return res.end(); }
    if (u.search.length > MAX_QUERY) { res.writeHead(414); return res.end(); }
    const t = target();
    if (!t) return page(res, 503, 'AureonCare is not set up', 'Finish setting up AureonCare on this computer, then click Connect again.');
    try {
      const r = await forward(t, `/api/integrations/oauth/return${u.search}`);
      res.writeHead(r.status, { 'Content-Type': r.type, 'Cache-Control': 'no-store' });
      res.end(r.body);
    } catch (e) {
      log(`oauth return: ${e.message}`);
      page(res, 502, 'Could not reach your practice server', `${e.message} Check that AureonCare is running on the main computer, then click Connect again.`);
    }
  });
  return new Promise((resolve) => {
    server.once('error', (e) => { log(`oauth return listener: ${e.message}`); resolve(null); });
    server.listen(PORT, '127.0.0.1', () => resolve({ port: PORT, close: () => new Promise((r) => server.close(() => r())) }));
  });
}

module.exports = { start, forward, PORT };
