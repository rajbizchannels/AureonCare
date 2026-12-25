# AureonCare Architecture Diagram

Comprehensive architecture diagrams for all components and infrastructure of the AureonCare healthcare practice management system.

> **Accuracy note.** These diagrams document what is **implemented in the code**, verified by reading the source (last checked 23 December 2026, against branch `claude/security-audit-impact-vEc4g`). Packages declared but never imported are listed in §18 as *not implemented* rather than drawn as if they exist.

---

## 1. System Overview

```mermaid
graph TB
    subgraph Clients["Client Layer"]
        WEB["Practice Web App<br/>React 18 SPA"]
        PORTAL["Patient Portal<br/>React SPA routes"]
        MOB["Native Mobile App<br/>React Native + Expo 54<br/>staff + patient"]
        CONSOLE["Platform Console<br/>static HTML/JS"]
        INTEG["Other apps<br/>Integration API v1<br/>practice API keys"]
        DOCS["/docs and /docs/api<br/>help + OpenAPI 3.1"]
    end

    subgraph Edge["Edge / Ingress"]
        VERCEL["Vercel<br/>static + serverless + 2 crons"]
        NGINX["Nginx / K8s Ingress<br/>self-hosted"]
    end

    subgraph Backend["Backend — Node.js / Express (single service)"]
        MW["Middleware chain<br/>helmet · CORS · CSRF · rate limit<br/>authenticate · tenant context · plan"]
        API["107 route modules<br/>/api/*"]
        V1["/api/v1<br/>scoped API keys · FHIR R4"]
        PLAT["Control-plane API<br/>/api/platform"]
        SVC["95 services + 10 service packages"]
        SCAN["Upload scanning<br/>Magika · YARA · macro check<br/>all in-process"]
    end

    subgraph Data["Data Layer — PostgreSQL (Supabase)"]
        CTRL["control<br/>tenants · billing · routing · operators"]
        TPL["template<br/>golden clone, 167 tenant tables"]
        T1["tenant_* schemas<br/>one per practice, PHI"]
        PUB["public<br/>identity · practices · shared master data"]
    end

    subgraph Storage["Files"]
        FILES["Uploads<br/>disk/PVC or the practice's<br/>configured cloud storage"]
    end

    subgraph External["External Services"]
        STRIPE["Stripe<br/>platform subscriptions"]
        CONNECT["Stripe Connect<br/>practice card payments<br/>Checkout · Terminal · Tap to Pay"]
        AI["AI providers (practice choice)<br/>Anthropic · OpenAI · Azure · Gemini<br/>Mistral · self-hosted"]
        CLEAR["US clearinghouses<br/>Availity · SSI · Optum<br/>270/271 · 276/277 · 837 · 835 SFTP"]
        RX["e-prescribing<br/>Surescripts (US) · NHS EPS (UK)<br/>EU national connectors"]
        LAB["LabCorp"]
        VIDEO["Zoom · Meet · Webex · Teams"]
        COMMS["Email (SMTP) · SMS (Twilio)<br/>WhatsApp Cloud API · Expo push"]
        GOOG["Google / Microsoft<br/>sign-in · calendar · backup"]
        FOOD["Open Food Facts<br/>barcode fallback"]
    end

    WEB --> Edge
    PORTAL --> Edge
    MOB --> Edge
    CONSOLE --> Edge
    INTEG --> Edge
    Edge --> MW
    MW --> API
    MW --> V1
    MW --> PLAT
    API --> SVC
    V1 --> SVC
    API --> SCAN --> FILES
    PLAT --> CTRL
    SVC -->|"req.db: tenant search_path"| T1
    SVC --> PUB
    SVC --> CTRL
    CTRL -.provisions from.-> TPL
    TPL -.stamps.-> T1
    SVC --> STRIPE
    SVC --> CONNECT
    SVC -->|"PHI tokens replaced first"| AI
    SVC --> CLEAR
    SVC --> RX
    SVC --> LAB
    SVC --> VIDEO
    SVC --> COMMS
    SVC --> GOOG
    SVC --> FOOD
```

---

## 2. Multi-Tenancy Architecture (SEC-05 "Model D")

The single largest architectural change. Isolation is **schema-per-tenant**, enforced in application code plus a CI guard. There is **no Postgres Row-Level Security** anywhere in the codebase.

```mermaid
graph TB
    REQ["Incoming Request<br/>Bearer JWT or session cookie"]

    subgraph Resolve["Tenant Resolution"]
        AUTH["authenticate()<br/>middleware/auth.js"]
        ATTACH["attachTenantContext()<br/>auth.js:99"]
        CAT["tenantCatalog.js<br/>resolveTenantForUser()<br/>60s in-process cache"]
    end

    subgraph Lookup["Resolution Chain"]
        U["public.users.practice_id"]
        TEN["control.tenants<br/>status = 'active'"]
        SCH["schema_name"]
    end

    subgraph Scoped["Scoped DB Handle"]
        MK["makeTenantDb(pool, schema, res)<br/>db/requestTenantDb.js"]
        VAL["validate schema name<br/>/^[a-z_][a-z0-9_]*$/"]
        TX["per-statement transaction<br/>SET LOCAL search_path TO<br/>tenant, public, control"]
        REL["release client on<br/>res finish / close"]
    end

    RDB["req.db<br/>tenant-scoped pool"]

    subgraph Alt["Other Entry Points Setting req.db"]
        MSG["messagingAuth.js:130"]
        PORT["patient-portal.js:81<br/>routed by token hash, pre-auth"]
    end

    REQ --> AUTH --> ATTACH --> CAT
    CAT --> U --> TEN --> SCH
    SCH --> MK --> VAL --> TX --> RDB
    MK --> REL
    MSG --> RDB
    PORT --> RDB
```

**Why per-statement `SET LOCAL`:** Supabase's transaction pooler can hand consecutive statements to different backends, so a connection-level `search_path` is unreliable. Each statement is wrapped in its own transaction with `SET LOCAL`.

**Fallback behaviour:** unresolved tenants fall back to `public`, which holds **no clinical tables** — so the fallback fails loudly and is logged as a broken account rather than silently leaking.

### Portal routing without a tenant context

```mermaid
graph LR
    PLOGIN["Patient login<br/>email + password"]
    BI["blindIndex.js<br/>HMAC-SHA256(email, pepper)<br/>AC_IDX_K · KEY_VERSION"]
    ROUTE["control.portal_identity_route<br/>control.portal_session_route"]
    TSCHEMA["→ tenant schema"]

    PLOGIN --> BI --> ROUTE --> TSCHEMA
```

