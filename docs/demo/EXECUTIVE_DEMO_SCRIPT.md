# MedFlow Executive Demo Script
## One Platform. One Patient Record. End-to-End Care.

**Duration:** ~13.5 minutes
**Audience:** Executive management, clinicians, operations, IT
**Presenter:** [Your Name]
**Date:** [Date]

---

## Read this first

This script was corrected on 30 November 2026 after checking every claim against the MedFlow source code. Each demo step names a screen that exists today. Where a slide in the original plan described something MedFlow does not yet do, the script says so and tells you what to show instead.

**Rules for the presenter**

1. **Demo with synthetic data only.** MedFlow is not ready to hold real patient information (see Slide 10). Never connect it to production vendor accounts or load real records for a demo.
2. **Quote no outcome numbers.** No figures for no-show rates, denial rates, time saved or ROI have been measured for MedFlow. If asked, say they will come from a pilot.
3. **Say "not yet" plainly.** This audience includes clinicians and IT, who will spot a gap. Each "Not built yet" note below gives you the wording.

**Features the earlier version of this script described that do not exist**

| Earlier claim | What is true today |
|---|---|
| Structured SOAP note entry | Visits are documented as diagnoses plus uploaded record documents. There is no SOAP form. |
| Claim generated automatically when the visit is saved | Billing staff create claims in the Claims tab. |
| Real-time insurance eligibility check before billing | Optum eligibility is called only when a prior authorization is requested. |
| Lab results shown in the chart with abnormal values flagged | Results are fetched from Labcorp and stored, but no screen displays them, and nothing flags abnormal values. |
| FHIR tracking timeline on screen | The tracking components exist but are not connected to any screen. |
| HL7 v2 interfaces and HIE connectivity | Not built. FHIR R4 resources are stored and viewable. |
| Clinical quality dashboards (HbA1c testing, BP control) | Not built. Reports cover operations and revenue. |
| Audit log of record access | Not built. |
| HIPAA-ready, encryption, BAA available | Not established. Do not claim. |
| AI patient summaries, predictive alerts, documentation assist | Not built. |
| Automated appointment reminders by SMS, email or WhatsApp | Email reminders are queued but never sent. There is no SMS channel. WhatsApp messages go out only when an appointment is rescheduled or cancelled, or a prescription is created. |
| Email and SMS campaigns | Campaigns can be created and edited, but nothing sends them. |
| Card payments | Simulated. The payment form saves a fake transaction ID. |
| Pricing, implementation timelines, migrations from Epic or Cerner | No basis. Do not quote. |

---

## Pre-Demo Checklist

- [ ] Backend running on port 3000 and frontend on port 3001
- [ ] Database loaded with **synthetic** patients only, including Sarah Williams (see `DEMO_SCENARIOS.md`)
- [ ] Logged in as a doctor account
- [ ] Telehealth provider (Zoom, Google Meet or Webex) configured with a **test** account, in Admin Panel > Integrations
- [ ] Surescripts, Labcorp and Optum set to **sandbox** mode, or left disabled
- [ ] A sample PDF ready to upload as a visit record
- [ ] A few claims, payments and denials already entered, so the RCM tabs have content
- [ ] Browser at 100% zoom, notifications off

---

## SLIDE 1 – Opening & Value Proposition (1 minute)

### Visual
**Title:** One Platform. One Patient Record. End-to-End Care.
**Subtitle:** MedFlow Healthcare Management Platform

### Talk Track

> "Thank you for joining. In the next thirteen minutes I'll show how MedFlow brings scheduling, the patient chart, telehealth, prescriptions, lab orders and billing into one system, so the same patient record follows the patient from booking to payment.
>
> I'll show what works today, and I'll be clear about what isn't built yet. MedFlow is at the stage where the right next step is a pilot, and I'll close with what that would look like."

### Key Points
- One platform instead of separate scheduling, clinical, telehealth and billing systems
- One patient record shared by every module
- Built on the FHIR R4 standard for exchanging health data

