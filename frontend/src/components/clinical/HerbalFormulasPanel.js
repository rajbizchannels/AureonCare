import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertOctagon, AlertTriangle, Ban, Info, Loader2, PackageCheck, Pencil, Plus, Printer, Save, Sprout, Trash2, X } from 'lucide-react';
import { cj, pdfBlob } from './clinicalApi';
import { openPdf } from '../../utils/openPdf';

const STATUS = {
  draft: { label: 'Draft', tone: 'bg-slate-600 text-white' },
  final: { label: 'Ready to dispense', tone: 'bg-cyan-700 text-white' },
  dispensed: { label: 'Dispensed', tone: 'bg-emerald-700 text-white' },
  voided: { label: 'Voided', tone: 'bg-red-700 text-white' },
};
const LEVEL = {
  stop: { Icon: AlertOctagon, light: 'bg-red-50 border-red-300 text-red-900', dark: 'bg-red-950/40 border-red-800 text-red-100', label: 'Serious' },
  caution: { Icon: AlertTriangle, light: 'bg-amber-50 border-amber-300 text-amber-900', dark: 'bg-amber-950/40 border-amber-800 text-amber-100', label: 'Caution' },
  info: { Icon: Info, light: 'bg-slate-50 border-slate-300 text-slate-800', dark: 'bg-slate-800 border-slate-600 text-slate-200', label: 'Note' },
};
const round = (n) => Math.round(n * 100) / 100;

