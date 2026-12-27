// OAuth tokens and client secrets are sealed at rest (utils/secretBox) and opened only on the server.
const { seal, open, sealSettings, openRow } = require('../utils/secretBox');
const express = require('express');
const jwt = require('jsonwebtoken');
const { authenticate, authorize } = require('../middleware/auth');

// SEC-36: connecting, re-keying, refreshing and disconnecting the practice's OAuth integrations (Zoom,
// Google Drive, OneDrive...) was open to any signed-in user, and the credentials read returned
// the stored client secret. These are admin-only; the secret is masked. The callback stays
// unauthenticated by design — it authorises on its signed state (see the router.use above).
const adminOnly = authorize('admin');
const { makeTenantDb } = require('../db/requestTenantDb');
const { microsoftClientId, googleClientId } = require('../utils/oauthClientIds');
const router = express.Router();
const crypto = require('crypto');
const axios = require('axios');
const { sendDbError } = require('../utils/dbErrors');

const JWT_SECRET = process.env.AC_TK_S;
const native = require('../services/nativeOAuth');

/**
 * `authenticate` is applied per-route rather than to the whole router, because
 * the OAuth callback must stay open: the provider sends the browser there as a
 * top-level navigation with no Authorization header, so a blanket gate answers
 * Google/Zoom/Teams with {"error":"Authentication required"} and the connection
 * can never complete. The callback authorises on its signed `state` instead.
 */
router.use((req, res, next) => {
  // The provider's return carries no session; the signed state authorises it.
  if (/\/callback$/.test(req.path) || req.path === '/return') return next();
  return authenticate(req, res, next);
});

/**
 * OAuth state: a signed, short-lived token rather than a server-side entry.
 *
 * It has to survive the round trip to the provider, and on serverless the
 * callback may land on a different instance than the one that started the
 * flow — an in-memory map loses the state and every connection fails with
 * "Invalid or expired state". Signing it keeps the CSRF guarantee without
 * shared storage.
 */
// SEC-05: the state also carries the TENANT the flow started in. The provider redirects
// back to an unauthenticated callback with no session, so without this the callback
// cannot know which tenant schema to write the tokens into. The value is inside the
// signed token, so a caller cannot tamper with it to target another tenant.
// `n` names the PKCE verifier kept on an installed server (services/nativeOAuth.js).
const signOAuthState = (providerType, userId, tenantId, nonce) =>
  jwt.sign(
    { providerType, uid: String(userId), tid: tenantId ? String(tenantId) : null, ...(nonce ? { n: nonce } : {}) },
    JWT_SECRET,
    { expiresIn: '10m', algorithm: 'HS256' }
  );

const verifyOAuthState = (state, providerType) => {
  try {
    const claims = jwt.verify(state, JWT_SECRET, { algorithms: ['HS256'] }); // SEC-11
    return claims.providerType === providerType ? claims : null;
  } catch (err) {
    return null;
  }
};

/**
 * Integration OAuth Flow Management
 * Handles OAuth flows for Zoom, Google Meet, Webex, and cloud storage providers.
 *
 * Zoom credentials resolution order:
 *   1. Database (client_id / client_secret columns)
 *   2. Environment variables: AC_ZM_CID / AC_ZM_CSK
 *
 * All tokens are stored in dedicated columns (access_token, refresh_token,
 * token_expires_at, etc.) instead of the JSONB settings blob.
 */

// Store OAuth states temporarily (in production, use Redis or database)

/**
 * Build the frontend URL for post-OAuth redirects.
 * Uses AC_FE_URL env var so the browser ends up on the React app, not the backend.
 */
function getFrontendUrl() {
  return (process.env.AC_FE_URL || 'http://localhost:3001').replace(/\/+$/, '');
}

/**
 * Serve a minimal self-closing HTML page in the OAuth popup.
 * Posts a postMessage to the opener, then closes itself after 1.5 s.
 * If window.opener is unavailable (COOP), the parent detects success via polling.
 */
function sendOAuthResult(res, success, providerType, errorDetail) {
  // Helmet sets a strict CSP that blocks inline <script> by default.
  // Override it for this tiny self-closing page so window.close() can run.
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'"
  );

  const frontendUrl = getFrontendUrl();
  const msgType = success ? 'oauth_success' : 'oauth_error';
  const icon = success ? '&#x2713;' : '&#x2717;';
  const iconColor = success ? '#22c55e' : '#ef4444';
  const title = success ? 'Connected!' : 'Connection Failed';
  // On an installed server the sign-in finishes in the person's own browser, which a page
  // cannot close; say so instead of promising it.
  const subtitle = success
    ? (native.active() ? 'Connected. You can close this tab and go back to AureonCare.' : 'Connected successfully. This window will close automatically.')
    : (errorDetail || 'Please close this window and try again.');

  const safeProvider = String(providerType).replace(/[^a-z0-9_]/gi, '');
  const safeDetail = errorDetail ? String(errorDetail).substring(0, 200) : '';

  res.send(`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>${title}</title>
  <style>
    *{margin:0;padding:0;box-sizing:border-box}
    body{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;
         background:#0f172a;color:#e2e8f0;display:flex;
         align-items:center;justify-content:center;height:100vh}
    .card{text-align:center;padding:48px 40px}
    .icon{font-size:56px;color:${iconColor};margin-bottom:20px;line-height:1}
    h2{font-size:22px;font-weight:600;margin-bottom:10px}
    p{font-size:14px;color:#94a3b8;max-width:320px;line-height:1.5}
  </style>
</head>
<body>
  <div class="card">
    <div class="icon">${icon}</div>
    <h2>${title}</h2>
    <p>${subtitle}</p>
  </div>
  <script>
    (function(){
      try{
        if(window.opener&&!window.opener.closed){
          window.opener.postMessage(
            {type:'${msgType}',provider:'${safeProvider}',error:'${safeDetail}'},
            '${frontendUrl}'
          );
        }
      }catch(e){}
      setTimeout(function(){window.close();},1500);
    })();
  </script>
</body>
</html>`);
}

