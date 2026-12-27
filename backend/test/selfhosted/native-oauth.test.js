// Google and Microsoft connections on an installed server (services/nativeOAuth.js and the
// installed-server branch of routes/integrationOAuth.js): sign-in through AureonCare's desktop
// apps, returning to http://127.0.0.1:<port>/oauth/return, with PKCE and, for Microsoft, no
// client secret.
//
// The router runs in-process with a stand-in database and session; the providers' token
// endpoints are replaced by a recorder, so nothing leaves this machine.
const path = require('path');
const crypto = require('crypto');
const http = require('http');

const BACKEND = path.join(__dirname, '..', '..');
Object.assign(process.env, {
  AC_SELF_HOSTED: '1', AC_NATIVE_OAUTH: '1', AC_OAUTH_LOOPBACK_PORT: '47314',
  AC_TK_S: crypto.randomBytes(32).toString('hex'),
  AC_MS_CID: 'ms-desktop-client', REACT_APP_MS_CID: 'ms-desktop-client',
  AC_GM_CID: 'google-desktop-client', AC_GG_CID: 'google-desktop-client', REACT_APP_GG_CID: 'google-desktop-client',
  AC_GM_CSK: 'GOCSPX-desktop', AC_GD_CSK: 'GOCSPX-desktop',
  AC_MSG_KEY: process.env.AC_MSG_KEY || crypto.randomBytes(32).toString('base64'),
});
delete process.env.AC_MS_CSK; delete process.env.AC_OD_CSK; delete process.env.AC_BE_URL;

// A signed-in administrator, without a database.
const authPath = require.resolve(path.join(BACKEND, 'middleware/auth'));
require.cache[authPath] = {
  id: authPath, filename: authPath, loaded: true,
  exports: {
    authenticate: (req, _res, next) => { req.user = { id: 'user-1', role: 'admin' }; next(); },
    authorize: () => (req, res, next) => (req.user && req.user.role === 'admin' ? next() : res.sendStatus(403)),
  },
};

// The providers' token endpoints and profile calls.
const axios = require(require.resolve('axios', { paths: [path.join(BACKEND, 'routes')] }));
const tokenCalls = [];
axios.post = async (url, body) => {
  tokenCalls.push({ url, fields: Object.fromEntries(new URLSearchParams(body)) });
  return { data: { access_token: `at-${tokenCalls.length}`, refresh_token: 'rt', expires_in: 3600, scope: 'x', token_type: 'Bearer' } };
};
axios.get = async () => ({ data: { id: 'me', mail: 'clinic@example.org', email: 'clinic@example.org' } });

// A stand-in database: records writes to the provider tables.
const writes = [];
const pool = { query: async (sql, params) => { if (/INSERT|UPDATE/i.test(sql)) writes.push({ sql, params }); return { rows: [], rowCount: 0 }; } };

const express = require(require.resolve('express', { paths: [path.join(BACKEND, 'routes')] }));
const app = express();
app.locals.pool = pool;
app.use((req, _res, next) => { req.db = pool; next(); });
app.use('/api/integrations/oauth', require(path.join(BACKEND, 'routes/integrationOAuth')));

const results = [];
const check = (n, c) => results.push([n, !!c]);

function get(base, p) {
  return new Promise((resolve, reject) => {
    http.get(base + p, (res) => { let b = ''; res.on('data', (d) => { b += d; }); res.on('end', () => resolve({ status: res.statusCode, body: b })); }).on('error', reject);
  });
}

(async () => {
  const server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const native = require(path.join(BACKEND, 'services/nativeOAuth'));

  check('Google and Microsoft are offered', native.available().google && native.available().microsoft);

  // Microsoft (OneDrive): public client, PKCE, loopback return.
  let r = await get(base, '/api/integrations/oauth/onedrive/initiate');
  const init = JSON.parse(r.body);
  const auth = new URL(init.authUrl);
  check('initiate answers', r.status === 200);
  check('returns to this computer', auth.searchParams.get('redirect_uri') === 'http://127.0.0.1:47314/oauth/return');
  check('uses the desktop client id', auth.searchParams.get('client_id') === 'ms-desktop-client');
  check('asks with PKCE S256', auth.searchParams.get('code_challenge_method') === 'S256' && (auth.searchParams.get('code_challenge') || '').length >= 43);

  r = await get(base, `/api/integrations/oauth/return?code=abc&state=${encodeURIComponent(init.state)}`);
  const ms = tokenCalls[0] || { fields: {} };
  check('return completes', r.status === 200 && /Connected/.test(r.body));
  check('no secret sent for Microsoft', !('client_secret' in ms.fields));
  check('verifier sent and matches the challenge', ms.fields.code_verifier
    && crypto.createHash('sha256').update(ms.fields.code_verifier).digest('base64url') === auth.searchParams.get('code_challenge'));
  check('same redirect in the exchange', ms.fields.redirect_uri === 'http://127.0.0.1:47314/oauth/return');
  check('tokens saved', writes.some((w) => /backup_provider_settings/.test(w.sql) && w.params[0] === 'onedrive'));
  check('says to close the tab', /close this tab/.test(r.body));

  // The same return again is refused (the verifier is used once).
  r = await get(base, `/api/integrations/oauth/return?code=abc&state=${encodeURIComponent(init.state)}`);
  check('a second use is refused', /expired or was already used/.test(r.body) && tokenCalls.length === 1);

  // Google (Meet): desktop client with its (non-confidential) secret.
  r = await get(base, '/api/integrations/oauth/google_meet/initiate');
  const g = JSON.parse(r.body);
  const gAuth = new URL(g.authUrl);
  check('Google returns to this computer', gAuth.searchParams.get('redirect_uri') === 'http://127.0.0.1:47314/oauth/return');
  await get(base, `/api/integrations/oauth/return?code=g&state=${encodeURIComponent(g.state)}`);
  const gc = tokenCalls[1] || { fields: {} };
  check('Google exchange sends its desktop secret and verifier', gc.fields.client_secret === 'GOCSPX-desktop' && Boolean(gc.fields.code_verifier));

  // A forged state, and providers an installed server cannot use.
  r = await get(base, '/api/integrations/oauth/return?code=x&state=forged');
  check('forged state refused', /expired or does not belong/.test(r.body));
  r = await get(base, '/api/integrations/oauth/webex/initiate');
  check('Webex is refused plainly', r.status === 400 && /not available on an installed/.test(r.body));
  r = await get(base, '/api/integrations/oauth/onedrive/callback?code=x&state=y');
  check('the old callback still needs a valid state', /Invalid or expired state/.test(r.body));

  // Refresh: Microsoft without a secret.
  check('refresh fields drop the secret for Microsoft', !('client_secret' in native.tokenFields('onedrive', { client_secret: 'x', grant_type: 'refresh_token' })));
  check('refresh fields keep Google\'s', native.tokenFields('google_drive', { client_secret: 'x' }).client_secret === 'x');

  server.close();
  let failed = 0;
  for (const [n, ok] of results) { console.log(`${ok ? 'ok  ' : 'FAIL'} ${n}`); if (!ok) failed += 1; }
  console.log(failed ? `\n${failed} of ${results.length} checks FAILED` : `\nAll ${results.length} checks passed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
