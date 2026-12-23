# AureonCare — Security Remediation Deployment & Verification Checklist

Covers everything needed to put the security work (SEC-01…SEC-26) into an environment.
**The order matters** — two steps are breaking if skipped, and they are marked ⚠️.

Nothing here changes application behaviour for a single-tenant install *except* where
noted; the multi-tenant machinery stays dormant until a second tenant is provisioned.

---

## 0. Before you start

- [ ] **Take a database backup.** Migration `066`/`068` relocate ~78 live tables between
      schemas. It is fast (a catalog operation) but it is not something to do untested.
- [ ] **Rehearse on a copy of production first.** The full chain is idempotent and has been
      verified on Postgres 16, but your data is not the test data.
- [ ] Confirm you can roll back: know your restore procedure before step 2.

---

## 1. Generate and store secrets

Generate each with `openssl rand -base64 48` and store in your secret manager — **not** in
the repo, and (for `AC_MSG_KEY`) **not** alongside the backups it protects.

| Variable | Purpose | If unset |
|---|---|---|
| `AC_MSG_KEY` | Encrypts PHI backups (SEC-26) and messages | Derived from `AC_TK_S` — rotating `AC_TK_S` would then make existing backups **unrecoverable** |
| `AC_PLAT_S` | Signs super-admin console tokens (SEC-10/S10) | `/api/platform/*` returns 503; rest of the app unaffected |
| `AC_IDX_K` | Blind-index pepper for portal tenant routing (SEC-05) | Portal **password** login only searches the default practice — patients of every other practice get "Invalid credentials" |
| `AC_RD_H` (+ `AC_RD_P`, `AC_RD_W`) or `AC_RD_URL` | Shared rate limits and send quotas (SEC-21/24) | Limits and quotas are **per instance** — much weaker on Vercel |

Not secrets, but new in this release:

| Variable | Purpose | Default |
|---|---|---|
| `AC_PW_BREACH_CHECK` | Refuse new passwords found in public breach lists (SEC-12), via the Have I Been Pwned range API — only the first 5 hex characters of the password's SHA-1 leave the server. Needs outbound HTTPS to `api.pwnedpasswords.com`. If unreachable, the password is **accepted** and a warning logged. | `true`; set `false` for an air-gapped install |
| `AC_PW_BREACH_TIMEOUT_MS` | How long to wait for that API before failing open | `2000` |

- [ ] `AC_MSG_KEY` set **and escrowed separately from backups**
- [ ] `AC_PLAT_S` set (≥32 bytes)
- [ ] `AC_IDX_K` set (≥32 bytes)
- [ ] Redis configured
- [ ] Existing `AC_TK_S` confirmed ≥32 bytes (the app **refuses to boot** otherwise — SEC-10)

---

## 2. ⚠️ Run migrations — BEFORE deploying the new code

Routes no longer create their own tables (SEC-05). Deploying the code first would 500 any
feature whose table is missing.

**On your existing database, run `--adopt` first — once, ever.** The runner now keeps a
ledger (`public.schema_migrations`). Your database predates it, so the runner cannot tell
which of the 92 files it has already had, and it refuses to guess:

```bash
node backend/run-migrations.js --adopt   # records the current file set as applied,
                                         # executing NOTHING. One-time, existing DBs only.
```

Then, and on every deploy after:

```bash
node backend/run-migrations.js          # global: public + control — applies only what is new
node backend/run-tenant-migrations.js   # fans the tenant/*.sql set (001-011) out to
                                        # every tenant schema and the golden `template`
```

Add `--dry-run` to either to see what would run without touching anything.

> **Tenant migrations are not optional.** `run-migrations.js` only touches `public` and
> `control`. Skipping `run-tenant-migrations.js` leaves per-tenant tables behind — and
> tenant/003 in particular is what makes it possible to delete a user at all: without it,
> the `ON DELETE SET NULL` on `audit_logs.user_id` tries to rewrite a table that
> tenant/002 made append-only, and the deletion fails with
> `P0001: audit_logs is append-only`.
>
> **Do not paste `migrations/tenant/*.sql` into a SQL editor.** Those files use
> *unqualified* table names because the runner sets `search_path` per tenant before each
> one. Run directly, `audit_logs` resolves against `public` where it does not exist and you
> get `ERROR: 42P01: relation "audit_logs" does not exist` — which describes how they were
> run, not the migrations. Without node, use
> `backend/migrations/history/manual-applied/apply-tenant-migrations.sql`, which does the per-schema loop
> itself.

- [ ] `--adopt` run exactly once on the existing database (skip on a brand-new one)
- [ ] Global migrations complete without error
- [ ] Tenant fan-out reports `N/N schema(s) up to date; 0 failed`
- [ ] Check the `071` output: a `WARNING … manual reconciliation required` means a table
      exists in **both** `public` and `tenant_default` with data in each — reconcile before
      continuing (the migration deliberately does not guess)

### On an empty database

`node backend/run-migrations.js` handles it with no extra flags: it detects that
`public.users` is absent, restores `migrations/baseline/000_baseline.sql`, records the
superseded historical files listed in `baseline/contains.txt` as already-contained, and
applies the rest.

The historical chain is **not** replayable from empty and was never meant to be — several
early files open with `DROP TABLE … CASCADE` and rebuild tables in their old integer-keyed
shape, which is why they are skipped rather than run. Verified end to end: a clean
Postgres 16 through `migrate` → `migrate:tenants` → `check:tenant-scoping` → the SEC-05
isolation suite (10/10) → the app booting and a platform login succeeding.

---

### What this release adds to the migration run

Five global migrations and three tenant migrations, on top of everything above:

| Migration | What it does | Needed before |
|---|---|---|
| `086_subscription_change_accounting.sql` | `actor_type`/`actor_label` on `control.audit_log`, `entry_kind` on `control.billing_events`, `current_period_start` on `control.subscriptions` | a practice admin changes their own plan — the audit write names them, and without the column it is a 500 |
| `tenant/010_ai_integrations.sql` + `087` | the AI tables, then their registration for new tenants | any `/api/ai/*` call |
| `tenant/011_module_permissions.sql` + `088` | `module_permissions`, and its registration | the Roles & Permissions screen |
| `089_public_booking_routing.sql` | `control.booking_slug_route`: maps a public booking link to its practice, backfilled from existing links (SEC-30). Booking links become unique **across** practices; a collision is reported as a WARNING in the migration output and that link stays unreachable until renamed | the public booking page `/book/<slug>` — without it every anonymous booking call fails |
| `tenant/012_portal_invites.sql` + `090` | `portal_invites` in each practice's schema, and `control.portal_invite_route` (token hash → practice only; no patient identifier in the shared plane), plus registration for new practices | the **Invite to portal** button on a patient's record and the `/portal/activate` link the patient opens. The invitation email links to `FRONTEND_URL`, so make sure it is the public address of the app |

Both halves of each pair matter and the order is the usual one: the global runner
registers a table in `control.tenant_tables` so newly provisioned tenants inherit it; the
tenant runner creates it in `template` and in every existing schema. Run `migrate` then
`migrate:tenants`, as always.

Until `088` + `tenant/011` have run, permissions fall back to the built-in role defaults —
the same behaviour as before the feature existed — so the gap is safe. Until `086` has
run, a self-serve plan change fails outright.

`backend/migrations/history/manual-applied/apply-module-permissions.sql` carries both halves of the
permissions pair for an operator who cannot run node against the database; the other
manual scripts are listed in `backend/scripts/manual/README.md`.

### Timezone-sensitive data

`db.js` now returns `timestamp without time zone` and `date` as the characters Postgres
holds, rather than letting node-postgres turn them into a JS `Date` that `res.json()` then
serialises as a UTC instant. That conversion was shifting appointment times by the
server/browser offset (a 6 PM booking listed as 7 PM) and moving dates of birth by a day
for anyone behind UTC. `timestamptz` is untouched and still returns a `Date`, because that
type genuinely is an instant.

Nothing to run — it is a code change — but it is worth knowing when reading any stored
timestamp, and `npm run test:endpoints` asserts the wall-clock behaviour end to end.

## 3. Deploy the application

- [ ] Deploy backend + frontend
- [ ] ⚠️ **Restart the API.** Migration `066` changes the database default `search_path`;
      pooled connections opened before it will not pick that up.
- [ ] Frontend build has real values for `REACT_APP_GG_CID` / `REACT_APP_MS_CID` —
      a stale build silently keeps the `YOUR_..._CLIENT_ID` placeholders and OAuth fails
- [ ] `REACT_APP_GG_CID` **equals** `AC_GG_CID` (a code issued to one client cannot be
      redeemed by another)

---

## 4. Switch to the least-privilege database role

Until this is done, the app runs as a superuser and **every database-side control is
inert** — REVOKE, grants and RLS are all bypassed.

```sql
ALTER ROLE aureoncare_app WITH PASSWORD '<from your secret manager>';
```

