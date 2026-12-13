-- Migration 137: complete 837P/837D claims, autopay retries, Part 2 protection of single entries.
--
-- Per practice schema (template + every tenant):
--   claims.line_items (per-line charge, units, modifiers, diagnosis pointers, tooth/surfaces), rendering_provider_id,
--   insurance_payer_id, prior_auth_number, attachments, payer_responsibility (P/S), primary_paid_amount/date
--   (coordination of benefits when billing a secondary payer), part2_protected
--   billing_invoices.autopay_attempts / autopay_next_attempt_at   retries after a failed automatic charge
--   medical_records / diagnosis / prescriptions / lab_orders .part2_protected   42 CFR Part 2 on single entries
--
-- Safe to paste into the Supabase SQL editor as postgres, and to re-run.
-- Tenant-runner twin: tenant/040_claims_autopay_part2_entries.sql.

SET search_path TO public;

DO $fan$
DECLARE s text; done int := 0; skipped int := 0;
BEGIN
  FOR s IN SELECT 'template'::text UNION ALL SELECT schema_name FROM control.tenants ORDER BY 1 LOOP
    IF to_regclass(format('%I.claims', s)) IS NULL OR to_regclass(format('%I.billing_invoices', s)) IS NULL
       OR to_regclass(format('%I.medical_records', s)) IS NULL OR to_regclass(format('%I.diagnosis', s)) IS NULL
       OR to_regclass(format('%I.prescriptions', s)) IS NULL OR to_regclass(format('%I.lab_orders', s)) IS NULL THEN
      skipped := skipped + 1; CONTINUE;
    END IF;
    EXECUTE format('SET search_path TO %I, public', s);
    EXECUTE $ddl$
-- Claims: line charges, rendering provider, payer, prior authorisation, attachments, which payer is billed.
ALTER TABLE claims ADD COLUMN IF NOT EXISTS line_items jsonb;
ALTER TABLE claims ADD COLUMN IF NOT EXISTS rendering_provider_id uuid;
ALTER TABLE claims ADD COLUMN IF NOT EXISTS insurance_payer_id uuid;
ALTER TABLE claims ADD COLUMN IF NOT EXISTS prior_auth_number varchar(50);
ALTER TABLE claims ADD COLUMN IF NOT EXISTS attachments jsonb;
ALTER TABLE claims ADD COLUMN IF NOT EXISTS payer_responsibility char(1) NOT NULL DEFAULT 'P';
ALTER TABLE claims ADD COLUMN IF NOT EXISTS primary_paid_amount numeric(12,2);
ALTER TABLE claims ADD COLUMN IF NOT EXISTS primary_paid_date date;
ALTER TABLE claims ADD COLUMN IF NOT EXISTS part2_protected boolean NOT NULL DEFAULT false;
-- Autopay: retries after a failed charge.
ALTER TABLE billing_invoices ADD COLUMN IF NOT EXISTS autopay_attempts integer NOT NULL DEFAULT 0;
ALTER TABLE billing_invoices ADD COLUMN IF NOT EXISTS autopay_next_attempt_at timestamptz;
-- 42 CFR Part 2 on single entries.
ALTER TABLE medical_records ADD COLUMN IF NOT EXISTS part2_protected boolean NOT NULL DEFAULT false;
ALTER TABLE diagnosis ADD COLUMN IF NOT EXISTS part2_protected boolean NOT NULL DEFAULT false;
ALTER TABLE prescriptions ADD COLUMN IF NOT EXISTS part2_protected boolean NOT NULL DEFAULT false;
ALTER TABLE lab_orders ADD COLUMN IF NOT EXISTS part2_protected boolean NOT NULL DEFAULT false;
$ddl$;
    EXECUTE format('CREATE TABLE IF NOT EXISTS %I.schema_migrations (version integer PRIMARY KEY, name text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())', s);
    EXECUTE format('INSERT INTO %I.schema_migrations (version, name) VALUES (40, %L) ON CONFLICT (version) DO NOTHING', s, '040_claims_autopay_part2_entries.sql');
    done := done + 1;
  END LOOP;
  SET search_path TO public;
  RAISE NOTICE '137 claims, autopay retries, Part 2 entries: applied in % schema(s); % skipped', done, skipped;
END $fan$;

CREATE TABLE IF NOT EXISTS public.schema_migrations (
  filename TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now(), executed BOOLEAN NOT NULL DEFAULT TRUE);
INSERT INTO public.schema_migrations (filename, executed) VALUES ('137_claims_autopay_part2_entries.sql', TRUE)
ON CONFLICT (filename) DO NOTHING;
