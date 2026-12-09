# AureonCare Mobile

Native companion app for patients and clinicians, built against the same
backend and the same authorisation model as `frontend/`. Scope and rationale
live in [`../docs/product/MOBILE_APP_SCOPE.md`](../docs/product/MOBILE_APP_SCOPE.md); the screen designs
are the published design canvas.

## Why React Native

The scope commits to things a webview wrapper cannot do well — Keychain /
Keystore credential storage, biometric unlock, APNs/FCM, camera capture into a
message, deep links into the Zoom/Teams/Meet apps — and to a *subset* UI with
five tabs rather than the whole web app. So this is a real native app on both
platforms (RN renders `UIView` and `android.view`, not HTML), sharing the API
and the design tokens with the web client rather than sharing its DOM.

## Running it

```bash
npm install
npm start          # Expo dev server
npm run ios        # or: npm run android
npm run typecheck
npm test
```

Several dependencies (`expo-secure-store`, `expo-local-authentication`,
`expo-image-picker`) contain native code, so a **development build** is needed
— Expo Go will not load them:

```bash
npx expo prebuild        # generates ios/ and android/ (both are gitignored)
npm run ios              # or: npm run android
```

All commands run from `mobile/`, never from the repository root — the root is
the backend, and it has no Expo project in it.

### Android prerequisites

`npm run android` shells out to the Android SDK. It is not bundled with Expo or
Node, so a machine without it fails with *"Failed to resolve the Android SDK
path"* and then *"'adb' is not recognized"*.

Install **Android Studio**, then in *Settings → Languages & Frameworks → Android
SDK* tick the SDK Platform for API 35 and, under *SDK Tools*, **Android SDK
Platform-Tools** (that is what `adb` comes from) and **Android Emulator**. The
SDK path shown at the top of that screen is the value the environment needs.

Windows (PowerShell, once — reopen the terminal afterwards):

```powershell
setx ANDROID_HOME "$env:LOCALAPPDATA\Android\Sdk"
setx PATH "$env:PATH;$env:LOCALAPPDATA\Android\Sdk\platform-tools"
```

macOS / Linux (`~/.zshrc` or `~/.bashrc`):

```bash
export ANDROID_HOME="$HOME/Library/Android/sdk"   # Linux: $HOME/Android/Sdk
export PATH="$PATH:$ANDROID_HOME/platform-tools"
```

`adb devices` should then print a device list. Start an emulator from Android
Studio's Device Manager, or plug in a phone with USB debugging on, before
`npm run android`.

There is one way round installing the SDK at all: build the development client
in the cloud with `npx eas build --platform android --profile development`,
install the resulting APK on the phone once, then `npm start` and scan the QR
code. Only the *build* needs the SDK; the dev server does not.

### Pointing it at a backend

Start the API from the repo root (`npm install && npm run dev`); it listens on
port 3000. Then set the server on the app's sign-in screen — "Change server" —
because a simulator cannot reach your machine by the name you use:

| Running on | Server URL |
|---|---|
| iOS simulator | `http://localhost:3000` |
| Android emulator | `http://10.0.2.2:3000` |
| Physical device | `http://<your-LAN-IP>:3000` |

Plain `http` is refused for public hosts but allowed for these, which is why
local development works without weakening the rule for real deployments.

The probe that validates the address hits `/health` — the backend mounts it at
the root, not under `/api` like everything else — and falls back to
`/api/health` for a proxy that only forwards `/api/*`.

## How it is put together

| Path | What it does |
|---|---|
| `src/theme/tokens.ts` | Light and dark palettes, type scale, spacing — the literal Tailwind values the web app uses, so the two clients cannot drift |
| `src/theme/ThemeProvider.tsx` | The Appearance setting, `useTheme()` and `makeStyles()` (see Theming) |
| `src/lib/device.ts` | Device class and breakpoints; drives every responsive decision |
| `src/lib/url.ts` | Server-address rules (pure, unit tested) |
| `src/lib/permissions.ts` | The role → capability matrix, ported from the web app (pure, unit tested) |
| `src/lib/chart.ts` | Merges the clinical streams into one timeline (pure, unit tested) |
| `src/lib/booking.ts` | Slot generation and clash rules for patient self-booking (pure, unit tested) |
| `src/lib/camps.ts` | Camp rules — registration gates, station pressure, board summary (pure, unit tested) |
| `src/lib/server.ts` | Server persistence and the reachability probe |
| `src/lib/storage.ts` | Keychain/Keystore for credentials, AsyncStorage for preferences |
| `src/lib/api.ts` | Typed client for the endpoints this app uses |
| `src/context/SessionContext.tsx` | Who is signed in, against which server, with which credential |
| `src/components/SplitView.tsx` | Master–detail that is one pane on a phone and two on a tablet |
| `src/navigation/RootNavigator.tsx` | The tab catalogue, the four shells, and the capability filter over both |
| `metro.config.js` | Pins the bundler to `mobile/` so it does not adopt the backend above it as a workspace root |

