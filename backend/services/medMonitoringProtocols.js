/**
 * Medication monitoring protocols: which checks a medicine needs, how often, and the result bands
 * that raise an alert.
 *
 * Defaults follow common UK/EU practice (NICE CG178 / CG185 and the BNF; the clozapine
 * monitoring-service traffic-light bands; MHRA guidance on valproate). They are starting points,
 * not a substitute for the prescriber's local protocol: every plan can override any band
 * (med_monitoring_plans.thresholds), and the screen says so.
 *
 * schedule: [[untilWeek, everyWeeks], ...] counted from the plan's start date. The first entry whose
 *   untilWeek is null or later than the week of the last result gives the interval to the next check.
 *   [] means a baseline check only. A baseline (week 0) check is always due when there is no result.
 * bands: amberLow / redLow: alert when the value is below; amberHigh / redHigh: alert when at or above.
 * changePct: alert (amber) when the value has risen by at least this percentage since the first result.
 * vitals: the column in `vitals` that also counts as this check (weight, blood pressure, waist).
 * optional: shown and recordable, but never reported as overdue (e.g. "if indicated").
 */

const T = {
  anc: { code: 'anc', label: 'Neutrophils (ANC)', unit: '×10⁹/L', bands: { amberLow: 2.0, redLow: 1.5 } },
  wbc: { code: 'wbc', label: 'White cell count', unit: '×10⁹/L', bands: { amberLow: 3.5, redLow: 3.0 } },
  lithium: { code: 'lithium', label: 'Serum lithium (12 h after dose)', unit: 'mmol/L', bands: { amberLow: 0.4, amberHigh: 1.0, redHigh: 1.5 }, target: '0.4–1.0' },
  egfr: { code: 'egfr', label: 'Kidney function (eGFR)', unit: 'mL/min/1.73m²', bands: { amberLow: 60, redLow: 30 } },
  creatinine: { code: 'creatinine', label: 'Creatinine', unit: 'µmol/L', bands: {} },
  tsh: { code: 'tsh', label: 'Thyroid (TSH)', unit: 'mU/L', bands: { amberLow: 0.4, amberHigh: 4.5, redHigh: 10 } },
  calcium: { code: 'calcium', label: 'Calcium (adjusted)', unit: 'mmol/L', bands: { amberLow: 2.2, amberHigh: 2.6, redHigh: 3.0 } },
  sodium: { code: 'sodium', label: 'Sodium', unit: 'mmol/L', bands: { amberLow: 135, redLow: 125 } },
  alt: { code: 'alt', label: 'Liver (ALT)', unit: 'U/L', bands: { amberHigh: 80, redHigh: 120 } },
  platelets: { code: 'platelets', label: 'Platelets', unit: '×10⁹/L', bands: { amberLow: 150, redLow: 100 } },
  weight: { code: 'weight', label: 'Weight', unit: 'kg', bands: {}, changePct: 7, vitals: 'weight_kg' },
  waist: { code: 'waist', label: 'Waist', unit: 'cm', bands: {}, vitals: 'waist_cm' },
  bp: { code: 'bp', label: 'Blood pressure (systolic)', unit: 'mmHg', bands: { amberHigh: 140, redHigh: 180 }, vitals: 'systolic' },
  hba1c: { code: 'hba1c', label: 'HbA1c', unit: 'mmol/mol', bands: { amberHigh: 42, redHigh: 48 } },
  glucose: { code: 'glucose', label: 'Fasting glucose', unit: 'mmol/L', bands: { amberHigh: 6.1, redHigh: 7.0 } },
  lipids: { code: 'lipids', label: 'Total cholesterol', unit: 'mmol/L', bands: { amberHigh: 5.0, redHigh: 7.5 } },
  prolactin: { code: 'prolactin', label: 'Prolactin', unit: 'mU/L', bands: {} },
  qtc: { code: 'qtc', label: 'ECG — QTc', unit: 'ms', bands: { amberHigh: 450, redHigh: 500 } },
  troponin: { code: 'troponin', label: 'Troponin and CRP (myocarditis screen)', unit: '', bands: {}, text: true },
  ppp: { code: 'ppp', label: 'Pregnancy prevention: annual risk acknowledgement', unit: '', bands: {}, text: true },
};

