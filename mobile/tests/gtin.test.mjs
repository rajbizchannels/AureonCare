import test from 'node:test';
import assert from 'node:assert/strict';
import { normaliseGtin } from '../src/lib/foodDiary.ts';

test('EAN-13 with a good check digit pads to 14', () => {
  assert.equal(normaliseGtin('5000159484695'), '05000159484695');
});
test('a wrong check digit is a misread', () => {
  assert.equal(normaliseGtin('5000159484696'), null);
});
test('UPC-A and EAN-8', () => {
  assert.equal(normaliseGtin('036000291452'), '00036000291452');
  assert.equal(normaliseGtin('96385074'), '00000096385074');
});
test('UPC-E expands to UPC-A', () => {
  // 0 425261 4 -> UPC-A 042100005264
  assert.equal(normaliseGtin('04252614', 'upc_e'), '00042100005264');
});
test('junk and wrong lengths', () => {
  assert.equal(normaliseGtin(''), null);
  assert.equal(normaliseGtin('12345'), null);
});
