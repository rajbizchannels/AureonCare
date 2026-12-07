// Renders the listing logos and the G2 profile banner from the wide logo.
// Usage: node docs/marketing/review-sites/src/brand-assets.js
const path = require('path');
const { chromium } = require('playwright');
const SRC = path.join(__dirname, 'logo-wide.png');
const OUT = path.join(__dirname, '..', 'assets', 'logos');
const url = 'data:image/png;base64,' + require('fs').readFileSync(SRC).toString('base64');
// The wide logo is 1050 x 350: the "A" mark occupies x 0..370; the wordmark and strapline the rest.
// The wordmark's first letter reaches into the top-right corner of that box, so it is clipped out.
const mark = (h) => `<div style="clip-path:polygon(0 0,95% 0,95% 71%,100% 71%,100% 100%,0 100%);width:${h * 370 / 350}px;height:${h}px;background:url(${url}) 0 0/${h * 1050 / 350}px ${h}px no-repeat"></div>`;
const word = (h) => `<div style="width:${h * 680 / 350}px;height:${h}px;background:url(${url}) -${h * 370 / 350}px 0/${h * 1050 / 350}px ${h}px no-repeat"></div>`;
const page = (w, h, body, bg = '#ffffff') => `<!doctype html><html><body style="margin:0;width:${w}px;height:${h}px;background:${bg};display:flex;align-items:center;justify-content:center;overflow:hidden;font-family:Inter,Segoe UI,Helvetica,Arial,sans-serif">${body}</body></html>`;
const jobs = [
  ['logo-mark-800.png', 800, 800, page(800, 800, mark(560))],
  ['logo-mark-800-transparent.png', 800, 800, page(800, 800, mark(560), 'transparent'), true],
  ['logo-stacked-800.png', 800, 800, page(800, 800, `<div style="display:flex;flex-direction:column;align-items:center;gap:8px">${mark(400)}${word(230)}</div>`)],
  ['logo-wide-1050x350.png', 1050, 350, page(1050, 350, `<img src="${url}" width="1050" height="350">`)],
  ['g2-banner-1260x240.png', 1260, 240, page(1260, 240, `
    <div style="position:absolute;inset:0;background:linear-gradient(100deg,#ffffff 0%,#ffffff 38%,#ecfdf8 70%,#fff8e1 100%)"></div>
    <div style="position:relative;display:flex;align-items:center;justify-content:space-between;width:1160px">
      <img src="${url}" height="170">
      <div style="text-align:right;color:#0f3d3a">
        <div style="font-size:34px;font-weight:700;letter-spacing:-0.5px">Practice software for self-pay<br>and specialty clinics</div>
        <div style="font-size:19px;margin-top:10px;color:#1f6f66">Booking · Specialty charting · Memberships · Online payments</div>
      </div>
    </div>`)],
];
(async () => {
  const b = await chromium.launch();
  for (const [file, w, h, html, transparent] of jobs) {
    const p = await b.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 1 });
    await p.setContent(html); await p.waitForTimeout(300);
    await p.screenshot({ path: path.join(OUT, file), omitBackground: !!transparent });
    console.log('saved', file); await p.close();
  }
  await b.close();
})();
