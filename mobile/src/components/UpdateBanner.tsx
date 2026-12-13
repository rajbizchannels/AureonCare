import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as Updates from 'expo-updates';
import { shouldCheck } from '@/lib/otaPolicy';
import { space, type } from '@/theme/tokens';
import { makeStyles } from '@/theme';

/**
 * Over-the-air updates (EAS Update). On launch and on return to the foreground (at most every
 * 30 minutes) the app asks its channel for a newer JavaScript bundle built for the same native
 * runtime, and downloads it in the background. It is applied on the next cold start; meanwhile a
 * small banner offers "Restart now". Native changes still need a store build: the runtime
 * version (the app version) keeps an update from reaching a binary it doesn't fit.
 */
export const UpdateBanner: React.FC = () => {
  const styles = useStyles();
  const [ready, setReady] = useState(false);
  const lastChecked = useRef<number | null>(null);
  const busy = useRef(false);

  const check = useCallback(async () => {
    if (busy.current || ready) return;
    if (!shouldCheck({ enabled: Updates.isEnabled, isDev: __DEV__, lastCheckedAt: lastChecked.current, now: Date.now() })) return;
    busy.current = true;
    lastChecked.current = Date.now();
    try {
      const r = await Updates.checkForUpdateAsync();
      if (r.isAvailable) {
        const f = await Updates.fetchUpdateAsync();
        if (f.isNew) setReady(true);
      }
    } catch {
      // Offline or the update server is unreachable: the app carries on with the bundle it has.
    } finally {
      busy.current = false;
    }
  }, [ready]);

  useEffect(() => {
    void check();
    const sub = AppState.addEventListener('change', (s) => { if (s === 'active') void check(); });
    return () => sub.remove();
  }, [check]);

  if (!ready) return null;
  return (
    <SafeAreaView edges={['bottom']} style={styles.wrap} pointerEvents="box-none">
      <View style={styles.banner} accessibilityRole="alert">
        <Text style={styles.text}>An update to AureonCare is ready.</Text>
        <Pressable onPress={() => { void Updates.reloadAsync(); }} accessibilityRole="button" hitSlop={8}>
          <Text style={styles.action}>Restart now</Text>
        </Pressable>
        <Pressable onPress={() => setReady(false)} accessibilityRole="button" accessibilityLabel="Later" hitSlop={8}>
          <Text style={styles.later}>Later</Text>
        </Pressable>
      </View>
    </SafeAreaView>
  );
};

const useStyles = makeStyles((c) => StyleSheet.create({
  wrap: { position: 'absolute', left: 0, right: 0, bottom: 0, paddingHorizontal: space.md, paddingBottom: space.md },
  banner: {
    flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.md, borderRadius: 12,
    backgroundColor: c.raised, borderWidth: 1, borderColor: c.border,
  },
  text: { ...type.base, color: c.textStrong, flex: 1 },
  action: { ...type.base, color: c.accent, fontWeight: '700' },
  later: { ...type.base, color: c.textSecondary },
}));
