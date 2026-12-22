# SEC-05 — Multi-Tenant Data Isolation: Implementation Plan

> ## ⚠️ SUPERSEDED — this plan has been implemented
>
> **Status: Model D was chosen and shipped.** This document is kept for the design
> rationale in §0–§10 and for the audit trail. It is **no longer an accurate
> description of the system** — read §0.1 below for what actually exists, then treat
> the rest as history.
>
> The original text of this header read *"Plan for sign-off. Nothing in here is built
> yet."* That was true when written and is now wrong; it is corrected here rather than
> deleted, because the sign-off state is part of the record.
>
> **Current architecture:** [`ARCHITECTURE.md`](../engineering/ARCHITECTURE.md) §2 (Multi-Tenancy) and §3
> (Database Schema Topology).

**Original finding (High / P1, effort XL):** No route scopes PHI queries by an owning
clinic/org. Any authenticated user can read every clinic's patients and PHI. Filters are
by record id only, never by an owner tied to `req.user`.

---

## 0.1 What actually shipped (supersedes §0–§9)

**Model D — schema-per-tenant.** One Postgres schema per clinic, a shared `control`
schema as the control plane, and a golden `template` schema that new tenants are
stamped from. **Model C was not taken: no tenant isolation is enforced by Row-Level
Security.** Isolation is the schema boundary plus `search_path`, enforced in application
code and policed by CI — not by the database.

> The one `ENABLE ROW LEVEL SECURITY` in the tree is **not** Model C. Migration
> `133_push_devices.sql` enables RLS on `public.push_devices` and creates **no policy**,
> which denies all access to roles that neither own the table nor bypass RLS; paired with
> `REVOKE ALL ... FROM anon`, it exists to keep Supabase's PostgREST `anon` role out of a
> table the API only ever reaches through its own pool. No policy keyed on a tenant or
> practice exists on any PHI table, so a query that forgets its scoping is still
> unprotected by the database. `grep -riE 'CREATE POLICY' --include=*.sql` → 0 hits.

| Piece | Where |
|---|---|
| Control plane, template schema, provisioning, portal routing | `backend/migrations/063…074_sec05_*.sql` |
| Per-tenant fan-out migrations | `backend/migrations/tenant/001…003`, applied by `backend/run-tenant-migrations.js` |
| Tenant resolution (`users.practice_id` → `control.tenants` → `schema_name`) | `backend/services/tenantCatalog.js` (`resolveTenantForUser`, 60s cache) |
| Scoped handle `req.db` | `backend/db/requestTenantDb.js` (`makeTenantDb`) |
| Where `req.db` is attached | `middleware/auth.js:99`, `middleware/messagingAuth.js:130`, `routes/patient-portal.js:81` |
| Portal routing without a tenant context | `backend/utils/blindIndex.js` (HMAC-SHA256 + pepper) |
| Least-privilege DB role | `migrations/history/global/073_sec05_least_privilege_role.sql`, asserted by `scripts/check-db-role.js` |
| CI enforcement | `scripts/check-tenant-scoping.js`; `test/sec05/isolation.test.js` |

**One implementation note worth carrying forward:** `search_path` is set per *statement*,
inside a transaction, not once per connection. Supabase's transaction pooler can hand
consecutive statements to different backends, so a connection-level `search_path` is not
reliable. See `requestTenantDb.js`.

### The sweep is not finished

Of **107** route files, **86 use the tenant-scoped `req.db` and 91 still reference
`app.locals.pool` directly** — the two sets overlap, because a file can do both. Bare raw
bindings are held to an explicit `RAW_POOL_ALLOWLIST` in
`scripts/check-tenant-scoping.js` (identity plane, shared master data, control-plane
billing, onboarding, and routes verified raw-pool-by-design), and CI fails on anything new
that is not listed.

#### What the allowlist was hiding

Counting raw *bindings* measures a naming convention, not isolation. The bug that matters
is an **unqualified tenant table read through the raw pool**: with no tenant `search_path`
on that handle, the statement resolves to whatever the database default points at — today
`tenant_default`, set by migration 066 — so it reads and writes the *default* tenant's rows
whichever tenant the request belongs to. An allowlisted file is exempt from the binding
check entirely, so these sites were invisible.

Two defects were found and are now closed in the guard itself:

- **The tenant-table list was parsed from two hardcoded filenames** (064, 068), taking only
  the first `INSERT` block in each. Once the migrations were reorganized under
  `migrations/history/`, the guard still reported OK over a set it could no longer build
  properly: it knew **78** of the **167** registered tenant tables, leaving 89 — among them
  `clinical_images`, `dental_chart_entries`, `form_submissions` and `ai_phi_token_map` —
  outside the "pinned to `public.`" check. It now walks every migration and takes every
  insert block, and **fails closed** if the set ever comes back empty.
