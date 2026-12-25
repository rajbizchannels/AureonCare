import React, { useCallback, useEffect, useState } from 'react';
import { Check, Loader2, AlertCircle, CreditCard, Minus, Plus, Users, MapPin, HardDrive, FileText } from 'lucide-react';

/**
 * The practice's real subscription, and the plans it can move to.
 *
 * Replaces a hardcoded four-plan array that was disconnected from the database: it showed
 * Free/Starter/Professional/Enterprise regardless of what plans existed, and "Select Plan"
 * changed nothing. Plans now come from the API, the current plan comes from
 * control.subscriptions (authoritative — the legacy organization_settings row is shared by
 * every tenant), and a plan switch is billed from the next billing period (services/planSwitch.js).
 */
const SubscriptionPlansPanel = ({ theme, api, addNotification }) => {
  const dark = theme === 'dark';
  const [plans, setPlans] = useState([]);
  const [current, setCurrent] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [pending, setPending] = useState(null);   // { plan, preview }
  const [busy, setBusy] = useState(false);
  const [usage, setUsage] = useState(null);
  const [extras, setExtras] = useState(null); // { provider, location } being edited
  const [invoices, setInvoices] = useState([]);

  const load = useCallback(async () => {
    setError('');
    try {
      const [p, c, u] = await Promise.all([
        api.getSubscriptionPlans(),
        api.getCurrentSubscription().catch(() => null),
        api.getPlanUsage ? api.getPlanUsage().catch(() => null) : null,
      ]);
      if (api.getPlatformInvoices) api.getPlatformInvoices().then(setInvoices).catch(() => setInvoices([]));
      setPlans(p);
      setCurrent(c);
      setUsage(u);
      setExtras(u ? { provider: u.providers.extra, location: u.locations.extra } : null);
    } catch (e) {
      setError(e.message || 'Could not load subscription information.');
    } finally {
      setLoading(false);
    }
  }, [api]);

  useEffect(() => { load(); }, [load]);

  // Show when the new plan and its price start BEFORE committing.
  const startChange = async (plan) => {
    setBusy(true);
    setError('');
    try {
      const preview = await api.previewPlanChange(plan.id);
      setPending({ plan, preview });
    } catch (e) {
      setError(e.message || 'Could not price that change.');
    } finally {
      setBusy(false);
    }
  };

  // A free trial (not billed by Stripe yet) subscribes through Stripe Checkout.
  const subscribe = async (plan) => {
    setBusy(true); setError('');
    try {
      const { checkoutUrl } = await api.subscribeCheckout(plan.id);
      window.location.assign(checkoutUrl);
    } catch (e) {
      setError(e.message || 'Could not start checkout.');
      setBusy(false);
    }
  };

  const saveExtras = async () => {
    const dProv = extras.provider - usage.providers.extra;
    const dLoc = extras.location - usage.locations.extra;
    const cost = dProv * (usage.providers.price || 0) + dLoc * (usage.locations.price || 0);
    const what = [dProv ? `${dProv > 0 ? 'add' : 'remove'} ${Math.abs(dProv)} provider place${Math.abs(dProv) === 1 ? '' : 's'}` : null,
      dLoc ? `${dLoc > 0 ? 'add' : 'remove'} ${Math.abs(dLoc)} location${Math.abs(dLoc) === 1 ? '' : 's'}` : null].filter(Boolean).join(' and ');
    const billing = usage.billedByStripe
      ? `Your bill changes by ${money(cost, usage.plan.currency)} a month, prorated on your next invoice.`
      : `That is ${money(cost, usage.plan.currency)} a month on your plan.`;
    if (!window.confirm(`Confirm: ${what}? ${billing}`)) return;
    setBusy(true); setError('');
    try {
      const u = await api.setPlanAddons({ extraProviders: extras.provider, extraLocations: extras.location });
      setUsage(u); setExtras({ provider: u.providers.extra, location: u.locations.extra });
      addNotification?.('success', 'Your plan extras were updated.');
    } catch (e) {
      setError(e.message || 'Could not change your plan extras.');
      setExtras({ provider: usage.providers.extra, location: usage.locations.extra });
    } finally { setBusy(false); }
  };

  const confirmChange = async () => {
    setBusy(true);
    try {
      const res = await api.changePlan(pending.plan.id);
      addNotification?.('success', res.message || 'Plan changed.');
      setPending(null);
      load();
    } catch (e) {
      setError(e.message || 'Could not change the plan.');
    } finally {
      setBusy(false);
    }
  };

  const cancelScheduled = async () => {
    if (!window.confirm('Cancel the plan change? You stay on your current plan and price.')) return;
    setBusy(true); setError('');
    try {
      await api.cancelScheduledPlanChange();
      addNotification?.('success', 'The plan change was cancelled.');
      load();
    } catch (e) { setError(e.message || 'Could not cancel the plan change.'); } finally { setBusy(false); }
  };

  const card = dark ? 'bg-slate-800 border-slate-700' : 'bg-white border-gray-200';
  const text = dark ? 'text-white' : 'text-gray-900';
  const muted = dark ? 'text-slate-400' : 'text-gray-600';
  const money = (v, cur) => {
    if (v == null) return '—';
    try { return new Intl.NumberFormat(undefined, { style: 'currency', currency: String(cur || 'eur').toUpperCase() }).format(Number(v)); }
    catch { return `${Number(v).toFixed(2)} ${String(cur || '').toUpperCase()}`; }
  };
  const limit = (v) => (v == null || Number(v) < 0 ? 'Unlimited' : v);

  if (loading) {
    return <div className={`flex items-center gap-2 ${muted}`}><Loader2 className="w-4 h-4 animate-spin" /> Loading plans…</div>;
  }

  const currentPlanId = current && current.plan_id;
  const onTrial = current && !current.billing_linked && ['trialing', 'trial_expired'].includes(current.status);
  // The free Listing plan moves up by a free trial (once) or by subscribing — never a free switch.
  const onListing = Boolean(current && current.features && (current.features.listing === true || current.features.listing === 'true'));
  const startTrial = async (plan) => {
    setBusy(true); setError('');
    try {
      await api.startPlanTrial(plan.id);
      addNotification?.('success', `Your ${plan.trial_days}-day free trial of ${plan.display_name || plan.name} has started.`);
      window.location.reload();
    } catch (e) { setError(e.message || 'Could not start the trial.'); setBusy(false); }
  };
  const trialDaysLeft = current && current.trial_end ? Math.max(0, Math.ceil((new Date(current.trial_end) - Date.now()) / 86400000)) : null;

  return (
    <div className="space-y-6">
      <div>
        <h2 className={`text-xl font-semibold ${text}`}>Subscription</h2>
        {current ? (
          <p className={`mt-1 text-sm ${muted}`}>
            You are on <strong className={text}>{current.plan_display_name || current.plan_name || 'an unnamed plan'}</strong>
            {current.plan_price != null && <> · {money(current.plan_price, current.currency)} / {current.billing_cycle || 'month'}</>}
            {current.status && <> · status <strong className={text}>{current.status}</strong></>}
            {current.current_period_end && <> · renews {new Date(current.current_period_end).toLocaleDateString()}</>}
          </p>
        ) : (
          <p className={`mt-1 text-sm ${muted}`}>No subscription record found for this practice.</p>
        )}
        {onTrial && (
          <div className={`mt-3 p-3 rounded-lg border text-sm ${current.status === 'trial_expired' ? 'bg-amber-50 border-amber-300 text-amber-900' : (dark ? 'bg-blue-500/10 border-blue-500/30 text-blue-100' : 'bg-blue-50 border-blue-200 text-blue-900')}`} role="status">
            {current.status === 'trial_expired'
              ? 'Your free trial has ended, so the workspace is read-only. Subscribe to a plan below to carry on — all your data is kept.'
              : `Free trial: ${trialDaysLeft} day${trialDaysLeft === 1 ? '' : 's'} left${current.trial_end ? ` (until ${new Date(current.trial_end).toLocaleDateString()})` : ''}. Subscribe any time — you will not be charged before the trial ends.`}
          </div>
        )}
        {onListing && (
          <div className={`mt-3 p-3 rounded-lg border text-sm ${dark ? 'bg-blue-500/10 border-blue-500/30 text-blue-100' : 'bg-blue-50 border-blue-200 text-blue-900'}`} role="status">
            You are on the free Listing plan: your public page and online booking requests.{current.trial_end ? ' Subscribe to a plan below for the rest of AureonCare.' : ' Start a free trial of any plan below — no card needed — or subscribe.'}
          </div>
        )}
        {current && current.billing_linked === false && !onTrial && !onListing && (
          <p className={`mt-2 text-sm ${muted}`}>
            This practice is invoiced manually. When you switch plan, the new price appears on
            your invoice from the next billing period.
          </p>
        )}
      </div>

      {current && current.scheduled_change && (
        <div className={`p-3 rounded-lg border text-sm flex flex-wrap items-center justify-between gap-3 ${dark ? 'bg-amber-500/10 border-amber-500/30 text-amber-100' : 'bg-amber-50 border-amber-300 text-amber-900'}`} role="status" data-testid="plan-scheduled">
          <span>
            Switching to <strong>{current.scheduled_change.to_plan_name}</strong> on {new Date(current.scheduled_change.access_from).toLocaleDateString()}, with
            your next billing period. Until then you keep {current.plan_display_name || current.plan_name}.
          </span>
          <button type="button" onClick={cancelScheduled} disabled={busy} className={`px-3 py-1.5 rounded-lg border text-sm ${card} ${text}`}>Cancel change</button>
        </div>
      )}

      {usage && extras && (usage.providers.included != null || usage.locations.included != null) && (
        <div className={`border rounded-lg p-5 ${card}`} data-testid="plan-usage">
          <h3 className={`font-semibold ${text}`}>What your plan includes</h3>
          <div className="mt-3 grid gap-4 md:grid-cols-3">
            {[['provider', 'Providers', Users, usage.providers], ['location', 'Locations', MapPin, usage.locations]].map(([key, label, Icon, info]) => {
              if (info.included == null) return null;
              const limit = info.included + extras[key];
              const capped = info.max != null && info.max !== -1;
              const canAdd = info.price > 0 && (!capped || limit < info.max);
              const canRemove = extras[key] > 0 && limit - 1 >= info.used;
              return (
                <div key={key}>
                  <p className={`text-sm flex items-center gap-1.5 ${muted}`}><Icon className="w-4 h-4" /> {label}</p>
                  <p className={`text-lg font-semibold ${text}`}>{info.used} of {limit} in use</p>
                  <p className={`text-xs ${muted}`}>{info.included} included{extras[key] ? ` + ${extras[key]} extra` : ''}{capped ? ` · up to ${info.max} on this plan` : ''}</p>
                  {info.price > 0 ? (
                    <div className="mt-2 flex items-center gap-2">
                      <button type="button" aria-label={`Fewer extra ${label.toLowerCase()}`} disabled={!canRemove || busy}
                        onClick={() => setExtras((x) => ({ ...x, [key]: x[key] - 1 }))} className={`p-1 rounded border ${card} disabled:opacity-40`}><Minus className="w-4 h-4" /></button>
                      <span className={`text-sm ${text}`}>{extras[key]} extra</span>
                      <button type="button" aria-label={`More extra ${label.toLowerCase()}`} disabled={!canAdd || busy}
                        onClick={() => setExtras((x) => ({ ...x, [key]: x[key] + 1 }))} className={`p-1 rounded border ${card} disabled:opacity-40`}><Plus className="w-4 h-4" /></button>
                      <span className={`text-xs ${muted}`}>{money(info.price, usage.plan.currency)} each / month</span>
                    </div>
                  ) : <p className={`mt-2 text-xs ${muted}`}>Need more? Move to a larger plan.</p>}
                </div>
              );
            })}
            <div>
              <p className={`text-sm flex items-center gap-1.5 ${muted}`}><HardDrive className="w-4 h-4" /> File storage</p>
              <p className={`text-lg font-semibold ${text}`}>{(usage.storage.usedBytes / 1024 ** 3).toFixed(2)} GB{usage.storage.limitGb != null && usage.storage.limitGb !== -1 ? ` of ${usage.storage.limitGb} GB` : ''}</p>
              <p className={`text-xs ${muted}`}>Message attachments and profile photos. Records go to your own cloud storage.</p>
            </div>
          </div>
          {(extras.provider !== usage.providers.extra || extras.location !== usage.locations.extra) && (
            <div className="mt-4 flex gap-2">
              <button type="button" onClick={saveExtras} disabled={busy} className="px-4 py-2 rounded-lg bg-blue-600 text-white font-medium disabled:opacity-60">Save changes</button>
              <button type="button" onClick={() => setExtras({ provider: usage.providers.extra, location: usage.locations.extra })} disabled={busy} className={`px-4 py-2 rounded-lg border ${card} ${text}`}>Cancel</button>
            </div>
          )}
          <p className={`mt-3 text-xs ${muted}`}>Staff accounts (reception, admin, billing) and patients are unlimited. AI and messaging use your own provider accounts, so they are not limited here.</p>
        </div>
      )}

      {error && (
        <div className="flex items-start gap-2 p-3 rounded-lg bg-red-50 border border-red-200 text-red-800">
          <AlertCircle size={18} className="mt-0.5 shrink-0" /><span>{error}</span>
        </div>
      )}

      {plans.length === 0 ? (
        <p className={muted}>No plans are available. Contact support.</p>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {plans.map((plan) => {
            const isCurrent = plan.id === currentPlanId;
            return (
              <div key={plan.id}
                   className={`border rounded-lg p-6 ${isCurrent ? 'border-blue-500 ' + (dark ? 'bg-blue-500/10' : 'bg-blue-50') : card}`}>
                <h3 className={`text-lg font-bold ${text}`}>{plan.display_name || plan.name}</h3>
                <p className={`mt-1 text-2xl font-semibold ${text}`}>
                  {money(plan.price, plan.currency)}
                  <span className={`text-sm font-normal ${muted}`}> / {plan.billing_cycle || 'month'}</span>
                </p>
                {plan.description && <p className={`mt-2 text-sm ${muted}`}>{plan.description}</p>}

                <ul className={`mt-4 space-y-1 text-sm ${muted}`}>
                  {plan.included_providers != null ? (<>
                    <li>{plan.included_providers} provider{plan.included_providers === 1 ? '' : 's'} included{plan.extra_provider_price > 0 ? ` · +${money(plan.extra_provider_price, plan.currency)} each${plan.max_providers > 0 ? `, up to ${plan.max_providers}` : ''}` : ''}</li>
                    <li>{plan.included_locations} location{plan.included_locations === 1 ? '' : 's'} included{plan.extra_location_price > 0 ? ` · +${money(plan.extra_location_price, plan.currency)} each${plan.max_locations > 0 ? `, up to ${plan.max_locations}` : ''}` : ''}</li>
                    <li>Unlimited staff and patients</li>
                    {plan.storage_gb != null && <li>{plan.storage_gb === -1 ? 'Unlimited' : `${plan.storage_gb} GB`} file storage</li>}
                  </>) : (<>
                    <li>{limit(plan.max_users)} users</li>
                    <li>{limit(plan.max_providers)} providers</li>
                    <li>{limit(plan.max_patients)} patients</li>
                  </>)}
                  {plan.trial_days > 0 && <li>{plan.trial_days}-day trial</li>}
                </ul>

                {onListing && !isCurrent && Number(plan.price) > 0 ? (
                  <div className="mt-5 space-y-2">
                    {plan.trial_days > 0 && !current.trial_end ? (
                      <button onClick={() => startTrial(plan)} disabled={busy} className="w-full py-2 rounded-lg font-medium bg-blue-600 text-white disabled:opacity-60">Start {plan.trial_days}-day free trial</button>
                    ) : null}
                    <button onClick={() => subscribe(plan)} disabled={busy || !plan.purchasable}
                      className={`w-full py-2 rounded-lg font-medium border ${card} ${text} disabled:opacity-60`}>{plan.purchasable ? 'Subscribe' : 'Contact us to subscribe'}</button>
                  </div>
                ) : onTrial ? (
                  <div className="mt-5 space-y-2">
                    {plan.purchasable ? (
                      <button onClick={() => subscribe(plan)} disabled={busy}
                        className="w-full py-2 rounded-lg font-medium bg-blue-600 text-white disabled:opacity-60">
                        {isCurrent ? 'Subscribe to this plan' : 'Subscribe to this plan instead'}
                      </button>
                    ) : null}
                    {isCurrent ? (!plan.purchasable ? (
                      <div className={`w-full py-2 rounded-lg font-medium text-center ${dark ? 'bg-slate-700 text-slate-400' : 'bg-gray-200 text-gray-600'}`}>
                        <span className="flex items-center justify-center gap-1"><Check className="w-4 h-4" /> Current plan</span>
                      </div>) : null) : (
                      <button onClick={() => startChange(plan)} disabled={busy}
                        className={`w-full py-2 rounded-lg font-medium border ${card} ${text} disabled:opacity-60`}>Switch trial to this plan</button>
                    )}
                  </div>
                ) : (
                <button
                  onClick={() => startChange(plan)}
                  disabled={isCurrent || busy || (current && current.billing_linked && !plan.purchasable)}
                  className={`mt-5 w-full py-2 rounded-lg font-medium ${
                    isCurrent
                      ? (dark ? 'bg-slate-700 text-slate-400' : 'bg-gray-200 text-gray-600')
                      : 'bg-blue-600 text-white disabled:opacity-60'
                  }`}
                >
                  {isCurrent ? (
                    <span className="flex items-center justify-center gap-1"><Check className="w-4 h-4" /> Current plan</span>
                  ) : current && current.billing_linked && !plan.purchasable ? 'Contact us to switch'
                    : current && current.scheduled_change && current.scheduled_change.to_plan_id === plan.id ? 'Switch scheduled'
                    : 'Switch to this plan'}
                </button>
                )}
              </div>
            );
          })}
        </div>
      )}

      {invoices.length > 0 && (
        <div className={`p-4 rounded-xl border ${card}`} data-testid="platform-invoices">
          <h3 className={`font-semibold flex items-center gap-2 ${text}`}><FileText className="w-4 h-4" /> Invoices from AureonCare</h3>
          <table className="w-full mt-3 text-sm">
            <thead><tr className={muted}>
              <th className="text-left font-medium py-1">Invoice</th><th className="text-left font-medium">Issued</th>
              <th className="text-left font-medium">Due</th><th className="text-right font-medium">Total</th>
              <th className="text-right font-medium">Still to pay</th><th className="text-left font-medium pl-4">Status</th>
            </tr></thead>
            <tbody>
              {invoices.map((i) => {
                const overdue = ['open', 'partially_paid'].includes(i.status) && String(i.dueDate).slice(0, 10) < new Date().toISOString().slice(0, 10);
                const label = overdue ? 'Overdue' : { open: 'Unpaid', partially_paid: 'Part paid', paid: 'Paid', written_off: 'Closed' }[i.status] || i.status;
                const tone = overdue ? (dark ? 'text-red-300' : 'text-red-700') : i.status === 'paid' ? (dark ? 'text-green-300' : 'text-green-700') : muted;
                return (
                  <tr key={i.id} className={`border-t ${dark ? 'border-slate-700' : 'border-gray-100'} ${text}`}>
                    <td className="py-2">
                      <button type="button" className="text-blue-600 hover:underline"
                        onClick={() => api.openPlatformInvoice(i.id).catch((e) => addNotification?.('error', e.message))}>{i.number}</button>
                    </td>
                    <td>{new Date(i.issueDate).toLocaleDateString()}</td>
                    <td>{new Date(i.dueDate).toLocaleDateString()}</td>
                    <td className="text-right">{money(i.total, i.currency)}</td>
                    <td className="text-right">{i.balance > 0 ? money(i.balance, i.currency) : '—'}</td>
                    <td className={`pl-4 ${tone}`}>{label}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Confirmation: when the new plan and its price start; nothing is charged now. */}
      {pending && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center p-4 z-50">
          <div className={`w-full max-w-md rounded-xl border p-6 ${card}`}>
            <h3 className={`text-lg font-semibold flex items-center gap-2 ${text}`}>
              <CreditCard className="w-5 h-5 text-blue-500" />
              Switch to {pending.plan.display_name || pending.plan.name}?
            </h3>

            <p className={`mt-3 text-sm ${muted}`}>{pending.preview.message}</p>
            <ul className={`mt-3 text-sm ${muted} space-y-1`}>
              <li className="flex justify-between gap-4"><span>New plan's features</span>
                <span className={text}>{pending.preview.immediate ? 'Now' : new Date(pending.preview.accessFrom).toLocaleDateString()}</span></li>
              <li className="flex justify-between gap-4"><span>New price</span>
                <span className={text}>{money(pending.preview.toPrice, pending.preview.currency)} / {pending.plan.billing_cycle || 'month'}</span></li>
              <li className="flex justify-between gap-4"><span>{pending.preview.trialing ? 'Billing starts' : 'Billed from'}</span>
                <span className={text}>{new Date(pending.preview.billingFrom).toLocaleDateString()}</span></li>
              <li className="flex justify-between gap-4"><span>Charged now</span>
                <span className={text}>{money(0, pending.preview.currency)}</span></li>
            </ul>
            {pending.preview.replacesScheduled ? (
              <p className={`mt-2 text-xs ${muted}`}>This replaces the change to {pending.preview.replacesScheduled.toPlan} you scheduled earlier.</p>
            ) : null}

            <div className="mt-6 flex gap-3 justify-end">
              <button onClick={() => setPending(null)} disabled={busy}
                      className={`px-4 py-2 rounded-lg border ${card} ${text}`}>Cancel</button>
              <button onClick={confirmChange} disabled={busy}
                      className="px-4 py-2 rounded-lg bg-blue-600 text-white font-medium disabled:opacity-60 flex items-center gap-2">
                {busy && <Loader2 className="w-4 h-4 animate-spin" />} Confirm change
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default SubscriptionPlansPanel;
