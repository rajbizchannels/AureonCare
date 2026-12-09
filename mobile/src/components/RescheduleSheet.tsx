import React, { useCallback, useMemo, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { CalendarClock, X } from 'lucide-react-native';
import { useSession } from '@/context/SessionContext';
import { ErrorNote, PrimaryButton, SectionLabel, Skeleton } from '@/components/ui';
import { formatTime, fullName, useResource } from '@/lib/useResource';
import { formatDate } from '@/lib/format';
import type { Appointment, RescheduleSlot } from '@/lib/api';
import {
  groupByPartOfDay, movedAppointment, offerableSlots, rescheduleDays, slotStartForApi,
} from '@/lib/reschedule';
import { toDate } from '@/lib/time';
import { radius, space, type } from '@/theme/tokens';
import { makeStyles, useTheme } from '@/theme';

/**
 * Move a visit to another time with the same clinician. Times come from the
 * server (`appointment-slots`, by the same rules as booking), and the server
 * has the last word: a notice period, a practice that does not allow online
 * moves, or someone taking the slot first come back as its own sentence,
 * shown as-is.
 */
export const RescheduleSheet: React.FC<{
  appointment: Appointment | null;
  onClose: () => void;
  onMoved: (moved: Appointment) => void;
}> = ({ appointment, onClose, onMoved }) => {
  const { colors } = useTheme();
  const styles = useStyles();
  const { api, account } = useSession();
  const days = useMemo(() => rescheduleDays(), []);
  const [day, setDay] = useState<string>(() => days[0] as string);
  const [picked, setPicked] = useState<RescheduleSlot | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const patientId = account?.id;
  const providerId = appointment?.provider_id ?? null;

  const slots = useResource<RescheduleSlot[]>(
    () =>
      patientId && appointment && providerId
        ? api.listRescheduleSlots(patientId, appointment.id, providerId, day)
        : Promise.resolve([]),
    [api, patientId, appointment?.id, providerId, day]
  );

  const groups = useMemo(
    () => groupByPartOfDay(offerableSlots(slots.data ?? [], appointment?.start_time)),
    [slots.data, appointment?.start_time]
  );

  const chooseDay = useCallback((d: string) => {
    setDay(d);
    setPicked(null);
    setError(null);
  }, []);

  const confirm = useCallback(async () => {
    if (!patientId || !appointment || !picked) return;
    const startTime = slotStartForApi(picked.startTime);
    if (!startTime) return;
    setBusy(true);
    setError(null);
    try {
      const out = await api.rescheduleAppointment(patientId, appointment.id, { startTime, providerId });
      setPicked(null);
      onMoved(movedAppointment(appointment, out));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not move the appointment.');
      // A slot someone else took is the usual reason: show the day afresh.
      void slots.reload();
    } finally {
      setBusy(false);
    }
  }, [api, patientId, appointment, picked, providerId, onMoved, slots]);

  const close = useCallback(() => {
    setPicked(null);
    setError(null);
    onClose();
  }, [onClose]);

  const pickedLabel = picked
    ? `${formatDate(slotStartForApi(picked.startTime) as string)} at ${formatTime(slotStartForApi(picked.startTime) as string)}`
    : null;

  return (
    <Modal visible={appointment !== null} animationType="slide" presentationStyle="pageSheet" onRequestClose={close}>
      <SafeAreaView style={styles.fill} edges={['top', 'bottom']}>
        <View style={styles.header}>
          <Text style={styles.heading} accessibilityRole="header">Reschedule</Text>
          <Pressable onPress={close} accessibilityRole="button" accessibilityLabel="Close" hitSlop={10} style={styles.close}>
            <X size={22} color={colors.textStrong} />
          </Pressable>
        </View>

        {appointment ? (
          <ScrollView contentContainerStyle={styles.content}>
            <View style={styles.current}>
              <CalendarClock size={18} color={colors.textMuted} />
              <View style={styles.grow}>
                <Text style={styles.currentLabel}>Now booked</Text>
                <Text style={styles.currentText}>
                  {formatDate(appointment.start_time)} at {formatTime(appointment.start_time)} ·{' '}
                  {fullName(appointment.provider?.first_name, appointment.provider?.last_name, 'Care team')}
                </Text>
              </View>
            </View>

            <SectionLabel>New day</SectionLabel>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.days}>
              {days.map((d) => {
                const date = toDate(d) ?? new Date(NaN);
                const on = d === day;
                return (
                  <Pressable
                    key={d}
                    onPress={() => chooseDay(d)}
                    accessibilityRole="button"
                    accessibilityState={{ selected: on }}
                    accessibilityLabel={date.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })}
                    style={[styles.day, on && styles.dayOn]}
                  >
                    <Text style={[styles.dayName, on && styles.onAccent]}>
                      {date.toLocaleDateString(undefined, { weekday: 'short' })}
                    </Text>
                    <Text style={[styles.dayNum, on && styles.onAccent]}>{date.getDate()}</Text>
                  </Pressable>
                );
              })}
            </ScrollView>

            {slots.loading ? (
              <Skeleton rows={2} />
            ) : slots.error ? (
              <ErrorNote message={slots.error} onRetry={() => void slots.retry()} />
            ) : groups.length === 0 ? (
              <Text style={styles.none}>No free times with this clinician that day. Try another day.</Text>
            ) : (
              groups.map((g) => (
                <View key={g.label} style={styles.group}>
                  <Text style={styles.groupLabel}>{g.label}</Text>
                  <View style={styles.slots}>
                    {g.slots.map((s) => {
                      const on = picked?.startTime === s.startTime;
                      const label = formatTime(slotStartForApi(s.startTime) as string);
                      return (
                        <Pressable
                          key={s.startTime}
                          onPress={() => {
                            setPicked(s);
                            setError(null);
                          }}
                          accessibilityRole="button"
                          accessibilityState={{ selected: on }}
                          style={[styles.slot, on && styles.slotOn]}
                        >
                          <Text style={[styles.slotLabel, on && styles.onAccent]}>{label}</Text>
                        </Pressable>
                      );
                    })}
                  </View>
                </View>
              ))
            )}

            {error ? <ErrorNote message={error} /> : null}

            <PrimaryButton
              label={pickedLabel ? `Move to ${pickedLabel}` : 'Choose a new time'}
              onPress={() => void confirm()}
              disabled={!picked}
              busy={busy}
            />
            <Text style={styles.caveat}>
              Your practice may not allow moves close to the visit. If so, you will be told here.
            </Text>
          </ScrollView>
        ) : null}
      </SafeAreaView>
    </Modal>
  );
};

