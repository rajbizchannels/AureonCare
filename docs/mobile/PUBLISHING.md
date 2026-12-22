# Publishing the AureonCare app to Google Play and the App Store

A step-by-step guide for releasing `mobile/` (Expo SDK 54) with **EAS Build**
and **EAS Submit**.

| | |
|---|---|
| App name | AureonCare |
| Bundle ID / package | `tech.aureoncare.app` (iOS and Android) |
| Publisher (legal entity) | RAJ Technologies |
| Category | Medical (App Store) / Medical (Google Play). The app handles health data |
| Privacy policy | https://app.aureoncare.tech/privacy.html |
| Terms | https://app.aureoncare.tech/terms.html |
| Privacy contact | privacy@aureoncare.tech |

> **Store rules change often.** Fee amounts, tester counts, review guideline
> numbers and screenshot sizes below were correct as far as we know when this
> was written (December 2026). Where a number or rule could have moved, this
> guide says **check in the console**. The console is the authority, not this
> file.

---

## 0. One-time prerequisites

### 0.1 Accounts

**Apple Developer Program, enrolled as an organisation**

1. You need a **D-U-N-S number** for RAJ Technologies. Apple looks it up
   during enrolment. If you do not have one, request it free through Apple's
   D-U-N-S lookup on developer.apple.com (it can take a few business days,
   sometimes longer).
2. Enrol at developer.apple.com/programs/enroll as an **Organization**, not an
   Individual. The person enrolling needs an Apple Account with two-factor
   authentication and the legal authority to bind the company. A company
   website on the company's own domain (aureoncare.tech) helps verification.
3. Pay the annual fee (check the current amount in the enrolment flow).
4. In **App Store Connect → Users and Access**, add teammates. Give the
   release engineer the *App Manager* role; for CI, create an
   **App Store Connect API key** (Users and Access → Integrations) with the
   App Manager role. EAS uses it to manage certificates and to submit.
5. Complete **Agreements, Tax, and Banking** (needed even for a free app to
   accept the Free Apps agreement; paid apps need banking too).

**Google Play Console, organisation account**

1. Create a developer account at play.google.com/console and choose
   **Organization**. You need the company's D-U-N-S number here too, plus a
   payments profile for RAJ Technologies.
2. Pay the one-time registration fee (check the amount in the console).
3. Complete **identity and organisation verification** (legal name, address,
   D-U-N-S, a contact email and phone that Google verifies). Production
   access is blocked until this is done.
