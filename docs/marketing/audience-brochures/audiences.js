/**
 * Audience content for the AureonCare marketing brochures.
 *
 * Every capability named here was traced to a route, service, form template or
 * seed in the repository. Capabilities that were NOT found are left out on
 * purpose and listed in PRODUCT_GAPS.md, so no brochure promises a feature the
 * product does not have.
 *
 * Photo slots: each brochure has three. Put a licensed photo at
 * photos/<slug>-<slot>.jpg (see README.md) and rebuild; until then a labelled
 * placeholder is printed, so an unfinished brochure cannot pass as finished.
 */

const SCREENS = {
  dashboard: { img: '01-dashboard', alt: 'AureonCare home dashboard with today’s appointments, revenue and the grid of modules', caption: '<b>Home</b> · every module behind one sign-in · demo environment, synthetic data' },
  chart: { img: '18-patient-chart', alt: 'A patient chart with tabs for diagnoses, prescriptions, lab orders, appointments and records', caption: '<b>Patients ▸ Patient History</b> · one record, six tabs · demo data' },
  accounting: { img: '07-accounting', alt: 'Accounting overview with assets, liabilities, revenue and expense totals', caption: '<b>Operations ▸ Accounting</b> · a double-entry ledger · demo data' },
  services: { img: '20-services', alt: 'Service catalogue cards for priced, bookable programmes', caption: '<b>Growth ▸ Services</b> · priced, bookable services and packages · demo data' },
  audit: { img: '15-audit', alt: 'Audit log listing chart views, updates and exports with user, time and status', caption: '<b>Settings ▸ Audit Logs</b> · views are logged as well as changes · demo data' },
  specialty: { img: '14-specialty-preview', alt: 'Specialty setup preview listing items to create and items left alone', caption: '<b>Settings ▸ Practice Setup</b> · preview before anything is written · demo data' },
  camp: { img: '12-camp-board', alt: 'Live station board showing queue length and longest wait at each station', caption: '<b>Medical camps ▸ Station board</b> · demo data' },
};

const PLANS = [
  ['Practice Essentials', 'Scheduling, the clinical record, patient portal, messages, forms, reports, accounting and inventory.'],
  ['Clinical Pro', 'Adds telehealth, the revenue cycle, CRM, medical camps and the service catalogue.'],
  ['Enterprise', 'Adds third-party integrations for e-prescribing, labs, claims and more.'],
  ['On-Premises or Customer Cloud', 'Enterprise, run inside the organisation’s own environment.'],
];

