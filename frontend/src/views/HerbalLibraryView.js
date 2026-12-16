import React, { useCallback, useEffect, useState } from 'react';
import { Loader2, Plus, Sprout, Trash2 } from 'lucide-react';
import { cj } from '../components/clinical/clinicalApi';

const KIND_LABEL = { raw: 'Raw herb', granules: 'Granules', liquid: 'Liquid extract' };
const SYSTEM_LABEL = { tcm: 'TCM', western: 'Western', other: 'Other' };

/** Clinical → Herbal library: the materia medica, the practice's herbs and formulas, and stock links. */
const HerbalLibraryView = ({ theme, addNotification }) => {
  const dark = theme === 'dark';
  const muted = dark ? 'text-slate-400' : 'text-gray-600';
  const input = `px-3 py-2 rounded-lg border text-sm ${dark ? 'bg-slate-900 border-slate-600 text-white' : 'bg-white border-gray-300 text-gray-900'}`;
  const card = `p-4 rounded-xl border ${dark ? 'bg-slate-800/50 border-slate-700' : 'bg-white border-gray-200'}`;
  const [lib, setLib] = useState(null);
  const [rows, setRows] = useState(null);
  const [q, setQ] = useState('');
  const [system, setSystem] = useState('');
  const [open, setOpen] = useState(null);
  const [links, setLinks] = useState([]);
  const [stock, setStock] = useState([]);
  const [templates, setTemplates] = useState([]);
  const [adding, setAdding] = useState(false);
  const blank = { name: '', latin: '', common: '', system: 'tcm', category: '', dose_min: '', dose_max: '', dose_unit: 'g', pregnancy: '', notes: '' };
  const [form, setForm] = useState(blank);

  useEffect(() => {
    cj('/herbal/library').then(setLib).catch((e) => addNotification?.('alert', e.message));
    cj('/herbal/stock-items').then(setStock).catch(() => setStock([]));
  }, [addNotification]);
  const loadLinks = useCallback(() => cj('/herbal/stock-links').then(setLinks).catch(() => setLinks([])), []);
  const loadTemplates = useCallback(() => cj('/herbal/templates').then(setTemplates).catch(() => setTemplates([])), []);
  useEffect(() => { loadLinks(); loadTemplates(); }, [loadLinks, loadTemplates]);
  const load = useCallback(() => {
    const p = new URLSearchParams(); if (q.trim()) p.set('q', q.trim()); if (system) p.set('system', system);
    return cj(`/herbal/herbs?${p}`).then(setRows).catch((e) => { setRows([]); addNotification?.('alert', e.message); });
  }, [q, system, addNotification]);
  useEffect(() => { const t = setTimeout(load, 200); return () => clearTimeout(t); }, [load]);

  const add = async () => {
    try {
      await cj('/herbal/herbs', { method: 'POST', body: { ...form, pregnancy: form.pregnancy || null } });
      setForm(blank); setAdding(false); await load();
      addNotification?.('success', 'Herb added to your practice library.');
    } catch (e) { addNotification?.('alert', e.message); }
  };
  const archive = async (h) => {
    if (!window.confirm(`Remove ${h.name} from your practice library? Patients' formulas keep it.`)) return;
    try { await cj(`/herbal/herbs/${h.id}`, { method: 'DELETE' }); await load(); } catch (e) { addNotification?.('alert', e.message); }
  };
  const link = async (h, kind, itemId) => {
    try {
      await cj('/herbal/stock-links', { method: 'PUT', body: { herb_ref: h.ref, stock_kind: kind, inventory_item_id: itemId || null } });
      await loadLinks();
      addNotification?.('success', itemId ? 'Stock item linked.' : 'Stock link removed.');
    } catch (e) { addNotification?.('alert', e.message); }
  };
  const removeTemplate = async (t) => {
    if (!window.confirm(`Remove "${t.name}" from your practice's formulas?`)) return;
    try { await cj(`/herbal/templates/${t.id}`, { method: 'DELETE' }); await loadTemplates(); } catch (e) { addNotification?.('alert', e.message); }
  };

  const linkFor = (h, kind) => links.find((l) => l.herb_ref === h.ref && l.stock_kind === kind);
  const own = templates.filter((t) => t.source === 'practice');

  return (
    <div className={`p-4 sm:p-6 ${dark ? 'text-white' : 'text-gray-900'}`} data-testid="herbal-library-view">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
        <h1 className="text-2xl font-bold flex items-center gap-2"><Sprout className="w-6 h-6" aria-hidden="true" /> Herbal library</h1>
        <button type="button" onClick={() => setAdding((a) => !a)} className="px-3 py-2 rounded-lg bg-cyan-700 hover:bg-cyan-800 text-white text-sm flex items-center gap-1"><Plus className="w-4 h-4" aria-hidden="true" /> Add a herb</button>
      </div>
      {lib?.note && <p className={`text-sm mb-4 ${muted}`}>{lib.note} Build a formula from the patient's chart (Herbal formulas tab).</p>}

      {adding && (
        <div className={`${card} mb-4`}>
          <h2 className="font-semibold mb-3">Add a herb to your practice library</h2>
          <div className="grid gap-2 md:grid-cols-3">
            <input className={input} placeholder="Name (pinyin or common name)" aria-label="Name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            <input className={input} placeholder="Latin (pharmaceutical) name" aria-label="Latin name" value={form.latin} onChange={(e) => setForm({ ...form, latin: e.target.value })} />
            <input className={input} placeholder="English name" aria-label="English name" value={form.common} onChange={(e) => setForm({ ...form, common: e.target.value })} />
            <select className={input} aria-label="Tradition" value={form.system} onChange={(e) => setForm({ ...form, system: e.target.value, dose_unit: e.target.value === 'western' ? 'ml' : 'g' })}>
              <option value="tcm">TCM</option><option value="western">Western</option><option value="other">Other</option>
            </select>
            <input className={input} placeholder="Category (e.g. Tonify Qi)" aria-label="Category" value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} />
            <select className={input} aria-label="Pregnancy" value={form.pregnancy} onChange={(e) => setForm({ ...form, pregnancy: e.target.value })}>
              <option value="">Pregnancy: no note</option><option value="caution">Pregnancy: caution</option><option value="avoid">Pregnancy: avoid</option>
            </select>
            <div className="flex gap-2 items-center md:col-span-2">
              <span className={`text-sm ${muted}`}>Usual daily dose</span>
              <input className={`${input} w-24`} type="number" min="0" step="0.5" placeholder="From" aria-label="Lowest daily dose" value={form.dose_min} onChange={(e) => setForm({ ...form, dose_min: e.target.value })} />
              <input className={`${input} w-24`} type="number" min="0" step="0.5" placeholder="To" aria-label="Highest daily dose" value={form.dose_max} onChange={(e) => setForm({ ...form, dose_max: e.target.value })} />
              <select className={input} aria-label="Dose unit" value={form.dose_unit} onChange={(e) => setForm({ ...form, dose_unit: e.target.value })}>
                <option value="g">g (raw herb)</option><option value="ml">ml (liquid extract)</option>
              </select>
            </div>
            <input className={`${input} md:col-span-3`} placeholder="Safety notes" aria-label="Safety notes" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
          </div>
          <div className="mt-3 flex justify-end gap-2">
            <button type="button" onClick={() => setAdding(false)} className={`px-3 py-1.5 rounded-lg border text-sm ${dark ? 'border-slate-600' : 'border-gray-300'}`}>Cancel</button>
            <button type="button" onClick={add} className="px-3 py-1.5 rounded-lg bg-cyan-700 hover:bg-cyan-800 text-white text-sm">Add</button>
          </div>
        </div>
      )}

      <div className="flex flex-wrap gap-2 mb-3">
        <input className={`${input} flex-1 min-w-[12rem]`} placeholder="Search: pinyin, Latin or English name, or category" aria-label="Search herbs" value={q} onChange={(e) => setQ(e.target.value)} />
        <select className={input} aria-label="Tradition" value={system} onChange={(e) => setSystem(e.target.value)}>
          <option value="">All traditions</option><option value="tcm">TCM</option><option value="western">Western</option><option value="other">Other</option>
        </select>
      </div>

      <div className={card}>
        {rows === null ? <Loader2 className="w-5 h-5 animate-spin" />
          : rows.length === 0 ? <p className={`text-sm ${muted}`}>No herbs match.</p>
            : (
              <ul className={`divide-y ${dark ? 'divide-slate-700' : 'divide-gray-200'}`}>
                {rows.slice(0, 200).map((h) => {
                  const expanded = open === h.ref;
                  const linked = ['raw', 'granules', 'liquid'].map((k) => linkFor(h, k)).filter(Boolean);
                  return (
                    <li key={h.ref} className="py-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <button type="button" className="text-left min-w-0" onClick={() => setOpen(expanded ? null : h.ref)} aria-expanded={expanded}>
                          <span className="font-semibold">{h.name}</span>
                          {h.latin && <span className={muted}> · {h.latin}</span>}
                          {h.common && <span className={muted}> · {h.common}</span>}
                          <span className={`ml-2 text-xs px-1.5 rounded ${dark ? 'bg-slate-700' : 'bg-gray-200'}`}>{SYSTEM_LABEL[h.system] || h.system}</span>
                          {h.source === 'practice' && <span className="ml-1 text-xs px-1.5 rounded bg-cyan-700 text-white">Practice</span>}
                          {(h.toxic || h.restricted) && <span className="ml-1 text-xs px-1.5 rounded bg-red-700 text-white">{h.restricted ? 'Restricted' : 'Toxic'}</span>}
                          {linked.length > 0 && <span className="ml-1 text-xs px-1.5 rounded bg-emerald-700 text-white">In stock link</span>}
                        </button>
                        <div className={`text-xs ${muted}`}>
                          {h.category}{h.dose ? ` · ${h.dose.min ?? '?'}–${h.dose.max ?? '?'} ${h.dose.unit}/day` : ''}
                          {h.source === 'practice' && (
                            <button type="button" onClick={() => archive(h)} className={`ml-2 p-1 rounded align-middle ${dark ? 'hover:bg-slate-700' : 'hover:bg-gray-100'}`} aria-label={`Remove ${h.name}`}><Trash2 className="w-4 h-4" /></button>
                          )}
                        </div>
                      </div>
                      {expanded && (
                        <div className="mt-2 text-sm space-y-2">
                          {h.dose && <p><span className={muted}>Usual daily dose:</span> {h.dose.min ?? '?'}–{h.dose.max ?? '?'} {h.dose.unit}{h.dose.basis ? ` (${h.dose.basis})` : ''}</p>}
                          {h.notes && <p>{h.notes}</p>}
                          {h.restricted && <p className={dark ? 'text-red-300' : 'text-red-700'}>{h.restricted}</p>}
                          {h.pregnancy && <p><span className={muted}>Pregnancy:</span> {h.pregnancy === 'avoid' ? 'avoid' : 'use with caution'}</p>}
                          {h.interacts?.length > 0 && lib && (
                            <p><span className={muted}>Interactions:</span> {h.interacts.map((g) => lib.interactionGroups[g]?.label).filter(Boolean).join('; ')}</p>
                          )}
                          <div className="grid gap-2 sm:grid-cols-3">
                            {['raw', 'granules', 'liquid'].map((kind) => {
                              const want = kind === 'liquid' ? 'ml' : 'g';
                              const cur = linkFor(h, kind);
                              return (
                                <label key={kind} className="text-xs">
                                  <span className={muted}>{KIND_LABEL[kind]} stock</span>
                                  <select className={`${input} w-full mt-0.5`} value={cur ? cur.inventory_item_id : ''} onChange={(e) => link(h, kind, e.target.value)}>
                                    <option value="">Not linked</option>
                                    {stock.filter((s) => s.unit === want).map((s) => (
                                      <option key={s.id} value={s.id}>{s.name} ({s.quantity_on_hand} {s.unit_of_measure})</option>
                                    ))}
                                  </select>
                                </label>
                              );
                            })}
                          </div>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
        {rows && rows.length > 200 && <p className={`text-xs mt-2 ${muted}`}>Showing the first 200; search to narrow.</p>}
      </div>

      <div className={`${card} mt-4`}>
        <h2 className="font-semibold mb-2">Your practice's formulas</h2>
        {own.length === 0 ? <p className={`text-sm ${muted}`}>None yet. Save a formula from a patient's chart with "Save for the practice".</p> : (
          <ul className="space-y-2">
            {own.map((t) => (
              <li key={t.id} className="flex items-start justify-between gap-2 text-sm">
                <div><span className="font-medium">{t.name}</span> <span className={muted}>· {(t.items || []).length} herbs · {lib?.forms?.[t.form]?.label || t.form}</span></div>
                <button type="button" onClick={() => removeTemplate(t)} className={`p-1 rounded ${dark ? 'hover:bg-slate-700' : 'hover:bg-gray-100'}`} aria-label={`Remove ${t.name}`}><Trash2 className="w-4 h-4" /></button>
              </li>
            ))}
          </ul>
        )}
        <p className={`text-xs mt-3 ${muted}`}>Classical formulas ({templates.filter((t) => t.source === 'library').map((t) => t.name).join(', ')}) are available in every chart as a starting point.</p>
      </div>
    </div>
  );
};

export default HerbalLibraryView;
