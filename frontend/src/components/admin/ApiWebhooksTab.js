import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  KeyRound, Webhook, Copy, Trash2, Plus, Send, History, ToggleLeft, ToggleRight, ExternalLink, ShieldCheck, Lock, Loader2, X,
} from 'lucide-react';
import { apiFetch } from '../../api/apiService';

// Settings → Integrations → API & webhooks.
// Admins create Integration API keys (scopes, the role the key acts as, a time limit, optional IP
// allowlist) and webhook endpoints. Secrets are shown once. The server enforces all of it; this
// screen only offers the choices the server lists for the practice's plan.

const readJson = async (r) => { try { return await r.json(); } catch { return {}; } };
const SCOPE_LABELS = {
  'practice:read': 'Practice: providers, locations, appointment types',
  'patients:read': 'Patients: read',
  'patients:write': 'Patients: create and update',
  'appointments:read': 'Appointments and free times: read',
  'appointments:write': 'Appointments: book, change, cancel',
  'billing:read': 'Invoices and payments: read',
  'webhooks:manage': 'Webhooks: manage',
};
const ROLE_LABELS = { admin: 'Admin', doctor: 'Doctor', nurse: 'Nurse', receptionist: 'Receptionist', billing_manager: 'Billing manager', staff: 'Staff' };
const EVENT_LABELS = {
  'patient.created': 'Patient added', 'patient.updated': 'Patient details changed',
  'appointment.created': 'Appointment booked', 'appointment.updated': 'Appointment changed',
  'appointment.cancelled': 'Appointment cancelled', 'payment.received': 'Payment received',
};
const days = (d) => (d === null ? 'No time limit' : d === 1 ? '1 day' : d === 365 ? '1 year' : `${d} days`);
const when = (v) => (v ? new Date(v).toLocaleString() : '—');

