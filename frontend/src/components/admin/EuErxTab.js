import React, { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, Loader2, Pill, XCircle } from 'lucide-react';
import InfoTip from '../common/InfoTip';
import { cj } from '../clinical/clinicalApi';
import { refreshEuErx } from '../../hooks/useEuErx';

/**
 * Settings → E-prescribing (Europe): pick the country's national service, enter the gateway URL,
 * keys and certificates issued at onboarding, test, and switch on. Secrets are never shown again:
 * a saved one reads "Saved — leave empty to keep".
 */
export default function EuErxTab({ theme, addNotification }) {
  const dark = theme === 'dark';
  const muted = dark ? 'text-slate-400' : 'text-gray-600';
  const input = `w-full px-3 py-2 rounded-lg border text-sm ${dark ? 'bg-slate-900 border-slate-600 text-white' : 'bg-white border-gray-300 text-gray-900'}`;
  const card = `p-4 rounded-xl border ${dark ? 'bg-slate-800/50 border-slate-700' : 'bg-white border-gray-200'}`;
  const [meta, setMeta] = useState(null);
  const [error, setError] = useState(null);
  const [form, setForm] = useState({ connector: '', environment: 'sandbox', enabled: false, values: {} });
  const [secretsSet, setSecretsSet] = useState({});
  const [saved, setSaved] = useState(null);
  const [busy, setBusy] = useState(false);
  const [test, setTest] = useState(null);

  useEffect(() => {
    Promise.all([cj('/eu-erx/connectors'), cj('/eu-erx/config')]).then(([m, cfg]) => {
      setMeta(m);
      if (cfg) {
        setForm({ connector: cfg.connector, environment: cfg.environment, enabled: cfg.enabled, values: cfg.values });
        setSecretsSet(cfg.secretsSet || {}); setSaved(cfg);
        if (cfg.testStatus) setTest({ ok: cfg.testStatus === 'success', message: cfg.testMessage });
      } else setForm((f) => ({ ...f, connector: m.suggested }));
    }).catch((e) => setError(e.status === 403 && e.data?.code === 'not_europe'
      ? 'European e-prescribing is only for practices in the EU, EEA, Switzerland or the UK (England).' : e.message));
  }, []);

  const c = useMemo(() => meta?.connectors.find((x) => x.country === form.connector), [meta, form.connector]);
  const setVal = (k, v) => setForm((f) => ({ ...f, values: { ...f.values, [k]: v } }));

  const save = async () => {
    setBusy(true);
    try {
      const values = {};
      for (const f of c.fields) values[f.key] = form.values[f.key] ?? '';
      const cfg = await cj('/eu-erx/config', { method: 'PUT', body: { ...form, values } });
      setSaved(cfg); setSecretsSet(cfg.secretsSet || {});
      setForm((f) => ({ ...f, values: { ...cfg.values } }));
      refreshEuErx();
      addNotification?.('success', 'E-prescribing settings saved.');
    } catch (e) { addNotification?.('alert', e.message); } finally { setBusy(false); }
  };
  const runTest = async () => {
    setBusy(true);
    try { setTest(await cj('/eu-erx/test', { method: 'POST' })); } catch (e) { setTest({ ok: false, message: e.message }); } finally { setBusy(false); }
  };

  if (error) return <p className={muted}>{error}</p>;
  if (!meta) return <Loader2 className="w-5 h-5 animate-spin" />;

  return (
    <div className={`space-y-4 max-w-3xl ${dark ? 'text-white' : 'text-gray-900'}`} data-testid="eu-erx-tab">
      <div>
        <h2 className="text-xl font-semibold flex items-center gap-2">
          <Pill className="w-5 h-5" /> E-prescribing (Europe)
          {c && <InfoTip theme={theme} label={`How to set up ${c.network}`} tip={{ title: `${c.network} (${c.countryName})`, steps: c.steps, note: `Operator: ${c.operator}.` }} />}
        </h2>
        <p className={`text-sm mt-1 ${muted}`}>
          Send prescriptions to your country&apos;s national e-prescription service. Prescribers sign with their own card or e-ID at the gateway; AureonCare never holds signing keys.
        </p>
      </div>

      <div className={`${card} grid gap-3 md:grid-cols-3`}>
        <label className="text-sm md:col-span-1">Country / service
          <select className={`${input} mt-1`} value={form.connector} onChange={(e) => { setForm({ connector: e.target.value, environment: form.environment, enabled: false, values: {} }); setSecretsSet({}); setTest(null); }}>
            {meta.connectors.map((x) => <option key={x.country} value={x.country}>{x.countryName} — {x.network}</option>)}
          </select>
        </label>
        <label className="text-sm">Environment
          <select className={`${input} mt-1`} value={form.environment} onChange={(e) => setForm({ ...form, environment: e.target.value })}>
            <option value="sandbox">Sandbox (test)</option>
            <option value="production">Production</option>
          </select>
        </label>
        <label className="text-sm flex items-end gap-2 pb-2">
          <input type="checkbox" checked={form.enabled} onChange={(e) => setForm({ ...form, enabled: e.target.checked })} /> Switched on
        </label>
        {form.environment === 'sandbox' && !form.values.endpoint && (
          <p className={`text-xs md:col-span-3 ${muted}`}>Sandbox without a service URL simulates sending: nothing leaves AureonCare and a sample prescription number comes back.</p>
        )}
      </div>

      {c && (
        <>
          <div className={card}>
            <h3 className="font-semibold mb-2">What {c.countryName} requires</h3>
            <ul className={`text-sm list-disc pl-5 space-y-1 ${muted}`}>{c.requirements.map((r) => <li key={r}>{r}</li>)}</ul>
            <p className={`text-xs mt-2 ${muted}`}>Patients: {c.patientId.label}. Prescribers: {c.prescriberId.label} (asked once, on the first send). Medicines go by active ingredient, strength and form, or by {c.productCode} when entered.</p>
          </div>

          <div className={`${card} grid gap-3 md:grid-cols-2`}>
            {c.fields.map((f) => {
              const secret = f.kind === 'secret' || f.kind === 'pemSecret';
              const multi = f.kind === 'pem' || f.kind === 'pemSecret';
              const ph = secret && secretsSet[f.key] ? 'Saved — leave empty to keep' : (f.kind === 'url' ? 'https://' : '');
              const common = { className: `${input} mt-1`, value: form.values[f.key] || '', placeholder: ph, onChange: (e) => setVal(f.key, e.target.value), 'aria-label': f.label, autoComplete: 'off' };
              return (
                <label key={f.key} className={`text-sm ${multi || f.kind === 'url' ? 'md:col-span-2' : ''}`}>
                  {f.label}{f.required ? ' *' : ''}
                  {multi ? <textarea rows={3} {...common} className={`${common.className} font-mono text-xs`} /> : <input type={secret ? 'password' : 'text'} {...common} />}
                  {f.help && <span className={`block text-xs mt-0.5 ${muted}`}>{f.help}</span>}
                </label>
              );
            })}
          </div>
        </>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={save} disabled={busy || !c} className="px-4 py-2 rounded-lg bg-cyan-700 text-white text-sm disabled:opacity-60">Save</button>
        <button type="button" onClick={runTest} disabled={busy || !saved} className={`px-4 py-2 rounded-lg border text-sm ${dark ? 'border-slate-600' : 'border-gray-300'} disabled:opacity-60`}>Test connection</button>
        {busy && <Loader2 className="w-4 h-4 animate-spin" />}
        {test && (
          <span className={`text-sm flex items-center gap-1 ${test.ok ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-700 dark:text-red-400'}`}>
            {test.ok ? <CheckCircle2 className="w-4 h-4" /> : <XCircle className="w-4 h-4" />} {test.message}
          </span>
        )}
      </div>
    </div>
  );
}
