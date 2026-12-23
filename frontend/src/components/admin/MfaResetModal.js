import React, { useEffect, useState } from 'react';
import { ShieldOff, X, Loader2, History } from 'lucide-react';

// Admin dialog: reset a staff member's two-factor authentication, with a category and a written
// reason that are kept in the reset history and the audit log. Shows earlier resets for context.
export const MFA_RESET_CATEGORIES = {
  lost_device: 'Lost or stolen phone',
  new_device: 'New or replaced phone',
  locked_out: 'Locked out (no codes)',
  security_concern: 'Security concern',
  other: 'Other',
};
const MIN = 10;
const MAX = 1000;

const MfaResetModal = ({ person, theme, api, onClose, onDone }) => {
  const dark = theme === 'dark';
  const [category, setCategory] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [history, setHistory] = useState(null);

  useEffect(() => {
    let live = true;
    api.getUserMfaResets(person.id).then((r) => { if (live) setHistory(r.resets || []); }).catch(() => { if (live) setHistory([]); });
    return () => { live = false; };
  }, [api, person.id]);

  const name = person.name || [person.firstName, person.lastName].filter(Boolean).join(' ') || person.email;
  const trimmed = reason.trim();
  const ready = category && trimmed.length >= MIN && trimmed.length <= MAX && !busy;
  const muted = dark ? 'text-slate-400' : 'text-gray-600';
  const strong = dark ? 'text-white' : 'text-gray-900';
  const field = `w-full px-3 py-2 rounded-lg border text-sm ${dark ? 'bg-slate-900 border-slate-600 text-white' : 'bg-white border-gray-300 text-gray-900'}`;

  const submit = async () => {
    setBusy(true); setError(null);
    try {
      const r = await api.resetUserMfa(person.id, { category, reason: trimmed });
      onDone(r);
    } catch (e) { setError(e.message || 'Could not reset two-factor authentication.'); }
    finally { setBusy(false); }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" role="dialog" aria-modal="true" aria-labelledby="mfa-reset-title">
      <div className={`w-full max-w-lg rounded-xl shadow-xl max-h-[90vh] overflow-y-auto ${dark ? 'bg-slate-800 text-white' : 'bg-white text-gray-900'}`}>
        <div className={`flex items-center justify-between px-5 py-4 border-b ${dark ? 'border-slate-700' : 'border-gray-200'}`}>
          <h2 id="mfa-reset-title" className="text-lg font-semibold flex items-center gap-2"><ShieldOff className="w-5 h-5 text-amber-500" /> Reset two-factor authentication</h2>
          <button type="button" onClick={onClose} aria-label="Close"><X className={`w-5 h-5 ${muted}`} /></button>
        </div>
        <div className="px-5 py-4 space-y-4">
          <p className={`text-sm ${muted}`}>
            For <span className={`font-medium ${strong}`}>{name}</span>. Their authenticator app and recovery codes stop working, they are signed out everywhere, and they get an email about it. If your practice requires two-factor authentication, they set it up again at their next sign-in.
          </p>
          <div className={`rounded-md p-3 text-sm ${dark ? 'bg-amber-500/10 text-amber-100' : 'bg-amber-50 text-amber-900'}`}>
            Confirm who is asking before you reset, for example in person or by calling a number you already have for them. A reset request from someone pretending to be staff is a common way into accounts.
          </div>
          <fieldset>
            <legend className={`text-sm font-medium ${strong}`}>Why <span className="text-red-500">*</span></legend>
            <div className="grid gap-1 mt-1 sm:grid-cols-2">
              {Object.entries(MFA_RESET_CATEGORIES).map(([k, label]) => (
                <label key={k} className="flex items-center gap-2 text-sm py-1">
                  <input type="radio" name="mfa-reset-category" value={k} checked={category === k} onChange={() => setCategory(k)} />
                  <span className={strong}>{label}</span>
                </label>
              ))}
            </div>
          </fieldset>
          <label className="block text-sm">
            <span className={`font-medium ${strong}`}>Reason for the reset <span className="text-red-500">*</span></span>
            <textarea value={reason} onChange={(e) => setReason(e.target.value.slice(0, MAX))} rows={3} className={`${field} mt-1`}
              placeholder="e.g. Phone stolen on 22 Dec; identity confirmed in person at reception." aria-describedby="mfa-reset-reason-help" />
            <span id="mfa-reset-reason-help" className={`block text-xs mt-1 ${muted}`}>
              Kept in the reset history and the audit log. At least {MIN} characters ({trimmed.length}/{MAX}).
            </span>
          </label>
          {error ? <p className="text-sm text-red-600" role="alert">{error}</p> : null}

          <div>
            <h3 className={`text-sm font-medium flex items-center gap-1.5 ${strong}`}><History className="w-4 h-4" /> Earlier resets</h3>
            {history === null ? <p className={`text-xs mt-1 ${muted}`}>Loading…</p>
              : history.length === 0 ? <p className={`text-xs mt-1 ${muted}`}>None.</p>
                : (
                  <ul className="mt-1 space-y-2">
                    {history.map((h) => (
                      <li key={h.id} className={`text-xs rounded-md p-2 ${dark ? 'bg-slate-900' : 'bg-gray-50'}`}>
                        <span className={strong}>{new Date(h.created_at).toLocaleString()}</span> · {h.category_label} · by {h.reset_by_name || h.reset_by_email || 'an administrator'}
                        <div className={`mt-0.5 ${muted}`}>{h.reason}</div>
                      </li>
                    ))}
                  </ul>
                )}
          </div>
        </div>
        <div className={`flex justify-end gap-2 px-5 py-4 border-t ${dark ? 'border-slate-700' : 'border-gray-200'}`}>
          <button type="button" onClick={onClose} className={`px-4 py-2 rounded-lg text-sm ${dark ? 'border border-slate-600 hover:bg-slate-700' : 'border border-gray-300 hover:bg-gray-50'}`}>Cancel</button>
          <button type="button" onClick={submit} disabled={!ready} className="px-4 py-2 rounded-lg text-sm font-medium bg-amber-600 hover:bg-amber-700 text-white disabled:opacity-50 inline-flex items-center gap-1.5">
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <ShieldOff className="w-4 h-4" />} Reset 2FA
          </button>
        </div>
      </div>
    </div>
  );
};

export default MfaResetModal;
