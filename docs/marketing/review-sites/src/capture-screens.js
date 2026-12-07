const { chromium } = require('playwright');
// Usage: node docs/marketing/review-sites/src/capture-screens.js [plan,plan]  (demo-server.js running on 5199)
const path = require('path');
const only = process.argv[2]; const C = require(path.join(__dirname, 'demo-5199.json')); const base = 'http://127.0.0.1:5199';
const OUT = path.join(__dirname, '..', 'assets', 'screenshots') + '/';
async function session(b, email) {
  const ctx = await b.newContext({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1.2, colorScheme: 'light' });
  const p = await ctx.newPage(); p.errs = []; p.on('pageerror', (e) => p.errs.push(e.message));
  await p.goto(base + '/'); await p.waitForTimeout(800);
  await p.getByPlaceholder(/email|you@/i).first().fill(email);
  await p.getByPlaceholder(/enter your password/i).fill(C.selfpay.password);
  await p.getByRole('button', { name: /^Sign In$/ }).click(); await p.waitForTimeout(4500);
  const tog = p.locator('[title="Switch to Light Mode"]'); if (await tog.count()) { await tog.first().click(); await p.waitForTimeout(1500); await p.reload(); await p.waitForTimeout(3500); }
  for (const t of ['Not now', 'Skip', 'Close', 'Dismiss']) { const x = p.getByRole('button', { name: t }); if (await x.count()) await x.first().click().catch(() => {}); }
  return p;
}
async function openPatient(p, name) {
  await p.getByRole('button', { name: /^Patients$/ }).first().click(); await p.waitForTimeout(1000);
  await p.getByText('Patient History', { exact: true }).first().click(); await p.waitForTimeout(1500);
  await p.getByText(name).first().click(); await p.waitForTimeout(2500);
}
async function tab(p, name) { await p.getByRole('button', { name: new RegExp(name) }).first().click(); await p.waitForTimeout(2000); }
async function nav(p, top, sub) { await p.getByRole('button', { name: new RegExp('^' + top + '$') }).first().click(); await p.waitForTimeout(1000);
  if (sub) { const s = p.getByText(sub, { exact: true }).first(); if (await s.count()) { await s.click(); await p.waitForTimeout(2200); } } }
async function focus(p, sel) { if (!sel) return; const el = p.locator(sel).first(); if (await el.count()) { await el.evaluate((e) => e.scrollIntoView({ block: 'start' })); await p.evaluate(() => window.scrollBy(0, -90)); await p.waitForTimeout(600); } else console.log('  (selector missing)', sel); }
async function shot(p, file, sel) {
  await focus(p, sel);
  await p.evaluate(() => { for (const el of document.querySelectorAll('body *')) { const cs = getComputedStyle(el); if (cs.position === 'fixed') { const r = el.getBoundingClientRect(); if (r.bottom > window.innerHeight - 140 && r.right > window.innerWidth - 160 && r.width < 140) el.style.display = 'none'; } } });
  await p.screenshot({ path: OUT + file }); console.log('  saved', file, p.errs.length ? 'ERR ' + p.errs[0] : '');
}
const plans = {
  async calendar(b) { const p = await session(b, C.chiro.admin); await nav(p, 'Scheduling'); await shot(p, '01-calendar.png'); },
  async dental(b) { const p = await session(b, C.dental.doctor); await openPatient(p, C.dental.patients[0]); await tab(p, 'Dental Chart'); await shot(p, '02-dental-chart.png', '[data-testid=dental-chart]'); },
  async derm(b) { const p = await session(b, C.derm.doctor); await openPatient(p, C.derm.patients[0]); await tab(p, 'Body Chart'); await shot(p, '03-body-chart.png', '[data-testid=body-chart]'); },
  async psych(b) { const p = await session(b, C.psych.doctor); await openPatient(p, C.psych.patients[0]); await tab(p, 'Outcome'); await shot(p, '04-outcome-measures.png', '[data-testid=outcome-measures]'); },
  async nutrition(b) { const p = await session(b, C.nutrition.doctor); await openPatient(p, C.nutrition.patients[0]); await tab(p, 'Meal Plans');
    await p.getByText('Blood-sugar friendly week').first().click(); await p.waitForTimeout(2000); await shot(p, '05-meal-plan.png', '[data-testid=meal-plan-editor]'); },
  async memberships(b) { const a = await session(b, C.selfpay.admin); await nav(a, 'Billing', 'Memberships'); await shot(a, '06-memberships.png', '[data-testid=memberships]'); },
  async offerings(b) { const a = await session(b, C.selfpay.admin); await nav(a, 'Billing', 'Quotes & Invoices'); await a.getByRole('button', { name: /^Invoices/ }).first().click(); await a.waitForTimeout(2000); await shot(a, '08-billing.png'); },
  async portal(b) { const a = await session(b, C.mental.admin); await nav(a, 'Scheduling', 'Group Sessions'); const g = a.getByText('Anxiety skills group').first(); if (await g.count()) { await g.click(); await a.waitForTimeout(1500); } await shot(a, '07-group-sessions.png', '[data-testid=group-sessions]'); },
};
(async () => {
  const b = await chromium.launch();
  for (const [k, fn] of Object.entries(plans)) { if (only && !only.split(',').includes(k)) continue; console.log(k); try { await fn(b); } catch (e) { console.log('  FAILED', k, e.message.split('\n')[0]); for (const c of b.contexts()) for (const pg of c.pages()) await pg.screenshot({ path: OUT + 'fail-' + k + '.png' }).catch(() => {}); }
    for (const c of b.contexts()) await c.close().catch(() => {}); }
  await b.close();
})();
