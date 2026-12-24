# AureonCare User Manual

**Version 1.7 - Updated December 2026**
**Modern Healthcare Practice Management System**

---

## Table of Contents

1. [Introduction](#1-introduction)
2. [Getting Started](#2-getting-started)
3. [User Roles & Permissions](#3-user-roles--permissions)
4. [Dashboard Overview](#4-dashboard-overview)
5. [Patient Management](#5-patient-management)
6. [Appointment Scheduling](#6-appointment-scheduling)
7. [Provider Management](#7-provider-management)
8. [Electronic Health Records (EHR)](#8-electronic-health-records-ehr)
9. [Prescriptions Management](#9-prescriptions-management)
10. [Diagnosis Management](#10-diagnosis-management)
11. [Telehealth Video Consultations](#11-telehealth-video-consultations)
12. [Laboratory Orders & Results](#12-laboratory-orders--results)
13. [Pharmacy Management](#13-pharmacy-management)
14. [Revenue Cycle Management](#14-revenue-cycle-management)
15. [Services, Packages and Promotions](#15-services-packages-and-promotions)
16. [Patient Portal](#16-patient-portal)
17. [Reports & Analytics](#17-reports--analytics)
18. [Notifications & Tasks](#18-notifications--tasks)
19. [Administration](#19-administration)
20. [Settings & Preferences](#20-settings--preferences)
21. [Troubleshooting & FAQs](#21-troubleshooting--faqs)
22. [Best Practices](#22-best-practices)
23. [Glossary](#23-glossary)
24. [Form Management](#24-form-management)
25. [Accounting](#25-accounting)
26. [Inventory Management](#26-inventory-management)
27. [Subscription Plans & Licensing](#27-subscription-plans--licensing)
28. [Secure Messaging](#28-secure-messaging)
29. [Mobile App](#29-mobile-app)
30. [Account Security](#30-account-security)
31. [Medical Camps](#31-medical-camps)
32. [Locations](#32-locations)
33. [Practice Setup Wizard](#33-practice-setup-wizard)
34. [AI Suite](#34-ai-suite)
35. [Practice Directory](#35-practice-directory)
36. [Working in Several Practices](#36-working-in-several-practices)
37. [Specialty Clinical Tools](#37-specialty-clinical-tools)
38. [Taking Payments](#38-taking-payments)
39. [Connected Services](#39-connected-services)
40. [Importing Data](#40-importing-data)
41. [File Security](#41-file-security)
42. [Privacy and Agreements](#42-privacy-and-agreements)

---

## 1. Introduction

### 1.1 About AureonCare

AureonCare is a comprehensive, enterprise-grade medical practice management platform designed to streamline healthcare operations, enhance patient care, and optimize revenue cycles. The system integrates multiple healthcare functions into a single, unified platform.

**Key Capabilities:**
- Electronic Health Records (EHR) management
- Appointment scheduling, waitlist, and public self-booking links
- Medical camps: outreach events run as a station pipeline
- Multi-site support with locations for clinics, camps, mobile and partner venues
- Specialty configuration with starter packs, and clinical tools that follow your specialty
- Optional AI assistance across 13 features, with your own provider key and mandatory human review
- Public practice directory with per-provider listing consent
- One account across several practices, with a practice switcher
- Claims and billing for insurers, and card payments, memberships and vouchers for patients
- Double-entry accounting and inventory management
- Custom form building with automated patient intake
- Telehealth video consultations across Zoom, Google Meet, Teams, and Webex
- Secure messaging between staff, and between the practice and its patients
- Patient portal for self-service
- Mobile app for iOS and Android (store listing in preparation)
- Laboratory and pharmacy management
- Reminders and notifications by email, SMS, WhatsApp and app
- FHIR support for exchanging records with other systems
- Multi-language support (5 languages: English, Spanish, French, German, Arabic)
- Two-factor authentication and enforced session timeouts
- Security and audit tools that support your HIPAA and GDPR duties
- Cloud, customer-cloud, and on-premises deployment

### 1.2 Who Should Use This Manual

This manual is designed for:
- **Healthcare Administrators** - Managing the entire system
- **Physicians/Providers** - Clinical care and patient management
- **Nurses** - Patient care support and documentation
- **Receptionists** - Patient intake and appointment scheduling
- **Billing Managers** - Revenue cycle and claims management
- **CRM Managers** - Patient engagement and communications
- **Patients** - Using the patient portal
- **IT Staff** - System configuration and maintenance

### 1.3 System Requirements

**For Healthcare Staff:**
- Modern web browser (Chrome, Firefox, Safari, Edge - latest versions)
- Internet connection (minimum 5 Mbps recommended)
- Screen resolution: 1280x720 or higher
- For telehealth: Webcam and microphone
- For two-factor authentication: an authenticator app on your phone

**For Patients:**
- Modern web browser or mobile device
- Internet connection
- Email address for portal access
- For telehealth: Webcam and microphone

**For the Mobile App:**
- iOS 15 or later, or Android 8 (API 26) or later
- Biometric hardware if you want Face ID / Touch ID / fingerprint unlock
- Notifications permission for appointment and message alerts

### 1.4 Conventions Used in This Manual

- **Bold text** - Important terms or UI elements
- `Code text` - Technical terms or data fields
- ⚠️ **Warning** - Important information to prevent errors
- 💡 **Tip** - Helpful suggestions and best practices
- ✅ **Note** - Additional information

### 1.5 What's New in Version 1.7 (December 2026)

**Scheduling**
- Recurring appointments, group sessions with a waitlist, and recall lists (Section 6)
- Online bookings by guests arrive as **requests** that you confirm
- Deposits, no-show fees and late-cancellation fees
- Patients can move their own visits; reminders by email, SMS, WhatsApp and app
- Overnight insurance checks for US practices

**Clinical**
- Vitals with trends in the chart, sick notes, shared group notes and visit recording for the AI scribe (Section 8)
- Printed and emailed prescriptions, typed-in medicines and printable lab requests (Sections 9 and 12)
- Tools by specialty: dental and gum charts, body chart with photos, imaging, outcome measures, psychotherapy notes, medication monitoring, meal plans, food diary, homeopathy and herbal formulas (Section 37)

**Payments and billing**
- Card payments through your own Stripe account, saved cards, autopay, card readers and Tap to Pay (Section 38)
- Memberships and gift vouchers
- Claims checked before they are sent, claim status, automatic ERA posting, and dental claims (Section 14)

**Administration**
- Two-factor authentication is **required in new practices**; accounts lock after 4 wrong passwords (Section 30)
- File security: every upload is scanned (Section 41)
- Importing patients, appointments, stock, services, suppliers and insurers (Section 40)
- SMS, WhatsApp, speech-to-text and European e-prescribing connections (Section 39)
- Data Processing Agreement, US Business Associate Agreement and 42 CFR Part 2 consents (Section 42)
- Free trial, free Listing plan, and extra providers or locations on any plan (Section 27)
- Clinic Settings is now called **Practice Settings**, with options to hide insurance and memberships

**Corrections to earlier editions**

Earlier versions of this manual described some screens that do not exist. This edition was checked against the application source code and removes them: keyboard shortcuts, refill requests, scheduled reports, merging patients, provider time-off requests, a system health page, switching between roles, entering lab results by value and resetting another person's 2FA.

### 1.6 What's New in Version 1.6 (November 2026)

**Major New Features:**

🆕 **AI Suite**
- Twelve AI features you switch on or off individually, per practice
- **Bring your own key** — Anthropic Claude, OpenAI, Azure OpenAI, Google Gemini, Mistral AI (EU), or an offline/self-hosted model
- A BAA or DPA confirmation is required before patient data may go to a cloud provider
- **Patient identifiers are replaced with placeholders before anything is sent**, and restored on the way back
- **Every AI output is a draft.** A named reviewer must accept, edit or reject it; clinical features require clinician sign-off
- Cost guidance per use and per month, with usage and limits visible
- AI drafts push straight into the chart: medications to Prescriptions, tests to Lab Orders, SOAP text and codes onto the note
- See Section 34

🆕 **Practice Directory**
- Publish a plain public page for your practice — name, about, contact, specialties, locations, photos, and providers who consented
- Three visibility levels: **Off**, **Link only**, **Searchable**
- Providers opt in individually and choose exactly what is listed; an administrator can never list someone who has not consented
- Public one-box search at **/find** — by specialty, place or name, typo-tolerant, with neutral ranking and no paid placement
- Searches are never logged and never appear in the address bar
- No reviews, no patient data, no third-party scripts
- See Section 35

🆕 **Working in Several Practices**
- One person can now belong to more than one practice
- A **practice switcher** in the top bar moves you between them
- Your role, your data and your session timeout are those of the practice you are currently in
- Administrators manage a shared colleague's role in their own practice only — they cannot change the person's account
- Removing someone's membership ends their sessions in that practice immediately
- See Section 36

🆕 **Invitations Replace Self-Registration**
- The "Register here" link and the old self-registration routes have been removed
- Staff and patients now join by invitation only
- **Patient portal invitations:** staff invite a patient already on file; the patient opens a one-time link, chooses a password or continues with Google or Microsoft, and lands in the portal signed in, tied to their existing chart — no duplicate records
- Only the patient ever chooses their own password
- Staff invitations now support Microsoft as well as Google
- Invitation emails are branded

🆕 **Short Links and QR Codes**
- Links sent or shared are shortened on AureonCare's own domain (`/s/<code>`), never a third-party shortener — invitation and reset links carry sign-in tokens
- A **QR code** button appears wherever a link is handed to someone:
  - Provider online-booking links
  - The telehealth meeting link on an appointment
  - Staff and patient invitation links
- Download as PNG, print, or copy
- Booking QR codes use a link that does not expire, so a printed code keeps working

🆕 **WhatsApp Message Templates**
- Pre-approved templates so messages can be sent outside WhatsApp's 24-hour reply window
- A QR code is attached to messages that carry a short link

🆕 **Fine-Grained Permissions**
- One permissions screen covering every module, replacing the separate Inventory and Accounts grids
- Per-module permissions now actually take effect — the two grids that existed before were never read by anything
- Create Custom Role simplified to a name-only form

🆕 **Specialty Packs for 36 Specialties**
- Starter content packs now cover all 36 top-level specialties, up from four

🆕 **Session Fixes**
- Your session resumes properly on reload
- Sign-out now genuinely ends the session rather than only clearing the screen
- Multiple browser tabs stay in step with each other

🆕 **Smaller Improvements**
- Claims, pre-authorisations and lab orders are numbered on the server, in sequence
- Camp attendees receive sequential MRNs on promotion
- Subscription changes are audited and prorated
- Vendor integrations are configured per practice; Stripe is managed by the platform
- The booking form defaults the doctor and patient, both still changeable
- The Diagnosis form is reordered to follow the order of a visit
- Buttons show a busy state on login, offerings and twelve other forms
- Inventory, Accounts and Audit Log screens translated

### 1.7 What's New in Version 1.5 (October 2026)

**Major New Features:**

🆕 **Medical Camps**
- Run time-boxed outreach events at venues your practice does not own
- Four working screens: **Camp Planning**, **Registration Desk**, **Station Board**, **Camp Outcomes**
- A camp runs as a station pipeline rather than a slot calendar
- Walk-in registration captures just a name, phone number and age — no MRN required
- Promote a registration to a full patient record when you choose, with duplicate matching
- Live queue lengths and waiting times per station
- Sponsor reporting that cannot leak individual identities
- Available on Clinical Pro and above
- See Section 31

🆕 **Locations**
- Sites are now a first-class entity rather than one implied clinic
- Four types: **Clinic**, **Camp**, **Mobile**, **Partner**
- Supports multi-branch practices, departments, and anything held off-site
- Appointments, stock movements, provider availability and working hours can each carry a location
- Exactly one site is marked primary
- Removing a site never deletes clinical or stock history
- See Section 32

🆕 **Practice Setup Wizard**
- Six-step wizard that configures a new practice for what it actually does
- Steps: Profile → Specialty → Services → Providers → Forms → Review
- Specialty packs available for **Behavioural Health**, **Dentistry**, **Ophthalmology** and **Paediatrics**
- A pack seeds starter services, forms and terminology
- A pack **never overwrites anything you have edited** — it reports a conflict instead
- Specialty only ever narrows the menu; administrators can pin any module back
- See Section 33

🆕 **Booking by Specialty**
- Patients booking an appointment can now filter providers by specialty
- Free-text search across provider name and specialty
- Specialty options come from the providers actually on staff, so they cannot go stale

🆕 **Restore Now Asks First**
- Restoring a backup previously ran the moment you chose a file — no prompt, no undo
- Both restore paths now confirm first
- The file is read **before** you are asked, so the prompt tells you when the backup was taken, how many records it holds, and across how many tables
- A malformed file is rejected outright rather than after you have agreed
- Confirmation text is translated across all supported locales

🆕 **Backup and Restore Scoped to Your Practice**
- Backup and restore now operate only on your own practice's data
- A restore no longer touches tables shared across practices

🆕 **Form Fixes**
- Fixed 18 form fields that displayed a label with no input box
- Submissions now record the exact template version the patient filled in, so a later template edit never changes what someone answered
- Five specialty form templates moved into their matching specialty packs

🆕 **Clearer Error Messages**
- An account not linked to a practice is now told why it sees no providers
- A provider list that fails to load says so, rather than appearing empty
- Sign-in through Google or Microsoft reports why an authorisation was rejected
- Provider search is reachable before you pick a date

### 1.8 What's New in Version 1.4 (September 2026)

**Major New Features:**

🆕 **Secure Messaging**
- Threaded conversations between colleagues, and between the practice and its patients
- One shared inbox at **Patients → Engagement → Messages**
- Patients reply from a **Messages** tab in the Patient Portal
- Unread count shown on the message icon in the header
- Attach documents to a message and file them straight into the patient's chart
- Message bodies and attachments are encrypted before they are stored
- See Section 28

🆕 **Native Mobile App (iOS & Android)**
- Real native apps, not a wrapped website
- Separate experiences for staff and for patients, chosen automatically at sign-in
- Biometric unlock (Face ID, Touch ID, fingerprint)
- Push notifications
- Capture a photo directly into a message
- Layout adapts live between phone and tablet — tablets get a list-and-detail split view
- Tablet-only tabs for encounter capture, orders, and revenue cycle
- See Section 29

🆕 **Two-Factor Authentication (2FA)**
- Time-based one-time codes (TOTP) from any authenticator app
- Enrol by scanning a QR code, or by typing the setup key
- Ten single-use recovery codes issued when you enrol
- Turning 2FA off requires both your password and a current code
- Administrators can require 2FA for everyone in the practice
- See Section 30

🆕 **Enforced Session Timeout**
- Idle sessions now expire for real, checked on the server
- Measured from your last action, not from when you signed in — working continuously will not sign you out mid-note
- Timeout length is set by your administrator

🆕 **Self-Service Practice Signup**
- New practices can sign up at `/signup` without contacting sales
- Pick a plan, enter details, apply a coupon if you have one, and pay through Stripe Checkout
- Your workspace is created once payment succeeds
- Card details never touch AureonCare

🆕 **Join Your Practice by Email Domain**
- A practice can claim a domain it controls and prove it with a DNS record
- Colleagues then sign up with their work email — no invitation needed
- New joiners land in a pending-approval queue for an administrator to accept
- Self-serve joiners are never given administrator rights

🆕 **Subscription Plans in Settings**
- **Settings → Plans** is now live and administrator-only
- Switch plan from **Settings → Subscription Plans**; the new price is billed from the next billing period (no part-month charge)
- Larger plans apply at once; smaller plans start with the next period and can be cancelled until then
- Every switch is recorded for AureonCare's tenant management

🆕 **Diagnoses Moved to Clinical**
- Diagnosis management now lives under **Clinical → Diagnosis** rather than Patients
- Standalone diagnosis form gained a patient picker

🆕 **Document Upload Review Queue**
- Documents arriving from patients queue for staff review before filing
- Review, accept, or reject from one screen

🆕 **Stronger Account Protection**
- Minimum password length raised to 12 characters, with mixed character types
- Sign-in no longer reveals whether an email address is registered
- Sessions are held in a protected browser cookie that scripts cannot read
- Google and Microsoft sign-in moved to a more secure exchange handled by the server

🆕 **Expanded Audit Trail**
- Record *reads* are now logged, so "who opened this chart" has an answer
- Audit entries can no longer be edited or deleted, by anyone
- Entries record what was accessed, never the data returned

🆕 **Encrypted Backups**
- Backups containing patient data are encrypted before they leave your infrastructure

🆕 **Training Video Library**
- A published library of short how-to videos covering front desk, clinical, finance, and administration workflows
- Linked from the in-app help drawer

### 1.9 What's New in Version 1.3 (August 2026)

**Major New Features:**

🆕 **Three-Pane Application Shell**
- The platform is reorganised around a three-pane workspace layout
- **Pane 1 — Workspace groups:** Home, Scheduling, Patients, Clinical, Billing, Operations, Growth, Insights, Settings
- **Pane 2 — Modules:** the modules and sub-modules inside the active group
- **Pane 3 — Content:** the module view itself
- Breadcrumb trail shows your position across all three panes
- Every module from earlier versions is still reachable — nothing was removed
- Home collapses to a single pane so the dashboard fills the content area
- See Section 2.4 for the full navigation map

🆕 **Accounting Module** (Operations)
- Double-entry accounting built into the platform
- Chart of Accounts, Journal Entries, Receivables, Payables
- Bank reconciliation and financial statements
- Ties directly to Revenue Cycle payments and Inventory purchase orders
- See Section 25

🆕 **Inventory Management** (Operations)
- Track items, stock levels, and reorder points
- Purchase orders and supplier management
- Item categories and stock movement history
- Low-stock alerts routed through the notification system
- See Section 26

🆕 **Form Management** (Patients)
- Build and version custom forms from a template library
- Default intake forms trigger automatically on patient registration
- Patients complete assigned forms in the Patient Portal
- Submission tracking with a full form audit trail
- See Section 24

🆕 **Expanded Telehealth Providers**
- Zoom, Google Meet, Microsoft Teams, and Webex are all supported
- Per-patient telehealth preference is honoured when scheduling
- OAuth connection and token refresh handled per provider in Settings → Integrations
- Zoom Marketplace compliance: consent dialogs, recording indicator, Active Apps Notifier

🆕 **Public Booking Links**
- Share a public self-scheduling link at `/book/<practice-slug>`
- Patients book without an account; no login required
- Prices display in the practice's configured currency
- Bookings flow into the normal appointment queue

🆕 **Centralised Notification System**
- Email (SMTP) and WhatsApp notifications across all modules
- Notifies patients, providers, and admins on the events that matter
- Patients opt in to WhatsApp; providers and admins use the number on record
- Notification failures never block the underlying action

🆕 **Stripe Payment Integration**
- Card payments processed through Stripe
- Webhook handler keeps payment status in sync automatically
- Stripe credentials configured in Settings → Integrations

🆕 **Subscription Tiers & License Keys**
- Four tiers: **Practice Essentials**, **Clinical Pro**, **Enterprise**, **On-Premises**
- Module access is gated by tier *and* by role — both must permit access
- License key generation, activation, and revocation for on-premises deployments
- Seat limits on providers, users, and patients
- See Section 27

🆕 **Rebuilt Reports Module**
- Reports reorganised into categories under Insights
- Custom report builder for ad-hoc queries
- Consistent export to PDF, Excel, and CSV

🆕 **Security Hardening**
- JWT-based authentication issued at login and verified on every API call
- All user, clinical, and admin endpoints require authentication
- Session state moved from `localStorage` to `sessionStorage`
- Patient portal: rate limiting and account lockout on repeated failed logins
- Portal session tokens hashed at rest and bound to the patient
- Social login tokens validated server-side before an account is created
- Clickjacking protections added

🆕 **Patient Portal Enhancements**
- The portal is now the patient's Home workspace
- Assigned forms appear directly in the portal
- Dated patient record uploads with cloud storage sync
- Appointment, diagnosis, prescription, and record views reorganised

🆕 **FHIR Tracking & Calendar Sync**
- FHIR resource tracking restored under Clinical
- Provider calendar synchronisation re-enabled

🆕 **Deployment Options**
- Docker and Helm charts for self-hosted installs
- CI/CD pipelines and an automated update agent
- Supports cloud, customer-cloud, and on-premises deployment

### 1.10 What's New in Version 1.2 (January 2026)

**Major New Features:**

🆕 **Universal Search**
- Powerful global search across all modules (Patients, Providers, Appointments, etc.)
- Click search results to instantly navigate to detailed views
- Search by name, MRN, phone, email, diagnosis, medication, and more
- Results show relevant context and entity type
- Real-time search as you type
- Available from any page via search icon in header

🆕 **Comprehensive Data Archiving System**
- Automated data archiving to separate archive database
- Configurable archiving rules by data age and module
- Support for 14 modules: Patients, Appointments, Medical Records, Prescriptions, and more
- Manual and scheduled archiving options
- Browse and search archived data
- Restore archived records when needed
- Compliance with data retention policies
- Archive size tracking and management

🆕 **Complete Audit Logging**
- Track all user actions across the system
- Comprehensive audit trail for compliance (HIPAA, SOX, etc.)
- Log captures: user, action, entity type, timestamp, IP address, changes made
- View audit logs in Administration > Audit Logs tab
- Filter by date range, user, action type, entity type
- Export audit logs for compliance reporting
- Automatic retention and archiving of audit logs

🆕 **SOAP Notes in Diagnosis Management**
- Added SOAP Notes field to diagnosis form
- Document Subjective, Objective, Assessment, Plan
- Structured clinical documentation
- Better quality of care tracking
- Supports medical necessity documentation

🆕 **Enhanced Patient Registration**
- Allergies field added to patient form
- Past Medical History (PMH) field
- Family History field
- Comprehensive patient medical background capture
- Better clinical decision support

🆕 **Expanded Roles & Permissions**
- Now supports all 14 modules in permission system
- Granular access control: View, Create, Edit, Delete
- Modules: Patients, Appointments, Providers, EHR, Prescriptions, Diagnoses, Lab Orders, Telehealth, RCM, Pharmacy, Offerings, CRM, Administration, Reports
- Custom role creation with specific permissions
- Enhanced security and access control

🆕 **Cloud Backup Integration**
- OAuth integration for Google Drive backup
- OAuth integration for OneDrive backup
- Secure cloud storage for automated backups
- Easy reconfiguration and provider switching
- Backup status monitoring

🆕 **Inline Form Experience**
- User management now uses full-screen inline forms (no modals)
- Role management with inline forms
- Better UX for complex data entry
- Improved accessibility and mobile experience

🆕 **Language Selection in User Profile**
- Users can select preferred language in their profile
- Automatic language switching on login
- Supported languages: English, Spanish, French, German, Arabic
- Enhanced localization support

🆕 **Themed Modals and Confirmations**
- Replace browser confirm/alert popups with themed modals
- Consistent design across all confirmation dialogs
- Better visual feedback for user actions
- Improved accessibility

🆕 **Comprehensive Help & Documentation System**
- Interactive in-app help drawer accessible from any page
- AI-powered assistant for contextual help
- 9 comprehensive documentation guides covering all major features:
  - Clinical Notes & SOAP documentation
  - Vital signs recording and management
  - Telehealth video consultations
  - Insurance claims management
  - Payment processing and collections
  - Reports and analytics
  - User management and permissions
  - Practice settings configuration
  - Common issues troubleshooting
- Publicly accessible documentation website (no login required)
- Professional styling matching main AureonCare theme
- Search functionality across all help articles
- Step-by-step instructions with tables, lists, and best practices
- Contextual help based on current module
- Quick access via Help icon in header or ?help=true URL parameter

### 1.11 What's New in Version 1.1 (December 2025)

**Previous Enhancements:**

🆕 **Waitlist Management Integration**
- Waitlist now fully integrated into Practice Management module
- Access via **Practice Management > Waitlist** tab
- Unified workflow for appointments and waitlist
- Enhanced status tracking and priority management
- Auto-notification for available slots

🆕 **Advanced Lab Order System**
- CPT code multiselect dropdown (80+ common lab tests)
- Support for recurring and future lab orders
- Collection method specification (clinic vs. lab collect)
- Result recipient multiselect
- Print functionality for professional lab orders
- Lab Orders tab in Patient History

🆕 **Enhanced ePrescribe Workflow**
- Edit mode support in ePrescribe modal
- Medication name prefilled when editing
- Step-by-step guided workflow
- Smart context retention across steps
- Improved user experience for prescription management

🆕 **Diagnosis-Prescription Linking**
- Link prescriptions directly to diagnoses
- Better clinical documentation
- View associated prescriptions per diagnosis
- Enhanced quality tracking and reporting

🆕 **Modern UI Improvements**
- Toggle switches replace checkboxes throughout system
- Better visual indicators (ON/OFF states)
- More accessible and touch-friendly interface
- Consistent with modern design patterns
- Improved forms in Pharmacy and Laboratory modules

🆕 **Pharmacy & Laboratory Management**
- Comprehensive pharmacy directory with enhanced fields
- Laboratory facility management with toggle switches
- Detailed service feature tracking
- Integration settings for HL7/FHIR
- Operating hours and contact management

🆕 **User Experience Enhancements**
- Action confirmation popups on all forms
- Read-only patient field in diagnosis form (auto-populated from context)
- Improved CRM card count refresh
- Better error handling and validation
- Enhanced appointment display (showing only today or later)

---

## 2. Getting Started

### 2.1 Signing In

Staff and patients sign in on the same page.

1. Open the AureonCare address your practice gave you
2. Enter your **Email Address** and **Password**
3. Click **Sign In**, or choose **Google** or **Microsoft** under *Or continue with*
4. If two-factor authentication is on, enter the 6-digit code from your authenticator app, or one of your recovery codes
5. If you belong to more than one practice, choose where you are working under **Which practice are you working in?**

Patients land in their patient portal. Staff land on the dashboard.

**Other links on the page:** *Find a practice* (public search), *Start a subscription* (a new practice) and *Forgot password?*

**Forgotten password**

1. Click **Forgot password?**
2. Enter your email address and click **Send Reset Link**
3. Open the link in the email within **1 hour**
4. Choose a new password that meets the rules below

| What you see | What it means | What to do |
|---|---|---|
| Wrong email or password | The combination was not accepted. The message is the same whether or not the address is registered | Check both and try again |
| Too many wrong passwords | The account locks after **4** wrong tries | Wait **15 minutes**, reset your password, or ask an administrator to click **Unlock** |
| Set up two-factor authentication | Your practice requires a code from your phone | Follow the steps on screen |
| Waiting for approval | You joined with a work email address and nobody has accepted you yet | Ask your administrator |
| Signed out after inactivity | You were idle longer than your practice allows (30 minutes unless changed) | Sign in again |

### 2.2 Password Rules

A password needs at least **12 characters**, with an upper-case letter, a lower-case letter, a number and a special character. Passwords known from public data breaches are refused.

### 2.3 Getting an Account

There is no open registration page. There are five ways in:

| You are | How you get an account |
|---|---|
| **Staff, invited** | An administrator sends an invitation from **Settings → User Management**. Open the link and set a password, or continue with Google or Microsoft |
| **Staff, with a work email** | If your practice has verified its email domain, open the **Join your practice** page (`/join`) and enter your work address. An administrator may need to approve you |
| **Staff, from the practice's public page** | Click **Work here? Ask to join**, confirm your email address, and wait for an administrator to approve the request |
| **Patient** | The practice clicks **Invite to portal** on your record. The emailed link works once, for 14 days |
| **A new practice** | Go to `/signup`. Start a free trial without a card, subscribe straight away, or create a free listing |

💡 **Tip:** If you already use AureonCare at another practice, accept the invitation with your **existing** password. The new practice is added to the same account.

### 2.4 Starting a New Practice

1. Go to `/signup` and choose a plan
2. Enter the practice name, your name, your work email, a password and the country
3. US practices also read and accept the **Business Associate Agreement**
4. Optional: tick the box to add **sample patients, appointments, services and stock**. You can remove them at any time
5. Optional: apply a coupon code
6. Click **Start free trial**, **Subscribe now** or **Create my free listing**
7. For a trial or a free listing, open the link in the confirmation email. It works once, for 24 hours

Two-factor authentication is **required** in every new practice. You set it up the first time you sign in, so have your phone with you.

When a trial ends without a subscription the workspace becomes read-only until you subscribe. Nothing is deleted.

### 2.5 How Sessions Behave

- Reloading the page keeps you signed in; closing the browser signs you out
- The inactivity limit is measured from your **last action**, so continuous work is never interrupted. It is 30 minutes unless your administrator sets another value
- **Logout** ends the session on the server, not just on the screen
- If you sign out or change person in one tab, the other AureonCare tabs return to the sign-in page

⚠️ **Warning:** Unsaved text in an open form is lost when a session ends. Save long notes as you go.

### 2.6 Finding Your Way Around

The screen has three panes:

| Pane | What it holds |
|---|---|
| **1. Workspaces** | Home, Scheduling, Patients, Clinical, Billing, Operations, Growth, Insights, Settings |
| **2. Modules** | The screens inside the workspace you selected |
| **3. Content** | The screen you are working in |

The **top bar** holds search, messages, notifications, help, light and dark mode, the language menu, the practice switcher (if you belong to several practices) and your profile menu with **Logout**. The round **AI assistant** button can be dragged to wherever it is out of your way.

💡 **Tip:** If a screen is missing, one of these is the reason: your **plan** does not include it, your **role** does not allow it, your **specialty** does not use it, or it does not apply in your **country**.

### 2.7 Navigation Map

| Workspace | Screens |
|---|---|
| **Home** | Dashboard |
| **Scheduling** | Calendar, Appointments, Group Sessions*, Waitlist, Recalls, Insurance checks (US), Medical Camps, Provider Scheduling, Appointment Types |
| **Patients** | Patient Records, Patient History, Patient Intake, Form Templates, Form Submissions, Form Audit Log, Messages, Patient Portal |
| **Clinical** | Telehealth, Diagnoses, Medication monitoring*, Remedy library*, Repertory*, Herbal library*, Pharmacies, Laboratories, FHIR Resources, FHIR Tracking |
| **Billing** | Claims, Pre-Authorizations, Payments, Payment Postings, Denials, Quotes & Invoices, Memberships, Gift vouchers, Insurance Payers |
| **Operations** | Accounting (Overview, Chart of Accounts, Journal, Receivables, Payables, Reconciliation, Statements); Inventory (Overview, Items, Stock, Purchase Orders, Suppliers, Categories) |
| **Growth** | CRM Overview, Campaigns, Services, Packages, Categories, Promotions, Statistics |
| **Insights** | Reports by category, Custom Report |
| **Settings: mine** | My notifications, My preferences |
| **Settings: practice** | Practice Settings, Practice Setup, Practice Profile, Locations, Working Hours, Appointment Settings |
| **Settings: access and security** | User Management, Roles & Permissions, Team access & security, File security |
| **Settings: billing and agreements** | Subscription Plans, Card payments, Data processing agreement, Business Associate Agreement (US) |
| **Settings: system** | Integrations, WhatsApp, SMS reminders, Speech-to-text, E-prescribing (Europe), Telehealth Setup, Import Data, Backup & Restore, Archive Management, Audit Logs |

\* Shown only for the specialties that use it. **Practice Settings** was called Clinic Settings before version 1.7.

### 2.8 Searching Everything

1. Click the **search** icon in the top bar
2. Type at least **2 characters**. Results appear as you type
3. Click a result to open it

Search covers patients, appointments, providers, claims, pre-authorizations, denials, payments, prescriptions, lab orders, diagnoses, tasks, services, campaigns, quotes, invoices and coupons.

### 2.9 Getting Help Inside the App

Click the **?** icon in the top bar:

- **Ask AI** answers questions about using AureonCare
- **Search** finds articles by keyword
- **This Page** shows help for the screen you are on
- **Browse** lists every topic

The same help is public at `/docs`. No sign-in is needed, so you can share a page with a colleague or a patient.

---

## 3. User Roles & Permissions

### 3.1 Understanding Roles

AureonCare uses a Role-Based Access Control (RBAC) system with 8 predefined roles:

#### 3.1.1 Administrator
**Full system access for practice managers and IT staff**

**Permissions:**
- All system permissions
- User management (create, edit, delete users)
- Role management (assign roles, manage permissions)
- Subscription plan management
- Organization settings configuration
- System-wide reports and analytics

**Typical Users:** Practice administrators, IT managers, system administrators

**Key Responsibilities:**
- Configure clinic settings
- Manage user accounts and roles
- Monitor system usage
- Handle subscription and billing
- Ensure data security and compliance

#### 3.1.2 Doctor/Provider
**Clinical staff providing patient care**

**Permissions:**
- View, create, edit patient records
- Manage appointments
- Create and update medical records
- Prescribe medications
- Create diagnoses
- Conduct telehealth sessions
- Order lab tests
- View reports and analytics
- Access EHR system

**Typical Users:** Physicians, specialists, nurse practitioners

**Key Responsibilities:**
- Provide patient care
- Document clinical encounters
- Review lab results
- Manage prescriptions
- Conduct video consultations

#### 3.1.3 Patient
**Patients accessing their own health information**

**Permissions:**
- View own appointments
- Book new appointments
- View own medical records
- View prescriptions
- View diagnoses
- Access patient portal
- Manage profile
- Join telehealth sessions

**Typical Users:** Patients registered in the system

**Key Responsibilities:**
- Keep personal information up to date
- Attend scheduled appointments
- Follow treatment plans
- Communicate with care team

#### 3.1.4 Nurse
**Nursing staff supporting patient care**

**Permissions:**
- View and edit patient records
- Manage appointments
- Update medical records
- View prescriptions and diagnoses
- Record vital signs
- Assist with telehealth sessions
- View lab results

**Typical Users:** Registered nurses, licensed practical nurses, medical assistants

**Key Responsibilities:**
- Patient intake and triage
- Vital signs documentation
- Medication administration tracking
- Patient education
- Clinical documentation support

#### 3.1.5 Receptionist
**Front desk staff managing patient flow**

**Permissions:**
- Create and edit patient records
- Schedule, reschedule, cancel appointments
- Manage waitlist
- Check-in patients
- View appointment calendar
- Update patient contact information
- Manage patient demographics

**Typical Users:** Front desk staff, schedulers, patient coordinators

**Key Responsibilities:**
- Patient registration and check-in
- Appointment scheduling
- Insurance information collection
- Phone call management
- Waitlist coordination

#### 3.1.6 Billing Manager
**Financial staff managing revenue cycle**

**Permissions:**
- Full access to billing and claims
- Create and manage claims
- Process payments
- Manage insurance payers
- View financial reports
- Access revenue analytics
- Export financial data

**Typical Users:** Billing specialists, revenue cycle managers, accountants

**Key Responsibilities:**
- Claims submission and tracking
- Payment processing
- Insurance verification
- Denial management
- Financial reporting
- Revenue cycle optimization

#### 3.1.7 CRM Manager
**Staff managing patient engagement and communications**

**Permissions:**
- Full CRM access
- View patient communications history
- Manage marketing campaigns
- Create healthcare offerings
- View engagement reports
- Manage patient relationships

**Typical Users:** Marketing staff, patient engagement coordinators

**Key Responsibilities:**
- Patient outreach and engagement
- Marketing campaign management
- Patient satisfaction tracking
- Communication coordination
- Relationship management

#### 3.1.8 Staff
**General staff with limited access**

**Permissions:**
- Basic view access
- Limited patient information access
- View appointments
- Basic reporting

**Typical Users:** Interns, temporary staff, support personnel

**Key Responsibilities:**
- Varies based on specific needs
- Support role activities

### 3.2 One Role per Practice

A person has one role in each practice. If someone does two jobs, create a custom role with the permissions of both. Someone who works in several practices can have a different role in each (Section 36).

### 3.3 Custom Roles

Administrators create roles and set their permissions in **Settings → Roles & Permissions**. See Section 19.2.

---

## 4. Dashboard Overview

### 4.1 Your Dashboard

The dashboard is the first screen staff see. What it shows depends on your role and plan.

- **Summary cards** for appointments, patients, revenue and tasks. Click one to open the list behind it
- **Quick Actions** for the things you do most, such as a new appointment, patient or diagnosis
- **Upcoming appointments** and **pending tasks**
- **Approvals pending**, only when patients have uploaded documents that need a review

### 4.2 Queues That Appear When Something Is Waiting

Some work shows itself only when there is something to do:

| Queue | Where | What to do |
|---|---|---|
| **Uploads to review** | Dashboard card and top bar | Open each patient document, then **Accept** or **Reject** |
| **Booking requests** | Above the calendar | Confirm who a guest booking is for, or decline it |
| **Sick note requests** | Above the calendar | Issue a note, or decline with a reason |
| **AI drafts** | Your notifications | Accept, edit or reject |

### 4.3 The Dashboard on a Free Listing

A practice on the free **Listing** plan sees a smaller home screen: its public page, booking requests, confirmed bookings, and a button to see the paid plans.

---

## 5. Patient Management

### 5.1 Registering a Patient

1. Go to **Patients → Patient Records**
2. Click **New Patient**
3. Fill in the sections:

| Section | Fields |
|---|---|
| **Personal Information** | First name, last name, date of birth, gender |
| **Contact Information** | Phone, email, address, city, state, ZIP code |
| **Insurance Information** | Insurance payer, provider name, insurance ID |
| **Emergency Contact** | Name and phone |
| **Medical History** | Allergies, past medical history, family history |
| **Additional Forms to Send** | Extra forms for this patient. Default intake forms are always included |

4. Click **Add Patient**

The medical record number (MRN) is given automatically.

💡 **Tip:** Add the email address straight away. Without it you cannot invite the patient to the portal or send reminders.

### 5.2 Finding a Patient

- **Patients → Patient Records:** search by name, MRN, email or phone
- **Search icon in the top bar:** finds patients along with everything else

Search before you register someone. There is no tool for merging two records, so avoiding duplicates matters.

### 5.3 The Patient Chart

Open a patient from **Patient Records** or **Patient History**. The tabs you see depend on your specialty and your practice options.

| Tab | Who sees it |
|---|---|
| **Overview** with vitals, history and medicines | Everyone with chart access |
| **Records, Diagnoses, Prescriptions, Lab Orders, Appointments, Sick Notes** | Everyone with chart access |
| **Insurance** | Practices that accept insurance |
| **Membership** | Practices that sell memberships |
| **42 CFR Part 2** | US substance use disorder programs |
| **Dental Chart, Gum Chart** | Dental specialties |
| **Body Chart** | Dermatology, physiotherapy, chiropractic, osteopathy and similar |
| **Imaging** | Dental, musculoskeletal and radiology specialties |
| **Outcome Measures** | Mental health, general practice, musculoskeletal and others |
| **Psychotherapy Notes, Monitoring** | Mental health; monitoring is psychiatry only |
| **Meal Plans** and food diary | Nutrition |
| **Remedies** | Homeopathy |
| **Herbal formulas** | Complementary medicine |

To change details, click **Edit Patient Chart**.

### 5.4 Inviting a Patient to the Portal

1. Open the patient's record and find **Patient portal**
2. Click **Invite to portal**. The patient needs an email address on file
3. The patient opens the link (it works once, for 14 days) and sets a password or continues with Google or Microsoft

The panel shows *Not invited yet*, *Invited* or *Portal active*. You can **Re-send** or **Withdraw** an invitation, or let the patient scan its QR code. If the patient locks themselves out, click **Unlock now**.

✅ **Note:** Staff never see or set a patient's password.

### 5.5 Reviewing Documents Patients Send

1. Open the **Approvals pending** card or the review icon in the top bar
2. Open the document
3. Click **Accept** to file it in the chart, or **Reject**

Every file is scanned before anyone can open it. See File Security.

### 5.6 Sick Notes

Only a doctor or nurse can issue a sick note. Other staff can print or email existing ones.

1. Open the patient's **Sick Notes** tab and click **Issue sick note**
2. Choose the advice: **Not fit**, or **May be fit, with adjustments**
3. Enter the dates. Leave the condition blank to print *A medical condition*
4. Click **Issue**, then **Print** or **Email**

**When a patient asks for one:** requests from the portal or the app appear above the calendar and on the patient's Sick Notes tab. Click **Issue from request**, or **Decline** with a reason the patient will see.

To correct a mistake, **Void** the note with a reason and issue a new one.

⚠️ **Warning:** The patient hands this note to an employer or school. Only write a diagnosis they have agreed to share.

---

## 6. Appointment Scheduling

### 6.1 Booking an Appointment

1. Go to **Scheduling → Calendar** and click **New Appointment**
2. Choose the **Patient** and the **Provider**
3. Choose the **Appointment Type**, and a **Service/Offering** if you use them
4. Set the **Date**, **Time** and **Duration**
5. Add the **Reason for Visit** and any notes
6. Click **Schedule Appointment**

If the time clashes with another appointment you see **Scheduling Conflict**. Click **Choose Different Time**.

### 6.2 Booking a Course of Sessions

1. Start a new appointment as above
2. Tick **Repeat (course of sessions)**
3. Choose how often: every so many days, weeks (on the days you pick) or months
4. End the series after a **Number of sessions** or on a **Last date**
5. Save

Sessions that clash with existing appointments are skipped and listed, so you can book those by hand. Each session is its own appointment with its own reminder, so you change or cancel them one at a time.

### 6.3 Calendar and List

| View | Use it for |
|---|---|
| **Calendar, Day** | One day, hour by hour |
| **Calendar, Week** | Seven days at a glance |
| **List** | Finding appointments by patient, status or type with **Filters** |

From the list you can **View**, **Edit**, **Delete** or start a telehealth session.

### 6.4 Changing or Cancelling

1. Open the appointment and click **Edit**
2. Change the date, time, provider or type, or set the **Status** to Scheduled, Confirmed, Completed or Cancelled
3. Click **Save Changes**

Cancel rather than delete. A cancelled appointment stays in the history; a deleted one does not.

If the change raises a deposit or a fee, AureonCare tells you straight away.

### 6.5 Booking Requests from the Public Page

When someone books online **without signing in**, the booking is a **request**. The time is held, but no patient record is touched.

1. Open **Booking requests** above the calendar
2. Check the name and contact details. *Same email as patient* points out a likely match
3. Confirm it for an existing patient or as a new patient, or click **Decline**

The person is emailed the outcome. Patients who book while signed in to the portal skip this step.

### 6.6 Appointment Reminders

Reminders go out automatically. Each person decides how they get theirs.

| Channel | Who gets it | What the practice sets up |
|---|---|---|
| **Email** | Patients, unless they switched it off | Nothing |
| **SMS** | Patients who switched it on | A Twilio or Vonage account in **Settings → SMS reminders** |
| **WhatsApp** | Patients who switched it on | Optional: your own number in **Settings → WhatsApp** |
| **App notification** | Patients and staff using the mobile app | Nothing |

- The provider's booking settings decide how many hours before the visit (24 unless changed)
- Texts say who and when, never the reason for the visit. A **STOP** reply switches texts off
- Staff choose their own reminders in **Settings → My notifications**

**Confirm, Reschedule and Cancel buttons:** switch on **Let patients confirm or cancel from WhatsApp** in Settings → WhatsApp. It is off by default, and your cancellation rules still apply.

### 6.7 Deposits, No-Show and Late-Cancellation Fees

1. Go to **Scheduling → Appointment Types** and find **Deposits and fees**
2. For each type, enter a deposit, a no-show fee, a late-cancel fee and the notice period in hours
3. Choose whether to ask for the deposit on **Online bookings** or **Every booking**

Leave a box blank for no charge. A deposit is invoiced when the visit is booked and taken off the final bill. If the patient does not come or cancels too late, the deposit is kept towards the fee.

**Recording a no-show:** once the appointment time has passed, open the appointment and click **Mark attended** or **No-show**. A no-show raises the missed-appointment fee for its type (the deposit is kept towards it). It cannot be recorded before the start time. Past appointments are no longer marked *Completed* automatically, so each one waits for its outcome.

### 6.8 Waitlist

Patients join the waitlist from the portal when no time suits them. Staff work through it in **Scheduling → Waitlist**.

1. Filter by status: Active, Notified, Scheduled, Cancelled or Expired
2. Click **Notify Patient** on one entry, or notify the next patient in line
3. When the patient agrees, click **Confirm & Schedule**. The appointment is created and the entry becomes *Scheduled*

Only administrators and receptionists can notify and schedule from the waitlist.

### 6.9 Recalls

A recall reminds you, and the patient, that they are due back.

**Set a rule once**

1. Go to **Scheduling → Recalls** and click **New rule**
2. Name it, for example *Six-month check-up*
3. Choose the appointment type it follows and the interval
4. Set how many days before the due date to remind, and whether to email automatically
5. Click **Save rule**

A recall is created whenever a matching visit is completed, and marked booked when the patient books.

**Work the list**

- **Contact first** puts the most important recalls on top. *Why* explains the priority
- **Remind** emails the patient. **Log contact** records a call, its outcome and when to ring back
- **AI outreach suggestion** drafts a message, if your practice uses that AI feature
- **Dismiss** takes a patient off the list

### 6.10 Group Sessions and Classes

Shown for specialties that run groups, such as mental health, physiotherapy, nutrition, antenatal and fertility care.

1. Go to **Scheduling → Group Sessions** and click **New session**
2. Enter the title, provider, date, time, length and number of **Places**
3. Tick **Waitlist when full**, **Patients can book in the portal** or **Repeat weekly** as needed
4. Click **Create**

Open a session to add patients and mark each one **Attended** or **No-show**. When a place frees up, the next person on the waitlist is booked automatically.

Clinical groups can also write one **Group note** for everyone. See Clinical Notes.

### 6.11 Overnight Insurance Checks (US)

**Scheduling → Insurance checks** lists tomorrow's insured patients with the result of an overnight check, problems first. Click **Check now** for any that have not been checked.

It needs a clearinghouse connection (Optum or Availity) under **Settings → Integrations**. These checks are for US payers only.

---

## 7. Provider Management

### 7.1 Provider Scheduling

**Scheduling → Provider Scheduling** lists your providers. Each has three tabs.

| Tab | What you do there |
|---|---|
| **Schedule** | See and change the weekly hours |
| **Public Booking** | Get the booking link and see its rules |
| **Appointment Types** | See what this provider offers |

A person becomes a provider when you add them in **Settings → User Management** with a clinical role. Your plan sets how many providers you can have.

### 7.2 Setting a Provider's Hours

1. Open the provider and choose **Schedule**
2. Click **Set Clinic Hours** to copy the practice's opening hours, or **Manage Schedule** to set your own
3. In **Edit Schedule**, use **Add Time Slot** for each block. For a lunch break, add one slot before and one after
4. Save

To close a day, remove its time slots.

### 7.3 Public Booking Link

1. Open the provider and choose **Public Booking**
2. If there is none yet, click **Initialize Booking Setup**
3. Set the link to **Enabled**
4. Click **Copy**, or print the QR code for the waiting room

The tab also shows the slot interval, time zone, cancellation, rescheduling and reminder rules used for online booking.

### 7.4 Appointment Types

1. Go to **Scheduling → Appointment Types** and click **Create Appointment Type**
2. Enter a name, description, duration, colour and display order
3. Leave **Active** on to let patients choose it when they book
4. Click **Add Appointment Type**

### 7.5 Calendar Sync

Providers can connect Google Calendar so that AureonCare appointments appear there. When an appointment moves, the calendar entry moves with it.

---

## 8. Electronic Health Records (EHR)

### 8.1 Records and Uploads

1. Open the patient and choose the **Records** tab
2. Click **Upload Record**
3. Choose the file, then enter a title, the record date and a classification
4. Save

Files can be up to **10 MB** for staff and **5 MB** for patients. Each file is scanned first. A refused file is reported at once; a suspicious one is held for an administrator.

### 8.2 Visit Notes

Visit notes are written in the diagnosis form, in the order of a visit.

1. Open the patient's **Diagnoses** tab and click **New Diagnosis**
2. Check the provider and date
3. Enter the **Diagnosis Name**
4. Write the **SOAP Notes**: Subjective, Objective, Assessment and Plan
5. Add ICD-10 and CPT codes, or click **Suggest codes** if your practice uses that AI feature
6. Set the severity and status
7. Add medicines, lab orders or forms for the patient
8. Save

| Part | What to write |
|---|---|
| **S**ubjective | What the patient tells you |
| **O**bjective | What you measure and see |
| **A**ssessment | What you think it is |
| **P**lan | What happens next |

### 8.3 Recording a Visit for the AI Scribe

AureonCare can record a visit, turn it into text and draft the SOAP note for you.

**Before the first use** an administrator adds a speech-to-text account in **Settings → Speech-to-text** and switches on the Ambient Scribe AI feature.

1. In the visit note, click **Record visit**
2. Ask the patient. Tick the consent box and say how consent was given and by whom
3. Choose the language spoken. For a video visit, also tick the box to record the call's sound
4. Click **Start recording**. You can **Pause** and **Resume**
5. Click **Stop**, read the transcript, and use **Swap speakers** if the two voices are the wrong way round
6. Let the AI scribe draft the note, then check and correct it before you save

✅ **Note:** The audio is transcribed and dropped. AureonCare does not keep recordings. If the patient changes their mind, click **Patient withdrew consent**.

### 8.4 Group Notes

For clinical groups, write one note for the whole session.

1. Open **Scheduling → Group Sessions**, choose the session and click **Group note**
2. Pick a format: DAP, BIRP, SOAP or free text
3. Write the shared part: topic, activities and how the group went
4. For each member, mark **Attended**, **Left early** or **Did not attend**, and write their own part
5. Save drafts as you go. Click **Sign and file** when finished

Signing locks the note and files it in each attending member's chart: the shared part plus that member's own part.

⚠️ **Warning:** The shared part is copied into every member's chart. Do not name or describe other members in it.

### 8.5 Vital Signs

1. Open the patient chart and find **Vitals and body measures** in the overview
2. Click **Record**
3. Enter the measurements you have. Tick **Imperial units** for lb, in, °F and mg/dL
4. Save

AureonCare works out BMI and shows the BMI and blood-pressure category. Trend lines show change over time; choose the period with **Time range**.

To correct a mistake, use **Remove as entered in error**. The reading leaves the trends but the removal stays on record.

### 8.6 Reading the History

The chart gathers records, diagnoses, prescriptions, lab orders and appointments in one place. **Ask the chart** answers questions about it, if your practice uses that AI feature. Always check its answer against the record.

### 8.7 Allergies

Record allergies under **Edit Patient Chart → Medical History**. AureonCare checks them when you prescribe from the drug list, when you build a herbal formula and when you add food to a meal plan.

⚠️ **Warning:** A prescription you **type in** by hand is not checked against allergies or interactions.

---

## 9. Prescriptions Management

### 9.1 Writing a Prescription

1. Open the patient's **Prescriptions** tab and click **New ePrescription**
2. Choose how to add the medicine:
   - **Search the drug list**: type at least 2 characters of the name or the NDC code
   - **Type it in**: for anything not in the list, or a compounded formula with one ingredient per line
3. Read any **Safety Warnings**
4. Enter the dosage, frequency, duration, quantity, refills and instructions
5. Click **Add to Prescription**. Repeat for more medicines
6. Choose a **pharmacy**, or leave it empty to print
7. Check the **Prescription Summary** and finish

⚠️ **Warning:** Typed-in medicines are not checked for interactions and cannot be sent electronically.

### 9.2 Printing, Emailing or Sending

| Method | How | Good to know |
|---|---|---|
| **Print** | **Print All** | One PDF on your letterhead with a signature line |
| **Email** | **Email the prescription (PDF)** | To the pharmacy, the patient or another address. Keep clinical details out of the email text |
| **Send electronically (US)** | Surescripts | Needs Surescripts certification, a practice account and each prescriber's IDs. Not available until those are in place |
| **Send electronically (Europe)** | Your national service | Needs onboarding in your country. See Connected Services |

Electronic sending of **controlled substances** is not supported.

### 9.3 Changing a Prescription

- Click **Edit prescription** to reopen it with everything filled in
- Click **Delete prescription** to remove one entered by mistake
- Patients see their prescriptions in the portal and can print them. To renew, they message the practice or book a visit

### 9.4 Safety Checks

For medicines from the drug list, AureonCare checks the patient's other medicines and recorded allergies while you write. The check supports your judgement and does not replace it: it only knows what is recorded in the chart.

---

## 10. Diagnosis Management

### 10.1 Recording a Diagnosis

Go to **Clinical → Diagnoses**, or open the **Diagnoses** tab in a chart.

1. Click **New Diagnosis** and choose the patient if you are not in a chart
2. Enter the diagnosis name and SOAP notes
3. Search for **ICD-10** and **CPT** codes by code or description
4. Set the **severity** (Mild, Moderate, Severe) and **status** (Active, Resolved, Chronic)
5. Optional: add medicines, lab orders or forms to send to the patient
6. Save

### 10.2 Managing Diagnoses

- Search by patient, diagnosis or code, and filter by status
- Click **Edit diagnosis** to change the status, for example from Active to Resolved
- Codes can be loaded into a claim or a pre-authorization, so record them carefully

---

## 11. Telehealth Video Consultations

### 11.1 Connecting a Video Provider

AureonCare works with **Zoom, Google Meet, Microsoft Teams and Webex**. An administrator connects the practice's account once.

1. Go to **Settings → Telehealth Setup**
2. Click **Connect** next to the provider and sign in to that account
3. Click **Test** to check it

All providers in the practice then use this connection. A patient's preferred platform is used when you have connected it.

### 11.2 Creating a Session

1. Book an appointment as usual
2. Go to **Clinical → Telehealth** and click **New Session**
3. Select the upcoming appointment
4. Optional: tick **Pre-Session Forms** for the patient to fill in first
5. Click **Create Session**

The patient gets the link by email, and by WhatsApp if they chose it. You can also copy the link or show its QR code from the appointment.

### 11.3 Joining

- **Provider:** click **Join** in **Clinical → Telehealth**, or **Start Telehealth Session** in the appointment list or chart
- **Patient:** use the link in the message, or **Join Meeting** in the portal or app

Mute, screen sharing, chat and recording are the controls of the video platform you use. If your platform records to its own cloud, **View Recording** appears under Recent Sessions.

⚠️ **Warning:** Ask for consent before you record a video call, and note it in the chart. To draft a note without keeping a recording, use **Record visit** instead.

### 11.4 Tips and Problems

| Problem | Try this |
|---|---|
| *Video Conferencing Not Set Up* | Ask an administrator to connect a provider in Telehealth Setup |
| Session cannot be created | Reconnect the account in Telehealth Setup; the permission may have expired |
| No picture or sound | Allow the camera and microphone in the browser, and close other apps that use them |
| Poor quality | Move closer to the router, close other programs, or turn the camera off |

- ✅ Test your camera and microphone before the first visit of the day
- ✅ Confirm the patient's name, date of birth and location at the start
- ❌ Do not use video for an emergency

---

## 12. Laboratory Orders & Results

### 12.1 Ordering Tests

1. Open the patient's **Lab Orders** tab and click **New Lab Order**
2. Optional: link a diagnosis. Its codes are added for you
3. Choose the **Lab Tests (CPT Codes)**. You can pick several
4. Choose a **Laboratory**, or **None — print the request**
5. Set the **priority**: Routine, Urgent or STAT
6. Choose **One-Time** or **Recurring** and, if recurring, how often
7. Choose who collects the sample and who receives the results
8. Add notes or special instructions and save

### 12.2 Printed Requests

You do not need a connected laboratory. Without one, AureonCare saves the order and prints a request on your letterhead for the patient to take to any laboratory. Use **Print Lab Order** to print it again.

### 12.3 Results

Follow each order by status: Pending, Sent to Lab, Completed or Cancelled.

⚠️ **Note:** Results are **not** imported automatically. When a report arrives, upload it under the patient's **Records** tab and mark the order **Completed**. The Labcorp connection is built but needs Labcorp's onboarding before it can send orders.

**Explain results** drafts a plain-language explanation, if your practice uses that AI feature. A clinician must approve it.

### 12.4 Laboratory Directory

**Clinical → Laboratories** lists your laboratories. Click **Add Laboratory** and enter the name, CLIA number, NPI, specialty, address and contact details. Switch on **Accepts Electronic Orders** only if the laboratory does.

---

## 13. Pharmacy Management

### 13.1 Pharmacy Directory

1. Go to **Clinical → Pharmacies** and click **Add Pharmacy**
2. Enter the name, chain, **NCPDP ID**, NPI, address and contact details
3. Set the switches: Active, Accepts eRx, Accepts Insurance, Preferred Network, Delivery Available, Drive Through
4. Save

The NCPDP ID is required for electronic prescriptions in the US.

### 13.2 A Patient's Preferred Pharmacy

Open the patient, click **Edit Patient Chart** and choose a **Preferred Pharmacy**. It is marked *Preferred* when you prescribe. Patients can also set it in their portal.

---

## 14. Revenue Cycle Management

### 14.1 How Billing Fits Together

| You want to | Go to |
|---|---|
| Bill an insurer | **Billing → Claims** |
| Ask an insurer for approval first | **Billing → Pre-Authorizations** |
| Record what an insurer paid | **Billing → Payment Postings** |
| Follow up a refusal | **Billing → Denials** |
| Bill the patient | **Billing → Quotes & Invoices** |
| Take a card payment | A **pay link** on an invoice, the patient portal, or the mobile app |
| Sell sessions by subscription | **Billing → Memberships** |

Claims, eligibility checks and clearinghouses are for **US payers**. A self-pay or private practice can switch insurance off under **Settings → Practice Settings → Practice options**.

### 14.2 Checking Insurance Eligibility

1. Open the patient's insurance details, or a claim
2. Click **Check eligibility**
3. Read the result: whether cover is active, the copay, deductible left, coinsurance, out-of-pocket left and plan dates

Dental plans also show the annual maximum, cover by category, frequency limits and waiting periods.

If something is missing, such as the practice NPI or the member ID, AureonCare tells you what to add.

### 14.3 Creating a Claim

1. Go to **Billing → Claims** and click **New Claim**
2. Choose the patient, the payer, and a pre-authorization if there is one
3. Enter the service date and amount
4. Add diagnosis (ICD-10) and procedure (CPT) codes, or load them from an existing diagnosis
5. Optional, under **Claim file details**: the prior authorisation number, primary or secondary insurance, and attachments sent separately
6. Click **Create Claim**

### 14.4 The Claim Check

Every claim is checked when you save it and again before it is sent.

| Result | Meaning |
|---|---|
| **Errors** | Must be fixed first, for example a missing member ID, a diagnosis code that is not billable, a late claim or a duplicate |
| **Warnings** | You can still submit, for example when eligibility was not checked |
| **AI review** | Suggestions about likely denial reasons, if switched on. Never blocks a claim |

An administrator or billing manager can **Override and submit anyway** with a reason of at least 10 characters. The name and reason stay with the claim.

### 14.5 Submitting and Following a Claim

1. In the claims list, click **Check and submit (EDI 837)**
2. Fix any errors
3. The claim goes to your clearinghouse and becomes *Submitted*
4. Later, ask the payer for its status from the claim. AureonCare also asks about open claims every night
5. Use the **Needs follow-up** filter to see the ones that need you

Payer answers include Received, Accepted, Pending, Info requested, Paid, Denied, Rejected and Not on file. A denial opens a denial record for you.

✅ **Note:** Submitting needs a clearinghouse account (Optum, Availity or SSI Group) set up under **Settings → Integrations**.

### 14.6 Dental Claims

- From the **Dental Chart**, select completed procedures and click **Dental claim (837D)**
- In the claims list, **ADA claim form (PDF)** makes a form to print or upload
- **Print on ADA form** fills a pre-printed red form. Print an alignment page first and set the offsets under **ADA printing**

⚠️ **Note:** Dental claim files and ADA printing are built and tested, but no file has gone through a live clearinghouse yet. Send a test file first.

### 14.7 Payments from Insurers (ERAs)

With a clearinghouse connected, AureonCare fetches ERA (835) files every night and posts the payments.

1. Go to **Billing → Payment Postings**
2. Click **Fetch ERAs now** to check at once, or **Upload EDI 835 (ERA)** to add a file by hand
3. Read the result of each file: *Posted*, *Already posted*, *Not an ERA* or *Failed — will retry*

Nothing is posted twice. Enrol for ERAs with each payer through your clearinghouse first. To enter a payment by hand, click **Post Payment**.

### 14.8 Pre-Authorizations

1. Go to **Billing → Pre-Authorizations** and click **Request Pre-Authorization**
2. Choose the patient, payer and service, and the dates
3. Add ICD-10 codes, plus CPT or dental (CDT) codes
4. Write the clinical justification. **Draft letter** helps, if your practice uses that AI feature
5. Send it through Availity or Optum, or use **Print & Save** if you have no clearinghouse

### 14.9 Denials and Appeals

1. Go to **Billing → Denials** and open or **Record** a denial
2. Enter the reason code, amount, **appeal deadline** and priority
3. Click **Draft appeal** for a first version, if your practice uses that AI feature
4. Send the appeal and update the appeal status

💡 **Tip:** Sort by appeal deadline. A late appeal is lost whatever its merits.

### 14.10 Insurance Payers

1. Go to **Billing → Insurance Payers** and click **Add Insurance Payer**
2. Enter the payer ID, name, type and contact details
3. Set the claim submission method: Electronic, Paper or Portal
4. For electronic claims, enter the **Electronic Payer ID (EDI)**
5. Set the **Timely Filing Limit** in days, and whether prior authorization is required
6. Save

The claim check uses these settings, so a wrong filing limit gives wrong warnings.

### 14.11 Recording a Card Payment Taken Elsewhere

**Billing → Payments** keeps a record of payments. It stores the method and only the last four digits of a card.

⚠️ **Warning:** **This screen does not charge the card.** To take a card payment, use a pay link, the patient portal or the mobile app. See Taking Payments.

---

## 15. Services, Packages and Promotions

### 15.1 Services and Packages

**Growth → Services** is your price list. A service can be linked to an appointment, an invoice or a form.

1. Go to **Growth → Services** and click **Add New Service**
2. Enter the name, category, duration and codes
3. Set **Active**, **Featured** (shown first in the portal) and **Available Online**
4. If needed, add age or gender limits, preparation instructions and a consent form
5. Save

A **package** groups services with a base price, a discount and a validity in days. **Triggered forms** are sent to the patient automatically when they order the service.

### 15.2 Promotions and Statistics

- **Promotions** give a percentage or a fixed amount off with a promo code between two dates
- **Statistics** show active services, enrolments, revenue and the most popular services

### 15.3 CRM and Email Campaigns

Available on Clinical Pro and above. Go to **Growth → Campaigns**, click **Create Campaign**, and enter a name, subject, audience and message. Save it as a draft until it has been checked by a second person.

---

## 16. Patient Portal

### 16.1 What Patients Can Do

Patients sign in on the normal sign-in page, or in the mobile app.

| Tab | What it is for |
|---|---|
| **Overview** | What is coming up and what needs attention |
| **Appointments** | Book, move and cancel visits, join video calls, join the waitlist |
| **Prescriptions** | See and print prescriptions |
| **Records** | See and upload documents |
| **Sick Notes** | Ask for a note, see its status, print it |
| **Bills** | See what is owed, pay, save a card, download invoices and superbills |
| **Forms Requested** | Fill in forms from the practice |
| **Messages** | Write to the care team |
| **Classes, Membership, Meal plan, Food diary, Privacy** | Shown only when the practice uses them |

The portal is available in English, Spanish, French, German and Arabic.

### 16.2 Booking a Visit

1. Open **Appointments** and click **Book Appointment**
2. Filter by specialty, or search by provider name
3. Choose the provider, type and date
4. Pick a free time and confirm

If nothing suits, click **Join Waitlist** and you will be told when a time opens.

### 16.3 Moving or Cancelling a Visit

1. Open the appointment and click **Reschedule** or **Cancel appointment**
2. Pick a new time and click **Confirm new time**, or confirm the cancellation

A deposit moves with the appointment. If it is too late to change online, call the practice. A late cancellation may have a fee.

### 16.4 Paying Bills

1. Open **Bills**
2. Click to pay. You are taken to a secure Stripe page
3. Or save a card to pay in one click next time

**Autopay:** choose a saved card and click **Turn on autopay**. Each bill is then paid on its due date. Turn it off at any time.

### 16.5 Reminders and Language

Under your profile, choose **Email**, **SMS** and **WhatsApp**, and set your language, preferred pharmacy and address. To change your name, date of birth or email, contact the practice.

### 16.6 Deleting Your Portal Account

Open your profile and click **Delete my account**. This closes your sign-in for good. The practice keeps your medical record, appointments and invoices, as the law requires.

### 16.7 Tips for Patients

- ✅ Check your messages before calling
- ✅ Upload documents a day or two before the visit so there is time to review them
- ❌ Never use messages for an emergency. Call your local emergency number

---

## 17. Reports & Analytics

### 17.1 Available Reports

| Category | Reports |
|---|---|
| **Operational** | Daily appointments, provider utilization, patient visits, no-shows, wait times |
| **Financial** | Revenue, billing summary, outstanding payments, payment collection, refunds |
| **Insurance & Claims** | Claim status, rejections, denial analysis, payer performance |
| **Patient** | Demographics, visit history, retention, satisfaction (estimated from completed visits) |
| **Provider** | Doctor productivity, appointment volume, revenue by provider, telehealth usage |
| **Compliance** (administrators only) | Audit logs, access logs, HIPAA report, data access history |
| **Accounts** | Trial balance, income statement, balance sheet, AR aging |
| **Inventory** | Stock levels, low stock, valuation, movement history, expiry alerts |

### 17.2 Running a Report

1. Go to **Insights** and choose a category, then a report
2. Pick the period: last 7, 30 or 90 days, 6 months, a year, or a custom range
3. Click **Chart** to add a bar, line, area, pie or donut chart

### 17.3 Arranging the Table

- Click a column header to **sort**
- Click **Columns** to show or hide columns. Drag a header, or use the arrows, to change the order
- Use **Search records** to narrow the list
- Click a row to see everything about it, including its identifiers
- **Reset columns** puts everything back

### 17.4 Exporting

Click **PDF** or **Excel**. The file matches the table on screen: the same columns, order, sorting and search, for all pages.

Reports are run when you need them. There is no scheduled or emailed report.

### 17.5 Custom Reports

1. Open **Custom Report**
2. Choose a source: appointments, claims, payments or patients
3. Tick the fields, and add dates, a status and sorting
4. Click **Run Report**, then export if you need a file

---

## 18. Notifications & Tasks

### 18.1 Choosing Your Own Notifications

1. Go to **Settings → My notifications**
2. For each event, switch **In the app**, **Email** and **WhatsApp** on or off. Each switch saves at once
3. Use **All on** or **All off** for a whole channel

You only see events your role receives:

| Group | Examples |
|---|---|
| **Appointments** | Booked, changed, cancelled, reminders, tomorrow's summary |
| **Clinical** | Prescriptions, lab orders, patient uploads to approve |
| **Billing** | Claim status, payments, failed autopay, ERAs posted (US) |
| **Front desk** | Insurance problems for tomorrow (US) |
| **Inventory** | An item at or below its reorder level |
| **AI** | Drafts to review, limits and changes |
| **Messages** | Someone writes to you. The alert never shows the text |
| **Security** | A file is held for review (administrators) |

A greyed-out channel is missing your address or number. Add it under **Settings → My preferences**.

### 18.2 My Preferences

**Settings → My preferences** holds your own email, SMS and WhatsApp choices and numbers. If your WhatsApp number is the same as your phone, click **Use the same number**.

### 18.3 The Notification List

Click the bell in the top bar. Click one to open what it is about, clear it, or click **Clear All**.

### 18.4 Tasks

1. Click **Pending Tasks** on the dashboard to see what is open
2. Create a task with a title, description, priority (Low, Medium, High, Urgent), status, due date and a person's name
3. Tick a task to mark it complete

An invoice can create a payment reminder task for you: tick **Create payment reminder task** when you write it.

### 18.5 Setting Up SMS (Administrators)

1. Go to **Settings → SMS reminders**
2. Choose **Twilio** or **Vonage** and enter that account's details
3. Switch on **Use this account** and save
4. Send a test to your own phone

Patients receive texts only after they switch SMS on themselves.

### 18.6 Setting Up WhatsApp (Administrators)

Messages go out from AureonCare's number unless you connect your own.

1. Go to **Settings → WhatsApp**
2. Click **Connect with WhatsApp** and sign in with Facebook
3. Choose or create the WhatsApp Business account and a number that is not already used in the WhatsApp app
4. Wait until the messages show **Ready**. WhatsApp usually checks them within minutes, at most 24 hours
5. Send a test message

You choose which messages leave from your number. Anything switched off, or not ready, goes from AureonCare's number. Your own number is not available for US practices.

---

## 19. Administration

### 19.1 User Management

**Add someone to your practice**

1. Go to **Settings → User Management**
2. Under **Invite team members**, enter their name, email and role
3. Send the invitation. They can join with a password, Google or Microsoft
4. If the email does not arrive, give them the link or QR code. It works once

Choosing the role **Patient** sends a portal invitation instead of a staff account.

**Edit, block or unlock**

| Action | What it does |
|---|---|
| **Edit user** | Change contact details, role, specialty, licence, language and the identifiers used for prescriptions and claims |
| **Approve** | Lets in someone who is waiting |
| **Block user** | Stops sign-in and keeps the history. Use it when someone leaves |
| **Unlock** | Ends a lock after 4 wrong passwords |
| **Delete user** | Cannot be undone. Prefer Block |

US prescribers and billing clinicians need their own **NPI**. A **DEA number** is only for controlled substances.

### 19.2 Roles & Permissions

1. Go to **Settings → Roles & Permissions**
2. To add a role, enter a **Role name** under **Create Custom Role** and click **Create role**. It starts with no access
3. In **Module Permissions**, tick what each role may do: View, Create, Edit, Delete, Approve or Export

Changes save at once. A row marked *default* follows the built-in access; **Reset to the role default** undoes your change. Administrators always have full access.

The built-in roles are Admin, Doctor, Nurse, Receptionist, Billing manager, CRM manager, Staff and Patient. A person has one role in each practice.

### 19.3 Subscription Plans

See the Subscription Plans & Licensing section. Only administrators can change the plan.

### 19.4 Practice Settings

**Settings → Practice Settings** (called Clinic Settings before 1.7) holds the name, email, phone, website, address, tax ID, country, time zone, **NPI** and currency. The country decides which services and agreements you see.

**Practice options**

| Option | What it switches |
|---|---|
| **We accept insurance** | The Insurance tab in the chart. Turn it off for a self-pay practice |
| **Memberships** | The Membership tab |
| **42 CFR Part 2** (US) | The tab for substance use disorder consents |

Switching one off hides the tab. Nothing recorded is deleted.

### 19.5 Working Hours and Appointment Settings

- **Working Hours:** set the opening hours for each day and click **Save Working Hours**. Providers can copy them
- **Appointment Settings:** default duration (5-480 minutes), slot interval (5-120 minutes), how far ahead patients can book (1-365 days) and the cancellation deadline (0-168 hours)

### 19.6 Data Archiving

**🆕 NEW IN V1.2:** Comprehensive data archiving system for compliance and performance!

**What is Data Archiving?**

Data archiving copies chosen records into a separate archive database, where they stay browsable and can be restored. This helps:
- Keep a dated copy of records for retention policies
- Get back records that were deleted or changed by mistake
- Maintain historical records
- Meet regulatory requirements (HIPAA, SOX, etc.)

An archive is a **copy**: nothing is removed from your live records, so it does not make the main database smaller. Each practice's archives are kept apart from every other practice's and are encrypted in the archive database. Only your practice's administrators can list, browse, restore or delete them, and each of those actions is written to the audit log. Restoring puts back records that are missing; records that still exist are left as they are.

Archiving needs an archive database to be set up on the server (`AC_ARCH_URI`). Without one, the page says so and nothing is archived.

**Accessing Data Archiving:**

1. Go to **Admin Panel** > **Data Archiving**
2. View archiving dashboard with:
   - Total archived data size
   - Number of archived records by module
   - Last archive run date/time
   - Archive storage usage
   - Active archiving rules

**Supported Modules for Archiving:**

The system can archive data from **14 modules**:
- **Patients** - Inactive patient records
- **Appointments** - Past appointments
- **Providers** - Inactive providers
- **Medical Records** - Older clinical notes
- **Prescriptions** - Discontinued medications
- **Diagnoses** - Resolved diagnoses
- **Lab Orders** - Completed lab orders
- **Telehealth** - Past video sessions
- **RCM (Claims & Billing)** - Paid/closed claims
- **Pharmacy** - Inactive pharmacies
- **Lab Facilities** - Inactive labs
- **Offerings** - Archived service offerings
- **CRM** - Completed campaigns
- **Audit Logs** - Historical audit records

**Creating Archiving Rules:**

1. Click **Create Archive Rule**
2. Fill in rule details:
   - **Rule Name** - Descriptive name (e.g., "Archive old appointments")
   - **Module** - Select module to archive from dropdown
   - **Age Threshold** - How old data must be (e.g., 2 years)
   - **Time Unit** - Days, Months, or Years
   - **Enabled** - Toggle to activate/deactivate rule
   - **Schedule** - How often to run (Daily, Weekly, Monthly, Manual)
3. Click **Create Rule**

**Example Archiving Rules:**

| Rule Name | Module | Age Threshold | Schedule |
|-----------|---------|---------------|----------|
| Archive Old Appointments | Appointments | 2 years | Monthly |
| Archive Resolved Diagnoses | Diagnoses | 5 years | Quarterly |
| Archive Paid Claims | RCM | 7 years | Monthly |
| Archive Old Audit Logs | Audit Logs | 1 year | Weekly |
| Archive Inactive Patients | Patients | 3 years | Monthly |

**Manual Archiving:**

**Option 1: Run Specific Rule**
1. Go to **Data Archiving** tab
2. Find the rule you want to run
3. Click **Run Now** button
4. System processes archiving immediately
5. View progress and results

**Option 2: Create One-Time Archive**
1. Click **Create Archive** button
2. Select modules to archive
3. Set date range for data to archive
4. Choose deduplication option (recommended)
5. Click **Start Archive**
6. Monitor progress in real-time

**Automatic Scheduled Archiving:**

1. Edit archiving rule
2. Set schedule:
   - **Daily** - Runs every night at 2:00 AM
   - **Weekly** - Runs every Sunday at 2:00 AM
   - **Monthly** - Runs on 1st of month at 2:00 AM
3. Enable the rule
4. System automatically archives matching data
5. Email notification sent to admins after completion

**Deduplication:**

- Prevents archiving duplicate records
- Checks archive database before moving data
- Saves storage space
- Ensures data integrity
- Recommended to always enable

**Browsing Archived Data:**

1. Go to **Data Archiving** > **Browse Archives**
2. Select module (Patients, Appointments, etc.)
3. Search archived records:
   - By name, ID, date range
   - Filter by status, type, etc.
4. View archived record details
5. Option to restore if needed

**Restoring Archived Data:**

1. Find archived record in Browse Archives
2. Click **Restore** button
3. Confirm restoration
4. System moves data back to primary database
5. Record becomes active and fully accessible
6. Original timestamps and data preserved

**Archive Database:**

- Separate PostgreSQL database for archived data
- Same schema as primary database
- Cross-database queries supported
- Independent backup and maintenance
- Secure access with same authentication

**Storage Management:**

**View Storage Usage:**
1. Data Archiving dashboard shows:
   - Archive database size
   - Size per module
   - Growth rate
   - Estimated time to threshold

**Storage Optimization:**
- Set retention policies for archives
- Permanently delete very old archives (with caution!)
- Export archives to external storage
- Compress archived data

**Compliance & Retention:**

**Regulatory Requirements:**
- **HIPAA** - Minimum 6 years retention for medical records
- **SOX** - 7 years for financial records
- **IRS** - 7 years for billing/payment records
- **State Laws** - Varies by state (often 7-10 years)

**Best Practices:**
- Archive completed appointments after 2 years
- Archive resolved diagnoses after 5 years
- Archive paid claims after 7 years
- Archive audit logs after 1 year (keep in archive for 7 years total)
- Never archive active or in-progress records
- Test restoration process quarterly
- Document retention policies
- Review and update rules annually

**Audit Trail:**

Every archive operation is logged:
- Who initiated archive
- What data was archived
- When archiving occurred
- How many records archived
- Any errors or warnings
- Restoration events

**Permissions:**

Only users with **Admin** role can:
- Create/edit archiving rules
- Run manual archives
- Browse archived data
- Restore archived records
- View archiving logs

**Performance Impact:**

- Archiving runs during off-hours (2:00 AM)
- Minimal impact on system performance
- Progress shown in real-time
- Can pause/resume if needed
- Typical speed: 10,000 records per minute

⚠️ **Warning:** Always test archiving on a small dataset first before archiving large volumes of data.

⚠️ **Warning:** Ensure backups are current before running large archive operations.

### 19.7 Audit Logging

**🆕 NEW IN V1.2:** Comprehensive audit logging for all user actions and system events!

**What is Audit Logging?**

Audit logging captures every action performed in the system, creating a complete audit trail for:
- Compliance (HIPAA, SOX, GDPR, etc.)
- Security monitoring
- Troubleshooting
- User accountability
- Legal/regulatory requirements
- Quality assurance

**Accessing Audit Logs:**

1. Go to **Admin Panel** > **Audit Logs**
2. View comprehensive audit log dashboard

**What Gets Logged:**

**User Actions:**
- Login/logout events
- Failed login attempts
- Password changes
- User creation/updates/deletion
- Role assignments

**Data Operations:**
- Patient record create/view/edit/delete
- Appointment scheduling/modifications/cancellations
- Medical record access and changes
- Prescription create/edit/delete
- Diagnosis documentation
- Lab order creation and results viewing
- Claims submission and updates
- Any data modification

**Administrative Actions:**
- Permission changes
- System settings modifications
- User role assignments
- Backup/restore operations
- Archive operations
- System configuration changes

**Security Events:**
- Failed authentication attempts
- Account lockouts
- Permission denied attempts
- Suspicious activity
- IP address changes
- Session timeouts

**Each Audit Log Entry Contains:**

- **Timestamp** - Exact date and time (with timezone)
- **User** - Who performed the action (name, email, ID)
- **Action Type** - What was done (Create, Read, Update, Delete, Login, etc.)
- **Entity Type** - What was affected (Patient, Appointment, User, etc.)
- **Entity ID** - Specific record ID
- **IP Address** - Where action originated
- **User Agent** - Browser/device information
- **Changes** - Before/after values for updates (JSON format)
- **Status** - Success or Failure
- **Error Message** - If action failed

**Viewing Audit Logs:**

**Main Log Table:**
1. Navigate to **Admin Panel** > **Audit Logs**
2. View chronological list of all actions
3. Most recent actions appear first
4. Paginated view (50 records per page)

**Log Details:**
- Click on any log entry to see full details
- View complete change history
- See before/after values for updates
- View related logs (all actions on same entity)

**Filtering Audit Logs:**

Filter logs by multiple criteria:

**By Date Range:**
- Today
- Last 7 days
- Last 30 days
- Last 90 days
- Custom date range

**By User:**
- Select from dropdown of all users
- See all actions by specific user
- Track individual user activity

**By Action Type:**
- Create
- Read/View
- Update/Edit
- Delete
- Login
- Logout
- Failed Login
- Permission Change
- Export

**By Entity Type:**
- Patients
- Appointments
- Providers
- Medical Records
- Prescriptions
- Diagnoses
- Lab Orders
- Claims
- Users
- Roles
- Settings

**By Status:**
- Success
- Failed
- Error

**Combined Filters:**
Example: "Show all failed login attempts by any user in last 7 days"
- Date Range: Last 7 days
- Action Type: Failed Login
- Status: Failed

**Searching Audit Logs:**

Use search box to find specific logs:
- Search by user name or email
- Search by entity ID
- Search by IP address
- Search in change details
- Full-text search across all fields

**Exporting Audit Logs:**

**For Compliance Reporting:**

1. Filter logs as needed
2. Click **Export** button
3. Choose format:
   - **CSV** - For Excel/spreadsheet analysis
   - **PDF** - For printing/documentation
   - **JSON** - For programmatic access
4. Download file
5. File includes all filtered logs with full details

**Use Cases:**

**Compliance Audit:**
- Export all patient record access for HIPAA audit
- Show who viewed specific patient records
- Document all prescription modifications

**Security Investigation:**
- Track failed login attempts
- Identify suspicious access patterns
- Investigate unauthorized access attempts

**Troubleshooting:**
- See what changed before an error occurred
- Track down who made specific changes
- Understand sequence of events

**User Activity Monitoring:**
- Review actions by specific user
- Verify training effectiveness
- Identify unusual patterns

**Audit Log Examples:**

**Example 1 - Patient Record Update:**
```
Timestamp: 2026-01-30 10:15:23 EST
User: Dr. Sarah Johnson (sarah.johnson@clinic.com)
Action: Update
Entity Type: Patient
Entity ID: PAT-12345
IP Address: 192.168.1.100
Status: Success
Changes:
  - Phone: "555-1234" → "555-5678"
  - Address: "123 Old St" → "456 New Ave"
```

**Example 2 - Failed Login:**
```
Timestamp: 2026-01-30 08:30:15 EST
User: john.doe@clinic.com
Action: Failed Login
IP Address: 203.0.113.42
Status: Failed
Error: Invalid password
```

**Example 3 - Prescription Created:**
```
Timestamp: 2026-01-30 14:22:10 EST
User: Dr. Michael Chen (michael.chen@clinic.com)
Action: Create
Entity Type: Prescription
Entity ID: RX-98765
Patient: Jane Smith (MRN: 12345)
Details:
  - Medication: Lisinopril 10mg
  - Quantity: 30 tablets
  - Refills: 3
Status: Success
```

**Audit Log Retention:**

- **Active Database:** Logs kept for 1 year
- **Archive Database:** Logs archived after 1 year (kept for 7 years total)
- **Total Retention:** 7 years (recommended for HIPAA compliance)
- **Automatic Archiving:** Runs monthly via archiving rules

**Permissions:**

**View Audit Logs:**
- Admin role (full access)
- Audit role (read-only access)

**Export Audit Logs:**
- Admin role only
- Audit role only

**Regular users cannot:**
- View audit logs
- Export audit logs
- Delete audit logs
- Modify audit logs

⚠️ **Important:** Audit logs are immutable - they cannot be edited or deleted, ensuring integrity of the audit trail.

**Performance:**

- Logging has minimal performance impact (< 5ms per action)
- Asynchronous logging (doesn't slow down user actions)
- Indexed for fast searching and filtering
- Optimized database queries
- Automatic cleanup of very old logs (>7 years)

**Best Practices:**

✅ Review audit logs regularly (weekly minimum)
✅ Set up alerts for suspicious activity
✅ Export and backup audit logs monthly
✅ Include audit logs in compliance documentation
✅ Train staff on audit trail importance
✅ Investigate all failed login attempts
✅ Document audit review process
✅ Use audit logs for user training
✅ Keep exported logs securely
✅ Follow retention policies strictly

**Troubleshooting Audit Logging:**

**If audit logs aren't appearing:**
1. Check that audit_logs table exists (migration may be needed)
2. Verify database permissions
3. Check system monitoring for errors
4. Contact support if issue persists

**If exports are failing:**
1. Check file permissions
2. Verify sufficient disk space
3. Try smaller date range
4. Check browser download settings

### 19.8 Backup and Restore

1. Go to **Settings → Backup & Restore**
2. Click **Download Backup**, or connect **Google Drive** or **OneDrive** and back up there
3. To restore, choose a backup. AureonCare shows its date and size and asks before it replaces anything

⚠️ **Warning:** A restore replaces your current data and cannot be undone. Take a fresh backup first.

Accounts and Inventory can also be backed up on their own. Only data from your practice is included.

---

## 20. Settings & Preferences

### 20.1 Your Profile

Click your avatar, then **My profile**, to see your role and contact details, change your WhatsApp number and dark mode, set up two-factor authentication and manage your listing on the practice's public page.

### 20.2 Changing Your Password

1. Open **My profile** and find **Security**
2. Click **Change Password**
3. Enter the current password, then the new one twice
4. Click **Update Password** and confirm

The rules: at least 12 characters with upper and lower case, a number and a special character.

### 20.3 Theme and Language

Use the sun or moon icon for light and dark mode, and the language menu for English, Spanish, French, German or Arabic. Arabic switches the screen to right-to-left.

### 20.4 Deleting Your Account

1. Open **My profile** and click **Delete my account**
2. Read what is deleted and what is kept
3. Enter your password (or confirm with Google or Microsoft), type **DELETE MY ACCOUNT** and confirm

Your sign-in and settings are removed and you are signed out everywhere. Records you wrote stay with the practice and keep your name. The **last administrator**, and the owner of a practice with a paid subscription, cannot delete their account until someone else takes over.

---

## 21. Troubleshooting & FAQs

### 21.1 Signing In

| Problem | What to do |
|---|---|
| Account locked | Wait 15 minutes, use **Forgot password?**, or ask an administrator to click **Unlock** in User Management |
| No reset email | Check spam and the address. The link lasts 1 hour |
| Lost phone | Sign in with a recovery code. Without one, email support@aureoncare.tech |
| Code is refused | Set your phone's clock to automatic time |
| *No account found* with Google or Microsoft | Use the address you were invited with, or ask for an invitation |
| Signed out too often | Your practice's inactivity limit. An administrator can change it in **Team access & security** |

### 21.2 A Screen or Tab Is Missing

1. Check the plan under **Settings → Subscription Plans**
2. Check your role under **Settings → Roles & Permissions**
3. Specialty tools need the right specialty in **Settings → Practice Setup**, where hidden menu items can be shown again
4. Insurance, Membership and Part 2 tabs are switched under **Practice Settings → Practice options**

### 21.3 Appointments

| Problem | What to do |
|---|---|
| No free times online | Check the provider's schedule, that the booking link is **Enabled**, and that the appointment type is **Active** |
| *Scheduling Conflict* | Choose another time, or another provider |
| Online booking not in the calendar | It may be a request. Look at **Booking requests** above the calendar |
| Patient got no reminder | Check their email or number, which channels they switched on, and the provider's reminder setting |

### 21.4 Prescriptions and Lab Orders

| Problem | What to do |
|---|---|
| Medicine not found | Search by NDC, or choose **Type it in** and print it |
| *Send eRx* names missing details | Add what it lists: pharmacy NCPDP ID, prescriber IDs or the drug's NDC |
| Lab result not showing | Results are not imported. Upload the report under **Records** |

### 21.5 Claims and Payments

| Problem | What to do |
|---|---|
| Claim will not submit | Open the claim check and fix the errors shown in red |
| *No ClearingHouse Integrated* | Connect Optum, Availity or SSI Group under Settings → Integrations, or print the request |
| No pay link on invoices | Finish **Settings → Card payments** |
| Autopay failed | It is retried after 1, 3 and 7 days unless the card cannot work. After that, ask the patient to pay another way |

### 21.6 Uploads

| Problem | What to do |
|---|---|
| *This file was not accepted* | The type is not allowed here, or the file is not what its name says. Save it as PDF, JPEG or PNG |
| *Held for a security review* | An administrator must release it in **Settings → File security** |
| Too large | The limit is 10 MB for records, and 5 MB for patient uploads and message attachments |

### 21.7 Slow or Blank Pages

1. Reload the page
2. Close tabs you do not need
3. Update your browser. Current versions of Chrome, Edge, Firefox and Safari work
4. Try a private window to rule out extensions

### 21.8 Privacy Questions

**Who can see my records?** Staff whose role allows it. Every time someone opens a record, it is written to an audit log that cannot be changed.

**Can I delete my account?** Yes, from your profile. The practice must keep your medical record.

**How do I get a copy of my records?** Download documents from the portal, or ask your practice.

### 21.9 Contacting Support

Email **support@aureoncare.tech** with your role, what you were doing, the exact message, the time it happened and your browser.

⚠️ **Warning:** Never put patient names or details in a support email or a screenshot.

---

## 22. Best Practices

### 22.1 For All Users

**Security Best Practices:**
- ✅ Use strong, unique passwords
- ✅ Never share login credentials
- ✅ Log out when finished, especially on shared computers
- ✅ Keep contact information up to date
- ✅ Report suspicious activity immediately
- ❌ Don't write down passwords
- ❌ Don't access from public WiFi without VPN
- ❌ Don't leave computer unattended while logged in

**Data Entry Best Practices:**
- ✅ Enter complete, accurate information
- ✅ Double-check patient identifiers
- ✅ Document promptly after encounters
- ✅ Use standard abbreviations
- ✅ Spell-check clinical notes
- ❌ Don't use non-standard abbreviations
- ❌ Don't copy-paste without reviewing
- ❌ Don't leave required fields blank

### 22.2 For Providers

**Clinical Documentation:**
- Document patient encounters same day
- Review and sign all clinical notes
- Check drug interactions before prescribing
- Document allergy checks
- Review previous visits before appointments
- Use templates for efficiency but customize appropriately
- Include assessment and plan in all notes

**Prescription Safety:**
- Always check patient allergies
- Review current medications
- Check for drug interactions
- Verify dosage and frequency
- Include clear patient instructions
- Document indication for prescription
- Review patient's renal/hepatic function when applicable

**Telehealth Best Practices:**
- Test equipment before sessions
- Ensure private, quiet location
- Review patient chart before session
- Document session thoroughly
- Provide clear follow-up instructions
- Obtain consent for recording

### 22.3 For Receptionists

**Patient Registration:**
- Verify patient identity
- Collect complete demographic information
- Verify insurance information with card
- Get photo ID copy
- Enable patient portal for all patients
- Explain portal benefits

**Appointment Scheduling:**
- Confirm patient contact information
- Schedule appropriate appointment type
- Allow adequate time for appointment type
- Check for scheduling conflicts
- Send appointment confirmation
- Document reason for visit

**Check-In Process:**
- Update demographics if changed
- Verify insurance is current
- Collect copayments
- Update vital signs if applicable
- Notify provider of patient arrival

### 22.4 For Billing Staff

**Claims Management:**
- Submit claims promptly (within 24-48 hours)
- Verify all required fields completed
- Use correct diagnosis and procedure codes
- Link appropriate diagnoses to procedures
- Track claim status regularly
- Follow up on pending claims
- Address denials within 30 days

**Payment Processing:**
- Post payments daily
- Reconcile payments with claims
- Document payment method accurately
- Follow up on outstanding balances
- Maintain accurate patient ledgers

**Denial Management:**
- Review denials immediately
- Categorize denial reasons
- Correct and resubmit quickly
- Appeal inappropriate denials
- Track denial trends
- Implement process improvements

### 22.5 For Administrators

**User Management:**
- Follow principle of least privilege
- Assign appropriate roles
- Review user access regularly
- Disable accounts for terminated employees immediately
- Conduct regular security training
- Monitor audit logs

**System Maintenance:**
- Perform regular backups
- Test backup restoration
- Keep browsers up to date
- Review security settings
- Plan for disaster recovery

**Compliance:**
- Conduct regular HIPAA compliance reviews
- Maintain business associate agreements
- Document policies and procedures
- Train staff on privacy and security
- Respond to security incidents promptly
- Maintain breach notification procedures

### 22.6 For Patients

**Using Patient Portal:**
- Check portal regularly for messages
- Keep contact information current
- Ask for a renewal by message or book a visit before you run out
- Review test results when released
- Ask questions through messaging (non-urgent)
- Update health information

**Appointment Management:**
- Arrive 15 minutes early for in-person appointments
- Join telehealth sessions on time
- Cancel/reschedule with 24-hour notice
- Bring insurance card and ID
- Prepare questions in advance
- Follow provider instructions

**Communication:**
- Use secure messaging, not email
- Provide detailed information in messages
- Respond to clinic messages promptly
- Call for urgent issues
- Go to ER for emergencies

---

## 23. Glossary

**A**

**Authorization (Prior Authorization):** Approval from insurance company required before certain services or medications are covered.

**B**

**BMI (Body Mass Index):** A measure of body fat based on height and weight.

**C**

**Claim:** A request for payment submitted to insurance company for healthcare services provided.

**Copay (Copayment):** Fixed amount patient pays for healthcare service, with insurance covering the rest.

**CPT Code:** Current Procedural Terminology code used to identify medical procedures and services.

**CRM (Customer Relationship Management):** System for managing patient interactions and relationships.

**D**

**Deductible:** Amount patient must pay before insurance begins to pay.

**Denial:** Insurance company's refusal to pay a claim.

**Diagnosis:** Identification of a disease or condition.

**E**

**EHR (Electronic Health Record):** Digital version of patient's medical chart.

**E-Prescribing:** Electronic transmission of prescription to pharmacy.

**F**

**FHIR (Fast Healthcare Interoperability Resources):** Standard for exchanging healthcare information electronically.

**G**

**H**

**HL7:** Health Level 7 - Standards for healthcare data exchange.

**HIPAA:** Health Insurance Portability and Accountability Act - U.S. law protecting patient privacy.

**I**

**ICD Code:** International Classification of Diseases code used to identify diagnoses.

**Insurance Payer:** Insurance company that pays claims.

**J**

**K**

**L**

**M**

**MRN (Medical Record Number):** Unique identifier assigned to each patient.

**N**

**NPI (National Provider Identifier):** Unique identification number for healthcare providers.

**No-Show:** When patient doesn't arrive for scheduled appointment without cancelling.

**O**

**P**

**Patient Portal:** Secure online website where patients access health information.

**Prior Authorization:** See Authorization.

**Provider:** Healthcare professional (doctor, nurse practitioner, etc.) providing care.

**Q**

**R**

**RBAC (Role-Based Access Control):** Security system that restricts access based on user roles.

**RCM (Revenue Cycle Management):** Process of managing claims, payments, and revenue.

**Refill:** Renewal of prescription for additional supply of medication.

**S**

**STAT:** Medical term meaning immediately/urgently.

**T**

**Telehealth:** Healthcare services provided via video consultation.

**U**

**V**

**Vital Signs:** Clinical measurements including blood pressure, heart rate, temperature, respiratory rate, and oxygen saturation.

**W**

**Waitlist:** List of patients waiting for appointment when no slots available.

**X**

**Y**

**Z**

---

## 24. Form Management

### 24.1 Building a Template

1. Go to **Patients → Form Templates** and click **New Template**
2. Enter the form name, description, category and specialty
3. Click a field type to add it, then set its label, help text and options
4. Mark fields **Required** where you cannot do without the answer
5. Use **Conditional Visibility** to show a question only after a certain answer
6. Optional: **Require Signature**, **Require Witness**, and translations
7. Check it with **Preview Form**, then click **Save Template**

**Field types:** text, text area, dropdown, radio buttons, checkbox, multi-checkbox, date, number, email, phone, rating scale, signature, section heading, paragraph, medication list and insurance payer.

### 24.2 Versions

Saving a change makes a new version. Each submission keeps the version the patient filled in. Open **Version History** to see earlier ones or **Restore this version**.

### 24.3 Sending a Form

- Click **Send Form to Patient** on a template and choose the patient
- Default intake forms go out when you register a patient
- Forms can also be sent from a new telehealth session, a diagnosis, or automatically with a service

The patient finds them under **Forms Requested** in the portal or the app.

### 24.4 Reviewing Submissions

1. Go to **Patients → Form Submissions**
2. Open a submission and read the answers
3. Click **Approve** or **Reject**
4. Use **Export PDF** for a copy

Questionnaires such as PHQ-9 are scored when the patient submits them. **Form Audit Log** shows who did what.

### 24.5 Best Practices

- ✅ Keep intake forms short and ask only what you will use
- ✅ Use dropdowns where you want to compare answers
- ✅ Test a form as a patient before you send it
- ❌ Do not ask again for details already in the patient record

---

## 25. Accounting

### 25.1 Overview

**Operations → Accounting** is a double-entry ledger. The overview shows money owed to you (AR), money you owe (AP), the cash balance and draft entries waiting to be posted.

### 25.2 Chart of Accounts

1. Go to **Operations → Chart of Accounts** and click **New Account**
2. Enter the name and type: Asset, Liability, Equity, Revenue, Expense or a contra account
3. Set the normal balance, parent account, currency and opening balance
4. Under **Module Integrations**, link it to receivables, payables, billing or claims if it is used for them
5. Click **Create Account**

| Type | Normal balance | Examples |
|---|---|---|
| Asset | Debit | Bank, equipment, stock |
| Liability | Credit | Supplier bills, loans |
| Equity | Credit | Owner's capital |
| Revenue | Credit | Patient and insurance income |
| Expense | Debit | Salaries, rent, supplies |

Deactivate an account you no longer use. Its history stays.

### 25.3 Journal Entries

1. Go to **Operations → Journal** and click **New Entry**
2. Enter the date, type and description
3. Add at least two lines, each with an account and a debit or credit
4. Check that it says **Balanced**, then click **Create Entry**
5. The entry is a **Draft**. Click **Post** to make it count

To undo a posted entry, **void** it. This reverses its effect on the balances and keeps the record.

### 25.4 Receivables

**Operations → Receivables** lists money owed by patients and insurers. Click **New AR Record** for the type, payer, amount and dates. Use the aging groups (current, 1-30, 31-60, 61-90, 91-120 and over 120 days) to decide whom to contact first.

### 25.5 Payables

**Operations → Payables** lists bills you owe. Click **New AP Record**, enter the vendor, invoice number, amount, dates and expense category, then have it **Approved**.

### 25.6 Bank Reconciliation

1. Go to **Operations → Reconciliation** and start a new one
2. Choose the account, the period and the **Statement Balance** from your bank
3. Compare it with the **System Balance**
4. Find and correct any difference, then click **Complete**

### 25.7 Statements and Financial Reports

**Operations → Statements** creates a statement for a patient or payer, which you mark as sent.

The trial balance, income statement, balance sheet and AR aging report are under **Insights → Accounts**.

### 25.8 Best Practices

- ✅ Reconcile every bank account monthly
- ✅ Post drafts before you run month-end reports
- ✅ Write descriptions a colleague would understand
- ⚠️ Card and desk payments update the **invoice**, not the ledger. Enter the matching journal entry, or have your accountant do so

---

## 26. Inventory Management

### 26.1 Overview

**Operations → Inventory** shows the number and value of items, low stock, items expiring within 30 days and recent movements.

### 26.2 Items

1. Go to **Operations → Items** and click **New Item**
2. Enter the name, type and unit of measure (all required)
3. Add the category, main supplier, SKU, barcode, unit cost and selling price
4. Set the **Reorder Level** (when to warn) and **Reorder Quantity** (how much to buy)
5. Switch on **Lot / Batch Tracked**, **Expiry Date Tracked** or **Requires Refrigeration** where it applies
6. Click **Create Item**

You can load many items at once. See Importing Data.

### 26.3 Stock Movements

1. Go to **Operations → Stock** and click **Record Stock Movement**
2. Choose the item and the movement type

| Type | Use it when |
|---|---|
| Stock In (Receipt) | Goods arrive |
| Stock Out (Dispense) | You use or sell an item |
| Adjustment | A count does not match |
| Transfer | Stock moves between places |
| Return | Goods go back |
| Write-off / Expired | Stock is damaged or out of date |

3. Enter the date and quantity (always positive), and the lot and expiry date if tracked
4. Click **Record Movement**

### 26.4 Low-Stock Alerts

When an item falls to its reorder level, the people who can reorder are told once, on the channels they chose in **My notifications**. The alert resets when stock rises again. **Forecast reorder** suggests quantities, if your practice uses that AI feature.

### 26.5 Purchase Orders

1. Go to **Operations → Purchase Orders** and click **New Purchase Order**
2. Choose the supplier and the dates
3. Add items, quantities and costs, then click **Create Purchase Order**
4. Someone with permission clicks **Approve**
5. When the goods arrive, click **Receive**. Stock goes up for the whole order

Check the delivery first: **Receive** books in the full order. If something is missing, correct it with an **Adjustment**.

### 26.6 Suppliers and Categories

**Suppliers** keep contact details, tax ID and payment terms (Net 15 to 90, COD, prepaid or consignment). **Categories** group items and can sit inside each other. Switch off a category you no longer use rather than deleting it.

### 26.7 Best Practices

- ✅ Set reorder levels from real use, not guesses
- ✅ Record use the same day
- ✅ Count stock every quarter
- ❌ Do not write off stock without a note explaining why

---

## 27. Subscription Plans & Licensing

### 27.1 What Each Plan Includes

| Module | Listing (free) | Essentials | Clinical Pro | Enterprise | On-Premises |
|---|:---:|:---:|:---:|:---:|:---:|
| Public page and booking requests | ✅ | ✅ | ✅ | ✅ | ✅ |
| Calendar, patients, EHR, prescriptions, labs | — | ✅ | ✅ | ✅ | ✅ |
| Patient portal and secure messages | — | ✅ | ✅ | ✅ | ✅ |
| Forms, reports, accounting, inventory | — | ✅ | ✅ | ✅ | ✅ |
| Telehealth | — | — | ✅ | ✅ | ✅ |
| Billing and claims | — | — | ✅ | ✅ | ✅ |
| CRM, services and packages | — | — | ✅ | ✅ | ✅ |
| Medical camps | — | — | ✅ | ✅ | ✅ |
| Third-party integrations | — | — | — | ✅ | ✅ |

Current prices are shown on the sign-up page and under **Settings → Subscription Plans**.

### 27.2 Why You See What You See

A screen appears only when your **plan** includes it **and** your **role** allows it. Your **specialty** can hide screens you do not need, and an administrator can show them again. Nothing can reveal a screen your plan does not include.

### 27.3 Providers, Locations and Storage

Each plan includes a number of providers, locations and gigabytes of hosted storage. **Staff accounts and patients are unlimited.**

1. Go to **Settings → Subscription Plans**
2. See what is included and what you use
3. Add or remove extra providers or locations, check the monthly cost and click **Save changes**

If you reach a limit, AureonCare refuses the new provider or location and tells you what to do.

### 27.4 Changing Plan

1. Go to **Settings → Subscription Plans** and click **Switch to** next to the plan
2. Read the summary: unused time on the old plan is credited and the new plan is charged in proportion
3. Confirm

A change to a smaller plan is refused while you use more than it allows. Reduce the number of providers or locations first.

### 27.5 Trial and Free Listing

- A **free trial** needs no card. If you do not subscribe before it ends, the workspace becomes read-only
- The **free Listing** has no end date. It gives you a public page and booking requests, and nothing else
- From a Listing you can start **one** free trial of a paid plan

### 27.6 Licence Keys

On-premises installations run on a licence key issued by AureonCare. It sets the plan, the limits and the end date. Ask support when you need a new one.

---

## 28. Secure Messaging

**🆕 NEW IN V1.4** — Found under **Patients → Engagement → Messages**

Secure Messaging provides threaded conversations between colleagues, and between the practice and its patients, inside AureonCare rather than over email or text.

### 28.1 Why Use It

- Patient messages stay attached to the practice record rather than sitting in a personal inbox
- Message bodies and attachments are encrypted before they are stored
- Conversations are visible to the care team, so cover arrangements work
- Documents sent by a patient can be filed straight into their chart

⚠️ **Warning:** Secure Messaging is not for emergencies. Tell patients to call the practice or emergency services for anything urgent.

### 28.2 The Inbox

Open **Patients → Engagement → Messages**. The inbox has two panes:

- **Left:** your conversation threads, newest activity first
- **Right:** the selected conversation

Staff-to-staff and staff-to-patient threads share one inbox — they are not split across separate screens.

**Unread Messages:**

The message icon in the header carries a count of unread conversations. Click it from anywhere to jump to the inbox.

### 28.3 Starting a Conversation

1. Click **New Message**
2. Choose who you are writing to:
   - **Colleague** — search staff by name
   - **Patient** — search by name or MRN
3. Add more participants if the conversation needs them
4. Enter a subject
5. Type your message
6. Attach documents if needed
7. Click **Send**

✅ **Note:** Patients see only the threads they are a participant in. They never see staff-only conversations.

### 28.4 Replying

1. Select the thread
2. Type in the reply box at the bottom
3. Attach files if needed
4. Click **Send**

The thread updates for every participant. Patients are notified by email, and by WhatsApp if they have opted in.

### 28.5 Attachments

1. Click **Attach a file** in the message box. Files can be up to 5 MB each, five per message
2. If the conversation is about a patient, choose where the document goes:

| Choice | What happens |
|---|---|
| **Records** | Filed under Patient Records, visible in the chart and the portal |
| **Request** | Filed under Forms Requested. The patient must open and acknowledge it |
| **Chat** | Stays in this conversation only |

3. Click **Send message**

Documents a patient sends are added to their records for your team to review. Every attachment is scanned first; one that looks suspicious is held for an administrator.

### 28.6 Patient View

Patients reach messaging as a **Messages** tab in the Patient Portal.

They can:
- Read threads they are part of
- Reply
- Attach documents such as photos of an insurance card or a referral letter
- See when a message has been read

They cannot:
- Start a thread with a staff member who is not part of their care
- See staff-only conversations
- See other patients' threads

### 28.7 Privacy & Retention

- Message bodies and attachment contents are encrypted before being written to the database
- Encryption is at rest under a key the practice controls — it is **not** end-to-end encryption, and this is deliberate: retention, legal hold, audit, and clinical coverage all require the practice to retain access
- Messages are covered by the audit trail
- Messages are retained and archived under the same rules as other patient records

### 28.8 Best Practices

- ✅ Answer patient messages within one business day
- ✅ Set expectations with patients about response times
- ✅ File clinically significant messages into the chart
- ✅ Use messaging for follow-up questions, results discussion, and admin queries
- ❌ Don't use messaging for urgent clinical problems
- ❌ Don't discuss one patient in another patient's thread
- ❌ Don't move a clinical conversation to personal email or text

---

## 29. Mobile App

### 29.1 Getting Started

One app serves patients and staff. It opens the right screens for your account.

✅ **Note:** The app is being prepared for the App Store and Google Play. Until it is listed there, ask your practice how to install it.

1. Open the app. If your practice runs its own server, tap **Change server** and enter the address
2. Sign in with your password, Google or Microsoft
3. If your practice requires two-factor authentication, enter your code or set it up on screen
4. Allow Face ID, Touch ID or fingerprint to unlock it faster next time
5. Allow notifications

### 29.2 For Patients

| Where | What you can do |
|---|---|
| **Home** | See your next visit and anything waiting for you |
| **Visits** | See, move or cancel visits, join a video call, add a visit to your calendar |
| **Book** | Book a visit |
| **Messages** | Write to your care team and send photos |
| **More** | Records and forms, bills and payments, sick notes, profile, find a practice; also classes, membership, meal plan, food diary and privacy when your practice uses them |

**Food diary:** search for a food or scan its barcode, then add the amount and a photo. **Save** keeps a copy of your own documents on your phone.

### 29.3 For Staff

| Tab | What you can do |
|---|---|
| **Today** | Your day, and approvals waiting |
| **Schedule** | Appointments |
| **Messages** | Colleagues and patients |
| **Patients** | Look someone up, open the chart, add a quick note, record a visit |
| **Tasks** | Your open tasks |
| **More** | Approvals, waitlist, recalls due, invoices and payments, camps, forms, two-factor, switch practice |

A **tablet** has room for more tabs. Clinicians also get Chart and Orders, the front desk gets Camps and Billing, and administrators get Chart, Billing and Practice.

### 29.4 Taking Payments on the Phone

Open **More → Invoices and payments**, choose an invoice, and take cash, a cheque, a transfer or a card. Cards work with a Stripe card reader or **Tap to Pay**.

Tap to Pay on iPhone needs Apple's approval for the app and is not available yet. Your practice must have finished **Settings → Card payments**.

### 29.5 Deleting Your Account

You can delete your own account in the app from your profile. The practice keeps the medical record.

### 29.6 Problems

| Problem | What to do |
|---|---|
| Cannot sign in | Check the server address, then try the web version |
| Biometric unlock stopped working | Sign in with your password once |
| No notifications | Allow them in the phone's settings, then check your choices in the app |
| A tab is missing | Your role, plan or practice does not use it |

---

## 30. Account Security

### 30.1 Setting Up Two-Factor Authentication

Two-factor authentication (2FA) asks for a code from your phone as well as your password. It is required in every new practice, and an administrator can require it in older ones.

**When you are asked at sign-in**

1. Enter your email and password, or choose Google or Microsoft
2. Install an authenticator app, such as Google Authenticator, Microsoft Authenticator, 1Password or Authy
3. Scan the QR code, or type the key shown
4. Enter the 6-digit code
5. Save your **recovery codes**, tick **I have saved my recovery codes** and click **Continue**

The set-up screen lasts 10 minutes. If it runs out, sign in again.

**When it is optional:** open **My profile → Security** and follow the same steps.

### 30.2 Recovery Codes

Each code signs you in **once** if you do not have your phone. They are shown one time only.

- Keep them in a password manager or on paper, away from the phone
- **New recovery codes** makes a new set and cancels the old one
- If you lose the phone **and** the codes, ask a practice administrator to reset your 2FA (Settings → User Management → **Reset 2FA**). The only administrator? Email support@aureoncare.tech

**Resetting a colleague's 2FA (administrators).** Confirm who is asking (in person, or call a number you already have). Then Settings → User Management → **Reset 2FA** next to the person, choose why (lost or stolen phone, new or replaced phone, locked out, security concern, other), write the reason (at least 10 characters) and click **Reset 2FA**. Their app and recovery codes stop working, they are signed out everywhere and emailed, and they set 2FA up again at their next sign-in if the practice requires it. Every reset is kept with who, when and why, and is in the Audit Log; it cannot be edited. You cannot reset your own 2FA this way.

To turn 2FA off you need your password **and** a current code. If your practice requires it, you cannot turn it off.

### 30.3 Rules for the Whole Practice

In **Settings → Team access & security**, an administrator can set:

| Setting | What it does |
|---|---|
| **Sign out after inactivity** | Between 5 and 1440 minutes. 30 minutes applies if you never set it |
| **Require two-factor authentication** | Everyone sets it up at their next sign-in. New practices always have this on |
| **Email domain** | Lets colleagues join with a work address, after you prove you own the domain |
| **New signups** | Need approval, Join immediately, or Not allowed |

### 30.4 Locked Accounts

Four wrong passwords or codes lock an address for 15 minutes. It then unlocks by itself. To unlock someone sooner, open **Settings → User Management** and click **Unlock**, or **Unlock now** in a patient's portal panel. Resetting the password also unlocks it.

### 30.5 Letting Colleagues Join by Work Email

1. In **Team access & security**, enter your domain and click **Claim domain**
2. Add the TXT record shown to your domain's DNS settings
3. Verify the domain
4. Choose the role for new people and whether they need approval

Free mail domains such as gmail.com cannot be claimed. Keep **Need approval** on: a work address does not prove someone should see patient records.

### 30.6 What Is Recorded

Sign-ins, changes, exports and **every time a patient record is opened** are written to the audit log. It records what was opened, not what it said, and nobody can edit or delete it. Only administrators can read it, under **Settings → Audit Logs**.

### 30.7 Checklist for Administrators

- ✅ Keep two administrators, so one can unlock the other
- ✅ Check that everyone has saved their recovery codes
- ✅ Remove people on the day they leave
- ✅ Look at join requests and held files every week
- ✅ Shorten the inactivity limit on shared computers
- ❌ Never share an account. The audit log cannot tell two people apart

---

## 31. Medical Camps

**🆕 NEW IN V1.5** — Found under **Scheduling → Medical Camps** | Clinical Pro and above

Medical Camps supports time-boxed outreach events held at a venue your practice does not own — a school hall, a community centre, a partner site.

### 31.1 How a Camp Differs From a Clinic Day

A camp is **not** a slot calendar. Nobody books a 09:20 appointment. Instead:

- Attendees arrive as walk-ins and are registered at a desk
- They receive a **queue token**
- They move through a pipeline of **stations** — registration, vitals, consultation, pharmacy, and so on
- Each station has its own queue

A camp is a scheduling and reporting context laid over your normal clinical records. Notes, diagnoses, prescriptions and lab orders written at a camp live in the usual places — there is no second clinical system to reconcile afterwards.

### 31.2 Camp Planning

**Scheduling → Medical Camps → Camp Planning**

**Creating a camp:**

1. Click **+ New Camp**
2. Enter the camp details:

| Field | Description |
|-------|-------------|
| **Camp Name** | What the event is called |
| **Venue** | Choose a location, or create one of type *Camp* (see Section 32) |
| **Start / End Date** | The window the camp runs |
| **Sponsor** | Organisation funding or hosting, if any |
| **Expected Attendance** | Used for planning supplies and staffing |

3. Add the **services** the camp will offer
4. Define the **stations** attendees pass through, in order
5. Assign **staff** to stations
6. List the **supplies** the camp needs — drawn from Inventory where you track it
7. Click **Save**

**Camp statuses:**

- 📝 **Draft** — Being planned, not visible to the desk
- 📋 **Published** — Plan agreed, staff and stations fixed
- ▶️ **In Progress** — Running; the desk and board are live
- ✅ **Completed** — Finished; reporting available
- ❌ **Cancelled** — Called off

### 31.3 Registration Desk

**Scheduling → Medical Camps → Registration Desk**

Built for speed under queue pressure.

**Registering an attendee:**

1. Enter **name**, **phone number** and **age**
2. Capture **consent**
3. Click **Register**
4. A **queue token** is issued and printed or shown

✅ **Note:** A camp registration is deliberately *not* a patient record. The patient index requires an MRN and an exact date of birth; a registration desk has a name, a number and an approximate age. Keeping them separate is what lets the desk move quickly without filling your patient list with half-complete records.

**Consent is required.** An attendee without recorded consent cannot be started at a station — the check is enforced at the station as well as at the desk, so "we'll take the consent later" is not available under pressure.

### 31.4 Promoting a Registration to a Patient

When a camp attendee becomes an ongoing patient — a referral, a follow-up, a prescription to dispense later — promote their registration.

1. Open the registration
2. Click **Promote to Patient**
3. The system shows **existing patients who may be the same person**, with phone-number matches ranked highest
4. Either:
   - **Link** to an existing patient, or
   - **Create** a new patient record
5. Supply a **date of birth**

⚠️ **Warning:** Promotion will not invent a date of birth. Enter the real one, or explicitly ask for an estimate — in which case the record is marked as holding an estimated date, so nobody later mistakes it for a verified one.

💡 **Tip:** Promotion is the only bridge between camp registrations and your patient index, and it always shows possible duplicates first. That makes merging a decision someone made, rather than something that happened by accident at volume.

### 31.5 Station Board

**Scheduling → Medical Camps → Station Board**

A live view of the camp while it runs:

- Every station, with its current queue length
- Average and current waiting time per station
- Which attendee is in progress at each station
- Completed counts per station

Use it to spot a bottleneck and move staff while the camp is still running.

**Working a station:**

1. Select your station
2. Call the next token
3. Click **Start Visit** — refused if consent was never recorded
4. Deliver care and document it as you normally would
5. Click **Complete** — the attendee moves to the next station in the pipeline

### 31.6 Camp Outcomes

**Scheduling → Medical Camps → Camp Outcomes**

Two distinct reports:

**Clinical report** — for the practice. Full detail: attendees seen, conditions found, referrals made, prescriptions issued, throughput per station and per hour.

**Sponsor report** — for the funding organisation. Aggregate only, built from an explicit list of permitted fields rather than by filtering the clinical report.

⚠️ **Privacy:** In the sponsor report, any category with fewer than five people is merged into a larger bucket. In a camp of eighty, a count of one plus local knowledge identifies somebody. Do not work around this by exporting the clinical report to a sponsor.

**Exports:** PDF, Excel and CSV.

### 31.7 Best Practices

- ✅ Create the venue as a **Location** before planning the camp
- ✅ Publish the camp before the day so the desk and board are ready
- ✅ Order stations in the sequence attendees physically walk
- ✅ Record consent at registration, every time
- ✅ Promote registrations the same day, while staff still recall the attendee
- ✅ Send sponsors the sponsor report, never the clinical one
- ❌ Don't register attendees as full patients to "save time later" — it fills the index with incomplete records
- ❌ Don't skip the consent step under queue pressure; the station will refuse the visit anyway

---

## 32. Locations

### 32.1 Types of Location

| Type | Use it for |
|---|---|
| **Clinic** | A permanent site |
| **Camp venue** | An outreach event |
| **Mobile unit** | A vehicle or travelling service |
| **Partner premises** | A site run by someone else |

### 32.2 Adding a Location

1. Go to **Settings → Locations** and click **Add site**
2. Enter the name, type and time zone
3. Add the address, phone, email and notes
4. Click **Save**

One site is always the **primary site**. Anything without a site belongs to it. To change it, click **Make primary site**. Your plan sets how many locations you can have.

### 32.3 Closing a Location

Choose **Deactivate site** when a site closes. It stays on old records and can be switched on again. **Delete site** cannot be undone; the records that used it keep everything except the site's name.

### 32.4 Best Practices

- ✅ Set the right time zone, because appointment times depend on it
- ✅ Add a site before you schedule anything there
- ✅ Choose which sites are shown to the public under Practice Profile

---

## 33. Practice Setup Wizard

**🆕 NEW IN V1.5** — Found under **Settings → Practice → Practice Setup** | Administrators only

A new practice starts generic: every module visible, every menu item present, no services defined. The Practice Setup Wizard configures AureonCare for what your practice actually does.

### 33.1 The Six Steps

| Step | What it does |
|------|--------------|
| **1. Profile** | Practice name, address, contact details |
| **2. Specialty** | Choose one or more specialties |
| **3. Services** | Review the starter services your specialty suggests |
| **4. Providers** | Add clinicians and their specialties |
| **5. Forms** | Review the intake and clinical forms your specialty suggests |
| **6. Review** | See everything that will change, then apply |

You can leave the wizard at any step and return — your progress is saved.

### 33.2 Specialty Packs

A specialty pack is a starting configuration: suggested services, forms, and terminology for a kind of practice.

**Available packs:**

🆕 **UPDATED IN V1.6:** Starter content packs now cover all **36 top-level specialties**, up from four. The four below shipped first and are the most fully developed; the rest provide starter services, forms and terminology for their field.

| Pack | Covers |
|------|--------|
| **Behavioural Health** | Counselling and behavioural health practice |
| **Dentistry** | General dental practice, chair-side appointments |
| **Ophthalmology** | Refraction and investigation workflows |
| **Paediatrics** | Well-child visits and immunisation schedules |
| **+ 32 more** | One per remaining top-level specialty |

Choosing a pack does not commit you to it. Step 6 shows exactly what would be created or changed before anything happens.

### 33.3 What a Pack Will and Will Not Do

**A pack will:**
- Create services, forms and terminology you do not already have
- Hide modules your specialty typically does not use

**A pack will never:**
- Overwrite anything you have edited — it reports a **conflict** and leaves your version alone
- Take ownership of a service or form it did not create
- Reveal a module your subscription tier or your role does not permit

✅ **Note:** The third point matters. Specialty can only ever *narrow* the menu, never widen it. A pack cannot be used to reach a feature your plan does not include.

### 33.4 Module Visibility

From V1.5 there are three filters on what you see:

```
visible  =  (what your plan includes  ∩  what your role permits)
            minus  (what your specialty hides, unless an admin pinned it back)
```

**Pinning a module back:**

If your specialty hid something you do use:

1. Go to **Settings → Practice → Practice Setup**
2. Open **Hidden modules**
3. Click **Pin** next to the module
4. It reappears in the navigation for everyone whose plan and role allow it

💡 **Tip:** Hiding is a convenience, not a restriction. Anything your plan covers can always be pinned back.

### 33.5 Re-running the Wizard

You can run the wizard again at any time — to add a second specialty, or after a pack update.

Re-running:
- Shows a fresh preview of what would change
- Still refuses to touch anything you have edited since
- Leaves your pinned modules pinned

### 33.6 Best Practices

- ✅ Run the wizard before adding real patient data
- ✅ Read the Step 6 preview properly — it is the last point before changes apply
- ✅ Adjust seeded services and forms afterwards; they are starting points, not rules
- ✅ Pin back any module your specialty hid but you actually use
- ❌ Don't expect a pack to overwrite your edits — it is designed not to
- ❌ Don't choose a specialty you do not practise just to get one of its forms; copy the form instead

---

## 34. AI Suite

**🆕 NEW IN V1.6** — Found under **Settings → Integrations → AI** | Administrators configure, everyone uses

The AI Suite adds optional AI assistance across the platform. It is **off by default**, every feature is switched on individually, and nothing an AI produces reaches a patient record without a person approving it.

### 34.1 The Governing Rule

> **Every AI output is a draft until a named reviewer accepts it.**

AI never writes to a chart, sends a message, or submits a claim on its own. It produces a suggestion, the suggestion waits in a review queue, and a person with the right role accepts, edits or rejects it. For clinical features, that person must be a clinician.

### 34.2 Bringing Your Own Key

AureonCare does not resell AI. You supply a key from a provider you already have a relationship with.

| Provider | Notes |
|----------|-------|
| **Anthropic Claude** | |
| **OpenAI** | |
| **Azure OpenAI** | Your own Azure tenancy |
| **Google Gemini** | |
| **Mistral AI** | EU-hosted |
| **Offline / self-hosted** | Any OpenAI-compatible endpoint you run yourself |

**Adding a provider:**

1. Go to **Settings → Integrations → AI → Providers**
2. Choose the provider
3. Paste your API key
4. For a cloud provider, confirm you hold a **BAA or DPA** with them
5. Click **Test** to verify the key works
6. Save

⚠️ **Warning:** Patient data cannot be sent to a cloud provider until the BAA/DPA confirmation is ticked. This is a deliberate gate — it is your practice's legal relationship with that provider, not AureonCare's.

✅ **Note:** Keys are encrypted at rest and never shown again after saving. To change one, replace it.

💡 **Tip:** If your compliance position does not allow patient data to leave your infrastructure at all, use the **offline / self-hosted** option and point it at a model you run.

### 34.3 How Patient Data Is Protected

Before anything is sent to a provider, identifying details are **replaced with placeholders**. The response comes back with placeholders still in it, and AureonCare puts the real values back.

- The mapping between placeholder and real value is kept for the duration of one request
- The originals in that mapping are encrypted
- An auditor can see exactly which values were substituted
- Requests are logged under the **AI** module in the audit trail

### 34.4 The Thirteen Features

Each can be switched on or off independently, with its own provider and model.

**Clinical — reviewer must be a clinician**

| Feature | What it does |
|---------|--------------|
| **Ambient Scribe** | Drafts a SOAP note from a visit transcript. Marks anything uncertain with `[verify]`, and will not invent vitals, doses or diagnoses |
| **Chart Copilot** | Answers questions about a patient's chart |
| **Coding Suggestions** | Proposes ICD-10 and CPT codes, each with the supporting sentence it came from |
| **Lab Explanations** | Puts a result into plain language |
| **Document Extraction** | Pulls structured data out of an uploaded document |

**Revenue cycle**

| Feature | What it does |
|---------|--------------|
| **Claim Scrubbing** | Reviews a claim before submission for likely denial reasons (code pairing, modifiers, medical necessity) alongside the automatic rule checks, and on the denial form drafts an appeal. Advisory: the rule checks decide whether a claim can be submitted |
| **Prior Authorisation** | Drafts a prior-authorisation request |

**Operational**

| Feature | What it does |
|---------|--------------|
| **Message Drafts** | Drafts a reply to a patient message |
| **No-Show Prediction** | Flags appointments at risk of a no-show |
| **Recall Outreach** | Suggests who to contact first and drafts the message |
| **Inventory Forecast** | Projects stock needs |
| **Camp Summaries** | Summarises a medical camp's outcomes |
| **Help Assistant** | Answers questions about using AureonCare |

### 34.5 Switching a Feature On

1. Go to **Settings → Integrations → AI → Features & cost**
2. Find the feature
3. Choose the **provider** and **model** it should use
4. Set the **reviewer roles** who may approve its output
5. Toggle it **on**
6. Save

The screen shows, per feature:
- Estimated **cost per use** and **per month**
- Actual **usage** so far this month
- Any **limit** you have set

💡 **Tip:** Turn on one feature, watch the cost and the review queue for a week, then decide about the next. Switching everything on at once makes both the bill and the queue hard to reason about.

### 34.6 The Review Queue

**Settings → Integrations → AI → Review queue**, and in your notifications.

**Statuses:**

| Status | Meaning |
|--------|---------|
| **Pending** | Waiting for a reviewer |
| **Accepted** | Approved as written |
| **Edited** | Approved after the reviewer changed it |
| **Rejected** | Discarded |
| **Expired** | Nobody reviewed it in time |

**Reviewing a draft:**

1. Open the draft
2. Read it against the source — the transcript, the chart, the document
3. Then either:
   - **Accept** — apply as written
   - **Edit** — change it, then apply
   - **Reject** — discard it

⚠️ **Warning:** Read AI output against its source before accepting. The Ambient Scribe marks uncertainty with `[verify]`, but it is not able to flag everything it got wrong. Accepting is a clinical act and is recorded as yours.

### 34.7 Working With AI Drafts

Accepted drafts push straight into the right place rather than leaving you to retype:

- **SOAP text** goes onto the clinical note
- **Suggested codes** go onto the diagnosis
- **Medications** go to Prescriptions — and if a drug is not in the formulary, similar ones are suggested
- **Tests** go to Lab Orders

Drafts render as formatted text, so headings and lists survive the transfer.

**AI assist buttons** appear on the screens where each feature applies, rather than in a separate AI area.

### 34.8 Best Practices

- ✅ Confirm your BAA or DPA before sending patient data anywhere
- ✅ Start with one or two features and watch the cost
- ✅ Set reviewer roles deliberately — the default is restrictive for a reason
- ✅ Clear the review queue daily; expired drafts are wasted spend
- ✅ Read every clinical draft against its source
- ✅ Review AI audit entries alongside your other audit logs
- ❌ Don't accept a draft you have not read
- ❌ Don't treat `[verify]` markers as the only things worth checking
- ❌ Don't give clinical reviewer roles to non-clinical staff to clear the queue faster

---

## 35. Practice Directory

**🆕 NEW IN V1.6** — Found under **Settings → Practice → Practice Profile**

The Directory lets a practice publish a plain public page and, if it chooses, be found by patients searching at **/find**.

✅ **Note:** There are no reviews, no ratings, no patient data, and no third-party scripts on these pages.

### 35.1 Visibility — Off by Default

| Setting | What it means |
|---------|---------------|
| **Off** (default) | The page does not exist. Even someone with the link gets a 404 |
| **Link only** | Reachable by link or QR code, but told not to index. Optionally served at an unguessable address you can re-issue |
| **Searchable** | Indexable, and included in /find results |

**Changing visibility:**

1. Go to **Settings → Practice → Practice Profile**
2. Set **Visibility**
3. Save

💡 **Tip:** An unguessable address keeps working after you switch to Searchable, so a QR code already printed on a leaflet does not break.

### 35.2 What the Page Contains

- Practice name and an "about" description
- Contact details
- Specialties, chosen from the catalogue
- Selected locations (Section 32)
- Photos
- Providers who have **consented** to be listed, showing only what each chose
- A **Book** button for providers who offer online booking

### 35.3 Provider Listing Consent

⚠️ **An administrator can never list a provider.** Only the provider can.

**To consent (as a provider):**

1. Click your avatar and open **My profile**
2. Open **Practice profile listing**
3. Choose what to show: specialties, a short bio, languages, a photo
4. Read and accept the consent text
5. Save

**To withdraw:** return to the same screen and withdraw. You come off the public page and out of search.

**What an administrator can do:** hide a provider who has consented — for example while they are on leave. They cannot add one who has not consented, and they cannot change what a consented provider chose to show.

### 35.4 Photos

- JPEG or PNG only, checked by content rather than filename
- Maximum 2 MB
- **Embedded metadata is stripped**, including GPS coordinates
- Providers may upload their own photo, which an administrator then approves

### 35.5 Public Search at /find

Patients search in one box. They can type a specialty, a place, a name, or a mixture.

**What it understands:**
- Specialties from the catalogue, plus everyday wording — "skin doctor", "eye doctor", "pediatrician", "GP", "ob gyn"
- A place — city, region, postcode, or "in Leeds" / "near Leeds"
- Provider and practice names, with tolerance for typos

**How results are ranked:** specialty match, then place, then name, then distance, then alphabetically. **There is no paid placement.**

**What appears:** only practices set to **Searchable** with an active subscription, and only providers who consented and are not hidden. Link-only and Off practices can never appear.

### 35.6 Search Privacy

- Searches are **never logged** — not even when one fails
- The query goes in the request body, never the address bar, so it is not in browser history or server logs
- Results are not cached by the browser and are not indexed
- **"Near me"** is rounded to roughly one kilometre in the browser, rounded again on the server, used once for that search, and never stored

### 35.7 Best Practices

- ✅ Leave visibility **Off** until the page is actually ready
- ✅ Use **Link only** while you review it internally
- ✅ Ask providers to complete their own listing rather than chasing consent for them
- ✅ Keep locations current — patients navigate by them
- ✅ Re-issue the unguessable address if a leaflet goes astray
- ❌ Don't put patient stories or testimonials in the about text
- ❌ Don't upload a photo that includes a patient

---

## 36. Working in Several Practices

**🆕 NEW IN V1.6**

One person can now belong to more than one practice with a single account — a locum, a consultant covering two sites, a clinician who also runs their own clinic.

### 36.1 How It Works

Your account has a **membership** in each practice, each with its own role. You are always working in exactly one at a time — the **active** practice.

What follows the active practice:
- Your **role**, and therefore what you can see and do
- The **data** you see — patients, appointments, everything
- Your **session timeout**, and whether 2FA is required

### 36.2 Switching Practice

1. Click the **practice switcher** in the top bar
2. Choose the practice

You are issued a fresh session for that practice. Other open tabs reload into it, so you are never looking at two practices at once by accident. The practice you switch to becomes the one you start in next time you sign in.

⚠️ **Note:** If the practice you are switching to requires 2FA and you have not set it up, you will be asked to enrol before you can continue.

### 36.3 Being Added to a Second Practice

An administrator at the other practice invites you using the email address you already use.

When you accept:
- Enter your **existing** password — it is checked, not replaced
- Or accept with Google or Microsoft

The practice is added to your account. You keep one login, one password, one set of recovery codes.

### 36.4 What Administrators Can and Cannot Do

For a colleague who also works elsewhere, an administrator of **your** practice can:
- ✅ Set their role **in this practice**
- ✅ Remove them from **this practice**

They cannot:
- ❌ Change their name, email address or password
- ❌ Change their status at another practice
- ❌ See their work at another practice

✅ **Note:** This is deliberate. A shared account must not be capturable by whichever practice edits it first.

**Removing a membership takes effect immediately** — the person's sessions in that practice end at once. Their account, and their other practices, are untouched.

### 36.5 What Counts Where

Figures are scoped to the practice you are in, not the platform:

- User lists and seat counts
- Provider lists, and the providers a patient can book
- Camp rosters
- Permission roles
- Report user statistics

✅ **Note (V1.6):** Report user statistics previously counted every account on the platform. They now count this practice only — so the number may be lower than you are used to, and more accurate.

### 36.6 Best Practices

- ✅ Check the practice switcher before starting clinical work
- ✅ Give a shared colleague the narrowest role that works in your practice
- ✅ Remove a membership the day someone stops working with you
- ✅ Enrol in 2FA once — it travels with your account
- ❌ Don't create a second account for a second practice; ask for an invitation to the one you have
- ❌ Don't assume a colleague's role elsewhere matches the one you gave them

---

## 37. Specialty Clinical Tools

### 37.1 Switching Tools On

These tools follow the specialties you chose in **Settings → Practice Setup**. Add the specialty and the chart tab appears.

### 37.2 Dental Chart

1. Open the patient's **Dental Chart** tab and click one or more teeth. FDI numbers are shown with Universal numbers below
2. Choose the type: Condition found, Existing work, Planned treatment or Treatment done today
3. Pick the condition or work, the surfaces, and CDT codes with a fee
4. Save

The **Treatment plan** lists planned work. Click **Mark done** when it is finished, then **Invoice selected** or **Dental claim (837D)**.

### 37.3 Gum Chart

1. Open **Gum Chart** and click **New gum chart**
2. For each tooth enter depth and recession at six points, bleeding, plaque, mobility and furcation
3. Click a tooth number to mark it missing
4. Save

The summary compares mean depth, deep sites, bleeding and plaque with the last exam.

### 37.4 Body Chart and Photos

1. Open **Body Chart** and click a region, front or back
2. Enter the finding, size, severity (0-10) and notes, then click **Add finding**
3. Open **Photos** to add a dated photo
4. Compare two photos side by side or on top of each other
5. Click **Mark resolved** when it has gone

Photos are encrypted and never shown in the portal.

### 37.5 Imaging

1. Open **Imaging** and click **Upload image**: JPEG, PNG or DICOM
2. Enter the type, date and the teeth or body site, then click **Save to record**
3. Open an image to zoom, rotate, change the brightness or measure
4. Tick two images to **Compare** them
5. Write the **Report / findings** and save

A DICOM file is opened in your browser and a viewing copy is stored. Keep the original in your imaging system. There is no direct link to X-ray sensors.

### 37.6 Outcome Measures

Send a questionnaire from **Forms**. It is scored when the patient submits it, and the **Outcome Measures** tab shows the trend.

| Area | Questionnaires |
|---|---|
| Depression and anxiety | PHQ-9, GAD-7, EPDS (after childbirth) |
| Trauma, distress and wellbeing | PCL-5, K10, WHO-5 |
| Alcohol | AUDIT |
| Pain and function | Pain rating, PSFS |

⚠️ **Warning:** PHQ-9 and EPDS include a question about self-harm. A positive answer raises an alert in the chart. Agree in your practice who acts on it, and how quickly.

### 37.7 Psychotherapy Notes

For mental-health practices. These private process notes belong to the person who wrote them. They are encrypted, kept apart from the medical record and never shown to colleagues, the portal, exports or the AI. Put anything others need for care in the normal notes.

### 37.8 Medication Monitoring

For psychiatry. A monitoring plan starts when you prescribe **clozapine, lithium, valproate, carbamazepine or an antipsychotic**.

- The **Monitoring** tab shows the checks due and lets you enter results
- Results outside the range are marked amber or red
- **Clinical → Medication monitoring** lists everyone with a red result or an overdue check
- Prescribers get one email a day about new ones, without patient details

You can set different ranges for a single patient. The built-in schedules are a starting point: check them against your own protocol.

### 37.9 Meal Plans and Food Diary

1. Open **Meal Plans** and click **New meal plan**
2. Enter the title, number of days, goal and targets
3. Search for foods and add them to each day and meal, in grams or servings
4. Check the daily average and the allergy warnings
5. Print it, or tick **Shared in the portal**

Foods come from the built-in list, your own foods or the USDA database. Patients keep a **food diary** in the portal or the app. You review it in the chart and leave comments, shared or private.

### 37.10 Homeopathy: Remedies and Repertory

**Clinical → Remedy library** lists remedies. **Clinical → Repertory** lists rubrics with graded remedies, in English and German; you can add your own. In the chart, the **Remedies** tab lets you compare rubrics and record what you prescribe.

AureonCare makes no claim about how well complementary therapies work.

### 37.11 Herbal Formulas

Build a formula in the chart, check its doses and cautions, finalise it, then dispense and label it. The full steps are in the Herbal Formulas guide.

### 37.12 Before You Rely on Them

Starter forms, codes, schedules and herb data were prepared by AureonCare's team and have **not had clinical review**. Check them against your own protocols first.

---

## 38. Taking Payments

### 38.1 Quotes and Invoices

1. Go to **Billing → Quotes & Invoices** and click **New Invoice**
2. Choose the patient and the due date
3. Add items, linked to a service or diagnosis if useful
4. Add a discount, coupon code or tax rate
5. Set the status to **Sent** and click **Create Invoice**

A quote becomes an invoice with **Convert to Invoice**. Member prices, included sessions and paid deposits are taken off automatically.

Each invoice also offers a **PDF**, a **superbill** the patient can send to their insurer, and a yearly **patient statement**.

### 38.2 Setting Up Card Payments

1. An administrator opens **Settings → Card payments**
2. Choose the country your practice is registered in. It cannot be changed later
3. Connect or open a **Stripe** account and complete Stripe's questions

Payments go to your own Stripe account. The payment page shows only the invoice number and the amount, never the care given.

### 38.3 Taking a Payment

| Method | How |
|---|---|
| **Card, by link** | Click **Pay link (card)** on the invoice and send it |
| **Card, in the portal** | The patient pays under **Bills** |
| **Card, in person** | Use a Stripe card reader or Tap to Pay in the mobile app |
| **Cash, cheque or bank transfer** | Open **Payments** on the invoice and click **Record payment**. A cheque needs its number |
| **Gift voucher** | Use **Take a voucher as payment** |

You can record part of the amount. The balance stays open.

**Mistakes:** use **Void (recorded in error)** with a reason for cash, cheque and transfer. Refund card payments in your **Stripe dashboard**.

### 38.4 Saved Cards and Autopay

Patients save a card and switch on autopay themselves, after agreeing to a short text. Each sent invoice is charged on its due date.

| Attempt | When |
|---|---|
| First | On the due date |
| Second | 1 day later |
| Third | 3 days after that |
| Last | 7 days after that |

The patient is told each time. A lost, stolen or expired card is not retried, and nor is a payment the bank wants the patient to confirm. After the last try the invoice stays open.

### 38.5 Memberships

**Create a plan**

1. Go to **Billing → Memberships** and click **New plan**
2. Enter the price and whether it is billed each month, quarter or year
3. Set the sessions included, the discount on other services, a joining fee and a minimum term
4. Tick **Patients can join in the portal** if you want
5. Click **Save plan**

**Enrol a patient** from the **Membership** tab in the chart. Bill by invoice each period, or by card automatically. Completed visits count against the included sessions.

Retiring a plan stops new members; existing ones keep it.

### 38.6 Gift Vouchers

**At the desk:** go to **Billing → Gift vouchers**, click **Sell a voucher**, and take the payment now or put it on an invoice. The code looks like *GV-XXXX-XXXX*.

**Online:** switch on **Sell gift vouchers on my public page**, then set the amounts, validity and terms. You need card payments and a public practice page.

**To use one:** enter the code, choose the invoice and click **Pay with voucher**. What is left stays on the voucher.

💡 **Tip:** Rules on expiry dates differ between countries. Check yours before you set one.

---

## 39. Connected Services

### 39.1 What You Can Connect

Integrations need the Enterprise or On-Premises plan. Only an administrator can change them, and you see only what applies in your country.

| Service | Region | What it does | Status |
|---|---|---|---|
| **Zoom, Google Meet, Teams, Webex** | All | Video visits | Connect your account |
| **Stripe** | Where Stripe operates | Card payments | Connect your account |
| **Google Calendar, Google Drive, OneDrive** | All | Calendar sync (Google) and backups | Connect your account |
| **Twilio, Vonage** | All | SMS reminders | Connect your account |
| **WhatsApp Business** | Not US | Messages from your own number | Connect your account |
| **Deepgram, Whisper-compatible** | All | Visit recording to text | Connect your account |
| **AI providers** | All | The AI Suite | Bring your own key |
| **Optum, Availity, SSI Group** | US | Claims, eligibility, status and ERAs | Needs a contract and credentials |
| **Surescripts** | US | Electronic prescriptions | Needs certification and an account |
| **Labcorp** | US | Lab orders | Needs Labcorp's onboarding |
| **National e-prescribing** | Europe | Electronic prescriptions | Needs onboarding in each country |
| **FHIR** | All | Exchanging records with other systems | See FHIR Resources and Tracking |

### 39.2 US Clearinghouses, Surescripts and Labcorp

1. Sign up with the vendor and get your credentials
2. Go to **Settings → Integrations** and open the vendor
3. Enter the details, choose the test environment first, and switch it on
4. Click **Test**, then try one real transaction before you rely on it

Also fill in the **NPI** in Practice Settings, each prescriber's own identifiers in User Management, and the **Electronic Payer ID** of each payer.

### 39.3 Electronic Prescribing in Europe

Connections are built for Germany, France, Italy, Spain, Portugal, Sweden and England (NHS), plus a general FHIR gateway.

1. Go to **Settings → E-prescribing (Europe)**
2. Choose the country and start with **Sandbox (test)**. Without a service address, nothing leaves AureonCare
3. Enter the details from your national service and click **Test connection**
4. Change to **Production** only after your onboarding is complete

⚠️ **Note:** No country is live yet. Each one needs its own registration, certificates or cards. Prescribers sign with their own card or e-ID; AureonCare never holds signing keys.

### 39.4 Speech-to-Text

1. Go to **Settings → Speech-to-text**
2. Choose **Deepgram** or an **OpenAI-compatible (Whisper)** service, including one you host yourself
3. Enter the key, switch on **Use this account** and save

US practices need a Business Associate Agreement with the provider first.

---

## 40. Importing Data

### 40.1 Importing a File

Only administrators can import.

1. Go to **Settings → Import Data**
2. Download the template for what you want to import, as CSV or Excel. One workbook holds all of them
3. Fill it in. Keep the column names; columns marked * are required
4. Choose the file. AureonCare checks every row and saves nothing yet
5. Fix the problems listed by row and column, then choose the file again
6. Click **Import**

An import is **all or nothing**: if one row has a problem, no rows are saved.

### 40.2 Import in This Order

| Order | What | Matched on |
|---|---|---|
| 1 | Suppliers | Name |
| 2 | Products & stock | SKU |
| 3 | Services with prices | Name |
| 4 | Insurers | Payer ID |
| 5 | Patients | MRN |
| 6 | Appointments | Patient and start time |

- Importing the same file twice adds nothing twice
- Empty cells never erase what you already have
- **Opening stock** is set only when a product is created
- Up to 5,000 rows per file
- Imported patients are not invited to the portal. Invite them when you are ready

### 40.3 Removing Sample Data

If you started with sample data, this page shows it and removes it with one click. Your own records are not touched.

### 40.4 Importing from Another System

Create an API key on the same page to send data on a schedule. The key can only import; it cannot read records. Copy it straight away, because it is shown once. **Revoke** a key you no longer use.

### 40.5 Best Practices

- ✅ Try ten rows before you send ten thousand
- ✅ Remove sample data before you add real patients
- ✅ Write dates as YYYY-MM-DD
- ❌ Do not email patient spreadsheets. Delete them from your computer afterwards

---

## 41. File Security

### 41.1 How Files Are Checked

Every file that is uploaded, sent in a message or fetched from a clearinghouse is scanned inside AureonCare. Nothing is sent to an outside scanner.

| Result | What happens |
|---|---|
| **Clean** | The file is delivered as usual |
| **Held** | It waits in quarantine until an administrator decides |
| **Refused** | It is not stored, and the sender is told |

A file is refused if its type is not allowed in that place, or if its contents do not match its name.

### 41.2 Reviewing Held Files

1. Go to **Settings → File security** and open **Quarantine**
2. Open the file's details: who sent it, where, and why it was held
3. Add a note for the log
4. Click **Release** if you are sure it is safe, or **Block** to delete it and refuse it in future

⚠️ **Warning:** If you were not expecting the file, contact the sender another way before you release it.

### 41.3 Setting the Policy

Under **Policy**, choose which file types each area accepts, and whether to use the community malware rules and the list of known malware. The **Activity log** shows every decision and cannot be changed.

---

## 42. Privacy and Agreements

### 42.1 Data Processing Agreement

For practices under the GDPR. Go to **Settings → Data processing agreement**, read it, enter your practice's legal details and accept. The address you give receives 30 days' notice of any new subprocessor.

### 42.2 Business Associate Agreement (US)

US practices sign it when they sign up. See or renew it under **Settings → Business Associate Agreement**. You also need your own agreement with every AI, speech-to-text, SMS or video provider you connect that handles patient data.

### 42.3 42 CFR Part 2 Records (US)

For federally assisted substance use disorder programs. Switch it on under **Practice Settings → Practice options**.

1. Open the patient's **42 CFR Part 2** tab
2. Mark the whole patient as **Part 2 protected**, or tick **single entries**
3. Click **Record consent**, or let the patient sign in the portal under **Privacy**
4. Choose one consent for treatment, payment and operations, or a named recipient and purpose

Protected records do not leave the practice in a claim, lab order, prescription or export without a consent or a recorded medical emergency. Every disclosure is listed. **Revoke** ends a consent from that moment.

### 42.4 What AureonCare Does and What You Do

AureonCare gives you access control, encryption, audit logs and agreements. **Software alone does not make a practice compliant.** You still need your own policies, staff training and risk assessments.

---

## Appendix A: Keyboard

AureonCare has no shortcut keys of its own. Use **Tab** and **Shift + Tab** to move between fields, **Enter** to confirm and **Esc** to close help and some pop-up windows. Your browser's own shortcuts work as usual.

---

## Appendix B: Contact Information

**AureonCare Support:**
- Email: support@aureoncare.tech
- Website: https://aureoncare.tech
- Documentation: the `/docs` page of your AureonCare address

**Emergency Support:**
- For medical emergencies: Call 911
- For urgent clinic matters: [Insert clinic phone]

**Technical Support Hours:**
- Monday - Friday: 8 AM - 6 PM
- Saturday: 9 AM - 5 PM
- Sunday: Closed

---

## Appendix C: System Limits

| Limit | Value |
|---|---|
| Medical record upload by staff | 10 MB |
| Medical record upload by a patient | 5 MB |
| Message attachment | 5 MB each, up to 5 per message |
| Public page photo | 2 MB, JPEG or PNG |
| Import file | 5,000 rows |
| Password | At least 12 characters |
| Wrong passwords before a lock | 4, then locked for 15 minutes |
| Sign-out after inactivity | 30 minutes unless changed (5 to 1440) |
| Password reset link | 1 hour |
| Portal invitation link | 14 days |
| Sign-up confirmation link | 24 hours |
| Providers, locations and storage | Set by your plan |

---

## Document Version History

**Version 1.7** - December 2026
- Rewrote Sections 2, 4 to 18, 20, 21, 24 to 27, 29, 30 and 32, and most of Section 19, from the application source code
- Added Sections 37 to 42: specialty tools, payments, connected services, data import, file security, privacy and agreements
- Removed descriptions of screens that do not exist (see Section 1.5)

**Version 1.6** - November 2026 - Major Update with:
- AI Suite: 12 features, bring-your-own-key across six providers, PHI placeholder
  substitution, and a review queue where every output is a draft until a named
  reviewer accepts it
- AI drafts transfer into the chart: SOAP text, codes, medications to
  Prescriptions, tests to Lab Orders
- Practice Directory: public profiles with Off / Link only / Searchable
  visibility, per-provider listing consent, and one-box search at /find with
  neutral ranking and no search logging
- One person in several practices, with a practice switcher and
  membership-scoped roles, data and session rules
- Self-registration removed; staff and patients join by invitation
- Patient portal invitations tied to the existing chart
- Short links on AureonCare's own domain, and QR codes wherever a link is shared
- WhatsApp message templates for the 24-hour rule
- One fine-grained permissions screen covering every module
- Specialty packs extended to all 36 top-level specialties
- Session fixes: resume on reload, real sign-out, tabs kept in step
- Server-side sequential numbering for claims, pre-auths, lab orders and camp MRNs
- Subscription changes audited and prorated; vendor integrations per practice

**Version 1.5** - October 2026 - Major Update with:
- Medical Camps: planning, registration desk, station board and outcome reporting
- Camp registrations kept separate from the patient index, with a deliberate promotion step and duplicate matching
- Sponsor reporting with small-group suppression
- Locations: sites as a first-class entity (clinic, camp, mobile, partner)
- Practice Setup Wizard with specialty packs for behavioural health, dentistry, ophthalmology and paediatrics
- Specialty as a third filter on module visibility, narrowing only, with administrator pinning
- Patients can filter and search providers by specialty when booking
- Restore now confirms before overwriting, showing the backup's date, record count and table count
- Backup and restore scoped to the caller's own practice
- Form submissions linked to the exact template version the patient saw
- Fixed 18 form fields that rendered without an input
- Clearer errors for unlinked accounts, failed provider loads and rejected OAuth sign-ins

**Version 1.4** - September 2026 - Major Update with:
- Secure Messaging between staff, and between the practice and its patients
- Mobile app for iOS and Android (store listing in preparation), with biometric unlock and push notifications
- Two-factor authentication (TOTP) with recovery codes and a practice-wide requirement option
- Server-enforced idle session timeout, measured from last activity
- Self-service practice signup through Stripe Checkout, with coupon support
- Join-by-email-domain with DNS verification and a pending-approval queue
- Settings → Plans made live, administrator-only, with prorated plan changes
- Diagnosis management moved from Patients to Clinical
- Document upload review queue
- Password minimum raised to 12 characters with mixed character types
- Sign-in no longer reveals whether an email address is registered
- Sessions moved to protected cookies; OAuth exchange moved server-side
- Audit trail expanded to record PHI reads, and made immutable
- Backups containing patient data encrypted before leaving the infrastructure
- Published training video library
- Contact and documentation domains moved to aureoncare.tech

**Version 1.3** - August 2026 - Major Update with:
- Three-pane application shell (workspace groups → modules → content)
- Accounting module: chart of accounts, journal, receivables, payables, reconciliation, statements
- Inventory module: items, stock, purchase orders, suppliers, categories
- Form Management: templates, automated intake, submissions, audit trail
- Telehealth expanded to Zoom, Google Meet, Microsoft Teams, and Webex
- Per-patient telehealth platform preference
- Public booking links for patient self-scheduling
- Centralised email and WhatsApp notifications across all modules
- Stripe payment integration with webhook synchronisation
- Subscription tiers (Essentials, Clinical Pro, Enterprise, On-Premises) and license keys
- Rebuilt Reports module with a custom report builder
- Security hardening: JWT authentication, portal rate limiting and lockout, hashed session tokens
- Patient Portal as the patient Home workspace, with assigned forms and dated record uploads
- FHIR tracking and calendar sync restored
- Docker, Helm, and CI/CD deployment tooling

**Version 1.2** - January-February 2026 - Major Update with:
- Universal Search across all 14 modules
- Comprehensive Data Archiving System
- Complete Audit Logging for compliance
- Cloud Backup Integration (OAuth for Google Drive & OneDrive)
- SOAP Notes in Diagnosis Management
- Enhanced Patient Registration (Allergies, PMH, Family History)
- Expanded Roles & Permissions for all 14 modules
- User Management improvements (Language selection, inline forms)
- Themed Modals and Confirmations
- **Comprehensive Help & Documentation System** with 9 detailed guides
- In-app Help Drawer with Browse, Search, and AI Assistant tabs
- Publicly accessible documentation website
- Context-aware AI-powered help assistant

**Version 1.5** - October 2026 - Updated with:
- Locations: multiple sites per practice, with one primary site
- Medical Camps: planning, staffing conflicts, registration desk with queue tokens,
  station board, consent gate, stock reconciliation, and an aggregates-only sponsor report
- Practice Setup: specialty configuration wizard with previewed changes, protection for
  your own edits, multi-specialty merging and per-practice terminology

**Version 1.1** - December 2025 - Updated with:
- Waitlist management integration into Practice Management
- Advanced lab order system with CPT multiselect
- Enhanced ePrescribe modal with edit mode
- Diagnosis-prescription linking
- Modern UI improvements (toggle switches)
- Enhanced pharmacy and laboratory management

**Version 1.0** - December 2025 - Initial Release

---

**END OF USER MANUAL**

---

*This manual is subject to updates. Please check for the latest version regularly.*

*AureonCare - Empowering Healthcare Practices with Modern Technology*
