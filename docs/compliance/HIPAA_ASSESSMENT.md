# HIPAA and 42 CFR Part 2 — assessment

Last reviewed: 12 December 2026, against the code on `claude/security-audit-impact-vEc4g` and the production
Supabase project's settings. This is an engineering assessment, not legal advice or a certification: no
government body certifies HIPAA compliance. Counsel should review it with the policies listed in section 4.

## 1. Verdict

| Area | Status |
|---|---|
| Technical safeguards in the product (45 CFR 164.312) | **Met**, with the two fixes made in this review (default idle sign-out, verified database TLS) |
| 42 CFR Part 2 support (consent, disclosure control, accounting, notice) | **Built** in this review (migration 136) |
| Business Associate Agreements with the companies that host or carry PHI | **Not in place**. Supabase is on the Free plan, which cannot sign a BAA |
| Administrative safeguards (risk analysis, policies, training, contingency plan) | **Drafted** 16 Dec 2026 ("AureonCare HIPAA compliance pack"); not in force until signed |

So AureonCare has the **safeguards HIPAA requires of the software**, but a practice cannot yet be told the
service is HIPAA compliant: PHI is stored with a provider that has not signed a BAA. The dashboard badge
therefore reads **"HIPAA safeguards"** and links to `/hipaa.html`. It switches to **"HIPAA compliant"** when the
web app is built with `REACT_APP_HIPAA_BAAS_SIGNED=true`. Set that only when every row in section 3 marked
*required* has a signed BAA and section 4 is done.

## 2. Technical safeguards (164.312) — what the code does

| Requirement | Spec | Where | Status |
|---|---|---|---|
| Unique user identification | (a)(2)(i) R | One account per person; shared logins are not supported (`public.users`, memberships) | Met |
| Emergency access procedure | (a)(2)(ii) R | Admins grant access in Roles & Permissions; Part 2 emergency disclosures are recorded with a reason (`services/part2.js`) | Met. The written procedure is a policy item (section 4) |
| Automatic logoff | (a)(2)(iii) A | Server-side idle check (`middleware/auth.js`). **New:** 30 minutes by default (`AC_DEFAULT_IDLE_MINUTES`); practices can set 5–1440 | Met (was off for both production practices) |
| Encryption and decryption | (a)(2)(iv) A | Disk encryption by Supabase (AES-256). Messages and psychotherapy notes AES-256-GCM (`utils/messageCrypto.js`); integration secrets encrypted (migration 122); backups encrypted (`utils/backupCrypto.js`); passwords bcrypt | Met |
| Audit controls | (b) R | Writes and PHI reads logged (`middleware/phiAccessLog.js`); the audit table is append-only (database trigger); kept 6 years and archived, never deleted (`routes/audit.js`) | Met |
| Integrity | (c)(1) R | Append-only audit; voided rather than deleted clinical entries; catalogue history | Met |
| Person or entity authentication | (d) R | Passwords with breach check, TOTP MFA (`services/userMfa.js`), Google/Microsoft sign-in, per-practice "require MFA" | Met. **Recommended:** turn on "Require MFA" (both production practices have it off) |
| Transmission security | (e)(1) R | HTTPS only with HSTS (`helmet`), CSP. Database over TLS. **New:** with `AC_DB_CA` the database certificate is verified (it was encrypted but unverified) | Met once `AC_DB_CA` is set in Vercel |

R = required, A = addressable.

Related: minimum necessary is supported by role-based permissions (`docs/engineering/RBAC.md`); psychotherapy
notes are kept apart from the record (164.501); patients can see, download and request deletion of their data;
breach detection relies on the audit trail and the platform console.

## 3. Business Associate Agreements

PHI of US patients may only be stored or sent through companies that have signed a BAA. Current status:

