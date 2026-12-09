import test from 'node:test';
import assert from 'node:assert/strict';
import { isExpoPushToken, platformName, pushTarget, shouldRegister } from '../src/lib/push.ts';

test('a message push opens Messages on that thread, for staff and patients', () => {
  assert.deepEqual(pushTarget({ type: 'message', threadId: 't1' }, 'doctor'), { kind: 'tab', screen: 'Messages', params: { threadId: 't1' } });
  assert.deepEqual(pushTarget({ type: 'message', threadId: 't1' }, 'patient'), { kind: 'tab', screen: 'Messages', params: { threadId: 't1' } });
});

test('an appointment push opens Visits for a patient and Schedule for staff', () => {
  assert.equal(pushTarget({ type: 'appointment', appointmentId: 'a1' }, 'patient').screen, 'Visits');
  assert.equal(pushTarget({ type: 'appointment', appointmentId: 'a1' }, 'receptionist').screen, 'Schedule');
  assert.deepEqual(pushTarget({ type: 'appointment' }, 'doctor').params, undefined);
});

test('anything else, or no data, opens Notifications', () => {
  assert.deepEqual(pushTarget({ type: 'payment' }, 'patient'), { kind: 'stack', screen: 'Notifications' });
  assert.deepEqual(pushTarget(null, 'doctor'), { kind: 'stack', screen: 'Notifications' });
  assert.deepEqual(pushTarget(undefined, undefined), { kind: 'stack', screen: 'Notifications' });
});

test('only Expo push tokens are sent to the server', () => {
  assert.equal(isExpoPushToken('ExponentPushToken[abcdefghij1234]'), true);
  assert.equal(isExpoPushToken('ExpoPushToken[abcdefghij_-12]'), true);
  assert.equal(isExpoPushToken('abc'), false);
  assert.equal(isExpoPushToken(null), false);
});

test('register only when on and the token is new', () => {
  assert.equal(shouldRegister(null, null, 'ExponentPushToken[x]'), true);
  assert.equal(shouldRegister(null, 'ExponentPushToken[x]', 'ExponentPushToken[x]'), false);
  assert.equal(shouldRegister(null, 'ExponentPushToken[old]', 'ExponentPushToken[new]'), true);
  assert.equal(shouldRegister('off', null, 'ExponentPushToken[x]'), false);
  assert.equal(shouldRegister(null, null, null), false);
});

test('platform names the server accepts', () => {
  assert.equal(platformName('ios'), 'ios');
  assert.equal(platformName('android'), 'android');
  assert.equal(platformName('windows'), 'unknown');
});
