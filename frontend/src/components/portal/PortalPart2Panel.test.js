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
