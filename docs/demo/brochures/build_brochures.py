"""Build the practice-type brochures in this folder.

Each brochure is generated from the AUDIENCES list below so that every
version shares one layout and one set of verified capability statements.
Run:  python3 docs/demo/brochures/build_brochures.py

Every "works" or "not yet" claim here was checked against the MedFlow
source code in November 2026. Update this file, not the generated HTML,
when a capability changes.
"""

from html import escape
from pathlib import Path

OUT_DIR = Path(__file__).resolve().parent
VERIFIED = "November 2026"

# Gaps that apply to every practice before any real patient or client data.
SECURITY_GAPS = [
    "Sign-in enforced on every function. Today it is enforced in 6 of 39 service areas, and identity is taken from the browser without verification.",
    "A log of who viewed or changed each record. There is none today.",
    "Notes that lock once signed. Saved notes can currently be edited or deleted with no earlier version kept.",
    "Uploaded files and photos protected by sign-in. Today anyone with a file's link can open it.",
]

AUDIENCES = [
    {
        "slug": "self-pay-practices",
        "title": "MedFlow for Self-Pay Practices",
        "eyebrow": "For cash-pay and direct-pay practices",
        "headline": "Let patients find a service, book it and come in, without an insurance step.",
        "lede": "MedFlow lets a self-pay practice publish its services, take bookings from patients directly and keep one record per patient. It does not yet take card payments or produce the estimates and receipts self-pay patients expect. This brief sets out both.",
        "fit": ("warn", "Partial fit: booking and records work; payment collection does not"),
        "accent": ("#0f6b5a", "#5cc7ad"),
        "works": [
            ("Service catalogue", "List your services by category with descriptions, and feature up to four on the patient portal."),
            ("Patient self-booking", "Patients book from the portal into open slots, with no phone call and no staff approval step."),
            ("No insurance required", "Insurance details are optional, and diagnoses can be recorded in plain language instead of ICD-10 codes."),
            ("Provider hours and waitlist", "Bookings respect each provider's hours and time off, and a waitlist fills cancelled slots."),
            ("Video visits", "Run consultations over Zoom, Google Meet or Webex from the appointment."),
            ("Reports", "Revenue and appointment reports by date range, exported to PDF or Excel."),
        ],
        "patient": "Maya Chen, 34, books an initial wellness consultation",
        "journey": [
            ("yes", "Maya finds the consultation on the portal", "It is one of the featured services on the practice's portal page."),
            ("yes", "She books a slot herself", "The appointment goes straight onto the provider's calendar."),
            ("no", "She receives a Good Faith Estimate", "US law requires one for self-pay patients. MedFlow cannot produce it yet."),
            ("no", "She gets a reminder the day before", "Email reminders are queued but not sent, and there is no SMS."),
            ("yes", "The visit is recorded in her chart", "Notes, documents and any prescriptions sit in one record."),
            ("no", "She pays by card at checkout", "The payment screen is a simulation. No card is charged."),
            ("no", "She receives a receipt or superbill", "Needed if she claims from her insurer out of network. Not built."),
        ],
        "gaps": [
            "Real card processing through a payment provider. The current payment form is simulated.",
            "Good Faith Estimates for self-pay patients, as the US No Surprises Act requires.",
            "Invoices, receipts and superbills.",
            "Memberships and packages that bill on a schedule and count visits as they are used. Packages can be defined today but nothing charges or tracks them.",
            "Promo codes that apply at booking. Promotions can be created but are never checked.",
            "Price lists on screen. They exist in the database with no screen to manage them.",
            "Appointment reminders that are actually sent.",
        ],
        "build_first": ["Card payments with receipts", "Good Faith Estimates", "Membership billing and visit counting"],
        "measures": ["Share of bookings made by patients themselves", "Time from booking to paid visit", "Missed appointments before and after reminders", "Staff time spent on payments and receipts"],
        "next": "Early-access pilot",
        "extra_note": None,
    },
    {
        "slug": "dermatology",
        "title": "MedFlow for Dermatology",
        "eyebrow": "For dermatology practices",
        "headline": "Medical dermatology in one chart, from booking to biopsy order to claim.",
        "lede": "MedFlow covers the general workflow of a dermatology visit: scheduling, the chart, e-prescribing, lab orders and insurance claims. Dermatology depends on clinical photos, and MedFlow can store them but not yet show or compare them. This brief explains where it fits and what we would build with you.",
        "fit": ("warn", "Partial fit: core visit workflow works; photo documentation does not"),
        "accent": ("#8a3b4a", "#e39aa6"),
        "works": [
            ("One chart", "Problems, allergies, medications, orders, visits and documents for each patient in one place."),
            ("E-prescribing with a safety check", "Prescriptions are checked against recorded allergies and current medications, then routed through Surescripts."),
            ("Lab orders", "Orders carry their diagnosis code and a status through to completion, with Labcorp connected."),
            ("Image upload", "JPEG and PNG photos up to 10 MB can be attached to a patient's record."),
            ("Insurance claims", "EDI 837 claims through the Optum clearinghouse, with denials and prior authorizations tracked."),
            ("Video follow-ups", "Acne and rash follow-ups by Zoom, Google Meet or Webex."),
        ],
        "patient": "James Okafor, 52, with a changing mole on his back",
        "journey": [
            ("yes", "James is booked for a skin check", "Into an open slot by the front desk, or by James through the portal."),
            ("yes", "The dermatologist reviews his chart", "Medications and allergies are on screen before the procedure."),
            ("part", "The lesion is photographed", "The photo is stored on his record, but no screen in MedFlow displays it."),
            ("yes", "A biopsy specimen is ordered", "The order is linked to the diagnosis code and tracked."),
            ("no", "The pathology result appears in his chart", "Results are fetched from the lab but not displayed."),
            ("no", "At follow-up, today's photo sits beside the first", "No photo viewer, side-by-side comparison or body map exists."),
            ("yes", "The visit and procedure are billed", "The claim reuses the diagnosis codes already on his record."),
        ],
        "gaps": [
            "A photo viewer with side-by-side comparison over time.",
            "Body maps for marking and tracking individual lesions.",
            "Pathology and lab results displayed in the chart.",
            "Protection for uploaded photos. Today a file's link opens it without sign-in, which matters most for clinical photos.",
            "Cosmetic service packages with real payment collection.",
        ],
        "build_first": ["Secure photo viewer with comparison over time", "Body map lesion tracking", "Pathology results in the chart"],
        "measures": ["Time to find and compare a lesion's earlier photos", "Biopsy results reviewed without a phone call or fax", "Claims accepted on first submission", "Time from visit end to completed note"],
        "next": "Design-partner pilot",
        "extra_note": None,
    },
    {
        "slug": "dentists",
        "title": "MedFlow for Dentistry",
        "eyebrow": "For dental practices",
        "headline": "Help us build dental charting on a platform that already runs the front desk.",
        "lede": "MedFlow does not yet include dental charting, CDT codes or imaging, so it cannot run a dental practice's clinical work today. What it does offer is scheduling, patient self-booking, a shared medical history and video consultations. We are looking for dental practices to shape the clinical side with us.",
        "fit": ("bad", "Not yet a fit for clinical dentistry: design partners wanted"),
        "accent": ("#2f5f8a", "#8dbbe6"),
        "works": [
            ("Scheduling and waitlist", "Chair time booked against each dentist's and hygienist's hours, with a waitlist for cancellations."),
            ("Patient self-booking", "Patients book check-ups and cleanings from the patient portal."),
            ("Medical history", "Allergies, current medications and medical conditions in one record before treatment or anaesthetic."),
            ("Prescriptions", "Antibiotics and analgesics e-prescribed through Surescripts with an allergy and interaction check."),
            ("Video consultations", "Triage of dental pain or post-operative checks by video."),
        ],
        "patient": "Priya Shah, 41, with a cracked lower molar",
        "journey": [
            ("yes", "Priya books an emergency slot", "From the portal or through the front desk."),
            ("yes", "The dentist checks her medical history", "Allergies and current medications are on screen before anaesthetic."),
            ("no", "The tooth is charted and the X-ray reviewed", "There is no tooth chart and no imaging integration."),
            ("no", "A phased treatment plan is presented with CDT codes", "CDT codes and treatment plans are not built."),
            ("yes", "An antibiotic is prescribed", "Sent through Surescripts after an allergy and interaction check."),
            ("no", "The dental claim is submitted", "MedFlow produces medical claims only, not dental claims."),
        ],
        "gaps": [
            "Tooth charting (odontogram) and periodontal charting.",
            "The CDT procedure code set.",
            "Phased treatment plans with patient acceptance.",
            "Dental imaging and X-ray integration.",
            "Dental claims to dental payers.",
            "Recall scheduling for six-monthly check-ups and hygiene.",
        ],
        "build_first": ["Tooth and periodontal charting", "CDT codes and treatment plans", "Dental claims"],
        "measures": ["Front desk time per booking", "Share of check-ups booked by patients themselves", "Medical history reviewed before every procedure"],
        "next": "Design partnership",
        "extra_note": "Until the clinical dental features exist, a practice would run MedFlow alongside its current dental software, not instead of it.",
    },
    {
        "slug": "chiropractors",
        "title": "MedFlow for Chiropractic",
        "eyebrow": "For chiropractic practices",
        "headline": "High-volume scheduling today; care plans and chiropractic notes built with you.",
        "lede": "Chiropractic practices see many short, repeat visits. MedFlow handles the booking side of that well: provider hours, a waitlist and patient self-booking. It does not yet have care plans, chiropractic note templates or the spinal manipulation codes. This brief is clear about both.",
        "fit": ("warn", "Partial fit: scheduling works; clinical and care-plan features do not"),
        "accent": ("#5a4a8a", "#b3a4e6"),
        "works": [
            ("Scheduling at volume", "Appointment types with set durations, provider hours and time off."),
            ("Waitlist", "Fill a cancelled adjustment slot from the waitlist."),
            ("Patient self-booking", "Patients book follow-up visits from the portal."),
            ("Patient record", "History, conditions, medications and uploaded documents such as imaging reports in one place."),
            ("Insurance claims", "EDI 837 claims through Optum, with payments, denials and prior authorizations tracked."),
            ("Self-pay option", "Insurance details are optional, so cash patients can be seen without them."),
        ],
        "patient": "Tom Reyes, 46, with low back pain, starting a 12-visit care plan",
        "journey": [
            ("yes", "Tom books his first visit online", "From the portal into an open new-patient slot."),
            ("no", "He completes an intake form before arriving", "There are no intake forms or questionnaires."),
            ("no", "A 12-visit care plan is set up", "Care plans and visit counting are not built."),
            ("part", "Each visit is documented", "Notes can be recorded as fixed fields or uploaded. There are no SOAP templates or body diagrams."),
            ("yes", "Missed slots are refilled from the waitlist", "The front desk converts a waitlisted patient into the open slot."),
            ("part", "Visits are billed", "Claims work, but the CMT codes 98940 to 98942 are not in the code library yet."),
        ],
        "gaps": [
            "Care plans with a set number of visits, counted as they are used.",
            "SOAP note templates for chiropractic visits.",
            "Body and spine diagrams for documenting findings.",
            "CMT codes 98940 to 98942, and therapy codes such as 97110 and 97140.",
            "Intake forms and consent signed by patients.",
            "Recurring appointments. A table exists but nothing uses it.",
            "Appointment reminders that are actually sent.",
        ],
        "build_first": ["Care plans with visit counting", "Chiropractic SOAP templates with body diagrams", "CMT and therapy codes"],
        "measures": ["Share of care-plan visits completed", "Time to document a visit", "Slots refilled from the waitlist", "Claims accepted on first submission"],
        "next": "Design-partner pilot",
        "extra_note": None,
    },
    {
        "slug": "dietitians-nutritionists",
        "title": "MedFlow for Dietitians and Nutritionists",
        "eyebrow": "For dietitians and nutritionists",
        "headline": "Video consultations and nutrition therapy billing, with progress tracking to come.",
        "lede": "Dietitians often work by video and bill medical nutrition therapy codes. MedFlow supports both. It does not yet track weight or other measures over time, or hold meal plans and goals, which are central to nutrition care. This brief shows what works and what we would add.",
        "fit": ("warn", "Partial fit: consultations and billing work; progress tracking does not"),
        "accent": ("#4f6b1f", "#a9cf6a"),
        "works": [
            ("Video consultations", "Initial assessments and follow-ups by Zoom, Google Meet or Webex, started from the appointment."),
            ("Patient self-booking", "Clients book follow-ups from the portal."),
            ("MNT billing codes", "CPT 97802 and 97803 are in the code library, and claims go through the Optum clearinghouse."),
            ("Shared record", "Diagnoses such as prediabetes or diabetes, medications and allergies recorded alongside your notes."),
            ("Referral documents", "Referral letters and lab reports uploaded to the client's record."),
            ("Self-pay option", "Insurance is optional for clients paying directly."),
        ],
        "patient": "Ana Lopez, 58, referred with prediabetes",
        "journey": [
            ("yes", "Ana's referral is filed and she is booked", "The referral letter is uploaded to her record and the appointment set."),
            ("yes", "The assessment happens by video", "Started from the appointment, recorded in the same record."),
            ("yes", "The visit is billed as 97802", "Using the prediabetes diagnosis already on her record."),
            ("no", "Her weight and HbA1c are charted over time", "Weight is a single current value with no history or chart."),
            ("no", "A meal plan and goals are shared with her", "Meal plans, goals and food logs are not built."),
            ("part", "Follow-ups are billed", "97803 works. The group code 97804 is not in the code library."),
        ],
        "gaps": [
            "Weight, BMI and other measures recorded over time, with trend charts.",
            "Meal plans and nutrition goals shared with the client.",
            "Food logs that clients can complete.",
            "CPT 97804 for group nutrition therapy, and group sessions.",
            "Nutrition assessment templates.",
            "Appointment reminders that are actually sent.",
        ],
        "build_first": ["Measures over time with trend charts", "Meal plans and goals", "Group sessions and 97804"],
        "measures": ["Share of follow-ups held by video", "Time to document an assessment", "Claims accepted on first submission", "Clients returning for planned follow-ups"],
        "next": "Design-partner pilot",
        "extra_note": None,
    },
    {
        "slug": "psychiatrists",
        "title": "MedFlow for Psychiatry",
        "eyebrow": "For psychiatrists and psychiatric practices",
        "headline": "Telepsychiatry and medication management in one record, with the safeguards still to build.",
        "lede": "MedFlow supports video visits, e-prescribing with an allergy and interaction check, and psychiatric billing codes. Psychiatry also needs controlled-substance e-prescribing, protected psychotherapy notes and standard rating scales, and MedFlow has none of these yet. This brief separates the two.",
        "fit": ("warn", "Partial fit: telepsychiatry works; controlled substances and note privacy do not"),
        "accent": ("#3d4f8a", "#9db0ea"),
        "works": [
            ("Telepsychiatry", "Video visits by Zoom, Google Meet or Webex, started from the appointment."),
            ("E-prescribing with a safety check", "Non-controlled medications checked against allergies and current medications, then routed through Surescripts."),
            ("Psychiatric codes", "90791, 90792, 90832, 90834 and 90837 are in the code library for claims through Optum."),
            ("Medication history", "Current and past medications on one chart."),
            ("Patient self-booking", "Follow-ups booked by patients from the portal."),
            ("Lab orders", "Monitoring labs, such as lithium levels, ordered with the diagnosis code and tracked."),
        ],
        "patient": "Daniel Kim, 29, in medication management for ADHD and anxiety",
        "journey": [
            ("yes", "Daniel attends his follow-up by video", "Started from the appointment in MedFlow."),
            ("no", "He completes a GAD-7 before the visit", "There are no standard rating scales."),
            ("yes", "Sertraline is adjusted and e-prescribed", "Checked against his allergies and current medications first."),
            ("no", "His stimulant is e-prescribed", "Controlled-substance e-prescribing (EPCS) is not built. Medications can be marked with a DEA schedule, but there is no certified signing."),
            ("no", "His next monthly visit is booked as a recurring series", "Recurring appointments are not built."),
            ("yes", "The visit is billed", "The claim goes through Optum using the codes on his record."),
        ],
        "gaps": [
            "Controlled-substance e-prescribing (EPCS) with two-factor signing and identity proofing. Many US states and Medicare Part D require controlled-substance prescriptions to be sent this way.",
            "Psychotherapy notes kept separate from the general record, as HIPAA's special protection for them assumes.",
            "Restrictions for substance use disorder records under 42 CFR Part 2.",
            "Standard rating scales such as PHQ-9 and GAD-7, with scores tracked over time.",
            "Recurring appointment series.",
            "Appointment reminders that are actually sent.",
        ],
        "build_first": ["EPCS for controlled substances", "Protected psychotherapy notes", "PHQ-9 and GAD-7 with score history"],
        "measures": ["Share of visits held by video", "Prescriptions needing a phone call to the pharmacy", "Time from visit end to completed note", "Claims accepted on first submission"],
        "next": "Design-partner pilot",
        "extra_note": "Until EPCS exists, controlled-substance prescriptions would need to go through a separate certified system.",
    },
    {
        "slug": "mental-health",
        "title": "MedFlow for Mental Health Practices",
        "eyebrow": "For therapists, counsellors and psychologists",
        "headline": "Video therapy and billing in one place, with note privacy still to come.",
        "lede": "Therapy practices need weekly sessions, video, billing and, above all, private notes. MedFlow supports video sessions, patient self-booking and the main psychotherapy codes. It does not yet keep therapy notes separate, schedule recurring sessions or track outcome measures. This brief is clear on both.",
        "fit": ("warn", "Partial fit: video sessions and billing work; note privacy does not"),
        "accent": ("#2f6f73", "#86cdd1"),
        "works": [
            ("Video sessions", "Sessions by Zoom, Google Meet or Webex, started from the appointment."),
            ("Patient self-booking", "Clients book an intake or session from the portal."),
            ("Psychotherapy codes", "90791, 90832, 90834 and 90837 are in the code library for claims through Optum."),
            ("Plain-language records", "Concerns can be recorded in plain language instead of ICD-10 codes where you prefer."),
            ("Self-pay option", "Insurance is optional for clients paying directly."),
            ("Waitlist", "Offer a cancelled session to a client on the waitlist."),
        ],
        "patient": "Leah Morgan, 33, starting weekly therapy for anxiety",
        "journey": [
            ("yes", "Leah books an intake from the portal", "Into an open intake slot, billed as 90791."),
            ("no", "She completes intake and consent forms online", "There are no forms or e-signature."),
            ("no", "Weekly sessions are booked as a series", "Recurring appointments are not built."),
            ("yes", "Sessions take place by video", "Started from each appointment."),
            ("no", "Session notes are kept private from the general record", "There are no separate psychotherapy notes."),
            ("no", "Her GAD-7 score is tracked over time", "There are no outcome measures."),
            ("part", "Sessions are paid for", "Insurance claims work. Superbills and sliding-scale fees are not built, and card payments are simulated."),
        ],
        "gaps": [
            "Psychotherapy notes kept separate from the general record, with restricted access.",
            "Recurring weekly session series.",
            "Outcome measures such as PHQ-9 and GAD-7, with scores over time.",
            "Intake and consent forms signed online.",
            "Group sessions.",
            "Superbills, sliding-scale fees and real card payments.",
            "Appointment reminders that are actually sent.",
        ],
        "build_first": ["Protected psychotherapy notes", "Recurring session series", "Outcome measures with score history"],
        "measures": ["Share of sessions held by video", "Sessions lost to no-shows", "Time to complete a session note", "Claims accepted on first submission"],
        "next": "Design-partner pilot",
        "extra_note": None,
    },
    {
        "slug": "complementary-practitioners",
        "title": "MedFlow for Complementary Practitioners",
        "eyebrow": "For naturopaths, homeopaths, osteopaths and practitioners of traditional Chinese medicine",
        "headline": "Bookings, client records and video consultations, without insurance or diagnosis codes.",
        "lede": "MedFlow can run the booking and record-keeping side of a practice that does not bill insurers. It does not yet take payments, provide intake forms or meet European data protection requirements. This brief describes what you could use now and what would need to come first.",
        "fit": ("warn", "Partial fit: bookings and records work; payments, forms and GDPR do not"),
        "accent": ("#7a5a1f", "#dcb56a"),
        "works": [
            ("Your own service list", "Publish services such as an initial consultation, acupuncture session or follow-up, grouped by category, and feature them on the client portal."),
            ("Client self-booking", "Clients book directly from the portal into your open hours."),
            ("No codes or insurers required", "Records can use plain language. ICD-10 codes and insurance details are optional."),
            ("Client records", "Consultation notes, current medications and allergies, and uploaded documents in one record."),
            ("Video consultations", "Follow-ups by Zoom, Google Meet or Webex."),
            ("Languages", "Screens in English, Spanish, French, German and Arabic, though not every message is translated yet."),
        ],
        "patient": "Oliver Grant, 47, booking a course of six acupuncture sessions",
        "journey": [
            ("yes", "Oliver chooses acupuncture from the service list", "It is featured on the practice's portal page."),
            ("yes", "He books his first session himself", "Into an open slot, with no insurance details needed."),
            ("no", "He completes a health questionnaire and consent form", "There are no intake forms or e-signature. A service can link to a consent document only."),
            ("no", "His course of six sessions is tracked", "Packages can be defined, but nothing counts sessions as they are used."),
            ("yes", "Each session is recorded in his notes", "Recorded in his client record, including his current medications."),
            ("no", "He pays by card", "The payment screen is a simulation."),
        ],
        "gaps": [
            "Real card payments and receipts. Prices currently display only in US dollars.",
            "Intake questionnaires and consent forms signed online.",
            "Note templates you can design for your own discipline. Record fields are fixed today.",
            "Course and package tracking that counts sessions as they are used.",
            "GDPR features for UK and EU practices: consent records, a client data export and erasure on request.",
            "Addresses outside the US. The client form currently requires a US state and ZIP code.",
            "Appointment reminders that are actually sent.",
        ],
        "build_first": ["Card payments in your currency", "Intake and consent forms", "GDPR consent, export and erasure"],
        "measures": ["Share of bookings made by clients themselves", "Courses completed as booked", "Time spent on admin per client"],
        "next": "Design-partner pilot",
        "extra_note": "In the United States, osteopathic physicians (DOs) are licensed physicians and are covered by our general medical brochure. This brief is for osteopaths in countries where osteopathy is a separate profession. MedFlow is practice software and makes no claims about the effectiveness of any therapy.",
    },
]