A blind index keeps the shared routing table from being a readable "which patient belongs to which clinic" map. Documented caveat in-file: this is a *coded identifier*, not de-identification under HIPAA Safe Harbor.

### Sweep coverage (honest status)

| Metric | Value |
|---|---|
| Enforcement | `backend/scripts/check-tenant-scoping.js` (CI job 4), currently **0 violations** |
| A–B | No hardcoded tenant schema; no tenant table pinned to `public.` |
| C | A route binding the raw pool must be allowlisted (identity, onboarding, control plane) or carry `raw-pool-ok: <reason>` on that line (15 handlers, each checked to send only public/control SQL through it) |
| D | No runtime DDL (allowlist empty) |
| E | No tenant-table SQL on a pool imported with `require('../db')` in any route **or service**. Added December 2026 after five modules were found doing it (FHIR tracking ×2, archive rules, archive scheduler, an unused reminder service) |
| Tenant tables known to the guard | 167 (SEC-05 lists plus every `CREATE TABLE` in the tenant migrations) |
| CI gates | Tenant-Scoping Guard + Cross-Tenant Isolation Test |

**Known gap:** check E sees direct `require('../db')` use only. A service handed the raw pool as an argument is not traced; those are reviewed by hand (Stripe Connect, WhatsApp, practice profile resolve the schema explicitly).

**Archives are per practice.** Each practice's archives live in its own schema in the archive database (`arch_<tenant schema>`: `archive_metadata` + `archived_rows`), named on the server from `req.tenant`, never from the request. Rows are sealed with AES-256-GCM before they leave the practice schema. Archives are copies; restore re-inserts missing rows only. Due rules run from the daily cron (`/api/internal/cron/memberships`, or `/archive` alone). Test: `test/sec05/archive-per-practice.test.js`.

**The binding count is not the gap.** Most `app.locals.pool` use is correct by design:
a route that has no authenticated user (public pages, signature-verified webhooks), one
that bootstraps `req.db` itself via `makeTenantDb`, one doing cross-tenant routing, or one
handing the pool to a service that resolves the tenant schema itself. `stripeConnect.js`
makes this explicit with a two-handle convention — `(pool, db, …)`, raw pool for
`control.*` and `public.practices`, a scoped handle for tenant tables.

What actually breaks isolation is an **unqualified tenant table read through the raw
pool**: with no tenant `search_path` on that handle the statement resolves to the database
default — today `tenant_default` (migration 066) — so it touches the *default* tenant's
rows whichever tenant the request belongs to. Check E flags these in every file, including
allowlisted ones, on a shrink-only ratchet. 8 remain: 7 in `stripeWebhook.js` (legacy
pre-Connect payment handlers) and 1 in `plans.js` (`GET /features` counting seats).

> Migration 066's guardrail — "do not provision a SECOND tenant until the route query
> sweep is complete" — has been overtaken. `signup.js`, `platform.js` and
> `stripeWebhook.js` all call `provisionTenant`, so each remaining site is a live
> cross-tenant access rather than a latent one.

> [`SEC-05_MULTI_TENANCY_PLAN.md`](../security/SEC-05_MULTI_TENANCY_PLAN.md) is the design record for this work and is now marked **superseded**; its §0.1 carries the shipped-state summary. Read it for *why* Model D was chosen over app-only scoping or RLS — not as a description of the system.

---

## 3. Database Schema Topology

```mermaid
graph TB
    subgraph PUBLIC["public — identity & shared master data"]
        USERS["users · memberships<br/>+ mfa_secret, mfa_enabled<br/>mfa_backup_codes, last_activity_at"]
        MFARS["mfa_resets<br/>append-only: who, why, when"]
        KEYS["practice_api_keys · webhook_endpoints<br/>webhook_deliveries"]
        PRACT["practices<br/>+ session_idle_minutes, require_mfa"]
        ROLES["roles · permissions<br/>role_permissions · user_roles"]
        MASTER["medical_codes · medications<br/>insurance_payers · pharmacies<br/>laboratories"]
    end

    subgraph CONTROL["control — control plane (16 tables)"]
        TENANTS["tenants"]
        TTABLES["tenant_tables"]
        CFG["config_baseline"]
        OPS["operators<br/>separate secret + own TOTP"]
        CAUDIT["audit_log<br/>immutable"]
        SUBS["subscriptions<br/>subscription_grants"]
        BILL["billing_events"]
        SIGNUP["signup_intents"]
        PROUTE["portal_identity_route · portal_session_route<br/>portal_invite_route · booking_slug_route"]
        PNOTIF["platform_notifications"]
        BG["break_glass_sessions"]
    end

    subgraph TEMPLATE["template — golden clone, no data"]
        TSTRUCT["full tenant structure"]
    end

    subgraph TENANT["tenant_* — one schema per clinic (PHI)"]
        PHI["patients · appointments · claims<br/>medical_records · prescriptions<br/>lab_orders · diagnosis · billing_invoices<br/>billing_payments · payments · denials<br/>part2 consents/disclosures · group notes<br/>file_security quarantine · fhir_tracking<br/>archive_rules · audit_logs (167 tables)"]
    end

    TENANTS -->|schema_name| TENANT
    TEMPLATE -.stamped into.-> TENANT
    TTABLES -.canonical table list.-> TENANT
    USERS -->|practice_id| PRACT
    PRACT -.maps to.-> TENANTS
```

### Migration tracks

```mermaid
graph LR
    subgraph G["Global track"]
        GM["backend/migrations/NNN_*.sql<br/>latest 155"]
        GR["run-migrations.js<br/>public + control"]
    end
    subgraph T["Tenant track"]
        TM["backend/migrations/tenant/*.sql"]
        TR["run-tenant-migrations.js<br/>template + every tenant schema"]
    end
    subgraph B["Baseline"]
        BL["migrations/baseline/000_baseline.sql<br/>history/ folded in"]
    end

    BL -.new database.-> GR
    GM --> GR
    TM --> TR
    GR -->|"1. first"| DEPLOY["Deploy"]
    TR -->|"2. then"| DEPLOY
```