- **A new check (E)** flags unqualified tenant-table access through a raw pool handle in
  *every* file, allowlisted or not, held to a shrink-only ratchet.

**8 such sites remain**, recorded in `RAW_UNQUALIFIED_BASELINE`:

| Site | What it does |
|---|---|
| `stripeWebhook.js` (7) | Legacy pre-Connect handlers (`handlePaymentIntentSucceeded`, `...Failed`, `handleChargeRefunded`) write `payments` and `billing_invoices` on the raw pool with no tenant resolved, while the rest of the file correctly resolves one via `ledger.tenantForCustomer()`. Patient card payments now arrive through Connect (`stripeConnectWebhook.js` → `stripeConnect.recordCheckoutPayment`), which does resolve the schema. |
| `plans.js` (1) | `GET /features` counts seats and usage against `patients` on the raw pool, so every practice is measured against the default tenant's patient count. |

Fixing the Stripe sites is a payments-correctness decision rather than a mechanical
rename — whether those handlers are obsolete, or need the same `tenantForCustomer`
treatment — so they are recorded rather than rewritten.

> **Migration 066's guardrail no longer holds.** It said "do not provision a SECOND tenant
> until the route query sweep is complete", because un-swept routes lean on the database
> default `search_path`. Tenants are now provisioned per practice — `signup.js`,
> `platform.js` and `stripeWebhook.js` all call `provisionTenant` — so every remaining site
> above is a live cross-tenant read or write, not a latent one.

This is the live gap. §1's original framing — that there is no repository layer to
centralize a `WHERE`, and that this is why RLS was attractive — still applies to the
files that have not been converted. Anyone reducing the allowlist should start with the
table above, not with the binding count.

---

## 0. The decision that gates everything

The codebase was **built single-tenant**: `organization_settings` and `clinic_info` are
one-row singletons, and `clinicSettings.js` already assumes "the first `practices` row"
(`SELECT id FROM practices ORDER BY created_at ASC LIMIT 1`). A `practices` table exists,
but tenancy is **completely unenforced** — see §1.

Before any code, confirm the intended model:

| Option | What it means | When it's right | Cost |
|---|---|---|---|
| **A. Single-tenant per deployment** | Each clinic gets its own DB/instance. "Isolation" = deployment boundary. SEC-05 becomes: *guarantee* one practice per instance + a hard guard that rejects cross-practice data. | You sell/host one instance per clinic. | **S–M** |
| **B. Shared multi-tenant, app-enforced** | One DB, many practices. Every PHI query gains `WHERE practice_id = $me`. `practice_id` derived from `req.user`, never the client. | Multiple clinics share one deployment (SaaS). | **XL** |
| **C. Shared multi-tenant, DB-enforced (RLS)** | Option B **plus** Postgres Row-Level Security keyed on a per-request session variable, so isolation holds even if a query forgets its `WHERE`. | Same as B, but you want defense-in-depth for PHI/HIPAA. | **XL + ~15%** |

**Recommendation: C** if the product is genuinely SaaS (the safest posture for PHI); **A** if
each clinic is really its own instance (dramatically cheaper and the singletons suggest this
was the original intent). The rest of this plan details **B/C** since that's where the audit
risk lives; if you pick **A**, jump to §9.

---

## 1. Current state (grounded)

**Tenant primitive exists but is inert:**
- `practices` table — `schema.sql:2778` (`id uuid`, `name`, `plan_tier`, `country`, `timezone`).
- `practice_id uuid` (nullable, FK→`practices`) exists on **only 3 tables**: `patients`
  (`schema.sql:2426`), `appointments` (`:579`), `claims` (`:993`).
- It is **never populated from the authenticated user and never filtered on.** The only writer
  is `appointments.js`, which takes `practice_id` **from the request body** (untrusted) — so
  even that is not a security boundary. Effectively every `practice_id` is `NULL`.

**No user→tenant link:**
- `req.user` = `{ id, email, role, firstName, lastName }` (`middleware/auth.js:79`). No tenant.
- JWT carries `sub, role, email, tv` (`middleware/auth.js:33`). No tenant.
- `users.practice` is **free-text `varchar(255)`** (`schema.sql:3389`) — *not* a FK. Do not
  mistake it for the key. There is no `users.practice_id` and no `user_practices` join table.

**Scope of the change:**
- **~20 PHI-bearing tables** need scoping. 7 core ones have **no** `practice_id` today:
  `medical_records`, `prescriptions`, `lab_orders`, `diagnosis` **and** `diagnoses`
  (two overlapping tables — flag for cleanup), `payments`, `preapprovals`, `providers`. Plus
  satellites: `account_receivables`, `account_statements`, `account_journal_lines`, `denials`,
  `payment_postings`, `fhir_resources`, `patient_intake_forms`, `patient_portal_sessions`.
