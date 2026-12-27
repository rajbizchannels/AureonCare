require('dotenv').config();
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const redis = require('redis');
const path = require('path');
const fs = require('fs');

// Use centralised Supabase-aware pool from db.js
const pool = require('./db');

const app = express();
const PORT = process.env.PORT || 3000;

// Trust the first proxy hop (Vercel / load balancer) so req.ip reflects the
// real client address from X-Forwarded-For — required for correct per-IP rate
// limiting on the auth endpoints.
app.set('trust proxy', 1);

// Make pool available to routes
app.locals.pool = pool;

// Redis connection - disabled for development
// Redis is optional and not required for core functionality
let redisClient = null;

// Uncomment below to enable Redis
/*
const redisConfig = {
  socket: {
    host: process.env.AC_RD_H || 'localhost',
    port: process.env.AC_RD_P || 6379,
    reconnectStrategy: () => false
  }
};

if (process.env.AC_RD_W) {
  redisConfig.password = process.env.AC_RD_W;
}

redisClient = redis.createClient(redisConfig);
redisClient.on('error', (err) => console.log('Redis Error:', err.message));
redisClient.on('connect', () => console.log('✓ Redis Connected'));
*/

// Middleware
// Use "credentialless" COEP so cross-origin Zoom SDK resources are not blocked,
// while still enabling SharedArrayBuffer for the Meeting SDK's WASM AV layer.
app.use(
  helmet({
    crossOriginEmbedderPolicy: { policy: 'credentialless' },
    crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' },
    contentSecurityPolicy: {
      useDefaults: true,
      directives: {
        frameAncestors: ["'self'"],
      },
    },
    frameguard: { action: 'sameorigin' },
  })
);
// Support multiple allowed origins via a comma-separated FRONTEND_URL env var,
// e.g. FRONTEND_URL=https://app.aureoncare.tech,http://localhost:3001
const allowedOrigins = (process.env.FRONTEND_URL || 'https://app.aureoncare.tech,http://localhost:3001')
  .split(',')
  .map(o => o.trim())
  .filter(Boolean);

app.use(cors((req, callback) => {
  const origin = req.headers.origin;
  // Server-to-server, or a request the browser sends without an Origin header.
  if (!origin) return callback(null, { origin: true, credentials: true });
  if (allowedOrigins.includes(origin)) return callback(null, { origin: true, credentials: true });
  // Same-origin requests DO carry an Origin header on POST/fetch. The platform console is
  // served by this process at /platform, so its origin is this host — which need not be in
  // FRONTEND_URL (that names the SPA). Rejecting it would break every console write.
  const host = req.headers['x-forwarded-host'] || req.headers.host;
  if (host) {
    try {
      if (new URL(origin).host === String(host).split(',')[0].trim()) {
        return callback(null, { origin: true, credentials: true });
      }
    } catch { /* unparseable Origin — fall through to the rejection below */ }
  }
  // Outside /api (the server-rendered public pages: /p, /s, ...) nothing is shared
  // cross-origin, so send no CORS headers rather than refusing. A browser posting a form on
  // those pages may send "Origin: null" (it does whenever the page's referrer policy is
  // no-referrer); refusing it turned the "Ask to join" form into a 500.
  if (!String(req.path || req.url || '').startsWith('/api')) return callback(null, { origin: false });
  const err = new Error(`CORS: origin '${origin}' not allowed`);
  err.status = 403;
  callback(err);
}));
// Stripe webhook MUST be mounted before express.json() so it receives the raw body.
// Stripe-Signature verification fails if the body has been JSON-parsed first.
app.use('/api/stripe-webhook', express.raw({ type: 'application/json' }), require('./routes/stripeWebhook'));
// Stripe Connect: events from practices' own Stripe accounts (patient card payments). Its own
// endpoint and signing secret (AC_STRIPE_CONNECT_WHS), separate from the platform webhook.
app.use('/api/stripe-connect-webhook', express.raw({ type: 'application/json' }), require('./routes/stripeConnectWebhook'));
// Meta WhatsApp Cloud API webhook (every practice's own number; signed with the Meta app secret).
app.use('/api/whatsapp-webhook', express.raw({ type: 'application/json', limit: '1mb' }), require('./routes/whatsappWebhook'));

