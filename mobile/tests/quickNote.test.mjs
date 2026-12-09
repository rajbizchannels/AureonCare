import test from 'node:test';
import assert from 'node:assert/strict';
import { composeNote, hasDraft, NOTE_MAX } from '../src/lib/quickNote.ts';

test('a free note takes its first line as the title', () => {
  const n = composeNote('free', { text: '  BP 128/82, review in 2 weeks\nDiscussed diet  ' });
  assert.equal(n.ok, true);
  assert.equal(n.title, 'BP 128/82, review in 2 weeks');
  assert.equal(n.description, 'BP 128/82, review in 2 weeks\nDiscussed diet');
});

test('a SOAP note keeps only the sections filled in, labelled and in order', () => {
  const n = composeNote('soap', { soap: { p: 'Ibuprofen 400 mg', s: 'Knee pain 3 days', o: '', a: 'Sprain' } });
  assert.equal(n.ok, true);
  assert.equal(n.title, 'SOAP note');
  assert.equal(n.description, 'Subjective:\nKnee pain 3 days\n\nAssessment:\nSprain\n\nPlan:\nIbuprofen 400 mg');
});

test('an explicit title wins and long titles are cut', () => {
  assert.equal(composeNote('free', { text: 'x', title: 'Phone call' }).title, 'Phone call');
  assert.equal(composeNote('free', { text: 'x', title: 'a'.repeat(100) }).title.length, 78);
});

test('empty and over-long notes are refused', () => {
  assert.deepEqual(composeNote('free', { text: '   ' }), { ok: false, error: 'Write the note first.' });
  assert.equal(composeNote('soap', { soap: {} }).ok, false);
  assert.equal(composeNote('free', { text: 'a'.repeat(NOTE_MAX + 1) }).ok, false);
});

test('a draft is anything typed in the current mode', () => {
  assert.equal(hasDraft('free', { text: ' ' }), false);
  assert.equal(hasDraft('free', { text: 'x' }), true);
  assert.equal(hasDraft('soap', { soap: { a: 'y' } }), true);
  assert.equal(hasDraft('soap', { text: 'x', soap: {} }), false);
});
