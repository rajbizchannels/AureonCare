# WhatsApp per practice — setup outside the code

AureonCare sends **new-message alerts only** on WhatsApp (notify-only). Each practice connects **its own** WhatsApp
Business number. Colleague-to-colleague messaging stays **within one practice**. Conversations stay in AureonCare's
encrypted messaging: nothing from a message is sent on WhatsApp, and nobody sees anyone else's number.

This page lists what must be done outside the code: on Meta, in Vercel, and on the legal side. Meta renames screens
often. If a label below has moved, search the Meta developer docs for the step's name (for example "Embedded Signup",
"System user access token" or "Tech Provider").

There are two tracks:

| Track | Who does it | When |
| --- | --- | --- |
| **A. Platform (AureonCare)** | AureonCare, once | Required for the webhook (verification, STOP and replies) and for one-click Embedded Signup |
| **B. Each practice** | The practice, with your help | For every practice that wants WhatsApp alerts |

Until AureonCare is a Tech Provider (A5–A7), practices connect with **their own Meta app, token and app secret** (B2,
manual form in Settings → WhatsApp). Once it is, they use the **Connect WhatsApp** button (B1).

---

## A. Platform setup (AureonCare, once)

### A1. Meta business portfolio and verification
1. Go to <https://business.facebook.com> and create a business portfolio for the legal entity that operates
   AureonCare. Use the exact legal name and address shown on your company registration.
2. Business settings → **Business info** → add the website (`https://aureoncare.tech`), the business phone and the
   address.
3. Business settings → **Brand safety → Domains** → add `aureoncare.tech` and verify it with the DNS TXT record (or the
   meta tag).
4. Security Center → **Start verification**. Upload the company registration document, plus a utility bill or bank
   statement if asked, and confirm by email, phone or domain. This usually takes 1 working day to 2 weeks.
5. Turn on two-factor authentication for every admin of the portfolio. Meta requires this for Tech Providers.

### A2. Meta developer app
1. Go to <https://developers.facebook.com> → My Apps → **Create app**.
2. Use case **Other**, then type **Business**. Name it `AureonCare` and link it to the business portfolio from A1.
3. Dashboard → **Add product → WhatsApp → Set up**. This creates a test WhatsApp Business Account and a **test number**.
4. App settings → **Basic**:
   - Privacy Policy URL, Terms of Service URL, a **User data deletion** URL (or instructions), an app icon (1024×1024)
     and the category *Business and pages*.
   - Copy the **App ID** and the **App Secret** (Show).

### A3. Vercel environment variables (backend project)
Add these under Settings → Environment Variables, for Production and Preview:

| Variable | Value |
| --- | --- |
| `AC_META_APP_SECRET` | App Secret from A2. It verifies `X-Hub-Signature-256` on every webhook delivery. |
| `AC_WA_WEBHOOK_VERIFY_TOKEN` | A long random string you make up, e.g. `openssl rand -hex 24`. |
| `AC_META_APP_ID` | App ID from A2. Needed for Embedded Signup only. |
| `AC_META_ES_CONFIG_ID` | Configuration ID from A6. Add it last: the Connect WhatsApp button appears once it is set. |
| `AC_META_GRAPH_VERSION` | Optional. Defaults to `v21.0`. Set it to the version your app uses. |

Then **redeploy**, so the variables take effect. Never paste the secret into code, chat or the database.

### A4. Webhook
1. App dashboard → **WhatsApp → Configuration → Webhook → Edit**.
2. Callback URL: `https://app.aureoncare.tech/api/whatsapp-webhook`
3. Verify token: the same value as `AC_WA_WEBHOOK_VERIFY_TOKEN`. Click **Verify and save**. AureonCare answers Meta's
   check only when the tokens match.
4. **Webhook fields → messages → Subscribe**.
5. Test it: on the same page, click **Test** next to *messages*. A test event names no connected number, so AureonCare
   accepts it and ignores it, with HTTP 200.
6. One webhook serves every practice: each event names the phone number id, which routes it to the right practice.
   For a practice's number to send events, its WhatsApp Business Account must be subscribed to this app. AureonCare does
   this automatically when the practice connects with its WABA ID filled in.

### A5. Test end to end with the test number (before App Review)
1. WhatsApp → **API Setup**: note the test **Phone number ID** and the **WhatsApp Business Account ID**. Under *To*, add
   and verify up to 5 recipient phones (your own).