/**
 * Build the base URL for OAuth redirect URIs.
 * Uses AC_BE_URL env var if set, otherwise falls back to request-derived URL.
 */
function getBaseUrl(req) {
  if (process.env.AC_BE_URL) {
    return process.env.AC_BE_URL.replace(/\/+$/, '');
  }
  // Host-header injection: x-forwarded-host / host are supplied by the client and are
  // only trustworthy if a proxy overwrites them. This value becomes the OAuth
  // redirect_uri, so a forged host aims the provider's redirect elsewhere. Providers
  // reject redirect URIs that are not registered, which limits the impact, but the
  // correct fix is to pin the value: set AC_BE_URL in every deployed environment.
  // AC_TRUSTED_HOSTS (comma-separated) additionally constrains the derived host.
  const protocol = req.get('x-forwarded-proto') || req.protocol;
  const host = req.get('x-forwarded-host') || req.get('host');

  const allowlist = (process.env.AC_TRUSTED_HOSTS || '')
    .split(',').map((h) => h.trim().toLowerCase()).filter(Boolean);
  if (allowlist.length > 0 && !allowlist.includes(String(host).toLowerCase())) {
    throw Object.assign(
      new Error(`Refusing to build a callback URL for untrusted host "${host}".`),
      { statusCode: 400 }
    );
  }
  if (allowlist.length === 0) {
    console.warn(
      `[integrationOAuth] AC_BE_URL is not set — deriving the OAuth callback from the ` +
      `client-supplied host "${host}". Set AC_BE_URL (or AC_TRUSTED_HOSTS) to pin it.`
    );
  }
  return `${protocol}://${host}`;
}

// Maps dynamically-generated legacy key names (e.g. "ZOOM_CLIENT_ID") to their
// abbreviated equivalents so the runtime lookup always finds the correct var.
const PROVIDER_ENV_MAP = {
  ZOOM_CLIENT_ID:              'AC_ZM_CID',
  ZOOM_CLIENT_SECRET:          'AC_ZM_CSK',
  TEAMS_CLIENT_ID:             'AC_MS_CID',
  TEAMS_CLIENT_SECRET:         'AC_MS_CSK',
  MICROSOFT_TEAMS_CLIENT_ID:   'AC_MS_CID',
  MICROSOFT_TEAMS_CLIENT_SECRET:'AC_MS_CSK',
  WEBEX_CLIENT_ID:             'AC_WBX_CID',
  WEBEX_CLIENT_SECRET:         'AC_WBX_CSK',
  GOOGLE_MEET_CLIENT_ID:       'AC_GM_CID',
  GOOGLE_MEET_CLIENT_SECRET:   'AC_GM_CSK',
  GOOGLE_DRIVE_CLIENT_ID:      'REACT_APP_GG_CID',
  GOOGLE_DRIVE_CLIENT_SECRET:  'AC_GD_CSK',
  ONEDRIVE_CLIENT_ID:          'REACT_APP_MS_CID',
  ONEDRIVE_CLIENT_SECRET:      'AC_OD_CSK',
};

function resolveProviderEnv(key) {
  // Client ids resolve through the shared helper so this file, oauthExchange and
  // cloudBackupStorage cannot disagree about which app registration we are. They did:
  // sign-in read AC_MS_CID while this read REACT_APP_MS_CID, so two names holding
  // different values sent each flow to a different app.
  if (key === 'ONEDRIVE_CLIENT_ID' || key === 'MICROSOFT_TEAMS_CLIENT_ID'
      || key === 'TEAMS_CLIENT_ID') {
    return microsoftClientId() || process.env[key] || null;
  }
  // Drive genuinely shares the sign-in client — .env.example says so, and it only ever
  // read AC_GG_CID/REACT_APP_GG_CID.
  if (key === 'GOOGLE_DRIVE_CLIENT_ID') {
    return googleClientId() || process.env[key] || null;
  }
  // Meet does NOT. It has its own pair, AC_GM_CID / AC_GM_CSK, and always did — so its own
  // id must win. Folding it into the shared helper took the id from the sign-in client
  // while the secret still came from AC_GM_CSK, and Google rejects a mismatched pair with
  // invalid_client. Consolidating names that pointed at ONE client was right; forcing two
  // genuinely different clients together was not.
  if (key === 'GOOGLE_MEET_CLIENT_ID') {
    return process.env.AC_GM_CID || googleClientId() || process.env[key] || null;
  }
  const mappedKey = PROVIDER_ENV_MAP[key];
  if (mappedKey) {
    // Try the canonical abbreviated var first, then the legacy full-name var
    return process.env[mappedKey] || process.env[key] || null;
  }
  return process.env[key] || null;
}

/**
 * Resolve client_id and client_secret for a telehealth provider.
 * Env vars (AC_ZM_CID, etc.) take precedence over DB values so that
 * updating credentials after Marketplace approval takes effect immediately.
 */
