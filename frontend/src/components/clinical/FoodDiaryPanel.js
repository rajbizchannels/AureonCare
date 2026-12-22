import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Camera, Loader2, MessageSquare, Plus, Trash2, UtensilsCrossed } from 'lucide-react';
import { apiFetch } from '../../api/apiService';
import { cj } from './clinicalApi';

const iso = (d) => d.toISOString().slice(0, 10);
const addDays = (s, n) => iso(new Date(new Date(`${s}T00:00:00Z`).getTime() + n * 864e5));
const n0 = (v) => (v == null ? '–' : Math.round(Number(v)));
const fmtDay = (s) => new Date(`${s}T00:00:00Z`).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });

/** A meal photo, fetched with the session when asked for. `base` is the API path of the entry. */
export function DiaryPhoto({ path, alt }) {
  const [src, setSrc] = useState(null);
  useEffect(() => {
    let url = null; let live = true;
    apiFetch(path).then((r) => (r.ok ? r.blob() : null)).then((b) => { if (b && live) { url = URL.createObjectURL(b); setSrc(url); } }).catch(() => {});
    return () => { live = false; if (url) URL.revokeObjectURL(url); };
  }, [path]);
  return src ? <img src={src} alt={alt} className="mt-1 max-h-48 rounded" /> : <Loader2 className="w-4 h-4 animate-spin" />;
}

/**
 * Patient chart → food diary (patients log it in the portal): a week at a time, each day's totals against
 * the active meal plan's targets, meal photos, and comments to the patient (or private notes).
 */