2. Create a permanent token, as in B2 steps 3–5, but in AureonCare's own portfolio.
3. In a staging/test practice: Settings → **WhatsApp** → paste the phone number ID, WABA ID and token → **Connect**.
4. My notifications → **Set up WhatsApp alerts** → **Open WhatsApp** on a verified recipient phone → send the
   `VERIFY 123456` text. The card turns *Verified*.
5. Send yourself a secure message from another user. You should get *"You have a new secure message from …"* on
   WhatsApp.
6. Reply **STOP** (alerts stop), **START** (alerts resume) and any other text (one automatic "not read here" answer).

### A6. Become a Tech Provider and enable Embedded Signup
1. App dashboard → **App Review → Permissions and features**. Request **Advanced access** for:
   - `whatsapp_business_management`
   - `whatsapp_business_messaging`
   - (for the popup) `business_management` is *not* needed. Request only what is used.
2. **The video for `whatsapp_business_messaging`.** Meta wants to see *your app* send a message and WhatsApp receive
   it. Record it with AureonCare rather than a cURL page:
   1. Connect Meta's test number in a non-US test practice: **Settings → WhatsApp → Connect your WhatsApp Business
      number**, with the test **Phone number ID**, **WhatsApp Business Account ID** and a token from *API Setup* (A5).
   2. In *API Setup*, add your own phone under **To** and verify it.
   3. Start recording the screen, with WhatsApp (web, or your phone held to the camera) visible.
   4. In AureonCare, **Settings → WhatsApp → Send a test message**: your number, then **Send test message**. (Under
      *Advanced* you can send `hello_world` / `en_US` or another template instead.)
   5. Show the green *Sent … Message ID …* line, then the message arriving in WhatsApp. Stop recording.
   Never show an access token on screen in the video.
3. For each permission, describe the use: *"Practices connect their own WhatsApp Business number in AureonCare
   Settings → WhatsApp. We send their patients and staff short 'new secure message' alerts using approved Utility
   templates, and receive STOP/START and verification replies."* Upload a **screencast** showing the Connect WhatsApp
   flow, a verification and an alert arriving. Use the test number and the manual connect if the popup is not live yet.
4. Complete **Access verification / Tech Provider onboarding** when the dashboard offers it. This needs the business
   verification from A1.
5. Add product **Facebook Login for Business** → **Configurations → Create configuration**:
   - Login variation: **WhatsApp Embedded Signup**
   - Assets: **WhatsApp accounts**
   - Permissions: `whatsapp_business_management`, `whatsapp_business_messaging`
   - Copy the **Configuration ID** into `AC_META_ES_CONFIG_ID` (A3).
6. Facebook Login for Business → **Settings**: Client OAuth login **On**, Web OAuth login **On**, *Login with the
   JavaScript SDK* **On**, **Allowed domains for the JavaScript SDK** `https://app.aureoncare.tech`, and add the same
   host to Valid OAuth redirect URIs.
