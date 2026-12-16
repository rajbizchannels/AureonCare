-- DO NOT PASTE INTO THE SQL EDITOR. Tenant-runner file (npm run migrate:tenants). Global twin: 150.
-- Upload scanning: settings, quarantine, permanent blocklist, append-only activity log, stored-file fingerprints.
CREATE TABLE IF NOT EXISTS file_scan_settings (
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
  updated_at timestamptz NOT NULL DEFAULT now());
ALTER TABLE file_scan_settings ADD COLUMN IF NOT EXISTS community_rules_enabled boolean NOT NULL DEFAULT true;
CREATE TABLE IF NOT EXISTS file_quarantine (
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
  review_note text);
CREATE TABLE IF NOT EXISTS file_blocklist (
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
  blocked_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS file_scan_events (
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
  created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS file_fingerprints (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sha256 char(64) NOT NULL,
  area varchar(30) NOT NULL,
  ref_table varchar(40) NOT NULL,
  ref_id varchar(255) NOT NULL,
  file_name varchar(255),
  status varchar(10) NOT NULL DEFAULT 'ok' CHECK (status IN ('ok', 'held', 'blocked')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (ref_table, ref_id));
CREATE INDEX IF NOT EXISTS idx_file_quarantine_status ON file_quarantine(status, uploaded_at DESC);
CREATE INDEX IF NOT EXISTS idx_file_quarantine_sha ON file_quarantine(sha256);
CREATE INDEX IF NOT EXISTS idx_file_scan_events_at ON file_scan_events(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_file_fingerprints_sha ON file_fingerprints(sha256);
-- Append-only: the shared trigger function lives in public (created by global migration 150).
DO $t$ BEGIN
  IF to_regprocedure('public.file_scan_events_append_only()') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS trg_file_scan_events_append_only ON file_scan_events;
    CREATE TRIGGER trg_file_scan_events_append_only BEFORE UPDATE OR DELETE ON file_scan_events
      FOR EACH ROW EXECUTE FUNCTION public.file_scan_events_append_only();
  END IF;
END $t$;