CSS = """
/* Layout: a ruled practice dossier. Label column on the left, content on the right; one column on phones. */
:root {
  --paper: #f6f7f6;
  --sheet: #ffffff;
  --ink: #18231f;
  --muted: #56645f;
  --rule: #d7dedb;
  --accent: %(accent_light)s;
  --accent-soft: color-mix(in srgb, %(accent_light)s 12%%, #ffffff);
  --ok: #1d6b3f; --ok-soft: #e1f0e6;
  --amber: #8a5a00; --amber-soft: #f7ecd6;
  --red: #9b2c2c; --red-soft: #f6e1df;
  --display: "Spectral", Georgia, "Times New Roman", serif;
  --body: "IBM Plex Sans", "Segoe UI", system-ui, sans-serif;
  --mono: "IBM Plex Mono", ui-monospace, Consolas, monospace;
}
@media (prefers-color-scheme: dark) {
  :root:not([data-theme="light"]) {
    --paper: #101614; --sheet: #161f1c; --ink: #e4ebe8; --muted: #a0b0aa; --rule: #2b3934;
    --accent: %(accent_dark)s; --accent-soft: color-mix(in srgb, %(accent_dark)s 16%%, #161f1c);
    --ok: #79c99a; --ok-soft: #183325; --amber: #e2b45c; --amber-soft: #33290f; --red: #ec8a82; --red-soft: #3a1d1b;
    color-scheme: dark;
  }
}
:root[data-theme="dark"] {
  --paper: #101614; --sheet: #161f1c; --ink: #e4ebe8; --muted: #a0b0aa; --rule: #2b3934;
  --accent: %(accent_dark)s; --accent-soft: color-mix(in srgb, %(accent_dark)s 16%%, #161f1c);
  --ok: #79c99a; --ok-soft: #183325; --amber: #e2b45c; --amber-soft: #33290f; --red: #ec8a82; --red-soft: #3a1d1b;
  color-scheme: dark;
}
* { box-sizing: border-box; }
body {
  background: var(--paper); color: var(--ink); font-family: var(--body); font-size: 16px; line-height: 1.6;
  padding-left: max(16px, env(safe-area-inset-left, 0px)); padding-right: max(16px, env(safe-area-inset-right, 0px));
  padding-block: 32px 64px;
}
.doc { max-width: 1000px; margin: 0 auto; background: var(--sheet); border: 1px solid var(--rule); }
h1, h2, h3 { font-family: var(--display); font-weight: 600; text-wrap: balance; margin: 0; line-height: 1.2; }
p { margin: 0; }
.label { font-size: .72rem; font-weight: 600; letter-spacing: .1em; text-transform: uppercase; color: var(--muted); }
.masthead { padding: 44px clamp(20px, 5vw, 56px) 36px; border-bottom: 3px double var(--rule); display: grid; gap: 18px; border-top: 6px solid var(--accent); }
.masthead .top { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 8px 24px; }
.brand { font-family: var(--display); font-size: 1.15rem; font-weight: 600; color: var(--accent); }
.masthead h1 { font-size: clamp(1.9rem, 4.6vw, 2.9rem); max-width: 20ch; }
.lede { font-size: 1.08rem; color: var(--muted); max-width: 64ch; }
.chip { justify-self: start; font-size: .82rem; font-weight: 500; padding: 4px 10px; border-radius: 3px; border: 1px solid currentColor; }
.chip.warn { color: var(--amber); background: var(--amber-soft); }
.chip.bad { color: var(--red); background: var(--red-soft); }
section { display: grid; grid-template-columns: 190px minmax(0, 1fr); gap: 20px 40px; padding: 36px clamp(20px, 5vw, 56px); border-bottom: 1px solid var(--rule); }
section > .side { display: grid; align-content: start; gap: 6px; }
section > .side .label { color: var(--accent); }
section > .main { display: grid; gap: 18px; min-width: 0; }
section h2 { font-size: 1.55rem; }
.note { font-size: .88rem; color: var(--muted); }
@media (max-width: 760px) { section { grid-template-columns: 1fr; gap: 14px; } }
.works { display: grid; grid-template-columns: repeat(auto-fit, minmax(250px, 1fr)); border-top: 1px solid var(--rule); }
.works div { padding: 16px 20px 16px 0; border-bottom: 1px solid var(--rule); display: grid; gap: 4px; align-content: start; }
.works h3 { font-size: 1.05rem; }
.works p { font-size: .93rem; color: var(--muted); }
.person { padding: 12px 16px; background: var(--accent-soft); border-radius: 3px; font-size: .95rem; font-weight: 500; }
.journey { list-style: none; margin: 0; padding: 0; counter-reset: step; }
.journey li { display: grid; grid-template-columns: 34px minmax(0, 1fr) auto; gap: 6px 14px; padding: 13px 0; border-bottom: 1px solid var(--rule); counter-increment: step; align-items: baseline; }
.journey li::before { content: counter(step); font-family: var(--display); font-size: 1.35rem; color: var(--accent); }
.journey strong { display: block; font-weight: 600; }
.journey span.d { color: var(--muted); font-size: .93rem; }
.tag { font-family: var(--mono); font-size: .74rem; font-weight: 500; padding: 2px 7px; border-radius: 3px; white-space: nowrap; }
.tag.yes { color: var(--ok); background: var(--ok-soft); }
.tag.part { color: var(--amber); background: var(--amber-soft); }
.tag.no { color: var(--red); background: var(--red-soft); }
@media (max-width: 520px) { .journey li { grid-template-columns: 30px minmax(0, 1fr); } .journey .tag { grid-column: 2; justify-self: start; } }
.legend { display: flex; flex-wrap: wrap; gap: 8px 16px; font-size: .85rem; color: var(--muted); align-items: center; }
ul.list { margin: 0; padding-left: 1.1em; display: grid; gap: 8px; max-width: 70ch; }
ul.list li { font-size: .96rem; }
.guard { display: grid; gap: 10px; padding: 18px 22px; border: 1px solid var(--red); background: var(--red-soft); border-radius: 3px; }
.guard h3 { font-size: 1.1rem; color: var(--red); }
.guard ul { margin: 0; padding-left: 1.1em; display: grid; gap: 6px; font-size: .93rem; }
.pair { display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: 24px; }
.pair > div { display: grid; gap: 10px; align-content: start; }
.pair h3 { font-size: 1.1rem; }
ol.build { margin: 0; padding-left: 1.2em; display: grid; gap: 6px; }
.offer { display: grid; gap: 10px; padding: 20px 22px; border: 1px solid var(--accent); background: var(--accent-soft); border-radius: 3px; }
.offer h3 { font-size: 1.2rem; }
footer { padding: 22px clamp(20px, 5vw, 56px) 30px; font-size: .84rem; color: var(--muted); display: grid; gap: 6px; }
:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
"""

