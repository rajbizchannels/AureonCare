import React, { useEffect, useState } from 'react';
import { BellRing, Loader2 } from 'lucide-react';
import { cj } from '../components/clinical/clinicalApi';

const DOT = { red: 'bg-red-600', amber: 'bg-amber-500', info: 'bg-sky-500' };

/** Clinical → Medication monitoring: every patient on a monitoring plan with an alert, worst first. */
const MedMonitoringView = ({ theme, addNotification, onOpenPatient }) => {
  const dark = theme === 'dark';
  const muted = dark ? 'text-slate-400' : 'text-gray-500';
  const [rows, setRows] = useState(null);
  const [level, setLevel] = useState('all');
  useEffect(() => { cj('/med-monitoring/alerts').then(setRows).catch((e) => { setRows([]); addNotification?.('alert', e.message); }); }, [addNotification]);
  const shown = (rows || []).filter((r) => level === 'all' || r.alerts.some((a) => a.level === level));
  return (
    <div className={`p-6 ${dark ? 'text-white' : 'text-gray-900'}`} data-testid="med-monitoring-view">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
        <h1 className="text-2xl font-bold flex items-center gap-2"><BellRing className="w-6 h-6" /> Medication monitoring</h1>
        <div className="flex gap-1 text-sm">
          {[['all', 'All'], ['red', 'Red'], ['amber', 'Amber'], ['info', 'Due soon']].map(([k, l]) => (
            <button key={k} type="button" onClick={() => setLevel(k)} className={`px-3 py-1.5 rounded-lg border ${level === k ? 'bg-cyan-700 text-white border-cyan-600' : dark ? 'border-slate-600' : 'border-gray-300'}`}>{l}</button>
          ))}
        </div>
      </div>
      <p className={`text-sm mb-4 ${muted}`}>Overdue checks and results outside range for clozapine, lithium, valproate, carbamazepine and antipsychotics. Prescribers are also emailed once a day about new ones (no patient details in the email).</p>
      {!rows ? <p className={muted}><Loader2 className="w-4 h-4 inline animate-spin" /> Loading…</p> : !shown.length ? <p className={muted}>Nothing needs attention.</p> : (
        <div className="space-y-2">
          {shown.map((r) => (
            <div key={r.plan_id} className={`p-3 rounded-xl border ${dark ? 'bg-slate-800/50 border-slate-700' : 'bg-white border-gray-200'}`}>
              <div className="flex flex-wrap justify-between gap-2">
                <button type="button" onClick={() => onOpenPatient?.({ id: r.patient_id, first_name: r.patient.split(' ')[0], last_name: r.patient.split(' ').slice(1).join(' '), mrn: r.mrn })} className="font-semibold text-left hover:underline">
                  <span className={`inline-block w-2.5 h-2.5 rounded-full mr-2 ${DOT[r.worst]}`} />{r.patient}{r.mrn ? <span className={`font-normal ${muted}`}> · {r.mrn}</span> : null}
                </button>
                <span className={`text-sm ${muted}`}>{r.protocol}{r.medication_name ? ` · ${r.medication_name}` : ''}</span>
              </div>
              <ul className="mt-1 text-sm space-y-0.5">{r.alerts.map((a, i) => <li key={i} className="flex gap-2 items-start"><span className={`mt-1.5 w-2 h-2 rounded-full shrink-0 ${DOT[a.level]}`} />{a.message}</li>)}</ul>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

export default MedMonitoringView;
