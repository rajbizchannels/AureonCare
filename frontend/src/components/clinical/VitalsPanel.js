import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Loader2, Plus, TrendingDown, TrendingUp, Minus, Trash2, Activity } from 'lucide-react';
import { cj } from './clinicalApi';

/**
 * Patient ▸ Vitals: record vitals and body measures, and see their trends (backend: /api/vitals).
 * Values are stored metric; the form takes metric or imperial and the server converts.
 */
const RANGES = [['3m', 'Last 3 months', 90], ['6m', 'Last 6 months', 182], ['1y', 'Last year', 365], ['all', 'All time', null]];
// Charts shown, in order; BMI and waist-to-hip are worked out by the server.
const CHARTS = ['weight_kg', 'bmi', 'waist_cm', 'systolic', 'diastolic', 'heart_rate', 'blood_glucose_mmol', 'body_fat_pct', 'spo2', 'temperature_c', 'pain_score', 'waist_hip_ratio'];
const TABLE = [['systolic', 'BP'], ['heart_rate', 'HR'], ['weight_kg', 'Weight'], ['bmi', 'BMI'], ['waist_cm', 'Waist'], ['temperature_c', 'Temp'], ['spo2', 'SpO₂'], ['blood_glucose_mmol', 'Glucose']];

const fmtDate = (d) => new Date(d).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
const nowLocal = () => { const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 16); };

function TrendChart({ s, dark }) {
  const W = 300; const H = 90; const pad = 8;
  const pts = s.points;
  const t0 = new Date(pts[0].at).getTime(); const t1 = new Date(pts[pts.length - 1].at).getTime();
  const lo = Math.min(...pts.map((p) => p.value)); const hi = Math.max(...pts.map((p) => p.value));
  const span = hi - lo || Math.max(1, Math.abs(hi) * 0.05);
  const x = (p) => pad + (t1 === t0 ? (W - 2 * pad) / 2 : ((new Date(p.at).getTime() - t0) / (t1 - t0)) * (W - 2 * pad));
  const y = (v) => H - pad - ((v - lo + span * 0.1) / (span * 1.2)) * (H - 2 * pad);
  const line = dark ? '#5eead4' : '#0f766e';
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto" role="img" aria-label={`${s.label} over time`}>
      <line x1={pad} x2={W - pad} y1={H - pad} y2={H - pad} stroke={dark ? '#334155' : '#e5e7eb'} />
      {pts.length > 1 && <polyline fill="none" stroke={line} strokeWidth="2" strokeLinejoin="round" points={pts.map((p) => `${x(p)},${y(p.value)}`).join(' ')} />}
      {pts.map((p) => <circle key={p.id + p.at} cx={x(p)} cy={y(p.value)} r="3" fill={line}><title>{`${fmtDate(p.at)}: ${p.value} ${s.unit}`}</title></circle>)}
    </svg>
  );
}

const Change = ({ s }) => {
  if (s.change == null) return null;
  const Icon = s.change > 0 ? TrendingUp : s.change < 0 ? TrendingDown : Minus;
  return <span className="inline-flex items-center gap-1 text-xs"><Icon className="w-3.5 h-3.5" />{s.change > 0 ? '+' : ''}{s.change} {s.unit}{s.changePct != null ? ` (${s.changePct > 0 ? '+' : ''}${s.changePct}%)` : ''}</span>;
};

const EMPTY = { measured_at: '', systolic: '', diastolic: '', heart_rate: '', respiratory_rate: '', temperature: '', spo2: '', weight: '', height: '', waist: '', hip: '', body_fat_pct: '', glucose: '', pain_score: '', notes: '' };

