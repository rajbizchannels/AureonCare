# Product gaps by audience, with an action plan

> **Status, 21 December 2026:** most of the November list has shipped. Section 1–2 keep every original gap
> so the history is visible: ~~struck through~~ means done. Section 3 lists only what is still open. The
> tracker in section 4 covers deployment, compliance and integration work.

Found while writing the eight specialty brochures (November 2026). Each gap was checked against the
code, not assumed. The brochures state the gaps that matter to a buyer under "Straight answers", so
nothing here is hidden from customers.

**Deliberately out of scope:** electronic prescribing of controlled substances (EPCS). It is excluded
on ethical grounds and is not on this plan. The psychiatry brochure says so plainly.

## 1. Cross-cutting (affects every audience)

| # | Gap | Status |
|---|---|---|
| X1 | **Specialty starter content has not had clinical review.** All packs are unreviewed; `specialtyPack.js` asks the practice to acknowledge that. | **Open.** Recruit one reviewing clinician per specialty, record `reviewed_by`, mark the pack approved. Start with the eight brochure specialties. Mostly outside code. |
| X2 | ~~No SMS channel~~ | Done: SMS reminders through the practice's Twilio or Vonage account, opt-in, STOP honoured. |
| X3 | ~~No deposits or no-show / late-cancellation fees~~ | Done: deposits at online booking, no-show and late-cancellation fees. |
| X4 | ~~No vitals / body-measure screen~~ | Done: Vitals panel with trends. |
| X5 | ~~Outcome measures limited to PHQ-9 and GAD-7~~ | Done for free-to-use measures (PHQ-9, GAD-7, PCL-5, K10, WHO-5, AUDIT, EPDS, pain, PSFS). **Still open:** licensed measures (CORE-10, Oswestry, NDI, MADRS, YMRS) need permission first. |
| X6 | ~~Clinical photos not linked to chart findings~~ | Done: photos on body-chart findings with side-by-side and overlay compare. |
| X7 | ~~No recall lists~~ | Done: recall rules, due list, priority scoring, contact log and AI outreach drafts. |
| X8 | ~~Messages only from AureonCare's WhatsApp number~~ | Done: each practice connects its own WhatsApp number in one click and chooses which messages it sends; appointment Confirm / Reschedule / Cancel buttons. |
| X9 | ~~Chart shows every tab to every practice~~ | Done: Membership, 42 CFR Part 2 and Insurance shown only when the practice uses them; specialty tabs (meal plans, remedies, herbal formulas) by specialty; US-only and Europe-only integrations by country. |
| X10 | ~~Uploads could not be screened~~ | Done: every upload scanned in the app (file-type check, YARA rules, known-malware list), quarantine and release under Settings → Security; patient uploads wait in an approvals queue on web and mobile. |

## 2. By audience

### Self-pay practices
- ~~Deposits / no-show fees~~, ~~SMS~~, ~~gift vouchers~~, ~~automatic member pricing~~: done.
- ~~In-person card terminal~~: done (Stripe card readers and Tap to Pay on the phone). Needs each practice's Stripe onboarding.
- ~~Saved cards, autopay with retries, cash / cheque / transfer recording, plain invoice PDF~~: done.

### Dermatologists
- ~~Photos on findings~~: done.
- **Dermatoscope / teledermatology import** — open. Import from common dermatoscope apps (DICOM or JPEG with metadata). *M–L*
- **Pathology loop** — open. Track "biopsy sent → result back → patient told" with a due-results list. *S–M*

### Dentists
- ~~Periodontal charting~~, ~~recalls~~, ~~imaging upload by tooth with viewer~~: done.
- ~~837D dental claims and ADA claim form~~: built (837D, printing on pre-printed ADA forms, eligibility with dental benefits, claim status). **Open:** first file through a live clearinghouse; ADA print offsets on a real blank form.
- **Direct sensor / PACS link** — open; images are exported and uploaded. *M–L*
- **Lab cases** (crowns, dentures) — open: orders with due dates linked to the treatment plan. *S*

