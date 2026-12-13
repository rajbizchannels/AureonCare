import test from 'node:test';
import assert from 'node:assert/strict';
import { tableFor, rawId, canMarkPart2, protectedSet, entryKey, canSendEuErx, erxPrompt, cleanBody } from '../src/lib/entryActions.ts';

test('chart kinds map to the Part 2 tables the server accepts', () => {
  assert.equal(tableFor('medication'), 'prescriptions');
  assert.equal(tableFor('diagnosis'), 'diagnosis');
  assert.equal(tableFor('lab'), 'lab_orders');
  assert.equal(tableFor('document'), 'medical_records');
  assert.equal(tableFor('visit'), null);
});

test('timeline ids lose their prefix', () => {
  assert.equal(rawId('rx-42'), '42');
  assert.equal(rawId('doc-3f2a-uuid'), '3f2a-uuid');
  assert.equal(rawId('dx-7'), '7');
});

test('only clinicians and admins mark Part 2, as on the server', () => {
  for (const r of ['doctor', 'nurse', 'admin', 'therapist', 'psychologist', 'counsellor']) assert.ok(canMarkPart2(r));
  for (const r of ['receptionist', 'billing', 'patient', undefined, null]) assert.equal(canMarkPart2(r), false);
});

test('protected entries flatten to table:id keys', () => {
  const set = protectedSet({
    prescriptions: [{ id: '1', part2_protected: true }, { id: '2', part2_protected: false }],
    diagnosis: [{ id: 9, part2_protected: true }],
  });
  assert.ok(set.has(entryKey('prescriptions', '1')));
  assert.ok(!set.has(entryKey('prescriptions', '2')));
  assert.ok(set.has(entryKey('diagnosis', 9)));
  assert.equal(protectedSet(null).size, 0);
});

test('sending needs an available and switched-on service', () => {
  assert.equal(canSendEuErx({ available: true, enabled: true }), true);
  assert.equal(canSendEuErx({ available: true, enabled: false }), false);
  assert.equal(canSendEuErx({ available: false }), false);
  assert.equal(canSendEuErx(null), false);
});

test('a 422 from the service becomes the one field to ask for', () => {
  const p = erxPrompt({ code: 'patient_id_missing', label: 'NHS number', example: '9434765919', error: "Enter the patient's NHS number." });
  assert.deepEqual(p, { field: 'patientNationalId', label: 'NHS number', example: '9434765919', message: "Enter the patient's NHS number.", invalid: false });
  assert.equal(erxPrompt({ code: 'prescriber_id_invalid', label: 'LANR' }).field, 'prescriberId');
  assert.equal(erxPrompt({ code: 'prescriber_id_invalid', label: 'LANR' }).invalid, true);
  assert.equal(erxPrompt({ code: 'product_code_missing', label: 'dm+d code' }).field, 'productCode');
  assert.equal(erxPrompt({ code: 'not_configured' }), null);
  assert.equal(erxPrompt(undefined), null);
});

test('only filled-in answers are sent', () => {
  assert.deepEqual(cleanBody({ patientNationalId: ' 943 ', prescriberId: '', productCode: undefined }), { patientNationalId: '943' });
});
