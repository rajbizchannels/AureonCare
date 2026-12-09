import test from 'node:test';
import assert from 'node:assert/strict';
import {
  blankDraft, byMeal, dayTotals, draftBody, draftProblem, entryDetail, fitWithin, mealLabel, progress, shiftDay,
} from '../src/lib/foodDiary.ts';

const entry = (id, extra = {}) => ({
  id, entry_date: '2026-12-09', meal: 'breakfast', entry_time: null, food_source: 'catalogue', name: 'Oats',
  quantity_g: 60, serving_note: null, kcal: 230, protein_g: 8, carbs_g: 40, fat_g: 4.2, fibre_g: 6, notes: null,
  has_photo: false, logged_by: 'patient', created_at: '2026-12-09T08:00:00Z', ...extra,
});

test('day totals add up only that day, and count lines without nutrients', () => {
  const rows = [
    entry('a'),
    entry('b', { meal: 'lunch', kcal: 310.5, protein_g: 18.25, carbs_g: 30, fat_g: 9, fibre_g: 7.1 }),
    entry('c', { meal: 'dinner', food_source: 'free', kcal: null, protein_g: null, carbs_g: null, fat_g: null, fibre_g: null }),
    entry('d', { entry_date: '2026-12-08', kcal: 999 }),
  ];
  const t = dayTotals(rows, '2026-12-09');
  assert.equal(t.entries, 3);
  assert.equal(t.kcal, 540.5);
  assert.equal(t.protein_g, 26.3);
  assert.equal(t.fat_g, 13.2);
  assert.equal(t.fibre_g, 13.1);
  assert.equal(t.unknown, 1);
  assert.deepEqual(dayTotals([], '2026-12-09'), { entries: 0, kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0, fibre_g: 0, unknown: 0 });
});

test('totals accept numeric strings from the API', () => {
  const t = dayTotals([entry('a', { kcal: '120.4', protein_g: '3' })], '2026-12-09');
  assert.equal(t.kcal, 120.4);
  assert.equal(t.protein_g, 3);
});

test('progress against a target', () => {
  assert.deepEqual(progress(950, 1900), { fraction: 0.5, over: false });
  assert.deepEqual(progress(2100, 1900), { fraction: 1, over: true });
  assert.equal(progress(1950, 1900).over, false, 'within 5% is not "over"');
  assert.equal(progress(100, null), null);
  assert.equal(progress(100, 0), null);
});

test('entries grouped by meal, in order, with empty meals kept', () => {
  const groups = byMeal([entry('a', { meal: 'dinner' }), entry('b'), entry('x', { meal: 'brunch' })], '2026-12-09');
  assert.deepEqual(groups.map((g) => g.meal), ['breakfast', 'morning_snack', 'lunch', 'afternoon_snack', 'dinner', 'evening_snack', 'brunch']);
  assert.equal(groups[0].entries[0].id, 'b');
  assert.equal(groups[4].entries[0].id, 'a');
  assert.equal(mealLabel('afternoon_snack'), 'Afternoon snack');
  assert.equal(mealLabel('brunch'), 'Brunch');
});

test('a new entry: picked food by servings or grams, or free text', () => {
  const food = { source: 'catalogue', id: 42, name: 'Porridge oats', serving_label: '1 bowl' };
  assert.deepEqual(draftBody({ ...blankDraft('lunch'), picked: food }, '2026-12-09'),
    { entry_date: '2026-12-09', meal: 'lunch', food_source: 'catalogue', food_id: 42, servings: 1 });
  assert.deepEqual(draftBody({ ...blankDraft(), picked: food, amount: '1,5' }, '2026-12-09').servings, 1.5);
  const grams = draftBody({ ...blankDraft(), picked: food, amount: '80', unit: 'grams' }, '2026-12-09');
  assert.equal(grams.quantity_g, 80);
  assert.equal(grams.servings, undefined);
  const free = draftBody({ ...blankDraft('dinner'), query: '  Homemade curry ', amount: '350', notes: 'with rice' }, '2026-12-09', 'BASE64');
  assert.deepEqual(free, { entry_date: '2026-12-09', meal: 'dinner', food_source: 'free', name: 'Homemade curry', quantity_g: 350, notes: 'with rice', photoBase64: 'BASE64' });
});

test('drafts are checked like the server checks them', () => {
  assert.match(draftProblem(blankDraft()), /what you ate/);
  assert.equal(draftProblem({ ...blankDraft(), query: 'Apple' }), null);
  assert.match(draftProblem({ ...blankDraft(), query: 'Apple', amount: '0' }), /more than 0/);
  assert.match(draftProblem({ ...blankDraft(), query: 'Apple', amount: 'abc' }), /more than 0/);
  assert.match(draftProblem({ ...blankDraft(), query: 'Soup', amount: '6000' }), /5000/);
  assert.match(draftProblem({ ...blankDraft(), picked: { source: 'catalogue', id: 1, name: 'x' }, amount: '80' }), /servings/);
});

test('photos shrink to 1280 px on the long side, never grow', () => {
  assert.deepEqual(fitWithin(4032, 3024), { width: 1280, height: 960 });
  assert.deepEqual(fitWithin(3024, 4032), { width: 960, height: 1280 });
  assert.deepEqual(fitWithin(800, 600), { width: 800, height: 600 });
});

test('day arithmetic across month and year ends', () => {
  assert.equal(shiftDay('2026-12-31', 1), '2027-01-01');
  assert.equal(shiftDay('2026-03-01', -1), '2026-02-28');
  assert.equal(entryDetail(entry('a', { serving_note: '1 bowl' })), '1 bowl · 60 g · 230 kcal');
});