### The credential model is the part worth reading

A patient can hold either of two credentials — a portal session token, or a
staff-issued JWT against a `users` row whose role is `patient` — and the
server resolves both to the same actor
(`backend/middleware/messagingAuth.js`). So messaging and the other shared
routes take whichever token the device holds, on the same `Authorization:
Bearer` header. Only `/patient-portal/*` is portal-only, which is why
`ApiClient` branches on the credential for records and appointments but not
for messaging.

**Role is never asked.** `POST /api/auth/login` answers with the account, and
`account.role` decides which shell renders. There is no role switch anywhere
in the app.

### One app, four shells

There is a single binary for patients, providers, staff and admins, not four
builds. A role is a property of the *account*, not of the install: people get
promoted, cover a colleague's desk, and are sometimes patients at the practice
they work for. Four binaries would make a promotion an uninstall, and would
multiply App Store review, signing identities and crash dashboards by four for
no gain — the backend already enforces the real boundary.

`src/lib/permissions.ts` is a literal port of
`frontend/src/utils/rolePermissions.js` — the same eight roles, the same
module × action grid — kept as a copy rather than a re-derivation, for the
same reason the colour tokens are: two hand-maintained readings of one rule
set drift, and when they drift a clinician is offered a button the server will
refuse. `tests/permissions.test.mjs` asserts the shape of that grid.

It is not a security boundary. Every route re-checks the role server-side and
reads it from the database, never from the token's claim. What the matrix
decides is what to *offer*.

Two rules shape the tab bar:

1. **A tab appears only if its module is viewable.** A receptionist has no
   `ehr.view`, so Chart and Orders do not exist for them — not greyed out,
   absent. A tab that 403s on arrival is worse than no tab.
2. **A phone never shows more than five.** Everything else lives in More,
   which is a destination rather than an overflow bin. Tablets promote a
   declared handful back up.

| Shell | Roles | Phone tabs | Promoted on a tablet |
|---|---|---|---|
| patient | `patient` | Home · Visits · Book · Messages · More | — |
| clinician | `doctor`, `nurse` | Today · Schedule · Messages · Patients · More | Chart, Orders |
| frontdesk | `receptionist`, `staff`, `billing_manager`, `crm_manager` | Today · Schedule · Messages · Patients · More | Camps, Billing |
| admin | `admin` | Today · Schedule · Messages · Patients · More | Chart, Billing, Practice |

The promotions are declared per shell rather than computed, because *what
deserves a bigger screen* is a judgement about the job: a front desk wants the
camp board and the day's takings, a clinician wants the chart.

Records and forms sit under More for patients rather than holding a tab.
Booking earns the slot: it is the thing people open a patient app to do, and
the cap of five is the cap.

### One person, several practices

A person can work at more than one practice and hold a **different role in
each** — a nurse at one, an admin at another. So switching is not a filter
over one session: `POST /auth/switch-practice` issues a new token for the
membership, the app adopts the account that comes back, and the shell
re-derives. Verified live: the same account shows `Chart · Orders` as a doctor
and `Chart · Billing · Practice` as an admin, on the same tablet, seconds
apart.

More → Switch practice lists them. A practice that requires two-factor refuses
the switch until the account has it, and says so.

**Today is composed, not branched.** The same screen asks four different
questions depending on who opened it — the review queue only when the account
has `ehr.view`, camps only when the plan includes them — and each section is
both capability-gated and empty-gated, so nothing renders a panel to announce
it has nothing to say.

### Responsive behaviour

Width is measured live rather than read from a device flag, because an iPad in
Split View and an Android foldable are both tablet-sized one moment and
phone-sized the next.

