// Imaging upload and viewer, the larger food database and USDA FoodData Central lookup, the patient
// food diary, and medication monitoring alerts (migrations 119, 120). Each is switched on by the
// practice's specialties, chosen when its specialty pack is applied in Practice Setup.
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');

const BACKEND = path.join(__dirname, '..', '..');
process.env.PORT = process.env.TEST_PORT || '4896';
process.env.NODE_ENV = 'development';
process.env.AC_JWT_S = process.env.AC_JWT_S || crypto.randomBytes(48).toString('base64');
process.env.AC_TK_S = process.env.AC_TK_S || process.env.AC_JWT_S;
process.env.AC_PW_BREACH_CHECK = 'false';
process.env.FRONTEND_URL = 'https://app.example.test';
process.env.AC_MSG_KEY = process.env.AC_MSG_KEY || crypto.randomBytes(32).toString('base64');
const BASE = `http://127.0.0.1:${process.env.PORT}`;

const pool = require(path.join(BACKEND, 'db.js'));
const bcrypt = require(path.join(BACKEND, '..', 'node_modules', 'bcryptjs'));
const { provisionTenant } = require(path.join(BACKEND, 'services/tenantProvisioning.js'));
const N = require(path.join(BACKEND, 'services/notificationService.js'));
const mails = [];
N.sendEmail = async (to, subject, html) => { mails.push({ to, subject, html }); return { sent: true }; };
// USDA FoodData Central is stubbed (no network in tests).
const FDC = require(path.join(BACKEND, 'services/fdcLookup.js'));
const fdcCalls = [];
FDC._setFetch(async (url) => {
  fdcCalls.push(url);
  const u = new URL(url);
  const nut = (num, value) => ({ nutrientNumber: String(num), value });
  const skyr = { fdcId: 2345678, description: 'SKYR, PLAIN', dataType: 'Branded', gtinUpc: '5000159484695', brandOwner: 'Nordic Dairy', foodCategory: 'Yogurt', servingSize: 150, servingSizeUnit: 'g', householdServingFullText: '1 pot',
    foodNutrients: [nut(208, 63), nut(203, 11), nut(205, 4), nut(269, 4), nut(291, 0), nut(204, 0.2), nut(606, 0.1), nut(307, 40)] };
  if (u.hostname === 'world.openfoodfacts.org') {
    if (u.pathname.endsWith('/4008400402222.json')) return { ok: true, status: 200, json: async () => ({ status: 1, product: { code: '4008400402222', product_name: 'Haferflocken Zart', brands: 'Kölln,Peter Kölln', serving_size: '40 g', serving_quantity: 40,
      allergens_tags: ['en:gluten'], categories_tags: ['en:breakfast-cereals'], nutriments: { 'energy-kcal_100g': 372, proteins_100g: 13.5, carbohydrates_100g: 58.7, sugars_100g: 0.7, fiber_100g: 10, fat_100g: 7, 'saturated-fat_100g': 1.3, salt_100g: 0.02 } } }) };
    return { ok: true, status: 200, json: async () => ({ status: 0 }) };
  }
  if (u.pathname.endsWith('/foods/search') && u.searchParams.get('query') === '4008400402222') return { ok: true, status: 200, json: async () => ({ foods: [] }) };
  if (u.pathname.endsWith('/foods/search') && u.searchParams.get('query') === '96385074') return { ok: true, status: 200, json: async () => ({ foods: [] }) };
  if (u.pathname.endsWith('/foods/search')) return { ok: true, status: 200, json: async () => ({ foods: [skyr] }) };
  if (u.pathname.endsWith('/food/2345678')) return { ok: true, status: 200, json: async () => skyr };
  return { ok: false, status: 404, json: async () => ({}) };
});
require(path.join(BACKEND, 'server.js'));

const results = [];
const check = (n, c) => results.push([n, !!c]);
const call = async (method, url, token, body) => {
  const r = await fetch(BASE + url, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const buf = Buffer.from(await r.arrayBuffer()); let b = null; try { b = JSON.parse(buf.toString()); } catch { b = buf.toString(); }
  return { status: r.status, body: b, raw: buf, headers: r.headers };
};
const report = (err) => {
  let failed = 0;
  for (const [n, c] of results) { console.log(`  ${c ? 'ok  ' : 'FAIL'} ${n}`); if (!c) failed += 1; }
  if (err) { console.error(`\nSTOPPED: ${err.message || err}`); console.error(err); }
  else console.log(`\n${results.length - failed}/${results.length} checks passed.`);
  process.exit(err || failed ? 1 : 0);
};
const daysAgo = (n) => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);

