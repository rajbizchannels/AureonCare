import test from 'node:test';
import assert from 'node:assert/strict';
import { audioType, formatTranscript, scribeInput, clock, draftToPlain } from '../src/lib/visitRecording.ts';

test('recorded files are sent with the type the server accepts', () => {
  assert.equal(audioType('file:///cache/rec-1.m4a'), 'audio/mp4');
  assert.equal(audioType('file:///cache/rec-1.3gp'), 'audio/3gpp');
  assert.equal(audioType('file:///cache/rec.webm?x=1'), 'audio/webm');
  assert.equal(audioType('file:///cache/rec'), 'audio/mp4');
});

test('speakers are labelled, merged and swappable; parts still uploading are skipped', () => {
  const parts = [{ utterances: [{ speaker: 0, text: 'Any pain?' }, { speaker: 1, text: 'A little.' }] }, null,
    { utterances: [{ speaker: 1, text: 'Mostly at night.' }] }];
  assert.equal(formatTranscript(parts), 'Clinician: Any pain?\nPatient: A little. Mostly at night.');
  assert.equal(formatTranscript(parts, true), 'Patient: Any pain?\nClinician: A little. Mostly at night.');
  assert.equal(formatTranscript([{ text: 'No labels here.' }]), 'No labels here.');
});

test('the scribe gets the transcript and the typed notes, labelled', () => {
  assert.equal(scribeInput('Clinician: Hi', ''), 'Visit transcript (clinician and patient):\nClinician: Hi');
  assert.equal(scribeInput('', ' BP 120/80 '), "Clinician's notes:\nBP 120/80");
  assert.equal(scribeInput('', ''), '');
});

test('clock and draft clean-up', () => {
  assert.equal(clock(0), '0:00');
  assert.equal(clock(185), '3:05');
  assert.equal(draftToPlain('## Subjective\n**Knee** pain\n\n\n\n* rest'), 'Subjective\nKnee pain\n\n- rest');
});