| Company | What it handles | BAA | Action |
|---|---|---|---|
| Supabase | The database: all PHI | **Required. Not signed.** The project is on the Free plan; Supabase signs BAAs only with its HIPAA add-on on a paid plan | Upgrade the organisation, buy the HIPAA add-on, sign the BAA, then turn on the project's HIPAA settings |
| Vercel | Runs the app; PHI passes through it | **Required. Not confirmed.** Vercel offers a BAA on paid plans | Sign Vercel's BAA from the team's billing or legal settings |
| Google Workspace | Practice email with PHI (reminders, messages) | **Required. Not confirmed.** | Accept the HIPAA BAA in the Google Admin console; use only covered services |
| Twilio (optional) | Calls/SMS if switched on | Required if used for PHI | Sign Twilio's BAA and use HIPAA-eligible products |
| Meta / WhatsApp (optional) | Reminders and messages | **Meta does not sign BAAs** | Keep WhatsApp messages free of PHI for US patients, or leave WhatsApp off for them |
| AI providers (optional, practice-connected) | Prompts with de-identified or limited data | Required if PHI is sent | The practice uses a provider under a BAA (e.g. Azure OpenAI, or OpenAI/Anthropic with their BAA), or keeps AI on de-identified data only |
| Stripe | Payments | Not required for payment processing (HIPAA's financial-institution exemption) | None |
| Availity, SSI Group, Optum, Labcorp, Surescripts | Claims, labs, prescriptions | Signed by the practice in its own enrolment | Practice-level |

Each BAA should be confirmed against the provider's current terms when it is signed.

## 4. Administrative and physical safeguards (164.308, 164.310) — to do outside the code

1. A written **security risk analysis** and risk management plan (164.308(a)(1)), reviewed yearly.
2. A named **security official** and **privacy official** (the privacy policy names `privacy@aureoncare.tech`).
3. **Policies**: access, workforce sanctions, emergency access, incident response and breach notification
   (164.400–414), contingency plan with backup and restore tests, device and media disposal.
4. **Workforce training** for anyone with production access, with records kept.
5. A **BAA template** for practices (AureonCare is their business associate). The DPA covers GDPR, not HIPAA.
6. Physical safeguards are inherited from the hosting providers once their BAAs are signed.

## 5. 42 CFR Part 2 (as amended in 2024; compliance date 16 February 2026)

| Rule | What AureonCare does |
|---|---|
| Which records are covered | Staff mark a patient as Part 2 (chart → *42 CFR Part 2*; clinicians and admins only). Marking and unmarking are audited |
| Consent (2.31) | Consents record the recipient, purpose, what may be disclosed, who signed, the date and an expiry date or event. A **single consent for treatment, payment and operations** or a consent for a **named recipient and purpose**. Revocable by staff or by the patient in the portal |
| Use and disclosure | For a protected patient, these are refused without an active consent: FHIR sync and export, 837 and 837D claims, clearinghouse submission, Labcorp lab orders, e-prescriptions, prescriptions emailed to a pharmacy. The refusal explains what is needed |
| Medical emergency (2.51) | For treatment, staff can disclose without consent by recording why; it is logged as an emergency disclosure |
| Notice to accompany disclosure (2.32) | Invoices, superbills, statements and prescriptions for a protected patient carry *"42 CFR part 2 prohibits unauthorized use or disclosure of these records."* FHIR Patient resources carry the `42CFRPart2`, `R` and `NORDSCLCD` security labels |
| Accounting of disclosures (2.24) | Every disclosure is logged with its basis, purpose, recipient and who made it, and shown to staff and to the patient in the portal (*Privacy* tab) |
| Disclosures made outside the system | Staff log them in the chart (fax, phone, paper) under the same rules |
| Use in proceedings against the patient | Not something the software can grant: courts need a 2.64/2.65 order. The notice says so |
| Breach notification | Follows the HIPAA breach rule (section 4, item 3) |
| Patient notice (2.22) | The Part 2 program gives its own notice; the privacy policy describes how AureonCare supports it |

Not built yet: data segmentation of individual entries inside a protected chart (the whole patient is
protected), consent capture by e-signature inside the portal (consents are recorded by staff), and the
mobile app's view of consents (it shows the same data through the web portal).

## 6. What changed in this review

- Migration 136 and `services/part2.js`, `routes/part2.js`; Part 2 tabs in the staff chart and patient portal.
- Default 30-minute idle sign-out (`utils/sessionPolicy.js`).
- Verified database TLS with `AC_DB_CA` (`backend/db.js`).
- `/hipaa.html`, the dashboard badge and the privacy policy wording on BAAs.
