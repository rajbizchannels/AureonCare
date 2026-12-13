import React, { useCallback, useEffect, useState } from 'react';
import { Leaf, Loader2, Plus, Trash2 } from 'lucide-react';
import { cj } from '../components/clinical/clinicalApi';

/** Clinical → Remedy library: search the materia medica and manage the practice's own remedies. */
const RemedyLibraryView = ({ theme, addNotification }) => {
  const dark = theme === 'dark';
  const muted = dark ? 'text-slate-400' : 'text-gray-600';
  const input = `px-3 py-2 rounded-lg border text-sm ${dark ? 'bg-slate-900 border-slate-600 text-white' : 'bg-white border-gray-300 text-gray-900'}`;
  const card = `p-4 rounded-xl border ${dark ? 'bg-slate-800/50 border-slate-700' : 'bg-white border-gray-200'}`;
  const [lib, setLib] = useState(null);
  const [rows, setRows] = useState(null);
  const [q, setQ] = useState('');
  const [kingdom, setKingdom] = useState('');
  const [adding, setAdding] = useState(false);
  const blank = { abbr: '', name: '', common: '', kingdom: 'plant', keynotes: '' };
  const [form, setForm] = useState(blank);

  useEffect(() => { cj('/homeopathy/library').then(setLib).catch((e) => addNotification?.('alert', e.message)); }, [addNotification]);
  const load = useCallback(() => {
    const p = new URLSearchParams(); if (q.trim()) p.set('q', q.trim()); if (kingdom) p.set('kingdom', kingdom);
    return cj(`/homeopathy/remedies?${p}`).then(setRows).catch((e) => { setRows([]); addNotification?.('alert', e.message); });
  }, [q, kingdom, addNotification]);
  useEffect(() => { const t = setTimeout(load, 200); return () => clearTimeout(t); }, [load]);

  const add = async () => {
    try { await cj('/homeopathy/remedies', { method: 'POST', body: form }); setForm(blank); setAdding(false); await load(); addNotification?.('success', 'Remedy added to your practice library.'); } catch (e) { addNotification?.('alert', e.message); }
  };
  const archive = async (r) => {
    if (!window.confirm(`Remove ${r.name} from your practice library? Patients' records keep it.`)) return;
    try { await cj(`/homeopathy/remedies/${r.id}`, { method: 'DELETE' }); await load(); } catch (e) { addNotification?.('alert', e.message); }
  };

  return (
    <div className={`p-6 ${dark ? 'text-white' : 'text-gray-900'}`} data-testid="remedy-library-view">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
        <h1 className="text-2xl font-bold flex items-center gap-2"><Leaf className="w-6 h-6" /> Remedy library</h1>
        <button type="button" onClick={() => setAdding((a) => !a)} className="px-3 py-2 rounded-lg bg-cyan-700 text-white text-sm flex items-center gap-1"><Plus className="w-4 h-4" /> Add a remedy</button>
      </div>
      {lib?.note && <p className={`text-sm mb-4 ${muted}`}>{lib.note} Give a remedy from the patient's chart (Remedies tab).</p>}

      {adding && (
        <div className={`${card} mb-4 grid gap-2 md:grid-cols-2`}>
          <input className={input} placeholder="Abbreviation (e.g. Lac-h.)" value={form.abbr} onChange={(e) => setForm({ ...form, abbr: e.target.value })} />
          <input className={input} placeholder="Latin name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          <input className={input} placeholder="Common name" value={form.common} onChange={(e) => setForm({ ...form, common: e.target.value })} />
          <select className={input} value={form.kingdom} onChange={(e) => setForm({ ...form, kingdom: e.target.value })} aria-label="Kingdom">
            {Object.entries(lib?.kingdoms || { plant: 'Plant' }).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
          <textarea className={`${input} md:col-span-2`} rows={2} placeholder="Keynotes" value={form.keynotes} onChange={(e) => setForm({ ...form, keynotes: e.target.value })} />
          <div className="md:col-span-2 flex justify-end gap-2">
            <button type="button" onClick={() => setAdding(false)} className={`px-3 py-1.5 rounded-lg border text-sm ${dark ? 'border-slate-600' : 'border-gray-300'}`}>Cancel</button>
            <button type="button" onClick={add} className="px-3 py-1.5 rounded-lg bg-cyan-700 text-white text-sm">Save</button>
          </div>
        </div>
      )}

      <div className="flex flex-wrap gap-2 mb-4">
        <input className={`${input} flex-1 min-w-[220px]`} placeholder="Search by name, abbreviation or keynote (e.g. bruising, grief)" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search remedies" />
        <select className={input} value={kingdom} onChange={(e) => setKingdom(e.target.value)} aria-label="Kingdom">
          <option value="">All kingdoms</option>
          {Object.entries(lib?.kingdoms || {}).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
      </div>

      {rows === null ? <Loader2 className="w-5 h-5 animate-spin" /> : (
        <>
          <p className={`text-xs mb-2 ${muted}`}>{rows.length} remed{rows.length === 1 ? 'y' : 'ies'}</p>
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {rows.map((r) => (
              <div key={`${r.source}-${r.abbr}`} className={card}>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="font-semibold">{r.abbr} <span className="font-normal">{r.name}</span></div>
                    <div className={`text-xs ${muted}`}>{r.common}{r.common ? ' · ' : ''}{lib?.kingdoms?.[r.kingdom] || r.kingdom}</div>
                  </div>
                  {r.source === 'practice' && (
                    <div className="flex items-center gap-1">
                      <span className="text-xs px-1.5 rounded bg-cyan-700 text-white">Practice</span>
                      <button type="button" onClick={() => archive(r)} className={`p-1 rounded ${dark ? 'hover:bg-slate-700' : 'hover:bg-gray-100'}`} aria-label={`Remove ${r.name}`}><Trash2 className="w-4 h-4" /></button>
                    </div>
                  )}
                </div>
                {r.keynotes && <p className="text-sm mt-2">{r.keynotes}</p>}
              </div>
            ))}
          </div>
        </>
      )}

      {lib?.scales && (
        <div className={`${card} mt-6`}>
          <h2 className="font-semibold mb-2">Potency scales</h2>
          <ul className="text-sm space-y-1">
            {Object.values(lib.scales).map((s) => <li key={s.label}><strong>{s.label}:</strong> <span className={muted}>{s.potencies.join(', ')}</span></li>)}
          </ul>
        </div>
      )}
    </div>
  );
};

export default RemedyLibraryView;
