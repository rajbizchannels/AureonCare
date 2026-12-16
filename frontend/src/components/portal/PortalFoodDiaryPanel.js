import React, { useCallback, useEffect, useState } from 'react';
import { Camera, ChevronLeft, ChevronRight, Loader2, MessageSquare, Plus, Trash2, UtensilsCrossed } from 'lucide-react';
import { apiFetch } from '../../api/apiService';
import { pj } from './portalApi';

const iso = (d) => d.toISOString().slice(0, 10);
const today = () => iso(new Date());
const addDays = (s, n) => iso(new Date(new Date(`${s}T00:00:00Z`).getTime() + n * 864e5));
const n0 = (v) => (v == null ? null : Math.round(Number(v)));
const fmtDay = (s) => new Date(`${s}T00:00:00Z`).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });

/** Is the food diary on for this patient's practice? (The API answers 403 where it is not.) */
export function usePortalFoodDiary(api, patientId) {
  const [on, setOn] = useState(false);
  useEffect(() => {
    if (!patientId) return;
    const d = today();
    pj(api, `/${patientId}/food-diary?from=${d}&to=${d}`).then(() => setOn(true)).catch(() => setOn(false));
  }, [api, patientId]);
  return on;
}

/** A meal photo: shrunk to at most 1280 px as JPEG (which also drops the location data) before upload. */
async function shrinkPhoto(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => { const i = new Image(); i.onload = () => resolve(i); i.onerror = () => reject(new Error('Choose a JPEG or PNG photo.')); i.src = url; });
    const scale = Math.min(1, 1280 / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement('canvas'); c.width = Math.round(img.naturalWidth * scale); c.height = Math.round(img.naturalHeight * scale);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    const dataUrl = c.toDataURL('image/jpeg', 0.85);
    return dataUrl.slice(dataUrl.indexOf(',') + 1);
  } finally { URL.revokeObjectURL(url); }
}

function Photo({ api, patientId, id, alt }) {
  const [src, setSrc] = useState(null);
  useEffect(() => {
    let url = null; let live = true;
    apiFetch(`/patient-portal/${patientId}/food-diary/${id}/photo`, { headers: { ...(api && api._getPortalAuthHeader ? api._getPortalAuthHeader() : {}) } })
      .then((r) => (r.ok ? r.blob() : null)).then((b) => { if (b && live) { url = URL.createObjectURL(b); setSrc(url); } }).catch(() => {});
    return () => { live = false; if (url) URL.revokeObjectURL(url); };
  }, [api, patientId, id]);
  return src ? <img src={src} alt={alt} className="mt-1 max-h-40 rounded-lg" /> : null;
}

