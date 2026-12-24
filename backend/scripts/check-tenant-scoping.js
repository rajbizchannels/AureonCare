#!/usr/bin/env node
// SEC-05 Model D — Step S9: static tenant-scoping guard (CI check).
//
// Fails (exit 1) when a route regresses tenant isolation:
//   A. Hardcodes a tenant schema in SQL (e.g. `tenant_default.patients`) — routes must
//      rely on search_path, never name a tenant schema.
//   B. Qualifies a tenant table with `public.` — pins it to public, bypassing the tenant
//      schema.
//   E. Runs SQL naming a tenant table, unqualified, on the raw shared pool imported with
//      require('../db') in a route or service: on that pool the search_path is public, which
//      holds no tenant tables, so the statement fails (or, worse, would land in the wrong
//      schema). Pass the request's req.db (or a tenant handle) instead.
//   C. Binds the request pool as the raw shared pool (`const pool = req.app.locals.pool;`
//      without the `req.db ||` fallback) in a file that is NOT an approved
//      identity/shared/control route — i.e. an unswept or new route touching tenant data.
//   E. Reads an UNQUALIFIED tenant table through a raw pool handle, in ANY file including
//      an allowlisted one. This is the isolation bug itself rather than a naming
//      convention: with no tenant search_path on the raw pool, the statement resolves to
//      the default tenant whoever the request belongs to. Held to a shrink-only ratchet.
//
// Run: node backend/scripts/check-tenant-scoping.js

const fs = require('fs');
const path = require('path');

const ROUTES = path.join(__dirname, '..', 'routes');
// Every migration, current and historical. Tenant tables are registered by whichever
// migration introduces them, not only by the two original SEC-05 ones.
const MIGRATIONS = path.join(__dirname, '..', 'migrations');

// Files allowed to use the raw shared pool: identity (public + practice_id scoping),
// global shared master data, and control-plane config. These do NOT route through a
// tenant schema by design.
const RAW_POOL_ALLOWLIST = new Set([
  'users.js', 'providers.js', 'auth.js',                 // identity plane
  'roles.js', 'permissions.js', 'medical-codes.js',      // shared RBAC / code master
  'medications.js', 'plans.js',                          // shared master / control
  'stripeSettings.js', 'stripeWebhook.js',               // control-plane billing config
  'platform.js',                                         // control-plane console: operates on control.* + explicit withTenant (break-glass)
  // Onboarding runs BEFORE a tenant exists (signup) or acts on global tables only
  // (invites: public.staff_invites, public.users, public.practices). Neither touches a
  // tenant table, and signup has no authenticated user to resolve a tenant from.
  'signup.js', 'invites.js',
  // Domain claims and join requests, the same onboarding plane as invites.js: every query
  // is on public.practice_domains, public.users, public.practices or public.join_requests
  // (verified: no tenant table is referenced), and POST /join runs before the person
  // belongs to any practice, so there is no tenant to resolve. The admin routes scope by
  // req.user.practiceId in SQL.
  'teamAccess.js',
  // ── Verified raw-pool-by-design (checked site by site; each either has no tenant handle
  // to use, or hands the pool to a service that resolves the tenant schema itself).
  // Every tenant table these files touch already goes through req.db.
  //
  // Bootstraps tenancy: the raw pool resolves the portal session and then BUILDS req.db
  // with makeTenantDb(), so req.db does not exist yet at that point.
  'calendar-sync.js',
  // Calls only the pool-only, control-plane half of services/stripeConnect.js
  // (status/startOnboarding/refresh/disconnect). That service takes (pool, db, ...) by
  // convention — raw pool for control.tenants and public.practices, a separate scoped
  // handle for tenant tables — and sets its own `SET LOCAL search_path` where it needs
  // one. Handing it req.db would break that contract.
  'cardPayments.js',
  // Raw pool serves public.specialties, public.practice_profile_photos and P.* services
  // that take an explicit schemaName; the one tenant table (`locations`) already goes
  // through req.db.
  'practiceProfile.js',
  // Reads only public.users and public.providers (both public-qualified) to decide who may
  // sign a note; the tenant tables (patients, sick_notes, sick_note_requests) go through
  // req.db behind needDb().
  'sickNotes.js',
  // Cross-tenant routing by design: resolveBookingSlug/tenantIdFor compare a slug's tenant
  // against the caller's, which a tenant-scoped handle could not do. The `appointments`
  // read in the same handler already uses req.db.
  'shortLinks.js',
  // Unauthenticated public page (/p/:slug): there is no req.user and so no req.db. It
  // resolves control.tenants itself and qualifies every tenant read with that schema.
  'publicProfile.js',
  // Signature-verified Stripe webhook mounted before the JSON parser: no authenticated
  // user, so no req.db. Touches public.practices only.
  'stripeConnectWebhook.js',
  // Admin WhatsApp settings; hands the raw pool to services/whatsapp*.js, which resolve
  // the schema themselves (current_schema()/withTenant) for tenant work.
  'whatsapp.js',
]);

