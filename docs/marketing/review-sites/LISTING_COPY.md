# Listing copy: G2, Capterra, Software Advice, GetApp

Capterra, Software Advice and GetApp are all run by Gartner Digital Markets and fed by **one** vendor
profile (the Capterra vendor portal). So there are two listings to fill in: **G2** and **Capterra/GDM**.

Every claim below was checked against the code or the live plan catalogue on 7 December 2026. Character
counts are measured (spaces included).

**Rules for both sites**
- Show the real product, never mock-ups. The screenshots in `assets/screenshots/` are captured from the
  running app with **synthetic demo practices** (invented clinicians and patients).
- No certifications (no "GDPR certified", "ISO 27001"). Say "HIPAA compliant" only after the hosting
  BAAs are signed (`docs/compliance/HIPAA_ASSESSMENT.md`, section 3); until then say "built with HIPAA
  Security Rule safeguards" and describe the controls (see "Security" below).
- No ratings, customer counts, ROI figures or testimonials until real ones exist.
- Capterra/GDM: plain text only. No line breaks, emoji, bullets, symbols or HTML in descriptions, and no
  superlatives ("best", "#1", "leading").

---

## 1. Shared facts (both sites)

| Field | Value |
|---|---|
| Product name | AureonCare |
| Vendor / company | RAJ Technologies |
| Website | https://aureoncare.tech |
| Sign-up / trial URL | https://app.aureoncare.tech |
| Demo videos | https://www.youtube.com/@aureoncare (G2 and Capterra both take YouTube links in the media section) |
| Deployment | Cloud, SaaS, web-based. On-premises or customer cloud by quote. |
| Devices | Web browser (Windows, Mac, Linux, Chromebook); native companion app for iOS and Android (patients and clinicians) in development, not yet in the app stores |
| Languages (interface) | English, German, French, Spanish, Arabic |
| Specialty content languages | Specialty packs (services, appointment types, forms) in English, German, French, Spanish, Arabic |
| Currency of list prices | EUR (practices bill their own patients in their own currency) |
| Typical customer | Independent and self-pay practices, 1 to 20 clinicians |
| Markets | Europe first (EU, UK); international self-pay practices |
| Support | Email, in-app help centre and user manual, knowledge base |
| Training | Documentation, in-app guided setup (Practice Setup with specialty packs), sample data in every trial |
| Free trial | Yes: 30 days on Essentials, 14 days on Pro and Enterprise. No card needed to start. |
| Free version | Yes: the free Listing plan (public practice page and online booking requests) |
| Data processing agreement | Self-serve DPA accepted in the app; public subprocessor list |

> "No card needed to start" is what the trial signup does today (`backend/test/signup/trial.test.js`).
> Re-check it if you later require a card for trials.

### Pricing (enter as editions)

| Edition | Price | Included | Add-ons |
|---|---|---|---|
| Listing | Free | Public practice page, online booking requests, 1 GB | — |
| Essentials | €49 per practice per month | 1 clinician, 1 location, 10 GB storage | — |
| Pro | €79 per practice per month | 3 clinicians (up to 10), 1 location (up to 3), 50 GB | €25 per extra clinician, €29 per extra location |
| Enterprise | €119 per practice per month | 5 clinicians (no cap), 3 locations (no cap), 200 GB, multi-location | €29 per extra clinician, €19 per extra location |
| On-premises / customer cloud | Quote | Self-hosted deployment | — |

Pricing model for the forms: **Subscription, per month, flat rate per practice with per-clinician add-ons**.
Starting price: **€49 per month**.

---

## 2. Names, taglines and short descriptions

**Tagline (≤ 60 characters)**
> Practice software for self-pay and specialty clinics (52)

**Alternative taglines**
> Run a self-pay practice from booking to payment (47)
> Specialty charts, memberships and online payments (49)

**One-liner / Capterra short description (≤ 160 characters)**
> AureonCare is practice management and EHR software for self-pay and specialty practices, with booking, charting, memberships and online payment in one place. (157)

**Elevator pitch (≤ 250 characters)**
> AureonCare is practice software for independent and self-pay practices. Clinics book patients online, chart with specialty tools for dentistry, dermatology, mental health and nutrition, sell memberships and take card payments, all in one system. (245)

---

## 3. G2 — product description

G2 suggests a description that says what the product does, for whom, and what sets it apart. Use the
**short version** in the profile's main description and the long one in "Product details" if offered.

**Short (≈ 140 words)**

