import React, { useCallback, useEffect, useState } from 'react';
import { Cloud, Loader2, CheckCircle, AlertTriangle, ToggleLeft, ToggleRight } from 'lucide-react';
import { apiFetch } from '../../api/apiService';
import { refreshSelfHosted } from '../../hooks/useSelfHosted';

/**
 * Settings → AureonCare Connect (installed servers only; backend/services/connectClient.js).
 *
 * Off by default. Switched on, WhatsApp messages and the Zoom sign-in reach this server through
 * AureonCare's cloud: they are encrypted there to this server's own key, wait until this server
 * collects them, and are then deleted. An administrator chooses the services and accepts that.
 */
const SERVICES = [
  { key: 'whatsapp', name: 'WhatsApp', what: 'Connect your number in one click; patients\' replies, confirmations and button taps reach this server.' },
  { key: 'zoom', name: 'Zoom', what: 'Connect your Zoom account in one click and keep it signed in.' },
];

const ConnectTab = ({ theme, addNotification }) => {
  const dark = theme === 'dark';
  const card = `rounded-xl border p-5 ${dark ? 'bg-slate-800/60 border-slate-700' : 'bg-white border-gray-200'}`;
  const text = dark ? 'text-white' : 'text-gray-900';
  const muted = dark ? 'text-slate-400' : 'text-gray-600';
  const btn = 'px-4 py-2 rounded-lg text-sm font-medium disabled:opacity-50';
  const [s, setS] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [chosen, setChosen] = useState(['whatsapp', 'zoom']);
  const [accept, setAccept] = useState(false);

  const call = useCallback(async (path, method = 'GET', payload) => {
    const r = await apiFetch(`/self-hosted/connect${path}`, { method, ...(payload ? { body: JSON.stringify(payload) } : {}) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || 'That did not work.');
    return j;
  }, []);

  const reload = useCallback(() => call('').then((x) => { setS(x); if (x.enabled) setChosen(x.services || []); }).catch((e) => setError(e.message)), [call]);
  useEffect(() => { reload(); }, [reload]);

  const run = async (key, fn, done) => {
    setBusy(key); setError('');
    try { const x = await fn(); setS(x); if (x.enabled) setChosen(x.services || []); await refreshSelfHosted(); if (done) addNotification?.('success', done); }
    catch (e) { setError(e.message); addNotification?.('alert', e.message); }
    finally { setBusy(''); }
  };

  const toggle = (k) => setChosen((c) => (c.includes(k) ? c.filter((x) => x !== k) : [...c, k]));

  if (!s && !error) return <div className={muted}><Loader2 className="w-4 h-4 inline animate-spin" /> Loading…</div>;

  return (
    <div className="space-y-6 max-w-3xl">
      <div>
        <h2 className={`text-xl font-semibold flex items-center gap-2 ${text}`}><Cloud className="w-5 h-5" /> AureonCare Connect</h2>
        <p className={`text-sm mt-1 ${muted}`}>
          Your AureonCare server is not reachable from the internet, so WhatsApp and Zoom cannot call it back. Connect lets them reach it through AureonCare's cloud, with no router or firewall changes. It is optional; everything else keeps working without it.
        </p>
      </div>

      {error && <div className={`p-3 rounded-lg text-sm flex gap-2 ${dark ? 'bg-red-900/30 text-red-300' : 'bg-red-50 text-red-700'}`}><AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />{error}</div>}

      {s && (
        <div className={card}>
          <div className="flex items-center justify-between gap-4">
            <div>
              <p className={`font-semibold ${text}`}>{s.enabled ? 'On' : 'Off'}</p>
              {s.enabled && (
                <p className={`text-sm mt-1 ${muted}`}>
                  Switched on by {s.acceptedBy || 'an administrator'}{s.acceptedAt ? ` on ${new Date(s.acceptedAt).toLocaleDateString()}` : ''}.
                  {' '}{s.lastSeenAt ? `Last contact with AureonCare ${new Date(s.lastSeenAt).toLocaleString()}.` : 'Not in contact with AureonCare yet.'}
                </p>
              )}
            </div>
            {s.enabled ? <CheckCircle className="w-6 h-6 text-green-500" /> : null}
          </div>
          {s.enabled && s.lastError && (
            <p className={`mt-3 text-sm flex gap-2 ${dark ? 'text-amber-300' : 'text-amber-700'}`}><AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />{s.lastError}</p>
          )}

          <div className="mt-4 space-y-3">
            {SERVICES.map((v) => {
              const on = chosen.includes(v.key);
              return (
                <button key={v.key} type="button" onClick={() => toggle(v.key)} className="w-full flex items-start gap-3 text-left" aria-pressed={on}>
                  {on ? <ToggleRight className="w-8 h-8 text-green-500 shrink-0" /> : <ToggleLeft className={`w-8 h-8 shrink-0 ${muted}`} />}
                  <span><span className={`block text-sm font-medium ${text}`}>{v.name}</span><span className={`block text-sm ${muted}`}>{v.what}</span></span>
                </button>
              );
            })}
          </div>

          {!s.enabled && (
            <div className={`mt-5 p-4 rounded-lg text-sm ${dark ? 'bg-slate-900/60 text-slate-300' : 'bg-gray-50 text-gray-700'}`}>
              <p className={`font-medium ${text}`}>Before you switch it on</p>
              <ul className="mt-2 space-y-1 list-disc pl-5">
                <li>Messages patients send to your WhatsApp number, and your Zoom sign-in, pass through AureonCare's cloud on their way to this server.</li>
                <li>They are encrypted there at once with a key only this server holds, and deleted as soon as this server collects them (at most 7 days if it is off).</li>
                <li>Your patient records stay on this server. Nothing else is sent to AureonCare.</li>
                <li>AureonCare's Business Associate Agreement and data processing agreement cover what passes through Connect (Settings → Business Associate Agreement).</li>
              </ul>
              <label className="mt-3 flex items-start gap-2 cursor-pointer">
                <input type="checkbox" className="mt-1" checked={accept} onChange={(e) => setAccept(e.target.checked)} />
                <span>I am an administrator of this practice and I accept this for the services chosen above.</span>
              </label>
            </div>
          )}

          <div className="mt-5 flex flex-wrap gap-3">
            {s.enabled ? (
              <>
                <button type="button" disabled={!!busy} className={`${btn} bg-blue-600 text-white`}
                  onClick={() => run('save', () => call('/services', 'PUT', { services: chosen }), 'Saved.')}>
                  {busy === 'save' ? <Loader2 className="w-4 h-4 inline animate-spin" /> : null} Save
                </button>
                <button type="button" disabled={!!busy} className={`${btn} ${dark ? 'bg-slate-700 text-slate-200' : 'bg-gray-100 text-gray-800'}`}
                  onClick={() => { if (window.confirm('Switch AureonCare Connect off? WhatsApp replies and Zoom refreshes stop reaching this server. Messages waiting at AureonCare are deleted.')) run('off', () => call('/disable', 'POST', {}), 'AureonCare Connect is off.'); }}>
                  {busy === 'off' ? <Loader2 className="w-4 h-4 inline animate-spin" /> : null} Switch off
                </button>
              </>
            ) : (
              <button type="button" disabled={!!busy || !accept || !chosen.length} className={`${btn} bg-blue-600 text-white`}
                onClick={() => run('on', () => call('/enable', 'POST', { accept: true, services: chosen }), 'AureonCare Connect is on. Connect WhatsApp or Zoom on their pages.')}>
                {busy === 'on' ? <Loader2 className="w-4 h-4 inline animate-spin" /> : null} Switch on
              </button>
            )}
          </div>
        </div>
      )}

      <p className={`text-sm ${muted}`}>Google Meet, Google Drive, Microsoft Teams and OneDrive do not need Connect: they sign in directly from this server.</p>
    </div>
  );
};

export default ConnectTab;
