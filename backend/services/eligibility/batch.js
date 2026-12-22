/**
 * Overnight eligibility checks: every insured patient booked for the next day is checked with the
 * practice's clearinghouse before they arrive, so the front desk starts the day with a list of
 * problems (coverage ended, details missing) instead of finding out at the desk.
 *
 *   runBatch(ctx, { serviceDate, trigger, runBy, deadline })  one practice, one day → { run, totals }
 *   runAll(pool, { now })                                       every active practice (the daily job)
 *   listForDate(db, serviceDate)                                the day's appointments with their latest check
 *   latestRun(db, serviceDate)
 *
 * ctx = { db, pool, practiceId, schemaName }. A patient with a fresh result for that day (under 20
 * hours old) is not checked again, so "Run now" after the nightly run only does what is left.
 * Dental practices ask for dental benefits (service type 35); others for plan coverage (30).
 */
const E = require('./index');

const FRESH_HOURS = 20;
const PER_RUN_LIMIT = 300;

const isoDay = (d) => (d instanceof Date ? d.toISOString().slice(0, 10) : String(d).slice(0, 10));

/** Tomorrow's date in the practice's time zone. */
function tomorrowIn(timezone, now = new Date()) {
  let today;
  try {
    today = new Intl.DateTimeFormat('en-CA', { timeZone: timezone || 'UTC', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
  } catch { today = now.toISOString().slice(0, 10); }
  const d = new Date(`${today}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

async function serviceTypeFor(pool, practiceId) {
  try {
    const codes = await require('../clinicalFeatures').specialtyCodes(pool, practiceId);
    const dental = ['dentistry', 'orthodontics', 'endodontics', 'periodontics', 'oral_surgery'];
    return codes.some((c) => dental.includes(c)) ? '35' : '30';
  } catch { return '30'; }
}

/** Insured patients booked that day (one row per patient: their first appointment). */
async function bookedPatients(db, serviceDate) {
  const { rows } = await db.query(
    `SELECT DISTINCT ON (a.patient_id) a.id AS appointment_id, a.patient_id, a.start_time
       FROM appointments a JOIN patients p ON p.id = a.patient_id
      WHERE a.start_time::date = $1::date AND a.status IN ('scheduled', 'confirmed') AND a.cancelled_at IS NULL
        AND (p.insurance_payer_id IS NOT NULL OR NULLIF(p.insurance_id, '') IS NOT NULL)
      ORDER BY a.patient_id, a.start_time`, [serviceDate]);
  return rows;
}

async function runBatch(ctx, { serviceDate, trigger = 'nightly', runBy = null, deadline = Date.now() + 50000 } = {}) {
  const { db, pool, practiceId, schemaName } = ctx;
  const req = { db, tenant: { practiceId, schemaName }, user: runBy ? { id: runBy } : null, app: { locals: { pool } } };
  const totals = { booked: 0, checked: 0, active: 0, inactive: 0, unknown: 0, error: 0, incomplete: 0, alreadyChecked: 0, notReached: 0 };

  if (!(await E.usIdentifiersApplyFor(db, practiceId))) return { run: null, totals, skipped: 'not_us' };
  const vendors = await require('../vendorIntegrations').vendorsFor(req);
  const ch = vendors.clearinghouse();
  if (!ch || !ch.capabilities.eligibility) return { run: null, totals, skipped: 'no_clearinghouse' };

  const serviceType = await serviceTypeFor(pool, practiceId);
  const { rows: [run] } = await db.query(
    'INSERT INTO eligibility_batch_runs (service_date, trigger, run_by) VALUES ($1, $2, $3) RETURNING *', [serviceDate, trigger, runBy]);

  try {
    const patients = await bookedPatients(db, serviceDate);
    totals.booked = patients.length;
    let done = 0;
    for (const a of patients) {
      const { rows: [fresh] } = await db.query(
        `SELECT id FROM eligibility_checks WHERE patient_id = $1 AND service_date = $2::date
            AND status IN ('active', 'inactive') AND checked_at > now() - make_interval(hours => $3) LIMIT 1`,
        [a.patient_id, serviceDate, FRESH_HOURS]);
      if (fresh) { totals.alreadyChecked += 1; continue; }
      if (done >= PER_RUN_LIMIT || Date.now() > deadline) { totals.notReached += 1; continue; }
      done += 1;
      let out;
      try {
        out = await E.runCheck(req, { patientId: a.patient_id, appointmentId: a.appointment_id, serviceDate, serviceType });
      } catch (e) {
        out = { status: 500, error: e.message };
      }
      if (out.status === 200 && out.check) {
        await db.query('UPDATE eligibility_checks SET batch_run_id = $1 WHERE id = $2', [run.id, out.check.id]);
        totals.checked += 1;
        totals[out.check.status] = (totals[out.check.status] || 0) + 1;
      } else if (out.status === 422 && Array.isArray(out.missing)) {
        await db.query(
          `INSERT INTO eligibility_checks (patient_id, appointment_id, service_date, service_type, status, message, batch_run_id)
           VALUES ($1, $2, $3, $4, 'incomplete', $5, $6)`,
          [a.patient_id, a.appointment_id, serviceDate, serviceType, `Missing: ${out.missing.join('; ')}`, run.id]);
        totals.incomplete += 1;
      } else if (out.status === 409) {
        throw new Error(out.error); // clearinghouse switched off mid-run: stop, say why
      } else {
        await db.query(
          `INSERT INTO eligibility_checks (patient_id, appointment_id, service_date, service_type, status, message, batch_run_id)
           VALUES ($1, $2, $3, $4, 'error', $5, $6)`,
          [a.patient_id, a.appointment_id, serviceDate, serviceType, String(out.error || 'The check failed.').slice(0, 500), run.id]);
        totals.error += 1;
      }
    }
    const { rows: [fin] } = await db.query(
      'UPDATE eligibility_batch_runs SET finished_at = now(), totals = $2 WHERE id = $1 RETURNING *', [run.id, JSON.stringify(totals)]);
    return { run: presentRun(fin), totals };
  } catch (e) {
    const { rows: [fin] } = await db.query(
      'UPDATE eligibility_batch_runs SET finished_at = now(), totals = $2, error = $3 WHERE id = $1 RETURNING *',
      [run.id, JSON.stringify(totals), String(e.message).slice(0, 500)]);
    return { run: presentRun(fin), totals, error: e.message };
  }
}

const presentRun = (r) => r && ({
  id: r.id, serviceDate: isoDay(r.service_date), trigger: r.trigger, runBy: r.run_by,
  startedAt: r.started_at, finishedAt: r.finished_at, totals: r.totals || {}, error: r.error,
});

async function latestRun(db, serviceDate) {
  const { rows: [r] } = await db.query(
    'SELECT * FROM eligibility_batch_runs WHERE service_date = $1::date ORDER BY started_at DESC LIMIT 1', [serviceDate]);
  return presentRun(r) || null;
}

/** The day's appointments, each with the latest check for that patient and day (problems first). */
async function listForDate(db, serviceDate) {
  const { rows } = await db.query(
    `SELECT a.id AS appointment_id, to_char(a.start_time, 'HH24:MI') AS time, a.appointment_type,
            p.id AS patient_id, p.first_name, p.last_name, p.insurance AS insurance_name, p.insurance_id,
            (p.insurance_payer_id IS NOT NULL OR NULLIF(p.insurance_id, '') IS NOT NULL) AS insured,
            u.first_name AS provider_first, u.last_name AS provider_last, c.*
       FROM appointments a
       JOIN patients p ON p.id = a.patient_id
       LEFT JOIN public.users u ON u.id = a.provider_id
       LEFT JOIN LATERAL (
         SELECT ec.id AS check_id, ec.status, ec.message, ec.coverage, ec.payer_name, ec.checked_at, ec.service_type
           FROM eligibility_checks ec
          WHERE ec.patient_id = a.patient_id AND ec.service_date = $1::date
          ORDER BY ec.checked_at DESC LIMIT 1) c ON true
      WHERE a.start_time::date = $1::date AND a.status IN ('scheduled', 'confirmed') AND a.cancelled_at IS NULL
      ORDER BY a.start_time`, [serviceDate]);
  const rank = { inactive: 0, incomplete: 1, error: 2, unknown: 3, null: 4, active: 5 };
  return rows.map((r) => ({
    appointmentId: r.appointment_id, time: r.time, appointmentType: r.appointment_type,
    patientId: r.patient_id, patientName: [r.first_name, r.last_name].filter(Boolean).join(' '),
    providerName: [r.provider_first, r.provider_last].filter(Boolean).join(' ') || null,
    insured: r.insured, insuranceName: r.insurance_name || null,
    check: r.check_id ? {
      id: r.check_id, status: r.status, message: r.message, payerName: r.payer_name, checkedAt: r.checked_at,
      serviceType: r.service_type, coverage: r.coverage || {},
    } : null,
  })).sort((x, y) => {
    const rx = x.insured ? rank[x.check ? x.check.status : 'null'] : 6;
    const ry = y.insured ? rank[y.check ? y.check.status : 'null'] : 6;
    return rx - ry || String(x.time).localeCompare(String(y.time));
  });
}

/** The daily job: tomorrow's appointments, for every active US practice with a clearinghouse. */
async function runAll(pool, { now = new Date(), practiceId = null, budgetMs = 50000 } = {}) {
  const { makeTenantDb } = require('../../db/requestTenantDb');
  const { getTenantEntitlements } = require('../entitlements');
  const out = { practices: 0, checked: 0, problems: 0, skipped: 0, failed: 0, notReached: 0 };
  const deadline = Date.now() + budgetMs;
  const { rows: tenants } = await pool.query(
    `SELECT t.practice_id, t.schema_name, COALESCE(p.timezone, t.timezone) AS timezone
       FROM control.tenants t LEFT JOIN public.practices p ON p.id = t.practice_id
      WHERE t.status = 'active' AND t.schema_name IS NOT NULL AND t.schema_name <> 'public'
        AND ($1::uuid IS NULL OR t.practice_id = $1)`, [practiceId]);
  for (const t of tenants) {
    if (Date.now() > deadline) { out.skipped += 1; continue; }
    const db = makeTenantDb(pool, t.schema_name);
    try {
      const ent = await getTenantEntitlements(pool, t.practice_id).catch(() => null);
      if (ent && ent.enforcementEnabled && ent.isReadOnly) { out.skipped += 1; continue; }
      if (!(await db.query("SELECT to_regclass('eligibility_batch_runs') AS t")).rows[0].t) { out.skipped += 1; continue; } // migration 144 not run
      const r = await runBatch({ db, pool, practiceId: t.practice_id, schemaName: t.schema_name },
        { serviceDate: tomorrowIn(t.timezone, now), trigger: 'nightly', deadline });
      if (r.skipped) { out.skipped += 1; continue; }
      out.practices += 1;
      out.checked += r.totals.checked;
      out.problems += r.totals.inactive + r.totals.incomplete + r.totals.error;
      out.notReached += r.totals.notReached;
      if (r.error) out.failed += 1;
      // Front desk hears about tomorrow's problems (My Notifications → Front desk).
      const bad = r.totals.inactive + r.totals.incomplete + r.totals.error;
      if (bad) {
        const line = `Insurance checks for tomorrow: ${r.totals.inactive} inactive, ${r.totals.incomplete} incomplete, ${r.totals.error} could not be checked (of ${r.totals.checked}).`;
        await require('../staffNotifications').notifyEligible(db, t.practice_id, 'eligibility.problems', {
          type: 'eligibility.problems', inApp: line, subject: "Tomorrow's insurance checks need attention",
          html: `<p>${line}</p><p>See Insurance → Eligibility for the list.</p>`, whatsappText: line, whatsappSummary: "tomorrow's insurance checks need attention",
        }).catch(() => {});
      }
    } catch (e) {
      out.failed += 1;
      console.error(`[eligibility-batch] practice ${t.practice_id} failed:`, e.message);
    } finally {
      db.release();
    }
  }
  return out;
}

module.exports = { runBatch, runAll, listForDate, latestRun, tomorrowIn, FRESH_HOURS };
