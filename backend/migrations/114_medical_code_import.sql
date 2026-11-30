-- Migration 114: importing medical codes (ICD-10, CPT, CDT) — schema only.
--
-- public.medical_codes gains long_description, section, payer_rules (payer-specific guidance,
-- each entry labelled with its source), source and version. public.code_imports logs every
-- import. The codes themselves are loaded by platform operators — platform console → Codes
-- (CSV / Excel), or backend/scripts/import-medical-codes.js for very large files — because the
-- catalogue is shared by every practice.
--
-- Safe to paste into the Supabase SQL editor as postgres, and to re-run.

SET search_path TO public;

ALTER TABLE public.medical_codes ADD COLUMN IF NOT EXISTS long_description text;
ALTER TABLE public.medical_codes ADD COLUMN IF NOT EXISTS section varchar(100);
ALTER TABLE public.medical_codes ADD COLUMN IF NOT EXISTS payer_rules jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE public.medical_codes ADD COLUMN IF NOT EXISTS source varchar(160);
ALTER TABLE public.medical_codes ADD COLUMN IF NOT EXISTS version varchar(40);
CREATE INDEX IF NOT EXISTS idx_medical_codes_type_code ON public.medical_codes (code_type, code);

CREATE TABLE IF NOT EXISTS public.code_imports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code_type varchar(20) NOT NULL,
  source varchar(160),
  version varchar(40),
  filename varchar(255),
  mode varchar(12) NOT NULL DEFAULT 'upsert',
  received integer NOT NULL DEFAULT 0,
  inserted integer NOT NULL DEFAULT 0,
  updated integer NOT NULL DEFAULT 0,
  unchanged integer NOT NULL DEFAULT 0,
  skipped integer NOT NULL DEFAULT 0,
  imported_by uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);

DO $g$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'aureoncare_app') THEN
    GRANT SELECT, INSERT, UPDATE ON public.medical_codes TO aureoncare_app;
    GRANT SELECT, INSERT ON public.code_imports TO aureoncare_app;
  END IF;
END $g$;

CREATE TABLE IF NOT EXISTS public.schema_migrations (
  filename TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now(), executed BOOLEAN NOT NULL DEFAULT TRUE);
INSERT INTO public.schema_migrations (filename, executed) VALUES ('114_medical_code_import.sql', TRUE)
ON CONFLICT (filename) DO NOTHING;