/** Herb search box: name, pinyin, Latin or English name. */
export function HerbPicker({ onPick, input, dark }) {
  const [q, setQ] = useState('');
  const [hits, setHits] = useState([]);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open || q.trim().length < 2) { setHits([]); return undefined; }
    const t = setTimeout(() => { cj(`/herbal/herbs?q=${encodeURIComponent(q.trim())}`).then((r) => setHits(r.slice(0, 12))).catch(() => setHits([])); }, 200);
    return () => clearTimeout(t);
  }, [q, open]);
  return (
    <div className="relative">
      <input className={`${input} w-full`} placeholder="Add a herb: pinyin, Latin or English name" value={q} aria-label="Add a herb"
        onChange={(e) => { setQ(e.target.value); setOpen(true); }} onFocus={() => setOpen(true)} />
      {open && hits.length > 0 && (
        <ul className={`absolute z-20 mt-1 w-full max-h-64 overflow-auto rounded-lg border shadow-lg text-sm ${dark ? 'bg-slate-900 border-slate-600' : 'bg-white border-gray-300'}`} role="listbox">
          {hits.map((h) => (
            <li key={h.ref}>
              <button type="button" role="option" aria-selected="false" className={`w-full text-left px-3 py-2 ${dark ? 'hover:bg-slate-800' : 'hover:bg-gray-100'}`}
                onClick={() => { onPick(h); setQ(''); setOpen(false); }}>
                <span className="font-semibold">{h.name}</span>
                {h.latin && <span className={dark ? 'text-slate-400' : 'text-gray-600'}> · {h.latin}</span>}
                {h.common && <span className={dark ? 'text-slate-400' : 'text-gray-600'}> · {h.common}</span>}
                <span className={`ml-1 text-xs px-1.5 rounded ${dark ? 'bg-slate-700' : 'bg-gray-200'}`}>{h.system === 'tcm' ? 'TCM' : h.system === 'western' ? 'Western' : 'Other'}</span>
                {h.source === 'practice' && <span className="ml-1 text-xs px-1.5 rounded bg-cyan-700 text-white">Practice</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function Warnings({ warnings, dark }) {
  if (!warnings || !warnings.length) return null;
  return (
    <ul className="space-y-1.5" aria-label="Safety checks">
      {warnings.map((w, i) => {
        const L = LEVEL[w.level] || LEVEL.info;
        return (
          <li key={`${w.code}-${i}`} className={`flex gap-2 items-start text-sm px-3 py-2 rounded-lg border ${dark ? L.dark : L.light}`}>
            <L.Icon className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
            <span><span className="sr-only">{L.label}: </span>{w.text}</span>
          </li>
        );
      })}
    </ul>
  );
}

const blankDraft = () => ({ id: null, name: '', form: 'decoction', granule_ratio: 5, days: 7, directions: '', items: [] });

/** Patient chart → Herbal formulas: build, check, finalise, dispense and label a formula. */
export default function HerbalFormulasPanel({ patientId, theme, addNotification }) {
  const dark = theme === 'dark';
  const muted = dark ? 'text-slate-400' : 'text-gray-600';
  const input = `px-2 py-1.5 rounded border text-sm ${dark ? 'bg-slate-900 border-slate-600 text-white' : 'bg-white border-gray-300 text-gray-900'}`;
  const card = `p-4 rounded-xl border ${dark ? 'bg-slate-800/50 border-slate-700' : 'bg-white border-gray-200'}`;
  const outline = `px-3 py-1.5 rounded-lg border text-sm inline-flex items-center gap-1 ${dark ? 'border-slate-600 hover:bg-slate-700' : 'border-gray-300 hover:bg-gray-100'}`;

  const [lib, setLib] = useState(null);
  const [templates, setTemplates] = useState([]);
  const [rows, setRows] = useState(null);
  const [draft, setDraft] = useState(blankDraft);
  const [herbInfo, setHerbInfo] = useState({});
  const [check, setCheck] = useState({ warnings: [], medicines: [] });
  const [checking, setChecking] = useState(false);
  const [ack, setAck] = useState(false);
  const [busy, setBusy] = useState(false);
  const [showVoided, setShowVoided] = useState(false);
  const builderRef = useRef(null);

  const load = useCallback(() => cj(`/herbal/patients/${patientId}${showVoided ? '?all=1' : ''}`).then(setRows)
    .catch((e) => { setRows([]); addNotification?.('alert', e.message); }), [patientId, showVoided, addNotification]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    cj('/herbal/library').then(setLib).catch(() => setLib(null));
    cj('/herbal/templates').then(setTemplates).catch(() => setTemplates([]));
  }, []);

  const unit = lib?.forms?.[draft.form]?.unit || (draft.form === 'liquid' ? 'ml' : 'g');
  const remember = (h) => setHerbInfo((m) => ({ ...m, [h.ref]: h }));
  const set = (k, v) => setDraft((d) => ({ ...d, [k]: v }));

  // Live safety checks while the formula is being built.
  const itemsKey = JSON.stringify(draft.items.map((i) => [i.herb, i.amount]));
  useEffect(() => {
    const items = draft.items.filter((i) => Number(i.amount) > 0);
    if (!items.length) { setCheck({ warnings: [], medicines: [] }); return undefined; }
    setChecking(true);
    const t = setTimeout(() => {
      cj('/herbal/check', { method: 'POST', body: { items: items.map((i) => ({ herb: i.herb, amount: Number(i.amount) })), form: draft.form, granule_ratio: draft.granule_ratio, patientId } })
        .then((r) => { setCheck({ warnings: r.warnings || [], medicines: r.medicines || [] }); setAck(false); })
        .catch(() => setCheck({ warnings: [], medicines: [] }))
        .finally(() => setChecking(false));
    }, 350);
    return () => clearTimeout(t);
  }, [itemsKey, draft.form, draft.granule_ratio, patientId]); // eslint-disable-line react-hooks/exhaustive-deps

  const addHerb = (h) => {
    remember(h);
    if (draft.items.some((i) => i.herb === h.ref)) { addNotification?.('info', `${h.name} is already in the formula.`); return; }
    const sameUnit = h.dose && h.dose.unit === unit && draft.form !== 'granules';
    setDraft((d) => ({ ...d, items: [...d.items, { herb: h.ref, name: h.name, amount: sameUnit && h.dose.min != null ? h.dose.min : '' }] }));
  };
  const setAmount = (ref, amount) => setDraft((d) => ({ ...d, items: d.items.map((i) => (i.herb === ref ? { ...i, amount } : i)) }));
  const removeItem = (ref) => setDraft((d) => ({ ...d, items: d.items.filter((i) => i.herb !== ref) }));

  const loadHerbs = async (refs) => {
    const missing = refs.filter((r) => !herbInfo[r]);
    const found = await Promise.all(missing.map((r) => cj(`/herbal/herbs/${encodeURIComponent(r)}`).catch(() => null)));
    found.filter(Boolean).forEach(remember);
    return Object.fromEntries(found.filter(Boolean).map((h) => [h.ref, h]));
  };
  const startFrom = async (id) => {
    const t = templates.find((x) => x.id === id);
    if (!t) return;
    const got = await loadHerbs(t.items.map((i) => i.herb));
    const nameOf = (ref) => (herbInfo[ref] || got[ref] || {}).name || ref;
    setDraft((d) => ({ ...d, name: d.name || t.name, form: t.form || d.form, items: t.items.map((i) => ({ herb: i.herb, name: nameOf(i.herb), amount: i.amount })) }));
  };
  const edit = async (f) => {
    await loadHerbs(f.items.map((i) => i.ref));
    setDraft({ id: f.id, name: f.name, form: f.form, granule_ratio: f.granule_ratio ? Number(f.granule_ratio) : 5, days: f.days, directions: f.directions || '', items: f.items.map((i) => ({ herb: i.ref, name: i.name, amount: i.amount })) });
    builderRef.current?.scrollIntoView?.({ behavior: 'smooth' });
  };

  const stops = check.warnings.filter((w) => w.level === 'stop');
  const body = (finalise) => ({
    name: draft.name || 'Herbal formula', form: draft.form, granule_ratio: draft.form === 'granules' ? Number(draft.granule_ratio) : null,
    days: Number(draft.days), directions: draft.directions, items: draft.items.map((i) => ({ herb: i.herb, amount: Number(i.amount) })),
    finalise, acknowledge: finalise && stops.length ? ack : undefined,
  });
  const save = async (finalise) => {
    if (!draft.items.length) { addNotification?.('alert', 'Add at least one herb.'); return; }
    if (draft.items.some((i) => !(Number(i.amount) > 0))) { addNotification?.('alert', 'Enter a daily amount for every herb.'); return; }
    if (finalise && stops.length && !ack) { addNotification?.('alert', 'Review the serious warnings and tick the box to finalise.'); return; }
    setBusy(true);
    try {
      if (draft.id) await cj(`/herbal/formulas/${draft.id}`, { method: 'PUT', body: body(finalise) });
      else await cj(`/herbal/patients/${patientId}`, { method: 'POST', body: body(finalise) });
      addNotification?.('success', finalise ? 'Formula finalised. It can now be dispensed and labelled.' : 'Draft saved.');
      setDraft(blankDraft()); setAck(false); await load();
    } catch (e) { addNotification?.('alert', e.message); } finally { setBusy(false); }
  };
  const saveTemplate = async () => {
    const name = window.prompt('Save this formula for the practice as:', draft.name || '');
    if (!name) return;
    try {
      const t = await cj('/herbal/templates', { method: 'POST', body: { name, form: draft.form, items: draft.items.map((i) => ({ herb: i.herb, amount: Number(i.amount) })) } });
      setTemplates((list) => [t, ...list]);
      addNotification?.('success', `Saved "${name}" to the practice's formulas.`);
    } catch (e) { addNotification?.('alert', e.message); }
  };

  const act = async (f, what) => {
    try {
      if (what === 'finalise') {
        const needs = (f.warnings || []).some((w) => w.level === 'stop');
        if (needs && !window.confirm('This formula has serious warnings. Have you reviewed them and want to finalise it?')) return;
        await cj(`/herbal/formulas/${f.id}`, { method: 'PUT', body: { finalise: true, acknowledge: needs || undefined } });
        addNotification?.('success', 'Formula finalised.');
      } else if (what === 'dispense') {
        if (!window.confirm(`Dispense ${f.name} for ${f.days} days? Linked stock will be reduced.`)) return;
        const r = await cj(`/herbal/formulas/${f.id}/dispense`, { method: 'POST' });
        const not = (r.notStocked || []).map((n) => n.name);
        addNotification?.('success', `Dispensed. ${r.movements.length} stock item${r.movements.length === 1 ? '' : 's'} reduced${not.length ? `; not linked to stock: ${not.join(', ')}` : ''}.`);
      } else if (what === 'void') {
        const reason = window.prompt(`Void ${f.name}? It stays in the record as voided.${f.status === 'dispensed' ? ' Dispensed stock is not put back.' : ''}`, 'Entered in error');
        if (reason === null) return;
        await cj(`/herbal/formulas/${f.id}/void`, { method: 'POST', body: { reason } });
      } else if (what === 'label') {
        await openPdf(() => pdfBlob(`/herbal/formulas/${f.id}/label.pdf`), 'herbal-label.pdf');
        return;
      }
      await load();
    } catch (e) { addNotification?.('alert', e.message); }
  };

  const groupedTemplates = useMemo(() => ({
    practice: templates.filter((t) => t.source === 'practice'), library: templates.filter((t) => t.source === 'library'),
  }), [templates]);

  return (
    <div className={`space-y-4 ${dark ? 'text-white' : 'text-gray-900'}`} data-testid="herbal-formulas-panel">
      <div className={card} ref={builderRef}>
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <h3 className="font-semibold flex items-center gap-2"><Sprout className="w-4 h-4" aria-hidden="true" /> {draft.id ? 'Edit draft formula' : 'New formula'}</h3>
          <div className="flex items-center gap-2">
            <select className={input} aria-label="Start from a formula" value="" onChange={(e) => startFrom(e.target.value)}>
              <option value="">Start from a formula…</option>
              {groupedTemplates.practice.length > 0 && (
                <optgroup label="Your practice">{groupedTemplates.practice.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</optgroup>
              )}
              <optgroup label="Classical">{groupedTemplates.library.map((t) => <option key={t.id} value={t.id}>{t.name}{t.english ? ` (${t.english})` : ''}</option>)}</optgroup>
            </select>
            {draft.id && <button type="button" className={outline} onClick={() => setDraft(blankDraft())}><X className="w-4 h-4" aria-hidden="true" /> Cancel edit</button>}
          </div>
        </div>
        <div className="grid gap-2 md:grid-cols-4">
          <input className={`${input} md:col-span-2`} placeholder="Formula name" aria-label="Formula name" value={draft.name} onChange={(e) => set('name', e.target.value)} />
          <select className={input} aria-label="Form" value={draft.form} onChange={(e) => set('form', e.target.value)}>
            {Object.entries(lib?.forms || { decoction: { label: 'Raw herbs (decoction)' }, granules: { label: 'Concentrated granules' }, powder: { label: 'Powder or capsules' }, liquid: { label: 'Liquid extract / tincture' } })
              .map(([k, f]) => <option key={k} value={k}>{f.label}</option>)}
          </select>
          <div className="flex gap-2">
            <label className="flex items-center gap-1 text-sm flex-1">
              <span className={muted}>Days</span>
              <input className={`${input} w-full`} type="number" min="1" max="365" aria-label="Days" value={draft.days} onChange={(e) => set('days', e.target.value)} />
            </label>
            {draft.form === 'granules' && (
              <label className="flex items-center gap-1 text-sm flex-1">
                <span className={muted}>Ratio</span>
                <input className={`${input} w-full`} type="number" min="1" max="20" step="0.5" aria-label="Granule ratio" value={draft.granule_ratio} onChange={(e) => set('granule_ratio', e.target.value)} />
              </label>
            )}
          </div>
          <input className={`${input} md:col-span-4`} placeholder="Directions (e.g. Decoct one bag in 600 ml water; take half morning and evening)" aria-label="Directions"
            value={draft.directions} onChange={(e) => set('directions', e.target.value)} />
        </div>

        <div className="mt-3"><HerbPicker onPick={addHerb} input={input} dark={dark} /></div>

        {draft.items.length > 0 && (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className={`text-left ${muted}`}>
                  <th className="py-1 pr-2 font-medium">Herb</th>
                  <th className="py-1 pr-2 font-medium">Per day</th>
                  <th className="py-1 pr-2 font-medium hidden sm:table-cell">Usual range</th>
                  <th className="py-1 pr-2 font-medium">Total</th>
                  <th className="py-1"><span className="sr-only">Remove</span></th>
                </tr>
              </thead>
              <tbody>
                {draft.items.map((i) => {
                  const h = herbInfo[i.herb];
                  const range = h && h.dose ? `${h.dose.min ?? '?'}–${h.dose.max ?? '?'} ${h.dose.unit}` : '—';
                  return (
                    <tr key={i.herb} className={`border-t ${dark ? 'border-slate-700' : 'border-gray-200'}`}>
                      <td className="py-1.5 pr-2">
                        <div className="font-medium">{i.name}</div>
                        {h?.latin && <div className={`text-xs ${muted}`}>{h.latin}</div>}
                      </td>
                      <td className="py-1.5 pr-2">
                        <span className="inline-flex items-center gap-1">
                          <input className={`${input} w-20`} type="number" min="0" step="0.5" aria-label={`${i.name} per day`} value={i.amount} onChange={(e) => setAmount(i.herb, e.target.value)} />
                          <span className={muted}>{unit}</span>
                        </span>
                      </td>
                      <td className={`py-1.5 pr-2 hidden sm:table-cell ${muted}`}>{range}</td>
                      <td className="py-1.5 pr-2">{Number(i.amount) > 0 ? `${round(Number(i.amount) * Number(draft.days || 0))} ${unit}` : '—'}</td>
                      <td className="py-1.5 text-right">
                        <button type="button" onClick={() => removeItem(i.herb)} className={`p-1 rounded ${dark ? 'hover:bg-slate-700' : 'hover:bg-gray-100'}`} aria-label={`Remove ${i.name}`}><Trash2 className="w-4 h-4" /></button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {(check.warnings.length > 0 || checking) && (
          <div className="mt-3 space-y-2">
            <h4 className="text-sm font-semibold flex items-center gap-2">Safety checks {checking && <Loader2 className="w-3.5 h-3.5 animate-spin" aria-label="Checking" />}</h4>
            <Warnings warnings={check.warnings} dark={dark} />
            {check.medicines.length > 0 && <p className={`text-xs ${muted}`}>Checked against current medicines: {check.medicines.join(', ')}.</p>}
          </div>
        )}
        {lib?.note && <p className={`text-xs mt-2 ${muted}`}>{lib.note}</p>}

        {stops.length > 0 && (
          <label className="mt-3 flex items-start gap-2 text-sm">
            <input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} className="mt-0.5" />
            <span>I have reviewed the serious warnings and want to finalise this formula.</span>
          </label>
        )}
        <div className="mt-3 flex flex-wrap justify-end gap-2">
          <button type="button" onClick={saveTemplate} disabled={!draft.items.length} className={`${outline} disabled:opacity-50`}>Save for the practice</button>
          <button type="button" onClick={() => save(false)} disabled={busy} className={`${outline} disabled:opacity-60`}><Save className="w-4 h-4" aria-hidden="true" /> Save draft</button>
          <button type="button" onClick={() => save(true)} disabled={busy || (stops.length > 0 && !ack)} className="px-3 py-1.5 rounded-lg bg-cyan-700 hover:bg-cyan-800 text-white text-sm flex items-center gap-1 disabled:opacity-60">
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" aria-hidden="true" />} Finalise
          </button>
        </div>
      </div>

      <div className={card}>
        <div className="flex items-center justify-between mb-3">
          <h3 className="font-semibold">Formulas</h3>
          <label className={`text-xs flex items-center gap-1 ${muted}`}><input type="checkbox" checked={showVoided} onChange={(e) => setShowVoided(e.target.checked)} /> Show voided</label>
        </div>
        {rows === null ? <Loader2 className="w-5 h-5 animate-spin" />
          : rows.length === 0 ? <p className={`text-sm ${muted}`}>No formulas yet.</p>
            : (
              <ul className="space-y-3">
                {rows.map((f) => {
                  const st = STATUS[f.status] || STATUS.draft;
                  const serious = (f.warnings || []).filter((w) => w.level === 'stop').length;
                  const cautions = (f.warnings || []).filter((w) => w.level === 'caution').length;
                  const formLabel = lib?.forms?.[f.form]?.label || f.form;
                  return (
                    <li key={f.id} className={`border-b pb-3 last:border-0 ${dark ? 'border-slate-700' : 'border-gray-200'}`}>
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-semibold">{f.name}</span>
                            <span className={`text-xs px-2 py-0.5 rounded ${st.tone}`}>{st.label}</span>
                            {serious > 0 && <span className="text-xs px-2 py-0.5 rounded bg-red-700 text-white">{serious} serious</span>}
                            {cautions > 0 && <span className="text-xs px-2 py-0.5 rounded bg-amber-700 text-white">{cautions} caution{cautions === 1 ? '' : 's'}</span>}
                          </div>
                          <div className={`text-xs ${muted}`}>
                            {String(f.created_at).slice(0, 10)}{f.prescribed_by_name ? ` · ${f.prescribed_by_name}` : ''} · {formLabel} · {f.days} day{f.days === 1 ? '' : 's'}
                            {f.dispensed_at ? ` · dispensed ${String(f.dispensed_at).slice(0, 10)}${f.dispensed_by_name ? ` by ${f.dispensed_by_name}` : ''}` : ''}
                            {f.void_reason ? ` · ${f.void_reason}` : ''}
                          </div>
                          <div className="text-sm mt-1">{(f.items || []).map((i) => `${i.name} ${i.amount} ${i.unit}`).join(', ')}</div>
                          {f.directions && <div className={`text-xs mt-0.5 ${muted}`}>{f.directions}</div>}
                        </div>
                        <div className="flex flex-wrap items-center gap-1">
                          {f.status === 'draft' && <button type="button" className={outline} onClick={() => edit(f)}><Pencil className="w-4 h-4" aria-hidden="true" /> Edit</button>}
                          {f.status === 'draft' && <button type="button" className={outline} onClick={() => act(f, 'finalise')}>Finalise</button>}
                          {f.status === 'final' && <button type="button" className={outline} onClick={() => act(f, 'dispense')}><PackageCheck className="w-4 h-4" aria-hidden="true" /> Dispense</button>}
                          {(f.status === 'final' || f.status === 'dispensed') && <button type="button" className={outline} onClick={() => act(f, 'label')}><Printer className="w-4 h-4" aria-hidden="true" /> Label</button>}
                          {f.status !== 'voided' && (
                            <button type="button" onClick={() => act(f, 'void')} className={`p-1.5 rounded ${dark ? 'hover:bg-slate-700' : 'hover:bg-gray-100'}`} title="Void" aria-label={`Void ${f.name}`}><Ban className="w-4 h-4" /></button>
                          )}
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
      </div>
    </div>
  );
}
