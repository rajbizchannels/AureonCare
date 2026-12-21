import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import MyNotificationPreferences from './MyNotificationPreferences';

function setup(user) {
  const state = { user };
  const api = { updateUser: jest.fn().mockResolvedValue({}) };
  const updateUserPreferences = jest.fn().mockResolvedValue(true);
  const utils = render(
    <MyNotificationPreferences theme="light" user={user} setUser={jest.fn()} api={api}
      updateUserPreferences={updateUserPreferences} addNotification={jest.fn()} whatsappAvailable />
  );
  return { ...utils, api, updateUserPreferences, state };
}

async function enter(label, value) {
  fireEvent.click(screen.getByLabelText(`Change ${label}`));
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
  fireEvent.click(screen.getByLabelText(`Save ${label}`));
}

test('saving SMS while WhatsApp is empty offers the same number; yes saves it', async () => {
  const { api, updateUserPreferences } = setup({ id: 'u1', email: 'a@b.c', phone: '', preferences: {} });
  await enter('SMS number', '+49 151 23456789');
  await waitFor(() => expect(api.updateUser).toHaveBeenCalled());
  expect(await screen.findByTestId('same-number-offer')).toHaveTextContent('for WhatsApp too?');
  fireEvent.click(screen.getByText('Yes, use it'));
  await waitFor(() => expect(updateUserPreferences).toHaveBeenCalledWith({ whatsappNumber: '+4915123456789' }));
  await waitFor(() => expect(screen.queryByTestId('same-number-offer')).toBeNull());
});

test('"No" keeps WhatsApp empty instead of borrowing the phone number', async () => {
  const { updateUserPreferences } = setup({ id: 'u1', phone: '', preferences: {} });
  await enter('SMS number', '+49 151 23456789');
  fireEvent.click(await screen.findByText('No'));
  await waitFor(() => expect(updateUserPreferences).toHaveBeenCalledWith({ whatsappNumber: '', whatsappNotifications: false }));
});

test('saving WhatsApp while SMS is empty offers it for SMS', async () => {
  const { api } = setup({ id: 'u1', phone: '', preferences: { whatsappNumber: '' } });
  await enter('WhatsApp number', '+49 151 23456789');
  expect(await screen.findByTestId('same-number-offer')).toHaveTextContent('for SMS alerts too?');
  fireEvent.click(screen.getByText('Yes, use it'));
  await waitFor(() => expect(api.updateUser).toHaveBeenCalledWith('u1', { phone: '+4915123456789' }));
});

test('no offer when the other number is already set', async () => {
  const { api } = setup({ id: 'u1', phone: '+4915111111111', preferences: { whatsappNumber: '+4915122222222' } });
  await enter('SMS number', '+49 151 23456789');
  await waitFor(() => expect(api.updateUser).toHaveBeenCalled());
  expect(screen.queryByTestId('same-number-offer')).toBeNull();
});