const ApiWebhooksTab = ({ theme, addNotification }) => {
  const dark = theme === 'dark';
  const card = `rounded-xl border p-5 ${dark ? 'bg-slate-800 border-slate-700' : 'bg-white border-gray-200'}`;
  const strong = dark ? 'text-white' : 'text-gray-900';
  const muted = dark ? 'text-slate-400' : 'text-gray-600';
  const input = `px-3 py-2 rounded-lg border text-sm ${dark ? 'bg-slate-900 border-slate-600 text-white' : 'bg-white border-gray-300 text-gray-900'}`;
  const btn = `inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-sm font-medium disabled:opacity-50 ${dark ? 'border border-slate-600 text-slate-200 hover:bg-slate-700' : 'border border-gray-300 text-gray-700 hover:bg-gray-50'}`;
  const primary = 'inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-sm font-medium bg-cyan-700 hover:bg-cyan-800 text-white disabled:opacity-50';
  const row = dark ? 'border-t border-slate-700' : 'border-t border-gray-100';
  const warnBox = `rounded-md p-3 ${dark ? 'bg-amber-500/10 text-amber-100' : 'bg-amber-50 text-amber-900'}`;

  const [opts, setOpts] = useState(null);
  const [keys, setKeys] = useState([]);
  const [hooks, setHooks] = useState({ endpoints: [], events: [], expiry_days: [] });
  const [loadErr, setLoadErr] = useState(null);
  const [form, setForm] = useState({ name: '', role: 'receptionist', scopes: [], expires: '90', ips: '' });
  const [secret, setSecret] = useState(null); // { kind: 'key' | 'webhook', value }
  const [hookForm, setHookForm] = useState({ url: '', description: '', events: [], expires: '' });
  const [busy, setBusy] = useState(false);
  const [log, setLog] = useState(null); // { endpoint, rows }

  const load = useCallback(async () => {
    const [o, k, w] = await Promise.all([apiFetch('/import/keys/options'), apiFetch('/import/keys'), apiFetch('/import/webhooks')]);
    const [ob, kb, wb] = await Promise.all([readJson(o), readJson(k), readJson(w)]);
    if (!o.ok) { setLoadErr(ob.error || 'API settings are not available.'); return; }
    setOpts(ob);
    setForm((f) => ({ ...f, expires: f.expires || String(ob.default_expiry_days ?? 90) }));
    if (k.ok) setKeys((Array.isArray(kb) ? kb : []).filter((x) => x.role));
    if (w.ok) setHooks(wb);
  }, []);
  useEffect(() => { load().catch(() => setLoadErr('API settings are not available.')); }, [load]);

  const scopeRoles = useMemo(() => Object.fromEntries(((opts && opts.scopes) || []).map((s) => [s.scope, s.roles])), [opts]);
  const allowed = (scope, role) => (scopeRoles[scope] || []).includes(role);
  // Changing the role drops scopes the new role may not hold.
  const setRole = (role) => setForm((f) => ({ ...f, role, scopes: f.scopes.filter((s) => allowed(s, role)) }));
  const toggleScope = (s) => setForm((f) => ({ ...f, scopes: f.scopes.includes(s) ? f.scopes.filter((x) => x !== s) : [...f.scopes, s] }));
  const copy = (text) => navigator.clipboard?.writeText(text).then(() => addNotification?.('success', 'Copied.'));

  const createKey = async () => {
    setBusy(true);
    try {
      const ips = form.ips.split(/[\s,]+/).map((x) => x.trim()).filter(Boolean);
      const r = await apiFetch('/import/keys', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: form.name.trim(), role: form.role, scopes: form.scopes, expires_in_days: form.expires === 'none' ? null : Number(form.expires), allowed_ips: ips }),
      });
      const b = await readJson(r);
      if (!r.ok) { addNotification?.('alert', b.error || 'Could not create the key.'); return; }
      setSecret({ kind: 'key', value: b.key });
      setForm((f) => ({ ...f, name: '', scopes: [], ips: '' }));
      load();
    } finally { setBusy(false); }
  };
  const revokeKey = async (k) => {
    if (!window.confirm(`Revoke "${k.name}"? Anything using it stops working at once, and webhooks it created stop too.`)) return;
    const r = await apiFetch(`/import/keys/${k.id}`, { method: 'DELETE' });
    if (r.ok) { addNotification?.('success', 'Key revoked.'); load(); } else addNotification?.('alert', 'Could not revoke the key.');
  };

  const createHook = async () => {
    setBusy(true);
    try {
      const r = await apiFetch('/import/webhooks', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: hookForm.url.trim(), description: hookForm.description.trim() || undefined, events: hookForm.events, expires_in_days: hookForm.expires ? Number(hookForm.expires) : null }),
      });
      const b = await readJson(r);
      if (!r.ok) { addNotification?.('alert', b.error || b.detail || 'Could not add the webhook.'); return; }
      setSecret({ kind: 'webhook', value: b.secret });
      setHookForm({ url: '', description: '', events: [], expires: '' });
      load();
    } finally { setBusy(false); }
  };
  const toggleHook = async (h) => {
    const r = await apiFetch(`/import/webhooks/${h.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ enabled: !h.enabled }) });
    const b = await readJson(r);
    if (r.ok) load(); else addNotification?.('alert', b.error || 'Could not change the webhook.');
  };
  const removeHook = async (h) => {
    if (!window.confirm(`Delete the webhook to ${h.url}?`)) return;
    const r = await apiFetch(`/import/webhooks/${h.id}`, { method: 'DELETE' });
    if (r.ok) { addNotification?.('success', 'Webhook deleted.'); load(); } else addNotification?.('alert', 'Could not delete the webhook.');
  };
  const testHook = async (h) => {
    const r = await apiFetch(`/import/webhooks/${h.id}/test`, { method: 'POST' });
    const b = await readJson(r);
    if (r.ok && b.delivered) addNotification?.('success', `Test delivered (HTTP ${b.status_code}).`);
    else addNotification?.('alert', `Test not delivered: ${b.error || (b.status_code ? `HTTP ${b.status_code}` : 'no answer')}.`);
  };
  const showLog = async (h) => {
    const r = await apiFetch(`/import/webhooks/${h.id}/deliveries`);
    const b = await readJson(r);
    setLog({ endpoint: h, rows: r.ok ? (b.data || b) : [] });
  };

  if (loadErr) return <div className={card}><p className={muted}>{loadErr}</p></div>;
  if (!opts) return <div className={`${card} flex items-center gap-2 ${muted}`}><Loader2 className="w-4 h-4 animate-spin" /> Loading…</div>;

  if (!opts.api_access) {
    return (
      <div className={card}>
        <h3 className={`font-semibold flex items-center gap-2 ${strong}`}><Lock className="w-4 h-4" /> API & webhooks</h3>
        <p className={`text-sm mt-2 ${muted}`}>Connecting other apps through the Integration API is included in the Enterprise and On-premise plans. Upgrade in Settings → Billing → Subscription plans. Data import keys still work on every plan (Settings → Import data).</p>
        <a href="/docs/api/" target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-sm mt-3 text-cyan-600 hover:underline">Read the API reference <ExternalLink className="w-3.5 h-3.5" /></a>
      </div>
    );
  }

  const status = (k) => {
    if (k.revokedAt) return <span className={muted}>Revoked</span>;
    if (k.expired) return <span className={dark ? 'text-red-300' : 'text-red-700'}>Expired</span>;
    return <span className={dark ? 'text-green-300' : 'text-green-700'}>Active</span>;
  };

  return (
    <div className="space-y-5">
      <div className={card}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className={`font-semibold flex items-center gap-2 ${strong}`}><KeyRound className="w-4 h-4" /> Integration API keys</h3>
            <p className={`text-sm mt-1 ${muted}`}>Let another app (a website booking form, a CRM, accounting software) read and update this practice's patients, appointments and billing. Clinical records and 42 CFR Part 2 patients are never shared. Every call is in the audit log.</p>
          </div>
          <a href="/docs/api/" target="_blank" rel="noreferrer" className={btn}>API reference <ExternalLink className="w-3.5 h-3.5" /></a>
        </div>
        <div className={`${warnBox} mt-3 text-sm flex gap-2`}><ShieldCheck className="w-4 h-4 mt-0.5 shrink-0" /><span>Sign a Business Associate Agreement with the vendor before giving it a key that reads patient data. Give each app its own key with only the scopes it needs.</span></div>

        <div className="grid gap-3 mt-4 md:grid-cols-2">
          <label className="text-sm"><span className={strong}>Name</span>
            <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} maxLength={100} placeholder="e.g. Website booking" className={`${input} w-full mt-1`} />
          </label>
          <label className="text-sm"><span className={strong}>Acts as role</span>
            <select value={form.role} onChange={(e) => setRole(e.target.value)} className={`${input} w-full mt-1`}>
              {(opts.roles || []).map((r) => <option key={r} value={r}>{ROLE_LABELS[r] || r}</option>)}
            </select>
            <span className={`block text-xs mt-1 ${muted}`}>The key can only do what this role may do in Roles & Permissions, checked on every call.</span>
          </label>
          <label className="text-sm"><span className={strong}>Time limit</span>
            <select value={form.expires} onChange={(e) => setForm({ ...form, expires: e.target.value })} className={`${input} w-full mt-1`}>
              {(opts.expiry_days || []).map((d) => <option key={String(d)} value={d === null ? 'none' : String(d)}>{days(d)}{d === opts.default_expiry_days ? ' (recommended)' : ''}</option>)}
            </select>
            <span className={`block text-xs mt-1 ${muted}`}>The key stops working after this, even if it has been shared.</span>
          </label>
          <label className="text-sm"><span className={strong}>Allowed IP addresses (optional)</span>
            <input value={form.ips} onChange={(e) => setForm({ ...form, ips: e.target.value })} placeholder="e.g. 203.0.113.0/24, 198.51.100.7" className={`${input} w-full mt-1`} />
            <span className={`block text-xs mt-1 ${muted}`}>Leave empty to allow any address. Up to 20, separated by commas.</span>
          </label>
        </div>
        <fieldset className="mt-4">
          <legend className={`text-sm ${strong}`}>Scopes</legend>
          <div className="grid gap-1 mt-1 md:grid-cols-2">
            {(opts.scopes || []).map(({ scope }) => {
              const ok = allowed(scope, form.role);
              return (
                <label key={scope} className={`flex items-start gap-2 text-sm py-1 ${ok ? '' : 'opacity-50'}`} title={ok ? '' : `The ${ROLE_LABELS[form.role] || form.role} role does not have this permission`}>
                  <input type="checkbox" className="mt-1" disabled={!ok} checked={form.scopes.includes(scope)} onChange={() => toggleScope(scope)} />
                  <span><span className={strong}>{SCOPE_LABELS[scope] || scope}</span> <span className={`font-mono text-xs ${muted}`}>{scope}</span>{ok ? null : <span className={`block text-xs ${muted}`}>Not allowed for this role</span>}</span>
                </label>
              );
            })}
          </div>
        </fieldset>
        <button type="button" onClick={createKey} disabled={busy || !form.name.trim() || !form.scopes.length} className={`${primary} mt-4`}><Plus className="w-4 h-4" /> Create key</button>

        {secret ? (
          <div className={`${warnBox} mt-4`} role="status">
            <p className="text-sm font-medium">Copy this {secret.kind === 'key' ? 'API key' : 'webhook signing secret'} now. It will not be shown again.</p>
            <div className="flex items-center gap-2 mt-2">
              <code className="text-xs break-all">{secret.value}</code>
              <button type="button" onClick={() => copy(secret.value)} className={`${btn} px-2 py-1`} aria-label="Copy"><Copy className="w-4 h-4" /></button>
            </div>
            <button type="button" className="text-xs underline mt-2" onClick={() => setSecret(null)}>I have saved it</button>
          </div>
        ) : null}

        {keys.length ? (
          <div className="overflow-x-auto mt-4">
            <table className="text-sm w-full">
              <thead><tr className={`text-left ${muted}`}><th className="py-1 pr-3">Name</th><th className="pr-3">Role</th><th className="pr-3">Scopes</th><th className="pr-3">Expires</th><th className="pr-3">Last used</th><th className="pr-3">Status</th><th /></tr></thead>
              <tbody>{keys.map((k) => (
                <tr key={k.id} className={row}>
                  <td className={`py-2 pr-3 ${strong}`}>{k.name}<div className={`font-mono text-xs ${muted}`}>{k.prefix}…</div>{k.allowedIps && k.allowedIps.length ? <div className={`text-xs ${muted}`}>IPs: {k.allowedIps.join(', ')}</div> : null}</td>
                  <td className={`pr-3 ${muted}`}>{ROLE_LABELS[k.role] || k.role}</td>
                  <td className={`pr-3 font-mono text-xs ${muted}`}>{(k.scopes || []).join(', ')}</td>
                  <td className={`pr-3 ${muted}`}>{k.expiresAt ? new Date(k.expiresAt).toLocaleDateString() : 'Never'}</td>
                  <td className={`pr-3 ${muted}`}>{k.lastUsedAt ? new Date(k.lastUsedAt).toLocaleString() : 'Never'}</td>
                  <td className="pr-3">{status(k)}</td>
                  <td className="text-right">{k.revokedAt ? null : <button type="button" onClick={() => revokeKey(k)} className="text-red-500 hover:text-red-600" aria-label={`Revoke ${k.name}`}><Trash2 className="w-4 h-4" /></button>}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        ) : <p className={`text-sm mt-4 ${muted}`}>No integration keys yet.</p>}
      </div>

      <div className={card}>
        <h3 className={`font-semibold flex items-center gap-2 ${strong}`}><Webhook className="w-4 h-4" /> Webhooks</h3>
        <p className={`text-sm mt-1 ${muted}`}>Tell another app when something changes. Messages are signed and carry record ids only, never names or notes. After 25 failed deliveries in a row a webhook is switched off and admins are told.</p>
        <div className="grid gap-3 mt-4 md:grid-cols-2">
          <label className="text-sm md:col-span-2"><span className={strong}>Address (HTTPS)</span>
            <input value={hookForm.url} onChange={(e) => setHookForm({ ...hookForm, url: e.target.value })} placeholder="https://vendor.example.com/aureoncare/webhook" className={`${input} w-full mt-1`} />
          </label>
          <label className="text-sm"><span className={strong}>Description (optional)</span>
            <input value={hookForm.description} onChange={(e) => setHookForm({ ...hookForm, description: e.target.value })} maxLength={200} className={`${input} w-full mt-1`} />
          </label>
          <label className="text-sm"><span className={strong}>Time limit</span>
            <select value={hookForm.expires} onChange={(e) => setHookForm({ ...hookForm, expires: e.target.value })} className={`${input} w-full mt-1`}>
              <option value="">No time limit</option>
              {(hooks.expiry_days || []).filter((d) => d !== null).map((d) => <option key={d} value={String(d)}>{days(d)}</option>)}
            </select>
          </label>
        </div>
        <fieldset className="mt-3">
          <legend className={`text-sm ${strong}`}>Events</legend>
          <div className="grid gap-1 mt-1 md:grid-cols-3">
            {(hooks.events || []).map((ev) => (
              <label key={ev} className="flex items-center gap-2 text-sm py-1">
                <input type="checkbox" checked={hookForm.events.includes(ev)} onChange={() => setHookForm((f) => ({ ...f, events: f.events.includes(ev) ? f.events.filter((x) => x !== ev) : [...f.events, ev] }))} />
                <span className={strong}>{EVENT_LABELS[ev] || ev}</span>
              </label>
            ))}
          </div>
        </fieldset>
        <button type="button" onClick={createHook} disabled={busy || !/^https:\/\//i.test(hookForm.url.trim()) || !hookForm.events.length} className={`${primary} mt-4`}><Plus className="w-4 h-4" /> Add webhook</button>

        {(hooks.endpoints || []).length ? (
          <div className="overflow-x-auto mt-4">
            <table className="text-sm w-full">
              <thead><tr className={`text-left ${muted}`}><th className="py-1 pr-3">Address</th><th className="pr-3">Events</th><th className="pr-3">Last delivery</th><th className="pr-3">Expires</th><th className="pr-3">On</th><th /></tr></thead>
              <tbody>{hooks.endpoints.map((h) => (
                <tr key={h.id} className={row}>
                  <td className={`py-2 pr-3 ${strong}`}><span className="break-all">{h.url}</span>{h.description ? <div className={`text-xs ${muted}`}>{h.description}</div> : null}{h.disabled_reason ? <div className={`text-xs ${dark ? 'text-red-300' : 'text-red-700'}`}>{h.disabled_reason}</div> : null}</td>
                  <td className={`pr-3 text-xs ${muted}`}>{(h.events || []).map((e) => EVENT_LABELS[e] || e).join(', ')}</td>
                  <td className={`pr-3 text-xs ${muted}`}>{h.last_success_at ? `OK ${when(h.last_success_at)}` : 'None yet'}{h.last_failure_at ? <div>Failed {when(h.last_failure_at)}</div> : null}</td>
                  <td className={`pr-3 ${muted}`}>{h.expires_at ? new Date(h.expires_at).toLocaleDateString() : 'Never'}</td>
                  <td className="pr-3">
                    <button type="button" onClick={() => toggleHook(h)} aria-label={h.enabled ? 'Switch off' : 'Switch on'} aria-pressed={h.enabled}>
                      {h.enabled ? <ToggleRight className="w-7 h-7 text-green-600" /> : <ToggleLeft className={`w-7 h-7 ${dark ? 'text-slate-500' : 'text-gray-400'}`} />}
                    </button>
                  </td>
                  <td className="text-right whitespace-nowrap">
                    <button type="button" onClick={() => testHook(h)} className="p-1 text-cyan-600 hover:text-cyan-700" aria-label="Send test"><Send className="w-4 h-4" /></button>
                    <button type="button" onClick={() => showLog(h)} className="p-1 text-cyan-600 hover:text-cyan-700" aria-label="Deliveries"><History className="w-4 h-4" /></button>
                    <button type="button" onClick={() => removeHook(h)} className="p-1 text-red-500 hover:text-red-600" aria-label="Delete webhook"><Trash2 className="w-4 h-4" /></button>
                  </td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        ) : <p className={`text-sm mt-4 ${muted}`}>No webhooks yet.</p>}

        {log ? (
          <div className={`mt-4 rounded-lg border p-3 ${dark ? 'border-slate-700' : 'border-gray-200'}`}>
            <div className="flex items-center justify-between">
              <h4 className={`text-sm font-semibold ${strong}`}>Recent deliveries to {log.endpoint.url}</h4>
              <button type="button" onClick={() => setLog(null)} aria-label="Close"><X className={`w-4 h-4 ${muted}`} /></button>
            </div>
            {log.rows.length ? (
              <table className="text-xs w-full mt-2">
                <thead><tr className={`text-left ${muted}`}><th className="py-1 pr-3">Event</th><th className="pr-3">Status</th><th className="pr-3">Tries</th><th className="pr-3">Answer</th><th>Created</th></tr></thead>
                <tbody>{log.rows.map((d) => (
                  <tr key={d.id} className={row}>
                    <td className={`py-1 pr-3 ${strong}`}>{d.event_type}</td>
                    <td className="pr-3">{d.status === 'delivered' ? <span className={dark ? 'text-green-300' : 'text-green-700'}>Delivered</span> : d.status === 'failed' ? <span className={dark ? 'text-red-300' : 'text-red-700'}>Failed</span> : <span className={muted}>Retrying</span>}</td>
                    <td className={`pr-3 ${muted}`}>{d.attempts}</td>
                    <td className={`pr-3 ${muted}`}>{d.last_status_code || d.last_error || '—'}</td>
                    <td className={muted}>{when(d.created_at)}</td>
                  </tr>
                ))}</tbody>
              </table>
            ) : <p className={`text-xs mt-2 ${muted}`}>No deliveries yet.</p>}
          </div>
        ) : null}
      </div>
    </div>
  );
};

export default ApiWebhooksTab;
