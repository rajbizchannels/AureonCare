#!/usr/bin/env node
/**
 * Builds one marketing brochure per audience, as a self-contained HTML page and
 * a print-ready PDF.
 *
 *   NODE_PATH=$(npm root -g) node docs/marketing/audience-brochures/build.js
 *   NODE_PATH=$(npm root -g) node docs/marketing/audience-brochures/build.js --html-only
 *   NODE_PATH=$(npm root -g) node docs/marketing/audience-brochures/build.js self-paid-practices psychiatry
 *
 * The stylesheet, typefaces, logo, ribbon artwork and product screens are taken
 * from the executive brief (docs/marketing/executive-brochure), so the two
 * families of brochure share one look. Every file is inlined, because the
 * hosted page blocks images from anywhere but data: URIs and the PDF is
 * rendered offline.
 *
 * Photos: photos/<slug>-<slot>.jpg|png, with slots cover, depth and close.
 * A missing photo prints a labelled placeholder rather than being skipped, so an
 * unfinished brochure cannot pass for a finished one.
 *
 * The build refuses to write any PDF whose sheets would clip their content.
 */

const fs = require('fs');
const path = require('path');
const { AUDIENCES, SCREENS, PLANS } = require('./audiences');

const HERE = __dirname;
const EXEC = path.join(HERE, '..', 'executive-brochure');
const EXEC_TEMPLATE = path.join(EXEC, 'brochure.template.html');
const ASSETS = path.join(EXEC, 'assets');
const PHOTOS = path.join(HERE, 'photos');
const OUT = path.join(HERE, 'out');

const LATIN = 'U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, '
  + 'U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, '
  + 'U+FEFF, U+FFFD';
const FACES = [
  ['Bricolage Grotesque', 'normal', '500 800', 'bricolage-grotesque.woff2'],
  ['Source Serif 4', 'normal', '400 700', 'source-serif-4.woff2'],
  ['Source Serif 4', 'italic', '400', 'source-serif-4-italic.woff2'],
  ['IBM Plex Mono', 'normal', '400', 'ibm-plex-mono-400.woff2'],
  ['IBM Plex Mono', 'normal', '500', 'ibm-plex-mono-500.woff2'],
];

const dataUri = (file, type) => `data:${type};base64,${fs.readFileSync(file).toString('base64')}`;
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

/** The executive brief's stylesheet and ribbon artwork, reused as-is. */
function sharedFromExecutive() {
  const src = fs.readFileSync(EXEC_TEMPLATE, 'utf8');
  const css = src.slice(src.indexOf('<style>') + 7, src.indexOf('</style>'));
  const ribbons = src.match(/<svg class="ribbon"[\s\S]*?<\/svg>/g);
  if (!css.includes('/*{{fonts}}*/') || !ribbons || ribbons.length !== 2) {
    throw new Error('Executive template changed shape; update build.js to match.');
  }
  return { css, ribbons };
}

const fontFaces = () => FACES.map(([family, style, weight, file]) => (
  `@font-face{font-family:'${family}';font-style:${style};font-weight:${weight};font-display:swap;`
  + `src:url(${dataUri(path.join(ASSETS, 'fonts', file), 'font/woff2')}) format('woff2');unicode-range:${LATIN};}`
)).join('\n');

/** Additions for this family: photo slots, a split row and plan notes. */
const EXTRA_CSS = `
.photo{position:relative;overflow:hidden;border-radius:9px;background:var(--paper-deep);}
.photo img{width:100%;height:100%;object-fit:cover;object-position:center 30%;display:block;max-width:none;border-radius:0;}
.photo.h-wide{height:2.35in;} .photo.h-band{height:2.2in;} .photo.h-tall{height:100%;min-height:2.9in;} .photo.h-back{height:2.1in;}
.photo.todo{display:flex;flex-direction:column;justify-content:flex-end;gap:6px;padding:16px 18px;
  border:1.5px dashed var(--teal);background:linear-gradient(135deg,var(--paper-deep),var(--paper));}
.photo.todo .tag{font:500 9.5px/1 var(--f-mono);letter-spacing:.14em;text-transform:uppercase;color:var(--teal-text);}
.photo.todo .brief{font:400 11.5px/1.45 var(--f-body);color:var(--muted);max-width:56ch;}
.ink .photo.todo{border-color:rgba(45,212,191,.6);background:linear-gradient(135deg,var(--ink-raised),#0a2a30);}
.ink .photo.todo .tag{color:var(--gold);} .ink .photo.todo .brief{color:var(--on-ink-muted);}
.split-photo{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.3fr);gap:18px;align-items:stretch;}
.split-photo > figure{display:flex;flex-direction:column;min-width:0;}
.split-photo .screen{flex:0 0 auto;}
.plan-note{font-size:12px;line-height:1.5;color:var(--muted);max-width:70ch;}
.cover .photo.h-wide{margin-top:auto;}
.photo-credit{margin-top:6px;font:400 9px/1.3 var(--f-mono);color:var(--muted);letter-spacing:.02em;}
.ink .photo-credit{color:var(--on-ink-muted);}
`;