In production the global files are pasted into the Supabase SQL editor by hand (the app's role cannot run DDL). Each file ends with its own `schema_migrations` row.

Each tenant schema tracks applied versions in its own `<schema>.schema_migrations`, so the runner is idempotent and a safe no-op when the directory is empty.

---

## 4. Backend Architecture

```mermaid
graph TB
    subgraph Boot["server.js"]
        RAW["/api/stripe-webhook · /api/stripe-connect-webhook<br/>express.raw() — mounted BEFORE json()<br/>so signature verification works"]
        JSON["express.json()"]
        HELM["helmet<br/>COEP credentialless (Zoom WASM)<br/>COOP same-origin-allow-popups<br/>CSP frame-ancestors 'self'"]
        CORSM["CORS multi-origin allowlist<br/>+ same-host fallback for /platform"]
        STATIC["/platform static console<br/>X-Robots-Tag noindex · no-store"]
        UPL["/uploads/* — authenticate<br/>+ path-traversal check<br/>(express.static deliberately NOT used)"]
        HEALTH["GET /health<br/>pings Postgres"]
        CRONR["/api/internal/cron/*<br/>CRON_SECRET · reminders · memberships"]
    end

    subgraph MWChain["Middleware"]
        CSRF["csrf.js<br/>double-submit; Bearer exempt"]
        RL["rateLimiters.js<br/>authLimiter 10/15min<br/>apiLimiter 1000/15min"]
        RLS["rateLimitStore.js<br/>Redis-backed, else MemoryStore"]
        AUTHM["auth.js<br/>JWT HS256 · token_version<br/>session idle timeout · tenant context"]
        PLATA["platformAuth.js<br/>control-plane operators"]
        MSGA["messagingAuth.js"]
        PHIL["phiAccessLog.js<br/>auditPhiRead()"]
        PLANE["planEnforcement.js<br/>entitlements"]
    end

    subgraph Routes["Route groups (107 modules + v1)"]
        CLIN["Clinical<br/>patients · appointments · medical-records<br/>prescriptions · diagnosis · lab-orders<br/>medications · telehealth · fhir"]
        RCMR["Revenue Cycle<br/>claims · payments · payment-postings<br/>preapprovals · denials · edi · era<br/>eligibility · claim status · billing<br/>cardPayments · appointment-fees"]
        FIN["Finance — NEW<br/>accounts (GL) · inventory · licenses<br/>stripeSettings · stripeWebhook"]
        IAMR["Identity<br/>auth · users · roles · permissions<br/>plans · invites · teamAccess"]
        TENR["Tenancy — NEW<br/>platform · signup"]
        ENG["Engagement<br/>patient-portal · notifications<br/>waitlist · campaigns · intake-forms<br/>messages"]
        PRACR["Practice<br/>providers · scheduling · offerings<br/>clinicSettings · form-management · tasks"]
        INTR["Integration<br/>integrationOAuth · vendorIntegrationSettings<br/>medical-codes · calendar-sync · search<br/>backup · archive · audit · whatsapp<br/>eu-erx · nhs-eps · dataImport · fileSecurity"]
        APIV1["Integration API — /api/v1<br/>patients · appointments · availability<br/>providers · invoices · payments · FHIR"]
        CLINX["Specialty packs<br/>homeopathy · herbal formulas<br/>group notes · food diary · camps"]
    end

    subgraph Services["Services"]
        TENS["tenantCatalog · tenantProvisioning<br/>entitlements · portalRouting"]
        PLATS["platformAudit · platformBilling<br/>platformNotify · billingLedger"]
        SECS["userMfa (speakeasy+qrcode)<br/>phiAudit · domainJoin"]
        INTS["telehealthProviders/<br/>zoom · teams · googleMeet · webex"]
        VENS["vendorIntegrations/<br/>availity · ssiGroup · optum<br/>labcorp · surescripts"]
        MISC["notificationService · staffNotifications<br/>appointmentReminders · smsService<br/>pushNotifications · whatsappService · practiceWhatsApp<br/>webhooks · apiKeys · cloudBackupStorage<br/>fhirTracking · messageDocumentFiling"]
        PAYS["stripeConnect · cardPresent · autopay<br/>manualPayments · appointmentFees"]
        CLAIMS["eligibility/ · claimStatus/ · era/<br/>ncpdp/ · euErx/ · x12 837P/837D"]
        AIS["ai/ — aiGateway · phiAnonymizer<br/>featureCatalog · aiAudit · providers"]
        FSEC["fileSecurity/ — Magika type<br/>YARA rules · OLE macro check<br/>fingerprints · quarantine"]
    end

    RAW --> JSON --> HELM --> CORSM
    CORSM --> MWChain
    MWChain --> Routes
    Routes --> Services
    RL --> RLS
```

### Route surface — 107 modules, 109 mounts

The control-plane, onboarding and tenancy-sensitive routes are listed individually,
because those are where isolation decisions live. The rest are grouped by domain.

| Route | Mount | Purpose |
|---|---|---|
| `platform.js` | `/api/platform` | Control-plane console API — tenant fleet, subscriptions, break-glass. Operators authenticate against `control.operators` with a **separate secret and their own TOTP**. |
| `signup.js` | `/api/signup` | Public self-serve signup — plan selection, coupon preview, Stripe checkout. Two-phase commit across DB + Stripe. **Calls `provisionTenant`.** |
| `invites.js` | `/api/invites` | Staff invites; binds OAuth-created accounts to a practice (closes the `practice_id IS NULL` → `public` hole). |
| `teamAccess.js` | `/api/team-access` | Verified email-domain claims, self-service join requests with admin approval, **and security-policy endpoints**. |
| `messages.js` | `/api/messages` | Secure messaging — care-team and patient threads, attachments, AES-256-GCM at rest. |
| `accounts.js` | `/api/accounts` | Accounting / general ledger. |
| `inventory.js` | `/api/inventory` | Inventory management. |
| `licenses.js` | `/api/licenses` | Provider license tracking. |
| `stripeSettings.js` | `/api/stripe-settings` | Stripe configuration. |
| `stripeWebhook.js` | `/api/stripe-webhook` | AureonCare's own Stripe account: signup and subscriptions only. |
| `stripeConnectWebhook.js` | `/api/stripe-connect-webhook` | Practices' connected accounts: records card payments on the invoice in the right tenant schema. |
| `v1/` | `/api/v1` | Integration API for other apps: scoped, expiring practice API keys; plan, permission and specialty gating; signed webhooks; FHIR R4 Patient, Appointment, Practitioner. OpenAPI at `/docs/api/openapi.json`. |
| `cron.js` | `/api/internal/cron` | Vercel cron targets (reminders, memberships, archive rules), guarded by `CRON_SECRET`. |

---

## 5. Frontend Architecture

```mermaid
graph TB
    subgraph Entry["Entry"]
        IDX["index.js"]
        APP["App.js — Router + Context"]
        CTX["AppContext.js<br/>auth · user · permissions"]
        EB["ErrorBoundary.js"]
    end

    subgraph Views["41 views"]
        CORE["Dashboard · EHR · RCM · CRM<br/>Reports · Telehealth · FHIR"]
        PAT["PatientPortal · PatientHistory<br/>PatientHistoryDirectory<br/>PatientIntake · PatientDiagnosis"]
        MGMT["AdminPanel · PracticeManagement<br/>ProviderManagement · OfferingManagement<br/>LaboratoryManagement · PharmacyManagement<br/>AppointmentTypesManagement<br/>CampaignsManagement · WaitlistManagement"]
        NEW["Accounts · Inventory · Messages<br/>FormManagement · ClinicalServices<br/>Integrations · GroupSessions · UploadReview<br/>Camps · Recalls"]
    end

    subgraph Comps["Notable Components"]
        SEC["TwoFactorPanel.js — 2FA enrolment UI"]
        TEAM["TeamAccessPanel.js<br/>InviteStaffPanel.js"]
        SUB["SubscriptionPlansPanel.js"]
        SETX["Settings: API & webhooks · File security<br/>WhatsApp · MFA reset · Card payments"]
        PAYX["ChargeCardPanel.js<br/>reader or pay link, never card numbers"]
        ZOOM["ZoomMeetingEmbed.js"]
        SHARED["IntegrationCard · Toggle<br/>modals · forms · panels · cards"]
    end

    subgraph API["API Layer"]
        SVCAPI["apiService.js<br/>CSRF token echo<br/>credentials: 'include'"]
        OAUTHC["oauthConfig.js<br/>Google · Microsoft (+ legacy Facebook)"]
    end

    IDX --> APP --> CTX
    APP --> EB
    APP --> Views
    Views --> Comps
    Views --> API
```

**Build:** React 18 + CRA/craco + Tailwind CSS. `@zoom/meetingsdk`, `jspdf`/`jspdf-autotable`, `xlsx`, `date-fns`, `lucide-react`, `@azure/msal-*`, `@react-oauth/google`.

### Platform console — a deliberately separate UI

`backend/public/platform/{index.html, console.js, ledger.js, console.css}` is served as **static files by the backend** at `/platform`, with `X-Robots-Tag: noindex` and `Cache-Control: no-store`. It is intentionally not part of the React SPA so operator code never ships in a clinic user's bundle.

---

## 6. Mobile App Architecture

```mermaid
graph TB
    subgraph Shell["React Native 0.81 + Expo SDK 54"]
        ROOT["RootNavigator.tsx<br/>React Navigation v7"]
        STACK["Native stack<br/>SignIn · FindPractice · Server · App"]
        OTA["expo-updates<br/>OTA channel"]
    end

    subgraph StaffS["Staff"]
        S1["Today · Schedule · Patients · Chart<br/>Orders · Billing · Invoices"]
        S2["Approvals · Recalls · Waitlist<br/>Tasks · Sick notes · Camps · Forms"]
    end

    subgraph PatS["Patient"]
        P1["Home · Visits · Book · Records<br/>Billing · Paperwork · Profile"]
        P2["Food diary + barcode · Meal plan<br/>Classes · Sick notes · Privacy (Part 2)"]
    end

    subgraph SharedS["Shared"]
        MSGS["Messages · ThreadList<br/>Conversation · Compose"]
        SEC["Security · PracticeSwitcher<br/>Notifications · DeleteAccount · More"]
    end

    subgraph Native["Device features"]
        PUSH["expo-notifications<br/>→ Expo push service"]
        BIO["expo-local-authentication<br/>biometric unlock"]
        OAUTH["expo-web-browser<br/>Google / Microsoft sign-in"]
        CAM["expo-camera<br/>barcode scanning"]
        AUD["expo-audio<br/>visit recording"]
        TTP["Stripe Terminal<br/>Tap to Pay"]
        VIEW["WebView · file-system · sharing<br/>in-app document preview"]
    end

    subgraph Lib["src/lib"]
        APICL["api.ts<br/>staff token | portal token + patientId"]
        STOR["storage.ts<br/>SecureStore (tokens)"]
    end

    ROOT --> STACK --> StaffS
    STACK --> PatS
    STACK --> SharedS
    StaffS --> Lib
    PatS --> Lib
    SharedS --> Lib
    StaffS --> Native
    PatS --> Native
```

- Native app, `newArchEnabled: true`, bundle ID `tech.aureoncare.app`.
- Both credential kinds use the same `Authorization: Bearer` header; only `/patient-portal/*` is portal-only.
- Staff can move a visit forward (start, complete). No-shows and cancellations stay on the web, where the fee policy is shown next to them.
- Tests: `mobile/tests/*.test.mjs` (node:test).

---

## 7. Authentication & Authorization Flow

```mermaid
sequenceDiagram
    participant C as Client
    participant BE as Backend
    participant DB as PostgreSQL
    participant MFA as userMfa.js

    rect rgb(220, 235, 220)
        Note over C,MFA: Login with 2FA
        C->>BE: POST /api/auth/login {email, password, mfaCode?}
        BE->>BE: bcrypt compare (always runs<br/>DUMMY_PASSWORD_HASH if user absent)
        BE->>DB: load user + practice policy
        alt practice requires MFA and user has none
            BE-->>C: 403 {mfaEnrolmentRequired: true}
        else MFA enabled, no code supplied
            BE-->>C: {mfaRequired: true}
        else code supplied
            BE->>MFA: verify TOTP (30s step, window 1)
            MFA->>DB: else compare all backup-code hashes<br/>(no short-circuit) and array_remove on use
            BE-->>C: JWT (HS256) + HttpOnly cookie
        end
    end

    rect rgb(225, 225, 240)
        Note over C,DB: Authenticated request
        C->>BE: Bearer JWT or session cookie
        BE->>DB: re-check token_version (tv) claim
        BE->>DB: check last_activity_at vs<br/>practices.session_idle_minutes
        alt idle beyond policy
            BE-->>C: 401 {sessionTimedOut: true}
        else active
            BE->>DB: resolve tenant → req.db
            BE-->>C: response
        end
    end
```

| Control | Detail |
|---|---|
| **TOTP 2FA** | `speakeasy` + `qrcode`; 30s step, `window: 1` (±30s skew). Two-phase enrolment — secret stored, `mfa_enabled` stays false until a code verifies. |
| **Backup codes** | 10 codes, SHA-256 hashed, single-use, struck via `array_remove` before the session is issued. Verification compares against every hash without short-circuiting, so timing can't leak how many remain. |
| **Session idle timeout** | Server-enforced. `practices.session_idle_minutes` (CHECK 5–1440, NULL = unlimited). Activity stamp refreshed at most once per 60s to avoid a per-request row lock. |
| **Token revocation** | `token_version` (`tv`) claim re-checked against the DB every request; bumping it revokes all prior tokens. |
| **Algorithm pinning** | JWT pinned to `HS256`; startup **throws** if `AC_TK_S` < 32 bytes. |
| **Role integrity** | `requireAdmin` re-fetches role from the DB — never trusts the JWT role claim. |
| **Policy management** | `GET/PATCH /api/team-access/security-policy`; PATCH refuses `require_mfa=true` with 409 while any admin lacks 2FA. |

**MFA endpoints:** `/mfa/status`, `/mfa/enroll`, `/mfa/verify`, `/mfa/disable`, `/mfa/backup-codes`.

### OAuth

```mermaid
graph LR
    subgraph Current["Current — server-side code exchange"]
        G["/oauth/google/exchange"]
        M["/oauth/microsoft/exchange"]
    end
    subgraph Legacy["Legacy — token validation"]
        L["POST /api/auth/social-login"]
        FB["validateFacebook()"]
        KILL["AC_DISABLE_LEGACY_SOCIAL_TOKEN=true<br/>→ 410 Gone"]
    end
    G --> OK["Canonical provider ID<br/>resolved server-side"]
    M --> OK
    L --> FB
    KILL -.retires.-> L
```

Facebook is reachable **only** through the legacy endpoint, which a single env var retires. Treat it as deprecated, not a supported path.

---

## 8. RBAC Permission Model

```mermaid
graph TD
    subgraph Roles["8 System Roles"]
        ADMIN["Admin"]
        DOCTOR["Doctor"]
        NURSE["Nurse"]
        RECEPT["Receptionist"]
        BILLING["Billing Manager"]
        CRMR["CRM Manager"]
        STAFF["Staff"]
        PATIENT["Patient"]
    end

    subgraph Sep["Separate Identity Plane"]
        OPER["control.operators<br/>platform super-admins<br/>own secret + own TOTP"]
    end

    subgraph Modules["Permission Modules"]
        M["Patients · Appointments · Billing<br/>CRM · EHR · Reports · Admin"]
    end

    subgraph Actions["Actions"]
        A["view · create · edit · delete<br/>manage · process · export"]
    end

    subgraph Gate["Additional Gate"]
        ENT["planEnforcement.js<br/>entitlements.js<br/>per-tenant plan limits"]
    end

    Roles --> Modules --> Actions
    Modules --> Gate
    OPER -.never a clinic role.-> Sep
```

Clinic RBAC and platform-operator access are **entirely separate identity planes** — an Admin in a clinic has no path to the control plane.

---

## 9. Clinical Data Flow

```mermaid
flowchart TD
    subgraph Intake["Intake"]
        REG["Registration"]
        FORMS["Intake Forms"]
        CONSENT["Consent"]
    end

    subgraph Sched["Scheduling"]
        BOOK["Booking"]
        AVAIL["Availability Check"]
        CONF["Confirmation"]
        REMIND["Reminders"]
        WAIT["Waitlist"]
    end

    subgraph Enc["Encounter"]
        VISIT["Visit<br/>attended · no-show (fee)"]
        SCRIBE["Visit recording<br/>speech-to-text · AI draft"]
        TELE["Telehealth Session"]
        EHR["EHR / SOAP Notes"]
        DX["Diagnosis (ICD-10)"]
        RX["e-Prescribe → Surescripts (US)<br/>NHS EPS (UK) · EU connectors"]
        LAB["Lab Order → LabCorp"]
        FHIRS["FHIR R4 Sync"]
    end

    subgraph RCM["Revenue Cycle"]
        CODE["Coding (CPT + ICD-10)"]
        ELIG["Eligibility 270/271<br/>batch + dental benefits"]
        PRE["Pre-Auth"]
        CLAIM["Claim → 837P / 837D<br/>or ADA form print"]
        CST["Claim status 276/277"]
        ERA["ERA ← 835<br/>auto-fetch over SFTP"]
        POST["Payment Posting"]
        DENY["Denial Management"]
    end

    subgraph Eng["Engagement"]
        MSG["Secure Messaging"]
        NOTIF["Email · SMS · WhatsApp · push"]
        PAY["Card payment<br/>Stripe Connect"]
        PORTAL["Patient Portal"]
    end

    REG --> FORMS --> CONSENT --> BOOK
    BOOK --> AVAIL --> CONF
    CONF --> REMIND
    CONF --> VISIT --> TELE
    VISIT --> EHR --> DX
    DX --> RX
    DX --> LAB
    DX --> CODE
    EHR --> FHIRS
    BOOK --> ELIG
    CODE --> PRE --> CLAIM --> CST
    CLAIM --> ERA
    VISIT --> SCRIBE --> EHR
    POST --> PAY
    ERA --> POST
    ERA --> DENY --> CODE
    CONF --> NOTIF
    EHR --> PORTAL
    PORTAL --> MSG
```

---

## 10. Billing & Subscription Architecture (Stripe)

```mermaid
graph TB
    subgraph Signup["Self-Serve Signup"]
        PLAN["Plan selection"]
        COUPON["Coupon preview"]
        INTENT["control.signup_intents"]
        CHECKOUT["Stripe Checkout"]
    end

    subgraph Webhook["Webhook Path"]
        RAWW["/api/stripe-webhook<br/>express.raw() before json()"]
        VERIFY["Signature verification"]
        EVENTS["control.billing_events"]
    end

    subgraph State["Subscription State"]
        SUBS["control.subscriptions"]
        GRANTS["control.subscription_grants"]
        ENTL["entitlements.js"]
        ENFORCE["planEnforcement.js"]
    end

    subgraph Provision["Tenant Provisioning"]
        PROV["tenantProvisioning.js"]
        STAMP["stamp schema from template"]
        TENREC["control.tenants row"]
    end

    subgraph Ledger["AureonCare's own books"]
        BL["billingLedger.js<br/>event list"]
        GL["platformLedger.js<br/>double-entry GL (control.gl_*)"]
        INV["platform_invoices / payments / credit notes"]
    end

    PLAN --> COUPON --> INTENT --> CHECKOUT
    CHECKOUT --> RAWW --> VERIFY --> EVENTS
    EVENTS --> SUBS --> GRANTS --> ENTL --> ENFORCE
    EVENTS --> PROV --> STAMP --> TENREC
    EVENTS --> BL --> GL
    SUBS --> INV --> GL
```

Signup is a **two-phase commit across the database and Stripe**.

### AureonCare's own books (migration 157)

`services/platformLedger.js` keeps a double-entry general ledger in the control schema:
`gl_accounts` (chart of accounts), `gl_periods` (months, closable), `gl_journal_entries` and
`gl_journal_lines`. The database enforces the rules: entries are append-only (corrections are
reversing entries), each entry balances (a deferred constraint trigger checked at commit), and
nothing posts into a closed month. `(source, source_ref)` is unique, so a repeated posting is a
no-op. Each entry is in one currency, and reports are per currency.

What posts: invoices AureonCare issues to practices it bills itself (`platform_invoices`,
monthly from `control.subscriptions` after due plan switches are applied, or one-off),
payments received (`platform_payments`, allocated to invoices oldest-first), credit notes,
write-offs, voids, manual journals, and every `control.billing_events` row (Stripe invoices
paid, refunds, prorations, adjustments), which `syncBillingEvents` posts idempotently from
the daily job and before each ledger read. Reports: trial balance, profit and loss, balance
sheet (with earnings computed, so there is no year-end closing entry), account ledgers,
receivables aging, practice statements, CSV journal export. The operator UI is the console's
Ledger tab (`public/platform/ledger.js`, routes under `/api/platform/ledger`: read for any
operator, write for `billing`, reopening a month for `owner`). Practice admins see their
invoices in Settings → Subscription Plans (`/api/plans/invoices`).

Practices' own accounting (their chart of accounts and journals, `routes/accounts.js`) is a
separate ledger in each tenant schema and is not affected.

### Practice card payments (Stripe Connect)

```mermaid
graph LR
    STAFF["Staff: Take or Record Payment"]
    PATIENT["Patient portal / app"]
    subgraph Ways["Ways to charge"]
        LINK["Pay link<br/>Stripe Checkout"]
        READER["Card reader<br/>Terminal, server-driven"]
        TAP["Tap to Pay<br/>mobile app"]
        SAVED["Saved card · autopay<br/>retry schedule"]
    end
    ACCT["Practice's connected<br/>Stripe account"]
    CWH["/api/stripe-connect-webhook"]
    INV["billing_invoices / billing_payments<br/>in the practice schema"]
    REC["Record a payment received<br/>cash · cheque · transfer · other terminal<br/>(reference required for cards)"]

    STAFF --> LINK & READER
    PATIENT --> LINK & SAVED
    STAFF --> TAP
    LINK & READER & TAP & SAVED --> ACCT
    ACCT -->|"payment_intent.succeeded"| CWH --> INV
    READER -.status poll also records, once.-> INV
    STAFF --> REC --> INV
```

AureonCare never receives a card number: the old form that asked for one (and only simulated a charge) was removed in December 2026, and `/api/payments` refuses card numbers and security codes. The platform webhook ignores practice payment events.

---

## 11. Telehealth Integration

```mermaid
graph TB
    subgraph FE["Frontend"]
        TV["TelehealthView.js"]
        ZE["ZoomMeetingEmbed.js<br/>@zoom/meetingsdk in-browser"]
    end

    subgraph BE["Backend"]
        TR["/api/telehealth"]
        TS["/api/telehealth-settings"]
        OA["/api/integrations/oauth"]
        TSVC["services/telehealthProviders/"]
    end

    subgraph Providers["Platforms"]
        Z["Zoom — OAuth + Meeting SDK"]
        GM["Google Meet — Calendar API"]
        WX["Cisco Webex"]
        MT["Microsoft Teams — Graph"]
    end

    subgraph DB["Storage"]
        TSESS["telehealth_sessions"]
        TSET["telehealth_provider_settings"]
        VSET["vendor_integration_settings"]
    end

    TV --> ZE
    TV --> TR --> TSVC
    TS --> VSET
    OA --> Z
    OA --> GM
    TSVC --> Z & GM & WX & MT
    TSVC --> TSESS & TSET
```

Zoom's in-browser SDK is why `helmet` sets COEP `credentialless` and COOP `same-origin-allow-popups` — the WASM runtime requires it.

---

## 12. FHIR R4, Integration API & Vendor Integrations

```mermaid
graph TB
    subgraph Inbound["Integration API — /api/v1"]
        KEY["practice_api_keys<br/>scopes · expiry · revoke<br/>hashed, shown once"]
        GATE["gates: plan (apiAccess) · scope<br/>module permission · specialty · Part 2"]
        RES["patients · appointments · availability<br/>providers · services · invoices · payments"]
        FHIRV1["FHIR R4: Patient · Appointment<br/>Practitioner · CapabilityStatement"]
        WH["webhooks.js<br/>HMAC-signed · retries · SSRF guard"]
    end

    subgraph FHIR["FHIR R4 (internal)"]
        FR["/api/fhir · /api/fhir-tracking"]
        FTRK["fhir_resources · fhir_tracking<br/>events · error_actions (per practice)"]
    end

    subgraph US["US (shown only to US practices)"]
        AV["Availity · SSI Group · Optum<br/>270/271 · 276/277 · 837P/837D"]
        ERA["835 ERA — SFTP auto-fetch"]
        SS["Surescripts — NCPDP SCRIPT"]
        LC["LabCorp"]
    end

    subgraph EU["UK / EU (shown only there)"]
        NHS["NHS EPS"]
        EUX["EU national e-prescribing<br/>connectors"]
    end

    KEY --> GATE --> RES
    GATE --> FHIRV1
    RES -.events.-> WH
    FR --> FTRK
```

**Standards:** FHIR R4, X12 270/271, 276/277, 837P, 837D, 835, NCPDP SCRIPT, ICD-10, CPT, CDT, OpenAPI 3.1.

---

## 13. Messaging & Notifications

```mermaid
graph LR
    subgraph Triggers["Events"]
        T["Appointment booked / reminder<br/>Claim status · Rx ready<br/>Lab result · Portal message"]
    end

    subgraph Msg["Secure Messaging — messages.js"]
        THREADS["Care-team + patient threads"]
        ATT["Attachments"]
        CRYPTO["messageCrypto.js<br/>AES-256-GCM envelope<br/>versioned keys"]
        FILING["messageDocumentFiling.js"]
    end

    subgraph Notif["Notifications"]
        NR["/api/notifications"]
        NP["/api/notification-preferences"]
        NS["notificationService.js"]
        SN["staffNotifications.js<br/>per-event, role-gated preferences"]
    end

    subgraph Channels["Delivery"]
        EMAIL["Email — Nodemailer (SMTP)"]
        SMS["SMS — Twilio"]
        WA["WhatsApp Cloud API<br/>each practice's own number<br/>(Embedded Signup, Tech Provider)<br/>appointment buttons"]
        PUSH["Push — Expo push service"]
        INAPP["In-app — REST polling"]
    end

    T --> Notif --> NS --> Channels
    NP --> NS
    NS --> SN
    T --> Msg
    THREADS --> CRYPTO
    ATT --> CRYPTO
    ATT --> FILING
```

> **Delivery is poll-based REST, not push.** There is no WebSocket or SSE transport — `MessagesView.js` and the mobile `useResource.ts` fetch on interval/refresh. Message bodies are encrypted at rest but this is explicitly **not** end-to-end encryption; the rationale is documented in `messageCrypto.js`.

---

## 14. Deployment & Infrastructure

AureonCare now targets **three deployment models** from one codebase.

```mermaid
graph TB
    subgraph Vercel["Model 1 — Vercel (SaaS)"]
        VN["@vercel/node → backend/server.js"]
        VS["@vercel/static-build → frontend"]
        VR["Routes: /api/* · /platform* · /health<br/>/uploads/* · microsoft-identity-association<br/>SPA rewrites: /book/* · /patient-login<br/>/signup · /accept-invite · /join"]
        VH["Static security headers"]
    end

    subgraph Compose["Model 2 — Docker Compose (self-host)"]
        PG["postgres:15-alpine"]
        RD["redis:7-alpine"]
        BK["backend"]
        FE["frontend + nginx"]
        UA["update-agent"]
        VOL["volumes: pgdata · uploads-data<br/>network: aureoncare-net"]
    end

    subgraph Supabase["Supabase Cloud"]
        %% Database only. The app speaks the Postgres wire protocol; it uses no Supabase HTTP API.
        PG_SB["PostgreSQL<br/>public · control · template<br/>+ one schema per practice"]
    end

    subgraph Onprem["On-Premises Lifecycle"]
        INST["deployment/onprem/install.sh"]
        AGENT["update-agent/agent.js<br/>polls release registry<br/>optional compose pull && up -d<br/>/status on :8080"]
        ARGO["deployment/saas/argocd-app.yaml"]
    end

    subgraph Crons["Vercel crons"]
        C1["06:00 UTC reminders"]
        C2["05:30 UTC memberships"]
    end

    BROWSER["Browsers · mobile app · other apps"] -->|"HTTPS"| VS
    BROWSER -->|"HTTPS /api/*"| VN
    Crons -->|"CRON_SECRET"| VN
    VN -->|"pg + TLS"| PG_SB
    BK --> PG
    BK --> RD
    FE --> BK
    UA -.updates.-> BK
    INST --> Compose
    AGENT -.-> Compose
```

**Health check:** exactly one endpoint — `GET /health` (`backend/server.js:127`), pinging Postgres. Referenced by `vercel.json`, both Helm probes, and the compose healthcheck. There is **no `/api/health`**; the mobile client probes `['/health', '/api/health']` in order purely as proxy tolerance.

**Redis status:** live for the rate-limit store and send quota when `AC_RD_H`/`AC_RD_URL` are set. The `redisClient` block in `server.js` is still **commented out**, so `/health` reports Redis as `"not configured"` even when the rate limiter is using it.

---

## 15. CI/CD Pipeline

```mermaid
graph TB
    subgraph CI[".github/workflows/ci.yml"]
        J1["1 · Lint and Test<br/>backend + frontend, Node 18"]
        J2["2 · Docker Build Verification<br/>backend · frontend · update-agent<br/>GHA cache, no push"]
        J3["3 · Helm Lint<br/>chart + all 3 values files<br/>+ dry-run template render"]
        J4["4 · SEC-05 Tenant-Scoping Guard<br/>npm run check:tenant-scoping"]
        J5["5 · SEC-05 Cross-Tenant Isolation Test<br/>postgres:16 service<br/>baseline/000_baseline.sql + everything after<br/>via run-migrations.js, then tenant fan-out<br/>isolation.test.js<br/>+ check-db-role.js (not superuser)"]
    end

    subgraph REL[".github/workflows/release.yml — on v*.*.* tags"]
        R1["Build and Push Docker Images → ghcr.io"]
        R2["Package Helm Chart"]
        R3["Create On-Premises Bundle"]
    end

    J1 --> J2
    J4 --> J5
    subgraph WA[".github/workflows/whatsapp-templates.yml — manual"]
        W1["Register AureonCare's WhatsApp<br/>templates with Meta"]
    end

    R1 --> R2 --> R3
```

**Backend test suites** (`backend/test/`): over 100 suites in 30 areas (`sec05`, `security`, `api-v1`, `billing`, `rcm`, `edi`, `clinical`, `portal`, `notifications`, `signup`, …). Each starts the server against a local Postgres, provisions throwaway practices and prints `N/M checks passed`. Known failures: `signup/flow.test.js` 2 checks need live Stripe.

---

## 16. Security Architecture

```mermaid
graph TB
    subgraph Net["Network / Transport"]
        HELMET["helmet — COEP · COOP · CSP frame-ancestors"]
        CORSX["CORS allowlist + /platform fallback"]
        RATE["Rate limiting — Redis-backed store"]
        TLS["TLS at edge (Vercel / ingress)"]
    end

    subgraph App["Application"]
        CSRFX["CSRF double-submit"]
        JWTX["JWT HS256 pinned · 32-byte secret enforced<br/>token_version revocation"]
        MFAX["TOTP 2FA + hashed backup codes"]
        IDLE["Server-enforced session idle timeout"]
        PWD["Password policy — 12+ chars, 4 classes<br/>bcrypt cost 12"]
        TIMING["DUMMY_PASSWORD_HASH<br/>constant-time login"]
        LOCK["Portal lockout — 20/IP + 3/account per 15min"]
        UPLOADX["Authenticated uploads<br/>+ path-traversal check"]
        FSCAN["Upload scanning in-process<br/>allowed types only · Magika · YARA<br/>macro check · quarantine · release/block log"]
        APIK["API keys: scoped, expiring,<br/>hashed · webhook HMAC + SSRF guard"]
        MFAR["Admin 2FA reset<br/>reason required, logged, emailed"]
        NOCARD["No card data accepted<br/>Stripe only"]
    end

    subgraph Data["Data"]
        TENANTX["Schema-per-tenant isolation<br/>+ CI guard (checks A–E)"]
        P2["42 CFR Part 2<br/>consents · disclosures · per-entry flag"]
        AIANON["AI: PHI replaced by tokens<br/>before any provider call"]
        MSGENC["AES-256-GCM message envelope"]
        BAKENC["backupCrypto.js"]
        BLIND["Blind index — HMAC-SHA256 + pepper"]
        HASHSESS["Portal session tokens SHA-256 hashed"]
        LEASTP["aureoncare_app least-privilege role<br/>CI asserts not superuser"]
    end

    subgraph Audit["Audit & Compliance"]
        PHIA["PHI read trail — phiAccessLog + phiAudit<br/>logs resource, not payload; 2xx only"]
        APPEND["Append-only audit_logs<br/>BEFORE UPDATE/DELETE trigger raises"]
        CIMM["control.audit_log immutable"]
        BGLASS["break_glass_sessions"]
        STD["FHIR R4 · HL7 · ICD-10 · CPT"]
    end

    Net --> App --> Data --> Audit
```

**Not present:** Row-Level Security (zero policies), dedicated secrets-manager integration, WAF configuration. Staff login has no `failed_login_count`/`locked_until` columns — account lockout is portal-only; staff rely on the generic `authLimiter`.

---

## 17. Component Summary

| Layer | Technology | Status |
|---|---|---|
| **Clinic web** | React 18, CRA/craco, Tailwind, React Router v6 | Active |
| **Mobile** | React Native 0.81, Expo SDK 54, React Navigation v7, TypeScript | Active |
| **Platform console** | Static HTML/JS served by backend at `/platform` | Active |
| **Backend** | Node.js, Express 4, 107 route modules + `/api/v1`, 95 services + 10 packages | Active |
| **Database** | PostgreSQL — `public` + `control` + `template` + per-tenant schemas | Active |
| **Tenancy** | Schema-per-tenant, `search_path` pinned per statement | Active |
| **Cache** | Redis — rate-limit store + send quota | Partial (client commented out in `server.js`) |
| **Auth** | JWT HS256, HttpOnly cookie, TOTP 2FA, idle timeout | Active |
| **Social auth** | Google + Microsoft code exchange (web and mobile) | Active |
| **Social auth (legacy)** | Facebook via `/social-login` | Deprecated — retired by env var |
| **Billing (platform)** | Stripe Checkout + webhooks, internal GL | Active |
| **Practice payments** | Stripe Connect: pay links, Terminal readers, Tap to Pay, saved cards, autopay | Active (each practice onboards) |
| **Integration API** | `/api/v1`, OpenAPI 3.1 at `/docs/api`, scoped keys, webhooks, FHIR R4 | Active |
| **AI** | Gateway with PHI anonymiser; Anthropic, OpenAI, Azure, Gemini, Mistral, self-hosted | Active (practice opt-in) |
| **Upload security** | Magika + YARA + macro check, in-process | Active |
| **Archiving** | One encrypted schema per practice in the archive database; manual archives and daily rules | Active when `AC_ARCH_URI` is set |
| **Messaging** | REST polling, AES-256-GCM at rest; email, SMS (Twilio), WhatsApp, Expo push | Active |
| **Telehealth** | Zoom SDK, Google Meet, Webex, Teams | Active |
| **Vendors** | Availity, SSI, Optum, LabCorp, Surescripts (US); NHS EPS, EU e-prescribing | Built; live use needs contracts and credentials |
| **Interop** | FHIR R4, X12 270/271/276/277/837P/837D/835, NCPDP SCRIPT, ICD-10, CPT, CDT | Active |
| **Containers** | Docker (backend, frontend, update-agent) | Active |
| **Orchestration** | Helm chart, 3 values profiles, HPA, ingress, PVC | Active |
| **On-prem** | `install.sh` + auto-update agent | Active |
| **CI/CD** | GitHub Actions — 5 CI jobs, tagged releases to ghcr.io, WhatsApp template workflow | Active |

---

## 18. Declared But **Not Implemented**

These appear in dependency manifests or prose documentation but have **zero imports in the codebase**. They are recorded here so the diagrams above are not read as claiming them.

| Item | Reality |
|---|---|
| `socket.io` (root `package.json`) | **0 usages.** No WebSocket/SSE anywhere. `server.js` calls plain `app.listen()` and never creates an `http.Server` to attach to. Messaging is poll-based REST. |
| `winston` | **0 requires.** All logging is `console.*`. |
| `joi` | **0 requires.** Validation is hand-rolled. |
| Row-Level Security | **No policies exist.** Isolation is schema + `search_path`, enforced in app code and CI. |
| Redis client in `server.js` | **Commented out.** Redis is genuinely used by the rate-limit store, but `/health` reports `"not configured"`. |
| `expo-auth-session` | Declared in mobile, **0 imports**. Mobile sign-in uses `expo-web-browser` with the server's `/auth/mobile/oauth/*` flow. |
| `expo-document-picker` | Declared in mobile, **0 imports**. |
| `@sendgrid/mail` | **0 requires.** Email goes through Nodemailer over SMTP. |
| Backend `@azure/msal-*`, `@react-oauth/google`, `react` | Frontend dependencies leaked into the backend manifest; **0 backend requires**. |

Biometric unlock (`expo-local-authentication`), push (`expo-notifications`) and native Google/Microsoft sign-in, listed here as missing until November 2026, are now implemented.
