// Builds v2 of three specialty packs from v1 plus new forms (December 2026):
//   psychiatry v2            + PHQ-9 and GAD-7 (from behavioural health) + DAP, BIRP and therapy SOAP progress notes
//   behavioral_health v2     + DAP, BIRP and therapy SOAP progress notes
//   complementary_medicine v2 + TCM intake, TCM follow-up, homeopathic case-taking, homeopathic follow-up
// Usage: node backend/scripts/pack-additions/2026-12-forms.js   (writes the *.v2.json files)
// A new version, not an edit of v1: clinical approval is attached to (code, version).
const fs = require('fs');
const path = require('path');
const DIR = path.join(__dirname, '..', '..', 'data', 'specialty-packs');
const read = (code, v = 1) => JSON.parse(fs.readFileSync(path.join(DIR, `${code}.v${v}.json`), 'utf8'));

const base = [
  { id: 'patient_name', type: 'text', label: 'Patient Name', required: true },
  { id: 'session_date', type: 'date', label: 'Session date', required: true },
];
const sessionMeta = [
  { id: 'session_type', type: 'select', label: 'Session type', options: ['Individual', 'Couples', 'Family', 'Group', 'Video', 'Telephone'] },
  { id: 'duration_minutes', type: 'number', label: 'Duration (minutes)' },
];
const risk = [
  { id: 'risk_level', type: 'select', label: 'Risk to self or others today', required: true, options: ['None identified', 'Low', 'Moderate — safety plan reviewed', 'High — escalated per protocol'] },
  { id: 'risk_notes', type: 'textarea', label: 'Risk notes and actions taken' },
];
const close = [
  { id: 'next_session', type: 'date', label: 'Next session' },
  { id: 'clinician_signature', type: 'signature', label: 'Clinician signature', required: true },
];
const progressNote = (slug, name, description, sections) => ({
  slug, name, description,
  templateType: 'clinical', categorySlug: 'behavioral_health', version: '1.0', subcategory: 'Progress Notes',
  languages: ['en'], tags: ['progress note', 'therapy', slug.split('-')[0].toUpperCase()], complianceTags: ['HIPAA'],
  requireSignature: true,
  fields: [
    ...base, ...sessionMeta,
    { id: 'note_scope', type: 'paragraph', label: 'This progress note joins the clinical record and is visible to the care team. Keep private process notes in Psychotherapy Notes instead.' },
    ...sections.flatMap(([id, heading, label, required]) => [
      { id: `heading_${id}`, type: 'heading', label: heading },
      { id, type: 'textarea', label, required: Boolean(required) },
    ]),
    ...risk, ...close,
  ],
});
const THERAPY_NOTES = [
  progressNote('dap-progress-note', 'DAP Progress Note', 'Data, Assessment, Plan progress note for a therapy session.', [
    ['data', 'Data', 'What the client reported and what you observed (themes, mood, behaviour, measures).', true],
    ['assessment', 'Assessment', 'Your clinical interpretation: progress toward goals, formulation, response to interventions.', true],
    ['plan', 'Plan', 'Next steps: interventions, homework, referrals, frequency of sessions.', true],
  ]),
  progressNote('birp-progress-note', 'BIRP Progress Note', 'Behaviour, Intervention, Response, Plan progress note for a therapy session.', [
    ['behaviour', 'Behaviour', 'Presentation and behaviour observed, and the client’s report.', true],
    ['intervention', 'Intervention', 'Interventions used this session (e.g. CBT restructuring, exposure, motivational interviewing).', true],
    ['response', 'Response', 'How the client responded to the interventions.', true],
    ['plan', 'Plan', 'Plan for the next session and between sessions.', true],
  ]),
  {
    ...progressNote('therapy-soap-note', 'Therapy SOAP Note', 'Subjective, Objective, Assessment, Plan note for a therapy session, with a brief mental state observation.', [
      ['subjective', 'Subjective', 'Client’s own account: concerns, mood, events since the last session.', true],
      ['objective', 'Objective', 'Observations, measures completed (e.g. PHQ-9, GAD-7) and other objective findings.', true],
      ['assessment', 'Assessment', 'Clinical assessment and progress toward treatment goals.', true],
      ['plan', 'Plan', 'Interventions, homework, referrals and next steps.', true],
    ]),
  },
];
// Mental state observation on the SOAP note.
THERAPY_NOTES[2].fields.splice(THERAPY_NOTES[2].fields.findIndex((f) => f.id === 'heading_assessment'), 0,
  { id: 'mse_observed', type: 'checkboxes', label: 'Mental state — notable observations', options: ['Appearance', 'Behaviour', 'Speech', 'Mood', 'Affect', 'Thought form', 'Thought content', 'Perception', 'Cognition', 'Insight', 'Judgement'] });

