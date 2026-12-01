import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Loader2, CheckCircle2, Trash2, Camera } from 'lucide-react';
import FindingPhotos from './FindingPhotos';
import { cj } from './clinicalApi';

// Region boxes on a 100 × 200 figure [x, y, w, h]. Front: the patient's right is on the viewer's
// left; back: the patient's left is on the viewer's left. A click picks the smallest box it hits.
const BOXES = {
  front: {
    head: [40, 2, 20, 14], face: [43, 6, 14, 10], neck_front: [45, 16, 10, 6],
    right_shoulder: [26, 22, 12, 8], left_shoulder: [62, 22, 12, 8], chest: [38, 22, 24, 18], abdomen: [38, 40, 24, 18], pelvis: [38, 58, 24, 10],
    right_upper_arm: [24, 30, 10, 22], left_upper_arm: [66, 30, 10, 22], right_elbow: [22, 52, 10, 6], left_elbow: [68, 52, 10, 6],
    right_forearm: [20, 58, 10, 20], left_forearm: [70, 58, 10, 20], right_hand: [16, 78, 12, 12], left_hand: [72, 78, 12, 12],
    right_hip: [36, 62, 10, 10], left_hip: [54, 62, 10, 10], right_thigh: [38, 72, 11, 32], left_thigh: [51, 72, 11, 32],
    right_knee: [38, 104, 11, 10], left_knee: [51, 104, 11, 10], right_lower_leg: [38, 114, 11, 40], left_lower_leg: [51, 114, 11, 40],
    right_foot: [36, 154, 13, 10], left_foot: [51, 154, 13, 10],
  },
  back: {
    scalp: [40, 2, 20, 14], neck_back: [45, 16, 10, 6], cervical_spine: [47, 14, 6, 10],
    upper_back: [36, 22, 28, 18], left_scapula: [38, 24, 10, 12], right_scapula: [52, 24, 10, 12], thoracic_spine: [47, 24, 6, 24],
    lower_back: [36, 40, 28, 18], lumbar_spine: [47, 46, 6, 12], sacrum: [46, 58, 8, 8], left_si_joint: [41, 58, 5, 6], right_si_joint: [54, 58, 5, 6],
    left_buttock: [38, 62, 12, 12], right_buttock: [50, 62, 12, 12], left_arm_back: [22, 28, 12, 50], right_arm_back: [66, 28, 12, 50],
    left_hamstring: [38, 74, 11, 30], right_hamstring: [51, 74, 11, 30], left_calf: [38, 108, 11, 40], right_calf: [51, 108, 11, 40],
    left_heel: [38, 150, 11, 10], right_heel: [51, 150, 11, 10],
  },
};
const COLORS = { lesion: '#dc2626', mole: '#7c2d12', rash: '#f97316', wound: '#b91c1c', scar: '#a8a29e', ulcer: '#9f1239', burn: '#ea580c', swelling: '#f59e0b',
  pain: '#e11d48', tenderness: '#db2777', subluxation: '#2563eb', restriction: '#4f46e5', spasm: '#7c3aed', trigger_point: '#9333ea', numbness: '#0891b2',
  adjustment: '#059669', acupuncture_point: '#16a34a', other: '#64748b' };

const regionAt = (view, x, y) => {
  let best = null;
  for (const [k, [bx, by, bw, bh]] of Object.entries(BOXES[view])) {
    if (x >= bx && x <= bx + bw && y >= by && y <= by + bh && (!best || bw * bh < best.area)) best = { k, area: bw * bh };
  }
  return best && best.k;
};
const centre = (view, region) => { const b = BOXES[view][region]; return b ? [b[0] + b[2] / 2, b[1] + b[3] / 2] : [50, 100]; };

