-- Fills the demo chiropractic practice's current week with synthetic appointments for the calendar screenshot.
-- Replace the schema name with the newest 'Spine & Motion Chiropractic' tenant and the dates with the current week.
DO $$
DECLARE s text := 'tenant_bd30f0cfca8c45d0a3465dacd693673a'; prov uuid; pids uuid[] := '{}'; pid uuid; i int; d int; slot int;
  names text[][] := ARRAY[['Elena','Rossi'],['Jonas','Berg'],['Priya','Nair'],['Lucas','Dubois'],['Zara','Ahmed'],['Felix','Wagner'],['Nora','Quinn'],['Omar','Haddad']];
  types text[] := ARRAY['Initial chiropractic consultation','Chiropractic adjustment','Follow-up adjustment','Spinal assessment','Maintenance care visit'];
  times text[] := ARRAY['09:00','10:00','11:30','13:30','15:00','16:00'];
BEGIN
  SELECT u.id INTO prov FROM public.users u WHERE u.email LIKE 'chiro_doctor_%@demo.aureoncare.test' ORDER BY u.created_at DESC LIMIT 1;
  EXECUTE format('SELECT array_agg(id) FROM %I.patients', s) INTO pids;
  FOR i IN 1..8 LOOP
    pid := gen_random_uuid();
    EXECUTE format('INSERT INTO %I.patients (id, first_name, last_name, mrn, date_of_birth, gender, email) VALUES ($1,$2,$3,$4,$5,$6,$7)', s)
      USING pid, names[i][1], names[i][2], 'MRN-CHIRO-' || (2000 + i), (date '1970-01-01' + i * 1100), CASE WHEN i % 2 = 0 THEN 'male' ELSE 'female' END, lower(names[i][1]) || '.' || lower(names[i][2]) || '@example.com';
    pids := pids || pid;
  END LOOP;
  FOR d IN 0..4 LOOP
    FOR slot IN 1..6 LOOP
      IF (d + slot) % 4 = 3 THEN CONTINUE; END IF;
      EXECUTE format('INSERT INTO %I.appointments (id, patient_id, provider_id, appointment_type, status, start_time, end_time, duration_minutes, reason) VALUES (gen_random_uuid(),$1,$2,$3,$4,$5,$5 + interval ''30 minutes'',30,$6)', s)
        USING pids[1 + ((d * 6 + slot) % array_length(pids, 1))], prov, types[1 + ((d + slot) % 5)], CASE WHEN d < 1 THEN 'completed' ELSE 'scheduled' END,
              (date '2026-12-07' + d + times[slot]::time)::timestamp, 'Lower back pain';
    END LOOP;
  END LOOP;
END $$;