const useStyles = makeStyles((c) => StyleSheet.create({
  fill: { flex: 1, backgroundColor: c.bg },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
    borderBottomWidth: 1,
    borderBottomColor: c.hairline,
  },
  heading: { ...type.lg, color: c.text, fontWeight: '700' },
  close: { minWidth: 44, minHeight: 44, alignItems: 'flex-end', justifyContent: 'center' },
  content: { padding: space.lg, gap: space.sm, paddingBottom: space.xl * 2 },
  grow: { flex: 1 },
  current: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    padding: space.md,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: c.border,
    backgroundColor: c.surface,
  },
  currentLabel: { ...type.xs, color: c.textMuted },
  currentText: { ...type.sm, color: c.text, fontWeight: '600' },
  days: { gap: space.sm, paddingVertical: 2 },
  day: {
    width: 52,
    paddingVertical: space.sm,
    alignItems: 'center',
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: c.border,
    backgroundColor: c.surface,
  },
  dayOn: { backgroundColor: c.accentFrom, borderColor: c.accentFrom },
  dayName: { ...type.xs, color: c.textMuted },
  dayNum: { ...type.lg, color: c.text, fontWeight: '700' },
  onAccent: { color: c.onAccent },
  group: { gap: space.xs, marginTop: space.xs },
  groupLabel: { ...type.xs, color: c.textMuted, fontWeight: '600' },
  slots: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  slot: {
    minWidth: 76,
    minHeight: 40,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: c.borderStrong,
    backgroundColor: c.surface,
  },
  slotOn: { backgroundColor: c.accentFrom, borderColor: c.accentFrom },
  slotLabel: { ...type.sm, color: c.textStrong, fontWeight: '600' },
  none: { ...type.sm, color: c.textSecondary, paddingVertical: space.sm },
  caveat: { ...type.xs, color: c.textMuted },
}));