- **~490 raw `req.app.locals.pool.query()` calls across 55 route files. No repository/model
  layer** exists to centralize a `WHERE`. This is the crux of the effort and why RLS is
  attractive — it's the only way to *guarantee* coverage without touching all 490 sites.

**Highest-leakage surfaces (aggregate across all clinics today):**
- `routes/reports.js` — org-wide `COUNT/SUM` over appointments, patients, claims (no filter).
- `routes/search.js` — staff search spans the whole DB (comment even says "every patient in the practice").
- `routes/fhir.js` (`SELECT * FROM fhir_resources WHERE 1=1`), `routes/edi.js`, `routes/billing.js`.

**Backfill reality:** no reliable existing owner. Patient/claims INSERTs omit `practice_id`;
`users.practice` won't map cleanly. Existing data must be assigned to a **single default
practice**, then `NOT NULL` enforced going forward.

---

## 2. Target design

1. **Tenant key:** `practices.id (uuid)` is *the* tenant. Standardize on `practice_id` everywhere.
2. **User↔practice:**
   - Add `users.practice_id uuid REFERENCES practices(id)`.
   - Staff belonging to multiple clinics? If **yes**, add a `user_practices(user_id, practice_id, is_default)` join and an "active practice" concept (like `active_role`); if **no**, the single column suffices. *(Open question Q2.)*
3. **Propagation:** `practice_id` flows **auth → request → query**:
   - `authenticate` selects `practice_id`, puts it on `req.user.practiceId`, and (for multi-clinic) resolves the active practice.
   - `signToken` adds a `pid` claim; `authenticate` still re-reads from DB (never trust the claim alone for the boundary).
4. **Enforcement (two layers, defense-in-depth):**
   - **Layer 1 — DB RLS (the guarantee):** enable RLS on every PHI table; policy
     `USING (practice_id = current_setting('app.current_practice')::uuid)`. A per-request
     middleware runs `SET LOCAL app.current_practice = $req.user.practiceId` on the connection.
     Forgetting a `WHERE` then returns **zero rows** instead of leaking.
   - **Layer 2 — explicit `WHERE practice_id` + trusted INSERT default** on the hot read/write
     paths, so behavior is obvious in code and correct even outside a transaction.
5. **Writes:** `practice_id` on INSERT is **always** `req.user.practiceId`, never request body.
   Remove the client-supplied `practice_id` in `appointments.js`.

---

## 3. Phased rollout

Each phase is independently shippable and reversible. Order matters.

**Phase 0 — Decide & fixture (S)**
- Resolve §0 (A vs B vs C) and Q1–Q4.
- Add integration-test fixtures: two practices, users in each, PHI in each. A cross-tenant test
  ("user of practice A must get 0 rows / 403 for practice B's patient") that **fails today** and
  becomes the acceptance gate for every later phase.

**Phase 1 — Schema & backfill (M)**
- Migration: add `practice_id uuid` to the ~17 PHI tables lacking it; add `users.practice_id`
  (+ `user_practices` if multi-clinic).
- Backfill: create/choose one default practice; set `practice_id` on all existing PHI rows and
  users to it. Derive child rows from their parent where possible (e.g. `medical_records` ←
  `patients.practice_id`).
- Leave columns nullable in this phase (backfill first, enforce later).

**Phase 2 — Identity propagation (M)**
- `authenticate`/`optionalAuth`/`requireAdmin`: select + attach `req.user.practiceId`.
- Add `pid` to JWT (existing tokens without it: fall back to DB value — no forced logout).
- Add the per-request `SET LOCAL app.current_practice` middleware (no policies yet — no-op).

**Phase 3 — Enforcement layer 1: RLS (L)**
- Enable RLS + policies on all PHI tables. Backend DB role must be non-superuser and not
  `BYPASSRLS` (verify — superusers ignore RLS). Add a service/migration role exception for jobs.
- Run the full suite; the cross-tenant test must now pass DB-side.

**Phase 4 — Enforcement layer 2: explicit query scoping (L, the long pole)**
- Route-by-route, add `WHERE practice_id = $me` to reads and set `practice_id = req.user.practiceId`
  on writes. Prioritize by leakage: `reports.js` → `search.js` → `patients/appointments/claims/
  medical-records/prescriptions/lab-orders/diagnosis/payments` → `fhir/edi/billing/denials/
  payment-postings`.
- Make `practice_id` `NOT NULL` once each table's writers are converted.

