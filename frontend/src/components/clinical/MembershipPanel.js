import React, { useCallback, useEffect, useState } from 'react';
import { Loader2, ExternalLink } from 'lucide-react';
import { cj } from './clinicalApi';

/** Patient chart → Membership: enrol, status, sessions left, cancel. */
const MembershipPanel = ({ patientId, theme, addNotification }) => {
  const dark = theme === 'dark';
  const muted = dark ? 'text-slate-400' : 'text-gray-600';
  const card = `rounded-xl border p-4 ${dark ? 'bg-slate-800/60 border-slate-700' : 'bg-white border-gray-200'}`;
  const input = `px-3 py-2 rounded-lg border text-sm ${dark ? 'bg-slate-900 border-slate-600 text-white' : 'bg-white border-gray-300 text-gray-900'}`;
  const [list, setList] = useState(null);
  const [plans, setPlans] = useState([]);
  const [pick, setPick] = useState({ plan_id: '', billing_method: 'invoice', start_date: new Date().toISOString().slice(0, 10) });
  const [link, setLink] = useState(null);
  const load = useCallback(() => cj(`/memberships/patients/${patientId}`).then(setList).catch((e) => { setList([]); addNotification?.('alert', e.message); }), [patientId, addNotification]);
  useEffect(() => { load(); cj('/memberships/plans').then(setPlans).catch(() => setPlans([])); }, [load]);

  const enrol = async () => {
    try {
      const out = await cj(`/memberships/patients/${patientId}`, { method: 'POST', body: pick });
      if (out.checkoutUrl) { setLink(out.checkoutUrl); try { await navigator.clipboard.writeText(out.checkoutUrl); } catch { /* ignore */ } addNotification?.('success', 'Card sign-up link created (copied) — send it to the patient; the membership starts when they complete it.'); }
      else addNotification?.('success', `Enrolled — first invoice ${out.invoice ? out.invoice.invoice_number : ''} issued.`);
      load();
    } catch (e) { addNotification?.('alert', e.message); }
  };
  const cancel = async (m, force = false) => {
    if (!window.confirm(`End ${m.plan_name} at the end of the current period${m.current_period_end ? ` (${String(m.current_period_end).slice(0, 10)})` : ''}?`)) return;
    try { await cj(`/memberships/${m.id}/cancel`, { method: 'POST', body: { force } }); load(); }
    catch (e) {
      if (e.data && e.data.code === 'min_term' && window.confirm(`${e.message}\n\nOverride the minimum term?`)) return cancel(m, true);
      addNotification?.('alert', e.message);
    }
  };

  if (!list) return <div className={muted}><Loader2 className="w-4 h-4 inline animate-spin" /> Loading…</div>;
  return (
    <div className="space-y-4" data-testid="membership-panel">
      {list.map((m) => (
        <div key={m.id} className={card}>
          <div className="flex flex-wrap justify-between gap-2">
            <div>
              <h3 className="font-semibold">{m.plan_name} <span className={`text-sm font-normal ${m.status === 'active' ? 'text-emerald-600' : m.status === 'past_due' ? 'text-amber-600' : muted}`}>{m.status.replace('_', ' ')}</span></h3>
              <p className={`text-sm ${muted}`}>
                {Number(m.price).toFixed(2)} / {m.billing_interval} · {m.billing_method === 'card' ? 'card, automatic' : 'invoiced each period'} · since {String(m.start_date).slice(0, 10)}
                {m.current_period_end ? ` · period ends ${String(m.current_period_end).slice(0, 10)}` : ''}{m.cancel_at_period_end ? ' · ending then' : ''}
              </p>
              <p className="text-sm mt-1">
                {m.included_sessions == null ? 'Unlimited sessions' : `${m.sessions_left} of ${m.included_sessions} session(s) left this period`}{Number(m.discount_percent) ? ` · ${Number(m.discount_percent)}% off other services` : ''}
                {m.status === 'past_due' ? ' · benefits paused until the overdue invoice is paid' : ''}
              </p>
            </div>
            {['active', 'past_due', 'pending_payment'].includes(m.status) && !m.cancel_at_period_end && (
              <button type="button" onClick={() => cancel(m)} className="text-sm text-red-600 hover:underline self-start">Cancel</button>
            )}
          </div>
        </div>
      ))}
      {!list.length && <p className={`text-sm ${muted}`}>No membership.</p>}
      <div className={card}>
        <h3 className="font-semibold mb-2">Enrol</h3>
        {plans.length ? (
          <div className="flex flex-wrap gap-2 items-end">
            <select className={input} value={pick.plan_id} onChange={(e) => setPick({ ...pick, plan_id: e.target.value })} aria-label="Plan">
              <option value="">Choose a plan…</option>{plans.map((p) => <option key={p.id} value={p.id}>{p.name} — {Number(p.price).toFixed(2)} / {p.billing_interval}</option>)}
            </select>
            <select className={input} value={pick.billing_method} onChange={(e) => setPick({ ...pick, billing_method: e.target.value })} aria-label="Billing">
              <option value="invoice">Invoice each period</option><option value="card">Card, automatic (Stripe)</option>
            </select>
            {pick.billing_method === 'invoice' && <input type="date" className={input} value={pick.start_date} onChange={(e) => setPick({ ...pick, start_date: e.target.value })} aria-label="Start date" />}
            <button type="button" disabled={!pick.plan_id} onClick={enrol} className="px-4 py-2 rounded-lg bg-cyan-700 text-white text-sm disabled:opacity-50">Enrol</button>
          </div>
        ) : <p className={`text-sm ${muted}`}>No membership plans yet — create them under Billing → Memberships.</p>}
        {link && <a href={link} target="_blank" rel="noreferrer" className={`mt-2 inline-flex items-center gap-1 text-sm ${dark ? 'text-cyan-400' : 'text-cyan-700'} break-all`}>{link} <ExternalLink className="w-3 h-3" /></a>}
      </div>
    </div>
  );
};

export default MembershipPanel;
