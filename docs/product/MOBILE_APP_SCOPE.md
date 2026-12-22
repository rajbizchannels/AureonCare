# AureonCare Mobile — Feature Scope

Scoping document for the AureonCare companion mobile app (phone + tablet).
Every feature below is mapped to something that already exists in this
repository, so the mobile app consumes the same backend and the same
authorisation model as the web app.

---

## 1. Guiding constraints

| Constraint | Decision |
|---|---|
| Don't crowd the interface | Max 5 bottom-tab destinations; everything else lives behind a **More** sheet. The web three-pane shell (`PrimaryNav` → `SecondaryNav` → content) collapses to **tabs → list → detail**. |
| Theme parity with web | Same tokens as `frontend/src`: dark `slate-950 / slate-900` surfaces, `slate-700` borders, `cyan-500 → blue-500` gradient accent, `rounded-xl` cards, Lucide icons. Light mode mirrors `gray-100 / white`. |
| One app, four shells | Role decides the shell at login — **patient**, **clinician** (`doctor`, `nurse`), **frontdesk** (`receptionist`, `staff`, `billing_manager`, `crm_manager`) and **admin** — and every tab inside a shell is then filtered against the same matrix the web app uses (`frontend/src/utils/rolePermissions.js`, ported to `mobile/src/lib/permissions.ts`). One binary, because a role belongs to the account, not the install. |
| Plan gating is server-truth | Reuse the tier lists in `frontend/src/config/planFeatures.js` (`essentials / clinical_pro / enterprise / onprem`). A module hidden by plan or role on web stays hidden on mobile. |
| Phone is for *doing*, tablet is for *working* | Phone = read, confirm, capture, join. Tablet = the above plus data-entry screens with multi-select and coding pickers. |

---

## 2. Cross-cutting foundations (Phase 0 — required by everything else)

