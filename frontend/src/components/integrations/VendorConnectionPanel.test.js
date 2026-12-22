import React from 'react';
import '@testing-library/jest-dom';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import api from '../../api/apiService';
import VendorConnectionPanel from './VendorConnectionPanel';
import { VENDOR_GROUPS } from '../../constants/adminConstants';

jest.mock('../../api/apiService', () => ({
  __esModule: true,
  default: {
    saveVendorIntegrationSettings: jest.fn(() => Promise.resolve({})),
    testVendorIntegration: jest.fn(() => Promise.resolve({ success: true, message: 'ok' })),
    toggleVendorIntegration: jest.fn(() => Promise.resolve({})),
  },
}));

const group = VENDOR_GROUPS.clearinghouse;
const renderPanel = (rows = []) => render(
  <VendorConnectionPanel groupKey="clearinghouse" group={group} rows={rows} theme="light" onChanged={jest.fn(() => Promise.resolve())} />);

beforeEach(() => jest.clearAllMocks());

test('the dropdown switches between key/secret fields and SSI account fields', () => {
  renderPanel();
  const select = screen.getByLabelText('Vendor');
  expect(select).toHaveValue('optum');
  expect(screen.getByLabelText('Client ID')).toBeInTheDocument();
  expect(screen.queryByLabelText('Submitter ID')).not.toBeInTheDocument();

  fireEvent.change(select, { target: { value: 'availity' } });
  expect(screen.getByLabelText('Client ID')).toBeInTheDocument();
  expect(screen.getByLabelText('Client secret')).toBeInTheDocument();
  expect(screen.queryByLabelText(/API base URL/)).not.toBeInTheDocument();

  fireEvent.change(select, { target: { value: 'ssi_group' } });
  expect(screen.queryByLabelText('Client ID')).not.toBeInTheDocument();
  for (const l of ['Submitter ID', 'Username', 'Password', 'SFTP host (optional)', 'SFTP port (optional)']) {
    expect(screen.getByLabelText(l)).toBeInTheDocument();
  }
  expect(screen.getByRole('button', { name: 'Test' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'How to set up SSI Group' })).toBeInTheDocument();
});

test('opens on the clearinghouse in use; a saved secret is masked with Replace', () => {
  renderPanel([{ vendor_type: 'availity', is_enabled: true, client_id: 'cid', has_client_secret: true, sandbox_mode: true }]);
  expect(screen.getByLabelText('Vendor')).toHaveValue('availity');
  expect(screen.getByText('In use: Availity')).toBeInTheDocument();
  expect(screen.getByText('•••• saved')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Replace client secret' }));
  expect(screen.getByLabelText('Client secret')).toHaveAttribute('type', 'password');
});

test('saving SSI sends account fields, environment and settings; never a blank secret', async () => {
  renderPanel();
  fireEvent.change(screen.getByLabelText('Vendor'), { target: { value: 'ssi_group' } });
  fireEvent.change(screen.getByLabelText('Submitter ID'), { target: { value: 'SUB123' } });
  fireEvent.change(screen.getByLabelText('Username'), { target: { value: 'ssi-user' } });
  fireEvent.change(screen.getByLabelText('SFTP port (optional)'), { target: { value: '22' } });
  fireEvent.click(screen.getByRole('button', { name: 'Production' }));
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(api.saveVendorIntegrationSettings).toHaveBeenCalled());
  await waitFor(() => expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled());
  const [type, body] = api.saveVendorIntegrationSettings.mock.calls[0];
  expect(type).toBe('ssi_group');
  expect(body).toEqual({ sandbox_mode: false, username: 'ssi-user', settings: { submitter_id: 'SUB123', receiver_id: '', sftp_host: '', sftp_port: 22, sftp_dir: '', era_dir: '' } });
});

test('"Use as clearinghouse" is disabled until the vendor is configured', () => {
  renderPanel([{ vendor_type: 'optum', is_enabled: false, client_id: 'cid', has_client_secret: true }]);
  expect(screen.getByRole('button', { name: /Use as clearinghouse/ })).toBeEnabled();
  fireEvent.change(screen.getByLabelText('Vendor'), { target: { value: 'availity' } });
  expect(screen.getByRole('button', { name: /Use as clearinghouse/ })).toBeDisabled();
});
