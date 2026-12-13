import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import SmsTab from './SmsTab';
import { cj } from '../clinical/clinicalApi';

jest.mock('../clinical/clinicalApi', () => ({ cj: jest.fn() }));

const providers = {
  twilio: { label: 'Twilio', fields: [
    { key: 'account_sid', label: 'Account SID', required: true },
    { key: 'auth_token', label: 'Auth Token', secret: true, required: true },
    { key: 'from', label: 'Sender: phone number (+E.164) or Messaging Service SID (MG…)', required: true }] },
  vonage: { label: 'Vonage', fields: [
    { key: 'api_key', label: 'API key', required: true },
    { key: 'api_secret', label: 'API secret', secret: true, required: true },
    { key: 'from', label: 'Sender: phone number (+E.164) or sender ID (up to 11 letters)', required: true }] },
};
const saved = { provider: 'twilio', enabled: true, active: true, values: { account_sid: 'AC1', from: '+447700900000' }, secretsSet: { auth_token: true }, providers };

test('shows the saved Twilio account, keeps the stored token, switches provider fields and sends a test', async () => {
  cj.mockImplementation((path, opts) => {
    if (path === '/sms/config') return Promise.resolve(saved);
    if (path === '/sms/test') return Promise.resolve({ ok: true, to: '+447700900123' });
    return Promise.resolve({});
  });
  render(<SmsTab theme="light" addNotification={jest.fn()} />);
  expect(await screen.findByText(/going out through your Twilio account/)).toBeInTheDocument();
  expect(screen.getByLabelText('Auth Token')).toHaveAttribute('placeholder', 'Saved — leave empty to keep');
  fireEvent.click(screen.getByText('Save'));
  await waitFor(() => expect(cj).toHaveBeenCalledWith('/sms/config', expect.objectContaining({ method: 'PUT' })));
  expect(cj.mock.calls.find(([p, o]) => p === '/sms/config' && o).at(1).body.values.auth_token).toBe('');
  fireEvent.change(screen.getByLabelText('Test mobile number'), { target: { value: '+447700900123' } });
  fireEvent.click(screen.getByText('Send test'));
  expect(await screen.findByText('Test sent to +447700900123')).toBeInTheDocument();
  fireEvent.change(screen.getByDisplayValue('Twilio'), { target: { value: 'vonage' } });
  expect(screen.getByLabelText('API key')).toBeInTheDocument();
  expect(screen.queryByLabelText('Account SID')).toBeNull();
});

test('says when texts are off', async () => {
  cj.mockImplementation(() => Promise.resolve({ ...saved, enabled: false, active: false, values: {}, secretsSet: {} }));
  render(<SmsTab theme="dark" />);
  expect(await screen.findByText(/Texts are off/)).toBeInTheDocument();
  expect(screen.getByText('Send test')).toBeDisabled();
});