7. Switch the app to **Live** mode (top of the dashboard).
8. Test it in the AureonCare app:
   1. Go to the AureonCare app, <https://app.aureoncare.tech>, and sign in as an **admin** of a **non-US** test
      practice (WhatsApp is hidden for US practices).
   2. Open **Settings** (left menu) → **WhatsApp**.
   3. In the box *Choose a 6-digit two-step verification PIN*, enter a **6-digit PIN** for the number and keep it somewhere safe; Meta asks for it if the
      number is ever moved.
   4. Click **Connect WhatsApp**. Meta's popup opens.
   5. In the popup, sign in with the Facebook account that manages the practice's business, then:
      - choose or create the **business portfolio**;
      - create the **WhatsApp Business Account**;
      - set the **display name** (the practice's name) and the category *Medical and health*;
      - add the **phone number** (not active in the WhatsApp app) and enter the code Meta sends by SMS or call;
      - click **Finish**.
   6. Back in AureonCare a *WhatsApp is connected* message appears and the page shows **Connected: <number>**. The
      practice name appears beside it once Meta approves the display name (usually a few hours).
   7. Approve the alert template (B4), then save its name and language in **Settings → WhatsApp → Alert template**.
   8. Check alerts end to end: **My notifications → Set up WhatsApp alerts → Open WhatsApp**, send the pre-filled
      `VERIFY` message from your phone, then send yourself a secure message from another user. The WhatsApp alert
      should arrive.

   **Not seeing it?**
   - *No WhatsApp item under Settings at all:* you are not signed in as a practice admin, or the practice's country
     is the United States (WhatsApp is hidden for US practices because Meta signs no BAA). Use a non-US test practice.
   - *The WhatsApp page shows only the manual form (phone number ID, WABA ID, token), no Connect WhatsApp button:* the
     button needs **all three** of `AC_META_APP_ID`, `AC_META_APP_SECRET` and `AC_META_ES_CONFIG_ID` in the backend's
     Vercel environment, for the environment you are testing (Production or Preview), followed by a **redeploy**.
     The Configuration ID comes from step 5 above; it is not the App ID.
   - *The button shows but the popup fails or closes at once:* the app is not in **Live** mode (step 7), or
     `app.aureoncare.tech` is missing from the JavaScript SDK allowed domains (step 6).

### A7. Messaging limits and quality
- New numbers start with a limit on business-initiated conversations per 24 hours. Meta raises it automatically when the
  business is verified and message quality stays high.
- Watch WhatsApp Manager → **Insights / Phone numbers → Quality rating**. Notify-only alerts with clear opt-in keep it
  high.

---

## B. Each practice

### B1. Connect with the Connect WhatsApp button (after A6)
1. Before you start:
   - A **phone number** the practice owns that is **not active in the WhatsApp or WhatsApp Business app**. Delete that
     WhatsApp account first, or use a new number or landline.
   - The number must be able to receive an SMS or voice call for the one-time code.
   - The practice's Facebook account has admin rights on its Meta business portfolio. If it has none, the popup creates
     one.
2. Settings → **WhatsApp** → enter a **6-digit two-step PIN** (keep it safe) → **Connect WhatsApp**.
3. In the popup:
   - Choose or create the business portfolio.
   - Create the WhatsApp Business Account.
   - Set the **display name** (it must match the practice's name or brand).
   - Choose the category *Medical and health*.
   - Add the number and enter the code.
4. Back in AureonCare the number shows as **Connected**. The display name is reviewed by Meta, usually within hours.
   Until then, messages show the number only.

### B2. Connect with the practice's own Meta app (before A6, or if they prefer)
1. Steps A1–A2 in the **practice's** own portfolio. Verification is recommended; it lifts the messaging limits.
2. WhatsApp → **API Setup → Add phone number**: display name, category, the number, SMS/voice code, two-step PIN.
3. Business settings → **Users → System users → Add**. Name it `AureonCare`, role **Admin**.
4. **Assign assets**: the app (full control) and the WhatsApp account (full control).
5. **Generate new token**: choose the app, expiry **Never**, permissions `whatsapp_business_messaging` and
   `whatsapp_business_management`. Copy it once; Meta will not show it again.
6. Copy the **App secret** of the practice's app (App settings → Basic → App secret → Show).
7. In AureonCare → Settings → **WhatsApp**: paste the **Phone number ID**, the **WhatsApp Business Account ID**, the
   token and the **app secret** → **Connect**. AureonCare checks the details with Meta and stores the token and secret
   encrypted.
8. AureonCare then shows a **Callback URL** (`https://app.aureoncare.tech/api/whatsapp-webhook`) and a **Verify token**
   unique to the practice. In the practice's app → **WhatsApp → Configuration → Webhook → Edit**, enter both →
   **Verify and save** → **Webhook fields → messages → Subscribe**. Without this, phone verification, STOP and replies
   never reach AureonCare, so nobody can switch alerts on.
9. A delivery signed with a practice's own app secret is accepted only for that practice's number.

### B3. Payment method (per practice)
WhatsApp Manager → **Payment settings / Billing** → add a card or set up invoicing. Each practice pays Meta directly for
its own number.

- Utility templates sent **inside** an open 24-hour customer-service window are free.
- Free-form replies in the window are free.
- Utility templates sent outside the window are charged per delivered message, at the rate for the **recipient's
  country**.

Check Meta's current rate card for your countries.

### B4. Messages are set up automatically
Nothing to do. When a practice connects (Connect WhatsApp, or its own token), AureonCare creates two **Utility**
templates in the practice's own WhatsApp account, in English (`en`):

| Template | Used for |
|---|---|
| `aureoncare_message_alert` | "Hello, you have a new secure message from {{1}}. Please sign in to AureonCare at {{2}} to read it." Sent when the person has not written in the last 24 hours. |
| `aureoncare_connection_check` | The **Send a test message** button. |

It also adds **every AureonCare message** (appointment booked / changed / cancelled / status, reminder, the two
button versions, video-appointment link, new prescription, new lab order, account notice) under the same names as in
AureonCare's own account (`aureoncare_appointment_reminder`, …). Under **Messages sent from your number** the practice
switches each one on or off (all on until it chooses):

- **On and Ready**: the message goes out from the practice's own number.
- **Off, or still being checked**: it goes out from AureonCare's number, as before, so nothing is lost.
- Switching one off leaves the template in the account unused (WhatsApp blocks a deleted name for weeks, so it is
  never deleted).

This applies to every practice, existing and new. New ones get the messages when they connect, and the daily job
(`/api/internal/cron/reminders`) adds whatever is missing for practices that are already connected, so the existing
ones are covered without anyone clicking. **Set up again** does the same thing immediately.

Templates belong to one WhatsApp account, which is why AureonCare's own templates (such as `welcome2aureoncare`) cannot
be sent from a practice's number, and why these are created per practice.

**Settings → WhatsApp → WhatsApp messages** shows where WhatsApp's check stands for each: *Ready*, *Being checked by
WhatsApp* (minutes, up to 24 hours) or *Not accepted*. While an item reads *Not set up* or *Not accepted*, a **Set up
again** button re-creates it. A practice connected before this existed sees *Not set up* once: one click on **Set up
again** fixes that.

Until the alert template is *Ready*, alerts reach only people who wrote to the number in the last 24 hours; the rest show
as "not delivered" in the counts.

**"The category UTILITY doesn't match the one that's already associated with this template, MARKETING."** The
practice's account already holds that name as a Marketing template (from an earlier setup, or because WhatsApp
re-classed it). AureonCare deals with it by itself on the next **Set up again**, page load or daily job:

- *Not accepted* or paused: its category is changed to Utility in place, and WhatsApp checks it again.
- *Ready* as Marketing: WhatsApp never changes the category of an approved template, so the alert moves to a Utility
  replacement, `aureoncare_secure_message_notice` ("You have a new secure message from {{1}} in your patient account.
  Sign in at {{2}} to read it. This is an automated account notification."), once that is *Ready*. Until then the
  page shows it as being checked. The old Marketing one stays in the account unused; the practice can delete it in
  WhatsApp Manager.
- Any other catalogue message approved as Marketing keeps working; WhatsApp bills it as marketing.

*Advanced:* a practice that made its own Utility template can enter its name and language under **Advanced: use my own
alert template** (`{{1}}` practice name, `{{2}}` sign-in link). Saving an empty name goes back to AureonCare's.

### B5. Tell people how to switch on alerts
Staff use **My notifications → WhatsApp alerts**; patients use the **portal profile → WhatsApp alerts**. In both:

1. Click **Set up WhatsApp alerts**.
2. Tap **Open WhatsApp**, which pre-fills `VERIFY 123456`.
3. Send it from the phone that should get alerts.

That message proves the phone belongs to the person and is their opt-in. STOP and START work at any time.

### B6. Appointment buttons: Confirm, Reschedule, Cancel (optional, off by default)
Patients can answer a reminder from WhatsApp itself. Reminders get **Confirm**, **Reschedule** and **Cancel** buttons;
booking messages get **Reschedule** and **Cancel**. This works only through AureonCare's own number (Meta Cloud API,
`AC_WA_PROVIDER=whatsapp_business`), not Twilio.

**Once, on the platform**
1. Register the two button templates, `aureoncare_appointment_reminder_buttons` and
   `aureoncare_appointment_scheduled_buttons`. Run the same **WhatsApp templates** workflow (or
   `npm run whatsapp:templates -- --register`) as before. It skips templates that already exist, so it only adds these two.
   Meta usually approves within a day.
2. Once both show **Approved**, make sure `AC_WA_TEMPLATES` includes them. `all` already does; a list needs
   `appointment_reminder_buttons,appointment_scheduled_buttons` added. Then redeploy.
3. The platform number's webhook must be this server's `/api/whatsapp-webhook`, subscribed to **messages** (A4). Taps
   arrive there.

Until step 2, nothing changes: reminders go out without buttons. If Meta later rejects a button template, the plain
reminder is sent instead, so no reminder is lost.

**Each practice**
An admin switches on **Settings → WhatsApp → Let patients confirm or cancel from WhatsApp**. The switch shows a warning
while the templates are still waiting for approval.

**What each button does**
| Button | Result |
|---|---|
| Confirm | The appointment becomes *confirmed*; the patient gets "Thank you, your appointment … is confirmed". |
| Reschedule | The patient gets a link to the portal's reschedule dialog (sign-in first). They pick the new time there, so no free slots are sent over WhatsApp. |
| Cancel | Checked against the practice's online-cancellation rules (allowed at all, notice period). If allowed, the patient is asked "Cancel your appointment on …?" with **Yes, cancel** / **Keep it**. Yes cancels exactly as the portal does: late-cancellation fee, freed slot, waitlist, staff notification. |

Staff see **"· via WhatsApp"** next to the status in the calendar, the dashboard and the mobile app. Every action is in the
audit log (module *WhatsApp*).

**Safety**
- A button carries only a random token. It holds no name, date or appointment ID.
- Only the number the message was sent to can use its buttons. A forwarded message's buttons do nothing.
- Buttons stop working a day after the appointment, or if the practice switches the feature off (the patient then gets
  a portal link instead).
- US practices never see this, because WhatsApp is off for them.

---

## C. Legal and compliance

**AureonCare (as Tech Provider / processor)**
1. Accept the **WhatsApp Business Solution Terms**, the **Meta Business Tools / Tech Provider terms** and the **Data
   Processing Terms** in the app dashboard and business settings. For the EU, Meta Platforms Ireland is the processor
   for Cloud API, and the Data Transfer Addendum (SCCs) applies to transfers.
2. Add **Meta (WhatsApp Cloud API)** to AureonCare's **sub-processor list** and update the DPA with practices.
   - AureonCare stores, per practice: the access token (encrypted), the practice's number ids, and for each opted-in
     person a phone number, opt-in/opt-out times and delivery statuses.
   - It stores no message content.
3. Update AureonCare's privacy notice and the DPIA record:
   - Data: phone number and alert metadata.
   - Purpose: alerts.
   - Lawful basis: the person's consent, given by sending VERIFY.
   - Recipients: Meta.
   - Retention: until the person removes the number or the practice disconnects.

**Each practice (controller)**

Notify-only alerts carry no message content. The only sensitive fact is that the phone receives messages from this
practice. What a practice needs depends on who gets the alerts:

| Alerts to | What is needed |
| --- | --- |
| **Staff** (colleague to colleague) | Nothing beyond accepting Meta's terms. The alert names only the practice, never a patient. |
| **Patients, EU/UK** | No legal review required. Accept Meta's terms, update the privacy notice, keep a short DPIA (below). |
| **Patients, US** | The practice's own informed decision, ideally with advice (below). |

1. Accept the WhatsApp Business Terms and the **WhatsApp Business Messaging Policy** during sign-up. Healthcare
   businesses may message their own patients. Selling prescription medicines over WhatsApp is not allowed.
2. **Patient privacy notice:** add WhatsApp alerts, name Meta as a recipient and mention the international transfer.
3. **DPIA** (GDPR Art. 35). Write a short record. For a general practice it can be brief. It matters more for
   mental-health, sexual-health or addiction clinics, where being a patient at all is sensitive. Note the risk (the
   alert reveals the relationship to the practice) and the mitigations, which are already built in:
   - the patient opts in themselves, after reading and accepting a notice that names Meta, warns that the practice's
     name is visible on the phone, says that replies are not read and gives the emergency instruction;
   - the accepted notice version and time are recorded;
   - alerts carry no content;
   - STOP at any time;
   - the practice can pause alerts.
   A specialist clinic may choose to keep patient alerts **Paused** and use them for staff only.
4. **US practices:**
   - Meta does not sign a HIPAA BAA, and the fact that someone is a patient of a provider is PHI.
   - Two things lower the risk. A patient may choose a less secure channel once told the risk; that is the patient's
     right to communications by alternative means, the same reasoning practices use for unencrypted email. The patient
     notice and its recorded acceptance serve that purpose, and the alerts contain no clinical content.
   - Many practices accept this. Because there is no BAA, though, the practice should decide knowingly, ideally with
     advice. Staff alerts are unaffected.
5. Keep the **emergency disclaimer**. AureonCare already auto-replies that WhatsApp messages are not read and that
   emergencies need the local emergency number.

This is guidance, not legal advice.

---

## Reference

- Code: `backend/services/practiceWhatsApp.js`, `backend/routes/whatsapp.js`, `backend/routes/whatsappWebhook.js`,
  migration `115_practice_whatsapp.sql`.
- Tests: `npm run test:whatsapp`.
- Endpoints:
  - Webhook: `GET/POST /api/whatsapp-webhook`.
  - Admin: `/api/whatsapp/connection`.
  - People: `/api/whatsapp/me`.
- Not yet built (phase 3, two-way relay): replying on WhatsApp into the secure thread. The mode option is shown as
  "coming later".
