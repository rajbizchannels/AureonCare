import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import PortalPart2Panel from './PortalPart2Panel';

const data = {
  protected: true,
  consents: [{ id: 'c1', consentType: 'tpo', informationScope: 'All SUD records', signedAt: '2026-12-01', expiryEvent: 'End of treatment', active: true }],
  disclosures: [{ id: 'd1', recipient: 'County ER', description: 'Medication list by phone', basis: 'medical_emergency', disclosed_at: '2026-12-02T10:00:00Z' }],
};

beforeEach(() => jest.spyOn(window, 'confirm').mockReturnValue(true));
afterEach(() => jest.restoreAllMocks());

test('the patient sees each disclosure and revokes a consent', async () => {
  const api = {
    portalGetPart2: jest.fn().mockResolvedValue({ ...data, consents: [{ ...data.consents[0], active: false, revokedAt: '2026-12-12' }] }),
    portalRevokePart2Consent: jest.fn().mockResolvedValue({ active: false }),
  };
  render(<PortalPart2Panel theme="light" api={api} patientId="p1" data={data} addNotification={jest.fn()} />);
  expect(screen.getByText('County ER')).toBeInTheDocument();
  expect(screen.getByText(/in a medical emergency/)).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: /Revoke/ }));
  expect(api.portalRevokePart2Consent).toHaveBeenCalledWith('p1', 'c1');
  await waitFor(() => expect(screen.getByText(/Revoked 2026-12-12/)).toBeInTheDocument());
});

test('the patient signs a consent themselves: agreement box and typed name', async () => {
  const signed = { id: 'c2', consentType: 'tpo', informationScope: 'My diagnoses', signedAt: '2026-12-13', expiryEvent: 'End of my treatment', active: true };
  const api = {
    portalGetPart2: jest.fn().mockResolvedValue({ ...data, consents: [signed] }),
    portalSignPart2Consent: jest.fn().mockResolvedValue(signed),
  };
  render(<PortalPart2Panel theme="light" api={api} patientId="p1" data={{ ...data, consents: [] }} addNotification={jest.fn()} />);
  await userEvent.click(screen.getByTestId('portal-part2-sign'));
  await userEvent.type(screen.getByPlaceholderText(/My diagnoses, medications/), 'My diagnoses');
  await userEvent.type(screen.getByLabelText('Type your full name to sign'), 'Sam Recovery');
  const submit = screen.getByRole('button', { name: /Sign consent/ });
  expect(submit).toBeDisabled();
  await userEvent.click(screen.getByLabelText(/I agree to my substance use disorder records/));
  await userEvent.click(submit);
  expect(api.portalSignPart2Consent).toHaveBeenCalledWith('p1', expect.objectContaining({ consent_type: 'tpo', information_scope: 'My diagnoses', signed_by_name: 'Sam Recovery', agree: true }));
  await waitFor(() => expect(screen.getByText('Treatment, payment and health care operations')).toBeInTheDocument());
});