**Phase 5 — Cross-cutting & exports (M)**
- Reports/search/FHIR/EDI: confirm every aggregate is scoped. These are the biggest breach risk.
- Patient portal: confirm portal queries are patient-scoped *and* practice-scoped.
- Admin/cross-practice reads (if any legitimately exist, e.g. a super-admin) get an explicit,
  audited bypass — never implicit.

**Phase 6 — Hardening & cleanup (S)**
- Resolve the duplicate `diagnosis`/`diagnoses` tables.
- Add a CI guard/lint that flags new `pool.query` on a PHI table without a practice predicate.
- Update FHIR/EDI export docs; add an audit-log entry on any cross-practice access.

---

## 4. Testing strategy
- **Cross-tenant matrix test** (the gate): for each PHI route, user-of-A requesting B's data →
  404/empty, never data. Runs in CI on every phase.
- **RLS unit tests:** with `app.current_practice` set to A, raw `SELECT * FROM patients` returns
  only A's rows.
- **Regression:** existing single-practice behavior unchanged (all data maps to the default practice).
- **Write-path tests:** INSERTs ignore client `practice_id` and stamp `req.user.practiceId`.

## 5. Risks & rollback
- **Silent over-scoping** (legit data vanishes) — mitigate with the backfill-to-default-practice
  and staged `NOT NULL`. Each phase reversible (RLS can be disabled per-table; explicit `WHERE`
  reverts per-route).
- **Superuser bypass** — the #1 RLS footgun; the app DB role must not be superuser/BYPASSRLS.
- **Background jobs / migrations** need a scoped or explicitly-bypassing role.
- **Reports performance** — add composite indexes leading with `practice_id`.
- **Token migration** — `pid` absent on old tokens handled by DB fallback (no mass logout).

## 6. Effort
- **Option A:** ~2–4 days (guard + single-practice invariant + tests).
- **Option B:** ~3–4 weeks (Phase 4 route sweep dominates).
- **Option C:** Option B + ~3–4 days for RLS. **Recommended for PHI.**

## 7. Open questions
- **Q1 (gating):** A, B, or C? Is the product SaaS-shared or instance-per-clinic?
- **Q2 — RESOLVED:** staff are isolated to one practice → single `users.practice_id NOT NULL`. See §10b.
- **Q3 — RESOLVED:** separate super-admin in the control plane (`control.operators`), no standing PHI
  access, PHI support via audited break-glass. See §10b.
- **Q4:** For the multi-tenant path, is a one-time backfill to a single default practice acceptable
  for all existing data (yes, per current single-tenant reality)?

---

## 8. Pros & cons of each isolation model

The industry names three patterns (AWS SaaS lens): **silo** (dedicated infra per tenant),
**bridge** (shared cluster, separated namespace per tenant), **pool** (fully shared, logical
isolation). Options A/B/C map onto these.

### A — Instance/DB per clinic (SILO)
**Pros:** Strongest isolation — a tenant is a physical boundary, so a forgotten `WHERE` cannot
leak across tenants. Per-tenant backup/restore, data residency, and even per-tenant encryption
keys are trivial. Noisy-neighbor and blast-radius contained. Easiest HIPAA story.
**Cons:** Cost and ops scale linearly with tenants (N databases/instances, N connection pools,
N monitoring targets). Cross-tenant analytics/reporting is hard. Onboarding a tenant = provision
infra. Fleet-wide app updates must fan out to N targets.

### B — Shared DB, app-enforced `practice_id` (POOL, app-only)
**Pros:** Cheapest infra (one DB). Trivial cross-tenant analytics. Simple provisioning (insert a
`practices` row). One migration run.
**Cons:** **Isolation is only as good as the weakest query** — a single missing `WHERE
practice_id` leaks PHI across clinics, and you have ~490 query sites to get right forever. Shared
blast radius (one bad migration/incident hits everyone). Per-tenant restore/residency is painful
(rows interleaved). Highest ongoing audit burden.

### C — Shared DB + RLS backstop (POOL, DB-enforced)
**Pros:** Same infra cost as B, but the database **guarantees** isolation even when a query forgets
its filter — the right posture for PHI. Cross-tenant analytics still easy (with an explicit
bypass role). Config is data, so app updates don't touch tenant data.
**Cons:** RLS footguns (superuser/BYPASSRLS ignore policies; every connection must `SET` the tenant
GUC). Shared blast radius remains. Per-tenant restore/residency still harder than silo.

### D — Schema-per-tenant (BRIDGE) — *the model that best delivers the ServiceNow/Okta/Microsoft **properties** on our stack (not their literal substrate — see §9)*
One Postgres cluster; a shared **control-plane** schema plus **one schema per tenant**
(`tenant_<uuid>`) holding all PHI/config tables. Connections set `search_path` to the tenant.
**Pros:** Strong isolation at the schema boundary (no cross-tenant `WHERE` to forget), yet one
cluster to run. Per-tenant backup/restore/export and per-tenant migration are natural. Cheaper
than silo, safer than pool. Best fit for "isolate each tenant, update the app centrally."
**Cons:** Migrations must **fan out across N schemas** (slower deploys; needs orchestration).
Connection/`search_path` management. Cross-tenant analytics needs a roll-up job. Postgres gets
unhappy with *very* large N (thousands) of schemas.