AureonCare is practice management and electronic health record software for independent, self-pay and
specialty practices. Patients find the practice, book online, fill in intake forms in the portal and pay
by card. Clinicians chart with tools built for their specialty: a dental chart with CDT codes and
treatment plans, body charts with dated photos for dermatology and musculoskeletal care, scored outcome
measures such as PHQ-9 and GAD-7 for mental health, and meal plans with a food database for dietitians.
The front desk runs the calendar, recalls, waitlists, group sessions and memberships, and invoices go out
with online payment links. Choosing a specialty during setup loads a starter set of services, appointment
types and forms in English, German, French, Spanish or Arabic. Plans start at €49 a month per practice,
with a free trial and a free listing plan.

**Long (≈ 330 words)**

AureonCare is practice management and electronic health record (EHR) software for independent practices
whose patients pay for their own care: dentists, dermatologists, psychiatrists, therapists and
counsellors, dietitians and nutritionists, chiropractors, osteopaths and practitioners of complementary
medicine.

Booking and the front desk. A calendar by day and week, online booking from the practice's public page,
recurring appointment series, waitlists, group sessions with capacity, and recall lists that rank who to
contact first and log every call, email or message. Deposits and no-show fees are optional per service.

Charting by specialty. Choosing a specialty during setup switches on the matching tools and loads a
starter set of services, appointment types and forms, which the practice reviews, edits and prices.
Dentists get a dental chart with FDI and Universal numbering, CDT codes, periodontal charting and
treatment plans that turn into invoices. Dermatology and musculoskeletal practices get body charts with
dated photos on each finding and side-by-side comparison. Mental health practices get scored outcome
measures, private psychotherapy notes and medication monitoring alerts. Dietitians get meal plans with
nutrient targets and allergy checks, a food database and a patient food diary.

Getting paid. Invoices, quotes, superbills and statements, card payments through the practice's own
Stripe account, recurring memberships with included sessions and member discounts, packages and gift
vouchers.

Patients. A portal for booking, intake and consent forms, messages, documents, invoices and payment.
Reminders by email, SMS or WhatsApp.

Clinical tools. E-prescribing with checks, printed or emailed prescriptions, imaging upload with a viewer,
lab orders, vitals and trends, telehealth through Zoom, Google Meet, Microsoft Teams or Webex.

Optional AI assistance, which the practice switches on per feature and reviews before use: drafting notes,
predicting no-shows and suggesting which recalls to contact first.

The interface and specialty content are available in English, German, French, Spanish and Arabic. Plans
start at €49 a month per practice with a free trial, and a free plan lists the practice and takes booking
requests.

**G2 "What problems does it solve?" / buyer-focused bullets (if a field asks for them)**
- Replaces separate booking, charting, invoicing and payment tools with one system.
- Gives specialty practices the charts they need without a hospital-grade EHR.
- Turns one-off visits into recurring revenue with memberships, packages and recalls.
- Lets patients book, complete forms and pay online, so the front desk does less re-typing.

---

## 4. Capterra / Software Advice / GetApp — descriptions

Plain text, no line breaks. Paste exactly.

**Short description (≤ 160 characters)**

AureonCare is practice management and EHR software for self-pay and specialty practices, with booking, charting, memberships and online payment in one place.

**Long description (837 characters, under the 1,000 often enforced)**

AureonCare is practice management and electronic health record software for independent and self-pay practices such as dentists, dermatologists, psychiatrists, therapists, dietitians, chiropractors and osteopaths. Patients book online from the practice's own page, complete intake forms in a patient portal and pay invoices by card. Clinicians chart with specialty tools: a dental chart with CDT codes and treatment plans, body charts with dated photos, scored outcome measures such as PHQ-9 and GAD-7, and meal plans with a food database. The front desk manages the calendar, recalls, waitlists, group sessions and recurring memberships. Choosing a specialty during setup loads starter services, appointment types and forms in English, German, French, Spanish or Arabic. Plans start at 49 euros per practice per month with a free trial.

---

## 5. Categories to request

Request the exact names offered in each portal; these are the targets in priority order. Fewer, better-fit
categories rank better than many loose ones.

**G2**
1. Medical Practice Management
2. Electronic Health Records (EHR)
3. Mental Health (behavioural health EHR)
4. Dental Practice Management
5. Chiropractic
6. Medical Billing
7. Telemedicine
8. Patient Engagement / Patient Portal

**Capterra / Software Advice / GetApp**
1. Medical Practice Management
2. Electronic Medical Records (EMR / EHR)
3. Mental Health
4. Dental
5. Chiropractic
6. Nutrition Analysis
7. Medical Scheduling
8. Patient Portal
9. Telemedicine
10. Medical Billing

Do **not** request: hospital/inpatient, pharmacy, laboratory information systems, insurance claims
clearing-house (claims exist for US payers but the product is not a clearing-house), physical therapy
(no PT-specific pack yet), veterinary.

---

## 6. Feature checklists

Tick only what is listed here; each item maps to code that exists today.

