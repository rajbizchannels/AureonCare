# Product gaps by audience, with an action plan

> **Shipped since (December 2026):** PHQ-9/GAD-7 in the psychiatry pack · vitals screen (X4) · automatic member pricing · DAP/BIRP/therapy SOAP notes · TCM and homeopathy forms · deposits and no-show / late-cancellation fees (X3) · gift vouchers · gum charting · recalls · osteopathy pack · more outcome measures · typed, printed and emailed prescriptions · photos on body-chart findings with compare (X6) · imaging upload and viewer · a 962-food database with USDA FoodData Central lookup · patient food diary · medication monitoring alerts · specialty features switched on by the practice's specialties. · specialty packs in German, French, Spanish and Arabic, with add-or-replace when the specialty changes · membership plans managed as offerings · recall priority scoring with contact log and AI outreach drafts · deleted or inactive catalogue entries kept on past records · medication and payer pickers on intake forms · multi-code CDT/ICD/CPT pickers · account and chart identity kept in step. See the tracker at the end.

Found while writing the eight specialty brochures (November 2026). Each gap was checked against the
code, not assumed. The brochures state the gaps that matter to a buyer under "Straight answers", so
nothing here is hidden from customers.

**Deliberately out of scope:** electronic prescribing of controlled substances (EPCS). It is excluded
on ethical grounds and is not on this plan. The psychiatry brochure says so plainly.

## 1. Cross-cutting (affects every audience)

| # | Gap | Evidence in the code | Why it matters | Action | Size |
|---|---|---|---|---|---|
| X1 | **Specialty starter content has not had clinical review.** | `specialtyPack.js` refuses to apply a pack whose `clinical_review_status` is not `approved` unless `acknowledgeUnreviewed` is sent. All 41 packs are unreviewed. | Brochures can only call it "a draft you review". A reviewed set is a selling point and lowers clinical risk. | Recruit one reviewing clinician per specialty (paid or advisory). Review services, codes, forms and terminology. Record `reviewed_by` and mark the pack approved. Start with the eight brochure specialties. | M, mostly outside code |
| X2 | ~~**No SMS channel.**~~ Done (December 2026): SMS reminders through Twilio or Vonage, opt-in, STOP honoured. | Reminders and alerts go by email and WhatsApp only. There is no SMS sender in `services/`. | Many older patients, and some markets, expect SMS. | Add SMS through the existing Twilio provider. Use the same notification preferences, with opt-out by STOP. | S–M |
| X3 | **No deposits or no-show / late-cancellation fees.** | No deposit or fee capture at booking. | Self-pay, dental, aesthetic and therapy practices lose revenue to no-shows. | Add an optional deposit per appointment type, taken by Stripe Checkout at online booking. Add a no-show fee charged by pay link. | M |
| X4 | **No vitals / body-measure screen.** | `routes/vitals.js` records values and returns trends, but no frontend component uses it. | Dietitians, GPs and psychiatrists (weight on antipsychotics) need to see trends. | Add a Vitals panel on the patient chart with entry and trend charts for weight, BMI, waist and blood pressure. | S |
| X5 | **Outcome measures limited to PHQ-9 and GAD-7.** | `services/outcomeMeasures.js` defines two measures. | Mental-health, psychiatry and chiropractic buyers expect more. | Generalise the scorer into a measures registry. Add CORE-10, PCL-5, AUDIT, PHQ-A, Oswestry Disability Index, Neck Disability Index and a 0–10 pain scale. Check each measure's licence before adding it (some are free; others need permission). | M |
| X6 | **Clinical photos are not linked to chart findings.** | Body-chart findings have no image field; photos are separate documents. | Dermatology, wound care and aesthetics compare photos over time. | Attach encrypted photos to a body-chart finding, with a side-by-side "compare visits" view. Exclude them from the portal unless shared. | M |
| X7 | **No recall lists.** | No `recall` concept anywhere. | Dental hygiene recalls, annual skin checks and maintenance care drive repeat revenue. | Add a recall rule per service (e.g. 6 months after a scale and polish), a due list, and reminders through the existing channels. | M |