function Figure({ view, findings, onPick, dark, draft }) {
  const skin = dark ? '#334155' : '#e5e7eb'; const line = dark ? '#475569' : '#cbd5e1';
  const click = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    const x = ((e.clientX - r.left) / r.width) * 100; const y = ((e.clientY - r.top) / r.height) * 200;
    onPick(x, y);
  };
  return (
    <svg viewBox="0 0 100 200" className="w-full max-w-[220px] h-auto cursor-crosshair select-none" onClick={click} role="img" aria-label={`Body, ${view}`}>
      <ellipse cx="50" cy="10" rx="9" ry="9" fill={skin} />
      <rect x="45" y="17" width="10" height="6" fill={skin} />
      <rect x="36" y="22" width="28" height="46" rx="6" fill={skin} />
      <rect x="24" y="24" width="11" height="54" rx="5" fill={skin} /><rect x="65" y="24" width="11" height="54" rx="5" fill={skin} />
      <ellipse cx="22" cy="84" rx="6" ry="7" fill={skin} /><ellipse cx="78" cy="84" rx="6" ry="7" fill={skin} />
      <rect x="38" y="66" width="11" height="90" rx="5" fill={skin} /><rect x="51" y="66" width="11" height="90" rx="5" fill={skin} />
      <ellipse cx="42" cy="159" rx="7" ry="4" fill={skin} /><ellipse cx="58" cy="159" rx="7" ry="4" fill={skin} />
      {view === 'back' && <line x1="50" y1="16" x2="50" y2="64" stroke={line} strokeWidth="0.8" strokeDasharray="2 1.5" />}
      {draft && draft.body_view === view && (() => {
        const [cx, cy] = draft.x != null && draft.y != null ? [Number(draft.x), Number(draft.y) * 2] : centre(view, draft.region);
        return <circle cx={cx} cy={cy} r="4" fill="none" stroke="#06b6d4" strokeWidth="1.5"><title>New finding</title></circle>;
      })()}
      {findings.map((f) => {
        const [cx, cy] = f.x != null && f.y != null ? [Number(f.x), Number(f.y) * 2] : centre(f.body_view, f.region);
        return <circle key={f.id} cx={cx} cy={cy} r={f.status === 'resolved' ? 2 : 2.8} fill={COLORS[f.finding_type] || '#64748b'} opacity={f.status === 'resolved' ? 0.35 : 0.95}><title>{`${f.finding_label} — ${f.region_label}${f.label ? `: ${f.label}` : ''}`}</title></circle>;
      })}
    </svg>
  );
}

