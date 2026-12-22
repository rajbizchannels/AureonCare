import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

jest.mock('../../hooks/useWhatsAppAvailable', () => ({ __esModule: true, default: () => true, whatsappKey: () => 'k' }));
jest.mock('../../hooks/useAudit', () => ({ useAudit: () => ({ logModalOpen: jest.fn(), logModalClose: jest.fn(), logError: jest.fn(), startAction: () => ({ success: jest.fn(), failure: jest.fn() }) }) }));
jest.mock('../TwoFactorPanel', () => () => null);
jest.mock('../ProviderListingPanel', () => () => null);
jest.mock('../account/DeleteAccountDialog', () => () => null);
jest.mock('../layout/PracticeChooser', () => ({ openPracticeChooser: jest.fn() }));
const UserProfileModal = require('./UserProfileModal').default;

const user = { id: 'u1', name: 'Ada Test', firstName: 'Ada', lastName: 'Test', role: 'admin', email: 'ada@example.com', phone: '+4915111111111', preferences: { whatsappNumber: '+4915122222222', whatsappNotifications: true } };

test('WhatsApp number sits with email and phone, edits in place, and the toggle stays in Preferences', async () => {
  const updateUserPreferences = jest.fn().mockResolvedValue(true);
  render(<UserProfileModal theme="light" user={user} onClose={jest.fn()} updateUserPreferences={updateUserPreferences} addNotification={jest.fn()} api={{}} language="en" />);
  const tile = screen.getByTestId('profile-whatsapp');
  // Same tile markup as the Phone tile.
  const phoneTile = screen.getByText('+4915111111111').closest('div');
  expect(tile.className).toBe(phoneTile.className);
  expect(tile).toHaveTextContent('+4915122222222');
  fireEvent.click(screen.getByLabelText('Edit WhatsApp number'));
  fireEvent.change(screen.getByLabelText('WhatsApp number'), { target: { value: '0049 151 3333 3333' } });
  fireEvent.click(screen.getByTitle('Save'));
  await waitFor(() => expect(updateUserPreferences).toHaveBeenCalledWith({ whatsappNumber: '+4915133333333' }));
  expect(screen.getByText('WhatsApp Notifications')).toBeInTheDocument();
});
