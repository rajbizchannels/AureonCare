import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Alert, Linking, Platform, Pressable, StyleSheet, Text } from 'react-native';
import { CalendarCheck, CalendarPlus, RefreshCw } from 'lucide-react-native';
import { useSession } from '@/context/SessionContext';
import {
  buildCalendarEvent, eventFingerprint, linkKey,
  type CalendarAppointment, type CalendarAudience, type CalendarLinks,
} from '@/lib/calendarEvents';
import {
  CalendarPermissionError, loadCalendarLinks, onCalendarLinks, syncAppointmentToCalendar,
} from '@/lib/deviceCalendar';
import { radius, space, type } from '@/theme/tokens';
import { makeStyles, useTheme } from '@/theme';

/** Links are per server and account, so two people sharing a phone do not share events. */
export const useCalendarScope = (): string => {
  const { serverUrl, account } = useSession();
  return `${serverUrl}|${account?.id ?? ''}`;
};

/** The stored appointment → event links, kept current across screens. */
export const useCalendarLinks = (): CalendarLinks => {
  const [links, setLinks] = useState<CalendarLinks>({});
  useEffect(() => {
    let alive = true;
    void loadCalendarLinks().then((l) => alive && setLinks(l));
    const off = onCalendarLinks((l) => alive && setLinks(l));
    return () => {
      alive = false;
      off();
    };
  }, []);
  return links;
};

/**
 * "Add to calendar" for one appointment. Reads "In calendar" once added, and
 * "Update calendar" when the visit's time or link has changed since.
 */
export const CalendarButton: React.FC<{
  appointment: CalendarAppointment;
  audience: CalendarAudience;
  place?: string | null;
  practiceName?: string | null;
  onMessage?: (message: string | null, isError?: boolean) => void;
  compact?: boolean;
}> = ({ appointment, audience, place, practiceName, onMessage, compact }) => {
  const { colors } = useTheme();
  const styles = useStyles();
  const scope = useCalendarScope();
  const links = useCalendarLinks();
  const [busy, setBusy] = useState(false);

  const opts = useMemo(() => ({ scope, audience, place, practiceName }), [scope, audience, place, practiceName]);
  const link = links[linkKey(scope, appointment.id)];
  const state = useMemo(() => {
    if (!link) return 'add' as const;
    const event = buildCalendarEvent(appointment, opts);
    return event && eventFingerprint(event) !== link.fingerprint ? ('update' as const) : ('added' as const);
  }, [appointment, link, opts]);

  const press = useCallback(async () => {
    if (busy) return;
    setBusy(true);
    onMessage?.(null);
    try {
      const result = await syncAppointmentToCalendar(appointment, opts);
      onMessage?.(
        result === 'created' ? 'Added to your calendar.' : result === 'updated' ? 'Your calendar event was updated.' : 'Already in your calendar.'
      );
    } catch (e) {
      if (e instanceof CalendarPermissionError && Platform.OS !== 'web') {
        Alert.alert('Calendar access is off', e.message, [
          { text: 'Not now', style: 'cancel' },
          { text: 'Open Settings', onPress: () => void Linking.openSettings() },
        ]);
      } else {
        onMessage?.(e instanceof Error ? e.message : 'Could not add this to your calendar.', true);
      }
    } finally {
      setBusy(false);
    }
  }, [appointment, busy, onMessage, opts]);

  const label = state === 'add' ? 'Add to calendar' : state === 'update' ? 'Update calendar' : 'In calendar';
  const Icon = state === 'add' ? CalendarPlus : state === 'update' ? RefreshCw : CalendarCheck;
  const tint = state === 'added' ? colors.successText : colors.accent;

  return (
    <Pressable
      onPress={() => void press()}
      disabled={busy}
      accessibilityRole="button"
      accessibilityLabel={state === 'add' ? 'Add this appointment to your calendar' : state === 'update' ? 'The time changed: update your calendar event' : 'In your calendar. Tap to check it is up to date'}
      accessibilityState={{ busy, disabled: busy }}
      hitSlop={6}
      style={({ pressed }) => [styles.btn, compact && styles.compact, pressed && styles.pressed]}
    >
      {busy ? <ActivityIndicator size="small" color={tint} /> : <Icon size={16} color={tint} />}
      <Text style={[styles.label, { color: tint }]}>{label}</Text>
    </Pressable>
  );
};

const useStyles = makeStyles(() => StyleSheet.create({
  btn: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 40, paddingHorizontal: 2, borderRadius: radius.sm, alignSelf: 'flex-start' },
  compact: { minHeight: 36, marginTop: space.xs },
  label: { ...type.sm, fontWeight: '600' },
  pressed: { opacity: 0.6 },
}));
