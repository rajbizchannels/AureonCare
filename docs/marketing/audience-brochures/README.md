# Audience brochures

Eight marketing brochures, one per audience. Each is six sheets, built from
the same stylesheet, typefaces and product screens as the executive brief in
`../executive-brochure/`.

| Audience | Output |
| --- | --- |
| Self-paid practices | `out/self-paid-practices.{html,pdf}` |
| Dermatologists | `out/dermatology.{html,pdf}` |
| Dentists | `out/dental.{html,pdf}` |
| Chiropractors | `out/chiropractic.{html,pdf}` |
| Dietitians and nutritionists | `out/dietetics-nutrition.{html,pdf}` |
| Psychiatrists | `out/psychiatry.{html,pdf}` |
| Mental health practitioners | `out/mental-health.{html,pdf}` |
| Naturopathy, homeopathy, osteopathy, TCM | `out/complementary-medicine.{html,pdf}` |

## Build

```
NODE_PATH=$(npm root -g) node docs/marketing/audience-brochures/build.js
```

Pass a slug to build one, or `--html-only` to skip the PDFs. Content lives in
`audiences.js`; layout lives in `build.js`.

## Photos

Each brochure has three photo slots: `cover`, `depth` and `close`. Add a file
at `photos/<slug>-<slot>.jpg` (or `.png`) and rebuild. Until then a labelled
"Photo to supply" box prints, so an unfinished brochure is visibly unfinished.

Use only photographs with a model release that covers marketing use. The
repository holds none, and stock photos of clinicians should not be captioned
as the practice's own staff.

## Rules the content follows

- Every feature must trace to a route, service, form template or seed. Gaps are
  in `PRODUCT_GAPS.md` and are not promoted.
- No compliance badges, analyst citations or projected returns, following the
  rules in `../executive-brochure/README.md`.
- Screens are demo data. Each caption says so.

## Public photos: status

`photo-sources.json` holds a search brief for each photo slot, paired with the
product screen on the same sheet. Photos are not yet in `photos/`. The build
sandbox cannot reach Unsplash, Pexels, Pixabay, Wikipedia or Wikimedia Commons
(HTTP 403 at the egress proxy), so they could not be downloaded. Once a
permitted source is available, fetch each photo, check its licence and model
release, add its credit under the figure, and save it as `photos/<slug>-<slot>.jpg`.
