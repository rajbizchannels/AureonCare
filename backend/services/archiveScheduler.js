/**
 * Archive rules: run each practice's due rules into that practice's own archive
 * (services/archiveStore.js, one schema per practice in the archive database).
 *
 * Due rules run from the daily cron (/api/internal/cron/memberships), since serverless hosts
 * keep no process alive between requests. On a long-running server (Docker, on-premises)
 * startScheduler() also checks hourly.
 */

const archiveStore = require('./archiveStore');

/**
 * Runs one rule for one practice and records the outcome on the rule.
 * ctx: { db (tenant handle), tenantSchema, practiceId, user }
 */
async function executeArchiveRule(rule, ctx) {
  if (!ctx || !ctx.db || !ctx.tenantSchema) throw new Error('executeArchiveRule needs the practice database handle and schema');
  const { db } = ctx;
  const started = Date.now();
  await db.query(`UPDATE archive_rules SET last_run_status = 'running', last_run_at = NOW() WHERE id = $1`, [rule.id]);
  try {
    const stamp = new Date().toISOString().slice(0, 10);
    const archive = await archiveStore.createArchive(ctx, {
      name: `${rule.rule_name} — ${stamp}`,
      description: rule.description || `Created by archive rule "${rule.rule_name}"`,
      modules: rule.selected_modules || [],
      retentionDays: rule.retention_days,
      source: 'rule',
      ruleId: rule.id,
    });
    const details = { status: 'success', archive_id: archive.id, archive_name: archive.archive_name, total_records: archive.record_count,
      table_count: archive.table_count, skipped_tables: archive.skipped_tables, execution_ms: Date.now() - started, execution_time: new Date().toISOString() };
    await db.query(
      `UPDATE archive_rules SET last_run_status = 'success', last_run_at = NOW(), last_run_details = $1, next_run_at = $2 WHERE id = $3`,
      [details, calculateNextRun(rule), rule.id]);
    return { ran: true, archive };
  } catch (e) {
    await db.query(
      `UPDATE archive_rules SET last_run_status = 'failed', last_run_at = NOW(), last_run_details = $1, next_run_at = $2 WHERE id = $3`,
      [{ status: 'failed', error: e.message, execution_time: new Date().toISOString() }, calculateNextRun(rule), rule.id]).catch(() => {});
    throw e;
  }
}

/**
 * Calculate next run time for a rule
 */
function calculateNextRun(rule) {
  const now = new Date();
  const nextRun = new Date();

  if (rule.schedule_time) {
    const timeStr = typeof rule.schedule_time === 'string' ? rule.schedule_time : rule.schedule_time.toString();
    const [hours, minutes, seconds] = timeStr.split(':').map(Number);
    nextRun.setHours(hours || 0, minutes || 0, seconds || 0, 0);
  }

  switch (rule.schedule_type) {
    case 'weekly': {
      const targetDay = rule.schedule_day_of_week || 0;
      let daysUntilTarget = targetDay - nextRun.getDay();
      if (daysUntilTarget < 0 || (daysUntilTarget === 0 && nextRun <= now)) daysUntilTarget += 7;
      nextRun.setDate(nextRun.getDate() + daysUntilTarget);
      break;
    }
    case 'monthly': {
      nextRun.setDate(rule.schedule_day_of_month || 1);
      if (nextRun <= now) nextRun.setMonth(nextRun.getMonth() + 1);
      break;
    }
    case 'custom':
      nextRun.setHours(nextRun.getHours() + 1, 0, 0, 0);
      break;
    case 'daily':
    default:
      if (nextRun <= now) nextRun.setDate(nextRun.getDate() + 1);
  }
  return nextRun;
}

/**
 * Runs every enabled rule that has fallen due, practice by practice.
 */
async function runAll(pool, { practiceId = null, budgetMs = 30000 } = {}) {
  const out = { practices: 0, ran: 0, failed: 0, skipped: 0 };
  if (!require('../archiveDb').archiveConfigured) return { ...out, configured: false };
  const { makeTenantDb } = require('../db/requestTenantDb');
  const deadline = Date.now() + budgetMs;
  const { rows: tenants } = await pool.query(
    `SELECT practice_id, schema_name FROM control.tenants
      WHERE status = 'active' AND schema_name IS NOT NULL AND schema_name <> 'public' AND ($1::uuid IS NULL OR practice_id = $1)`, [practiceId]);
  for (const t of tenants) {
    if (Date.now() > deadline) break;
    const db = makeTenantDb(pool, t.schema_name);
    try {
      if (!(await db.query("SELECT to_regclass('archive_rules') AS t")).rows[0].t) continue;
      const { rows: due } = await db.query(
        `SELECT * FROM archive_rules WHERE enabled = true AND next_run_at IS NOT NULL AND next_run_at <= NOW()
           AND COALESCE(last_run_status, '') <> 'running' ORDER BY next_run_at LIMIT 5`);
      if (!due.length) continue;
      out.practices += 1;
      for (const rule of due) {
        if (Date.now() > deadline) { out.skipped += 1; continue; }
        try { await executeArchiveRule(rule, { db, tenantSchema: t.schema_name, practiceId: t.practice_id, user: null }); out.ran += 1; }
        catch (e) { out.failed += 1; console.error(`[archive] practice ${t.practice_id} rule ${rule.id}: ${e.message}`); }
      }
    } catch (e) {
      out.failed += 1; console.error(`[archive] practice ${t.practice_id}: ${e.message}`);
    } finally {
      try { await db.release(); } catch (_) { /* ignore */ }
    }
  }
  return out;
}

/** Kept for callers of the old name. */
async function checkAndExecuteRules(pool) {
  return runAll(pool || require('../db'));
}

/**
 * Hourly check on a long-running server. Serverless hosts rely on the daily cron instead.
 */
function startScheduler() {
  if (!require('../archiveDb').archiveConfigured) {
    console.log('[Archive Scheduler] Archive storage is not configured (AC_ARCH_URI); scheduler not started.');
    return () => {};
  }
  if (process.env.VERCEL) return () => {};
  const timer = setInterval(() => {
    runAll(require('../db')).catch((e) => console.error('[Archive Scheduler]', e.message));
  }, 60 * 60 * 1000);
  if (timer.unref) timer.unref();
  return () => clearInterval(timer);
}

module.exports = { startScheduler, executeArchiveRule, checkAndExecuteRules, runAll, calculateNextRun };
