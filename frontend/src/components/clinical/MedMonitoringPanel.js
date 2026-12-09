import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, BellRing, CheckCircle2, Loader2, Plus, Settings2 } from 'lucide-react';
import { cj } from './clinicalApi';

const LEVEL = {
  red: 'border-red-400 bg-red-50 text-red-800 dark:bg-red-900/30 dark:text-red-200',
  amber: 'border-amber-400 bg-amber-50 text-amber-800 dark:bg-amber-900/30 dark:text-amber-200',
  info: 'border-sky-300 bg-sky-50 text-sky-800 dark:bg-sky-900/30 dark:text-sky-200',
};
const FLAG = { red: 'bg-red-600 text-white', amber: 'bg-amber-700 text-white', normal: 'bg-emerald-700 text-white' };
const STATE = { overdue: 'text-red-600 font-semibold', due_soon: 'text-amber-600', ok: '' };

/** Alerts across the patient's plans, for the top of the chart. Renders nothing when there are none. */
export function MonitoringAlerts({ patientId, onOpen, compact = false }) {
  const [plans, setPlans] = useState([]);
  useEffect(() => { cj(`/med-monitoring/patients/${patientId}`).then(setPlans).catch(() => setPlans([])); }, [patientId]);
  const alerts = plans.flatMap((p) => p.alerts.filter((a) => a.level !== 'info' || !compact).map((a) => ({ ...a, plan: p.protocolLabel })));
  if (!alerts.length) return null;
  const worst = alerts.some((a) => a.level === 'red') ? 'red' : alerts.some((a) => a.level === 'amber') ? 'amber' : 'info';
  return (
    <div className={`rounded-xl border p-3 text-sm ${LEVEL[worst]}`} role="alert" data-testid="monitoring-alerts">
      <div className="flex items-center justify-between gap-2">
        <strong className="flex items-center gap-1"><BellRing className="w-4 h-4" /> Medication monitoring</strong>
        {onOpen && <button type="button" className="underline text-xs" onClick={onOpen}>Open monitoring</button>}
      </div>
      <ul className="mt-1 space-y-0.5">
        {alerts.slice(0, 6).map((a, i) => <li key={i}><span className="font-medium">{a.plan}:</span> {a.message}</li>)}
        {alerts.length > 6 && <li>…and {alerts.length - 6} more</li>}
      </ul>
    </div>
  );
}