**Rule of thumb:** ≤ low-hundreds of clinics that want isolation without infra sprawl → **D
(schema-per-tenant)**. Strict residency/regulatory or very large tenants → **A (silo)**. Many
small tenants, analytics-heavy, willing to trust RLS → **C**.

---

## 9. The enterprise pattern: isolate tenants, update the app without touching their data

**Important accuracy note:** ServiceNow, Okta, and Microsoft do **not** all run schema-per-tenant
(D) — they use *different* isolation substrates. What they share is not the substrate but the set
of **invariants** below that decouple app releases from tenant state. The unifying principle is
**separate the *application* (code + baseline schema + default config) from the *tenant* (their
data + configuration overrides)**, then evolve the app under strict compatibility rules so a
rollout never rewrites tenant state.

**What each actually uses (substrate) vs. what's transferable (invariants):**
- **ServiceNow** — **instance-per-customer (silo, ≈ Model A):** each customer gets a dedicated app
  node + dedicated database; famously *single-tenant instances*, not shared multi-tenancy. The
  transferable part is its **metadata/config-as-data + upgrade three-way-merge** ("skip list",
  "Update Sets") that moves the baseline forward while preserving customer customizations.
- **Okta** — **pooled multi-tenant (≈ Model C):** shared platform, logical isolation by org/tenant
  id (subdomain boundary). Transferable part: config is data and schema changes are
  backward-compatible, so the shared platform updates continuously without touching tenant config.
- **Microsoft** — **mixed:** Entra ID (Azure AD) is **pooled** (tenant = logical security boundary,
  tenant id in every token); Dynamics 365 is **database-per-tenant**; M365/Exchange distribute
  tenants across databases. Transferable part: **ring/flight** progressive rollout and per-tenant
  version pinning.

So **Model D is our recommended way to get these vendors' *properties* (isolation + release-safe
config/data) on a single Postgres cluster — it is not a literal copy of any of their
architectures.** If the goal is to match ServiceNow specifically, that's **Model A**; to match
Okta/Entra, that's **Model C**. The five invariants below are what all of them rely on, and they
apply to A, C, and D alike.

**The five invariants that make "push an update without impacting tenant data" true** — adopt all
five regardless of A/C/D:

1. **Config-as-data, layered.** No tenant customization lives in code. Effective setting =
   `tenant_override ?? shipped_baseline`. Shipping a new default changes the baseline row; the
   tenant's override is a *different* row and is never overwritten. (AureonCare already leans this
   way — `clinic_info`, `organization_settings`, `clinicSettings.js` — but as singletons; they'd
   become per-tenant with a baseline layer.)
2. **Expand/contract (backward-compatible) migrations.** Every schema change is additive and
   reversible in two deploys: *expand* (add column/table, backfill, dual-write) → ship code that
   uses it → *contract* (drop the old) only after all code/tenants are upgraded. Old and new code
   must both work mid-rollout. **Never** a destructive migration in the same release that needs it.
3. **Idempotent, versioned, per-tenant migration tracking.** A `schema_migrations` table *per
   tenant schema* (D) or per DB (A) records applied versions; the runner is safe to re-run and
   applies only what's missing. This is what lets a lagging tenant catch up cleanly.
4. **Tenant data & config are never in a migration's payload.** Migrations change *structure and
   shipped baselines*, never tenant rows (except mechanical backfills). Tenant data moves only via
   the app, backup/restore, or export — so an app update is pure code + structure.
5. **Progressive rollout + per-tenant version pin (rings/flights).** Deploy code to a canary ring
   of tenants, then waves. A control-plane column pins each tenant's app/schema version so you can
   hold or roll back one tenant without touching others.

### Recommended concrete architecture for AureonCare — schema-per-tenant (D) with a control plane

```
Postgres cluster
├── control  (control-plane schema)
│   ├── tenants(id, slug, schema_name, app_version, status, region, created_at)
│   ├── plans / subscription baseline
│   └── config_baseline(key, value)        -- shipped defaults (versioned with the app)
├── template (golden schema: all PHI/config tables, no data)   -- the "baseline app schema"
├── tenant_<uuidA>   -- clone of template; this clinic's PHI + config_override table
├── tenant_<uuidB>
└── ...
```