/** A real grayscale PNG (an "X-ray"), w × h, with a tEXt chunk that must be stripped. */
function png(w, h) {
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (b) => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const t = Buffer.from(type); const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const c = Buffer.alloc(4); c.writeUInt32BE(crc(Buffer.concat([t, data]))); return Buffer.concat([len, t, data, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 0; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const raw = Buffer.alloc((w + 1) * h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) raw[y * (w + 1) + 1 + x] = (x * 7 + y * 3) & 0xff;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('tEXt', Buffer.from('Comment\0Patient Jane Doe')), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

(async () => {
  for (let i = 0; i < 40; i++) { try { await fetch(BASE + '/health'); break; } catch { await new Promise((r) => setTimeout(r, 250)); } }
  const RUN = crypto.randomBytes(3).toString('hex');
  const PW = 'A-Strong-Passphrase!23';
  const mk = async (label, codes) => {
    const t = await provisionTenant(pool, { name: `${label} ${RUN}` });
    const u = {};
    for (const role of ['admin', 'doctor', 'receptionist']) {
      const email = `idm_${role}_${label.toLowerCase()}_${RUN}@example.com`;
      const { rows: [r] } = await pool.query(`INSERT INTO public.users (id,email,first_name,last_name,role,status,password_hash,practice_id,created_at)
        VALUES (gen_random_uuid(),$1,'Sam',$2,$3,'active',$4,$5,NOW()) RETURNING id`, [email, label, role, await bcrypt.hash(PW, 10), t.practiceId]);
      if (role === 'doctor') await pool.query('INSERT INTO public.providers (id, first_name, last_name, email, created_at, updated_at) VALUES ($1,$2,$3,$4,now(),now())', [r.id, 'Sam', label, email]);
      u[role] = { id: r.id, email, token: (await call('POST', '/api/auth/login', null, { email, password: PW })).body.token };
    }
    if (codes) {
      const ap = await call('POST', '/api/practice-setup/apply', u.admin.token, { specialtyCodes: codes, mode: 'seed', acknowledgeUnreviewed: true });
      if (ap.status !== 200) throw new Error(`apply ${codes}: ${ap.status} ${JSON.stringify(ap.body).slice(0, 200)}`);
    }
    const patient = crypto.randomUUID();
    await pool.query(`INSERT INTO ${t.tenant.schema_name}.patients (id, first_name, last_name, mrn, date_of_birth, email) VALUES ($1,'Ola',$2,$3,'1980-01-01',$4)`,
      [patient, label, `MRN-${label}-${RUN}`, `ola.${label.toLowerCase()}.${RUN}@example.com`]);
    return { ...t, schema: t.tenant.schema_name, ...u, patient };
  };
  const portal = async (P) => {
    const raw = crypto.randomBytes(32).toString('hex'); const hash = crypto.createHash('sha256').update(raw).digest('hex');
    await pool.query(`INSERT INTO ${P.schema}.patient_portal_sessions (patient_id, session_token, expires_at) VALUES ($1, $2, now() + interval '1 hour')`, [P.patient, hash]);
    await pool.query("SELECT control.register_portal_session($1, $2, now() + interval '1 hour')", [hash, P.tenant.id]);
    return raw;
  };

  // ── 0. Specialty gating: what a practice gets follows the specialty packs it applied ───────
  const Dn = await mk('Dental', ['dentistry']);
  const Ps = await mk('Psych', ['psychiatry']);
  const Nu = await mk('Nutri', ['nutrition']);
  const Bare = await mk('Bare', null);
  const st = (P) => call('GET', '/api/practice-setup/state', P.admin.token).then((r) => r.body.specialtyCodes || []);
  check('applying a pack records the practice\'s specialties', (await st(Dn)).includes('dentistry') && (await st(Ps)).includes('psychiatry'));
  const gate = async (P, url) => (await call('GET', url, P.doctor.token)).status;
  check('a dental practice has imaging, the dental chart and gum chart', await gate(Dn, `/api/imaging/patients/${Dn.patient}`) === 200
    && await gate(Dn, `/api/dental-chart/patients/${Dn.patient}`) === 200 && await gate(Dn, `/api/dental-chart/patients/${Dn.patient}/perio`) === 200);
  check('...but not meal plans, the food diary or medication monitoring', await gate(Dn, `/api/meal-plans/patients/${Dn.patient}`) === 403
    && await gate(Dn, `/api/food-diary/patients/${Dn.patient}`) === 403 && await gate(Dn, `/api/med-monitoring/patients/${Dn.patient}`) === 403);
  check('a psychiatry practice has monitoring and outcome measures, not imaging or the dental chart', await gate(Ps, `/api/med-monitoring/patients/${Ps.patient}`) === 200
    && await gate(Ps, `/api/outcome-measures/patients/${Ps.patient}`) === 200 && await gate(Ps, `/api/imaging/patients/${Ps.patient}`) === 403 && await gate(Ps, `/api/dental-chart/patients/${Ps.patient}`) === 403);
  check('a nutrition practice has meal plans and the food diary, not the body chart', await gate(Nu, `/api/meal-plans/patients/${Nu.patient}`) === 200
    && await gate(Nu, `/api/food-diary/patients/${Nu.patient}`) === 200 && await gate(Nu, `/api/body-chart/patients/${Nu.patient}`) === 403);
  const bareRes = await call('GET', `/api/imaging/patients/${Bare.patient}`, Bare.doctor.token);
  check('a practice with no specialty chosen gets none of them, and is told why', bareRes.status === 403 && bareRes.body.code === 'feature_not_enabled'
    && await gate(Bare, `/api/body-chart/patients/${Bare.patient}`) === 403 && await gate(Bare, `/api/med-monitoring/patients/${Bare.patient}`) === 403);
  const later = await call('POST', '/api/practice-setup/apply', Bare.admin.token, { specialtyCodes: ['chiropractic'], mode: 'seed', acknowledgeUnreviewed: true });
  check('...until it applies a pack (chiropractic → body chart and imaging switch on)', later.status === 200
    && await gate(Bare, `/api/body-chart/patients/${Bare.patient}`) === 200 && await gate(Bare, `/api/imaging/patients/${Bare.patient}`) === 200);

  // ── 1. Imaging ──────────────────────────────────────────────────────────────────────────────
  const img = png(64, 48).toString('base64');
  const up = await call('POST', `/api/imaging/patients/${Dn.patient}`, Dn.doctor.token, { contentBase64: img, taken_on: daysAgo(200), modality: 'intraoral_xray', title: 'Bitewing right', tooth: '46, 47', source_format: 'dicom', pixel_spacing_mm: 0.035, dicom_meta: { Modality: 'IO', StudyDate: '20260515', PatientName: 'Should^Not^Be^Kept', WindowCenter: '2048' } });
  check(`an X-ray is uploaded for teeth 46 and 47 (got ${up.status})`, up.status === 201 && up.body.tooth === '46,47' && up.body.modality_label.startsWith('Intra-oral') && up.body.width === 64 && up.body.pixel_spacing_mm === 0.035);
  check('only the non-identifying DICOM fields are kept (no patient name)', up.body.dicom_meta && up.body.dicom_meta.Modality === 'IO' && !('PatientName' in up.body.dicom_meta));
  const up2 = await call('POST', `/api/imaging/patients/${Dn.patient}`, Dn.doctor.token, { contentBase64: img, modality: 'intraoral_xray', title: 'Bitewing right, today', tooth: '46' });
  const stored = (await pool.query(`SELECT content_ciphertext FROM ${Dn.schema}.clinical_images WHERE id = $1`, [up.body.id])).rows[0];
  check('the image is stored encrypted', stored && !Buffer.from(stored.content_ciphertext, 'base64').includes(Buffer.from('IHDR')));
  const byTooth = await call('GET', `/api/imaging/patients/${Dn.patient}?tooth=47`, Dn.doctor.token);
  check('images are listed per tooth (47 → the older one only)', byTooth.status === 200 && byTooth.body.length === 1 && byTooth.body[0].id === up.body.id);
  const all = await call('GET', `/api/imaging/patients/${Dn.patient}`, Dn.doctor.token);
  check('the list is newest first, without image data', all.body.length === 2 && all.body[0].id === up2.body.id && !('content_ciphertext' in all.body[0]));
  const got = await call('GET', `/api/imaging/${up.body.id}/image`, Dn.doctor.token);
  check('opening an image returns the PNG with its text chunk (patient name) removed', got.status === 200 && got.headers.get('content-type') === 'image/png'
    && got.raw.slice(1, 4).toString() === 'PNG' && !got.raw.includes(Buffer.from('Jane Doe')) && got.headers.get('cache-control').includes('no-store'));
  await new Promise((r) => setTimeout(r, 300));
  const audit = await pool.query(`SELECT count(*)::int AS n FROM ${Dn.schema}.audit_logs WHERE resource_type = 'clinical_image' AND resource_id::text = $1`, [up.body.id]);
  check('opening an image is written to the access log', audit.rows[0].n >= 1);
  const rep = await call('PUT', `/api/imaging/${up.body.id}`, Dn.doctor.token, { report: 'Distal caries 46, into dentine.' });
  check('a report is written against the image, with who and when', rep.status === 200 && rep.body.report.startsWith('Distal') && rep.body.reported_at && rep.body.reported_by_name.includes('Sam'));
  check('a bad tooth number is refused', (await call('PUT', `/api/imaging/${up.body.id}`, Dn.doctor.token, { tooth: '99' })).status === 400);
  check('a file that is not an image is refused', (await call('POST', `/api/imaging/patients/${Dn.patient}`, Dn.doctor.token, { contentBase64: Buffer.from('%PDF-1.4 hello').toString('base64') })).status === 400);
  check('reception cannot see images', (await call('GET', `/api/imaging/patients/${Dn.patient}`, Dn.receptionist.token)).status === 403);
  check('an image is removed', (await call('DELETE', `/api/imaging/${up2.body.id}`, Dn.doctor.token)).status === 200
    && (await call('GET', `/api/imaging/patients/${Dn.patient}`, Dn.doctor.token)).body.length === 1);
  const { withTenant } = require(path.join(BACKEND, 'db/tenantClient.js'));
  const usage = await withTenant(pool, Dn.schema, (db) => require(path.join(BACKEND, 'services/planAddons.js')).storageUsed(pool, db, Dn.practiceId));
  check('images count towards the practice\'s storage', usage >= png(64, 48).length - 200);

  // ── 2. Food database and USDA FoodData Central ─────────────────────────────────────────────
  const { rows: [{ n: foods }] } = await pool.query('SELECT count(*)::int AS n FROM public.food_items WHERE is_active');
  check(`the shared food catalogue is the larger one (${foods} foods)`, foods >= 700);
  const multi = await call('GET', '/api/meal-plans/foods?q=rice%20brown', Nu.doctor.token);
  check('a search with two words finds foods containing both, in any order', multi.status === 200 && multi.body.length >= 1 && multi.body.every((f) => /rice/i.test(f.name) && /brown/i.test(f.name)));
  const fs = await call('GET', '/api/meal-plans/foods/fdc?q=skyr', Nu.doctor.token);
  check('FoodData Central is searched (per 100 g)', fs.status === 200 && fs.body[0].fdcId === 2345678 && fs.body[0].name === 'Skyr, Plain' && fs.body[0].protein_g === 11 && fdcCalls[0].includes('api_key='));
  const imp = await call('POST', '/api/meal-plans/foods/fdc/2345678', Nu.doctor.token);
  check('a FoodData Central food is copied into the practice\'s foods, with its serving', imp.status === 201 && imp.body.brand === 'Nordic Dairy' && Number(imp.body.default_serving_g) === 150 && imp.body.serving_label === '1 pot');
  const imp2 = await call('POST', '/api/meal-plans/foods/fdc/2345678', Nu.doctor.token);
  check('...once (a second copy returns the same food)', imp2.status === 200 && imp2.body.id === imp.body.id);
  const found = await call('GET', '/api/meal-plans/foods?q=skyr', Nu.doctor.token);
  check('...and ordinary searches find it afterwards', found.body.some((f) => f.id === imp.body.id && f.source === 'practice'));

  // ── 3. Food diary ──────────────────────────────────────────────────────────────────────────
  const plan = await call('POST', `/api/meal-plans/patients/${Nu.patient}`, Nu.doctor.token, { title: 'Week 1', days: 7, target_kcal: 1800, target_protein_g: 90, status: 'active', shared_with_patient: true });
  check('a meal plan with targets is active and shared', plan.status === 201);
  const tok = await portal(Nu);
  const oats = (await call('GET', `/api/patient-portal/${Nu.patient}/food-diary/foods?q=oats%20rolled`, tok)).body[0];
  check('the patient searches foods from the portal', oats && oats.source === 'catalogue' && /oats/i.test(oats.name));
  const e1 = await call('POST', `/api/patient-portal/${Nu.patient}/food-diary`, tok, { entry_date: daysAgo(1), meal: 'breakfast', food_source: 'catalogue', food_id: oats.id, quantity_g: 50, hunger_before: 6 });
  check('the patient logs breakfast from the catalogue (nutrients worked out)', e1.status === 201 && Number(e1.body.kcal) === Math.round(379 * 0.5 * 10) / 10 && e1.body.logged_by === 'patient');
  const photoB64 = png(32, 32).toString('base64');
  const e2 = await call('POST', `/api/patient-portal/${Nu.patient}/food-diary`, tok, { entry_date: daysAgo(1), meal: 'dinner', name: 'Chicken curry at a friend\'s', notes: 'Large plate', photoBase64: photoB64 });
  check('...and a typed-in dinner with a photo', e2.status === 201 && e2.body.has_photo === true && e2.body.kcal == null);
  const e3 = await call('POST', `/api/patient-portal/${Nu.patient}/food-diary`, tok, { entry_date: daysAgo(0), meal: 'lunch', food_source: 'practice', food_id: imp.body.id, servings: 1 });
  check('...and a practice food by servings (1 pot = 150 g)', e3.status === 201 && Number(e3.body.quantity_g) === 150);
  check('a future date is refused', (await call('POST', `/api/patient-portal/${Nu.patient}/food-diary`, tok, { entry_date: daysAgo(-3), meal: 'lunch', name: 'Toast' })).status === 400);
  // Barcode scanning (migration 138): EAN/UPC → the FDC branded product, copied into the practice's foods once.
  const scan = await call('GET', `/api/patient-portal/${Nu.patient}/food-diary/barcode/5000159484695`, tok);
  check(`a scanned barcode finds the packaged food (got ${scan.status})`, scan.status === 200 && scan.body.source === 'practice' && /Skyr/i.test(scan.body.name) && scan.body.serving_label === '1 pot');
  const before = fdcCalls.length;
  const again = await call('GET', `/api/patient-portal/${Nu.patient}/food-diary/barcode/05000159484695`, tok);
  check('...the same barcode again (any length) is answered from the practice\'s foods, without asking FDC', again.status === 200 && again.body.id === scan.body.id && fdcCalls.length === before);
  check('a barcode with a wrong check digit is refused', (await call('GET', `/api/patient-portal/${Nu.patient}/food-diary/barcode/5000159484696`, tok)).status === 400);
  const offScan = await call('GET', `/api/patient-portal/${Nu.patient}/food-diary/barcode/4008400402222`, tok);
  check(`not in FDC: found in Open Food Facts (got ${offScan.status})`, offScan.status === 200 && /Haferflocken/.test(offScan.body.name) && Number(offScan.body.default_serving_g) === 40);
  const { rows: [offRow] } = await pool.query(`SELECT source, brand, allergens, sodium_mg, gtin, notes FROM ${Nu.schema}.practice_foods WHERE gtin = '04008400402222'`);
  check('...stored with source, brand, gluten, sodium from salt, and the ODbL attribution', offRow && offRow.source === 'open_food_facts' && offRow.brand === 'Kölln' && offRow.allergens.includes('gluten') && Number(offRow.sodium_mg) === 8 && /ODbL/.test(offRow.notes));
  check('...and the user agent names the app', fdcCalls.some((x) => /openfoodfacts/.test(x)));
  check('a product neither database knows says so (404)', (await call('GET', `/api/patient-portal/${Nu.patient}/food-diary/barcode/96385074`, tok)).status === 404);
  const e4 = await call('POST', `/api/patient-portal/${Nu.patient}/food-diary`, tok, { entry_date: daysAgo(0), meal: 'afternoon_snack', food_source: scan.body.source, food_id: scan.body.id, servings: 1 });
  check(`...and the scanned food is logged like any other (got ${e4.status} ${JSON.stringify(e4.body).slice(0, 160)})`, e4.status === 201 && Number(e4.body.quantity_g) === 150);
  await call('DELETE', `/api/patient-portal/${Nu.patient}/food-diary/${e4.body.id}`, tok);
  const mine = await call('GET', `/api/patient-portal/${Nu.patient}/food-diary`, tok);
  check('the patient sees their week with day totals against the plan', mine.status === 200 && mine.body.entries.length === 3 && mine.body.days.length === 2 && mine.body.targets && mine.body.targets.kcal === 1800);
  const chart = await call('GET', `/api/food-diary/patients/${Nu.patient}?from=${daysAgo(6)}&to=${daysAgo(0)}`, Nu.doctor.token);
  check('the dietitian sees the same diary in the chart, with the average per logged day', chart.status === 200 && chart.body.entries.length === 3 && chart.body.daysLogged === 2 && chart.body.average.kcal > 0);
  const ph = await call('GET', `/api/food-diary/patients/${Nu.patient}/entries/${e2.body.id}/photo`, Nu.doctor.token);
  check('...and opens the meal photo (decrypted, metadata stripped)', ph.status === 200 && ph.headers.get('content-type') === 'image/png' && !ph.raw.includes(Buffer.from('Jane Doe')));
  const staffEntry = await call('POST', `/api/food-diary/patients/${Nu.patient}`, Nu.doctor.token, { entry_date: daysAgo(0), meal: 'afternoon_snack', name: 'Apple (told in clinic)' });
  check('staff can add an entry told in clinic', staffEntry.status === 201 && staffEntry.body.logged_by === 'staff');
  check('the patient cannot remove an entry staff recorded', (await call('DELETE', `/api/patient-portal/${Nu.patient}/food-diary/${staffEntry.body.id}`, tok)).status === 404);
  check('...but can remove their own', (await call('DELETE', `/api/patient-portal/${Nu.patient}/food-diary/${e3.body.id}`, tok)).status === 200);
  const rv = await call('POST', `/api/food-diary/patients/${Nu.patient}/reviews`, Nu.doctor.token, { period_start: daysAgo(6), period_end: daysAgo(0), comment: 'Good breakfasts. Try adding vegetables at dinner.' });
  const hidden = await call('POST', `/api/food-diary/patients/${Nu.patient}/reviews`, Nu.doctor.token, { period_start: daysAgo(6), period_end: daysAgo(0), comment: 'Possible restriction pattern — discuss at review.', share_with_patient: false });
  const mine2 = (await call('GET', `/api/patient-portal/${Nu.patient}/food-diary`, tok)).body;
  check('the dietitian\'s comment reaches the patient; a private note does not', rv.status === 201 && hidden.status === 201 && mine2.reviews.length === 1 && mine2.reviews[0].comment.startsWith('Good'));
  const tokPs = await portal(Ps);
  check('a patient of a practice without the diary is told it is not used there', (await call('GET', `/api/patient-portal/${Ps.patient}/food-diary`, tokPs)).status === 403);
  check('another patient\'s diary cannot be read from the portal', (await call('GET', `/api/patient-portal/${Ps.patient}/food-diary`, tok)).status === 403);

  // ── 4. Medication monitoring (psychiatry) ──────────────────────────────────────────────────
  const prot = await call('GET', '/api/med-monitoring/protocols', Ps.doctor.token);
  check('protocols for clozapine, lithium, valproate, carbamazepine and antipsychotics', prot.status === 200 && ['clozapine', 'lithium', 'valproate', 'carbamazepine', 'antipsychotic'].every((c) => prot.body.some((p) => p.code === c)));
  const rx = await call('POST', '/api/prescriptions', Ps.doctor.token, { patientId: Ps.patient, providerId: Ps.doctor.id, medicationName: 'Lithium carbonate 400 mg modified-release', dosage: '400 mg', frequency: 'At night', duration: '28 days', quantity: 28 });
  check(`prescribing lithium starts lithium monitoring (got ${rx.status})`, rx.status === 201 && rx.body.monitoringStarted && rx.body.monitoringStarted.some((m) => m.protocol === 'lithium'));
  const rxAgain = await call('POST', '/api/prescriptions', Ps.doctor.token, { patientId: Ps.patient, providerId: Ps.doctor.id, medicationName: 'Priadel 400 mg', dosage: '400 mg', frequency: 'At night', duration: '28 days', quantity: 28 });
  check('...and a repeat does not start a second plan', rxAgain.status === 201 && rxAgain.body.monitoringStarted.length === 0);
  let plans = (await call('GET', `/api/med-monitoring/patients/${Ps.patient}`, Ps.doctor.token)).body;
  const li = plans.find((p) => p.protocol === 'lithium');
  check('a new plan asks for the baseline checks now', li && li.tests.find((t) => t.code === 'lithium').due === new Date().toISOString().slice(0, 10) && li.alerts.some((a) => a.level === 'info'));
  await pool.query(`UPDATE ${Ps.schema}.med_monitoring_plans SET started_on = $2 WHERE id = $1`, [li.id, daysAgo(120)]);
  const lvl = await call('POST', `/api/med-monitoring/plans/${li.id}/results`, Ps.doctor.token, { test_code: 'lithium', value: 1.6, taken_on: daysAgo(2) });
  check('a lithium level of 1.6 mmol/L is flagged red', lvl.status === 201 && lvl.body.flag === 'red' && /1.5/.test(lvl.body.flag_reason));
  plans = (await call('GET', `/api/med-monitoring/patients/${Ps.patient}`, Ps.doctor.token)).body;
  const li2 = plans.find((p) => p.protocol === 'lithium');
  check('...it heads the patient\'s alerts', li2.alerts[0].level === 'red' && /Serum lithium/.test(li2.alerts[0].message));
  check('...and the overdue baseline kidney check (started 120 days ago) is an alert too', li2.alerts.some((a) => a.test === 'egfr' && /overdue/.test(a.message)));
  check('the next lithium level is due 13 weeks later (weeks 4–52: every 3 months)', li2.tests.find((t) => t.code === 'lithium').due === new Date(Date.now() - 2 * 864e5 + 91 * 864e5).toISOString().slice(0, 10));
  const ack = await call('POST', `/api/med-monitoring/results/${lvl.body.id}/acknowledge`, Ps.doctor.token);
  const li3 = (await call('GET', `/api/med-monitoring/patients/${Ps.patient}`, Ps.doctor.token)).body.find((p) => p.protocol === 'lithium');
  check('acknowledging the red result clears that alert (the overdue checks remain)', ack.status === 200 && !li3.alerts.some((a) => a.test === 'lithium') && li3.alerts.some((a) => a.test === 'egfr'));
  const ok = await call('POST', `/api/med-monitoring/plans/${li.id}/results`, Ps.doctor.token, { test_code: 'tsh', value: 2.1, taken_on: daysAgo(1) });
  check('a normal TSH is normal', ok.status === 201 && ok.body.flag === 'normal');
  check('a check the protocol does not have is refused', (await call('POST', `/api/med-monitoring/plans/${li.id}/results`, Ps.doctor.token, { test_code: 'anc', value: 1 })).status === 400);
  // Clozapine: weekly blood counts; a red neutrophil count; weight from vitals.
  const cz = await call('POST', `/api/med-monitoring/patients/${Ps.patient}/plans`, Ps.doctor.token, { protocol: 'clozapine', medication_name: 'Clozapine 25 mg', started_on: daysAgo(21) });
  check('clozapine monitoring is started by hand', cz.status === 201 && cz.body.protocolLabel === 'Clozapine');
  await call('POST', `/api/med-monitoring/plans/${cz.body.id}/results`, Ps.doctor.token, { test_code: 'anc', value: 2.4, taken_on: daysAgo(21) });
  const czP = (await call('GET', `/api/med-monitoring/patients/${Ps.patient}`, Ps.doctor.token)).body.find((p) => p.protocol === 'clozapine');
  const anc = czP.tests.find((t) => t.code === 'anc');
  check('the weekly blood count is overdue a week after the last one, and that is red for clozapine', anc.due === daysAgo(14) && anc.state === 'overdue' && czP.alerts.some((a) => a.test === 'anc' && a.level === 'red' && /overdue/.test(a.message)));
  await pool.query(`INSERT INTO ${Ps.schema}.vitals (patient_id, measured_at, weight_kg) VALUES ($1, now() - interval '20 days', 80), ($1, now() - interval '1 day', 86.4)`, [Ps.patient]);
  const czP2 = (await call('GET', `/api/med-monitoring/patients/${Ps.patient}`, Ps.doctor.token)).body.find((p) => p.protocol === 'clozapine');
  const wt = czP2.tests.find((t) => t.code === 'weight');
  check('weight recorded as vitals counts, and an 8% gain since starting is flagged amber', wt.latest && wt.latest.source === 'vitals' && wt.latest.value === 86.4 && wt.flag === 'amber' && /8%/.test(wt.reason));
  const own = await call('PUT', `/api/med-monitoring/plans/${cz.body.id}`, Ps.doctor.token, { thresholds: { anc: { amberLow: 1.8, redLow: 1.3 } } });
  check('a prescriber can set their own bands on a plan (e.g. benign ethnic neutropenia)', own.status === 200 && own.body.thresholds.anc.redLow === 1.3);
  const lowAnc = await call('POST', `/api/med-monitoring/plans/${cz.body.id}/results`, Ps.doctor.token, { test_code: 'anc', value: 1.4, taken_on: daysAgo(0) });
  check('...and results are flagged against them (1.4 is amber with a red line at 1.3)', lowAnc.body.flag === 'amber');
  const practiceAlerts = await call('GET', '/api/med-monitoring/alerts', Ps.doctor.token);
  check('the practice-wide list shows each plan with alerts, worst first', practiceAlerts.status === 200 && practiceAlerts.body.length === 2
    && practiceAlerts.body.every((x) => x.patient.includes('Psych')) && practiceAlerts.body[0].worst === 'red');
  const M0 = require(path.join(BACKEND, 'services/medMonitoring.js'));
  const { withTenant: wt0 } = require(path.join(BACKEND, 'db/tenantClient.js'));
  const pend = await wt0(pool, Ps.schema, (db) => M0.pendingNotices(db));
  check('alerts not yet reported are queued for the prescriber', pend.length === 2);
  const M = require(path.join(BACKEND, 'services/medMonitoring.js'));
  mails.length = 0;
  await M.runReminders(pool);
  const toDoc = mails.filter((m) => m.to === Ps.doctor.email);
  check('the daily job emails the prescriber once, with no patient names or results', toDoc.length === 1 && /needs attention/.test(toDoc[0].subject) && !toDoc[0].html.includes('Psych') && !toDoc[0].html.includes('mmol') && !/lithium|clozapine/i.test(toDoc[0].html));
  mails.length = 0;
  await M.runReminders(pool);
  check('...and does not repeat the same alerts the next day', mails.filter((m) => m.to === Ps.doctor.email).length === 0);
  check('reception cannot open monitoring', (await call('GET', `/api/med-monitoring/patients/${Ps.patient}`, Ps.receptionist.token)).status === 403);
  const stop = await call('PUT', `/api/med-monitoring/plans/${cz.body.id}`, Ps.doctor.token, { status: 'stopped' });
  check('a plan is stopped when the medicine is', stop.status === 200 && stop.body.status === 'stopped'
    && !(await call('GET', `/api/med-monitoring/patients/${Ps.patient}`, Ps.doctor.token)).body.some((p) => p.protocol === 'clozapine'));
  const rxNp = await call('POST', '/api/prescriptions', Nu.doctor.token, { patientId: Nu.patient, providerId: Nu.doctor.id, medicationName: 'Olanzapine 5 mg', dosage: '5 mg', frequency: 'At night', duration: '28 days', quantity: 28 });
  check('outside psychiatry, prescribing does not start monitoring', rxNp.status === 201 && rxNp.body.monitoringStarted.length === 0);
})().then(() => report(), report);
