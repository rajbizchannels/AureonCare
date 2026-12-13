import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import EuErxTab from './EuErxTab';
import { cj } from '../clinical/clinicalApi';

jest.mock('../clinical/clinicalApi', () => ({ cj: jest.fn() }));

const connectors = {
  country: 'DE', suggested: 'DE',
  connectors: [
    { country: 'DE', countryName: 'Germany', network: 'E-Rezept', operator: 'gematik', requirements: ['SMC-B and eHBA'], steps: ['Order an SMC-B'],
      patientId: { label: 'KVNR' }, prescriberId: { label: 'LANR' }, productCode: 'PZN',
      fields: [{ key: 'endpoint', label: 'Gateway / service URL', kind: 'url', required: true }, { key: 'client_secret', label: 'Client secret', kind: 'secret' }] },
    { country: 'FR', countryName: 'France', network: 'Ordonnance numérique', operator: 'CNAM', requirements: ['CNDA'], steps: ['Ask'],
      patientId: { label: 'NIR' }, prescriberId: { label: 'RPPS' }, productCode: 'CIP13',
      fields: [{ key: 'finess', label: 'FINESS or structure ID', kind: 'text', required: true }] },
  ],
};

test('shows the suggested country, its requirements, and saves without resending stored secrets', async () => {
  cj.mockImplementation((path, opts) => {
    if (path === '/eu-erx/connectors') return Promise.resolve(connectors);
    if (path === '/eu-erx/config' && !opts) return Promise.resolve({ connector: 'DE', environment: 'sandbox', enabled: true, values: { endpoint: '' }, secretsSet: { client_secret: true } });
    if (path === '/eu-erx/config') return Promise.resolve({ connector: 'DE', environment: 'sandbox', enabled: true, values: {}, secretsSet: { client_secret: true } });
    return Promise.resolve({});
  });
  render(<EuErxTab theme="light" addNotification={jest.fn()} />);
  expect(await screen.findByText('SMC-B and eHBA')).toBeInTheDocument();
  expect(screen.getByLabelText('Client secret')).toHaveAttribute('placeholder', 'Saved — leave empty to keep');
  fireEvent.click(screen.getByText('Save'));
  await waitFor(() => expect(cj).toHaveBeenCalledWith('/eu-erx/config', expect.objectContaining({ method: 'PUT' })));
  const body = cj.mock.calls.find(([p, o]) => p === '/eu-erx/config' && o).at(1).body;
  expect(body.values.client_secret).toBe('');
  fireEvent.change(screen.getByDisplayValue('Germany — E-Rezept'), { target: { value: 'FR' } });
  expect(await screen.findByLabelText('FINESS or structure ID')).toBeInTheDocument();
});

test('practice outside Europe sees why', async () => {
  cj.mockImplementation(() => Promise.reject(Object.assign(new Error('x'), { status: 403, data: { code: 'not_europe' } })));
  render(<EuErxTab theme="dark" />);
  expect(await screen.findByText(/only for practices in the EU/)).toBeInTheDocument();
});
