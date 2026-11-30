import React, { useCallback, useEffect, useState } from 'react';
import { Leaf, Loader2, Plus, Trash2, Send, FileText, Copy } from 'lucide-react';
import { cj, pdfBlob } from './clinicalApi';

/**
 * Patient ▸ Herbal prescriptions: record a formula (herbs with grams per day, days, preparation),
 * print it as a PDF and send it by email to the herbal pharmacy that makes it up.
 * Backend: /api/herbal-prescriptions (services/herbalPrescriptions.js).
 */
const PREPS = [['granules', 'Concentrated granules'], ['raw_decoction', 'Raw herbs for decoction'], ['powder', 'Powder'], ['capsules', 'Capsules'], ['tablets', 'Tablets'], ['tincture', 'Tincture'], ['other', 'Other']];
const blank = () => ({ formula_name: '', herbs: [{ name: '', latin: '', grams_per_day: '' }], days: 7, preparation: 'granules', dosage_instructions: '', cautions: '', pharmacy_name: '', pharmacy_email: '' });

const HerbalPrescriptionsPanel = ({ patientId, theme, addNotification }) => {
  const dark = theme === 'dark';
  const text = dark ? 'text-white' : 'text-gray-900';
  const muted = dark ? 'text-slate-400' : 'text-gray-600';
  const card = `rounded-xl border p-4 ${dark ? 'bg-slate-800/60 border-slate-700' : 'bg-white border-gray-200'}`;
  const input = `w-full px-2.5 py-1.5 text-sm border rounded-lg ${dark ? 'bg-slate-700 border-slate-600 text-white' : 'bg-white border-gray-300 text-gray-900'}`;
  const btn = 'inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-sm font-medium disabled:opacity-50';
  const [list, setList] = useState(null);
  const [draft, setDraft] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(() => cj(`/herbal-prescriptions/patients/${patientId}`).then((r) => { setList(r); setError(''); }).catch((e) => setError(e.message)), [patientId]);
  useEffect(() => { load(); }, [load]);

  const run = async (fn, ok) => { setBusy(true); try { await fn(); if (ok) addNotification?.('success', ok); await load(); } catch (e) { addNotification?.('alert', e.message); } finally { setBusy(false); } };
  const setHerb = (i, k, v) => setDraft({ ...draft, herbs: draft.herbs.map((h, j) => (j === i ? { ...h, [k]: v } : h)) });
  const save = (e) => {
    e.preventDefault();
    run(async () => {
      const body = { ...draft, days: Number(draft.days), herbs: draft.herbs.filter((h) => h.name.trim()).map((h) => ({ ...h, grams_per_day: Number(h.grams_per_day) })) };
      await cj(draft.id ? `/herbal-prescriptions/${draft.id}` : `/herbal-prescriptions/patients/${patientId}`, { method: draft.id ? 'PUT' : 'POST', body });
      setDraft(null);
    }, 'Herbal prescription saved.');
  };
  const openPdf = async (rx) => { try { const b = await pdfBlob(`/herbal-prescriptions/${rx.id}/pdf`); window.open(URL.createObjectURL(b), '_blank', 'noopener'); } catch (e) { addNotification?.('alert', e.message); } };
  const send = (rx) => {
    const to = window.prompt('Send to the pharmacy at this email address:', rx.pharmacy_email || '');
    if (!to) return;
    run(() => cj(`/herbal-prescriptions/${rx.id}/send`, { method: 'POST', body: { pharmacy_email: to } }), `Sent to ${to}.`);
  };
  const copy = (rx) => setDraft({ ...blank(), ...rx, id: undefined, status: undefined, herbs: rx.herbs.map((h) => ({ ...h })) });
  const total = draft ? draft.herbs.reduce((s, h) => s + (Number(h.grams_per_day) || 0), 0) : 0;

  if (!list && !error) return <div className={muted}><Loader2 className="w-4 h-4 inline animate-spin" /> Loading…</div>;
  return (
    <div className="space-y-4" data-testid="herbal-prescriptions">
      <div className="flex justify-between items-center gap-2">
        <h3 className={`font-semibold flex items-center gap-2 ${text}`}><Leaf className="w-5 h-5 text-green-500" /> Herbal prescriptions</h3>
        <button type="button" onClick={() => setDraft(blank())} className={`${btn} bg-cyan-600 text-white`}><Plus className="w-4 h-4" /> New formula</button>
      </div>
      {error ? <p className="text-sm text-red-500">{error}</p> : null}

      {draft && (
        <form onSubmit={save} className={card} aria-label="Herbal formula">
          <div className="grid sm:grid-cols-3 gap-3">
            <label className={`text-xs ${muted}`}>Formula name<input className={`${input} mt-1`} value={draft.formula_name || ''} onChange={(e) => setDraft({ ...draft, formula_name: e.target.value })} /></label>
            <label className={`text-xs ${muted}`}>Preparation<select className={`${input} mt-1`} value={draft.preparation} onChange={(e) => setDraft({ ...draft, preparation: e.target.value })}>{PREPS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
            <label className={`text-xs ${muted}`}>Days<input type="number" min="1" max="180" className={`${input} mt-1`} value={draft.days} onChange={(e) => setDraft({ ...draft, days: e.target.value })} /></label>
          </div>
          <table className="w-full text-sm mt-3">
            <thead><tr className={muted}><th className="text-left font-normal">Herb</th><th className="text-left font-normal">Latin / pharmaceutical name</th><th className="text-left font-normal w-28">g per day</th><th /></tr></thead>
            <tbody>
              {draft.herbs.map((h, i) => (
                <tr key={i}>
                  <td className="pr-2 py-1"><input aria-label={`Herb ${i + 1}`} className={input} value={h.name} onChange={(e) => setHerb(i, 'name', e.target.value)} /></td>
                  <td className="pr-2"><input aria-label={`Herb ${i + 1} latin name`} className={input} value={h.latin || ''} onChange={(e) => setHerb(i, 'latin', e.target.value)} /></td>
                  <td className="pr-2"><input aria-label={`Herb ${i + 1} grams per day`} type="number" min="0" step="0.5" className={input} value={h.grams_per_day} onChange={(e) => setHerb(i, 'grams_per_day', e.target.value)} /></td>
                  <td><button type="button" aria-label="Remove herb" onClick={() => setDraft({ ...draft, herbs: draft.herbs.filter((_, j) => j !== i) })} className="text-red-500 p-1"><Trash2 className="w-4 h-4" /></button></td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="flex justify-between items-center mt-2">
            <button type="button" onClick={() => setDraft({ ...draft, herbs: [...draft.herbs, { name: '', latin: '', grams_per_day: '' }] })} className={`${btn} text-cyan-600`}><Plus className="w-4 h-4" /> Add herb</button>
            <span className={`text-sm ${muted}`}>{Math.round(total * 100) / 100} g a day · {Math.round(total * Number(draft.days || 0) * 100) / 100} g for the course</span>
          </div>
          <div className="grid sm:grid-cols-2 gap-3 mt-3">
            <label className={`text-xs ${muted}`}>Directions for the patient<textarea rows={2} className={`${input} mt-1`} value={draft.dosage_instructions || ''} onChange={(e) => setDraft({ ...draft, dosage_instructions: e.target.value })} /></label>
            <label className={`text-xs ${muted}`}>Cautions<textarea rows={2} className={`${input} mt-1`} value={draft.cautions || ''} onChange={(e) => setDraft({ ...draft, cautions: e.target.value })} /></label>
            <label className={`text-xs ${muted}`}>Herbal pharmacy<input className={`${input} mt-1`} value={draft.pharmacy_name || ''} onChange={(e) => setDraft({ ...draft, pharmacy_name: e.target.value })} /></label>
            <label className={`text-xs ${muted}`}>Pharmacy email<input type="email" className={`${input} mt-1`} value={draft.pharmacy_email || ''} onChange={(e) => setDraft({ ...draft, pharmacy_email: e.target.value })} /></label>
          </div>
          <div className="flex gap-2 mt-3">
            <button type="submit" disabled={busy} className={`${btn} bg-cyan-600 text-white`}>Save</button>
            <button type="button" onClick={() => setDraft(null)} className={`${btn} ${dark ? 'bg-slate-700 text-slate-200' : 'bg-gray-100 text-gray-800'}`}>Cancel</button>
          </div>
        </form>
      )}

      {list && list.length ? list.map((rx) => (
        <div key={rx.id} className={card}>
          <div className="flex flex-wrap justify-between gap-2">
            <div>
              <p className={`font-medium ${text}`}>{rx.formula_name || 'Herbal formula'} <span className={`text-xs ml-1 ${muted}`}>{String(rx.created_at).slice(0, 10)} · {rx.days} days · {rx.status === 'sent' ? `sent to ${rx.sent_to} ${String(rx.sent_at).slice(0, 10)}` : rx.status}</span></p>
              <p className={`text-sm ${muted}`}>{rx.herbs.map((h) => `${h.name} ${h.grams_per_day} g`).join(' · ')}</p>
            </div>
            <div className="flex gap-1">
              <button type="button" onClick={() => openPdf(rx)} className={`${btn} text-cyan-600`}><FileText className="w-4 h-4" /> PDF</button>
              {rx.status !== 'cancelled' && <button type="button" disabled={busy} onClick={() => send(rx)} className={`${btn} text-green-600`}><Send className="w-4 h-4" /> {rx.status === 'sent' ? 'Send again' : 'Send to pharmacy'}</button>}
              {rx.status === 'draft' && <button type="button" onClick={() => setDraft({ ...rx, herbs: rx.herbs.map((h) => ({ ...h })) })} className={`${btn} ${muted}`}>Edit</button>}
              <button type="button" onClick={() => copy(rx)} className={`${btn} ${muted}`}><Copy className="w-4 h-4" /> Copy</button>
            </div>
          </div>
        </div>
      )) : !draft && <p className={`text-sm ${muted}`}>No herbal prescriptions yet.</p>}
    </div>
  );
};

export default HerbalPrescriptionsPanel;