/**
 * The environment variables that hold each provider's OAuth client, as PAIRS.
 *
 * An id and a secret are one credential. Resolving them independently is what produced
 * `invalid_client` on Google Meet: with AC_GM_CID unset, the id fell through to the
 * sign-in client while the secret still came from AC_GM_CSK, so the two halves belonged to
 * different OAuth clients — and both reported as coming from "env", which is true and
 * useless. There is no cross-provider fallback for an id here; a provider whose own id
 * variable is unset is reported as unset rather than silently lent someone else's.
 *
 * Where two names appear for an id, they are two names for the SAME client (the
 * REACT_APP_-prefixed one is what the browser authorises with, so it wins).
 */
const PROVIDER_CREDENTIALS = {
  zoom:            { id: ['AC_ZM_CID'],                       secret: ['AC_ZM_CSK'] },
  google_meet:     { id: ['AC_GM_CID'],                       secret: ['AC_GM_CSK'] },
  webex:           { id: ['AC_WBX_CID'],                      secret: ['AC_WBX_CSK'] },
  microsoft_teams: { id: ['REACT_APP_MS_CID', 'AC_MS_CID'],   secret: ['AC_MS_CSK'] },
  onedrive:        { id: ['REACT_APP_MS_CID', 'AC_MS_CID'],   secret: ['AC_OD_CSK'] },
  google_drive:    { id: ['REACT_APP_GG_CID', 'AC_GG_CID'],   secret: ['AC_GD_CSK'] },
};

/** First variable in the list that holds a value, with the name that supplied it. */
function firstEnv(names) {
  for (const n of names || []) {
    const v = process.env[n];
    if (v && String(v).trim()) return { value: String(v).trim(), from: n };
  }
  return { value: null, from: null };
}

function resolveClientCredentials(providerType, dbRow) {
  const spec = PROVIDER_CREDENTIALS[providerType];
  const prefix = providerType.toUpperCase();

  const envId = spec ? firstEnv(spec.id) : { value: null, from: null };
  const envSecret = spec ? firstEnv(spec.secret) : { value: null, from: null };

  const client_id = envId.value || dbRow?.client_id || null;
  const client_secret = envSecret.value || open(dbRow?.client_secret) || null;

  // SEC-05: the DB columns are DEPRECATED — the OAuth client id/secret are global and
  // belong in the environment, not duplicated into every tenant's settings row. The
  // fallback is retained so an environment that has not set its env vars yet keeps
  // working, but it is reported so it gets fixed, then cleared with
  // scripts/deprecate-oauth-credentials.js.
  if (!envSecret.value && dbRow?.client_secret) {
    console.warn(
      `[integrationOAuth] DEPRECATED: using database-stored client_secret for "${providerType}". ` +
      `Set ${(spec ? spec.id[0] : prefix + '_CLIENT_ID')} / ${(spec ? spec.secret[0] : prefix + '_CLIENT_SECRET')} ` +
      `in the environment, then run scripts/deprecate-oauth-credentials.js to clear the stored copy.`
    );
  }

  // Name the actual VARIABLE behind each half, never its value. "env" alone could not
  // distinguish a matched pair from two halves of different clients.
  const idSource = envId.from || (dbRow?.client_id ? 'database' : `unset (${spec ? spec.id.join(' or ') : '?'})`);
  const secretSource = envSecret.from || (dbRow?.client_secret ? 'database' : `unset (${spec ? spec.secret.join(' or ') : '?'})`);

  return { client_id, client_secret, idSource, secretSource };
}

const OAUTH_CONFIGS = {
  zoom: {
    authUrl: 'https://zoom.us/oauth/authorize',
    tokenUrl: 'https://zoom.us/oauth/token',
    // User-level granular scopes (no :admin suffix).
    // User-managed apps work cross-account — any Zoom user can authorize,
    // even from a different Zoom organization, without Marketplace publication.
    // Admin-level (:admin) scopes restrict OAuth to the same Zoom org as the app developer.
    scope: [
      'meeting:write:meeting',              // Create / update own meetings
      'meeting:read:meeting',               // Read own meeting details
      'user:read:user',                     // Read own user profile
      'user:read:zak',                      // Read own ZAK token for embedded SDK hosting
    ].join(' '),
  },
  google_meet: {
    authUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
    tokenUrl: 'https://oauth2.googleapis.com/token',
    scope: 'https://www.googleapis.com/auth/calendar https://www.googleapis.com/auth/meetings.space.created',
  },
  webex: {
    authUrl: 'https://webexapis.com/v1/authorize',
    tokenUrl: 'https://webexapis.com/v1/access_token',
    scope: 'meeting:schedules_write meeting:schedules_read',
  },
  microsoft_teams: {
    // /organizations, not /common: OnlineMeetings.ReadWrite is a work/school
    // permission that does not exist for personal Microsoft accounts. Under
    // /common a personal account can authorize, and Microsoft then issues a
    // token carrying only User.Read -- the Teams scope is dropped silently and
    // the connection looks successful until the first meeting fails. Limiting
    // the authority rejects those accounts at sign-in with a clear message.
    authUrl: 'https://login.microsoftonline.com/organizations/oauth2/v2.0/authorize',
    tokenUrl: 'https://login.microsoftonline.com/organizations/oauth2/v2.0/token',
    scope: 'https://graph.microsoft.com/OnlineMeetings.ReadWrite https://graph.microsoft.com/User.Read offline_access',
  },
  google_drive: {
    authUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
    tokenUrl: 'https://oauth2.googleapis.com/token',
    scope: 'https://www.googleapis.com/auth/drive.file',
  },
  onedrive: {
    authUrl: 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize',
    tokenUrl: 'https://login.microsoftonline.com/common/oauth2/v2.0/token',
    scope: 'Files.ReadWrite offline_access',
  },
  surescripts: { authType: 'api_key' },
  labcorp: { authType: 'api_key' },
  optum: { authType: 'api_key' },
};

