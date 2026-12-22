/**
 * Outcome measure registry: how each questionnaire is scored, and the form that collects it.
 * services/outcomeMeasures.js scores from MEASURES; scripts/build-measure-forms-sql.js builds the
 * migration that puts the FORMS in every practice (migration 118).
 *
 * Every measure here is free to use clinically:
 *   PHQ-9, GAD-7 (Pfizer, no permission needed) · PCL-5 (US National Center for PTSD, public domain)
 *   AUDIT (World Health Organization) · K10 (Kessler, free) · WHO-5 (WHO, free)
 *   EPDS (Cox, Holden & Sagovsky 1987 — free to reproduce with the citation)
 *   NPRS (generic 0–10 pain rating) · PSFS (Stratford et al. 1995, free)
 * Licensed instruments (e.g. Oswestry, NDI, CORE-10 for commercial use) are deliberately absent.
 *
 * Answers are "<score> – <label>" strings (or numbers); the score is the leading integer, so the
 * form carries its own scoring and reverse-scored items (EPDS) need no special case.
 *
 *   direction  'lower_better' | 'higher_better'
 *   scoring    'sum' | 'mean' | 'sum_x4' (WHO-5: raw 0–25 → 0–100)
 *   response   { type: 'halve' } | { type: 'decrease', by } | { type: 'increase', by }
 *   remission  total below this (lower_better only)
 *   risk       { item, above } — flags the answer whatever the total
 */
const opts = (labels, start = 0) => labels.map((l, i) => `${i + start} – ${l}`);
const FREQ4 = opts(['Not at all', 'Several days', 'More than half the days', 'Nearly every day']);

const MEASURES = {
  'PHQ-9': {
    label: 'PHQ-9 (depression)', slugs: ['phq9-depression-screening', 'phq-9', 'phq9'],
    items: ['phq1', 'phq2', 'phq3', 'phq4', 'phq5', 'phq6', 'phq7', 'phq8', 'phq9'], itemMin: 0, itemMax: 3,
    max: 27, direction: 'lower_better', scoring: 'sum',
    bands: [[0, 4, 'Minimal'], [5, 9, 'Mild'], [10, 14, 'Moderate'], [15, 19, 'Moderately severe'], [20, 27, 'Severe']],
    risk: { item: 'phq9', above: 0 }, response: { type: 'halve' }, remission: 5,
  },
  'GAD-7': {
    label: 'GAD-7 (anxiety)', slugs: ['gad7-anxiety-screening', 'gad-7', 'gad7'],
    items: ['gad1', 'gad2', 'gad3', 'gad4', 'gad5', 'gad6', 'gad7'], itemMin: 0, itemMax: 3,
    max: 21, direction: 'lower_better', scoring: 'sum',
    bands: [[0, 4, 'Minimal'], [5, 9, 'Mild'], [10, 14, 'Moderate'], [15, 21, 'Severe']],
    risk: null, response: { type: 'halve' }, remission: 5,
  },
  'PCL-5': {
    label: 'PCL-5 (PTSD symptoms)', slugs: ['pcl5-ptsd-checklist'],
    items: Array.from({ length: 20 }, (_, i) => `pcl${i + 1}`), itemMin: 0, itemMax: 4,
    max: 80, direction: 'lower_better', scoring: 'sum',
    bands: [[0, 32, 'Below the usual cut-off'], [33, 80, 'Probable PTSD (33 or more) — assess']],
    risk: null, response: { type: 'decrease', by: 10 },
  },
  AUDIT: {
    label: 'AUDIT (alcohol use)', slugs: ['audit-alcohol-use'],
    items: Array.from({ length: 10 }, (_, i) => `audit${i + 1}`), itemMin: 0, itemMax: 4,
    max: 40, direction: 'lower_better', scoring: 'sum',
    bands: [[0, 7, 'Lower risk'], [8, 15, 'Hazardous'], [16, 19, 'Harmful'], [20, 40, 'Possible dependence']],
    risk: null, response: { type: 'decrease', by: 4 },
  },
  K10: {
    label: 'K10 (psychological distress)', slugs: ['k10-psychological-distress'],
    items: Array.from({ length: 10 }, (_, i) => `k10_${i + 1}`), itemMin: 1, itemMax: 5,
    min: 10, max: 50, direction: 'lower_better', scoring: 'sum',
    bands: [[10, 15, 'Low'], [16, 21, 'Moderate'], [22, 29, 'High'], [30, 50, 'Very high']],
    risk: null, response: { type: 'decrease', by: 6 },
  },
  'WHO-5': {
    label: 'WHO-5 (wellbeing)', slugs: ['who5-wellbeing-index'],
    items: ['who1', 'who2', 'who3', 'who4', 'who5'], itemMin: 0, itemMax: 5,
    max: 100, direction: 'higher_better', scoring: 'sum_x4',
    bands: [[0, 28, 'Likely depression — assess'], [29, 50, 'Poor wellbeing'], [51, 100, 'Good wellbeing']],
    risk: null, response: { type: 'increase', by: 10 },
  },
  EPDS: {
    label: 'EPDS (perinatal depression)', slugs: ['epds-perinatal-depression'],
    items: Array.from({ length: 10 }, (_, i) => `epds${i + 1}`), itemMin: 0, itemMax: 3,
    max: 30, direction: 'lower_better', scoring: 'sum',
    bands: [[0, 9, 'Depression unlikely'], [10, 12, 'Possible depression'], [13, 30, 'Probable depression']],
    risk: { item: 'epds10', above: 0 }, response: { type: 'halve' }, remission: 10,
  },
  NPRS: {
    label: 'Pain rating (0–10)', slugs: ['nprs-pain-rating'],
    items: ['nprs'], itemMin: 0, itemMax: 10,
    max: 10, direction: 'lower_better', scoring: 'sum',
    bands: [[0, 0, 'No pain'], [1, 3, 'Mild'], [4, 6, 'Moderate'], [7, 10, 'Severe']],
    risk: null, response: { type: 'decrease', by: 2 },
  },
  PSFS: {
    label: 'Patient-Specific Functional Scale', slugs: ['psfs-functional-scale'],
    items: ['psfs1', 'psfs2', 'psfs3'], itemMin: 0, itemMax: 10,
    max: 10, direction: 'higher_better', scoring: 'mean',
    bands: [[0, 3.9, 'Severely limited'], [4, 6.9, 'Moderately limited'], [7, 10, 'Mildly limited or able']],
    risk: null, response: { type: 'increase', by: 2 },
  },
};

