-- DO NOT PASTE INTO THE SQL EDITOR. Tenant-runner file (npm run migrate:tenants). Global twin: 143.
-- SMS appointment reminders: the reminder log accepts the 'sms' channel.
DO $$ BEGIN
  IF to_regclass('reminder_deliveries') IS NOT NULL THEN
    ALTER TABLE reminder_deliveries DROP CONSTRAINT IF EXISTS reminder_deliveries_channel_check;
    ALTER TABLE reminder_deliveries ADD CONSTRAINT reminder_deliveries_channel_check CHECK (channel IN ('in_app', 'email', 'whatsapp', 'push', 'sms'));
  END IF;
END $$;
ALTER TABLE IF EXISTS notification_preferences ADD COLUMN IF NOT EXISTS opted_out_at timestamptz;