const AUDIENCES = [
  // ───────────────────────────────────────────────────────────── 1
  {
    slug: 'self-paid-practices',
    audience: 'Self-paid practices',
    kicker: 'For self-paid and cash-pay practices',
    cover: { l1: 'Clear prices.', l2: 'Full diary.', l3: 'Paid on the day.', lede: 'A self-paid practice depends on three things: a price list a patient can understand, a booking that takes seconds, and payment before the patient leaves. AureonCare keeps all three on one patient record.' },
    prepared: 'Prepared for the <b>practice owner</b><br>and the <b>front-of-house team</b>',
    photos: { cover: 'Practice owner or receptionist greeting a patient at the front desk, natural light, no logos', depth: 'Practitioner and patient in a consultation room, both facing the camera area, relaxed', close: 'Small self-paid clinic team, three or four people, smiling, in the reception area' },
    problem: {
      h2: 'Every cash patient is a sale, and an unanswered quote is revenue already earned.',
      paras: ['Without an insurer carrying part of the cost, a self-paid practice depends on conversion: the enquiry becomes a booking, the booking becomes a visit, and the visit becomes a paid invoice. Each step is often a different tool, and each gap loses money quietly.', 'AureonCare keeps the sale on one record. The price, the booking, the treatment notes and the payment belong to the same patient, so the front desk never has to ask what was agreed.'],
      pains: [
        ['Quotes that go nowhere', 'A quote becomes an invoice in one step, and the patient pays by card.'],
        ['Empty slots', 'A waitlist offers a cancelled time to the next suitable patient.'],
        ['Prices nobody can find', 'Services, packages and promotions come from one catalogue, and show the saving.'],
        ['Money you cannot trace', 'Each payment posts against its invoice and lands in a double-entry ledger.'],
      ],
    },
    route: [
      ['01 · Scheduling', 'Booked', 'The patient books a priced service from your public page, with no account needed.'],
      ['02 · Consultation', 'Seen', 'The visit is built from the booking, so the right service is on the chart.'],
      ['03 · Clinical', 'Documented', 'Findings and the agreed treatment go onto the same record.'],
      ['04 · Billing', 'Quoted', 'The quote draws on the catalogue price, with any package or coupon applied.'],
      ['05 · Accounting', 'Paid', 'Card payment through Stripe posts to the ledger against its invoice.'],
    ],
    fit: {
      kicker: 'Built for how you sell', h2: 'Sell the treatment, then keep the patient coming back.',
      lede: 'Selling a service is the start of a relationship, not the end of a transaction. The catalogue, the booking page and the reminders are built to carry it forward.',
      screen: 'services',
      features: [
        ['Public booking page', 'Each provider has a booking page. Patients choose a priced service and a free slot without creating an account.'],
        ['Packages and promotions', 'Packages show the saving against single sessions. Time-limited promotions have their take-up tracked.'],
        ['Quotes to invoices', 'A quote becomes an invoice, paid by card through Stripe. Coupons stay tied to the patient record.'],
        ['A waitlist that fills gaps', 'When a slot opens, the next suitable patient is notified. Priority and flexibility decide who.'],
        ['Reminders and campaigns', 'Email and WhatsApp reminders and campaigns, with a CRM pipeline that follows each enquiry.'],
        ['A practice profile', 'A public profile lets new patients find the practice, see its services and book, in five languages.'],
      ],
    },
    depth: {
      kicker: 'Know what each patient is worth', h2: 'See the money, the stock and the patient, together.',
      lede: 'A self-paid practice is a small business with a clinical heart. The ledger, the stockroom and the patient record are one system, so the figures reflect the work.',
      screen: 'accounting',
      features: [
        ['A real general ledger', 'Double-entry accounting: chart of accounts, journal, receivables, payables, bank reconciliation and financial statements.'],
        ['Stock with lot and expiry', 'Products and consumables are tracked by lot and expiry date, with low-stock alerts and purchase orders.'],
        ['Several sites', 'Each clinic, venue or mobile unit is a site, so a report can say where the revenue came from.'],
        ['A portal patients use', 'Patients see appointments, forms and invoices, and message the practice securely.'],
        ['Intake and consent first', 'Intake packets and consent forms are completed before the visit, and every version is kept.'],
        ['Five languages', 'English, Spanish, French, German and Arabic, so the practice can serve the community it has.'],
      ],
    },
    trust: {
      h2: 'Your prices and your patients’ records stay yours.',
      lede: 'A price list and a patient list are both commercial assets. Access is by role, every view is logged, and records can leave the system in a standard format.',
      screen: 'audit',
      features: [
        ['An audit trail that records reads', 'Every change, export and chart view is logged with the user, the time and the address.'],
        ['Access by role', 'Rights to view, create, edit and delete are set per role and per module.'],
        ['No lock-in', 'Records export as FHIR R4, so a diagnosis or a vital sign can be read by any system that speaks the standard.'],
      ],
    },
    plansNote: 'Most self-paid practices start on Practice Essentials and add Clinical Pro when they want the revenue cycle, CRM and the service catalogue.',
    closeKicker: 'See the whole sale in one run-through',
    closeH2: 'Price list, booking, payment, one record.',
    closeLede: 'The fastest way to judge the fit is to publish one service, book a patient through the public page, and take the payment.',
  },

  // ───────────────────────────────────────────────────────────── 2
  {
    slug: 'dermatology',
    audience: 'Dermatologists',
    kicker: 'For dermatology practices',
    cover: { l1: 'Skin reviews,', l2: 'one record,', l3: 'every visit.', lede: 'Dermatology runs on repeat visits, procedures and prescriptions. AureonCare keeps the history, the treatment and the charge on one patient record, from the first skin check to the follow-up.' },
    prepared: 'Prepared for the <b>dermatologist</b><br>and the <b>practice manager</b>',
    photos: { cover: 'Dermatologist examining a patient’s forearm during a consultation, clinical but warm, no visible patient face needed', depth: 'Dermatology nurse preparing a procedure tray, gloved hands, out of focus background', close: 'Dermatology team in a clinic corridor, two or three people, smiling' },
    problem: {
      h2: 'Repeat visits and procedures are where dermatology loses time and margin.',
      paras: ['A patient with a long-term skin condition returns every few months, is prescribed topical or systemic treatment, may have a biopsy, and then needs the result filed to the right visit. Each step is easy to lose when it lives in a separate system.', 'AureonCare keeps the history on one record. The clinician sees the last treatment, and the front desk sees the procedure and its charge before the patient leaves.'],
      pains: [
        ['Procedures billed late', 'Procedure codes and diagnoses sit on the same chart as the note they came from.'],
        ['Prescriptions checked', 'Medications are searched, never free-typed, and checked for interactions before they join the list.'],
        ['Consent before the procedure', 'Procedure consent forms are completed ahead of the visit, and every version is kept.'],
        ['Results filed to the visit', 'Lab orders are coded, so the test on the chart and the test on the claim are the same test.'],
      ],
    },
    route: [
      ['01 · Scheduling', 'Booked', 'A new consultation or a procedure is booked from the public page or the calendar.'],
      ['02 · Telehealth', 'Seen', 'Suitable follow-ups can be seen by video, with the session created from the booking.'],
      ['03 · Clinical', 'Documented', 'The note, the diagnosis and the treatment plan go onto the same chart.'],
      ['04 · Billing', 'Claimed', 'The claim draws on the diagnoses already on the chart and is submitted as EDI 837.'],
      ['05 · Accounting', 'Paid', 'The payment posts against its claim and lands in the general ledger.'],
    ],
    fit: {
      kicker: 'Set up before the first patient', h2: 'Dermatology intake, ready from the first booking.',
      lede: 'The dermatology set-up brings starter services, appointment types and forms. A preview shows exactly what will change before anything is written.',
      screen: 'specialty',
      features: [
        ['Dermatology starter content', 'Services, appointment types and intake forms for a dermatology practice, previewed before they are written.'],
        ['Telehealth follow-ups', 'Video visits through Zoom, Google Meet, Microsoft Teams or Webex, created from the booking.'],
        ['Prescribing with checks', 'Medications are searched and checked for interactions before they join the active list.'],
        ['Labs ordered by code', 'The LabCorp connector is built in, and the order describes the same test the claim does.'],
        ['Intake and consent', 'Intake packets and consent forms land on the chart before the visit.'],
        ['Booking that needs no account', 'Patients choose a service and a free slot from the public page.'],
      ],
    },
    depth: {
      kicker: 'Procedures, stock and the charge', h2: 'The procedure, the consumables and the bill, together.',
      lede: 'Procedures use consumables, and consumables have lot numbers and expiry dates. The stock, the chart and the ledger are linked, so none of them drifts.',
      screen: 'chart',
      features: [
        ['Notes against the diagnosis', 'SOAP notes are written against the diagnosis, on a timeline the clinician can scan.'],
        ['Codes from a searchable set', 'ICD-10 diagnoses and CPT procedures are searched, not typed, and attach to the visit.'],
        ['Consumables by lot', 'Dressings, topicals and procedure supplies are tracked by lot and expiry, with low-stock alerts.'],
        ['Skin screening camps', 'Plan a community screening, queue walk-ins at the gate, and report how many attendees booked a follow-up.'],
        ['A portal patients use', 'Patients see their appointments, prescriptions, forms and records, and message the practice securely.'],
        ['Five languages', 'English, Spanish, French, German and Arabic, for the patients the practice actually serves.'],
      ],
    },
    trust: {
      h2: 'Know who opened a chart, and show why they were allowed to.',
      lede: 'Photographs and histories are sensitive. Every view and change is logged, and access follows the role each person holds.',
      screen: 'audit',
      features: [
        ['An audit trail that records reads', 'Every create, update, delete and export is logged, and so is every view of a chart.'],
        ['Access by role', 'Rights are set per role and per module, with custom roles for how the practice is organised.'],
        ['Sealed backups', 'Backups are encrypted with AES-256-GCM before they leave the server, and a restore must be confirmed.'],
      ],
    },
    plansNote: 'Practices that bill procedures usually start on Clinical Pro, which adds the revenue cycle, telehealth and the service catalogue.',
    closeKicker: 'See one procedure from booking to payment',
    closeH2: 'One skin review, one record, one bill.',
    closeLede: 'Book a patient, record the visit, prepare the claim and post the payment in one place.',
  },

  // ───────────────────────────────────────────────────────────── 3
  {
    slug: 'dental',
    audience: 'Dentists',
    kicker: 'For dental practices',
    cover: { l1: 'Chair time,', l2: 'one record,', l3: 'paid in full.', lede: 'Dental practices book long appointments, agree treatment plans and take payment for work done. AureonCare keeps the diary, the intake, the consent and the payment on one patient record.' },
    prepared: 'Prepared for the <b>principal dentist</b><br>and the <b>practice manager</b>',
    photos: { cover: 'Dentist and dental nurse smiling at the chair side, patient out of frame, bright clinical setting', depth: 'Dental assistant organising consumables on a clean tray, labelled packs in focus', close: 'Dental team at the reception desk, three people, relaxed and smiling' },
    problem: {
      h2: 'Treatment plans get agreed in the chair and lost before the invoice.',
      paras: ['A dental visit creates a treatment plan, consent for procedures, a note of what was done and a charge. Those facts usually sit in different places, so the plan is retyped, the consent is hard to find and the balance is chased later.', 'AureonCare keeps them on one record, so the agreed treatment, the consent and the payment are the same facts everywhere.'],
      pains: [
        ['Intake before the chair', 'Medical history, dental history and intake are completed before the visit, and kept by version.'],
        ['Consent for extractions', 'Starter consent and post-operative instruction forms are part of the dental set-up.'],
        ['Long appointments, filled', 'Appointment types carry their own length, and a waitlist fills a freed chair.'],
        ['Balances you can see', 'Quotes become invoices, and card payments post to the same patient account.'],
      ],
    },
    route: [
      ['01 · Scheduling', 'Booked', 'The front desk books the right appointment type, with its full length, in one step.'],
      ['02 · Reception', 'Arrived', 'Intake packets completed before the visit are already on the chart.'],
      ['03 · Clinical', 'Consented', 'Consent is signed for the procedure, and the version is recorded.'],
      ['04 · Clinical', 'Documented', 'The note of what was done goes onto the patient record.'],
      ['05 · Accounting', 'Paid', 'The quote or invoice is settled by card, and the payment posts to the ledger.'],
    ],
    fit: {
      kicker: 'Diary and intake', h2: 'Long appointments, filled and reminded.',
      lede: 'The diary is the practice’s most valuable asset. Reminders and the waitlist protect it, and intake is finished before the patient sits down.',
      screen: 'dashboard',
      features: [
        ['Appointment types with lengths', 'Each type carries its own duration, so a long procedure is never booked into a short gap.'],
        ['A waitlist that fills gaps', 'When a chair frees up, the next suitable patient is offered the time.'],
        ['Reminders by email and WhatsApp', 'Reminders and campaigns reach patients where they reply.'],
        ['Public booking', 'Patients choose a service and a free slot from the practice’s page.'],
        ['Intake before arrival', 'Medical and dental history forms are completed ahead of the visit.'],
        ['A portal patients use', 'Patients see appointments, forms and records, and message the practice securely.'],
      ],
    },
    depth: {
      kicker: 'Materials and the ledger', h2: 'Consumables, treatment and the books, in one system.',
      lede: 'Consumables have lot numbers and expiry dates. Treatment has a price. Both belong in the same system as the ledger that records what was paid.',
      screen: 'accounting',
      features: [
        ['Consumables by lot and expiry', 'Materials are tracked by lot and expiry date, with low-stock alerts and purchase orders to suppliers.'],
        ['Quotes and invoices', 'A treatment plan is quoted, then invoiced, with coupons and packages tied to the patient.'],
        ['A double-entry ledger', 'Receivables, payables, bank reconciliation and financial statements sit alongside the clinic’s work.'],
        ['Several sites', 'A practice with more than one surgery can see revenue and stock by site.'],
        ['Secure messages', 'Patients and the practice exchange messages inside the record, not on a personal phone.'],
        ['Five languages', 'English, Spanish, French, German and Arabic.'],
      ],
    },
    trust: {
      h2: 'Know who opened a record, and when.',
      lede: 'A dental record is a legal document. Every view and change is logged, access follows role, and backups are sealed.',
      screen: 'audit',
      features: [
        ['An audit trail that records reads', 'Changes, exports and views of a record are logged with user, time and address.'],
        ['Access by role', 'Front desk, clinician, billing and administrator each see what their role allows.'],
        ['Sealed backups', 'Backups are encrypted before they leave the server, and a restore touches only the practice’s data.'],
      ],
    },
    plansNote: 'Single-surgery practices often start on Practice Essentials. Multi-site groups usually need Clinical Pro or Enterprise.',
    closeKicker: 'See one treatment plan from consent to payment',
    closeH2: 'The plan, the consent and the payment, together.',
    closeLede: 'Book a patient, record the consent, post the payment, and see the balance on the same record.',
  },

  // ───────────────────────────────────────────────────────────── 4
  {
    slug: 'chiropractic',
    audience: 'Chiropractors',
    kicker: 'For chiropractic practices',
    cover: { l1: 'Care plans,', l2: 'visit by visit,', l3: 'paid for.', lede: 'Chiropractic care is a course of visits, not one appointment. AureonCare keeps the care plan, each visit’s notes and the account on one patient record, so the fifth visit starts with the first four in front of the clinician.' },
    prepared: 'Prepared for the <b>chiropractor</b><br>and the <b>clinic manager</b>',
    photos: { cover: 'Chiropractor adjusting a patient’s posture or reviewing a spine model with the patient, respectful, no exposed skin', depth: 'Clinician writing notes beside a treatment table, warm light', close: 'Chiropractic clinic team, three people, smiling in the treatment area' },
    problem: {
      h2: 'A course of care is only as good as the notes between visits.',
      paras: ['A patient typically books several visits for one complaint. Between them the practice needs the history, the treatment given, the progress made and a clear record of what has been paid. When those sit in a notes app, a spreadsheet and a card terminal, follow-up becomes guesswork.', 'AureonCare keeps the whole course in one place, so each visit starts from the one before it.'],
      pains: [
        ['Notes in order', 'Visit notes are written against the diagnosis and kept as a timeline on the patient record.'],
        ['Forms before the first visit', 'Intake, health history and consent are completed before the first visit.'],
        ['A course sold as a course', 'A package shows its saving and the sessions still to use.'],
        ['Follow-up that happens', 'Reminders go by email or WhatsApp, and a waitlist fills a cancelled time.'],
      ],
    },
    route: [
      ['01 · Scheduling', 'Booked', 'The first visit is booked from the public page, with no account needed.'],
      ['02 · Clinical', 'Seen', 'The visit is built from the booking, with the patient’s history beside it.'],
      ['03 · Clinical', 'Documented', 'The visit note is written against the diagnosis and joins the timeline.'],
      ['04 · Billing', 'Packaged', 'The course is sold as a package, and the remaining sessions are on the account.'],
      ['05 · Accounting', 'Paid', 'Each payment is taken by card and posted to the ledger.'],
    ],
    fit: {
      kicker: 'Sell the course, keep the patient on it', h2: 'Sell the course, then keep the patient on it.',
      lede: 'The first visit is the start of a course. Packages, reminders and the portal make sure the course is finished.',
      screen: 'services',
      features: [
        ['Packages that show the saving', 'A course is sold as a package with its saving shown, and the sessions used are visible.'],
        ['Public booking page', 'Each provider has a page where patients choose a service and a free slot.'],
        ['Reminders and a waitlist', 'Reminders by email or WhatsApp, and a waitlist that offers freed time.'],
        ['Video review visits', 'Reviews can be held by Zoom, Google Meet, Microsoft Teams or Webex, from the booking.'],
        ['Intake and consent', 'History and consent are completed ahead of the first visit and kept by version.'],
        ['A portal patients use', 'Patients see their appointments, forms and records, and message the practice.'],
      ],
    },
    depth: {
      kicker: 'Notes, forms and the account', h2: 'Notes, history and the account, side by side.',
      lede: 'The clinician reads the history, writes the visit and checks the account, all from one screen. Nothing is re-keyed between them.',
      screen: 'chart',
      features: [
        ['SOAP notes against the diagnosis', 'Each visit is documented against the diagnosis it treats, on the same timeline.'],
        ['Codes from a searchable set', 'ICD-10 diagnoses and CPT procedures are searched and attached to the visit.'],
        ['A timeline of the whole course', 'History, diagnoses, appointments and documents sit on one timeline.'],
        ['Quotes and invoices', 'Treatment is quoted and invoiced, with coupons tied to the patient.'],
        ['Supports and consumables by lot', 'Stock is tracked by lot and expiry date, with low-stock alerts.'],
        ['Five languages', 'English, Spanish, French, German and Arabic.'],
      ],
    },
    trust: {
      h2: 'Records you can show, and export when you need to.',
      lede: 'A course of care is only useful if the record holds up. Changes are logged, access follows role, and the record can leave in a standard format.',
      screen: 'audit',
      features: [
        ['An audit trail that records reads', 'Every change, export and chart view is logged with user, time and address.'],
        ['No lock-in', 'Records export as FHIR R4, so a diagnosis or an observation can be read by any system that speaks the standard.'],
        ['Archiving by rule', 'Older records move to an archive under rules the practice sets, and can be restored.'],
      ],
    },
    plansNote: 'Solo and small chiropractic practices usually start on Practice Essentials, and add Clinical Pro for telehealth and packages with CRM follow-up.',
    closeKicker: 'Follow one course of care from first booking to final payment',
    closeH2: 'One patient, one course, one record.',
    closeLede: 'Book the first visit, write the note, sell the course and take the payment, all in one place.',
  },

  // ───────────────────────────────────────────────────────────── 5
  {
    slug: 'dietetics-nutrition',
    audience: 'Dietitians and nutritionists',
    kicker: 'For dietitians and nutritionists',
    cover: { l1: 'Plans that', l2: 'follow the patient,', l3: 'not the calendar.', lede: 'Dietetic care is measured over months: assessments, plan changes, lab results and supplements. AureonCare keeps every assessment and follow-up on one record, so each review starts from the last.' },
    prepared: 'Prepared for the <b>registered dietitian</b><br>or the <b>nutrition practitioner</b>',
    photos: { cover: 'Dietitian reviewing a food plan with a patient at a table, notepad and fruit on the table, warm and encouraging', depth: 'Nutritionist measuring or reviewing notes with a patient, shallow depth of field', close: 'Nutrition practice team in a bright room, three people, smiling' },
    problem: {
      h2: 'Nutrition care is a series of reviews, and each one needs the last.',
      paras: ['A dietetic plan changes at every follow-up, based on the assessment, the bloods, the patient’s progress and what they have been eating. Without one record, the plan is rewritten from memory and supplement advice drifts between notes.', 'AureonCare keeps the assessment, the plan and the follow-ups on one timeline. Lab orders sit beside them, coded, so the plan and the test describe the same thing.'],
      pains: [
        ['An assessment, then reviews', 'Initial and follow-up nutrition appointment types are set up with the nutrition specialty.'],
        ['Labs ordered by code', 'Tests are ordered by code and sit on the chart beside the plan that uses them.'],
        ['Supplements you can account for', 'Stock is tracked by lot and expiry, with low-stock alerts before a patient runs out.'],
        ['Reach the community you serve', 'The product runs in five languages, including Arabic.'],
      ],
    },
    route: [
      ['01 · Scheduling', 'Booked', 'The initial assessment is booked by service, from the public page or the calendar.'],
      ['02 · Clinical', 'Assessed', 'The dietetic assessment is completed as a form before the consultation.'],
      ['03 · Clinical', 'Planned', 'The plan is written onto the patient’s chart, with the lab orders beside it.'],
      ['04 · Scheduling', 'Reviewed', 'The follow-up is booked from the plan, by video or in person.'],
      ['05 · Accounting', 'Paid', 'A programme of follow-ups is sold as a package and paid by card.'],
    ],
    fit: {
      kicker: 'Set up the practice', h2: 'Nutrition set-up, ready from the first booking.',
      lede: 'The nutrition set-up brings the appointment types, the dietetic assessment and the follow-up structure. A preview shows what will change before anything is written.',
      screen: 'specialty',
      features: [
        ['Nutrition starter content', 'Initial and follow-up nutrition services and appointment types, previewed before they are written.'],
        ['A dietetic assessment form', 'The assessment is a form that lands on the chart, with every version kept.'],
        ['Video follow-ups', 'Reviews by Zoom, Google Meet, Microsoft Teams or Webex, created from the booking.'],
        ['Packages of follow-ups', 'A programme is sold as a package, and the sessions remaining stay visible.'],
        ['Reminders that land', 'Reminders by email and WhatsApp, and a waitlist for freed times.'],
        ['Secure messages', 'Patients message the practice inside the portal, not on a personal number.'],
      ],
    },
    depth: {
      kicker: 'Plans, supplements and the numbers', h2: 'Plans, supplements and the record behind them.',
      lede: 'A plan is only as good as the record that supports it. Labs, supplements and the account are kept on the same patient, so every review is grounded.',
      screen: 'chart',
      features: [
        ['A timeline of every review', 'Assessments, plans, labs and follow-ups sit on one timeline.'],
        ['Labs ordered by code', 'Orders are coded, so the lab and the plan describe the same test.'],
        ['Supplements by lot', 'Supplements are tracked by lot and expiry, with purchase orders to suppliers.'],
        ['Packages and invoices', 'A programme is quoted and invoiced, with coupons tied to the patient.'],
        ['Community screening', 'Plan a nutrition screening camp, queue walk-ins, and report the outcomes.'],
        ['A public profile', 'Patients find the practice, its services and its languages, and book.'],
      ],
    },
    trust: {
      h2: 'A record that shows who read it, and why.',
      lede: 'Dietetic records are personal health information. Views and changes are logged, access follows role, and the record can leave in a standard format.',
      screen: 'audit',
      features: [
        ['An audit trail that records reads', 'Every change, export and chart view is logged with user, time and address.'],
        ['Access by role', 'Rights are set per role and per module, so a front-desk user sees bookings and not clinical notes.'],
        ['No lock-in', 'Records export as FHIR R4, so the plan and its history can move to another system.'],
      ],
    },
    plansNote: 'Most dietetic practices start on Practice Essentials. Practices that sell programmes with CRM follow-up add Clinical Pro.',
    closeKicker: 'Run one programme from assessment to renewal',
    closeH2: 'Assessment, plan, review, renewal.',
    closeLede: 'Set up the nutrition services, book an assessment from the public page, and sell the first programme.',
  },

  // ───────────────────────────────────────────────────────────── 6
  {
    slug: 'psychiatry',
    audience: 'Psychiatrists',
    kicker: 'For psychiatric practices',
    cover: { l1: 'Medication reviews,', l2: 'one record,', l3: 'a trail for every chart.', lede: 'Psychiatry joins assessment, psychotherapy and medication review, and its records are among the most sensitive a practice holds. AureonCare keeps them on one record, and every view of a chart is logged.' },
    prepared: 'Prepared for the <b>consultant psychiatrist</b><br>and the <b>practice governance lead</b>',
    photos: { cover: 'Psychiatrist in a calm consulting room, seated across from a patient, soft light, both figures partly out of focus', depth: 'Clinician and patient in a telehealth setup, laptop open, reassuring tone', close: 'Mental health team, three people in a clinic corridor, relaxed and attentive' },
    problem: {
      h2: 'Sensitive records need a clear trail, and every medication change needs context.',
      paras: ['A psychiatric practice reviews the same patient’s diagnosis, medication, risk and therapy, often across several clinicians and sites. Each of those must be visible to the people who need it, and to no one else.', 'AureonCare keeps the diagnostic evaluation, the medication history and the therapy sessions on one record. Access follows role, and every view of a chart is logged.'],
      pains: [
        ['Diagnostic evaluation', 'Initial psychiatric assessment and diagnostic evaluation are starter appointment types with the psychiatry set-up.'],
        ['Medication checks', 'Medications are searched and checked for interactions before they join the active list.'],
        ['Who saw what, and when', 'Audit logs record views as well as changes, with user, time and address.'],
        ['Reviews by video', 'Zoom, Google Meet, Microsoft Teams or Webex, with the session created from the booking.'],
      ],
    },
    route: [
      ['01 · Scheduling', 'Booked', 'A review is booked from the calendar, with the right appointment type.'],
      ['02 · Telehealth', 'Seen', 'The review is held in person or by video, from the same booking.'],
      ['03 · Clinical', 'Documented', 'The assessment and the plan go onto the patient’s record, with the diagnosis.'],
      ['04 · Clinical', 'Prescribed', 'Non-controlled prescriptions are sent electronically through the Surescripts connector.'],
      ['05 · Accounting', 'Paid', 'The session is invoiced or paid by card, and the payment posts to the ledger.'],
    ],
    fit: {
      kicker: 'Diagnosis, therapy and medication', h2: 'Diagnosis, therapy and medication, one record.',
      lede: 'A psychiatric patient is one patient across several kinds of work. The record holds all of it, and the chart tabs keep each part findable.',
      screen: 'chart',
      features: [
        ['A psychiatric intake', 'The intake covers history, presenting problems and the questions the assessment needs.'],
        ['Psychotherapy session types', 'Individual, family and group psychotherapy are set up as services with their own lengths.'],
        ['Diagnoses from a searchable set', 'ICD-10 diagnoses are searched, not typed, and attach to the visit.'],
        ['Screening questionnaires', 'The form library includes behavioural health templates, such as the PHQ-9 depression screen.'],
        ['Prescribing with checks', 'Medications are searched and checked for interactions before they join the list.'],
        ['Video reviews', 'Zoom, Google Meet, Microsoft Teams or Webex, created from the booking.'],
      ],
    },
    depth: {
      kicker: 'Therapy, messages and access', h2: 'Therapy and review, each with its own timeline.',
      lede: 'Therapy notes, reviews and messages each have a place in the record. The patient can see what is theirs, and nothing more.',
      screen: 'dashboard',
      features: [
        ['Group psychotherapy', 'Group sessions are set up as their own service in the catalogue.'],
        ['Intake before arrival', 'Intake and consent are completed before the visit and kept by version.'],
        ['Secure messages', 'Messages between the practice and the patient stay inside the record.'],
        ['A portal patients use', 'Patients see their appointments, prescriptions, forms and records.'],
        ['Access by role', 'Front desk, clinician and administrator see what their role allows, and no more.'],
        ['Five languages', 'English, Spanish, French, German and Arabic.'],
      ],
    },
    trust: {
      h2: 'Every chart view is logged, and access follows role.',
      lede: 'Governance is part of the clinical work. The questions a board, an auditor or a patient will ask are answered from the record itself.',
      screen: 'audit',
      features: [
        ['An audit trail that records reads', 'Opening a chart leaves a trace, as well as changing one.'],
        ['Two-step sign-in', 'Authenticator-app verification at sign-in, enrolled from a QR code.'],
        ['Sealed backups', 'Backups are encrypted with AES-256-GCM before they leave the server.'],
      ],
    },
    plansNote: 'Solo psychiatrists usually start on Practice Essentials. Practices that run telehealth and the revenue cycle add Clinical Pro.',
    closeKicker: 'See one review, from booking to the audit log',
    closeH2: 'One review. One record. A trail for each view.',
    closeLede: 'Book a review, record the assessment and the plan, and see who opened the chart, all in one place.',
  },

  // ───────────────────────────────────────────────────────────── 7
  {
    slug: 'mental-health',
    audience: 'Mental health practitioners',
    kicker: 'For therapy and counselling practices',
    cover: { l1: 'Sessions that', l2: 'build over months,', l3: 'and get paid.', lede: 'Therapy is a relationship that runs for months. AureonCare keeps the intake, every session note, the messages and the account on one record, so the next session starts where the last one ended.' },
    prepared: 'Prepared for the <b>therapist or counsellor</b><br>and the <b>practice owner</b>',
    photos: { cover: 'Counsellor and client seated in a bright room, relaxed posture, both figures in soft focus', depth: 'Therapist with a notebook in a consulting room, plant and window in the background', close: 'Small counselling practice team, three people, smiling in a waiting area' },
    problem: {
      h2: 'Therapy notes and the account drift apart unless one record holds both.',
      paras: ['A therapist works from intake, session notes, the agreed goals and a running account of sessions, cancellations and payments. When those are kept in separate tools, a cancellation is missed and an invoice lags behind the sessions it covers.', 'AureonCare keeps them together. Cancellations, reminders and payments sit on the same record the therapist reads before the next session.'],
      pains: [
        ['Intake before the first session', 'Intake packets, consent and history are completed ahead of the visit and kept by version.'],
        ['Behavioural health forms', 'The form library includes behavioural health templates, such as the PHQ-9 depression screen.'],
        ['Cancellations that cost less', 'Reminders go by email or WhatsApp, and a waitlist offers the freed time to the next suitable patient.'],
        ['Group sessions', 'Group psychotherapy is set up as its own service, alongside individual sessions.'],
      ],
    },
    route: [
      ['01 · Scheduling', 'Booked', 'The session is booked from the public page, with the right length for the service.'],
      ['02 · Telehealth', 'Seen', 'The session is held by video or in person, from the same booking.'],
      ['03 · Clinical', 'Documented', 'The session note goes onto the chart, in order, with the goals beside it.'],
      ['04 · Messaging', 'Followed up', 'A secure message reaches the patient between sessions, inside the record.'],
      ['05 · Accounting', 'Paid', 'An invoice or a card payment posts to the patient’s account.'],
    ],
    fit: {
      kicker: 'Intake, sessions and reminders', h2: 'Intake, sessions and reminders in one place.',
      lede: 'The diary and the intake are the start of a therapeutic relationship. Both are kept in order, so the first session feels prepared.',
      screen: 'dashboard',
      features: [
        ['Session lengths that fit', 'Individual psychotherapy is set up in 30 and 50 minute services, each with its own length.'],
        ['Public booking', 'Patients choose a service and a free slot from the practice’s page, with no account needed.'],
        ['A waitlist', 'When a time frees up, the next suitable patient is offered it.'],
        ['Reminders and campaigns', 'Email and WhatsApp reminders, and a CRM pipeline that follows each enquiry.'],
        ['Video sessions', 'Zoom, Google Meet, Microsoft Teams or Webex, with the session created from the booking.'],
        ['Intake and consent', 'Forms are completed before the first session and kept by version.'],
      ],
    },
    depth: {
      kicker: 'Notes, messages and the account', h2: 'Notes, messages and the account, side by side.',
      lede: 'The therapist reads the history before the session, writes the note after it, and checks the account, from one record.',
      screen: 'chart',
      features: [
        ['A longitudinal chart', 'History, diagnoses, appointments and documents sit on one timeline the therapist can scan.'],
        ['Secure messages', 'Messages between sessions stay inside the record, not on a personal phone.'],
        ['A portal patients use', 'Patients see appointments, forms and records, and message the practice.'],
        ['Quotes and invoices', 'Sessions and packages are invoiced, with coupons tied to the patient.'],
        ['Card payments', 'Patients pay by card through Stripe, and the payment posts against its invoice.'],
        ['Five languages', 'English, Spanish, French, German and Arabic.'],
      ],
    },
    trust: {
      h2: 'Session notes are visible to the people who should see them.',
      lede: 'Session notes are among the most private records in healthcare. Access follows role, views are logged, and backups are sealed.',
      screen: 'audit',
      features: [
        ['An audit trail that records reads', 'Every view and change is logged with user, time and address.'],
        ['Access by role', 'The administrator sees the calendar and the account, and not the session notes, if the role is set that way.'],
        ['No lock-in', 'Records export as FHIR R4, so a client’s record can move with them.'],
      ],
    },
    plansNote: 'Solo therapists usually start on Practice Essentials. Group practices with telehealth and CRM follow-up add Clinical Pro.',
    closeKicker: 'Run a month of sessions in one record',
    closeH2: 'Intake, sessions, notes, account.',
    closeLede: 'Set up the session services, book a first session from the public page, and see the account on the same record.',
  },

  // ───────────────────────────────────────────────────────────── 8
  {
    slug: 'complementary-medicine',
    audience: 'Naturopathy, homeopathy, osteopathy and traditional Chinese medicine',
    kicker: 'For independent complementary practitioners',
    cover: { l1: 'Your practice,', l2: 'your patients,', l3: 'your stock.', lede: 'Complementary practitioners book, consult, sell courses of treatment and keep their own records. AureonCare brings those into one system, sized for an independent practice.' },
    prepared: 'Prepared for the <b>independent practitioner</b><br>or the <b>small clinic owner</b>',
    photos: { cover: 'Practitioner in a calm treatment room with natural wood and plants, speaking with a patient, soft light', depth: 'Practitioner preparing a remedy or herbal dispensary, labelled bottles in focus, clean hands', close: 'Small complementary clinic team, two or three people, relaxed and smiling in a reception area' },
    problem: {
      h2: 'Independent practitioners run the front desk, the stockroom and the accounts themselves.',
      paras: ['Naturopaths, homeopaths, osteopaths and TCM practitioners often work alone or in small teams. Each is the receptionist, the dispenser and the bookkeeper, and most patients pay directly.', 'AureonCare gives an independent practice the same record, booking and ledger that a larger clinic uses, without the staff to keep them in step.'],
      pains: [
        ['Consultations and courses', 'Services and follow-ups are set up from the catalogue, and a course can be sold as a package.'],
        ['Remedies you can account for', 'Stock is tracked by lot and expiry date, with low-stock alerts and purchase orders.'],
        ['Consent and intake', 'Intake questionnaires and consent forms are completed before the first consultation.'],
        ['Patients who come back', 'Reminders, a waitlist and campaigns keep the diary full between courses.'],
      ],
    },
    route: [
      ['01 · Scheduling', 'Booked', 'The first consultation is booked from your public page, with no account needed.'],
      ['02 · Consultation', 'Seen', 'The consultation is in person or by video, from the same booking.'],
      ['03 · Clinical', 'Recorded', 'The consultation notes and the intake go onto the patient’s record.'],
      ['04 · Billing', 'Packaged', 'A course of treatment is sold as a package, with the saving shown.'],
      ['05 · Accounting', 'Paid', 'Each payment is taken by card and posted to the ledger.'],
    ],
    fit: {
      kicker: 'Sell the course, keep the patient', h2: 'Sell the course of treatment, then keep the patient on it.',
      lede: 'For an independent practice, the course is the business. Packages, reminders and a public profile carry the patient from one course to the next.',
      screen: 'services',
      features: [
        ['Packages and promotions', 'A course is sold as a package, and time-limited promotions have their take-up tracked.'],
        ['A public practice profile', 'New patients find the practice, its services and its languages, and book from the profile.'],
        ['Booking with no account', 'Patients choose a service and a free slot without creating an account.'],
        ['Campaigns and reminders', 'Email and WhatsApp reminders and campaigns, to bring patients back.'],
        ['Quotes and card payments', 'A quote becomes an invoice, paid by card through Stripe.'],
        ['A portal patients use', 'Patients see their appointments and forms, and message the practice.'],
      ],
    },
    depth: {
      kicker: 'The stockroom and the books', h2: 'The stockroom and the books, in one system.',
      lede: 'Remedies, supplements and supplies are stock. Stock has lot numbers and expiry dates, and the ledger records what was sold and paid.',
      screen: 'accounting',
      features: [
        ['Stock by lot and expiry', 'Remedies and supplies are tracked by lot and expiry date, with low-stock alerts.'],
        ['Purchase orders', 'Stock is ordered from suppliers and followed through to receipt.'],
        ['A ledger for a small practice', 'Receivables, payables, bank reconciliation and financial statements, inside the practice system.'],
        ['Intake and consent', 'Forms are completed before the first consultation and kept by version.'],
        ['Video consultations', 'Consultations by Zoom, Google Meet, Microsoft Teams or Webex, from the booking.'],
        ['Five languages', 'English, Spanish, French, German and Arabic.'],
      ],
    },
    trust: {
      h2: 'Consent, records and privacy, under your control.',
      lede: 'Patients trust an independent practitioner with personal and health information. The practice decides who sees it, and records can leave in a standard format.',
      screen: 'audit',
      features: [
        ['An audit trail', 'Changes, exports and views of a record are logged with user, time and address.'],
        ['Sealed backups', 'Backups are encrypted with AES-256-GCM before they leave the server.'],
        ['No lock-in', 'Records export as FHIR R4, so a patient’s record can move if they change practitioner.'],
      ],
    },
    plansNote: 'Solo practitioners usually start on Practice Essentials. A small clinic with video consultations and CRM follow-up adds Clinical Pro.',
    closeKicker: 'Set up your first service and your first booking',
    closeH2: 'One course. One patient. One ledger.',
    closeLede: 'Publish a service, take a first booking from your profile, and sell the first course, all in one place.',
  },
];

module.exports = { AUDIENCES, SCREENS, PLANS };
