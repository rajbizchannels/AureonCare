// Vitals and body measures (migration 112), stored in metric units, with trends.
//
// Input may come in either unit system (weight kg|lb, height cm|in, temperature C|F, waist/hip
// cm|in, glucose mmol/L|mg/dL); everything is stored metric. BMI is never stored: it is worked out
// from each weight and the latest height measured on or before it.

const METRICS = {
  systolic: { label: 'Systolic BP', unit: 'mmHg', decimals: 0 },
  diastolic: { label: 'Diastolic BP', unit: 'mmHg', decimals: 0 },
  heart_rate: { label: 'Heart rate', unit: 'bpm', decimals: 0 },
  respiratory_rate: { label: 'Respiratory rate', unit: '/min', decimals: 0 },
  temperature_c: { label: 'Temperature', unit: '°C', decimals: 1 },
  spo2: { label: 'Oxygen saturation', unit: '%', decimals: 0 },
  weight_kg: { label: 'Weight', unit: 'kg', decimals: 1 },
  height_cm: { label: 'Height', unit: 'cm', decimals: 1 },
  bmi: { label: 'BMI', unit: 'kg/m²', decimals: 1, derived: true },
  waist_cm: { label: 'Waist', unit: 'cm', decimals: 1 },
  hip_cm: { label: 'Hip', unit: 'cm', decimals: 1 },
  waist_hip_ratio: { label: 'Waist-to-hip ratio', unit: '', decimals: 2, derived: true },
  body_fat_pct: { label: 'Body fat', unit: '%', decimals: 1 },
  blood_glucose_mmol: { label: 'Blood glucose', unit: 'mmol/L', decimals: 1 },
  pain_score: { label: 'Pain', unit: '/10', decimals: 0 },
};
const STORED = Object.keys(METRICS).filter((k) => !METRICS[k].derived);

const err = (status, message) => Object.assign(new Error(message), { statusCode: status });
const num = (v) => (v === '' || v == null ? null : Number(v));
const round = (v, d) => (v == null ? null : Math.round(v * 10 ** d) / 10 ** d);

/** Request body → stored (metric) values. Unknown units or non-numbers are refused. */
function normalise(b = {}) {
  const u = b.units || {};
  const out = {};
  const take = (key, value, conv) => {
    const n = num(value);
    if (n == null) return;
    if (!Number.isFinite(n)) throw err(400, `${METRICS[key] ? METRICS[key].label : key} must be a number.`);
    out[key] = conv ? conv(n) : n;
  };
  take('systolic', b.systolic); take('diastolic', b.diastolic);
  take('heart_rate', b.heart_rate ?? b.heartRate); take('respiratory_rate', b.respiratory_rate ?? b.respiratoryRate);
  take('spo2', b.spo2); take('body_fat_pct', b.body_fat_pct ?? b.bodyFatPct); take('pain_score', b.pain_score ?? b.painScore);
  const lb = (u.weight || '').toLowerCase() === 'lb';
  take('weight_kg', b.weight_kg ?? b.weight, lb ? (n) => n * 0.45359237 : null);
  const inch = (k) => ((u[k] || '').toLowerCase() === 'in' ? (n) => n * 2.54 : null);
  take('height_cm', b.height_cm ?? b.height, inch('height'));
  take('waist_cm', b.waist_cm ?? b.waist, inch('waist'));
  take('hip_cm', b.hip_cm ?? b.hip, inch('hip'));
  const f = (u.temperature || '').toUpperCase() === 'F';
  take('temperature_c', b.temperature_c ?? b.temperature, f ? (n) => (n - 32) * 5 / 9 : null);
  const mgdl = (u.glucose || '').toLowerCase() === 'mg/dl';
  take('blood_glucose_mmol', b.blood_glucose_mmol ?? b.glucose, mgdl ? (n) => n / 18.0156 : null);
  for (const k of ['systolic', 'diastolic', 'heart_rate', 'respiratory_rate', 'spo2', 'pain_score']) if (out[k] != null) out[k] = Math.round(out[k]);
  for (const k of ['weight_kg', 'blood_glucose_mmol']) if (out[k] != null) out[k] = round(out[k], 2);
  for (const k of ['height_cm', 'waist_cm', 'hip_cm', 'temperature_c', 'body_fat_pct']) if (out[k] != null) out[k] = round(out[k], 1);
  if (out.systolic != null && out.diastolic != null && out.diastolic >= out.systolic) throw err(400, 'Diastolic pressure must be lower than systolic.');
  if (!Object.keys(out).length) throw err(400, 'Record at least one measurement.');
  return out;
}