// ── forms (only for measures that are not already in a specialty pack) ─────────────────────────
const head = (id = 'patient_name') => [
  { id, type: 'text', label: 'Patient Name', required: true },
  { id: 'visit_date', type: 'date', label: 'Date', required: true },
];
const q = (id, label, options) => ({ id, type: 'radio', label, required: true, options });
const form = (slug, name, description, intro, fields, extra = {}) => ({
  slug, name, description, templateType: 'clinical', categorySlug: 'outcome_measures', version: '1.0',
  subcategory: 'Outcome Measures', languages: ['en'], tags: ['outcome measure'], complianceTags: [],
  fields: [...head(), { id: 'instructions', type: 'paragraph', label: intro }, ...fields, ...(extra.after || [])],
});

const PCL = ['Repeated, disturbing, and unwanted memories of the stressful experience?', 'Repeated, disturbing dreams of the stressful experience?',
  'Suddenly feeling or acting as if the stressful experience were actually happening again (as if you were actually back there reliving it)?',
  'Feeling very upset when something reminded you of the stressful experience?',
  'Having strong physical reactions when something reminded you of the stressful experience (for example, heart pounding, trouble breathing, sweating)?',
  'Avoiding memories, thoughts, or feelings related to the stressful experience?',
  'Avoiding external reminders of the stressful experience (for example, people, places, conversations, activities, objects, or situations)?',
  'Trouble remembering important parts of the stressful experience?',
  'Having strong negative beliefs about yourself, other people, or the world (for example, having thoughts such as: I am bad, there is something seriously wrong with me, no one can be trusted, the world is completely dangerous)?',
  'Blaming yourself or someone else for the stressful experience or what happened after it?', 'Having strong negative feelings such as fear, horror, anger, guilt, or shame?',
  'Loss of interest in activities that you used to enjoy?', 'Feeling distant or cut off from other people?',
  'Trouble experiencing positive feelings (for example, being unable to feel happiness or have loving feelings for people close to you)?',
  'Irritable behavior, angry outbursts, or acting aggressively?', 'Taking too many risks or doing things that could cause you harm?',
  'Being “superalert” or watchful or on guard?', 'Feeling jumpy or easily startled?', 'Having difficulty concentrating?', 'Trouble falling or staying asleep?'];