| Width | Class | Behaviour |
|---|---|---|
| `< 600dp` | phone | Single pane; list navigates to detail |
| `600–900dp` | tablet | Wider gutters, inline row actions, tablet-only tabs appear |
| `≥ 900dp` | wide | Split view — list and detail side by side, selecting never navigates |

600dp is Android's own `sw600dp` tablet threshold. What each shell promotes at
that width is in the table above; all of it comes from the scope doc's
tablet-first list: work a phone cannot hold.

Chart and Patients are not the same view twice. **Patients** answers *who is
this* — allergies, current medications, the last few of everything. **Chart**
answers *what has happened, in order*, merging visits, diagnoses, medications,
labs and documents into one filterable chronology, so a diagnosis, the
prescription that followed it and the lab that checked it read together. They
share the selected patient (`ActivePatientContext`), so choosing someone in
either opens them in both.

### Signing in has two steps now

The practice can require a second factor and can set an idle timeout
(migration 081), and both change what sign-in has to handle.

`POST /api/auth/login` answers `401 { mfaRequired: true }` when the password
was *correct* and a code is needed. That matters for the dual sign-in: the
screen must not fall through to the portal on that 401, because the portal has
no second factor and the person would be told "invalid email or password"
about a password that was right. `ApiError` carries the parsed body so these
refusals stay distinguishable from a plain no.

Enrolment works from the phone too, which the web flow cannot do here — it
shows a QR code to scan, and a phone cannot photograph its own screen. More →
Two-factor shows the base32 key to copy and paste into an authenticator
instead. So a phone is a sufficient device for a practice that mandates 2FA.

An idle sign-out arrives as `401 { sessionTimedOut: true }`. It is carried
through to the sign-in screen and named there, rather than the app silently
reappearing at the login.

**A patient account is refused by the staff endpoint**, with
`403 { patientAccount: true }`. The credentials are *correct* — it is the
wrong door — so sign-in treats it as a cue to try the portal, alongside 401
and 404. Reading it as an ordinary 403 told every patient their right password
was wrong.

**Signing out tells the server.** `/auth/logout` bumps `token_version`, which
revokes the JWT on every device; the portal route deletes the session row.
Clearing only the Keychain left a live token on a phone that had just been
handed back. The call cannot block the local clear — a flat network must still
get someone off the device.

## What is built, and what is not

Every screen is routed to a real one — there are no placeholders left. All of
these read live data from the API:

**Patient** — Home (next appointment with a join button, unread nudge, recent
visits), Visits (upcoming/past, join, status), **Book** (self-booking and the
waitlist), Messages, More → Records and forms (documents with provenance
chips, plus the forms the practice is waiting on).

Booking is honest about what it cannot know. The portal exposes no
availability endpoint, only `POST /:patientId/appointments`, which refuses a
clash with 409. So the times offered are the practice's usual hours, filtered
against appointments this patient already has, and the screen says as much; a
slot someone else took comes back refused and the person picks again. The
waitlist is the answer when nothing suits. Inventing an availability model
client-side would be a guess presented as a fact.

**Clinician** — Today (review queue, today's list, open tasks, any camp
running), Schedule (week strip and day agenda, start-visit), Patients (roster,
search, and a summary carrying allergies, medications, diagnoses and
documents), Messages, More.

**Front desk** — the same frame without the clinical half: no Chart, no
Orders, and no review queue on Today. Camps and Revenue cycle come up on a
tablet instead.

**Admin** — all of the above plus Practice: the tenant check, the sites list,
and a read-out of what this account's role actually grants.

**Camps** — the planning work the web app gained, from the side a phone is
right for. A registration desk that takes a name and an age and reads back a
token number; a station board showing queue depth, longest wait and which
station is the bottleneck; an attendee list with the consent action. Planning,
staffing, supplies and the sponsor report stay on the web.

**Everywhere** — Forms (outstanding and completed; acknowledge a document-
backed request), Tasks (the practice list, mark done), Notifications, and
Two-factor.

Deliberate omissions, stated rather than stubbed:

- **Clinical write actions** — prescribing, diagnosis coding, ordering labs —
  are read-only. They are safety-critical and depend on the ICD/CPT and
  result-recipient pickers the web app has; a half-built prescribing form is
  worse than none.
