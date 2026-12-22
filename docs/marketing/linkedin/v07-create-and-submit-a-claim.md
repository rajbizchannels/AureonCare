# LinkedIn newsletter — Issue 07

**Based on:** Video 7, *Create and submit a claim*
(`docs/demo/video-library/wave1/v07-create-and-submit-a-claim.*`, 2:21)
**Video reference:** https://youtu.be/BSADZ4-Lm_8
**Call to action:** https://app.aureoncare.tech — plus the founding-partner block
(see *The onboarding CTA* in the README; the wording is shared across issues)

Everything in a fenced block is **copy verbatim** into LinkedIn — no editing, no
internal notes mixed in. Everything outside a fenced block is production notes
for whoever publishes and does not get pasted anywhere.

> **The video link is set and verified.** Resolved through the AureonCare
> channel and confirmed as *Create and Submit an Insurance Claim*. The
> `?si=` share token is not used — it is a share-attribution token tied to
> whoever copied a link, and does not belong in published copy.

> **Coding claims is regulated territory.** This issue describes what the
> product does — codes are searched rather than typed from memory, payers check
> that the diagnosis supports the procedure — and deliberately gives no coding
> advice, no examples of specific ICD-10 or CPT pairings, and no claim about
> denial rates. Keep it that way: a newsletter that appears to advise on coding
> invites a correction from every biller who reads it.

**On LinkedIn embeds:** LinkedIn does not embed a playable YouTube player inside
an article body. A pasted URL on its own line renders as a preview card with a
thumbnail that opens YouTube on click, which is the closest thing to an embed
available. Keep each link on its own line, with nothing else on that line, or
you get plain blue text instead of the card.

---

## Issue 07

### Title `55 chars`

```
Create and submit a claim — the what and the why
```

### Cover image

`assets/v07/01-cover.png` (1200×627).

### Body

Paste as-is. LinkedIn's editor keeps bold and headings; it does not keep
markdown syntax, so apply **bold** and the `Heading 2` style by hand where
marked. Image placements are called out in the notes between blocks — upload
each one at that point in the article, not all at the end.

```
Every clinical decision in a practice eventually turns into a claim, and a claim is the only part of the day that a stranger grades. The payer was not in the room. All they get is a short, structured description of what happened, and they will decide whether to pay it on that alone.

Which is why billing is less about typing and more about whether the record you send holds together.

This issue walks the claim from the visit to the clearinghouse. Watch it first, it is just over two minutes:

https://youtu.be/BSADZ4-Lm_8
```

**→ Insert `assets/v07/02-four-statuses.png` here.**

```
Status is the whole story

Billing ▸ Claims is the money pipeline: every claim the practice has, and where each one has got to. Four statuses carry almost all the meaning.

Draft — built but not sent. Nothing has left the building.

Submitted — gone to the payer, waiting on an answer.

Paid — settled.

Denied — needs work.

A billing team's whole job can be described as moving things leftward out of Denied and rightward into Paid, and the queue is designed so you can see at a glance where the money has stalled. If you only ever learn one screen in the billing module, learn how to read this one by status.
```

**→ Insert `assets/v07/03-what-and-why.png` here.**

```
Building the claim, without retyping anything

Pick the patient and the claim inherits their insurance. Nobody re-keys a policy number, which matters because a policy number is exactly the kind of field that is both long and unverifiable at the point of entry — if you mistype it, nothing complains until the payer does. This is also where the registration habits from issue 02 pay off: the insurance captured properly at the front desk is the insurance that arrives here.

Service date and charge come from the visit you are billing for.

Then the coding, which is the part that actually requires a person.

Diagnosis codes are searched, not remembered. Type the code if you know it, or type the words if you do not, and pick from the list. The same for the procedure.

And the relationship between those two is the thing to hold on to:

The procedure code is what you are billing. The diagnosis is why.

Payers check that the two agree. A procedure that the diagnosis does not account for is the most ordinary reason a clean-looking claim comes back denied — not fraud, not incompetence, just a pair that does not explain each other to someone who was not there.
```

**→ Insert `assets/v07/04-draft-then-send.png` here.**

```
Nothing leaves until you send it

The claim is created as a draft. Nothing has been transmitted, and drafts are safe to fix — which is worth saying out loud, because the fear of sending something wrong is what makes people slow on this screen. You can build it, look at it, and change your mind.

When it is right, Submit EDI 837 sends it to the clearinghouse in the format payers expect. EDI 837 is simply the standard electronic claim format; the point is that you are not assembling it by hand or posting anything.

From there it comes back paid, or denied with a reason. A denial goes straight to the Denials queue, where it becomes a piece of work with an explanation attached rather than a silence you have to go looking for.
```

**→ Insert `assets/v07/05-recap.png` here.**

```
Why this one is worth watching even if you do not bill

Billing is the only part of a practice where the quality of everyone else's work shows up as a number.

The claim inherits the insurance captured at registration. Its service date comes from the appointment someone booked. Its diagnosis comes from what a clinician recorded. By the time a biller opens the claim, most of its accuracy has already been decided by people who were not thinking about billing at all.

That is the argument for watching this one as a whole practice rather than leaving it to the billing desk: it is where you see what the rest of the series was quietly for.

The full walkthrough is here:

https://youtu.be/BSADZ4-Lm_8

It has chapters and a proper subtitle track.

This is video 7 of 8 in the AureonCare Getting Started series. Issue 02 covers the registration this claim inherits from, and issue 05 covers the documentation behind the diagnosis.

Everything in the series is recorded in a demo environment with synthetic data. Every patient, payer, code and amount in it is invented, and nothing in this article is coding advice.

Next issue: what your patients see — the portal from the patient's own account, and the last one in the series.
```