// Antipsychotic metabolic monitoring (NICE CG178): weight weekly for 6 weeks, at 12 weeks, at 1 year, then yearly;
// waist, blood pressure, HbA1c / glucose and lipids at 12 weeks, 1 year, then yearly.
const WEIGHT_SCHEDULE = [[6, 1], [12, 6], [52, 40], [null, 52]];
const METABOLIC_SCHEDULE = [[12, 12], [52, 40], [null, 52]];
const metabolic = [
  { ...T.weight, schedule: WEIGHT_SCHEDULE },
  { ...T.waist, schedule: METABOLIC_SCHEDULE },
  { ...T.bp, schedule: METABOLIC_SCHEDULE },
  { ...T.hba1c, schedule: METABOLIC_SCHEDULE },
  { ...T.lipids, schedule: METABOLIC_SCHEDULE },
  { ...T.prolactin, schedule: [], optional: true },
  { ...T.qtc, schedule: [], optional: true, note: 'If indicated (cardiac risk, or a medicine that prolongs QT).' },
];

const PROTOCOLS = {
  clozapine: {
    code: 'clozapine',
    label: 'Clozapine',
    match: ['clozapine', 'clozaril', 'denzapine', 'zaponex', 'versacloz', 'fazaclo'],
    summary: 'Full blood count weekly for 18 weeks, every 2 weeks to 1 year, then every 4 weeks. Red result: stop and contact the monitoring service. Plus metabolic checks.',
    tests: [
      { ...T.anc, schedule: [[18, 1], [52, 2], [null, 4]], critical: true },
      { ...T.wbc, schedule: [[18, 1], [52, 2], [null, 4]], critical: true },
      { ...T.troponin, schedule: [[4, 1]], optional: true, note: 'Weekly for the first 4 weeks where your protocol asks for it.' },
      ...metabolic,
    ],
  },
  lithium: {
    code: 'lithium',
    label: 'Lithium',
    match: ['lithium', 'priadel', 'camcolit', 'liskonum', 'lithobid', 'li-liquid', 'eskalith'],
    summary: 'Lithium level weekly until stable, every 3 months in the first year, then every 6 months (target 0.4–1.0 mmol/L). Kidney, thyroid, calcium and weight every 6 months.',
    tests: [
      { ...T.lithium, schedule: [[4, 1], [52, 13], [null, 26]], critical: true },
      { ...T.egfr, schedule: [[null, 26]] },
      { ...T.creatinine, schedule: [[null, 26]], optional: true },
      { ...T.tsh, schedule: [[null, 26]] },
      { ...T.calcium, schedule: [[null, 26]] },
      { ...T.weight, schedule: [[null, 26]] },
    ],
  },
  valproate: {
    code: 'valproate',
    label: 'Valproate',
    match: ['valpro', 'depakote', 'epilim', 'depakine', 'depakene', 'divalproex', 'convulex', 'episenta', 'dyzantil', 'belvo'],
    summary: 'Liver function and platelets at baseline, at 3 and 6 months, then yearly. Weight. For women and girls who can become pregnant: the annual risk acknowledgement.',
    tests: [
      { ...T.alt, schedule: [[26, 13], [null, 52]] },
      { ...T.platelets, schedule: [[26, 13], [null, 52]] },
      { ...T.weight, schedule: [[26, 13], [null, 52]] },
      { ...T.ppp, schedule: [[null, 52]], optional: true, note: 'Only for women and girls who can become pregnant.' },
    ],
  },
  carbamazepine: {
    code: 'carbamazepine',
    label: 'Carbamazepine',
    match: ['carbamazepine', 'tegretol', 'carbagen', 'epitol', 'equetro'],
    summary: 'Sodium, blood count and liver function at baseline, at 3 and 6 months, then yearly.',
    tests: [
      { ...T.sodium, schedule: [[26, 13], [null, 52]] },
      { ...T.wbc, schedule: [[26, 13], [null, 52]] },
      { ...T.anc, schedule: [[26, 13], [null, 52]], optional: true },
      { ...T.alt, schedule: [[26, 13], [null, 52]] },
    ],
  },
  antipsychotic: {
    code: 'antipsychotic',
    label: 'Antipsychotic (metabolic)',
    match: ['olanzapine', 'quetiapine', 'risperidone', 'aripiprazole', 'paliperidone', 'haloperidol', 'amisulpride',
      'lurasidone', 'ziprasidone', 'asenapine', 'cariprazine', 'brexpiprazole', 'chlorpromazine', 'flupentixol',
      'zuclopenthixol', 'sulpiride', 'iloperidone', 'lumateperone', 'pimozide', 'perphenazine', 'fluphenazine',
      'trifluoperazine', 'zyprexa', 'seroquel', 'risperdal', 'abilify', 'invega', 'xeplion', 'latuda', 'reagila', 'vraylar', 'rexulti'],
    summary: 'Weight weekly for 6 weeks, at 12 weeks, at 1 year, then yearly. Waist, blood pressure, HbA1c and lipids at 12 weeks, 1 year, then yearly. Prolactin and ECG if indicated.',
    tests: metabolic,
  },
};