/**
 * Helper: determine which DB table and field to use for a provider type
 */
function getTableInfo(providerType) {
  if (['zoom', 'google_meet', 'webex', 'microsoft_teams'].includes(providerType)) {
    return { table: 'telehealth_provider_settings', field: 'provider_type' };
  }
  if (['google_drive', 'onedrive'].includes(providerType)) {
    return { table: 'backup_provider_settings', field: 'provider_type' };
  }
  if (['surescripts', 'labcorp', 'optum'].includes(providerType)) {
    return { table: 'vendor_integration_settings', field: 'vendor_type' };
  }
  return null;
}

// ─── Initiate OAuth flow ────────────────────────────────────────────────────

router.get('/:providerType/initiate', adminOnly, async (req, res) => {
  try {
    const { providerType } = req.params;
    const config = OAUTH_CONFIGS[providerType];

    if (!config) {
      return res.status(400).json({ error: 'Unknown provider type' });
    }
    if (config.authType === 'api_key') {
      return res.status(400).json({
        error: 'This provider uses API key authentication, not OAuth',
      });
    }

    // An installed server signs in to Google and Microsoft through AureonCare's desktop apps
    // (services/nativeOAuth.js). Other providers need a web address the internet can reach,
    // which it does not have; say that plainly rather than fail at the provider.
    // Zoom on an installed server signs in at AureonCare's cloud through Connect, which hands
    // the sign-in back to this server (services/connectClient.js).
    if (process.env.AC_SELF_HOSTED === '1' && providerType === 'zoom' && require('../services/connectClient').publicStatus().zoom) {
      try {
        const s = await require('../services/connectClient').startSession(req.app.locals.pool, 'zoom');
        return res.json({ authUrl: s.url, viaConnect: true });
      } catch (e) {
        return res.status(e.status || 502).json({ error: e.message });
      }
    }
    if (process.env.AC_SELF_HOSTED === '1' && !native.supports(providerType)) {
      return res.status(400).json({
        error: native.FAMILY[providerType]
          ? 'This installer was built without AureonCare\'s sign-in apps, so this connection is not available on it.'
          : 'This connection is not available on an installed AureonCare server.',
        notOnInstalledServer: true,
      });
    }

    const pool = req.db || req.app.locals.pool; // SEC-05: tenant-scoped (OAuth callback falls back to default tenant)
    const info = getTableInfo(providerType);
    if (!info) return res.status(400).json({ error: 'Invalid provider type' });

    // Ensure table exists
    if (info.table === 'telehealth_provider_settings') {
      // SEC-05: table/column creation moved to migrations (see migrations/tenant/001 and 072).
    } else if (info.table === 'backup_provider_settings') {
      // SEC-05: table/column creation moved to migrations (see migrations/tenant/001 and 072).
    }

    // Fetch DB row (may be empty)
    const result = await pool.query(
      `SELECT client_id, client_secret FROM ${info.table} WHERE ${info.field} = $1`,
      [providerType]
    );
    const dbRow = result.rows[0] || null;

    // Resolve credentials (DB → env vars)
    const { client_id, client_secret, idSource, secretSource } =
      resolveClientCredentials(providerType, dbRow);

    if (!client_id || (!client_secret && !native.publicClient(providerType))) {
      // The hint used to name variables that do not exist (GOOGLE_MEET_CLIENT_ID rather
      // than AC_GM_CID), sending whoever read it to set the wrong thing. idSource and
      // secretSource carry the real names.
      return res.status(400).json({
        error: 'Provider not configured',
        needsEnvSetup: true,
        hint: `Client id: ${idSource}. Client secret: ${secretSource}.`,
      });
    }

    // SEC-05: the OAuth client id/secret are GLOBAL (one app registration per provider)
    // and live in the environment. They are deliberately no longer written back into the
    // per-tenant settings row — that copied the same secret into every tenant schema.
    // Only the per-practice account and its tokens belong in tenant data. Ensure the row
    // exists (for enablement + tokens) without persisting any credential.
    if (!dbRow) {
      await pool.query(
        `INSERT INTO ${info.table} (${info.field}, is_enabled)
         VALUES ($1, false)
         ON CONFLICT (${info.field}) DO NOTHING`,
        [providerType]
      );
    }

    const pkce = native.supports(providerType) ? native.startPkce() : null;
    const state = signOAuthState(providerType, req.user.id, req.tenant && req.tenant.tenantId, pkce && pkce.nonce);
    const redirectUri = pkce
      ? native.redirectUri()
      : `${getBaseUrl(req)}/api/integrations/oauth/${providerType}/callback`;

    // Build authorization URL
    const authUrl = new URL(config.authUrl);
    authUrl.searchParams.append('client_id', client_id);
    authUrl.searchParams.append('redirect_uri', redirectUri);
    authUrl.searchParams.append('response_type', 'code');
    authUrl.searchParams.append('scope', config.scope);
    authUrl.searchParams.append('state', state);
    if (pkce) {
      authUrl.searchParams.append('code_challenge', pkce.challenge);
      authUrl.searchParams.append('code_challenge_method', 'S256');
    }

    if (['google_meet', 'google_drive'].includes(providerType)) {
      authUrl.searchParams.append('access_type', 'offline');
      authUrl.searchParams.append('prompt', 'consent');
    }

    // Microsoft reuses an existing consent grant unless re-consent is forced,
    // and issues a token carrying only the scopes consented to at that time.
    // Adding a permission in Azure does not retroactively widen a grant, so
    // without this a disconnect/reconnect returns a token still missing the
    // new scope and the provider's scope check keeps failing.
    if (['microsoft_teams', 'onedrive'].includes(providerType)) {
      authUrl.searchParams.append('prompt', 'consent');
    }

    res.json({ authUrl: authUrl.toString(), state });
  } catch (error) {
    console.error('Error initiating OAuth flow:', error);
    res.status(500).json({ error: 'Failed to initiate OAuth flow' });
  }
});