**→ Insert `assets/v07/06-cta.png` here.**

### Closing line and CTA

Paste at the very bottom, after the body. The founding-partner paragraph is
shared wording across every issue — keep it identical so it reads as a standing
offer rather than a one-off.

```
Build and submit a claim in a workspace of your own: https://app.aureoncare.tech

We are opening AureonCare to our first clinics and hospitals, and early partners get preferential terms along with direct access to the team building it. If that is you, start at https://app.aureoncare.tech or reply to this issue and we will take it from there.

The full Getting Started series is on our channel: https://youtube.com/@aureoncare

Subscribe to Running the Practice for a new walkthrough each month.
```

> "Preferential terms" is deliberately unquantified, because no specific offer
> has been given to write down. If there is a real one — a discount, a free
> period, a waived implementation fee — replace that phrase with it across all
> issues. A vague promise converts worse than a concrete one, and it is the kind
> of thing a prospect will ask about in the first reply anyway.

### Hashtags

Put these on the announcement post, not in the article body.

```
#MedicalBilling #RevenueCycle #HealthcareIT #ClaimsProcessing #PracticeManagement #EDI837
```

---

## Announcement post

The short post that goes out from the company page when the issue publishes.
LinkedIn truncates at roughly 200 characters, so the hook has to survive the
"…see more" fold.

```
A claim is the only part of the day that a stranger grades.

The payer was not in the room. All they get is a short, structured description of what happened, and they decide whether to pay on that alone.

Issue 07 of Running the Practice walks a claim from the visit to the clearinghouse: reading the queue by status, building the claim without retyping the policy number, and the rule underneath all of it — the procedure code is what you are billing, the diagnosis is why, and payers check that the two agree.

Just over two minutes:

https://youtu.be/BSADZ4-Lm_8

We are also opening AureonCare to our first clinics and hospitals, with preferential terms for early partners: https://app.aureoncare.tech

#MedicalBilling #RevenueCycle #HealthcareIT #ClaimsProcessing #PracticeManagement #EDI837
```

Attach `assets/v07/01-cover.png` to the post.

> If the post is published with the YouTube URL in the body, LinkedIn will build
> its own preview card from it and the attached image may be dropped. Pick one:
> either attach the cover and put the link in the first comment, or let the
> YouTube card be the visual. The cover image generally out-performs a YouTube
> thumbnail in-feed, so attaching the cover is the recommended default.

---

## Publishing checklist

| Step | Detail |
| --- | --- |
| 1 | Video link is set and verified — no action |
| 2 | Replace "preferential terms" with the actual offer, if there is one |
| 3 | Paste title, cover `v07/01-cover.png`, and the body blocks in order |
| 4 | Upload `02`–`06` at the five marked insertion points |
| 5 | Check each YouTube URL sits alone on its line so it renders as a preview card |
| 6 | Apply `Heading 2` to the four section headings, bold the first line |
| 7 | Publish, then post the announcement — cover attached, link in the first comment |

## Assets

| File | Size | Where it goes |
| --- | --- | --- |
| `assets/newsletter-logo.png` | 300×300 | Newsletter logo — shared, already set from Issue 01 |
| `assets/v07/01-cover.png` | 1200×627 | Article cover, and the announcement post |
| `assets/v07/02-four-statuses.png` | 1200×675 | Before "Status is the whole story" |
| `assets/v07/03-what-and-why.png` | 1200×675 | Before "Building the claim, without retyping anything" |
| `assets/v07/04-draft-then-send.png` | 1200×675 | Before "Nothing leaves until you send it" |
| `assets/v07/05-recap.png` | 1200×675 | Before "Why this one is worth watching…" |
| `assets/v07/06-cta.png` | 1200×675 | After the body, above the closing CTA |

Regenerate with:

```bash
NODE_PATH=$(npm root -g) node docs/marketing/linkedin/build-assets.js v07
```

## Sourcing

Every claim in the body traces to the video or its script: Billing ▸ Claims as
the money pipeline showing every claim and where it has got to, the four
statuses and their meanings verbatim, the claim inheriting the patient's
insurance so policy numbers are not re-keyed, service date and charge coming
from the visit, diagnosis codes being searched rather than remembered by typing
the code or the words, the procedure being what you are billing and the
diagnosis being why with payers checking the two agree, creation as a draft with
nothing sent and drafts safe to fix, Submit EDI 837 sending to the clearinghouse
in the format payers expect, and a denial going straight to the Denials queue.
The 2:21 runtime and the position as video 7 of 8 come from the metadata file.

The opening about a stranger grading the work, the mistyped-policy-number
argument, and the closing point that a claim's accuracy is mostly decided before
a biller opens it are editorial reasoning, not findings. **No denial rates, cost
figures or coding guidance appear anywhere**, and the article says in its own
text that nothing in it is coding advice.
