-- Migration 149: repair sample data in practices created before sample accounts existed.
--
-- New practices get sample data that is kept in step (services/sampleData.js): every sample patient
-- has an account with the same id (no password, so nobody can sign in as them), and the sample
-- appointments belong to a sample clinician, "Sam Sample", with a provider record and a membership.
-- Practices created earlier have sample patients with no account and appointments with no clinician.
-- This adds what is missing. It touches only sample records (mrn SAMPLE-…, appointments noted
-- [Sample data]) and never anything a practice entered itself.
--
-- Needs migration 130 (users.is_sample). Safe to paste into the Supabase SQL editor as postgres, and
-- to re-run (it adds only what is still missing).

SET search_path TO public;

DO $fix$
DECLARE
  t record; has_sample boolean; tag text; clin uuid; clin_email text; n_acc int; n_appt int; total_acc int := 0; total_appt int := 0; done int := 0;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'users' AND column_name = 'is_sample') THEN
    RAISE NOTICE '149: users.is_sample is missing — run migration 130 first'; RETURN;
  END IF;
  FOR t IN SELECT tn.practice_id, tn.schema_name FROM control.tenants tn
            WHERE tn.schema_name IS NOT NULL AND to_regclass(format('%I.patients', tn.schema_name)) IS NOT NULL ORDER BY 2 LOOP
    EXECUTE format('SELECT EXISTS (SELECT 1 FROM %I.patients WHERE mrn LIKE %L)', t.schema_name, 'SAMPLE-%') INTO has_sample;
    CONTINUE WHEN NOT has_sample;
    tag := lower(substr(regexp_replace(t.practice_id::text, '[^0-9a-fA-F]', '', 'g'), 1, 8));

    -- 1. Sample patients: give each a unique sample email (this practice's tag) where theirs is
    --    missing or used by another account, then an account with the same id.
    EXECUTE format($q$UPDATE %I.patients p
        SET email = 'sample.' || lower(regexp_replace(p.mrn, '[^A-Za-z0-9]', '', 'g')) || '.' || %L || '@example.com'
      WHERE p.mrn LIKE 'SAMPLE-%%'
        AND NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = p.id)
        AND (p.email IS NULL OR p.email = '' OR EXISTS (SELECT 1 FROM public.users u WHERE lower(u.email) = lower(p.email)))$q$, t.schema_name, tag);
    EXECUTE format($q$INSERT INTO public.users (id, email, first_name, last_name, role, status, practice_id, date_of_birth, gender, phone, is_sample, created_at)
      SELECT p.id, p.email, p.first_name, p.last_name, 'patient', 'active', %L::uuid, p.date_of_birth, p.gender, p.phone, true, now()
        FROM %I.patients p
       WHERE p.mrn LIKE 'SAMPLE-%%' AND p.email IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = p.id OR lower(u.email) = lower(p.email))$q$, t.practice_id, t.schema_name);
    GET DIAGNOSTICS n_acc = ROW_COUNT;

    -- 2. The sample clinician, with a provider record and the sample appointments.
    clin_email := 'sample.clinician.' || tag || '@example.com';
    SELECT id INTO clin FROM public.users WHERE lower(email) = lower(clin_email);
    IF clin IS NULL THEN
      INSERT INTO public.users (id, email, first_name, last_name, role, status, practice_id, specialty, is_sample, created_at)
      VALUES (gen_random_uuid(), clin_email, 'Sam', 'Sample', 'doctor', 'active', t.practice_id, 'General Practice', true, now())
      RETURNING id INTO clin;
    END IF;
    INSERT INTO public.providers (id, first_name, last_name, specialization, email, created_at, updated_at)
    VALUES (clin, 'Sam', 'Sample', 'General Practice', clin_email, now(), now()) ON CONFLICT (id) DO NOTHING;
    EXECUTE format('UPDATE %I.appointments SET provider_id = $1 WHERE notes = %L AND provider_id IS NULL', t.schema_name, '[Sample data]') USING clin;
    GET DIAGNOSTICS n_appt = ROW_COUNT;

    -- 3. Memberships (the users trigger adds them; this covers rows made before it existed).
    INSERT INTO public.memberships (user_id, practice_id, role)
    SELECT u.id, t.practice_id, u.role FROM public.users u
     WHERE u.is_sample AND u.practice_id = t.practice_id
    ON CONFLICT (user_id, practice_id) DO NOTHING;

    total_acc := total_acc + n_acc; total_appt := total_appt + n_appt; done := done + 1;
  END LOOP;
  RAISE NOTICE '149 sample data repair: % practice(s); % sample account(s) added; % sample appointment(s) given the sample clinician', done, total_acc, total_appt;
END $fix$;

CREATE TABLE IF NOT EXISTS public.schema_migrations (
  filename TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now(), executed BOOLEAN NOT NULL DEFAULT TRUE);
INSERT INTO public.schema_migrations (filename, executed) VALUES ('149_sample_data_repair.sql', TRUE)
ON CONFLICT (filename) DO NOTHING;