/** Body-region charting: lesions and moles (dermatology), subluxations, restrictions and pain (chiropractic, physio). */
const BodyChartPanel = ({ patientId, theme, addNotification }) => {
  const dark = theme === 'dark';
  const muted = dark ? 'text-slate-400' : 'text-gray-600';
  const card = `rounded-xl border p-4 ${dark ? 'bg-slate-800/60 border-slate-700' : 'bg-white border-gray-200'}`;
  const input = `px-3 py-2 rounded-lg border text-sm w-full mt-1 ${dark ? 'bg-slate-900 border-slate-600 text-white' : 'bg-white border-gray-300 text-gray-900'}`;
  const [meta, setMeta] = useState(null);
  const [data, setData] = useState(null);
  const [showResolved, setShowResolved] = useState(false);
  const [draft, setDraft] = useState(null);
  const [photosFor, setPhotosFor] = useState(null);
  const load = useCallback(() => cj(`/body-chart/patients/${patientId}`).then(setData).catch((e) => addNotification?.('alert', e.message)), [patientId, addNotification]);
  useEffect(() => { cj('/body-chart/meta').then(setMeta).catch(() => {}); load(); }, [load]);
  const visible = useMemo(() => (data ? data.findings.filter((f) => showResolved || f.status === 'active') : []), [data, showResolved]);

  const pick = (view) => (x, y) => {
    const region = regionAt(view, x, y);
    if (!region) return;
    setDraft({ body_view: view, region, x: Math.round(x * 10) / 10, y: Math.round((y / 2) * 10) / 10, finding_type: draft?.finding_type || 'pain', label: '', size_mm: '', severity: '', notes: '' });
  };
  const save = async () => {
    try {
      await cj(`/body-chart/patients/${patientId}`, { method: 'POST', body: draft });
      setDraft(null); load();
    } catch (e) { addNotification?.('alert', e.message); }
  };
  const resolve = async (id) => { try { await cj(`/body-chart/findings/${id}/resolve`, { method: 'POST', body: {} }); load(); } catch (e) { addNotification?.('alert', e.message); } };
  const remove = async (id) => { if (!window.confirm('Remove this finding (entered in error)?')) return; try { await cj(`/body-chart/findings/${id}`, { method: 'DELETE' }); load(); } catch (e) { addNotification?.('alert', e.message); } };

  if (!meta || !data) return <div className={muted}><Loader2 className="w-4 h-4 inline animate-spin" /> Loading the body chart…</div>;
  return (
    <div className="space-y-4" data-testid="body-chart">
      <div className={card}>
        <div className="flex items-center justify-between mb-2">
          <h3 className="font-semibold">Body chart <span className={`text-xs font-normal ${muted}`}>click the figure to add a finding</span></h3>
          <label className="text-sm flex items-center gap-2"><input type="checkbox" checked={showResolved} onChange={(e) => setShowResolved(e.target.checked)} /> Show resolved</label>
        </div>
        <div className="grid grid-cols-2 gap-4 justify-items-center">
          {['front', 'back'].map((v) => (
            <div key={v} className="text-center w-full flex flex-col items-center">
              <p className={`text-xs mb-1 ${muted}`}>{v === 'front' ? 'Front' : 'Back'}</p>
              <Figure view={v} findings={visible.filter((f) => f.body_view === v)} onPick={pick(v)} dark={dark} draft={draft} />
            </div>
          ))}
        </div>
      </div>

      {draft && (
        <div className={card}>
          <h3 className="font-semibold mb-2">New finding</h3>
          <div className="grid gap-3 md:grid-cols-3">
            <label className="text-sm">Region
              <select className={input} value={`${draft.body_view}:${draft.region}`} onChange={(e) => { const [v, r] = e.target.value.split(':'); setDraft({ ...draft, body_view: v, region: r, x: null, y: null }); }}>
                {['front', 'back'].map((v) => <optgroup key={v} label={v === 'front' ? 'Front' : 'Back'}>{Object.entries(meta.regions[v]).map(([k, l]) => <option key={k} value={`${v}:${k}`}>{l}</option>)}</optgroup>)}
              </select>
            </label>
            <label className="text-sm">Finding
              <select className={input} value={draft.finding_type} onChange={(e) => setDraft({ ...draft, finding_type: e.target.value })}>
                {Object.entries(meta.findingTypes).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
              </select>
            </label>
            <label className="text-sm">Label<input className={input} value={draft.label} onChange={(e) => setDraft({ ...draft, label: e.target.value })} placeholder="e.g. L4/L5, irregular border" /></label>
            <label className="text-sm">Size (mm)<input type="number" min="0" step="0.5" className={input} value={draft.size_mm} onChange={(e) => setDraft({ ...draft, size_mm: e.target.value })} /></label>
            <label className="text-sm">Severity (0–10)<input type="number" min="0" max="10" className={input} value={draft.severity} onChange={(e) => setDraft({ ...draft, severity: e.target.value })} /></label>
            <label className="text-sm">Notes<input className={input} value={draft.notes} onChange={(e) => setDraft({ ...draft, notes: e.target.value })} /></label>
          </div>
          <div className="mt-3 flex gap-2">
            <button type="button" onClick={save} className="px-4 py-2 rounded-lg bg-cyan-600 text-white text-sm">Add finding</button>
            <button type="button" onClick={() => setDraft(null)} className={`px-4 py-2 rounded-lg border text-sm ${dark ? 'border-slate-600' : 'border-gray-300'}`}>Cancel</button>
          </div>
        </div>
      )}

      <div className={card}>
        <h3 className="font-semibold mb-2">Findings</h3>
        {visible.length ? (
          <ul className="divide-y divide-gray-200/30 text-sm">
            {visible.map((f) => (
              <li key={f.id} className="py-2">
              <div className="flex items-center justify-between gap-3">
                <span className="flex items-center gap-2">
                  <span className="inline-block w-3 h-3 rounded-full" style={{ background: COLORS[f.finding_type] || '#64748b' }} />
                  <span><strong>{f.finding_label}</strong> · {f.region_label}{f.label ? ` · ${f.label}` : ''}{f.size_mm != null ? ` · ${f.size_mm} mm` : ''}{f.severity != null ? ` · ${f.severity}/10` : ''}
                    <span className={`ml-2 ${muted}`}>{String(f.observed_on).slice(0, 10)}{f.status === 'resolved' ? ` · resolved ${String(f.resolved_on).slice(0, 10)}` : ''}</span></span>
                </span>
                <span className="flex gap-1">
                  <button type="button" onClick={() => setPhotosFor(photosFor === f.id ? null : f.id)} aria-expanded={photosFor === f.id}
                    className={`p-1.5 rounded hover:bg-cyan-500/10 inline-flex items-center gap-1 ${photosFor === f.id ? 'text-cyan-500' : ''}`} title="Photos">
                    <Camera className="w-4 h-4" />{f.photo_count ? <span className="text-xs">{f.photo_count}</span> : null}
                  </button>
                  {f.status === 'active' && <button type="button" onClick={() => resolve(f.id)} className="p-1.5 rounded hover:bg-emerald-500/10" title="Mark resolved"><CheckCircle2 className="w-4 h-4 text-emerald-600" /></button>}
                  <button type="button" onClick={() => remove(f.id)} className="p-1.5 rounded hover:bg-red-500/10" title="Remove"><Trash2 className="w-4 h-4 text-red-500" /></button>
                </span>
              </div>
              {photosFor === f.id && <FindingPhotos finding={f} theme={theme} addNotification={(t, m) => { addNotification?.(t, m); if (t === 'success') load(); }} />}
              </li>
            ))}
          </ul>
        ) : <p className={`text-sm ${muted}`}>No findings charted.</p>}
      </div>
    </div>
  );
};

export default BodyChartPanel;
