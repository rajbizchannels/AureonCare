import test from 'node:test';
import assert from 'node:assert/strict';
import { classAction, dayOfPlan, mealLabel } from '../src/lib/programmes.ts';

test('class actions follow my place and the spots left', () => {
  assert.equal(classAction({ myStatus: null, spotsLeft: 3, allowWaitlist: true }), 'join');
  assert.equal(classAction({ myStatus: 'cancelled', spotsLeft: 1, allowWaitlist: false }), 'join');
  assert.equal(classAction({ myStatus: null, spotsLeft: 0, allowWaitlist: true }), 'waitlist');
  assert.equal(classAction({ myStatus: null, spotsLeft: 0, allowWaitlist: false }), 'full');
  assert.equal(classAction({ myStatus: 'booked', spotsLeft: 0, allowWaitlist: false }), 'leave');
  assert.equal(classAction({ myStatus: 'waitlisted', spotsLeft: 0, allowWaitlist: true }), 'leave-waitlist');
});

test('a plan day lists meals in order, with every-day lines included', () => {
  const items = [
    { id: '1', meal: 'dinner', day_number: 2, name: 'Fish' },
    { id: '2', meal: 'breakfast', day_number: 0, name: 'Oats' },
    { id: '3', meal: 'lunch', day_number: 1, name: 'Soup' },
    { id: '4', meal: 'dinner', day_number: 1, name: 'Pasta' },
  ];
  const day1 = dayOfPlan(items, 1);
  assert.deepEqual(day1.map((g) => g.meal), ['breakfast', 'lunch', 'dinner']);
  assert.deepEqual(day1[2].items.map((i) => i.name), ['Pasta']);
  const day2 = dayOfPlan(items, 2);
  assert.deepEqual(day2.map((g) => [g.meal, g.items.map((i) => i.name)]), [['breakfast', ['Oats']], ['dinner', ['Fish']]]);
  assert.deepEqual(dayOfPlan([], 1), []);
});

test('meal labels read as words', () => {
  assert.equal(mealLabel('afternoon_snack'), 'Afternoon snack');
  assert.equal(mealLabel('lunch'), 'Lunch');
});