- **Template forms** are listed but filled in on the web. The builder supports
  conditional fields, repeating groups and typed validation; a mobile renderer
  that handled some of that and quietly dropped the rest would produce
  submissions that look complete and are not. Document-backed requests — read
  this, confirm you have — are fully handled here, because those are the ones
  that hold a visit up.
- **Camp planning and promotion to a patient record** need judgement about
  duplicate matches that a phone is a poor place to exercise.
- **The platform operator console** is not here at all. It is for AureonCare
  staff administering tenants, not for a practice.

Added since (see `../docs/product/MOBILE_COMPETITIVE_REVIEW.md`): patient Home
with balance, forms and unread cards; Billing and payments (hosted Stripe
checkout); cancel a visit; new conversations; Classes and Meal plan (gated on
`/patient-portal/:id/features`); staff Next-up card with Join and Start /
Complete; Recalls due; optional biometric unlock (More → Security); privacy
links and account deletion (More → About); request timeouts,
offline errors with Retry, and foreground refresh.

**Documents and PDFs** — superbills and the yearly statement (Billing), the
meal plan, sick notes, and documents filed into the chart (patient Records,
staff Patients) each have **View** and **Share**. `src/lib/documents.ts` picks
the route for the credential (portal or staff) and the file name (pure, unit
tested); `src/lib/viewer.ts` downloads with the session's `Authorization`
header into `cacheDirectory/documents/`, then opens Android's default viewer
with an `ACTION_VIEW` intent (`expo-intent-launcher`; the share sheet if no
app handles the type) or, on iOS, the print preview for a PDF. Share is the
system share sheet (`expo-sharing`). The folder is deleted on sign-out, since
the files are health information.

**Waitlist (front desk)** — More → Waitlist, for `admin` and `receptionist`
only, because `/api/waitlist/admin/*` authorises exactly those
(`canManageWaitlist` in `src/lib/waitlist.ts`). Filter by status and wanted
date; Call and Email open the phone's dialler and mail app (the email says
nothing clinical); **Offer** marks the next person for a day as offered for
24 hours (the server picks by priority, then wait, and does not contact them,
so the screen says whom to call); **Mark booked**; and **Remove** for an admin
(`DELETE /waitlist/:id` refuses a receptionist).

**Add to calendar** — on a patient's upcoming visits and on staff Schedule
rows. `src/lib/calendarEvents.ts` builds the event (pure, unit tested):
title, time, location and video link; a **staff** event says "Visit: R.D."
and nothing clinical, since phone calendars sync to iCloud, Google and work
accounts; a patient event names the clinician and visit type but never the
reason. `src/lib/deviceCalendar.ts` asks for calendar access only on the tap,
writes to the default calendar, and keeps `appointment → event id` plus a
fingerprint of what the event shows in AsyncStorage
(`aureoncare.calendar.links`, scoped to server and account). So a second tap
does not duplicate, a moved visit shows **Update calendar** and rewrites the
same event, an event the person deleted is created again, and cancelling a
visit removes its event (without prompting). Permission strings are in
`app.json` (`expo-calendar` plugin, reminders off).

**Food diary (patients)** — More → Food diary, shown only when
`/patient-portal/:id/features` reports `foodDiary` (nutrition practices; an
error counts as off, like Classes and Meal plan). One day at a time (no future
days): totals against the active meal plan's targets when the server returns
them, the practitioner's latest review, and entries grouped by meal. **Add**
searches the practice's food list (servings or grams) or saves free text; an
optional photo from the camera or library is resized to 1280 px on the long
side and re-encoded as JPEG (`expo-image-manipulator`, `src/lib/mealPhoto.ts`)
before upload, like the web portal. Entries the practice added cannot be
deleted from the app. Totals and the request body are in `src/lib/foodDiary.ts`
(pure, unit tested).

**Reschedule (patients)** — Visits → **Reschedule** on a future visit with a
named clinician opens a sheet: pick a day (four weeks ahead), then one of the
free times the server offers for that clinician
(`GET /patient-portal/:id/appointment-slots?provider_id&date&appointment_id`,
practice wall clock; the visit's own length, and it never clashes with
itself). The move is `POST …/appointments/:id/reschedule` with
`start_time` "YYYY-MM-DD HH:MM:SS". The server owns every rule (notice
period, whether the practice allows online moves, clashes) and its message is
shown as-is. If the patient added the visit to their phone's calendar, that
event is moved too, without a permission prompt (`refreshCalendarEvent`).
Helpers in `src/lib/reschedule.ts` (pure, unit tested).

