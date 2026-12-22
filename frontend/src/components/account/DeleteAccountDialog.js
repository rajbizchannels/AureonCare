import React, { useEffect, useState } from 'react';
import { AlertTriangle, X } from 'lucide-react';

/**
 * "Delete my account" for staff (My profile) and patients (Portal → Profile). Shows what is
 * deleted and what is kept, anything that blocks the deletion, and asks for the password and the
 * typed confirm phrase. On success the caller signs the person out (`onDeleted`).
 *
 *   mode       'staff' | 'patient'
 *   patientId  the portal patient (patient mode)
 */
const DeleteAccountDialog = ({ theme, api, mode = 'staff', patientId, onClose, onDeleted, addNotification }) => {
  const dark = theme === 'dark';
  const [info, setInfo] = useState(null);
  const [loading, setLoading] = useState(true);
  const [password, setPassword] = useState('');
  const [phrase, setPhrase] = useState('');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let gone = false;
    (async () => {
      try {
        const out = mode === 'patient' ? await api.portalGetAccountDeletion(patientId) : await api.getAccountDeletion();
        if (!gone) setInfo(out);
      } catch (err) {
        if (!gone) setError({ message: err.message });
      } finally {
        if (!gone) setLoading(false);
      }
    })();
    return () => { gone = true; };
  }, [api, mode, patientId]);

  const confirmPhrase = (info && info.confirmPhrase) || 'DELETE MY ACCOUNT';
  const blockers = (info && info.blockers) || [];
  const ready = info && blockers.length === 0 && password && phrase.trim() === confirmPhrase && !busy;

  const submit = async (e) => {
    e.preventDefault();
    if (!ready) return;
    setBusy(true);
    setError(null);
    try {
      const body = { confirm: phrase.trim(), password };
      const out = mode === 'patient' ? await api.portalDeleteAccount(patientId, body) : await api.deleteMyAccount(body);
      if (addNotification) addNotification('success', out.message || 'Your account has been deleted.');
      if (onDeleted) onDeleted(out);
    } catch (err) {
      if (err.blockers) setInfo((i) => ({ ...(i || {}), blockers: err.blockers, canDelete: false }));
      setError({ field: err.field, message: err.message });
      setBusy(false);
    }
  };

  const text = dark ? 'text-slate-200' : 'text-gray-800';
  const muted = dark ? 'text-slate-400' : 'text-gray-600';
  const input = `w-full px-3 py-2 border rounded-lg ${dark ? 'bg-slate-800 border-slate-600 text-white' : 'bg-white border-gray-300 text-gray-900'}`;

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 p-4" role="dialog" aria-modal="true" aria-labelledby="delete-account-title">
      <div className={`w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-xl border p-6 ${dark ? 'bg-slate-900 border-slate-700' : 'bg-white border-gray-300'}`}>
        <div className="flex items-start justify-between gap-3 mb-4">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-5 h-5 text-red-500" />
            <h3 id="delete-account-title" className={`text-lg font-semibold ${dark ? 'text-white' : 'text-gray-900'}`}>Delete my account</h3>
          </div>
          <button onClick={onClose} aria-label="Close" className={`p-1.5 rounded-lg ${dark ? 'hover:bg-slate-800 text-slate-300' : 'hover:bg-gray-100 text-gray-700'}`}>
            <X className="w-5 h-5" />
          </button>
        </div>

        {loading ? (
          <p className={`text-sm ${muted}`}>Loading…</p>
        ) : !info ? (
          <p className="text-sm text-red-500" role="alert">{error ? error.message : 'Could not load the deletion summary.'}</p>
        ) : (
          <form onSubmit={submit} className="space-y-4">
            <p className={`text-sm ${text}`}>This cannot be undone. You will be signed out on every device straight away.</p>
            <div>
              <h4 className={`text-sm font-semibold mb-1 ${dark ? 'text-red-300' : 'text-red-700'}`}>Deleted</h4>
              <ul className={`list-disc pl-5 text-sm space-y-0.5 ${text}`}>
                {(info.deletes || []).map((d) => <li key={d}>{d}</li>)}
              </ul>
            </div>
            <div>
              <h4 className={`text-sm font-semibold mb-1 ${dark ? 'text-emerald-300' : 'text-emerald-700'}`}>Kept</h4>
              <ul className={`list-disc pl-5 text-sm space-y-0.5 ${text}`}>
                {(info.keeps || []).map((k) => <li key={k}>{k}</li>)}
              </ul>
            </div>

            {blockers.length > 0 && (
              <div className={`p-3 rounded-lg text-sm ${dark ? 'bg-amber-900/30 text-amber-200' : 'bg-amber-50 text-amber-900'}`} role="alert">
                <p className="font-semibold mb-1">Your account cannot be deleted yet</p>
                <ul className="list-disc pl-5 space-y-0.5">
                  {blockers.map((b) => <li key={`${b.code}-${b.practiceId}`}>{b.message}</li>)}
                </ul>
              </div>
            )}

            <div>
              <label htmlFor="delete-account-password" className={`block text-sm mb-1 ${muted}`}>Password</label>
              <input id="delete-account-password" type="password" autoComplete="current-password" className={input}
                value={password} onChange={(e) => setPassword(e.target.value)} disabled={blockers.length > 0} />
              {mode === 'patient' && <p className={`text-xs mt-1 ${muted}`}>Your portal password or your account password.</p>}
            </div>
            <div>
              <label htmlFor="delete-account-phrase" className={`block text-sm mb-1 ${muted}`}>
                Type <strong>{confirmPhrase}</strong> to confirm
              </label>
              <input id="delete-account-phrase" type="text" autoComplete="off" className={input}
                value={phrase} onChange={(e) => setPhrase(e.target.value)} disabled={blockers.length > 0} />
            </div>

            {error && <p className="text-sm text-red-500" role="alert">{error.message}</p>}

            <div className="flex justify-end gap-2">
              <button type="button" onClick={onClose} className={`px-4 py-2 rounded-lg text-sm ${dark ? 'bg-slate-700 text-slate-200' : 'bg-gray-200 text-gray-800'}`}>
                Keep my account
              </button>
              <button type="submit" disabled={!ready} data-testid="confirm-delete-account"
                className="px-4 py-2 rounded-lg text-sm font-medium bg-red-600 hover:bg-red-700 text-white disabled:opacity-50">
                {busy ? 'Deleting…' : 'Delete my account'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};

export default DeleteAccountDialog;