const VitalsPanel = ({ patientId, theme, addNotification }) => {
  const dark = theme === 'dark';
  const text = dark ? 'text-white' : 'text-gray-900';
  const muted = dark ? 'text-slate-400' : 'text-gray-600';
  const card = `rounded-xl border p-4 ${dark ? 'bg-slate-800/60 border-slate-700' : 'bg-white border-gray-200'}`;
  const input = `w-full px-2.5 py-1.5 text-sm border rounded-lg ${dark ? 'bg-slate-700 border-slate-600 text-white' : 'bg-white border-gray-300 text-gray-900'}`;
  const [range, setRange] = useState('6m');
  const [trends, setTrends] = useState(null);
  const [rows, setRows] = useState([]);
  const [error, setError] = useState('');
  const [open, setOpen] = useState(false);
  const [imperial, setImperial] = useState(false);
  const [form, setForm] = useState(EMPTY);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const days = RANGES.find((r) => r[0] === range)[2];
    const from = days ? new Date(Date.now() - days * 864e5).toISOString() : '';
    try {
      const [t, list] = await Promise.all([
        cj(`/vitals/patients/${patientId}/trends${from ? `?from=${encodeURIComponent(from)}` : ''}`),
        cj(`/vitals/patients/${patientId}?limit=12`),
      ]);
      setTrends(t); setRows(list); setError('');
    } catch (e) { setError(e.message); }
  }, [patientId, range]);
  useEffect(() => { load(); }, [load]);

  const save = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      const body = Object.fromEntries(Object.entries(form).filter(([, v]) => v !== ''));
      if (body.measured_at) body.measured_at = new Date(body.measured_at).toISOString();
      body.units = imperial ? { weight: 'lb', height: 'in', waist: 'in', hip: 'in', temperature: 'F', glucose: 'mg/dL' } : {};
      await cj(`/vitals/patients/${patientId}`, { method: 'POST', body });
      setForm(EMPTY); setOpen(false);
      addNotification?.('success', 'Measurements recorded.');
      await load();
    } catch (err) { addNotification?.('alert', err.message); } finally { setBusy(false); }
  };
  const voidRow = async (id) => {
    if (!window.confirm('Remove this measurement as entered in error? It stays in the audit history.')) return;
    try { await cj(`/vitals/${id}`, { method: 'DELETE' }); await load(); } catch (err) { addNotification?.('alert', err.message); }
  };

  const series = useMemo(() => (trends ? CHARTS.map((k) => trends.metrics[k]).filter(Boolean) : []), [trends]);
  const field = (k, label, unitMetric, unitImperial, step = 'any') => (
    <label className={`text-xs ${muted}`} key={k}>
      {label}{(unitMetric || unitImperial) ? ` (${imperial && unitImperial ? unitImperial : unitMetric})` : ''}
      <input type="number" step={step} inputMode="decimal" className={`${input} mt-1`} value={form[k]} onChange={(e) => setForm({ ...form, [k]: e.target.value })} />
    </label>
  );

  if (!trends && !error) return <div className={muted}><Loader2 className="w-4 h-4 inline animate-spin" /> Loading vitals…</div>;

  return (
    <div className="space-y-4" data-testid="vitals-panel">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className={`font-semibold flex items-center gap-2 ${text}`}><Activity className="w-5 h-5 text-teal-500" /> Vitals and body measures</h3>
        <div className="flex items-center gap-2">
          <select aria-label="Time range" className={`${input} w-auto`} value={range} onChange={(e) => setRange(e.target.value)}>
            {RANGES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
          <button type="button" onClick={() => { setOpen(!open); if (!open && !form.measured_at) setForm({ ...form, measured_at: nowLocal() }); }}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-sm font-medium bg-cyan-700 text-white"><Plus className="w-4 h-4" /> Record</button>
        </div>
      </div>
      {error ? <div className="rounded-lg border border-red-300 bg-red-50 text-red-800 p-3 text-sm">{error}</div> : null}

      {open && (
        <form onSubmit={save} className={card} aria-label="Record vitals">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <label className={`text-xs ${muted}`}>Measured at
              <input type="datetime-local" className={`${input} mt-1`} value={form.measured_at} max={nowLocal()} onChange={(e) => setForm({ ...form, measured_at: e.target.value })} />
            </label>
            <label className={`flex items-center gap-2 text-sm ${text}`}><input type="checkbox" checked={imperial} onChange={(e) => setImperial(e.target.checked)} /> Imperial units (lb, in, °F, mg/dL)</label>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-3">
            {field('systolic', 'Systolic', 'mmHg', null, '1')}
            {field('diastolic', 'Diastolic', 'mmHg', null, '1')}
            {field('heart_rate', 'Heart rate', 'bpm', null, '1')}
            {field('respiratory_rate', 'Resp. rate', '/min', null, '1')}
            {field('temperature', 'Temperature', '°C', '°F')}
            {field('spo2', 'SpO₂', '%', null, '1')}
            {field('weight', 'Weight', 'kg', 'lb')}
            {field('height', 'Height', 'cm', 'in')}
            {field('waist', 'Waist', 'cm', 'in')}
            {field('hip', 'Hip', 'cm', 'in')}
            {field('body_fat_pct', 'Body fat', '%', null)}
            {field('glucose', 'Glucose', 'mmol/L', 'mg/dL')}
            {field('pain_score', 'Pain', '0–10', null, '1')}
          </div>
          <label className={`block text-xs mt-3 ${muted}`}>Notes
            <input className={`${input} mt-1`} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
          </label>
          <div className="mt-3 flex gap-2">
            <button type="submit" disabled={busy} className="px-4 py-2 rounded-lg text-sm font-medium bg-cyan-700 text-white disabled:opacity-50">{busy ? 'Saving…' : 'Save'}</button>
            <button type="button" onClick={() => setOpen(false)} className={`px-4 py-2 rounded-lg text-sm ${dark ? 'bg-slate-700 text-slate-200' : 'bg-gray-100 text-gray-800'}`}>Cancel</button>
          </div>
        </form>
      )}

      {trends && (trends.categories.bmi || trends.categories.bloodPressure) ? (
        <div className="flex flex-wrap gap-2 text-sm">
          {trends.categories.bmi ? <span className={`px-2.5 py-1 rounded-full ${dark ? 'bg-slate-700 text-slate-100' : 'bg-gray-100 text-gray-800'}`}>BMI: {trends.categories.bmi}</span> : null}
          {trends.categories.bloodPressure ? <span className={`px-2.5 py-1 rounded-full ${/hypertens|crisis/i.test(trends.categories.bloodPressure) ? 'bg-amber-100 text-amber-900' : dark ? 'bg-slate-700 text-slate-100' : 'bg-gray-100 text-gray-800'}`}>Blood pressure: {trends.categories.bloodPressure}</span> : null}
        </div>
      ) : null}

      {series.length ? (
        <div className="grid sm:grid-cols-2 xl:grid-cols-3 gap-3">
          {series.map((s) => (
            <div key={s.metric} className={card} data-testid={`vitals-trend-${s.metric}`}>
              <div className="flex items-baseline justify-between gap-2">
                <p className={`text-sm font-medium ${text}`}>{s.label}</p>
                <span className={`text-xs ${muted}`}>{s.count} reading{s.count === 1 ? '' : 's'}</span>
              </div>
              <p className={`text-2xl font-semibold ${text}`}>{s.latest.value}<span className={`text-sm font-normal ml-1 ${muted}`}>{s.unit}</span></p>
              <div className={`flex justify-between text-xs ${muted}`}><span>{fmtDate(s.latest.at)}</span><Change s={s} /></div>
              <TrendChart s={s} dark={dark} />
            </div>
          ))}
        </div>
      ) : <p className={`text-sm ${muted}`}>No measurements in this period. Use Record to add the first.</p>}

      {rows.length ? (
        <div className={`${card} overflow-x-auto`}>
          <p className={`text-sm font-medium mb-2 ${text}`}>Recent measurements</p>
          <table className="w-full text-sm">
            <thead><tr className={muted}><th className="text-left font-normal py-1 pr-3">Date</th>{TABLE.map(([, l]) => <th key={l} className="text-right font-normal py-1 px-2">{l}</th>)}<th /></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className={`border-t ${dark ? 'border-slate-700 text-slate-200' : 'border-gray-100 text-gray-800'}`}>
                  <td className="py-1.5 pr-3 whitespace-nowrap">{fmtDate(r.measured_at)}</td>
                  {TABLE.map(([k]) => <td key={k} className="text-right px-2">{k === 'systolic' ? (r.systolic != null ? `${r.systolic}/${r.diastolic ?? '–'}` : '–') : r[k] != null ? Number(r[k]) : '–'}</td>)}
                  <td className="text-right"><button type="button" aria-label="Remove as entered in error" onClick={() => voidRow(r.id)} className="text-red-500 p-1"><Trash2 className="w-4 h-4" /></button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </div>
  );
};

export default VitalsPanel;
