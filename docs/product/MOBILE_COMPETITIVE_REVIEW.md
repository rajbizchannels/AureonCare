# Mobile app: competitive review (SimplePractice, Carepatron, Jane)

Date: December 2026. Scope: the Expo app in `mobile/`. Companion to
[`MOBILE_APP_SCOPE.md`](MOBILE_APP_SCOPE.md).

## Method and caveats

- The **AureonCare** columns were checked in code (`mobile/src/**`), not taken
  from the README or the scope doc.
- The **benchmark** column records capabilities that are publicly described for
  at least one of SimplePractice (clinician app and client portal app),
  Carepatron (practitioner and client apps) and Jane (online booking, client
  experience, practitioner tools). It is written from general public knowledge,
  not from a fresh hands-on test. Feature sets, plan gating and which parts are
  native apps versus mobile web change often; anything marked *(verify)* should
  be confirmed on the vendor's site before it is quoted anywhere. This document
  makes no claim about how well any competitor implements a feature.
- Only backend endpoints that already exist in `backend/routes` were used. No
  backend changes were made for this work.

Per product, as far as is publicly known:

- **SimplePractice**: separate clinician and client apps. Clinician side:
  calendar, client list, messaging, telehealth, notes, and billing tasks
  *(verify which of notes and payments are native rather than web)*. Client
  side: appointment requests, documents and intake forms, secure messaging,
  joining telehealth, paying bills.
- **Carepatron**: one app family for practitioners and clients: scheduling,
  notes, client portal, telehealth, payments *(verify current native scope)*.
- **Jane**: best known for online booking (book, reschedule and cancel under
  practice rules), intake forms, a waitlist, built-in telehealth and card
  payments, mostly delivered through a mobile-friendly web experience. Whether
  a given capability is in a native app *(verify)*.

## Who sees what: the role split

There is one app, and the account decides what it shows. `account.role` picks
a shell (`shellFor`), and every tab and More row is then filtered by the same
role × module matrix as the web app (`mobile/src/lib/permissions.ts`), so a
tab that would 403 is never offered. Patient-only rows are additionally gated
by the practice's specialties (`/features`).

| Role(s) | Phone tabs | Extra tabs on a tablet | More (when allowed) |
|---|---|---|---|
| Patient | Home · Visits · Book · Messages · More | none | Records and forms, **Billing and payments**, **Classes**\*, **Meal plan**\*\*, My profile, Sick notes, Find a practice, Notifications |
| Clinician (`doctor`, `nurse`) | Today · Schedule · Messages · Patients · Tasks · More | Chart, Orders | Switch practice, **Recalls due**, **Invoices and payments** (view; doctor), Notifications, Forms, Two-factor |
| Front desk (`receptionist`, `staff`, `billing_manager`, `crm_manager`) | Today · Schedule · Messages · Patients · Tasks · More (each only if the role has the module) | Camps, Billing | Camps, Switch practice, **Recalls due**, **Waitlist** (receptionist only), **Invoices and payments** (record: billing manager), Notifications, Two-factor |
| Admin | Today · Schedule · Messages · Patients · Tasks · More | Chart, Billing, Practice | Practice, Switch practice, **Recalls due**, **Waitlist**, Notifications, Forms, Two-factor |

\* only for specialties that run groups. \*\* only for nutrition practices.
Everyone also gets **Security** (biometric unlock, when the device supports
it), **About** (privacy policy, terms, account deletion) and Sign out. The
inbox is one Messages tab with a New message button; there is no second
Messages entry in More.

## Gap table

Legend: **Yes** = present before this work; **Added** = implemented in this
change; **Partial**; **No** = absent; **Deferred** = consciously not built, and
why.

### Clinician and staff

