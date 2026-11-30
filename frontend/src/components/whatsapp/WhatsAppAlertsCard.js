import React, { useCallback, useEffect, useState } from 'react';
import { MessageCircle, Loader2, CheckCircle, ExternalLink } from 'lucide-react';

/**
 * "WhatsApp alerts" for the signed-in person (staff or portal patient). When the practice has
 * connected its own WhatsApp number, the person can verify their phone by sending a one-time code
 * from it to the practice's number; after that they get a short "you have a new secure message"
 * alert on WhatsApp. The message itself is never sent over WhatsApp. Renders nothing when the
 * practice has not turned WhatsApp on.
 */
const WhatsAppAlertsCard = ({ api, theme, addNotification }) => {
  const dark = theme === 'dark';
  const text = dark ? 'text-white' : 'text-gray-900';
  const muted = dark ? 'text-slate-400' : 'text-gray-600';
  const [s, setS] = useState(null);
  const [code, setCode] = useState(null);
  const [busy, setBusy] = useState(false);
  const [accepted, setAccepted] = useState(false);

  const load = useCallback(() => api.whatsappMe().then(setS).catch(() => setS(null)), [api]);
  useEffect(() => { load(); }, [load]);

  // While a code is waiting, look for the verification to land (the person sends it from their phone).
  useEffect(() => {
    if (!code || (s && s.verified)) return undefined;
    const t = setInterval(load, 5000);
    return () => clearInterval(t);
  }, [code, s, load]);
  useEffect(() => { if (s && s.verified && code) { setCode(null); addNotification?.('success', 'Your WhatsApp number is verified.'); } }, [s, code, addNotification]);

  const run = async (fn) => {
    setBusy(true);
    try { await fn(); } catch (e) { addNotification?.('alert', e.message); } finally { setBusy(false); }
  };

  if (!s || !s.available) return null;
  const btn = 'px-3 py-1.5 rounded-lg text-sm font-medium disabled:opacity-50';

  return (
    <div className={`rounded-xl border p-4 ${dark ? 'bg-slate-800/60 border-slate-700' : 'bg-white border-gray-200'}`} data-testid="whatsapp-alerts">
      <div className="flex items-center gap-2">
        <MessageCircle className="w-5 h-5 text-green-500" />
        <h3 className={`font-semibold ${text}`}>WhatsApp alerts for new messages</h3>
      </div>
      <p className={`mt-1 text-sm ${muted}`}>
        Get a short WhatsApp alert from your practice ({s.practiceNumber}) when you have a new secure message. The message itself stays in AureonCare — nothing private is sent on WhatsApp, and replies there are not read.
      </p>

      {s.verified ? (
        <div className="mt-3 space-y-3">
          <p className={`text-sm flex items-center gap-2 ${text}`}><CheckCircle className="w-4 h-4 text-green-500" /> Verified: {s.phone}{s.optedOut ? ' — paused (you replied STOP; send START to resume)' : ''}</p>
          <label className={`flex items-center gap-2 text-sm ${text}`}>
            <input type="checkbox" checked={!!s.notifyMessages} disabled={busy}
              onChange={(e) => run(async () => setS(await api.whatsappMe('PATCH', '', { notifyMessages: e.target.checked })))} />
            Alert me about new secure messages
          </label>
          <button type="button" disabled={busy} className={`${btn} ${dark ? 'bg-slate-700 text-slate-200' : 'bg-gray-100 text-gray-800'}`}
            onClick={() => { if (window.confirm('Remove your WhatsApp number? You will no longer get alerts.')) run(async () => setS(await api.whatsappMe('DELETE'))); }}>
            Remove number
          </button>
        </div>
      ) : code ? (
        <div className="mt-3 space-y-2">
          <p className={`text-sm ${text}`}>From the phone you want alerts on, send this message to <strong>{code.practiceNumber}</strong> on WhatsApp:</p>
          <p className={`font-mono text-lg ${text}`}>VERIFY {code.code}</p>
          {code.link ? (
            <a href={code.link} target="_blank" rel="noopener noreferrer" className={`${btn} inline-flex items-center gap-1 bg-green-600 text-white`}>
              Open WhatsApp <ExternalLink className="w-4 h-4" />
            </a>
          ) : null}
          <p className={`text-xs ${muted}`}><Loader2 className="w-3 h-3 inline animate-spin" /> Waiting for your message… The code works for {code.expiresInMinutes} minutes. Sending it also agrees to receive these alerts; reply STOP at any time.</p>
        </div>
      ) : (
        <div className="mt-3 space-y-3">
          {s.notice ? (
            <div className={`rounded-lg border p-3 text-sm ${dark ? 'border-amber-500/30 bg-amber-500/10 text-amber-100' : 'border-amber-300 bg-amber-50 text-amber-900'}`} data-testid="whatsapp-notice">
              <p className="font-medium">Before you switch on WhatsApp alerts</p>
              <ul className="mt-1 list-disc pl-5 space-y-1">
                {s.notice.points.map((pt) => <li key={pt}>{pt}</li>)}
              </ul>
              <label className="mt-2 flex items-start gap-2">
                <input type="checkbox" className="mt-1" checked={accepted} onChange={(e) => setAccepted(e.target.checked)} />
                <span>I understand and want WhatsApp alerts.</span>
              </label>
            </div>
          ) : null}
          <button type="button" disabled={busy || (s.notice && !accepted)} className={`${btn} bg-green-600 text-white`}
            onClick={() => run(async () => setCode(await api.whatsappMe('POST', '/verify', s.notice ? { acknowledgedNotice: s.notice.version } : {})))}>
            Set up WhatsApp alerts
          </button>
        </div>
      )}
    </div>
  );
};

export default WhatsAppAlertsCard;
