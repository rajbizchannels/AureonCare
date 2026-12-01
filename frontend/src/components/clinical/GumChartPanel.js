import React, { useCallback, useEffect, useState } from 'react';
import { Loader2, Plus, Save, TrendingDown, TrendingUp } from 'lucide-react';
import { cj } from './clinicalApi';

/**
 * Gum (periodontal) charting: six sites per tooth — probing depth, recession, bleeding, plaque —
 * plus mobility and furcation; summary figures and the change since the previous examination.
 * Backend: /api/dental-chart/patients/:id/perio and /api/dental-chart/perio/:id.
 */
const UPPER = ['18', '17', '16', '15', '14', '13', '12', '11', '21', '22', '23', '24', '25', '26', '27', '28'];
const LOWER = ['48', '47', '46', '45', '44', '43', '42', '41', '31', '32', '33', '34', '35', '36', '37', '38'];
const blankTooth = () => ({ missing: false, pd: Array(6).fill(null), rec: Array(6).fill(null), bop: Array(6).fill(false), plaque: Array(6).fill(false), supp: Array(6).fill(false), mobility: null, furcation: null });
const pdColour = (v) => (v == null ? '' : v >= 6 ? 'bg-red-500/80 text-white' : v >= 4 ? 'bg-amber-400/80 text-gray-900' : '');

function Delta({ v, unit = '', goodWhenDown = true }) {
  if (v == null || v === 0) return null;
  const good = goodWhenDown ? v < 0 : v > 0;
  const Icon = v < 0 ? TrendingDown : TrendingUp;
  return <span className={`inline-flex items-center gap-0.5 text-xs ${good ? 'text-emerald-500' : 'text-red-500'}`}><Icon className="w-3 h-3" />{v > 0 ? '+' : ''}{v}{unit}</span>;
}