function TestRow({ t, plan, dark, input, onSaved, addNotification }) {
  const [val, setVal] = useState('');
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [edit, setEdit] = useState(false);
  const [bands, setBands] = useState(t.bands || {});
  const save = async () => {
    try {
      await cj(`/med-monitoring/plans/${plan.id}/results`, { method: 'POST', body: t.text ? { test_code: t.code, value_text: val, taken_on: date } : { test_code: t.code, value: val, taken_on: date } });
      setVal(''); onSaved();
    } catch (e) { addNotification?.('alert', e.message); }
  };
  const ack = async () => { try { await cj(`/med-monitoring/results/${t.latest.id}/acknowledge`, { method: 'POST' }); onSaved(); } catch (e) { addNotification?.('alert', e.message); } };
  const saveBands = async () => {
    try {
      await cj(`/med-monitoring/plans/${plan.id}`, { method: 'PUT', body: { thresholds: { ...plan.thresholds, [t.code]: bands } } });
      setEdit(false); addNotification?.('success', `Bands for ${t.label} saved for this patient.`); onSaved();
    } catch (e) { addNotification?.('alert', e.message); }
  };
  const bandText = [t.bands.redLow != null && `red < ${t.bands.redLow}`, t.bands.amberLow != null && `amber < ${t.bands.amberLow}`,
    t.bands.amberHigh != null && `amber > ${t.bands.amberHigh}`, t.bands.redHigh != null && `red ≥ ${t.bands.redHigh}`].filter(Boolean).join(' · ');
  return (
    <>
      <tr className={dark ? 'border-slate-700' : 'border-gray-200'}>
        <td className="py-1.5 pr-2 align-top">
          <div className="font-medium">{t.label}{t.optional ? <span className="text-xs font-normal opacity-70"> (if indicated)</span> : ''}</div>
          <div className="text-xs opacity-70">{t.target ? `target ${t.target} ${t.unit} · ` : ''}{bandText}{t.note ? ` · ${t.note}` : ''}</div>
        </td>
        <td className="py-1.5 pr-2 align-top whitespace-nowrap">
          {t.latest ? (
            <span className="inline-flex items-center gap-1">
              <span className={`px-1.5 rounded text-xs ${FLAG[t.flag] || FLAG.normal}`}>{t.latest.value_text || t.latest.value} {t.unit}</span>
              <span className="text-xs opacity-70">{t.latest.taken_on}{t.latest.source === 'vitals' ? ' · vitals' : ''}</span>
              {t.flag !== 'normal' && t.latest.source === 'result' && !t.latest.acknowledged && <button type="button" onClick={ack} className="text-xs underline">Acknowledge</button>}
            </span>
          ) : <span className="text-xs opacity-70">none yet</span>}
          {t.reason && t.flag !== 'normal' && <div className="text-xs opacity-80">{t.reason}</div>}
          {t.history.length > 1 && <div className="text-xs opacity-60">{t.history.slice(1, 5).map((h) => `${h.value_text || h.value} (${h.taken_on.slice(5)})`).join(' · ')}</div>}
        </td>
        <td className={`py-1.5 pr-2 align-top text-xs whitespace-nowrap ${STATE[t.state]}`}>{t.due ? (t.state === 'overdue' ? `overdue · ${t.due}` : t.due) : '—'}</td>
        <td className="py-1.5 align-top">
          {plan.status === 'active' && (
            <div className="flex flex-wrap gap-1 items-center">
              <input className={`${input} w-24`} value={val} onChange={(e) => setVal(e.target.value)} placeholder={t.text ? 'result' : t.unit || 'value'} aria-label={`${t.label} result`} inputMode={t.text ? 'text' : 'decimal'} />
              <input type="date" className={`${input} w-36`} value={date} onChange={(e) => setDate(e.target.value)} aria-label={`${t.label} date`} />
              <button type="button" onClick={save} disabled={!String(val).trim()} className="px-2 py-1 rounded bg-cyan-700 text-white text-xs disabled:opacity-50">Add</button>
              {!t.text && <button type="button" onClick={() => setEdit((v) => !v)} className="opacity-70" aria-label={`Bands for ${t.label}`}><Settings2 className="w-4 h-4" /></button>}
            </div>
          )}
        </td>
      </tr>
      {edit && (
        <tr><td colSpan={4} className="pb-2">
          <div className="flex flex-wrap gap-2 items-end text-xs">
            {[['redLow', 'Red below'], ['amberLow', 'Amber below'], ['amberHigh', 'Amber above'], ['redHigh', 'Red at or above']].map(([k, l]) => (
              <label key={k}>{l}<input className={`${input} w-20 block mt-0.5`} value={bands[k] ?? ''} onChange={(e) => setBands({ ...bands, [k]: e.target.value === '' ? null : e.target.value })} /></label>
            ))}
            <button type="button" onClick={saveBands} className="px-2 py-1 rounded bg-cyan-700 text-white">Save bands for this patient</button>
          </div>
        </td></tr>
      )}
    </>
  );
}

