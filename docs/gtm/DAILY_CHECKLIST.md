# Daily GTM checklist

Internal. Run in order. Tick each box in your copy, or in the daily log.
Start-up and shutdown steps are in `REBUILD_RUNBOOK.md` (daily run section).
Stop at any gate: do not send email until the compliance gate is signed off.

Daily time: about 60–90 minutes.

## Gate check (before anything else)

- [ ] Legal consent review is signed off for the markets being worked today (`PIPELINE_SPEC.md` §6).
- [ ] Listmonk suppression list was synced today (W4) or is scheduled before W5.
- [ ] LeadOcean credits checked with `leadocean_get_account`. Today's pull cap is set: ______ records.

If any gate is not met, do the Data and CRM block only. Do not run W3 to W5.

## Start the stack (PC, WSL)

- [ ] Start PostgreSQL (`sudo service postgresql start`).
- [ ] Start Twenty API and worker, then the Twenty UI (ports 3000 and 3001).
- [ ] Start Listmonk (port 9000).
- [ ] Start Cal.com (port 3002).
- [ ] Start n8n from `~/gtm/n8n` (port 5678).
- [ ] Open n8n, Twenty, Listmonk and Cal.com in the browser. Each loads without errors.

## 1. Data and CRM (morning)

- [ ] Choose today's market and specialty from the weekly plan.
- [ ] Set `Set Run Config` in W1 (market, specialty, `employeeRange`, `pageSize`).
- [ ] Run W1 manually.
- [ ] Check the Qualify output count. Expect fewer companies than the raw result.
- [ ] Check that no excluded vendor, broker, consultant or construction company was created.
- [ ] Check in Twenty that new companies have `market`, `specialty`, `source = leadocean` and `sourcerecordid` filled.
- [ ] Open the website of each new company with `icpgrade` B. Set the grade to A, B, C or Reject, and note why.
- [ ] Shortlist people for email. Run W2 on the shortlist.
- [ ] Check that each person in Twenty has an email and a lawful-basis field.

## 2. Consent and sequence (midday, after the gate)

- [ ] Run W3 (consent gate) on the new shortlist. Confirm each contact is marked allowed or blocked.
- [ ] Run W4 (suppression sync, Listmonk to Twenty).
- [ ] Run W5 (sequence enrolment) for consented contacts only.
- [ ] Check W5 output: enrolled count matches the consented count.
- [ ] In Listmonk, check yesterday's bounce and unsubscribe counts. Pause any list over the bounce threshold.
- [ ] Confirm each email has the sender identity and postal address footer, and an unsubscribe link (US: CAN-SPAM opt-out).

## 3. Replies, follow-up and bookings (afternoon)

- [ ] Read all replies. Log each one as an activity in Twenty.
- [ ] Reply to each positive reply the same day, or hand it to the owner.
- [ ] Unsubscribe requests: confirm they are in Listmonk and Twenty within the same day.
- [ ] Check Cal.com for new bookings. Confirm W6 created the Twenty opportunity.
- [ ] Move each booked opportunity to the correct stage in Twenty.
- [ ] Write one note per contact spoken to: what they said, and the next step with a date.

## 4. Daily log (end of day)

- [ ] Record: companies pulled, companies qualified, emails revealed, contacts enrolled, replies, bookings.
- [ ] Record: LeadOcean records used today.
- [ ] Record: any error and the step that failed.
- [ ] Check the content checklist (see `docs/marketing/CONTENT_CALENDAR.md`): today's post was published or scheduled.

## Shut down

- [ ] Stop n8n, Cal.com, Listmonk and Twenty (stop in reverse order of start).
- [ ] Stop PostgreSQL if not needed overnight.
- [ ] Confirm no workflow is left active that should be off (schedules stay disabled until agreed).

## Weekly add-ons

- [ ] **Monday:** choose the week's specialty and market. Update the plan.
- [ ] **Wednesday:** request one review on G2 or Capterra from a live customer (`docs/marketing/review-sites/REVIEW_REQUESTS.md`).
- [ ] **Friday:** run W7 (weekly report). Review the numbers and record them in the daily log.
- [ ] **Friday:** check the review-site listings if a feature or price changed (`LISTING_COPY.md`).

## Monthly add-ons

- [ ] Publish the LinkedIn newsletter issue for the month.
- [ ] Refresh list sizes in `PIPELINE_SPEC.md` §2.
- [ ] Review reply and booking rates by specialty. Change the specialty order if one underperforms.

## Pass criteria (review weekly)

- [ ] Qualified companies created this week: target set after week 1 (record it here: ______).
- [ ] Consented contacts enrolled: target ______.
- [ ] Replies handled the same day: 100%.
- [ ] Bookings from Cal.com: target ______.
- [ ] Content posts published on schedule: 100%.