// Tenant table set, parsed from EVERY migration that populates control.tenant_tables.
//
// This used to read two hardcoded filenames (064, 068) and take only the first INSERT
// block in each. Tables registered by later migrations — ai_*, camps, locations,
// sick_notes, form_submissions, clinical_images and some eighty more — were invisible to
// checks B and E, which therefore protected well under half the tenant set. Walk the tree
// instead, and take every insert block, because several migrations register tables in
// more than one statement.
function tenantTables() {
  const set = new Set();
  for (const f of ['064_sec05_template_schema.sql', '068_sec05_expand_tenant_set.sql']) {
    const p = path.join(MIGRATIONS, f);
    if (!fs.existsSync(p)) continue;
    const txt = fs.readFileSync(p, 'utf8');
    // INSERT INTO control.tenant_tables ... VALUES ('name', n), ...
    const m = txt.match(/tenant_tables[\s\S]*?VALUES([\s\S]*?);/i);
    if (m) for (const mm of m[1].matchAll(/\('([a-z_]+)'/g)) set.add(mm[1]);
  }
  // Later tenant tables: created by the per-tenant migrations (unqualified CREATE TABLE).
  for (const dir of [path.join(__dirname, '..', 'migrations', 'tenant'), path.join(__dirname, '..', 'migrations', 'history', 'tenant')]) {
    if (!fs.existsSync(dir)) continue;
    for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.sql'))) {
      const txt = fs.readFileSync(path.join(dir, f), 'utf8');
      for (const mm of txt.matchAll(/CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?([a-z_][a-z0-9_]*)\s*\(/gi)) set.add(mm[1].toLowerCase());
    }
  }
  return set;
}

// Pull the first argument of a `.query(` call: the SQL. Handles template literals and
// multi-line strings, which a line-by-line scan cannot see.
function sqlArgAt(src, open) {
  let depth = 0, quote = null, out = '';
  for (let i = open; i < src.length; i++) {
    const c = src[i];
    if (quote) { out += c; if (c === quote && src[i - 1] !== '\\') quote = null; continue; }
    if (c === '`' || c === "'" || c === '"') { quote = c; out += c; continue; }
    if (c === '(') { depth++; if (depth === 1) continue; }
    if (c === ')') { depth--; if (depth === 0) break; }
    out += c;
  }
  return out;
}

// E. The isolation bug itself: an UNQUALIFIED tenant table read through the raw shared
// pool. Under Model D an unqualified name resolves through search_path, and the raw pool
// carries no tenant search_path — so the statement lands in whatever the database default
// points at, today `tenant_default` (migration 066). It then reads and writes the DEFAULT
// tenant's rows whichever tenant the request actually belongs to. Check C cannot catch
// this: an allowlisted file is exempt from C altogether, which is exactly where these sites
// have been sitting.
//
// Migration 066 carried the guardrail "do not provision a SECOND tenant until the route
// query sweep is complete". Tenants are now provisioned per practice (signup.js,
// platform.js, stripeWebhook.js all call provisionTenant), so that guardrail no longer
// holds and each remaining site is a live cross-tenant read or write.
//
// RATCHET — counts may only ever SHRINK, and a file absent here may have none at all.
// Do not add entries or raise a number to make CI pass; fix the site instead.
const RAW_UNQUALIFIED_BASELINE = new Map([
  // Legacy pre-Connect payment handlers: handlePaymentIntentSucceeded / ...Failed /
  // handleChargeRefunded write `payments` and `billing_invoices` on the raw pool with no
  // tenant resolved, while the rest of this file correctly resolves one through
  // ledger.tenantForCustomer(). Patient card payments now arrive via Connect
  // (stripeConnectWebhook.js -> stripeConnect.recordCheckoutPayment), which does resolve
  // the schema. Fixing these means deciding whether they are obsolete or need the same
  // tenantForCustomer treatment — a payments-correctness call, not a mechanical rename.
  ['stripeWebhook.js', 7],
  // GET /features counts seats/usage against `patients` on the raw pool, so every practice
  // is measured against the default tenant's patient count.
  ['plans.js', 1],
]);

// D. Runtime DDL ratchet. Creating tables at request time is what caused the tenant
// shadowing bug fixed by migration 071 (a lazy CREATE under a tenant search_path makes
// an empty copy in the tenant schema and hides the real data). Schema changes belong in
// migrations. These files still contain legacy runtime DDL and are allowlisted; the list
// must only ever SHRINK as their DDL moves into migrations. New entries are not allowed.
// Now EMPTY: all legacy runtime DDL has moved into migrations
// (migrations/history/tenant/001_adopt_runtime_created_tables.sql and 072_global_runtime_ddl.sql).
// Do not add entries — schema changes belong in migrations.
const RUNTIME_DDL_ALLOWLIST = new Set([]);
const DDL_RE = /\b(CREATE\s+(TABLE|EXTENSION|INDEX|SCHEMA)|ALTER\s+TABLE|DROP\s+TABLE)\b/i;

const TENANT = tenantTables();
const violations = [];

// An empty set is how checks B and E stopped protecting anything when the migrations were
// reorganized into history/: the guard went on reporting OK over a set of nothing. Fail
// closed instead of failing open.
if (TENANT.size === 0) {
  console.error('SEC-05 tenant-scoping guard: found no tenant tables under '
    + path.relative(path.join(__dirname, '..'), MIGRATIONS)
    + '\nThe migration layout moved; checks B and E would silently protect nothing.');
  process.exit(1);
}

// Count, per file, the unqualified tenant-table reads made through a raw pool handle.
const rawUnqualified = new Map();

for (const file of fs.readdirSync(ROUTES).filter(f => f.endsWith('.js'))) {
  const src = fs.readFileSync(path.join(ROUTES, file), 'utf8');
  const lines = src.split('\n');

  lines.forEach((line, i) => {
    const n = i + 1;
    // A. hardcoded tenant schema
    if (/\btenant_[a-z0-9_]+\.\w/i.test(line) && !/\/\//.test(line.split('tenant_')[0])) {
      violations.push(`${file}:${n}  hardcoded tenant schema: ${line.trim().slice(0, 90)}`);
    }
    // B. public-qualified tenant table
    for (const t of TENANT) {
      const re = new RegExp(`\\bpublic\\.${t}\\b`);
      if (re.test(line)) {
        violations.push(`${file}:${n}  tenant table pinned to public.${t}: ${line.trim().slice(0, 80)}`);
        break;
      }
    }
  });

  // D. runtime DDL (ratchet — allowlist may only shrink)
  if (!RUNTIME_DDL_ALLOWLIST.has(file) && DDL_RE.test(src)) {
    lines.forEach((line, i) => {
      if (DDL_RE.test(line) && !/^\s*(\/\/|\*)/.test(line)) {
        violations.push(`${file}:${i + 1}  runtime DDL — move schema changes to a migration: ${line.trim().slice(0, 80)}`);
      }
    });
  }

  // C. raw shared-pool binding in a non-allowlisted route
  if (!RAW_POOL_ALLOWLIST.has(file)) {
    lines.forEach((line, i) => {
      // `raw-pool-ok: <reason>` on the line marks a handler whose raw-pool queries are all on
      // public/control tables (tenant data goes through req.db); the reason is required.
      if (/const\s+pool\s*=\s*req\.app\.locals\.pool\s*;/.test(line) && !/raw-pool-ok:\s*\S/.test(line)) {
        violations.push(`${file}:${i + 1}  raw pool binding (use \`req.db || req.app.locals.pool\`): ${line.trim()}`);
      }
    });
  }

  // E. unqualified tenant-table access through a raw pool handle. Runs on EVERY file,
  // allowlisted or not: this is the bug check C is too coarse to see.
  const rawHandles = new Set();
  for (const m of src.matchAll(/const\s+([A-Za-z_$][\w$]*)\s*=\s*req\.app\.locals\.pool\s*;/g)) rawHandles.add(m[1]);
  // A name bound WITH the req.db fallback is scoped — never count those.
  for (const m of src.matchAll(/const\s+([A-Za-z_$][\w$]*)\s*=\s*req\.db\s*\|\|\s*req\.app\.locals\.pool/g)) rawHandles.delete(m[1]);

  for (const handle of [...rawHandles, 'req.app.locals.pool']) {
    const re = new RegExp(`${handle.replace(/[.$]/g, '\\$&')}\\s*\\.\\s*query\\s*\\(`, 'g');
    for (const m of src.matchAll(re)) {
      const sql = sqlArgAt(src, m.index + m[0].length - 1);
      const hit = [...sql.matchAll(/\b(?:FROM|INTO|UPDATE|JOIN)\s+(?!public\.|control\.|information_schema\.|pg_)([a-z_][a-z0-9_]*)/gi)]
        .map((x) => x[1].toLowerCase()).find((t) => TENANT.has(t));
      if (!hit) continue;
      const n = src.slice(0, m.index).split('\n').length;
      if (!rawUnqualified.has(file)) rawUnqualified.set(file, []);
      rawUnqualified.get(file).push(
        `${file}:${n}  unqualified tenant table \`${hit}\` on the raw pool — resolves to the DEFAULT tenant, not the request's`);
    }
  }
}

// E. ratchet. A file may hold no more of these sites than its recorded baseline, and none
// at all if it is not listed. When a count drops, say so: the baseline should come down
// with it so the gain is locked in.
for (const [file, sites] of rawUnqualified) {
  const allowed = RAW_UNQUALIFIED_BASELINE.get(file) || 0;
  if (sites.length > allowed) {
    violations.push(...sites);
    violations.push(`${file}  ${sites.length} unqualified raw-pool tenant read(s), baseline ${allowed} — this ratchet may only shrink`);
  }
}
for (const [file, allowed] of RAW_UNQUALIFIED_BASELINE) {
  const found = (rawUnqualified.get(file) || []).length;
  if (found < allowed) {
    console.log(`SEC-05 note: ${file} now has ${found} unqualified raw-pool tenant read(s), below its baseline of ${allowed}.`);
    console.log('  Lower RAW_UNQUALIFIED_BASELINE in this script to lock that in.');
  }
}

// E. tenant-table SQL on the raw pool from require('../db'), in routes and services.
const RAW_REQUIRE = /const\s+(\w+)\s*=\s*require\(\s*['"](?:\.\.\/)+db['"]\s*\)/;
const SQL_TABLE = /\b(?:FROM|INTO|UPDATE|JOIN)\s+([a-z_][a-z0-9_]*)\b(?!\.)/gi;
for (const dir of [ROUTES, path.join(__dirname, '..', 'services')]) {
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : e.name.endsWith('.js') ? [path.join(d, e.name)] : []));
  for (const fp of walk(dir)) {
    const src = fs.readFileSync(fp, 'utf8');
    const m = src.match(RAW_REQUIRE);
    if (!m) continue;
    const name = m[1];
    const call = new RegExp(`\\b${name}\\.(query|connect)\\(`, 'g');
    for (const q of src.matchAll(call)) {
      const tail = src.slice(q.index, q.index + 800);
      const end = tail.search(/\)\s*;|\]\s*\)/);
      const stmt = end > 0 ? tail.slice(0, end) : tail;
      for (const t of stmt.matchAll(SQL_TABLE)) {
        if (TENANT.has(t[1].toLowerCase())) {
          const line = src.slice(0, q.index).split('\n').length;
          violations.push(`${path.relative(path.join(__dirname, '..'), fp)}:${line}  tenant table ${t[1]} queried on the raw pool (require('../db')); use the request's req.db`);
          break;
        }
      }
    }
  }
}

if (violations.length) {
  console.error(`SEC-05 tenant-scoping guard: ${violations.length} violation(s)\n`);
  for (const v of violations) console.error('  ' + v);
  console.error('\nFix: route tenant-table access through req.db, never hardcode/pin a schema.');
  process.exit(1);
}
const ratcheted = [...RAW_UNQUALIFIED_BASELINE.values()].reduce((a, b) => a + b, 0);
console.log(`SEC-05 tenant-scoping guard: OK (${TENANT.size} tenant tables; `
  + `${RAW_POOL_ALLOWLIST.size} allowlisted files; ${ratcheted} unqualified raw-pool read(s) still ratcheted).`);
process.exit(0);
