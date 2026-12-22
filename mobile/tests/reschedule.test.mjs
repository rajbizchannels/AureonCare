import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canPatientReschedule, groupByPartOfDay, movedAppointment, offerableSlots, rescheduleDays, slotStartForApi,
} from '../src/lib/reschedule.ts';

const now = new Date(2026, 11, 9, 9, 0, 0).getTime();

test('slotStartForApi keeps the wall-clock time and swaps T for a space', () => {
  assert.equal(slotStartForApi('2026-12-14T10:30:00'), '2026-12-14 10:30:00');
  assert.equal(slotStartForApi('2026-12-14T10:30'), '2026-12-14 10:30:00');
  assert.equal(slotStartForApi('2026-12-14 08:05:00'), '2026-12-14 08:05:00');
  assert.equal(slotStartForApi('tomorrow'), null);
  assert.equal(slotStartForApi(''), null);
});

test('reschedule is offered only for a future open visit with a clinician', () => {
  const visit = { id: '1', status: 'scheduled', start_time: '2026-12-12 10:00:00', provider_id: 'p1' };
  assert.equal(canPatientReschedule(visit, now), true);
  assert.equal(canPatientReschedule({ ...visit, provider_id: null }, now), false);
  assert.equal(canPatientReschedule({ ...visit, status: 'cancelled' }, now), false);
  assert.equal(canPatientReschedule({ ...visit, start_time: '2026-12-08 10:00:00' }, now), false);
});

test('rescheduleDays starts today on the local calendar and spans the horizon', () => {
  const days = rescheduleDays(new Date(2026, 11, 30, 23, 30), 4);
  assert.deepEqual(days, ['2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02']);
});

test('offerableSlots drops taken slots and the current time, sorted', () => {
  const slots = [
    { startTime: '2026-12-14T11:00:00', endTime: '2026-12-14T11:30:00', available: true },
    { startTime: '2026-12-14T09:00:00', endTime: '2026-12-14T09:30:00', available: true },
    { startTime: '2026-12-14T10:00:00', endTime: '2026-12-14T10:30:00', available: false },
    { startTime: '2026-12-14T10:30:00', endTime: '2026-12-14T11:00:00', available: true },
  ];
  const out = offerableSlots(slots, '2026-12-14 10:30:00');
  assert.deepEqual(out.map((s) => s.startTime), ['2026-12-14T09:00:00', '2026-12-14T11:00:00']);
});

test('groupByPartOfDay splits at noon and 5pm', () => {
  const groups = groupByPartOfDay([
    { startTime: '2026-12-14T09:00:00' },
    { startTime: '2026-12-14T12:00:00' },
    { startTime: '2026-12-14T16:30:00' },
    { startTime: '2026-12-14T17:00:00' },
  ]);
  assert.deepEqual(groups.map((g) => [g.label, g.slots.length]), [['Morning', 1], ['Afternoon', 2], ['Evening', 1]]);
});

test('movedAppointment keeps joined fields the server row lacks', () => {
  const before = { id: '7', start_time: '2026-12-12 10:00:00', provider: { first_name: 'Jordan' } };
  const after = { id: '7', start_time: '2026-12-14 09:00:00', provider: undefined, previous_start_time: '2026-12-12 10:00:00' };
  const moved = movedAppointment(before, after);
  assert.equal(moved.start_time, '2026-12-14 09:00:00');
  assert.deepEqual(moved.provider, { first_name: 'Jordan' });
});
