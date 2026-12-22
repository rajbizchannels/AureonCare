import React, { useEffect, useState } from 'react';
import { Loader2, Lock, Save, FileSignature, ToggleLeft, ToggleRight, AlertTriangle, CheckCircle2 } from 'lucide-react';
import { cj } from './clinicalApi';

const ATTENDANCE = [['attended', 'Attended'], ['left_early', 'Left early'], ['no_show', 'Did not attend']];

/**
 * Shared group note for one group session: the group part is written once, each member gets a short
 * part of their own. Signing locks it and files the group part plus the member's own part in each
 * attending member's chart (Records). Other members are never named in a chart entry.
 */
export default function GroupNoteEditor({ theme, sessionId, part2Enabled, addNotification, onSigned }) {
  const dark = theme === 'dark';
  const muted = dark ? 'text-slate-400' : 'text-gray-600';
  const input = `px-3 py-2 rounded-lg border text-sm w-full mt-1 ${dark ? 'bg-slate-900 border-slate-600 text-white placeholder-slate-500' : 'bg-white border-gray-300 text-gray-900 placeholder-gray-400'}`;
  const sub = `rounded-lg border p-3 ${dark ? 'border-slate-700 bg-slate-900/40' : 'border-gray-200 bg-gray-50'}`;
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [format, setFormat] = useState('dap');
  const [shared, setShared] = useState({});
  const [clients, setClients] = useState([]);
  const [busy, setBusy] = useState('');
  const [confirming, setConfirming] = useState(false);

  const take = (d) => { setData(d); setFormat(d.note.format); setShared(d.note.shared || {}); setClients(d.clients.map((c) => ({ ...c, individual: c.individual || {} }))); };
  useEffect(() => {
    let live = true;
    setData(null); setError('');
    cj(`/group-sessions/${sessionId}/note`).then((d) => live && take(d)).catch((e) => live && setError(e.message));
    return () => { live = false; };
  }, [sessionId]);

  if (error) return <p className={`text-sm ${muted}`} role="alert">{error}</p>;
  if (!data) return <p className={`text-sm ${muted}`}><Loader2 className="w-4 h-4 inline animate-spin" /> Loading the group note…</p>;

  const signed = data.note.status === 'signed';
  const fields = (data.formats[format] || data.formats.dap).individual;
  const setClient = (i, patch) => setClients((cs) => cs.map((c, j) => (j === i ? { ...c, ...patch } : c)));
  const payload = () => ({ format, shared, clients: clients.filter((c) => !c.removed).map((c) => ({ patient_id: c.patient_id, attendance: c.attendance, individual: c.individual, part2_protected: !!c.part2_protected })) });
  const present = clients.filter((c) => c.attendance !== 'no_show' && !c.removed);

  const save = async (quiet) => {
    setBusy('save');
    try { const d = await cj(`/group-sessions/${sessionId}/note`, { method: 'PUT', body: payload() }); take(d); if (!quiet) addNotification?.('success', 'Group note saved as a draft.'); return true; }
    catch (e) { addNotification?.('alert', e.message); return false; }
    finally { setBusy(''); }
  };
  const sign = async () => {
    setConfirming(false);
    if (!(await save(true))) return;
    setBusy('sign');
    try {
      const d = await cj(`/group-sessions/${sessionId}/note/sign`, { method: 'POST' });
      take(d);
      addNotification?.('success', `Group note signed and filed in ${d.filed.length} chart${d.filed.length === 1 ? '' : 's'}.`);
      onSigned?.();
    } catch (e) { addNotification?.('alert', e.message); }
    finally { setBusy(''); }
  };

  return (
    <div className="space-y-3" data-testid="group-note">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">Group note</h3>
        {signed ? (
          <span className={`inline-flex items-center gap-1 text-xs px-2 py-0.5 rounded-full ${dark ? 'bg-emerald-900/40 text-emerald-300' : 'bg-emerald-100 text-emerald-800'}`}>
            <Lock className="w-3 h-3" /> Signed {data.note.signed_at ? new Date(data.note.signed_at).toLocaleString() : ''}
          </span>
        ) : (
          <span className={`text-xs px-2 py-0.5 rounded-full ${dark ? 'bg-amber-900/40 text-amber-300' : 'bg-amber-100 text-amber-800'}`}>Draft</span>
        )}
      </div>

      <label className="text-sm block">Format
        <select className={input} value={format} disabled={signed} onChange={(e) => setFormat(e.target.value)}>
          {Object.entries(data.formats).map(([k, f]) => <option key={k} value={k}>{f.label}</option>)}
        </select>
      </label>

      <div className={sub}>
        <p className="text-sm font-medium">The group (shared)</p>
        <p className={`text-xs mt-0.5 flex items-start gap-1 ${dark ? 'text-amber-300' : 'text-amber-800'}`}>
          <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" /> This part is copied into every member's chart. Don't name or describe other members here.
        </p>
        {data.shared_fields.map(([k, label]) => (
          <label key={k} className="text-sm block mt-2">{label}
            <textarea rows={2} className={input} value={shared[k] || ''} readOnly={signed} aria-label={`Shared: ${label}`}
              onChange={(e) => setShared({ ...shared, [k]: e.target.value })} />
          </label>
        ))}
      </div>

      {clients.map((c, i) => (
        <div key={c.patient_id} className={sub} data-testid="group-note-member">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm font-medium">{c.name}{c.mrn ? <span className={`text-xs font-normal ${muted}`}> · {c.mrn}</span> : null}{c.removed ? <span className={`text-xs font-normal ${muted}`}> · no longer in the group</span> : null}</p>
            {signed && c.record_id ? <span className={`inline-flex items-center gap-1 text-xs ${dark ? 'text-emerald-300' : 'text-emerald-700'}`}><CheckCircle2 className="w-3.5 h-3.5" /> Filed in chart</span> : null}
          </div>
          <div className="flex flex-wrap gap-1 mt-2" role="radiogroup" aria-label={`Attendance for ${c.name}`}>
            {ATTENDANCE.map(([v, label]) => (
              <button key={v} type="button" role="radio" aria-checked={c.attendance === v} disabled={signed || c.removed} onClick={() => setClient(i, { attendance: v })}
                className={`px-2.5 py-1 rounded-md text-xs border transition-colors disabled:cursor-not-allowed ${c.attendance === v
                  ? 'bg-cyan-700 border-cyan-700 text-white'
                  : (dark ? 'border-slate-600 text-slate-300 hover:bg-slate-700' : 'border-gray-300 text-gray-700 hover:bg-white')}`}>
                {label}
              </button>
            ))}
          </div>
          {c.attendance !== 'no_show' && (
            <>
              {fields.map(([k, label]) => (
                <label key={k} className="text-sm block mt-2">{label}
                  <textarea rows={2} className={input} value={c.individual[k] || ''} readOnly={signed || c.removed} aria-label={`${c.name}: ${label}`}
                    onChange={(e) => setClient(i, { individual: { ...c.individual, [k]: e.target.value } })} />
                </label>
              ))}
              {part2Enabled && (
                <div className="flex items-center justify-between gap-2 mt-2">
                  <span className={`text-xs ${muted}`}>42 CFR Part 2 protected (substance-use treatment)</span>
                  <button type="button" role="switch" aria-checked={!!c.part2_protected} aria-label={`Part 2 protection for ${c.name}`} disabled={signed || c.removed}
                    onClick={() => setClient(i, { part2_protected: !c.part2_protected })} className="disabled:opacity-50 disabled:cursor-not-allowed">
                    {c.part2_protected ? <ToggleRight className="w-6 h-6 text-green-500" /> : <ToggleLeft className="w-6 h-6 text-gray-400" />}
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      ))}
      {!clients.length && <p className={`text-sm ${muted}`}>Nobody is booked into this session yet.</p>}

      {!signed && (
        confirming ? (
          <div role="alertdialog" aria-label="Sign the group note" className={`rounded-lg border p-3 text-sm ${dark ? 'border-blue-800 bg-blue-950/40 text-blue-100' : 'border-blue-200 bg-blue-50 text-blue-900'}`}>
            <p>Signing locks the note and files it in {present.length} member chart{present.length === 1 ? '' : 's'}. It can't be changed afterwards.</p>
            <div className="flex gap-2 mt-2">
              <button type="button" onClick={sign} className="px-3 py-1.5 rounded-md bg-blue-700 hover:bg-blue-800 text-white font-medium">Sign and file</button>
              <button type="button" onClick={() => setConfirming(false)} className={`px-3 py-1.5 rounded-md border ${dark ? 'border-slate-600 hover:bg-slate-700' : 'border-gray-300 hover:bg-white'}`}>Not yet</button>
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={!!busy} onClick={() => save(false)}
              className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border text-sm disabled:opacity-50 ${dark ? 'border-slate-600 hover:bg-slate-700' : 'border-gray-300 hover:bg-gray-50'}`}>
              {busy === 'save' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />} Save draft
            </button>
            <button type="button" disabled={!!busy || !present.length} onClick={() => setConfirming(true)}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-cyan-700 hover:bg-cyan-800 text-white text-sm disabled:opacity-50">
              {busy === 'sign' ? <Loader2 className="w-4 h-4 animate-spin" /> : <FileSignature className="w-4 h-4" />} Sign and file in charts
            </button>
          </div>
        )
      )}
    </div>
  );
}