### Chiropractors
- ~~Pain scale and PSFS~~, ~~X-ray viewer with ruler~~, ~~care-plan series drawn down per visit~~: done.
- **Oswestry / NDI** — open (licensed).
- **CT / MRI series viewer** — open; one image at a time. *M*

### Dietitians & nutritionists
- ~~Vitals~~, ~~food diary (portal and mobile app, with photos)~~, ~~barcode scanning (FoodData Central, then Open Food Facts)~~: done.
- ~~Food database depth~~: done (migration 120): 962 foods in 14 categories (ready meals, dairy alternatives, supplements, baby foods and more), values compiled from USDA SR Legacy and UK CoFID, EU-14 allergens; plus a live USDA FoodData Central lookup and Open Food Facts for barcodes.

### Psychiatrists
- **EPCS: deliberately excluded.** Not planned.
- ~~PHQ-9 / GAD-7 in the psychiatry pack~~, ~~monitoring alerts (clozapine, lithium, valproate, carbamazepine, antipsychotics)~~: done.
- ~~European e-prescribing~~: built for Germany, France, Italy, Spain, Portugal, Sweden, a generic FHIR gateway and NHS EPS (England), also from the mobile app. Each country needs national onboarding (section 4).
- **Laboratory results imported automatically** — open; entered by hand. *M*

### Therapists & counsellors
- ~~DAP / BIRP / therapy SOAP notes~~, ~~42 CFR Part 2~~ (consents, single-entry protection, patients signing in the portal and on mobile): done.
- **CORE-10** — open (licensed).
- ~~Shared group note~~: done (migration 153): one DAP, BIRP, SOAP or free-text note per group session — the group part written once, a short part per member, attendance, optional Part 2 protection; signing files one entry in each attending member's chart without naming anyone else. Shown for specialties that run clinical groups (not antenatal or fertility classes).

### Naturopathy, homeopathy, osteopathy & TCM
- ~~TCM and homeopathy forms~~, ~~osteopathy pack~~: done.
- ~~Homeopathy~~: remedy library, Remedies chart tab, rubric search with Kent-based repertories (English and German). Synthesis and Complete need commercial licences — not included.
- ~~Herbal formula builder~~: safety checks, dispensing from stock and labels. The herb library needs a qualified herbalist's review before marketing.
- **Wording**: brochures and packs must avoid medical claims for complementary therapies. Keep the review step in X1.

## 3. Action plan (open items only)

**Now**
1. Clinical review of the eight brochure packs (X1) and the herb library.
2. Live-clearinghouse test of 837P / 837D and the ADA print alignment (dentists, US).
3. Dental lab cases. *S*

**Next (1–3 months)**
4. Biopsy tracking list (dermatologists). *S–M*
5. Laboratory results imported into monitoring (psychiatrists). *M*
6. Licensed outcome measures once permission is obtained (CORE-10, Oswestry, NDI, MADRS, YMRS).

**Later (3–6 months)**
7. Dermatoscope import. *M–L*
8. Sensor / PACS links and a CT / MRI series viewer. *M–L*
9. European e-prescribing go-live, country by country (onboarding in section 4).

**When an item ships:** remove its line from "Straight answers" in `audiences.js` and rebuild the
brochures, so the brochures keep matching the product. (Done 21 December 2026 for SMS, card readers,
837D, barcode scanning, the mobile food diary, the remedy library and dispensing.)

## 4. Tracker — pending and deferred items only (21 December 2026)

Production has every migration up to 152 applied; 153 (group notes) is new. Everything below is open; finished work is listed at the end.

### To go live (deployment, in order)

