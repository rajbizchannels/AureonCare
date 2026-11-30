# Product gaps by audience, with an action plan

> **Shipped since (December 2026):** PHQ-9/GAD-7 in the psychiatry pack · vitals screen (X4) · automatic member pricing · DAP/BIRP/therapy SOAP notes · TCM and homeopathy forms · deposits and no-show / late-cancellation fees (X3) · gift vouchers. See the tracker at the end.

Found while writing the eight specialty brochures (November 2026). Each gap was checked against the
code, not assumed. The brochures state the gaps that matter to a buyer under "Straight answers", so
nothing here is hidden from customers.

**Deliberately out of scope:** electronic prescribing of controlled substances (EPCS). It is excluded
on ethical grounds and is not on this plan. The psychiatry brochure says so plainly.

## 1. Cross-cutting (affects every audience)

| # | Gap | Evidence in the code | Why it matters | Action | Size |
|---|---|---|---|---|---|
| X1 | **Specialty starter content has not had clinical review.** | `specialtyPack.js` refuses to apply a pack whose `clinical_review_status` is not `approved` unless `acknowledgeUnreviewed` is sent. All 41 packs are unreviewed. | Brochures can only call it "a draft you review". A reviewed set is a selling point and lowers clinical risk. | Recruit one reviewing clinician per specialty (paid or advisory). Review services, codes, forms and terminology. Record `reviewed_by` and mark the pack approved. Start with the eight brochure specialties. | M, mostly outside code |
| X2 | **No SMS channel.** | Reminders and alerts go by email and WhatsApp only. There is no SMS sender in `services/`. | Many older patients, and some markets, expect SMS. | Add SMS through the existing Twilio provider. Use the same notification preferences, with opt-out by STOP. | S–M |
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
- **Europe e-prescribing**: the prescribing connector is Surescripts (US). National e-prescription services in Europe are not integrated. Assess per target country; NHS EPS is likely first for the UK. *L*

### Therapists & counsellors
- **X5 measures** (CORE-10, PCL-5).
- **Structured note templates** (DAP, BIRP, SOAP for therapy) are missing. Ship them as form templates in the behavioural-health pack. *XS–S*
- **42 CFR Part 2** (US substance-use records) controls are not built. *US only:* add consent-gated disclosure and redisclosure notices. *M*

### Naturopathy, homeopathy, osteopathy & TCM
- **No homeopathy records**: remedy, potency and repetition. Add a remedy record and history on the chart. *S*
- **No TCM forms**: pattern differentiation, tongue and pulse. Add TCM intake and follow-up form templates, plus a tongue/pulse section. *S*
- **No herbal formula dispensing**: no formula builder or herb stock. Add a formula builder that draws on inventory (herbs as stock items) and prints labels. *M*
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
19. US-only: 837D and 42 CFR Part 2.
20. EU e-prescribing, decided country by country.

**When an item ships:** remove its line from "Straight answers" in `audiences.js` and rebuild the
brochures, so the brochures keep matching the product.

## 4. Tracker (December 2026)

| Item | Status |
|---|---|
| PHQ-9 / GAD-7 in the psychiatry pack | Shipped (pack v2) |
| Vitals screen with trends (X4) | Shipped |
| Automatic member discount and included sessions | Shipped |
| DAP / BIRP / therapy SOAP note templates | Shipped (behavioural health and psychiatry v2) |
| TCM and homeopathy forms | Shipped (complementary medicine v2) |
| Deposits, no-show and late-cancellation fees (X3) | Shipped (migration 116) |
| Gift vouchers | Shipped (migration 116); online purchase by the public is not built yet |
| Clinical review of specialty packs (X1) | Pending — needs reviewing clinicians |
| Photos on body-chart findings (X6) | Pending |
| Recall lists (X7) | Pending |
| SMS channel (X2) | Pending |
| Outcome-measure registry (X5) | Pending |
| Periodontal charting | Pending |
| Osteopathy pack, herbal formula builder | Pending |
| Imaging, food database import, food diary, card terminal | Later |
| Clozapine / lithium monitoring alerts | Later |
| 837D, 42 CFR Part 2 (US only) | Later |
| EU e-prescribing | Later, per country |
| Brochure photos | Blocked: photo hosts not reachable from this session |

### Production (checked read-only, 30 Nov 2026)

| Item | Status |
|---|---|
| Migrations 114, 115, 116 | Applied (recorded; new tables present in every practice) |
| CDT 2026 codes | Loaded (836) |
| Specialty pack SQL | **Re-paste needed:** production has the earlier 41 packs; the v2 psychiatry, behavioural health and complementary medicine packs (44 in total) are missing. Paste `backend/scripts/manual/apply-specialty-packs.sql` from `main` again, then Upgrade in Practice Setup. |
| Stripe Connect (platform) | Configured |
| Practice card payments | **Onboarding unfinished:** the connected account has not submitted its details, so charges and payouts are off. Settings → Card payments → Continue setup, then Refresh. |
| Meta WhatsApp setup | Pending (docs/integrations/WHATSAPP_SETUP.md) |
