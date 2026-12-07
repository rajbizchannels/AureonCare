-- DO NOT PASTE INTO THE SQL EDITOR. Tenant-runner file (npm run migrate:tenants). Global twin: 129.
-- Membership plans come from Offerings.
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
