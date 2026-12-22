import React, { useCallback, useEffect, useState } from 'react';
import { Users, Plus, Loader2, X, Check, UserMinus, ClipboardEdit } from 'lucide-react';
import { cj, useClinicalFeatures } from '../components/clinical/clinicalApi';
import GroupNoteEditor from '../components/clinical/GroupNoteEditor';

const fmt = (v) => new Date(String(v).replace(' ', 'T')).toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

/** Group sessions: classes and group therapy with a capacity, a roster and a waitlist. */
const GroupSessionsView = ({ theme, api, addNotification }) => {
  const dark = theme === 'dark';
  const muted = dark ? 'text-slate-400' : 'text-gray-600';
  const card = `rounded-xl border p-4 ${dark ? 'bg-slate-800/60 border-slate-700' : 'bg-white border-gray-200'}`;
  const input = `px-3 py-2 rounded-lg border text-sm w-full mt-1 ${dark ? 'bg-slate-900 border-slate-600 text-white' : 'bg-white border-gray-300 text-gray-900'}`;
  const [sessions, setSessions] = useState(null);
  const [providers, setProviders] = useState([]);
  const [patients, setPatients] = useState([]);
  const [open, setOpen] = useState(null);
  const [form, setForm] = useState(null);
  const [addPatient, setAddPatient] = useState('');
  const [range, setRange] = useState('upcoming'); // 'upcoming' | 'past'
  const [noteOpen, setNoteOpen] = useState(false);
  const clinical = useClinicalFeatures();

  const load = useCallback(() => {
    const now = new Date();
    const q = range === 'past'
      ? `?from=${new Date(now.getTime() - 60 * 864e5).toISOString().slice(0, 10)}&to=${now.toISOString().slice(0, 19).replace('T', ' ')}`
      : '';
    return cj(`/group-sessions${q}`).then((list) => setSessions(range === 'past' ? [...list].reverse() : list)).catch((e) => addNotification?.('alert', e.message));
  }, [addNotification, range]);
  useEffect(() => {
    load();
    cj('/providers/bookable').then((p) => setProviders(Array.isArray(p) ? p : p.providers || [])).catch(() => {});
    (api?.getPatients ? api.getPatients() : Promise.resolve([])).then((p) => setPatients(Array.isArray(p) ? p : [])).catch(() => {});
  }, [load, api]);
  const openSession = async (id) => { try { const o = await cj(`/group-sessions/${id}`); setOpen(o); setNoteOpen((v) => (open && open.session.id === id ? v : false)); } catch (e) { addNotification?.('alert', e.message); } };

  const create = async () => {
    try {
      const body = { ...form, start_time: `${form.date} ${form.time}`, duration_minutes: Number(form.duration), capacity: Number(form.capacity),
        rule: form.repeat ? { frequency: 'weekly', occurrences: Number(form.occurrences) } : undefined };
      const out = await cj('/group-sessions', { method: 'POST', body });
      addNotification?.('success', `${out.sessions.length} session(s) created${out.skipped.length ? ` — ${out.skipped.length} skipped (the provider is busy)` : ''}.`);
      setForm(null); load();
    } catch (e) { addNotification?.('alert', e.message); }
  };
  const act = async (fn, okMsg) => { try { const r = await fn(); if (okMsg) addNotification?.('success', typeof okMsg === 'function' ? okMsg(r) : okMsg); await openSession(open.session.id); load(); } catch (e) { addNotification?.('alert', e.message); } };

  if (!sessions) return <div className={muted}><Loader2 className="w-4 h-4 inline animate-spin" /> Loading…</div>;
  const S = open && open.session;
  return (
    <div className="space-y-4 max-w-6xl" data-testid="group-sessions">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold flex items-center gap-2"><Users className="w-6 h-6" /> Group sessions</h1>
        <button type="button" onClick={() => setForm({ title: '', provider_id: '', date: '', time: '18:00', duration: 60, capacity: 8, allow_waitlist: true, bookable_online: false, repeat: false, occurrences: 6 })}
          className="inline-flex items-center gap-1 px-3 py-2 rounded-lg bg-cyan-700 text-white text-sm"><Plus className="w-4 h-4" /> New session</button>
      </div>

      {form && (
        <div className={card}>
          <div className="grid gap-3 md:grid-cols-3">
            <label className="text-sm md:col-span-2">Title<input className={input} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="e.g. Healthy eating workshop" /></label>
            <label className="text-sm">Provider
              <select className={input} value={form.provider_id} onChange={(e) => setForm({ ...form, provider_id: e.target.value })}>
                <option value="">—</option>{providers.map((p) => <option key={p.id} value={p.id}>{[p.firstName || p.first_name, p.lastName || p.last_name].filter(Boolean).join(' ') || p.name}</option>)}
              </select>
            </label>
            <label className="text-sm">Date<input type="date" className={input} value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} /></label>
            <label className="text-sm">Time<input type="time" className={input} value={form.time} onChange={(e) => setForm({ ...form, time: e.target.value })} /></label>
            <label className="text-sm">Minutes<input type="number" min="5" className={input} value={form.duration} onChange={(e) => setForm({ ...form, duration: e.target.value })} /></label>
            <label className="text-sm">Places<input type="number" min="1" max="500" className={input} value={form.capacity} onChange={(e) => setForm({ ...form, capacity: e.target.value })} /></label>
            <label className="text-sm flex items-center gap-2 mt-6"><input type="checkbox" checked={form.allow_waitlist} onChange={(e) => setForm({ ...form, allow_waitlist: e.target.checked })} /> Waitlist when full</label>
            <label className="text-sm flex items-center gap-2 mt-6"><input type="checkbox" checked={form.bookable_online} onChange={(e) => setForm({ ...form, bookable_online: e.target.checked })} /> Patients can book in the portal</label>
            <label className="text-sm flex items-center gap-2"><input type="checkbox" checked={form.repeat} onChange={(e) => setForm({ ...form, repeat: e.target.checked })} /> Repeat weekly</label>
            {form.repeat && <label className="text-sm">Sessions<input type="number" min="2" max="104" className={input} value={form.occurrences} onChange={(e) => setForm({ ...form, occurrences: e.target.value })} /></label>}
          </div>
          <div className="mt-3 flex gap-2">
            <button type="button" disabled={!form.title || !form.date} onClick={create} className="px-4 py-2 rounded-lg bg-cyan-700 text-white text-sm disabled:opacity-50">Create</button>
            <button type="button" onClick={() => setForm(null)} className={`px-4 py-2 rounded-lg border text-sm ${dark ? 'border-slate-600' : 'border-gray-300'}`}>Cancel</button>
          </div>
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        <div className={card}>
          <div className="flex items-center justify-between gap-2 mb-2">
            <h2 className="font-semibold">{range === 'past' ? 'Past 60 days' : 'Upcoming'}</h2>
            <div className={`inline-flex rounded-lg border p-0.5 text-xs ${dark ? 'border-slate-600' : 'border-gray-300'}`} role="tablist" aria-label="Which sessions">
              {[['upcoming', 'Upcoming'], ['past', 'Past']].map(([k, label]) => (
                <button key={k} type="button" role="tab" aria-selected={range === k} onClick={() => { setRange(k); setOpen(null); }}
                  className={`px-2.5 py-1 rounded-md ${range === k ? 'bg-cyan-700 text-white' : (dark ? 'text-slate-300 hover:bg-slate-700' : 'text-gray-700 hover:bg-gray-100')}`}>{label}</button>
              ))}
            </div>
          </div>
          {sessions.length ? (
            <ul className="divide-y divide-gray-200/30">
              {sessions.map((s) => (
                <li key={s.id}>
                  <button type="button" onClick={() => openSession(s.id)} className={`w-full text-left py-2 px-1 rounded ${S && S.id === s.id ? (dark ? 'bg-slate-700/50' : 'bg-cyan-50') : ''}`}>
                    <div className="flex justify-between gap-2 text-sm">
                      <span className="font-medium">{s.title}{s.status !== 'scheduled' ? ` (${s.status})` : ''}</span>
                      <span className={s.spots_left ? 'text-emerald-600' : 'text-amber-600'}>{s.booked}/{s.capacity}{s.waitlisted ? ` · ${s.waitlisted} waiting` : ''}</span>
                    </div>
                    <div className={`text-xs ${muted}`}>{fmt(s.start_time)}{s.provider_name && s.provider_name.trim() ? ` · ${s.provider_name}` : ''}{s.bookable_online ? ' · online booking' : ''}
                      {clinical.groupNotes && s.note_status ? <span className={s.note_status === 'signed' ? (dark ? ' text-emerald-300' : ' text-emerald-700') : (dark ? ' text-amber-300' : ' text-amber-700')}> · note {s.note_status === 'signed' ? 'signed' : 'draft'}</span> : null}
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          ) : <p className={`text-sm ${muted}`}>{range === 'past' ? 'No sessions in the past 60 days.' : 'No upcoming sessions.'}</p>}
        </div>

        {S && (
          <div className={card}>
            <div className="flex justify-between items-start gap-2">
              <div>
                <h2 className="font-semibold">{S.title}</h2>
                <p className={`text-sm ${muted}`}>{fmt(S.start_time)} · {S.booked}/{S.capacity} booked · {S.waitlisted} waiting</p>
              </div>
              <div className="flex items-center gap-1">
                {clinical.groupNotes && S.status !== 'cancelled' && (
                  <button type="button" onClick={() => setNoteOpen((v) => !v)} aria-expanded={noteOpen}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-sm border ${noteOpen ? 'bg-cyan-700 border-cyan-700 text-white' : (dark ? 'border-slate-600 hover:bg-slate-700' : 'border-gray-300 hover:bg-gray-50')}`}>
                    <ClipboardEdit className="w-4 h-4" /> Group note
                  </button>
                )}
                <button type="button" aria-label="Close" onClick={() => setOpen(null)} className="p-1"><X className="w-4 h-4" /></button>
              </div>
            </div>
            {clinical.groupNotes && noteOpen && (
              <div className={`mt-3 pt-3 border-t ${dark ? 'border-slate-700' : 'border-gray-200'}`}>
                <GroupNoteEditor theme={theme} sessionId={S.id} part2Enabled={!!(clinical.options && clinical.options.part2)} addNotification={addNotification}
                  onSigned={() => { openSession(S.id); load(); }} />
              </div>
            )}
            {S.status === 'scheduled' && (
              <div className="mt-3 flex flex-wrap gap-2 items-end">
                <label className="text-sm flex-1 min-w-[200px]">Add a patient
                  <select className={input} value={addPatient} onChange={(e) => setAddPatient(e.target.value)}>
                    <option value="">Choose…</option>{patients.map((p) => <option key={p.id} value={p.id}>{p.first_name} {p.last_name}{p.mrn ? ` (${p.mrn})` : ''}</option>)}
                  </select>
                </label>
                <button type="button" disabled={!addPatient} onClick={() => act(() => cj(`/group-sessions/${S.id}/attendees`, { method: 'POST', body: { patient_id: addPatient } }), (r) => (r.attendee.status === 'waitlisted' ? `Full — added to the waitlist (#${r.attendee.waitlist_position}).` : 'Booked.'))}
                  className="px-3 py-2 rounded-lg bg-cyan-700 text-white text-sm disabled:opacity-50">Add</button>
                <label className="text-sm w-24">Places
                  <input type="number" min="1" className={input} defaultValue={S.capacity} onBlur={(e) => Number(e.target.value) !== S.capacity && act(() => cj(`/group-sessions/${S.id}`, { method: 'PUT', body: { capacity: Number(e.target.value) } }), (r) => `Capacity ${r.session.capacity}${r.promoted.length ? ` — ${r.promoted.length} booked from the waitlist` : ''}.`)} />
                </label>
                <button type="button" onClick={() => window.confirm('Cancel this session for everyone?') && act(() => cj(`/group-sessions/${S.id}/cancel`, { method: 'POST', body: {} }), 'Session cancelled.')}
                  className="px-3 py-2 rounded-lg text-sm text-red-600 hover:underline">Cancel session</button>
              </div>
            )}
            <ul className="mt-3 divide-y divide-gray-200/30 text-sm">
              {open.roster.map((r) => (
                <li key={r.id} className="py-2 flex items-center justify-between gap-2">
                  <span>{r.first_name} {r.last_name} <span className={`text-xs ${muted}`}>{r.status === 'waitlisted' ? `waitlist #${r.waitlist_position}` : r.status.replace('_', ' ')}{r.booked_via === 'portal' ? ' · booked online' : ''}</span></span>
                  {['booked', 'attended', 'no_show', 'waitlisted'].includes(r.status) && S.status !== 'cancelled' && (
                    <span className="flex gap-1">
                      {r.status !== 'waitlisted' && <>
                        <button type="button" title="Attended" onClick={() => act(() => cj(`/group-sessions/attendees/${r.id}`, { method: 'PUT', body: { status: 'attended' } }))} className={`p-1.5 rounded ${r.status === 'attended' ? 'bg-emerald-700 text-white' : 'hover:bg-emerald-500/10'}`}><Check className="w-4 h-4" /></button>
                        <button type="button" title="No-show" onClick={() => act(() => cj(`/group-sessions/attendees/${r.id}`, { method: 'PUT', body: { status: 'no_show' } }))} className={`px-1.5 rounded text-xs ${r.status === 'no_show' ? 'bg-amber-700 text-white' : 'hover:bg-amber-500/10'}`}>DNA</button>
                      </>}
                      <button type="button" title="Remove" onClick={() => act(() => cj(`/group-sessions/${S.id}/attendees/${r.patient_id}/cancel`, { method: 'POST', body: {} }), (o) => (o.promoted.length ? 'Removed — the next on the waitlist is booked.' : 'Removed.'))} className="p-1.5 rounded hover:bg-red-500/10"><UserMinus className="w-4 h-4 text-red-500" /></button>
                    </span>
                  )}
                </li>
              ))}
              {!open.roster.length && <li className={`py-2 ${muted}`}>Nobody booked yet.</li>}
            </ul>
          </div>
        )}
      </div>
    </div>
  );
};

export default GroupSessionsView;
