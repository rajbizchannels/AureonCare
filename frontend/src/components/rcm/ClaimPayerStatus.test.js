import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import ClaimPayerStatus, { needsFollowUp } from './ClaimPayerStatus';
import { cj } from '../clinical/clinicalApi';

jest.mock('../clinical/clinicalApi', () => ({ cj: jest.fn() }));

const now = new Date('2026-12-13T12:00:00Z').getTime();
test('follow-up rules', () => {
  expect(needsFollowUp({ payer_status: 'denied' }, now)).toBe(true);
  expect(needsFollowUp({ payer_status: 'info_requested' }, now)).toBe(true);
  expect(needsFollowUp({ payer_status: 'paid', submitted_to_clearinghouse_at: '2026-09-01' }, now)).toBe(false);
  expect(needsFollowUp({ payer_status: 'pending', submitted_to_clearinghouse_at: '2026-10-01' }, now)).toBe(true);
  expect(needsFollowUp({ payer_status: 'pending', submitted_to_clearinghouse_at: '2026-12-01' }, now)).toBe(false);
  expect(needsFollowUp({ status: 'Draft' }, now)).toBe(false);
});

test('asks the payer and reports a denial', async () => {
  cj.mockResolvedValue({ check: { category: 'denied', label: 'Denied', statusText: 'Cat F2 — Code 88', checkedAt: '2026-12-13T12:00:00Z' } });
  const notify = jest.fn(); const onUpdated = jest.fn();
  render(<ClaimPayerStatus claim={{ id: 'c1', claim_number: 'CLM-1', status: 'Submitted', payer_status: 'pending', submitted_to_clearinghouse_at: '2026-12-10' }}
    theme="light" addNotification={notify} onUpdated={onUpdated} />);
  expect(screen.getByText('Pending')).toBeInTheDocument();
  fireEvent.click(screen.getByLabelText('Check payer status for CLM-1'));
  await waitFor(() => expect(onUpdated).toHaveBeenCalledWith(expect.objectContaining({ payer_status: 'denied', status: 'Denied' })));
  expect(cj).toHaveBeenCalledWith('/claims/c1/status-check', { method: 'POST' });
  expect(notify).toHaveBeenCalledWith('alert', 'CLM-1: Denied (added to Denials)');
});

test('names missing details and hides the button before a claim is sent', async () => {
  cj.mockRejectedValue(Object.assign(new Error('Some details are missing.'), { data: { missing: ["the patient's insurance member ID"] } }));
  const notify = jest.fn();
  const { rerender } = render(<ClaimPayerStatus claim={{ id: 'c2', claim_number: 'CLM-2', status: 'Submitted' }} theme="dark" addNotification={notify} />);
  fireEvent.click(screen.getByLabelText('Check payer status for CLM-2'));
  await waitFor(() => expect(notify).toHaveBeenCalledWith('alert', "Some details are missing. Add the patient's insurance member ID."));
  rerender(<ClaimPayerStatus claim={{ id: 'c3', claim_number: 'CLM-3', status: 'Draft' }} theme="dark" />);
  expect(screen.queryByLabelText('Check payer status for CLM-3')).toBeNull();
});
