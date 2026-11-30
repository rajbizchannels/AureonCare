import React, { useCallback, useEffect, useState } from 'react';
import { Users, Loader2 } from 'lucide-react';
import { pj } from './portalApi';

const fmt = (v) => new Date(String(v).replace(' ', 'T')).toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

/** Portal → Classes: group sessions the practice offers online; book a place or join the waitlist. */
const PortalClassesPanel = ({ theme, api, patientId, addNotification }) => {
  const dark = theme === 'dark';
  const muted = dark ? 'text-slate-400' : 'text-gray-600';
  const [list, setList] = useState(null);
  const [busy, setBusy] = useState(null);
  const load = useCallback(() => pj(api, `/${patientId}/group-sessions`).then(setList).catch(() => setList([])), [api, patientId]);
  useEffect(() => { load(); }, [load]);
  const act = async (s, verb) => {
    setBusy(s.id);
    try {
      const out = await pj(api, `/${patientId}/group-sessions/${s.id}/${verb}`, { method: 'POST', body: {} });
      addNotification?.('success', verb === 'leave' ? 'Your place is cancelled.' : out.status === 'waitlisted' ? `The class is full — you are number ${out.waitlistPosition} on the waitlist. We book you in automatically if a place frees up.` : 'You are booked in.');
      load();
    } catch (e) { addNotification?.('alert', e.message); } finally { setBusy(null); }
  };
  if (!list) return <div className={muted}><Loader2 className="w-4 h-4 inline animate-spin" /> Loading…</div>;
  return (
    <div className="space-y-3" data-testid="portal-classes">
      <h2 className="text-xl font-semibold flex items-center gap-2"><Users className="w-5 h-5" /> Classes and group sessions</h2>
      {!list.length && <p className={`text-sm ${muted}`}>Nothing to book online at the moment.</p>}
      {list.map((s) => {
        const mine = s.myStatus === 'booked' || s.myStatus === 'waitlisted';
        return (
          <div key={s.id} className={`rounded-xl border p-4 flex flex-wrap justify-between gap-3 ${dark ? 'border-slate-700 bg-slate-800/60' : 'border-gray-200 bg-white'}`}>
            <div>
              <p className="font-medium">{s.title}</p>
              <p className={`text-sm ${muted}`}>{fmt(s.startTime)}{s.providerName && s.providerName.trim() ? ` · ${s.providerName}` : ''}</p>
              <p className="text-sm">{s.myStatus === 'booked' ? 'You are booked in' : s.myStatus === 'waitlisted' ? `On the waitlist (#${s.myWaitlistPosition})` : s.spotsLeft ? `${s.spotsLeft} place(s) left` : s.allowWaitlist ? 'Full — waitlist open' : 'Full'}</p>
            </div>
            {mine
              ? <button type="button" disabled={busy === s.id} onClick={() => act(s, 'leave')} className={`self-center px-3 py-1.5 rounded-lg border text-sm ${dark ? 'border-slate-600' : 'border-gray-300'}`}>Cancel my place</button>
              : (s.spotsLeft || s.allowWaitlist) && <button type="button" disabled={busy === s.id} onClick={() => act(s, 'join')} className="self-center px-3 py-1.5 rounded-lg bg-blue-600 text-white text-sm">{s.spotsLeft ? 'Book a place' : 'Join the waitlist'}</button>}
          </div>
        );
      })}
    </div>
  );
};

export default PortalClassesPanel;
