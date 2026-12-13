import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import EraInbox, { summarise } from './EraInbox';
import api from '../../api/apiService';

jest.mock('../../api/apiService', () => ({ __esModule: true, default: { getEraFetches: jest.fn(), fetchEras: jest.fn() } }));

describe('EraInbox', () => {
  beforeEach(() => jest.resetAllMocks());

  test('summarise counts posted ERAs, payments, duplicates and failures', () => {
    expect(summarise({ files: [] })).toMatch(/No new ERAs/);
    expect(summarise({ files: [
      { status: 'imported', postings: 2 }, { status: 'imported', postings: 1 }, { status: 'duplicate' }, { status: 'failed' }, { status: 'skipped' },
    ], waiting: 3 })).toBe('2 ERAs posted (3 payments), 1 already posted, 1 failed and will be retried, 3 more waiting — fetch again.');
  });

  test('hidden for users without billing access', async () => {
    api.getEraFetches.mockRejectedValue(new Error('Access denied'));
    const { container } = render(<EraInbox theme="light" />);
    await waitFor(() => expect(api.getEraFetches).toHaveBeenCalled());
    await waitFor(() => expect(container.querySelector('[data-testid="era-inbox"]')).toBeNull());
  });

  test('fetch now posts, notifies, refreshes postings and shows the files', async () => {
    api.getEraFetches.mockResolvedValueOnce({ available: true, fetches: [] }).mockResolvedValue({ available: true, fetches: [
      { id: '1', file_name: 'R1.835', status: 'imported', payer_name: 'Stub Health', check_number: 'EFT1', total_amount: '120.00', postings: 1, unmatched: 0, fetched_at: '2026-12-13T10:00:00Z', trigger: 'manual' },
    ] });
    api.fetchEras.mockResolvedValue({ status: 'ok', files: [{ status: 'imported', postings: 1 }] });
    const notify = jest.fn(); const onPosted = jest.fn();
    render(<EraInbox theme="light" addNotification={notify} onPosted={onPosted} />);
    fireEvent.click(await screen.findByRole('button', { name: /Fetch ERAs now/ }));
    await waitFor(() => expect(notify).toHaveBeenCalledWith('success', '1 ERA posted (1 payment).'));
    expect(onPosted).toHaveBeenCalled();
    expect(await screen.findByText('R1.835')).toBeTruthy();
    expect(screen.getByText('Posted')).toBeTruthy();
    expect(screen.getByText('$120.00')).toBeTruthy();
  });

  test('a clearinghouse error is shown', async () => {
    api.getEraFetches.mockResolvedValue({ available: true, fetches: [] });
    api.fetchEras.mockRejectedValue(new Error('No clearinghouse is switched on.'));
    const notify = jest.fn();
    render(<EraInbox theme="dark" addNotification={notify} />);
    fireEvent.click(await screen.findByRole('button', { name: /Fetch ERAs now/ }));
    await waitFor(() => expect(notify).toHaveBeenCalledWith('error', 'No clearinghouse is switched on.'));
  });
});