4. **Testing before production (personal accounts).** Google requires *new
   personal* developer accounts to run a **closed test** with a minimum
   number of opted-in testers for a minimum number of consecutive days
   before they can apply for production access. Recently the rule has been
   12 testers for 14 days, but **check in the console** (Dashboard → "Apply
   for production" shows the current requirement). Organisation accounts
   have generally been exempt. Use an organisation account for AureonCare
   and you avoid this. If the console still asks, follow what it says.
5. Add teammates under **Users and permissions**. For automated submission,
   create a **Google Cloud service account**, grant it access to the app in
   Play Console (Release manager), and download its JSON key. EAS Submit uses
   that key. Never commit it.

### 0.2 Tooling

```bash
npm install -g eas-cli        # or prefix each command with npx
eas --version                 # eas.json asks for >= 16
cd mobile
npm ci
eas login                     # the Expo account that will own the project
```

Use an Expo **organisation** (for example `rajtechnologies`) rather than a
personal Expo account, so builds and credentials do not belong to one person.

### 0.3 Link the project (once)

```bash
cd mobile
eas init                      # creates the EAS project; writes extra.eas.projectId (and owner) into app.json
git add app.json && git commit -m "Link EAS project"
```

Then turn on over-the-air updates (section 9) for the linked project:

```bash
eas update:configure          # writes updates.url (https://u.expo.dev/<projectId>) into app.json
git add app.json && git commit -m "Configure EAS Update"
```

### 0.4 Before the first store build

- [ ] `react-native` matches what SDK 54 expects. `npx expo-doctor` reported
      `react-native 0.81.4` where `0.81.5` is expected. Run
      `npx expo install --check` and commit the result.
- [ ] For the `development` profile only: `npx expo install expo-dev-client`
      (the profile sets `developmentClient: true`).
- [ ] Fill in the social sign-in client IDs in `app.json → extra` if Google
      and Microsoft sign-in should work in store builds, and register the
      `aureoncare://auth` redirect on the server.
- [x] **Account deletion web page**: `https://app.aureoncare.tech/delete-account.html`
      (section 6.4). Check it loads after the next web deploy.
- [ ] Create the **review demo practice** (section 7).

---

## 1. What is already configured in the repo

| File | What it does |
|---|---|
| `mobile/eas.json` | Profiles: `development` (dev client, internal), `development-simulator`, `preview` (internal APK for testers), `production` (Android App Bundle, iOS store build, `autoIncrement`). `appVersionSource: local`. The submit profile sends Android to the **internal** track as a **draft** |
| `mobile/app.json` | Name, bundle ID / package, `version` (user-facing, e.g. 0.1.0), `ios.buildNumber` and `android.versionCode` (build counters), icon, adaptive icon, splash, iOS privacy manifest, permission strings, `ITSAppUsesNonExemptEncryption: false` |
| `mobile/assets/` | `icon.png` (1024, opaque, for iOS and the default), `adaptive-icon.png` (Android foreground on the `#020617` background), `splash-icon.png`, `favicon.png`, `store-icon-512.png` (Play listing icon) |

**Permissions the app asks for, and why** (both stores ask you to justify
these):

| Permission | Platform | Used for |
|---|---|---|
| Camera (`NSCameraUsageDescription`, `CAMERA`) | both | Taking a photo to attach to a secure message or record, or of a meal in the food diary, and scanning a packaged food's barcode into the food diary |
| Location (`NSLocationWhenInUseUsageDescription`, `ACCESS_COARSE_LOCATION`, `ACCESS_FINE_LOCATION` up to Android 11; Stripe Terminal plugin) | both | **Staff only, Tap to Pay and card readers.** Stripe's Terminal SDK requires it to take in-person card payments. Asked when staff first use Tap to Pay |
| Bluetooth and local network (`NSBluetooth*`, `NSLocalNetworkUsageDescription`, `BLUETOOTH_SCAN` with `neverForLocation`, `BLUETOOTH_CONNECT`) | both | Added by the Stripe Terminal plugin for card readers. The app connects readers over the internet, so these prompts don't normally appear |
| NFC (Tap to Pay; added by the Stripe SDK on Android, Apple's entitlement on iOS) | both | **Staff only.** Reading a contactless card or wallet tapped on the phone |
| Photo library (`NSPhotoLibraryUsageDescription`) | iOS | Attaching an existing photo |
| Face ID (`NSFaceIDUsageDescription`, `USE_BIOMETRIC`, plus `USE_FINGERPRINT` from the plugin for Android 7–8) | both | Optional biometric unlock |
| Calendar (`NSCalendarsUsageDescription`, `NSCalendarsFullAccessUsageDescription`, `READ_CALENDAR`, `WRITE_CALENDAR`; `expo-calendar` plugin with reminders off) | both | **Add to calendar** on a patient's upcoming visit or a staff appointment. Asked only when that button is tapped, never at launch. Full access (not write-only) is needed so the app can update the event it added when a visit moves, and remove it when the patient cancels |

| Notifications (`expo-notifications` plugin; iOS push capability / `aps-environment`; Android 13+ `POST_NOTIFICATIONS`) | both | Asked once after sign-in. New secure messages, appointment changes, prescriptions, lab results, video visits and payments. Can be switched off in More → Notifications |

| Microphone (`NSMicrophoneUsageDescription` from the `expo-audio` plugin; `RECORD_AUDIO`) | both | **Staff only.** *Record visit* in a quick note, after the clinician confirms the patient agreed. Asked when **Start recording** is first tapped, never at launch. Video visits still open in the provider's own app or the browser |

**Push setup before the first store build:** run `eas init` (the push token
needs `extra.eas.projectId`), then in `eas credentials` let Expo create the
iOS push key and upload the Android FCM V1 service-account JSON. Push does not
work in Expo Go on Android or in the iOS simulator; test on real phones.

Push text never names a diagnosis, medicine or test: titles are generic ("New
secure message", "Appointment changed") and the details open in the app after
sign-in, because lock screens are visible to others.

---

## 2. Versioning

- `expo.version` in `app.json` is the version people see (`0.1.0`, then
  `1.0.0` for launch). Bump it by hand for each store release.
- `ios.buildNumber` / `android.versionCode` must increase with every upload.
  With `appVersionSource: "local"` and `autoIncrement: true` in the production
  profile, **`eas build` increments them in your local `app.json`** before
  uploading. **Commit `app.json` after every production build**, or the next
  person builds with a number the store has already seen.
  (Expo also supports `appVersionSource: "remote"`, where EAS keeps the counter
  server-side. Switch only if you prefer that, and check Expo's "App version
  management" docs.)
- **Over-the-air updates** are configured (section 9). An update only reaches
  builds with the same `expo.version`, so bump it whenever native code changes.

---

## 3. Credentials

EAS can create and store signing credentials for you. That is the recommended
way.

```bash
cd mobile
eas credentials               # interactive; choose platform and profile
```

- **iOS:** sign in with an Apple account on the team (or use the App Store
  Connect API key). EAS creates the distribution certificate and the App Store
  provisioning profile for `tech.aureoncare.app` and registers the bundle ID.
- **Android:** let EAS **generate the upload keystore** on the first build.
  Then in Play Console, enrol in **Play App Signing** (the default for new
  apps). Google holds the app signing key and you hold only the upload key.
  Download a backup of the upload keystore (`eas credentials` → Android →
  Download) and store it in the company password manager.

Never commit keystores, `.p8`/`.p12` files or the Play service-account JSON.

---

## 4. Build

```bash
cd mobile

# Internal testing builds (installable directly):
eas build -p android --profile preview      # APK
eas build -p ios --profile preview          # ad-hoc; register test devices with `eas device:create`

# Store builds:
eas build -p android --profile production   # .aab
eas build -p ios --profile production       # .ipa for App Store Connect
# or both:
eas build --platform all --profile production
```

Then commit the bumped `app.json`:
`git commit -am "Release <version> (<build>)"`.

---

## 5. Submit and test

### 5.1 Create the store records (first time only)

**App Store Connect → Apps → +** → New App: platform iOS, name
"AureonCare" (must be unique on the store), primary language, bundle ID
`tech.aureoncare.app`, SKU (e.g. `aureoncare-ios`), full access.

**Play Console → Create app**: name "AureonCare", default language, *App*,
*Free*, accept the declarations.

### 5.2 Upload

```bash
eas submit -p ios --profile production --latest
eas submit -p android --profile production --latest   # asks for the service-account JSON path the first time
```

**Note for Android:** Google requires the *first* upload of a new app to be
done by hand in Play Console (Testing → Internal testing → Create release →
upload the `.aab` from the EAS build page). After that, `eas submit` works.
Check in the console if this has changed.

### 5.3 iOS: TestFlight

1. After `eas submit`, the build appears in App Store Connect → TestFlight
   after processing (often 10–30 minutes). Answer the export compliance
   question if asked. `ITSAppUsesNonExemptEncryption` is already `false`
   because the app uses only HTTPS/OS encryption.
2. **Internal testing**: add up to 100 App Store Connect users (check the
   current limit) to an internal group. No review is needed.
3. **External testing**: create a group, add testers by email or a public
   link. The **first build for external testers needs a TestFlight Beta App
   Review** (usually about a day). Provide the demo accounts (section 7) and
   "What to test" notes.
4. Use clinicians and staff from a pilot practice, but only with **demo
   practice data**, never real patients, until the production release.

### 5.4 Android: internal → closed → production

1. **Internal testing** (up to 100 testers, available within minutes, no full
   review): create an email list of testers and share the opt-in link.
2. **Closed testing**: a wider pilot group. If your account is a personal
   account subject to the testing requirement (section 0.1), this is the
   track that counts. Keep the required number of testers opted in for the
   required number of days, then **Apply for production** from the
   Dashboard.
3. **Production**: promote the tested release (Release → Production → Create
   release → *Add from library*). Use a **staged rollout** (e.g. 10% → 50% →
   100%) and watch Android vitals.

---

## 6. Store listing, privacy and compliance

### 6.1 Listing assets

| Asset | Google Play | App Store |
|---|---|---|
| App icon | 512 × 512 PNG, 32-bit (`mobile/assets/store-icon-512.png`) | Taken from the build (`icon.png`, 1024 × 1024, no alpha) |
| Feature graphic | **1024 × 500** JPG/PNG, required | — |
| Phone screenshots | 2–8 per form factor, 16:9 or 9:16, each side between 320 and 3840 px (**check in the console**) | **6.9"** iPhone: 1320 × 2868 or 1290 × 2796 (portrait). If 6.9" is omitted, **6.5"** (1284 × 2778 or 1242 × 2688) is required. 1–10 per size, no transparency |
| Tablet screenshots | 7" and 10" tablet screenshots are recommended. `supportsTablet` is true, so provide them | **13" iPad**: 2064 × 2752 or 2048 × 2732, **required** because the app runs on iPad (`supportsTablet: true`) |
| Short / full description | 80 / 4000 characters | Subtitle 30, promotional text 170, description 4000, keywords 100 |
| Support URL / marketing URL | Website + email | Support URL is required |

Screenshot tips:

- Take them from the demo practice only. Use invented names like the ones in
  the review accounts; no real patient data, ever.
- Show: patient Home (next visit, balance, forms), booking, secure messages,
  clinician Today, schedule, patient summary.
- Do not claim "end-to-end encrypted" (messages are encrypted at rest on the
  server and in transit, not end-to-end). Say "secure" and "encrypted". Do not
  claim HIPAA or other certifications in store text unless legal has approved
  the exact wording.

### 6.2 App Store privacy "nutrition labels"

App Store Connect → App Privacy. Answer for **what the app collects**, which
is data sent to the AureonCare server. All of it is **linked to the user's
identity**. **None** is used for tracking. There are no ads and no
third-party analytics or crash SDK in the app today; re-check if one is added.

| Apple data type | Collected? | Purpose |
|---|---|---|
| Contact info → Name, Email address, Phone number | Yes | App functionality (account, profile) |
| Contact info → Physical address | Yes, if the practice or patient enters it in the profile | App functionality |
| Health & fitness → Health | Yes: appointments, records, forms, diagnoses and medications shown from the practice | App functionality |
| Financial info → Payment info | **No**. Cards are typed on Stripe's hosted page, never in the app. Saved cards are kept by Stripe on the practice's account; the app only receives brand, last four digits and expiry to label them. Card-reader payments happen on the reader | — |
| Financial info → Other financial info / purchase history | Yes: invoices and balances | App functionality |
| User content → Audio data | **Yes (staff only)**: a recorded visit, sent in three-minute parts to the practice's speech-to-text provider for transcription, with the patient's recorded consent. Neither the server nor the phone keeps the audio; the transcript stays in the note | App functionality |
| User content → Photos | Yes: photos attached to messages and records, and meal photos in the food diary | App functionality |
| User content → Emails or text messages / Other user content | Yes: secure messages, form answers, signatures | App functionality |
| Identifiers → User ID | Yes: account ID | App functionality |
| Identifiers → Device ID | **Yes**: the Expo push token for this phone, so the server can send notifications. Removed at sign-out and account deletion | App functionality |
| Location → Precise / Coarse | **Check with Stripe's guidance**: Stripe's SDK uses the staff member's location while taking a Tap to Pay or reader payment, to protect against fraud. AureonCare's server doesn't receive it. If you declare it, mark it *not linked to the user*, purpose *App functionality* | App functionality |
| Usage data, Diagnostics, Contacts, Browsing history | No | — |
| Calendar events (not an Apple data type; no "collected" answer) | **No**: the app writes an event to the phone's calendar and keeps its id on the device. Nothing is read from the calendar or sent to the server | — |

Also add the **privacy policy URL** and, under App Information, set the
**age rating** (section 6.6) and **category: Medical**.

### 6.3 Google Play Data safety form

Play Console → App content → Data safety. The same facts as above:

- **Data collected** (all *required* for the app to work, not optional; all
  *processed*, not shared for advertising):
  - Personal info: name, email address, phone number, (address); user IDs.
  - Device or other IDs: the push notification token.
  - **Health and fitness: health info.**
  - Financial info: purchase history (invoices). Payment card data is
    collected by Stripe, not by this app (saved cards stay at Stripe; the app
    shows only brand and last four digits).
  - Photos and videos: photos (attachments, food-diary meal photos).
  - Audio (staff only): voice or sound recordings, for visit transcription
    with the patient's consent; processed, not stored, shared with the
    practice's speech-to-text provider (a service provider).
  - Messages: other in-app messages.
  - Location (staff only): approximate location, collected by Stripe's
    Terminal SDK during Tap to Pay or card-reader payments for fraud
    prevention. Declare it if Stripe's Play guidance says so.
  - Files and docs: documents and form submissions.
  - **Calendar events: not collected.** The calendar permission is used on
    the device only: the app adds or updates an appointment in the phone's
    calendar and sends nothing from the calendar to any server, which is not
    "collection" under Google's definition. Answer *No* for Calendar, and
    justify `READ_CALENDAR`/`WRITE_CALENDAR` (if asked) as "adds the user's
    appointments to their calendar on request".
- **Data shared**: answer "No" for transfers to third parties *by the app*.
  Data goes to the practice's own AureonCare service. Have legal confirm how
  subprocessors (listed at aureoncare.tech/subprocessors.html) should be
  declared. Google's definition of "sharing" excludes service providers
  processing on your behalf.
- **Security practices**: data is **encrypted in transit** (HTTPS only; the
  app refuses plain `http` for public hosts). Users **can request deletion**
  (section 6.4).
- Declare **no ads**.

### 6.4 Account deletion

- **Apple 5.1.1(v)** requires apps that support account creation to let
  people start account deletion inside the app. AureonCare accounts are
  created by the practice (an invitation, not self-registration), but offer it
  anyway. **More → About → Delete my account** deletes the account in the
  app, for patients and staff: it lists what is deleted and what is kept (the
  server's own lists), shows anything that blocks it (the last administrator
  of a practice, the owner of a paid subscription), and asks for the phrase
  `DELETE MY ACCOUNT` and the password. On success the app forgets the
  session, tokens and local settings and returns to sign-in with "Your
  account was deleted". Accounts that sign in only with Google or Microsoft
  use the email link on the same screen (privacy@aureoncare.tech).
  **Review account:** do not delete the review accounts; the reviewer can see
  the screen without completing it (a wrong password is refused, and repeated
  wrong passwords lock the account for a while).
- **Google Play** requires a **web URL** where users can request deletion
  without reinstalling the app. That page is
  **`https://app.aureoncare.tech/delete-account.html`** (generated by
  `backend/scripts/build-legal-pages.js`): how to request deletion (in the app or
  by email to privacy@aureoncare.tech), what is deleted (the login and profile),
  and what the practice must keep (its clinical and financial records under
  retention law). Enter that URL in Data safety → Data deletion.
- The web page should say deletion can also be done in the app (More → About
  → Delete my account).

### 6.5 Health-app specifics

**Apple**

- **5.1.1 / 5.1.3 (Health and health research):** health data may be used only
  to provide the service. It must not be used for advertising or data mining,
  and must not be written to iCloud. AureonCare stores tokens in the Keychain
  and preferences in UserDefaults; no health data is stored on the device
  beyond the screen. The app does not use HealthKit. If HealthKit is ever
  added, it needs its own entitlement, purpose strings and a privacy-policy
  section.
- Medical apps can get extra scrutiny (guideline 1.4.1). AureonCare does not
  diagnose or measure anything; it is a portal to the practice's own records.
  Say so in the review notes.
- The privacy policy must be linked in App Store Connect **and** reachable in
  the app (More → About → Privacy policy).

**Google Play**

- Complete **App content → Health apps declaration** (Play Console). Select
  the categories that apply, such as patient/healthcare-provider communication,
  medical records, and appointment management. Check the current list in the
  console.
- **Health Connect is not used.** Do not request any Health Connect
  permissions, and answer the declaration accordingly. If Health Connect is
  added later, it requires its own permissions declaration and policy review.
- Category: **Medical**. Add the privacy policy URL under App content.
- Answer the **Government apps**, **Financial features** (the app shows
  invoices and links to a hosted payment page; it is not a financial-services
  app) and **Ads** declarations.

### 6.6 Content rating

- **Google Play (IARC questionnaire):** category "Reference, News, or
  Educational" or "Utility/Productivity" (pick the closest; check the
  options). No violence, sexual content, gambling or controlled substances.
  Users can communicate (secure messaging between a patient and their care
  team, not public chat). No sharing of location. Expected result: Everyone /
  PEGI 3, possibly with "Users interact".
- **App Store age rating:** answer "None" to every content descriptor.
  "Medical/treatment information" is **Infrequent/Mild** (the app shows the
  user's own records). The result is likely 12+ or similar. Check what
  App Store Connect calculates.

### 6.7 Export compliance

`ITSAppUsesNonExemptEncryption` is `false`: the app uses only HTTPS and the
operating system's encryption (Keychain/Keystore). App Store Connect will not
ask per build. For France distribution or any custom cryptography, revisit
this.

---

## 7. App review: demo accounts

Reviewers must be able to sign in and see real screens. Prepare this **once**
and keep it working:

1. Create a dedicated **demo practice** tenant on the production server
   (`app.aureoncare.tech`), e.g. "AureonCare Demo Practice". Fill it with
   **invented data only**: patients such as "Alex Sample" and "Sam Example",
   a few appointments today and next week (one with a video link), an unpaid
   invoice, a pending intake form and a message thread. Never copy real
   patient data, even "anonymised".
   Set the demo practice's specialty to **nutrition**. Nutrition turns on
   Classes, Meal plan and Food diary (`/patient-portal/:id/features`), so the
   reviewer sees every patient screen. Add one upcoming bookable class, a
   shared active meal plan with daily targets, a few **food-diary entries**
   for today and yesterday (one from the food search, one free text, one with
   a photo of food) and one due recall. Add **two waitlist entries**
   (one waiting, one already offered) for invented patients with a demo phone
   number and a team-controlled email, so the front-desk Waitlist screen is
   not empty.
2. Create the review accounts. Both stores take one username and password,
   so give one of each in the credentials field and the rest in the notes:

   | Account | Role | What the reviewer sees |
   |---|---|---|
   | `review.patient@<demo domain>` | patient (portal account: invite it, then activate it yourself) | Home, Visits, Book, Messages, Billing, Classes, Meal plan, Food diary, Records and forms |
   | `review.clinician@<demo domain>` | `doctor` | Today, Schedule, Messages, Patients, Tasks, Recalls, patient summary, Join video, Start / Complete visit |
   | `review.frontdesk@<demo domain>` (optional) | `receptionist` | The front-desk shell: no Chart or Orders, and no review queue; More → Waitlist (admin and receptionist only), More → Invoices and payments (view only) |

   Use a mailbox the team controls for these addresses, and long random
   passwords kept in the company password manager. If the practice requires
   two-factor authentication, turn it **off for the demo practice**, or the
   reviewer cannot get in (a demo account without a second factor works more
   reliably than instructions for generating codes).
3. Enter both in **App Store Connect → App Review Information → Sign-in
   required** (and in notes), and in **Play Console → App content → App
   access** ("All or some functionality is restricted" → add instructions and
   credentials).
4. Review notes to include:
   - "AureonCare is a companion to a practice management system. Accounts are
     issued by a healthcare practice; there is no public sign-up. Use the
     patient account to see the patient experience and the clinician account
     for the staff experience. Both sign in on the same screen; the app picks
     the experience from the account."
   - "Card payments open the practice's hosted Stripe checkout in the browser
     for real-world medical services (guideline 3.1.3(e) / 3.1.5 physical goods
     and services), not digital content." (Check the current guideline
     numbering.)
   - "Account deletion: More → About → Delete my account deletes the account
     in the app after the confirmation phrase and the password. Please do not
     complete it on the review accounts; the screen shows what is deleted and
     kept before anything happens. Medical and billing records stay with the
     practice, as health-records law requires."
   - "Video visits open in the provider's own app or the browser."
   - "Biometric unlock is optional: More → Security."
   - "Calendar access is requested only when the user taps Add to calendar on
     an appointment. Staff calendar events show the patient's initials only
     and no clinical details, because device calendars sync to other
     accounts."
   - "Call and Email on the staff Waitlist open the phone's dialler and mail
     app; nothing is sent from the app itself."
   - "Food diary (More → Food diary) is for patients of nutrition practices:
     the camera or photo library is used only when the patient chooses to add
     a meal photo, and the practitioner can see the diary."
5. Check before every submission that the demo accounts still sign in, and
   that the demo practice's dates are refreshed so "today" and upcoming
   appointments exist.

---

## 8. Release checklist

**Code and config**

- [ ] `cd mobile && npm run typecheck && npm test` pass.
- [ ] `npx expo-doctor` is clean (or the remaining warnings are understood).
- [ ] `expo.version` bumped; `app.json` build numbers committed after the build.
- [ ] `extra.defaultServerUrl` is `https://app.aureoncare.tech`.
- [ ] No debug logging of tokens or patient data.

**Builds**

- [ ] `eas build --platform all --profile production` succeeded.
- [ ] Smoke test on a real iPhone, a real Android phone and an iPad: patient
      sign-in, Home, book, cancel, pay (with a Stripe test-mode practice), open
      a message, attach a photo; clinician Today, Join video, Start / Complete
      visit, patient search; biometric unlock; sign out.
- [ ] Sign-in fails gracefully in airplane mode (offline message, Try again).

**Store records**

- [ ] Screenshots for 6.9" (or 6.5") iPhone, 13" iPad, Play phone and
      tablets, plus the Play feature graphic (1024 × 500).
- [ ] Descriptions reviewed: no "end-to-end encrypted", no unapproved
      compliance claims.
- [ ] Privacy policy URL, support URL, and account-deletion URL (Play) are set
      and load.
- [ ] App Privacy (Apple) and Data safety (Google) match section 6.
- [ ] Health apps declaration, content rating, ads, target audience (adults;
      not designed for children) and app access (demo accounts) are complete.
- [ ] Export compliance answered.

**Rollout**

- [ ] TestFlight external group, then submit for App Review (use "Manually
      release" so marketing can time it).
- [ ] Play: internal → closed → production with a staged rollout.
- [ ] Watch crash reports (Xcode Organizer, Play Android vitals) for 48 hours
      before going to 100%.
- [ ] After release, small fixes go out as OTA updates (section 9);
      bump `expo.version` before the next store build that changes native code.
- [ ] Tag the release in git: `git tag mobile-v<version>+<build>`.

---

## 9. Over-the-air (OTA) updates

JavaScript and image changes can reach installed apps without a store review,
through EAS Update. Anything native (a new Expo module or plugin, a permission
string, an SDK upgrade, an icon) still needs a store build.

**What is configured in the repo**

- `expo-updates` is installed. `app.json` has `runtimeVersion.policy:
  "appVersion"`, so an update only reaches builds with the same `expo.version`.
- `eas.json` gives each build profile a channel: `development`, `preview`,
  `production`.
- The app checks on launch and when it returns to the foreground (at most every
  30 minutes), downloads in the background, applies the update at the next cold
  start and shows a "Restart now" banner meanwhile. Development builds don't
  check.

**Publishing an update**

1. Make sure the change is JavaScript-only. If you added a native module or
   changed `app.json` plugins or permissions, bump `expo.version` and do a
   store build instead (sections 2 and 4).
2. Test on the preview channel first:
   `eas update --channel preview --message "Fix: …"`, then open a preview
   build twice (download, then apply).
3. Publish to production:
   `eas update --channel production --message "Fix: …"`.
4. To roll back, republish the previous update: `eas update:republish
   --group <previous group id>` (`eas update:list` shows the IDs), or roll out
   gradually with `eas update --channel production --rollout-percentage 10`.

**Store rules.** Both stores allow OTA updates that fix bugs or adjust
features, as long as they don't change the app's main purpose or add features
needing new review (Apple guideline 3.3.1(b), Google Play's device and network
abuse policy). Ship new feature areas in a store build.

---

## 10. Tap to Pay on the phone (staff)

Staff can take a contactless card or phone wallet on their own iPhone or
Android phone, with no reader. It's under Invoices → an invoice → **Card
payment** → **Tap to Pay on this phone**. It appears only in store and
development builds (Stripe's SDK is native, so not in Expo Go or the web
preview), and only for staff allowed to record payments.

**What is configured in the repo**

- `@stripe/stripe-terminal-react-native` with its config plugin
  (`tapToPayCheck: true`, permission strings) in `app.json`.
- Server routes: `POST /api/billing/terminal/connection-token` (a connection
  token on the practice's Stripe account, and a Terminal location made once
  from the practice address) and `POST /api/billing/invoices/:id/tap-to-pay`
  (a card-present PaymentIntent). The payment is recorded on the invoice by the
  app's status check or by the `payment_intent.succeeded` webhook.
- A practice on Stripe **test mode** gets Stripe's simulated Tap to Pay
  reader, so app reviewers and testers can try it without a real card.

**Before it works in production (your steps)**

1. **Apple entitlement.** Request the Tap to Pay on iPhone entitlement
   (developer.apple.com → Account → Tap to Pay on iPhone entitlement request)
   for `tech.aureoncare.app`. Apple first grants a development entitlement,
   then distribution after reviewing a build. Once granted, add it to
   `app.json` and rebuild:
   ```json
   "ios": { "entitlements": { "com.apple.developer.proximity-reader.payment.acceptance": true } }
   ```
   Don't add it before Apple approves: the build's provisioning profile will
   be refused.
2. **Apple's design rules.** Apple reviews the Tap to Pay flow against its
   Human Interface Guidelines for Tap to Pay (the terms prompt on first
   connect, the "Tap to Pay on iPhone" naming, an education screen). Read
   Stripe's "Tap to Pay on iPhone" checklist before submitting.
3. **Stripe.** Tap to Pay must be enabled for the practices' connected
   accounts in their country (Stripe Dashboard → Terminal). Each practice
   needs a street, city and country under Settings → Practice; the app says so
   if they're missing.
4. **Android.** Needs an NFC phone with Google Play services, a screen lock,
   and no developer options, root or debugger. Nothing to request from Google.
5. Test on a real iPhone XS or newer and a real NFC Android phone, in test
   mode first, then one small live payment that you refund.

---

## Sources

Checked while writing:

- Apple: Screenshot specifications,
  https://developer.apple.com/help/app-store-connect/reference/app-information/screenshot-specifications/
  (6.9", 6.5" and 13" iPad sizes, 1–10 per size, no alpha).

Could not be fetched from this environment (the network blocks
`support.google.com` and `docs.expo.dev`). Points that rely on them are marked
*check in the console*. Read these when you release:

- Apple App Review Guidelines (5.1.1, 5.1.1(v), 5.1.3, 3.1):
  https://developer.apple.com/app-store/review/guidelines/
- Apple: Offering account deletion in your app:
  https://developer.apple.com/support/offering-account-deletion-in-your-app/
- Apple: App privacy details: https://developer.apple.com/app-store/app-privacy-details/
- Apple: Privacy manifest files and required-reason APIs:
  https://developer.apple.com/documentation/bundleresources/privacy_manifest_files
- Apple Developer Program enrolment (organisations, D-U-N-S):
  https://developer.apple.com/programs/enroll/
- Google Play Console Help: testing requirements for new personal developer
  accounts; Data safety; account deletion requirements; Health apps
  declaration; app access; content ratings: https://support.google.com/googleplay/android-developer/
- Expo: EAS Build (https://docs.expo.dev/build/introduction/), EAS Submit
  (https://docs.expo.dev/submit/introduction/), app version management
  (https://docs.expo.dev/build-reference/app-versions/), privacy manifests
  (https://docs.expo.dev/guides/apple-privacy/), EAS Update
  (https://docs.expo.dev/eas-update/introduction/).
