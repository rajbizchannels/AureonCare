# LinkedIn newsletter, profile and page copy

Conversion copy for the surfaces around the newsletter: the newsletter's own
description, the personal profile that publishes it, and the company page a
reader lands on next.

Everything in a fenced block is **copy verbatim** into LinkedIn. Everything
outside a fenced block is production notes.

---

## What is missing before any of this is published

Three things. The first two are blanks only you can fill; the third is a
discipline worth keeping.

1. **Your name, role and location.** Every `[ ]` below is a slot. The headline
   options read differently depending on whether you are the founder, the CTO or
   something else, so pick the variant that is true rather than the one that
   sounds biggest — LinkedIn readers check, and a title that does not match the
   company page costs more trust than it buys attention.
2. **The newsletter name.** *Running the Practice* is still a proposal that
   marketing has not signed off. LinkedIn restricts renaming after creation.
3. **No traction numbers anywhere.** `EXECUTIVE_SUMMARY.md` carries Year 1
   *targets* — 5,000 users, 150 practices, 650–750% ROI, 99.9% uptime. Those are
   projections, not results, and none of them appear below. A profile that
   claims customers you do not yet have is the single fastest way to lose a
   prospect who checks. "Onboarding our first clinics" is a stronger position
   than a borrowed number, because it is true and it is an invitation.

---

## 1. The newsletter

### Name `20 chars`

```
Running the Practice
```

### Description — recommended `~270 chars`

LinkedIn shows this on the subscribe prompt, in the newsletter's own header,
and in the email that reaches subscribers. The first sentence does the work.

```
The admin side of medicine, explained in the time it takes to drink a coffee. One job per issue — registering a patient, booking them in, documenting the visit, getting the claim paid — written so your front desk can do it the same afternoon. From the team building AureonCare.
```

### Description — alternative, problem-led `~290 chars`

Use this one if the audience you want is practice owners rather than staff.

```
Most practice software is learned by asking the person at the next desk. This is the other way: one short walkthrough a month, one job end to end, written so a new starter can do it without interrupting anyone. From the team building AureonCare, for clinics and hospitals.
```

### Why these over a feature list

The first line is the only line most people read before deciding. "The admin
side of medicine, explained in the time it takes to drink a coffee" promises a
cost (small) and a benefit (competence), which is what a subscribe decision
actually turns on. A description that opens by naming the product asks the
reader to care about you before you have given them anything.

### Settings that affect subscriptions

| Field | Value | Why |
| --- | --- | --- |
| Publisher | The personal profile, not the company page | Newsletters published by a person consistently out-subscribe pages — people follow people. The company page is where they go *next*. |
| Logo | `assets/newsletter-logo.png` | 300×300, already produced |
| Cadence | Monthly | Say it and keep it; a missed cadence shows on the issue list |
| Invite | Invite connections on the first issue only | LinkedIn limits invitations, and spending them on issue 01 means later issues go to a list that already opted in |

---

## 2. Your profile

The profile is the conversion surface. The newsletter earns the click; the
profile decides whether the click becomes a visit to `app.aureoncare.tech`.

### Headline `220 chars max — but mobile truncates near 110, so the first clause must stand alone`

Pick one. Each names the problem, the product and the invitation, in that order,
with the part that must survive truncation first.

**A — founder, problem-led (recommended)** `118`

```
Building practice management software a clinic can learn in a week | AureonCare | Onboarding our first clinics
```

**B — founder, plain** `112`

```
Founder, AureonCare | EHR, scheduling, billing and telehealth in one platform | Onboarding our first clinics
```

**C — role-neutral, if you are not the founder** `116`

```
[ Role ] at AureonCare | Practice management for clinics and hospitals | I write Running the Practice
```

Keep "practice management", "EHR" and "clinics" in whichever you choose —
LinkedIn search weights the headline heavily, and those are the words a practice
owner types.

### About section

LinkedIn cuts this at roughly 265 characters on desktop and nearer **140 on
mobile**. The thesis therefore has to be the first sentence, complete, before
any explanation of who you are.

