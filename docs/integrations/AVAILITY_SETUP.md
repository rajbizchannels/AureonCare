# Availity (clearinghouse)

Availity is one of the three clearinghouses a practice can choose under **Settings → Integrations → Clearinghouse**. The other two are Optum and SSI Group. A practice uses one clearinghouse at a time: switching one on switches the others off.

## What it does in AureonCare

| Function | Status |
|---|---|
| Real-time eligibility (270/271) | **Live path.** The patient's **Check eligibility** sends the request to Availity's Coverages API. The reply is stored with the patient. A reply that is still in progress is polled a few times. |
| Claim status (276/277) | `AvailityService.getClaimStatus(id)` is implemented, but no screen calls it yet. Optum's equivalent has no caller either. |
| Claim submission (837) | **File upload.** Download the claim's 837 file and upload it in Availity. When Availity is selected, `POST /api/edi/837/submit` answers `409 exportRequired` and offers the download. |

The eligibility summary maps coverage status, payer, plan or group name, group number and coverage dates. Benefit amounts (copay, deductible, coinsurance, out-of-pocket) are not mapped yet, because Availity's per-benefit layout has not been verified against a live account.

## Setup

1. The practice needs an **Availity Essentials** account. Accept Availity's API terms and complete any payer enrolment it requires.
2. At **developer.availity.com**, create an application and subscribe it to the **Demo** plan (sandbox), with the Coverages and Claim Statuses APIs.
3. Copy the application's **client ID** and **client secret**.
4. In AureonCare, go to **Settings → Integrations → Clearinghouse**. Choose **Availity**, paste the client ID and secret, keep **Sandbox**, and click **Save**.
5. Click **Test connection**. This requests an OAuth token and nothing else.
6. Click **Use as clearinghouse**.
7. When Availity moves the app to a production plan, switch the environment to **Production** and click **Save**.

The client secret is sealed at rest (`enc:v1:`, `utils/secretBox.js`) and is never returned to the browser.

## Endpoints

These are named constants in `backend/services/vendorIntegrations/availityService.js`:

- Token: `https://api.availity.com/availity/v1/token`. A client-credentials form post with scope `hipaa`.
- Sandbox API prefix: `/availity/development-partner/v1`.
- Production API prefix: `/availity/v1`.
- Coverages: `POST {prefix}/coverages`, then `GET {prefix}/coverages/{id}`.
- Claim statuses: `GET {prefix}/claim-statuses/{id}`.

These paths have not been exercised against a live Availity account from this codebase. If Availity changes them, edit the constants. An admin can also set a different public https host through the stored `base_url`.

Tests: `npm run test:clearinghouse-vendors`.