| # | Item | Status |
|---|---|---|
| 1 | ~~Paste migrations 148–152~~ | Done |
| 1a | Paste migration 153 (group notes) | Pending |
| 2 | Deploy the web app and server from `claude/security-audit-impact-vEc4g` | Pending |
| 3 | Finish the practice's Stripe onboarding | Pending: card payments, saved cards, autopay, card readers, deposits and vouchers depend on it |
| 4 | Mobile: `eas init`, `eas update:configure`, push keys (APNs, FCM V1), store records, demo practice and reviewer accounts | Pending (`docs/mobile/PUBLISHING.md`) |
| 4a | Apple Tap to Pay on iPhone entitlement; then add it to `app.json` and rebuild | Pending: request now, Apple reviews it (guide section 10) |
| 5 | Test on real phones: staying signed in after sharing, sign out and in, PDF viewer, calendar, meal photos, waitlist call/email, cancel and delete confirmations, push taps and the 24-hour reminder, 3-D Secure fallback, autopay, a card reader, Tap to Pay (iPhone XS+ and an NFC Android), barcode scanning, an OTA update, the Privacy screen, deleting a Google/Microsoft account | Pending: the web preview cannot run these |
| 6 | Counsel reviews `/dpa.html`, `/subprocessors.html`, `/hipaa.html` and the privacy policy's Part 2 section | Pending |
| 7 | ~~Meta WhatsApp setup~~ | Done: Tech Provider approved, app settings in Vercel, one-click setup per practice |
| 8 | Each existing practice: check Settings → Practice Settings → Practice options | Insurance off if self-pay; Membership or Part 2 on if used |

### HIPAA (before saying "HIPAA compliant"; `docs/compliance/HIPAA_ASSESSMENT.md`)

| Item | Notes |
|---|---|
| Supabase: paid plan + HIPAA add-on, sign the BAA | **Blocking.** The organisation is on the Free plan, which cannot sign a BAA |
| Vercel BAA | Required; available on paid plans |
| Google Workspace BAA | Accept it in the Admin console |
| Twilio BAA | Only if SMS/calls carry PHI |
| Risk analysis, security/privacy officers, policies, training, incident response, backup-restore test | Drafted 16 Dec 2026 in the "AureonCare HIPAA compliance pack" (Claude doc): names, dates and signatures to add; counsel review; restore test still to run |
| Turn on "Require MFA" in both production practices | New practices have it on and locked; existing ones switch it on (staff set up 2FA at sign-in) |
| Then build with `REACT_APP_HIPAA_BAAS_SIGNED=true` | The badge changes to "HIPAA compliant" |

### Integrations

| Item | Notes |
|---|---|
| Availity: confirm against a live account | Benefits mapping and pre-auth are built from the documentation |
| SSI Group: receiver ID and SFTP details | SSI provides them |
| Optum: real pre-auth and claim submission | Stand-ins until Optum's endpoints and a contract |
| Surescripts, Optum, Labcorp | Built; need contracts and credentials |
| 837D: first test file through a live clearinghouse | Built to 005010X224A2, tested locally |
| 837P/837D: first files with real practice NPI/EIN | Check each US practice's NPI, tax ID and ZIP+4 before the first claim |
| ADA printing on pre-printed forms | Field positions are estimates: print the alignment page on a real blank form and set the offsets |
| Claim status (276/277) and dental benefits | Built from Optum and Availity documentation; confirm field names against live accounts |
| ERA auto-fetch: enrol for ERAs with each payer; Optum Reports API on the app; Availity EDI (SFTP) sign-in; SSI's ERA folder | Built and tested against a stub; mailbox paths confirmed at go-live |
| Speech-to-text: sign Deepgram's (or OpenAI's) BAA before recording US patients | Needed before switching visit recording on |
| European e-prescribing: onboarding per country | England (NHS EPS): DTAC, DCB0129/0160 clinical safety, SCAL, CIS2 sign-in, smartcards and an ODS code; Germany: SMC-B, eHBA and a TI gateway contract; France: CNDA-homologated gateway and Pro Santé Connect; Italy: Sistema TS credentials; Spain: community or private platform and a qualified certificate; Portugal: SPMS accreditation; Sweden: E-hälsomyndigheten agreement and SITHS |
| European e-prescribing: first live prescription per country | Built and tested against stubbed services and in sandbox; each national service's exact message profile is confirmed at onboarding |
| National drug databases (PZN, CIP13, AIC, CN, CNPEM, NPL) | Not integrated; European prescriptions go by active ingredient, strength and form (Sweden usually wants the NPL product) |

