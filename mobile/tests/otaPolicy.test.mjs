import test from 'node:test';
import assert from 'node:assert/strict';
import { shouldCheck, OTA_MIN_GAP_MS } from '../src/lib/otaPolicy.ts';

test('never in development or when updates are off', () => {
  assert.equal(shouldCheck({ enabled: true, isDev: true, lastCheckedAt: null, now: 0 }), false);
  assert.equal(shouldCheck({ enabled: false, isDev: false, lastCheckedAt: null, now: 0 }), false);
});
test('on launch, then not again within the gap', () => {
  assert.equal(shouldCheck({ enabled: true, isDev: false, lastCheckedAt: null, now: 1000 }), true);
  assert.equal(shouldCheck({ enabled: true, isDev: false, lastCheckedAt: 1000, now: 1000 + OTA_MIN_GAP_MS - 1 }), false);
  assert.equal(shouldCheck({ enabled: true, isDev: false, lastCheckedAt: 1000, now: 1000 + OTA_MIN_GAP_MS }), true);
});
