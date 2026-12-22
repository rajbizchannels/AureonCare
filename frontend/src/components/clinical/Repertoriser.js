import React, { useCallback, useEffect, useState } from 'react';
import { BookOpen, Loader2, Plus, Save, Trash2, X } from 'lucide-react';
import { cj } from './clinicalApi';

const GRADE_STYLE = { 3: 'font-bold', 2: 'italic', 1: '' };

/**
 * Repertory: search rubrics, collect them with a weight (1–3) or as eliminating, and see the
 * remedies ranked. With a patientId the analysis can be saved to the patient's chart, and past
 * repertorisations are listed.
 */
export default function Repertoriser({ theme, addNotification, patientId = null, onUseRemedy }) {
  const dark = theme === 'dark';
  const muted = dark ? 'text-slate-400' : 'text-gray-600';
  const input = `px-3 py-2 rounded-lg border text-sm ${dark ? 'bg-slate-900 border-slate-600 text-white' : 'bg-white border-gray-300 text-gray-900'}`;
  const card = `p-4 rounded-xl border ${dark ? 'bg-slate-800/50 border-slate-700' : 'bg-white border-gray-200'}`;
  const [meta, setMeta] = useState(null);
  const [q, setQ] = useState('');
  const [chapter, setChapter] = useState('');
  const [repertory, setRepertory] = useState('');
  const [hits, setHits] = useState(null);
  const [picked, setPicked] = useState([]); // [{ id, chapter, rubric, weight, eliminate }]
  const [method, setMethod] = useState('totality');
  const [result, setResult] = useState(null);
  const [notes, setNotes] = useState('');
  const [saved, setSaved] = useState([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => { cj('/homeopathy/repertory').then((m) => { setMeta(m); setRepertory((r) => r || m.default || ''); }).catch((e) => addNotification?.('alert', e.message)); }, [addNotification]);
  const current = meta?.repertories?.find((r) => r.key === repertory) || null;
  const chapters = current ? current.chapters : (meta?.chapters || []);
  const loadSaved = useCallback(() => (patientId ? cj(`/homeopathy/patients/${patientId}/repertorisations`).then(setSaved).catch(() => setSaved([])) : Promise.resolve()), [patientId]);
  useEffect(() => { loadSaved(); }, [loadSaved]);

  useEffect(() => {
    if (q.trim().length < 2 && !chapter) { setHits(null); return undefined; }
    const t = setTimeout(() => {
      const p = new URLSearchParams(); if (q.trim()) p.set('q', q.trim()); if (chapter) p.set('chapter', chapter); if (repertory) p.set('repertory', repertory);
      cj(`/homeopathy/repertory/rubrics?${p}`).then(setHits).catch(() => setHits({ total: 0, rubrics: [] }));
    }, 200);
    return () => clearTimeout(t);
  }, [q, chapter, repertory]);

  useEffect(() => {
    if (!picked.length) { setResult(null); return; }
    cj('/homeopathy/repertory/analyse', { method: 'POST', body: { rubrics: picked.map(({ id, weight, eliminate }) => ({ id, weight, eliminate })), method } })
      .then(setResult).catch((e) => addNotification?.('alert', e.message));
  }, [picked, method, addNotification]);

  const add = (r) => setPicked((p) => (p.some((x) => x.id === r.id) ? p : [...p, { id: r.id, chapter: r.chapter, rubric: r.rubric, weight: 1, eliminate: false }]));
  const change = (id, patch) => setPicked((p) => p.map((x) => (x.id === id ? { ...x, ...patch } : x)));
  const save = async () => {
    setBusy(true);
    try {
      await cj(`/homeopathy/patients/${patientId}/repertorisations`, { method: 'POST', body: { rubrics: picked.map(({ id, weight, eliminate }) => ({ id, weight, eliminate })), method, notes } });
      setNotes(''); await loadSaved(); addNotification?.('success', 'Repertorisation saved to the chart.');
    } catch (e) { addNotification?.('alert', e.message); } finally { setBusy(false); }
  };
  const remove = async (id) => {
    if (!window.confirm('Remove this repertorisation from the chart?')) return;
    try { await cj(`/homeopathy/repertorisations/${id}`, { method: 'DELETE' }); await loadSaved(); } catch (e) { addNotification?.('alert', e.message); }
  };

  return (
    <div className={`space-y-4 ${dark ? 'text-white' : 'text-gray-900'}`} data-testid="repertoriser">
      <div className={card}>
        <h3 className="font-semibold flex items-center gap-2 mb-2"><BookOpen className="w-4 h-4" /> Find rubrics</h3>
        <div className="flex flex-wrap gap-2">
          <input className={`${input} flex-1 min-w-[200px]`} placeholder="Search rubrics, e.g. fear alone, thirstless, worse motion" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search rubrics" />
          {meta?.repertories && (
            <select className={input} value={repertory} onChange={(e) => { setRepertory(e.target.value); setChapter(''); }} aria-label="Repertory">
              {meta.repertories.map((r) => <option key={r.key} value={r.key}>{r.name} ({r.size.toLocaleString()} rubrics)</option>)}
            </select>
          )}
          <select className={input} value={chapter} onChange={(e) => setChapter(e.target.value)} aria-label="Chapter">
            <option value="">All chapters</option>
            {chapters.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </div>
        {current && <p className={`text-xs mt-1 ${muted}`}>{current.description} Licence: {current.licence}</p>}
        {hits && hits.total > hits.rubrics.length && <p className={`text-xs mt-1 ${muted}`}>Showing {hits.rubrics.length} of {hits.total.toLocaleString()} matches. Add words to narrow the search.</p>}
        {hits && (
          <ul className="mt-2 max-h-72 overflow-auto text-sm divide-y divide-gray-200 dark:divide-slate-700">
            {hits.rubrics.length === 0 && <li className={`py-2 ${muted}`}>No rubrics match.</li>}
            {hits.rubrics.map((r) => (
              <li key={r.id} className="py-1.5 flex items-start justify-between gap-2">
                <div>
                  <span className={muted}>{r.chapter} — </span>{r.rubric}
                  {r.source === 'practice' && <span className="ml-1 text-xs px-1.5 rounded bg-cyan-700 text-white">Practice</span>}
                  {r.source === 'kent-de' && <span className="ml-1 text-xs px-1.5 rounded bg-slate-600 text-white">Kent DE</span>}
                  <div className={`text-xs ${muted}`}>
                    {r.remedies.slice(0, 40).map((x) => <span key={x.abbr} className={`mr-1 ${GRADE_STYLE[x.grade]}`}>{x.abbr}</span>)}
                    {r.remedies.length > 40 && <span>+{r.remedies.length - 40} more</span>}
                  </div>
                </div>
                <button type="button" onClick={() => add(r)} disabled={picked.some((x) => x.id === r.id)} className="shrink-0 px-2 py-1 rounded bg-cyan-700 text-white text-xs flex items-center gap-1 disabled:opacity-50" aria-label={`Add rubric ${r.rubric}`}><Plus className="w-3 h-3" /> Add</button>
              </li>
            ))}
          </ul>
        )}
      </div>

      {picked.length > 0 && (
        <div className={card}>
          <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
            <h3 className="font-semibold">Chosen rubrics ({picked.length})</h3>
            <label className="text-sm flex items-center gap-2">Rank by
              <select className={input} value={method} onChange={(e) => setMethod(e.target.value)} aria-label="Ranking method">
                <option value="totality">Total score</option>
                <option value="coverage">Rubrics covered</option>
              </select>
            </label>
          </div>
          <ul className="text-sm space-y-1">
            {picked.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-2">
                <span className="flex-1 min-w-[200px]"><span className={muted}>{r.chapter} — </span>{r.rubric}</span>
                <select className={input} value={r.weight} onChange={(e) => change(r.id, { weight: Number(e.target.value) })} aria-label={`Weight for ${r.rubric}`}>
                  <option value={1}>× 1</option><option value={2}>× 2</option><option value={3}>× 3</option>
                </select>
                <label className="flex items-center gap-1 text-xs"><input type="checkbox" checked={r.eliminate} onChange={(e) => change(r.id, { eliminate: e.target.checked })} /> Eliminating</label>
                <button type="button" onClick={() => setPicked((p) => p.filter((x) => x.id !== r.id))} className={`p-1 rounded ${dark ? 'hover:bg-slate-700' : 'hover:bg-gray-100'}`} aria-label={`Remove rubric ${r.rubric}`}><X className="w-4 h-4" /></button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {result && (
        <div className={card}>
          <h3 className="font-semibold mb-2">Remedies</h3>
          {result.results.length === 0 ? <p className={`text-sm ${muted}`}>No remedy covers these rubrics.</p> : (
            <div className="overflow-x-auto">
              <table className="text-sm w-full">
                <thead><tr className={muted}><th className="text-left py-1 pr-2">Remedy</th><th className="text-right px-2">Score</th><th className="text-right px-2">Rubrics</th>
                  {result.rubrics.map((r, i) => <th key={r.id} className="px-1 text-center" title={`${r.chapter} — ${r.rubric}`}>{i + 1}</th>)}{onUseRemedy && <th />}</tr></thead>
                <tbody>
                  {result.results.slice(0, 20).map((x) => (
                    <tr key={x.abbr} className={`border-t ${dark ? 'border-slate-700' : 'border-gray-200'}`}>
                      <td className="py-1 pr-2"><span className="font-semibold">{x.abbr}</span> <span className={muted}>{x.name}</span></td>
                      <td className="text-right px-2">{x.score}</td>
                      <td className="text-right px-2">{x.covered}/{result.rubrics.length}</td>
                      {result.rubrics.map((r) => <td key={r.id} className={`px-1 text-center ${GRADE_STYLE[x.grades[r.id]] || ''}`}>{x.grades[r.id] || '·'}</td>)}
                      {onUseRemedy && <td className="pl-2"><button type="button" className="text-xs underline" onClick={() => onUseRemedy(x)}>Give</button></td>}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {patientId && (
            <div className="mt-3 flex flex-wrap gap-2">
              <input className={`${input} flex-1 min-w-[200px]`} placeholder="Notes (optional)" value={notes} onChange={(e) => setNotes(e.target.value)} aria-label="Repertorisation notes" />
              <button type="button" onClick={save} disabled={busy} className="px-3 py-2 rounded-lg bg-cyan-700 text-white text-sm flex items-center gap-1 disabled:opacity-60">
                {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />} Save to chart
              </button>
            </div>
          )}
        </div>
      )}

      {patientId && saved.length > 0 && (
        <div className={card}>
          <h3 className="font-semibold mb-2">Saved repertorisations</h3>
          <ul className="space-y-2 text-sm">
            {saved.map((s) => (
              <li key={s.id} className={`border-b pb-2 last:border-0 ${dark ? 'border-slate-700' : 'border-gray-200'}`}>
                <div className="flex justify-between gap-2">
                  <span className={muted}>{String(s.created_at).slice(0, 10)}{s.created_by_name ? ` · ${s.created_by_name}` : ''} · {s.rubrics.length} rubrics</span>
                  <button type="button" onClick={() => remove(s.id)} className={`p-1 rounded ${dark ? 'hover:bg-slate-700' : 'hover:bg-gray-100'}`} aria-label="Remove repertorisation"><Trash2 className="w-4 h-4" /></button>
                </div>
                <div>{s.results.slice(0, 5).map((x) => `${x.abbr} ${x.score}/${x.covered}`).join(' · ')}</div>
                {s.notes && <div className={`text-xs ${muted}`}>{s.notes}</div>}
                <button type="button" className="text-xs underline" onClick={() => setPicked(s.rubrics.map((r) => ({ id: r.id, chapter: r.chapter, rubric: r.rubric, weight: r.weight, eliminate: r.eliminate })))}>Open again</button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {meta?.note && <p className={`text-xs ${muted}`}>{meta.note}</p>}
    </div>
  );
}
