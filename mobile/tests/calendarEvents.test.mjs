import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCalendarEvent, calendarEligible, endOf, eventFingerprint, initials, linkKey, parseLinks, planCalendarSync,
} from '../src/lib/calendarEvents.ts';

const appt = (extra = {}) => ({
  id: 'a1', start_time: '2026-12-14 10:00:00', end_time: '2026-12-14 10:45:00', status: 'scheduled',
  appointment_type: 'Follow-up', reason: 'Knee pain after a fall', notes: 'Clinical note', meeting_url: null,
  provider: { first_name: 'Jordan', last_name: 'Lee' }, patient: 'Robin Demo', ...extra,
});

test('initials only, for any name shape', () => {
  assert.equal(initials('Robin Demo'), 'R.D.');
  assert.equal(initials('mary-jane van dyke'), 'M.J.V.D.');
  assert.equal(initials('  '), '');
  assert.equal(initials(null), '');
});

test('a patient event names the clinician and visit type, never the reason', () => {
  const e = buildCalendarEvent(appt({ meeting_url: 'https://meet.example.com/abc' }), { audience: 'patient', practiceName: 'Demo Practice' });
  assert.equal(e.title, 'Follow-up with Jordan Lee');
  assert.equal(e.startDate.getHours(), 10);
  assert.equal(e.endDate.getMinutes(), 45);
  assert.equal(e.location, 'Video visit');
  assert.equal(e.url, 'https://meet.example.com/abc');
  assert.match(e.notes, /Demo Practice/);
  assert.match(e.notes, /Join the video visit: https:\/\/meet\.example\.com\/abc/);
  assert.doesNotMatch(JSON.stringify(e), /Knee|Clinical note/);
});

test('a staff event carries initials only and nothing clinical', () => {
  const e = buildCalendarEvent(appt({ meeting_url: 'https://meet.example.com/x' }), { audience: 'staff', place: 'Main site' });
  assert.equal(e.title, 'Visit: R.D.');
  assert.equal(e.location, 'Main site / video');
  const all = JSON.stringify(e);
  for (const leak of ['Robin', 'Demo', 'Knee', 'Follow-up', 'Clinical note']) assert.ok(!all.includes(leak), leak);
  assert.match(e.notes, /Video link: https:\/\/meet\.example\.com\/x/);
  assert.equal(buildCalendarEvent(appt({ patient: null }), { audience: 'staff' }).title, 'Patient visit');
});

test('location falls back to the site, then the practice; unsafe links are dropped', () => {
  assert.equal(buildCalendarEvent(appt(), { audience: 'patient', practiceName: 'Demo Practice' }).location, 'Demo Practice');
  assert.equal(buildCalendarEvent(appt(), { audience: 'patient', place: 'North site', practiceName: 'Demo Practice' }).location, 'North site');
  const e = buildCalendarEvent(appt({ meeting_url: 'javascript:alert(1)' }), { audience: 'patient' });
  assert.equal(e.url, undefined);
  assert.equal(e.location, '');
});

test('end time: the row, else the duration, else 30 minutes', () => {
  const start = new Date(2026, 11, 14, 10, 0);
  assert.equal(endOf(appt({ end_time: null, duration_minutes: 50 }), start).getMinutes(), 50);
  assert.equal(endOf(appt({ end_time: null }), start).getMinutes(), 30);
  assert.equal(endOf(appt({ end_time: '2026-12-14 09:00:00' }), start).getMinutes(), 30, 'an end before the start is ignored');
  assert.equal(buildCalendarEvent(appt({ start_time: 'nonsense' }), { audience: 'patient' }), null);
});

test('dedupe: create once, then nothing, then update when the time moves', () => {
  const first = buildCalendarEvent(appt(), { audience: 'patient' });
  assert.equal(planCalendarSync(undefined, first), 'create');
  const link = { eventId: 'ev-1', calendarId: 'cal', fingerprint: eventFingerprint(first), start: first.startDate.getTime() };
  assert.equal(planCalendarSync(link, buildCalendarEvent(appt(), { audience: 'patient' })), 'none');
  const moved = buildCalendarEvent(appt({ start_time: '2026-12-15 11:00:00', end_time: '2026-12-15 11:45:00' }), { audience: 'patient' });
  assert.equal(planCalendarSync(link, moved), 'update');
  const newLink = buildCalendarEvent(appt({ meeting_url: 'https://meet.example.com/new' }), { audience: 'patient' });
  assert.equal(planCalendarSync(link, newLink), 'update');
  assert.equal(planCalendarSync({ ...link, eventId: '' }, first), 'create');
});

test('links are scoped per account and survive bad storage', () => {
  assert.notEqual(linkKey('https://a|u1', 'a1'), linkKey('https://a|u2', 'a1'));
  assert.deepEqual(parseLinks(null), {});
  assert.deepEqual(parseLinks('not json'), {});
  assert.deepEqual(parseLinks('[1,2]'), {});
  const ok = parseLinks(JSON.stringify({ k: { eventId: 'e', calendarId: 'c', fingerprint: 'f', start: 5 }, bad: { eventId: 3 } }));
  assert.deepEqual(Object.keys(ok), ['k']);
});

test('only visits that are still to happen are offered', () => {
  const now = new Date(2026, 11, 14, 9, 0).getTime();
  assert.equal(calendarEligible(appt(), now), true);
  assert.equal(calendarEligible(appt({ status: 'cancelled' }), now), false);
  assert.equal(calendarEligible(appt({ status: 'completed' }), now), false);
  assert.equal(calendarEligible(appt(), new Date(2026, 11, 14, 11, 0).getTime()), false);
});
