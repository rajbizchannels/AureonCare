import React, { useCallback, useEffect, useState } from 'react';
import { BadgeCheck, Plus, Loader2 } from 'lucide-react';
import { cj } from '../components/clinical/clinicalApi';
import { formatCurrency } from '../utils/formatters';

const PER = { month: 'month', quarter: 'quarter', year: 'year' };

/** Billing → Memberships: the practice's membership plans and its members. */
const MembershipsView = ({ theme, addNotification, currency }) => {
  const dark = theme === 'dark';
  const muted = dark ? 'text-slate-400' : 'text-gray-600';
  const card = `rounded-xl border p-4 ${dark ? 'bg-slate-800/60 border-slate-700' : 'bg-white border-gray-200'}`;
  const input = `px-3 py-2 rounded-lg border text-sm w-full mt-1 ${dark ? 'bg-slate-900 border-slate-600 text-white' : 'bg-white border-gray-300 text-gray-900'}`;
  const [plans, setPlans] = useState(null);
  const [members, setMembers] = useState([]);
  const [form, setForm] = useState(null);
  const load = useCallback(() => {
    cj('/memberships/plans?all=1').then(setPlans).catch((e) => { setPlans([]); addNotification?.('alert', e.message); });
    cj('/memberships').then(setMembers).catch(() => setMembers([]));
  }, [addNotification]);
  useEffect(() => { load(); }, [load]);
  const save = async () => {
    try {
      const body = { ...form, included_sessions: form.included_sessions === '' ? null : Number(form.included_sessions) };
      if (form.id) await cj(`/memberships/plans/${form.id}`, { method: 'PUT', body }); else await cj('/memberships/plans', { method: 'POST', body });
      setForm(null); load();
    } catch (e) { addNotification?.('alert', e.message); }
  };
  const retire = async (p) => { if (!window.confirm(`Stop offering ${p.name}? Current members keep it.`)) return; try { await cj(`/memberships/plans/${p.id}`, { method: 'DELETE' }); load(); } catch (e) { addNotification?.('alert', e.message); } };

  if (!plans) return <div className={muted}><Loader2 className="w-4 h-4 inline animate-spin" /> Loading…</div>;
  return (
    <div className="space-y-4 max-w-6xl" data-testid="memberships">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold flex items-center gap-2"><BadgeCheck className="w-6 h-6" /> Memberships</h1>
        <button type="button" onClick={() => setForm({ name: '', description: '', price: '', billing_interval: 'month', included_sessions: '', discount_percent: 0, signup_fee: 0, min_term_periods: 1, available_online: false })}
          className="inline-flex items-center gap-1 px-3 py-2 rounded-lg bg-cyan-600 text-white text-sm"><Plus className="w-4 h-4" /> New plan</button>
      </div>
      <p className={`text-sm ${muted}`}>Recurring plans — monthly, quarterly or yearly — with sessions included each period and a discount on other services. Billed by an invoice each period, or by card automatically through your Stripe account (Settings → Card payments). Enrol patients from their chart.</p>

      {form && (
        <div className={card}>
          <div className="grid gap-3 md:grid-cols-3">
            <label className="text-sm md:col-span-2">Name<input className={input} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="e.g. Wellness Monthly" /></label>
            <label className="text-sm">Price<input type="number" min="0" step="0.01" className={input} value={form.price} onChange={(e) => setForm({ ...form, price: e.target.value })} /></label>
            <label className="text-sm">Billed every
              <select className={input} value={form.billing_interval} onChange={(e) => setForm({ ...form, billing_interval: e.target.value })}>
                <option value="month">Month</option><option value="quarter">Quarter</option><option value="year">Year</option>
              </select>
            </label>
            <label className="text-sm">Sessions included per period<input type="number" min="0" className={input} value={form.included_sessions ?? ''} onChange={(e) => setForm({ ...form, included_sessions: e.target.value })} placeholder="empty = unlimited" /></label>
            <label className="text-sm">Discount on other services (%)<input type="number" min="0" max="100" className={input} value={form.discount_percent} onChange={(e) => setForm({ ...form, discount_percent: e.target.value })} /></label>
            <label className="text-sm">Joining fee<input type="number" min="0" step="0.01" className={input} value={form.signup_fee} onChange={(e) => setForm({ ...form, signup_fee: e.target.value })} /></label>
            <label className="text-sm">Minimum term (periods)<input type="number" min="1" max="36" className={input} value={form.min_term_periods} onChange={(e) => setForm({ ...form, min_term_periods: e.target.value })} /></label>
            <label className="text-sm flex items-center gap-2 mt-6"><input type="checkbox" checked={form.available_online} onChange={(e) => setForm({ ...form, available_online: e.target.checked })} /> Patients can join in the portal (card)</label>
            <label className="text-sm md:col-span-3">Description<input className={input} value={form.description || ''} onChange={(e) => setForm({ ...form, description: e.target.value })} /></label>
          </div>
          <div className="mt-3 flex gap-2">
            <button type="button" disabled={!form.name || form.price === ''} onClick={save} className="px-4 py-2 rounded-lg bg-cyan-600 text-white text-sm disabled:opacity-50">Save plan</button>
            <button type="button" onClick={() => setForm(null)} className={`px-4 py-2 rounded-lg border text-sm ${dark ? 'border-slate-600' : 'border-gray-300'}`}>Cancel</button>
          </div>
          {form.id && <p className={`mt-2 text-xs ${muted}`}>Changes apply to new members; current members keep the price and terms they joined on.</p>}
        </div>
      )}

      <div className={card}>
        <h2 className="font-semibold mb-2">Plans</h2>
        {plans.length ? (
          <ul className="divide-y divide-gray-200/30 text-sm">
            {plans.map((p) => (
              <li key={p.id} className="py-2 flex flex-wrap justify-between gap-2">
                <span><strong>{p.name}</strong>{!p.is_active ? ' (retired)' : ''} — {formatCurrency(p.price, currency)} / {PER[p.billing_interval]}
                  <span className={`ml-2 ${muted}`}>{p.included_sessions == null ? 'unlimited sessions' : `${p.included_sessions} session(s)`}{Number(p.discount_percent) ? ` · ${Number(p.discount_percent)}% off` : ''}{Number(p.signup_fee) ? ` · joining fee ${formatCurrency(p.signup_fee, currency)}` : ''}{p.min_term_periods > 1 ? ` · min ${p.min_term_periods} ${PER[p.billing_interval]}s` : ''}{p.available_online ? ' · online' : ''} · {p.active_members} member(s)</span>
                </span>
                {p.is_active && <span className="flex gap-2">
                  <button type="button" onClick={() => setForm({ ...p, included_sessions: p.included_sessions ?? '' })} className="text-cyan-600 hover:underline">Edit</button>
                  <button type="button" onClick={() => retire(p)} className="text-red-600 hover:underline">Retire</button>
                </span>}
              </li>
            ))}
          </ul>
        ) : <p className={`text-sm ${muted}`}>No plans yet.</p>}
      </div>

      <div className={card}>
        <h2 className="font-semibold mb-2">Members</h2>
        {members.length ? (
          <table className="w-full text-sm">
            <thead><tr className={`text-left ${muted}`}><th className="py-1">Patient</th><th>Plan</th><th>Status</th><th>Billing</th><th>Period ends</th><th>Sessions used</th></tr></thead>
            <tbody>
              {members.map((m) => (
                <tr key={m.id} className={`border-t ${dark ? 'border-slate-700' : 'border-gray-200'}`}>
                  <td className="py-1.5">{m.first_name} {m.last_name}</td><td>{m.plan_name}</td>
                  <td className={m.status === 'active' ? 'text-emerald-600' : m.status === 'past_due' ? 'text-amber-600' : muted}>{m.status.replace('_', ' ')}{m.cancel_at_period_end && m.status === 'active' ? ' (ending)' : ''}</td>
                  <td>{m.billing_method === 'card' ? 'Card (automatic)' : 'Invoice'}</td>
                  <td>{m.current_period_end ? String(m.current_period_end).slice(0, 10) : '—'}</td>
                  <td>{m.sessions_used}{m.included_sessions != null ? ` / ${m.included_sessions}` : ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : <p className={`text-sm ${muted}`}>No members yet.</p>}
      </div>
    </div>
  );
};

export default MembershipsView;