/** The protocols a medicine name calls for (clozapine wins over the general antipsychotic one). */
function protocolsForMedication(name) {
  const n = String(name || '').toLowerCase();
  if (!n) return [];
  const hits = Object.values(PROTOCOLS).filter((p) => p.match.some((m) => n.includes(m))).map((p) => p.code);
  return hits.includes('clozapine') ? hits.filter((c) => c !== 'antipsychotic') : hits;
}

/** Bands for one test on a plan: the protocol's defaults with the plan's overrides on top. */
function bandsFor(test, overrides = {}) {
  return { ...(test.bands || {}), ...((overrides && overrides[test.code]) || {}) };
}

/** 'red' | 'amber' | 'normal' and why, for a numeric value. `first` is the first value (for % change). */
function evaluate(test, value, overrides, first) {
  if (value == null || value === '' || Number.isNaN(Number(value))) return { flag: 'normal', reason: null };
  const v = Number(value);
  const b = bandsFor(test, overrides);
  const u = test.unit ? ` ${test.unit}` : '';
  if (b.redLow != null && v < b.redLow) return { flag: 'red', reason: `Below ${b.redLow}${u}` };
  if (b.redHigh != null && v >= b.redHigh) return { flag: 'red', reason: `At or above ${b.redHigh}${u}` };
  if (b.amberLow != null && v < b.amberLow) return { flag: 'amber', reason: `Below ${b.amberLow}${u}` };
  if (b.amberHigh != null && v > b.amberHigh) return { flag: 'amber', reason: `Above ${b.amberHigh}${u}` };
  if (test.changePct && first != null && Number(first) > 0) {
    const pct = ((v - Number(first)) / Number(first)) * 100;
    if (pct >= test.changePct) return { flag: 'amber', reason: `Up ${Math.round(pct * 10) / 10}% since the first reading` };
  }
  return { flag: 'normal', reason: null };
}

const DAY = 86400000;
const toDate = (d) => new Date(`${String(d instanceof Date ? d.toISOString() : d).slice(0, 10)}T00:00:00Z`);
const iso = (d) => d.toISOString().slice(0, 10);

/** The next due date for a test, or null when nothing more is scheduled. */
function nextDue(test, startedOn, lastOn) {
  const start = toDate(startedOn);
  if (!lastOn) return iso(start);
  const last = toDate(lastOn);
  const week = Math.max(0, Math.floor((last - start) / (7 * DAY)));
  const step = (test.schedule || []).find(([until]) => until == null || week < until);
  if (!step) return null;
  return iso(new Date(last.getTime() + step[1] * 7 * DAY));
}

module.exports = { PROTOCOLS, TESTS: T, protocolsForMedication, bandsFor, evaluate, nextDue };
