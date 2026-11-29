// Public practice profile (/p/<slug>) and its "ask to join" pages in the visitor's language:
// ?lang= (remembered in a cookie), then the aureoncare_lang cookie, then Accept-Language, then
// English. Runs without a database: the profile service, short links and email are stubbed.
//
//   node backend/test/directory/profile-i18n.test.js
const path = require('path'); const assert = require('assert');
const B = path.join(__dirname, '..', '..');
const stub = (rel, exp) => { const p = require.resolve(path.join(B, rel)); require.cache[p] = { id: p, filename: p, loaded: true, exports: exp }; };
stub('middleware/rateLimitStore.js', { storeFor: () => undefined });
const profile = { practice_id: 1, visibility: 'searchable', slug: 'alpha', display_name: 'Alpha <Clinic>', about: 'Hi', phone: '+1 555', email: 'a@b.c', website: 'https://a.example', specialty_codes: [], locations: [{ city: 'X' }] };
stub('services/practiceProfile.js', {
  resolvePublic: async (pool, slug) => (slug === 'alpha' ? profile : null),
  practiceProviders: async () => [{ id: 7 }], publicProvider: () => ({ id: 7, name: 'Dr. A', specialty_codes: [], languages: ['English'], specialization: '' }),
  specialtyNames: async () => new Map(), bookingSlugs: async () => new Map([['7', 'dr-a']]), appBase: () => 'https://app.example',
});
const sent = [];
stub('services/shortLinks.js', { shorten: async (u) => u });
stub('services/notificationService.js', {
  sendEmail: async (to, subject, html) => { sent.push({ to, subject, html }); },
  buildEmailHtml: (...a) => JSON.stringify(a), emailButton: (l, t) => `[${t}](${l})`, escapeHtml: (x) => String(x).replace(/</g, '&lt;'),
});
let verifyRow = null;
const express = require(path.join(B, '..', 'node_modules', 'express'));
const app = express();
app.locals.pool = { query: async (sql) => {
  if (/control\.tenants/.test(sql)) return { rows: [{ schema_name: 's' }] };
  if (/UPDATE public.join_requests SET status = 'pending'/.test(sql)) return { rows: verifyRow ? [verifyRow] : [] };
  if (/m.role = 'admin'/.test(sql)) return { rows: [{ email: 'admin@x.test' }] };
  return { rows: [] };
} };
app.use('/p', require(path.join(B, 'routes/publicProfile.js')));
const srv = app.listen(0, async () => {
  const base = `http://127.0.0.1:${srv.address().port}`;
  const go = (u, h = {}, body) => fetch(base + u, body ? { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', origin: base, ...h }, body, redirect: 'manual' } : { headers: h })
    .then(async (r) => ({ s: r.status, h: r.headers, b: await r.text() }));
  try {
    let r = await go('/p/alpha');
    assert.equal(r.s, 200); assert.match(r.b, /<html lang="en" dir="ltr">/); assert.match(r.b, />Book with Dr\. A</);
    assert.match(r.b, /This page is published by Alpha &lt;Clinic&gt; on AureonCare/); assert.match(r.b, /Work here\? Ask to join this practice/);
    assert.match(r.b, /Find a practice/); assert.equal(r.h.get('vary'), 'Accept-Language, Cookie'); assert.match(r.b, /href="\?lang=de"/);
    r = await go('/p/alpha', { 'Accept-Language': 'de-DE,de;q=0.9' });
    assert.match(r.b, /<html lang="de"/); assert.match(r.b, />Termin bei Dr\. A buchen</); assert.match(r.b, /Praxis finden/);
    r = await go('/p/alpha?lang=ar', { 'Accept-Language': 'fr' });
    assert.match(r.b, /<html lang="ar" dir="rtl">/); assert.match(r.b, /احجز مع Dr\. A/); assert.match(r.h.get('set-cookie'), /aureoncare_lang=ar/);
    r = await go('/p/alpha', { Cookie: 'aureoncare_lang=es', 'Accept-Language': 'fr' });
    assert.match(r.b, /<html lang="es"/); assert.match(r.b, /Reservar con Dr\. A/);
    r = await go('/p/missing', { 'Accept-Language': 'fr' });
    assert.equal(r.s, 404); assert.match(r.b, /Cette page n’est pas disponible/);
    // join flow
    r = await go('/p/alpha/join', { 'Accept-Language': 'es' });
    assert.equal(r.s, 200); assert.match(r.b, /<html lang="es"/); assert.match(r.b, /Solicitar unirse a Alpha &lt;Clinic&gt;/);
    assert.match(r.b, /<option value="doctor">Médico<\/option>/); assert.match(r.b, />Enviar solicitud</); assert.match(r.b, /href="\?lang=en"/);
    r = await go('/p/alpha/join', {}); assert.match(r.b, /Ask to join Alpha/); assert.match(r.b, /Staff \(front desk, admin team\)/);
    r = await go('/p/alpha/join', { Cookie: 'aureoncare_lang=fr' }, 'firstName=&lastName=&email=x');
    assert.equal(r.s, 400); assert.match(r.b, /Veuillez indiquer votre prénom/); assert.doesNotMatch(r.b, /\?lang=/);
    r = await go('/p/alpha/join', { Cookie: 'aureoncare_lang=de' }, 'firstName=Ana&lastName=B&email=ana%40x.test&role=nurse');
    assert.equal(r.s, 200, r.b); assert.match(r.b, /Prüfen Sie Ihre E-Mails/);
    assert.equal(sent.length, 1); assert.equal(sent[0].subject, 'Bestätigen Sie Ihre Beitrittsanfrage für Alpha <Clinic>');
    assert.match(sent[0].html, /Pflegekraft/); assert.match(sent[0].html, /lang=de/); assert.match(sent[0].html, /Alpha &lt;Clinic/);
    r = await go('/p/alpha/join/verify?t=nope&lang=fr'); assert.equal(r.s, 410); assert.match(r.b, /Ce lien a expiré/);
    verifyRow = { email: 'ana@x.test', first_name: 'Ana', last_name: 'B', requested_role: 'nurse' };
    r = await go('/p/alpha/join/verify?t=ok', { 'Accept-Language': 'ar' }); assert.equal(r.s, 200); assert.match(r.b, /تم إرسال الطلب/);
    assert.equal(sent[1].subject, 'Request to join Alpha <Clinic>'); assert.match(sent[1].html, /Nurse/);
    console.log('profile, 404 and join flow render correctly in every language tested; admin email stays English');
  } catch (e) { console.error('FAIL', e.message); process.exitCode = 1; } finally { srv.close(); }
});
