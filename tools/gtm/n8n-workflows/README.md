# GTM n8n workflows

Seven workflows for the pipeline in `docs/gtm/PIPELINE_SPEC.md`. All import **inactive**. Run each by hand first with its manual trigger. Scheduled triggers are present but disabled.

| File | Workflow | Trigger | Calls |
|---|---|---|---|
| `W1-ingest.json` | Ingest from LeadOcean into Twenty | Manual / daily (disabled) | LeadOcean search, Twenty companies |
| `W2-enrich.json` | Reveal email for shortlisted people | Manual | LeadOcean enrich, Twenty people |
| `W3-consent-gate.json` | Consent decision (sub-workflow) | Called by W5 | None |
| `W4-suppression-sync.json` | Listmonk blocklist to Twenty | Manual / every 15 min (disabled) | Listmonk subscribers, Twenty people |
| `W5-sequence-enrol.json` | Enrol eligible people into Listmonk lists | Manual / daily (disabled) | Twenty people, W3, Listmonk subscribers |
| `W6-booking-handoff.json` | Cal.com booking to Twenty opportunity | Webhook `calcom-booking` | Twenty opportunities |
| `W7-weekly-report.json` | Weekly CSV report | Manual / weekly (disabled) | Twenty opportunities, Listmonk campaigns |

## Import order

1. Import **W3** first. Note its workflow ID from the URL.
2. Import **W1, W2, W4, W6, W7**.
3. Import **W5**. Open the "Consent Gate (W3)" node and select W3 by ID, replacing `REPLACE_W3_WORKFLOW_ID`.
4. In each workflow, open every HTTP Request node and attach the credential. Credential IDs are set to `REPLACE_AFTER_IMPORT` in the files, so n8n will ask you to pick one.

## Inputs you must provide

### Credentials (create in n8n first, see the runbook)

| Credential name in n8n | Type | Value |
|---|---|---|
| `LeadOcean GTM` | Header Auth | Header name `x-api-key`, value = your LeadOcean REST key (`lo_live_…`, created at app.leadocean.io/keys with the `search` and `enrich` scopes) |
| `Twenty GTM` | Header Auth | Header `Authorization`, value `Bearer <Twenty API key>` |
| `Listmonk GTM` | Basic Auth | User `n8n`, password = Listmonk API token |

### Values to replace in the files

| Where | Placeholder | What to enter |
|---|---|---|
| W5 | `REPLACE_W3_WORKFLOW_ID` | The ID of the imported W3 workflow |
| W5 | `LIST_MAP` | One Listmonk list ID per `market|specialty` key you use. Find IDs under Lists in Listmonk. Unmapped combinations are skipped, which is intended |
| W2 | `shortlist` array | Twenty person UUID and LeadOcean `person_id` for each shortlisted person |
| W1 | "Set Run Config" node | `market`, `specialty`, `hqCountry`, `keywords`, `employeeRange`, `pageSize` (start at 10), `minEmployees`, `maxEmployees`, `excludeKeywords`, `minIcpScore`. Values per segment are in `docs/gtm/ICP.md` section 9 |

### Twenty fields that must exist

Create these in Twenty under **Settings → Data model** before running. Names must match the workflows exactly, in camelCase as the REST API shows them. Check the exact names in your Twenty version's API schema.

| Object | Field | Type |
|---|---|---|
| Company | `market` | Text or select (UK, DE, CH, AT, EU, US) |
| Company | `specialty` | Text or select |
| Company | `source` | Text |
| Company | `sourcerecordid` | Text (lowercase in the API) |
| Company | `icpscore` | Number |
| Company | `icpgrade`, `icpreasons` | Text |
| Person | `market`, `specialty`, `practiceType` (sole, small_group, group) | Text or select |
| Person | `lawfulBasis` (legitimate_interest_b2b, consent, none) | Select |
| Person | `consentStatus` (none, granted, withdrawn) | Select |
| Person | `suppressed` | Boolean |
| Person | `suppressionReason` | Text |
| Person | `enrichedAt` | Date/time |
| Person | `enrolmentStatus` (pending, ready, enrolled) | Select. Set to `ready` for people W5 should pick up |
| Opportunity | `calcomBookingUid` | Text (duplicate-check key for W6) |
| Opportunity | `source`, `demoStartTime` | Text, Date/time |
| Opportunity | `stage` | Select including `DEMO_BOOKED` |

### Other systems

- **Cal.com:** add a webhook under Settings → Developer → Webhooks. Trigger `BOOKING_CREATED`. URL `http://localhost:5678/webhook/calcom-booking`. Activate W6 first, because Cal.com won't reach an inactive webhook.
- **Listmonk:** create the API user `n8n` with subscriber and list permissions. Create one list per key in `LIST_MAP`, double opt-in for consent lists.
- **Output folder:** W7 writes to `/mnt/d/marketingtools/exports/`. Create the folder first.

### W1 lead scoring

- `ICP Score` gives each company 0-100 points, a grade and the reasons, following `docs/gtm/ICP.md` section 8.
- New companies scoring below `minIcpScore`, or graded Reject, are not created in Twenty.
- `segment` is `practice` (default) or `group`. Group scores 16-50 staff as the right size, adds points for several sites, and looks up three senior people instead of two.
- LeadOcean tags no longer remove a company whose industry is health care, because clinics are often tagged wrongly.
- W1 waits 3 seconds between LeadOcean pages, and each LeadOcean step retries up to 5 times, 5 seconds apart. If "too many requests" still appears, read `code` in the error details: `fair_use_paced` or `key_quota` means wait until the reset time shown.
- If Twenty refuses a phone number, W1 saves the person without it and puts the number in `unmatchedphones`. Duplicates are skipped. Any other refusal is shown in `People Not Created`, which stops the run after the current page.
- Grade A needs private-payment wording in the LeadOcean text. Without it the grade stays at B until a person checks the website.
- A grade already in Twenty is never overwritten. Change it by hand after checking the website, or clear `icpgrade` to have W1 score the company again.
- People are only looked up for companies that qualify. For existing companies that means grade A or B.
- `Fields Ready` stops the run before any LeadOcean credits are spent if a Twenty field is missing.

## Test order

1. W3 with a sample person (see the W3 test cases in the spec).
2. W1 with `pageSize` 10, then run it again to confirm no duplicates.
3. W4 manual run.
4. W5 against one test person, with the Listmonk list set to your own address.
5. W6 by making one Cal.com test booking.
6. W7 manual run, then check the CSV.
7. Only then activate schedules. Activate W6 and W4 before W5, and turn W5's schedule on last.

## Known gaps

- **Audit trail:** these workflows don't write a separate audit table. Each run is kept in n8n's execution history. Add an audit node before going live if you want a separate log.
- **LeadOcean endpoints (confirmed from the LeadOcean guide):** `POST https://api.leadocean.io/v1/companies/search` for W1, and `POST https://api.leadocean.io/v1/people/enrich` with `person_id` and `reveal_email: true` for W2. Auth is the `x-api-key` header.
- **Mark viewed:** W1 uses the company search, which has no `excludeViewed` filter. Companies already pulled are caught by the Twenty duplicate check instead. Person-level `excludeViewed` applies only to people search.
- **Twenty filter syntax:** the duplicate lookups use Twenty's REST `filter` parameter. Confirm the syntax against your Twenty version with a manual run.
- **US footer and unsubscribe:** the Listmonk campaign template must contain the postal address and unsubscribe link. These workflows don't add them.
