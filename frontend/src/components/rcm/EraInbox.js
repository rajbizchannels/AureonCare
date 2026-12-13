import React, { useCallback, useEffect, useState } from 'react';
import { Download, RefreshCw } from 'lucide-react';
import api from '../../api/apiService';

/**
 * ERAs fetched from the clearinghouse mailbox (server: services/era). "Fetch ERAs now" pulls new
 * 835 files and posts them; the same fetch runs every night. Shows the most recent files and what
 * happened to each. Hidden for users without billing access (the server answers 403).
 */
const STATUS = {
  imported: { label: 'Posted', light: 'bg-emerald-100 text-emerald-800', dark: 'bg-emerald-500/20 text-emerald-300' },
  duplicate: { label: 'Already posted', light: 'bg-gray-200 text-gray-700', dark: 'bg-slate-600/40 text-slate-200' },
  skipped: { label: 'Not an ERA', light: 'bg-gray-100 text-gray-600', dark: 'bg-slate-700/40 text-slate-300' },
  failed: { label: 'Failed — will retry', light: 'bg-red-100 text-red-800', dark: 'bg-red-500/20 text-red-300' },
};

const money = (v) => (v === null || v === undefined || v === '' ? '' : `$${Number(v).toFixed(2)}`);
const when = (v) => { try { return new Date(v).toLocaleString(); } catch { return ''; } };

export function summarise(result) {
  const files = (result && result.files) || [];
  const posted = files.filter((f) => f.status === 'imported');
  const postings = posted.reduce((n, f) => n + (f.postings || 0), 0);
  const failed = files.filter((f) => f.status === 'failed').length;
  if (!files.length) return 'No new ERAs in the clearinghouse mailbox.';
  const parts = [`${posted.length} ERA${posted.length === 1 ? '' : 's'} posted (${postings} payment${postings === 1 ? '' : 's'})`];
  const dup = files.filter((f) => f.status === 'duplicate').length;
  if (dup) parts.push(`${dup} already posted`);
  if (failed) parts.push(`${failed} failed and will be retried`);
  if (result.waiting) parts.push(`${result.waiting} more waiting — fetch again`);
  return `${parts.join(', ')}.`;
}

export default function EraInbox({ theme, addNotification, onPosted }) {
  const dark = theme === 'dark';
  const [state, setState] = useState({ loading: true, hidden: false, available: true, fetches: [] });
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);

  const load = useCallback(async () => {
    try {
      const r = await api.getEraFetches(20);
      setState({ loading: false, hidden: false, available: r.available !== false, fetches: r.fetches || [] });
    } catch (e) {
      setState((s) => ({ ...s, loading: false, hidden: true }));
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  if (state.hidden || !state.available) return null;

  const fetchNow = async () => {
    setBusy(true);
    try {
      const r = await api.fetchEras();
      const notify = addNotification || (() => {});
      notify((r.files || []).some((f) => f.status === 'failed') ? 'alert' : 'success', summarise(r));
      if ((r.files || []).some((f) => f.status === 'imported') && onPosted) onPosted();
      setOpen(true);
      await load();
    } catch (e) {
      if (addNotification) addNotification('error', e.message);
    } finally {
      setBusy(false);
    }
  };

  const last = state.fetches[0];
  return (
    <div className={`mb-4 rounded-lg border p-3 ${dark ? 'border-slate-700 bg-slate-800/40' : 'border-gray-200 bg-white'}`} data-testid="era-inbox">
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" onClick={fetchNow} disabled={busy}
          className="flex items-center gap-2 rounded-lg bg-emerald-700 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-800 disabled:opacity-60">
          {busy ? <RefreshCw className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Download className="h-4 w-4" aria-hidden="true" />}
          {busy ? 'Fetching ERAs…' : 'Fetch ERAs now'}
        </button>
        <p className={`flex-1 text-sm ${dark ? 'text-slate-300' : 'text-gray-600'}`}>
          ERAs are fetched from your clearinghouse every night and posted automatically.
          {last ? ` Last file: ${when(last.fetched_at)}.` : ''}
        </p>
        {state.fetches.length > 0 && (
          <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open}
            className={`text-sm underline ${dark ? 'text-emerald-300' : 'text-emerald-800'}`}>
            {open ? 'Hide recent files' : `Recent files (${state.fetches.length})`}
          </button>
        )}
      </div>
      {open && state.fetches.length > 0 && (
        <div className="mt-3 overflow-x-auto">
          <table className={`w-full text-left text-sm ${dark ? 'text-slate-200' : 'text-gray-800'}`}>
            <thead className={dark ? 'text-slate-400' : 'text-gray-600'}>
              <tr><th className="py-1 pr-3 font-medium">File</th><th className="py-1 pr-3 font-medium">Result</th><th className="py-1 pr-3 font-medium">Payer</th>
                <th className="py-1 pr-3 font-medium">Check / EFT</th><th className="py-1 pr-3 font-medium">Amount</th><th className="py-1 pr-3 font-medium">Payments</th><th className="py-1 font-medium">Fetched</th></tr>
            </thead>
            <tbody>
              {state.fetches.map((f) => {
                const st = STATUS[f.status] || STATUS.skipped;
                return (
                  <tr key={f.id} className={`border-t ${dark ? 'border-slate-700' : 'border-gray-100'}`}>
                    <td className="py-1 pr-3 font-mono text-xs">{f.file_name}</td>
                    <td className="py-1 pr-3">
                      <span className={`whitespace-nowrap rounded px-2 py-0.5 text-xs ${dark ? st.dark : st.light}`}>{st.label}</span>
                      {f.message && <div className={`mt-0.5 text-xs ${dark ? 'text-slate-400' : 'text-gray-500'}`}>{f.message}</div>}
                    </td>
                    <td className="py-1 pr-3">{f.payer_name || ''}</td>
                    <td className="py-1 pr-3">{f.check_number || ''}</td>
                    <td className="py-1 pr-3">{money(f.total_amount)}</td>
                    <td className="py-1 pr-3">{f.status === 'imported' ? `${f.postings}${f.unmatched ? ` (${f.unmatched} unmatched)` : ''}` : ''}</td>
                    <td className="py-1 text-xs">{when(f.fetched_at)}{f.trigger === 'nightly' ? ' · nightly' : ''}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
