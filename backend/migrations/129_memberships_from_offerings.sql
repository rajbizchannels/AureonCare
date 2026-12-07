-- Migration 129: membership plans come from Offerings.
--
-- A membership is now an offering of kind 'membership' (healthcare_offerings.offering_kind). The offering is
-- the catalogue entry — name, description, category, active, bookable online — and membership_plans keeps the
-- billing terms (price, interval, included sessions, discount, sign-up fee, minimum term) linked by offering_id.
-- Every existing plan gets its offering here, in a "Memberships" category, with a membership price line.
-- Patients can be enrolled only in plans whose offering is active (services/memberships.js).
--
-- Safe to paste into the Supabase SQL editor as postgres, and to re-run. Needs 113 and 124.
-- Tenant-runner twin: tenant/034_memberships_from_offerings.sql.

SET search_path TO public;

DO $fan$
DECLARE s text; done int := 0; skipped int := 0;
BEGIN
  FOR s IN SELECT 'template'::text UNION ALL SELECT schema_name FROM control.tenants ORDER BY 1 LOOP
    IF to_regclass(format('%I.membership_plans', s)) IS NULL OR to_regclass(format('%I.healthcare_offerings', s)) IS NULL THEN skipped := skipped + 1; CONTINUE; END IF;
    EXECUTE format('SET search_path TO %I, public', s);
    EXECUTE $ddl$
ALTER TABLE IF EXISTS healthcare_offerings ADD COLUMN IF NOT EXISTS offering_kind varchar(20) NOT NULL DEFAULT 'service';
ALTER TABLE IF EXISTS membership_plans ADD COLUMN IF NOT EXISTS offering_id uuid;
CREATE UNIQUE INDEX IF NOT EXISTS membership_plans_offering ON membership_plans (offering_id) WHERE offering_id IS NOT NULL;
DO $bf$
DECLARE p record; cat uuid; off uuid;
BEGIN
  IF to_regclass('membership_plans') IS NULL OR to_regclass('healthcare_offerings') IS NULL THEN RETURN; END IF;
  FOR p IN SELECT * FROM membership_plans WHERE offering_id IS NULL LOOP
    SELECT id INTO cat FROM service_categories WHERE lower(name) = 'memberships' AND deleted_at IS NULL LIMIT 1;
    IF cat IS NULL THEN
      INSERT INTO service_categories (name, description, is_active) VALUES ('Memberships', 'Membership plans billed every month, quarter or year', true) RETURNING id INTO cat;
    END IF;
    INSERT INTO healthcare_offerings (name, description, category_id, is_active, available_online, offering_kind)
      VALUES (p.name, p.description, cat, p.is_active, p.available_online, 'membership') RETURNING id INTO off;
    INSERT INTO offering_pricing (offering_id, pricing_type, pricing_name, base_price, final_price, is_active)
      VALUES (off, 'membership', 'Per ' || p.billing_interval, p.price, p.price, true);
    UPDATE membership_plans SET offering_id = off WHERE id = p.id;
  END LOOP;
END $bf$;
$ddl$;
    EXECUTE format('CREATE TABLE IF NOT EXISTS %I.schema_migrations (version integer PRIMARY KEY, name text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())', s);
    EXECUTE format('INSERT INTO %I.schema_migrations (version, name) VALUES (34, %L) ON CONFLICT (version) DO NOTHING', s, '034_memberships_from_offerings.sql');
    done := done + 1;
  END LOOP;
  SET search_path TO public;
  RAISE NOTICE '129 memberships from offerings: applied in % schema(s); % skipped', done, skipped;
END $fan$;

CREATE TABLE IF NOT EXISTS public.schema_migrations (
  filename TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now(), executed BOOLEAN NOT NULL DEFAULT TRUE);
INSERT INTO public.schema_migrations (filename, executed) VALUES ('129_memberships_from_offerings.sql', TRUE)
ON CONFLICT (filename) DO NOTHING;
