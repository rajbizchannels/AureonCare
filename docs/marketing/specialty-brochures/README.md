# Specialty brochures

There are eight four-page A4 brochures, one per audience. Each is built as a self-contained web page
and a matching PDF from the same source.

| Audience | Output (`out/`) | Specialty set used for the numbers |
| --- | --- | --- |
| Self-pay practices | `aureoncare-self-pay-practices` | General practice |
| Dermatologists | `aureoncare-dermatologists` | Dermatology |
| Dentists | `aureoncare-dentists` | Dentistry |
| Chiropractors | `aureoncare-chiropractors` | Chiropractic |
| Dietitians & nutritionists | `aureoncare-dietitians-nutritionists` | Nutrition and Dietetics |
| Psychiatrists | `aureoncare-psychiatrists` | Psychiatry |
| Therapists & counsellors (mental health) | `aureoncare-mental-health-practices` | Behavioural Health |
| Naturopathy, homeopathy, osteopathy & TCM | `aureoncare-complementary-practitioners` | Complementary and Integrative Medicine |

```
node docs/marketing/specialty-brochures/build.js            # all eight, HTML + PDF
node docs/marketing/specialty-brochures/build.js dental     # one
node docs/marketing/specialty-brochures/fetch-photos.js     # download the chosen photos
```

Each brochure has four pages:

1. **Cover**, with a hero photo when one is chosen.
2. **In the room**: a photo of a person doing exactly what the product screen beside it records, the
   four steps of a typical visit, and a facts strip.
3. **What it does**: six features and a second screen.
4. **The rest of the practice**: shared features, plans and "Straight answers".

The fonts and logo are shared with the executive brief. Like that brief, the build refuses to write a
PDF if any page would clip its content.

## Claims

Every feature claim was traced to a route, service or screen. Several were reworded where the first
draft went further than the code:

- The membership discount is **shown** when invoicing; it is not applied automatically.
- Body-chart findings are **resolved with a date**. The brochure does not promise a per-finding change
  history.
- A planned dental treatment shows its fee. It is not turned into a quote automatically.

The numbers in the facts strip (services, appointment types, forms, codes) are counted from
`backend/data/specialty-packs/<pack>.v1.json` at build time, so they cannot drift.

Specialty content is described as **"a draft you review, edit and price"**, because the packs have not
yet had clinical review (`PRODUCT_GAPS.md`, X1). Do not call it clinically reviewed until it is.

Things the brochures do not say:

- **No compliance badges, ratings, testimonials or ROI figures.** There is no evidence for them in the
  repository; see the executive brief's README.
- **EPCS.** Controlled-substance e-prescribing is deliberately not offered. The psychiatry brochure says
  so.

## Screens

The screens are captures of eight **synthetic demo practices** with invented clinicians and patients,
seeded through the real API and photographed in the real app. Every caption says "demo data". If you
replace a screen, keep it synthetic.

## Photos

`photos/manifest.json` lists 16 slots, two per brochure. Each slot has:

- a **brief**: what the person must be doing so the photo matches the screen next to it (for example, a
  chiropractor's hands on the lumbar spine next to a body chart marking L4/L5);
- search terms;
- the screen it must match.

Until a slot has a file it is left out: the cover is text-only and the product screen takes the full width
of the "In the room" page. Photos are optional.

**Licence rules:**

- Use only photos licensed for commercial print and online use: the Unsplash License, the Pexels
  License, CC0, or CC BY / CC BY-SA. CC BY and CC BY-SA photos must be credited; the back page prints
  credits from the manifest.
- Do not use "editorial use only" images.
- Use no identifiable patients without a model release.
- No real patient data may appear on any screen in a photo.

**Filling a slot:**

1. Add `download`, `page`, `author` and `license` to the slot in the manifest.
2. Run `fetch-photos.js`, then `build.js`.

## Product gaps

`PRODUCT_GAPS.md` lists what each audience will look for and not find yet, with evidence and an action
plan. When a gap is closed, remove its line from that audience's `gaps` in `audiences.js` and rebuild.
