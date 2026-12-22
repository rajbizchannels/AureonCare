import React, { useState } from 'react';
import { cj } from '../clinical/clinicalApi';

export const EMPTY_PLAN = { name: '', description: '', price: '', billing_interval: 'month', included_sessions: '', discount_percent: 0, signup_fee: 0, min_term_periods: 1, available_online: false };

/**
 * A membership plan: the offering (name, description, shown in Services & Offerings under "Memberships")
 * and its billing terms. Used from Billing ▸ Memberships and from Services & Offerings.
 * Saving creates or updates both (POST/PUT /api/memberships/plans, services/memberships.js).
 */
const MembershipPlanForm = ({ plan, theme, onSaved, onCancel, addNotification }) => {
  const dark = theme === 'dark';
  const muted = dark ? 'text-slate-400' : 'text-gray-600';
  const input = `px-3 py-2 rounded-lg border text-sm w-full mt-1 ${dark ? 'bg-slate-900 border-slate-600 text-white' : 'bg-white border-gray-300 text-gray-900'}`;
  const [form, setForm] = useState({ ...EMPTY_PLAN, ...plan, included_sessions: plan && plan.included_sessions != null ? plan.included_sessions : '' });
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      const body = { ...form, included_sessions: form.included_sessions === '' ? null : Number(form.included_sessions) };
      const out = form.id ? await cj(`/memberships/plans/${form.id}`, { method: 'PUT', body }) : await cj('/memberships/plans', { method: 'POST', body });
      onSaved?.(out);
    } catch (e) { addNotification?.('alert', e.message); } finally { setBusy(false); }
  };
  return (
    <div className={`rounded-xl border p-4 ${dark ? 'bg-slate-800/60 border-slate-700 text-white' : 'bg-white border-gray-200 text-gray-900'}`} data-testid="membership-plan-form">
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
        <button type="button" disabled={busy || !form.name || form.price === ''} onClick={save} className="px-4 py-2 rounded-lg bg-cyan-700 text-white text-sm disabled:opacity-50">Save plan</button>
        <button type="button" onClick={onCancel} className={`px-4 py-2 rounded-lg border text-sm ${dark ? 'border-slate-600' : 'border-gray-300'}`}>Cancel</button>
      </div>
      <p className={`mt-2 text-xs ${muted}`}>The plan is listed in Services &amp; Offerings under Memberships; patients can join it while that offering is active.
        {form.id ? ' Changes apply to new members; current members keep the price and terms they joined on.' : ''}</p>
    </div>
  );
};

export default MembershipPlanForm;
