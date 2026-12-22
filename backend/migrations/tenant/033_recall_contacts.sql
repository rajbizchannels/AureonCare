-- DO NOT PASTE INTO THE SQL EDITOR. Tenant-runner file (npm run migrate:tenants): it runs inside each
-- practice schema with unqualified names. For production, paste the matching global migration instead.
-- Recall contact log (global migration 128).
DO $$
BEGIN
  IF to_regclass('patient_recalls') IS NULL THEN
    RAISE NOTICE '033_recall_contacts: schema % lacks patient_recalls, skipped', current_schema();
    RETURN;
  END IF;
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
END $$;
