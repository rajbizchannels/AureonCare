# Review-site listing kit: G2, Capterra, Software Advice, GetApp

Everything needed to create or refresh AureonCare's profiles on the four big software review sites.

| Site | Where to edit | Notes |
|---|---|---|
| **G2** | my.G2 (sellers.g2.com) → Product profile | Free profile; claim it if a listing already exists |
| **Capterra** | Capterra vendor portal (digitalmarkets.gartner.com) | Free basic listing |
| **Software Advice** | Same Gartner Digital Markets portal | Fed by the Capterra profile |
| **GetApp** | Same Gartner Digital Markets portal | Fed by the Capterra profile |

So there are **two** profiles to fill in: G2, and one Gartner Digital Markets (GDM) profile.

## What's here

```
LISTING_COPY.md          every text field, categories, features, pricing, screenshot captions
REVIEW_REQUESTS.md       emails and in-app copy to ask customers for reviews, plus the rules
assets/logos/
  logo-mark-800.png              square logo (the "A"), white background   → G2 profile logo, GDM logo
  logo-mark-800-transparent.png  the same on a transparent background
  logo-stacked-800.png           square logo with the name underneath      → use where the name isn't shown beside the logo
  logo-wide-1050x350.png         horizontal logo
  g2-banner-1260x240.png         G2 profile banner (1260 × 240)
  g2-grid-logo.svg               G2 Grid logo: the "A" as pure vector, 30 KB, transparent
assets/screenshots/              8 × 1920 × 1080 PNG, light mode, synthetic demo data
src/                             scripts that rebuild the logos and screenshots
```

## Specs these assets meet

| Asset | G2 | Capterra / GDM | This kit |
|---|---|---|---|
| Logo | ≥ 400 px, JPG/PNG/GIF | square, ≥ 256–300 px, PNG | 800 × 800 PNG |
| Grid logo | **SVG**, < 5 MB | — | `g2-grid-logo.svg`, 30 KB |
| Banner | 1260 × 240 | — | 1260 × 240 PNG |
| Screenshots | up to 6, JPG/PNG/GIF, < 5 MB each, shown ~1280 × 720 | at least 1, 4–6 recommended, real UI only | 8 × 1920 × 1080 PNG, 160–300 KB each |
| Description | 140-word and 250–500-word versions recommended | short ≤ 160 chars, long ≤ ~1,000 chars, plain text | both, measured |

The specs above come from G2's documentation and Capterra's listing guidelines, plus vendor guides where the
official pages are silent. The portals enforce the real limits, so trust the form if it disagrees.

## Steps

**G2**
1. Sign in to my.G2, open the product profile (or "Claim profile").
2. Product name, vendor, website, description: `LISTING_COPY.md` §1 and §3.
3. Logo `logo-mark-800.png`; Grid logo `g2-grid-logo.svg`; banner `g2-banner-1260x240.png`.
4. Screenshots 01–06 with titles and captions from §9.
5. Pricing editions from §1 (Listing, Essentials, Pro, Enterprise; On-premises "Contact us").
6. Request categories in the order in §5. G2 reviews category requests by hand, so a clear description helps.
7. Features from §6 for each category it asks about.

**Capterra / Software Advice / GetApp (one profile)**
1. Sign in to the Gartner Digital Markets vendor portal, add or claim AureonCare.
2. Short and long descriptions from §4, **plain text, pasted exactly** (no line breaks or bullets).
3. Logo `logo-mark-800.png` (or `logo-stacked-800.png` if the name isn't shown next to it).
4. Screenshots 01–08 with captions from §9.
5. Pricing: starting price €49 per month, subscription, free trial yes, free version yes.
6. Deployment, support, training, languages and countries from §1.
7. Categories (§5) and the feature checklist for each (§6).
8. Paid (pay-per-click) placements are optional; the free listing collects reviews without them.

## To do (things only you can provide)

- **Grid logo: designer master (optional).** `g2-grid-logo.svg` was vectorised from the PNG logo
  (`src/build-grid-svg.py`): five shapes with fitted gradients. It is crisp at Grid sizes (32–160 px); at
  poster size a few edges are slightly uneven and the soft highlights of the 3D original are simplified. If the
  original artwork exists as a vector file, export that instead.
- **Demo video (optional, recommended).** Both sites accept a YouTube or Vimeo link. The scripts in
  `docs/demo/` (`VIDEO_STORYBOARD.md`, `VOICEOVER_SCRIPT.md`) describe a two-minute overview.
- **Review links.** Paste each site's review-collection link into `REVIEW_REQUESTS.md` once the profiles are
  live, then start asking (first emails 30 days after a practice goes live).
- **Remove the "HIPAA Compliant" badge from the dashboard** (`frontend/src/views/DashboardView.js`) before
  buyers or reviewers see it. Nothing in the repository backs that claim, and listing sites reject
  unsupported compliance claims. That is why the dashboard is not among the screenshots.

## Refreshing the screenshots

```
cd frontend && CI=true npx react-scripts build && cd ..
AC_DB_H=localhost AC_DB_P=5432 AC_DB_N=<db> AC_DB_U=<user> AC_DB_W=<pw> AC_RL_TEST_BYPASS=1 \
  node docs/marketing/review-sites/src/demo-server.js frontend/build 5199   # waits for "READY"
# Edit src/seed-busy-week.sql (schema and dates) and run it with psql for a full calendar week.
node docs/marketing/review-sites/src/capture-screens.js                     # all, or e.g. "dental,derm"
node docs/marketing/review-sites/src/brand-assets.js                        # logos and banner
# Grid SVG: see the header of src/build-grid-svg.py (needs vtracer, numpy, scipy, scikit-learn, pillow)
```

Only run against a **local or test** database: the demo server creates practices and users. Sign-in is
rate-limited to 30 tries per 15 minutes; capturing every screen uses about ten.

Rules for screenshots: real screens only, light mode, synthetic names, no real patient data, no compliance
badges, nothing drawn on top.
