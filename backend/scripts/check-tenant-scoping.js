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
//
// Run: node backend/scripts/check-tenant-scoping.js

const fs = require('fs');
const path = require('path');

const ROUTES = path.join(__dirname, '..', 'routes');
// The SEC-05 table lists live in the historical migrations (folded into the baseline).
const MIGRATIONS = path.join(__dirname, '..', 'migrations', 'history', 'global');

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
]);

// Tenant table set, parsed from the migrations that populate control.tenant_tables.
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
console.log(`SEC-05 tenant-scoping guard: OK (${TENANT.size} tenant tables; ${RAW_POOL_ALLOWLIST.size} allowlisted files).`);
process.exit(0);
