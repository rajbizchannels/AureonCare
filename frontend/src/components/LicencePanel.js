import React, { useCallback, useEffect, useState } from 'react';
import { KeyRound, Loader2, AlertCircle, CheckCircle2, Upload } from 'lucide-react';

// Settings → Licence, on an installed (self-hosted) AureonCare server. Shows the licence and
// lets an administrator add or replace it: paste the text, or choose the .aclicence file
// AureonCare sent. The server checks it offline.
const STATE_TEXT = {
  valid: 'Licensed', expiring: 'Ending soon', grace: 'Ended: grace period', expired: 'Ended: read-only',
  missing: 'No licence', invalid: 'Licence not valid', not_yet_valid: 'Not started yet',
};

const LicencePanel = ({ theme, api, addNotification, isAdmin }) => {
  const dark = theme === 'dark';
  const card = dark ? 'bg-slate-800 border-slate-700' : 'bg-white border-gray-200';
  const text = dark ? 'text-white' : 'text-gray-900';
  const muted = dark ? 'text-slate-400' : 'text-gray-600';
  const [info, setInfo] = useState(null);
  const [error, setError] = useState('');
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try { setInfo(await api.getLicence()); setError(''); } catch (e) { setError(e.message); }
  }, [api]);
  useEffect(() => { load(); }, [load]);

  const save = async (value) => {
    const body = String(value || draft).trim();
    if (!body) return;
    setBusy(true);
    try {
      const r = await api.saveLicence(body);
      addNotification?.('success', `Licence ${r.licence?.number || ''} added. ${r.message || ''}`.trim());
      setDraft('');
      await load();
    } catch (e) {
      addNotification?.('error', e.message);
    } finally { setBusy(false); }
  };
  const onFile = (e) => {
    const f = e.target.files && e.target.files[0];
    if (!f) return;
    const reader = new FileReader();
    reader.onload = () => save(String(reader.result || ''));
    reader.readAsText(f);
    e.target.value = '';
  };

  if (error) return <div className={`p-4 rounded-xl border ${card} text-red-500 flex gap-2`}><AlertCircle className="w-5 h-5" />{error}</div>;
  if (!info) return <div className={`p-4 ${muted} flex gap-2`}><Loader2 className="w-5 h-5 animate-spin" /> Loading…</div>;

  const good = ['valid', 'expiring'].includes(info.state);
  const l = info.licence;
  const lim = (n) => (n === -1 || n == null ? 'Unlimited' : n);
  return (
    <div className="space-y-6" data-testid="licence-panel">
      <div className={`p-5 rounded-xl border ${card}`}>
        <div className="flex items-center justify-between gap-4">
          <h3 className={`text-lg font-semibold flex items-center gap-2 ${text}`}><KeyRound className="w-5 h-5" /> AureonCare licence</h3>
          <span className={`text-sm font-medium flex items-center gap-1 ${good ? (dark ? 'text-green-300' : 'text-green-700') : (dark ? 'text-amber-300' : 'text-amber-700')}`}>
            {good ? <CheckCircle2 className="w-4 h-4" /> : <AlertCircle className="w-4 h-4" />} {STATE_TEXT[info.state] || info.state}
          </span>
        </div>
        <p className={`mt-2 text-sm ${muted}`}>{info.message}</p>
        {l && (
          <dl className={`mt-4 grid grid-cols-2 md:grid-cols-3 gap-3 text-sm ${text}`}>
            <div><dt className={muted}>Licence</dt><dd>{l.number}</dd></div>
            <div><dt className={muted}>Licensed to</dt><dd>{l.licensee}</dd></div>
            <div><dt className={muted}>Valid</dt><dd>{l.validFrom} – {l.validUntil}</dd></div>
            <div><dt className={muted}>Providers</dt><dd>{lim(l.maxProviders)}</dd></div>
            <div><dt className={muted}>Locations</dt><dd>{lim(l.maxLocations)}</dd></div>
            <div><dt className={muted}>Installation</dt><dd className="font-mono text-xs break-all">{info.installationId}</dd></div>
          </dl>
        )}
      </div>

      {isAdmin && (
        <div className={`p-5 rounded-xl border ${card}`}>
          <h3 className={`font-semibold ${text}`}>{l ? 'Replace the licence' : 'Add your licence'}</h3>
          <p className={`mt-1 text-sm ${muted}`}>Choose the licence file AureonCare sent you (it ends in .aclicence), or paste its text. It is checked on this computer; nothing is sent anywhere.</p>
          <div className="mt-3 flex flex-wrap gap-3">
            <label className={`px-4 py-2 rounded-lg border cursor-pointer flex items-center gap-2 ${card} ${text}`}>
              <Upload className="w-4 h-4" /> Choose licence file
              <input type="file" accept=".aclicence,.txt,text/plain" className="hidden" onChange={onFile} disabled={busy} />
            </label>
          </div>
          <textarea value={draft} onChange={(e) => setDraft(e.target.value)} rows={6} placeholder="-----BEGIN AUREONCARE LICENCE-----"
            className={`mt-3 w-full rounded-lg border p-3 font-mono text-xs ${dark ? 'bg-slate-900 border-slate-700 text-white' : 'bg-white border-gray-300 text-gray-900'}`} />
          <div className="mt-3 flex justify-end">
            <button type="button" onClick={() => save()} disabled={busy || !draft.trim()}
              className="px-4 py-2 rounded-lg bg-blue-600 text-white font-medium disabled:opacity-60 flex items-center gap-2">
              {busy && <Loader2 className="w-4 h-4 animate-spin" />} Save licence
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

export default LicencePanel;
