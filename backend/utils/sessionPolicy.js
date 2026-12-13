/**
 * Automatic logoff (HIPAA 45 CFR 164.312(a)(2)(iii)). A practice may set its own inactivity limit
 * (practices.session_idle_minutes, 5–1440). When it has not, AC_DEFAULT_IDLE_MINUTES applies:
 * 30 minutes unless the operator sets another value; 0 turns the default off.
 */
function defaultIdleMinutes() {
  const v = process.env.AC_DEFAULT_IDLE_MINUTES;
  if (v === undefined || v === '') return 30;
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : null;
}
const effectiveIdleMinutes = (practiceValue) => (practiceValue ? Number(practiceValue) : defaultIdleMinutes());

module.exports = { defaultIdleMinutes, effectiveIdleMinutes };
