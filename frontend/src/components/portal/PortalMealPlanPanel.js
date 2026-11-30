import React, { useEffect, useState } from 'react';
import { Apple, Loader2, Printer } from 'lucide-react';
import { pj, pblob } from './portalApi';
import { openPdf } from '../../utils/openPdf';

const MEALS = [['breakfast', 'Breakfast'], ['morning_snack', 'Morning snack'], ['lunch', 'Lunch'], ['afternoon_snack', 'Afternoon snack'], ['dinner', 'Dinner'], ['evening_snack', 'Evening snack']];

/** Portal → Meal plan: the plans the practitioner shared, day by day. */
const PortalMealPlanPanel = ({ theme, api, patientId, addNotification }) => {
  const dark = theme === 'dark';
  const muted = dark ? 'text-slate-400' : 'text-gray-600';
  const [plans, setPlans] = useState(null);
  const [day, setDay] = useState(1);
  useEffect(() => { pj(api, `/${patientId}/meal-plans`).then(setPlans).catch(() => setPlans([])); }, [api, patientId]);
  if (!plans) return <div className={muted}><Loader2 className="w-4 h-4 inline animate-spin" /> Loading…</div>;
  if (!plans.length) return <p className={`text-sm ${muted}`} data-testid="portal-meal-plan">Your practitioner has not shared a meal plan with you yet.</p>;
  return (
    <div className="space-y-4" data-testid="portal-meal-plan">
      {plans.map(({ plan, items, summary }) => {
        const d = Math.min(day, plan.days);
        const lines = items.filter((i) => i.day_number === 0 || i.day_number === d);
        return (
          <div key={plan.id} className={`rounded-xl border p-4 ${dark ? 'border-slate-700 bg-slate-800/60' : 'border-gray-200 bg-white'}`}>
            <div className="flex flex-wrap justify-between gap-2">
              <h2 className="text-lg font-semibold flex items-center gap-2"><Apple className="w-5 h-5" /> {plan.title}</h2>
              <button type="button" onClick={() => openPdf(() => pblob(api, `/${patientId}/meal-plans/${plan.id}/pdf`), 'meal-plan.pdf').catch((e) => addNotification?.('alert', e.message))}
                className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border text-sm ${dark ? 'border-slate-600' : 'border-gray-300'}`}><Printer className="w-4 h-4" /> Print</button>
            </div>
            {plan.goal && <p className={`text-sm ${muted}`}>{plan.goal}</p>}
            {plan.days > 1 && <div className="flex gap-1 flex-wrap mt-2">{Array.from({ length: plan.days }, (_, i) => i + 1).map((n) => (
              <button key={n} type="button" onClick={() => setDay(n)} className={`px-2.5 py-1 rounded-lg text-sm border ${d === n ? 'bg-blue-600 text-white border-blue-600' : dark ? 'border-slate-600' : 'border-gray-300'}`}>Day {n}</button>))}</div>}
            {MEALS.map(([k, label]) => {
              const ml = lines.filter((i) => i.meal === k);
              return ml.length ? (
                <div key={k} className="mt-3"><h3 className="text-sm font-semibold">{label}</h3>
                  <ul className="text-sm">{ml.map((i) => <li key={i.id}>{i.name} — {Number(i.quantity_g)} g{i.serving_note ? ` (${i.serving_note})` : ''}{i.notes ? ` · ${i.notes}` : ''}</li>)}</ul></div>
              ) : null;
            })}
            <p className={`mt-3 text-sm ${muted}`}>About {Math.round(summary.days[d - 1].totals.kcal)} kcal on this day.</p>
          </div>
        );
      })}
    </div>
  );
};

export default PortalMealPlanPanel;