const PCL_OPTS = opts(['Not at all', 'A little bit', 'Moderately', 'Quite a bit', 'Extremely']);

const AUDIT_FREQ = opts(['Never', 'Less than monthly', 'Monthly', 'Weekly', 'Daily or almost daily']);
const AUDIT_Q = [
  ['How often do you have a drink containing alcohol?', opts(['Never', 'Monthly or less', '2 to 4 times a month', '2 to 3 times a week', '4 or more times a week'])],
  ['How many drinks containing alcohol do you have on a typical day when you are drinking?', opts(['1 or 2', '3 or 4', '5 or 6', '7 to 9', '10 or more'])],
  ['How often do you have six or more drinks on one occasion?', AUDIT_FREQ],
  ['How often during the last year have you found that you were not able to stop drinking once you had started?', AUDIT_FREQ],
  ['How often during the last year have you failed to do what was normally expected of you because of drinking?', AUDIT_FREQ],
  ['How often during the last year have you needed a first drink in the morning to get yourself going after a heavy drinking session?', AUDIT_FREQ],
  ['How often during the last year have you had a feeling of guilt or remorse after drinking?', AUDIT_FREQ],
  ['How often during the last year have you been unable to remember what happened the night before because you had been drinking?', AUDIT_FREQ],
  ['Have you or someone else been injured because of your drinking?', ['0 – No', '2 – Yes, but not in the last year', '4 – Yes, during the last year']],
  ['Has a relative, friend, doctor or other health worker been concerned about your drinking or suggested you cut down?', ['0 – No', '2 – Yes, but not in the last year', '4 – Yes, during the last year']],
];
const K10_Q = ['tired out for no good reason', 'nervous', 'so nervous that nothing could calm you down', 'hopeless', 'restless or fidgety',
  'so restless you could not sit still', 'depressed', 'that everything was an effort', 'so sad that nothing could cheer you up', 'worthless'];
const K10_OPTS = opts(['None of the time', 'A little of the time', 'Some of the time', 'Most of the time', 'All of the time'], 1);
const WHO_Q = ['I have felt cheerful and in good spirits', 'I have felt calm and relaxed', 'I have felt active and vigorous', 'I woke up feeling fresh and rested',
  'My daily life has been filled with things that interest me'];
const WHO_OPTS = ['5 – All of the time', '4 – Most of the time', '3 – More than half of the time', '2 – Less than half of the time', '1 – Some of the time', '0 – At no time'];
const EPDS_Q = [
  ['I have been able to laugh and see the funny side of things', ['0 – As much as I always could', '1 – Not quite so much now', '2 – Definitely not so much now', '3 – Not at all']],
  ['I have looked forward with enjoyment to things', ['0 – As much as I ever did', '1 – Rather less than I used to', '2 – Definitely less than I used to', '3 – Hardly at all']],
  ['I have blamed myself unnecessarily when things went wrong', ['3 – Yes, most of the time', '2 – Yes, some of the time', '1 – Not very often', '0 – No, never']],
  ['I have been anxious or worried for no good reason', ['0 – No, not at all', '1 – Hardly ever', '2 – Yes, sometimes', '3 – Yes, very often']],
  ['I have felt scared or panicky for no very good reason', ['3 – Yes, quite a lot', '2 – Yes, sometimes', '1 – No, not much', '0 – No, not at all']],
  ['Things have been getting on top of me', ['3 – Yes, most of the time I haven’t been able to cope at all', '2 – Yes, sometimes I haven’t been coping as well as usual', '1 – No, most of the time I have coped quite well', '0 – No, I have been coping as well as ever']],
  ['I have been so unhappy that I have had difficulty sleeping', ['3 – Yes, most of the time', '2 – Yes, sometimes', '1 – Not very often', '0 – No, not at all']],
  ['I have felt sad or miserable', ['3 – Yes, most of the time', '2 – Yes, quite often', '1 – Not very often', '0 – No, not at all']],
  ['I have been so unhappy that I have been crying', ['3 – Yes, most of the time', '2 – Yes, quite often', '1 – Only occasionally', '0 – No, never']],
  ['The thought of harming myself has occurred to me', ['3 – Yes, quite often', '2 – Sometimes', '1 – Hardly ever', '0 – Never']],
];
const ZERO_TEN = (low, high) => Array.from({ length: 11 }, (_, i) => `${i}${i === 0 ? ` – ${low}` : i === 10 ? ` – ${high}` : ''}`);

