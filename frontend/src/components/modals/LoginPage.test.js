// Signing in shows that it is working.
//
// The Sign In button had no busy state of any kind: you clicked it and the page sat there
// until the response arrived. On a slow connection that is indistinguishable from a click
// that missed, so people click again — and this is the first button anyone in the product
// ever presses.
//
// The global activity bar did not cover it either: App returns early for this screen, and
// the bar was mounted after that return, so it did not exist here at all. That is fixed by
// mounting it outside App; this file covers the button itself.

import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import LoginPage from './LoginPage';

// The real page pulls in Google and Microsoft sign-in. Neither is what is under test, and
// both want network and provider config at module load.
jest.mock('@react-oauth/google', () => ({ useGoogleLogin: () => jest.fn() }));
jest.mock('../../utils/msAuthCode', () => ({ getMicrosoftAuthCode: jest.fn() }));
jest.mock('../../config/oauthConfig', () => ({
  microsoftOAuthConfig: { clientId: 'test' },
  googleOAuthConfig: { clientId: 'test' },
}));

const deferred = () => {
  let resolve; let reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
};

const renderLogin = (api) => render(
  <LoginPage
    theme="light"
    setTheme={jest.fn()}
    api={api}
    setUser={jest.fn()}
    setIsAuthenticated={jest.fn()}
    addNotification={jest.fn().mockResolvedValue(undefined)}
    setShowForgotPassword={jest.fn()}
    setCurrentModule={jest.fn()}
    onCreatePractice={jest.fn()}
  />,
);

const signIn = async () => {
  await userEvent.type(screen.getByPlaceholderText(/email|you@/i), 'doc@example.com');
  const password = screen.getByPlaceholderText(/enter your password/i);
  await userEvent.type(password, 'A-Strong-Passphrase!23');
  await userEvent.click(screen.getByRole('button', { name: /^Sign In$/i }));
};

const busyButton = () => screen.queryByRole('button', { name: /Signing in/i });

test('the button shows it is working while the sign-in is in flight', async () => {
  const d = deferred();
  const api = { login: jest.fn(() => d.promise), storeToken: jest.fn() };
  renderLogin(api);

  await signIn();

  await waitFor(() => expect(busyButton()).not.toBeNull());
  expect(busyButton()).toBeDisabled();
  expect(busyButton()).toHaveAttribute('aria-busy', 'true');
  // The spinner is decorative markup with no accessible role; its presence is the point.
  // eslint-disable-next-line testing-library/no-node-access
  expect(busyButton().querySelector('.animate-spin')).toBeTruthy();

  d.resolve({ token: 't', user: { id: 'u1', role: 'doctor' } });
  await waitFor(() => expect(api.storeToken).toHaveBeenCalled());
});

test('a second click while signing in does not post the credentials twice', async () => {
  // The reason the button is disabled: a duplicate sign-in is a second session and, for
  // an account with lockout rules, a second failed attempt.
  const d = deferred();
  const api = { login: jest.fn(() => d.promise), storeToken: jest.fn() };
  renderLogin(api);

  await signIn();
  await waitFor(() => expect(busyButton()).toBeDisabled());
  await userEvent.click(busyButton());

  expect(api.login).toHaveBeenCalledTimes(1);
  d.resolve({ token: 't', user: { id: 'u1', role: 'doctor' } });
});

test('a rejected sign-in leaves the button usable, and shows why', async () => {
  // Otherwise a mistyped password would need a page reload to try again.
  const api = {
    login: jest.fn().mockRejectedValue(new Error('Invalid email or password')),
    storeToken: jest.fn(),
  };
  renderLogin(api);

  await signIn();

  expect(await screen.findByText(/Invalid email or password/i)).toBeInTheDocument();
  expect(busyButton()).toBeNull();
  expect(screen.getByRole('button', { name: /^Sign In$/i })).toBeEnabled();
});

test('a second-factor prompt is not treated as a failure to retry blindly', async () => {
  const err = new Error('A verification code is required');
  err.mfaRequired = true;
  const api = { login: jest.fn().mockRejectedValue(err), storeToken: jest.fn() };
  renderLogin(api);

  await signIn();

  expect(await screen.findByText(/verification code is required/i)).toBeInTheDocument();
  // Button usable again so the code can be submitted.
  expect(screen.getByRole('button', { name: /^Sign In$/i })).toBeEnabled();
});

test('a practice that requires 2FA walks an unenrolled user through set-up, then signs in', async () => {
  const err = new Error('Your practice requires two-factor authentication.');
  err.mfaEnrolmentRequired = true;
  err.enrolmentToken = 'ticket-1';
  const api = {
    login: jest.fn().mockRejectedValue(err),
    storeToken: jest.fn(),
    mfaSetupAtSignIn: jest.fn().mockResolvedValue({ base32: 'ABCDEF234567', qrDataUrl: 'data:image/png;base64,x' }),
    mfaFinishSetupAtSignIn: jest.fn().mockResolvedValue({ token: 'jwt', user: { id: 'u1', role: 'admin' }, backupCodes: ['aaaa-bbbb', 'cccc-dddd'] }),
  };
  renderLogin(api);
  await signIn();

  expect(await screen.findByRole('dialog')).toBeInTheDocument();
  expect(api.mfaSetupAtSignIn).toHaveBeenCalledWith('ticket-1');
  expect(await screen.findByTestId('mfa-key')).toHaveTextContent('ABCDEF234567');
  await userEvent.type(screen.getByLabelText('6-digit code'), '123456');
  await userEvent.click(screen.getByRole('button', { name: /Turn on and sign in/i }));
  expect(api.mfaFinishSetupAtSignIn).toHaveBeenCalledWith('ticket-1', '123456');
  expect(await screen.findByTestId('recovery-codes')).toHaveTextContent('aaaa-bbbb');
  // Not signed in until the recovery codes are acknowledged.
  expect(api.storeToken).not.toHaveBeenCalled();
  const cont = screen.getByRole('button', { name: /^Continue$/ });
  expect(cont).toBeDisabled();
  await userEvent.click(screen.getByLabelText(/saved my recovery codes/i));
  await userEvent.click(cont);
  expect(api.storeToken).toHaveBeenCalledWith('jwt');
});

test('a Google sign-in for an account with 2FA asks for the code, then signs in', async () => {
  const MfaCodeAtSignIn = require('./MfaCodeAtSignIn').default;
  const api = { mfaCodeAtSignIn: jest.fn().mockResolvedValue({ token: 'jwt2', user: { id: 'u', role: 'doctor' } }) };
  const onSignedIn = jest.fn();
  render(<MfaCodeAtSignIn theme="light" api={api} mfaTicket="t-1" providerLabel="Google" onSignedIn={onSignedIn} onCancel={jest.fn()} />);
  expect(screen.getByText(/signed in with Google/i)).toBeInTheDocument();
  await userEvent.type(screen.getByLabelText('Authentication code'), '654321');
  await userEvent.click(screen.getByRole('button', { name: /Verify and sign in/i }));
  expect(api.mfaCodeAtSignIn).toHaveBeenCalledWith('t-1', '654321');
  await waitFor(() => expect(onSignedIn).toHaveBeenCalledWith({ token: 'jwt2', user: { id: 'u', role: 'doctor' } }));
});