**Invoices and payments (staff)** — More → Invoices and payments, for roles
with Accounts → Payments view (`canViewPayments` in `src/lib/payments.ts`).
The list is `GET /billing/invoices`, filtered on the phone (balance due or
all, search by invoice number or patient). An invoice opens a sheet with its
totals, superbill (View/Share), and payments (`GET
/billing/invoices/:id/payments`). **Record payment** (admin and billing
manager by default) takes cash, cheque (the cheque number is required),
bank transfer or other, with the amount (defaults to the balance; "12,50"
works), date received and notes, checked on the phone as the server checks
them, then `POST …/payments`. **Void** (admin; manual payments only, never
card payments, which are refunded in Stripe) asks for a reason. The role
checks only hide buttons: a practice can change the grants, and the server's
403 is shown as written.

**Delete my account** — More → About → Delete my account, for both
audiences (`src/screens/DeleteAccountScreen.tsx`). It reads
`GET /account/deletion` (staff) or `GET /patient-portal/:id/account/deletion`
(patient) and shows the server's lists of what is deleted and kept, plus any
blocker (the only administrator of a practice, the owner of a paid
subscription), which disables the button. The person types the phrase and
their password; a confirmation alert follows, then `DELETE /account` or
`POST /patient-portal/:id/account/delete`. Wrong password (401), lockout
(423) and new blockers (409) come back in the server's words. On success
`accountDeleted()` clears the tokens, the cached account, the biometric
setting, calendar links and downloaded documents, and sign-in says the
account was deleted. Accounts that use only Google or Microsoft cannot
confirm with a password here (the app's sign-in never holds a provider
token), so the screen keeps the email to privacy@aureoncare.tech as the
fallback. Checks in `src/lib/accountDeletion.ts` (pure, unit tested).

Not started: push notifications (no device-token endpoint; `expo-notifications`
was removed).

## Theming

The app follows the phone's light or dark setting by default; More →
Appearance offers System, Light and Dark. The choice is kept in preferences
(`aureoncare.pref.appearance`), and a fixed choice also sets the native
Appearance override so alerts and the keyboard match.

`src/theme/tokens.ts` has `lightPalette` and `darkPalette` (and `lightTint` /
`darkTint`) with the same keys. Light mode follows the web app's light theme:
white and gray-50 surfaces, gray-200/300 borders, gray-900 text, gray-600/700
secondary text, and darker accents (cyan-700 links and buttons, emerald-700,
amber-800, red-700). `tests/theme.test.mjs` checks the pairs the screens use
against WCAG AA in both schemes: 4.5:1 for text, 3:1 for icons and input
outlines, including status text on its own tint.

Screens never import a palette directly. The pattern, in every file:

```tsx
const useStyles = makeStyles((c, t) => StyleSheet.create({
  title: { color: c.text },
  note: { backgroundColor: t.warningSoft, color: c.warningText },
}));

export const Something: React.FC = () => {
  const { colors } = useTheme();      // for icon colours, spinners, placeholders
  const styles = useStyles();          // built once per scheme, shared
  return <Text style={styles.title}>…</Text>;
};
```

Rules of thumb: text and icons drawn on an accent, success or danger fill use
`onAccent`; `textFaint` is for icons only; input outlines use `borderStrong`;
card borders and dividers use `border` / `hairline`. The signature pad stays
dark ink on white in both schemes, because that is the image the chart stores.
Navigation (React Navigation theme, tab bar, headers) and the status bar
follow the scheme; `app.json` has light and dark splash backgrounds for iOS
and Android. `expo-system-ui` is a dependency because Android needs it for
`userInterfaceStyle: "automatic"`.

## Releasing

`eas.json`, icons, splash and the iOS privacy manifest are configured. The
step-by-step store guide is [`../docs/mobile/PUBLISHING.md`](../docs/mobile/PUBLISHING.md).

## Configuration

`app.json` → `expo.extra` carries `defaultServerUrl` (`app.aureoncare.tech`)
and empty client-id slots for Google and Microsoft. The server URL is
overridable in-app; the client ids are build-time.
