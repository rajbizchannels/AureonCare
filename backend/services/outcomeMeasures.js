// Scored outcome measures (migration 112): PHQ-9 and GAD-7, from the practice's form submissions.
//
// The forms come from the behavioural-health pack (slugs phq9-depression-screening,
// gad7-anxiety-screening). Each item is answered 0–3 ("0 – Not at all" … "3 – Nearly every day").
// Bands are the published ones (Kroenke 2001; Spitzer 2006). A total is only given when every
// item is answered — a partly answered questionnaire is kept, marked incomplete, never guessed.
// PHQ-9 item 9 (thoughts of self-harm) above 0 raises a risk flag whatever the total.

const MEASURES = {
  'PHQ-9': {
    label: 'PHQ-9 (depression)',
    slugs: ['phq9-depression-screening', 'phq-9', 'phq9'],
    items: ['phq1', 'phq2', 'phq3', 'phq4', 'phq5', 'phq6', 'phq7', 'phq8', 'phq9'],
    max: 27,
    bands: [[0, 4, 'Minimal'], [5, 9, 'Mild'], [10, 14, 'Moderate'], [15, 19, 'Moderately severe'], [20, 27, 'Severe']],
    riskItem: 'phq9',
    remission: 5,       // total below this
  },
  'GAD-7': {
    label: 'GAD-7 (anxiety)',
    slugs: ['gad7-anxiety-screening', 'gad-7', 'gad7'],
    items: ['gad1', 'gad2', 'gad3', 'gad4', 'gad5', 'gad6', 'gad7'],
    max: 21,
    bands: [[0, 4, 'Minimal'], [5, 9, 'Mild'], [10, 14, 'Moderate'], [15, 21, 'Severe']],
    riskItem: null,
    remission: 5,
  },
};
const ALL_SLUGS = Object.values(MEASURES).flatMap((m) => m.slugs);

/** "2 – More than half the days" / 2 / "2" → 2; anything else → null. */
function itemValue(v) {
  if (typeof v === 'number') return Number.isInteger(v) && v >= 0 && v <= 3 ? v : null;
  const m = /^\s*([0-3])(?:\s|$|[–—-])/.exec(String(v == null ? '' : v));
  return m ? Number(m[1]) : null;
}

const measureForSlug = (slug) => Object.keys(MEASURES).find((k) => MEASURES[k].slugs.includes(String(slug || '').toLowerCase())) || null;

/** Scores one questionnaire's answers. */
function score(measure, answers = {}) {
  const def = MEASURES[measure];
  if (!def) throw new Error(`Unknown measure ${measure}`);
  const values = def.items.map((id) => itemValue(answers[id]));
  const answered = values.filter((v) => v !== null).length;
  const complete = answered === def.items.length;
  const total = complete ? values.reduce((a, b) => a + b, 0) : null;
  const band = total == null ? null : def.bands.find(([lo, hi]) => total >= lo && total <= hi);
  const riskValue = def.riskItem ? itemValue(answers[def.riskItem]) : null;
  return {
    measure, total, max: def.max, severity: band ? band[2] : null,
    itemScores: values.map((v) => (v === null ? -1 : v)), answered, complete,
    riskFlag: Boolean(riskValue && riskValue > 0),
  };
}

/** Score (or re-score) one form submission and store it. Returns the stored row or null. */
async function scoreSubmission(db, submission, slug) {
  const measure = measureForSlug(slug);
  if (!measure || !submission || !submission.patient_id) return null;
  const s = score(measure, submission.form_data || {});
  const { rows: [row] } = await db.query(
    `INSERT INTO outcome_scores (patient_id, submission_id, measure, total, severity, item_scores, answered, complete, risk_flag, administered_at, scored_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, now())
     ON CONFLICT (submission_id) DO UPDATE SET total = EXCLUDED.total, severity = EXCLUDED.severity, item_scores = EXCLUDED.item_scores,
       answered = EXCLUDED.answered, complete = EXCLUDED.complete, risk_flag = EXCLUDED.risk_flag, scored_at = now()
     RETURNING *`,
    [submission.patient_id, submission.id, measure, s.total, s.severity, s.itemScores, s.answered, s.complete, s.riskFlag,
      submission.submitted_at || submission.created_at || new Date()]);
  return row;
}

/** Scores the patient's PHQ-9 / GAD-7 submissions that have no score yet (or changed since). */
async function scorePending(db, patientId) {
  const { rows } = await db.query(
    `SELECT fs.*, ft.slug FROM form_submissions fs JOIN form_templates ft ON ft.id = fs.template_id
       LEFT JOIN outcome_scores os ON os.submission_id = fs.id
      WHERE fs.patient_id = $1 AND lower(ft.slug) = ANY($2::text[])
        AND (os.id IS NULL OR fs.updated_at > os.scored_at)
        AND COALESCE(fs.status, '') NOT IN ('draft', 'cancelled', 'voided')`, [patientId, ALL_SLUGS]);
  for (const r of rows) await scoreSubmission(db, r, r.slug);
  return rows.length;
}

/** The patient's scores per measure, oldest first, with change since the first and the latest status. */
async function history(db, patientId) {
  await scorePending(db, patientId);
  const { rows } = await db.query(
    `SELECT os.*, fs.status AS submission_status FROM outcome_scores os JOIN form_submissions fs ON fs.id = os.submission_id
      WHERE os.patient_id = $1 ORDER BY os.administered_at, os.scored_at`, [patientId]);
  return Object.keys(MEASURES).map((measure) => {
    const def = MEASURES[measure];
    const points = rows.filter((r) => r.measure === measure).map((r) => ({
      id: r.id, submissionId: r.submission_id, administeredAt: r.administered_at, total: r.total, max: def.max,
      severity: r.severity, complete: r.complete, answered: r.answered, riskFlag: r.risk_flag, itemScores: r.item_scores,
    }));
    const scored = points.filter((p) => p.total != null);
    const first = scored[0];
    const last = scored[scored.length - 1];
    const change = first && last && first !== last ? last.total - first.total : null;
    return {
      measure, label: def.label, max: def.max, bands: def.bands.map(([lo, hi, name]) => ({ from: lo, to: hi, name })),
      points,
      latest: last || null,
      change,
      // Conventional readings: response = at least 50% lower than the first score; remission = below 5.
      response: first && last && first.total > 0 && first !== last ? last.total <= first.total / 2 : null,
      remission: last ? last.total < def.remission : null,
      riskFlag: points.some((p) => p.riskFlag),
      latestRiskFlag: points.length ? points[points.length - 1].riskFlag : false,
    };
  });
}

/** After a form is saved: score it if it is a PHQ-9 / GAD-7 that has been submitted. Never throws. */
async function scoreIfMeasure(db, submission) {
  try {
    if (!submission || !submission.template_id || !submission.patient_id) return null;
    if (['draft', 'cancelled', 'voided'].includes(String(submission.status || ''))) return null;
    const { rows: [t] } = await db.query('SELECT slug FROM form_templates WHERE id = $1', [submission.template_id]);
    if (!t || !measureForSlug(t.slug)) return null;
    return await scoreSubmission(db, submission, t.slug);
  } catch (e) {
    console.error('[outcome-measures] scoring failed:', e.message);
    return null;
  }
}

module.exports = { scoreIfMeasure, MEASURES, ALL_SLUGS, itemValue, score, measureForSlug, scoreSubmission, scorePending, history };
