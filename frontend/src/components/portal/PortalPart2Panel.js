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
  const [sign, setSign] = useState(null);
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

  const input = `w-full mt-1 px-3 py-2 rounded-lg border text-sm ${dark ? 'bg-slate-900 border-slate-600 text-white' : 'bg-white border-gray-300 text-gray-900'}`;
  const setS = (k) => (e) => setSign({ ...sign, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });
  const submitSign = async (e) => {
    e.preventDefault();
    setBusy('sign');
    try {
      await api.portalSignPart2Consent(patientId, sign);
      addNotification?.('success', 'Consent signed.');
      setSign(null);
      const fresh = await api.portalGetPart2(patientId); setData(fresh); onChange?.(fresh);
    } catch (err) { addNotification?.('alert', err.message); }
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
        <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
          <h3 className={`font-semibold ${text}`}>Your consents</h3>
          {!sign ? (
            <button type="button" data-testid="portal-part2-sign" onClick={() => setSign({ consent_type: 'tpo', information_scope: '', expiry_event: 'End of my treatment', agree: false })}
              className={`px-3 py-1.5 rounded-lg border text-xs ${dark ? 'border-slate-600 text-white' : 'border-gray-300 text-gray-800'}`}>Give a consent</button>
          ) : null}
        </div>
        {sign ? (
          <form className={`grid gap-3 sm:grid-cols-2 mb-4 text-sm ${text}`} onSubmit={submitSign}>
            <label className="sm:col-span-2">Who may receive my records
              <select className={input} value={sign.consent_type} onChange={setS('consent_type')}>
                <option value="tpo">My treating providers and health plans, for treatment, payment and health care operations</option>
                <option value="specific">A person or organisation I name, for a purpose I name</option>
              </select>
            </label>
            {sign.consent_type === 'specific' ? (
              <>
                <label>Recipient<input className={input} required value={sign.recipient || ''} onChange={setS('recipient')} placeholder="e.g. My employer's assistance program" /></label>
                <label>Purpose<input className={input} required value={sign.purpose || ''} onChange={setS('purpose')} placeholder="e.g. Return-to-work clearance" /></label>
              </>
            ) : null}
            <label className="sm:col-span-2">What may be shared
              <input className={input} required value={sign.information_scope} onChange={setS('information_scope')} placeholder="e.g. My diagnoses, medications and attendance" />
            </label>
            <label>Ends on<input type="date" className={input} value={sign.expires_on || ''} onChange={setS('expires_on')} /></label>
            <label>…or when<input className={input} value={sign.expiry_event || ''} onChange={setS('expiry_event')} /></label>
            <p className={`sm:col-span-2 text-xs ${muted}`}>
              You can revoke this consent at any time, here or in writing, except for what was already shared on the strength of it.
              Your treatment, payment or eligibility for benefits does not depend on signing it (except where the law allows).
            </p>
            <label className="sm:col-span-2 flex items-start gap-2">
              <input type="checkbox" className="mt-1" checked={!!sign.agree} onChange={setS('agree')} />
              <span>I agree to my substance use disorder records being shared as described above.</span>
            </label>
            <label className="sm:col-span-2">Type your full name to sign
              <input className={input} required value={sign.signed_by_name || ''} onChange={setS('signed_by_name')} autoComplete="name" />
            </label>
            <div className="flex gap-2">
              <button type="submit" disabled={busy === 'sign' || !sign.agree} className="px-3 py-2 rounded-lg bg-blue-700 text-white text-sm disabled:opacity-60">
                {busy === 'sign' ? <Loader2 className="w-3.5 h-3.5 inline animate-spin" /> : null} Sign consent
              </button>
              <button type="button" onClick={() => setSign(null)} className={`px-3 py-2 rounded-lg border text-sm ${dark ? 'border-slate-600' : 'border-gray-300'}`}>Cancel</button>
            </div>
          </form>
        ) : null}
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