- [ ] Password set on the role created by migration `073`
- [ ] Point the app at that role. **If `AC_PG_URI` is set it overrides every `AC_DB_*`
      variable**, so change the user and password *inside the connection string* (on
      Supabase's pooler the user is usually written `aureoncare_app.<project-ref>`).
      Otherwise set `AC_DB_U=aureoncare_app`, `AC_DB_W=<password>`.
- [ ] Keep the owner/admin connection string out of the app's environment — only the
      migration runners use it (the app role is refused DDL by design)
- [ ] Restart / redeploy the API
- [ ] Verify: `npm run check:db-role` → exits 0 (non-superuser, DDL refused). It uses the
      app's own connection (`AC_PG_URI` or `AC_DB_*`) and prints which one it checked.

---

## 5. Verification

```bash
npm run check:tenant-scoping   # static: no route bypasses tenant isolation
npm run check:db-role          # app connects as a non-superuser, DDL refused
npm run test:sec05             # cross-tenant isolation suite (needs a disposable Postgres)
```

- [ ] All three pass
- [ ] Add `check:tenant-scoping` and the SEC-05 job as **required** CI checks (already in
      `.github/workflows/ci.yml`)

Smoke tests in the running app:

- [ ] Staff login works; DevTools → Application → Session Storage shows **no `token`**
      (SEC-15: the session is now an HttpOnly cookie)
- [ ] Patient list, a patient record, and a medical record all load
- [ ] User Management lists users (only your practice's)
- [ ] Inventory and Accounts roles/permissions render

---

## 6. OAuth — provider console then cut-over

**Google**
- [ ] The login redirect URI is registered on the same client as `AC_GG_CID`

**Microsoft**
- [ ] ⚠️ Register `https://<your-frontend-origin>/ms-oauth-callback.html` under the
      **Web** platform — *not* "Single-page application". Azure refuses a client secret for
      SPA-registered redirect URIs, and the code is redeemed with the secret.

Then test **before** locking anything down:
- [ ] Google sign-in works (staff **and** patient portal)
- [ ] Microsoft sign-in works with a **work/school** account
- [ ] Microsoft sign-in works with a **personal** Microsoft account
- [ ] An existing social user (created before this work) can still sign in

Only once all four pass:
- [ ] Set `AC_DISABLE_LEGACY_SOCIAL_TOKEN=true` and redeploy. This is the step that closes
      SEC-20: every route that accepted a provider access token posted by the browser
      answers 410 — `/api/auth/social-login`,
      `/api/auth/link-social-account`, `/api/patient-portal/login` (with a token) and
      `/api/patient-portal/:id/link-social`. The code-exchange routes keep working.

---

## 7. Optional hardening cleanups

- [ ] `node backend/scripts/deprecate-oauth-credentials.js` (report), then `--apply` to
      clear OAuth secrets stored in per-tenant rows. It only clears providers whose env
      credentials are present, so it cannot break a live integration.
- [ ] Confirm the backup path: run a backup, download the file, and check it is an
      `aureoncare-encrypted-backup` envelope with no readable PHI.

---

## 8. Before onboarding a SECOND tenant

The isolation machinery is complete, but these are worth confirming deliberately:

- [ ] `AC_IDX_K` is set (otherwise portal password logins only search the default tenant)
- [ ] **Backfill the portal identity index** with the same `AC_IDX_K` the app uses:
      `npm run backfill:portal-identities -- --dry-run`, then without `--dry-run`.
      Patients whose portal was enabled before the key existed have no entry, so their
      login searches only the default practice and fails — and it cannot repair itself.
      Safe to re-run.
- [ ] Backfill portal session routes for existing sessions, or accept that current portal
      users are re-routed to the default tenant until they sign in again
- [ ] Run `npm run test:sec05` against a copy that has two tenants provisioned

---

# Self-serve signup

A customer can now subscribe, pay and start working without any operator action:

```
/signup  ->  Stripe Checkout  ->  webhook provisions the tenant  ->  /signup/complete  ->  sign in
```

Nothing is created before payment: the form stores a *signup intent*, and the tenant,
subscription and admin user are provisioned by Stripe's **signed webhook**, not by the
browser returning to the success URL. A customer who closes the tab still gets their
workspace; a forged redirect gets nothing.

## What must be configured once

- [ ] `AC_STRIPE_SK` — the **platform** Stripe secret key (clinics paying you). Stripe is
      configured only here, by the platform operator: practices no longer have Stripe keys
      to enter (Settings → Integrations shows a read-only status). Patient payments are
      taken outside AureonCare and recorded under Billing › Payments.
- [ ] `AC_STRIPE_WHS` — webhook signing secret, with `checkout.session.completed` and the
      `customer.subscription.*` events subscribed. This is the **only** supported source of
      the webhook secret.
      **Upgrading an install that saved a webhook secret on the old Integrations screen:**
      set `AC_STRIPE_WHS` to that value. Until you do, the webhook falls back to the stored
      value and logs `using the legacy webhook secret stored in the database` — that
      fallback will be removed.
- [ ] `FRONTEND_URL` — used to build the checkout return URLs
- [ ] In the console's **Plans** tab, create or configure a plan and press **Create in
      Stripe** — that builds the Product and recurring Price in your Stripe account and
      records the ids, so there is no copying price ids out of the Stripe dashboard. Then
      tick *Sell on the public signup page*. Each plan shows its own status: *live on the
      signup page*, *not sellable — no Stripe price yet*, or *inactive*.

**Changing a plan's price:** Stripe Prices are immutable. Edit the price, save, then press
**Re-create price in Stripe** — that mints a new Price and archives the old one. Existing
subscribers keep billing at the price they agreed to; only new customers see the new one.
The console asks for confirmation and names the price being archived.

**Retiring a plan:** untick *Active* rather than deleting it. It disappears from the signup
page immediately; tenants already subscribed to it are unaffected.

Coupons are Stripe **promotion codes**, managed in the Stripe dashboard — one source of
truth for what a code is worth and how often it may be used. The signup form previews the
discount and Checkout also lets the customer enter one.

Card details never reach this application, which keeps the deployment in PCI **SAQ-A**.

## Billing & accounting (platform console)

The **Billing** tab reports on `control.billing_events`, an append-only local ledger written
by the Stripe webhook. Stripe remains the system of record for the money; the ledger is what
makes revenue reportable without querying Stripe per page, and it survives a rotated key.

- **MRR/ARR** is computed from the plans tenants are *on* — contracted recurring value.
- **Collected** is money actually received, from the ledger. These are deliberately
  different numbers: MRR excludes discounts and failed payments; collected is history.
- **Per tenant** shows collected, refunded and net, plus last payment date.
- A tenant's **invoices** come live from Stripe (`GET /api/platform/tenants/:id/invoices`).

The ledger is **not backfilled** — it fills from the moment the webhook is configured. If
you need history from before that, export it from Stripe.

Two properties worth knowing: rows are keyed on Stripe's own object id, so a retried
webhook cannot book a payment twice; and the table has a trigger rejecting UPDATE and
DELETE, so the revenue record cannot be rewritten by the application.

Changing a tenant's plan from the console now pushes the change to **Stripe**, prorated,
rather than only recording it. Preview the amount first with
`GET /api/platform/tenants/:id/subscription/preview/:planId`. Pass `pushToStripe: false`
to correct our records without touching billing — for reconciling a change made by hand in
the Stripe dashboard.

## Operator roles

Migration `078` adds roles. **Existing operators become `owner`** so nothing they can do
today stops working — narrow them deliberately in the console's **Operators** tab.

| Role | Can do |
|---|---|
| `readonly` | Read every report. Change nothing. |
| `billing` | + plans, coupons, subscriptions, adjustments, free months |
| `support` | + tenant lifecycle (create/suspend/resume) and **break-glass over PHI** |
| `owner` | + manage operators |

The split matters: a finance contractor who needs revenue reports should not be able to
open PHI, and a support engineer should not be able to move money. Changing a role or
disabling an account bumps `token_version`, so that operator's live session ends at once —
a demotion that leaves an 8-hour token holding the old power is not a demotion.

The last active owner cannot demote or disable themselves; promote someone else first.

## Accounting

- **Aging** — tenants whose last payment failed or whose subscription is `past_due`/
  `canceled`, with MRR at risk. This is "who owes us money", which the collected totals do
  not answer.
- **Adjustments** — post a manual credit or debit (goodwill, a written-off invoice, a bank
  transfer). This records that money moved; it does **not** move money in Stripe. A reason
  of 10+ characters is mandatory and the operator is recorded, because an adjustment nobody
  signed for is not an accounting record. A credit is negative, the same sign convention as
  a refund.
- **CSV export** — the ledger for an accountant, every field quoted so a comma in a
  description cannot shift columns.

## Email alerts to operators

Migration `079`. Operators are emailed when something notable happens, **routed by role** so
a finance contractor is not paged about break-glass and a support engineer is not paged
about coupons:

| Event | Goes to | Severity |
|---|---|---|
| Operator created or changed | owner | critical |
| Break-glass opened over tenant data | owner, support | critical |
| Billing credit/debit posted, free months granted | owner, billing | warning |
| Tenant suspended, payment failed, subscription canceled | owner, billing/support | warning |
| Tenant created, customer signed up, coupon changes | per role | info |

Security-relevant events also mail the person who performed them — a message you did not
expect is how a compromised account gets noticed. Routine actions do not mail the actor back.

- **Requires SMTP** (`AC_SM_U` and the rest of the mail configuration). Without it
  `sendEmail` is a no-op, so alerting silently does nothing — the events are still audited.
- **`AC_PLATFORM_ALERTS=false`** silences platform email entirely. Set this in staging,
  especially if that database is ever restored from production.
- Each operator can opt out for themselves in **Security → Email alerts**. Who currently
  receives alerts is shown in the Operators tab.
- Every send is recorded in `control.platform_notifications` with its recipients, visible
  under Operators → Recent alerts. That record is also the idempotency key, so a retried
  Stripe webhook cannot produce duplicate mail.
- Alerting never blocks the action it reports: a mail failure is logged, and the action
  still completes and is still audited.

## Coupons

Created in the console, stored in Stripe. A *coupon* is the discount; a *promotion code* is
the string a customer types — both are created together. Restricting a coupon to specific
plans uses each plan's Stripe **product**, so a plan must have been pushed to Stripe first;
the form disables plans that have not been.

Deactivating a code stops new redemptions. Customers already on the discount keep it, which
is what withdrawing an offer means — use a refund if you need to claw one back.

## Free months

**Per tenant:** Billing tab → *Grant free months*. Applied in Stripe as a 100%-off discount
repeating for N months on that subscription, recorded locally with the reason and operator.
Implemented as a discount rather than by moving `trial_end`, which would void the current
period's invoice and reset the billing anchor on a paying customer.

**Per plan:** set *Free months* on the plan. Checkout converts it to Stripe's
`trial_period_days` (months × 30), taking whichever of that and `trial_days` is larger.

Renaming a plan's **key** rewrites the `plan_name` snapshot on every subscription holding
it, so the console and the tenant's own settings page keep agreeing.

## Staff onboarding

An admin invites colleagues from **Settings → User Management → Invite team members**. The
invite is what binds a new account to a practice — including accounts created with Google
or Microsoft. Previously an OAuth signup had `practice_id` NULL, resolved to the `public`
schema (which holds no tenant tables after the SEC-05 cutover) and hit fail-closed guards
everywhere.

Only the SHA-256 of an invite token is stored, so a database leak yields no usable invites,
and the raw link is shown exactly once. Server-side, an invite is honoured only when the
provider itself vouches for the email *and* that verified address matches the invited one —
so a valid token cannot bind somebody else's Google account.

### Self-service joining by email domain

Requires migration `080_domain_join_requests.sql`.

Under **Settings → User Management → Team access** an admin claims a domain the practice
controls and publishes the shown value as a TXT record at the domain apex (or at
`_aureoncare.<domain>`). Until that record is found the claim grants nothing at all — an
unverified claim is invisible even to the public lookup.

A domain sets one of three policies:

| Policy | What a matching signup gets |
|---|---|
| `auto_request` (default) | An account in `pending` status plus a request in the admin queue. They cannot sign in until approved. |
| `auto_join` | Bound to the practice immediately. |
| `disabled` | Nothing — the claim is held but grants no access. |

`auto_request` is the default deliberately: a claimed domain is not an employee list, and
for a clinical system a human should decide who gets in.

Two proofs are required and neither is sufficient alone — the practice must have proven it
controls the **domain** (the DNS record), and the signup must have proven it controls the
**address** (a provider-verified OAuth email, or a password signup at that address). Public
mailbox providers (gmail.com, outlook.com and the rest) cannot be claimed at all; without
that rule, claiming gmail.com would capture every Google signup on the platform.

A self-serve joiner is never made an admin — the role is limited to staff, nurse or doctor,
so claiming a domain cannot become a privilege-escalation path.

Rejecting a request blocks the account rather than leaving it pending, so a rejected
applicant cannot later be approved by accident.

### Two-factor authentication and session timeout

Requires migration `081_user_mfa_and_session_policy.sql`.

The old settings dialog displayed a hardcoded "Enabled" badge for 2FA and a session-timeout
dropdown bound to nothing. Both were removed rather than reproduced. These are the real
controls.

**Per user** — Profile (header avatar) → Two-factor authentication. Standard TOTP, so any
authenticator app works. Enrolment is two-phase: the secret is stored when enrolment starts
but the factor only switches on once a code from it verifies, so an abandoned enrolment
cannot lock anyone out. Ten single-use recovery codes are issued on success and shown
**once** — only their SHA-256 hashes are stored, so they cannot be displayed again.

Turning 2FA off needs the account password **and** a current code. A signed-in session is
deliberately not sufficient: removing the second factor is exactly what someone holding a
stolen session would want to do.

**Per practice** — Settings → User Management → Team access → Security policy:

- **Sign out after inactivity** — 5 to 1440 minutes, or empty for no limit. Enforced
  server-side on every authenticated request and measured from the last action rather than
  from sign-in, so continuous work is never interrupted and an unattended workstation is.
  The activity stamp is written at most once a minute, so this does not put the app behind
  one row's lock.
- **Require two-factor authentication** — refused while any administrator still lacks a
  second factor, and the error names them. Enabling it otherwise would lock the person
  enabling it out of their own practice at the next sign-in.

Under that requirement a user cannot turn their own 2FA off, and an account without it is
refused at login with an explicit "set it up" message rather than a generic failure.

## Routing

`/signup`, `/signup/complete`, `/accept-invite` and `/join` are SPA routes served before the
auth gate. `vercel.json` carries the rewrites; replicate them behind your own proxy or those
paths will 404.

---

# Accessing the super-admin console

The control plane has two front doors onto the same API (`/api/platform/*`):

- **The console UI at `https://<host>/platform`** — served by the **backend**, not by the
  tenant SPA. Operator code is never shipped to clinic users' browsers, and the tenant app
  has no knowledge of these endpoints. The page is `noindex, no-store`; consider putting it
  behind an IP allowlist or your VPN as well.
- **`curl` / Postman**, for scripted or emergency use, with `Authorization: Bearer <token>`.

The two authenticate differently on purpose. The UI signs in to an **HttpOnly** `ac_platform`
cookie scoped to `/api/platform`, so the token is never readable by JavaScript, and every
state-changing call must echo the `ac_platform_csrf` cookie in an `X-CSRF-Token` header
(the console does this for you). Scripted clients keep using the Bearer header, which the
browser never attaches automatically and so needs no CSRF token.

## One-time setup

1. Set `AC_PLAT_S` and run the migrations (step 1–2 above; `069` creates the tables).
2. Create the first operator — credentials are deliberately **not** seeded by any migration:

```bash
npm run platform:operator -- \
     admin@yourdomain.com 'A-Strong-Passphrase!23' "Platform Admin"
```
Password must satisfy the shared policy (≥12 chars, mixed classes). The script is
idempotent on email, so re-running it **resets that operator's password** — that is also
the recovery path if everyone is locked out.

### Running this on Vercel (or any serverless host)

There is no shell on Vercel — no SSH, no `vercel run`, and a function invocation is not a
place to bootstrap credentials. **Run the command from your machine, pointed at the managed
database.** The database is the shared resource; where the command runs is irrelevant.

```bash
vercel env pull .env.production            # fetches AC_PG_URI and friends
set -a && . ./.env.production && set +a    # load them into the shell
npm run platform:operator -- admin@yourdomain.com 'A-Strong-Passphrase!23' "Platform Admin"
rm .env.production                         # it holds live secrets — do not leave it around
```

### If the console says billing is not configured

The **Billing** tab reports what the running process can actually see. A shared variable set
in the Vercel dashboard is not enough on its own:

1. A **shared** variable must be **linked to this project** (Settings → Environment
   Variables → Shared), not merely defined at the team level.
2. Variables are baked into a deployment. An existing deployment never picks up a new
   value — **redeploy** after adding it.
3. Check the environment: a Production value is not visible to a Preview deployment.

`GET /api/platform/billing/config` (operator-only) returns whether each variable is present
and which Stripe mode the key is for. It never returns key material.

`AC_PG_URI` (the Supabase connection string) is all that is needed; the scripts share the
app's pool config, so they connect over TLS exactly as the deployed app does. Use the
**direct** connection string here rather than the transaction pooler — the pooler does not
support the session-level state that DDL and `SET search_path` rely on.

The same applies to the migration runners, which are the other two things people look for a
shell to run:

```bash
npm run migrate:core       # public/control migrations
npm run migrate:tenants    # fans the tenant/*.sql set out across every tenant schema
```

Run them **in that order, both of them**, every release. A table that only the first runner
knows about does not exist in any tenant; a table only the second knows about is missing
from every tenant provisioned afterwards, because `control.provision_schema` clones exactly
what `control.tenant_tables` lists. Migrations 083 and 084 (locations, medical camps) are
registration-only for that reason, with the tables themselves created by `tenant/004`–`006`.

Afterwards, `npm run check:schema-health` should report every tenant schema complete. A
tenant left behind is reported there rather than failing at request time.

Camps are gated by the `camps` key in `subscription_plans.features`, which migration 084
adds to `clinical_pro`, `enterprise` and `onprem` and deliberately not to `essentials`. No
new environment variables are involved.

The specialty packs need a third command, after both runners:

```bash
npm run packs:load         # validates backend/data/specialty-packs/*.json, then loads them
```

It validates every file first and loads nothing if any one fails, so a bad pack cannot
leave a half-populated catalogue.

`migrate:tenants` also seeds the system form library (tenant/008): 22 templates, 14
categories and 283 field definitions per tenant. After it runs,
`SELECT count(*) FROM <schema>.form_templates WHERE source_pack = 'base'` should be 22 in
every tenant schema and in `template`. If it is 0 anywhere, forms sent to patients from
that tenant will have no template linkage — which is the defect tenant/008 exists to fix.
`npm run test:forms` asserts it end to end, and `npm run check:form-library` reports any
tenant that is short (with `npm run repair:form-library` to copy the missing rows from
`template`). Worth running after any deploy that provisions tenants: the provisioning copy
is the only route the library takes into a new tenant, and a tenant that misses it cannot
be fixed by re-running the migrations. Packs land with `clinical_review_status = 'pending'` —
they are usable, but the API refuses to apply one without an explicit acknowledgement and
the wizard says the content is an engineering draft. Re-running never overwrites a version
a clinician has approved; edited content must get a new version number. No new environment
variables are involved here either.

If your Supabase project blocks connections from arbitrary IPs, either allowlist your
address for the duration or run these from a bastion — do **not** add a bootstrap endpoint
to the API to work around it. An HTTP route that can mint an operator is a permanent
privilege-escalation path in exchange for a one-time convenience.

## Signing in

**In the browser:** open `https://<host>/platform`, enter the operator email and password
(plus the 6-digit code once MFA is enrolled). The session lasts **8 hours**; "Sign out"
clears the cookies server-side.

**From a script:**

```bash
curl -X POST https://<host>/api/platform/login \
  -H 'Content-Type: application/json' \
  -d '{"email":"admin@yourdomain.com","password":"A-Strong-Passphrase!23"}'
# -> { "token": "...", "operator": { ... } }
```

Use that token as `Authorization: Bearer <token>` on every call below. It lasts **8 hours**.

## Enable MFA (do this immediately)

In the console: **Security** tab → *Set up MFA*. **Scan the QR code** with your
authenticator app, then enter the 6-digit code.

To add it by hand instead, use the **setup key** shown under the QR — that is the base32
secret. In Google Authenticator choose *Enter a setup key*, put your email in *Account* and
the key in *Key*. Do **not** paste the `otpauth://` link there: base32 allows only A–Z and
2–7, so the link's `:` `/` `?` `=` are rejected as illegal characters.

Or by hand over the API:

```bash
curl -X POST https://<host>/api/platform/mfa/enroll -H "Authorization: Bearer $TOK"
# -> otpauthUrl — add it to your authenticator app, then:
curl -X POST https://<host>/api/platform/mfa/verify -H "Authorization: Bearer $TOK" \
  -H 'Content-Type: application/json' -d '{"code":"123456"}'
```
After this, `login` requires `mfaCode`.

## What the console can do

| Action | Console | Endpoint |
|---|---|---|
| List / view tenants | Tenants tab | `GET /api/platform/tenants`, `GET /api/platform/tenants/:id` |
| Create a tenant (provisions its schema) | Tenants → *New tenant* | `POST /api/platform/tenants` `{ name, planTier, country, timezone }` |
| Suspend / resume | Tenants → row actions | `POST /api/platform/tenants/:id/suspend` · `/resume` |
| Plan catalog | (fills the plan picker) | `GET /api/platform/plans` |
| View / set a subscription | Tenant detail → *Subscription* | `GET`/`PUT /api/platform/tenants/:id/subscription` |
| Platform audit trail | Platform audit tab | `GET /api/platform/audit` |

## Reading a tenant's data (break-glass)

Operators have **no standing access to PHI**. To read a tenant's own audit log you must
open a time-boxed, justified session — and that act is itself audited. In the console, the
tenant detail view's *View tenant audit* prompts for a justification (minimum 20 characters)
before it will open one, and shows a banner with the session's expiry and an *End session*
button. By hand:

```bash
curl -X POST https://<host>/api/platform/tenants/$TENANT/break-glass \
  -H "Authorization: Bearer $TOK" -H 'Content-Type: application/json' \
  -d '{"reason":"investigating reported unauthorised access","ttlMinutes":30}'

curl https://<host>/api/platform/tenants/$TENANT/tenant-audit -H "Authorization: Bearer $TOK"

curl -X POST https://<host>/api/platform/break-glass/$SESSION/end -H "Authorization: Bearer $TOK"
```

Without an active session the read returns **403**. End the session when finished rather
than letting it expire.

## Security properties worth knowing

- Operators live in `control.operators` with their **own signing secret** — a tenant admin
  can never become a platform operator; there is no privilege path between the two.
- `control.audit_log` is **append-only** (enforced by trigger *and* by permissions), so the
  platform trail cannot be rewritten from the application.
- To revoke one operator, bump their `token_version` or set `status='disabled'`.
  Changing `AC_PLAT_S` logs out **all** operators at once (an 8-hour blast radius).
- The `ac_platform` cookie is scoped to `/api/platform`, so it is not attached to any tenant
  API call — and the tenant `ac_session` cookie is never attached to platform calls.
- The console loads no third-party scripts and stores nothing in `localStorage`; everything
  the server returns is HTML-escaped before it is rendered.

## Routing note (Vercel and similar)

`/platform` is served by the **backend** process, so the edge config must send it there and
not to the SPA. `vercel.json` already carries:

```json
{ "src": "/platform(/.*)?", "dest": "backend/server.js" }
```

If you deploy behind your own proxy, add the equivalent rule — otherwise `/platform` will
404 or fall through to the tenant app's index.html.

## Short links (`/s/<code>`)

Every link AureonCare sends or shares — staff and patient-portal invitations, password
reset, telehealth join links, and the booking / meeting links staff copy — goes out as a
short link on your own domain, e.g. `https://app.aureoncare.tech/s/k3J9xQ2mWb7Z`.

- **Migration:** `backend/migrations/history/global/091_short_links.sql` (safe to paste into the SQL editor).
- **Routing:** `/s/(.*)` must reach the backend. `vercel.json` and `docker/nginx/nginx.conf`
  already route it.
- **Optional:** `AC_SHORT_BASE=https://<short-domain>` to use a dedicated short domain. It must
  route `/s/*` to the backend too. Without it, links use the first `FRONTEND_URL`.
- Nothing readable is stored: the table keeps a hash of each code and the destination
  encrypted under a key derived from the code. Links expire with what they point to
  (invites at their expiry, reset links after 1 hour, meeting links a day after the session).
- If the table is missing, messages still go out with the full link.

## WhatsApp

Credentials are environment variables only (platform-wide sender). Values left in
`organization_settings.settings.whatsapp` are ignored, with a warning in the server log.

| Provider | Variables |
|---|---|
| Twilio | `AC_WA_PROVIDER=twilio`, `AC_WA_TWILIO_SID`, `AC_WA_TWILIO_TOKEN`, `AC_WA_TWILIO_FROM` (+E.164 WhatsApp sender) |
| Meta Cloud API | `AC_WA_PROVIDER=whatsapp_business`, `AC_WA_META_TOKEN` (permanent system-user token), `AC_WA_META_PHONE_ID`, optional `AC_WA_GRAPH_VERSION` (default `v26.0`) |

- Redeploy after setting them; each server instance reads the configuration once.
- Off switch without touching the environment:
  `UPDATE public.organization_settings SET settings = jsonb_set(settings, '{whatsapp}', '{"enabled": false}') WHERE id = 1;`
- Patients receive WhatsApp only after enabling it in their portal notification settings;
  staff and admins when their profile has a phone number.
### Message templates (WhatsApp's 24-hour rule)

Free-form messages reach only people who messaged your number in the last 24 hours.
Everything else must be an approved template. AureonCare has 11 (`npm run whatsapp:templates`
prints them): appointment scheduled / changed / cancelled / status / reminder, telehealth
session (with the QR code as its image), new prescription, new lab order, a general
update for staff notices, and the reminder and booking messages with Confirm / Reschedule /
Cancel buttons (Meta only; used when a practice switches them on, see
docs/integrations/WHATSAPP_SETUP.md B6 — needs migration 152).

1. With the AC_WA_* variables available (e.g. `vercel env pull .env.vercel`, then prefix the
   commands with `npx dotenv-cli -e .env.vercel --`):
   - **Meta:** also set `AC_WA_META_WABA_ID` (WhatsApp Business Account ID) and
     `AC_WA_META_APP_ID` (to upload the example image Meta requires for the QR header).
   - `npm run whatsapp:templates -- --register` — submits them for approval.
2. `npm run whatsapp:templates -- --status` — once approved, it prints the value to set:
   - **Meta:** `AC_WA_TEMPLATES=all` (or a comma list of the approved ones)
   - **Twilio:** `AC_WA_TWILIO_CONTENT_SIDS={"appointment_scheduled":"HX…",…}`
3. Set it in the backend environment and redeploy.

Optional: `AC_WA_TEMPLATE_PREFIX` (default `aureoncare_`), `AC_WA_TEMPLATE_LANG` (default `en`).
A message whose template is not set up yet, or fails, is still sent as free-form text. A
refusal under the 24-hour rule is logged with the template to approve. Email is unaffected.
- When Meta retires the Graph API version, set `AC_WA_GRAPH_VERSION` to a current one
  (https://developers.facebook.com/docs/graph-api/changelog/versions/).

## Practice profiles (directory Phase 2)

- **Migration:** `backend/migrations/history/global/092_practice_profiles.sql` (safe to paste into the SQL editor).
- **Routing:** `/p/(.*)` must reach the backend; `vercel.json` and `docker/nginx/nginx.conf` already do.
- **Visibility** (Settings → Practice Profile, admins only, default **Off**):
  Off = the page does not exist; Link only = by link/QR, `noindex`, optionally an unguessable
  `/p/<random>` address (can be re-issued); Searchable = indexable (directory search is Phase 3).
- **Providers** list themselves (avatar → My profile → Practice profile listing), per practice,
  choosing which details show; admins can hide but never list them. Consents carry a text version.
- **Photos:** JPEG/PNG ≤ 2 MB, metadata (incl. GPS) stripped; provider photos need admin approval.
- Every visibility, consent, hide and photo decision is in `public.directory_events` (append-only).

## Directory search (Phase 3)

- Public page **/find** (one search box: specialty, place, doctor). Results: only practices set
  to **Searchable** (active practices), only consented and unhidden providers, neutral ranking
  (specialty, place, name, then distance) — no paid placement.
- **No search logs:** the query is sent in a POST body (never the URL), not logged, answered
  `no-store`; "Use my location" is rounded to ~1 km in the browser and never stored.
- Distance needs map coordinates on the practice's locations (Settings → Locations).
- `/sitemap-practices.xml` and `/robots.txt` come from the backend (routed in `vercel.json` and
  nginx); submit the sitemap in Google Search Console if you want profile pages indexed.
- No migration needed. Ranking runs in memory from a 60-second cache; plan a database search
  index when the directory passes ~10,000 practices.

## People in several practices (Phase 1: memberships)

**Order matters: apply the migration BEFORE deploying this code.**
1. Paste `backend/migrations/history/global/093_memberships.sql` into the SQL editor. It creates
   `public.memberships`, gives every existing account its membership, and adds a trigger that
   keeps memberships in step with `users.practice_id` / `users.role`. Check:
   `SELECT count(*) FROM public.users WHERE practice_id IS NOT NULL;` equals
   `SELECT count(*) FROM public.memberships;`
2. Deploy.

What changes:
- One account (login, password, 2FA, Google/Microsoft) can belong to several practices,
  with a role at each. The top bar shows a practice switcher to people with more than one.
- A session works in one practice at a time; sessions on different devices can be in
  different practices. Removing someone from a practice ends their sessions there at once.
- Inviting someone who already works at another practice adds this practice to their account
  when they accept with their existing password or Google/Microsoft.
- Admins manage a shared person's role in THEIR practice and can remove them from it; account
  details (name, email, password, status) stay with the person.
- Plan seats count memberships: a person at two practices takes a seat at each.
- Sign-in starts in the most recently used practice; if that practice requires 2FA the person
  lacks, it starts in one that does not (switching in then asks for 2FA).

Not yet: a patient with charts at several practices still has one portal sign-in per practice.

## Guest booking requests, "Find a practice" link, "Ask to join" from profile pages

**Order matters: apply the migration BEFORE deploying this code.**
1. Paste `backend/migrations/history/global/094_profile_join_requests.sql` into the SQL editor (safe to re-run).
   Check: `SELECT filename FROM public.schema_migrations WHERE filename LIKE '094%';` returns one row.
2. Deploy.

What changes:
- **Guest bookings are requests.** Someone not signed in who books on a provider's public page
  gets "Request sent"; the time is held as a pending appointment attached to NO chart, even
  if their email matches a patient. Staff see "Booking requests" above the calendar
  (Scheduling → Calendar), with a same-email chart shown only as a hint, and confirm it for that
  patient, confirm as a new patient (needs a date of birth; refused if the email is already a
  patient), or decline (frees the time). The guest is emailed the outcome. A patient signed in
  to the practice's portal still books straight into their own chart.
- Staff and patient sign-in pages link to `/find` ("Looking for a doctor? Find a practice").
- **Ask to join.** Public practice pages show "Work here? Ask to join this practice". The
  person gives name, work email and role (doctor, nurse or staff — never admin), confirms by a
  24-hour emailed link, and only then do the practice's admins get an email and see the request
  in Settings → User Management → Team access. Approving sends a normal staff invitation;
  nothing is granted until it is accepted. Answers never reveal whether someone already works
  there. No new environment variables.

## Sign-in rate limit fix + lockout after 4 wrong passwords

1. Paste `backend/migrations/history/global/095_login_lockouts.sql` into the SQL editor (safe to re-run).
   Until it is applied, sign-in works but WITHOUT lockout (it fails open; the logs say
   "[lockout] disabled … apply migration 095").
2. Deploy.

What changes:
- **Fixes "existing passwords don't work".** The strict sign-in limit (10 per 15 min per IP)
  counted EVERY `/api/auth` request — `/me` on each page load, the practice switcher's
  `/memberships`, session end — so an office behind one IP used it up and real sign-ins got
  "Too many attempts". It now counts only credential attempts (sign-in, password reset,
  Google/Microsoft, second factor, change password), up to 30 per IP per 15 min.
- **Lockout:** the 4th wrong password (or 2FA code) within 15 minutes locks that address for
  15 minutes — staff sign-in and the patient portal alike. The 3rd wrong try warns "1 attempt
  left". Unknown addresses lock the same way, so it reveals nothing about who has an account.
  Override with `AC_LOCKOUT_MAX` / `AC_LOCKOUT_MIN` if ever needed.
- **Unlocking:** admins see "Sign-in locked" with an **Unlock** button in Settings → User
  Management; staff see the same on a patient's portal panel. A password reset (or portal
  set-up link), or a successful sign-in, also clears it.

## Sick notes

1. Paste `backend/migrations/history/global/096_sick_notes.sql` into the SQL editor as the database owner
   (safe to re-run). It registers the table for new practices and creates it in `template`
   and every existing practice. The notice says how many schemas it created it in.
2. Deploy.

What changes:
- Patient chart (Patients → Patient History → a patient) has a **Sick Notes** tab. Doctors and
  nurses — or an admin who is also a provider — issue a note: for work / school / normal
  activities, not fit or may be fit with adjustments (phased return, altered hours, amended
  duties, workplace adaptations), the period (max 92 days per note), the condition as it
  should appear (blank prints "A medical condition"), comments and whether a review is needed.
  "Issue and print" prints an A4 certificate with the practice's name, address and phone,
  the clinician's registration number and a reference (SN-YYYY-XXXXXX) to verify it by.
- Notes can be printed again or emailed to the patient; they are never edited or deleted. A
  wrong one is **voided** with a reason (by the issuer or an admin) and prints marked VOID.
- Patients see and print their notes in the portal (Sick Notes tab).
- Permission: Clinical Records → `sick_notes` (doctors all, nurses read/write, reception none
  by default; change in Settings → Permissions).

## Patient sign-in fix + practice chooser

No migration. Deploy.
- **Patients can sign in from the main sign-in page and the mobile app.** The staff sign-in
  answers a patient account with 401 "patient account" (it was a 403 dead end), and the web
  page — like the mobile app already does on a 401 — carries straight on to the patient-portal
  sign-in with the same details. Installed mobile apps work without an update.
- **Older patient accounts** (password on the account, no portal password — 3 such patients in
  production) can sign in to the portal; their password becomes the portal password on first use.
- A patient with no portal route yet is looked up in the practices on their own account, not
  only the default practice.
- **Practice switcher** is gone from the top bar. People at 2+ practices pick one in a
  "Which practice are you working in?" step right after signing in, and switch later from their
  profile (avatar → Switch practice).

## Patient Google/Microsoft sign-in + tenant migrations 010/013

1. Paste `backend/migrations/history/manual-applied/apply-tenant-migrations-010-013.sql` into the SQL editor as
   postgres. Production is missing tenant migration 010 (the five AI tables) in `template`
   and tenant_default — found by the SEC-05 schema check. The last query must return
   `missing_tables = 0`. Safe to re-run.
2. Deploy (vercel.json changed).

What changes:
- The patient-portal invitation link (`/portal/activate?token=…`) was not routed by Vercel
  and answered with Vercel's own 404. vercel.json now serves `/portal/*` and every other app
  path without a file extension from the app (deep links and reloads too).
- A patient account signing in with Google or Microsoft on the main sign-in page is taken to
  their portal (was 403 "This is a patient account…"). If the practice has not switched on
  portal access for them, they are told so.
- The "Cross-Origin-Opener-Policy would block the window.closed call" console line comes from
  Google's sign-in script polling its popup; it is harmless (sign-in completes).

## Google / Microsoft sign-in in the mobile app (+ SEC-48)

1. Paste `backend/migrations/history/global/098_mobile_oauth_flows.sql` into the SQL editor (safe to re-run).
2. Register one more redirect URI with each provider (same clients the web app uses):
   - Google Cloud Console → APIs & Services → Credentials → the web OAuth client →
     Authorized redirect URIs: `https://app.aureoncare.tech/api/auth/mobile/oauth/google/callback`
   - Microsoft Entra → App registrations → the app → Authentication → **Web** platform →
     Redirect URIs: `https://app.aureoncare.tech/api/auth/mobile/oauth/microsoft/callback`
   Microsoft: it must be under the **Web** platform. Under "Mobile and desktop applications" or
   "Single-page application" the sign-in fails with AADSTS90023 (public clients cannot send a
   secret). Google: under the **Web application** client, else `redirect_uri_mismatch`.
   (Verified working on Android emulator 2026-11-21 for both.)
   To see the exact addresses for a server, open `https://<server>/api/auth/mobile/oauth/setup`
   — they must match character for character (https, no trailing slash). The server uses the
   address the phone reached; set `AC_PUBLIC_URL` only to pin a different one.
3. Deploy, then build the app (the `aureoncare://` link needs a development or store build;
   Expo Go uses `exp://` links — allow them on a TEST server only with `AC_MOBILE_REDIRECTS=exp://`).

How it works: the app opens the system browser at the server; the server signs the person
in with Google/Microsoft using its existing web client and hands the app a one-time code over
`aureoncare://auth`; the app redeems it with a PKCE verifier only it holds. No client ids or
secrets in the app, works against any AureonCare server, and an app that intercepts the link
cannot use the code. Same outcomes as the web: staff session, patient portal (an invitation
to the verified address is accepted), "no account — ask for an invitation", blocked, pending.

SEC-48 (in the same deploy): Google/Microsoft re-linking now requires a provider-verified
email, and a Microsoft `mail` value counts as verified only in the UPN's own domain.

## Patients can request a sick note (web portal and mobile app)

1. Paste `backend/migrations/history/global/099_sick_note_requests.sql` into the SQL editor as postgres (safe to
   re-run; it creates the table in `template` and every practice and registers it for new ones).
2. Deploy; ship a new app build for the mobile part.

What changes:
- Patients: Sick Notes tab (portal) / More → Sick notes (app) → "Request a sick note": what it
  is for, first and last day (up to 14 days back, 30 days ahead, max 92 days) and why. One open
  request at a time; it can be cancelled while it waits. They see Waiting / Issued / Not issued
  (with the clinician's note) and are emailed when it is answered.
- Clinicians: "Sick note requests" above the calendar (Scheduling → Calendar) lists open requests
  across the practice; "Review" opens the patient's sick notes with the request. Also on the
  patient's Sick Notes tab, and in the app (Patients → patient → Sick notes). "Issue from
  request" pre-fills the dates and purpose; "Decline" needs a reason the patient sees. Nothing is
  issued automatically. Same permission as sick notes (reception does not see requests by default).

## Sick-note PDF and form filling on phones and tablets

No migration. Deploy (the API now depends on `pdfkit`; `vercel.json` bundles its font files via
`includeFiles`), and ship a new app build for the mobile part.

Sick notes:
- "Issue" only issues (it no longer prints). Print stays on each note's card and opens a PDF.
- The PDF is AES-256 encrypted with printing allowed and editing, copying and annotating
  switched off (a random owner password nobody holds). Voided notes print with a VOID mark.
- "Email" attaches the same PDF (`sick-note-<reference>.pdf`).
- Check after deploy: issue a note, Print → the PDF opens; in a PDF viewer's document
  properties, Security shows editing not allowed. If Print returns 500 with a font error, the
  `includeFiles` entry for `node_modules/pdfkit/js/data/**` did not make it into the build.

Forms:
- Patients fill requested forms in the app (More → Forms → "Fill in"); staff fill a requested
  form or a new one with the patient on a tablet (Patients → patient → "Fill a form"). Every
  field type the web designer offers works, including drawing a signature.
- The web portal now shows the practice's own form (it used a few built-in forms before) and
  lists any unfinished request — not only "draft" — under Forms Requested.
- The server now checks completed forms against the template (SEC-52) and records the signed-in
  user as the actor (SEC-51). A form that previously "submitted" empty now asks for the
  missing answers.
- Signing an uploaded *document* (a PDF the practice attaches) still happens in the web portal.

## Mobile bookings an hour early (UTC+1 and similar)

No migration. Deploy the API and ship a new app build.

- Cause: appointment times are stored as wall-clock times (`timestamp without time zone`). The web
  sends "2026-11-23 10:00:00"; the app sent a UTC instant ("…T09:00:00.000Z"), and Postgres
  keeps the clock reading and drops the `Z` — 10:00 in Paris was saved and shown as 09:00.
- The app now sends the local wall-clock time and reads server times the same way.
- The API converts an instant from an app not yet updated into the patient's time zone, else the
  practice's (`practices.timezone`), before saving. With neither set it is stored as before, so
  set the practice time zone if patients book from older app builds.
- Bookings already made from the app before this fix are still stored an hour out; the practice
  should check upcoming app bookings (nothing records which ones came from the app).

## Surescripts NCPDP SCRIPT

No migration. Deploy the API.

What is built:
- `backend/services/ncpdp/script.js` builds NCPDP SCRIPT 2017071 **NewRx** and **CancelRx** and
  reads the network's **Status / Verify / Error** answers. It refuses to build when data is
  missing and lists what is missing (pharmacy NCPDP ID, prescriber SPI/NPI/address/phone, patient
  gender/DOB/address, NDC, quantity, directions).
- The Surescripts client posts the XML (`application/xml`, HTTP Basic) to the practice's endpoint
  (Settings → Integrations → Surescripts → base URL) and marks a prescription sent only when the
  network accepts it. Missing data and network Errors come back to the prescriber as a 422 with
  the reason; nothing is marked sent.
- **Send eRx / Cancel eRx answered 501 for every practice** (the schema check looked for
  `pharmacies` in `public`). Fixed. With Surescripts off, Send eRx still records the send, and now
  says plainly it was not transmitted.
- Cancel sends a CancelRx pointing at the NewRx; the prescription reads `cancel_requested` until
  the pharmacy confirms.
- Test: `npm run test:ncpdp` (52 checks, incl. route checks against a stub endpoint).

Still required before go-live (none of this can be done in code alone):
- [ ] Surescripts **certification** of AureonCare (their test scripts will likely ask for changes
      to element details) and a Surescripts **account** for the practice.
- [ ] An **SPI** for each prescriber, plus NPI. Until users have NPI/SPI fields, enter them in the
      Surescripts settings JSON: `settings.prescribers = { "<user id>": { "spi", "npi", "dea" } }`
      (`settings.spi` / `settings.npi` for a single-prescriber practice), and
      `settings.practice_address` `{ line1, city, state, postalCode }` + `settings.practice_phone`.
- [ ] The network **endpoint and credentials** from Surescripts (base URL, username/password) and
      the **client TLS certificate**: set `AC_SURESCRIPTS_TLS_CERT` and `AC_SURESCRIPTS_TLS_KEY`
      (PEM) in the server environment — the key is deliberately not stored in practice settings.
- [ ] **EPCS** for controlled substances (identity proofing, two-factor signing, signed messages).
      Until then Schedule II–V prescriptions are refused with a clear message.
- [ ] An **inbound** endpoint for pharmacy messages (Status/Verify after the fact, CancelRxResponse,
      RxRenewalRequest, RxChangeRequest, RxFill). Not built: AureonCare only sends today, and has
      no renewal-request record to answer, so RxRenewalResponse is not built either.
- [ ] Pharmacy directory search via Surescripts is a separate licensed product; the practice's own
      pharmacy list is used.

## Migration 100 — notifications, eligibility, claim checks, low stock, per-practice settings

**Run before deploying this code:** paste `backend/migrations/history/global/100_notifications_eligibility_scrub.sql`
into the SQL editor as postgres (safe to re-run). It:
- adds `npi`, `website`, `currency` to `public.practices` and copies the values every practice used
  to share (SEC-53): currency to every practice; NPI and website only when there is a single
  practice. **Practices should open Clinic Settings and check their NPI, tax ID and currency.**
- creates `staff_notification_preferences` and `eligibility_checks` in every practice (and for new
  ones), adds the claim-check columns to `claims` and `low_stock_alerted_at` to `inventory_items`.

Then deploy. What changes:

**Clinic Settings belong to each practice (SEC-53).** They were one shared record, so one
practice's save overwrote another's name, tax ID, phone, NPI and currency.

**Background work after a response no longer borrows a returned connection (SEC-54).**
Notifications, PHI-read audit rows and alerts that run after the response used a database
connection already handed back to the pool; a busy server could interleave them with another
request. Fixed centrally in `backend/db/requestTenantDb.js`.

**My notifications** (Settings → My settings): each staff member chooses, per notification and per
channel (in the app / email / WhatsApp), what they receive. Only notifications their role is
eligible for are offered. Defaults are what was sent before, so nobody's inbox changes on deploy;
billing staff now also get claim-status and payment notices in the app.

**Low-stock alerts** go to everyone who can reorder (raise purchase orders or record stock: by
default admin, billing manager, nurse — and the practice's Roles & Permissions are respected),
each on their chosen channels; admins only when nobody else can act (a solo practice) or when
they switch it on. One alert per dip below the reorder level; restocking re-arms it.

**Insurance eligibility** (patient record → Insurance Information, and the claim form): sends an
X12 270 through the practice's Optum clearinghouse connection and shows the 271 — active or not,
copay, deductible left, coinsurance, out-of-pocket left, plan and dates. Before it can be used:
- [ ] The practice's NPI in Clinic Settings (10 digits, validated) and the payer's **electronic
      payer ID** in Insurance Payers; each patient's member ID and payer.
- [ ] An Optum (formerly Change Healthcare) API account: in Settings → Integrations → Optum set
      client ID/secret, base URL (Optum's API gateway, sandbox first) and, in the settings JSON,
      `token_path: "/apip/auth/v2/token"` and, if Optum gives a different one,
      `eligibility_path` (default `/medicalnetwork/eligibility/v3`). The request/response follow
      Optum's published Medical Network Eligibility v3 schema; the first sandbox run is the real
      verification — tested here only against a stub gateway (`npm run test:eligibility`, 20 checks).

**Claim checks before submission** (claim form, and the Submit button on Claims): rule checks
(identifiers, ICD-10/CPT validity and billability against the code sets, dates and timely filing,
amount, duplicates, prior auth, eligibility) plus an AI review when the **Claim Scrubbing** AI
feature is switched on (Settings → Integrations → AI; PHI anonymised, advisory only). A claim with
errors cannot be marked Submitted or sent as an 837 until it is fixed or an admin/billing manager
overrides with a reason (kept on the claim). Set each payer's **timely filing limit** in Insurance
Payers for the filing-deadline check. Test: `npm run test:claim-scrubbing` (36 checks).

**Labcorp is NOT ready to use with keys alone.** Orders now carry the patient (they read the wrong
table and went out with no patient details), but the Labcorp endpoints and message format in
`labcorpService.js` are not Labcorp's: electronic ordering is set up with Labcorp's connectivity
team (usually HL7 v2 ORM/ORU, or a FHIR/aggregator route they specify), with an account number,
ordering-provider registration and a results interface. Treat it as a project with Labcorp, not a
setting.

## Migration 101 — personal NPI / DEA, US-only identifiers by country, language option

**Run before deploying:** paste `backend/migrations/101_us_identifiers_language_option.sql` into the
SQL editor as postgres (safe to re-run). It adds `npi` and `dea_number` to `public.users` and removes
"Portuguese (Português)" from the Communication Preferences form's language question in every
practice (forms already filled in are unchanged).

What changes:
- **Clinic Settings → Country.** NPI, DEA, X12 eligibility and Surescripts apply only to US
  practices (and US territories). With no country set, USD currency means US. Outside the US the
  NPI field, the personal NPI/DEA fields, the eligibility panel and the claim check's NPI and
  eligibility rules are hidden/off. **Production's practice has no country and uses EUR, so these
  are off for it until a country is set.** Each practice should set its country.
- **User Management → NPI (individual) and DEA number** for clinicians in US practices, validated
  (NPI check digit; DEA format and check digit). E-prescriptions use the prescriber's own NPI/DEA
  (the Surescripts settings JSON stays as a fallback). The Surescripts prescriber ID (SPI) is
  assigned by Surescripts on enrolment and is not entered here.
- **SEC-56:** a doctor could edit any other provider's record in the practice; now only their own.
- The language API and the form designer offer only the five translated languages.
- Audit trail (SEC-55): readable by administrators only; Insights → Compliance hidden from others.

## Migration 102 — Arabic in the communication-language question

Paste `backend/migrations/102_communication_language_arabic.sql` into the SQL editor as postgres (safe to
re-run). It adds "Arabic (العربية)" before "Other" in the Communication Preferences form of every practice,
so the options match the five languages the app is translated into. Forms already filled in are unchanged.

## Migration 103 — data import by CSV and API (practice API keys)

Paste `backend/migrations/103_practice_api_keys.sql` into the SQL editor as postgres (safe to re-run). It
adds `public.practice_api_keys` (hashed keys, `import` scope only). Then deploy.

What ships with it:
- **Settings → Import Data** (admins): suppliers, products & stock, services & prices, insurers, patients
  and appointments. Download each template as CSV or Excel (or one workbook with all of them), choose a
  CSV or Excel file,
  see every problem by row and column before anything is saved, then import. All or nothing; re-running
  the same file adds nothing twice (patients match on MRN, appointments on patient + start time).
- **API** for automated imports: `POST /api/import/{patients|appointments}` (JSON rows or CSV) with a
  practice API key (`Authorization: Bearer ack_…`). The format is published at `GET /api/import/formats`;
  templates at `GET /api/import/templates/{kind}.csv`. Documentation: `docs/integrations/DATA_IMPORT.md`.
- Without migration 103 the CSV screen still works; only creating API keys answers "API keys need
  migration 103".

Verify after deploying: open `https://app.aureoncare.tech/api/import/formats` (JSON, no sign-in), then in
Settings → Import Data download the patients template and run a dry run with it.

## Migration 104 — plan prices in euros (platform is the source of truth)

Paste `backend/migrations/104_plan_prices_eur.sql` (safe to re-run): Essentials €49, Pro €79, Enterprise
€119 a month, per practice. Practices see the new prices at once (they read the platform catalogue).

Pricing flows one way: **platform → Stripe → practices**. In the platform console (Plans):
- changing a linked plan's price pushes a new Stripe price automatically (the old one is archived);
  "Create in Stripe" / "Re-create price in Stripe" does the same by hand;
- "Apply price to existing subscribers" moves Stripe-billed practices to the new price from their next
  renewal (no mid-period charge).
Nothing is read back from Stripe into the catalogue.

## Migration 105 — self-serve free trial and in-app subscribe

Paste `backend/migrations/105_self_serve_trial.sql` (safe to re-run). Then:
- **Free trial, no card:** the signup page offers every active, priced plan with trial days. The person
  confirms their email (one-time link, 24 h) and the workspace is created as `trialing`, with sample
  data unless they untick it. After the trial end date the workspace is read-only until they subscribe.
- **Subscribe:** Settings → Subscription Plans → "Subscribe" goes to Stripe Checkout (days left on the
  trial carry over); the webhook attaches the subscription to the practice.
- **To sell through Stripe** a plan still needs "Create in Stripe" and "Sell on the public signup page"
  in the platform console; without them the trial works and "Subscribe" says to contact you.
- **Sample data** (trial workspaces): Settings → Import Data shows it with a "Remove sample data" button.

## Migration 106 — appointment reminders

1. Paste `backend/migrations/106_appointment_reminders.sql` (safe to re-run): a per-practice delivery
   log so each reminder is sent once per person and channel.
2. In Vercel → Settings → Environment Variables (Production) add **`CRON_SECRET`**: a random string of
   16+ characters. Vercel Cron sends it automatically; without it the job refuses to run.
3. Redeploy. `vercel.json` schedules `GET /api/internal/cron/reminders` daily at 06:00 UTC — the most the
   Hobby plan allows. Each run sends reminders for appointments in the next 24 hours (or the provider's
   own "hours before"). For reminders closer to exactly 24 h, run it hourly: on Vercel Pro change the
   schedule to `0 * * * *`, or call the URL hourly from any scheduler with
   `Authorization: Bearer <CRON_SECRET>`. Running more often never sends anything twice.

Who receives what — each person's own choice:
- **Patients:** on the channels they chose in the patient portal — email unless switched off, WhatsApp
  only if switched on (SMS is not sent: no SMS provider). A provider's booking settings can turn patient
  reminders off or change the hours before.
- **Providers:** My notifications → "A reminder before each of my appointments" (default: in the app).
- **Front desk, nurses, admins:** My notifications → "Tomorrow's appointments in the practice", one
  summary a day (default: in the app; email and WhatsApp give counts only, no patient names).
- Practices whose workspace is read-only (subscription ended) are skipped.

Verify: after the first run, Vercel → Logs shows `[cron] reminders: {...}` with the counts sent.

## Migration 107 — plans by currency (variants per tier)

Paste `backend/migrations/107_plan_tiers_by_currency.sql` (safe to re-run). Each plan gets a **tier**;
existing plans become single-variant tiers, each its own default, so nothing changes until you add a variant.

To sell a plan in another currency: platform console → Plans → **Create plan** with the same **Tier** as the
existing plan (e.g. `clinical_pro`), the new currency and price; then "Create in Stripe" as usual. One active
variant per currency per tier; tick **Default variant** on the one clinics should see when their currency has
no variant of its own.

Who sees which variant (per tier):
- **Practices** (Settings → Subscription Plans): the variant in the currency set in Clinic Settings, else the
  tier's default — and always the plan they are already on.
- **Signup page:** the variant in the currency of the country typed in (else the browser's region), else the
  default. A clinic created by signup is saved with its plan's currency.

## Migration 108 — tier billing (providers and locations included, extras per unit)

Paste `backend/migrations/108_tier_billing.sql` (safe to re-run). It sets, per tier (every currency variant):

| Tier | Providers incl. / max | Extra provider | Locations incl. / max | Extra location | Hosted storage |
|---|---|---|---|---|---|
| Essentials €49 | 1 / 1 | — | 1 / 1 | — | 10 GB |
| Pro €79 | 3 / 10 | €25 | 1 / 3 | €29 | 50 GB |
| Enterprise €119 | 5 / no limit | €29 | 3 / no limit | €19 | 200 GB |

Staff users and patients are unlimited on every paid tier. AI and messaging are not limited or metered:
every integration is bring-your-own-key, so practices pay their providers directly.

Then, in the platform console → Plans, for each linked plan press **"Re-create price in Stripe"** — it now
creates the extra-provider and extra-location prices too (tagged as add-ons). Edit allowances and extra
prices per plan in the new "Tier allowances" fields; a changed extra price is pushed to Stripe on save.
Other currency variants: set their extra prices there (the migration only sets EUR ones).

How it works for practices (Settings → Subscription Plans → "What your plan includes"):
- Adding a provider (doctor) or location beyond the limit is refused with what to do.
- Admins add or remove extra providers and locations; for a Stripe-billed practice the Stripe quantities
  change first (prorated on the next invoice), a refusal changes nothing; Stripe-side changes are recorded
  by the webhook. Trials record them, and they are added to the Checkout when the practice subscribes.
- Changing plan: refused while the practice uses more than the new tier allows; extras carry over within
  the new tier's room, moved to its add-on prices.
- Hosted storage (message attachments, profile photos) is capped per tier; records and documents go to the
  practice's own cloud storage and do not count.

## Migration 109 — the free Listing plan

Paste `backend/migrations/109_listing_plan.sql` (safe to re-run). It adds the plan `listing` (€0, no end date,
feature `listing`): 1 provider, 1 location, 1 staff user, 1 GB of hosted photos.

- **What it covers:** the public practice page and "Find a practice" listing, online booking requests (and the
  booking setup they need: providers, availability, appointment types), confirmed bookings (read only), clinic
  settings, locations, notifications, the Subscription page. Everything else answers 402 "choose a plan"
  (`middleware/listingGate.js`, run inside `authenticate`), and the app shows only those screens.
- **Signing up:** the signup page offers "Create my free listing" — email confirmed by link, like the trial.
- **Moving up:** from Listing a practice starts ONE free trial of a paid plan (Settings → Subscription Plans, or
  the Listing home) or subscribes through Stripe Checkout; a free switch to a paid plan is refused.
- **Moving down:** a practice Stripe does not bill (e.g. a trial that ended) can return to Listing for free if it
  fits its limits; it cannot start another trial.
- New practices are never put on Listing by default (provisioning skips it).

## Migration 110 — billing per practice, and card payments (Stripe Connect)

Paste `backend/migrations/110_billing_per_practice.sql` (safe to re-run). **Paste it before deploying this
release**: the new code reads invoices, quotes, payments and coupons from each practice's own schema.

- **Why:** `billing_quotes`, `billing_invoices`, `billing_payments` and `billing_coupons` (and their item tables)
  were shared tables in `public` with no practice column. Every practice's Billing screens would have shown every
  other practice's records, and their patient links pointed at `tenant_default.patients`, so invoicing a patient
  of any other practice failed. The migration creates them in every practice schema and the template, re-points
  the accounting tables' invoice links, and drops the shared copies when they are empty (production had no rows;
  if a copy has rows it is left in place and a NOTICE says so).
- **Numbering fix:** the invoice / quote / payment number functions read the counter from inside the year, so
  the second number in a year failed ("invalid input syntax for type integer"). They are fixed; numbers now start
  at `INV-2026-000001` in each practice.
- **Stripe Connect columns:** `public.practices` gets `stripe_account_id` and the account's status; invoices get
  their pay link; payments their Stripe references.

### Card payments — what it does

Each practice connects **its own** Stripe account (Settings → Card payments → Connect Stripe; a Standard
connected account, so it signs in to an existing Stripe account or opens one). Patients pay invoices on Stripe's
hosted Checkout page — from a **Pay link** staff copy from Billing → Invoices, or from **Bills → Pay now** in the
patient portal. Each payment is a **direct charge on the practice's account**: the practice's name is on the
card statement, the money goes to its Stripe balance, refunds and disputes are handled in its own Stripe
dashboard. The page names only "Invoice INV-…" and the amount. When Stripe confirms the payment, it is recorded
on the invoice (Billing → Payments, method card) automatically, once. The platform's own Stripe account still
bills practices for AureonCare, as before.

### Card payments — one-time setup

1. **Stripe dashboard (platform account) → Connect → Get started.** Choose the platform / marketplace model with
   **Standard** accounts, fill in the platform profile, and set branding (name, icon, colour) under Connect →
   Settings. In test mode first.
   **Connect is enabled separately for test and live mode** — enable it in the mode that matches
   `AC_STRIPE_SK` (`sk_test_…` → https://dashboard.stripe.com/test/connect, `sk_live_…` →
   https://dashboard.stripe.com/connect). Until then "Connect Stripe" answers *Card payments are not switched
   on for AureonCare yet* and the server log says `Stripe Connect is not enabled on the platform Stripe account`.
2. **Webhooks — two destinations, same URL** `https://<api host>/api/stripe-connect-webhook`
   (Developers → Webhooks → Add destination, both with **Connected accounts**):
   - **Snapshot** destination — events `checkout.session.completed`, `checkout.session.async_payment_succeeded`,
     `charge.refunded`, `invoice.paid`, `invoice.payment_failed`, `customer.subscription.updated`, `customer.subscription.deleted`. Its signing secret → `AC_STRIPE_CONNECT_WHS`.
   - **Thin** destination (payload style "Thin") — events `v2.core.account[configuration.merchant].capability_status_updated`,
     `v2.core.account[requirements].updated`, `v2.core.account.updated`. Its signing secret → `AC_STRIPE_CONNECT_THIN_WHS`.
   Practices' accounts are created with Stripe **Accounts v2** (Stripe no longer accepts v1 for new Connect
   platforms); v2 reports account changes only as thin events. The app re-reads the account from Stripe on each,
   and the Card payments screen also re-checks Stripe while setup is unfinished, so the thin destination makes
   the status update immediately rather than being strictly required.
3. **Vercel env (Production):** `AC_STRIPE_CONNECT_WHS` and `AC_STRIPE_CONNECT_THIN_WHS` = the two signing secrets. `AC_STRIPE_SK` is reused (the
   platform key creates the connected accounts and the Checkout Sessions on them). Optional
   `AC_CONNECT_FEE_BPS` — a platform fee per payment in basis points (100 = 1 %); leave unset for none.
4. Redeploy, then in a practice: Settings → Card payments → Connect Stripe, finish Stripe's form, and check the
   screen says "Patients can pay by card".

## Migration 111 — secure messages and purchase-order lines per practice; refunds from Stripe

Paste `backend/migrations/111_messages_per_practice.sql` (safe to re-run) **before deploying this release**.

- **Why:** the secure-messaging tables (`message_threads`, `messages`, `message_attachments`,
  `message_thread_participants`, `message_read_receipts`) and `inventory_purchase_order_lines` were shared tables
  in `public` with no practice column, like billing before migration 110. Every practice's inbox would have listed
  every other practice's threads, and patient threads and order lines pointed at `tenant_default`, so any other
  practice's messaging and purchase orders failed.
- **Existing messages are moved, not lost.** Production has messages in the shared tables. The migration copies
  every row, with the same id, into the practice it belongs to: a thread by its patient, otherwise by the practice
  of the staff member who started it (with a single practice, that practice), and messages, attachments,
  participants and read receipts follow their thread. Order lines follow their purchase order. Chart records and
  form submissions that link to a message are re-pointed at the practice's own copy.
- The shared tables are **dropped only when every row has been copied**. If a row matches no practice, the
  migration prints `public.<table> has N row(s) not matched to a practice: left in place` and keeps the tables;
  move those rows by hand and re-run.
- **Refunds:** `billing_payments.refunded_amount`. A refund made in a practice's Stripe dashboard now reduces what
  was paid on the invoice (partial refunds add up; a repeated event changes nothing), and marks the payment
  refunded or partially refunded. **Add `charge.refunded` to the Connect webhook's events** (Developers →
  Webhooks → the `/api/stripe-connect-webhook` endpoint → Select events).

## Migration 112 — clinical features (recurring appointments, dental and body charting, psychotherapy notes, outcome measures, vitals)

Paste `backend/migrations/112_clinical_features.sql` (safe to re-run) **before deploying this release**, then load
the two new specialty packs: `npm run packs:load` (with the production database environment), and have a clinician
sign them off as for the other packs (`UPDATE public.specialty_packs SET clinical_review_status = 'approved',
reviewed_by = '…', reviewed_at = now() WHERE code IN ('chiropractic', 'complementary_medicine') AND version = 1;`).
Until then a practice can still apply them by acknowledging they are unreviewed.

| Feature | Where | Notes |
|---|---|---|
| **Recurring appointments** | New appointment → *Repeat* · `/api/appointment-series` | Daily / weekly (chosen weekdays) / monthly, every N, for N sessions (≤ 104) or until a date. Each session is an ordinary appointment linked to the series (own reminder, invoice, status). Clashing sessions are skipped and listed. "This and following" changes time, duration or clinician, or cancels. |
| **Dental chart + CDT** | Patient chart → *Dental Chart* (dentistry practices) · `/api/dental-chart` | FDI numbering with Universal alongside, primary teeth, surfaces, conditions, existing work, treatment plan, completed work → draft invoice with the CDT code on each line. 46 common CDT codes are added to the code catalogue **with AureonCare's own short labels** — the ADA's official descriptors are copyrighted, so they are not shipped. With a CDT licence the operator can load them into `public.medical_codes` (code_type `CDT`, one row per code); there is no import screen for codes yet. |
| **Psychotherapy notes** | Patient chart → *Psychotherapy Notes* (behavioural-health / psychiatry practices, clinicians only) · `/api/psychotherapy-notes` | Separate table, encrypted (the messaging key `AC_MSG_KEY`), readable by their author only — not by colleagues or admins, never in the medical record, portal, exports or AI summary. Every read and write is audited without content. |
| **Superbill + statement** | Billing → Invoices (two new buttons) · portal → Bills · `/api/billing/invoices/:id/superbill`, `/api/billing/patients/:id/statement` | PDF. The superbill carries practice tax ID / NPI, rendering provider NPI / licence, ICD-10 diagnoses, CPT/CDT lines, payments. The statement: balance brought forward, charges, payments, refunds, running balance, ageing (current / 31–60 / 61–90 / 90+). `?format=json` returns the data. |
| **Outcome measures** | Patient chart → *Outcome Measures* · `/api/outcome-measures` | PHQ-9 and GAD-7 forms (behavioural-health pack) are scored on submission (and any older submissions when first viewed): total, published severity band, change since the first, response (≥ 50 %) and remission (< 5). An incomplete questionnaire gets no total. **PHQ-9 item 9 > 0 raises a risk alert.** |
| **Chiropractic, complementary medicine packs** | Practice Setup | Appointment types, services with CPT codes, ICD-10 favourites, intake and consent forms. |
| **Body-region charting** | Patient chart → *Body Chart* (dermatology, chiropractic, physiotherapy, complementary medicine, orthopaedics, podiatry, plastic surgery) · `/api/body-chart` | Front/back figure: click to place a finding; regions, finding types (lesion, mole, rash … subluxation, restriction, trigger point, acupuncture point), size, severity, resolve. |
| **Vitals + trends (API)** | `/api/vitals` | BP, pulse, respiration, temperature, SpO₂, weight, height, waist, hip, body fat, glucose, pain — entered in either unit system, stored metric. `/patients/:id/trends` gives series, first/latest, change, min/max, derived BMI (latest height) and waist-to-hip ratio, BMI and ACC/AHA blood-pressure categories. No screen yet. |

Which chart tabs appear follows the practice's specialties (Practice Setup); the server enforces the psychotherapy-note
rule itself. Dental chart, body chart and outcome measures use the *Clinical Records* permission (reception has none by
default); vitals use *Patients → health metrics*.

## Migration 113 — meal plans and food database, group-session capacity, recurring patient memberships

Paste `backend/migrations/113_nutrition_groups_memberships.sql` (safe to re-run) **before deploying this release**.

| Feature | Where | Notes |
|---|---|---|
| **Food database** | `public.food_items` (shared, 116 common foods, per 100 g) + each practice's own foods | Values are rounded reference values from public food-composition tables (USDA FoodData Central / UK CoFID) — good for planning, not dosing. Practices add their own products (Meal plan editor → *Your own food*). Allergen tags per food. |
| **Meal plans** | Patient chart → *Meal Plans* (nutrition, complementary medicine, endocrinology, GP, internal medicine, fertility, paediatrics practices) · `/api/meal-plans` | 1–14 day plans, six meals a day, lines "every day" or per day, quantities in grams or servings. Totals per day and meal, daily average vs kcal / protein / carbohydrate / fat targets, energy split, **warning when a food's allergens match the patient's recorded allergies**. Copy a plan as a template, print as PDF, share in the portal (patient → *Meal plan*). A line keeps its nutrient snapshot, so editing a food later never changes a plan. |
| **Group sessions** | Scheduling → *Group Sessions* · `/api/group-sessions` · portal → *Classes* | A session has places; when full, new people join a **waitlist** and are booked automatically when a place frees up (someone cancels, or the capacity is raised). Each booked person gets an ordinary appointment (reminders, portal, invoice). Attendance (attended / no-show) completes their appointment. Weekly series. Sessions can be offered for **online booking** in the portal. A session blocks the provider's time even before anyone books. An appointment type can carry a default capacity (`PUT /api/group-sessions/types/:name/capacity`). |
| **Memberships** | Billing → *Memberships* (plans, members) · patient chart → *Membership* · portal → *Bills* | Plans billed monthly / quarterly / yearly with sessions included per period (or unlimited), a discount on other services, joining fee and minimum term. **Invoice billing:** an invoice per period from the daily job; 14+ days overdue → *past due* (benefits pause) until paid. **Card billing:** a Stripe subscription on the practice's own account (Card payments) — the patient enters a card once; renewals are recorded automatically. Completed visits count against the allowance. Cancel at period end (minimum term applies; staff can override). Patients can join plans marked *online* and cancel in the portal. |

**New daily job:** `vercel.json` now has a second cron, `/api/internal/cron/memberships` (05:30 UTC), using the same
`CRON_SECRET`. **Stripe:** add these events to the *snapshot* Connect destination (`/api/stripe-connect-webhook`):
`invoice.paid`, `invoice.payment_failed`, `customer.subscription.updated`, `customer.subscription.deleted` (card-billed
memberships). Permissions: meal plans under *Clinical Records*; group sessions under *Appointments*; membership plans under
*Services & Pricing*; patients' memberships under *Patients* (reception can enrol).

## Migration 114 — importing ICD-10, CPT and CDT codes

Paste `backend/migrations/114_medical_code_import.sql` (schema only, small, safe to re-run). It extends the shared code
catalogue (`public.medical_codes`: long description, section, payer guidance, source, version) and adds the import log
(`public.code_imports`). **Then load the CDT 2026 codes** in the platform console → **Codes**: type *CDT*, file
`CDT_Codes_2026.xlsx` (sheet *All CDT Codes* is picked automatically), source *HMSA 2026 PPO Standard CDT Guide*,
version *CDT 2026* → *Check file* → *Import*. Expect 836 codes (6 rows are printed twice in the guide and counted as
duplicates). Each code gets its ADA descriptor and section; HMSA's frequency limitations, exclusions and submission
requirements are kept **as that payer's guidance** (labelled with the source) — one insurer's rules, not universal ones.
Dentists see the descriptor and that guidance when they pick a code on the dental chart.

**Importing more codes** (platform operators — the catalogue is shared by every practice):
- **Platform console → Codes:** choose CDT / CPT / ICD-10, a CSV or Excel file (the sheet with a code column is picked
  automatically), a source and version, then *Check file* (nothing is saved) and *Import*. Rows go up in batches, so a
  full ICD-10-CM release works. Headers are matched flexibly ("Code", "CDT Code", "CPT Code", "ICD-10-CM Code",
  "Description", "Description of Service", "Long Description", "Section Name" …). Owners and support operators can
  import; every import is logged (Recent imports) and in the platform audit.
- **Command line** for very large files: `npm run codes:import -- --file codes.xlsx --type ICD-10 --source "CMS ICD-10-CM FY2026" --version 2026 [--dry-run]`.
- Rules: codes are validated per type (ICD-10 `E11.9` — a missing dot is added; CPT 5 characters incl. F/T/U; CDT
  `D####`); duplicates in a file keep the first; a code that exists as another type is never overwritten; payer
  guidance is replaced for the same source and kept for other sources; *Add new codes only* leaves existing codes as
  they are.
- **Licensing:** CPT descriptors are the AMA's and CDT descriptors the ADA's — import them only under a licence that
  covers distributing them to your practices.

## Migration 115 — WhatsApp per practice (new-message alerts only)

Paste `backend/migrations/115_practice_whatsapp.sql` (small, safe to re-run). It adds `public.practice_whatsapp`
(each practice's own connected number, token encrypted) and, in every practice schema, `whatsapp_contacts` (verified,
opted-in phones of patients and staff) and `whatsapp_events` (delivery ids and statuses, never message content).

What it does:
- Settings → **WhatsApp** (admins): connect the practice's own number, set the mode (*Alerts only* by default, or
  *Paused*) and set the approved alert template.
- **My notifications** (staff) and the **portal profile** (patients): verify your phone by sending `VERIFY <code>` to
  the practice's number. Patients first read and accept a short notice: WhatsApp is run by Meta, the
  practice name is visible on the phone, replies are not read, and STOP works at any time. The accepted notice version
  and time are recorded.
- After that, a new secure message sends a short WhatsApp alert with no content, at most once per thread every 15
  minutes.
- STOP and START work at any time. Other texts get one automatic "not read here — emergency? call your local number"
  reply.
- The staff message directory and patients' care-team lists now show only members of the practice. Colleagues cannot
  message staff of another practice.

Vercel environment variables (backend): `AC_META_APP_SECRET`, `AC_WA_WEBHOOK_VERIFY_TOKEN` (random), and for Embedded
Signup also `AC_META_APP_ID` and `AC_META_ES_CONFIG_ID`. `AC_META_GRAPH_VERSION` is optional and defaults to `v21.0`.
Meta webhook: `https://app.aureoncare.tech/api/whatsapp-webhook`, field **messages**. All the Meta, template, payment and
legal steps are in **docs/integrations/WHATSAPP_SETUP.md**.

## Migration 116 — deposits, no-show / late-cancellation fees, gift vouchers (and pack v2)

1. Paste `backend/migrations/116_deposits_vouchers_fees.sql` (safe to re-run). It adds fee and deposit settings to
   appointment types, deposit / fee state to appointments, `gift_vouchers` and `gift_voucher_redemptions`, and the
   payment method `gift_voucher`, in every practice schema.
2. Paste the regenerated `backend/scripts/manual/apply-specialty-packs.sql`. It adds pack **v2** for psychiatry
   (PHQ-9, GAD-7, DAP / BIRP / therapy SOAP notes), behavioural health (the progress notes) and complementary medicine
   (TCM intake / follow-up, homeopathic case-taking / follow-up). New practices get v2. Existing practices pick up the
   new forms from Practice Setup → their specialty → **Upgrade**; edited rows are never overwritten.

What practices see:

- **Patients ▸ Patient History ▸ Vitals:** record vitals and body measures, in metric or imperial, and see trends with
  BMI and blood-pressure categories.
- **Member pricing:** a new invoice for a member gets the plan discount automatically, and a visit already counted
  against included sessions is priced at zero. The invoice notes say so. Send `applyMemberPricing: false` to skip it.
- **Scheduling ▸ Appointment Types ▸ Deposits and fees:**
  - A deposit is invoiced when an appointment of that type is booked online or in the portal, or for every booking.
    It is paid by card from the portal or a link, and taken off the visit's invoice ("Less deposit paid").
  - A no-show, or a cancellation inside the notice period, raises the fee; a paid deposit is kept towards it.
  - A cancellation in good time marks a paid deposit **refund due**. Refund it in Stripe or at the desk.
  - Fees can be waived (`POST /api/appointment-fees/appointments/:id/waive`).
- **Billing ▸ Gift vouchers:** sell vouchers, paid at the desk or on an invoice; a voucher becomes usable once its
  invoice is paid. Redeem them against any open invoice, in part or in full, reverse a redemption, and void an unused
  voucher.

Tests: `npm run test:billing-extras` (36 checks).

## Migrations 117 and 118 — gum charting, recalls, outcome measures, online vouchers, osteopathy; typed prescriptions

Paste these, in order. Each is safe to re-run.

1. `backend/migrations/117_gum_recalls_herbal_measures.sql`: the tables `perio_exams`, `recall_rules`,
   `patient_recalls`, `body_chart_photos` in every practice; decimal outcome scores; the voucher columns
   `source` and `emailed_at`; and the `osteopathy` specialty.
2. `backend/migrations/118_outcome_measure_forms.sql`: the PCL-5, AUDIT, K10, WHO-5, EPDS, pain-rating and PSFS
   questionnaires as base forms in every practice. New practices get them automatically.
3. `backend/scripts/manual/apply-specialty-packs.sql` (regenerated): adds the osteopathy pack v1.

What practices see:

- **Patients ▸ Outcome Measures:** nine scored questionnaires, each with its own bands, direction and response rule.
  Self-harm items flag on PHQ-9 and EPDS. Also switched on for chiropractic, physiotherapy, osteopathy,
  complementary medicine, sports medicine and obstetrics.
- **Patients ▸ Gum Chart** (dental practices): six sites per tooth (depth, recession, bleeding, plaque), plus
  mobility and furcation. Summary: mean depth, sites of 4 mm or more and 6 mm or more, bleeding and plaque %, and
  the change since the last exam.
- **Scheduling ▸ Recalls:**
  - Rules such as "Scale and polish every 6 months" create a recall when a matching visit is completed.
  - Booking a matching visit marks the recall booked; cancelling that booking makes it due again.
  - Reminders are emailed by hand, in bulk, or daily. The daily run is inside the 06:00 reminders cron, so no new
    cron entry is needed.
- **ePrescribe ▸ Type it in:** any medicine not in the drug list, or a herbal or compounded formula, is typed in by hand,
  with an optional composition (one ingredient per line). Typed items are not interaction-checked and are not sent
  electronically (`send-erx` answers 422). **Print All** now prints for real: one locked PDF of the prescriptions on
  the practice letterhead, with a signature line (`GET /api/prescriptions/print?ids=…`). There is no separate herbal
  module.
- **ePrescribe ▸ Email:** sends the same locked PDF as an email attachment to the pharmacy, the patient or another
  address (`POST /api/prescriptions/email`). The email body carries no clinical details; each send is written to the
  audit log. Needs SMTP (`AC_SM_U` / `AC_SM_W`); without it the button answers "email is not set up" (503).
- **Body Chart ▸ Photos** (camera button on each finding): dated photos of a mole, lesion or wound, compared side by
  side or blended as an overlay. Shrunk to 2048 px in the browser, stripped of metadata, stored encrypted, counted
  towards the plan's storage, and never shown in the patient portal. Opening one is audit-logged.
- **Patient chart:** vitals and body measures are recorded and trended in the chart overview. There is no separate
  Vitals tab.
- **Billing ▸ Gift vouchers ▸ Sell online:**
  - Buyers purchase at `/p/<slug>/gift-vouchers` and pay through Stripe Checkout on the practice's own account.
  - The existing Connect webhook (`checkout.session.completed`) records the payment and emails the code to the
    buyer and the recipient.
  - It needs a public practice profile (Link only or Searchable) and card payments enabled.
  - Unpaid online purchases lapse after two days.
- **Osteopathy:** can be chosen in Practice Setup. It adds services, appointment types, a case history, a consent
  form and a treatment note, and turns on the body chart and outcome measures.

Tests: `npm run test:practice-extras` (54 checks).

## Migrations 119 and 120 — imaging, food diary, medication monitoring, larger food database; features by specialty

Paste these, in order. Each is safe to re-run.

1. `backend/migrations/119_imaging_food_diary_monitoring.sql`: the tables `clinical_images`, `food_diary_entries`,
   `food_diary_reviews`, `med_monitoring_plans`, `med_monitoring_results` in every practice; `source` and `fdc_id` on
   the food catalogue and the practice's own foods.
2. `backend/migrations/120_food_catalogue.sql`: 846 more foods in the shared catalogue (962 in all). It is generated by
   `node backend/scripts/build-food-catalogue-sql.js` from `backend/data/foods/catalogue-2026-12.json`.

Optional environment variable (Vercel): `FDC_API_KEY`, a free key from api.data.gov for USDA FoodData Central. Without it
the shared `DEMO_KEY` is used, which allows only a few searches an hour.

**Features follow the practice's specialties.** Choosing specialties in Practice Setup (applying their packs) switches
these on, in the chart, the menus and the API. A practice without the specialty gets "not enabled for your practice"
(403, `feature_not_enabled`):

| Feature | Specialties |
|---|---|
| Dental chart, gum chart | dentistry, orthodontics, endodontics, periodontics, oral surgery |
| Imaging | dental specialties, chiropractic, osteopathy, physiotherapy, orthopaedics, podiatry, sports medicine, spine surgery, joint replacement, rheumatology, radiology |
| Body chart | dermatology, chiropractic, osteopathy, physiotherapy, complementary medicine and musculoskeletal specialties |
| Outcome measures | behavioural health, psychiatry, general practice, internal medicine, geriatrics, chiropractic, physiotherapy, osteopathy, complementary medicine, sports medicine, obstetrics |
| Meal plans, food diary | nutrition, complementary medicine, endocrinology, general practice, internal medicine, fertility, paediatrics |
| Psychotherapy notes | behavioural health, psychiatry |
| Medication monitoring | psychiatry |

The dental chart, body chart, outcome measures and meal plans were only hidden in the chart before; the API now
refuses them too. A practice that has used them without choosing a specialty should choose one in Practice Setup.

What practices see:

- **Patients ▸ Imaging:**
  - Upload X-rays, intra-oral images, scans and clinical photos as JPEG, PNG or DICOM.
  - A DICOM file is decoded in the browser. A viewing copy (PNG or JPEG, at most 3072 px and about 3 MB, so it fits
    the hosting platform's 4.5 MB request limit) is stored with its pixel spacing and a few non-identifying DICOM
    fields. The original stays in the practice's imaging system.
  - Compressed DICOM (JPEG 2000, JPEG-LS, lossless JPEG, RLE) and multi-frame files are refused, with advice to
    export a JPEG or PNG.
  - Images are linked to teeth (FDI) or a body site.
  - The viewer zooms, pans, rotates, adjusts brightness and contrast, inverts, and measures (in mm when calibrated).
    Any two images can be compared side by side, and each image has a report.
  - Images are encrypted at rest, counted towards storage, audit-logged when opened, and never shown in the portal.
- **Meal plans ▸ food search:**
  - 962 foods.
  - "Not here? Search USDA FoodData Central" copies a food (including branded products) into the practice's own foods
    once, with its serving. Carbohydrate is converted to exclude fibre.
- **Food diary:**
  - Patients log meals in the portal (**Food diary** tab, only where the practice has the feature). They pick from the
    food list or type an entry, and can add an amount, the time, hunger (0–10), notes and a photo.
  - Staff see the diary in the chart overview: a week at a time, day totals against the active plan's targets, and
    the entries and photos. Comments go to the patient, or stay private.
- **Patients ▸ Monitoring** (psychiatry):
  - Protocols for clozapine, lithium, valproate, carbamazepine and antipsychotic metabolic checks. Schedules and bands
    follow common UK/EU guidance, and the bands can be changed per patient.
  - Prescribing one of these medicines starts its plan.
  - Results are entered by hand. Weight, waist and blood pressure come from vitals.
  - Red and amber results and overdue checks show at the top of the chart and in **Clinical ▸ Medication monitoring**.
  - The daily reminders cron emails each prescriber once about new alerts. The email has no patient details.

Tests: `npm run test:imaging-diary-monitoring` (64 checks); `test:clinical`, `test:wellness` and `test:forms` were
updated for specialty gating and migration 118.

## Migration 121 — self-serve Data Processing Agreement and subprocessor list

1. Paste `backend/migrations/121_dpa_acceptances.sql` (the table `public.dpa_acceptances`). Safe to re-run.
2. Deploy. The public pages are static: `/dpa.html` (DPA version 1.0) and `/subprocessors.html` (version 2026-12-01).
   The Terms (§6.2, §6.4, §6.6), the Privacy Policy (§6, §7) and every public footer now link to them.
3. **Settings ▸ Data processing agreement** (administrators): read the DPA, record acceptance (legal entity, address,
   signer, position, notice email). Each acceptance is kept; `GET /api/legal/dpa`, `POST /api/legal/dpa/accept`.
   `GET /api/legal/subprocessors` is public.

Changing a subprocessor:
- Edit `backend/data/legal/subprocessors.json` (new `version`, a line in `changes`).
- Run `npm run legal:build`, which regenerates both pages.
- Email the notice addresses at least 30 days before the change: `SELECT DISTINCT ON (practice_id) notice_email
  FROM public.dpa_acceptances ORDER BY practice_id, accepted_at DESC`. Use the practice administrators for practices
  without a record.

Data minimisation that the DPA relies on (made in the same change): video-meeting titles sent to Zoom, Meet, Teams
and Webex are now "Telehealth session" (no patient name), and patient calendar events no longer carry the visit
reason.

Tests: `npm run test:dpa` (16 checks).

## Migration 122 — integration secrets encrypted at rest; no fallback video links; company name

1. Paste `backend/migrations/122_sealed_integration_secrets.sql`. It widens the secret columns of
   `backup_provider_settings` and `vendor_integration_settings` to `text`. Safe to re-run.
2. Deploy. From then on, the credentials of connected services are written sealed with AES-256-GCM under `AC_MSG_KEY`
   (`backend/utils/secretBox.js`). This covers OAuth access and refresh tokens, client secrets, API keys, passwords
   and webhook secrets, for video providers, cloud storage, sign-in and calendar, and vendor connectors.
3. Values stored before this change are still read correctly. The daily reminders cron seals them on its next run
   (`sealedSecrets` in its output), so there is no manual step. On 7 December 2026 production had 10 rows to seal.
   To do it at once: `npm run secrets:encrypt` (`-- --dry` to count first), with the production `AC_DB_*` and
   `AC_MSG_KEY`.
   **`AC_MSG_KEY` must stay the same**: changing it makes sealed secrets, like messages, unreadable.

Also in this change:
- There is no fallback video room. A telehealth booking without a connected provider (Zoom, Meet, Teams, Webex) is
  saved without a link, and the practice adds its own. Links on `meet.aureoncare.tech` are no longer created. None
  existed in production.
- The legal party is **RAJ Technologies**; AureonCare is the product name. This covers the Terms, Privacy Policy, DPA,
  subprocessor list, the in-app terms and privacy pages, public footers and email footers.

Tests: `npm run test:sealed-secrets` (20 checks); `test:settings-authz` and the email branding test were updated.

## Migration 123 — sign-up failing with "permission denied for table messages" (urgent)

Since migration 073 a new practice's tables are created by the database owner. The app's restricted role then tried
to add the secure-messaging trigger itself, and only a table's owner may do that, so every self-serve sign-up
failed. The failed sign-ups were rolled back cleanly; two had failed by 7 December 2026.

1. Paste `backend/migrations/123_tenant_trigger_provisioning.sql`. It adds `control.attach_tenant_triggers(schema)`,
   which runs as the owner like `control.provision_schema`, and adds the trigger to any practice missing it.
2. Deploy. Sign-up calls that function. If the function is missing, the practice is still created and the trigger
   is added once 123 is pasted.

**Both steps are needed.** The code that is live now adds the trigger itself and keeps failing until it is
replaced.

A sign-up whose setup fails now goes back to "pending" with its link intact, so the same email link works once
the problem is fixed. Before this, the link was cancelled. The two people who signed up on 2 December need to
sign up again.

Pre-authorisations: a request with the optional service dates left empty failed with "Failed to create
preapproval" (400), because an empty string is not a date. Empty optional fields are now stored as empty, the
required ones are checked with readable messages, and the form shows the server's reason.

Tests: `npm run test:signup-preapproval` (7 checks; provisions a practice as the restricted `aureoncare_app` role).

## Migrations 124–129 — catalogue history, translated packs, intake fields, verified domains and identity sync, recall outreach, memberships as offerings

Paste these into the Supabase SQL editor **in order**. Each is safe to re-run and fans out to the template and
every practice schema (the tenant runner's equivalents are `tenant/029`–`034`).

| # | File | What it does |
|---|------|--------------|
| 124 | `124_catalogue_soft_delete.sql` | Appointment types, service categories, offerings and form templates get `deleted_at`. Deleting one turns it off and keeps the row, so existing appointments, forms, invoices and claims still show it (marked "deleted" or "inactive"). Appointment type names are unique only among types that are not deleted. |
| 125 | `125_pack_source_key.sql` | Specialty-pack rows remember the pack's own key (`source_key`), so packs can be applied in German, French, Spanish or Arabic and still be upgraded or replaced later. |
| 126 | `126_intake_medication_payer_fields.sql` | Form field types `medication_list` (search, chips, free text) and `payer` (payer list or typed name). The library intake and insurance forms switch to them unless the practice customised them. Data only. |
| 127 | `127_verified_domains_identity_fields.sql` | One practice per **verified** email domain (unverified claims can be shared); `users` gains date of birth, gender and address so account and chart stay in step. |
| 128 | `128_recall_contacts.sql` | `recall_contacts` (each call, email or message logged against a recall) and `patient_recalls.call_back_on`. |
| 129 | `129_memberships_from_offerings.sql` | `healthcare_offerings.offering_kind` and `membership_plans.offering_id`. Every existing plan gets an offering in a "Memberships" category with a membership price line. |

After pasting:

1. Deploy.
2. Regenerated manual pack SQL: if you apply packs by hand, use the new
   `backend/scripts/manual/apply-specialty-packs.sql` (it now carries `source_key`).
3. Identity reconciliation (one-off, after 127): run `npm run identities:reconcile` against production to see
   accounts whose name, date of birth, gender, phone, email or address disagree with the patient chart or
   provider record. Review the report, then run `npm run identities:reconcile -- --fix`. The most recently
   updated side wins; an email another account already uses is reported, never copied. From now on edits on
   either side are copied to the other (`services/identitySync.js`).
4. Archive database (optional): archiving is now off unless `AC_ARCH_URI` (a full connection string — use the
   Supabase **pooler** host, not `db.<ref>.supabase.co`, which has no IPv4 address and fails on Vercel with
   `ENOTFOUND`) or `AC_ARCH_H`/`AC_ARCH_P`/`AC_ARCH_N`/`AC_ARCH_U`/`AC_ARCH_W` are set. Without them the
   startup warning is gone and Admin ▸ Archive explains that archive storage is not set up.
5. AI recall outreach: Settings ▸ AI ▸ enable "Recall outreach" (feature `recall_outreach`) if you want the AI
   draft button on Recalls. The priority score and "Log contact" work without AI.

Tests: `npm run test:catalogue-history`, `test:specialty`, `test:pack-replace`, `check:pack-translations`,
`test:identity-sync`, `test:domain-signup`, `test:domains`, `test:recall-screening`, `test:wellness`.

## Migration 130 — new-practice sign-ins, sample data accounts, time zones by country

**Bug fixed:** adding a patient under Admin ▸ Users wrote the patient's chart through the shared database
connection instead of the practice's own schema. In a new practice the chart landed in `tenant_default` (or
nowhere) with the portal switched off, so the patient could not sign in. Staff accounts were not affected.
Production check on 8 December 2026: one patient account affected (the new practice created on 7 December).

1. Paste `backend/migrations/130_sample_accounts_and_chart_repair.sql`. It
   - adds `users.is_sample` (sample accounts never take a staff or provider seat),
   - creates the missing chart in the patient's own practice from the account, with the portal on when the
     account has a password, and deletes the misplaced copy in another practice only if nothing there refers
     to it. The NOTICE says how many charts it created and removed.
2. Deploy.

From now on a trial's sample data includes an account for each sample patient (same id, name and email, no
password) and a sample clinician ("Sam Sample") who holds the sample appointments. "Remove sample data"
deletes them too. Trials created before this keep their old sample data; removing and re-adding it is not
offered, so leave them as they are.

Time zones: every country picker now narrows the time zone list to that country and picks its zone (Admin ▸
Practice settings, Admin ▸ Users, Admin ▸ Locations, and sign-up).

Tests: `npm run test:new-tenant-accounts` (19 checks), plus `frontend/src/utils/timezones.test.js`.

## Migration 131 — rescheduling, cash/cheque payments, account deletion, cancel fix; Availity and SSI Group

1. Paste `backend/migrations/131_reschedule_payments_account_deletion.sql` (re-runnable). It adds the
   reschedule history columns to appointments, who recorded / voided a payment, allows payment method
   `bank_transfer` and status `voided`, and adds `users.deleted_at` with status `deleted`.
2. Deploy the app. Nothing new is needed in the environment.

What changes for people:
- **Patients reschedule** from the portal and the mobile app, held to the same clash checks as booking and
  the practice's notice period (Settings ▸ appointment settings, or per provider). Turning online
  rescheduling off is per provider.
- **Patient cancel** now goes through `POST /api/patient-portal/:pid/appointments/:aid/cancel`, which applies
  the cancellation notice period and raises the appointment type's late-cancellation fee. The old portal
  DELETE now cancels instead of deleting the appointment.
- **Security:** `/api/scheduling/cancel/:id` and `/api/scheduling/reschedule/:id` needed no sign-in at all;
  they now need a session and the right role. `POST/PUT/DELETE /api/billing/payments` now need Accounts ▸
  Payments permission.
- **Payments at the desk:** each invoice has a Payments panel to record cash, cheque (cheque number required),
  bank transfer or other, and to void a manual payment (admins). Card payments still come from Stripe.
- **Delete my account** (web and mobile, staff and patients): type DELETE MY ACCOUNT and the password (or a
  fresh Google / Microsoft sign-in). The practice keeps the chart, appointments and bills. The last admin of a
  practice and a subscription owner are blocked until someone else takes over.
- **Clearinghouse:** Admin ▸ Integrations has one clearinghouse setting with Optum, Availity or SSI Group.
  Availity needs a client ID and secret from the Availity developer portal (sandbox first); SSI Group needs
  the submitter ID and account details SSI issues, and claims are exported as a file for upload. See
  `docs/integrations/AVAILITY_SETUP.md` and `SSI_GROUP_SETUP.md`. Pre-authorisation still goes through
  Optum only.

Fixed in the next section: the reminder emails' "Cancel Appointment" button now opens the portal.

Tests: `test:portal-reschedule` (44), `test:manual-payments` (28), `test:account-deletion` (33),
`test:appointment-cancel` (39), `test:clearinghouse-vendors` (37).

## Migrations 132–134 — renamed types, pack medication pickers, push notifications, saved cards; card readers, Availity pre-auth, SSI upload

1. Paste, in order (each is re-runnable):
   - `backend/migrations/132_type_renames.sql` adds `appointment_types.previous_names`, and switches the "current
     medicines" question of specialty-pack forms the practice has not customised to the medication picker.
   - `backend/migrations/133_push_devices.sql` creates `public.push_devices` (one row per phone; RLS on).
   - `backend/migrations/134_saved_cards.sql` adds `patients.stripe_customer_id` in every practice schema.
2. Run `npm run packs:load` against production once, so the packs themselves carry the medication picker
   (new practices and pack refreshes).
3. **Stripe Connect webhook:** in the platform's Stripe dashboard, add `payment_intent.succeeded` to the
   events of the Connect webhook endpoint (`/api/stripe-connect-webhook`). It records card-reader and
   saved-card payments if the app is closed before it sees them.
4. **Push notifications (mobile):**
   - `cd mobile && eas init` once, so `app.json` has `extra.eas.projectId`; push tokens need it. Commit it.
   - Upload the APNs key (`eas credentials`, iOS) and the FCM V1 service-account key (Android) to Expo.
   - Optional server settings: `AC_EXPO_ACCESS_TOKEN` (if "enhanced push security" is on in Expo) and
     `AC_PUSH_ENABLED=false` to stop sending without a deploy. Devices still register while it is off.
5. **Card readers (optional, per practice):** the practice registers Stripe Terminal smart readers (Stripe
   Reader S700 or BBPOS WisePOS E) in its own Stripe dashboard under Terminal ▸ Readers. Nothing to set up in
   AureonCare; readers appear in the mobile app's invoice sheet under "Take card payment".
6. **SSI Group (if used):** enter the receiver ID SSI confirms (the claim file still says `SSIGROUP` until
   then) and, for automatic upload, the SFTP host and folder. Without an SFTP host, claims are still exported
   as a file.
7. Deploy the app. Then build and submit the mobile app (`docs/mobile/PUBLISHING.md`).

What changes for people:
- **Renamed appointment types:** older appointments show "Old name (renamed to New name)".
- **Medication picker** on all specialty-pack intake forms (32 packs), not only the standard intake form.
- **Partially paid** badge stays on one line; required-field asterisks and the Subscription Plans card text
  pass contrast.
- **Group Sessions** (staff) shows only for the specialties that use classes, as the patient tab already did.
- **Reminder emails:** View, Reschedule and Cancel buttons open the patient portal on that appointment.
- **Availity:** eligibility now shows copay, coinsurance, deductible (total and remaining) and out-of-pocket;
  pre-authorisation is submitted to Availity's service-review API when Availity is the clearinghouse.
  Paths and response shapes still need confirming against a live Availity account.
- **SSI Group:** claims upload over SFTP when a host is set.
- **Mobile, patients:** push notifications (messages, appointments, prescriptions, lab results, video
  visits, payments), a Notifications switch in More, and saved cards: add a card on Stripe's page, pay an
  invoice in a tap, remove a card. If the bank asks for a 3-D Secure check, the app opens the hosted page.
- **Mobile, staff:** push notifications, quick clinical notes (free text or SOAP) from the patient list and
  chart, and card-present payments on the practice's readers, alongside cash, cheque and transfer.

Known:
- Optum pre-authorisation is still a stand-in (it runs an eligibility check and marks the request
  submitted); Optum claim submission is also simulated. Both need Optum's real endpoints and a contract.
- Tap to Pay on the phone itself (no reader) needs Stripe's native SDK and Apple's Tap to Pay entitlement.
- Saved cards are in the mobile app only; the web portal still pays through the hosted page each time.

Tests: `test:push` (21), `card-payments` (73), `clearinghouse-vendors` (51), `catalogue-history` (35),
`clinical-features` (69), `email/branding` (405), `appointment-cancel` (42), `open-items` (38),
`vendor-tenancy` (26); mobile `npm test` (206).

## Migration 135 — mobile sign-in fixes, push reminders, autopay, invoice PDF, web saved cards, 837D

1. Paste `backend/migrations/135_push_reminders_autopay.sql` into the Supabase SQL editor (safe to re-run). It adds
   `push` to the reminder delivery channels, the autopay columns on `patients` (card, consent time, consent wording)
   and the autopay attempt columns on `billing_invoices`.
2. Deploy the server and web app, then build the mobile app again (the sign-in fixes need both sides).
3. Nothing new to schedule: autopay runs inside the existing daily `/api/internal/cron/memberships` job.
   `/api/internal/cron/autopay` runs it on its own if wanted.
4. Dental practices billing US insurers: fill in the practice NPI, the 9-digit tax ID (EIN) and the primary
   location's street, city, state and ZIP+4; each dentist's NPI (Admin → Users); and the patient's insurance member
   ID and payer with its electronic payer ID. The 837D button lists whatever is missing.

What changes for people:
- **Mobile sign-out after sharing:** fixed. The patient app's Notifications called a staff-only route; the 401 it
  returned signed the patient out when the screen reloaded after the share sheet. Patients now have their own
  notifications routes, and a stray 401 is checked before the app signs anyone out.
- **"CSRF validation failed" on signing in again:** fixed. The app no longer stores or sends web cookies; it
  identifies itself with an `X-AureonCare-Client: mobile` header and is exempt from the cookie CSRF check, like
  bearer-token requests. Sign-out also clears any old cookies on the server.
- **Notifications (web, staff):** "Clear all" and delete now act on your own notifications only; before, "Clear all"
  removed every notification in the practice.
- **24-hour reminder by push:** patients with the app get the reminder as a push as well (unless they turned push
  off); the clinician gets one when in-app reminders are on.
- **Autopay (app and web portal):** a patient picks a saved card and ticks the consent wording; invoices are then
  charged on or after their due date. A failed charge is recorded and the patient is told; there is no automatic
  retry. Removing the card turns autopay off.
- **Saved cards in the web portal:** Bills → Saved cards: add a card on Stripe's page, remove it, pay a bill in one
  click (if the bank asks for confirmation, the portal opens the hosted page), and autopay.
- **Plain invoice PDF:** patients (portal and app) and staff (Billing → Invoices, the app) can download the invoice
  itself, separate from the superbill. Draft invoices have none.
- **837D dental claims:** Dental chart → completed procedures → "Dental claim (837D)" saves a claim with the CDT
  codes and downloads the X12 5010 file for the clearinghouse (teeth sent as Universal numbers, surfaces included).
  It needs claims permission (admins and billing by default). Resending the claim from Billing → Claims uses the
  same 837D.

Known:
- The 837D has been checked against the 005010X224A2 layout in tests, not yet accepted by a live clearinghouse.
  Send a test file (`test_mode`) through yours first. No ADA paper claim form.
- Coordination of benefits (secondary insurance), dependants (patient ≠ subscriber), prior-authorisation numbers
  and attachments (X-rays, perio charts) are not in the 837D yet.

Tests: `mobile-session` (16), `appointment-reminders` (26), `card-payments` (85), `clinical-features` (84),
`claim-scrubbing` (36), `clearinghouse-vendors` (51), `parser-fuzz` (10); frontend (247); mobile `npm test` (207).

## Migration 136 — 42 CFR Part 2; HIPAA review; specialty packs by SQL

1. Paste `backend/migrations/136_part2.sql` into the Supabase SQL editor (safe to re-run).
2. Paste `backend/data/specialty-packs-sql/part-01.sql` (the SQL version of `npm run packs:load`; regenerate
   with `npm run packs:sql` after editing a pack). Production's packs date from 1 December, so this brings in
   the medication pickers. Approved versions are never overwritten.
3. Vercel environment:
   - `AC_DB_CA`: Supabase's SSL certificate (Project Settings → Database → SSL configuration → download), pasted
     as one value with `\n` for line breaks. The server then verifies the database's certificate.
   - Optional `AC_DEFAULT_IDLE_MINUTES` (default 30; `0` turns the default off). Practices can still set their own.
   - `REACT_APP_HIPAA_BAAS_SIGNED=true` **only** after the BAAs in `docs/compliance/HIPAA_ASSESSMENT.md` section 3
     are signed. Until then the dashboard badge reads "HIPAA safeguards".
4. Deploy.

What changes for people:
- **42 CFR Part 2:** patient chart → *42 CFR Part 2*. Clinicians mark a patient; staff record consents (single
  TPO consent or a named recipient and purpose) and log disclosures made outside the system. For a marked
  patient, FHIR sync/export, claims (837, 837D, clearinghouse), Labcorp orders, e-prescriptions and
  prescriptions emailed to a pharmacy are refused without a consent; emergencies are allowed for treatment
  with a recorded reason. Documents carry the 2.32 notice; FHIR carries the Part 2 security labels. Patients
  see consents and every disclosure in the portal's *Privacy* tab and can revoke there.
- **Signed out after 30 minutes idle** by default (previously never, unless the practice set it).
- **HIPAA badge** on the dashboard links to the new `/hipaa.html`; the privacy policy no longer says BAAs are
  signed with all hosting providers, and gains a Part 2 section.

Tests: `test:part2` (20), `mfa-session` (47), `session-policy` (11), `clinical-features` (84),
`claim-scrubbing` (36), `clearinghouse-vendors` (51), `portal-data` (63), `billing-extras` (36),
`practice-extras` (54), `imaging-diary-monitoring` (64), `ncpdp-script` (52), `vendor-tenancy` (26);
frontend (250).

## Migration 137: complete 837P/837D claims, autopay retries, Part 2 on single entries

1. Paste `backend/migrations/137_claims_autopay_part2_entries.sql` into the Supabase SQL editor (safe to re-run).
2. Deploy.

What changes for people:
- **837P no longer uses placeholder details.** It was sending a fake NPI (1234567890), "AureonCare Medical Center"
  and made-up patient addresses. It now uses the practice's NPI, EIN and primary location (ZIP+4), the patient's
  own details, and the payer's electronic payer ID. A claim missing any of these is refused with a list of what
  to fill in (Practice Setup, patient record, the claim). **Before the first claim after this deploy, check each
  US practice's NPI, tax ID and primary location ZIP+4.**
- **New claim form:** a charge, units and modifiers for each procedure; prior authorisation number; bill to the
  primary or the secondary (with what the primary paid and when); attachments sent separately (type, how sent,
  control number).
- **Patient chart → Insurance:** group number and electronic payer ID, the policyholder when the patient is a
  dependant, and a secondary plan. Used by both the 837P and the 837D (2000C patient loop, 2320/2330 other payer).
- **Dental claims (837D)** carry the same: dependants, secondary plan, prior auth and attachments.
- **ADA claim form:** a download button on dental claims (RCM → Claims) prints the claim's data numbered as on the
  ADA Dental Claim Form (J430). The official form itself is the ADA's; copy onto it, or send the sheet where a
  payer accepts it.
- "Submit to clearinghouse" used to call the export over the network without the user's session; it now builds
  the file directly.
- **Autopay retries:** a soft-declined automatic charge (insufficient funds, a bank error) is tried again 1, 3
  and 7 days later; the patient is told when. Lost, stolen or expired cards and bank confirmation requests are
  not retried.
- **Part 2 on single entries:** chart → *42 CFR Part 2* → *Single entries*. Clinicians mark a diagnosis,
  prescription, lab order, record or claim instead of the whole patient. A claim, lab order, e-prescription or
  pharmacy email carrying a marked entry (or a marked diagnosis code) then needs a Part 2 consent; so does the
  whole-record FHIR export. Prescriptions and lab orders can also be marked as they are created
  (`part2_protected: true`).
- **Patients sign Part 2 consents in the portal:** *Privacy* → *Give a consent*, with the 2.31 elements, an
  agreement box and their typed full name (stored as signature method "portal").

Tests: `test:claim-files` (20), `test:part2` (36), `card-payments` (93), `clearinghouse-vendors` (51),
`clinical-features` (84), `ncpdp-script` (52); frontend (253).

## Migration 138: food barcodes; mobile Part 2, social-account deletion, barcode scanning, OTA updates, Tap to Pay

1. Paste `backend/migrations/138_food_barcodes.sql` into the Supabase SQL editor after 137 (safe to re-run). It adds
   `practice_foods.gtin` in every practice schema.
2. Deploy the server and web app.
3. Mobile: these need a new store build (native modules were added: `expo-camera`, `expo-updates`, Stripe Terminal).
   Follow `docs/mobile/PUBLISHING.md`: run `eas update:configure` once after `eas init` (section 0.3), and see
   sections 9 (OTA) and 10 (Tap to Pay).

What changes for people:
- **Mobile → More → Privacy (patients):** their 42 CFR Part 2 status, consents and disclosures; sign a consent (the
  same 2.31 elements as the portal) or revoke one. Shown only when the practice has Part 2 on.
- **Delete my account in the app for Google or Microsoft sign-ins:** confirm with the same provider instead of a
  password.
- **Food diary → Scan a barcode:** the camera reads EAN/UPC barcodes; the food is looked up in FoodData Central's
  branded foods (needs `FDC_API_KEY`, already set) and kept in the practice's foods for next time.
- **Over-the-air updates:** JavaScript fixes reach installed apps without a store review; a "Restart now" banner
  appears when one is downloaded.
- **Tap to Pay on the phone (staff):** Invoices → Card payment → *Tap to Pay on this phone*. Needs Apple's Tap to
  Pay entitlement for iPhone (request it now; Apple takes a while), the practice address in Settings, and a
  store build. Test-mode practices use Stripe's simulated reader.

Tests: `card-payments` (101), `imaging-diary-monitoring` (69), `mobile-oauth` (58), `account-deletion` (33),
`part2` (36); mobile typecheck and 221 tests; web and Android bundles export.

## Migrations 139–141: practice BAA, no WhatsApp for US practices, Homeopathy and its remedy library, European e-prescribing

1. Paste into the Supabase SQL editor, in order, after 138 (each is safe to re-run):
   - `backend/migrations/139_baa_acceptances.sql`: the Business Associate Agreement acceptances.
   - `backend/migrations/140_homeopathy.sql`: the Homeopathy specialty, practice remedies and remedies given.
   - `backend/migrations/141_eu_eprescribing.sql`: patient national number, prescriber registration number and
     the national-service reference on prescriptions.
2. Paste `backend/data/specialty-packs-sql/part-01.sql` (the SQL version of `npm run packs:load`). It adds the
   Homeopathy pack; packs a clinician has approved are left alone. Translations ship with the code.
3. `AC_DB_CA` in Vercel: Supabase → Project Settings → Database → SSL Configuration → *Download certificate*
   (`prod-ca-2021.crt`). Paste the whole PEM as the value (real line breaks, or `\n`). The `sslmode` in
   `AC_PG_URI` no longer matters: the server strips it and always checks the certificate when `AC_DB_CA` is set.
   If the logs then show "self-signed certificate" or a host-name error, remove `AC_DB_CA` and report it.
4. Deploy the server and web app.

What changes for people:
- **US sign-up asks for the BAA** (signer, title, legal address, Part 2 checkbox). Existing US practices sign it
  in Settings → *Business Associate Agreement*. The text is at `/baa.html`.
- **No WhatsApp for US practices:** every WhatsApp option is hidden and the server refuses to send.
- **Homeopathy:** practices that are homeopaths add the *Homeopathy* specialty in Practice Setup (homeopaths now
  under Complementary medicine do not get it automatically). Then *Clinical → Remedy library* and the chart's
  *Remedies* tab appear.
- **European e-prescribing** (EU, EEA and Swiss practices): Settings → *E-prescribing (Europe)*. Pick the country,
  enter what the national service or gateway issued, test, switch on. Sandbox without a URL simulates sends. The
  prescription form then shows "Send to E-Rezept" (or the country's service); the patient's national number and
  the prescriber's registration number are asked once. Printouts carry the prescription number and a QR code.

Tests: `test:baa` (12), `test:whatsapp-us` (11), `test:homeopathy` (30), `test:eu-erx` (39), `clinical-features`
(84), specialty packs (130 + 84), `practice-extras` (54), `ncpdp-script` (52), `clearinghouse-vendors` (51);
frontend (255).

## Migration 142: homeopathic repertory; Open Food Facts; NHS EPS; mobile Part 2 and e-prescribing

1. Paste `backend/migrations/142_repertory.sql` into the Supabase SQL editor (safe to re-run). It adds practice
   rubrics and saved repertorisations to every practice.
2. Deploy the server and web app. Ship the mobile changes in the next store build (or an OTA update: no new
   native code in this batch).

What changes for people:
- **Repertory (homeopathy practices only):** *Clinical → Repertory*, and *Repertorise* in the chart's Remedies tab.
  Search the 247 starter rubrics, weight or eliminate them, rank by totality or coverage, give the top remedy, save
  the analysis to the chart. Practices can add their own rubrics. It is a curated starter set, not Kent or Synthesis.
- **Barcode lookup:** if FoodData Central has no match, Open Food Facts is tried next (free, no key; strong for
  European products). Foods found there are saved with an ODbL attribution note.
- **NHS EPS (England):** Settings → *E-prescribing (Europe)* → United Kingdom. Needs NHS England onboarding
  (DTAC, DCB0129/0160, SCAL, CIS2, smartcards), an ODS code, the client ID/secret and a signing service URL.
  Prescriptions need the patient's NHS number (check digit validated) and a dm+d code. Sandbox without a URL
  simulates a send with a correctly formed EPS prescription ID.
- **Mobile, staff:** tap a medication, diagnosis, lab or document in the chart (tablet) or patient summary (phone)
  to mark it as 42 CFR Part 2 (clinicians and admins), or to send a prescription to the practice's European
  e-prescription service; the app asks for any missing number, as the web does.

Tests: `homeopathy` (49), `eu-erx` (49), `imaging-diary-monitoring` (72); frontend (256); mobile typecheck and 228.

## Migration 143: SMS reminders; full repertories

1. Paste `backend/migrations/143_sms_reminders.sql` into the Supabase SQL editor (safe to re-run): the reminder log
   accepts SMS, and a patient's STOP is recorded.
2. Deploy. `vercel.json` now ships `backend/data/homeopathy/repertories/**` with the server; no database change
   for the repertories.
3. Optional platform SMS account (used by practices that have not connected their own): set `AC_SMS_TWILIO_SID`,
   `AC_SMS_TWILIO_TOKEN` and `AC_SMS_TWILIO_FROM` (a +E.164 number or an `MG…` Messaging Service SID) in Vercel.
   For US patients, sign Twilio's HIPAA BAA first and register A2P 10DLC.
4. Ship the mobile app's new "Text me before appointments" switch in the next OTA update or store build.

What changes for people:
- **SMS reminders:** Settings → *SMS reminders*: choose Twilio or Vonage, enter that provider's fields (the "i"
  shows where to find them), switch on, send a test. Patients switch texts on in the portal (Profile → SMS
  alerts) or the app (Profile → Reminders). Texts say practice, clinician and time only, and end with "Reply STOP
  to opt out"; a STOP switches that patient's texts off. Same lead time as email reminders.
- **Repertory:** *Clinical → Repertory* and the chart's *Repertorise* now search Repertorium Publicum (English,
  built on Kent, 74,481 rubrics) by default, with Kent in German and the starter set in the picker. The data is
  GPL v3 (`backend/data/homeopathy/repertories/LICENSE.md`).

Tests: `test:sms-reminders` (32), `test:reminders` (26), `homeopathy` (60), `dpa` (16); frontend (259);
mobile typecheck and 228.

## Migrations 144–146: nightly insurance checks, claim status, ADA printing, visit recording

1. Paste into the Supabase SQL editor, in order (each is safe to re-run):
   - `backend/migrations/144_eligibility_batches.sql`: nightly eligibility runs and dental benefits.
   - `backend/migrations/145_claim_status.sql`: payer claim status (276/277) history.
   - `backend/migrations/146_visit_recording.sql`: recording consents and a transcription log (no audio is stored).
2. Deploy. No new cron entries: the nightly eligibility run rides on the 06:00 UTC reminders cron and claim-status
   checks on the 05:30 UTC memberships cron. Each also has its own route (`/api/internal/cron/eligibility`,
   `/api/internal/cron/claim-status`) behind `CRON_SECRET`, for a paid Vercel plan or an outside scheduler.
3. ADA printing: each practice prints *Alignment page* (RCM → ADA print setup) on plain paper, holds it over a
   blank ADA 2019 form against the light, and enters the millimetre offsets. Field positions are estimates until
   checked on a real form.
4. Visit recording: Settings → *Speech-to-text*, choose Deepgram (US or EU host) or an OpenAI-compatible Whisper
   endpoint and enter the key. For US patients, sign the provider's BAA first (Deepgram offers one; OpenAI only
   on approved accounts). Browsers ask for microphone access on first use.

What changes for people:
- **Insurance checks** (Scheduling → Insurance checks, US practices): tomorrow's appointments with each patient's
  coverage, checked overnight through the practice's clearinghouse; *Check now* re-runs it. Dental practices see
  annual maximum left, coverage by category, frequency limits, waiting periods and orthodontic benefits.
- **Claim status** (RCM): each sent claim shows the payer's latest answer; *Needs follow-up* lists denied,
  rejected, info-requested, not-found and over-30-day claims. A denial opens a denial-worklist entry.
- **ADA printing:** *Print on ADA form* on each dental claim prints data only, for pre-printed forms.
- **Visit recording:** in the diagnosis form, *Record visit* asks for the patient's consent, records (optionally
  with a video call's sound), and shows a speaker-labelled transcript the AI scribe drafts the SOAP note from.
  *Patient withdrew consent* stops and clears it.

Tests: `test:eligibility-batch` (25), `test:claim-status` (19), `claim-files` (29), `test:visit-recording` (26).

## Migration 147: two-factor sign-in required for new practices; mobile visit recording

1. Paste `backend/migrations/147_mandatory_mfa.sql` into the Supabase SQL editor (safe to re-run). New practices
   are created requiring 2FA; existing practices are unchanged.
2. Deploy the web app and server.
3. Existing practices: an administrator switches on **Settings → Access → Team Access → Require two-factor
   authentication**. It is now safe to do so at any time: anyone without 2FA sets it up while signing in. Once on,
   it cannot be switched off.
4. Mobile: the app now records visits, so it needs a **new store build** (native microphone module and
   permission), not an over-the-air update. Update App Privacy (Audio data) and Play Data safety (Audio) as in
   `docs/mobile/PUBLISHING.md` section 6.

What changes for people:
- **Sign-up** shows that two-factor authentication is required; the "workspace ready" page and email notice say
  to have a phone ready.
- **Google and Microsoft sign-in** follow the same rules: an account with 2FA is asked for its code straight after
  choosing the account; one without it, in a practice that requires it, sets it up first (web, app and invite page).
- **First sign-in** (new admin or invited colleague): after the password, a set-up screen shows a QR code (web) or
  an *Add to authenticator app* button (phone), asks for a code, then shows recovery codes to save.
- **Mobile quick note:** *Record visit*, consent first, transcript labelled Clinician / Patient, *Draft SOAP note
  with AI*, and a review confirmation before saving.
- **Help:** Account Security (2FA required, set-up at sign-in) and Payment Processing (autopay retry schedule: 1,
  3 and 7 days).

Local tests: set `AC_TEST_PROVISION_MFA=off` (ignored in production) so suites that sign in with a password alone
start from a practice without the requirement. `test:mfa` (57) covers the real default; `test:mobile-oauth` (67)
covers 2FA after Google and Microsoft sign-in.

## Migration 148: ERAs fetched from the clearinghouse

1. Paste `backend/migrations/148_era_fetch.sql` into the Supabase SQL editor (safe to re-run). It adds the
   `era_fetches` log to every practice.
2. Deploy the web app and server. The fetch runs inside the existing daily `/api/internal/cron/reminders` job
   (06:00 UTC); `/api/internal/cron/era` runs it alone (same `CRON_SECRET`). No new Vercel cron is needed.
3. Per practice, under **Settings → Clearinghouse**:
   - **Optum:** ask Optum to add the Medical Network Reports API to the practice's app. The default path is
     `/medicalnetwork/reports/v2`; a different one can be set as `settings.reports_path`.
   - **Availity:** enter the Availity Essentials **EDI (SFTP) username and password** (separate from the API client
     ID/secret). Files are read from `ReceiveFiles` on `sftp.availity.com` unless another ERA folder is set.
   - **SSI Group:** the SFTP host must be set; enter the folder SSI puts 835s in as the **ERA folder** (default `/outbound`).
   - Enrol for ERAs with each payer through the clearinghouse.
4. Check: **RCM → Payment Postings → Fetch ERAs now** lists the files found and what happened to each.

Notes:
- Files are never deleted or moved on the clearinghouse; each is logged once per practice, so nothing is posted
  twice. An ERA already uploaded by hand is recognised by its control number. Failed downloads are retried.
- Fixed at the same time: ERAs uploaded by hand were parsed but their payments were never saved (the posting
  number was missing). They are now saved, numbered `ERA-<control number>-<line>`.
- The mailbox paths follow Optum's and Availity's documentation; confirm them on the first live account.

## Migration 149: sample data repair; providers kept to their own practice

1. Paste `backend/migrations/149_sample_data_repair.sql` into the Supabase SQL editor (safe to re-run; needs 130).
   In practices created before sample accounts existed (in production: "New Start"), it gives each sample patient
   an account with the same id (no password), adds the sample clinician "Sam Sample" with a provider record and
   membership, and assigns the sample appointments to them. It touches only sample records.
2. Deploy the server. Provider reports (utilisation, productivity, appointment volume, revenue), global search and
   the plan seat counts no longer include clinicians from other practices.
3. Reports: ID columns are no longer shown in report tables; they appear in the popup when a row is clicked.
   Columns can be sorted, reordered (drag or the Columns menu), hidden and shown; the layout is kept per browser.
   PDF and Excel exports follow the table as shown: visible columns in that order, with the search and sort applied.

## Migration 150: file security (upload scanning, quarantine, blocklist)

1. Paste `backend/migrations/150_file_security.sql` into the Supabase SQL editor (safe to re-run). It adds the global
   known-malware tables, the five per-practice tables (settings, quarantine, blocklist, append-only activity log,
   stored-file fingerprints) to the template and every practice, and makes newly created practices get the
   append-only trigger. All ids are UUIDs.
2. Deploy. New dependencies: `onnxruntime-web`, `@virustotal/yara-x`, `cfb`, `pdf-lib`, `fflate`. The Magika model
   (`backend/data/magika/`) and the WASM files are listed in `vercel.json` `includeFiles`. After deploy, upload a PDF
   in Messages and check it arrives; upload the EICAR test file and check it is refused and listed under Blocked.
3. Optional environment variables for the known-malware list (off by default per practice):
   - `MALWARE_FEED_AUTH_KEY` (**required**: free Auth-Key from auth.abuse.ch; it goes in the export address `https://mb-api.abuse.ch/v2/files/exports/<key>/recent.csv`)
   - `MALWARE_FEED_URL` (leave unset. abuse.ch retired the old `bazaar.abuse.ch/export/txt/sha256/recent/` address, which now answers 410; delete this variable if it holds that address)
   - `MALWARE_FEED_RETENTION_DAYS` (default 365)
   Only the public fingerprint list is downloaded; no file or fingerprint leaves the app.
4. The list refresh and the stored-file comparison run in the daily `/reminders` job, and also at
   `/api/internal/cron/file-security` if you want a second schedule.
5. Community malware rules: `backend/data/yara/community.yar` (2,698 licence-checked YARA Forge rules; see
   `backend/data/yara/NOTICE.md`) is bundled via `includeFiles` and on by default per practice (Policy tab). It
   compiles on the first upload after a cold start (about 1 s) and adds about 50 ms per file. Matches hold files for
   review. Refresh it occasionally with `backend/scripts/build-yara-community.mjs`.
6. Blocking a file deletes every stored copy with the same fingerprint, including Google Drive and OneDrive copies
   (the practice's cloud connection must still be valid; failures are listed in the activity log).
7. Grant reviewers: Access Control → Security → File quarantine (View, Approve) and File security policy (Edit).
   Admins always have access. Help: Settings → Help → File Security & Quarantine.

## Migration 151: herbal formula builder (complementary medicine)

1. Paste `backend/migrations/151_herbal_formulas.sql` into the Supabase SQL editor (safe to re-run; after 150).
   It adds `practice_herbs`, `herb_stock_links`, `herbal_formula_templates` and `herbal_formulas` to the template
   and every practice (UUID ids).
2. Deploy. The builder, Clinical → Herbal library and the chart's Herbal formulas tab show only for practices with
   the Complementary and Integrative Medicine specialty (homeopathy practices keep the Remedy library).
3. Grant clinicians Access Control → Clinical → Herbal formulas where role defaults don't already cover it.
4. Before marketing it: have a qualified herbalist review `backend/data/herbal/materia-medica.json` (dose ranges,
   safety notes, interaction groups, classical formulas). The app labels it as pending that review.
5. To dispense from stock, the practice creates inventory items in g/kg (raw herbs, granules) or ml/l (liquid
   extracts) and links them in the Herbal library.


## Migration 154: Integration API v1 (API keys, webhooks, FHIR) — docs at /docs/api/

1. Paste `backend/migrations/154_integration_api.sql` into the Supabase SQL editor (safe to re-run). It adds a role,
   time limit and IP allowlist to `public.practice_api_keys`, and the `public.webhook_endpoints` and
   `public.webhook_deliveries` tables. No tenant-schema changes.
2. Redeploy. The API is at `https://app.aureoncare.tech/api/v1` and the reference at
   `https://app.aureoncare.tech/docs/api/` (OpenAPI document at `/api/v1/openapi.json`).
3. Only plans with `features.apiAccess = true` (today: Enterprise and On-premise) can create integration keys.
   To offer it on another plan, set that flag on the plan in `public.subscription_plans`.
4. Webhook retries run when a practice's next events go out and with the daily reminders job. For retries within
   minutes, schedule `GET /api/internal/cron/webhooks` (same `CRON_SECRET` as the other crons) every 5 minutes with
   an external scheduler; Vercel's free cron slots are already used.
5. After changing the API, run `npm run docs:api` to republish the reference (a test fails if it is out of date).
6. Smoke test: Settings → Integrations → API & webhooks → create a key (Practice: read, 1 day), then
   `curl -H "Authorization: Bearer <key>" https://app.aureoncare.tech/api/v1/practice`. Revoke the key afterwards.

## Migration 155: admins reset staff two-factor authentication (with a recorded reason)

1. Paste `backend/migrations/155_mfa_resets.sql` into the Supabase SQL editor (safe to re-run). It adds
   `public.mfa_resets` (insert and read only for the app role, so the history cannot be edited).
2. Redeploy. Settings → Users shows "Two-factor authentication on" and a **Reset 2FA** button for admins.
3. Also in this release: the users API no longer returns password hashes, 2FA secrets, recovery-code hashes or
   reset tokens to the browser (they were included in admin user lists before).
