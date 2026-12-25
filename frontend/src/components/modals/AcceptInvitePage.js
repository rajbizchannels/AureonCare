import React, { useEffect, useState } from 'react';
import SocialSignInButton from '../common/SocialSignInButton';
import useSelfHosted from '../../hooks/useSelfHosted';
import { Loader2, AlertCircle, UserPlus, CheckCircle2 } from 'lucide-react';
import { useGoogleLogin } from '@react-oauth/google';
import { getMicrosoftAuthCode } from '../../utils/msAuthCode';
import { microsoftOAuthConfig } from '../../config/oauthConfig';
import { getTranslations } from '../../config/translations';
import { useOptionalApp } from '../../context/AppContext';
import MfaSetupAtSignIn from './MfaSetupAtSignIn';
import MfaCodeAtSignIn from './MfaCodeAtSignIn';

const useT = () => getTranslations(useOptionalApp()?.language || 'en');

// Renders a translated sentence with {placeholders} swapped for <strong> values, so the
// emphasis survives in every language.
const withStrong = (str, values) => str.split(/(\{\w+\})/).map((part, i) => (
  values[part] !== undefined ? <strong key={i}>{values[part]}</strong> : part
));

/**
 * Accept a staff invite — with a password, or with Google/Microsoft.
 *
 * The invite is what binds the new account to a practice. Signing up with OAuth and no
 * invite leaves a user with no practice at all, which resolves to an empty workspace, so
 * the token is passed through to the social login and validated server-side against the
 * provider-verified email.
 */