---

## SLIDE 2 – Platform Overview (1 minute)

### Visual
**Title:** Comprehensive Healthcare Suite

```
┌──────────────────────────────────────────────────┐
│              MedFlow modules                     │
├──────────────────────────────────────────────────┤
│  Patient chart        │  Telehealth              │
│  - Diagnoses (ICD-10) │  - Zoom / Meet / Webex   │
│  - Prescriptions      │  - Started from the      │
│  - Lab orders         │    appointment           │
│  - Record documents   │                          │
├──────────────────────────────────────────────────┤
│  Scheduling           │  Revenue cycle           │
│  - Appointments       │  - Claims, EDI 837       │
│  - Waitlist           │  - Payments, postings    │
│  - Provider hours     │  - Denials, prior auth   │
├──────────────────────────────────────────────────┤
│  Integrations         │  Reports                 │
│  - Surescripts (eRx)  │  - Revenue, patients,    │
│  - Labcorp (labs)     │    appointments          │
│  - Optum (claims)     │  - PDF / Excel export    │
│  - FHIR R4 resources  │                          │
└──────────────────────────────────────────────────┘
            One patient record (PostgreSQL)
```

### Talk Track

> "Six areas, one database. A diagnosis entered in the chart is the same diagnosis attached to a lab order and the same code on the claim. Nobody re-types it.
>
> The integrations are built for Surescripts, Labcorp and Optum, with sandbox and production modes. Going live with any of them requires a contract and credentialing with that vendor. Today we'll use sandboxes."

---

## SLIDE 3 – Patient Scheduling & Registration (1.5 minutes)

### Demo Actions

1. **Find an existing patient.** Open **EHR** ("Patient Records") and type "Williams" in the search box. Sarah Williams appears with her MRN.
2. **Register a new patient.** Click the new patient button, fill in name, date of birth, phone and email, and save. Point out the MRN assigned in the `MRN-####` format.
3. **Book an appointment.** Open **Practice Management**, create an appointment for the new patient with a provider, appointment type, date and time.
4. **Show the waitlist.** Open **Waitlist Management** and show how a waiting patient is converted into a booked slot.
5. **Show provider availability.** Show a provider's working hours and time off in **Provider Management**.

### Talk Track

> "Registration takes a few fields, and the record number is assigned automatically. Appointments are booked against each provider's working hours and time off, so the front desk can't book a provider who isn't there. When a slot opens, a patient on the waitlist can be moved into it.
>
> Patients can also book themselves through the patient portal. If an appointment is rescheduled or cancelled, MedFlow can tell the patient by WhatsApp."

### Value Callout
- Fewer systems at the front desk
- Waitlist to fill cancelled slots
- Patient self-booking through the portal

**Not built yet:**
- **Automatic appointment reminders.** Email reminders are queued but never sent, and there is no SMS. Do not say "reduced no-shows".
- **Separation by location or department.** Do not say "multi-location support".

---

## SLIDE 4 – Clinical Encounter (EHR Core) (2 minutes)

### Title: One Chart for the Whole Visit

### Demo Actions

1. **Open the chart.** From EHR, open Sarah Williams. Walk the tabs: **Overview, Diagnoses, Prescriptions, Lab Orders, Appointments, Records.**
2. **Review history.** On Overview, show her recorded allergies (penicillin). On Diagnoses, show type 2 diabetes (`E11.9`) and hypertension (`I10`). On Prescriptions, show metformin.
3. **Add a diagnosis.** On Diagnoses, add one using the ICD-10 code search.
4. **Document the visit.** On Records, upload the sample visit note PDF with a title and provider.
5. **Order a lab.** On Lab Orders, order a lipid panel linked to `E11.9`. (Continues in Slide 6.)

### Talk Track

> "Everything about Sarah is in one chart: her problems, her allergy, her medications, her orders, her visits and her documents. The physician doesn't open a second system to check what she's taking.
>
> Diagnoses are coded with ICD-10 search when they're entered, and those codes carry through to lab orders and claims.
>
> Visit documentation today is the diagnosis plus the visit note uploaded as a document. A structured note form is on the roadmap."

