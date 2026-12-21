-- DO NOT PASTE INTO THE SQL EDITOR. Tenant-runner file (npm run migrate:tenants). Global twin: 153.
-- Shared group notes: one note per group session, each member's own part, filed into each chart on signing.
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
