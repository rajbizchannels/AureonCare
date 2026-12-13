import React, { useCallback, useEffect, useState } from 'react';
import { Loader2, Save } from 'lucide-react';
import { cj } from '../clinical/clinicalApi';

const RELATIONSHIPS = [['self', 'Self'], ['spouse', 'Spouse'], ['child', 'Child'], ['other', 'Other']];
const PERSON_FIELDS = [['first_name', 'First name'], ['last_name', 'Last name'], ['date_of_birth', 'Date of birth', 'date'], ['gender', 'Gender'],
  ['member_id', 'Member ID'], ['address', 'Street'], ['city', 'City'], ['state', 'State'], ['zip', 'ZIP']];

/**
 * Patient chart → Insurance. What a claim file needs beyond the payer and member ID on the patient
 * record: the group number, the policyholder when the patient is a dependant, and a secondary plan
 * (coordination of benefits). Saved in patients.insurance_info (PUT /patients/:id/insurance-details).
 */
const InsuranceDetailsPanel = ({ patientId, theme, addNotification }) => {
  const dark = theme === 'dark';
  const muted = dark ? 'text-slate-400' : 'text-gray-600';
  const box = `rounded-xl border p-4 space-y-3 ${dark ? 'border-slate-700 bg-slate-800' : 'border-gray-200 bg-white'}`;
  const input = `block w-full mt-0.5 px-3 py-2 rounded-lg border text-sm ${dark ? 'bg-slate-900 border-slate-600 text-white' : 'bg-white border-gray-300 text-gray-900'}`;
  const [d, setD] = useState(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => cj(`/patients/${patientId}/insurance-details`).then(setD).catch((e) => addNotification?.('alert', e.message)), [patientId, addNotification]);
  useEffect(() => { load(); }, [load]);

  if (!d) return <div className={`p-6 ${muted}`}><Loader2 className="w-4 h-4 animate-spin inline" /> Loading…</div>;

  const set = (patch) => setD({ ...d, ...patch });
  const sub = d.subscriber || { relationship: 'self' };
  const sec = d.secondary;
  const field = (label, value, onChange, type = 'text', key = label) => (
    <label key={key} className={`text-xs ${muted}`}>{label}
      <input type={type} value={value || ''} onChange={(e) => onChange(e.target.value)} className={input} />
    </label>
  );
  const relSelect = (value, onChange, label) => (
    <label className={`text-xs ${muted}`}>{label}
      <select value={value || 'self'} onChange={(e) => onChange(e.target.value)} className={input}>
        {RELATIONSHIPS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </select>
    </label>
  );
  const personFields = (p, onChange) => (
    <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
      {PERSON_FIELDS.map(([k, l, type]) => field(l, p[k], (v) => onChange({ ...p, [k]: v }), type || 'text', k))}
    </div>
  );

  const save = async () => {
    setBusy(true);
    try {
      const r = await cj(`/patients/${patientId}/insurance-details`, { method: 'PUT', body: {
        group_number: d.group_number, payer_id: d.payer_id, subscriber: sub, secondary: sec || null,
      } });
      setD({ ...d, ...r });
      addNotification?.('success', 'Insurance details saved');
    } catch (e) { addNotification?.('alert', e.message); } finally { setBusy(false); }
  };

  return (
    <div className="space-y-4">
      <div className={box}>
        <p className="text-sm font-medium">Primary plan</p>
        <p className={`text-xs ${muted}`}>Payer: {d.insurance || 'not set'}{d.insurance_id ? ` · member ID ${d.insurance_id}` : ''} (edit these on the patient record).</p>
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
          {field('Group number', d.group_number, (v) => set({ group_number: v }))}
          {field('Electronic payer ID', d.payer_id, (v) => set({ payer_id: v }))}
          {relSelect(sub.relationship, (v) => set({ subscriber: { ...sub, relationship: v } }), 'Patient is the policyholder\'s')}
        </div>
        {sub.relationship !== 'self' && (
          <>
            <p className={`text-xs ${muted}`}>Policyholder (the person whose plan covers the patient)</p>
            {personFields(sub, (p) => set({ subscriber: p }))}
          </>
        )}
      </div>

      <div className={box}>
        <div className="flex items-center justify-between">
          <p className="text-sm font-medium">Secondary plan</p>
          {sec
            ? <button type="button" className="text-xs text-red-600 dark:text-red-400" onClick={() => set({ secondary: null })}>Remove</button>
            : <button type="button" className={`text-xs ${dark ? 'text-yellow-400' : 'text-yellow-800'}`} onClick={() => set({ secondary: { payer_name: '', payer_id: '', member_id: '', group_number: '', subscriber: { relationship: 'self' } } })}>Add secondary plan</button>}
        </div>
        {sec && (
          <>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              {field('Payer name', sec.payer_name, (v) => set({ secondary: { ...sec, payer_name: v } }))}
              {field('Electronic payer ID', sec.payer_id, (v) => set({ secondary: { ...sec, payer_id: v } }))}
              {field('Member ID', sec.member_id, (v) => set({ secondary: { ...sec, member_id: v } }))}
              {field('Group number', sec.group_number, (v) => set({ secondary: { ...sec, group_number: v } }))}
              {relSelect((sec.subscriber || {}).relationship, (v) => set({ secondary: { ...sec, subscriber: { ...(sec.subscriber || {}), relationship: v } } }), 'Patient is the policyholder\'s')}
            </div>
            {(sec.subscriber || {}).relationship && sec.subscriber.relationship !== 'self'
              && personFields(sec.subscriber, (p) => set({ secondary: { ...sec, subscriber: p } }))}
          </>
        )}
      </div>

      <button type="button" disabled={busy} onClick={save}
        className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-yellow-700 text-white text-sm disabled:opacity-60">
        {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />} Save insurance details
      </button>
    </div>
  );
};

export default InsuranceDetailsPanel;