### Value Callout
- Complete history in one chart
- ICD-10 coding at the point of entry
- Codes reused for orders and billing

**Not built yet:**
- **Structured SOAP notes.** Say: "Notes are uploaded documents today; a structured note form is planned."
- **Note signing.** Saved records can be edited or deleted later and no earlier version is kept. If a clinician asks, say so directly and note it is on the pre-launch list.
- **Allergies** are a free-text field on the patient, not a coded allergy list.

---

## SLIDE 5 – Telehealth Experience (1.5 minutes)

### Title: Virtual Care in the Same Record

### Demo Actions

1. **Start a session from the appointment.** Open **Telehealth**, find Sarah's appointment and create a session. Choose the configured provider (Zoom, Google Meet or Webex).
2. **Join.** Confirm the join prompt and show the meeting opening in the provider's own window.
3. **Prescribe after the call.** Return to Sarah's chart, Prescriptions tab, and open **e-prescribe**. Choose lisinopril 10 mg and her preferred pharmacy.
4. **Show the safety check.** Before sending, the e-prescribe screen checks the medication against her recorded allergies and current medications. Point it out, then send to the Surescripts sandbox.

### Talk Track

> "The video visit starts from the appointment, so there's no separate scheduling in Zoom and no links to copy around. The visit is part of the same record as an office visit.
>
> When I prescribe, MedFlow checks the drug against her allergies and current medications before it goes out, then routes it through Surescripts to the pharmacy she's already chosen."

### Value Callout
- Telehealth and office visits share one record
- Choice of Zoom, Google Meet or Webex
- Allergy and interaction check before e-prescribing

**Not built yet:** a side-by-side video and charting screen. The call runs in the video provider's window, and documentation happens in the chart.

---

## SLIDE 6 – Orders, Labs & Results (1 minute)

### Title: Orders in One Flow

### Demo Actions