## 2. By audience

### Self-pay practices
- **X3 deposits / no-show fees** and **X2 SMS** (above).
- **Gift vouchers** are not supported. Add voucher codes that are sold, redeemed and tracked against a balance, built on the coupon tables. *S–M*
- **In-person card terminal** is not supported. Online pay links and the portal only. Add Stripe Terminal on the practice's connected account. *M*
- **Automatic member pricing** is missing. The membership discount is shown when invoicing but not applied automatically. Apply the member discount, and use included sessions, when an invoice is created from an appointment. *S*

### Dermatologists
- **X6 photos on findings**: the main ask.
- **Dermatoscope / teledermatology images** are not integrated. Import from common dermatoscope apps (DICOM or JPEG with metadata) into X6. *M–L*
- **Pathology loop**: no tracking of "biopsy sent → result back → patient told". Add a tracked status on biopsy findings and a due-results list. *S–M*

### Dentists
- **Periodontal charting** is missing: six pocket depths per tooth, bleeding, recession, furcation and mobility. Add a perio grid to the dental chart with a printable perio report. *M*
- **Imaging**: no X-ray or intra-oral sensor integration. Start with DICOM/JPEG upload linked to a tooth, then integrate common sensors. *M–L*
- **X7 recalls** for hygiene.
- **Dental claims**: no 837D or ADA claim form; the claim engine produces 837P. *US market only:* add 837D generation from completed procedures. *M*
- **Lab cases** (crowns, dentures): no tracking. Add lab case orders with due dates, linked to the planned treatment. *S*

### Chiropractors
- **X5 Oswestry / NDI / pain scale** outcome measures.
- **Imaging**: no X-ray viewer; same as dental imaging upload. *M*
- **Care-plan billing**: a 12-visit plan is a priced service, but visits are not drawn down automatically. Link a prepaid package to the series so each visit uses one session. *S–M*

### Dietitians & nutritionists
- **Food database depth**: about 116 common foods. Add country food-composition tables (e.g. UK CoFID, USDA SR Legacy, CIQUAL, BLS) via an import, plus practice-shared branded products. Check each table's licence. *M*
- **X4 vitals screen** for weight and waist trends.
- **Patient food diary**: patients can't log meals in the portal or mobile app. Add a simple diary with photos, reviewed against the plan. *M*

### Psychiatrists
- **EPCS: deliberately excluded.** Not planned.
- **PHQ-9 / GAD-7 forms ship only in the behavioural-health pack.** A psychiatry-only practice gets the scoring but not the questionnaires. Add both forms to the psychiatry pack. *XS — do first*
- **X5 more measures** (e.g. AUDIT; MADRS or YMRS where licensed).
- **Monitoring alerts**: clozapine and lithium monitoring exist as services but are not driven by results. Add monitoring schedules with due-lab reminders. *M*
- ~~**Europe e-prescribing**~~ Built (December 2026): Germany, France, Italy, Spain, Portugal, Sweden and a generic FHIR gateway; each needs national onboarding. NHS EPS (England) added the same month; it needs NHS England onboarding. *L*

### Therapists & counsellors
- **X5 measures** (CORE-10, PCL-5).
- **Structured note templates** (DAP, BIRP, SOAP for therapy) are missing. Ship them as form templates in the behavioural-health pack. *XS–S*
- **42 CFR Part 2** (US substance-use records): built (consent-gated disclosure, emergency access, redisclosure notice, accounting).