// Body parsing — Vercel's @vercel/node runtime consumes the request stream
// before Express middleware runs but does NOT set req.body, so express.json()
// always reads an empty stream and throws SyntaxError for every request.
// Fix: intercept the parse error inside the wrapper and inspect err.body —
// the raw bytes body-parser actually received. Empty means Vercel ate the
// stream (treat as empty body); non-empty means genuinely malformed JSON.
app.use((req, res, next) => {
  if (req.body !== undefined) return next();
  express.json({ limit: '10mb' })(req, res, (err) => {
    if (err && err instanceof SyntaxError && err.status === 400) {
      let received = '';
      if (typeof err.body === 'string') {
        received = err.body.trim();
      } else if (Buffer.isBuffer(err.body)) {
        received = err.body.toString('utf8').trim();
      } else if (err.body != null) {
        received = String(err.body).trim();
      }
      if (!received) {
        // Stream was empty — Vercel consumed it before we could read it.
        // Treat as an empty body so routes handle missing fields normally.
        req.body = {};
        return next();
      }
      return next(err);
    }
    if (err) return next(err);
    next();
  });
});
app.use((req, res, next) => {
  if (req.body !== undefined) return next();
  express.urlencoded({ extended: true, limit: '10mb' })(req, res, next);
});

// Health check endpoint
app.get('/health', async (req, res) => {
  try {
    await pool.query('SELECT 1');
    let redisStatus = 'not configured';
    if (redisClient) {
      try {
        await redisClient.ping();
        redisStatus = 'connected';
      } catch (err) {
        redisStatus = 'disconnected';
      }
    }
    res.json({
      status: 'healthy',
      database: 'connected',
      redis: redisStatus,
      timestamp: new Date().toISOString()
    });
  } catch (error) {
    res.status(500).json({
      status: 'unhealthy',
      error: error.message
    });
  }
});

// Microsoft publisher domain verification.
//
// Entra ID fetches this file over HTTPS to confirm we own the domain. It is
// served from the backend rather than as a static asset in frontend/public,
// because the build pipeline does not reliably carry a dot-directory through
// to the deployed output — /.well-known/... returned 404 when it lived there.
//
// Set AC_MS_APP_IDS to the Application (client) IDs to associate, comma
// separated. One file covers every app registration on the domain.
app.get('/.well-known/microsoft-identity-association.json', (req, res) => {
  const appIds = (process.env.AC_MS_APP_IDS || '')
    .split(',')
    .map(id => id.trim())
    .filter(Boolean);

  // Microsoft requires this exact content type; res.json sets it for us.
  res.json({
    associatedApplications: appIds.map(applicationId => ({ applicationId })),
  });
});

// API routes
app.get('/api/test', (req, res) => {
  res.json({ 
    message: 'AureonCare API is running!',
    version: '1.0.0',
    environment: process.env.NODE_ENV || 'development'
  });
});

// Rate limiting — a global backstop across the whole API, plus a strict
// limiter on authentication endpoints (login, password reset, social login).
const { apiLimiter, authLimiter } = require('./middleware/rateLimiters');
app.use('/api', apiLimiter);

// Short links (/s/<code>) — what recipients click in emails and messages. Outside /api:
// no session, no CSRF, own rate limit (routes/shortLinks.js).
app.use('/s', require('./routes/shortLinks'));
// Public practice profiles (/p/<slug>) — server-rendered, no session (routes/publicProfile.js).
app.use('/p', require('./routes/publicGiftVouchers')); // /p/<slug>/gift-vouchers — buy a voucher online
app.use('/p', require('./routes/publicProfile'));
app.use('/', require('./routes/directory').sitemap);   // /sitemap-practices.xml

// Integration API v1 (routes/v1): API-key only — it never reads the session cookie, so it sits before
// the CSRF check (a key sent as X-API-Key is no more forgeable cross-site than a Bearer header).
app.use('/api/v1', require('./routes/v1'));

// AureonCare Connect (cloud side, routes/connect.js): installed servers authenticate with a
// relay token in a header, and the one-time pages carry their own token; nothing there acts as
// a signed-in user, so it sits before the CSRF check.
app.use('/api/connect', require('./routes/connect'));

// SEC-15: CSRF protection for cookie-authenticated requests. The session cookie must be
// SameSite=None (the SPA and API are on different origins), so SameSite offers no
// protection and this double-submit check is what prevents forged state-changing
// requests. Bearer-authenticated calls are exempt — the browser never attaches that
// header automatically — so existing token-based clients are unaffected.
app.use('/api', require('./middleware/csrf').verifyCsrf);

