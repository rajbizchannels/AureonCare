/**
 * Medication monitoring (psychiatry): a plan per patient and protocol, results entered against it,
 * and the alerts that follow — a red or amber result, a check that is overdue, or one due soon.
 * Weight, waist and blood pressure recorded as vitals count as those checks.
 * Protocols and default bands: services/medMonitoringProtocols.js.
 */
const P = require('./medMonitoringProtocols');
const { withTenant, assertSchema } = require('../db/tenantClient');

const err = (status, message) => Object.assign(new Error(message), { statusCode: status });
const iso = (d) => (d instanceof Date ? d.toISOString().slice(0, 10) : String(d || '').slice(0, 10));
const today = () => new Date().toISOString().slice(0, 10);
const addDays = (d, n) => new Date(new Date(`${iso(d)}T00:00:00Z`).getTime() + n * 86400000).toISOString().slice(0, 10);
const UUID = /^[0-9a-f-]{36}$/i;
const SOON_DAYS = 7;

function protocolOf(code) {
  const p = P.PROTOCOLS[code];
  if (!p) throw err(400, 'Unknown monitoring protocol.');
  return p;
}

function validThresholds(t) {
  if (t == null) return {};
  if (typeof t !== 'object' || Array.isArray(t)) throw err(400, 'Thresholds must be an object.');
  const out = {};
  for (const [code, b] of Object.entries(t)) {
    if (!P.TESTS[code] || typeof b !== 'object' || !b) continue;
    out[code] = {};
    for (const k of ['amberLow', 'redLow', 'amberHigh', 'redHigh']) {
      if (b[k] === null || b[k] === '') continue;
      if (b[k] !== undefined) {
        const n = Number(b[k]);
        if (!Number.isFinite(n)) throw err(400, `Threshold ${code}.${k} must be a number.`);
        out[code][k] = n;
      }
    }
  }
  return out;
}

/** Vitals readings that count as monitoring checks: { weight: [{taken_on, value}], ... } newest first. */
async function vitalsReadings(db, patientId) {
  const { rows } = await db.query(
    `SELECT measured_at, weight_kg, waist_cm, systolic, diastolic FROM vitals
      WHERE patient_id = $1 AND voided_at IS NULL ORDER BY measured_at DESC LIMIT 200`, [patientId]).catch((e) => {
    if (e.code === '42P01') return { rows: [] }; throw e;
  });
  const out = {};
  for (const t of Object.values(P.TESTS).filter((x) => x.vitals)) {
    out[t.code] = rows.filter((r) => r[t.vitals] != null).map((r) => ({
      taken_on: iso(r.measured_at), value: Number(r[t.vitals]), source: 'vitals',
      value_text: t.code === 'bp' && r.diastolic != null ? `${r.systolic}/${r.diastolic}` : null,
    }));
  }
  return out;
}

/** One plan with, per test, its latest result, flag, next due date and state. */
function describePlan(plan, results, vitals, on = today()) {
  const protocol = P.PROTOCOLS[plan.protocol];
  if (!protocol) return { ...plan, protocolLabel: plan.protocol, tests: [], alerts: [] };
  const tests = protocol.tests.map((test) => {
    const own = results.filter((r) => r.test_code === test.code);
    const fromVitals = (vitals[test.code] || []).filter((v) => v.taken_on >= iso(plan.started_on) || own.length === 0);
    const all = [...own.map((r) => ({ ...r, taken_on: iso(r.taken_on), source: 'result' })), ...fromVitals]
      .sort((a, b) => (a.taken_on < b.taken_on ? 1 : a.taken_on > b.taken_on ? -1 : 0));
    const latest = all[0] || null;
    const firstValue = all.length ? all[all.length - 1].value : null;
    let flag = 'normal'; let reason = null;
    if (latest && latest.source === 'result') { flag = latest.flag; reason = latest.flag_reason; }
    else if (latest) ({ flag, reason } = P.evaluate(test, latest.value, plan.thresholds, firstValue));
    const due = plan.status === 'active' ? P.nextDue(test, plan.started_on, latest && latest.taken_on) : null;
    let state = 'ok';
    if (due && !test.optional) {
      if (due < on) state = 'overdue';
      else if (due <= addDays(on, SOON_DAYS)) state = 'due_soon';
    }
    return {
      code: test.code, label: test.label, unit: test.unit, text: !!test.text, optional: !!test.optional, critical: !!test.critical,
      note: test.note || null, target: test.target || null, bands: P.bandsFor(test, plan.thresholds),
      latest: latest ? { id: latest.id || null, taken_on: latest.taken_on, value: latest.value != null ? Number(latest.value) : null, value_text: latest.value_text || null, source: latest.source, acknowledged: !!latest.acknowledged_at } : null,
      flag, reason, due, state,
      history: all.slice(0, 12).map((r) => ({ id: r.id || null, taken_on: r.taken_on, value: r.value != null ? Number(r.value) : null, value_text: r.value_text || null, flag: r.flag || null, source: r.source })),
    };
  });
  const alerts = [];
  for (const t of tests) {
    if (t.latest && t.flag === 'red' && !(t.latest.source === 'result' && t.latest.acknowledged)) {
      alerts.push({ level: 'red', test: t.code, message: `${t.label}: ${t.latest.value_text || t.latest.value} ${t.unit} on ${t.latest.taken_on} — ${t.reason || 'outside the safe range'}` });
    } else if (t.latest && t.flag === 'amber' && !(t.latest.source === 'result' && t.latest.acknowledged)) {
      alerts.push({ level: 'amber', test: t.code, message: `${t.label}: ${t.latest.value_text || t.latest.value} ${t.unit} on ${t.latest.taken_on} — ${t.reason}` });
    }
    if (t.state === 'overdue') alerts.push({ level: t.critical ? 'red' : 'amber', test: t.code, message: `${t.label} overdue since ${t.due}` });
    else if (t.state === 'due_soon') alerts.push({ level: 'info', test: t.code, message: `${t.label} due ${t.due}` });
  }
  const order = { red: 0, amber: 1, info: 2 };
  alerts.sort((a, b) => order[a.level] - order[b.level]);
  return {
    id: plan.id, patient_id: plan.patient_id, protocol: plan.protocol, protocolLabel: protocol.label, summary: protocol.summary,
    medication_name: plan.medication_name, prescription_id: plan.prescription_id, started_on: iso(plan.started_on), status: plan.status,
    notes: plan.notes, thresholds: plan.thresholds || {}, tests, alerts,
  };
}

