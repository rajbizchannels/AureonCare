/**
 * Archive Scheduler Service
 *
 * Automatically executes archive rules based on their schedules
 * Checks every minute for rules that need to run
 */

// Archive storage is one database with no per-practice separation (archiveDb.js creates every
// table in its public schema), while practice data lives in one schema per practice. Copying a
// practice's tables into it would put several practices' patient records side by side, so rules
// do not run until the archive is separated per practice. Until then this refuses, and says so.
const ARCHIVE_NOT_SEPARATED = 'Archiving is paused: archive storage is not yet separated per practice. '
  + 'No data was copied or removed.';

async function executeArchiveRule(rule, db) {
  const ruleId = rule.id;
  if (!db) throw new Error('executeArchiveRule needs the practice database handle');
  await db.query(
    `UPDATE archive_rules SET last_run_status = 'failed', last_run_at = NOW(), last_run_details = $1 WHERE id = $2`,
    [{ status: 'failed', error: ARCHIVE_NOT_SEPARATED, execution_time: new Date().toISOString() }, ruleId]);
  return { ran: false, reason: ARCHIVE_NOT_SEPARATED };
}

// The original single-schema copy (see git history before this change) is what the
// per-practice rewrite starts from.

/**
 * Calculate next run time for a rule
 */
function calculateNextRun(rule) {
  const now = new Date();
  const nextRun = new Date();

  // Parse time (HH:MM:SS)
  if (rule.schedule_time) {
    const timeStr = typeof rule.schedule_time === 'string' ? rule.schedule_time : rule.schedule_time.toString();
    const [hours, minutes, seconds] = timeStr.split(':').map(Number);
    nextRun.setHours(hours, minutes, seconds || 0, 0);
  }

  switch (rule.schedule_type) {
    case 'daily':
      if (nextRun <= now) {
        nextRun.setDate(nextRun.getDate() + 1);
      }
      break;

    case 'weekly':
      const targetDay = rule.schedule_day_of_week || 0;
      let daysUntilTarget = targetDay - nextRun.getDay();
      if (daysUntilTarget < 0 || (daysUntilTarget === 0 && nextRun <= now)) {
        daysUntilTarget += 7;
      }
      nextRun.setDate(nextRun.getDate() + daysUntilTarget);
      break;

    case 'monthly':
      const targetDate = rule.schedule_day_of_month || 1;
      nextRun.setDate(targetDate);
      if (nextRun <= now) {
        nextRun.setMonth(nextRun.getMonth() + 1);
      }
      break;

    case 'custom':
      // For custom cron, set to next hour (simplified)
      nextRun.setHours(nextRun.getHours() + 1, 0, 0, 0);
      break;

    default:
      if (nextRun <= now) {
        nextRun.setDate(nextRun.getDate() + 1);
      }
  }

  return nextRun;
}

/**
 * Check and execute due archive rules
 */
async function checkAndExecuteRules() {
  // Paused with executeArchiveRule: see ARCHIVE_NOT_SEPARATED.
  return { ran: 0 };
}

/**
 * Start the archive scheduler
 */
function startScheduler() {
  // Archiving is opt-in (archiveDb.js): with no archive database there is nothing to schedule.
  if (!require('../archiveDb').archiveConfigured) {
    console.log('[Archive Scheduler] Archive storage is not configured (AC_ARCH_URI); scheduler not started.');
    return () => {};
  }
  // See ARCHIVE_NOT_SEPARATED: no rule runs until archive storage is separated per practice.
  console.log('[Archive Scheduler] Paused: archive storage is not yet separated per practice.');
  return () => {};
}

module.exports = {
  ARCHIVE_NOT_SEPARATED,
  startScheduler,
  executeArchiveRule,
  checkAndExecuteRules
};
