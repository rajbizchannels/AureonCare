import React, { useCallback, useEffect, useState } from 'react';
import { Loader2, Save, Wallet } from 'lucide-react';
import { cj } from '../clinical/clinicalApi';

/**
 * Deposits and no-show / late-cancellation fees per appointment type (/api/appointment-fees).
 * Online-booking types with the same name use these settings.
 */
const AppointmentFeesPanel = ({ theme, addNotification }) => {
  const dark = theme === 'dark';
  const text = dark ? 'text-white' : 'text-gray-900';
  const muted = dark ? 'text-slate-400' : 'text-gray-600';
  const input = `w-24 px-2 py-1.5 text-sm border rounded-lg ${dark ? 'bg-slate-700 border-slate-600 text-white' : 'bg-white border-gray-300 text-gray-900'}`;
  const [rows, setRows] = useState(null);
  const [edits, setEdits] = useState({});
  const [saving, setSaving] = useState(null);
  const [error, setError] = useState('');

  const load = useCallback(() => cj('/appointment-fees/types').then((r) => { setRows(r); setError(''); }).catch((e) => setError(e.message)), []);
  useEffect(() => { load(); }, [load]);

  const val = (r, k) => (edits[r.id] && edits[r.id][k] !== undefined ? edits[r.id][k] : (r[k] ?? ''));
  const set = (r, k, v) => setEdits({ ...edits, [r.id]: { ...(edits[r.id] || {}), [k]: v } });
  const save = async (r) => {
    setSaving(r.id);
    try {
      const out = await cj(`/appointment-fees/types/${r.id}`, { method: 'PUT', body: edits[r.id] || {} });
      setRows(rows.map((x) => (x.id === r.id ? out : x)));
      setEdits({ ...edits, [r.id]: undefined });
      addNotification?.('success', `Fees saved for ${r.name}.`);
    } catch (e) { addNotification?.('alert', e.message); } finally { setSaving(null); }
  };

  return (
    <div className={`mt-6 rounded-xl border p-4 ${dark ? 'bg-slate-800/50 border-slate-700' : 'bg-white border-gray-200'}`} data-testid="appointment-fees">
      <h3 className={`font-semibold flex items-center gap-2 ${text}`}><Wallet className="w-5 h-5 text-teal-500" /> Deposits and fees</h3>
      <p className={`text-sm mt-1 ${muted}`}>
        A deposit is invoiced when the appointment is booked (online and portal bookings, or every booking) and taken off the bill for the visit.
        A no-show, or a cancellation inside the notice period, raises the fee; a paid deposit is kept towards it. Leave blank for none.
      </p>
      {error ? <p className="text-sm text-red-500 mt-2">{error}</p> : null}
      {!rows ? <p className={`mt-3 ${muted}`}><Loader2 className="w-4 h-4 inline animate-spin" /> Loading…</p> : (
        <div className="overflow-x-auto mt-3">
          <table className="w-full text-sm">
            <thead><tr className={muted}>
              <th className="text-left font-normal py-1">Type</th><th className="text-left font-normal">Deposit</th><th className="text-left font-normal">Ask for it on</th>
              <th className="text-left font-normal">No-show fee</th><th className="text-left font-normal">Late-cancel fee</th><th className="text-left font-normal">Notice (hours)</th><th />
            </tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className={`border-t ${dark ? 'border-slate-700' : 'border-gray-100'}`}>
                  <td className={`py-2 pr-3 ${text}`}>{r.name}</td>
                  <td><input aria-label={`${r.name} deposit`} type="number" min="0" step="0.01" className={input} value={val(r, 'deposit_amount')} onChange={(e) => set(r, 'deposit_amount', e.target.value)} /></td>
                  <td>
                    <select aria-label={`${r.name} deposit scope`} className={`${input} w-40`} value={val(r, 'deposit_scope') || 'online'} onChange={(e) => set(r, 'deposit_scope', e.target.value)}>
                      <option value="online">Online bookings</option><option value="all">Every booking</option>
                    </select>
                  </td>
                  <td><input aria-label={`${r.name} no-show fee`} type="number" min="0" step="0.01" className={input} value={val(r, 'no_show_fee')} onChange={(e) => set(r, 'no_show_fee', e.target.value)} /></td>
                  <td><input aria-label={`${r.name} late cancellation fee`} type="number" min="0" step="0.01" className={input} value={val(r, 'late_cancel_fee')} onChange={(e) => set(r, 'late_cancel_fee', e.target.value)} /></td>
                  <td><input aria-label={`${r.name} notice hours`} type="number" min="0" max="336" step="1" className={input} value={val(r, 'late_cancel_hours')} onChange={(e) => set(r, 'late_cancel_hours', e.target.value)} /></td>
                  <td className="text-right">
                    <button type="button" disabled={!edits[r.id] || saving === r.id} onClick={() => save(r)} className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-sm bg-cyan-700 text-white disabled:opacity-40">
                      {saving === r.id ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />} Save
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};

export default AppointmentFeesPanel;