| Capability | Benchmark | AureonCare before | Now | Notes |
|---|---|---|---|---|
| Today / home with the next appointment | Common | Partial: list only, greeting always "Good morning" | **Added** | Day tiles (booked, still to come, completed) and a *Next up* card |
| Day / week schedule | Common | Yes | Yes | `ScheduleScreen` week strip and agenda |
| Join telehealth from the schedule | Common | Partial (Schedule only) | **Added** to Today | Join appears 15 min before the start and closes at the end (`lib/agenda.ts`) |
| Start / complete a visit | Common (status or arrival) | No | **Added** | `PATCH /appointments/:id/status`, forward steps only. No-show and cancel stay on the web because they can raise fees (`services/appointmentFees.js`) |
| Client list and search | Common | Yes | Yes | `PatientsScreen` |
| Patient summary / chart | Common | Yes (read-only) | Yes | Chart is promoted to a tab on tablets |
| Secure messaging inbox | Common | Yes (reply only) | **Added** new conversations | Composer: staff search colleagues and patients |
| Quick clinical / progress note | Common *(verify per product)* | No | Deferred | The note editor is template-driven on the web; a partial mobile editor risks incomplete notes. Candidate for the next phase |
| Take a card payment in the app | Some *(verify)* | Yes | Built | Stripe Terminal smart readers on the practice's account, driven by the server; Tap to Pay on the phone is deferred (native SDK and Apple entitlement) |
| Tasks | Some | Yes | Yes | |
| Recalls (patients due back) | Common in dental / therapy tools *(verify per product)* | No | **Added** | More → Recalls due: call from the row and record the outcome, or send the email reminder (`/api/recalls`, appointments module) |
| Waitlist (staff side) | Jane, others | No | **Added** | More → Waitlist, admin and receptionist only (as `/api/waitlist/admin/*` is). Filter by status and wanted date; each row shows the time window, clinician and visit type asked for, with Call and Email (a non-clinical message) via the phone's apps. "Offer" marks the next person for a day as offered for 24 h (`notify-next`; the server does not contact them), "Mark booked" closes the entry, and an admin can remove one. Booking the slot itself stays in Schedule or on the web |
| Record a payment (cash, cheque) | Common | No | **Added** | More → **Invoices and payments** (staff with Accounts → Payments view): invoices with a balance or all, search by number or patient; an invoice's payments, its superbill, **Record payment** (cash, cheque with its number, bank transfer, other; amount defaults to the balance, date received not in the future) for admin and billing manager, and **Void** with a reason for an admin, manual payments only. `GET/POST /billing/invoices/:id/payments`, `POST …/payments/:pid/void`. The practice can change the grants; a 403 is shown as written |
| Sick notes and forms | Rare | Yes | Yes | |
| Document review queue | Rare | Yes | Yes | Accept or reject patient uploads from Today |
| Push notifications (new message, booking) | Common | Yes | Built | `POST /api/push/devices`; messages, appointments, prescriptions, lab results, video visits, payments; taps open the thread or appointment |
| Biometric unlock | Common | No (preference key only) | **Added** | More → Security |
| Two-factor sign-in and enrolment | Common | Yes | Yes | |
| Multiple practices | Rare | Yes | Yes | Practice switcher |

### Client / patient