const bmiCategory = (b) => (b == null ? null : b < 18.5 ? 'Underweight' : b < 25 ? 'Healthy weight' : b < 30 ? 'Overweight' : 'Obesity');
// ACC/AHA 2017 categories.
function bpCategory(s, d) {
  if (s == null || d == null) return null;
  if (s >= 180 || d >= 120) return 'Hypertensive crisis';
  if (s >= 140 || d >= 90) return 'Stage 2 hypertension';
  if (s >= 130 || d >= 80) return 'Stage 1 hypertension';
  if (s >= 120) return 'Elevated';
  return 'Normal';
}

/** Adds bmi and waist_hip_ratio to each row (oldest first), using the latest height so far. */
function derive(rows) {
  let height = null;
  return rows.map((r) => {
    if (r.height_cm != null) height = Number(r.height_cm);
    const w = r.weight_kg != null ? Number(r.weight_kg) : null;
    const bmi = w != null && height ? round(w / ((height / 100) ** 2), 1) : null;
    const whr = r.waist_cm != null && r.hip_cm != null && Number(r.hip_cm) > 0 ? round(Number(r.waist_cm) / Number(r.hip_cm), 2) : null;
    return { ...r, bmi, waist_hip_ratio: whr };
  });
}

/**
 * Trends per metric over [from, to]: points, latest, first, change (absolute and %), min, max,
 * and a category for the latest BMI / blood pressure.
 */
async function trends(db, patientId, { metrics, from, to } = {}) {
  const wanted = (metrics && metrics.length ? metrics : Object.keys(METRICS)).filter((m) => METRICS[m]);
  // Everything up to `to`, so BMI can use a height measured before the window.
  const { rows } = await db.query(
    `SELECT * FROM vitals WHERE patient_id = $1 AND voided_at IS NULL AND ($2::timestamptz IS NULL OR measured_at <= $2)
      ORDER BY measured_at`, [patientId, to || null]);
  const all = derive(rows);
  const inWindow = all.filter((r) => !from || new Date(r.measured_at) >= new Date(from));
  const series = {};
  for (const m of wanted) {
    const def = METRICS[m];
    const points = inWindow.filter((r) => r[m] != null).map((r) => ({ at: r.measured_at, value: round(Number(r[m]), def.decimals), id: r.id }));
    if (!points.length) continue;
    const first = points[0]; const last = points[points.length - 1];
    const values = points.map((p) => p.value);
    series[m] = {
      metric: m, label: def.label, unit: def.unit, points,
      latest: last, first, count: points.length,
      change: points.length > 1 ? round(last.value - first.value, def.decimals) : null,
      changePct: points.length > 1 && first.value ? round(((last.value - first.value) / first.value) * 100, 1) : null,
      min: Math.min(...values), max: Math.max(...values),
    };
  }
  const latestBp = [...inWindow].reverse().find((r) => r.systolic != null && r.diastolic != null);
  const latestBmi = series.bmi ? series.bmi.latest.value : null;
  return {
    patientId, from: from || null, to: to || null, metrics: series,
    categories: {
      bmi: bmiCategory(latestBmi),
      bloodPressure: latestBp ? bpCategory(Number(latestBp.systolic), Number(latestBp.diastolic)) : null,
    },
  };
}

async function record(db, patientId, body, actorId) {
  const v = normalise(body);
  const at = body.measured_at || body.measuredAt || null;
  if (at && Number.isNaN(new Date(at).getTime())) throw err(400, 'measured_at is not a valid date/time.');
  if (at && new Date(at) > new Date(Date.now() + 5 * 60000)) throw err(400, 'measured_at cannot be in the future.');
  const cols = Object.keys(v);
  const { rows: [row] } = await db.query(
    `INSERT INTO vitals (patient_id, measured_at, ${cols.join(', ')}, notes, appointment_id, recorded_by, source)
     VALUES ($1, COALESCE($2::timestamptz, now()), ${cols.map((_, i) => `$${i + 3}`).join(', ')}, $${cols.length + 3}, $${cols.length + 4}, $${cols.length + 5}, $${cols.length + 6})
     RETURNING *`,
    [patientId, at, ...cols.map((c) => v[c]), body.notes || null, body.appointment_id || null, actorId || null,
      ['clinic', 'patient', 'device', 'import'].includes(body.source) ? body.source : 'clinic']);
  return derive([row])[0];
}

module.exports = { METRICS, STORED, normalise, derive, trends, record, bmiCategory, bpCategory };
