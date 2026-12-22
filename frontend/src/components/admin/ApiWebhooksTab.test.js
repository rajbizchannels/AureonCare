import React from 'react';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import ApiWebhooksTab from './ApiWebhooksTab';
import { apiFetch } from '../../api/apiService';

jest.mock('../../api/apiService', () => ({ apiFetch: jest.fn() }));

const res = (body, ok = true) => Promise.resolve({ ok, status: ok ? 200 : 400, json: () => Promise.resolve(body) });
const OPTIONS = {
  api_access: true, default_expiry_days: 90, expiry_days: [1, 7, 30, 90, 180, 365, null], roles: ['admin', 'receptionist'],
  scopes: [
    { scope: 'patients:read', roles: ['admin', 'receptionist'] },
    { scope: 'webhooks:manage', roles: ['admin'] },
  ],
};
const KEYS = [
  { id: 'k1', name: 'Website', prefix: 'ack_abc', role: 'receptionist', scopes: ['patients:read'], expiresAt: '2030-01-01T00:00:00Z', expired: false },
  { id: 'k2', name: 'Old import', prefix: 'ack_old', role: null, scopes: ['import'] },
];
const HOOKS = { events: ['appointment.created'], expiry_days: [30, null], endpoints: [{ id: 'w1', url: 'https://vendor.example.com/h', events: ['appointment.created'], enabled: true }] };

const route = (overrides = {}) => (url, opts = {}) => {
  const m = (opts.method || 'GET').toUpperCase();
  const key = `${m} ${url}`;
  if (overrides[key]) return overrides[key](opts);
  if (url === '/import/keys/options') return res(overrides.options || OPTIONS);
  if (url === '/import/keys' && m === 'GET') return res(KEYS);
  if (url === '/import/webhooks' && m === 'GET') return res(HOOKS);
  return res({});
};

describe('ApiWebhooksTab', () => {
  beforeEach(() => apiFetch.mockReset());

  it('shows an upgrade notice when the plan has no API access', async () => {
    apiFetch.mockImplementation(route({ options: { ...OPTIONS, api_access: false } }));
    render(<ApiWebhooksTab theme="light" />);
    expect(await screen.findByText(/Enterprise and On-premise plans/)).toBeInTheDocument();
    expect(screen.queryByText('Create key')).toBeNull();
  });

  it('lists integration keys only, not import keys', async () => {
    apiFetch.mockImplementation(route());
    render(<ApiWebhooksTab theme="dark" />);
    expect(await screen.findByText('Website')).toBeInTheDocument();
    expect(screen.queryByText('Old import')).toBeNull();
  });

  it('offers only scopes the role may hold, and sends the role and time limit', async () => {
    let sent = null;
    apiFetch.mockImplementation(route({ 'POST /import/keys': (o) => { sent = JSON.parse(o.body); return res({ key: 'ack_new_secret' }); } }));
    render(<ApiWebhooksTab theme="light" />);
    await screen.findByText('Website');
    const hooksBox = screen.getByText('Webhooks: manage').closest('label');
    expect(within(hooksBox).getByRole('checkbox')).toBeDisabled();
    fireEvent.change(screen.getByPlaceholderText('e.g. Website booking'), { target: { value: 'Booking widget' } });
    fireEvent.click(screen.getByText('Patients: read').closest('label').querySelector('input'));
    fireEvent.change(screen.getByDisplayValue('90 days (recommended)'), { target: { value: '30' } });
    fireEvent.click(screen.getByText('Create key'));
    await waitFor(() => expect(sent).not.toBeNull());
    expect(sent).toEqual({ name: 'Booking widget', role: 'receptionist', scopes: ['patients:read'], expires_in_days: 30, allowed_ips: [] });
    expect(await screen.findByText('ack_new_secret')).toBeInTheDocument();
  });

  it('switches a webhook off with the toggle', async () => {
    let body = null;
    apiFetch.mockImplementation(route({ 'PATCH /import/webhooks/w1': (o) => { body = JSON.parse(o.body); return res({}); } }));
    render(<ApiWebhooksTab theme="light" />);
    fireEvent.click(await screen.findByLabelText('Switch off'));
    await waitFor(() => expect(body).toEqual({ enabled: false }));
  });
});