/** Patient chart → Monitoring: plans per medicine, each check with its latest result, due date and alerts. */
const MedMonitoringPanel = ({ patientId, theme, addNotification }) => {
  const dark = theme === 'dark';
  const muted = dark ? 'text-slate-400' : 'text-gray-500';
  const input = `px-2 py-1 rounded border text-sm ${dark ? 'bg-slate-900 border-slate-600 text-white' : 'bg-white border-gray-300 text-gray-900'}`;
  const card = `p-4 rounded-xl border ${dark ? 'bg-slate-800/50 border-slate-700' : 'bg-white border-gray-200'}`;
  const [plans, setPlans] = useState(null);
  const [protocols, setProtocols] = useState([]);
  const [start, setStart] = useState(null);
  const [showStopped, setShowStopped] = useState(false);
  const notify = useRef(addNotification); notify.current = addNotification;

  const load = useCallback(() => cj(`/med-monitoring/patients/${patientId}${showStopped ? '?all=1' : ''}`).then(setPlans)
    .catch((e) => { setPlans([]); notify.current?.('alert', e.message); }), [patientId, showStopped]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { cj('/med-monitoring/protocols').then(setProtocols).catch(() => {}); }, []);

  const startPlan = async () => {
    try { await cj(`/med-monitoring/patients/${patientId}/plans`, { method: 'POST', body: start }); setStart(null); addNotification?.('success', 'Monitoring started.'); load(); } catch (e) { addNotification?.('alert', e.message); }
  };
  const setStatus = async (plan, status) => {
    if (status === 'stopped' && !window.confirm(`Stop ${plan.protocolLabel} monitoring? Do this when the medicine is stopped.`)) return;
    try { await cj(`/med-monitoring/plans/${plan.id}`, { method: 'PUT', body: { status } }); load(); } catch (e) { addNotification?.('alert', e.message); }
  };

  if (!plans) return <p className={muted}><Loader2 className="w-4 h-4 inline animate-spin" /> Loading…</p>;
  return (
    <div className="space-y-4" data-testid="med-monitoring">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className={`text-xs ${muted} max-w-3xl`}>
          Schedules and bands follow common UK/EU guidance (NICE, BNF, the clozapine monitoring service, MHRA for valproate). Check them against your
          local protocol; you can change the bands for a patient. Prescribing clozapine, lithium, valproate, carbamazepine or an antipsychotic starts the matching plan.
        </p>
        <div className="flex gap-2 items-center">
          <label className="text-xs flex items-center gap-1"><input type="checkbox" checked={showStopped} onChange={(e) => setShowStopped(e.target.checked)} /> show stopped</label>
          <button type="button" onClick={() => setStart({ protocol: protocols[0] ? protocols[0].code : 'lithium', medication_name: '', started_on: new Date().toISOString().slice(0, 10) })}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-cyan-700 text-white text-sm"><Plus className="w-4 h-4" /> Start monitoring</button>
        </div>
      </div>
      {start && (
        <div className={card}>
          <div className="flex flex-wrap gap-2 items-end text-sm">
            <label>Protocol<select className={`${input} block mt-1`} value={start.protocol} onChange={(e) => setStart({ ...start, protocol: e.target.value })}>
              {protocols.map((p) => <option key={p.code} value={p.code}>{p.label}</option>)}</select></label>
            <label>Medicine<input className={`${input} block mt-1`} value={start.medication_name} onChange={(e) => setStart({ ...start, medication_name: e.target.value })} placeholder="e.g. Lithium carbonate 400 mg" /></label>
            <label>Started on<input type="date" className={`${input} block mt-1`} value={start.started_on} onChange={(e) => setStart({ ...start, started_on: e.target.value })} /></label>
            <button type="button" onClick={startPlan} className="px-3 py-1.5 rounded-lg bg-cyan-700 text-white">Start</button>
            <button type="button" onClick={() => setStart(null)} className={`px-3 py-1.5 rounded-lg border ${dark ? 'border-slate-600' : 'border-gray-300'}`}>Cancel</button>
          </div>
          <p className={`text-xs mt-2 ${muted}`}>{(protocols.find((p) => p.code === start.protocol) || {}).summary}</p>
        </div>
      )}
      {!plans.length && <p className={`text-sm ${muted}`}>No medication is being monitored for this patient.</p>}
      {plans.map((plan) => (
        <div key={plan.id} className={card}>
          <div className="flex flex-wrap justify-between gap-2">
            <div>
              <h3 className="font-semibold">{plan.protocolLabel}{plan.medication_name ? <span className={`font-normal ${muted}`}> · {plan.medication_name}</span> : null}</h3>
              <p className={`text-xs ${muted}`}>Started {plan.started_on} · {plan.status}{plan.summary ? ` · ${plan.summary}` : ''}</p>
            </div>
            <div className="flex gap-2 text-xs">
              {plan.status === 'active' && <button type="button" onClick={() => setStatus(plan, 'paused')} className="underline">Pause</button>}
              {plan.status === 'paused' && <button type="button" onClick={() => setStatus(plan, 'active')} className="underline">Resume</button>}
              {plan.status !== 'stopped' && <button type="button" onClick={() => setStatus(plan, 'stopped')} className="underline text-red-600">Stop</button>}
            </div>
          </div>
          {plan.alerts.length > 0 ? (
            <ul className="mt-2 space-y-1">
              {plan.alerts.map((a, i) => (
                <li key={i} className={`flex items-start gap-1 rounded border px-2 py-1 text-sm ${LEVEL[a.level]}`}>
                  <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" /> {a.message}
                </li>
              ))}
            </ul>
          ) : plan.status === 'active' && <p className="mt-2 text-sm text-emerald-600 flex items-center gap-1"><CheckCircle2 className="w-4 h-4" /> Up to date, all in range.</p>}
          <div className="overflow-x-auto mt-3">
            <table className="w-full text-sm">
              <thead><tr className={`text-left text-xs ${muted}`}><th className="pr-2">Check</th><th className="pr-2">Latest</th><th className="pr-2">Next due</th><th>Add a result</th></tr></thead>
              <tbody className={`divide-y ${dark ? 'divide-slate-700' : 'divide-gray-200'}`}>
                {plan.tests.map((t) => <TestRow key={t.code} t={t} plan={plan} dark={dark} input={input} onSaved={load} addNotification={addNotification} />)}
              </tbody>
            </table>
          </div>
        </div>
      ))}
    </div>
  );
};

export default MedMonitoringPanel;
