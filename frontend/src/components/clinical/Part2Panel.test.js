import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import Part2Panel from './Part2Panel';

jest.mock('./clinicalApi', () => ({ cj: jest.fn() }));
// eslint-disable-next-line import/first
import { cj } from './clinicalApi';

const state = (over = {}) => ({ protected: true, consents: [], disclosures: [], notice: '42 CFR part 2 prohibits unauthorized use or disclosure of these records.', ...over });

beforeEach(() => { cj.mockReset(); jest.spyOn(window, 'confirm').mockReturnValue(true); });
afterEach(() => jest.restoreAllMocks());

test('reception sees the protection but cannot change it', async () => {
  cj.mockResolvedValue(state({ protected: false }));
  render(<Part2Panel patientId="p1" theme="light" role="receptionist" addNotification={jest.fn()} />);
  expect(await screen.findByText(/Mark the patient if their records come from/)).toBeInTheDocument();
  expect(screen.queryByTestId('part2-toggle')).toBeNull();
});

test('a clinician records a TPO consent with its required elements', async () => {
  let s = state();
  cj.mockImplementation(async (url, opts = {}) => {
    if (opts.method === 'POST') { s = state({ consents: [{ id: 'c1', consent_type: 'tpo', information_scope: opts.body.information_scope, signed_by_name: opts.body.signed_by_name, signed_at: '2026-12-12', expiry_event: opts.body.expiry_event, active: true }] }); return s.consents[0]; }
    return s;
  });
  render(<Part2Panel patientId="p1" theme="light" role="doctor" addNotification={jest.fn()} />);
  await userEvent.click(await screen.findByTestId('part2-add-consent'));
  await userEvent.type(screen.getByPlaceholderText('Patient or legal representative'), 'Sam Recovery');
  await userEvent.type(screen.getByPlaceholderText(/All SUD treatment records/), 'All SUD records');
  await userEvent.type(screen.getByPlaceholderText('e.g. End of treatment'), 'End of treatment');
  await userEvent.click(screen.getByRole('button', { name: 'Save consent' }));
  await waitFor(() => expect(cj).toHaveBeenCalledWith('/part2/patients/p1/consents', expect.objectContaining({ method: 'POST',
    body: expect.objectContaining({ consent_type: 'tpo', signed_by_name: 'Sam Recovery', information_scope: 'All SUD records', expiry_event: 'End of treatment' }) })));
  expect(await screen.findByText('Treatment, payment and operations')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /Revoke/ })).toBeInTheDocument();
});
