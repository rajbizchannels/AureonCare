#!/usr/bin/env node
/**
 * First-run setup of an installed (self-hosted) AureonCare server. The desktop server app runs
 * this once, after the migrations, with the answers from its setup screens on stdin as JSON:
 *
 *   { practiceName, country, timezone, admin: { email, firstName, lastName, password },
 *     licence: "<licence text>" (optional), sampleData: false }
 *
 * It creates the one practice (on the On-Premises plan) and its first administrator, and adds
 * the licence. It prints one JSON line: { ok: true, practiceId, tenantId, licence } or
 * { ok: false, error }. Running it again once a practice exists changes nothing.
 */
const path = require('path');

function readStdin() {
  return new Promise((resolve, reject) => {
    let data = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (c) => { data += c; });
    process.stdin.on('end', () => resolve(data));
    process.stdin.on('error', reject);
  });
}

(async () => {
  const pool = require(path.join(__dirname, '..', 'db.js'));
  const out = (o) => { process.stdout.write(JSON.stringify(o) + '\n'); };
  try {
    const input = JSON.parse((await readStdin()) || '{}');
    const name = String(input.practiceName || '').trim();
    const a = input.admin || {};
    const email = String(a.email || '').trim().toLowerCase();
    if (name.length < 2) throw new Error('Enter the practice name.');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('Enter a valid email address for the administrator.');
    const v = require('../utils/passwordPolicy').validatePassword(String(a.password || ''));
    if (!v.valid) throw new Error(v.message);

    // A new database has an empty built-in "Default Clinic" (no users). Only a practice with
    // people in it counts as set up.
    const { rows: existing } = await pool.query(
      `SELECT t.id, t.practice_id, t.name FROM control.tenants t
        WHERE EXISTS (SELECT 1 FROM public.users u WHERE u.practice_id = t.practice_id)
        ORDER BY t.created_at LIMIT 1`);
    if (existing[0]) {
      out({ ok: true, already: true, practiceId: existing[0].practice_id, tenantId: existing[0].id });
      return;
    }

    const bcrypt = require('bcryptjs');
    const { BCRYPT_COST } = require('../utils/passwordPolicy');
    const { provisionTenant } = require('../services/tenantProvisioning');
    const { tenant, practiceId, adminUserId } = await provisionTenant(pool, {
      name, planTier: 'onprem', country: input.country || null, timezone: input.timezone || null,
      subscription: { status: 'active' },
      admin: { email, passwordHash: await bcrypt.hash(String(a.password), BCRYPT_COST || 12), firstName: a.firstName || null, lastName: a.lastName || null },
    });

    // The empty built-in practice is not this practice: keep it out of the way.
    await pool.query(
      `UPDATE control.tenants t SET status = 'suspended'
        WHERE t.id <> $1 AND NOT EXISTS (SELECT 1 FROM public.users u WHERE u.practice_id = t.practice_id)`, [tenant.id]).catch(() => {});

    let licence = null;
    if (input.licence && String(input.licence).trim()) {
      const lic = require('../services/selfHostedLicence');
      const s = await lic.install(pool, String(input.licence));
      licence = { state: s.state, message: s.message, number: s.licence && s.licence.number, validUntil: s.licence && s.licence.validUntil };
    } else {
      await pool.query('INSERT INTO control.selfhosted_installation (id) VALUES (true) ON CONFLICT (id) DO NOTHING');
    }

    if (input.sampleData) {
      await require('../services/sampleData').seedSampleData(pool, { practiceId, schemaName: tenant.schema_name, userId: adminUserId })
        .catch((e) => console.error('[setup] sample data failed (the practice is fine):', e.message));
    }
    out({ ok: true, practiceId, tenantId: tenant.id, adminUserId, licence });
  } catch (e) {
    out({ ok: false, error: e.message });
    process.exitCode = 1;
  } finally {
    await pool.end().catch(() => {});
  }
})();