const FoodDiaryPanel = ({ patientId, theme, addNotification }) => {
  const dark = theme === 'dark';
  const muted = dark ? 'text-slate-400' : 'text-gray-500';
  const input = `px-2 py-1 rounded border text-sm ${dark ? 'bg-slate-900 border-slate-600 text-white' : 'bg-white border-gray-300 text-gray-900'}`;
  const [to, setTo] = useState(iso(new Date()));
  const [data, setData] = useState(null);
  const [photo, setPhoto] = useState(null);
  const [comment, setComment] = useState({ text: '', share: true });
  const [adding, setAdding] = useState(null);
  const [foods, setFoods] = useState([]);
  const notify = useRef(addNotification); notify.current = addNotification;
  const from = addDays(to, -6);

  const load = useCallback(() => cj(`/food-diary/patients/${patientId}?from=${from}&to=${to}`).then(setData)
    .catch((e) => { setData({ error: e.message, entries: [], days: [], reviews: [] }); }), [patientId, from, to]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    if (!adding || !adding.q || adding.q.length < 2) { setFoods([]); return undefined; }
    const h = setTimeout(() => cj(`/meal-plans/foods?q=${encodeURIComponent(adding.q)}&limit=8`).then(setFoods).catch(() => setFoods([])), 200);
    return () => clearTimeout(h);
  }, [adding]);

  const addReview = async () => {
    try {
      await cj(`/food-diary/patients/${patientId}/reviews`, { method: 'POST', body: { period_start: from, period_end: to, comment: comment.text, share_with_patient: comment.share } });
      setComment({ text: '', share: true }); addNotification?.('success', comment.share ? 'Comment shared with the patient.' : 'Private note saved.'); load();
    } catch (e) { addNotification?.('alert', e.message); }
  };
  const addEntry = async (food) => {
    try {
      const body = food ? { entry_date: adding.date, meal: adding.meal, food_source: food.source, food_id: food.id, ...(adding.grams ? { quantity_g: Number(adding.grams) } : { servings: 1 }) }
        : { entry_date: adding.date, meal: adding.meal, name: adding.q, quantity_g: adding.grams || null };
      await cj(`/food-diary/patients/${patientId}`, { method: 'POST', body });
      setAdding(null); load();
    } catch (e) { addNotification?.('alert', e.message); }
  };
  const remove = async (id) => {
    if (!window.confirm('Remove this entry from the diary?')) return;
    try { await cj(`/food-diary/patients/${patientId}/entries/${id}`, { method: 'DELETE' }); load(); } catch (e) { addNotification?.('alert', e.message); }
  };

  if (!data) return <p className={muted}><Loader2 className="w-4 h-4 inline animate-spin" /> Loading the food diary…</p>;
  if (data.error) return <p className={`text-sm ${muted}`}>{data.error}</p>;
  const t = data.targets;
  const pct = (v, target) => (target ? Math.round((v / target) * 100) : null);

  return (
    <div className="space-y-3" data-testid="food-diary">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className={`font-semibold flex items-center gap-2 ${dark ? 'text-white' : 'text-gray-900'}`}><UtensilsCrossed className="w-4 h-4 text-emerald-500" /> Food diary</h4>
        <div className="flex items-center gap-1 text-sm">
          <button type="button" onClick={() => setTo(addDays(to, -7))} aria-label="Previous week"><ChevronLeft className="w-4 h-4" /></button>
          <span>{fmtDay(from)} – {fmtDay(to)}</span>
          <button type="button" onClick={() => setTo(addDays(to, 7))} disabled={to >= iso(new Date())} aria-label="Next week" className="disabled:opacity-30"><ChevronRight className="w-4 h-4" /></button>
          <button type="button" onClick={() => setAdding({ date: to, meal: 'breakfast', q: '', grams: '' })} className={`ml-2 inline-flex items-center gap-1 ${dark ? 'text-cyan-400' : 'text-cyan-700'} hover:underline`}><Plus className="w-4 h-4" /> Entry</button>
        </div>
      </div>
      <p className={`text-sm ${muted}`}>
        {data.daysLogged ? <>Logged {data.daysLogged} of 7 days · average <strong className={dark ? 'text-white' : 'text-gray-900'}>{n0(data.average.kcal)} kcal</strong>, protein {n0(data.average.protein_g)} g, carbohydrate {n0(data.average.carbs_g)} g, fat {n0(data.average.fat_g)} g, fibre {n0(data.average.fibre_g)} g</>
          : 'Nothing logged this week.'}
        {t ? <> · plan “{t.title}”{t.kcal ? `: ${n0(t.kcal)} kcal` : ''}{t.protein_g ? `, protein ${n0(t.protein_g)} g` : ''}</> : ' · no active meal plan'}
        {data.daysLogged > 0 && data.entries.some((e) => e.kcal == null) ? ' · some entries have no nutrient values (typed in)' : ''}
      </p>
      {adding && (
        <div className={`p-3 rounded-lg border ${dark ? 'border-slate-700' : 'border-gray-200'}`}>
          <div className="flex flex-wrap gap-2 items-center text-sm">
            <input type="date" className={input} value={adding.date} max={iso(new Date())} onChange={(e) => setAdding({ ...adding, date: e.target.value })} aria-label="Date" />
            <select className={input} value={adding.meal} onChange={(e) => setAdding({ ...adding, meal: e.target.value })} aria-label="Meal">
              {(data.meals || []).map((m) => <option key={m} value={m}>{data.mealLabels[m]}</option>)}</select>
            <input className={`${input} flex-1 min-w-[180px]`} value={adding.q} onChange={(e) => setAdding({ ...adding, q: e.target.value })} placeholder="Food (search, or type what was eaten)" aria-label="Food" />
            <input type="number" min="1" className={`${input} w-24`} value={adding.grams} onChange={(e) => setAdding({ ...adding, grams: e.target.value })} placeholder="grams" aria-label="Grams" />
            <button type="button" disabled={!adding.q.trim()} onClick={() => addEntry(null)} className="px-2 py-1 rounded border text-xs disabled:opacity-50">Add as typed</button>
            <button type="button" onClick={() => setAdding(null)} className="text-xs underline">Cancel</button>
          </div>
          {foods.length > 0 && (
            <ul className={`mt-2 rounded border divide-y text-sm ${dark ? 'border-slate-700 divide-slate-700' : 'border-gray-200 divide-gray-200'}`}>
              {foods.map((f) => <li key={`${f.source}:${f.id}`}><button type="button" onClick={() => addEntry(f)} className="w-full text-left px-2 py-1 hover:bg-cyan-500/10">{f.name}{f.brand ? ` (${f.brand})` : ''} <span className={muted}>· {n0(f.kcal)} kcal/100 g{f.serving_label ? ` · ${f.serving_label}` : ''}</span></button></li>)}
            </ul>
          )}
        </div>
      )}
      {data.days.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr className={`text-left text-xs ${muted}`}><th className="pr-2">Day</th><th className="pr-2">Entries</th><th className="pr-2">kcal</th><th className="pr-2">Protein</th><th className="pr-2">Carbs</th><th className="pr-2">Fat</th><th>Fibre</th></tr></thead>
            <tbody>{data.days.map((d) => {
              const p = t ? pct(d.kcal, t.kcal) : null;
              return (
                <tr key={d.date} className={`border-t ${dark ? 'border-slate-700' : 'border-gray-200'}`}>
                  <td className="pr-2 py-1">{fmtDay(d.date)}</td><td className="pr-2">{d.entries}</td>
                  <td className={`pr-2 ${p != null ? (p > 115 || p < 85 ? 'text-amber-600' : 'text-emerald-600') : ''}`}>{n0(d.kcal)}{p != null ? ` (${p}%)` : ''}</td>
                  <td className="pr-2">{n0(d.protein_g)} g</td><td className="pr-2">{n0(d.carbs_g)} g</td><td className="pr-2">{n0(d.fat_g)} g</td><td>{n0(d.fibre_g)} g</td>
                </tr>
              );
            })}</tbody>
          </table>
        </div>
      )}
      {data.entries.length > 0 && (
        <details className="text-sm">
          <summary className={`cursor-pointer ${dark ? 'text-cyan-400' : 'text-cyan-700'}`}>What was eaten ({data.entries.length} entries)</summary>
          <ul className="mt-2 space-y-1">
            {data.entries.map((e) => (
              <li key={e.id} className={`rounded px-2 py-1 ${dark ? 'bg-slate-900/40' : 'bg-gray-50'}`}>
                <div className="flex flex-wrap justify-between gap-2">
                  <span><span className={muted}>{fmtDay(e.entry_date)} · {data.mealLabels[e.meal] || e.meal}{e.entry_time ? ` ${String(e.entry_time).slice(0, 5)}` : ''} ·</span> {e.name}
                    {e.quantity_g ? ` · ${n0(e.quantity_g)} g` : ''}{e.serving_note ? ` (${e.serving_note})` : ''}{e.kcal != null ? ` · ${n0(e.kcal)} kcal` : ''}
                    {e.hunger_before != null ? <span className={muted}> · hunger {e.hunger_before}/10</span> : null}
                    {e.logged_by === 'staff' ? <span className={muted}> · recorded in clinic</span> : null}</span>
                  <span className="flex gap-2">
                    {e.has_photo && <button type="button" onClick={() => setPhoto(photo === e.id ? null : e.id)} aria-label="Meal photo"><Camera className="w-4 h-4" /></button>}
                    <button type="button" onClick={() => remove(e.id)} className="text-red-500" aria-label="Remove entry"><Trash2 className="w-3.5 h-3.5" /></button>
                  </span>
                </div>
                {e.notes && <div className={`text-xs ${muted}`}>{e.notes}</div>}
                {photo === e.id && <DiaryPhoto path={`/food-diary/patients/${patientId}/entries/${e.id}/photo`} alt={`Meal photo: ${e.name}`} />}
              </li>
            ))}
          </ul>
        </details>
      )}
      <div>
        {data.reviews.map((r) => (
          <p key={r.id} className={`text-sm flex gap-1 ${muted}`}><MessageSquare className="w-4 h-4 shrink-0 mt-0.5" />
            <span><span className={dark ? 'text-slate-200' : 'text-gray-800'}>{r.comment}</span> — {r.reviewed_by_name || 'practitioner'}, {String(r.reviewed_at).slice(0, 10)}{r.share_with_patient ? '' : ' (private)'}</span></p>
        ))}
        <div className="flex flex-wrap gap-2 items-center mt-1">
          <input className={`${input} flex-1 min-w-[200px]`} value={comment.text} onChange={(e) => setComment({ ...comment, text: e.target.value })} placeholder="Comment on this week…" aria-label="Comment on the diary" />
          <label className="text-xs flex items-center gap-1"><input type="checkbox" checked={comment.share} onChange={(e) => setComment({ ...comment, share: e.target.checked })} /> show to the patient</label>
          <button type="button" disabled={!comment.text.trim()} onClick={addReview} className="px-3 py-1 rounded bg-cyan-700 text-white text-sm disabled:opacity-50">Save</button>
        </div>
      </div>
    </div>
  );
};

export default FoodDiaryPanel;
