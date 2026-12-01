// /p/<slug>/gift-vouchers — buy a gift voucher from a practice's public page (no account needed).
//
// Shown only when the practice's public profile is visible, online voucher sales are switched on
// (Billing ▸ Gift vouchers ▸ Sell online) and card payments are ready. The buyer pays on Stripe's
// page into the practice's own account; the Stripe webhook records the payment and emails the code
// (services/giftVouchers.js onSalePaid). Server-rendered, no third-party scripts.
const express = require('express');
const rateLimit = require('express-rate-limit');
const { storeFor } = require('../middleware/rateLimitStore');
const P = require('../services/practiceProfile');
const V = require('../services/giftVouchers');
const { withTenant } = require('../db/tenantClient');

const router = express.Router();
router.use(rateLimit({ windowMs: 15 * 60 * 1000, max: 300, standardHeaders: true, legacyHeaders: false, store: storeFor('public-vouchers') }));
const buyLimit = rateLimit({ windowMs: 60 * 60 * 1000, max: 20, standardHeaders: true, legacyHeaders: false, store: storeFor('public-vouchers-buy') });

const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Public (no session): the practice is found from the page's slug, then its own schema is used
// through withTenant — never an unscoped query on practice data.
async function load(req, pool = req.app.locals.pool) {
  const profile = await P.resolvePublic(pool, req.params.slug);
  if (!profile) return null;
  const { rows: [t] } = await pool.query("SELECT schema_name FROM control.tenants WHERE practice_id = $1 AND status = 'active'", [profile.practice_id]);
  if (!t) return null;
  const cfg = await V.onlineSettings(pool, profile.practice_id);
  if (!cfg.enabled) return null;
  return { pool, profile, schema: t.schema_name, cfg };
}