// ─── OAuth callback handler ─────────────────────────────────────────────────

// An installed server's sign-ins come back to the computer the person clicked Connect on;
// the AureonCare desktop app there passes them here (desktop/lib/oauthReturn.js). The
// provider is read from the signed state, since that return address is the same for all.
router.get('/return', (req, res) => {
  let claims = null;
  try { claims = jwt.verify(String(req.query.state || ''), JWT_SECRET, { algorithms: ['HS256'] }); } catch (_) { /* below */ }
  if (!claims || !native.supports(claims.providerType)) {
    return sendOAuthResult(res, false, 'oauth', 'This sign-in has expired or does not belong to this server. Click Connect again.');
  }
  return handleCallback(req, res, claims.providerType);
});

router.get('/:providerType/callback', (req, res) => handleCallback(req, res, req.params.providerType));

async function handleCallback(req, res, providerType) {
  try {
    const { code, state, error: oauthError } = req.query;

    if (oauthError) {
      return sendOAuthResult(res, false, providerType, oauthError);
    }
    if (!code || !state) {
      return sendOAuthResult(res, false, providerType, 'Invalid callback — missing code or state.');
    }

    // The signed state is what authorises this unauthenticated callback.
    const stateClaims = verifyOAuthState(state, providerType);
    if (!stateClaims) {
      return sendOAuthResult(res, false, providerType, 'Invalid or expired state. Please try again.');
    }

    const config = OAUTH_CONFIGS[providerType];
    // SEC-05: resolve the tenant from the SIGNED state (never from a query parameter) so
    // the provider's tokens are written into the schema the flow actually started in.
    // Falls back to the default tenant for states minted before this claim existed.
    const basePool = req.app.locals.pool;
    let callbackDb = null;
    if (stateClaims.tid) {
      try {
        const t = await basePool.query('SELECT schema_name FROM control.tenants WHERE id = $1', [stateClaims.tid]);
        if (t.rows[0]?.schema_name) callbackDb = makeTenantDb(basePool, t.rows[0].schema_name, res);
      } catch (e) {
        console.warn('[integrationOAuth] tenant lookup failed for callback state:', e.message);
      }
    }
    const pool = callbackDb || req.db || basePool;
    const info = getTableInfo(providerType);

    // Fetch existing DB row for client credentials
    const result = await pool.query(
      `SELECT client_id, client_secret FROM ${info.table} WHERE ${info.field} = $1`,
      [providerType]
    );
    const dbRow = result.rows[0] || null;
    const { client_id, client_secret, idSource, secretSource } = resolveClientCredentials(providerType, dbRow);

    if (!client_id || (!client_secret && !native.publicClient(providerType))) {
      // Name the variable that is missing rather than the category. With the pairwise
      // resolution above this is now reachable where it previously borrowed another
      // provider's id and failed later as invalid_client instead.
      return sendOAuthResult(res, false, providerType,
        `Provider not configured — id from ${idSource}, secret from ${secretSource}.`);
    }

    let verifier = null;
    if (native.supports(providerType)) {
      verifier = native.takeVerifier(stateClaims.n);
      if (!verifier) {
        return sendOAuthResult(res, false, providerType, 'This sign-in has expired or was already used. Click Connect again.');
      }
    }
    const redirectUri = verifier
      ? native.redirectUri()
      : `${getBaseUrl(req)}/api/integrations/oauth/${providerType}/callback`;

    // Exchange authorization code for tokens (using axios for Node.js compatibility)
    let tokens;
    try {
      const tokenResponse = await axios.post(config.tokenUrl,
        new URLSearchParams(native.tokenFields(providerType, {
          grant_type: 'authorization_code',
          code,
          redirect_uri: redirectUri,
          client_id,
          client_secret,
        }, verifier)).toString(),
        { headers: { 'Content-Type': 'application/x-www-form-urlencoded' } }
      );
      tokens = tokenResponse.data;
      console.log(`[OAuth callback] ${providerType} token exchange succeeded:`, {
        hasAccessToken: Boolean(tokens.access_token),
        tokenLength: tokens.access_token?.length,
        hasRefreshToken: Boolean(tokens.refresh_token),
        scope: tokens.scope,
        expiresIn: tokens.expires_in,
        tokenType: tokens.token_type,
      });
    } catch (tokenError) {
      const detail = tokenError.response?.data;
      console.error('Token exchange error:', detail || tokenError.message);
      // Name the provider's own error. "check your Client Secret and Redirect URL" is the
      // same sentence for a mismatched client, a wrong secret and an unregistered redirect,
      // and the one fact that separates them went only to the log.
      const code = detail && (detail.error || detail.error_description);
      const where = `id from ${idSource}, secret from ${secretSource}`;
      return sendOAuthResult(res, false, providerType,
        'Token exchange failed — check your Client Secret and Redirect URL.'
        + (code ? ` [${String(code).slice(0, 120)} | ${where}]` : ` [${where}]`));
    }

    const expiresAt = tokens.expires_in ? Date.now() + tokens.expires_in * 1000 : null;

    // For telehealth providers, store tokens in dedicated columns
    if (info.table === 'telehealth_provider_settings') {
      // Fetch connected user's profile (email, user id, account id)
      let connectedUserId = null;
      let connectedUserEmail = null;
      let accountId = null;

      if (tokens.access_token) {
        try {
          if (providerType === 'zoom') {
            const userResponse = await axios.get('https://api.zoom.us/v2/users/me', {
              headers: { 'Authorization': `Bearer ${tokens.access_token}` },
            });
            connectedUserId = userResponse.data.id || null;
            connectedUserEmail = userResponse.data.email || null;
            accountId = userResponse.data.account_id || null;
          } else if (providerType === 'google_meet') {
            const userResponse = await axios.get('https://www.googleapis.com/oauth2/v2/userinfo', {
              headers: { 'Authorization': `Bearer ${tokens.access_token}` },
            });
            connectedUserId = userResponse.data.id || null;
            connectedUserEmail = userResponse.data.email || null;
          } else if (providerType === 'webex') {
            const userResponse = await axios.get('https://webexapis.com/v1/people/me', {
              headers: { 'Authorization': `Bearer ${tokens.access_token}` },
            });
            connectedUserId = userResponse.data.id || null;
            connectedUserEmail = (userResponse.data.emails && userResponse.data.emails[0]) || null;
          } else if (providerType === 'microsoft_teams') {
            const userResponse = await axios.get('https://graph.microsoft.com/v1.0/me', {
              headers: { 'Authorization': `Bearer ${tokens.access_token}` },
            });
            connectedUserId = userResponse.data.id || null;
            connectedUserEmail = userResponse.data.mail || userResponse.data.userPrincipalName || null;
          }
        } catch (e) {
          console.error(`Failed to fetch ${providerType} user profile:`, e.message);
        }
      }

      const settingsJson = JSON.stringify({
        access_token: seal(tokens.access_token),
        refresh_token: seal(tokens.refresh_token || null),
        expires_at: expiresAt,
        scope: tokens.scope || config.scope,
        token_type: tokens.token_type || 'Bearer',
        account_id: accountId,
        user_id: connectedUserId,
        email: connectedUserEmail,
      });

      await pool.query(
        `INSERT INTO telehealth_provider_settings
           (provider_type, client_id, client_secret, access_token, refresh_token,
            token_type, token_scope, token_expires_at, account_id,
            zoom_user_id, zoom_user_email, is_enabled, settings)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, true, $12::jsonb)
         ON CONFLICT (provider_type) DO UPDATE SET
           client_id = COALESCE(EXCLUDED.client_id, telehealth_provider_settings.client_id),
           client_secret = COALESCE(EXCLUDED.client_secret, telehealth_provider_settings.client_secret),
           access_token = EXCLUDED.access_token,
           refresh_token = EXCLUDED.refresh_token,
           token_type = EXCLUDED.token_type,
           token_scope = EXCLUDED.token_scope,
           token_expires_at = EXCLUDED.token_expires_at,
           account_id = COALESCE(EXCLUDED.account_id, telehealth_provider_settings.account_id),
           zoom_user_id = COALESCE(EXCLUDED.zoom_user_id, telehealth_provider_settings.zoom_user_id),
           zoom_user_email = COALESCE(EXCLUDED.zoom_user_email, telehealth_provider_settings.zoom_user_email),
           is_enabled = true,
           settings = EXCLUDED.settings,
           updated_at = CURRENT_TIMESTAMP`,
        [
          providerType,
          client_id,
          seal(client_secret),
          seal(tokens.access_token),
          seal(tokens.refresh_token || null),
          tokens.token_type || 'Bearer',
          tokens.scope || config.scope,
          expiresAt,
          accountId,
          connectedUserId,
          connectedUserEmail,
          settingsJson,
        ]
      );
    } else {
      // Backup providers — store tokens in JSONB settings
      const settingsData = {
        access_token: tokens.access_token,
        refresh_token: tokens.refresh_token || null,
        expires_at: expiresAt,
        scope: tokens.scope || config.scope,
      };

      // UPSERT so tokens are saved even if no row exists yet
      await pool.query(
        `INSERT INTO ${info.table} (${info.field}, is_enabled, settings, updated_at)
         VALUES ($1, true, $2::jsonb, CURRENT_TIMESTAMP)
         ON CONFLICT (${info.field}) DO UPDATE
           SET settings = $2::jsonb,
               is_enabled = true,
               updated_at = CURRENT_TIMESTAMP`,
        [providerType, JSON.stringify(sealSettings(settingsData))]
      );
    }

    // Serve the self-closing success page
    sendOAuthResult(res, true, providerType);
  } catch (error) {
    console.error('Error handling OAuth callback:', error.message, error.stack);
    sendOAuthResult(res, false, providerType, error.message || 'Unexpected error');
  }
}