const FORMS = [
  form('pcl5-ptsd-checklist', 'PCL-5 PTSD Checklist', 'PTSD Checklist for DSM-5 (20 items, 0–80). US National Center for PTSD, public domain.',
    'Below is a list of problems that people sometimes have in response to a very stressful experience. Please read each problem carefully and then choose how much you have been bothered by that problem in the past month.',
    [{ id: 'worst_event', type: 'text', label: 'The stressful experience this is about (optional)' }, ...PCL.map((t, i) => q(`pcl${i + 1}`, `${i + 1}. In the past month, how much were you bothered by: ${t}`, PCL_OPTS))]),
  form('audit-alcohol-use', 'AUDIT Alcohol Use', 'Alcohol Use Disorders Identification Test (10 items, 0–40). World Health Organization.',
    'These questions are about your use of alcoholic drinks during the past year. One drink means one standard drink.',
    AUDIT_Q.map(([t, o], i) => q(`audit${i + 1}`, `${i + 1}. ${t}`, o))),
  form('k10-psychological-distress', 'K10 Psychological Distress', 'Kessler Psychological Distress Scale (10 items, 10–50).',
    'These questions are about how you have been feeling in the past 30 days.',
    K10_Q.map((t, i) => q(`k10_${i + 1}`, `${i + 1}. About how often did you feel ${t}?`, K10_OPTS))),
  form('who5-wellbeing-index', 'WHO-5 Wellbeing Index', 'WHO-5 Wellbeing Index (5 items, scored 0–100). World Health Organization.',
    'Please choose the answer that is closest to how you have been feeling over the last two weeks.',
    WHO_Q.map((t, i) => q(`who${i + 1}`, `${i + 1}. ${t}`, WHO_OPTS))),
  form('epds-perinatal-depression', 'Edinburgh Postnatal Depression Scale', 'EPDS (10 items, 0–30). Cox, J.L., Holden, J.M., and Sagovsky, R. 1987. British Journal of Psychiatry 150:782-786.',
    'Please choose the answer that comes closest to how you have felt in the past 7 days, not just how you feel today.',
    EPDS_Q.map(([t, o], i) => q(`epds${i + 1}`, `${i + 1}. ${t}`, o))),
  form('nprs-pain-rating', 'Pain Rating (0–10)', 'Numeric pain rating scale.',
    'Choose the number that best describes your pain.',
    [{ id: 'pain_location', type: 'text', label: 'Where is the pain?' },
      q('nprs', 'Your pain right now', ZERO_TEN('No pain', 'Worst pain imaginable')),
      { id: 'pain_notes', type: 'textarea', label: 'Anything that makes it better or worse?' }]),
  form('psfs-functional-scale', 'Patient-Specific Functional Scale', 'PSFS: three activities you find hard because of your problem, each rated 0–10.',
    'Name up to three important activities that you are unable to do, or have difficulty doing, because of your problem. Rate how able you are to do each one today.',
    [1, 2, 3].flatMap((n) => [
      { id: `psfs${n}_activity`, type: 'text', label: `Activity ${n}`, required: true },
      q(`psfs${n}`, `How able are you to do activity ${n} today?`, ZERO_TEN('Unable to perform the activity', 'Able to perform it at the level before the problem')),
    ])),
];

module.exports = { MEASURES, FORMS };
