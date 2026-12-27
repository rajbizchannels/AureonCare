# GTM pipeline spec: AureonCare outbound

Status: draft v0.2. Internal document, not customer-facing.
Stack: LeadOcean MCP (data) → n8n (orchestration) → Twenty (CRM) → Listmonk (email) → Cal.com (booking). All self-hosted or free tier. No Docker.

## 1. Goals

- Find, qualify and enrich independent practices in the target specialties.
- Contact only people we have a lawful basis to contact, in the channel that basis allows.
- Turn booked demos into trials, then paid accounts.
- Keep every record traceable: source, lawful basis, consent and suppression state.

## 2. Markets and priority

| Priority | Market | `market` value | Notes |
|---|---|---|---|
| 1 | United Kingdom | `UK` | Strongest LeadOcean coverage. PECR applies. |
| 2 | Germany | `DE` | Thin LeadOcean coverage; add public registers. Consent required for email. |
| 2 | Switzerland | `CH` | nFADP / UWG Art. 3. Consent required for email. |
| 3 | Austria | `AT` | Consent required for email. |
| 3 | Rest of EU | `EU` | Country-by-country check before any send. |
| 3 | United States | `US` | Large pool, heavy competition. CAN-SPAM, TCPA, CCPA, HIPAA for product. See §6. |

Who to target first, and how to score a lead: see [ICP.md](ICP.md).

Specialty order: dental → physiotherapy → mental health and psychiatry → chiropractic and osteopathy → nutrition, dietetics and homeopathy.

Sizing (free LeadOcean counts, 1–50 staff, keyword match, upper bound):

| Market | Dental | Physio | Mental health | Chiro/Osteo | Nutrition/Homeopathy |
|---|---|---|---|---|---|
| UK | 5,064 | 4,945 | 17,215 | 2,767 | 7,463 |
| DE | 134 | 168 | 888 | 131 | 942 |
| CH | 47 | 126 | 493 | 17 | 855 |
| AT | 7 | 22 | 136 | 4 | 120 |
| US | — | — | — | — | — (combined query: 184,991) |

Counts are broad and noisy. Narrow by industry before pulling.

## 3. Segmentation fields (every Company and Person)

| Field | Values |
|---|---|
| `market` | UK, DE, CH, AT, EU, US |
| `specialty` | dental, physio, mental_health, psychiatry, chiro, osteo, nutrition, dietetics, homeopathy |
| `practice_type` | sole, small_group (2–10), group (11–50) |
| `lawful_basis` | legitimate_interest_b2b, consent, none |
| `consent_status` | none, granted, withdrawn |
| `source` | leadocean, registry_de, registry_ch, osm, manual_referral, event |
| `source_record_id` | LeadOcean person or company ID |
| `enriched_at` | timestamp |
| `suppressed` | boolean |
| `suppression_reason` | unsubscribed, bounced, complaint, requested_no_contact, deceased_or_closed |

## 4. Identifiers

- Every table or object we create uses a UUID primary key. Twenty record IDs are UUIDs already.
- Listmonk subscriber and list IDs are Listmonk's own. Store the Listmonk subscriber UUID on the Twenty Person as an external reference.
- Never store patient data in Twenty or Listmonk.

## 5. Workflows (n8n)

| ID | Name | Trigger | Steps |
|---|---|---|---|
| W1 | Ingest | Schedule (daily) or manual | LeadOcean `search_companies` / `search_leads` with market and specialty filters, `excludeViewed=true`, paged by `nextCursor`. Dedupe on domain, then email. Upsert Company and Person in Twenty. Set `market`, `specialty`, `source`. |
| W2 | Enrich | After W1, or manual | For shortlisted people only: LeadOcean `get_lead` with `reveal_email=true`. Store email, `enriched_at`. Call `mark_viewed`. |
| W3 | Consent gate | Before any send | Compute `lawful_basis` per market (§6). Block the person from sequences unless the basis is met. Write the decision to the audit log. |
| W4 | Suppression sync | Every 15 min | Pull Listmonk unsubscribes, bounces and complaints. Set `suppressed` in Twenty. Push Twenty `suppressed=true` to the Listmonk blocklist. |
| W5 | Sequence enrolment | Daily | Enrol eligible people into the Listmonk list for their market and specialty. |
| W6 | Booking handoff | Cal.com webhook | Create an Opportunity in Twenty, stage "Demo booked", notify the sales owner. Idempotent on booking ID. |
| W7 | Reporting | Weekly | Count records pulled, valid contacts, sends, replies, demos, trials, paid, by market and specialty. Write to a Twenty dashboard or a sheet. |

Each workflow must: log to an audit table, retry on 429 after a 1-second wait, and stop on an error without partial writes.

## 6. Compliance matrix

| Market | Cold email to a named person | Basis | Phone and SMS | Other rules |
|---|---|---|---|---|
| UK, corporate subscriber | Allowed with opt-out | Soft opt-in (PECR) | Manual calls OK; TPS check | UK GDPR Art. 14 notice at first contact |
| UK, sole practitioner or partnership | Consent required | PECR treats as individual | Consent for automated SMS | Same |
| DE | Consent required | UWG §7 | Consent required | Art. 14 notice |
| AT | Consent required | TKG §107 | Consent required | Art. 14 notice |
| CH | Consent required | UWG Art. 3 | Consent required | nFADP |
| EU (other) | Check per country | GDPR and national ePrivacy | Check per country | Art. 14 notice |
| US | Allowed with opt-out | CAN-SPAM | Manual calls only; no automated dialling or texts without TCPA consent | CCPA/CPRA for CA contacts; honour opt-out within 10 business days |

Also required everywhere:
- Each email shows sender identity, a valid postal address (required by CAN-SPAM for US) and a working unsubscribe link.
- Suppression list is checked before every send.
- Do not claim AureonCare verifies practitioner credentials. Specialties are regulated in most of these markets.
- US practices that store patient data in AureonCare need a HIPAA BAA before go-live.

## 7. Listmonk lists

One list per market and specialty, so the consent basis is visible in the list name:

- `uk-dental-optin`, `uk-physio-corp`, and so on
- `de-physio-consent`, `ch-psych-consent`, and so on
- `us-chiro-b2b`, `us-mental-b2b`, and so on

## 8. Test cases

1. **US pull:** a US search returns only `hq_country=US` companies and sets `market=US`.
2. **US footer:** a US email contains a postal address and a working unsubscribe link, or it is not sent.
3. **US opt-out:** an unsubscribe is reflected in Listmonk and Twenty within 15 minutes (W4).
4. **US opt-out SLA:** unsubscribes are processed within 10 business days, measured end to end.
5. **US phone:** a US mobile number is never added to an automated dialling or text list.
6. **DE gate:** a DE contact with `consent_status=none` cannot be enrolled (W5).
7. **UK sole practitioner:** treated as `consent` basis, not `legitimate_interest_b2b`.
8. **Suppression:** a suppressed person is skipped by W1, W2 and W5.
9. **Dedupe:** the same domain pulled twice creates one Company.
10. **Idempotency:** re-running W1 or W6 creates no duplicates.
11. **Reveal gating:** `get_lead` with `reveal_email=true` is not called for records failing W3.
12. **Audit:** every W2, W3 and W5 action writes an audit row with a UUID and timestamp.
13. **Rate limit:** a 429 from LeadOcean causes a 1-second wait and a retry.
14. **Booking:** a repeated Cal.com webhook creates one Opportunity.

## 9. Open decisions

- Confirm the first send date for UK corporate contacts.
- Confirm the sales owner for US demos.
- Confirm the sender legal entity and postal address for the US footer.
