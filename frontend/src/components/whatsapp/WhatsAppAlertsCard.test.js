import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import WhatsAppAlertsCard from './WhatsAppAlertsCard';

const notice = { version: '2026-12-v1', points: ['Alerts are sent through WhatsApp, a service run by Meta.', 'Anyone who can see your phone may see it.'] };

test('a patient must accept the notice before getting a code, and the accepted version is sent', async () => {
  const api = { whatsappMe: jest.fn(async (method = 'GET', path = '', body) => {
    if (method === 'GET') return { available: true, practiceNumber: '+44 20 7946 0000', verified: false, notice, notifyMessages: true };
    return { code: '123456', practiceNumber: '+44 20 7946 0000', link: 'https://wa.me/442079460000?text=VERIFY%20123456', expiresInMinutes: 30, body };
  }) };
  render(<WhatsAppAlertsCard api={api} theme="light" addNotification={() => {}} />);
  expect(await screen.findByText(/service run by Meta/)).toBeInTheDocument();
  const button = screen.getByRole('button', { name: 'Set up WhatsApp alerts' });
  expect(button).toBeDisabled();
  fireEvent.click(screen.getByRole('checkbox'));
  expect(button).toBeEnabled();
  fireEvent.click(button);
  await waitFor(() => expect(api.whatsappMe).toHaveBeenCalledWith('POST', '/verify', { acknowledgedNotice: '2026-12-v1' }));
  expect(await screen.findByText('VERIFY 123456')).toBeInTheDocument();
});

test('staff (no notice) can set up straight away', async () => {
  const api = { whatsappMe: jest.fn(async () => ({ available: true, practiceNumber: '+44 20 7946 0000', verified: false, notice: null })) };
  render(<WhatsAppAlertsCard api={api} theme="light" />);
  expect(await screen.findByRole('button', { name: 'Set up WhatsApp alerts' })).toBeEnabled();
  expect(screen.queryByTestId('whatsapp-notice')).toBeNull();
});

test('renders nothing when the practice has no WhatsApp', async () => {
  const api = { whatsappMe: jest.fn(async () => ({ available: false })) };
  const { container } = render(<WhatsAppAlertsCard api={api} theme="light" />);
  await waitFor(() => expect(api.whatsappMe).toHaveBeenCalled());
  expect(container.firstChild).toBeNull();
});
