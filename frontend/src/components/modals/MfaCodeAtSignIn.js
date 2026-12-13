import { useState } from 'react';
import { ShieldCheck, Loader2 } from 'lucide-react';

/**
 * The 2FA code after a Google or Microsoft sign-in, for an account with two-factor on. The
 * provider's one-time code is spent, so this step carries the short-lived ticket the server
 * returned instead; the session is issued only when the code verifies.
 */
const MfaCodeAtSignIn = ({ theme, api, mfaTicket, providerLabel, onSignedIn, onCancel }) => {
  const dark = theme === 'dark';
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const submit = async (e) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true); setError('');
    try { await onSignedIn(await api.mfaCodeAtSignIn(mfaTicket, code.trim())); }
    catch (err) { setError(err.message); }
    finally { setBusy(false); }
  };

  const muted = dark ? 'text-slate-300' : 'text-gray-600';
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" role="dialog" aria-modal="true" aria-labelledby="mfa-code-title">
      <form onSubmit={submit} className={`w-full max-w-sm rounded-2xl border p-6 shadow-xl space-y-4 ${dark ? 'bg-slate-900 border-slate-700 text-white' : 'bg-white border-gray-200 text-gray-900'}`}>
        <div className="flex items-center gap-2">
          <ShieldCheck className="w-6 h-6 text-cyan-600" aria-hidden="true" />
          <h2 id="mfa-code-title" className="text-lg font-semibold">Two-factor authentication</h2>
        </div>
        <p className={`text-sm ${muted}`}>
          You signed in with {providerLabel}. Enter the 6-digit code from your authenticator app, or a recovery code.
        </p>
        <input aria-label="Authentication code" autoFocus inputMode="text" autoComplete="one-time-code" required maxLength={20}
          value={code} onChange={(e) => setCode(e.target.value)}
          className={`w-full px-4 py-3 border rounded-lg tracking-widest focus:outline-none focus:border-cyan-500 ${dark ? 'bg-slate-800 border-slate-700 text-white' : 'bg-white border-gray-300 text-gray-900'}`} />
        {error ? <p className="text-sm text-red-700 dark:text-red-400" role="alert">{error}</p> : null}
        <button type="submit" disabled={busy || code.trim().length < 6}
          className="w-full px-4 py-3 rounded-lg font-medium text-white bg-cyan-700 hover:bg-cyan-800 disabled:opacity-60 flex items-center justify-center gap-2">
          {busy ? <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" /> : null}Verify and sign in
        </button>
        <button type="button" onClick={onCancel} className={`w-full text-sm ${muted} hover:underline`}>Cancel</button>
      </form>
    </div>
  );
};

export default MfaCodeAtSignIn;
