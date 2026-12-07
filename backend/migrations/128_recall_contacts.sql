-- Migration 128: recall screening — a log of each contact with a patient about a recall (phone call,
-- WhatsApp, letter…), with its outcome, and a call-back date on the recall. Used by Scheduling ▸ Recalls
-- (services/recallPriority.js ranks who to contact first).
--
-- Safe to paste into the Supabase SQL editor as postgres, and to re-run. Tenant-runner twin:
-- tenant/033_recall_contacts.sql.

SET search_path TO public;

INSERT INTO control.tenant_tables (table_name, sort_order) VALUES ('recall_contacts', 660) ON CONFLICT (table_name) DO NOTHING;

DO $fan$
DECLARE s text; done int := 0; skipped int := 0;
BEGIN
  FOR s IN SELECT 'template'::text UNION ALL SELECT schema_name FROM control.tenants ORDER BY 1 LOOP
    IF to_regclass(format('%I.patient_recalls', s)) IS NULL THEN skipped := skipped + 1; CONTINUE; END IF;
    EXECUTE format('SET search_path TO %I, public', s);
    EXECUTE $ddl$
CREATE TABLE IF NOT EXISTS recall_contacts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  recall_id uuid NOT NULL REFERENCES patient_recalls(id) ON DELETE CASCADE,
  channel varchar(12) NOT NULL CHECK (channel IN ('phone', 'email', 'whatsapp', 'sms', 'letter', 'in_person')),
  outcome varchar(16) NOT NULL CHECK (outcome IN ('booked', 'call_back', 'no_answer', 'left_message', 'declined', 'wrong_number', 'sent')),
  note text,
  call_back_on date,
  contacted_by uuid,
  contacted_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_recall_contacts_recall ON recall_contacts (recall_id, contacted_at DESC);
ALTER TABLE patient_recalls ADD COLUMN IF NOT EXISTS call_back_on date;
$ddl$;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'aureoncare_app') THEN
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I.recall_contacts TO aureoncare_app', s);
    END IF;
    EXECUTE format('CREATE TABLE IF NOT EXISTS %I.schema_migrations (version integer PRIMARY KEY, name text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())', s);
    EXECUTE format('INSERT INTO %I.schema_migrations (version, name) VALUES (33, %L) ON CONFLICT (version) DO NOTHING', s, '033_recall_contacts.sql');
    done := done + 1;
  END LOOP;
  SET search_path TO public;
  RAISE NOTICE '128 recall contacts: applied in % schema(s); % skipped (run 117 first)', done, skipped;
END $fan$;

CREATE TABLE IF NOT EXISTS public.schema_migrations (
  filename TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now(), executed BOOLEAN NOT NULL DEFAULT TRUE);
INSERT INTO public.schema_migrations (filename, executed) VALUES ('128_recall_contacts.sql', TRUE)
ON CONFLICT (filename) DO NOTHING;