### Naturopathy, homeopathy, osteopathy & TCM
- ~~**No homeopathy records**~~ Built (December 2026): Homeopathy specialty, remedy library (127 remedies plus the practice's own) and a Remedies chart tab with potency, dose and response. *S*
- **No TCM forms**: pattern differentiation, tongue and pulse. Add TCM intake and follow-up form templates, plus a tongue/pulse section. *S*
- ~~**No herbal formula dispensing**~~: built: formula builder with safety checks, dispensing from inventory and labels (migration 151). *Done*
- **No osteopathy pack**: osteopathy has no dedicated starter set. Add an osteopathy pack (services, forms, body chart regions) with a reviewing osteopath (X1). *S*
- **Wording**: brochures and packs must avoid medical claims for complementary therapies. Keep the review step in X1.

## 3. Action plan

**Now (next 2–4 weeks)**
1. PHQ-9 and GAD-7 forms into the psychiatry pack. *XS*
2. Vitals panel (X4). *S*
3. Auto-apply member discount and included sessions on invoices. *S*
4. Therapy note templates (DAP/BIRP) and TCM / homeopathy forms. *S*
5. Start clinical review of the eight brochure packs (X1), in parallel.

**Next (1–3 months)**
6. Photos on body-chart findings with compare view (X6).
7. Recall lists (X7).
8. Deposits and no-show fees (X3).
9. SMS channel (X2).
10. Outcome-measure registry with licensed additions (X5).
11. Periodontal charting.
12. Osteopathy pack and herbal formula builder.

**Later (3–6 months)**
13. Imaging upload and viewer (dental, chiropractic).
14. Larger food-composition import.
15. Patient food diary.
16. Stripe Terminal.
17. Gift vouchers.
18. Clozapine and lithium monitoring alerts.
19. US-only: 837D and 42 CFR Part 2 (both built).
20. EU e-prescribing, decided country by country.

**When an item ships:** remove its line from "Straight answers" in `audiences.js` and rebuild the
brochures, so the brochures keep matching the product.

## 4. Tracker — pending and deferred items only (21 December 2026)

Production has every migration up to 152 applied. Everything below is open; finished work is listed at the end.

### To go live (deployment, in order)

| # | Item | Status |
|---|---|---|
| 1 | ~~Paste migrations 148–152~~ | Done |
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
movable AI assistant button; "Clinic Settings" renamed "Practice Settings" on web and mobile.

## 5. Readiness by audience (after steps 1–3)

| Audience | Verdict | Strong today | Main gaps |
|---|---|---|---|
| Dentists | Ready to pilot (self-pay / EU) | Dental chart (FDI + Universal), CDT 2026, treatment plan → invoice, gum charting, X-rays by tooth with viewer, measure and compare, recalls, deposits and no-show fees | No direct sensor link; 837D not yet run through a live clearinghouse |
| Dermatologists | Ready to pilot | Body chart with size and severity, dated photos on each finding with side-by-side and overlay compare, dermatology services, aesthetics billing, recalls | No dermatoscope import; no biopsy-result tracking list |
| Psychiatrists | Ready to pilot | Private psychotherapy notes, nine scored measures with risk flags, medication monitoring with alerts (clozapine, lithium, valproate, carbamazepine, antipsychotics), ePrescribe with checks, printed or emailed prescriptions, vitals | No controlled-drug e-prescribing (deliberate); lab results entered by hand |
| Dietitians / nutritionists | Ready to pilot | Meal plans with targets and allergy checks, 962 foods plus USDA FoodData Central, patient food diary with photos reviewed in the chart, weight and waist trends, groups, programmes and memberships | Barcode lookup covers US (FoodData Central) and Europe (Open Food Facts) |
| Chiropractors | Ready to pilot | Spine body chart, X-rays with viewer and ruler, care plans as one series, pain and PSFS scores, maintenance memberships, recalls | Licensed measures (Oswestry) excluded; no CT/MRI series viewer |
| Osteopaths | Ready to pilot | Starter content, body chart, imaging, pain and PSFS, consent and treatment note | Content not yet reviewed by an osteopath |
| Homeopaths | Ready to pilot | Homeopathy specialty: case-taking and follow-up forms, remedy library with keynotes and potencies, remedies given with the response at follow-up, memberships, online booking and vouchers | Full Kent-based repertory (English) and Kent (German); no Synthesis or Complete; no dispensing from stock |