TAG_TEXT = {"yes": "Works today", "part": "Partly", "no": "Not yet"}


def li(items):
    return "".join(f"<li>{escape(i)}</li>" for i in items)


def render(a):
    css = CSS % {"accent_light": a["accent"][0], "accent_dark": a["accent"][1]}
    fit_cls, fit_text = a["fit"]
    works = "".join(
        f'<div><h3>{escape(h)}</h3><p>{escape(p)}</p></div>' for h, p in a["works"]
    )
    journey = "".join(
        f'<li><div><strong>{escape(t)}</strong><span class="d">{escape(d)}</span></div>'
        f'<span class="tag {s}">{TAG_TEXT[s]}</span></li>'
        for s, t, d in a["journey"]
    )
    extra = f'<p class="note">{escape(a["extra_note"])}</p>' if a["extra_note"] else ""
    pilot_steps = (
        "We close the security gaps listed above and have them independently tested. "
        "Your practice then runs its workflows on made-up clients and vendor test accounts, "
        "while we build the features below with you. Real patient or client data comes only after that."
    )
    return f"""<title>{escape(a["title"])}</title>
<meta name="claude:viewport-fit-sides" content="cover">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Spectral:wght@400;600&family=IBM+Plex+Sans:wght@400;500;600&family=IBM+Plex+Mono:wght@500&display=swap">
<style>{css}</style>
<article class="doc">
  <header class="masthead">
    <div class="top"><span class="brand">MedFlow</span><span class="label">{escape(a["eyebrow"])}</span></div>
    <h1>{escape(a["headline"])}</h1>
    <p class="lede">{escape(a["lede"])}</p>
    <span class="chip {fit_cls}">{escape(fit_text)}</span>
  </header>

  <section>
    <div class="side"><span class="label">Today</span></div>
    <div class="main">
      <h2>What your practice can use now</h2>
      <div class="works">{works}</div>
    </div>
  </section>

  <section>
    <div class="side"><span class="label">A typical visit</span><span class="note">Fictional client, demo data</span></div>
    <div class="main">
      <h2>One visit, step by step</h2>
      <p class="person">{escape(a["patient"])}</p>
      <div class="legend"><span class="tag yes">Works today</span><span class="tag part">Partly</span><span class="tag no">Not yet</span><span>Each step is marked with what MedFlow can do now.</span></div>
      <ol class="journey">{journey}</ol>
    </div>
  </section>

  <section>
    <div class="side"><span class="label">Gaps</span></div>
    <div class="main">
      <h2>What your practice needs that MedFlow does not have yet</h2>
      <ul class="list">{li(a["gaps"])}</ul>
      {extra}
      <div class="guard">
        <h3>Before any real patient or client data</h3>
        <p class="note">These apply to every practice, whatever its specialty, and come first.</p>
        <ul>{li(SECURITY_GAPS)}</ul>
      </div>
    </div>
  </section>

  <section>
    <div class="side"><span class="label">Next step</span></div>
    <div class="main">
      <h2>{escape(a["next"])}</h2>
      <p style="max-width:66ch">{escape(pilot_steps)}</p>
      <div class="pair">
        <div><h3>What we would build first with you</h3><ol class="build">{li(a["build_first"])}</ol></div>
        <div><h3>What the pilot would measure</h3><ul class="list">{li(a["measures"])}</ul></div>
      </div>
      <div class="offer">
        <h3>What we are asking for</h3>
        <p>A conversation with the practice owner and one clinician about your current workflow, so we can agree which of the features above matter most to you and what a pilot would need to show.</p>
      </div>
      <p class="note">This brief gives no figures for time or money saved. Those should come from your own pilot measurements.</p>
    </div>
  </section>

  <footer>
    <span>MedFlow · {escape(a["eyebrow"])}</span>
    <span>Every capability and gap in this brief was checked against the MedFlow source code in {VERIFIED}. The client described is fictional.</span>
  </footer>
</article>
"""


def main():
    for a in AUDIENCES:
        path = OUT_DIR / f"{a['slug']}.html"
        path.write_text(render(a), encoding="utf-8")
        print(path.relative_to(OUT_DIR.parent.parent.parent))


if __name__ == "__main__":
    main()