**Medical practice management / EMR**
Appointment scheduling · Online booking · Patient portal · Patient records (charting) · Intake forms ·
E-signature (consent and forms) · Templates (notes and forms) · Reminders (email, SMS, WhatsApp) ·
Billing and invoicing · Payment processing (Stripe) · Insurance claims (US, with AI and rules
scrubbing) · Eligibility checks (US) · E-prescribing · Lab orders · Document management · Imaging upload
and viewer · Telemedicine · Waitlist · Recall management · Reporting and analytics · Multi-location ·
Role-based permissions · Audit trail · Data import · Inventory management · Secure messaging ·
Multi-language

**Mental health**
Progress notes (DAP, BIRP, SOAP) · Separate private psychotherapy notes · Outcome measures (PHQ-9,
GAD-7 and more) · Group sessions · Telehealth · Medication monitoring alerts ·
Client portal · Superbills

**Dental**
Dental charting (FDI and Universal) · CDT codes · Periodontal charting · Treatment planning · Imaging by
tooth · Recall management · Patient portal · Online payments

**Chiropractic**
Body / spine charting · Care plans as appointment series · Pain and function scores (PSFS) · Imaging
with measurement · Memberships for maintenance care · Online booking

**Nutrition analysis**
Meal planning · Food database (962 foods plus USDA FoodData Central lookup) · Nutrient targets · Allergy
checks · Patient food diary with photos · Weight and body-measure trends · Group programmes

**Do not tick** (not built): barcode food scanning, dermatoscope import, controlled-substance
e-prescribing (EPCS, deliberately not offered), national European e-prescription networks, card
terminal / point-of-sale hardware, payroll, 837D dental claims.

---

## 7. Security and privacy (for "Security" fields and buyer questions)

Describe controls, not certifications:
- Each practice's data lives in its own database schema; every request is scoped to the signed-in
  practice.
- Integration credentials and OAuth tokens are encrypted at rest (AES-256-GCM).
- Passwords are checked against known breaches; accounts lock after repeated failed sign-ins.
- Role-based permissions per module, with an audit trail of changes to forms and records.
- Private psychotherapy notes are separated from the medical record.
- Self-serve data processing agreement and a public subprocessor list.
- HIPAA Security Rule safeguards: unique logins, automatic sign-out after inactivity, two-factor
  authentication, an append-only audit trail of every chart read and change kept six years, encryption in
  transit and at rest (https://app.aureoncare.tech/hipaa.html).
- 42 CFR Part 2 support for substance use disorder records: consent-gated disclosure, emergency
  disclosure with a reason, the redisclosure notice on documents, and an accounting of disclosures the
  patient can see.

---

## 8. Integrations to list

Stripe (payments and Connect) · Zoom · Google Meet · Microsoft Teams · Cisco Webex · Google Calendar ·
Microsoft Outlook calendar · Google Drive · Microsoft OneDrive · Google and Microsoft sign-in · WhatsApp
Business Platform · Twilio (SMS) · USDA FoodData Central · Surescripts (US e-prescribing) · Optum (US
eligibility) · Labcorp · AI providers (Anthropic, OpenAI, Azure OpenAI, Google Gemini, Mistral, or
self-hosted).

> List Surescripts, Optum and Labcorp only once those connections are live in production for customers;
> today they are built but depend on contracts and credentials.

---

## 9. Screenshot titles and captions

Both sites show a title or caption per screenshot. Upload in this order (G2 takes up to 6; Capterra
recommends 4–6). All images are 1920 × 1080 PNG.

| # | File | Title | Caption |
|---|---|---|---|
| 1 | `01-calendar.png` | Week calendar | The front desk sees the whole week at a glance and books in a couple of clicks. Demo data. |
| 2 | `02-dental-chart.png` | Dental chart and treatment plan | FDI and Universal numbering, CDT-coded treatment plans and completed work that turns into an invoice. Demo data. |
| 3 | `03-body-chart.png` | Body chart with findings | Mark findings on the body with size, severity and dated photos for comparison. Demo data. |
| 4 | `04-outcome-measures.png` | Outcome measures | PHQ-9 and GAD-7 scored automatically and charted over time with response and remission. Demo data. |
| 5 | `05-meal-plan.png` | Meal plan with nutrient targets | Build weekly meal plans from the food database with targets and allergy checks. Demo data. |
| 6 | `06-memberships.png` | Memberships | Monthly, quarterly or yearly memberships with included sessions and member discounts. Demo data. |
| 7 | `07-group-sessions.png` | Group sessions | Classes and groups with places, attendees and a waitlist. Demo data. |
| 8 | `08-billing.png` | Invoices and payments | Invoices with online card payment through the practice's own Stripe account. Demo data. |

---

## 10. Review-request messages

See `REVIEW_REQUESTS.md`.