- **Tenant context:** `authenticate` resolves the tenant from the user, and a per-request
  middleware sets `SET search_path TO tenant_<id>, control` on the pooled connection (reset on
  release). All existing raw SQL then hits the right tenant **without adding `WHERE practice_id`
  to 490 queries** — the schema boundary does it. (Keep RLS off; the schema is the boundary.)
- **Config layering:** `control.config_baseline` holds shipped defaults; each tenant schema has a
  `config_override` table. App reads `COALESCE(override, baseline)`. App updates rewrite the
  baseline; overrides are untouched — the ServiceNow-style guarantee.
- **Migrations:** a deploy step enumerates `control.tenants` and applies pending versioned
  migrations to **each** tenant schema + the template, tracked per schema, idempotent, isolated
  per tenant (one tenant's failure doesn't block others; it's flagged and retried).
- **Provisioning:** create tenant = `CREATE SCHEMA tenant_x` from the template + a `tenants` row.
  **Deprovisioning/export/residency** = operate on one schema (dump/drop) — clean and per-tenant.

### Implementation steps (D)

**S1. Control plane (M).** Add the `control` schema: `tenants`, `config_baseline`, plan tables.
Seed one tenant for the current data ("default clinic").

**S2. Golden template (M).** Script that builds `template` from the current PHI/config tables
(minus data). This becomes the versioned baseline app schema. Add a per-schema `schema_migrations`
table.

**S3. Tenant-context middleware (M).** Resolve tenant from `req.user`; `SET search_path` per
request on the connection; guarantee reset on release (pool `afterCreate`/release hook). Add a
"no tenant resolved → refuse" guard. Put `tenantId` on `req.user` and a `tid` JWT claim (DB
fallback for old tokens).

**S4. Migrate existing data into `tenant_default` (M).** Move current rows out of `public` into the
default tenant schema (rename/relocate), leaving `control` + `template` in shared space. Validate
row counts; this is the one-time cutover.

**S5. Migration fan-out runner (L).** Replace the single `run-migrations.js` with a runner that
loops `control.tenants` + `template`, applying expand/contract migrations per schema with
per-tenant tracking, idempotent, failure-isolated, and logged. Wire into deploy/CI.

**S6. Config layering (M).** Introduce `config_baseline` (shipped) + per-tenant `config_override`;
refactor `clinicSettings.js`/`organization_settings` reads to `COALESCE(override, baseline)`.

**S7. Provisioning API + rollout rings (M).** Endpoint/job to create/suspend/export a tenant
(schema clone/dump/drop). Add `app_version` per tenant + a ring/canary deploy flow.

**S8. Backup/restore & residency (S–M).** Per-tenant `pg_dump`/restore; document per-schema export
for data-subject/residency requests.

**S9. Cross-tenant guards & tests (M).** Cross-tenant test (user of A cannot reach B) — now enforced
by `search_path`. CI check that no query hardcodes a schema. Super-admin cross-tenant access via an
explicit, audited path only.

**Effort (D):** ~4–6 weeks. More than C up front (control plane + fan-out runner + cutover), but it
buys true per-tenant isolation, per-tenant migration/restore, and the clean "update the app without
touching tenant data" property you asked for. **A** is cheaper if instance-per-clinic is acceptable;
**C** is cheaper if you accept shared-DB pooling with RLS.

### Quick chooser
- Want the **ServiceNow/Okta/Microsoft property** (isolated tenants, central app updates, config &
  data untouched by releases) with manageable ops → **D (schema-per-tenant) + the five invariants.**
- Regulatory/residency-driven, few large tenants, budget for infra → **A (silo).**
- Many small tenants, analytics-first, trust RLS discipline → **C (pool + RLS).**
- The **five invariants in §9 apply to all of them** — they're what decouple app releases from
  tenant state.

---

---

## 10b. Control-plane management & the super-admin model (resolves Q2, Q3)

**Q2 resolved — staff are isolated to one practice.** One user belongs to exactly one tenant:
`users.practice_id uuid NOT NULL REFERENCES practices(id)` (the tenant), carried in the JWT as a
`tid` claim and used by the S3 middleware to set `search_path`. No `user_practices` join, no
active-practice switch.

**Two separate planes — the core isolation principle:**

| | Data plane (tenant apps) | Control plane (central console) |
|---|---|---|
| Who | Clinic staff — tenant `admin`, doctor, etc. | Platform operators (super admins) |
| Scope | Only their own tenant schema | The `control` schema across all tenants |
| Identity | `users` (has `practice_id`) | **Separate** `control.operators` table |
| PHI access | Within their tenant | **None by default** — break-glass only |
| Surface | Existing app (`/api/*`) | Separate console (`/api/platform/*`) |

**Critical rule:** a tenant admin can NEVER become a super admin. Super admin is *not*
`users.role='admin'` — it is a different principal type in a different table (`control.operators`),
so there is no escalation path from inside a tenant.

**Q3 resolved — yes, a super admin exists, but minimized and audited:**
- **Manages (never PHI by default):** tenant lifecycle (create via `control.provision_schema` from
  S2; suspend/resume via a status flag; offboard/export via per-schema `pg_dump`; delete);
  subscriptions & billing (plan tier, seats, billing status, entitlements); rollout control
  (per-tenant `app_version`/`schema_version` pinning, ring assignment, trigger the S5 fan-out, view
  `migration_status`); observability.
- **Cannot silently read PHI.** Support access is a **break-glass session**: time-boxed,
  justification-required, sets `search_path` to one tenant, every action written to an immutable
  `control.audit_log` (ideally tenant-visible). This is the HIPAA-defensible posture.

**Subscriptions:** move from today's single-tenant billing (`subscription_plans`,
`organization_settings.current_plan_id`, Stripe webhook) to the control plane — one Stripe customer
per tenant; the webhook updates `control.subscriptions.status`; plan enforcement (`planFeatures.js`)
reads the tenant's entitlement from the control plane. A past-due status can flip a tenant to
read-only.

