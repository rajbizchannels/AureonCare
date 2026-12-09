import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultReader, keepPolling, POLL_LIMIT_MS, readerAmount, readerMessage } from '../src/lib/cardReader.ts';

const readers = [
  { id: 'tmr_a', label: 'Back room', online: false },
  { id: 'tmr_b', label: 'Front desk', online: true },
  { id: 'tmr_c', label: 'Room 2', online: true },
];

test('the last reader used is preselected while it is online', () => {
  assert.equal(defaultReader(readers, 'tmr_c'), 'tmr_c');
  assert.equal(defaultReader(readers, 'tmr_a'), 'tmr_b');
  assert.equal(defaultReader(readers), 'tmr_b');
  assert.equal(defaultReader([{ id: 'x', label: 'x', online: false }]), null);
  assert.equal(defaultReader(null), null);
});

test('an empty amount takes the whole balance; more than owed is refused', () => {
  assert.deepEqual(readerAmount('', 90), { ok: true, amount: 90 });
  assert.deepEqual(readerAmount(' 40,5 ', 90), { ok: true, amount: 40.5 });
  assert.equal(readerAmount('95', 90).ok, false);
  assert.equal(readerAmount('0', 90).ok, false);
  assert.equal(readerAmount('12.345', 90).ok, false);
  assert.equal(readerAmount('abc', 90).ok, false);
  assert.equal(readerAmount('', 0).ok, false);
});

test('polling stops once the payment settles or after the time limit', () => {
  assert.equal(keepPolling('waiting', 0, 1000), true);
  assert.equal(keepPolling('waiting', 0, POLL_LIMIT_MS + 1), false);
  assert.equal(keepPolling('paid', 0, 1000), false);
  assert.equal(keepPolling(null, 0, 1000), false);
});

test('messages say what happened and name the reader', () => {
  assert.match(readerMessage('waiting', 'Front desk'), /Front desk/);
  assert.match(readerMessage('failed', 'x', 'Card declined'), /Card declined/);
  assert.match(readerMessage('cancelled', 'x'), /Nothing was charged/);
});