const TCM_TONGUE = [
  { id: 'heading_tongue', type: 'heading', label: 'Tongue' },
  { id: 'tongue_body_colour', type: 'select', label: 'Body colour', options: ['Pale', 'Pale red (normal)', 'Red', 'Deep red', 'Purple', 'Bluish'] },
  { id: 'tongue_shape', type: 'checkboxes', label: 'Shape', options: ['Swollen', 'Thin', 'Tooth-marked', 'Cracked', 'Stiff', 'Deviated', 'Trembling'] },
  { id: 'tongue_coating', type: 'select', label: 'Coating', options: ['Thin white (normal)', 'Thick white', 'Yellow', 'Grey / black', 'Peeled / no coating', 'Greasy'] },
  { id: 'tongue_notes', type: 'textarea', label: 'Tongue notes (moisture, areas, sublingual veins)' },
];
const TCM_PULSE = [
  { id: 'heading_pulse', type: 'heading', label: 'Pulse' },
  { id: 'pulse_rate', type: 'number', label: 'Rate (beats per minute)' },
  { id: 'pulse_qualities', type: 'checkboxes', label: 'Qualities', options: ['Floating', 'Deep', 'Slow', 'Rapid', 'Empty', 'Full', 'Slippery', 'Choppy', 'Wiry', 'Tight', 'Thready', 'Weak'] },
  { id: 'pulse_positions', type: 'textarea', label: 'By position (left / right; cun, guan, chi)' },
];
const TCM_TREATMENT = [
  { id: 'heading_pattern', type: 'heading', label: 'Pattern and treatment' },
  { id: 'pattern_differentiation', type: 'textarea', label: 'Pattern differentiation', required: true },
  { id: 'treatment_principle', type: 'textarea', label: 'Treatment principle' },
  { id: 'acupuncture_points', type: 'textarea', label: 'Acupuncture points used' },
  { id: 'adjunct_techniques', type: 'checkboxes', label: 'Other techniques', options: ['Moxibustion', 'Cupping', 'Gua sha', 'Electro-acupuncture', 'Tui na'] },
  { id: 'herbal_formula', type: 'textarea', label: 'Herbal formula (herbs, amounts, preparation)' },
  { id: 'advice', type: 'textarea', label: 'Diet and lifestyle advice' },
];
const INTEGRATIVE = (slug, name, description, fields) => ({
  slug, name, description, templateType: 'clinical', categorySlug: 'complementary_medicine', version: '1.0', subcategory: name,
  languages: ['en'], tags: ['complementary'], complianceTags: [], requireSignature: true, fields,
});
const sig = [{ id: 'practitioner_signature', type: 'signature', label: 'Practitioner signature', required: true }];
const COMPLEMENTARY = [
  INTEGRATIVE('tcm-intake', 'TCM Intake', 'Traditional Chinese medicine first consultation: complaint, the ten questions, tongue, pulse, pattern and treatment.', [
    ...base,
    { id: 'chief_complaint', type: 'textarea', label: 'Main complaint and its history', required: true },
    { id: 'heading_ten_questions', type: 'heading', label: 'Ten questions' },
    { id: 'hot_cold', type: 'select', label: 'Hot / cold', options: ['Feels cold easily', 'Feels hot easily', 'Alternating', 'Neither'] },
    { id: 'sweating', type: 'select', label: 'Sweating', options: ['Normal', 'Spontaneous daytime', 'Night sweats', 'Little or none'] },
    { id: 'appetite_thirst', type: 'textarea', label: 'Appetite, thirst and taste' },
    { id: 'digestion_stools', type: 'textarea', label: 'Digestion, stools and urine' },
    { id: 'sleep', type: 'select', label: 'Sleep', options: ['Sound', 'Difficulty falling asleep', 'Waking in the night', 'Dream-disturbed', 'Waking early'] },
    { id: 'pain', type: 'textarea', label: 'Pain: location, character, what makes it better or worse' },
    { id: 'energy_emotions', type: 'textarea', label: 'Energy and emotions' },
    { id: 'gynae', type: 'textarea', label: 'Menstruation / gynaecological history (if relevant)' },
    ...TCM_TONGUE, ...TCM_PULSE, ...TCM_TREATMENT, ...sig,
  ]),
  INTEGRATIVE('tcm-follow-up', 'TCM Follow-up', 'Traditional Chinese medicine follow-up: change since last visit, tongue, pulse and treatment.', [
    ...base,
    { id: 'change_since_last', type: 'select', label: 'Since the last treatment', required: true, options: ['Much better', 'Better', 'No change', 'Worse', 'New complaint'] },
    { id: 'progress_notes', type: 'textarea', label: 'Progress and new symptoms' },
    ...TCM_TONGUE, ...TCM_PULSE, ...TCM_TREATMENT, ...sig,
  ]),
  INTEGRATIVE('homeopathic-case-taking', 'Homeopathic Case-taking', 'First homeopathic consultation: presenting complaint, modalities, generals, mind and emotions, and the remedy given.', [
    ...base,
    { id: 'presenting_complaint', type: 'textarea', label: 'Presenting complaint, in the client’s own words', required: true },
    { id: 'onset', type: 'textarea', label: 'Onset and what preceded it' },
    { id: 'modalities_better', type: 'textarea', label: 'Better for (time, temperature, position, motion, food…)' },
    { id: 'modalities_worse', type: 'textarea', label: 'Worse for' },
    { id: 'heading_generals', type: 'heading', label: 'Generals' },
    { id: 'thermal', type: 'select', label: 'Thermal state', options: ['Chilly', 'Warm-blooded', 'Variable'] },
    { id: 'food_desires', type: 'textarea', label: 'Food desires and aversions' },
    { id: 'thirst', type: 'select', label: 'Thirst', options: ['Thirsty, large amounts', 'Thirsty, small sips', 'Thirstless'] },
    { id: 'sleep_dreams', type: 'textarea', label: 'Sleep, position and dreams' },
    { id: 'mind_emotions', type: 'textarea', label: 'Mind and emotions' },
    { id: 'heading_prescription', type: 'heading', label: 'Remedy' },
    { id: 'remedy', type: 'text', label: 'Remedy', required: true },
    { id: 'potency', type: 'select', label: 'Potency', required: true, options: ['6C', '12C', '30C', '200C', '1M', '10M', 'LM1', 'LM2', 'LM3', 'Other'] },
    { id: 'dosing', type: 'text', label: 'Dosing and repetition' },
    { id: 'rationale', type: 'textarea', label: 'Reasoning for the prescription' },
    { id: 'conventional_care', type: 'paragraph', label: 'Remind the client not to stop prescribed medicines and to see their doctor for anything new, severe or worsening.' },
    ...sig,
  ]),
  INTEGRATIVE('homeopathic-follow-up', 'Homeopathic Follow-up', 'Homeopathic follow-up: response to the remedy and the next prescription.', [
    ...base,
    { id: 'previous_remedy', type: 'text', label: 'Remedy and potency last given' },
    { id: 'response', type: 'select', label: 'Response', required: true, options: ['Improved', 'Initial aggravation, then improved', 'No change', 'Worse', 'New symptoms appeared'] },
    { id: 'response_notes', type: 'textarea', label: 'What changed' },
    { id: 'decision', type: 'select', label: 'Decision', options: ['Wait and watch', 'Repeat the remedy', 'Change potency', 'Change remedy', 'Refer to doctor'] },
    { id: 'remedy', type: 'text', label: 'Remedy now given' },
    { id: 'potency', type: 'select', label: 'Potency', options: ['6C', '12C', '30C', '200C', '1M', '10M', 'LM1', 'LM2', 'LM3', 'Other'] },
    { id: 'dosing', type: 'text', label: 'Dosing and repetition' },
    ...sig,
  ]),
];

function v2(code, extra, note) {
  const p = read(code);
  const have = new Set(p.formTemplates.map((f) => f.slug));
  const out = { ...p, version: 2, formTemplates: [...p.formTemplates, ...extra.filter((f) => !have.has(f.slug))] };
  if (note && typeof out.description === 'string') out.description = out.description;
  fs.writeFileSync(path.join(DIR, `${code}.v2.json`), `${JSON.stringify(out, null, 2)}\n`);
  console.log(`${code}.v2.json  forms: ${out.formTemplates.map((f) => f.slug).join(', ')}`);
}
const bh = read('behavioral_health');
const questionnaires = bh.formTemplates.filter((f) => ['phq9-depression-screening', 'gad7-anxiety-screening'].includes(f.slug));
v2('psychiatry', [...questionnaires, ...THERAPY_NOTES]);
v2('behavioral_health', THERAPY_NOTES);
v2('complementary_medicine', COMPLEMENTARY);
