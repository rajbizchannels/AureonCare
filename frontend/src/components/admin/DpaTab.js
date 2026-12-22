import React, { useEffect, useState } from 'react';
import { FileCheck2, ExternalLink, Loader2, CheckCircle2 } from 'lucide-react';
import { apiFetch } from '../../api/apiService';

async function cj(path, { method = 'GET', body } = {}) {
  const r = await apiFetch(path, { method, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || `Request failed (${r.status})`);
  return data;
}

/**
 * Settings → Data processing agreement. The DPA applies to every practice through the Terms; here an
 * administrator records the practice's acceptance (legal entity, signer, notice address) and sees the
 * subprocessor list it covers.
 */
const DpaTab = ({ theme, addNotification }) => {
  const dark = theme === 'dark';
  const muted = dark ? 'text-slate-400' : 'text-gray-600';
  const card = `p-5 rounded-xl border ${dark ? 'bg-slate-800/50 border-slate-700' : 'bg-white border-gray-200'}`;
  const input = `w-full mt-1 px-3 py-2 rounded-lg border text-sm ${dark ? 'bg-slate-900 border-slate-600 text-white' : 'bg-white border-gray-300 text-gray-900'}`;
  const [state, setState] = useState(null);
  const [list, setList] = useState(null);
  const [form, setForm] = useState({ entity_name: '', entity_address: '', signer_name: '', signer_title: '', notice_email: '', confirm: false });
  const [busy, setBusy] = useState(false);

  const load = () => cj('/legal/dpa').then(setState).catch((e) => setState({ error: e.message }));
  useEffect(() => { load(); cj('/legal/subprocessors/practice').then(setList).catch(() => setList(null)); }, []);
  useEffect(() => {
    const last = state && state.history && state.history[0];
    if (last) setForm((f) => ({ ...f, entity_name: last.entity_name, entity_address: last.entity_address, signer_name: last.signer_name, signer_title: last.signer_title || '', notice_email: last.notice_email }));
  }, [state]);

  const accept = async () => {
    setBusy(true);
    try {
      await cj('/legal/dpa/accept', { method: 'POST', body: { ...form, dpa_version: state.dpaVersion } });
      addNotification?.('success', 'Acceptance recorded.');
      await load();
    } catch (e) { addNotification?.('alert', e.message); } finally { setBusy(false); }
  };

  if (!state) return <p className={muted}><Loader2 className="w-4 h-4 inline animate-spin" /> Loading…</p>;
  if (state.error) return <p className={muted}>{state.error}</p>;
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });

  return (
    <div className="space-y-5 max-w-3xl" data-testid="dpa-tab">
      <div className={card}>
        <h2 className={`text-lg font-semibold flex items-center gap-2 ${dark ? 'text-white' : 'text-gray-900'}`}><FileCheck2 className="w-5 h-5 text-cyan-600" /> Data processing agreement</h2>
        <p className={`text-sm mt-1 ${muted}`}>
          AureonCare processes your patients' data for you under the Data Processing Agreement (GDPR Article 28). It is part of the Terms of Service and applies
          to your practice automatically. Accepting it here records your practice's legal details and the address where we send 30 days' notice of any new subprocessor.
        </p>
        <div className="flex flex-wrap gap-4 mt-3 text-sm">
          <a href="/dpa.html" target="_blank" rel="noopener noreferrer" className={`inline-flex items-center gap-1 hover:underline ${dark ? 'text-cyan-400' : 'text-cyan-700'}`}>Read the agreement (version {state.dpaVersion}) <ExternalLink className="w-3.5 h-3.5" /></a>
          <a href="/subprocessors.html" target="_blank" rel="noopener noreferrer" className={`inline-flex items-center gap-1 hover:underline ${dark ? 'text-cyan-400' : 'text-cyan-700'}`}>Subprocessor list ({state.subprocessorsVersion}) <ExternalLink className="w-3.5 h-3.5" /></a>
        </div>
        {state.current ? (
          <p className="mt-3 text-sm text-emerald-600 flex items-start gap-2" data-testid="dpa-accepted">
            <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0" />
            <span>Version {state.current.dpa_version} accepted for <strong>{state.current.entity_name}</strong> by {state.current.signer_name}{state.current.signer_title ? `, ${state.current.signer_title}` : ''} on {String(state.current.accepted_at).slice(0, 10)}. Notices go to {state.current.notice_email}.</span>
          </p>
        ) : <p className={`mt-3 text-sm ${muted}`}>Not yet accepted in AureonCare for version {state.dpaVersion}.</p>}
      </div>

      <div className={card}>
        <h3 className={`font-semibold ${dark ? 'text-white' : 'text-gray-900'}`}>{state.current ? 'Update the details' : 'Accept for your practice'}</h3>
        <div className="grid sm:grid-cols-2 gap-3 mt-3 text-sm">
          <label className="sm:col-span-2">Legal name of the practice<input id="dpa-entity" className={input} value={form.entity_name} onChange={set('entity_name')} placeholder="e.g. Praxis Dr. Muster GmbH" /></label>
          <label className="sm:col-span-2">Registered address<textarea id="dpa-address" rows={2} className={input} value={form.entity_address} onChange={set('entity_address')} /></label>
          <label>Name of the person accepting<input id="dpa-signer" className={input} value={form.signer_name} onChange={set('signer_name')} /></label>
          <label>Position<input id="dpa-title" className={input} value={form.signer_title} onChange={set('signer_title')} placeholder="e.g. Practice owner" /></label>
          <label className="sm:col-span-2">Email for notices (subprocessor changes, data protection)<input id="dpa-email" type="email" className={input} value={form.notice_email} onChange={set('notice_email')} /></label>
          <label className="sm:col-span-2 flex items-start gap-2"><input id="dpa-confirm" type="checkbox" className="mt-1" checked={form.confirm} onChange={set('confirm')} />
            <span>I have read the Data Processing Agreement (version {state.dpaVersion}) and I am authorised to accept it on behalf of the practice named above.</span></label>
        </div>
        <button type="button" onClick={accept} disabled={busy || !form.confirm} className="mt-3 px-4 py-2 rounded-lg bg-cyan-700 text-white text-sm disabled:opacity-50">
          {busy ? 'Saving…' : state.current ? 'Accept again with these details' : 'Accept the agreement'}
        </button>
      </div>

      {list && (
        <div className={card}>
          <h3 className={`font-semibold ${dark ? 'text-white' : 'text-gray-900'}`}>Subprocessors</h3>
          <ul className={`text-sm mt-2 space-y-1 ${muted}`}>
            {list.core.map((s) => <li key={s.name}><strong className={dark ? 'text-slate-200' : 'text-gray-800'}>{s.name}</strong> — {s.service} <span className="opacity-80">({s.location.split(' — ')[0].split('.')[0]})</span></li>)}
            {list.optional.map((s) => <li key={s.name}><strong className={dark ? 'text-slate-200' : 'text-gray-800'}>{s.name}</strong> — {s.service} <span className="opacity-80">{s.when}</span></li>)}
          </ul>
        </div>
      )}

      {state.history.length > 1 && (
        <div className={card}>
          <h3 className={`font-semibold ${dark ? 'text-white' : 'text-gray-900'}`}>History</h3>
          <ul className={`text-sm mt-2 ${muted}`}>
            {state.history.map((h) => <li key={h.id}>{String(h.accepted_at).slice(0, 10)} · version {h.dpa_version} · {h.entity_name} · {h.signer_name}{h.accepted_by_name ? ` (recorded by ${h.accepted_by_name})` : ''}</li>)}
          </ul>
        </div>
      )}
    </div>
  );
};

export default DpaTab;