/** Portal → Food diary: log what you eat, meal by meal, with an optional photo. Your practitioner sees it. */
const PortalFoodDiaryPanel = ({ theme, api, patientId, addNotification }) => {
  const dark = theme === 'dark';
  const muted = dark ? 'text-slate-400' : 'text-gray-600';
  const input = `px-3 py-2 rounded-lg border text-sm ${dark ? 'bg-slate-900 border-slate-600 text-white' : 'bg-white border-gray-300 text-gray-900'}`;
  const [day, setDay] = useState(today());
  const [data, setData] = useState(null);
  const [form, setForm] = useState(null);
  const [foods, setFoods] = useState([]);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => pj(api, `/${patientId}/food-diary?from=${addDays(day, -6)}&to=${day}`).then(setData).catch((e) => setData({ error: e.message })), [api, patientId, day]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    if (!form || form.picked || !form.q || form.q.trim().length < 2) { setFoods([]); return undefined; }
    const h = setTimeout(() => pj(api, `/${patientId}/food-diary/foods?q=${encodeURIComponent(form.q)}`).then(setFoods).catch(() => setFoods([])), 250);
    return () => clearTimeout(h);
  }, [api, patientId, form]);

  const newForm = (meal = 'breakfast') => setForm({ meal, q: '', picked: null, amount: '', unit: 'servings', time: '', hunger: '', notes: '', photo: null });
  const save = async () => {
    setBusy(true);
    try {
      const body = { entry_date: day, meal: form.meal, entry_time: form.time || undefined, notes: form.notes || undefined, hunger_before: form.hunger === '' ? undefined : Number(form.hunger) };
      if (form.photo) body.photoBase64 = await shrinkPhoto(form.photo);
      if (form.picked) {
        Object.assign(body, { food_source: form.picked.source, food_id: form.picked.id });
        if (form.amount) Object.assign(body, form.unit === 'grams' ? { quantity_g: Number(form.amount) } : { servings: Number(form.amount) });
        else body.servings = 1;
      } else {
        Object.assign(body, { name: form.q, quantity_g: form.unit === 'grams' && form.amount ? Number(form.amount) : undefined });
      }
      await pj(api, `/${patientId}/food-diary`, { method: 'POST', body });
      setForm(null); addNotification?.('success', 'Added to your food diary.'); load();
    } catch (e) { addNotification?.('alert', e.message); } finally { setBusy(false); }
  };
  const remove = async (id) => {
    if (!window.confirm('Remove this from your diary?')) return;
    try { await pj(api, `/${patientId}/food-diary/${id}`, { method: 'DELETE' }); load(); } catch (e) { addNotification?.('alert', e.message); }
  };

  if (!data) return <div className={muted}><Loader2 className="w-4 h-4 inline animate-spin" /> Loading…</div>;
  if (data.error) return <p className={`text-sm ${muted}`}>{data.error}</p>;
  const entries = data.entries.filter((e) => e.entry_date === day);
  const totals = data.days.find((d) => d.date === day);
  const t = data.targets;
  const card = `rounded-xl border p-4 ${dark ? 'border-slate-700 bg-slate-800/60' : 'border-gray-200 bg-white'}`;

  return (
    <div className="space-y-4" data-testid="portal-food-diary">
      <div className={card}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-semibold flex items-center gap-2"><UtensilsCrossed className="w-5 h-5" /> Food diary</h2>
          <div className="flex items-center gap-2">
            <button type="button" onClick={() => setDay(addDays(day, -1))} aria-label="Previous day"><ChevronLeft className="w-5 h-5" /></button>
            <span className="text-sm font-medium">{day === today() ? 'Today' : fmtDay(day)}</span>
            <button type="button" onClick={() => setDay(addDays(day, 1))} disabled={day >= today()} aria-label="Next day" className="disabled:opacity-30"><ChevronRight className="w-5 h-5" /></button>
          </div>
        </div>
        <p className={`text-sm mt-1 ${muted}`}>
          {totals ? <>About <strong>{n0(totals.kcal)} kcal</strong>{t && t.kcal ? ` of your ${n0(t.kcal)} kcal plan` : ''} · protein {n0(totals.protein_g)} g · fibre {n0(totals.fibre_g)} g</> : 'Nothing logged for this day yet.'}
          {' '}Your practitioner can see your diary.
        </p>
        {(data.meals || []).map((m) => {
          const ml = entries.filter((e) => e.meal === m);
          return (
            <div key={m} className="mt-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold">{data.mealLabels[m]}</h3>
                <button type="button" onClick={() => newForm(m)} className="text-sm text-blue-600 inline-flex items-center gap-1" aria-label={`Add to ${data.mealLabels[m]}`}><Plus className="w-4 h-4" /> Add</button>
              </div>
              {ml.map((e) => (
                <div key={e.id} className={`text-sm flex justify-between gap-2 py-1 border-b ${dark ? 'border-slate-700' : 'border-gray-100'}`}>
                  <div>
                    {e.name}{e.quantity_g ? ` · ${n0(e.quantity_g)} g` : ''}{e.serving_note ? ` (${e.serving_note})` : ''}{e.kcal != null ? <span className={muted}> · {n0(e.kcal)} kcal</span> : null}
                    {e.notes && <div className={`text-xs ${muted}`}>{e.notes}</div>}
                    {e.has_photo && <Photo api={api} patientId={patientId} id={e.id} alt={`Photo of ${e.name}`} />}
                  </div>
                  {e.logged_by === 'patient' && <button type="button" onClick={() => remove(e.id)} className="text-red-500 shrink-0" aria-label={`Remove ${e.name}`}><Trash2 className="w-4 h-4" /></button>}
                </div>
              ))}
            </div>
          );
        })}
      </div>

      {form && (
        <div className={card} data-testid="portal-food-diary-form">
          <h3 className="font-semibold mb-2">Add to {data.mealLabels[form.meal]}</h3>
          <div className="space-y-2 text-sm">
            <input className={`${input} w-full`} value={form.picked ? form.picked.name : form.q} onChange={(e) => setForm({ ...form, q: e.target.value, picked: null })} placeholder="What did you eat or drink?" aria-label="What did you eat or drink?" />
            {foods.length > 0 && !form.picked && (
              <ul className={`rounded-lg border divide-y ${dark ? 'border-slate-700 divide-slate-700' : 'border-gray-200 divide-gray-200'}`}>
                {foods.map((f) => <li key={`${f.source}:${f.id}`}><button type="button" onClick={() => setForm({ ...form, picked: f, unit: 'servings' })} className="w-full text-left px-3 py-1.5 hover:bg-blue-500/10">{f.name}{f.serving_label ? <span className={muted}> · {f.serving_label}</span> : null}</button></li>)}
              </ul>
            )}
            {!form.picked && form.q.trim().length >= 2 && <p className={`text-xs ${muted}`}>Not in the list? Save it as you typed it.</p>}
            <div className="flex flex-wrap gap-2">
              <input type="number" min="0" step="0.5" className={`${input} w-24`} value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} placeholder={form.picked ? '1' : 'amount'} aria-label="Amount" />
              <select className={input} value={form.unit} onChange={(e) => setForm({ ...form, unit: e.target.value })} aria-label="Unit">
                {form.picked && <option value="servings">{form.picked.serving_label ? `× ${form.picked.serving_label}` : 'servings'}</option>}
                <option value="grams">grams</option>
                {!form.picked && <option value="servings">—</option>}
              </select>
              <input type="time" className={input} value={form.time} onChange={(e) => setForm({ ...form, time: e.target.value })} aria-label="Time" />
              <label className="flex items-center gap-1">Hunger before (0–10)<input type="number" min="0" max="10" className={`${input} w-16`} value={form.hunger} onChange={(e) => setForm({ ...form, hunger: e.target.value })} /></label>
            </div>
            <input className={`${input} w-full`} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} placeholder="Notes (where, with whom, how you felt) — optional" aria-label="Notes" />
            <label className="inline-flex items-center gap-2 cursor-pointer"><Camera className="w-4 h-4" /> {form.photo ? form.photo.name : 'Add a photo (optional)'}
              <input type="file" accept="image/jpeg,image/png,.jpg,.jpeg,.png" capture="environment" className="hidden" aria-label="Add a photo" onChange={(e) => setForm({ ...form, photo: e.target.files && e.target.files[0] })} /></label>
            <div className="flex gap-2">
              <button type="button" onClick={save} disabled={busy || !(form.picked || form.q.trim())} className="px-4 py-2 rounded-lg bg-blue-600 text-white disabled:opacity-50">{busy ? 'Saving…' : 'Save'}</button>
              <button type="button" onClick={() => setForm(null)} className={`px-4 py-2 rounded-lg border ${dark ? 'border-slate-600' : 'border-gray-300'}`}>Cancel</button>
            </div>
          </div>
        </div>
      )}

      {data.reviews.length > 0 && (
        <div className={card}>
          <h3 className="font-semibold mb-1">From your practitioner</h3>
          {data.reviews.map((r) => (
            <p key={r.id} className="text-sm flex gap-2 mt-1"><MessageSquare className="w-4 h-4 shrink-0 mt-0.5" /><span>{r.comment} <span className={muted}>— {r.reviewed_by_name || 'your practitioner'}, {String(r.reviewed_at).slice(0, 10)}</span></span></p>
          ))}
        </div>
      )}
    </div>
  );
};

export default PortalFoodDiaryPanel;
