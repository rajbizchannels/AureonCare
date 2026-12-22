import React, { useEffect, useState } from 'react';
import { CheckCircle2, Loader2, MessageSquare, XCircle } from 'lucide-react';
import InfoTip from '../common/InfoTip';
import { cj } from '../clinical/clinicalApi';

const TIPS = {
  twilio: {
    title: 'Twilio',
    steps: [
      'Sign in at console.twilio.com (create an account if needed).',
      'Copy the Account SID and Auth Token from the Account Info panel on the console home page.',
      'Phone Numbers → Buy a number with SMS capability in your country, or create a Messaging Service and copy its SID (MG…).',
      'US numbers: register A2P 10DLC (Messaging → Regulatory Compliance) before sending, or texts are blocked.',
      'Paste the three values here, save, then send a test to your own mobile.',
    ],
    note: 'US practices: sign Twilio\'s HIPAA BAA (Security & Compliance in the console) before texting patients.',
  },
  vonage: {
    title: 'Vonage',
    steps: [
      'Sign in at dashboard.nexmo.com (Vonage API dashboard).',
      'Copy the API key and API secret from the dashboard home page.',
      'Numbers → Buy numbers for an SMS-capable number, or use an alphanumeric sender ID (up to 11 letters) where your country allows it.',
      'Paste the values here, save, then send a test to your own mobile.',
    ],
    note: 'Sender IDs are not allowed in the US and Canada: use a number there.',
  },
};

/**
 * Settings → SMS: the practice's text-message account for appointment reminders.
 * One dropdown picks the provider; only that provider's fields show. Secrets are never shown again.
 */
export default function SmsTab({ theme, addNotification }) {
  const dark = theme === 'dark';
  const muted = dark ? 'text-slate-400' : 'text-gray-600';
  const input = `w-full px-3 py-2 rounded-lg border text-sm ${dark ? 'bg-slate-900 border-slate-600 text-white' : 'bg-white border-gray-300 text-gray-900'}`;
  const card = `p-4 rounded-xl border ${dark ? 'bg-slate-800/50 border-slate-700' : 'bg-white border-gray-200'}`;
  const [cfg, setCfg] = useState(null);
  const [error, setError] = useState(null);
  const [form, setForm] = useState({ provider: 'twilio', enabled: false, values: {} });
  const [busy, setBusy] = useState(false);
  const [to, setTo] = useState('');
  const [test, setTest] = useState(null);

  const load = (c) => {
    setCfg(c);
    setForm({ provider: c.provider, enabled: c.enabled, values: { ...c.values } });
    if (c.testStatus) setTest({ ok: c.testStatus === 'success', message: c.testMessage });
  };
  useEffect(() => { cj('/sms/config').then(load).catch((e) => setError(e.message)); }, []);

  if (error) return <p className={muted}>{error}</p>;
  if (!cfg) return <Loader2 className="w-5 h-5 animate-spin" />;
  const p = cfg.providers[form.provider];
  const setVal = (k, v) => setForm((f) => ({ ...f, values: { ...f.values, [k]: v } }));
  const sameProvider = form.provider === cfg.provider;

  const save = async () => {
    setBusy(true);
    try {
      const values = {};
      for (const f of p.fields) values[f.key] = form.values[f.key] ?? '';
      load(await cj('/sms/config', { method: 'PUT', body: { ...form, values } }));
      addNotification?.('success', 'SMS settings saved.');
    } catch (e) { addNotification?.('alert', e.message); } finally { setBusy(false); }
  };
  const sendTest = async () => {
    setBusy(true);
    try { const r = await cj('/sms/test', { method: 'POST', body: { to } }); setTest({ ok: true, message: `Test sent to ${r.to}` }); }
    catch (e) { setTest({ ok: false, message: e.message }); } finally { setBusy(false); }
  };

  return (
    <div className={`space-y-4 max-w-3xl ${dark ? 'text-white' : 'text-gray-900'}`} data-testid="sms-tab">
      <div>
        <h2 className="text-xl font-semibold flex items-center gap-2">
          <MessageSquare className="w-5 h-5" /> SMS reminders
          <InfoTip theme={theme} label={`How to set up ${p.label}`} tip={TIPS[form.provider]} />
        </h2>
        <p className={`text-sm mt-1 ${muted}`}>
          Text patients who switched SMS on in their portal or app, before each appointment (same timing as email reminders).
          Texts say who and when, never the reason for the visit, and end with &quot;Reply STOP to opt out&quot;. A STOP reply switches the patient&apos;s texts off.
        </p>
        <p className={`text-sm mt-2 font-medium ${cfg.active ? 'text-emerald-700 dark:text-emerald-400' : muted}`}>
          {cfg.active
            ? (cfg.enabled ? `Texts are going out through your ${cfg.providers[cfg.provider].label} account.` : 'Texts are going out through the AureonCare account.')
            : 'Texts are off: no account is switched on.'}
        </p>
      </div>

      <div className={`${card} grid gap-3 md:grid-cols-2`}>
        <label className="text-sm">Provider
          <select className={`${input} mt-1`} value={form.provider}
            onChange={(e) => { setForm({ provider: e.target.value, enabled: false, values: e.target.value === cfg.provider ? { ...cfg.values } : {} }); setTest(null); }}>
            {Object.entries(cfg.providers).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
          </select>
        </label>
        <label className="text-sm flex items-end gap-2 pb-2">
          <input type="checkbox" checked={form.enabled} onChange={(e) => setForm({ ...form, enabled: e.target.checked })} /> Use this account
        </label>
        {p.fields.map((f) => (
          <label key={f.key} className={`text-sm ${f.key === 'from' ? 'md:col-span-2' : ''}`}>
            {f.label}{f.required ? ' *' : ''}
            <input type={f.secret ? 'password' : 'text'} className={`${input} mt-1`} value={form.values[f.key] || ''} autoComplete="off" aria-label={f.label.split(':')[0]}
              placeholder={f.secret && sameProvider && cfg.secretsSet[f.key] ? 'Saved — leave empty to keep' : ''}
              onChange={(e) => setVal(f.key, e.target.value)} />
          </label>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={save} disabled={busy} className="px-4 py-2 rounded-lg bg-cyan-700 text-white text-sm disabled:opacity-60">Save</button>
      </div>

      <div className={`${card} flex flex-wrap items-end gap-2`}>
        <label className="text-sm flex-1 min-w-[12rem]">Send a test to
          <input className={`${input} mt-1`} value={to} onChange={(e) => setTo(e.target.value)} placeholder="+44 7700 900123" aria-label="Test mobile number" inputMode="tel" />
        </label>
        <button type="button" onClick={sendTest} disabled={busy || !to.trim() || !cfg.active}
          className={`px-4 py-2 rounded-lg border text-sm ${dark ? 'border-slate-600' : 'border-gray-300'} disabled:opacity-60`}>Send test</button>
        {busy && <Loader2 className="w-4 h-4 animate-spin" />}
        {test && (
          <span className={`text-sm flex items-center gap-1 w-full ${test.ok ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-700 dark:text-red-400'}`}>
            {test.ok ? <CheckCircle2 className="w-4 h-4" /> : <XCircle className="w-4 h-4" />} {test.message}
          </span>
        )}
      </div>
    </div>
  );
}
