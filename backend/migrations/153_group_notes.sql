-- Migration 153: shared group notes.
--
-- Per practice schema (template + every tenant):
--   group_session_notes         one note per group session: the format (DAP, BIRP, SOAP or free text) and
--                               the shared part written once (topic, interventions, group process)
--   group_session_note_clients  each member's own part (their data / response / plan), attendance and
--                               Part 2 protection; on signing, the shared part plus the member's own part
--                               is filed in that member's chart (medical_records, record_type 'group_note')
-- Other members are never named in a chart entry. Shown only for specialties that run clinical groups.
--
-- Safe to paste into the Supabase SQL editor as postgres, and to re-run.
-- Tenant-runner twin: tenant/053_group_notes.sql. Needs migration 113 (group sessions).

SET search_path TO public;

INSERT INTO control.tenant_tables (table_name, sort_order) VALUES ('group_session_notes', 728), ('group_session_note_clients', 729)
ON CONFLICT (table_name) DO NOTHING;

DO $fan$
DECLARE s text; done int := 0; skipped int := 0;
BEGIN
  FOR s IN SELECT 'template'::text UNION ALL SELECT schema_name FROM control.tenants ORDER BY 1 LOOP
    IF to_regclass(format('%I.patients', s)) IS NULL OR to_regclass(format('%I.group_sessions', s)) IS NULL THEN skipped := skipped + 1; CONTINUE; END IF;
    EXECUTE format('SET search_path TO %I, public', s);
    EXECUTE $ddl$
CREATE TABLE IF NOT EXISTS group_session_notes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id uuid NOT NULL UNIQUE REFERENCES group_sessions(id) ON DELETE CASCADE,
  format varchar(8) NOT NULL DEFAULT 'dap' CHECK (format IN ('dap', 'birp', 'soap', 'free')),
  shared jsonb NOT NULL DEFAULT '{}'::jsonb,
  status varchar(8) NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'signed')),
  signed_by uuid,
  signed_at timestamptz,
  created_by uuid,
  updated_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS group_session_note_clients (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  note_id uuid NOT NULL REFERENCES group_session_notes(id) ON DELETE CASCADE,
  patient_id uuid NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  attendee_id uuid,
  attendance varchar(12) NOT NULL DEFAULT 'attended' CHECK (attendance IN ('attended', 'no_show', 'left_early')),
  individual jsonb NOT NULL DEFAULT '{}'::jsonb,
  part2_protected boolean NOT NULL DEFAULT false,
  record_id uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (note_id, patient_id)
);
CREATE INDEX IF NOT EXISTS idx_group_note_clients_patient ON group_session_note_clients (patient_id);
$ddl$;
    done := done + 1;
  END LOOP;
  SET search_path TO public;
  RAISE NOTICE '153 group notes: applied in % schema(s); % skipped', done, skipped;
END $fan$;

CREATE TABLE IF NOT EXISTS public.schema_migrations (
  filename TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now(), executed BOOLEAN NOT NULL DEFAULT TRUE);
INSERT INTO public.schema_migrations (filename, executed) VALUES ('153_group_notes.sql', TRUE)
ON CONFLICT (filename) DO NOTHING;
