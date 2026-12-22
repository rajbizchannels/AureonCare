import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import EligibilityWorklistView from './EligibilityWorklistView';
import { cj } from '../components/clinical/clinicalApi';

jest.mock('../components/clinical/clinicalApi', () => ({ cj: jest.fn() }));

const dental = {
  annualMaximum: { total: 1500, remaining: 1100, period: 'calendar year' }, deductible: null,
  categories: [{ key: 'preventive', label: 'Routine (preventive)', group: 'preventive', patientPercent: 0, coveragePercent: 100 }],
  orthodontics: null, frequencies: [{ procedureCode: 'D1110', label: 'Prophylaxis - adult', limit: '2 per calendar year', lastServiceDate: '2026-06-11' }],
  waitingPeriods: ['12 month waiting period applies to major services'], missingToothClause: null, notes: [],
};
const list = {
  date: '2026-12-14', applicable: true, clearinghouse: 'Optum',
  run: { trigger: 'nightly', startedAt: '2026-12-13T06:00:00Z', finishedAt: '2026-12-13T06:00:05Z', totals: {} },
  appointments: [
    { appointmentId: 'a2', time: '10:00', patientName: 'Ola Batch', insured: true, check: { id: 'c2', status: 'inactive', message: 'Coverage is not active for this date of service.', coverage: {}, checkedAt: '2026-12-13T06:00:02Z' } },
    { appointmentId: 'a1', time: '09:00', patientName: 'Ava Batch', insured: true, check: { id: 'c1', status: 'active', payerName: 'Stub Dental', coverage: { copay: 0, dental }, checkedAt: '2026-12-13T06:00:01Z' } },
    { appointmentId: 'a3', time: '12:00', patientName: 'Cal Batch', insured: false, check: null },
  ],
};

test('lists problems with the payer message, opens dental benefits, and runs a check', async () => {
  cj.mockImplementation((path, opts) => {
    if (opts && opts.method === 'POST') return Promise.resolve({ totals: { checked: 1, inactive: 0, incomplete: 1, error: 0 }, run: {} });
    return Promise.resolve(list);
  });
  const notify = jest.fn();
  render(<EligibilityWorklistView theme="light" addNotification={notify} />);
  expect(await screen.findByText('Ola Batch')).toBeInTheDocument();
  expect(screen.getByText('Not active')).toBeInTheDocument();
  expect(screen.getByText('Coverage is not active for this date of service.')).toBeInTheDocument();
  expect(screen.getByText('No insurance on file')).toBeInTheDocument();
  expect(screen.getByDisplayValue('2026-12-14')).toBeInTheDocument();
  fireEvent.click(screen.getByLabelText('Details for Ava Batch'));
  expect(screen.getByTestId('dental-benefits')).toHaveTextContent('$1,100 left');
  expect(screen.getByText('2 per calendar year')).toBeInTheDocument();
  expect(screen.getByText('12 month waiting period applies to major services')).toBeInTheDocument();
  fireEvent.click(screen.getByText('Check now'));
  await waitFor(() => expect(cj).toHaveBeenCalledWith('/eligibility/batch', { method: 'POST', body: { date: '2026-12-14' } }));
  await waitFor(() => expect(notify).toHaveBeenCalledWith('success', expect.stringMatching(/Checked 1; 1 need attention/)));
});

test('outside the US it explains instead of listing', async () => {
  cj.mockResolvedValue({ date: '2026-12-14', applicable: false, appointments: [] });
  render(<EligibilityWorklistView theme="dark" addNotification={jest.fn()} />);
  expect(await screen.findByText(/for US payers/)).toBeInTheDocument();
  expect(screen.getByText('Check now')).toBeDisabled();
});
