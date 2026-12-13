import React, { useCallback, useEffect, useState } from 'react';
import { Leaf, Loader2, Plus, Trash2 } from 'lucide-react';
import { cj } from './clinicalApi';
import Repertoriser from './Repertoriser';

const RESPONSE_LABEL = {
  better: 'Better', partly_better: 'Partly better', no_change: 'No change',
  aggravation: 'Aggravation', worse: 'Worse', new_symptoms: 'New symptoms',
};
const RESPONSE_TONE = {
  better: 'bg-emerald-700 text-white', partly_better: 'bg-emerald-600 text-white', no_change: 'bg-slate-600 text-white',
  aggravation: 'bg-amber-700 text-white', worse: 'bg-red-600 text-white', new_symptoms: 'bg-purple-700 text-white',
};

/** Remedy search box: type a name, abbreviation or keynote and pick from the matches. */
export function RemedyPicker({ value, onPick, input, dark }) {
  const [q, setQ] = useState(value ? `${value.abbr} — ${value.name}` : '');
  const [hits, setHits] = useState([]);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open || q.trim().length < 2) { setHits([]); return undefined; }
    const t = setTimeout(() => { cj(`/homeopathy/remedies?q=${encodeURIComponent(q.trim())}`).then((r) => setHits(r.slice(0, 12))).catch(() => setHits([])); }, 200);
    return () => clearTimeout(t);
  }, [q, open]);
  return (
    <div className="relative">
      <input className={`${input} w-full`} placeholder="Search remedies: name, abbreviation or keynote" value={q}
        aria-label="Remedy" onChange={(e) => { setQ(e.target.value); setOpen(true); onPick(null); }} onFocus={() => setOpen(true)} />
      {open && hits.length > 0 && (
        <ul className={`absolute z-20 mt-1 w-full max-h-64 overflow-auto rounded-lg border shadow-lg text-sm ${dark ? 'bg-slate-900 border-slate-600' : 'bg-white border-gray-300'}`} role="listbox">
          {hits.map((r) => (
            <li key={`${r.source}-${r.abbr}`}>
              <button type="button" role="option" aria-selected="false" className={`w-full text-left px-3 py-2 ${dark ? 'hover:bg-slate-800' : 'hover:bg-gray-100'}`}
                onClick={() => { onPick(r); setQ(`${r.abbr} — ${r.name}`); setOpen(false); }}>
                <span className="font-semibold">{r.abbr}</span> {r.name}
                {r.common && <span className={dark ? 'text-slate-400' : 'text-gray-600'}> · {r.common}</span>}
                {r.source === 'practice' && <span className="ml-1 text-xs px-1.5 rounded bg-cyan-700 text-white">Practice</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Patient chart → Remedies: what the patient was given, and the response at follow-up. */
export default function RemediesPanel({ patientId, theme, addNotification }) {
  const dark = theme === 'dark';
  const muted = dark ? 'text-slate-400' : 'text-gray-600';
  const input = `px-2 py-1 rounded border text-sm ${dark ? 'bg-slate-900 border-slate-600 text-white' : 'bg-white border-gray-300 text-gray-900'}`;
  const card = `p-4 rounded-xl border ${dark ? 'bg-slate-800/50 border-slate-700' : 'bg-white border-gray-200'}`;
  const [rows, setRows] = useState(null);
  const [lib, setLib] = useState(null);
  const blank = { remedy: null, potency: '30C', dose: '', frequency: '', duration: '', instructions: '', given_on: new Date().toISOString().slice(0, 10) };
  const [form, setForm] = useState(blank);
  const [saving, setSaving] = useState(false);
  const [pickerKey, setPickerKey] = useState(0);
  const [showRep, setShowRep] = useState(false);
  const giveRemedy = async (x) => {
    try { const r = await cj(`/homeopathy/remedies/${encodeURIComponent(x.abbr)}`); setForm((f) => ({ ...f, remedy: r })); setPickerKey((k) => k + 1); window.scrollTo?.({ top: 0, behavior: 'smooth' }); } catch (e) {
      addNotification?.('alert', e.status === 404 ? `${x.name || x.abbr} (${x.abbr}) is not in your remedy library yet. Add it under Clinical → Remedy library, then give it.` : e.message);
    }
  };

  const load = useCallback(() => cj(`/homeopathy/patients/${patientId}`).then(setRows).catch((e) => { setRows([]); addNotification?.('alert', e.message); }), [patientId, addNotification]);
  useEffect(() => { load(); cj('/homeopathy/library').then(setLib).catch(() => setLib(null)); }, [load]);

  const potencies = lib ? Object.values(lib.scales).flatMap((s) => s.potencies) : ['6C', '30C', '200C', '1M'];
  const save = async () => {
    if (!form.remedy) { addNotification?.('alert', 'Choose a remedy from the list.'); return; }
    setSaving(true);
    try {
      await cj(`/homeopathy/patients/${patientId}`, { method: 'POST', body: { ...form, remedy_abbr: form.remedy.abbr, remedy: undefined } });
      setForm(blank); setPickerKey((k) => k + 1); await load();
      addNotification?.('success', 'Remedy recorded.');
    } catch (e) { addNotification?.('alert', e.message); } finally { setSaving(false); }
  };
  const respond = async (row, response) => {
    try { await cj(`/homeopathy/prescriptions/${row.id}`, { method: 'PUT', body: { response: response || null } }); await load(); } catch (e) { addNotification?.('alert', e.message); }
  };
  const note = async (row, text) => {
    if (text === (row.response_notes || '')) return;
    try { await cj(`/homeopathy/prescriptions/${row.id}`, { method: 'PUT', body: { response_notes: text } }); await load(); } catch (e) { addNotification?.('alert', e.message); }
  };
  const voidRow = async (row) => {
    const reason = window.prompt('Why remove this entry? It stays in the record as voided.', 'Entered in error');
    if (reason === null) return;
    try { await cj(`/homeopathy/prescriptions/${row.id}`, { method: 'DELETE', body: { reason } }); await load(); } catch (e) { addNotification?.('alert', e.message); }
  };

  return (
    <div className={`space-y-4 ${dark ? 'text-white' : 'text-gray-900'}`} data-testid="remedies-panel">
      <div className="flex justify-end">
        <button type="button" onClick={() => setShowRep((v) => !v)} className={`px-3 py-1.5 rounded-lg border text-sm ${dark ? 'border-slate-600' : 'border-gray-300'}`} aria-expanded={showRep}>
          {showRep ? 'Hide repertory' : 'Repertorise'}
        </button>
      </div>
      {showRep && <Repertoriser theme={theme} addNotification={addNotification} patientId={patientId} onUseRemedy={giveRemedy} />}
      <div className={card}>
        <h3 className="font-semibold flex items-center gap-2 mb-3"><Leaf className="w-4 h-4" /> Give a remedy</h3>
        <div className="grid gap-2 md:grid-cols-2">
          <RemedyPicker key={pickerKey} value={form.remedy} onPick={(r) => setForm((f) => ({ ...f, remedy: r }))} input={input} dark={dark} />
          <div className="flex gap-2">
            <input className={`${input} w-28`} list="homeo-potencies" aria-label="Potency" value={form.potency} onChange={(e) => setForm({ ...form, potency: e.target.value })} />
            <datalist id="homeo-potencies">{potencies.map((p) => <option key={p} value={p} />)}</datalist>
            <input className={`${input} flex-1`} type="date" aria-label="Given on" value={form.given_on} onChange={(e) => setForm({ ...form, given_on: e.target.value })} />
          </div>
          <input className={input} placeholder="Dose (e.g. 2 pills, 3 drops)" value={form.dose} onChange={(e) => setForm({ ...form, dose: e.target.value })} />
          <input className={input} placeholder="How often (e.g. three times a day)" value={form.frequency} onChange={(e) => setForm({ ...form, frequency: e.target.value })} />
          <input className={input} placeholder="For how long (e.g. 3 days, single dose)" value={form.duration} onChange={(e) => setForm({ ...form, duration: e.target.value })} />
          <input className={input} placeholder="Instructions (e.g. avoid coffee and mint)" value={form.instructions} onChange={(e) => setForm({ ...form, instructions: e.target.value })} />
        </div>
        {form.remedy?.keynotes && <p className={`text-xs mt-2 ${muted}`}><strong>{form.remedy.name}:</strong> {form.remedy.keynotes}</p>}
        <div className="mt-3 flex justify-end">
          <button type="button" onClick={save} disabled={saving} className="px-3 py-1.5 rounded-lg bg-cyan-700 text-white text-sm flex items-center gap-1 disabled:opacity-60">
            {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />} Record
          </button>
        </div>
      </div>

      <div className={card}>
        <h3 className="font-semibold mb-3">Remedies given</h3>
        {rows === null ? <Loader2 className="w-5 h-5 animate-spin" />
          : rows.length === 0 ? <p className={`text-sm ${muted}`}>No remedies recorded yet.</p>
            : (
              <ul className="space-y-3">
                {rows.map((r) => (
                  <li key={r.id} className={`border-b pb-3 last:border-0 ${dark ? 'border-slate-700' : 'border-gray-200'}`}>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="font-semibold">{r.remedy_abbr} {r.potency}</span> <span className={muted}>{r.remedy_name}</span>
                        <div className={`text-xs ${muted}`}>
                          {String(r.given_on).slice(0, 10)}{r.prescribed_by_name ? ` · ${r.prescribed_by_name}` : ''}
                          {[r.dose, r.frequency, r.duration].filter(Boolean).length ? ` · ${[r.dose, r.frequency, r.duration].filter(Boolean).join(', ')}` : ''}
                        </div>
                        {r.instructions && <div className="text-xs mt-0.5">{r.instructions}</div>}
                      </div>
                      <div className="flex items-center gap-2">
                        {r.response && <span className={`text-xs px-2 py-0.5 rounded ${RESPONSE_TONE[r.response]}`}>{RESPONSE_LABEL[r.response]}</span>}
                        <select className={input} aria-label="Response at follow-up" value={r.response || ''} onChange={(e) => respond(r, e.target.value)}>
                          <option value="">Response…</option>
                          {Object.entries(RESPONSE_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                        </select>
                        <button type="button" onClick={() => voidRow(r)} className={`p-1 rounded ${dark ? 'hover:bg-slate-700' : 'hover:bg-gray-100'}`} title="Remove (void)" aria-label="Remove entry"><Trash2 className="w-4 h-4" /></button>
                      </div>
                    </div>
                    {r.response && (
                      <input className={`${input} w-full mt-2`} placeholder="Follow-up notes" defaultValue={r.response_notes || ''} onBlur={(e) => note(r, e.target.value)} aria-label="Follow-up notes" />
                    )}
                  </li>
                ))}
              </ul>
            )}
      </div>
      {lib?.note && <p className={`text-xs ${muted}`}>{lib.note}</p>}
    </div>
  );
}