/** Returns the photo file for a slot, or null when none has been supplied. */
function photoFile(slug, slot) {
  for (const ext of ['jpg', 'jpeg', 'png']) {
    const file = path.join(PHOTOS, `${slug}-${slot}.${ext}`);
    if (fs.existsSync(file)) return { file, type: ext === 'png' ? 'image/png' : 'image/jpeg' };
  }
  return null;
}

function photo(a, slot, sizeClass) {
  const brief = a.photos[slot];
  const found = photoFile(a.slug, slot);
  if (found) {
    return `<div class="photo ${sizeClass}"><img src="${dataUri(found.file, found.type)}" alt="${esc(brief)}"></div>`;
  }
  return `<div class="photo todo ${sizeClass}" role="img" aria-label="${esc('Photo to be supplied: ' + brief)}">`
    + `<span class="tag">Photo to supply · ${esc(slot)}</span><span class="brief">${esc(brief)}</span></div>`;
}

const screen = (key, cls = '') => {
  const s = SCREENS[key];
  const file = path.join(ASSETS, 'screens', `${s.img}.jpg`);
  if (!fs.existsSync(file)) throw new Error(`Missing screen: ${s.img}`);
  return `<figure class="${cls}"><div class="screen"><img src="${dataUri(file, 'image/jpeg')}" alt="${esc(s.alt)}"></div>`
    + `<figcaption>${s.caption}</figcaption></figure>`;
};

const features = (items, cls = '') => `<div class="features ${cls}">${items.map(([h, p]) =>
  `<div class="feature"><h3>${esc(h)}</h3><p>${p}</p></div>`).join('')}</div>`;

const folio = (a, n, total) => `<div class="folio"><span>AureonCare · ${esc(a.audience)}</span><span>${String(n).padStart(2, '0')} / ${String(total).padStart(2, '0')}</span></div>`;

function renderAudience(a, shared, logo) {
  const TOTAL = 6;
  const sheets = [];

  // 1 · Cover
  sheets.push(`<section class="sheet ink cover" aria-label="Cover">${shared.ribbons[0]}<div class="sheet-in">`
    + `<img class="logo" src="${logo}" alt="AureonCare — Health, Efficiency, Growth">`
    + `<div class="headline"><p class="kicker">${esc(a.kicker)}</p>`
    + `<h1>${esc(a.cover.l1)}<br><span class="gold">${esc(a.cover.l2)}</span><br><span class="teal">${esc(a.cover.l3)}</span></h1>`
    + `<p class="lede">${esc(a.cover.lede)}</p></div>`
    + photo(a, 'cover', 'h-wide')
    + `<div class="audience"><p>${a.prepared}</p><p><b>app.aureoncare.tech</b></p></div>`
    + `</div></section>`);

  // 2 · The problem and one patient's route
  sheets.push(`<section class="sheet" aria-label="The problem"><div class="sheet-in">`
    + `<p class="kicker">${esc(a.kicker)}</p><h2>${esc(a.problem.h2)}</h2>`
    + `<div class="split">${a.problem.paras.map((p) => `<p class="body-text">${esc(p)}</p>`).join('')}</div>`
    + features(a.problem.pains, '')
    + `<div><p class="kicker" style="margin-bottom:14px">One patient, start to finish</p><ol class="route">`
    + a.route.map(([n, h, p]) => `<li class="stop"><span class="n">${esc(n)}</span><h3>${esc(h)}</h3><p>${esc(p)}</p></li>`).join('')
    + `</ol></div>`
    + folio(a, 2, TOTAL) + `</div></section>`);

  // 3 · Built for how you work
  sheets.push(`<section class="sheet" aria-label="${esc(a.fit.kicker)}"><div class="sheet-in">`
    + `<p class="kicker">${esc(a.fit.kicker)}</p><h2>${esc(a.fit.h2)}</h2><p class="lede">${esc(a.fit.lede)}</p>`
    + `<figure class="band"><div class="screen"><img src="${dataUri(path.join(ASSETS, 'screens', SCREENS[a.fit.screen].img + '.jpg'), 'image/jpeg')}" alt="${esc(SCREENS[a.fit.screen].alt)}"></div><figcaption>${SCREENS[a.fit.screen].caption}</figcaption></figure>`
    + features(a.fit.features, '')
    + folio(a, 3, TOTAL) + `</div></section>`);

  // 4 · Depth, with a photograph beside the product
  sheets.push(`<section class="sheet" aria-label="${esc(a.depth.kicker)}"><div class="sheet-in">`
    + `<p class="kicker">${esc(a.depth.kicker)}</p><h2>${esc(a.depth.h2)}</h2><p class="lede">${esc(a.depth.lede)}</p>`
    + `<div class="split-photo">${photo(a, 'depth', 'h-tall')}${screen(a.depth.screen)}</div>`
    + features(a.depth.features, '')
    + folio(a, 4, TOTAL) + `</div></section>`);

  // 5 · Trust and plans
  sheets.push(`<section class="sheet" aria-label="${esc(a.trust.h2)}"><div class="sheet-in">`
    + `<p class="kicker">Governance and plans</p><h2>${esc(a.trust.h2)}</h2><p class="lede">${esc(a.trust.lede)}</p>`
    + `<figure class="band"><div class="screen"><img src="${dataUri(path.join(ASSETS, 'screens', SCREENS[a.trust.screen].img + '.jpg'), 'image/jpeg')}" alt="${esc(SCREENS[a.trust.screen].alt)}"></div><figcaption>${SCREENS[a.trust.screen].caption}</figcaption></figure>`
    + features(a.trust.features, 'three')
    + `<div class="stack"><p class="kicker">Plans</p><div class="plans">`
    + PLANS.map(([name, desc], i) => `<div class="plan${i === 3 ? ' own' : ''}"><span class="step">Plan ${i + 1}</span><h3>${esc(name)}</h3><p>${esc(desc)}</p></div>`).join('')
    + `</div><p class="plan-note">${esc(a.plansNote)}</p></div>`
    + folio(a, 5, TOTAL) + `</div></section>`);

  // 6 · Back cover
  sheets.push(`<section class="sheet ink back" aria-label="Back cover">${shared.ribbons[1]}<div class="sheet-in">`
    + `<div class="close"><p class="kicker">${esc(a.closeKicker)}</p><h2>${esc(a.closeH2)}</h2>`
    + `<p class="lede">${esc(a.closeLede)}</p>`
    + photo(a, 'close', 'h-back')
    + `<p class="url">app.aureoncare.tech</p></div>`
    + `<img class="logo" src="${logo}" alt="AureonCare — Health, Efficiency, Growth">`
    + `</div></section>`);

  return sheets.join('\n');
}

