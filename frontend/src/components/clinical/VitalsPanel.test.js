import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import VitalsPanel from './VitalsPanel';
import { cj } from './clinicalApi';

jest.mock('./clinicalApi', () => ({ cj: jest.fn() }));

const trends = {
  metrics: {
    weight_kg: { metric: 'weight_kg', label: 'Weight', unit: 'kg', count: 2, change: -1.5, changePct: -1.7,
      latest: { at: '2026-11-20T09:00:00Z', value: 86.5 }, points: [{ id: 'a', at: '2026-10-20T09:00:00Z', value: 88 }, { id: 'b', at: '2026-11-20T09:00:00Z', value: 86.5 }] },
  },
  categories: { bmi: 'Overweight', bloodPressure: 'Stage 1 hypertension' },
};

beforeEach(() => {
  cj.mockReset();
  cj.mockImplementation(async (path, opts) => {
    if (path.includes('/trends')) return trends;
    if (opts && opts.method === 'POST') return {};
    return [{ id: 'r1', measured_at: '2026-11-20T09:00:00Z', systolic: 134, diastolic: 84, weight_kg: 86.5, bmi: 28.2 }];
  });
});

test('shows trends, categories and recent readings', async () => {
  render(<VitalsPanel patientId="p1" theme="light" />);
  expect(await screen.findByTestId('vitals-trend-weight_kg')).toHaveTextContent('86.5');
  expect(screen.getByText('BMI: Overweight')).toBeInTheDocument();
  expect(screen.getByText('Blood pressure: Stage 1 hypertension')).toBeInTheDocument();
  expect(screen.getByText('134/84')).toBeInTheDocument();
});

test('records measurements in imperial units, converted by the server', async () => {
  render(<VitalsPanel patientId="p1" theme="light" />);
  await screen.findByTestId('vitals-trend-weight_kg');
  fireEvent.click(screen.getByRole('button', { name: /Record/ }));
  fireEvent.click(screen.getByLabelText(/Imperial units/));
  fireEvent.change(screen.getByLabelText(/Weight \(lb\)/), { target: { value: '190' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(cj).toHaveBeenCalledWith('/vitals/patients/p1', expect.objectContaining({ method: 'POST' })));
  const body = cj.mock.calls.find(([p, o]) => p === '/vitals/patients/p1' && o && o.method === 'POST')[1].body;
  expect(body.weight).toBe('190');
  expect(body.units.weight).toBe('lb');
});
