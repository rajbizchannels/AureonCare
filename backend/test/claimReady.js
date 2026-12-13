/**
 * Test helper: give a practice and a patient the details a real 837 needs (services/claimFiles.js
 * refuses to make any up): practice NPI, EIN and address; patient address, DOB, member ID and payer ID.
 */
module.exports = async function claimReady(pool, { schema, practiceId, patientId, payer = 'Stub Health', payerId = '60054', memberId = 'MBR123' }) {
  await pool.query(`UPDATE public.practices SET npi = COALESCE(npi, '1234567893'), tax_id = '12-3456789', address = $2 WHERE id::text = $1::text`,
    [practiceId, JSON.stringify({ street: '1 Clinic Way', city: 'Austin', state: 'TX', zip: '78701-1234' })]);
  await pool.query(`UPDATE ${schema}.patients SET insurance = $2, insurance_id = $3, insurance_info = COALESCE(insurance_info, '{}'::jsonb) || $4::jsonb,
      address = COALESCE(NULLIF(address, ''), '5 Oak St'), city = COALESCE(NULLIF(city, ''), 'Austin'), state = COALESCE(NULLIF(state, ''), 'TX'),
      zip = COALESCE(NULLIF(zip, ''), '78702'), date_of_birth = COALESCE(date_of_birth, '1985-03-04'), gender = COALESCE(gender, 'female')
    WHERE id::text = $1::text`, [patientId, payer, memberId, JSON.stringify({ payer_id: payerId })]);
};
