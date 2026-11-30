# Product gaps by audience, with an action plan

Verified against the repository on the `claude/awesome-bohr-mdt10o` branch. Each
gap was checked by searching routes, services, migrations and the specialty
content. A gap means the capability was **not found**, so the brochures do not
promise it.

## Competitive context

Searches were run on 2026-11-30. Sources are mostly review and comparison sites,
so treat the pricing and ratings as indicative only.

| Segment | Established tools | What they lead on | Where AureonCare is ahead | Where AureonCare is behind |
| --- | --- | --- | --- | --- |
| Therapy, counselling, psychiatry | [SimplePractice](https://www.capterra.com/p/130710/SimplePractice/), [TherapyNotes](https://neurolaunch.com/therapy-notes-software/), [Jane](https://www.choosingtherapy.com/?p=107280) | Recurring sessions, insurance billing, psychotherapy-note separation, outcome scoring | One record from booking to ledger; full general ledger; audit of every view; FHIR export | Recurring appointments, psychotherapy notes, controlled-substance prescribing |
| Dental | [Dentrix](https://www.capterra.com/p/2329/Dentrix/alternatives/), [Open Dental](https://www.capterra.com/p/122350/Open-Dental/alternatives/), [Curve Dental](https://www.capterra.ca/compare/98688/122350/curve-dental-hero/vs/open-dental), [Denticon](https://www.softwareadvice.com/dental-charting/) | Odontogram charting, CDT coding, dental claims | Practice-wide ledger, inventory by lot, cross-department record | Odontogram, CDT codes, dental claim format |
| Dietetics, wellness | [Nutrium](https://www.capterra.com/p/173803/Nutrium/alternatives/), [Healthie](https://www.capterra.com/p/167439/Healthie/), [Practice Better](https://www.capterra.com/p/159263/Better/) | Meal plans, food database, client engagement, body measures | Clinical record and accounting in one system; five languages | Meal plans, food database, body-measure trends |
| Multi-discipline (chiropractic, physio) | [Jane](https://www.choosingtherapy.com/?p=107280), [Cliniko](https://www.capterra.com/p/130710/SimplePractice/reviews/2446763/) | Course-of-care templates, outcome measures, body-region charting | Full ledger, inventory and multi-site | Specialty pack, outcome measures, body-region charting |

Not researched: complementary-medicine software and dermatology-specific tools.
Both need a follow-up search before any roadmap commitment.

## Gaps and action plan

Priority: **P1** blocks a whole audience from adopting; **P2** loses deals
against named competitors; **P3** a nice-to-have.

### 1. Controlled-substance prescribing (EPCS) — P1, psychiatry
- Evidence: `backend/services/ncpdp/script.js` says EPCS is not set up and
  blocks controlled prescriptions with "not set up yet".
- Steps:
  - Choose an identity-proofing provider and a two-factor signing method.
  - Add DEA-number and schedule checks to the prescribing flow.
  - Certify with the e-prescribing network before enabling it for any practice.
  - Add audit entries for every signed controlled prescription.
- Until done: brochures say "non-controlled prescriptions" only.

### 2. Recurring appointments and courses of care — P1, therapy, chiropractic, dietetics, psychiatry
- Evidence: `routes/appointments.js` has no recurrence fields. Recurrence exists
  only for accounts payable (`routes/accounts.js`).
- Steps:
  - Add a series model with frequency, end rule and session count, keyed by UUID.
  - Generate occurrences on the calendar and let one occurrence be changed alone.
  - Tie a series to a package so the remaining sessions are visible.
  - Add reminders and conflict checks for each occurrence.

### 3. Dental charting and dental coding — P1, dentists
- Evidence: no odontogram; CDT appears only in a test file, so dental claims
  would use CPT. Dental starter forms exist only in `scripts/manual/apply-specialty-packs.sql`.
- Steps:
  - Confirm that the dentistry specialty pack is applied in production.
  - Build a tooth-level chart (FDI or Universal numbering) linked to procedures.
  - Add the CDT code set and the dental claim format, then test with a clearinghouse.
  - Decide whether to target general dentistry first.

### 4. Psychotherapy notes kept apart from the medical record — P1, psychiatry, therapy
- Evidence: no psychotherapy-notes type or access restriction found.
- Steps:
  - Add a note type that is excluded from the general record and from exports by default.
  - Restrict it to the author plus a named role; log every read.
  - Confirm the approach with a privacy adviser before launch.

### 5. Superbills and self-pay statements — P1, self-paid, therapy, chiropractic
- Evidence: no superbill and no patient statement found.
- Steps:
  - Generate a superbill PDF from the invoice: provider, diagnosis and procedure codes, amounts paid.
  - Add a patient statement with the running balance.
  - Add sliding-scale fees to the service catalogue.

### 6. Outcome measures with scoring and trends — P2, psychiatry, therapy, chiropractic
- Evidence: PHQ-9 and GAD-7 exist as seeded form templates (migration `008`), but no
  scoring logic or trend view was found. Oswestry and similar tools were not found.
- Steps:
  - Add a scored-instrument type that computes totals and severity bands.
  - Chart scores over time on the patient timeline.
  - Add Oswestry (back pain) and NDI (neck) for chiropractic.
  - Add C-SSRS for risk screening only after clinical review.

### 7. Chiropractic and complementary-medicine specialty packs — P2
- Evidence: no chiropractic pack and no naturopathy, homeopathy, osteopathy or TCM pack.
  The 36 packs in `backend/scripts/specialty-content/` do not include them.
- Steps:
  - Write a chiropractic pack: course-of-care services, intake, visit notes, body-region templates.
  - Write a complementary pack: consultation types, consent, remedy stock setup.
  - Check each discipline's regulation by country before stating any scope.

### 8. Body-region and anatomy charting — P2, chiropractic, dermatology
- Evidence: no body-map or anatomy model found.
- Steps:
  - Add a body map with clickable regions that attach findings to the visit.
  - For dermatology, store dated photographs against the body region and show them side by side.
  - Keep photographs in the record's access and audit controls.

### 9. Vitals and body-measure trends — P2, dietetics, dermatology
- Evidence: no vitals or body-measure endpoint in `backend/routes` or `backend/services`.
  The UI and docs mention vitals, so confirm whether anything is live before building.
- Steps:
  - Add weight, height, BMI, blood pressure and similar fields as typed observations.
  - Chart them over time, and export them as FHIR Observations.

### 10. Meal plans and a food database — P3, dietetics
- Evidence: no meal-plan model; food search exists only in unrelated code.
- Steps:
  - Choose a licensed food-composition dataset and check its terms.
  - Build plan templates, then patient-facing plan sharing through the portal.

### 11. Group session capacity — P3, therapy, nutrition classes
- Evidence: capacity exists only for medical camps, not for scheduled group appointments.
- Steps:
  - Add a maximum-attendees field to group services.
  - Block booking past capacity and show seats remaining on the public page.

### 12. Patient memberships and recurring patient billing — P3, self-paid
- Evidence: a `memberships` table is used for portal access. Recurring patient
  billing was not found.
- Steps:
  - Define a membership plan with a billing cycle and a payment method on file.
  - Connect it to Stripe subscriptions and show renewal in the patient portal.

### 13. Brochure imagery — P2 (marketing), all audiences
- Evidence: the repository has no licensed photographs of practitioners or patients.
  The two title-card thumbnails are not product screens. Per-specialty screens do not exist.
- Steps:
  - Commission or license photographs for each audience, with model releases.
  - Capture new screens from the demo environment for specialty-specific views
    (dental set-up, nutrition plan, therapy intake).
  - Replace the placeholders in `photos/` and rebuild.

## Test cases

Run after each change to the brochures or to the product claims in them.

1. **Build succeeds for all eight audiences.** `node build.js` prints eight HTML and eight PDF lines, each six pages.
2. **Single audience build.** `node build.js psychiatry` writes only `out/psychiatry.*`.
3. **Unknown slug fails.** `node build.js nope` exits non-zero and lists the known slugs.
4. **Overflow guard.** Temporarily add a long paragraph to a feature; the build must fail with "Content would be clipped in print" and write no PDF for that audience.
5. **Placeholders visible.** With `photos/` empty, every brochure shows three "Photo to supply" boxes, and none is blank.
6. **Photo replacement.** Add `photos/dental-cover.jpg`, rebuild, and confirm the cover shows the image and the placeholder is gone.
7. **PNG photo.** Save a PNG as `photos/psychiatry-depth.png` and confirm it embeds.
8. **Screens render.** In each HTML file, each product screen loads; no broken image icons.
9. **Fonts embedded.** Open an HTML file offline; headings use Bricolage Grotesque, not a system face.
10. **Claims match the code.** For each feature on a sheet, search for its route or service. Spot-check the Surescripts, Stripe, lot-tracking and PHQ-9 lines.
11. **No excluded claims.** Grep the outputs for "HIPAA", "compliant", "SOC 2", "Gartner", "KLAS" and "CDT"; none should appear.
12. **Gap wording.** Grep the outputs for "controlled", "odontogram", "recurring", "superbill" and "psychotherapy notes"; none should appear as a promised capability.
13. **Phone and print.** Open the HTML at 390px width: no horizontal scroll on the page wrapper.
14. **PDF metadata.** Each PDF is US Letter, six pages, and text is selectable.