**Added build steps:**
- **S10 — Control-plane console:** `control.operators` (+ MFA), `requirePlatformAdmin` middleware,
  `/api/platform/*` (or a separate service), tenant CRUD/suspend/export wired to
  `control.provision_schema`, `control.audit_log`, break-glass support sessions.
- **S11 — Subscriptions & entitlements:** `control.subscriptions` / `control.plans`, per-tenant
  Stripe, entitlement-based plan enforcement.

---

## 10c. Resolved data decisions (table triage) — see the Table Triage sheets of SEC-05_MultiTenancy.xlsx

All 93 tables classified: **78 TENANT** (move to tenant schema), **5 IDENTITY** (stay in
public, scope by `practice_id`), **7 SHARED** (global master data), **3 CONTROL** (control
plane). Review items resolved:

- **Integration credentials** (`backup_provider_settings`, `vendor_integration_settings`,
  `telehealth_provider_settings`): the OAuth **client id/secret (CID/CSK) are global** (one
  app registration per provider, in env/control) — but the **signed-in account, tokens, and
  per-practice settings are TENANT** (these `*_settings` tables move to the tenant schema).
- **`audit_logs` → TENANT** (per-tenant clinical audit). Super-admin auditing uses a
  **separate `control.audit_log`** for platform actions (tenant create/suspend, subscription
  changes, break-glass — immutable, always visible to the super-admin). Reading a tenant's
  audit is done via **break-glass** (time-boxed, justification-required session into that one
  schema; the read is itself logged to `control.audit_log`) or an explicit, audited
  **cross-tenant roll-up** — never a silent global read.
- **`insurance_payers`, `pharmacies`, `laboratories`, `service_categories` → TENANT**
  (per-practice lists), not global directories.
- **IDENTITY** (`users`, `user_roles`, `user_role_history`, `providers`, `social_auth`) stays
  in `public`; `users` gets explicit `WHERE practice_id = req.user.practiceId` (staff isolation).
- **SHARED** (`medical_codes`, `medications`, `drug_interactions`, `medication_alternatives`,
  `roles`, `permissions`, `role_permissions`) stays global. Per-practice custom RBAC already
  lives in the tenant `*_role_permissions` tables.

Next execution: expand `control.tenant_tables` to the 78-table set → rebuild `template` →
cutover migration (reuse S4/S5) → sweep those routes to `req.db` → scope IDENTITY by
`practice_id`.

---

## 10. Per-tenant feature/patch rollout under Model D

The golden rule: **one codebase, one deployed version for everyone; per-tenant differences come
from flags + config, never from divergent code.** A release moves along **two independent tracks**:

- **Track 1 — App code (stateless):** built once, deployed once to the shared app tier. Every
  tenant runs the same binary. New behavior ships **dark** (feature-flag off).
- **Track 2 — Schema migrations (per-tenant DDL):** a deploy *job* fans out across every tenant
  schema + the `template`. This is the only thing that is genuinely "per tenant."

Per-tenant *rollout* then happens by **flipping flags/config per tenant**, not by redeploying.

### The canonical release sequence (expand → deploy dark → enable per tenant → contract)

