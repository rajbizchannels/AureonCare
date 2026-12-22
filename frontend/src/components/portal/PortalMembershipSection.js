import React, { useCallback, useEffect, useState } from 'react';
import { BadgeCheck } from 'lucide-react';
import { pj } from './portalApi';
import { formatCurrency } from '../../utils/formatters';

/** Portal → Bills → Membership: the patient's memberships, plans to join (card), cancel at period end. */
const PortalMembershipSection = ({ theme, api, patientId, addNotification }) => {
  const dark = theme === 'dark';
  const muted = dark ? 'text-slate-400' : 'text-gray-600';
  const [data, setData] = useState(null);
  const load = useCallback(() => pj(api, `/${patientId}/memberships`).then(setData).catch(() => setData(null)), [api, patientId]);
  useEffect(() => { load(); }, [load]);
  if (!data || (!data.memberships.length && !data.plans.length)) return null;
  const cur = data.currency || undefined;
  const join = async (p) => { try { const out = await pj(api, `/${patientId}/memberships/join`, { method: 'POST', body: { plan_id: p.id } }); window.location.assign(out.checkoutUrl); } catch (e) { addNotification?.('alert', e.message); } };
  const cancel = async (m) => {
    if (!window.confirm(`End your ${m.plan} membership at the end of the current period?`)) return;
    try { await pj(api, `/${patientId}/memberships/${m.id}/cancel`, { method: 'POST', body: {} }); addNotification?.('success', 'Your membership will end at the end of this period.'); load(); }
    catch (e) { addNotification?.('alert', e.message); }
  };
  const active = data.memberships.filter((m) => ['active', 'past_due', 'pending_payment'].includes(m.status));
  return (
    <div className="space-y-3 mt-6" data-testid="portal-membership">
      <h2 className="text-xl font-semibold flex items-center gap-2"><BadgeCheck className="w-5 h-5" /> Membership</h2>
      {active.map((m) => (
        <div key={m.id} className={`rounded-xl border p-4 ${dark ? 'border-slate-700 bg-slate-800/60' : 'border-gray-200 bg-white'}`}>
          <p className="font-medium">{m.plan} <span className={`text-sm ${m.status === 'active' ? 'text-emerald-600' : 'text-amber-600'}`}>{m.status.replace('_', ' ')}</span></p>
          <p className={`text-sm ${muted}`}>{formatCurrency(m.price, cur)} per {m.billingInterval}{m.periodEnd ? ` · renews ${String(m.periodEnd).slice(0, 10)}` : ''}{m.cancelAtPeriodEnd ? ' · ends then' : ''}</p>
          <p className="text-sm">{m.includedSessions == null ? 'Unlimited sessions' : `${m.sessionsLeft} of ${m.includedSessions} session(s) left this period`}{Number(m.discountPercent) ? ` · ${Number(m.discountPercent)}% off other services` : ''}</p>
          {m.status !== 'pending_payment' && !m.cancelAtPeriodEnd && <button type="button" onClick={() => cancel(m)} className="mt-2 text-sm text-red-600 hover:underline">Cancel membership</button>}
        </div>
      ))}
      {data.plans.filter((p) => !active.some((m) => m.plan === p.name)).map((p) => (
        <div key={p.id} className={`rounded-xl border p-4 flex flex-wrap justify-between gap-3 ${dark ? 'border-slate-700' : 'border-gray-200'}`}>
          <div>
            <p className="font-medium">{p.name} — {formatCurrency(p.price, cur)} / {p.billing_interval}</p>
            <p className={`text-sm ${muted}`}>{p.description || ''} {p.included_sessions == null ? 'Unlimited sessions.' : `${p.included_sessions} session(s) included.`}{Number(p.discount_percent) ? ` ${Number(p.discount_percent)}% off other services.` : ''}{Number(p.signup_fee) ? ` Joining fee ${formatCurrency(p.signup_fee, cur)}.` : ''}{p.min_term_periods > 1 ? ` Minimum ${p.min_term_periods} ${p.billing_interval}s.` : ''}</p>
          </div>
          <button type="button" onClick={() => join(p)} className="self-center px-3 py-1.5 rounded-lg bg-blue-600 text-white text-sm">Join (pay by card)</button>
        </div>
      ))}
    </div>
  );
};

export default PortalMembershipSection;
