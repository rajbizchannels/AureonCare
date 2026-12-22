-- Migration 151: herbal formula builder (complementary medicine practices).
--
-- Per practice schema (template + every tenant):
--   practice_herbs             herbs a practice adds to the built-in materia medica
--   herb_stock_links           which inventory item holds each herb (raw, granules or liquid)
--   herbal_formula_templates   the practice's own saved formulas
--   herbal_formulas            formulas made up for a patient: herbs and amounts, safety checks,
--                              finalised, dispensed from stock (with the stock movements), or voided
-- The builder and the chart's Herbal formulas tab show only for the Complementary medicine specialty.
--
-- Safe to paste into the Supabase SQL editor as postgres, and to re-run.
-- Tenant-runner twin: tenant/051_herbal_formulas.sql.

SET search_path TO public;

INSERT INTO control.tenant_tables (table_name, sort_order) VALUES ('practice_herbs', 724), ('herb_stock_links', 725), ('herbal_formula_templates', 726), ('herbal_formulas', 727)
ON CONFLICT (table_name) DO NOTHING;

DO $fan$
DECLARE s text; done int := 0; skipped int := 0;
BEGIN
  FOR s IN SELECT 'template'::text UNION ALL SELECT schema_name FROM control.tenants ORDER BY 1 LOOP
    IF to_regclass(format('%I.patients', s)) IS NULL OR to_regclass(format('%I.inventory_items', s)) IS NULL THEN skipped := skipped + 1; CONTINUE; END IF;
    EXECUTE format('SET search_path TO %I, public', s);
    EXECUTE $ddl$
CREATE TABLE IF NOT EXISTS practice_herbs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  system varchar(10) NOT NULL DEFAULT 'tcm' CHECK (system IN ('tcm', 'western', 'other')),
  name text NOT NULL,
  latin text,
  common_name text,
  category text,
  dose_min numeric(8,2),
  dose_max numeric(8,2),
  dose_unit varchar(4) NOT NULL DEFAULT 'g' CHECK (dose_unit IN ('g', 'ml')),
  notes text,
  pregnancy varchar(10) CHECK (pregnancy IN ('caution', 'avoid')),
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS practice_herbs_name_uq ON practice_herbs (lower(name)) WHERE archived_at IS NULL;
CREATE TABLE IF NOT EXISTS herb_stock_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  herb_ref varchar(60) NOT NULL,
  stock_kind varchar(10) NOT NULL CHECK (stock_kind IN ('raw', 'granules', 'liquid')),
  inventory_item_id uuid NOT NULL REFERENCES inventory_items(id) ON DELETE CASCADE,
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (herb_ref, stock_kind)
);
CREATE TABLE IF NOT EXISTS herbal_formula_templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  form varchar(10) NOT NULL CHECK (form IN ('decoction', 'granules', 'powder', 'liquid')),
  items jsonb NOT NULL DEFAULT '[]'::jsonb,
  notes text,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz
);
CREATE TABLE IF NOT EXISTS herbal_formulas (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id uuid NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  name text NOT NULL,
  form varchar(10) NOT NULL CHECK (form IN ('decoction', 'granules', 'powder', 'liquid')),
  granule_ratio numeric(5,2),
  days integer NOT NULL DEFAULT 7 CHECK (days BETWEEN 1 AND 365),
  directions text,
  items jsonb NOT NULL DEFAULT '[]'::jsonb,
  warnings jsonb NOT NULL DEFAULT '[]'::jsonb,
  status varchar(10) NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'final', 'dispensed', 'voided')),
  prescribed_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  finalised_at timestamptz,
  dispensed_at timestamptz,
  dispensed_by uuid,
  dispensed_stock jsonb,
  voided_at timestamptz,
  voided_by uuid,
  void_reason text
);
CREATE INDEX IF NOT EXISTS idx_herbal_formulas_patient ON herbal_formulas (patient_id, created_at DESC);
$ddl$;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'aureoncare_app') THEN
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I.practice_herbs, %I.herb_stock_links, %I.herbal_formula_templates, %I.herbal_formulas TO aureoncare_app', s, s, s, s);
    END IF;
    EXECUTE format('CREATE TABLE IF NOT EXISTS %I.schema_migrations (version integer PRIMARY KEY, name text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())', s);
    EXECUTE format('INSERT INTO %I.schema_migrations (version, name) VALUES (51, %L) ON CONFLICT (version) DO NOTHING', s, '051_herbal_formulas.sql');
    done := done + 1;
  END LOOP;
  SET search_path TO public;
  RAISE NOTICE '151 herbal formulas: applied in % schema(s); % skipped', done, skipped;
END $fan$;

CREATE TABLE IF NOT EXISTS public.schema_migrations (
  filename TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now(), executed BOOLEAN NOT NULL DEFAULT TRUE);
INSERT INTO public.schema_migrations (filename, executed) VALUES ('151_herbal_formulas.sql', TRUE)
ON CONFLICT (filename) DO NOTHING;
