import test from 'node:test';
import assert from 'node:assert/strict';
import { blankConsent, consentMeta, consentProblem, consentStatus, consentTitle, basisText } from '../src/lib/part2.ts';

const today = '2026-12-13';

test('a TPO draft needs scope, an end, the agreement and the patient\'s own name', () => {
  const d = { ...blankConsent(), information_scope: '' , signed_by_name: 'Sam Recovery' };
  assert.match(consentProblem(d, true, 'Sam Recovery', today), /what may be shared/);
  const ok = { ...d, information_scope: 'My diagnoses' };
  assert.equal(consentProblem(ok, true, 'Sam Recovery', today), null);
  assert.match(consentProblem(ok, false, 'Sam Recovery', today), /agree/);
  assert.match(consentProblem({ ...ok, signed_by_name: 'Someone Else' }, true, 'Sam Recovery', today), /exactly/);
  assert.equal(consentProblem({ ...ok, signed_by_name: '  sam   RECOVERY ' }, true, 'Sam Recovery', today), null);
  assert.match(consentProblem({ ...ok, expiry_event: '', expires_on: '' }, true, 'Sam Recovery', today), /ends/);
  assert.match(consentProblem({ ...ok, expires_on: '2026-01-01' }, true, 'Sam Recovery', today), /today or later/);
});

test('a named-recipient consent needs the recipient and purpose', () => {
  const d = { ...blankConsent(), consent_type: 'specific', information_scope: 'x', signed_by_name: 'A B' };
  assert.match(consentProblem(d, true, 'A B', today), /receive/);
  assert.match(consentProblem({ ...d, recipient: 'EAP' }, true, 'A B', today), /for/);
  assert.equal(consentProblem({ ...d, recipient: 'EAP', purpose: 'Return to work' }, true, 'A B', today), null);
});

test('consents and disclosures read the way the portal words them', () => {
  const c = { id: '1', consentType: 'tpo', recipient: null, purpose: null, informationScope: 'All SUD records', expiresOn: null, expiryEvent: 'End of treatment', signedAt: '2026-12-01T10:00:00Z', revokedAt: null, active: true };
  assert.equal(consentTitle(c), 'Treatment, payment and health care operations');
  assert.equal(consentMeta(c), 'All SUD records · given 2026-12-01 · until End of treatment');
  assert.equal(consentStatus(c), 'active');
  assert.equal(consentStatus({ ...c, active: false, revokedAt: '2026-12-02' }), 'revoked');
  assert.equal(consentStatus({ ...c, active: false }), 'expired');
  assert.equal(consentTitle({ consentType: 'specific', recipient: 'EAP', purpose: 'Return to work' }), 'EAP: Return to work');
  assert.equal(basisText('medical_emergency'), 'in a medical emergency');
});