const page = (title, body) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><title>${esc(title)} · AureonCare</title>
<style>:root{--bg:#F8FAFC;--card:#fff;--text:#0F172A;--muted:#475569;--line:#E2E8F0;--teal:#068573}
@media (prefers-color-scheme:dark){:root{--bg:#0B1120;--card:#111827;--text:#E5E7EB;--muted:#94A3B8;--line:#1F2937;--teal:#2DD4BF}}
*{box-sizing:border-box}body{margin:0;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:var(--bg);color:var(--text);line-height:1.5}
header{background:#0F172A;color:#fff;padding:12px 16px;font-weight:700}.g{color:#F9BD00}.t{color:#08B39C}
main{max-width:560px;margin:0 auto;padding:16px}.card{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:20px}
label{display:block;font-size:.9rem;margin-top:12px}input,textarea{width:100%;padding:9px 10px;border:1px solid var(--line);border-radius:8px;background:var(--card);color:var(--text);font:inherit}
.amounts{display:flex;flex-wrap:wrap;gap:8px;margin-top:6px}.amounts label{margin:0;display:flex;align-items:center;gap:6px;border:1px solid var(--line);border-radius:999px;padding:6px 12px}
.amounts input{width:auto}button{margin-top:16px;width:100%;padding:12px;border:0;border-radius:10px;background:var(--teal);color:#fff;font-weight:700;font-size:1rem;cursor:pointer}
.muted{color:var(--muted);font-size:.9rem}.err{background:#FEE2E2;color:#991B1B;padding:10px;border-radius:8px}.hp{position:absolute;left:-9999px}</style></head>
<body><header><span class="g">Aureon</span><span class="t">Care</span></header><main>${body}</main></body></html>`;

function form(ctx, slug, error, values = {}) {
  const name = ctx.profile.display_name || ctx.profile.practice_name;
  const cur = ctx.cfg.currency || 'EUR';
  const money = (n) => new Intl.NumberFormat('en-GB', { style: 'currency', currency: cur }).format(n);
  return page(`Gift voucher — ${name}`, `<div class="card">
<h1 style="font-size:1.4rem;margin:0">Gift voucher for ${esc(name)}</h1>
<p class="muted">Buy a voucher for yourself or someone else. It can pay all or part of any bill at ${esc(name)}${ctx.cfg.expiry_months ? ` and is valid for ${ctx.cfg.expiry_months} months` : ''}. The code is emailed to you as soon as you have paid.</p>
${error ? `<p class="err" role="alert">${esc(error)}</p>` : ''}
${ctx.cfg.cardPaymentsReady ? `<form method="post" action="/p/${esc(slug)}/gift-vouchers">
<fieldset style="border:0;padding:0;margin:0"><legend style="font-size:.9rem">Amount</legend><div class="amounts">
${ctx.cfg.amounts.map((a, i) => `<label><input type="radio" name="amount" value="${a}" ${String(values.amount || (i === 0 ? a : '')) === String(a) ? 'checked' : ''}> ${esc(money(a))}</label>`).join('')}
${ctx.cfg.allow_custom ? `<label><input type="radio" name="amount" value="custom" ${values.amount === 'custom' ? 'checked' : ''}> Other</label>` : ''}
</div></fieldset>
${ctx.cfg.allow_custom ? `<label>Other amount (${esc(money(ctx.cfg.min))} to ${esc(money(ctx.cfg.max))})<input name="custom_amount" inputmode="decimal" value="${esc(values.custom_amount || '')}"></label>` : ''}
<label>Your name<input name="purchaser_name" required maxlength="160" value="${esc(values.purchaser_name || '')}"></label>
<label>Your email<input name="purchaser_email" type="email" required maxlength="255" value="${esc(values.purchaser_email || '')}"></label>
<label>For (name, optional)<input name="recipient_name" maxlength="160" value="${esc(values.recipient_name || '')}"></label>
<label>Their email — we send the voucher to them too (optional)<input name="recipient_email" type="email" maxlength="255" value="${esc(values.recipient_email || '')}"></label>
<label>Message (optional)<textarea name="message" maxlength="500" rows="3">${esc(values.message || '')}</textarea></label>
<input class="hp" name="website" tabindex="-1" autocomplete="off" aria-hidden="true">
<button type="submit">Continue to secure payment</button>
<p class="muted">You pay ${esc(name)} directly on Stripe’s secure page.${ctx.cfg.terms ? ` ${esc(ctx.cfg.terms)}` : ''}</p>
</form>` : '<p class="muted">Vouchers cannot be bought online at the moment. Please contact the practice.</p>'}
<p class="muted"><a href="/p/${esc(slug)}">Back to ${esc(name)}</a></p></div>`);
}

router.get('/:slug/gift-vouchers', async (req, res) => {
  try {
    const ctx = await load(req);
    if (!ctx) return res.status(404).type('html').send(page('Not found', '<div class="card"><p>This page is not available.</p></div>'));
    res.set('X-Robots-Tag', 'noindex').type('html').send(form(ctx, req.params.slug));
  } catch (e) { console.error('[public-vouchers] page:', e.message); res.status(500).type('html').send(page('Error', '<div class="card"><p>Something went wrong. Please try again.</p></div>')); }
});

router.post('/:slug/gift-vouchers', buyLimit, express.urlencoded({ extended: false, limit: '20kb' }), async (req, res) => {
  const b = req.body || {};
  try {
    const ctx = await load(req);
    if (!ctx) return res.status(404).type('html').send(page('Not found', '<div class="card"><p>This page is not available.</p></div>'));
    if (b.website) return res.status(400).type('html').send(form(ctx, req.params.slug, 'Please try again.'));
    const amount = b.amount === 'custom' ? Number(String(b.custom_amount || '').replace(',', '.')) : Number(b.amount);
    const base = `${P.appBase() || `${req.protocol}://${req.get('host')}`}/p/${encodeURIComponent(req.params.slug)}/gift-vouchers`;
    const out = await withTenant(ctx.pool, ctx.schema, (db) => V.sellOnline(ctx.pool, db, ctx.profile.practice_id, { ...b, amount },
      { successUrl: `${base}/thanks`, cancelUrl: base }));
    return res.redirect(303, out.url);
  } catch (e) {
    if (e.statusCode && e.statusCode < 500) {
      const ctx = await load(req).catch(() => null);
      if (ctx) return res.status(e.statusCode).type('html').send(form(ctx, req.params.slug, e.message, b));
    }
    console.error('[public-vouchers] purchase:', e.message);
    return res.status(502).type('html').send(page('Error', '<div class="card"><p>Payment could not be started. Please try again in a few minutes.</p></div>'));
  }
});

router.get('/:slug/gift-vouchers/thanks', async (req, res) => {
  const ctx = await load(req).catch(() => null);
  const name = ctx ? (ctx.profile.display_name || ctx.profile.practice_name) : 'the practice';
  res.type('html').send(page('Thank you', `<div class="card"><h1 style="font-size:1.4rem;margin:0">Thank you</h1>
<p>Your payment was received. The voucher code is on its way to your email${ctx ? '' : ''} — it usually arrives within a few minutes.</p>
<p class="muted">Questions? Contact ${esc(name)}.</p></div>`));
});

module.exports = router;
