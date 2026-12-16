-- Migration 150: upload scanning (file security).
--
-- Global (public):
--   malware_fingerprints   SHA-256 fingerprints of known malware, refreshed from a public list. No patient data.
--   malware_feed_runs      one row per list refresh.
-- Per practice schema (template + every tenant):
--   file_scan_settings     allowed types per area and the scanning switches (one row).
--   file_quarantine        files held for review; contents encrypted and deleted when blocked.
--   file_blocklist         fingerprints blocked permanently; a re-upload is refused automatically.
--   file_scan_events       append-only log: who uploaded, released or blocked what, and when.
--   file_fingerprints      fingerprint of every stored upload, so new malware fingerprints can be checked against them.
--
-- Safe to paste into the Supabase SQL editor as postgres, and to re-run.
-- Tenant-runner twin: tenant/050_file_security.sql.

SET search_path TO public;

CREATE TABLE IF NOT EXISTS public.malware_fingerprints (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sha256 char(64) NOT NULL UNIQUE,
  source varchar(30) NOT NULL,
  signature varchar(120),
  added_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS idx_malware_fingerprints_added ON public.malware_fingerprints(added_at);

CREATE TABLE IF NOT EXISTS public.malware_feed_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source varchar(30) NOT NULL,
  status varchar(10) NOT NULL CHECK (status IN ('ok', 'failed')),
  added integer NOT NULL DEFAULT 0,
  pruned integer NOT NULL DEFAULT 0,
  message text,
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz);

-- The activity log is append-only: one shared trigger function, attached to every practice's
-- table below and, for practices created later, by control.attach_tenant_triggers (which
-- provisioning already calls, because cloned schemas do not carry triggers).
CREATE OR REPLACE FUNCTION public.file_scan_events_append_only() RETURNS trigger LANGUAGE plpgsql AS $t$
BEGIN
  RAISE EXCEPTION 'file_scan_events is append-only';
END $t$;