async function forPatient(db, patientId, { includeStopped = false } = {}) {
  if (!UUID.test(String(patientId))) throw err(400, 'Invalid patient id.');
  const { rows: plans } = await db.query(
    `SELECT * FROM med_monitoring_plans WHERE patient_id = $1 ${includeStopped ? '' : "AND status <> 'stopped'"} ORDER BY created_at`, [patientId]);
  if (!plans.length) return [];
  const { rows: results } = await db.query(
    'SELECT * FROM med_monitoring_results WHERE patient_id = $1 AND voided_at IS NULL ORDER BY taken_on DESC, created_at DESC', [patientId]);
  const vitals = await vitalsReadings(db, patientId);
  return plans.map((p) => describePlan(p, results.filter((r) => String(r.plan_id) === String(p.id)), vitals));
}

async function startPlan(db, patientId, b, userId) {
  if (!UUID.test(String(patientId))) throw err(400, 'Invalid patient id.');
  protocolOf(b.protocol);
  const { rows: [pt] } = await db.query('SELECT id FROM patients WHERE id = $1', [patientId]);
  if (!pt) throw err(404, 'Patient not found');
  const started = b.started_on ? iso(b.started_on) : today();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(started)) throw err(400, 'Start date must be YYYY-MM-DD.');
  try {
    const { rows: [plan] } = await db.query(
      `INSERT INTO med_monitoring_plans (patient_id, protocol, medication_name, prescription_id, started_on, thresholds, notes, provider_id, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING *`,
      [patientId, b.protocol, (b.medication_name || '').slice(0, 200) || null, UUID.test(String(b.prescription_id || '')) ? b.prescription_id : null,
        started, JSON.stringify(validThresholds(b.thresholds)), b.notes || null, UUID.test(String(b.provider_id || '')) ? b.provider_id : null, userId || null]);
    return plan;
  } catch (e) {
    if (e.code === '23505') throw err(409, 'This patient already has an active plan for that protocol.');
    throw e;
  }
}

async function updatePlan(db, id, b) {
  if (!UUID.test(String(id))) throw err(400, 'Invalid plan id.');
  const sets = []; const vals = [];
  const add = (col, v) => { vals.push(v); sets.push(`${col} = $${vals.length}`); };
  if (b.status !== undefined) {
    if (!['active', 'paused', 'stopped'].includes(b.status)) throw err(400, 'Status must be active, paused or stopped.');
    add('status', b.status);
    if (b.status === 'stopped') sets.push('stopped_at = now()');
  }
  if (b.notes !== undefined) add('notes', b.notes || null);
  if (b.started_on !== undefined) { if (!/^\d{4}-\d{2}-\d{2}$/.test(String(b.started_on))) throw err(400, 'Start date must be YYYY-MM-DD.'); add('started_on', b.started_on); }
  if (b.thresholds !== undefined) add('thresholds', JSON.stringify(validThresholds(b.thresholds)));
  if (b.medication_name !== undefined) add('medication_name', String(b.medication_name || '').slice(0, 200) || null);
  if (!sets.length) throw err(400, 'Nothing to change.');
  vals.push(id);
  const { rows: [p] } = await db.query(`UPDATE med_monitoring_plans SET ${sets.join(', ')}, updated_at = now() WHERE id = $${vals.length} RETURNING *`, vals);
  if (!p) throw err(404, 'Plan not found');
  return p;
}

