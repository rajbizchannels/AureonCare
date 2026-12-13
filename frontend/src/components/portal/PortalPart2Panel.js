import React, { useEffect, useState } from 'react';
import { ShieldAlert, Loader2 } from 'lucide-react';

const day = (v) => (v ? String(v).slice(0, 10) : '');
const BASIS = { consent: 'with your consent', medical_emergency: 'in a medical emergency', patient_request: 'at your request', other_permitted: 'as the law permits' };

/**
 * Patient portal → Privacy: the patient's 42 CFR Part 2 consents and every disclosure of their
 * substance use disorder records (42 CFR 2.24), with revoking a consent (2.31). Shown only when
 * the practice marked the patient as Part 2.
 */
const PortalPart2Panel = ({ theme, api, patientId, addNotification, data: initial, onChange }) => {
  const dark = theme === 'dark';
  const text = dark ? 'text-white' : 'text-gray-900';
  const muted = dark ? 'text-slate-400' : 'text-gray-600';
  const box = `rounded-xl border p-4 ${dark ? 'border-slate-700' : 'border-gray-200'}`;
  const [data, setData] = useState(initial || null);
  const [busy, setBusy] = useState(null);
  useEffect(() => { if (!initial) api.portalGetPart2(patientId).then(setData).catch(() => setData({ protected: false, consents: [], disclosures: [] })); }, [api, patientId, initial]);
  useEffect(() => { if (initial) setData(initial); }, [initial]);

  if (!data) return <p className={muted}><Loader2 className="w-4 h-4 inline animate-spin" /> Loading…</p>;
  const revoke = async (c) => {
    if (!window.confirm('Revoke this consent? Your practice will no longer share your records on the strength of it. Anything already shared is not recalled.')) return;
    setBusy(c.id);
    try {
      await api.portalRevokePart2Consent(patientId, c.id);
      addNotification?.('success', 'Consent revoked.');
      const fresh = await api.portalGetPart2(patientId); setData(fresh); onChange?.(fresh);
    } catch (e) { addNotification?.('alert', e.message); }
    finally { setBusy(null); }
  };

  return (
    <div className="space-y-4" data-testid="portal-part2">
      <h2 className={`text-xl font-semibold flex items-center gap-2 ${text}`}><ShieldAlert className="w-5 h-5" /> Privacy: substance use records</h2>
      <p className={`text-sm ${muted}`}>
        Some of your records are protected by a federal law, 42 CFR Part 2. Your practice shares them outside the practice only with your
        written consent, or with medical staff in an emergency. Below are your consents and every time your records were shared.
      </p>
      <div className={box}>
        <h3 className={`font-semibold mb-2 ${text}`}>Your consents</h3>
        {data.consents.length === 0 ? <p className={`text-sm ${muted}`}>You have not given a consent.</p> : (
          <ul className="space-y-3 text-sm">
            {data.consents.map((c) => (
              <li key={c.id} className="flex flex-wrap items-start justify-between gap-2">
                <div className={text}>
                  <p className="font-medium">{c.consentType === 'tpo' ? 'Treatment, payment and health care operations' : `${c.recipient}: ${c.purpose}`}</p>
                  <p className={`text-xs ${muted}`}>{c.informationScope} · given {day(c.signedAt)} · {c.expiresOn ? `until ${day(c.expiresOn)}` : `until ${c.expiryEvent}`}</p>
                </div>
                {c.active ? (
                  <button type="button" disabled={!!busy} onClick={() => revoke(c)}
                    className={`px-3 py-1.5 rounded-lg border text-xs ${dark ? 'border-slate-600 text-white' : 'border-gray-300 text-gray-800'}`}>
                    {busy === c.id ? <Loader2 className="w-3.5 h-3.5 inline animate-spin" /> : null} Revoke
                  </button>
                ) : <span className={`text-xs ${muted}`}>{c.revokedAt ? `Revoked ${day(c.revokedAt)}` : 'Expired'}</span>}
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className={box}>
        <h3 className={`font-semibold mb-2 ${text}`}>When your records were shared</h3>
        {data.disclosures.length === 0 ? <p className={`text-sm ${muted}`}>Not shared with anyone outside the practice.</p> : (
          <ul className="space-y-2 text-sm">
            {data.disclosures.map((d) => (
              <li key={d.id} className={text}>
                <span className="font-medium">{d.recipient}</span>: {d.description}
                <span className={`block text-xs ${muted}`}>{new Date(d.disclosed_at).toLocaleString()} · {BASIS[d.basis] || d.basis}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
};

export default PortalPart2Panel;