CREATE OR REPLACE FUNCTION control.attach_tenant_triggers(p_schema text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = control, public, pg_temp AS $f$
BEGIN
  IF p_schema !~ '^(tenant_[0-9a-f]{32}|tenant_[a-z0-9_]+|template)$' THEN
    RAISE EXCEPTION 'refusing to attach triggers to schema %', p_schema;
  END IF;
  -- Secure messages keep their thread's last-message time and count (migration 111).
  IF to_regclass(format('%I.messages', p_schema)) IS NOT NULL AND to_regprocedure('public.touch_message_thread()') IS NOT NULL THEN
    EXECUTE format('DROP TRIGGER IF EXISTS trg_touch_message_thread ON %I.messages', p_schema);
    EXECUTE format('CREATE TRIGGER trg_touch_message_thread AFTER INSERT ON %I.messages FOR EACH ROW EXECUTE FUNCTION public.touch_message_thread()', p_schema);
  END IF;
  -- The upload-scanning activity log cannot be edited or deleted (migration 150).
  IF to_regclass(format('%I.file_scan_events', p_schema)) IS NOT NULL AND to_regprocedure('public.file_scan_events_append_only()') IS NOT NULL THEN
    EXECUTE format('DROP TRIGGER IF EXISTS trg_file_scan_events_append_only ON %I.file_scan_events', p_schema);
    EXECUTE format('CREATE TRIGGER trg_file_scan_events_append_only BEFORE UPDATE OR DELETE ON %I.file_scan_events FOR EACH ROW EXECUTE FUNCTION public.file_scan_events_append_only()', p_schema);
  END IF;
END
$f$;
REVOKE ALL ON FUNCTION control.attach_tenant_triggers(text) FROM PUBLIC;
DO $g$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'aureoncare_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION control.attach_tenant_triggers(text) TO aureoncare_app';
  END IF;
END $g$;

INSERT INTO control.tenant_tables (table_name, sort_order) VALUES ('file_scan_settings', 719), ('file_quarantine', 720), ('file_blocklist', 721), ('file_scan_events', 722), ('file_fingerprints', 723)
ON CONFLICT (table_name) DO NOTHING;

DO $fan$
DECLARE s text; done int := 0; skipped int := 0;
BEGIN
  FOR s IN SELECT 'template'::text UNION ALL SELECT schema_name FROM control.tenants ORDER BY 1 LOOP
    IF to_regclass(format('%I.patients', s)) IS NULL THEN skipped := skipped + 1; CONTINUE; END IF;
    EXECUTE format($q$CREATE TABLE IF NOT EXISTS %I.file_scan_settings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  singleton boolean NOT NULL DEFAULT true UNIQUE CHECK (singleton),
  allowed_types jsonb NOT NULL DEFAULT '{}'::jsonb,
  recheck_on_release boolean NOT NULL DEFAULT true,
  fingerprint_list_enabled boolean NOT NULL DEFAULT true,
  fingerprint_frequency varchar(12) NOT NULL DEFAULT 'daily'
    CHECK (fingerprint_frequency IN ('daily', 'every3days', 'weekly', 'monthly')),
  compare_new_fingerprints boolean NOT NULL DEFAULT true,
  community_rules_enabled boolean NOT NULL DEFAULT true,
  last_fingerprint_sync_at timestamptz,
  last_compare_at timestamptz,
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now())$q$, s);
    EXECUTE format('ALTER TABLE %I.file_scan_settings ADD COLUMN IF NOT EXISTS community_rules_enabled boolean NOT NULL DEFAULT true', s);
    EXECUTE format($q$CREATE TABLE IF NOT EXISTS %I.file_quarantine (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  area varchar(30) NOT NULL,
  origin varchar(20) NOT NULL DEFAULT 'upload' CHECK (origin IN ('upload', 'fingerprint_match')),
  status varchar(12) NOT NULL DEFAULT 'quarantined' CHECK (status IN ('quarantined', 'released', 'blocked')),
  file_name varchar(255) NOT NULL,
  claimed_type varchar(120),
  detected_type varchar(40),
  size_bytes integer,
  sha256 char(64) NOT NULL,
  reasons jsonb NOT NULL DEFAULT '[]'::jsonb,
  content_ciphertext text,
  content_iv text,
  content_tag text,
  key_version integer,
  context jsonb NOT NULL DEFAULT '{}'::jsonb,
  stored_ref jsonb,
  delivered_ref jsonb,
  uploaded_by uuid,
  uploaded_by_kind varchar(10),
  uploaded_by_name varchar(200),
  uploaded_at timestamptz NOT NULL DEFAULT now(),
  reviewed_by uuid,
  reviewed_by_name varchar(200),
  reviewed_at timestamptz,
  review_note text)$q$, s);
    EXECUTE format($q$CREATE TABLE IF NOT EXISTS %I.file_blocklist (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sha256 char(64) NOT NULL UNIQUE,
  file_name varchar(255),
  detected_type varchar(40),
  size_bytes integer,
  area varchar(30),
  reason text,
  source varchar(20) NOT NULL DEFAULT 'review' CHECK (source IN ('review', 'scan', 'fingerprint_list')),
  quarantine_id uuid,
  uploaded_by uuid,
  uploaded_by_name varchar(200),
  uploaded_at timestamptz,
  blocked_by uuid,
  blocked_by_name varchar(200),
  blocked_at timestamptz NOT NULL DEFAULT now())$q$, s);
    EXECUTE format($q$CREATE TABLE IF NOT EXISTS %I.file_scan_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event varchar(12) NOT NULL CHECK (event IN ('uploaded', 'passed', 'cleaned', 'quarantined', 'refused', 'released', 'blocked', 'rechecked', 'matched')),
  area varchar(30),
  file_name varchar(255),
  sha256 char(64),
  quarantine_id uuid,
  actor_id uuid,
  actor_kind varchar(10),
  actor_name varchar(200),
  detail jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now())$q$, s);
    EXECUTE format($q$CREATE TABLE IF NOT EXISTS %I.file_fingerprints (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sha256 char(64) NOT NULL,
  area varchar(30) NOT NULL,
  ref_table varchar(40) NOT NULL,
  ref_id varchar(255) NOT NULL,
  file_name varchar(255),
  status varchar(10) NOT NULL DEFAULT 'ok' CHECK (status IN ('ok', 'held', 'blocked')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (ref_table, ref_id))$q$, s);
    EXECUTE format($q$CREATE INDEX IF NOT EXISTS idx_file_quarantine_status ON %I.file_quarantine(status, uploaded_at DESC)$q$, s);
    EXECUTE format($q$CREATE INDEX IF NOT EXISTS idx_file_quarantine_sha ON %I.file_quarantine(sha256)$q$, s);
    EXECUTE format($q$CREATE INDEX IF NOT EXISTS idx_file_scan_events_at ON %I.file_scan_events(created_at DESC)$q$, s);
    EXECUTE format($q$CREATE INDEX IF NOT EXISTS idx_file_fingerprints_sha ON %I.file_fingerprints(sha256)$q$, s);
    EXECUTE format('DROP TRIGGER IF EXISTS trg_file_scan_events_append_only ON %I.file_scan_events', s);
    EXECUTE format('CREATE TRIGGER trg_file_scan_events_append_only BEFORE UPDATE OR DELETE ON %I.file_scan_events FOR EACH ROW EXECUTE FUNCTION public.file_scan_events_append_only()', s);
    EXECUTE format('CREATE TABLE IF NOT EXISTS %I.schema_migrations (version integer PRIMARY KEY, name text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())', s);
    EXECUTE format('INSERT INTO %I.schema_migrations (version, name) VALUES (50, %L) ON CONFLICT (version) DO NOTHING', s, '050_file_security.sql');
    done := done + 1;
  END LOOP;
  SET search_path TO public;
  RAISE NOTICE '150 file security: applied in % schema(s); % skipped', done, skipped;
END $fan$;

CREATE TABLE IF NOT EXISTS public.schema_migrations (
  filename TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now(), executed BOOLEAN NOT NULL DEFAULT TRUE);
INSERT INTO public.schema_migrations (filename, executed) VALUES ('150_file_security.sql', TRUE)
ON CONFLICT (filename) DO NOTHING;