// ─── OAuth configuration status ─────────────────────────────────────────────

router.get('/:providerType/status', async (req, res) => {
  try {
    const { providerType } = req.params;
    const pool = req.db || req.app.locals.pool; // SEC-05: tenant-scoped (OAuth callback falls back to default tenant)
    const info = getTableInfo(providerType);

    if (!info) return res.status(400).json({ error: 'Unknown provider type' });

    if (['surescripts', 'labcorp', 'optum'].includes(providerType)) {
      return res.json({ configured: false, authType: 'api_key' });
    }

    let query;
    if (info.table === 'telehealth_provider_settings') {
      query = `SELECT client_id, access_token, refresh_token, token_expires_at,
                      token_scope, account_id, zoom_user_id, zoom_user_email, is_enabled, settings
               FROM ${info.table} WHERE ${info.field} = $1`;
    } else {
      query = `SELECT client_id, settings FROM ${info.table} WHERE ${info.field} = $1`;
    }

    const result = await pool.query(query, [providerType]);

    if (result.rows.length === 0) {
      // Check env vars
      const { client_id } = resolveClientCredentials(providerType, null);
      return res.json({
        configured: false,
        hasClientId: Boolean(client_id),
        hasTokens: false,
        envConfigured: Boolean(client_id),
      });
    }

    const row = result.rows[0];

    if (info.table === 'telehealth_provider_settings') {
      const hasTokens = Boolean(row.access_token);
      const isExpired = row.token_expires_at ? Date.now() >= row.token_expires_at : false;

      return res.json({
        configured: Boolean(row.client_id && row.access_token),
        hasClientId: Boolean(row.client_id),
        hasTokens,
        isExpired,
        isEnabled: row.is_enabled || false,
        expiresAt: row.token_expires_at || null,
        scope: row.token_scope || null,
        accountId: row.account_id || null,
        userId: row.zoom_user_id || null,
        userEmail: row.zoom_user_email || null,
      });
    }

    // Backup providers — read from JSONB
    const settings = row.settings ? (typeof row.settings === 'string' ? JSON.parse(row.settings) : row.settings) : {};
    res.json({
      configured: Boolean(row.client_id && settings.access_token),
      hasClientId: Boolean(row.client_id),
      hasTokens: Boolean(settings.access_token),
      expiresAt: settings.expires_at || null,
    });
  } catch (error) {
    console.error('Error getting OAuth status:', error);
    res.status(500).json({ error: 'Failed to get OAuth status' });
  }
});

