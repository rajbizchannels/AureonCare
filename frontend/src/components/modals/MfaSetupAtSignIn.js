import { useEffect, useState } from 'react';
import { ShieldCheck, Loader2, Copy } from 'lucide-react';

/**
 * Two-factor set-up during sign-in. Shown when the practice requires 2FA and this account has
 * none: the password is already proven, and the server handed back a 10-minute set-up ticket.
 * Scan the QR (or type the key), enter a code, save the recovery codes, and the sign-in
 * finishes. Nothing is switched on until a code from the new authenticator verifies.
 */
const MfaSetupAtSignIn = ({ theme, api, enrolmentToken, onSignedIn, onCancel }) => {
  const dark = theme === 'dark';
  const [setup, setSetup] = useState(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(null); // the sign-in response, held until the codes are saved
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    let live = true;
    api.mfaSetupAtSignIn(enrolmentToken)
      .then((s) => { if (live) setSetup(s); })
      .catch((e) => { if (live) setError(e.message); });
    return () => { live = false; };
  }, [api, enrolmentToken]);

  const verify = async (e) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true); setError('');
    try { setDone(await api.mfaFinishSetupAtSignIn(enrolmentToken, code.trim())); }
    catch (err) { setError(err.message); }
    finally { setBusy(false); }
  };

  const panel = `w-full max-w-md rounded-2xl border p-6 shadow-xl ${dark ? 'bg-slate-900 border-slate-700 text-white' : 'bg-white border-gray-200 text-gray-900'}`;
  const muted = dark ? 'text-slate-300' : 'text-gray-600';
  const input = `w-full px-4 py-3 border rounded-lg tracking-widest focus:outline-none focus:border-cyan-500 ${dark ? 'bg-slate-800 border-slate-700 text-white' : 'bg-white border-gray-300 text-gray-900'}`;
  const primary = 'w-full px-4 py-3 rounded-lg font-medium text-white bg-cyan-700 hover:bg-cyan-800 disabled:opacity-60 flex items-center justify-center gap-2';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" role="dialog" aria-modal="true" aria-labelledby="mfa-setup-title">
      <div className={panel}>
        <div className="flex items-center gap-2 mb-3">
          <ShieldCheck className="w-6 h-6 text-cyan-600" aria-hidden="true" />
          <h2 id="mfa-setup-title" className="text-lg font-semibold">Set up two-factor authentication</h2>
        </div>

        {!done ? (
          <>
            <p className={`text-sm mb-4 ${muted}`}>
              Your practice requires a code from your phone as well as your password. Install an authenticator app
              (Google Authenticator, Microsoft Authenticator, 1Password, Authy or similar), scan this code, then enter
              the 6-digit code it shows.
            </p>
            {!setup && !error ? <div className="flex justify-center py-8"><Loader2 className="w-6 h-6 animate-spin" /></div> : null}
            {setup ? (
              <form onSubmit={verify} className="space-y-4">
                <div className="flex justify-center"><img src={setup.qrDataUrl} alt="QR code for your authenticator app" className="w-44 h-44 bg-white p-2 rounded" /></div>
                <div className={`text-xs ${muted}`}>
                  Can&apos;t scan? Enter this key in the app:
                  <div className="mt-1 flex items-center gap-2">
                    <code className={`px-2 py-1 rounded break-all ${dark ? 'bg-slate-800' : 'bg-gray-100'}`} data-testid="mfa-key">{setup.base32}</code>
                    <button type="button" aria-label="Copy key" onClick={() => navigator.clipboard && navigator.clipboard.writeText(setup.base32)}><Copy className="w-4 h-4" /></button>
                  </div>
                </div>
                <label className="block text-sm">
                  <span className={muted}>6-digit code</span>
                  <input className={`${input} mt-1`} inputMode="numeric" autoComplete="one-time-code" autoFocus
                    value={code} onChange={(e) => setCode(e.target.value)} required maxLength={8} aria-label="6-digit code" />
                </label>
                <button type="submit" className={primary} disabled={busy || code.trim().length < 6}>
                  {busy ? <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" /> : null}Turn on and sign in
                </button>
              </form>
            ) : null}
          </>
        ) : (
          <div className="space-y-4">
            <p className={`text-sm ${muted}`}>
              Two-factor authentication is on. Save these recovery codes somewhere safe, such as a password manager. Each one
              signs you in once if you lose your phone. They are not shown again.
            </p>
            <ul className={`grid grid-cols-2 gap-2 font-mono text-sm p-3 rounded ${dark ? 'bg-slate-800' : 'bg-gray-100'}`} data-testid="recovery-codes">
              {(done.backupCodes || []).map((c) => <li key={c}>{c}</li>)}
            </ul>
            <button type="button" className={`text-sm underline ${muted}`}
              onClick={() => navigator.clipboard && navigator.clipboard.writeText((done.backupCodes || []).join('\n'))}>Copy all codes</button>
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" checked={saved} onChange={(e) => setSaved(e.target.checked)} className="mt-1" />
              <span>I have saved my recovery codes</span>
            </label>
            <button type="button" className={primary} disabled={!saved} onClick={() => onSignedIn(done)}>Continue</button>
          </div>
        )}

        {error ? <p className="mt-3 text-sm text-red-700 dark:text-red-400" role="alert">{error}</p> : null}
        {!done ? (
          <button type="button" onClick={onCancel} className={`mt-4 w-full text-sm ${muted} hover:underline`}>Cancel and go back</button>
        ) : null}
      </div>
    </div>
  );
};

export default MfaSetupAtSignIn;
