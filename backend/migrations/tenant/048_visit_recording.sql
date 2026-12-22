-- DO NOT PASTE INTO THE SQL EDITOR. Tenant-runner file (npm run migrate:tenants). Global twin: 146.
-- Visit recording: the patient's consent to record, and a log of each transcription (no audio, no text).
CREATE TABLE IF NOT EXISTS recording_consents (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id     uuid NOT NULL,
  appointment_id uuid,
  method         varchar(12) NOT NULL CHECK (method IN ('verbal', 'written', 'portal')),
  given_by       varchar(12) NOT NULL DEFAULT 'patient' CHECK (given_by IN ('patient', 'guardian', 'representative')),
  recorded_by    uuid,
  created_at     timestamptz NOT NULL DEFAULT now(),
  withdrawn_at   timestamptz
);
CREATE INDEX IF NOT EXISTS idx_recording_consents_patient ON recording_consents(patient_id, created_at DESC);
CREATE TABLE IF NOT EXISTS scribe_transcriptions (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  consent_id  uuid NOT NULL,
  patient_id  uuid NOT NULL,
  user_id     uuid,
  provider    varchar(20) NOT NULL,
  segment     integer NOT NULL DEFAULT 0,
  bytes       integer,
  seconds     numeric(8,1),
  status      varchar(10) NOT NULL DEFAULT 'ok' CHECK (status IN ('ok', 'failed')),
  error       text,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_scribe_transcriptions_consent ON scribe_transcriptions(consent_id, segment);