async function addResult(db, planId, b, userId) {
  if (!UUID.test(String(planId))) throw err(400, 'Invalid plan id.');
  const { rows: [plan] } = await db.query('SELECT * FROM med_monitoring_plans WHERE id = $1', [planId]);
  if (!plan) throw err(404, 'Plan not found');
  const protocol = protocolOf(plan.protocol);
  const test = protocol.tests.find((t) => t.code === b.test_code);
  if (!test) throw err(400, `${protocol.label} monitoring has no check "${b.test_code}".`);
  const takenOn = b.taken_on ? iso(b.taken_on) : today();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(takenOn) || takenOn > today()) throw err(400, 'The date must be today or earlier (YYYY-MM-DD).');
  let value = null; let valueText = null;
  if (test.text) {
    valueText = String(b.value_text || b.value || '').trim().slice(0, 200);
    if (!valueText) throw err(400, 'Enter the result.');
  } else {
    if (b.value === undefined || b.value === null || b.value === '' || !Number.isFinite(Number(b.value))) throw err(400, 'Enter the result as a number.');
    value = Number(b.value);
    if (Math.abs(value) >= 1e9) throw err(400, 'That value is out of range.');
    if (b.value_text) valueText = String(b.value_text).slice(0, 200);
  }
  let first = null;
  if (test.changePct) {
    const { rows: [f] } = await db.query(
      'SELECT value FROM med_monitoring_results WHERE plan_id = $1 AND test_code = $2 AND voided_at IS NULL AND value IS NOT NULL ORDER BY taken_on, created_at LIMIT 1', [planId, test.code]);
    if (f) first = Number(f.value);
    else {
      const v = (await vitalsReadings(db, plan.patient_id))[test.code] || [];
      if (v.length) first = v[v.length - 1].value;
    }
  }
  const { flag, reason } = P.evaluate(test, value, plan.thresholds, first);
  const { rows: [r] } = await db.query(
    `INSERT INTO med_monitoring_results (plan_id, patient_id, test_code, value, value_text, unit, taken_on, flag, flag_reason, note, lab_order_id, entered_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) RETURNING *`,
    [planId, plan.patient_id, test.code, value, valueText, test.unit || null, takenOn, flag, reason, b.note || null,
      UUID.test(String(b.lab_order_id || '')) ? b.lab_order_id : null, userId || null]);
  return { ...r, plan };
}

async function voidResult(db, id) {
  if (!UUID.test(String(id))) throw err(400, 'Invalid result id.');
  const { rowCount } = await db.query('UPDATE med_monitoring_results SET voided_at = now() WHERE id = $1 AND voided_at IS NULL', [id]);
  if (!rowCount) throw err(404, 'Result not found');
}

async function acknowledge(db, id, userId) {
  if (!UUID.test(String(id))) throw err(400, 'Invalid result id.');
  const { rows: [r] } = await db.query(
    'UPDATE med_monitoring_results SET acknowledged_by = $2, acknowledged_at = now() WHERE id = $1 AND voided_at IS NULL RETURNING *', [id, userId || null]);
  if (!r) throw err(404, 'Result not found');
  return r;
}

/** Practice-wide: every active plan with at least one alert, worst first. */
async function alerts(db, { levels = ['red', 'amber', 'info'] } = {}) {
  const { rows: plans } = await db.query(
    `SELECT m.*, p.first_name, p.last_name, p.mrn FROM med_monitoring_plans m JOIN patients p ON p.id = m.patient_id
      WHERE m.status = 'active' ORDER BY m.started_on`);
  if (!plans.length) return [];
  const ids = [...new Set(plans.map((p) => String(p.patient_id)))];
  const { rows: results } = await db.query(
    'SELECT * FROM med_monitoring_results WHERE patient_id = ANY($1::uuid[]) AND voided_at IS NULL ORDER BY taken_on DESC, created_at DESC', [ids]);
  const vitalsBy = {};
  for (const id of ids) vitalsBy[id] = await vitalsReadings(db, id);
  const out = [];
  for (const p of plans) {
    const d = describePlan(p, results.filter((r) => String(r.plan_id) === String(p.id)), vitalsBy[String(p.patient_id)]);
    const a = d.alerts.filter((x) => levels.includes(x.level));
    if (a.length) out.push({ plan_id: p.id, patient_id: p.patient_id, patient: `${p.first_name || ''} ${p.last_name || ''}`.trim(), mrn: p.mrn, protocol: d.protocolLabel, medication_name: p.medication_name, alerts: a, worst: a[0].level });
  }
  const order = { red: 0, amber: 1, info: 2 };
  return out.sort((a, b) => order[a.worst] - order[b.worst]);
}

