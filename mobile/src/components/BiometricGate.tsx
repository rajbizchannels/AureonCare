import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, StyleSheet, Text, View } from 'react-native';
import { Lock } from 'lucide-react-native';
import { useSession } from '@/context/SessionContext';
import { PrimaryButton, SecondaryButton } from '@/components/ui';
import { authenticate, biometricsEnabled, RELOCK_AFTER_MS } from '@/lib/biometrics';
import { space, type } from '@/theme/tokens';
import { makeStyles, useTheme } from '@/theme';

/**
 * Covers the signed-in app until the person proves it is them, when they have
 * turned biometric unlock on (More → Security).
 *
 * It locks on a cold start with a restored session, and again after the app
 * has spent more than a minute in the background. It does not lock straight
 * after a password sign-in: asking for a face a second after a password is
 * friction with no protection.
 *
 * An overlay rather than a replacement, so the navigation state underneath
 * survives the lock: the person lands back on the screen they left.
 */
export const BiometricGate: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { colors } = useTheme();
  const styles = useStyles();
  const { status, restoredSession, signOut } = useSession();
  const [locked, setLocked] = useState(false);
  const [checking, setChecking] = useState(false);
  const backgroundedAt = useRef<number | null>(null);

  const unlock = useCallback(async () => {
    setChecking(true);
    const ok = await authenticate();
    setChecking(false);
    if (ok) setLocked(false);
  }, []);

  // Cold start with a restored session.
  useEffect(() => {
    if (status !== 'signed-in' || !restoredSession) return;
    let alive = true;
    void biometricsEnabled().then((on) => {
      if (alive && on) {
        setLocked(true);
        void unlock();
      }
    });
    return () => {
      alive = false;
    };
  }, [status, restoredSession, unlock]);

  // Back from the background after the grace period.
  useEffect(() => {
    if (status !== 'signed-in') {
      setLocked(false);
      return;
    }
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'background') {
        backgroundedAt.current = Date.now();
        return;
      }
      if (state !== 'active' || backgroundedAt.current === null) return;
      const away = Date.now() - backgroundedAt.current;
      backgroundedAt.current = null;
      if (away < RELOCK_AFTER_MS) return;
      void biometricsEnabled().then((on) => {
        if (on) {
          setLocked(true);
          void unlock();
        }
      });
    });
    return () => sub.remove();
  }, [status, unlock]);

  return (
    <View style={styles.fill}>
      {children}
      {locked && status === 'signed-in' ? (
        <View style={styles.cover} accessibilityViewIsModal>
          <Lock size={40} color={colors.accent} />
          <Text style={styles.title} accessibilityRole="header">
            AureonCare is locked
          </Text>
          <Text style={styles.hint}>Unlock to continue where you left off.</Text>
          <PrimaryButton label="Unlock" busy={checking} onPress={() => void unlock()} style={styles.button} />
          <SecondaryButton label="Sign out instead" onPress={() => void signOut()} style={styles.button} />
        </View>
      ) : null}
    </View>
  );
};

const useStyles = makeStyles((c) => StyleSheet.create({
  fill: { flex: 1 },
  cover: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: c.bg,
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.md,
    padding: space.xl,
  },
  title: { ...type.xl, color: c.text, fontWeight: '700', textAlign: 'center' },
  hint: { ...type.base, color: c.textSecondary, textAlign: 'center' },
  button: { alignSelf: 'stretch', maxWidth: 360, width: '100%' },
}));