1. **Open the order.** In **Laboratory Management** (or the chart's Lab Orders tab), open the lipid panel from Slide 4.
2. **Show its details.** Order number, linked diagnosis `E11.9`, specimen type, priority and status (pending, sent to lab, in progress, completed).
3. **Show the lab directory.** Show the laboratories configured for the practice.

### Talk Track

> "The order carries the diagnosis code it was placed for, and its status shows whether it has gone to the lab, is in progress or is complete. With Labcorp connected, the order is sent electronically and its results are fetched back to the order record."

**Not built yet:**
- **Viewing results in the chart.** Results are retrieved from Labcorp and stored, but no screen displays them yet. Do not demonstrate results.
- **Abnormal value flagging.** Not built.

If asked, say: "Results come back to the order record today; displaying them in the chart with reference ranges and flags is the next piece of work on labs."

---

## SLIDE 7 – Revenue Cycle Management (RCM) (2 minutes)

### Title: From Care Delivery to Cash Flow

### Demo Actions

1. **Open RCM** and walk the tabs: **Claims, Pre-Authorizations, Payments, Payment Postings, Denials, Insurance Payers.**
2. **Create a claim** for Sarah's visit. The patient, provider and her diagnosis codes are already in the system. Add the procedure code `99214`.
3. **Explain submission.** Claims are formatted as EDI 837 and submitted through the Optum clearinghouse (sandbox for the demo).
4. **Prior authorization.** Open Pre-Authorizations and show a request. This is where Optum eligibility is checked.
5. **Payments and postings.** Show an existing payment and its posting with allowed amount, adjustment and patient responsibility. Do not run the new card payment form: card processing is simulated and records a fake transaction.
6. **Denials.** Show a denial with its reason, appeal deadline and priority.

### Talk Track

> "Billing works from the same record. The patient, the provider and the diagnosis codes are already there when the claim is created, so the biller adds the procedure and submits.
>
> Claims go out through the Optum clearinghouse in the standard 837 format. Payments are posted against claims, and denials are tracked with their deadlines and priority so appeals don't slip."

### Value Callout
- Claim built from codes already in the record
- Electronic submission through a clearinghouse
- Denials and appeal deadlines tracked in one place

**Not built yet:**
- **Automatic claim creation** when a visit is saved. Claims are created by billing staff.
- **Eligibility checking before the visit.** Eligibility is checked only within prior authorization.

---

## SLIDE 8 – Clinical Systems Integration (1 minute)

### Title: Interoperability by Design

### Demo Actions

1. **Open FHIR.** Show the FHIR resources view, filter by type (Patient, Condition, Observation, Medication, Procedure) and by patient, and open one resource to show its standard JSON.
2. **Open Admin Panel > Integrations.** Show the configuration for Surescripts, Labcorp, Optum and the telehealth providers, each with sandbox and production settings.

### Talk Track

> "MedFlow stores clinical data as FHIR R4 resources, the current standard for exchanging health data. That's the foundation for connecting to other systems.
>
> Today the live connections are Surescripts for prescriptions, Labcorp for lab orders and Optum for claims."

**Not built yet:**
- **HL7 v2 interfaces** and **health information exchange (HIE)** connections.
- **On-screen order tracking.** Orders get tracking numbers and status history behind the scenes, but the tracking dashboard isn't connected to a screen yet. Do not try to show it.

---

## SLIDE 9 – Reporting & Analytics (1.5 minutes)

### Title: Operational and Financial Reporting

### Demo Actions

1. **Open Reports** and walk the four reports: **Overview, Revenue Analysis, Patient Analytics, Appointment Trends.**
2. **Change the date range** and show the figures update.
3. **Export** the report to PDF and to Excel.

### Talk Track

> "Leadership can see revenue, claim approval rates, patient volume and appointment trends for any date range, and export them to PDF or Excel for board packs."

**Do not show or quote:**
- **The "No-Show Rate" figure.** It currently counts cancellations, not no-shows. Skip it, and if asked, say it is being corrected.
- **Any clinical quality measures.** None exist yet.

Also note: report figures are calculated from the records loaded in the browser. Treat them as indicative until they are verified against the database.

---

## SLIDE 10 – Security, Compliance & Scalability (1 minute)

### Title: What Is in Place and What Comes Before Launch

This slide replaces the earlier "Enterprise-Grade Healthcare Platform" claims. This audience includes IT, who will check.

### Visual

| In place today | Required before real patient data |
|---|---|
| Passwords stored as bcrypt hashes | Sign-in enforced on every function (today 6 of 39 service areas) |
| Roles and permissions tables (admin, doctor, nurse, receptionist, billing, patient) | Identity verified on the server, not taken from the browser |
| Separate staff and patient portals | A log of who viewed or changed each record |
| Prescription history and vendor call logs | Signed notes that lock, with addenda |
| File uploads limited to set types and 10 MB | Uploaded files and photos protected by sign-in (today anyone with a file's link can open it) |
| Parameterized database queries | Independent security assessment |

### Talk Track

> "I want to be straightforward about security. The building blocks are there: hashed passwords, a role and permission model, separate staff and patient portals. But sign-in is not yet enforced across every function, there's no log of record access, and clinical notes can still be changed after they're saved.
>
> Those are the first items on the plan. Nobody should put real patient data in MedFlow until they're fixed and independently tested. That's why the pilot I'll propose starts with synthetic patients."

**Do not claim:** HIPAA or GDPR compliance or readiness, encryption at rest, a BAA, audit logs, or scaling figures.

---

## SLIDE 11 – Automation (Optional – 1 minute)

### Title: Automation Available Today

There are no AI features in MedFlow. Present only what is built.

### Demo Actions

1. **Waitlist.** Converting a waitlisted patient into a booked appointment (if not shown in Slide 3).
2. **Patient self-booking.** Book an appointment from the patient portal as Sarah, then show it on the staff calendar.
3. **WhatsApp notice.** If a WhatsApp test account is configured, reschedule Sarah's appointment and show the message she receives.
4. **E-prescribing safety check.** Refer back to the allergy and interaction check from Slide 5.

Do not demonstrate **Campaigns** or reminder settings. Campaigns can be created but are never sent, and email reminders are never delivered.

### Talk Track

> "MedFlow doesn't include AI today. What it does automate is routine work: patients booking themselves, filling open slots from the waitlist, telling patients about changes by WhatsApp, and checking prescriptions against allergies and current medications. Automated reminders and campaigns are built as screens but don't send yet; they're on the list.
>
> AI-assisted documentation is something we'd evaluate with clinicians during a pilot, not something we're claiming now."

---

## SLIDE 12 – Closing & Next Steps (1 minute)

### Title: Why This Platform, and How to Prove It

### Summary Points
- **One patient, one record**, across scheduling, chart, telehealth, prescriptions, labs and billing
- **End-to-end workflows** with codes entered once and reused
- **Standards-based**, with FHIR R4 data and Surescripts, Labcorp and Optum connections

### Talk Track

> "You've seen one record carry a patient from booking through a video visit, a prescription, a lab order and a claim. You've also heard what isn't ready.
>
> So the proposal is a pilot, in steps. First, close the security gaps and have them independently tested. Second, run one clinic's workflows on synthetic patients against vendor sandboxes. Only then, with your compliance team's sign-off, a limited live pilot.
>
> During the pilot we measure the numbers you'd want to see: time to register a patient, time to complete a note, how many prescriptions and lab orders needed a phone call or fax, and how many claims were accepted first time. Those figures decide whether this goes further."

### Call to Action
1. **Scoping review** of the security work and pilot plan
2. **Sandbox pilot** in one clinic with synthetic patients
3. **Limited live pilot**, only after compliance sign-off

---

## Q&A Preparation

**What does it cost?**
> "Pricing isn't set for this engagement. We'd agree it as part of the pilot scope."

**How long does implementation take?**
> "The first phase is the security work, and its length depends on the independent assessment. We'll give you a dated plan at the scoping review rather than guess now."

**Can you migrate our data from our current EHR?**
> "We haven't done a migration yet. FHIR R4 gives us a standard path for patient, condition and medication data, and a migration plan would be scoped for your system specifically."

**Is it HIPAA compliant?**
> "Not yet, and we won't claim it until the gaps I described are closed and independently assessed. Access logging and enforced sign-in are the first items."

**Can it connect to our hospital EHR?**
> "It stores data as FHIR R4 resources, which is the right foundation. HL7 v2 interfaces and HIE connections are not built. We'd scope the specific interfaces you need."

**Does it work offline?**
> "No. It's a web application and needs a network connection."

**Can clinicians write structured notes?**
> "Not yet. Today a visit is documented as coded diagnoses plus an uploaded note. A structured note form, with signing and locking, is on the roadmap."

**Do lab results show up in the chart?**
> "They're retrieved from Labcorp and stored on the order, but they aren't displayed in the chart yet. That's the next piece of work on labs."

**Can we see [a specific feature]?**
> Check this script's "Not built yet" notes before agreeing. If it isn't built, say so and offer to add it to the pilot requirements.

---

## Post-Demo Actions

- [ ] Send a follow-up within 24 hours with the executive brochure and this script's "Not built yet" summary
- [ ] Record every feature request raised, as pilot requirements
- [ ] Schedule the scoping review with IT, compliance and a clinical lead

---

## Notes for Presenter

- **Keep to time.** Thirteen and a half minutes is tight. Rehearse the click path.
- **Use the honesty to your advantage.** Clinicians and IT trust a presenter who names gaps before they find them.
- **Stay off unbuilt screens.** If a click path leads somewhere not covered above, don't improvise in front of the audience.
- **Check the other demo documents before using them.** The setup guide, scenarios, slide outline and video scripts in this folder were written alongside the earlier version of this script and repeat several of the claims corrected here.
