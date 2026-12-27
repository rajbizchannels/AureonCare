/**
 * Google and Microsoft connections on an installed (self-hosted) server.
 *
 * In the cloud, a Connect button signs in through AureonCare's web apps and comes back to
 * app.aureoncare.tech. An installed server has neither a registered web address nor those
 * apps' secrets, so it uses AureonCare's *desktop* sign-in apps instead, the way installed
 * mail and calendar programs do (RFC 8252, OAuth for native apps):
 *
 *   - the sign-in comes back to http://127.0.0.1:<port>/oauth/return on the computer the
 *     person clicked Connect on, where the AureonCare desktop app passes it to the server
 *     (desktop/lib/oauthReturn.js); Google accepts any loopback port for desktop clients,
 *     Microsoft ignores the port for loopback addresses;
 *   - every sign-in uses PKCE (S256), so a code caught on the way is useless without the
 *     verifier, which never leaves this server;
 *   - the Microsoft app is a public client: it has no secret, and token requests must not
 *     send one. The Google desktop client's "secret" is documented by Google as not
 *     confidential and is sent as Google expects.
 *
 * Tokens go from Google/Microsoft straight to this server. Nothing passes through AureonCare.
 *
 * The desktop app sets AC_NATIVE_OAUTH=1, AC_OAUTH_LOOPBACK_PORT and the client ids
 * (desktop/lib/server.js) when the installer carries AureonCare's desktop sign-in apps.
 */
const crypto = require('crypto');

const FAMILY = {
  google_meet: 'google',
  google_drive: 'google',
  microsoft_teams: 'microsoft',
  onedrive: 'microsoft',
};

const active = () => process.env.AC_SELF_HOSTED === '1' && process.env.AC_NATIVE_OAUTH === '1';

const familyConfigured = (family) => (family === 'google'
  ? Boolean(process.env.AC_GM_CID || process.env.AC_GG_CID)
  : family === 'microsoft' ? Boolean(process.env.AC_MS_CID || process.env.REACT_APP_MS_CID) : false);

/** Whether this provider signs in through the desktop apps here. */
const supports = (providerType) => active() && Boolean(FAMILY[providerType]) && familyConfigured(FAMILY[providerType]);

/** Microsoft's desktop app is a public client: token requests carry no secret. */
const publicClient = (providerType) => supports(providerType) && FAMILY[providerType] === 'microsoft';

const loopbackPort = () => Number(process.env.AC_OAUTH_LOOPBACK_PORT) || 47314;
const redirectUri = () => `http://127.0.0.1:${loopbackPort()}/oauth/return`;

/** Which families an installed server can connect, for the web app. */
const available = () => ({
  google: active() && familyConfigured('google'),
  microsoft: active() && familyConfigured('microsoft'),
});

// PKCE verifiers, kept in memory: an installed server is one long-lived process, and a
// verifier must never travel with the sign-in (that would defeat PKCE).
const TTL_MS = 10 * 60 * 1000;
const pending = new Map();
const b64url = (buf) => buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

function startPkce() {
  const now = Date.now();
  for (const [k, v] of pending) if (v.exp < now) pending.delete(k);
  const nonce = b64url(crypto.randomBytes(16));
  const verifier = b64url(crypto.randomBytes(32));
  pending.set(nonce, { verifier, exp: now + TTL_MS });
  return { nonce, challenge: b64url(crypto.createHash('sha256').update(verifier).digest()) };
}

/** The verifier for a sign-in, once: a second use of the same return is refused. */
function takeVerifier(nonce) {
  const v = nonce && pending.get(nonce);
  if (!v) return null;
  pending.delete(nonce);
  return v.exp >= Date.now() ? v.verifier : null;
}

/**
 * Form fields for a token request: drops the secret for a public client and adds the
 * PKCE verifier when there is one.
 */
function tokenFields(providerType, fields, verifier) {
  const out = { ...fields };
  if (publicClient(providerType) || !out.client_secret) delete out.client_secret;
  if (verifier) out.code_verifier = verifier;
  return out;
}

module.exports = {
  FAMILY, active, supports, publicClient, redirectUri, loopbackPort, available,
  startPkce, takeVerifier, tokenFields,
};