### Web app

| Item | Notes |
|---|---|
| ~~Autopay retry schedule~~ | Kept fixed at 1, 3 and 7 days by decision; documented in Help → Payment Processing |
| File security: known-malware list (abuse.ch MalwareBazaar) | Built; not reachable from the build sandbox, so confirm the first "Update now" in production and the feed's terms (may need a free Auth-Key) |
| File security: refresh the community YARA rules | Bundled 13 Dec 2026 YARA Forge build; rerun `build-yara-community.mjs` every few months and check new sets' licences |
| File security: confirm the scanner's WASM files load on a real Vercel deploy | Listed in `includeFiles`; check the first upload after deploy |

### Mobile app

| Item | Notes |
|---|---|
| Visit recording in the app | Built; ships with the next store build (microphone permission) |
| ~~Part 2 single-entry marking~~ | Done (December 2026): tap an entry in the chart or patient summary |
| ~~Barcode scanning beyond the US~~ | Done: Open Food Facts is the fallback after FoodData Central |
| ~~European e-prescribing in the app~~ | Done: "Send to {service}" from a prescription, asking for any missing number |

### Product

| Item | Who it matters to | Notes |
|---|---|---|
| Clinical review of the specialty content | Everyone | Packs are drafts until a clinician approves them |
| ~~SMS reminders~~ | Everyone | Done (December 2026): Twilio or Vonage, patient opt-in, STOP honoured |
| Laboratory results into monitoring | Psychiatrists | Entered by hand |
| Imaging: sensor / PACS links, compressed DICOM, CT/MRI series | Dentists, chiropractors, osteopaths | One image at a time |
| Dermatoscope import; biopsy result tracking | Dermatologists | |
| ~~Homeopathic repertory (rubric search)~~ | Homeopaths | Done (December 2026): a curated starter repertory of 247 rubrics, practice-added rubrics, totality and coverage ranking, saved to the chart. Full repertories added the same month: Repertorium Publicum (English, built on Kent, 74,481 rubrics) and Kent in German (68,120), GPL v3. Synthesis and Complete (commercial licences) are not included |
| ~~WhatsApp appointment buttons~~; ~~notices from the practice's own number~~ | Everyone | Done (December 2026, migration 152): Confirm / Reschedule / Cancel buttons, off by default per practice. Each practice connects its own number in one click; all message types are created in its own WhatsApp account and each can be switched on or off |
| WhatsApp: AlphaClinic go-live check | Everyone | Wait for its messages to show Ready, then send the test message and one live reminder from its own number |
| WhatsApp: AureonCare's own account | Everyone | Re-run the templates workflow; delete the old Marketing `aureoncare_general_update` |
| ~~Herbal formula builder with dispensing from stock~~ | TCM, naturopathy | Built (migration 151); herb library needs a qualified herbalist's review before marketing |

### Marketing and listings

| Item | Notes |
|---|---|
| G2 / Capterra ratings | Check once reviews come in |
| Vector master of the logo | Optional; the traced SVG is in use for G2 |

### Done since 1 December 2026

