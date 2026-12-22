# SSI Group (clearinghouse)

SSI Group can be chosen as the practice's clearinghouse under **Settings → Integrations → Clearinghouse**. Only one clearinghouse is in use at a time.

## What it does in AureonCare

The SSI Group integration is **configuration only**. SSI connectivity is account-based: under an enrolment agreement, SSI issues a submitter (customer) ID and SFTP or web credentials. There is no public self-serve API, and this build has no SFTP client library, so AureonCare makes no network connection to SSI.

| Function | Status |
|---|---|
| Account details | Stored per practice. The password is sealed at rest; the submitter ID, SFTP host and port are kept in `settings`. |
| Test connection | **Checks the fields only.** It confirms the submitter ID, username and password are present and that the submitter ID, host and port are well formed. It does not test SFTP or the network. |
| Claim submission (837) | **File upload.** The 837 generator (`POST /api/edi/837/generate/:claimId`) puts SSI's submitter ID in ISA06, GS02 and the submitter NM1. Download the file and upload it to SSI through its portal or SFTP. With SSI selected, `POST /api/edi/837/submit` answers `409 exportRequired` and offers the download. |
| Eligibility | Not available. With SSI selected, an eligibility check answers 409 and says why. |

## Setup

1. Contact SSI Group and sign the enrolment agreement. Complete payer enrolment as SSI directs.
2. SSI issues the **submitter ID**, a **username** and a **password**. If you upload by SFTP, ask for the **SFTP host** and **port**.
3. In AureonCare, go to **Settings → Integrations → Clearinghouse**. Choose **SSI Group**, enter the details, choose **Test** or **Production**, and click **Save**.
4. Click **Test connection**. This runs the field check.
5. Click **Use as clearinghouse**.
6. For each claim, download the 837 file and upload it to SSI.

Validation rules:

- Submitter ID: 2 to 15 letters or digits.
- SFTP host: a bare host name, with no scheme or path.
- Port: 1 to 65535.

An optional `settings.receiver_id` holds the ISA08 receiver from SSI's companion guide. It has no field on the screen yet. Without it, the 837 uses the placeholder `SSIGROUP`, so confirm the receiver ID with SSI before production.

Tests: `npm run test:clearinghouse-vendors`.