```
1. EXPAND (DB, backward-compatible)
   Migration job loops control.tenants + template, applies the ADDITIVE change
   (add nullable column/table, backfill in batches). Old code still works.
   Per-tenant tracking in tenant_<id>.schema_migrations → idempotent & resumable.

2. DEPLOY CODE (dark)
   Ship the new app version to the shared tier. New code paths gated behind a
   feature flag defaulting OFF. Because the schema already expanded, new code that
   reads the new column is safe; the flag keeps behavior identical until enabled.

3. ENABLE PER TENANT (ring rollout) ← this is "per-tenant rollout"
   Flip the flag per tenant in waves: canary → ring 1 → ring 2 → GA.
   Flag/threshold state lives in control.tenants / per-tenant config_override.
   Monitor each wave; hold or roll a tenant back by flipping its flag OFF — no deploy.

4. CONTRACT (a LATER release)
   Once all tenants are enabled and stable, a subsequent migration drops the old
   column/table. Never in the same release that introduced the feature.
```

### The migration fan-out runner (Track 2 mechanics)
- Runs as a **deploy step / job, off the request path** — never during a web request.
- Enumerates `control.tenants` (+ `template`) and, **per schema**, applies only the migrations
  missing from that schema's `schema_migrations` table → **idempotent, resumable**.
- **Failure isolation:** each tenant migrates in its own transaction; if tenant B fails, A and C
  still complete. B is flagged in `control.tenants.migration_status`, retried, and simply stays on
  the old (still-compatible) behavior until fixed — the fleet is not blocked.
- **Concurrency:** sequential for small N; bounded concurrency (e.g. 10 at a time) or sharded
  workers for larger N. `template` is migrated too, so **newly provisioned tenants start current**.
- **Lock safety:** use non-blocking patterns on tenant PHI tables — `ADD COLUMN` nullable then
  batched backfill, `CREATE INDEX CONCURRENTLY` — so a migration never long-locks a live clinic.

### Per-tenant version pinning (lagging or leading tenants)
- `control.tenants` carries `app_version` / `schema_version` per tenant. A regulated clinic can be
  **pinned** to validate a release before adopting it; a canary can lead.
- Because **expand/contract keeps old and new schema/code compatible across the pinned range**, one
  shared code tier serves a mix of tenant schema versions simultaneously. The runner only advances
  tenants eligible for the target version.

### Rollback (fast, and usually per-tenant)
- **Feature rollback:** flip the tenant's flag OFF — instant, no deploy, no data change.
- **Code rollback:** redeploy the previous app artifact for everyone — safe because expand
  migrations are non-destructive (old code ignores the new column).
- **Schema rollback:** rarely needed (expand is additive; contract is deferred until certain).

### Config & customization safety (the ServiceNow property, restated operationally)
- Migrations only ever touch **structure** and **`control.config_baseline`** (shipped defaults).
  A tenant's `config_override` rows are **never in a migration payload**, so a patch cannot
  overwrite tenant customizations. Effective config = `COALESCE(override, baseline)` — a new
  default lands in `baseline`; the tenant's override persists untouched.

### One-tenant patch / hotfix
- **Config or data fix for a single clinic:** run a scoped script against that **one schema**, or
  flip its flag — trivial because the tenant is a schema boundary.
- **Code hotfix for one clinic:** do **not** fork code per tenant (that destroys the single-codebase
  benefit). Gate it behind a flag and enable it for that one tenant (a "ring of one").

### What to build to support this (extends §9 steps)
- **S5 (migration fan-out runner)** already covers Track 2 — add `migration_status` + per-tenant
  version columns and bounded concurrency.
- **New: feature-flag service** keyed by tenant (a `control.feature_flags(tenant_id, flag, state)`
  table + a cached `isEnabled(tenantId, flag)` helper) to drive Track 1's per-tenant enablement.
- **New: rollout orchestration** — a small runbook/CLI to advance rings, hold, and roll back by
  tenant, plus per-tenant deploy/health dashboards.

---

*Originally prepared for review: §0/§8 choose the model; §9 details the enterprise
"isolate + update-safely" pattern; §10 details per-tenant feature/patch rollout under
Model D.*

**Outcome:** Model D was signed off and built. §9's S1–S5 steps and §10's per-tenant
rollout are reflected in the shipped control plane, the `template` schema and the tenant
migration fan-out runner. The cross-tenant test the plan asked to build behind now exists
and gates CI (`backend/test/sec05/isolation.test.js`).

**Still open:** the 8 unqualified raw-pool tenant reads in §0.1 — 7 in `stripeWebhook.js`,
1 in `plans.js` — each a live cross-tenant read or write now that tenants are provisioned
per practice. They are pinned by a shrink-only ratchet in
`scripts/check-tenant-scoping.js`, so no new ones can appear, but the existing ones need
a decision on the legacy Stripe payment handlers. The broader `app.locals.pool` count (91
of 107 route files) is *not* itself the gap: most of that use is verified
raw-pool-by-design. Closing the ratchet is the remaining SEC-05 work; everything else in
this plan is done. See `docs/engineering/ARCHITECTURE.md` §2 for the current-state view.
