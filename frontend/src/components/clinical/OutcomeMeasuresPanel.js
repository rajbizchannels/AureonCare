import React, { useEffect, useState } from 'react';
import { Loader2, AlertTriangle, TrendingDown, TrendingUp } from 'lucide-react';
import { cj } from './clinicalApi';

const BAND_COLORS = ['#16a34a', '#84cc16', '#f59e0b', '#f97316', '#dc2626'];

/** Score over time on the measure's severity bands. */
function Chart({ m, dark }) {
  const pts = m.points.filter((p) => p.total != null);
  const W = 320; const H = 120; const pad = 8;
  const x = (i) => pad + (pts.length < 2 ? (W - 2 * pad) / 2 : (i * (W - 2 * pad)) / (pts.length - 1));
  const lo = m.min || 0;
  const y = (v) => H - pad - ((v - lo) / Math.max(1, m.max - lo)) * (H - 2 * pad);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto" role="img" aria-label={`${m.measure} scores over time`}>
      {m.bands.map((b, i) => (
        <rect key={b.name} x={pad} width={W - 2 * pad} y={y(b.to + (i === m.bands.length - 1 ? 0 : 1))} height={y(b.from) - y(b.to + (i === m.bands.length - 1 ? 0 : 1))}
          fill={BAND_COLORS[Math.round((i * (BAND_COLORS.length - 1)) / Math.max(1, m.bands.length - 1))]} opacity={dark ? 0.18 : 0.12} />
      ))}
      {pts.length > 1 && <polyline fill="none" stroke={dark ? '#e2e8f0' : '#0f172a'} strokeWidth="2" points={pts.map((p, i) => `${x(i)},${y(p.total)}`).join(' ')} />}
      {pts.map((p, i) => <circle key={p.id} cx={x(i)} cy={y(p.total)} r="3.5" fill={p.riskFlag ? '#dc2626' : dark ? '#e2e8f0' : '#0f172a'}><title>{`${String(p.administeredAt).slice(0, 10)}: ${p.total} (${p.severity})`}</title></circle>)}
    </svg>
  );
}

const ruleText = (r) => (!r || r.type === 'halve' ? '≥50% lower' : r.type === 'decrease' ? `${r.by} or more lower` : `${r.by} or more higher`);

/** Outcome measures (PHQ-9, GAD-7, PCL-5, AUDIT, K10, WHO-5, EPDS, pain rating, PSFS) scored from submitted forms. */
const OutcomeMeasuresPanel = ({ patientId, theme }) => {
  const dark = theme === 'dark';
  const muted = dark ? 'text-slate-400' : 'text-gray-600';
  const card = `rounded-xl border p-4 ${dark ? 'bg-slate-800/60 border-slate-700' : 'bg-white border-gray-200'}`;
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => { cj(`/outcome-measures/patients/${patientId}`).then(setData).catch((e) => setError(e.message)); }, [patientId]);
  if (error) return <p className="text-sm text-red-600">{error}</p>;
  if (!data) return <div className={muted}><Loader2 className="w-4 h-4 inline animate-spin" /> Scoring…</div>;
  const any = data.some((m) => m.points.length);
  return (
    <div className="space-y-4" data-testid="outcome-measures">
      {!any && <p className={`text-sm ${muted}`}>No questionnaire has been completed yet. Send one from Forms (PHQ-9, GAD-7, PCL-5, AUDIT, K10, WHO-5, EPDS, pain rating, PSFS); it is scored when the patient submits it.</p>}
      {data.filter((m) => m.points.length).map((m) => (
        <div key={m.measure} className={card}>
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h3 className="font-semibold">{m.label}</h3>
              {m.latest ? <p className="text-sm">Latest <strong>{m.latest.total}/{m.max}</strong> — {m.latest.severity} <span className={muted}>({String(m.latest.administeredAt).slice(0, 10)})</span></p> : <p className={`text-sm ${muted}`}>No complete questionnaire yet.</p>}
            </div>
            <div className="text-sm text-right">
              {m.change != null && <p className="flex items-center gap-1 justify-end">{m.change < 0 ? <TrendingDown className={`w-4 h-4 ${m.direction === 'higher_better' ? 'text-red-500' : 'text-emerald-600'}`} /> : <TrendingUp className={`w-4 h-4 ${m.direction === 'higher_better' ? 'text-emerald-600' : 'text-red-500'}`} />} {m.change > 0 ? '+' : ''}{m.change} since first</p>}
              {m.response != null && <p className={muted}>{m.response ? `Response (${ruleText(m.responseRule)})` : 'No response yet'}{m.remission ? ' · in remission' : ''}</p>}
            </div>
          </div>
          {m.latestRiskFlag && (
            <div className="mt-3 flex items-start gap-2 rounded-lg border border-red-300 bg-red-50 text-red-800 p-3 text-sm" role="alert">
              <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
              <span>The latest {m.measure} reports thoughts of self-harm ({m.measure === 'EPDS' ? 'item 10' : 'item 9'}). Review risk with the patient today and follow your safety protocol.</span>
            </div>
          )}
          <div className="mt-3"><Chart m={m} dark={dark} /></div>
          <div className={`mt-1 flex flex-wrap gap-3 text-xs ${muted}`}>{m.bands.map((b) => <span key={b.name}>{b.from}–{b.to} {b.name}</span>)}</div>
          <ul className="mt-3 text-sm divide-y divide-gray-200/30">
            {[...m.points].reverse().map((p) => (
              <li key={p.id} className="py-1.5 flex justify-between gap-3">
                <span>{String(p.administeredAt).slice(0, 10)}</span>
                <span>{p.complete ? `${p.total} — ${p.severity}` : `incomplete (${p.answered} answered)`}{p.riskFlag ? ' · risk item positive' : ''}</span>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
};

export default OutcomeMeasuresPanel;