// ─── Get redirect URL info (for Zoom setup guide) ──────────────────────────

router.get('/:providerType/redirect-url', (req, res) => {
  const { providerType } = req.params;
  const baseUrl = getBaseUrl(req);
  const redirectUri = `${baseUrl}/api/integrations/oauth/${providerType}/callback`;
  res.json({ redirectUrl: redirectUri, baseUrl });
});

// ─── Get provider client credentials (for editing) ─────────────────────────

router.get('/:providerType/credentials', adminOnly, async (req, res) => {
  try {
    const { providerType } = req.params;
    const pool = req.db || req.app.locals.pool; // SEC-05: tenant-scoped (OAuth callback falls back to default tenant)
    const info = getTableInfo(providerType);

    if (!info) return res.status(400).json({ error: 'Unknown provider type' });

    const result = await pool.query(
      `SELECT client_id, client_secret FROM ${info.table} WHERE ${info.field} = $1`,
      [providerType]
    );

    if (result.rows.length === 0) {
      // Fall back to env vars
      const { client_id, client_secret } = resolveClientCredentials(providerType, null);
      if (client_id) {
        return res.json({
          client_id,
          client_secret: client_secret ? '••••' + client_secret.slice(-4) : '',
          source: 'environment',
        });
      }
      return res.status(404).json({ error: 'Provider not configured' });
    }

    res.json({
      client_id: result.rows[0].client_id,
      // Masked like the platform fallback above: the browser never needs the secret back.
      client_secret: result.rows[0].client_secret ? '••••' + String(open(result.rows[0].client_secret) || '').slice(-4) : '',
      source: 'database',
    });
  } catch (error) {
    console.error('Error fetching credentials:', error);
    res.status(500).json({ error: 'Failed to fetch credentials' });
  }
});

// ─── Save provider client credentials ───────────────────────────────────────

router.post('/:providerType/credentials', adminOnly, async (req, res) => {
  try {
    const { providerType } = req.params;
    const { client_id, client_secret } = req.body;

    if (!client_id || !client_secret) {
      return res.status(400).json({ error: 'client_id and client_secret are required' });
    }

    const pool = req.db || req.app.locals.pool; // SEC-05: tenant-scoped (OAuth callback falls back to default tenant)
    const info = getTableInfo(providerType);
    if (!info) return res.status(400).json({ error: 'Unknown provider type' });

    // Ensure table exists
    if (info.table === 'telehealth_provider_settings') {
      // SEC-05: table/column creation moved to migrations (see migrations/tenant/001 and 072).
    } else if (info.table === 'backup_provider_settings') {
      // SEC-05: table/column creation moved to migrations (see migrations/tenant/001 and 072).
    } else if (info.table === 'vendor_integration_settings') {
      // SEC-05: table/column creation moved to migrations (see migrations/tenant/001 and 072).
    }

    // Upsert
    const existing = await pool.query(
      `SELECT id FROM ${info.table} WHERE ${info.field} = $1`,
      [providerType]
    );

    if (existing.rows.length > 0) {
      // A masked value (as the credentials read returns it) means "unchanged".
      const keep = String(client_secret).startsWith('••••');
      await pool.query(
        `UPDATE ${info.table}
         SET client_id = $1, client_secret = COALESCE($2, client_secret), updated_at = CURRENT_TIMESTAMP
         WHERE ${info.field} = $3`,
        [client_id, keep ? null : seal(client_secret), providerType]
      );
    } else {
      await pool.query(
        `INSERT INTO ${info.table} (${info.field}, client_id, client_secret, is_enabled)
         VALUES ($1, $2, $3, false)`,
        [providerType, client_id, seal(client_secret)]
      );
    }

    res.json({ success: true, message: 'Credentials saved successfully' });
  } catch (error) {
    console.error('Error saving credentials:', error);
    // A constraint the request broke is the caller's to fix, not a server fault.
    if (sendDbError(res, error, 'Failed to save credentials')) return;
    res.status(500).json({ error: 'Failed to save credentials' });
  }
});

