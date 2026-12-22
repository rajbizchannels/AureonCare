import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import PortalFoodDiaryPanel from './PortalFoodDiaryPanel';

jest.mock('../../api/apiService', () => ({ apiFetch: jest.fn() }));
// eslint-disable-next-line import/first
import { apiFetch } from '../../api/apiService';

const today = new Date().toISOString().slice(0, 10);
const diary = (entries = []) => ({
  from: today, to: today, entries, days: entries.length ? [{ date: today, entries: entries.length, kcal: 190, protein_g: 7, fibre_g: 5 }] : [],
  daysLogged: entries.length ? 1 : 0, average: null, targets: { title: 'Week 1', kcal: 1800 },
  reviews: [{ id: 'r1', comment: 'Lovely breakfasts this week.', reviewed_by_name: 'Nia Test', reviewed_at: `${today}T09:00:00Z` }],
  meals: ['breakfast', 'lunch', 'dinner'], mealLabels: { breakfast: 'Breakfast', lunch: 'Lunch', dinner: 'Dinner' },
});
const ok = (body) => ({ ok: true, status: 200, json: async () => body, blob: async () => new Blob() });

beforeEach(() => {
  apiFetch.mockReset();
  let entries = [{ id: 'e1', entry_date: today, meal: 'breakfast', name: 'Oats, rolled, dry', quantity_g: 50, kcal: 190, logged_by: 'patient' }];
  apiFetch.mockImplementation(async (url, opts = {}) => {
    if (opts.method === 'POST') { entries = [...entries, { id: 'e2', entry_date: today, meal: 'lunch', name: 'Soup at work', logged_by: 'patient' }]; return ok({ id: 'e2' }); }
    if (url.includes('/food-diary/foods')) return ok([]);
    return ok(diary(entries));
  });
});

test('shows today by meal, the total against the plan, and the practitioner\'s comment', async () => {
  render(<PortalFoodDiaryPanel theme="light" api={{}} patientId="p1" addNotification={jest.fn()} />);
  expect(await screen.findByText(/Oats, rolled, dry/)).toBeInTheDocument();
  expect(screen.getByText(/of your 1800 kcal plan/)).toBeInTheDocument();
  expect(screen.getByText(/Lovely breakfasts this week/)).toBeInTheDocument();
  expect(screen.getByText(/Your practitioner can see your diary/)).toBeInTheDocument();
});

test('the patient adds what they ate, typed in, to lunch', async () => {
  const note = jest.fn();
  render(<PortalFoodDiaryPanel theme="light" api={{}} patientId="p1" addNotification={note} />);
  await screen.findByText(/Oats, rolled, dry/);
  await userEvent.click(screen.getByRole('button', { name: 'Add to Lunch' }));
  await userEvent.type(screen.getByLabelText('What did you eat or drink?'), 'Soup at work');
  await userEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(apiFetch).toHaveBeenCalledWith('/patient-portal/p1/food-diary', expect.objectContaining({ method: 'POST' })));
  const body = JSON.parse(apiFetch.mock.calls.find((c) => c[1] && c[1].method === 'POST')[1].body);
  expect(body).toEqual(expect.objectContaining({ meal: 'lunch', name: 'Soup at work', entry_date: today }));
  await waitFor(() => expect(note).toHaveBeenCalledWith('success', 'Added to your food diary.'));
  expect(await screen.findByText(/Soup at work/)).toBeInTheDocument();
});