| Capability | Benchmark | AureonCare before | Now | Notes |
|---|---|---|---|---|
| Home: next visit, what needs doing | Common | Partial (next visit, unread) | **Added** | Balance due, forms to complete, unread messages, each opening the right screen |
| Book an appointment | Common (Jane is the reference) | Yes | Yes | Client-generated slots; the server refuses clashes with 409 |
| Cancel | Common | No (API method unused) | **Added** | Home and Visits, with a confirmation that warns a late-cancellation fee may apply. `POST /patient-portal/:id/appointments/:aid/cancel` keeps the row as cancelled and applies the practice's notice and online-cancellation rules (refusals shown as written). When the server raises a fee, the app says how much and that it is payable in Billing. The phone's calendar event is removed |
| Reschedule | Common | No | **Added** | Visits → **Reschedule**: a day strip and the free times from `GET /patient-portal/:id/appointment-slots` (same clinician, the visit's own length), then `POST …/appointments/:id/reschedule`. The server enforces the notice period, the practice's online-moves setting and clashes; its refusal is shown as written. A calendar event the patient added is moved too |
| Waitlist | Jane, others | Yes | Yes | |
| Join video visit | Common | Yes (any time) | **Improved** | Join only inside the join window, with a hint before it opens |
| Intake / consent forms, signature | Common | Yes | Yes | `FormRenderer` and `SignaturePad` |
| Secure messages, photo attachment | Common | Yes (reply only) | **Added** new conversations | Patients pick from their own care team (`/messages/care-team`), never the staff directory |
| Invoices and pay | Common | No | **Added** | `GET /invoices`, `POST /invoices/:id/pay` opens the practice's hosted Stripe checkout in the system browser sheet. The card never touches the app |
| Saved card / autopay | Some *(verify)* | Yes (saved card) | Built | Cards stay at Stripe on the practice's account; pay in a tap, 3-D Secure falls back to the hosted page. Autopay is not built |
| Superbill / statement PDF | SimplePractice *(verify)* | No | **Added** | Billing: a superbill per invoice and a statement for the year, each with View and Share. The portal has no plain invoice PDF; the superbill is the per-invoice document. PDFs are downloaded with the session's credential into the cache (`lib/viewer.ts`), opened in the system viewer (Android intent; iOS print preview) or the share sheet, and the cache is emptied on sign-out. Meal plan, sick notes and filed documents (patient Records, staff Patients) use the same viewer |
| Documents / records | Common | Yes | Yes | |
| Appointment reminders (push) | Common | Partly | Built | Pushes on booking, change and cancellation; the scheduled 24-hour reminder still goes by email, SMS or WhatsApp |
| Add to device calendar | Some | No | **Added** | Patient upcoming visits and staff Schedule: **Add to calendar** (`expo-calendar`; permission asked on the tap). Title, time, location (site or "Video visit") and the video link. Staff events carry the patient's initials only and nothing clinical; patient events never include the reason. The event id is kept per appointment on the device, so a second tap does not duplicate it, a changed time reads **Update calendar** and rewrites the same event, and a cancelled visit's event is removed |
| Biometric unlock | Common | No | **Added** | |
| Classes (group sessions) | Common for groups *(verify per product)* | No | **Added** | More → Classes: book a place, join the waitlist, give a place up. Shown only when `/patient-portal/:id/features` reports `groupClasses` |
| Meal plan | Nutrition-specific tools | No | **Added** (read-only) | More → Meal plan, day by day. Shown only when `/features` reports `mealPlans` (nutrition practices only) |
| Food diary | Nutrition-specific tools | No | **Added** | More → Food diary, shown only when `/features` reports `foodDiary` (errors count as off). Day by day against the active meal plan's targets (kcal and macros), the practitioner's latest review, entries by meal. Add from the practice's food search (servings or grams) or as free text, with an optional photo shrunk to 1280 px JPEG on the phone before upload. Patients delete only what they logged |
| Privacy policy and account deletion in the app | Store requirement | No | **Added** | More → About → **Delete my account**, patients and staff: the server's deleted/kept lists and blockers (last admin, owned paid subscription), then the phrase and password (`DELETE /account`, `POST /patient-portal/:id/account/delete`). On success the device forgets the session and sign-in says the account was deleted. Clinical and billing records stay with the practice. The email to the privacy office remains as a fallback (social-only accounts) |

### Platform quality

| Area | Before | Now |
|---|---|---|
| Light / dark | Dark only (`userInterfaceStyle: "dark"`) | **Added**: System (default), Light or Dark under More → Appearance; both palettes meet WCAG AA (see below) |
| Offline and timeouts | Raw `Network request failed`, no timeout | 30 s timeout and a readable offline error; **Try again** on error notes |
| Refetching | Every screen fetched once; no foreground refresh | Stale data (> 60 s) re-read on return to the foreground; refreshes de-duplicated; late and unmounted responses ignored |
| Background polling | Unread badge and inbox polled in the background | Paused in the background, immediate tick on return |
| Loading | Centred spinner | Skeleton rows on Home, Visits and Billing |
| Touch targets / dynamic type | Segments 34–40 pt; chips fixed at 22 pt high (clipped at large text) | 44 pt segments, chips grow with text |
| Store config | No `eas.json`, icons, splash, privacy manifest; microphone permission unused | All added; microphone removed; see `docs/mobile/PUBLISHING.md` |

## Light mode

Styles used to be built once at module load, with the dark palette baked in.
They are now built per scheme (`makeStyles` in `mobile/src/theme`, cached per
scheme), and `userInterfaceStyle` is `automatic`. The setting is More →
Appearance: System (follows the phone), Light or Dark. Labels on accent
buttons use an `onAccent` token, and `tests/theme.test.mjs` checks every text,
icon and fill pairing against WCAG AA in both schemes.

## Follow-ups (in value order)

1. ~~**Push notifications**.~~ Done: `POST /api/push/devices`, sending from
   `notificationService` and new messages, taps deep-link to the thread.
2. ~~**Reschedule** once the portal `PUT` checks provider clashes.~~ Done:
   the dedicated reschedule route checks clashes, notice and practice rules.
3. ~~**Quick note** for clinicians.~~ Done: free text or SOAP, from the
   patient list and the chart.
4. ~~**PDF viewing** (superbill, statement, documents) with `expo-sharing`.~~
   Done: `lib/viewer.ts` with `expo-sharing` and `expo-intent-launcher`.
5. **OTA updates** with `expo-updates` (`runtimeVersion` policy `appVersion`).
