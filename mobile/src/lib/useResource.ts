import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';

// Formatting helpers moved to format.ts (no React Native import, so node can
// test them); re-exported so existing screen imports keep working.
export {
  formatDate, formatTime, fullName, humanStatus, isDueToday, isPastDue, isToday, isUpcoming,
} from './format.ts';

/**
 * Load something from the API with the states every screen needs.
 *
 * Screens differ in what they fetch, not in how they wait for it, so the
 * loading / error / pull-to-refresh handling lives here once. A background
 * refresh deliberately keeps the last good data on screen: replacing a list
 * with a spinner because a poll failed is worse than showing slightly stale
 * rows.
 */
export interface Resource<T> {
  data: T | null;
  loading: boolean;
  refreshing: boolean;
  error: string | null;
  refresh: () => void;
  reload: () => Promise<void>;
  /** Load again with the full-screen loading state, for an error's Retry button. */
  retry: () => Promise<void>;
  /** Apply a local change without a round trip. */
  set: (next: T) => void;
}

/**
 * Data older than this is re-read quietly when the app comes back to the
 * foreground. A clinician who pockets the phone at 9:00 and opens it at 11:00
 * should not be looking at the 9:00 list; one who switches apps for ten
 * seconds should not trigger a request storm across every mounted screen.
 */
export const STALE_AFTER_MS = 60_000;

export const useResource = <T,>(
  load: () => Promise<T>,
  deps: readonly unknown[] = []
): Resource<T> => {
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Guards against the three ways a list used to go wrong: a state update
  // after the screen unmounted, an older response landing after a newer one
  // (deps changed mid-flight), and a pull-to-refresh fired while a load is
  // already running.
  const mounted = useRef(true);
  const generation = useRef(0);
  const inFlight = useRef<Promise<void> | null>(null);
  const loadedAt = useRef(0);

  // The loader closes over screen state, so it is re-created per deps change;
  // the eslint rule cannot see through the indirection.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const run = useCallback(load, deps);

  const fetchNow = useCallback(
    (quiet: boolean): Promise<void> => {
      if (inFlight.current && quiet) return inFlight.current;
      const mine = ++generation.current;
      if (!quiet) setLoading(true);
      const task = (async () => {
        try {
          const next = await run();
          if (!mounted.current || mine !== generation.current) return;
          setData(next);
          setError(null);
          loadedAt.current = Date.now();
        } catch (e) {
          if (!mounted.current || mine !== generation.current) return;
          // Only surface a failure that left the screen with nothing to show.
          if (!quiet) setError(e instanceof Error ? e.message : 'Could not load this.');
        } finally {
          if (mounted.current && mine === generation.current) {
            setLoading(false);
            setRefreshing(false);
          }
          if (mine === generation.current) inFlight.current = null;
        }
      })();
      inFlight.current = task;
      return task;
    },
    [run]
  );

  useEffect(() => {
    mounted.current = true;
    void fetchNow(false);
    return () => {
      mounted.current = false;
    };
  }, [fetchNow]);

  // Back from the background with stale data: re-read without a spinner.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active' && Date.now() - loadedAt.current > STALE_AFTER_MS) void fetchNow(true);
    });
    return () => sub.remove();
  }, [fetchNow]);

  const refresh = useCallback(() => {
    setRefreshing(true);
    void fetchNow(true);
  }, [fetchNow]);

  const retry = useCallback(() => fetchNow(false), [fetchNow]);
  const reload = useCallback(() => fetchNow(true), [fetchNow]);

  return { data, loading, refreshing, error, refresh, reload, retry, set: setData };
};