const AcceptInvitePage = ({ theme = 'light', token, api, addNotification, onAccepted, onAuthenticated, onSignIn }) => {
  // An installed server has no Google or Microsoft sign-in (those are set up for the cloud).
  const selfHostedInfo = useSelfHosted();
  const socialSignIn = !(selfHostedInfo && selfHostedInfo.selfHosted);
  const t = useT();
  const dark = theme === 'dark';
  const [invite, setInvite] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  // Set once the provider has vouched for the account AND the server has issued a session.
  const [connected, setConnected] = useState(null);
  // A practice that requires 2FA: the code (account has it) or set-up (it doesn't) before the session.
  const [second, setSecond] = useState(null); // { kind: 'code'|'setup', ticket, provider }
  const [form, setForm] = useState({ firstName: '', lastName: '', password: '', confirmPassword: '' });

  useEffect(() => {
    let alive = true;
    api.lookupInvite(token)
      .then((i) => { if (alive) setInvite(i); })
      .catch((e) => { if (alive) setError(e.message); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [token]); // eslint-disable-line react-hooks/exhaustive-deps

  // Show the confirmation long enough to be read, then enter the app. The Continue button
  // does the same thing for anyone who would rather not wait.
  useEffect(() => {
    if (!connected) return undefined;
    const timer = setTimeout(() => onAuthenticated?.(connected.user, connected.token), 1400);
    return () => clearTimeout(timer);
  }, [connected]); // eslint-disable-line react-hooks/exhaustive-deps

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const acceptWithPassword = async (e) => {
    e.preventDefault();
    setError('');
    // An existing account (another practice) confirms with its CURRENT password.
    const existing = Boolean(invite && invite.existingAccount);
    if (!existing && form.password !== form.confirmPassword) return setError(t.acceptInvitePasswordsMismatch || 'Passwords do not match.');
    if (!existing && form.password.length < 12) return setError(t.acceptInvitePasswordTooShort || 'Password must be at least 12 characters.');
    setBusy('password');
    try {
      const r = await api.acceptInvite({ token, password: form.password, firstName: form.firstName, lastName: form.lastName });
      addNotification?.('success', r && r.addedToPractice
        ? (t.acceptInviteAdded || '{practice} was added to your account. Sign in to start working there.').replace('{practice}', invite.practiceName)
        : (t.acceptInviteCreated || 'Account created. Please sign in.'));
      onAccepted?.();
    } catch (err) {
      setError(err.message || t.acceptInviteFailed || 'Could not accept the invite.');
    } finally {
      setBusy('');
    }
  };

  // Shared by Google and Microsoft: the server has verified the identity, matched it to
  // the invited email and issued the session.
  const finishOAuth = (res) => {
    if (res && res.token && res.user) {
      api.storeToken(res.token);
      setConnected(res);
      addNotification?.('success', (t.acceptInviteConnectedAs || 'Connected as {email}').replace('{email}', res.user.email));
    } else {
      addNotification?.('success', t.acceptInviteCreated || 'Account created. Please sign in.');
      onAccepted?.();
    }
  };

  const secondStep = (err, provider) => {
    if (err && err.mfaTicket) { setSecond({ kind: 'code', ticket: err.mfaTicket, provider }); return true; }
    if (err && err.mfaEnrolmentRequired && err.enrolmentToken) { setSecond({ kind: 'setup', ticket: err.enrolmentToken, provider }); return true; }
    return false;
  };
  const secondStepModal = second ? (second.kind === 'code'
    ? <MfaCodeAtSignIn theme={theme} api={api} mfaTicket={second.ticket} providerLabel={second.provider}
        onSignedIn={(r) => { setSecond(null); finishOAuth(r); }} onCancel={() => setSecond(null)} />
    : <MfaSetupAtSignIn theme={theme} api={api} enrolmentToken={second.ticket}
        onSignedIn={(r) => { setSecond(null); finishOAuth(r); }} onCancel={() => setSecond(null)} />) : null;

  // Microsoft: authorization-code + PKCE in a popup (SEC-20); the server redeems the code.
  const withMicrosoft = async () => {
    setBusy('microsoft'); setError('');
    try {
      const { code, redirectUri, codeVerifier } = await getMicrosoftAuthCode(microsoftOAuthConfig.auth.clientId);
      finishOAuth(await api.exchangeMicrosoftCode(code, redirectUri, codeVerifier, token));
    } catch (err) {
      if (secondStep(err, 'Microsoft')) return;
      setError(err.message || t.acceptInviteMicrosoftFailed || 'Microsoft sign-up failed.');
    } finally {
      setBusy('');
    }
  };

  const googleLogin = useGoogleLogin({
    flow: 'auth-code',
    // 'postmessage' is the redirect_uri the popup/auth-code flow uses; the server
    // exchanges the code with the client secret it holds.
    onSuccess: async (resp) => {
      setBusy('google'); setError('');
      try {
        const res = await api.exchangeGoogleCode(resp.code, 'postmessage', token);
        // The server has already signed a JWT and set the session cookies by this point —
        // sending the user back to a sign-in page threw that away and made them
        // authenticate a second time immediately after proving who they are. Carry the
        // session straight into the app instead.
        if (res && res.token && res.user) {
          api.storeToken(res.token);
          setConnected(res);
          addNotification?.('success', (t.acceptInviteConnectedAs || 'Connected as {email}').replace('{email}', res.user.email));
        } else {
          // Older server, or a response without a session: fall back to the sign-in page
          // rather than leaving the user on a page with nowhere to go.
          addNotification?.('success', t.acceptInviteCreated || 'Account created. Please sign in.');
          onAccepted?.();
        }
      } catch (err) {
        if (secondStep(err, 'Google')) return;
        setError(err.message || t.acceptInviteGoogleFailed || 'Google sign-up failed.');
      } finally {
        setBusy('');
      }
    },
    onError: () => setError(t.acceptInviteGoogleCancelled || 'Google sign-up was cancelled.'),
  });

  const bg = dark ? 'bg-gray-900' : 'bg-gray-50';
  const card = dark ? 'bg-gray-800 border-gray-700' : 'bg-white border-gray-200';
  const text = dark ? 'text-gray-100' : 'text-gray-900';
  const muted = dark ? 'text-gray-400' : 'text-gray-500';
  const input = `w-full px-3 py-2 rounded-lg border ${dark ? 'bg-gray-900 border-gray-600 text-gray-100' : 'bg-white border-gray-300 text-gray-900'} focus:outline-none focus:ring-2 focus:ring-blue-500`;

  if (loading) {
    return (
      <div className={`min-h-screen ${bg} flex items-center justify-center`}>
        <Loader2 className="animate-spin text-blue-600" size={32} />
      </div>
    );
  }

  if (connected) {
    return (
      <div className={`min-h-screen ${bg} flex items-center justify-center px-4`}>
        <div className={`w-full max-w-md p-6 rounded-xl border text-center ${card}`}>
          <CheckCircle2 className="mx-auto text-green-600" size={40} />
          <h1 className={`mt-4 text-2xl font-semibold ${text}`}>{t.connected || 'Connected'}</h1>
          <p className={`mt-2 ${muted}`}>
            {withStrong(t.acceptInviteLinked || 'Your Google account {email} is now linked to {practice}. Signing you in…', { '{email}': connected.user.email, '{practice}': invite?.practiceName })}
          </p>
          <button
            onClick={() => onAuthenticated?.(connected.user, connected.token)}
            className="mt-6 px-5 py-2.5 rounded-lg bg-blue-600 text-white font-medium"
          >
            {t.portalActivateContinue || 'Continue'}
          </button>
        </div>
      </div>
    );
  }

  if (!invite) {
    return (
      <div className={`min-h-screen ${bg} flex items-center justify-center px-4`}>
        <div className="max-w-md text-center">
          <AlertCircle className="mx-auto text-amber-600" size={40} />
          <h1 className={`mt-4 text-2xl font-semibold ${text}`}>{t.acceptInviteInvalid || 'This invite is no longer valid'}</h1>
          <p className={`mt-2 ${muted}`}>{error || t.acceptInviteExpired || 'It may have expired or already been used. Ask your administrator to send a new one.'}</p>
          {onSignIn && (
            <button onClick={onSignIn} className="mt-6 px-5 py-2.5 rounded-lg bg-blue-600 text-white font-medium">
              {t.acceptInviteGoToSignIn || 'Go to sign in'}
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className={`min-h-screen ${bg} flex items-center justify-center px-4 py-10`}>
      {secondStepModal}
      <div className={`w-full max-w-md p-6 rounded-xl border ${card}`}>
        <UserPlus className="text-blue-600" size={28} />
        <h1 className={`mt-3 text-2xl font-semibold ${text}`}>{(t.acceptInviteJoin || 'Join {practice}').replace('{practice}', invite.practiceName)}</h1>
        <p className={`mt-1 ${muted}`}>
          {withStrong(t.acceptInviteInvitedAs || 'Invited as {role}', { '{role}': invite.role })} · {invite.email}
        </p>

        {error && (
          <div className="mt-4 flex items-start gap-2 p-3 rounded-lg bg-red-50 border border-red-200 text-red-800">
            <AlertCircle size={18} className="mt-0.5 shrink-0" /><span>{error}</span>
          </div>
        )}

        {invite.existingAccount ? (
        <form onSubmit={acceptWithPassword} className="mt-5 space-y-3">
          <p className={`text-sm ${muted}`}>
            {withStrong(t.acceptInviteExisting || 'You already have an AureonCare account. Confirm it to add {practice} to it — you keep one sign-in and switch between your practices from the top bar.', { '{practice}': invite.practiceName })}
          </p>
          {invite.hasPassword && (
            <>
              <input className={input} type="password" placeholder={t.acceptInviteCurrentPassword || 'Your current AureonCare password'} required
                     autoComplete="current-password" aria-label={t.acceptInviteCurrentPassword || 'Your current AureonCare password'} value={form.password} onChange={set('password')} />
              <button type="submit" disabled={!!busy}
                      className="w-full flex items-center justify-center gap-2 py-2.5 rounded-lg bg-blue-600 text-white font-medium disabled:opacity-60">
                {busy === 'password' ? <Loader2 className="animate-spin" size={16} /> : null}
                {(t.acceptInviteAdd || 'Add {practice}').replace('{practice}', invite.practiceName)}
              </button>
            </>
          )}
        </form>
        ) : (
        <form onSubmit={acceptWithPassword} className="mt-5 space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <input className={input} placeholder={t.acceptInviteFirstName || 'First name'} value={form.firstName} onChange={set('firstName')} />
            <input className={input} placeholder={t.acceptInviteLastName || 'Last name'} value={form.lastName} onChange={set('lastName')} />
          </div>
          <input className={input} type="password" placeholder={t.acceptInvitePasswordPlaceholder || 'Password (12+ characters)'} required
                 autoComplete="new-password" value={form.password} onChange={set('password')} />
          <input className={input} type="password" placeholder={t.portalActivateConfirmPassword || 'Confirm password'} required
                 autoComplete="new-password" value={form.confirmPassword} onChange={set('confirmPassword')} />
          <button type="submit" disabled={!!busy}
                  className="w-full flex items-center justify-center gap-2 py-2.5 rounded-lg bg-blue-600 text-white font-medium disabled:opacity-60">
            {busy === 'password' ? <Loader2 className="animate-spin" size={16} /> : null}
            {t.acceptInviteCreateAccount || 'Create account'}
          </button>
        </form>
        )}

        {socialSignIn && (<>
        <div className={`my-4 text-center text-sm ${muted}`}>{t.acceptInviteOr || 'or'}</div>

        <div className="space-y-2">
          <SocialSignInButton provider="google" theme={theme} onClick={() => googleLogin()} disabled={!!busy} busy={busy === 'google'} />
          <SocialSignInButton provider="microsoft" theme={theme} onClick={withMicrosoft} disabled={!!busy} busy={busy === 'microsoft'} />
        </div>
        <p className={`mt-3 text-xs text-center ${muted}`}>
          {withStrong(t.acceptInviteUseAccount || 'Use the Google or Microsoft account for {email} — the invite is tied to that address.', { '{email}': invite.email })}
        </p>
        </>)}
      </div>
    </div>
  );
};

export default AcceptInvitePage;