### 2.1 Configurable hosted URL
- Settings screen field: **Server URL**, defaulting to `https://app.aureoncare.tech`.
- Editable pre-login (on the login screen, behind a small "Change server" affordance so it doesn't crowd the form) and post-login in Settings.
- On save: normalise scheme/trailing slash, probe the health endpoint, reject non-HTTPS unless the user explicitly opts into a LAN host, then persist to secure storage.
- Supports the `onprem` tier and per-tenant deployments; changing the URL clears the session and returns to login.

### 2.2 Authentication
Backed by `backend/routes/auth.js` and `backend/routes/patient-portal.js`.

- **Google sign-in** — native Google Sign-In SDK; posts to the existing social path (`provider: 'google'`), config from `REACT_APP_GG_CID` equivalent.
- **Microsoft sign-in** — MSAL native broker (`@azure/msal-*` on web, `authority: .../common`); `provider: 'microsoft'`.
- **Email + password** — staff login, and the separate patient-portal login.
- **Accept a portal invitation**, **Forgot password**, **Terms** and **Privacy Policy** screens (mirror `PortalActivatePage.js`, `ForgotPasswordModal.js`, `TermsOfServicePage.js`, `PrivacyPolicyPage.js`). There is no open self-registration.
- **Social account linking** for patients (`POST /:patientId/link-social`).
- **TOTP second factor** where enabled (`speakeasy` + `qrcode` already in the stack).
- **Biometric unlock** (Face ID / fingerprint) to re-open a live session — mobile-only addition.
- Tokens in Keychain / Keystore, never in plain preferences.

### 2.3 Telehealth
Provider adapters already exist for **Zoom**, **Google Meet**, **Webex** and **Microsoft Teams**
(`backend/services/telehealthProviders/`).

- Join flow: native provider app via deep link when installed → in-app secure webview fallback.
- Zoom additionally supports an embedded meeting surface (`ZoomMeetingEmbed.js` on web; Zoom Mobile SDK is the phase-2 equivalent).
- Pre-join check: camera / mic permission, network quality, "Join as patient / provider".
- Session lifecycle (start, join, end, waiting room) via `backend/routes/telehealth.js`.
- Provider *credentials setup* stays web-only (`telehealthSettings.js`) — the app consumes configured providers, it does not configure them.

### 2.4 Notifications
- Push notifications (APNs / FCM) for appointment reminders, telehealth "provider is ready", **new secure message**, new form requests, lab results, task assignment.
- In-app notification centre backed by `backend/routes/notifications.js` and per-user preferences from `notificationPreferences.js`.
- Message pushes must deep-link to the thread, not the inbox — a notification that drops the reader on a list they then have to search is the most common way a messaging feature gets abandoned.

### 2.5 Secure messaging
Shipped in the web app (`backend/routes/messages.js`, `frontend/src/components/messaging/`).
It is listed as a foundation rather than a feature because it is the only surface
both audiences share, and it constrains the app's auth layer.

- **One API, two credentials.** `middleware/messagingAuth.js` accepts either a staff
  JWT or a patient portal session token and resolves both to a single actor. The
  mobile client must send whichever it holds on the same `Authorization: Bearer`
  header — there is no separate patient endpoint to target.
- **The web UI is already built to reuse.** `SecureMessaging.js` takes a `mode`
  (`staff` / `patient`) and is two-pane above `md`, single-pane below. The mobile
  layout is the one it already collapses to, so the interaction model is settled:
  thread list → conversation → back.
- **Endpoints the app needs:** `GET /threads`, `GET /threads/:id/messages`,
  `POST /threads/:id/messages`, `POST /threads/:id/read`, `GET /unread-count`
  (tab badge), `POST /threads` (compose), `GET /care-team` (patient-safe recipient
  list — patients must never receive the staff directory).
- **Attachments** are base64 in the message body, capped at 5MB and 5 per message,
  and download as an authenticated blob from `GET /attachments/:id`. On mobile this
  is where camera capture pays off twice: a wound photo to the care team is the same
  gesture as a record upload.
- **Encrypted at rest, not end-to-end.** Bodies are AES-256-GCM encrypted server-side
  and every read is audited. The app therefore holds no keys and needs no crypto of
  its own — but it also cannot claim end-to-end encryption in store copy or UI. Say
  "secure" and "encrypted", not "end-to-end encrypted".
- **Real-time is polling** (30s threads / 15s messages) — `socket.io` is a dependency
  but no server is wired up. On mobile, lean on push for freshness and poll only
  while a thread is open, or battery cost will outrun the benefit.

---

## 3. Patient mode — renders well on phone ✅

Bottom tabs: **Home · Appointments · Records · Messages · More**

| Feature | Backing code | Phone | Tablet |
|---|---|---|---|
| Home: next appointment, join-visit button, outstanding forms, balance due | `PatientPortalView.js` | ✅ | ✅ |
| Upcoming & past appointments | `GET /:patientId/appointments` | ✅ | ✅ |
| Book an appointment (service → provider → slot) | `offerings.js`, `appointment-types.js`, `scheduling.js` | ✅ | ✅ |
| Reschedule / cancel | `PUT`/`DELETE /:patientId/appointments/:id` | ✅ | ✅ |
| Add to device calendar | `AddToCalendarButton.js` | ✅ | ✅ |
| **Join telehealth visit** | `telehealth.js` | ✅ | ✅ |
| Diagnoses | portal `diagnoses` tab | ✅ | ✅ |
| Prescriptions / medication list | `prescriptions.js`, `medications.js` | ✅ | ✅ |
| Medical records — view & download | `GET /:patientId/medical-records` | ✅ | ✅ |
| **Upload a record from camera or files** | `MedicalRecordUploadForm.js` | ✅ (camera is a mobile win) | ✅ |
| **Message the care team — threads, replies, unread badge** | `routes/messages.js`, `SecureMessaging.js` | ✅ | ✅ |
| Send a photo or document to the care team | `POST /threads/:id/messages` (attachments) | ✅ (camera) | ✅ |
| Requested forms — fill & submit | `DynamicFormRenderer.js` | ✅ | ✅ |
| **Signature capture** | `SignatureCapture.js` | ✅ (touch beats mouse) | ✅ |
| Consent forms | `NewConsentFormForm.js` | ✅ | ✅ |
| Profile & demographics | `GET/PUT /:patientId/profile` | ✅ | ✅ |
| Invoices, quotes, pay a bill | `payments.js`, `stripeSettings.js` | ✅ | ✅ |
| Notification preferences | `notificationPreferences.js` | ✅ | ✅ |

---

## 4. Staff / provider mode — renders well on phone ✅

Bottom tabs: **Today · Schedule · Messages · Patients · More**

Messages takes the fifth slot and Telehealth moves into Today, which already lists the
day's sessions with a join button. The inbox is what clinicians open a mobile EHR for —
it is the pattern Epic's In Basket and athenaOne both build their phone app around — and
a session list reachable in one tap from Today loses nothing by not having a tab of its own.

| Feature | Backing code | Phone | Tablet |
|---|---|---|---|
| Today dashboard: appointment count, arrivals, open tasks | `DashboardView.js`, `StatCard.js` | ✅ (stacked tiles, no dense grid) | ✅ |
| Day / agenda schedule | `PracticeManagementView.js` → `calendar` | ✅ agenda | ✅ day + week |
| Appointment list with filters | → `list` tab | ✅ | ✅ |
| Appointment detail: check-in, status change, no-show | `appointments.js` | ✅ | ✅ |
| Waitlist | `WaitlistManagementView.js` | ✅ | ✅ |
| Patient search | `SearchPanel.js`, `search.js` | ✅ | ✅ |
| Patient summary card (demographics, allergies, active meds, recent visits) | `EHRView.js` (read-only subset) | ✅ | ✅ |
| Patient history timeline | `PatientHistoryView.js` | ✅ | ✅ |
| **Telehealth session list + start / join** | `TelehealthView.js` | ✅ | ✅ |
| **Message inbox — care-team and patient threads, unread badge** | `routes/messages.js`, `MessagesView.js` | ✅ | ✅ |
| Compose to a colleague or patient (recipient search) | `GET /recipients` | ✅ | ✅ |
| Triage a thread: priority, close / reopen, add a participant | `PATCH /threads/:id`, `POST /threads/:id/participants` | ✅ | ✅ |
| Tasks — view, complete, create | `tasks.js`, `NewTaskForm.js` | ✅ | ✅ |
| Notifications | `NotificationsPanel.js` | ✅ | ✅ |
| Intake status at a glance | `PatientIntakeView.js` | ✅ read-only | ✅ full |
| Provider availability — own schedule | `ProviderManagementView.js` | ✅ own only | ✅ team |
| AI assistant / help | `EnhancedAIAssistant.js`, `HelpDrawer.js` | ✅ (chat is natively mobile) | ✅ |
| Practice directory: pharmacies, labs | `PharmacyManagementView.js`, `LaboratoryManagementView.js` | ✅ read-only | ✅ |

---

## 5. Tablet-first — works on tablet, not worth cramming onto a phone 📱→🖥

These need a wide canvas (multi-select pickers, code lookups, side-by-side context).
Ship them tablet-only in v1; revisit for phone once the core is stable.

| Feature | Backing code |
|---|---|
| Encounter note / diagnosis capture with ICD & CPT pickers | `DiagnosisForm.js`, `MedicalCodeMultiSelect.js` |
| e-Prescribe | `ePrescribeModal.js`, `prescriptions.js` |
| Lab order entry | `NewLabOrderForm.js`, `LabCPTMultiSelect.js`, `ResultRecipientsMultiSelect.js` |
| Full EHR chart | `EHRView.js` |
| Intake packet review and completion | `PatientIntakeView.js` |
| Reports & analytics | `ReportsView.js` |
| RCM: claims, pre-authorisations, denials | `RCMView.js`, `claims.js`, `preapprovals.js`, `denials.js` |
| Payments & payment postings | `payments.js`, `payment-postings.js` |
| Quotes & invoices | `NewQuoteForm.js`, `NewInvoiceForm.js` |
| CRM pipeline & campaigns | `CRMView.js`, `CampaignsManagementView.js` |
| Service catalog, packages, promotions | `OfferingManagementView.js` |
| Inventory: items, stock, purchase orders | `InventoryView.js` |
| FHIR resources & tracking dashboards | `FHIRView.js`, `FHIRTrackingDashboard.js` |

---

## 5a. What the web app gained since this doc, and where it lands

The web client picked up multi-tenancy, two-factor, locations, medical camps, a
form-management module, a reporting revamp and a platform operator console. Not all of
it belongs on a phone, and one piece belongs there more than it does on the web.

| Web addition | Mobile treatment |
|---|---|
| **Medical camps** (`camps.js`, `camp-registrations.js`, `camp-reports.js`) | **Built, and this is the headline.** A camp is a field site with a folding table and no desktop — the registration desk, the station board and the attendee list are the one place the app is the *primary* tool rather than a companion. Planning, staffing, supply allocation and the sponsor report stay web-only: they are pre-trip desk work. |
| **Two-factor + session idle policy** (migration 081) | **Built, including enrolment.** The web flow enrols by showing a QR code, which a phone cannot scan from its own screen; mobile shows the base32 key to copy instead, so a phone is a sufficient device for a practice that mandates 2FA. Idle sign-out is named on the sign-in screen rather than happening silently. |
| **Form management** (`form-management.js`, eSignature) | **Partly.** Outstanding and completed forms are listed both ways round, and document-backed requests can be acknowledged — those are the ones that hold a visit up. Filling in a *template* form and signing stay web: the builder has conditional fields, repeating groups and typed validation, and a renderer that supported some of that would produce submissions that look complete and are not. |
| **Locations / sites** (`locations.js`) | **Read-only**, under Practice. Camps and schedules name their site; editing sites is admin desk work. |
| **Multi-tenancy** (SEC-05, migrations 063–074) | **Surfaced, not managed.** A staff account that does not resolve to a provisioned schema fails identically on every clinical read, so the app would just look broken. Practice reads `/auth/tenant-status` and says which it is. |
| **Reporting revamp** (25+ reports, custom builder) | **Web-only.** These are wide tables and cross-filtered charts; the phone equivalents already exist as the Today and Revenue cycle summaries. |
| **Platform operator console** (`platform.js`, billing ledger, coupons) | **Web-only, and not a practice surface at all** — it is for AureonCare staff administering tenants. |
| **Self-serve signup, invites, domain join** (`signup.js`, `invites.js`, `teamAccess.js`) | **Web-only.** Onboarding happens once, from an email link, on whatever device opened it. |
| **Specialty configuration wizard** (`practiceSetup.js`) | **Web-only.** A setup wizard run once per practice. |
| **Tasks, notifications** | **Built.** Tasks list with mark-done; the notification centre, which matters more here than on the web because push is not registered yet. |

---

## 5b. The second catch-up: memberships, invitations, directory, AI

| Web addition | Mobile treatment |
|---|---|
| **One person, several practices** (memberships, practice switching) | **Built.** A person can hold a different role at each practice, so this is not a filter — the server re-issues the session and the shell re-derives. A locum walking between two sites in a morning reaches for a phone, which is exactly who this is for. |
| **Patients refused by the staff login** (`403 patientAccount`) | **Fixed, and it was a break.** The dual sign-in tried staff first and fell back to the portal on 401/404 only, so the new 403 escaped and every patient was told their correct password was wrong. |
| **Patient portal self-service** (booking, waitlist, pharmacies, active prescriptions, notification preferences) | **Booking and the waitlist are built** — the two that make a patient open the app. The rest is read-only or belongs in a profile screen, and is not yet surfaced. |
| **Server-side sign-out** (`/auth/logout` bumps `token_version`) | **Built.** Dropping the token locally left a live credential on a handed-back phone. |
| **Patient portal invitations** (staff send a one-time link; self-registration removed) | **Web-only.** Accepting an invitation happens once, from an email link, on whatever device opened it. The app's job starts at the first sign-in. |
| **Practice directory and `/find`** | **Web-only.** A public search page for prospective patients, not a feature for someone already signed in to their practice's app. |
| **WhatsApp templates, short links, QR codes** | **Web-only, correctly.** These are how the practice reaches *out*; the app is the thing being reached. A QR for a link is also a desktop-to-phone bridge the phone does not need. |
| **AI scribe, AI integrations, PHI anonymization** | **Not yet, deliberately.** The scribe's value is ambient capture during a consultation, which is a genuinely good phone use case — but it needs audio capture, a review-before-commit flow and the human-review gate the web build enforces. Worth its own piece of work rather than a button. |
| **Per-practice vendor integrations; platform-managed Stripe** | **Web-only.** Configuration, not use. |
| **Fine-grained module permissions** (`module_permissions`, per-practice overrides) | **Not yet reflected.** The app's matrix is still the role defaults, which is right until a practice customises them. See the note below. |
| **Server-minted record numbers; i18n of more screens** | **No mobile change needed** — the app renders whatever the server sends. |

**The permissions caveat, stated rather than buried.** A practice can now
override what a role may do, stored in `module_permissions` and enforced
server-side. The app still reads the static role matrix, which matches the
defaults — "absence is not denial" — so it is right until somebody edits a
permission, after which the app can offer a tab the server will refuse. The
fix is to read the caller's effective grants at sign-in; it is not done, and
the server remains the authority either way.

---

## 6. Deliberately web-only ❌

Administrative and configuration surfaces. Deep-link to the hosted web app instead of
rebuilding them — this is the main thing keeping the mobile UI uncrowded.

- User management, roles & permissions, invites (`AdminPanelView.js`, `roles.js`, `permissions.js`, `invites.js`) — admins get a read-only **Practice** screen on mobile (tenant health, sites, what their role grants); everything that *changes* an account stays web
- Subscription plans and licensing (`plans.js`, `licenses.js`)
- Integrations & OAuth connection setup (`IntegrationsView.js`, `integrationOAuth.js`)
- Telehealth provider credentials (`telehealthSettings.js`)
- Backup & restore, archive management (`backup.js`, `archive.js`, `archiveRules.js`)
- Audit logs (`AuditLogsTab.js`, `audit.js`)
- Form builder / template authoring (`DynamicFormBuilder.js`, `FormTemplateLibrary.js`)
- Custom report builder
- Accounting ledger: chart of accounts, journal, reconciliation, statements (`AccountsView.js`)
- EDI, insurance payer setup (`edi.js`, `insurance-payers.js`)
- Practice settings, working hours, appointment types setup (`clinicSettings.js`, `appointment-types.js`)
- Site (location) creation and editing (`locations.js`) — listed read-only on mobile
- Camp planning, staffing, supply allocation and sponsor reporting (`CampPlanningPanel.js`, `camp-reports.js`) — the desk and board *are* on mobile
- Self-serve signup, staff invitations, domain join approval (`signup.js`, `invites.js`, `teamAccess.js`)
- Specialty configuration wizard (`PracticeSetupWizardView.js`, `practiceSetup.js`)
- Platform operator console: tenants, plans, coupons, billing ledger (`platform.js`)

---

## 7. Suggested delivery order

1. **Foundations** — hosted-URL config, Google / Microsoft / email auth (both credential
   types on one header), theme system, secure storage, app shell.
2. **Messaging, both modes** — thread list, conversation, compose, unread badge. Promoted
   ahead of the tablet layer because it is the highest-traffic screen in every competitor's
   phone app, the API and the interaction model are already built and tested, and it is the
   one feature that gives the app a reason to be opened on a day with no appointment.
3. **Patient v1** — appointments, join telehealth, records, forms + signature, profile.
4. **Staff v1** — today dashboard, agenda, patient summary, telehealth sessions, tasks.
5. **Push notifications** across both modes, deep-linked to the thread or record.
6. **Tablet layer** — encounter capture, e-prescribe, lab orders, reports.
7. **Polish** — biometric unlock, offline read cache for today's schedule and recent threads,
   camera capture for records and message attachments.
