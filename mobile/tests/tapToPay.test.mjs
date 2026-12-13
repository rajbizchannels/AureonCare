import test from 'node:test';
import assert from 'node:assert/strict';
import { isTestToken, tapToPayMessage, wasCancelled } from '../src/lib/tapToPay.ts';

test('test-mode connection tokens use the simulated reader', () => {
  assert.equal(isTestToken('pst_test_abc'), true);
  assert.equal(isTestToken('pst_live_abc'), false);
  assert.equal(isTestToken(null), false);
});
test('a cancel is not an error', () => {
  assert.equal(wasCancelled({ code: 'Canceled' }), true);
  assert.equal(wasCancelled({ code: 'USER_ERROR.CANCELED' }), true);
  assert.match(tapToPayMessage({ code: 'Canceled' }), /Nothing was charged/);
});
test('messages staff can act on', () => {
  assert.match(tapToPayMessage({ code: 'TapToPayUnsupportedDevice' }), /can’t take Tap to Pay/);
  assert.match(tapToPayMessage({ code: 'NfcDisabled' }), /NFC/);
  assert.match(tapToPayMessage({ code: 'CardReadTimedOut', message: 'Timed out' }), /Timed out/);
  assert.equal(tapToPayMessage({ code: 'Odd', message: 'Something' }), 'Something');
  assert.equal(tapToPayMessage(null), 'Tap to Pay could not take the payment.');
});
