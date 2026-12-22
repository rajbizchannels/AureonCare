import React, { useCallback, useEffect, useState } from 'react';
import { ShieldAlert, Loader2, Plus, Ban } from 'lucide-react';
import { cj } from './clinicalApi';

const CLINICIANS = ['doctor', 'nurse', 'admin', 'therapist', 'psychologist', 'counsellor'];
const fmt = (v) => (v ? new Date(v).toLocaleString() : '');
const day = (v) => (v ? String(v).slice(0, 10) : '');
const ENTRY_KINDS = [['diagnosis', 'Diagnoses'], ['prescriptions', 'Prescriptions'], ['lab_orders', 'Lab orders'], ['medical_records', 'Records'], ['claims', 'Claims']];
const BASIS = { consent: 'Consent', medical_emergency: 'Medical emergency', patient_request: 'Patient request', other_permitted: 'Other permitted' };

/**
 * Patient chart → 42 CFR Part 2 (substance use disorder records). Marking the patient restricts
 * every disclosure out of the practice (FHIR, claims, lab orders, e-prescriptions) to an active
 * consent or a recorded medical emergency; backend/services/part2.js enforces it.
 */
const Part2Panel = ({ patientId, theme, addNotification, role }) => {
  const dark = theme === 'dark';
  const text = dark ? 'text-white' : 'text-gray-900';
  const muted = dark ? 'text-slate-400' : 'text-gray-600';
  const box = `rounded-xl border p-4 ${dark ? 'border-slate-700 bg-slate-800' : 'border-gray-200 bg-white'}`;
  const input = `w-full px-3 py-2 rounded-lg border text-sm ${dark ? 'bg-slate-900 border-slate-600 text-white' : 'bg-white border-gray-300 text-gray-900'}`;
  const btn = `inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border text-sm ${dark ? 'border-slate-600 text-white' : 'border-gray-300 text-gray-800'}`;
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState(null);
  const [logForm, setLogForm] = useState(null);
  const [entries, setEntries] = useState(null);

  const load = useCallback(() => cj(`/part2/patients/${patientId}`).then(setData).catch((e) => addNotification?.('alert', e.message)), [patientId, addNotification]);
  useEffect(() => { load(); }, [load]);
  const loadEntries = useCallback(() => cj(`/part2/patients/${patientId}/entries`).then(setEntries).catch((e) => addNotification?.('alert', e.message)), [patientId, addNotification]);
  useEffect(() => { loadEntries(); }, [loadEntries]);

  const run = async (fn, ok) => {
    setBusy(true);
    try { await fn(); if (ok) addNotification?.('success', ok); await load(); return true; }
    catch (e) { addNotification?.('alert', e.message); return false; }
    finally { setBusy(false); }
  };

  if (!data) return <p className={muted}><Loader2 className="w-4 h-4 inline animate-spin" /> Loading…</p>;
  const canMark = CLINICIANS.includes(role);
  const toggle = () => {
    const on = !data.protected;
    if (on && !window.confirm('Mark this patient\'s records as 42 CFR Part 2 (substance use disorder treatment)? From now on they leave the practice only with the patient\'s Part 2 consent or in a medical emergency.')) return;
    if (!on && !window.confirm('Remove Part 2 protection? Only do this if the records are not from a Part 2 program.')) return;
    run(() => cj(`/part2/patients/${patientId}/protection`, { method: 'PUT', body: { protected: on } }), on ? 'Marked as Part 2.' : 'Part 2 protection removed.');
  };
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  const setL = (k) => (e) => setLogForm({ ...logForm, [k]: e.target.value });
  // Consents and disclosures apply when the whole patient or any single entry is Part 2.
  const covered = data.protected || (data.protectedEntryCount || 0) > 0;
  const markEntry = async (table, id, on) => {
    if (await run(() => cj(`/part2/entries/${table}/${id}`, { method: 'PUT', body: { protected: on } }), on ? 'Entry marked as Part 2.' : 'Part 2 mark removed.')) loadEntries();
  };

  return (
    <div className="space-y-4" data-testid="part2-panel">
      <div className={box}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className={`font-semibold flex items-center gap-2 ${text}`}><ShieldAlert className="w-5 h-5" /> 42 CFR Part 2</h3>
            <p className={`text-sm mt-1 ${muted}`}>
              {data.protected
                ? 'This patient\'s records come from a substance use disorder program. They leave the practice (claims, FHIR, lab orders, e-prescriptions, documents) only with an active Part 2 consent, or for treatment in a medical emergency. Each disclosure is logged below and the patient can see it.'
                : 'Mark the patient if their records come from a federally assisted substance use disorder (SUD) program covered by 42 CFR Part 2.'}
            </p>
          </div>
          <div className="flex items-center gap-2">
            {data.protected ? <span className="px-2 py-1 rounded-full text-xs font-medium bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-300">Part 2 protected</span> : null}
            {canMark ? <button type="button" className={btn} disabled={busy} onClick={toggle} data-testid="part2-toggle">{data.protected ? 'Remove protection' : 'Mark as Part 2'}</button> : null}
          </div>
        </div>
      </div>

      {!data.protected && entries ? (
        <div className={box} data-testid="part2-entries">
          <h4 className={`font-semibold ${text}`}>Single entries</h4>
          <p className={`text-sm mt-1 mb-3 ${muted}`}>
            When only part of the chart comes from a Part 2 program, mark those entries instead of the whole patient. A claim, lab order,
            prescription or export that carries a marked entry (or a marked diagnosis code) then needs a Part 2 consent.
          </p>
          <div className="grid gap-4 sm:grid-cols-2">
            {ENTRY_KINDS.map(([table, label]) => (
              <div key={table}>
                <p className={`text-xs font-semibold uppercase tracking-wide mb-1 ${muted}`}>{label}</p>
                {(entries[table] || []).length === 0 ? <p className={`text-xs ${muted}`}>None</p> : (
                  <ul className="space-y-1">
                    {entries[table].map((e) => (
                      <li key={e.id}>
                        <label className={`flex items-start gap-2 text-sm ${text}`}>
                          <input type="checkbox" className="mt-1" checked={e.part2_protected} disabled={!canMark || busy}
                            onChange={(ev) => markEntry(table, e.id, ev.target.checked)} aria-label={`Part 2: ${e.label}`} />
                          <span>{e.label || 'Untitled'}{e.date ? <span className={`text-xs ${muted}`}> · {day(e.date)}</span> : null}</span>
                        </label>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {covered ? (
        <>
          <div className={box}>
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
              <h4 className={`font-semibold ${text}`}>Consents</h4>
              <button type="button" className={btn} onClick={() => setForm({ consent_type: 'tpo', signature_method: 'paper' })} data-testid="part2-add-consent"><Plus className="w-4 h-4" /> Record consent</button>
            </div>
            {form ? (
              <form className="grid gap-2 sm:grid-cols-2 mb-4" onSubmit={async (e) => {
                e.preventDefault();
                if (await run(() => cj(`/part2/patients/${patientId}/consents`, { method: 'POST', body: form }), 'Consent recorded.')) setForm(null);
              }}>
                <label className={`text-sm ${text}`}>Type
                  <select className={input} value={form.consent_type} onChange={set('consent_type')}>
                    <option value="tpo">Treatment, payment and operations (single consent)</option>
                    <option value="specific">A named recipient and purpose</option>
                  </select>
                </label>
                <label className={`text-sm ${text}`}>Signed by
                  <input className={input} required value={form.signed_by_name || ''} onChange={set('signed_by_name')} placeholder="Patient or legal representative" />
                </label>
                {form.consent_type === 'specific' ? (
                  <>
                    <label className={`text-sm ${text}`}>Recipient<input className={input} required value={form.recipient || ''} onChange={set('recipient')} /></label>
                    <label className={`text-sm ${text}`}>Purpose<input className={input} required value={form.purpose || ''} onChange={set('purpose')} /></label>
                  </>
                ) : null}
                <label className={`text-sm sm:col-span-2 ${text}`}>Information that may be disclosed
                  <input className={input} required value={form.information_scope || ''} onChange={set('information_scope')} placeholder="e.g. All SUD treatment records, diagnoses and medications" />
                </label>
                <label className={`text-sm ${text}`}>Expires on<input type="date" className={input} value={form.expires_on || ''} onChange={set('expires_on')} /></label>
                <label className={`text-sm ${text}`}>…or when<input className={input} value={form.expiry_event || ''} onChange={set('expiry_event')} placeholder="e.g. End of treatment" /></label>
                <label className={`text-sm ${text}`}>Signed
                  <select className={input} value={form.signature_method} onChange={set('signature_method')}>
                    <option value="paper">On paper (keep the signed copy)</option>
                    <option value="electronic">Electronically</option>
                  </select>
                </label>
                <div className="flex items-end gap-2">
                  <button type="submit" disabled={busy} className="px-3 py-2 rounded-lg bg-blue-600 text-white text-sm">Save consent</button>
                  <button type="button" className={btn} onClick={() => setForm(null)}>Cancel</button>
                </div>
              </form>
            ) : null}
            {data.consents.length === 0 ? <p className={`text-sm ${muted}`}>No consents recorded. Nothing can be disclosed outside the practice except in a medical emergency.</p> : (
              <ul className={`divide-y text-sm ${dark ? 'divide-slate-700' : 'divide-gray-200'}`}>
                {data.consents.map((c) => (
                  <li key={c.id} className="py-2 flex flex-wrap items-start justify-between gap-2">
                    <div className={text}>
                      <p className="font-medium">{c.consent_type === 'tpo' ? 'Treatment, payment and operations' : `${c.recipient} — ${c.purpose}`}</p>
                      <p className={`text-xs ${muted}`}>{c.information_scope} · signed by {c.signed_by_name} {day(c.signed_at)} · {c.expires_on ? `expires ${day(c.expires_on)}` : `until ${c.expiry_event}`}</p>
                      {c.revoked_at ? <p className="text-xs text-red-700 dark:text-red-400">Revoked {fmt(c.revoked_at)}{c.revocation_note ? ` — ${c.revocation_note}` : ''}</p> : null}
                    </div>
                    {c.active ? (
                      <button type="button" className={btn} disabled={busy} onClick={() => {
                        const note = window.prompt('Revoke this consent? Add a note (e.g. "revoked in writing at the front desk").', '');
                        if (note !== null) run(() => cj(`/part2/consents/${c.id}/revoke`, { method: 'POST', body: { note } }), 'Consent revoked.');
                      }}><Ban className="w-4 h-4" /> Revoke</button>
                    ) : <span className={`text-xs ${muted}`}>{c.revoked_at ? 'Revoked' : 'Expired'}</span>}
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className={box}>
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
              <h4 className={`font-semibold ${text}`}>Disclosures</h4>
              <button type="button" className={btn} onClick={() => setLogForm({ purpose: 'treatment' })}><Plus className="w-4 h-4" /> Log a disclosure made outside AureonCare</button>
            </div>
            {logForm ? (
              <form className="grid gap-2 sm:grid-cols-2 mb-4" onSubmit={async (e) => {
                e.preventDefault();
                if (await run(() => cj(`/part2/patients/${patientId}/disclosures`, { method: 'POST', body: logForm }), 'Disclosure logged.')) setLogForm(null);
              }}>
                <label className={`text-sm ${text}`}>Purpose
                  <select className={input} value={logForm.purpose} onChange={setL('purpose')}>
                    <option value="treatment">Treatment</option><option value="payment">Payment</option><option value="operations">Health care operations</option><option value="other">Other (named consent)</option>
                  </select>
                </label>
                <label className={`text-sm ${text}`}>Recipient<input className={input} required value={logForm.recipient || ''} onChange={setL('recipient')} /></label>
                <label className={`text-sm sm:col-span-2 ${text}`}>What was disclosed, and how<input className={input} required value={logForm.description || ''} onChange={setL('description')} placeholder="e.g. Medication list, by phone" /></label>
                {logForm.purpose === 'other' ? (
                  <label className={`text-sm sm:col-span-2 ${text}`}>Consent
                    <select className={input} required value={logForm.part2_consent_id || ''} onChange={setL('part2_consent_id')}>
                      <option value="">Choose the consent naming this recipient</option>
                      {data.consents.filter((c) => c.active && c.consent_type === 'specific').map((c) => <option key={c.id} value={c.id}>{c.recipient} — {c.purpose}</option>)}
                    </select>
                  </label>
                ) : null}
                {logForm.purpose === 'treatment' ? (
                  <label className={`text-sm sm:col-span-2 ${text}`}>Medical emergency (only if there is no consent)
                    <input className={input} value={logForm.part2_emergency_reason || ''} onChange={setL('part2_emergency_reason')} placeholder="Why this was a bona fide medical emergency" />
                  </label>
                ) : null}
                <div className="flex gap-2">
                  <button type="submit" disabled={busy} className="px-3 py-2 rounded-lg bg-blue-600 text-white text-sm">Log disclosure</button>
                  <button type="button" className={btn} onClick={() => setLogForm(null)}>Cancel</button>
                </div>
              </form>
            ) : null}
            {data.disclosures.length === 0 ? <p className={`text-sm ${muted}`}>None yet.</p> : (
              <ul className={`divide-y text-sm ${dark ? 'divide-slate-700' : 'divide-gray-200'}`}>
                {data.disclosures.map((d) => (
                  <li key={d.id} className="py-2">
                    <p className={text}><span className="font-medium">{d.recipient}</span> · {d.description}</p>
                    <p className={`text-xs ${muted}`}>{fmt(d.disclosed_at)} · {d.purpose} · {BASIS[d.basis] || d.basis}{d.emergency_reason ? ` (${d.emergency_reason})` : ''}{d.disclosed_by_name ? ` · by ${d.disclosed_by_name}` : ''}</p>
                  </li>
                ))}
              </ul>
            )}
            <p className={`text-xs mt-3 ${muted}`}>Documents and records sent out carry the notice: “{data.notice}”</p>
          </div>
        </>
      ) : null}
    </div>
  );
};

export default Part2Panel;