/**
 * Called after a prescription is saved: starts monitoring for a medicine that needs it, unless an
 * active plan for that protocol exists. Returns the plans it started (possibly none).
 */
async function autoStart(db, { patientId, medicationName, prescriptionId, providerId }, userId) {
  const started = [];
  for (const code of P.protocolsForMedication(medicationName)) {
    const { rows: [existing] } = await db.query("SELECT id FROM med_monitoring_plans WHERE patient_id = $1 AND protocol = $2 AND status <> 'stopped'", [patientId, code]);
    if (existing) continue;
    try {
      const plan = await startPlan(db, patientId, { protocol: code, medication_name: medicationName, prescription_id: prescriptionId, provider_id: providerId }, userId);
      started.push({ id: plan.id, protocol: code, label: P.PROTOCOLS[code].label });
    } catch (e) { if (e.statusCode !== 409) throw e; }
  }
  return started;
}

/** Overdue checks and unacknowledged red results not yet reported, grouped by the user who started the plan. */
async function pendingNotices(db) {
  const list = await alerts(db, { levels: ['red', 'amber'] });
  if (!list.length) return [];
  const { rows: plans } = await db.query("SELECT id, created_by, reminders FROM med_monitoring_plans WHERE status = 'active'");
  const meta = new Map(plans.map((p) => [String(p.id), p]));
  const out = [];
  for (const item of list) {
    const m = meta.get(String(item.plan_id));
    if (!m || !m.created_by) continue;
    const sent = m.reminders || {};
    const fresh = item.alerts.filter((a) => (a.level === 'red' || /overdue/.test(a.message)) && sent[a.test] !== a.message);
    if (fresh.length) out.push({ ...item, to_user: m.created_by, fresh, reminders: sent });
  }
  return out;
}

/** The daily job: email each prescriber the new overdue checks and red results on their patients. */
async function runReminders(pool) {
  const { rows } = await pool.query("SELECT practice_id, schema_name FROM control.tenants WHERE status = 'active'");
  const { practiceFeatures } = require('./clinicalFeatures');
  const N = require('./notificationService');
  let practices = 0; let sent = 0;
  for (const t of rows) {
    try { assertSchema(t.schema_name); } catch { continue; }
    try {
      const f = await practiceFeatures(pool, t.practice_id);
      if (!f.medicationMonitoring) continue;
      const out = await withTenant(pool, t.schema_name, async (db) => {
        const items = await pendingNotices(db);
        const byUser = new Map();
        for (const it of items) { const k = String(it.to_user); if (!byUser.has(k)) byUser.set(k, []); byUser.get(k).push(it); }
        let n = 0;
        for (const [userId, its] of byUser) {
          const { rows: [u] } = await pool.query('SELECT email, first_name FROM public.users WHERE id::text = $1', [userId]);
          if (!u || !u.email) continue;
          const base = (process.env.FRONTEND_URL || '').split(',')[0].trim().replace(/\/+$/, '');
          // No names or results in the email: it says how many patients need attention, and links to the app.
          const reds = its.filter((i) => i.fresh.some((a) => a.level === 'red')).length;
          const html = N.buildEmailHtml('Medication monitoring needs attention', '#b91c1c', `Hello ${N.escapeHtml(u.first_name || '')},`,
            `${its.length} patient${its.length === 1 ? '' : 's'} on your monitoring list ${its.length === 1 ? 'has' : 'have'} an overdue check or a result outside range${reds ? ` (${reds} flagged red)` : ''}. Open AureonCare to review them.`,
            [], base ? N.emailButton('Open monitoring', `${base}/`) : '');
          const r = await N.sendEmail(u.email, 'Medication monitoring needs attention', html);
          if (r && r.sent === false) continue;
          n += 1;
          for (const it of its) {
            const next = { ...it.reminders };
            for (const a of it.fresh) next[a.test] = a.message;
            await db.query('UPDATE med_monitoring_plans SET reminders = $2 WHERE id = $1', [it.plan_id, JSON.stringify(next)]);
          }
        }
        return n;
      });
      practices += 1; sent += out;
    } catch (e) { if (e.code !== '42P01') console.error('[med-monitoring] practice failed:', e.message); }
  }
  return { practices, sent };
}

module.exports = { forPatient, startPlan, updatePlan, addResult, voidResult, acknowledge, alerts, autoStart, describePlan, pendingNotices, runReminders, validThresholds };