```
Software a clinic can learn in a week beats software that can do anything and nobody uses. That is the premise AureonCare is built on.

Most practice management systems are sold on a feature list and learned by asking the person at the next desk. We are building the opposite: one platform covering the whole working day — scheduling, electronic health records, clinical documentation, telehealth, claims and revenue cycle, and a patient portal — instead of four systems that each hold a quarter of the truth about a patient. FHIR R4 compliant, built for HIPAA, eight languages, runs in the browser.

What I spend my time on:

• Making the first week easy. Every job in AureonCare has a two-minute video that teaches it, because onboarding cost is paid per person, forever — every new hire, every locum, every manager stepping onto reception.
• The parts nobody demos. Denied claims, consent forms that never came back, the policy number typed wrong at reception three weeks ago. That is where practices actually lose time and money.
• Writing Running the Practice, a monthly newsletter that walks through one job end to end. No product pitch, just the work.

We are opening AureonCare to our first clinics and hospitals. Early partners get preferential terms and direct access to the people building it — which, honestly, is the better half of that deal while we are this close to the product.

If you run a practice, manage one, or bill for one: I would like to hear what breaks your week.

→ app.aureoncare.tech
→ youtube.com/@aureoncare
→ [ your email or "DMs open" ]
```

**First 133 characters**, which is all a mobile reader sees before tapping:
*"Software a clinic can learn in a week beats software that can do anything and
nobody uses. That is the premise AureonCare is built on."* A complete claim with
the product named — which is the whole job of that fold.

**Shorter variant**, if the above runs long for your taste — keep the first two
paragraphs, the founding-partner paragraph, and the three links. The bullets are
the cuttable part.

### The rest of the profile, in order of effect

| Surface | What to do |
| --- | --- |
| **Banner image** | The one piece of profile real estate most people waste. Use a 1584×396 banner carrying the product name, one line of positioning, and `app.aureoncare.tech`. Not yet produced — ask and I will make one in the same brand kit. |
| **Featured section** | Pin three: the newsletter, the YouTube channel, and `app.aureoncare.tech`. This sits above the About fold on mobile and is the highest-converting part of the page. |
| **Custom CTA button** | Set the profile button to **Visit my website** → `https://app.aureoncare.tech`. Free, one setting, and it turns every profile view into a possible visit. |
| **Creator mode** | On. It surfaces the newsletter on your profile and changes "Connect" to "Follow", which is what you want for an audience you are publishing to. |
| **Profile URL** | Claim a clean `linkedin.com/in/[ name ]` — it goes in the video descriptions and the newsletter sign-off. |

---

## 3. The company page

Readers who like an issue check the company page before they check the product.
An empty page undoes the article.

### Tagline `120 chars`

```
Practice management for clinics and hospitals — scheduling, records, telehealth and billing, in one platform.
```

### About

```
AureonCare is a practice management platform for clinics, hospitals and multi-specialty groups. It brings scheduling, electronic health records, clinical documentation, telehealth, claims and revenue cycle management, and a patient portal into one system, so a practice is not running four tools that each hold part of the picture.

It is FHIR R4 compliant for interoperability, built for HIPAA, role-based down to the individual permission, and available in eight languages.

We built it around a conviction that is easy to say and hard to ship: that the software should be learnable in a week. Every job in the platform has a short video that teaches it end to end, and our newsletter walks through one of them a month.

We are onboarding our first clinics and hospitals now. Early partners get preferential terms and direct access to the team building the product.

app.aureoncare.tech
```

### Page checklist

| Field | Value |
| --- | --- |
| Industry | Hospitals and Health Care, or Software Development |
| Specialties | practice management, EHR, revenue cycle management, telehealth, patient engagement, medical scheduling, FHIR, HIPAA |
| Website button | **Learn more** → `https://app.aureoncare.tech` |
| Logo | The square AureonCare mark |
| Banner | Same 1584×396 artwork as the personal profile, for recognition |

---

## 4. How the surfaces are meant to work together

Each one hands the reader to the next. If any link in the chain is missing, the
traffic stops there.

```
Announcement post  →  Newsletter issue  →  Profile  →  app.aureoncare.tech
                            ↓                  ↓
                      YouTube video      Company page
```

- **The issue** ends on the app URL, the founding-partner offer and the channel.
- **The profile** repeats all three in the Featured section, where they are
  visible without scrolling.
- **The company page** closes with the same offer in the same words.

Say the offer identically everywhere. A reader who meets it three times in three
wordings reads three different things; a reader who meets it three times in one
wording reads a programme.

### What to measure

LinkedIn gives you enough to tell whether this works, and it is worth looking
once a month rather than per post:

- **Newsletter subscriber count** — the only number that compounds.
- **Profile views in the week after each issue** — tells you the article is
  sending people to you rather than just being read.
- **Custom button clicks** — the closest thing to a conversion number LinkedIn
  will give you.

If issues get read but profile views do not move, the problem is the ending of
the article. If profile views move but button clicks do not, the problem is the
About section's first two lines.
