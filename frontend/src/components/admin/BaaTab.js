import React, { useEffect, useState } from 'react';
import { ShieldCheck, ExternalLink, Loader2, CheckCircle2, AlertTriangle } from 'lucide-react';
import { apiFetch } from '../../api/apiService';

async function cj(path, { method = 'GET', body } = {}) {
  const r = await apiFetch(path, { method, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || `Request failed (${r.status})`);
  return data;
}

/**
 * Settings → Business Associate Agreement. US practices (HIPAA covered entities) accept it at sign-up;
 * here an administrator sees that record, signs it if the practice existed before, or signs a new
 * version. Other practices can read it but don't need it.
 */
const BaaTab = ({ theme, addNotification }) => {
  const dark = theme === 'dark';
  const muted = dark ? 'text-slate-400' : 'text-gray-600';
  const heading = dark ? 'text-white' : 'text-gray-900';
  const card = `p-5 rounded-xl border ${dark ? 'bg-slate-800/50 border-slate-700' : 'bg-white border-gray-200'}`;
  const input = `w-full mt-1 px-3 py-2 rounded-lg border text-sm ${dark ? 'bg-slate-900 border-slate-600 text-white' : 'bg-white border-gray-300 text-gray-900'}`;
  const [state, setState] = useState(null);
  const [form, setForm] = useState({ entity_name: '', entity_address: '', signer_name: '', signer_title: '', notice_email: '', part2_program: false, confirm: false });
  const [busy, setBusy] = useState(false);

  const load = () => cj('/legal/baa').then(setState).catch((e) => setState({ error: e.message }));
  useEffect(() => { load(); }, []);
  useEffect(() => {
    const last = state && state.history && state.history[0];
    if (last) setForm((f) => ({ ...f, entity_name: last.entity_name, entity_address: last.entity_address, signer_name: last.signer_name,
      signer_title: last.signer_title || '', notice_email: last.notice_email, part2_program: Boolean(last.part2_program) }));
  }, [state]);

  const accept = async () => {
    setBusy(true);
    try {
      await cj('/legal/baa/accept', { method: 'POST', body: { ...form, baa_version: state.baaVersion } });
      addNotification?.('success', 'Business Associate Agreement signed.');
      setForm((f) => ({ ...f, confirm: false }));
      await load();
    } catch (e) { addNotification?.('alert', e.message); } finally { setBusy(false); }
  };

  if (!state) return <p className={muted}><Loader2 className="w-4 h-4 inline animate-spin" /> Loading…</p>;
  if (state.error) return <p className={muted}>{state.error}</p>;
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });

  return (
    <div className="space-y-5 max-w-3xl" data-testid="baa-tab">
      <div className={card}>
        <h2 className={`text-lg font-semibold flex items-center gap-2 ${heading}`}><ShieldCheck className="w-5 h-5 text-cyan-600" /> Business Associate Agreement</h2>
        <p className={`text-sm mt-1 ${muted}`}>
          Under HIPAA your practice is a covered entity and AureonCare is its business associate. The agreement sets out how AureonCare
          protects your patients' health information, reports incidents, and returns or deletes it when you leave; section 6 covers
          42 CFR Part 2 programs.{state.required ? '' : ' Your practice is not in the United States, so it is not required; you may still sign it.'}
        </p>
        <a href="/baa.html" target="_blank" rel="noopener noreferrer" className={`inline-flex items-center gap-1 mt-3 text-sm hover:underline ${dark ? 'text-cyan-400' : 'text-cyan-700'}`}>
          Read the agreement (version {state.baaVersion}) <ExternalLink className="w-3.5 h-3.5" />
        </a>
        {state.current ? (
          <p className="mt-3 text-sm text-emerald-600 flex items-start gap-2" data-testid="baa-accepted">
            <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0" />
            <span>Version {state.current.baa_version} signed for <strong>{state.current.entity_name}</strong> by {state.current.signer_name}, {state.current.signer_title},
              on {String(state.current.accepted_at).slice(0, 10)}{state.current.source === 'signup' ? ' at sign-up' : ''}. Notices go to {state.current.notice_email}.</span>
          </p>
        ) : state.required ? (
          <p className={`mt-3 text-sm flex items-start gap-2 ${dark ? 'text-amber-300' : 'text-amber-700'}`} data-testid="baa-missing">
            <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
            <span>Not signed for version {state.baaVersion}. A US practice needs it before using AureonCare with patients' health information.</span>
          </p>
        ) : <p className={`mt-3 text-sm ${muted}`}>Not signed.</p>}
      </div>

      <div className={card}>
        <h3 className={`font-semibold ${heading}`}>{state.current ? 'Sign again with new details' : 'Sign for your practice'}</h3>
        <div className="grid sm:grid-cols-2 gap-3 mt-3 text-sm">
          <label className="sm:col-span-2">Legal name of the practice (covered entity)<input id="baa-entity" className={input} value={form.entity_name} onChange={set('entity_name')} /></label>
          <label className="sm:col-span-2">Address<textarea id="baa-address" rows={2} className={input} value={form.entity_address} onChange={set('entity_address')} /></label>
          <label>Name of the person signing<input id="baa-signer" className={input} value={form.signer_name} onChange={set('signer_name')} /></label>
          <label>Title<input id="baa-title" className={input} value={form.signer_title} onChange={set('signer_title')} placeholder="e.g. Practice owner" /></label>
          <label className="sm:col-span-2">Email for notices under the agreement (breach and incident reports)<input id="baa-email" type="email" className={input} value={form.notice_email} onChange={set('notice_email')} /></label>
          <label className="sm:col-span-2 flex items-start gap-2"><input id="baa-part2" type="checkbox" className="mt-1" checked={form.part2_program} onChange={set('part2_program')} />
            <span>We are a 42 CFR Part 2 program (federally assisted substance use disorder treatment).</span></label>
          <label className="sm:col-span-2 flex items-start gap-2"><input id="baa-confirm" type="checkbox" className="mt-1" checked={form.confirm} onChange={set('confirm')} />
            <span>I have read the Business Associate Agreement (version {state.baaVersion}) and I am authorised to sign it on behalf of the practice named above.</span></label>
        </div>
        <button type="button" onClick={accept} disabled={busy || !form.confirm} className="mt-3 px-4 py-2 rounded-lg bg-cyan-700 text-white text-sm disabled:opacity-50">
          {busy ? 'Saving…' : 'Sign the agreement'}
        </button>
      </div>

      {state.history.length > 1 && (
        <div className={card}>
          <h3 className={`font-semibold ${heading}`}>History</h3>
          <ul className={`text-sm mt-2 ${muted}`}>
            {state.history.map((h) => <li key={h.id}>{String(h.accepted_at).slice(0, 10)} · version {h.baa_version} · {h.entity_name} · {h.signer_name}, {h.signer_title}{h.source === 'signup' ? ' · at sign-up' : ''}</li>)}
          </ul>
        </div>
      )}
    </div>
  );
};

export default BaaTab;
