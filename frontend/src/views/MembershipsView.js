import React, { useCallback, useEffect, useState } from 'react';
import { BadgeCheck, Plus, Loader2 } from 'lucide-react';
import { cj } from '../components/clinical/clinicalApi';
import { formatCurrency } from '../utils/formatters';
import MembershipPlanForm, { EMPTY_PLAN } from '../components/billing/MembershipPlanForm';

const PER = { month: 'month', quarter: 'quarter', year: 'year' };

/** Billing → Memberships: the practice's membership plans and its members. */
const MembershipsView = ({ theme, addNotification, currency }) => {
  const dark = theme === 'dark';
  const muted = dark ? 'text-slate-400' : 'text-gray-600';
  const card = `rounded-xl border p-4 ${dark ? 'bg-slate-800/60 border-slate-700' : 'bg-white border-gray-200'}`;
  const [plans, setPlans] = useState(null);
  const [members, setMembers] = useState([]);
  const [form, setForm] = useState(null);
  const load = useCallback(() => {
    cj('/memberships/plans?all=1').then(setPlans).catch((e) => { setPlans([]); addNotification?.('alert', e.message); });
    cj('/memberships').then(setMembers).catch(() => setMembers([]));
  }, [addNotification]);
  useEffect(() => { load(); }, [load]);
  const retire = async (p) => { if (!window.confirm(`Stop offering ${p.name}? Current members keep it.`)) return; try { await cj(`/memberships/plans/${p.id}`, { method: 'DELETE' }); load(); } catch (e) { addNotification?.('alert', e.message); } };

  if (!plans) return <div className={muted}><Loader2 className="w-4 h-4 inline animate-spin" /> Loading…</div>;
  return (
    <div className="space-y-4 max-w-6xl" data-testid="memberships">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold flex items-center gap-2"><BadgeCheck className="w-6 h-6" /> Memberships</h1>
        <button type="button" onClick={() => setForm({ ...EMPTY_PLAN })}
          className="inline-flex items-center gap-1 px-3 py-2 rounded-lg bg-cyan-600 text-white text-sm"><Plus className="w-4 h-4" /> New plan</button>
      </div>
      <p className={`text-sm ${muted}`}>Recurring plans — monthly, quarterly or yearly — with sessions included each period and a discount on other services. Billed by an invoice each period, or by card automatically through your Stripe account (Settings → Card payments). Enrol patients from their chart. Each plan is also a service in Services &amp; Offerings (category Memberships): switching that offering off or deleting it stops new sign-ups.</p>

      {form && <MembershipPlanForm key={form.id || 'new'} plan={form} theme={theme} addNotification={addNotification} onCancel={() => setForm(null)} onSaved={() => { setForm(null); load(); }} />}

      <div className={card}>
        <h2 className="font-semibold mb-2">Plans</h2>
        {plans.length ? (
          <ul className="divide-y divide-gray-200/30 text-sm">
            {plans.map((p) => (
              <li key={p.id} className="py-2 flex flex-wrap justify-between gap-2">
                <span><strong>{p.name}</strong>{!p.available ? (p.is_active ? ' (offering inactive)' : ' (retired)') : ''} — {formatCurrency(p.price, currency)} / {PER[p.billing_interval]}
                  <span className={`ml-2 ${muted}`}>{p.included_sessions == null ? 'unlimited sessions' : `${p.included_sessions} session(s)`}{Number(p.discount_percent) ? ` · ${Number(p.discount_percent)}% off` : ''}{Number(p.signup_fee) ? ` · joining fee ${formatCurrency(p.signup_fee, currency)}` : ''}{p.min_term_periods > 1 ? ` · min ${p.min_term_periods} ${PER[p.billing_interval]}s` : ''}{p.available_online ? ' · online' : ''} · {p.active_members} member(s)</span>
                </span>
                {p.available && <span className="flex gap-2">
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