function documentHtml(a, shared, body, fonts) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>AureonCare · Brief for ${esc(a.audience)}</title>
<meta name="description" content="${esc(a.kicker)}. AureonCare, one patient record from booking to payment.">
<style>
${shared.css.replace('/*{{fonts}}*/', fonts)}
${EXTRA_CSS}
html,body{margin:0;}
</style>
</head>
<body>
<main class="brief">
${body}
</main>
</body>
</html>
`;
}

/** Same overflow test as the executive brief: refuse to print clipped content. */
async function renderPdf(html, outFile) {
  const { chromium } = require('playwright');
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.setContent(html, { waitUntil: 'load' });
    await page.evaluate(() => document.fonts.ready);
    await page.emulateMedia({ media: 'print' });
    const clipped = await page.evaluate(() => Array.from(document.querySelectorAll('.sheet'))
      .map((sheet, i) => {
        const inner = sheet.querySelector('.sheet-in');
        const over = inner ? inner.scrollHeight - inner.clientHeight : 0;
        return { page: i + 1, label: sheet.getAttribute('aria-label'), over };
      })
      .filter((s) => s.over > 1));
    if (clipped.length) {
      for (const c of clipped) console.error(`  ✗ page ${c.page} (${c.label}) overflows by ${c.over}px`);
      throw new Error('Content would be clipped in print. Tighten those sheets and rebuild.');
    }
    const pages = await page.evaluate(() => document.querySelectorAll('.sheet').length);
    await page.pdf({ path: outFile, preferCSSPageSize: true, printBackground: true });
    return pages;
  } finally {
    await browser.close();
  }
}

(async () => {
  const args = process.argv.slice(2);
  const htmlOnly = args.includes('--html-only');
  const only = args.filter((x) => !x.startsWith('--'));
  const targets = only.length ? AUDIENCES.filter((a) => only.includes(a.slug)) : AUDIENCES;
  if (only.length && targets.length !== only.length) {
    throw new Error(`Unknown audience slug. Known: ${AUDIENCES.map((a) => a.slug).join(', ')}`);
  }
  fs.mkdirSync(OUT, { recursive: true });

  const shared = sharedFromExecutive();
  const fonts = fontFaces();
  const logo = dataUri(path.join(ASSETS, 'logo.png'), 'image/png');

  for (const a of targets) {
    const body = renderAudience(a, shared, logo);
    const html = documentHtml(a, shared, body, fonts);
    const htmlFile = path.join(OUT, `${a.slug}.html`);
    const pdfFile = path.join(OUT, `${a.slug}.pdf`);
    fs.writeFileSync(htmlFile, html, 'utf8');
    console.log(`  html  ${path.relative(process.cwd(), htmlFile)}  ${(Buffer.byteLength(html) / 1048576).toFixed(2)} MB`);
    if (!htmlOnly) {
      const pages = await renderPdf(html, pdfFile);
      console.log(`  pdf   ${path.relative(process.cwd(), pdfFile)}  ${pages} pages  ${(fs.statSync(pdfFile).size / 1048576).toFixed(2)} MB`);
    }
  }
})().catch((err) => {
  console.error(`\n${err.message}`);
  process.exit(1);
});
