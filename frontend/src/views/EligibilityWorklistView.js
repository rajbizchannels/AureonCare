import React, { useCallback, useEffect, useState } from 'react';
import { ShieldCheck, Loader2, RefreshCw, ChevronDown, ChevronUp, CalendarDays } from 'lucide-react';
import { cj } from '../components/clinical/clinicalApi';
import { STATUS, TONES } from '../components/rcm/EligibilityCheck';
import DentalBenefits from '../components/rcm/DentalBenefits';

/**
 * Insurance checks for a day's appointments (default: tomorrow). The overnight job checks every
 * insured patient booked for the next day; "Check now" runs whatever is left. Problems (coverage
 * not active, details missing, payer errors) are listed first.
 */
const money = (v) => (v === null || v === undefined ? null : `$${Number(v).toLocaleString(undefined, { maximumFractionDigits: 2 })}`);

const EligibilityWorklistView = ({ theme, addNotification }) => {
  const dark = theme === 'dark';
  const [date, setDate] = useState('');
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [running, setRunning] = useState(false);
  const [open, setOpen] = useState(null);
  const [error, setError] = useState(null);

  const load = useCallback(async (d) => {
    setLoading(true); setError(null);
    try {
      const r = await cj(`/eligibility/batch${d ? `?date=${d}` : ''}`);
      setData(r); if (!d) setDate(r.date);
    } catch (e) { setError(e.message); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { load(''); }, [load]);

  const runNow = async () => {
    setRunning(true);
    try {
      const r = await cj('/eligibility/batch', { method: 'POST', body: { date } });
      const t = r.totals || {};
      addNotification && addNotification(r.error ? 'alert' : 'success',
        r.error ? `Stopped: ${r.error}` : `Checked ${t.checked || 0}; ${(t.inactive || 0) + (t.incomplete || 0) + (t.error || 0)} need attention${t.notReached ? `; ${t.notReached} still to do — run again` : ''}.`);
      await load(date);
    } catch (e) {
      addNotification && addNotification('alert', e.message);
    } finally { setRunning(false); }
  };

  const muted = dark ? 'text-slate-400' : 'text-gray-600';
  const card = `rounded-lg border ${dark ? 'border-slate-700 bg-slate-800/40' : 'border-gray-200 bg-white'}`;
  const rows = (data && data.appointments) || [];
  const insured = rows.filter((r) => r.insured);
  const problems = insured.filter((r) => !r.check || ['inactive', 'incomplete', 'error', 'unknown'].includes(r.check.status));
  const run = data && data.run;

  return (
    <div className="p-4 sm:p-6 space-y-4" data-testid="eligibility-worklist">
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div>
          <h1 className={`text-2xl font-bold flex items-center gap-2 ${dark ? 'text-white' : 'text-gray-900'}`}>
            <ShieldCheck className="w-6 h-6 text-cyan-600" />Insurance checks
          </h1>
          <p className={`text-sm ${muted}`}>Every insured patient booked for the day is checked overnight with your clearinghouse. Problems are listed first.</p>
        </div>
        <div className="flex items-center gap-2">
          <label className={`flex items-center gap-1 text-sm ${muted}`}>
            <CalendarDays className="w-4 h-4" /><span className="sr-only">Day</span>
            <input type="date" value={date} onChange={(e) => { setDate(e.target.value); load(e.target.value); }}
              className={`px-2 py-1.5 rounded-lg border text-sm ${dark ? 'bg-slate-800 border-slate-600 text-white' : 'bg-white border-gray-300 text-gray-900'}`} />
          </label>
          <button type="button" onClick={runNow} disabled={running || !data || !data.applicable || !data.clearinghouse}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-medium bg-cyan-700 hover:bg-cyan-800 text-white disabled:opacity-60">
            {running ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}Check now
          </button>
        </div>
      </div>

      {error ? <p className="text-sm text-red-600" role="alert">{error}</p> : null}
      {data && data.applicable === false ? (
        <p className={`${card} p-4 text-sm ${muted}`}>Insurance eligibility checks (X12 270/271) are for US payers, so they are not used for this practice.</p>
      ) : null}
      {data && data.applicable && !data.clearinghouse ? (
        <p className={`${card} p-4 text-sm ${dark ? 'text-amber-200' : 'text-amber-800'}`}>Connect a clearinghouse with eligibility checks (Optum or Availity) under Settings → Integrations → Clearinghouse to turn on overnight checks.</p>
      ) : null}

      {data && data.applicable ? (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {[
            ['Booked', rows.length],
            ['Insured', insured.length],
            ['Need attention', problems.length],
            ['Last run', run ? `${new Date(run.finishedAt || run.startedAt).toLocaleString()} (${run.trigger === 'nightly' ? 'overnight' : 'manual'})` : 'Not run yet'],
          ].map(([k, v]) => (
            <div key={k} className={`${card} p-3`}><p className={`text-xs ${muted}`}>{k}</p><p className={`text-sm font-semibold ${dark ? 'text-white' : 'text-gray-900'}`}>{v}</p></div>
          ))}
        </div>
      ) : null}
      {run && run.error ? <p className="text-sm text-red-600">The last run stopped: {run.error}</p> : null}

      {loading ? <Loader2 className="w-5 h-5 animate-spin text-cyan-600" /> : null}
      {data && data.applicable && !loading ? (
        <div className={`${card} divide-y ${dark ? 'divide-slate-700' : 'divide-gray-100'}`}>
          {rows.length === 0 ? <p className={`p-4 text-sm ${muted}`}>No appointments booked for this day.</p> : null}
          {rows.map((r) => {
            const s = r.check ? (STATUS[r.check.status] || STATUS.unknown) : null;
            const cov = (r.check && r.check.coverage) || {};
            const isOpen = open === r.appointmentId;
            return (
              <div key={r.appointmentId} className="p-3">
                <div className="flex items-center gap-3 flex-wrap">
                  <span className={`w-12 text-sm font-mono ${muted}`}>{r.time}</span>
                  <span className={`font-medium ${dark ? 'text-white' : 'text-gray-900'}`}>{r.patientName}</span>
                  {r.providerName ? <span className={`text-xs ${muted}`}>with {r.providerName}</span> : null}
                  <span className="ml-auto flex items-center gap-2">
                    {!r.insured ? <span className={`text-xs ${muted}`}>No insurance on file</span>
                      : s ? <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-xs font-medium ${TONES[s.tone]}`}><s.Icon className="w-3.5 h-3.5" />{s.label}</span>
                        : <span className={`text-xs ${muted}`}>Not checked yet</span>}
                    {r.check ? (
                      <button type="button" onClick={() => setOpen(isOpen ? null : r.appointmentId)} aria-expanded={isOpen}
                        className={`p-1 rounded ${dark ? 'hover:bg-slate-700' : 'hover:bg-gray-100'}`} aria-label={`Details for ${r.patientName}`}>
                        {isOpen ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                      </button>
                    ) : null}
                  </span>
                </div>
                {r.check && r.check.status !== 'active' && r.check.message ? <p className={`mt-1 ml-[3.75rem] text-sm ${dark ? 'text-amber-200' : 'text-amber-800'}`}>{r.check.message}</p> : null}
                {isOpen && r.check ? (
                  <div className={`mt-2 ml-[3.75rem] text-sm ${muted}`}>
                    <p>{[r.check.payerName, cov.planName, cov.copay !== null && cov.copay !== undefined ? `copay ${money(cov.copay)}` : null,
                      cov.deductible && cov.deductible.remaining !== null && cov.deductible.remaining !== undefined ? `deductible left ${money(cov.deductible.remaining)}` : null,
                      `checked ${new Date(r.check.checkedAt).toLocaleString()}`].filter(Boolean).join(' · ')}</p>
                    {cov.dental ? <DentalBenefits dental={cov.dental} dark={dark} /> : null}
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      ) : null}
    </div>
  );
};

export default EligibilityWorklistView;
