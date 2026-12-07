// Sign-up refused because the email's domain is verified by an existing practice: the page
// shows an alert naming the practice and offers "Ask to join" with the email filled in.
import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import SignupPage from './SignupPage';

jest.mock('../../api/apiService', () => ({ __esModule: true,
  default: { signupPlans: jest.fn(), startTrial: jest.fn(), startSignup: jest.fn(), checkPromoCode: jest.fn() } }));
const mockApi = require('../../api/apiService').default;

const PLAN = { id: 7, name: 'pro', display_name: 'Pro', price: 79, currency: 'eur', billing_cycle: 'monthly', trial_days: 14, can_trial: true, can_checkout: false, tier: 'pro' };

const domainError = (practiceName, canRequestJoin) => Object.assign(
  new Error(`The email domain clinic.test is already verified by ${practiceName || 'an existing practice'} on AureonCare, so a new practice cannot be registered with it. Ask that practice's administrator to invite you${canRequestJoin ? ', or use "Ask to join".' : '.'}`),
  { status: 409, code: 'domain_verified_elsewhere', details: { domain: 'clinic.test', practiceName, canRequestJoin } });

const fill = () => {
  fireEvent.change(screen.getByPlaceholderText('Practice name'), { target: { value: 'New Clinic' } });
  fireEvent.change(screen.getByPlaceholderText('Work email'), { target: { value: 'me@clinic.test' } });
  fireEvent.change(screen.getByPlaceholderText('Password (12+ characters)'), { target: { value: 'A-Strong-Passphrase!23' } });
  fireEvent.change(screen.getByPlaceholderText('Confirm password'), { target: { value: 'A-Strong-Passphrase!23' } });
};

beforeEach(() => {
  mockApi.signupPlans.mockResolvedValue([PLAN]);
  window.alert = jest.fn();
  window.scrollTo = jest.fn();
});

test('a verified domain: alert, banner and an "Ask to join" link with the email', async () => {
  mockApi.startTrial.mockRejectedValue(domainError('Alpha Clinic', true));
  render(<SignupPage />);
  await screen.findByText('Pro');
  fill();
  fireEvent.submit(screen.getByPlaceholderText('Practice name').closest('form'));
  const banner = await screen.findByRole('alert');
  expect(banner).toHaveTextContent(/already verified by Alpha Clinic/);
  expect(window.alert).toHaveBeenCalledWith(expect.stringMatching(/already verified/));
  const link = screen.getByRole('link', { name: /Ask to join Alpha Clinic/ });
  expect(link).toHaveAttribute('href', '/join?email=me%40clinic.test');
});

test('a domain held with joining disabled: alert without a join link', async () => {
  mockApi.startTrial.mockRejectedValue(domainError(undefined, false));
  render(<SignupPage />);
  await screen.findByText('Pro');
  fill();
  fireEvent.submit(screen.getByPlaceholderText('Practice name').closest('form'));
  await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(/invite you\./));
  expect(screen.queryByRole('link', { name: /Ask to join/ })).toBeNull();
});
