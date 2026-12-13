import React, { useState } from 'react';
import { BookOpen, Plus } from 'lucide-react';
import Repertoriser from '../components/clinical/Repertoriser';
import { cj } from '../components/clinical/clinicalApi';

/** Clinical → Repertory: repertorise without a patient, and add the practice's own rubrics. */
const RepertoryView = ({ theme, addNotification }) => {
  const dark = theme === 'dark';
  const input = `px-3 py-2 rounded-lg border text-sm ${dark ? 'bg-slate-900 border-slate-600 text-white' : 'bg-white border-gray-300 text-gray-900'}`;
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState({ chapter: 'Mind', rubric: '', remedies: '' });
  const [key, setKey] = useState(0);
  const save = async () => {
    // "Bell. 2, Stram. 3, Puls." → [{ abbr, grade }]
    const remedies = form.remedies.split(',').map((t) => t.trim()).filter(Boolean).map((t) => {
      const m = t.match(/^(.+?)\s+([123])$/); return m ? { abbr: m[1], grade: Number(m[2]) } : { abbr: t, grade: 1 };
    });
    try {
      await cj('/homeopathy/repertory/rubrics', { method: 'POST', body: { chapter: form.chapter, rubric: form.rubric, remedies } });
      setForm({ chapter: form.chapter, rubric: '', remedies: '' }); setAdding(false); setKey((k) => k + 1);
      addNotification?.('success', 'Rubric added to your practice repertory.');
    } catch (e) { addNotification?.('alert', e.message); }
  };
  return (
    <div className={`p-6 ${dark ? 'text-white' : 'text-gray-900'}`} data-testid="repertory-view">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
        <h1 className="text-2xl font-bold flex items-center gap-2"><BookOpen className="w-6 h-6" /> Repertory</h1>
        <button type="button" onClick={() => setAdding((a) => !a)} className="px-3 py-2 rounded-lg bg-cyan-700 text-white text-sm flex items-center gap-1"><Plus className="w-4 h-4" /> Add a rubric</button>
      </div>
      {adding && (
        <div className={`mb-4 p-4 rounded-xl border grid gap-2 md:grid-cols-3 ${dark ? 'bg-slate-800/50 border-slate-700' : 'bg-white border-gray-200'}`}>
          <input className={input} placeholder="Chapter (e.g. Mind)" value={form.chapter} onChange={(e) => setForm({ ...form, chapter: e.target.value })} aria-label="Chapter" />
          <input className={`${input} md:col-span-2`} placeholder="Rubric (e.g. Fear, of dogs)" value={form.rubric} onChange={(e) => setForm({ ...form, rubric: e.target.value })} aria-label="Rubric" />
          <input className={`${input} md:col-span-3`} placeholder="Remedies with grades 1–3, e.g. Bell. 2, Stram. 3, Puls." value={form.remedies} onChange={(e) => setForm({ ...form, remedies: e.target.value })} aria-label="Remedies" />
          <div className="md:col-span-3 flex justify-end"><button type="button" onClick={save} className="px-3 py-1.5 rounded-lg bg-cyan-700 text-white text-sm">Save</button></div>
        </div>
      )}
      <Repertoriser key={key} theme={theme} addNotification={addNotification} />
    </div>
  );
};

export default RepertoryView;
