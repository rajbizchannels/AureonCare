import React, { useCallback, useEffect, useState } from 'react';
import { Loader2, Plus, Trash2, Printer, AlertTriangle, ArrowLeft } from 'lucide-react';
import { cj, pdfBlob } from './clinicalApi';
import { openPdf } from '../../utils/openPdf';

const MEALS = [['breakfast', 'Breakfast'], ['morning_snack', 'Morning snack'], ['lunch', 'Lunch'], ['afternoon_snack', 'Afternoon snack'], ['dinner', 'Dinner'], ['evening_snack', 'Evening snack']];
const n0 = (v) => (v == null ? '—' : Math.round(Number(v)));

/** Patient chart → Meal Plans: plans built from the food database, with daily totals against targets. */
const MealPlansPanel = ({ patientId, theme, addNotification }) => {
  const dark = theme === 'dark';
  const muted = dark ? 'text-slate-400' : 'text-gray-600';
  const card = `rounded-xl border p-4 ${dark ? 'bg-slate-800/60 border-slate-700' : 'bg-white border-gray-200'}`;
  const input = `px-3 py-2 rounded-lg border text-sm ${dark ? 'bg-slate-900 border-slate-600 text-white' : 'bg-white border-gray-300 text-gray-900'}`;
  const [plans, setPlans] = useState(null);
  const [open, setOpen] = useState(null);
  const [day, setDay] = useState(1);
  const [q, setQ] = useState('');
  const [foods, setFoods] = useState([]);
  const [add, setAdd] = useState({ meal: 'breakfast', grams: '', everyDay: false });
  const [newPlan, setNewPlan] = useState(null);
  const [newFood, setNewFood] = useState(null);
  const [fdc, setFdc] = useState(null); // USDA FoodData Central results for q
  const [fdcBusy, setFdcBusy] = useState(false);

  const load = useCallback(() => cj(`/meal-plans/patients/${patientId}`).then(setPlans).catch((e) => { setPlans([]); addNotification?.('alert', e.message); }), [patientId, addNotification]);
  useEffect(() => { load(); }, [load]);
  const openPlan = useCallback(async (id) => { try { setOpen(await cj(`/meal-plans/${id}`)); } catch (e) { addNotification?.('alert', e.message); } }, [addNotification]);
  useEffect(() => { setFdc(null); if (!q.trim()) { setFoods([]); return undefined; } const h = setTimeout(() => cj(`/meal-plans/foods?q=${encodeURIComponent(q)}`).then(setFoods).catch(() => {}), 200); return () => clearTimeout(h); }, [q]);

  const create = async () => {
    try {
      const p = await cj(`/meal-plans/patients/${patientId}`, { method: 'POST', body: newPlan });
      setNewPlan(null); await load(); openPlan(p.id);
    } catch (e) { addNotification?.('alert', e.message); }
  };
  const addFood = async (f) => {
    try {
      await cj(`/meal-plans/${open.plan.id}/items`, { method: 'POST', body: { meal: add.meal, day_number: add.everyDay ? 0 : day, food_source: f.source, food_id: f.id,
        ...(add.grams ? { quantity_g: Number(add.grams) } : { servings: 1 }) } });
      setQ(''); openPlan(open.plan.id);
    } catch (e) { addNotification?.('alert', e.message); }
  };
  // Not in the catalogue: search USDA FoodData Central and copy the food into the practice's list.
  const searchFdc = async () => {
    setFdcBusy(true);
    try { setFdc(await cj(`/meal-plans/foods/fdc?q=${encodeURIComponent(q)}`)); } catch (e) { addNotification?.('alert', e.message); } finally { setFdcBusy(false); }
  };
  const addFdc = async (f) => {
    try {
      const food = await cj(`/meal-plans/foods/fdc/${f.fdcId}`, { method: 'POST' });
      addNotification?.('success', `${food.name} added to your practice foods.`);
      await addFood({ source: 'practice', id: food.id });
    } catch (e) { addNotification?.('alert', e.message); }
  };
  const savePlan = async (patch) => { try { setOpen(await cj(`/meal-plans/${open.plan.id}`, { method: 'PUT', body: patch })); load(); } catch (e) { addNotification?.('alert', e.message); } };
  const removeItem = async (id) => { try { await cj(`/meal-plans/items/${id}`, { method: 'DELETE' }); openPlan(open.plan.id); } catch (e) { addNotification?.('alert', e.message); } };
  const saveFood = async () => { try { await cj('/meal-plans/foods', { method: 'POST', body: { ...newFood, allergens: String(newFood.allergens || '').split(',').map((s) => s.trim()).filter(Boolean) } }); setNewFood(null); addNotification?.('success', 'Food added to your practice list.'); } catch (e) { addNotification?.('alert', e.message); } };

  if (!plans) return <div className={muted}><Loader2 className="w-4 h-4 inline animate-spin" /> Loading…</div>;

  if (open) {
    const { plan, items, summary, allergyWarnings } = open;
    const d = summary.days[Math.min(day, plan.days) - 1];
    const lines = items.filter((i) => i.day_number === 0 || i.day_number === day);
    return (
      <div className="space-y-4" data-testid="meal-plan-editor">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <button type="button" onClick={() => { setOpen(null); load(); }} className="inline-flex items-center gap-1 text-sm"><ArrowLeft className="w-4 h-4" /> All plans</button>
          <div className="flex flex-wrap gap-2 items-center text-sm">
            <select className={input} value={plan.status} onChange={(e) => savePlan({ status: e.target.value })} aria-label="Status">
              <option value="draft">Draft</option><option value="active">Active</option><option value="archived">Archived</option>
            </select>
            <label className="flex items-center gap-1"><input type="checkbox" checked={plan.shared_with_patient} onChange={(e) => savePlan({ shared_with_patient: e.target.checked })} /> Shared in the portal</label>
            <button type="button" onClick={() => openPdf(() => pdfBlob(`/meal-plans/${plan.id}/pdf`), 'meal-plan.pdf').catch((e) => addNotification?.('alert', e.message))} className={`inline-flex items-center gap-1 px-3 py-2 rounded-lg border ${dark ? 'border-slate-600' : 'border-gray-300'}`}><Printer className="w-4 h-4" /> Print</button>
          </div>
        </div>
        <div className={card}>
          <h3 className="font-semibold">{plan.title}</h3>
          {plan.goal && <p className={`text-sm ${muted}`}>{plan.goal}</p>}
          <p className="text-sm mt-1">Daily average: <strong>{n0(summary.average.kcal)} kcal</strong> · protein {summary.average.protein_g} g · carbohydrate {summary.average.carbs_g} g · fat {summary.average.fat_g} g · fibre {summary.average.fibre_g} g
            {summary.energySplit ? <span className={muted}> ({summary.energySplit.protein}% / {summary.energySplit.carbs}% / {summary.energySplit.fat}% of energy)</span> : null}</p>
          {Object.entries(summary.vsTarget).length > 0 && <p className="text-sm">{Object.entries(summary.vsTarget).map(([k, v]) => <span key={k} className={`mr-3 ${v.pct > 110 || v.pct < 90 ? 'text-amber-600' : 'text-emerald-600'}`}>{k.replace('_g', '')}: {v.pct}% of target</span>)}</p>}
          {allergyWarnings.length > 0 && (
            <div className="mt-2 flex items-start gap-2 rounded-lg border border-red-300 bg-red-50 text-red-800 p-2 text-sm" role="alert">
              <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
              <span>Check against the patient's recorded allergies: {allergyWarnings.map((w) => `${w.food} (${w.allergen})`).join(', ')}.</span>
            </div>
          )}
        </div>
        {plan.days > 1 && (
          <div className="flex gap-1 flex-wrap">{Array.from({ length: plan.days }, (_, i) => i + 1).map((n) => (
            <button key={n} type="button" onClick={() => setDay(n)} className={`px-3 py-1.5 rounded-lg text-sm border ${day === n ? 'bg-cyan-600 text-white border-cyan-600' : dark ? 'border-slate-600' : 'border-gray-300'}`}>Day {n}</button>
          ))}</div>
        )}
        <div className={card}>
          <div className="flex flex-wrap gap-2 items-center mb-3">
            <input className={`${input} flex-1 min-w-[200px]`} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search foods (e.g. oats, salmon, your products)…" aria-label="Search foods" />
            <select className={input} value={add.meal} onChange={(e) => setAdd({ ...add, meal: e.target.value })} aria-label="Meal">{MEALS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
            <input type="number" min="1" className={`${input} w-28`} value={add.grams} onChange={(e) => setAdd({ ...add, grams: e.target.value })} placeholder="grams" aria-label="Grams (empty = 1 serving)" />
            <label className="text-sm flex items-center gap-1"><input type="checkbox" checked={add.everyDay} onChange={(e) => setAdd({ ...add, everyDay: e.target.checked })} /> every day</label>
            <button type="button" onClick={() => setNewFood({ name: '', brand: '', kcal: '', protein_g: '', carbs_g: '', fat_g: '', fibre_g: '', default_serving_g: '', serving_label: '', allergens: '' })} className={`text-sm ${dark ? 'text-cyan-400' : 'text-cyan-700'} hover:underline`}>+ Your own food</button>
          </div>
          {foods.length > 0 && (
            <ul className={`mb-3 max-h-56 overflow-auto rounded-lg border divide-y text-sm ${dark ? 'border-slate-700 divide-slate-700' : 'border-gray-200 divide-gray-200'}`}>
              {foods.map((f) => (
                <li key={`${f.source}:${f.id}`}><button type="button" onClick={() => addFood(f)} className="w-full text-left px-3 py-1.5 hover:bg-cyan-500/10 flex justify-between gap-2">
                  <span>{f.name}{f.brand ? ` (${f.brand})` : ''}{f.source === 'practice' ? ' · yours' : ''}</span>
                  <span className={muted}>{n0(f.kcal)} kcal/100 g{f.serving_label ? ` · serving ${f.serving_label}` : ''}</span>
                </button></li>
              ))}
            </ul>
          )}
          {q.trim().length >= 2 && (
            <div className="mb-3 text-sm">
              {!fdc ? (
                <button type="button" onClick={searchFdc} disabled={fdcBusy} className={`${dark ? 'text-cyan-400' : 'text-cyan-700'} hover:underline disabled:opacity-50`}>
                  {fdcBusy ? 'Searching…' : `Not here? Search USDA FoodData Central for “${q.trim()}”`}
                </button>
              ) : (
                <div data-testid="fdc-results">
                  <p className={`${muted} mb-1`}>USDA FoodData Central (public domain) · values per 100 g · copied into your practice foods when added. Check allergens on the label.</p>
                  {!fdc.length ? <p className={muted}>Nothing found.</p> : (
                    <ul className={`max-h-56 overflow-auto rounded-lg border divide-y ${dark ? 'border-slate-700 divide-slate-700' : 'border-gray-200 divide-gray-200'}`}>
                      {fdc.map((f) => (
                        <li key={f.fdcId}><button type="button" onClick={() => addFdc(f)} className="w-full text-left px-3 py-1.5 hover:bg-cyan-500/10 flex justify-between gap-2">
                          <span>{f.name}{f.brand ? ` (${f.brand})` : ''} <span className={muted}>· {f.dataType}</span></span>
                          <span className={muted}>{n0(f.kcal)} kcal · P {f.protein_g ?? '–'} · C {f.carbs_g ?? '–'} · F {f.fat_g ?? '–'}</span>
                        </button></li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </div>
          )}
          {MEALS.map(([k, label]) => {
            const ml = lines.filter((i) => i.meal === k);
            if (!ml.length) return null;
            return (
              <div key={k} className="mb-3">
                <h4 className="text-sm font-semibold">{label} <span className={`font-normal ${muted}`}>{d && d.meals[k] ? `${n0(d.meals[k].kcal)} kcal` : ''}</span></h4>
                <ul className="text-sm">
                  {ml.map((i) => (
                    <li key={i.id} className="flex justify-between gap-2 py-1">
                      <span>{i.name} — {Number(i.quantity_g)} g{i.serving_note ? ` (${i.serving_note})` : ''}{i.day_number === 0 ? <span className={muted}> · every day</span> : null}</span>
                      <span className="flex items-center gap-2"><span className={muted}>{n0(i.kcal)} kcal · P {i.protein_g == null ? '—' : Number(i.protein_g)} · C {i.carbs_g == null ? '—' : Number(i.carbs_g)} · F {i.fat_g == null ? '—' : Number(i.fat_g)}</span>
                        <button type="button" onClick={() => removeItem(i.id)} title="Remove" className="p-1 rounded hover:bg-red-500/10"><Trash2 className="w-3.5 h-3.5 text-red-500" /></button></span>
                    </li>
                  ))}
                </ul>
              </div>
            );
          })}
          {!lines.length && <p className={`text-sm ${muted}`}>Search for a food above to add it to {plan.days > 1 ? `day ${day}` : 'the plan'}.</p>}
          {d && <p className="text-sm font-medium border-t pt-2 mt-2">Day total: {n0(d.totals.kcal)} kcal · protein {d.totals.protein_g} g · carbohydrate {d.totals.carbs_g} g · fat {d.totals.fat_g} g</p>}
        </div>
        {newFood && (
          <div className={card}>
            <h3 className="font-semibold mb-2">Your own food <span className={`text-sm font-normal ${muted}`}>(values per 100 g)</span></h3>
            <div className="grid gap-2 md:grid-cols-4 text-sm">
              {[['name', 'Name'], ['brand', 'Brand'], ['kcal', 'kcal'], ['protein_g', 'Protein g'], ['carbs_g', 'Carbohydrate g'], ['fat_g', 'Fat g'], ['fibre_g', 'Fibre g'], ['default_serving_g', 'Serving (g)'], ['serving_label', 'Serving label'], ['allergens', 'Allergens (comma-separated)']].map(([k, l]) => (
                <label key={k}>{l}<input className={`${input} w-full mt-1`} value={newFood[k]} onChange={(e) => setNewFood({ ...newFood, [k]: e.target.value })} /></label>
              ))}
            </div>
            <div className="mt-2 flex gap-2"><button type="button" disabled={!newFood.name} onClick={saveFood} className="px-4 py-2 rounded-lg bg-cyan-600 text-white text-sm disabled:opacity-50">Save food</button>
              <button type="button" onClick={() => setNewFood(null)} className={`px-4 py-2 rounded-lg border text-sm ${dark ? 'border-slate-600' : 'border-gray-300'}`}>Cancel</button></div>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-4" data-testid="meal-plans">
      <div className="flex justify-end">
        <button type="button" onClick={() => setNewPlan({ title: '', goal: '', days: 7, target_kcal: '', target_protein_g: '', target_carbs_g: '', target_fat_g: '' })} className="inline-flex items-center gap-1 px-3 py-2 rounded-lg bg-cyan-600 text-white text-sm"><Plus className="w-4 h-4" /> New meal plan</button>
      </div>
      {newPlan && (
        <div className={card}>
          <div className="grid gap-2 md:grid-cols-4 text-sm">
            <label className="md:col-span-2">Title<input className={`${input} w-full mt-1`} value={newPlan.title} onChange={(e) => setNewPlan({ ...newPlan, title: e.target.value })} /></label>
            <label>Days<input type="number" min="1" max="14" className={`${input} w-full mt-1`} value={newPlan.days} onChange={(e) => setNewPlan({ ...newPlan, days: Number(e.target.value) })} /></label>
            <label>kcal / day<input type="number" min="0" className={`${input} w-full mt-1`} value={newPlan.target_kcal} onChange={(e) => setNewPlan({ ...newPlan, target_kcal: e.target.value })} /></label>
            <label className="md:col-span-2">Goal<input className={`${input} w-full mt-1`} value={newPlan.goal} onChange={(e) => setNewPlan({ ...newPlan, goal: e.target.value })} /></label>
            <label>Protein g<input type="number" min="0" className={`${input} w-full mt-1`} value={newPlan.target_protein_g} onChange={(e) => setNewPlan({ ...newPlan, target_protein_g: e.target.value })} /></label>
            <label>Carbohydrate g<input type="number" min="0" className={`${input} w-full mt-1`} value={newPlan.target_carbs_g} onChange={(e) => setNewPlan({ ...newPlan, target_carbs_g: e.target.value })} /></label>
          </div>
          <div className="mt-2 flex gap-2"><button type="button" disabled={!newPlan.title} onClick={create} className="px-4 py-2 rounded-lg bg-cyan-600 text-white text-sm disabled:opacity-50">Create</button>
            <button type="button" onClick={() => setNewPlan(null)} className={`px-4 py-2 rounded-lg border text-sm ${dark ? 'border-slate-600' : 'border-gray-300'}`}>Cancel</button></div>
        </div>
      )}
      {plans.length ? plans.map((p) => (
        <button key={p.id} type="button" onClick={() => { setDay(1); openPlan(p.id); }} className={`${card} w-full text-left`}>
          <div className="flex justify-between gap-2"><strong>{p.title}</strong><span className={`text-sm ${muted}`}>{p.status}{p.shared_with_patient ? ' · shared' : ''}</span></div>
          <p className={`text-sm ${muted}`}>{p.days} day(s) · {p.items} food(s) · average {n0(p.average.kcal)} kcal{p.target_kcal ? ` (target ${n0(p.target_kcal)})` : ''}</p>
        </button>
      )) : <p className={`text-sm ${muted}`}>No meal plans yet.</p>}
    </div>
  );
};

export default MealPlansPanel;