Renamed appointment types, medication pickers on all pack forms, the partially-paid badge, Group Sessions by
specialty, the reminder-email cancel link, the vendor and older test suites, Availity benefits and pre-auth,
SSI upload, the contrast leftovers, darker buttons, patient rescheduling, cash/cheque/transfer payments,
account deletion, Availity and SSI Group, setup tips; mobile light mode, PDF viewer, staff waitlist, device
calendar, food diary, push notifications, quick notes, saved cards, card readers; G2/Capterra review link,
YouTube demo videos, brochures without photo placeholders; mobile sign-out after sharing and the CSRF error,
the 24-hour push reminder, autopay, web saved cards, the plain invoice PDF, 837D dental claims; migrations
132–135, the Stripe `payment_intent.succeeded` event, `FDC_API_KEY`; the packs SQL file; 42 CFR Part 2;
the HIPAA review, 30-minute default sign-out, verified database TLS, the HIPAA badge and page; complete 837P
and 837D (dependants, secondary insurance, prior auth, attachments, real practice details), the ADA claim form
sheet, autopay retries, Part 2 on single entries, patients signing Part 2 consents in the portal; mobile Privacy
screen, Google/Microsoft account deletion in the app, food-diary barcode scanning, over-the-air updates, Tap to
Pay on the phone; the practice BAA signed at sign-up and in Settings; no WhatsApp for US practices; the
database certificate check; the Homeopathy specialty with its remedy library and Remedies chart tab; European
e-prescribing (Germany, France, Italy, Spain, Portugal, Sweden, generic FHIR gateway); NHS EPS, Open Food Facts,
SMS reminders, the full Kent-based repertories; nightly insurance checks with dental benefits, payer claim status
with a follow-up list, ADA printing on pre-printed forms, and visit recording with speech-to-text for the AI scribe; 2FA required for new practices with set-up at sign-in;
visit recording in the mobile app; help on autopay retries and 2FA; the competitive analysis brought up to date;
2FA after Google/Microsoft sign-in; ERAs fetched nightly from the clearinghouse and posted (and uploaded ERAs now actually saved); sample data repaired
in older practices; providers from other practices no longer shown; report columns sortable, reorderable and hideable,
with IDs only in the record popup; report exports follow the on-screen layout; file security (in-app scanning of every
upload, quarantine, release, block, activity log and policy under Settings → Security); blocking deletes cloud
copies; licence-checked community YARA rules; herbal formula builder with dispensing and labels; the uploads approval
queue on web and mobile with in-app preview, Forward to staff and Save for patients' own documents; WhatsApp one-click
setup per practice with its own message types; US-only and Europe-only integrations shown by practice country;
lab requests printed when no laboratory is connected; Membership, Part 2 and Insurance shown only when the practice
uses them; email, SMS and WhatsApp numbers in My Preferences (with an offer to reuse one number for both); the
movable AI assistant button; "Clinic Settings" renamed "Practice Settings" on web and mobile; shared group notes.

## 5. Readiness by audience (21 December 2026)

| Audience | Verdict | Strong today | Main gaps |
|---|---|---|---|
| Dentists | Ready to pilot (self-pay / EU) | Dental chart (FDI + Universal), CDT 2026, treatment plan → invoice, gum charting, X-rays by tooth with viewer, measure and compare, recalls, deposits and no-show fees | No direct sensor link; 837D and ADA forms built, not yet run through a live clearinghouse; no lab-case tracking |
| Dermatologists | Ready to pilot | Body chart with size and severity, dated photos on each finding with side-by-side and overlay compare, dermatology services, aesthetics billing, recalls | No dermatoscope import; no biopsy-result tracking list |
| Psychiatrists | Ready to pilot | Private psychotherapy notes, nine scored measures with risk flags, medication monitoring with alerts (clozapine, lithium, valproate, carbamazepine, antipsychotics), ePrescribe with checks, printed or emailed prescriptions, vitals | No controlled-drug e-prescribing (deliberate); lab results entered by hand |
| Dietitians / nutritionists | Ready to pilot | Meal plans with targets and allergy checks, 962 foods (USDA SR Legacy and UK CoFID values) plus FoodData Central and Open Food Facts barcodes, patient food diary with photos reviewed in the chart, weight and waist trends, groups, programmes and memberships | Nutrient values are reference figures for planning; packs not yet reviewed by a dietitian |
| Chiropractors | Ready to pilot | Spine body chart, X-rays with viewer and ruler, care plans as one series, pain and PSFS scores, maintenance memberships, recalls | Licensed measures (Oswestry) excluded; no CT/MRI series viewer |
| Osteopaths | Ready to pilot | Starter content, body chart, imaging, pain and PSFS, consent and treatment note | Content not yet reviewed by an osteopath |
| Homeopaths | Ready to pilot | Homeopathy specialty: case-taking and follow-up forms, remedy library with keynotes and potencies, rubric search on Kent-based repertories, remedies given with the response at follow-up, memberships, online booking and vouchers | No Synthesis or Complete repertory (commercial); content not yet reviewed by a homeopath |