// ─── Refresh OAuth access token ─────────────────────────────────────────────

router.post('/:providerType/refresh', adminOnly, async (req, res) => {
  try {
    const { providerType } = req.params;
    const config = OAUTH_CONFIGS[providerType];
    const pool = req.db || req.app.locals.pool; // SEC-05: tenant-scoped (OAuth callback falls back to default tenant)
    const info = getTableInfo(providerType);

    const result = await pool.query(
      `SELECT client_id, client_secret, refresh_token, access_token, token_expires_at, settings
       FROM ${info.table} WHERE ${info.field} = $1`,
      [providerType]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Provider not configured' });
    }

    const row = openRow(info.table, result.rows[0]);
    const { client_id, client_secret } = resolveClientCredentials(providerType, row);

    // Use dedicated column first, fall back to JSONB
    const refreshToken = row.refresh_token ||
      (row.settings && typeof row.settings === 'object' ? row.settings.refresh_token : null);

    if (!refreshToken) {
      return res.status(400).json({ error: 'No refresh token available' });
    }

    let tokens;
    try {
      const tokenResponse = await axios.post(config.tokenUrl,
        new URLSearchParams(native.tokenFields(providerType, {
          grant_type: 'refresh_token',
          refresh_token: refreshToken,
          client_id,
          client_secret,
        })).toString(),
        { headers: { 'Content-Type': 'application/x-www-form-urlencoded' } }
      );
      tokens = tokenResponse.data;
    } catch (refreshError) {
      console.error('Token refresh error:', refreshError.response?.data || refreshError.message);
      return res.status(400).json({ error: 'Failed to refresh token' });
    }
    const expiresAt = tokens.expires_in ? Date.now() + tokens.expires_in * 1000 : null;

    if (info.table === 'telehealth_provider_settings') {
      await pool.query(
        `UPDATE telehealth_provider_settings
         SET access_token = $1,
             refresh_token = COALESCE($2, refresh_token),
             token_expires_at = $3,
             token_scope = COALESCE($4, token_scope),
             settings = settings || jsonb_build_object(
               'access_token', $1::text,
               'refresh_token', COALESCE($2, refresh_token)::text,
               'expires_at', $3::bigint,
               'last_refreshed_at', $5::bigint
             ),
             updated_at = CURRENT_TIMESTAMP
         WHERE provider_type = $6`,
        [
          seal(tokens.access_token),
          seal(tokens.refresh_token || null),
          expiresAt,
          tokens.scope || null,
          Date.now(),
          providerType,
        ]
      );
    } else {
      const parsedSettings = typeof row.settings === 'string' ? JSON.parse(row.settings) : (row.settings || {});
      const newSettings = {
        ...parsedSettings,
        access_token: tokens.access_token,
        refresh_token: tokens.refresh_token || parsedSettings.refresh_token,
        expires_at: expiresAt,
      };
      await pool.query(
        `UPDATE ${info.table}
         SET settings = $1, updated_at = CURRENT_TIMESTAMP
         WHERE ${info.field} = $2`,
        [JSON.stringify(sealSettings(newSettings)), providerType]
      );
    }

    res.json({ success: true, message: 'Token refreshed successfully' });
  } catch (error) {
    console.error('Error refreshing token:', error);
    // A constraint the request broke is the caller's to fix, not a server fault.
    if (sendDbError(res, error, 'Failed to refresh token')) return;
    res.status(500).json({ error: 'Failed to refresh token' });
  }
});

// ─── Disconnect / clear OAuth tokens ────────────────────────────────────────

router.delete('/:providerType', adminOnly, async (req, res) => {
  try {
    const { providerType } = req.params;
    const pool = req.db || req.app.locals.pool; // SEC-05: tenant-scoped (OAuth callback falls back to default tenant)
    const info = getTableInfo(providerType);
    if (!info) return res.status(400).json({ error: 'Unknown provider type' });

    if (info.table === 'telehealth_provider_settings') {
      // Clear tokens but keep client credentials
      await pool.query(
        `UPDATE telehealth_provider_settings
         SET access_token = NULL,
             refresh_token = NULL,
             token_type = 'Bearer',
             token_scope = NULL,
             token_expires_at = NULL,
             account_id = NULL,
             zoom_user_id = NULL,
             zoom_user_email = NULL,
             is_enabled = false,
             settings = '{}'::jsonb,
             updated_at = CURRENT_TIMESTAMP
         WHERE provider_type = $1`,
        [providerType]
      );
    } else {
      await pool.query(
        `UPDATE ${info.table}
         SET settings = '{}'::jsonb, is_enabled = false, updated_at = CURRENT_TIMESTAMP
         WHERE ${info.field} = $1`,
        [providerType]
      );
    }

    res.json({ success: true, message: 'OAuth configuration cleared' });
  } catch (error) {
    console.error('Error deleting OAuth configuration:', error);
    // A constraint the request broke is the caller's to fix, not a server fault.
    if (sendDbError(res, error, 'Failed to delete OAuth configuration')) return;
    res.status(500).json({ error: 'Failed to delete OAuth configuration' });
  }
});

module.exports = router;
