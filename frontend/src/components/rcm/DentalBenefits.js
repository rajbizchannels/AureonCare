import React from 'react';

/**
 * Dental benefits from an eligibility check (coverage.dental, built by
 * backend/services/eligibility/dentalBenefits.js): annual maximum, coverage by category,
 * orthodontics, frequency limits, waiting periods. Shows only what the payer sent.
 */
const money = (v) => (v === null || v === undefined ? null : `$${Number(v).toLocaleString(undefined, { maximumFractionDigits: 2 })}`);
const GROUP = { preventive: 'Preventive', basic: 'Basic', major: 'Major', orthodontics: 'Orthodontics' };

const DentalBenefits = ({ dental, dark }) => {
  if (!dental) return null;
  const muted = dark ? 'text-slate-400' : 'text-gray-600';
  const strong = dark ? 'text-white' : 'text-gray-900';
  const box = `rounded-md border p-3 ${dark ? 'border-slate-600' : 'border-gray-200'}`;
  const am = dental.annualMaximum;
  const used = am && am.total !== null && am.remaining !== null ? Math.max(0, Math.min(100, Math.round(((am.total - am.remaining) / am.total) * 100))) : null;
  const ortho = dental.orthodontics;
  const cats = Array.isArray(dental.categories) ? dental.categories : [];
  const freqs = Array.isArray(dental.frequencies) ? dental.frequencies : [];
  const waits = Array.isArray(dental.waitingPeriods) ? dental.waitingPeriods : [];
  const notes = Array.isArray(dental.notes) ? dental.notes : [];

  return (
    <div className="mt-3 space-y-3 text-sm" data-testid="dental-benefits">
      <p className={`text-xs font-semibold uppercase tracking-wide ${muted}`}>Dental benefits</p>
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        {am ? (
          <div className={box}>
            <p className={`text-xs ${muted}`}>Annual maximum{am.period ? ` (${am.period})` : ''}</p>
            <p className={strong}>
              {am.remaining !== null ? `${money(am.remaining)} left` : money(am.total)}
              {am.remaining !== null && am.total !== null ? <span className={`text-xs ${muted}`}> of {money(am.total)}</span> : null}
            </p>
            {used !== null ? (
              <div className={`mt-1.5 h-1.5 rounded-full ${dark ? 'bg-slate-700' : 'bg-gray-200'}`} aria-label={`${used}% of the annual maximum used`}>
                <div className="h-1.5 rounded-full bg-cyan-600" style={{ width: `${used}%` }} />
              </div>
            ) : null}
          </div>
        ) : null}
        {dental.deductible ? (
          <div className={box}>
            <p className={`text-xs ${muted}`}>Dental deductible</p>
            <p className={strong}>
              {dental.deductible.remaining !== null ? `${money(dental.deductible.remaining)} left` : money(dental.deductible.total)}
              {dental.deductible.remaining !== null && dental.deductible.total !== null ? <span className={`text-xs ${muted}`}> of {money(dental.deductible.total)}</span> : null}
            </p>
          </div>
        ) : null}
        {ortho ? (
          <div className={box}>
            <p className={`text-xs ${muted}`}>Orthodontics</p>
            <p className={strong}>
              {ortho.coveragePercent !== null ? `${ortho.coveragePercent}% covered` : 'Covered'}
              {ortho.lifetimeMaximum !== null ? <span className={`text-xs ${muted}`}> · lifetime max {money(ortho.lifetimeMaximum)}{ortho.remaining !== null ? `, ${money(ortho.remaining)} left` : ''}</span> : null}
            </p>
            {ortho.ageLimit ? <p className={`text-xs ${muted}`}>{ortho.ageLimit}</p> : null}
          </div>
        ) : null}
      </div>

      {cats.length ? (
        <div>
          <p className={`text-xs mb-1 ${muted}`}>Coverage by category (in network)</p>
          <div className="flex flex-wrap gap-2">
            {cats.map((c) => (
              <span key={c.key} className={`px-2 py-1 rounded border text-xs ${dark ? 'border-slate-600 text-slate-200' : 'border-gray-300 text-gray-800'}`}
                title={`Patient pays ${c.patientPercent}%`}>
                {c.group ? <span className={muted}>{GROUP[c.group]} · </span> : null}{c.label}: <strong>{c.coveragePercent}%</strong>
              </span>
            ))}
          </div>
        </div>
      ) : null}

      {freqs.length ? (
        <div>
          <p className={`text-xs mb-1 ${muted}`}>Frequency limits</p>
          <table className="w-full text-xs">
            <thead><tr className={muted}><th className="text-left font-normal py-1">Service</th><th className="text-left font-normal">Limit</th><th className="text-left font-normal">Last done</th></tr></thead>
            <tbody>
              {freqs.map((f, i) => (
                <tr key={`${f.procedureCode || f.serviceType}-${i}`} className={`border-t ${dark ? 'border-slate-700 text-slate-200' : 'border-gray-100 text-gray-800'}`}>
                  <td className="py-1">{f.procedureCode ? <span className="font-mono mr-1">{f.procedureCode}</span> : null}{f.label && f.label !== f.procedureCode ? f.label : ''}</td>
                  <td>{f.limit}</td>
                  <td>{f.lastServiceDate || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}

      {waits.length || dental.missingToothClause ? (
        <ul className={`list-disc ml-5 ${dark ? 'text-amber-200' : 'text-amber-800'}`}>
          {waits.map((w) => <li key={w}>{w}</li>)}
          {dental.missingToothClause ? <li>{dental.missingToothClause}</li> : null}
        </ul>
      ) : null}
      {notes.length ? <ul className={`list-disc ml-5 text-xs ${muted}`}>{notes.map((n) => <li key={n}>{n}</li>)}</ul> : null}
      {!am && !cats.length && !freqs.length && !ortho ? <p className={`text-xs ${muted}`}>The payer sent no dental benefit details.</p> : null}
    </div>
  );
};

export default DentalBenefits;
