/**
 * When to look for an over-the-air update. Pure so it can be tested: the app checks on launch
 * and when it comes back to the foreground, but not more than once every `minGapMs`.
 */
export const OTA_MIN_GAP_MS = 30 * 60 * 1000;

export function shouldCheck(opts: {
  enabled: boolean;
  isDev: boolean;
  lastCheckedAt: number | null;
  now: number;
  minGapMs?: number;
}): boolean {
  if (!opts.enabled || opts.isDev) return false;
  if (opts.lastCheckedAt === null) return true;
  return opts.now - opts.lastCheckedAt >= (opts.minGapMs ?? OTA_MIN_GAP_MS);
}
