# LinkedIn newsletter

Issues of the AureonCare LinkedIn newsletter, one per training video in
`docs/demo/video-library/`. Each issue turns a video into something a practice
manager can read on a phone in three minutes and forward to whoever is training
the new hire.

### Wave 1 — Getting Started

| Issue | Source video | Video link | File |
| --- | --- | --- | --- |
| 01 | V01 — Find your way around AureonCare | [`sIyC7a0o5H0`](https://youtu.be/sIyC7a0o5H0) | [`v01-find-your-way-around.md`](v01-find-your-way-around.md) |
| 02 | V02 — Register a new patient | [`o63zQ53LEow`](https://youtu.be/o63zQ53LEow) | [`v02-register-a-new-patient.md`](v02-register-a-new-patient.md) |
| 03 | V03 — Book an appointment | [`faMT4PZbVsY`](https://youtu.be/faMT4PZbVsY) | [`v03-book-an-appointment.md`](v03-book-an-appointment.md) |
| 04 | V04 — Read your day on the dashboard | [`gAECmyjgbDo`](https://youtu.be/gAECmyjgbDo) | [`v04-read-your-day-on-the-dashboard.md`](v04-read-your-day-on-the-dashboard.md) |
| 05 | V05 — Document a visit | [`u2vAYWdMjNg`](https://youtu.be/u2vAYWdMjNg) | [`v05-document-a-visit.md`](v05-document-a-visit.md) |
| 06 | V06 — Run a telehealth visit | [`k-x9QZv1rOY`](https://youtu.be/k-x9QZv1rOY) | [`v06-run-a-telehealth-visit.md`](v06-run-a-telehealth-visit.md) |
| 07 | V07 — Create and submit a claim | [`BSADZ4-Lm_8`](https://youtu.be/BSADZ4-Lm_8) | [`v07-create-and-submit-a-claim.md`](v07-create-and-submit-a-claim.md) |
| 08 | V08 — What your patients see | [`Amf1rgmKgSg`](https://youtu.be/Amf1rgmKgSg) | [`v08-what-your-patients-see.md`](v08-what-your-patients-see.md) |

### Wave 2 — Revenue and Clinical

| Issue | Source video | Video link | File |
| --- | --- | --- | --- |
| 09 | V09 — Get a pre-authorization approved | [`biesDHsSbeM`](https://youtu.be/biesDHsSbeM) | [`v09-get-a-pre-authorization-approved.md`](v09-get-a-pre-authorization-approved.md) |

**Wave 1 is complete** — eight issues, one per video, covering everything a new
clinic needs before go-live. Issue 08 closes that series rather than teeing up a
ninth.

**Wave 2 has begun.** It is a different proposition and the copy says so: Wave 1
taught a new clinic the product, Wave 2 is for people who already use it and
need the revenue cycle to behave. Seven subjects remain — working a denial,
posting a payment, quote to invoice, e-prescribing, lab orders, recording a
diagnosis, scheduling setup. Unlike Wave 1 it is not meant to be read end to
end, so each issue should stand alone rather than assume the one before it.

**Runtimes come from YouTube, not the repository.** Every issue quotes the
duration YouTube reports for the published video, because that is the number a
reader can check by clicking the link.

The repository's two sources both disagree with it, in different ways:

| | YouTube | `*.metadata.md` | playlist copy |
| --- | --- | --- | --- |
| V01 Find your way around | 2:42 | 2:41 | 2:21 |
| V02 Register a new patient | 2:26 | 2:25 | 2:25 |
| V03 Book an appointment | 2:25 | 2:24 | 2:24 |
| V04 Read your day | 1:49 | 1:48 | 1:46 |
| V05 Document a visit | 2:20 | 2:19 | 2:19 |
| V06 Telehealth visit | 2:19 | 2:18 | 2:25 |
| V07 Submit a claim | 2:21 | 2:20 | 2:18 |
| V08 What patients see | 1:56 | 1:55 | 1:52 |
| V09 Pre-authorization | 2:32 | 2:31 | 2:14 |

The **metadata files are consistently one second low** — they truncate the
encoded length where YouTube rounds up. That is a presentation difference, not
an error, and it is harmless as long as nobody publishes those figures as the
runtime a viewer will see.

The **playlist descriptions are stale in six of the nine** (V01, V04, V06, V07,
V08, V09), by up to eighteen seconds. Those are not rounding; they are figures
from earlier cuts, and the Wave 1 total of 17:50 and the Wave 2 total of 19:45
are built from them. Wave 1 actually runs **18:18**.

Fixing those files is a `docs/demo` job and belongs on a branch that carries
`docs/demo`, not this one. Nothing here depends on it — the newsletter already
uses the published figures.

Each issue file is a publishing document, not a draft: fenced blocks are pasted
verbatim into LinkedIn, everything outside them is production notes. Assets are
listed at the bottom of each issue with the point in the article they belong at.

## The onboarding CTA

Every issue closes on the same two things, and they are shared wording on
purpose — a standing offer repeated verbatim reads as a programme, the same
offer reworded each month reads as improvisation.

1. `https://app.aureoncare.tech`, carried by the `06-cta.png` card.
2. The founding-partner paragraph:

> We are opening AureonCare to our first clinics and hospitals, and early
> partners get preferential terms along with direct access to the team building
> it. If that is you, start at https://app.aureoncare.tech or reply to this
> issue and we will take it from there.

The CTA card carries the same message as an amber pill: **Now onboarding our
first clinics and hospitals.** It replaced the decorative "Health | Efficiency |
Growth" tagline there, so the card did not get busier.

The closing CTA also links the channel — `https://youtube.com/@aureoncare` — so
a reader who wants the rest of the series does not have to hunt for it. The
channel link is **text only, not on the CTA card**: the card already carries the
app URL and the onboarding pill, and a third destination on one image is exactly
the crowding the house rules exist to prevent. For the same reason the
announcement posts carry the video link and the app link but not the channel —
three URLs in a 200-character-visible post dilute all three.

Every announcement post ends on the same offer line before its hashtags:

> We are also opening AureonCare to our first clinics and hospitals, with
> preferential terms for early partners: https://app.aureoncare.tech

**"Preferential terms" is deliberately unquantified**, because no specific offer
was given to write down. If there is a real one — a discount, a free period, a
waived implementation fee — replace the phrase in all eight issues and in
`ctaCard`, and regenerate. A concrete offer converts better than a vague one,
and it is the first thing a prospect will ask in any case. Change it in one
place or none: half the issues promising something different is worse than
either.

Each issue also links its source video, on its own line so LinkedIn renders a
preview card rather than blue text. From Issue 03 the link is repeated through
the body with an explicit invitation to watch, rather than parked at the end.
Video URLs are published without their `?si=` share token. **Every issue's link
is now set and verified** — each was resolved through the AureonCare channel and
confirmed against the video title in its metadata file.

**Named third parties need checking before publication.** Issue 06 mentions
Google Meet, because the video's banner shows it. It is worded as the platform
*connected in the demo*, not as the platform AureonCare uses. Keep that
distinction in any issue that names an outside product — tightening it into a
commitment is easy to do and hard to walk back once published.

**Regulated subject matter stays descriptive.** Issue 07 covers claims coding
and gives no coding advice, no example ICD-10/CPT pairings and no denial-rate
figures; Issue 05 covers clinical documentation and gives no clinical guidance
beyond what the video states. Both say so in their own sourcing notes. Hold that
line: the series teaches the software, not the profession.

Issues 01–04 are written for the front desk and the practice manager. Issue 05
is the first written for clinicians, and the register shifts with it — less
"here is where the button is", more "here is the habit". Keep that split as the
series moves into the clinical videos.

## This branch

`marketing/linkedin-newsletter` exists so the newsletter has somewhere durable to
live without touching a product branch. It branches from `main` and carries only
`docs/marketing/`.

Vercel deployment is disabled for it in `vercel.json` via
`git.deploymentEnabled` — Vercel reads that file from the branch being deployed,
so the setting travels with the branch. Nothing here is deployable and a preview
build would only burn minutes. If the branch is ever renamed, update that key or
deployments come back.

## Visual assets

`build-assets.js` renders every image with Playwright, using the same brand kit
as the video harness (`docs/demo/video-harness/harness.js`) so the newsletter and
the videos read as one system.

```bash
NODE_PATH=$(npm root -g) node docs/marketing/linkedin/build-assets.js       # everything
NODE_PATH=$(npm root -g) node docs/marketing/linkedin/build-assets.js v04   # one issue
```

Output is `assets/<issue>/NN-name.png`, plus `assets/newsletter-logo.png`, which
is shared by every issue because LinkedIn sets it once on the newsletter itself.
The files are committed rather than treated as build junk — they are the
deliverable, and whoever schedules the post should not need a Node toolchain to
get at them. That is the opposite of the video `.mp4` and `.thumbnail.png` files,
which really are build output and stay out of git.

Adding an issue means adding one object to `ISSUES` in the script. The shared
pieces — cover, recap, CTA, statement card, search field, chips, columns, the
frame itself — are already factored out, so a new issue is mostly copy.

## House rules for the images

**One idea per image.** A LinkedIn card gets about a second of attention on a
phone, so each asset carries a single claim in large type with a lot of empty
space around it. Four items is the ceiling, and three is better; when an idea
needs more than that, it needs its own image.

**Nothing may touch the edge.** The frame is `space-between`, so long copy
pushes content off the bottom rather than shrinking it. Every card is looked at
after rendering, and headlines get shortened until they sit on one or two lines —
an orphaned last word is a rewrite, not a font-size change.

**The palette is the logo's, not invented:** amber `#f0b000`, teal `#00b0a0`,
ink `#041016`, with the amber-to-teal rule marking every surface.

**Copy matches the narration.** Wording is taken from the video's spoken lines
where possible, so a reader who watches afterwards hears the same sentences.
Second person, and no statistic that is not ours to quote.
