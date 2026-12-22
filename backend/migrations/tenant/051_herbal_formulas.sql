-- DO NOT PASTE INTO THE SQL EDITOR. Tenant-runner file (npm run migrate:tenants). Global twin: 151.
-- Herbal formula builder: practice herbs, stock links, saved formulas and patients' formulas.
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
