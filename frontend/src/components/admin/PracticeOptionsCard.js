import React, { useEffect, useState } from 'react';
import { ToggleLeft, ToggleRight, Loader2 } from 'lucide-react';
import { cj, refreshClinicalFeatures } from '../clinical/clinicalApi';

// Settings → Practice settings → Practice options: which optional parts of the patient chart the
// practice uses. Each switch saves at once. Off hides the chart tab; nothing recorded is deleted.
const OPTIONS = [
  { key: 'insurance', label: 'We accept insurance', help: 'Shows the Insurance tab in the patient chart. Switch off for a self-pay or private practice.' },
  { key: 'memberships', label: 'Memberships', help: 'Shows the Membership tab in the patient chart, for practices that sell membership plans.' },
  { key: 'part2', label: '42 CFR Part 2 programme', help: 'Shows the 42 CFR Part 2 tab (substance use disorder consents) in the patient chart.', usOnly: true },
];

export default function PracticeOptionsCard({ theme, isAdmin, us, addNotification }) {
  const dark = theme === 'dark';
  const [opts, setOpts] = useState(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  useEffect(() => { cj('/practice-setup/state').then((s) => setOpts(s.practiceOptions || {})).catch((e) => setError(e.message)); }, []);

  const toggle = async (key) => {
    setBusy(key); setError('');
    try {
      const r = await cj('/practice-setup/options', { method: 'PUT', body: { [key]: !opts[key] } });
      setOpts(r.practiceOptions);
      refreshClinicalFeatures();
      addNotification?.('success', 'Practice options saved.');
    } catch (e) { setError(e.message); } finally { setBusy(''); }
  };

  const muted = dark ? 'text-slate-400' : 'text-gray-600';
  return (
    <div className={`rounded-xl border p-5 ${dark ? 'bg-slate-800/60 border-slate-700' : 'bg-white border-gray-200'}`} data-testid="practice-options">
      <h3 className={`font-semibold ${dark ? 'text-white' : 'text-gray-900'}`}>Practice options</h3>
      <p className={`mt-1 text-sm ${muted}`}>Choose what your practice uses. Switching one off hides it from the patient chart; nothing already recorded is deleted.</p>
      {error ? <p className="mt-2 text-sm text-red-600">{error}</p> : null}
      {!opts ? <p className={`mt-3 text-sm ${muted}`}>Loading…</p> : (
        <ul className={`mt-3 divide-y ${dark ? 'divide-slate-700' : 'divide-gray-100'}`}>
          {OPTIONS.filter((o) => !o.usOnly || us).map((o) => (
            <li key={o.key} className="flex items-center justify-between gap-3 py-2">
              <div className="min-w-0">
                <p className={`text-sm ${dark ? 'text-white' : 'text-gray-900'}`}>{o.label}</p>
                <p className={`text-xs ${muted}`}>{o.help}</p>
              </div>
              <button type="button" role="switch" aria-checked={!!opts[o.key]} aria-label={`${o.label}: ${opts[o.key] ? 'on' : 'off'}`}
                disabled={!isAdmin || !!busy} onClick={() => toggle(o.key)} className="shrink-0 disabled:opacity-50">
                {busy === o.key ? <Loader2 className="w-6 h-6 animate-spin" />
                  : opts[o.key] ? <ToggleRight className="w-8 h-8 text-green-500" /> : <ToggleLeft className={`w-8 h-8 ${dark ? 'text-slate-500' : 'text-gray-400'}`} />}
              </button>
            </li>
          ))}
        </ul>
      )}
      {!isAdmin ? <p className={`mt-2 text-xs ${muted}`}>Only an admin can change these.</p> : null}
    </div>
  );
}