// Self-hosted installs (the desktop server app sets AC_SELF_HOSTED=1): one practice, licensed
// offline. The AureonCare platform console, public sign-up and buying or switching plans are
// cloud-only, so they are not served here at all.
app.use('/api/self-hosted', require('./routes/selfHosted'));
if (process.env.AC_SELF_HOSTED === '1') {
  const cloudOnly = (req, res) => res.status(404).json({ error: 'Not available on an installed AureonCare server.' });
  app.use(['/api/platform', '/platform', '/api/signup'], cloudOnly);
  app.use('/api/plans', (req, res, next) => (['GET', 'HEAD', 'OPTIONS'].includes(req.method) ? next() : cloudOnly(req, res)));
}

// Import and use routes
// SEC-05 (S10): control-plane console — super-admin surface, separate from the tenant app.
app.use('/api/platform', require('./routes/platform'));

// The console UI itself. Served from the backend rather than bundled into the tenant SPA,
// so operator code never ships in a clinic user's browser. It is a static shell — every
// privileged action still goes through /api/platform, which authenticates the operator.
app.use('/platform', express.static(path.join(__dirname, 'public/platform'), {
  index: 'index.html',
  setHeaders: (res) => {
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    res.setHeader('Cache-Control', 'no-store');
  },
}));
app.use('/api/auth', authLimiter, require('./routes/auth'));
// Public self-serve signup (plans, coupon preview, checkout) and staff invites. Both are
// partly unauthenticated by design and carry their own rate limits.
app.use('/api/signup', require('./routes/signup'));
app.use('/api/invites', require('./routes/invites').router);
// Patient portal invitations: staff send a one-time link; the patient accepts it with a
// password or Google/Microsoft. The accept routes are public by design.
app.use('/api/portal-invites', require('./routes/portalInvites'));
app.use('/api/short-links', require('./routes/shortLinks').api);   // staff: share booking/meeting links
app.use('/api/practice-profile', require('./routes/practiceProfile'));    // directory Phase 2
app.use('/api/directory', require('./routes/directory').router);       // directory search (Phase 3)
app.use('/api/booking-requests', require('./routes/bookingRequests'));   // guest bookings staff confirm
app.use('/api/sick-notes', require('./routes/sickNotes'));               // medical certificates
app.use('/api/team-access', require('./routes/teamAccess').router);
app.use('/api/search', require('./routes/search'));
app.use('/api/appointments', require('./routes/appointments'));
app.use('/api/appointment-series', require('./routes/appointmentSeries'));
// Clinical charting (migration 112).
app.use('/api/dental-chart', require('./routes/dentalChart'));
app.use('/api/body-chart', require('./routes/bodyChart'));
app.use('/api/vitals', require('./routes/vitals'));
app.use('/api/outcome-measures', require('./routes/outcomeMeasures'));
app.use('/api/psychotherapy-notes', require('./routes/psychotherapyNotes'));
app.use('/api/part2', require('./routes/part2'));                    // 42 CFR Part 2: SUD consents and disclosure log
// Nutrition, group sessions, memberships (migration 113).
app.use('/api/meal-plans', require('./routes/mealPlans'));
app.use('/api/group-sessions', require('./routes/groupSessions'));
app.use('/api/memberships', require('./routes/memberships'));
app.use('/api/gift-vouchers', require('./routes/giftVouchers'));
app.use('/api/recalls', require('./routes/recalls'));
// Imaging, food diary, medication monitoring (migration 119).
// Self-serve DPA and the subprocessor list (migration 121).
app.use('/api/legal', require('./routes/legal'));
app.use('/api/imaging', require('./routes/imaging'));
app.use('/api/food-diary', require('./routes/foodDiary'));
app.use('/api/med-monitoring', require('./routes/medMonitoring'));
app.use('/api/homeopathy', require('./routes/homeopathy'));
app.use('/api/herbal', require('./routes/herbal'));
app.use('/api/eu-erx', require('./routes/euErx'));
app.use('/api/sms', require('./routes/sms'));
app.use('/api/scribe', require('./routes/scribe'));                      // visit recording → transcript for the AI scribe
app.use('/api/appointment-fees', require('./routes/appointmentFees'));
app.use('/api/appointment-types', require('./routes/appointment-types'));
app.use('/api/waitlist', require('./routes/waitlist'));
app.use('/api/patients', require('./routes/patients'));
app.use('/api/claims', require('./routes/claims'));
app.use('/api/preapprovals', require('./routes/preapprovals'));
app.use('/api/payments', require('./routes/payments'));
app.use('/api/payment-postings', require('./routes/payment-postings'));
app.use('/api/denials', require('./routes/denials'));
app.use('/api/edi', require('./routes/edi'));
app.use('/api/file-security', require('./routes/fileSecurity'));   // upload scanning: quarantine, blocked, activity, policy
app.use('/api/notifications', require('./routes/notifications'));
app.use('/api/notification-settings', require('./routes/notificationSettings')); // per-channel staff notification choices
app.use('/api/eligibility', require('./routes/eligibility'));               // insurance eligibility (270/271)
app.use('/api/messages', require('./routes/messages'));
app.use('/api/push', require('./routes/push'));
app.use('/api/whatsapp/me', require('./routes/whatsapp').me);              // a person's own WhatsApp alerts
app.use('/api/whatsapp/connection', require('./routes/whatsapp').admin);  // the practice's own WhatsApp number
app.use('/api/tasks', require('./routes/tasks'));
app.use('/api/users', require('./routes/users'));
app.use('/api/account', require('./routes/account'));               // self-service account deletion (staff)
app.use('/api/providers', require('./routes/providers'));
app.use('/api/roles', require('./routes/roles'));
app.use('/api/plans', require('./routes/plans'));
app.use('/api/permissions', require('./routes/permissions'));
app.use('/api/telehealth', require('./routes/telehealth'));
app.use('/api/telehealth-settings', require('./routes/telehealthSettings'));
app.use('/api/vendor-integration-settings', require('./routes/vendorIntegrationSettings'));
app.use('/api/integrations/oauth', require('./routes/integrationOAuth'));
app.use('/api/backup-providers', require('./routes/backupProviders'));
app.use('/api/stripe-settings', require('./routes/stripeSettings'));
app.use('/api/card-payments', require('./routes/cardPayments'));
app.use('/api/ai', require('./routes/aiIntegrations')); // AI: bring-your-own-key, feature switches, human review
app.use('/api/clinic-settings', require('./routes/clinicSettings'));
app.use('/api/locations', require('./routes/locations'));
app.use('/api/camps', require('./routes/camps'));
app.use('/api/camp-registrations', require('./routes/camp-registrations'));
app.use('/api/camp-reports', require('./routes/camp-reports'));
app.use('/api/practice-setup', require('./routes/practiceSetup'));
app.use('/api/notification-preferences', require('./routes/notificationPreferences'));
app.use('/api/fhir', require('./routes/fhir'));
app.use('/api/fhir-tracking', require('./routes/fhir-tracking'));
app.use('/api/patient-portal', require('./routes/patient-portal'));
app.use('/api/medical-records', require('./routes/medical-records'));
app.use('/api/prescriptions', require('./routes/prescriptions'));
app.use('/api/lab-orders', require('./routes/lab-orders'));
app.use('/api/diagnosis', require('./routes/diagnosis'));
app.use('/api/medications', require('./routes/medications'));
app.use('/api/pharmacies', require('./routes/pharmacies'));
app.use('/api/laboratories', require('./routes/laboratories'));
app.use('/api/scheduling', require('./routes/scheduling'));
app.use('/api/offerings', require('./routes/offerings'));
app.use('/api/campaigns', require('./routes/campaigns'));
app.use('/api/calendar-sync', require('./routes/calendar-sync'));
app.use('/api/medical-codes', require('./routes/medical-codes'));
app.use('/api/insurance-payers', require('./routes/insurance-payers'));
app.use('/api/intake-forms', require('./routes/intake-forms'));
app.use('/api/backup', require('./routes/backup'));
app.use('/api/import', require('./routes/dataImport'));          // CSV / API data import + practice API keys
app.use('/api/internal/cron', require('./routes/cron'));         // scheduled jobs (CRON_SECRET)
app.use('/api/archive', require('./routes/archive'));
app.use('/api/archive-rules', require('./routes/archiveRules'));
app.use('/api/audit', require('./routes/audit'));
app.use('/api/billing', require('./routes/billing'));
app.use('/api/accounts', require('./routes/accounts'));
app.use('/api/inventory', require('./routes/inventory'));
app.use('/api/reports', require('./routes/reports'));
app.use('/api/form-management', require('./routes/form-management'));
app.use('/api/licenses', require('./routes/licenses'));

