import React, { useCallback, useEffect, useState } from 'react';
import { Loader2, Lock, Pencil, Trash2 } from 'lucide-react';
import { cj } from './clinicalApi';

/**
 * The therapist's own psychotherapy (process) notes — separate from the chart. Only the author
 * sees them; they never appear in the record, the patient portal, exports or the AI summary.
 */
const PsychotherapyNotesPanel = ({ patientId, theme, addNotification }) => {
  const dark = theme === 'dark';
  const muted = dark ? 'text-slate-400' : 'text-gray-600';
  const card = `rounded-xl border p-4 ${dark ? 'bg-slate-800/60 border-slate-700' : 'bg-white border-gray-200'}`;
  const input = `w-full px-3 py-2 rounded-lg border text-sm ${dark ? 'bg-slate-900 border-slate-600 text-white' : 'bg-white border-gray-300 text-gray-900'}`;
  const [notes, setNotes] = useState(null);
  const [text, setText] = useState('');
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [editing, setEditing] = useState(null);
  const [error, setError] = useState('');
  const load = useCallback(() => cj(`/psychotherapy-notes/patients/${patientId}`).then(setNotes).catch((e) => setError(e.message)), [patientId]);
  useEffect(() => { load(); }, [load]);

  const save = async () => {
    try {
      if (editing) await cj(`/psychotherapy-notes/${editing}`, { method: 'PUT', body: { body: text, session_date: date } });
      else await cj(`/psychotherapy-notes/patients/${patientId}`, { method: 'POST', body: { body: text, session_date: date } });
      setText(''); setEditing(null); load();
    } catch (e) { addNotification?.('alert', e.message); }
  };
  const remove = async (id) => { if (!window.confirm('Delete this note?')) return; try { await cj(`/psychotherapy-notes/${id}`, { method: 'DELETE' }); load(); } catch (e) { addNotification?.('alert', e.message); } };

  if (error) return <p className="text-sm text-red-600">{error}</p>;
  if (!notes) return <div className={muted}><Loader2 className="w-4 h-4 inline animate-spin" /> Loading…</div>;
  return (
    <div className="space-y-4" data-testid="psychotherapy-notes">
      <div className={`flex items-start gap-2 rounded-lg border p-3 text-sm ${dark ? 'border-slate-700 text-slate-300' : 'border-gray-200 text-gray-700'}`}>
        <Lock className="w-4 h-4 mt-0.5 shrink-0" />
        <span>Psychotherapy notes are yours alone: kept apart from the medical record, encrypted, and never shown to colleagues, the patient portal, exports or the AI summary. Put anything others need for care in the progress notes instead.</span>
      </div>
      <div className={card}>
        <div className="flex gap-2 items-center mb-2">
          <label className="text-sm">Session date <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className={`${input} w-auto inline-block ml-1`} /></label>
        </div>
        <textarea rows={6} value={text} onChange={(e) => setText(e.target.value)} className={input} placeholder="Process notes…" aria-label="Psychotherapy note" />
        <div className="mt-2 flex gap-2">
          <button type="button" disabled={!text.trim()} onClick={save} className="px-4 py-2 rounded-lg bg-cyan-600 text-white text-sm disabled:opacity-50">{editing ? 'Save changes' : 'Add note'}</button>
          {editing && <button type="button" onClick={() => { setEditing(null); setText(''); }} className={`px-4 py-2 rounded-lg border text-sm ${dark ? 'border-slate-600' : 'border-gray-300'}`}>Cancel</button>}
        </div>
      </div>
      {notes.length ? notes.map((n) => (
        <div key={n.id} className={card}>
          <div className="flex justify-between items-center mb-1">
            <span className={`text-sm ${muted}`}>{String(n.sessionDate).slice(0, 10)}</span>
            <span className="flex gap-1">
              <button type="button" title="Edit" onClick={() => { setEditing(n.id); setText(n.body || ''); setDate(String(n.sessionDate).slice(0, 10)); }} className="p-1.5 rounded hover:bg-cyan-500/10"><Pencil className="w-4 h-4" /></button>
              <button type="button" title="Delete" onClick={() => remove(n.id)} className="p-1.5 rounded hover:bg-red-500/10"><Trash2 className="w-4 h-4 text-red-500" /></button>
            </span>
          </div>
          <p className="text-sm whitespace-pre-wrap">{n.body == null ? '(this note could not be decrypted)' : n.body}</p>
        </div>
      )) : <p className={`text-sm ${muted}`}>No psychotherapy notes yet.</p>}
    </div>
  );
};

export default PsychotherapyNotesPanel;