function Arch({ teeth, order, setTooth, readOnly, dark, label }) {
  const base = dark ? 'border-slate-600 bg-slate-800 text-white' : 'border-gray-300 bg-white text-gray-900';
  const cell = `w-6 h-6 text-center text-xs rounded border ${base}`;
  const pdCell = (v) => `w-6 h-6 text-center text-xs rounded border ${pdColour(v) || base} ${pdColour(v) ? (dark ? 'border-slate-600' : 'border-gray-300') : ''}`;
  const site = (tooth, t, key, i) => (
    <input key={`${key}${i}`} aria-label={`Tooth ${tooth} ${key} site ${i + 1}`} disabled={readOnly || t.missing} inputMode="numeric"
      className={`${key === 'pd' ? pdCell(t.pd[i]) : cell} disabled:opacity-60`} value={t[key][i] ?? ''}
      onChange={(e) => { const v = e.target.value.replace(/[^0-9-]/g, '').slice(0, 2); const arr = [...t[key]]; arr[i] = v === '' || v === '-' ? null : Number(v); setTooth(tooth)({ ...t, [key]: arr }); }} />
  );
  const flag = (tooth, t, key, i, on) => (
    <button key={`${key}${i}`} type="button" aria-label={`Tooth ${tooth} ${key} site ${i + 1}`} aria-pressed={!!t[key][i]} disabled={readOnly || t.missing}
      onClick={() => { const arr = [...t[key]]; arr[i] = !arr[i]; setTooth(tooth)({ ...t, [key]: arr }); }}
      className={`w-6 h-3 rounded-sm border ${dark ? 'border-slate-600' : 'border-gray-300'} ${t[key][i] ? on : ''}`} />
  );
  const rows = (tooth, t, idx) => (
    <div className="flex gap-0.5">{idx.map((i) => site(tooth, t, 'pd', i))}</div>
  );
  return (
    <div className="overflow-x-auto">
      <p className={`text-xs mb-1 ${dark ? 'text-slate-400' : 'text-gray-500'}`}>{label}</p>
      <div className="flex gap-2 min-w-max">
        {order.map((tooth) => {
          const t = teeth[tooth];
          return (
            <div key={tooth} className={`flex flex-col items-center gap-0.5 p-1 rounded ${t.missing ? 'opacity-50' : ''}`} data-tooth={tooth}>
              <button type="button" disabled={readOnly} onClick={() => setTooth(tooth)({ ...blankTooth(), missing: !t.missing })} title={t.missing ? 'Missing — click to chart' : 'Click to mark missing'}
                className={`text-xs font-semibold ${t.missing ? 'line-through' : ''} ${dark ? 'text-white' : 'text-gray-900'}`}>{tooth}</button>
              <span className="text-[10px] opacity-60">buccal</span>
              {rows(tooth, t, [0, 1, 2])}
              <div className="flex gap-0.5">{[0, 1, 2].map((i) => site(tooth, t, 'rec', i))}</div>
              <div className="flex gap-0.5">{[0, 1, 2].map((i) => flag(tooth, t, 'bop', i, 'bg-red-500'))}</div>
              <div className="flex gap-0.5">{[0, 1, 2].map((i) => flag(tooth, t, 'plaque', i, 'bg-sky-500'))}</div>
              <span className="text-[10px] opacity-60 mt-1">lingual</span>
              {rows(tooth, t, [3, 4, 5])}
              <div className="flex gap-0.5">{[3, 4, 5].map((i) => site(tooth, t, 'rec', i))}</div>
              <div className="flex gap-0.5">{[3, 4, 5].map((i) => flag(tooth, t, 'bop', i, 'bg-red-500'))}</div>
              <div className="flex gap-0.5">{[3, 4, 5].map((i) => flag(tooth, t, 'plaque', i, 'bg-sky-500'))}</div>
              <div className="flex gap-0.5 mt-1">
                <select aria-label={`Tooth ${tooth} mobility`} disabled={readOnly || t.missing} className={`${cell} w-9`} value={t.mobility ?? ''} onChange={(e) => setTooth(tooth)({ ...t, mobility: e.target.value === '' ? null : Number(e.target.value) })}>
                  <option value="">M</option>{[0, 1, 2, 3].map((n) => <option key={n} value={n}>{n}</option>)}
                </select>
                <select aria-label={`Tooth ${tooth} furcation`} disabled={readOnly || t.missing} className={`${cell} w-9`} value={t.furcation ?? ''} onChange={(e) => setTooth(tooth)({ ...t, furcation: e.target.value === '' ? null : Number(e.target.value) })}>
                  <option value="">F</option>{[0, 1, 2, 3].map((n) => <option key={n} value={n}>{n}</option>)}
                </select>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

const GumChartPanel = ({ patientId, theme, addNotification }) => {
  const dark = theme === 'dark';
  const text = dark ? 'text-white' : 'text-gray-900';
  const muted = dark ? 'text-slate-400' : 'text-gray-600';
  const card = `rounded-xl border p-4 ${dark ? 'bg-slate-800/60 border-slate-700' : 'bg-white border-gray-200'}`;
  const [exams, setExams] = useState(null);
  const [open, setOpen] = useState(null); // { id?, exam_date, teeth, notes, summary?, change? }
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(() => cj(`/dental-chart/patients/${patientId}/perio`).then((r) => { setExams(r); setError(''); }).catch((e) => setError(e.message)), [patientId]);
  useEffect(() => { load(); }, [load]);

  const fullTeeth = (from = {}) => Object.fromEntries([...UPPER, ...LOWER].map((t) => [t, from[t] ? { ...blankTooth(), ...from[t] } : blankTooth()]));
  const startNew = async () => {
    // Carry missing teeth over from the last examination.
    let missing = {};
    if (exams && exams[0]) {
      const last = await cj(`/dental-chart/perio/${exams[0].id}`);
      missing = Object.fromEntries(Object.entries(last.teeth || {}).filter(([, t]) => t.missing).map(([k]) => [k, { ...blankTooth(), missing: true }]));
    }
    setOpen({ exam_date: new Date().toISOString().slice(0, 10), teeth: fullTeeth(missing), notes: '' });
  };
  const view = async (id) => { const e = await cj(`/dental-chart/perio/${id}`); setOpen({ ...e, teeth: fullTeeth(e.teeth) }); };
  const save = async () => {
    setBusy(true);
    try {
      // Only teeth with something recorded are sent.
      const teeth = Object.fromEntries(Object.entries(open.teeth).filter(([, t]) => t.missing || t.pd.some((v) => v != null) || t.rec.some((v) => v != null) || t.bop.some(Boolean) || t.plaque.some(Boolean) || t.mobility != null || t.furcation != null));
      const body = { exam_date: open.exam_date, teeth, notes: open.notes };
      const saved = open.id ? await cj(`/dental-chart/perio/${open.id}`, { method: 'PUT', body }) : await cj(`/dental-chart/patients/${patientId}/perio`, { method: 'POST', body });
      setOpen({ ...saved, teeth: fullTeeth(saved.teeth) });
      addNotification?.('success', 'Gum chart saved.');
      await load();
    } catch (e) { addNotification?.('alert', e.message); } finally { setBusy(false); }
  };
  const setTooth = (tooth) => (t) => setOpen((o) => ({ ...o, teeth: { ...o.teeth, [tooth]: t } }));
  const half = (list) => Object.fromEntries(list.map((t) => [t, open.teeth[t]]));

  if (!exams && !error) return <div className={muted}><Loader2 className="w-4 h-4 inline animate-spin" /> Loading…</div>;
  const s = open && open.summary;

  return (
    <div className="space-y-4" data-testid="gum-chart">
      <div className="flex flex-wrap justify-between items-center gap-2">
        <h3 className={`font-semibold ${text}`}>Gum chart <span className={`text-sm font-normal ${muted}`}>six sites per tooth · depths in mm</span></h3>
        <button type="button" onClick={startNew} className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-sm bg-cyan-600 text-white"><Plus className="w-4 h-4" /> New gum chart</button>
      </div>
      {error ? <p className="text-sm text-red-500">{error}</p> : null}

      {exams && exams.length ? (
        <div className={`${card} overflow-x-auto`}>
          <table className="w-full text-sm">
            <thead><tr className={muted}><th className="text-left font-normal py-1">Date</th><th className="text-right font-normal">Mean depth</th><th className="text-right font-normal">Sites ≥4 mm</th><th className="text-right font-normal">Sites ≥6 mm</th><th className="text-right font-normal">Bleeding</th><th className="text-right font-normal">Plaque</th></tr></thead>
            <tbody>
              {exams.map((e) => (
                <tr key={e.id} onClick={() => view(e.id)} className={`border-t cursor-pointer ${dark ? 'border-slate-700 hover:bg-slate-700/40 text-slate-200' : 'border-gray-100 hover:bg-gray-50 text-gray-800'}`}>
                  <td className="py-1.5">{String(e.exam_date).slice(0, 10)}</td>
                  <td className="text-right">{e.summary.meanPd ?? '–'} <Delta v={e.change && e.change.meanPd} /></td>
                  <td className="text-right">{e.summary.sites4plus} <Delta v={e.change && e.change.sites4plus} /></td>
                  <td className="text-right">{e.summary.sites6plus} <Delta v={e.change && e.change.sites6plus} /></td>
                  <td className="text-right">{e.summary.bleedingPct ?? '–'}% <Delta v={e.change && e.change.bleedingPct} unit="%" /></td>
                  <td className="text-right">{e.summary.plaquePct ?? '–'}% <Delta v={e.change && e.change.plaquePct} unit="%" /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : <p className={`text-sm ${muted}`}>No gum chart yet.</p>}

      {open && (
        <div className={card} aria-label="Gum chart editor">
          <div className="flex flex-wrap items-end gap-3 mb-3">
            <label className={`text-xs ${muted}`}>Exam date
              <input type="date" className={`block mt-1 px-2 py-1 text-sm border rounded ${dark ? 'bg-slate-700 border-slate-600 text-white' : 'border-gray-300'}`} value={String(open.exam_date).slice(0, 10)} onChange={(e) => setOpen({ ...open, exam_date: e.target.value })} />
            </label>
            {s ? <p className={`text-sm ${text}`}>Mean depth <strong>{s.meanPd ?? '–'} mm</strong> · attachment {s.meanCal ?? '–'} mm · {s.sites4plus} sites ≥4 mm · {s.sites6plus} ≥6 mm · bleeding {s.bleedingPct ?? '–'}% · plaque {s.plaquePct ?? '–'}%</p> : null}
          </div>
          <p className={`text-xs mb-2 ${muted}`}>Per tooth: probing depth, recession, bleeding (red), plaque (blue) — distal, middle, mesial — buccal then lingual; M mobility, F furcation. Click a tooth number to mark it missing.</p>
          <Arch teeth={half(UPPER)} order={UPPER} setTooth={setTooth} dark={dark} label="Upper" readOnly={false} />
          <div className="my-3" />
          <Arch teeth={half(LOWER)} order={LOWER} setTooth={setTooth} dark={dark} label="Lower" readOnly={false} />
          <label className={`block text-xs mt-3 ${muted}`}>Notes
            <textarea className={`block w-full mt-1 px-2 py-1 text-sm border rounded ${dark ? 'bg-slate-700 border-slate-600 text-white' : 'border-gray-300'}`} rows={2} value={open.notes || ''} onChange={(e) => setOpen({ ...open, notes: e.target.value })} />
          </label>
          <button type="button" onClick={save} disabled={busy} className="mt-3 inline-flex items-center gap-1 px-4 py-2 rounded-lg text-sm bg-cyan-600 text-white disabled:opacity-50">
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />} Save gum chart
          </button>
        </div>
      )}
    </div>
  );
};

export default GumChartPanel;