// Serve uploaded files — requires a valid authenticated session.
// express.static is intentionally NOT used here; unauthenticated access to
// PHI documents (medical records, consent forms) would be a HIPAA violation.
const { authenticate } = require('./middleware/auth');
const UPLOADS_ROOT = require('./utils/paths').uploadsRoot();

app.get('/uploads/*', authenticate, async (req, res) => {
  // Resolve the requested path and confirm it stays inside UPLOADS_ROOT
  // to prevent directory traversal (e.g. ../../etc/passwd).
  const requestedPath = path.resolve(UPLOADS_ROOT, req.params[0]);
  if (!requestedPath.startsWith(UPLOADS_ROOT + path.sep) &&
      requestedPath !== UPLOADS_ROOT) {
    return res.status(400).json({ error: 'Invalid file path' });
  }

  if (!fs.existsSync(requestedPath)) {
    return res.status(404).json({ error: 'File not found' });
  }

  // Upload scanning: a stored file later matched to known malware is held or removed, and
  // every stored file is served so the browser cannot run it as a page.
  const fileSecurity = require('./services/fileSecurity');
  const ref = path.relative(UPLOADS_ROOT, requestedPath).split(path.sep).join('/');
  try {
    const status = await fileSecurity.storedStatus(req.db || app.locals.pool, 'uploads', ref);
    if (status !== 'ok') {
      return res.status(status === 'blocked' ? 410 : 423).json({ error: status === 'blocked'
        ? 'This file was removed after a security review.' : 'This file is being held for a security review.' });
    }
  } catch (err) {
    console.error('[uploads] scan status check failed:', err.message);
  }
  const ext = path.extname(requestedPath).toLowerCase();
  const mime = { '.pdf': 'application/pdf', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png' }[ext] || null;
  fileSecurity.safeDownloadHeaders(res, { fileName: path.basename(requestedPath), mime, inline: true });
  res.sendFile(requestedPath);
});

// Self-hosted installs: this process also serves the web app (in the cloud, Vercel serves it).
// Same headers Vercel gives the app's pages, and every page path falls back to index.html.
const WEB_DIR = (process.env.AC_WEB_DIR || '').trim();
if (WEB_DIR && fs.existsSync(path.join(WEB_DIR, 'index.html'))) {
  const pageHeaders = (res) => {
    res.removeHeader('Cross-Origin-Embedder-Policy');
    res.setHeader('Content-Security-Policy', "frame-ancestors 'self'");
  };
  app.use(express.static(WEB_DIR, {
    index: false,
    setHeaders: (res, file) => {
      pageHeaders(res);
      // Hashed build files never change; everything else is re-checked.
      res.setHeader('Cache-Control', /[\\/]static[\\/]/.test(file) ? 'public, max-age=31536000, immutable' : 'no-cache');
    },
  }));
  app.get(/^\/docs\/(api\/)?$/, (req, res, next) => {
    const f = path.join(WEB_DIR, req.path, 'index.html');
    if (!fs.existsSync(f)) return next();
    pageHeaders(res); res.setHeader('Cache-Control', 'no-cache'); res.sendFile(f);
  });
  app.get(/^\/(?!api\/|uploads\/|platform)[^.]*$/, (req, res) => {
    pageHeaders(res); res.setHeader('Cache-Control', 'no-cache');
    res.sendFile(path.join(WEB_DIR, 'index.html'));
  });
}

// Error handling middleware
app.use((err, req, res, next) => {
  // express.json() throws a SyntaxError for malformed request bodies.
  // Return 400 so clients get a useful signal rather than a generic 500.
  if (err instanceof SyntaxError && err.status === 400 && 'body' in err) {
    return res.status(400).json({ error: 'Invalid JSON in request body' });
  }
  // A refused cross-origin call is the caller's problem, not a server fault.
  if (err && err.status === 403 && /^CORS:/.test(err.message || '')) {
    return res.status(403).json({ error: 'Origin not allowed' });
  }

  console.error(err.stack);
  res.status(500).json({
    error: 'Internal server error',
    message: process.env.NODE_ENV === 'development' ? err.message : undefined
  });
});

// Start server
async function startServer() {
  console.log('========================================');
  console.log('AureonCare Backend Server Starting...');
  console.log('========================================');
  console.log(`Environment: ${process.env.NODE_ENV || 'development'}`);
  console.log(`Port: ${PORT}`);
  console.log(`Database: ${process.env.AC_DB_N || 'aureoncare'}@${process.env.AC_DB_H || 'localhost'}:${process.env.AC_DB_P || 5432}`);
  console.log('========================================\n');

  try {
    // Test database connection
    console.log('Testing database connection...');
    await pool.query('SELECT NOW()');
    console.log('✓ Database connected successfully');

    // Try to connect Redis (optional)
    let redisConnected = false;
    if (redisClient) {
      try {
        console.log('Attempting Redis connection...');
        await redisClient.connect();
        console.log('✓ Redis connected');
        redisConnected = true;
      } catch (redisError) {
        console.log('⚠️  Redis not available (continuing without cache)');
        console.log('   Redis error:', redisError.message);
      }
    } else {
      console.log('⚠️  Redis not configured (continuing without cache)');
    }

    // Self-hosted: read and check this installation's licence before taking requests,
    // and again every few minutes (it is how a licence's end date takes effect).
    if (process.env.AC_SELF_HOSTED === '1') {
      const lic = require('./services/selfHostedLicence');
      const s = await lic.installationStatus(pool, { fresh: true }).catch((e) => ({ state: 'error', message: e.message }));
      console.log(`✓ Licence: ${s.state} — ${s.message}`);
      // AureonCare Connect, if switched on: collect what waits for this server.
      await require('./services/connectClient').boot(pool).catch((e) => console.error('[connect] start failed:', e.message));
      setInterval(() => {
        lic.installationStatus(pool, { fresh: true })
          .then(() => require('./services/entitlements').invalidateEntitlements())
          .catch((e) => console.error('[licence] check failed:', e.message));
      }, 10 * 60 * 1000).unref();
    }

    // Start Archive Scheduler
    let stopScheduler = null;
    try {
      const { startScheduler } = require('./services/archiveScheduler');
      stopScheduler = startScheduler();
      console.log('✓ Archive scheduler started');
    } catch (schedulerError) {
      console.log('⚠️  Archive scheduler not started:', schedulerError.message);
    }

    // Start Express server
    // HOST: an installed server listens on this computer only (127.0.0.1); other computers
    // reach it over HTTPS through the desktop app. Unset (the cloud), it listens on all.
    app.listen(PORT, process.env.HOST || undefined, () => {
      console.log(`\n=================================`);
      console.log(`🚀 AureonCare Backend Server Running`);
      console.log(`=================================`);
      console.log(`🌐 URL: http://localhost:${PORT}`);
      console.log(`🗄️  Database: ${process.env.AC_DB_N}`);
      console.log(`⚡ Redis: ${redisConnected ? 'Connected' : 'Not available'}`);
      console.log(`📊 Environment: ${process.env.NODE_ENV || 'development'}`);
      console.log(`=================================\n`);
    });
  } catch (error) {
    console.error('\n========================================');
    console.error('❌ FAILED TO START SERVER');
    console.error('========================================');
    console.error('Error type:', error.constructor.name);
    console.error('Error message:', error.message);
    console.error('Error code:', error.code);

    if (error.code === 'ECONNREFUSED') {
      console.error('\n🔴 PostgreSQL Database Connection Failed');
      console.error('   - Make sure PostgreSQL is running');
      console.error('   - Check database credentials in .env file');
      console.error('   - Verify database exists and is accessible');
      console.error(`   - Connection string: ${process.env.AC_DB_U}@${process.env.AC_DB_H}:${process.env.AC_DB_P}/${process.env.AC_DB_N}`);
    }

    console.error('\nFull error stack:');
    console.error(error.stack);
    console.error('========================================\n');
    process.exit(1);
  }
}

// Graceful shutdown
process.on('SIGTERM', async () => {
  console.log('SIGTERM received, shutting down gracefully...');
  await pool.end();
  if (redisClient) {
    await redisClient.quit();
  }
  process.exit(0);
});

// Export app for Vercel serverless deployment.
// In local development, start the server normally.
if (process.env.VERCEL) {
  module.exports = app;
} else {
  startServer();
  module.exports = app;
}