// Tenant provisioning — the one place a tenant comes into existence.
//
// Both entry points funnel through here: an operator creating a tenant in the platform
// console, and a customer completing Stripe Checkout. Keeping it in one function is what
// guarantees a self-serve tenant is identical to an operator-created one — including the
// control.subscriptions row, whose absence previously made entitlements fail open to the
// legacy global organization_settings.

const bcrypt = require('bcryptjs');
const { BCRYPT_COST } = require('../utils/passwordPolicy');

function slugify(name) {
  return String(name || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
}

/**
 * New practices require 2FA. The one exception is the local test suites, which sign in with a
 * password alone throughout: AC_TEST_PROVISION_MFA=off turns it off there, and is ignored in
 * production.
 */
function requireMfaAtStart(opts = {}) {
  if (typeof opts.requireMfa === 'boolean' && process.env.NODE_ENV !== 'production') return opts.requireMfa;
  if (process.env.AC_TEST_PROVISION_MFA === 'off' && process.env.NODE_ENV !== 'production') return false;
  return true;
}

/**
 * Create a practice, its schema, its tenant row and its subscription — atomically.
 *
 * @param {import('pg').Pool} pool
 * @param {object} opts
 * @param {string} opts.name                practice/tenant display name
 * @param {string} [opts.planTier]
 * @param {number} [opts.planId]            public.subscription_plans.id
 * @param {string} [opts.country] ISO-3166 alpha-2
 * @param {string} [opts.timezone]
 * @param {object} [opts.subscription]      { status, stripeCustomerId, stripeSubscriptionId,
 *                                            trialEnd, currentPeriodEnd, seats }
 * @param {boolean} [opts.requireMfa]       tests only (ignored in production); new practices require 2FA
 * @param {object} [opts.admin]             { email, passwordHash, firstName, lastName } —
 *                                          the first user, created bound to the practice
 * @returns {Promise<{tenant: object, practiceId: string, adminUserId: string|null}>}
 */
async function provisionTenant(pool, opts) {
  const {
    name, planTier, planId, country, timezone,
    subscription = {}, admin = null,
  } = opts;
  if (!name) throw new Error('name is required');

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // The practice's currency: what the caller says, else the chosen plan's (a clinic that signed
    // up for a plan in GBP bills in GBP), else its country's. Plan lists then keep matching it
    // (services/planCatalog.js).
    let practiceCurrency = opts.currency || null;
    if (!practiceCurrency && opts.planId) {
      practiceCurrency = (await client.query('SELECT currency FROM public.subscription_plans WHERE id = $1', [opts.planId])).rows[0]?.currency || null;
    }
    if (!practiceCurrency) practiceCurrency = require('./planCatalog').currencyForCountry(country);
    const { rows: pr } = await client.query(
      // require_mfa: every new practice requires two-factor sign-in for its staff from day one.
      `INSERT INTO public.practices (id, name, plan_tier, country, timezone, currency, require_mfa)
       VALUES (gen_random_uuid(), $1, COALESCE($2,'professional'), $3, $4, UPPER($5), $6) RETURNING id`,
      [name, planTier || null, country || null, timezone || null, practiceCurrency, requireMfaAtStart(opts)]
    );
    const practiceId = pr[0].id;
    const schema = 'tenant_' + practiceId.replace(/-/g, '');
    // Derived from a database-generated uuid, so this is already hex-and-underscores —
    // but it is interpolated into DDL below, so assert rather than assume.
    if (!/^tenant_[0-9a-f]{32}$/.test(schema)) {
      throw new Error(`refusing to provision unsafe schema name: ${schema}`);
    }

    await client.query('SELECT control.provision_schema($1)', [schema]);

    // provision_schema clones table structure only — not triggers. Secure messages keep their
    // thread's last-message time and count with a trigger (migration 111). The new tables belong to
    // the owner (provision_schema is SECURITY DEFINER), and only an owner may add a trigger, so the
    // owner-run control.attach_tenant_triggers (migration 123) does it. Without that function (a
    // database before 123) the app tries itself, and if it is not allowed the practice is still
    // created: messaging works, and migration 123 adds the missing trigger later.
    await client.query('SAVEPOINT tenant_triggers');
    try {
      const { rows: [fn] } = await client.query("SELECT to_regprocedure('control.attach_tenant_triggers(text)') IS NOT NULL AS ok");
      if (fn && fn.ok) {
        await client.query('SELECT control.attach_tenant_triggers($1)', [schema]);
      } else {
        await client.query(`DO $t$ BEGIN
          IF to_regclass('${schema}.messages') IS NOT NULL AND to_regprocedure('public.touch_message_thread()') IS NOT NULL THEN
            DROP TRIGGER IF EXISTS trg_touch_message_thread ON ${schema}.messages;
            CREATE TRIGGER trg_touch_message_thread AFTER INSERT ON ${schema}.messages
              FOR EACH ROW EXECUTE FUNCTION public.touch_message_thread();
          END IF;
        END $t$`);
      }
      await client.query('RELEASE SAVEPOINT tenant_triggers');
    } catch (e) {
      await client.query('ROLLBACK TO SAVEPOINT tenant_triggers');
      if (e.code !== '42501') throw e;
      console.warn(`[provisioning] ${schema}: messaging trigger not added (${e.message}); paste migration 123 to add it.`);
    }

    // Seed the tenant's primary site. provision_schema clones structure only, and
    // tenant/004 will never run for this schema (it inherits template's
    // schema_migrations), so this is the ONLY path that gives a new tenant its primary
    // location. Without it the tenant has an empty `locations` table and every
    // "default site" lookup comes back null.
    await client.query(
      `INSERT INTO ${schema}.locations
         (name, location_type, country, timezone, is_primary, is_active)
       VALUES ($1, 'clinic', $2, $3, true, true)`,
      [name, country || null, timezone || null]
    );

    // Copy the system form library out of `template`.
    //
    // control.provision_schema clones structure, never data, and tenant/008 will not run
    // for this schema (it inherits template's schema_migrations) — so without this a new
    // tenant has an empty form library, FormManagementView falls back to the frontend's
    // seed array, and every form it sends a patient lands with template_id = null. Exactly
    // the defect 008 exists to fix, reintroduced for every tenant created after it.
    //
    // Copied rather than re-declared: the content lives in one place, and the ids are
    // deterministic, so a template has the same id here as in `template` and in every
    // other tenant.
    await client.query(
      `INSERT INTO ${schema}.form_categories
         (id, name, slug, description, color, icon, parent_id, sort_order, is_active)
       SELECT id, name, slug, description, color, icon, parent_id, sort_order, is_active
         FROM template.form_categories
       ON CONFLICT (slug) DO NOTHING`
    );
    await client.query(
      `INSERT INTO ${schema}.form_templates
         (id, name, slug, description, category_id, category_slug, subcategory, template_type,
          is_system_template, is_active, version, version_number, fields, settings,
          require_signature, require_witness, allow_pdf_export, languages, tags,
          intake_flow_eligible, specialty, compliance_tags, source_pack, source_pack_version,
          is_customised)
       SELECT id, name, slug, description, category_id, category_slug, subcategory, template_type,
              is_system_template, is_active, version, version_number, fields, settings,
              require_signature, require_witness, allow_pdf_export, languages, tags,
              intake_flow_eligible, specialty, compliance_tags, source_pack, source_pack_version,
              false
         FROM template.form_templates
        WHERE source_pack = 'base'
       ON CONFLICT (slug) DO NOTHING`
    );

    // Mark the specialty wizard as not yet run. Packs are deliberately NOT applied here:
    // applying one is an authenticated admin action so it is attributable in audit_logs,
    // and a tenant has to be fully usable before anyone configures it.
    await client.query(
      `UPDATE public.practices
          SET setup = COALESCE(setup, '{}'::jsonb)
                      || jsonb_build_object('onboarding',
                           jsonb_build_object('startedAt', NULL, 'completedAt', NULL,
                                              'currentStep', NULL, 'skipped', false))
        WHERE id = $1`,
      [practiceId]
    );

    let slug = slugify(name) || ('t' + practiceId.slice(0, 8));
    const clash = await client.query('SELECT 1 FROM control.tenants WHERE slug = $1', [slug]);
    if (clash.rows.length) slug = `${slug}-${practiceId.slice(0, 6)}`;

    const { rows: tr } = await client.query(
      `INSERT INTO control.tenants (slug, name, schema_name, practice_id, plan_tier, country, timezone, status)
       VALUES ($1, $2, $3, $4, COALESCE($5,'professional'), $6, $7, 'active') RETURNING *`,
      [slug, name, schema, practiceId, planTier || null, country || null, timezone || null]
    );
    const tenant = tr[0];

    // Resolve the plan: an explicit id, else the cheapest active plan. A tenant without a
    // subscription row makes entitlement checks fail open, so there is always one.
    const { rows: planRows } = await client.query(
      planId
        ? 'SELECT id, name FROM public.subscription_plans WHERE id = $1'
        // Never the free Listing plan by default: a practice is put on it only on purpose.
        : `SELECT id, name FROM public.subscription_plans WHERE is_active = true
              AND COALESCE(features->>'listing', 'false') <> 'true'
             ORDER BY price ASC NULLS LAST, id ASC LIMIT 1`,
      planId ? [planId] : []
    );
    const plan = planRows[0] || null;

    await client.query(
      `INSERT INTO control.subscriptions
         (tenant_id, practice_id, plan_id, plan_name, status, seats,
          stripe_customer_id, stripe_subscription_id, trial_end, current_period_end)
       VALUES ($1,$2,$3,$4,COALESCE($5,'active'),COALESCE($6,0),$7,$8,$9,$10)
       ON CONFLICT (tenant_id) DO NOTHING`,
      [
        tenant.id, practiceId, plan ? plan.id : null, plan ? plan.name : null,
        subscription.status || null, subscription.seats || null,
        subscription.stripeCustomerId || null, subscription.stripeSubscriptionId || null,
        subscription.trialEnd || null, subscription.currentPeriodEnd || null,
      ]
    );

    let adminUserId = null;
    if (admin && admin.email) {
      // The first user is an admin of this practice. practice_id is set here and nowhere
      // else for this account — it is what binds every later request to the tenant.
      const { rows: ur } = await client.query(
        `INSERT INTO public.users
           (id, email, first_name, last_name, role, status, password_hash, practice_id, created_at)
         VALUES (gen_random_uuid(), LOWER($1), $2, $3, 'admin', 'active', $4, $5, NOW())
         RETURNING id`,
        // users.first_name / last_name are NOT NULL — empty string, never null.
        [admin.email, admin.firstName || '', admin.lastName || '',
         admin.passwordHash || null, practiceId]
      );
      adminUserId = ur[0].id;
    }

    await client.query('COMMIT');
    return { tenant, practiceId, adminUserId };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

/** bcrypt at the shared cost — used by signup before any tenant exists. */
const hashPassword = (plain) => bcrypt.hash(plain, BCRYPT_COST);

module.exports = { provisionTenant, hashPassword, slugify };
