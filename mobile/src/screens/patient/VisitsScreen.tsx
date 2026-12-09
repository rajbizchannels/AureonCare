import React, { useCallback, useMemo, useState } from 'react';
import { Alert, FlatList, Linking, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { CalendarClock, CalendarDays, Video } from 'lucide-react-native';
import { useSession } from '@/context/SessionContext';
import { Card, Chip, EmptyState, ErrorNote, Skeleton } from '@/components/ui';
import { CANCEL_FEE_WARNING, canPatientCancel, cancelledMessage, isJoinable } from '@/lib/agenda';
import { formatDate } from '@/lib/format';
import { formatTime, fullName, humanStatus, isUpcoming, useResource } from '@/lib/useResource';
import { useLayout } from '@/lib/device';
import { radius, space, type } from '@/theme/tokens';
import { makeStyles, useTheme } from '@/theme';
import type { Appointment } from '@/lib/api';
import { timeOf, toDate } from '@/lib/time';
import { calendarEligible } from '@/lib/calendarEvents';
import { refreshCalendarEvent, removeCalendarEvent } from '@/lib/deviceCalendar';
import { CalendarButton, useCalendarScope } from '@/components/CalendarButton';
import { RescheduleSheet } from '@/components/RescheduleSheet';
import { canPatientReschedule } from '@/lib/reschedule';

/** Upcoming and past, split by a segmented control rather than two screens. */
export const PatientVisitsScreen: React.FC = () => {
  const { colors } = useTheme();
  const styles = useStyles();
  const { api, account, actorIsPortal } = useSession();
  const { gutter } = useLayout();
  const [segment, setSegment] = useState<'upcoming' | 'past'>('upcoming');
  const [cancelling, setCancelling] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [calendarNote, setCalendarNote] = useState<string | null>(null);
  const calendarScope = useCalendarScope();
  const [moving, setMoving] = useState<Appointment | null>(null);

  const visits = useResource<Appointment[]>(
    () => (account ? api.listPatientAppointments(account.id) : Promise.resolve([])),
    [api, account?.id]
  );

  const rows = useMemo(
    () =>
      (visits.data ?? [])
        .filter((a) => (segment === 'upcoming' ? isUpcoming(a.start_time) : !isUpcoming(a.start_time)))
        .sort((a, b) => {
          const at = timeOf(a.start_time);
          const bt = timeOf(b.start_time);
          // Upcoming reads soonest-first; past reads most-recent-first.
          return segment === 'upcoming' ? at - bt : bt - at;
        }),
    [visits.data, segment]
  );

  /**
   * Cancel, after a confirmation that names the visit and warns about a
   * late-cancellation fee. There is no undo; the alert is the undo. When the
   * server raised a fee, the note says how much and where to pay it.
   */
  const confirmCancel = useCallback(
    (item: Appointment) => {
      if (!account) return;
      Alert.alert(
        'Cancel this appointment?',
        `${formatDate(item.start_time)} at ${formatTime(item.start_time)}. ${CANCEL_FEE_WARNING}`,
        [
          { text: 'Keep it', style: 'cancel' },
          {
            text: 'Cancel appointment',
            style: 'destructive',
            onPress: () => {
              setCancelling(item.id);
              setActionError(null);
              setCalendarNote(null);
              api
                .cancelAppointment(account.id, item.id)
                .then((out) => {
                  setCalendarNote(cancelledMessage(out?.fee));
                  // Take the visit out of the phone's calendar too, if it was added there.
                  return removeCalendarEvent(calendarScope, item.id).catch(() => false);
                })
                .then(() => visits.reload())
                .catch((e: unknown) =>
                  setActionError(e instanceof Error ? e.message : 'Could not cancel. Try again.')
                )
                .finally(() => setCancelling(null));
            },
          },
        ]
      );
    },
    [api, account, visits, calendarScope]
  );

  /**
   * After a move: say where it went, rewrite the phone's calendar event if the
   * patient added one (never prompts), and reload the list.
   */
  const onMoved = useCallback(
    (moved: Appointment) => {
      setMoving(null);
      setActionError(null);
      const when = `${formatDate(moved.start_time)} at ${formatTime(moved.start_time)}`;
      setCalendarNote(`Moved to ${when}.`);
      void refreshCalendarEvent(moved, { scope: calendarScope, audience: 'patient' })
        .then((r) => {
          if (r === 'updated') setCalendarNote(`Moved to ${when}. Your calendar is updated.`);
        })
        .catch(() => undefined);
      void visits.reload();
    },
    [calendarScope, visits]
  );

  const onCalendarMessage = useCallback((message: string | null, isError?: boolean) => {
    setCalendarNote(message && !isError ? message : null);
    setActionError(message && isError ? message : null);
  }, []);

  return (
    <View style={styles.fill}>
      <View style={[styles.segmentWrap, { paddingHorizontal: gutter }]}>
        <View style={styles.segment}>
          {(['upcoming', 'past'] as const).map((value) => (
            <Pressable
              key={value}
              onPress={() => setSegment(value)}
              accessibilityRole="tab"
              accessibilityState={{ selected: segment === value }}
              style={[styles.segmentItem, segment === value && styles.segmentItemOn]}
            >
              <Text style={[styles.segmentLabel, segment === value && styles.segmentLabelOn]}>
                {value === 'upcoming' ? 'Upcoming' : 'Past'}
              </Text>
            </Pressable>
          ))}
        </View>
      </View>

      {visits.error || actionError ? (
        <View style={{ paddingHorizontal: gutter }}>
          <ErrorNote
            message={(visits.error ?? actionError) as string}
            onRetry={visits.error ? () => void visits.retry() : undefined}
          />
        </View>
      ) : null}
      {calendarNote ? (
        <Text style={[styles.note, { paddingHorizontal: gutter }]} accessibilityLiveRegion="polite">{calendarNote}</Text>
      ) : null}

      {visits.loading ? (
        <View style={{ paddingHorizontal: gutter, paddingTop: space.sm }}>
          <Skeleton rows={4} />
        </View>
      ) : (
      <FlatList
        initialNumToRender={12}
        windowSize={9}
        removeClippedSubviews
        data={rows}
        keyExtractor={(a) => a.id}
        contentContainerStyle={[styles.list, { paddingHorizontal: gutter }]}
        refreshControl={
          <RefreshControl refreshing={visits.refreshing} onRefresh={visits.refresh} tintColor={colors.accent} />
        }
        ListEmptyComponent={
          visits.error ? null : <EmptyState
            icon={<CalendarDays size={34} color={colors.textFaint} />}
            title={segment === 'upcoming' ? 'Nothing booked' : 'No past visits'}
            hint={segment === 'upcoming' ? 'Your care team will confirm new appointments here.' : undefined}
          />
        }
        renderItem={({ item }) => {
          const date = toDate(item.start_time) ?? new Date(NaN);
          return (
            <Card style={styles.row}>
              <View style={styles.dateCol}>
                <Text style={styles.month}>
                  {date.toLocaleDateString(undefined, { month: 'short' }).toUpperCase()}
                </Text>
                <Text style={styles.day}>{date.getDate()}</Text>
              </View>
              <View style={styles.rule} />
              <View style={styles.grow}>
                <Text style={styles.title}>{item.reason ?? item.appointment_type ?? 'Appointment'}</Text>
                <Text style={styles.meta}>
                  {formatTime(item.start_time)} ·{' '}
                  {fullName(item.provider?.first_name, item.provider?.last_name, 'Care team')}
                </Text>
                <View style={styles.chips}>
                  {item.meeting_url ? <Chip label="Video" tone="success" /> : null}
                  {item.status && item.status !== 'scheduled' ? (
                    <Chip
                      label={humanStatus(item.status)}
                      tone={item.status === 'cancelled' ? 'danger' : 'neutral'}
                    />
                  ) : null}
                </View>
                <View style={styles.actions}>
                  {segment === 'upcoming' && calendarEligible(item) ? (
                    <CalendarButton appointment={item} audience="patient" onMessage={onCalendarMessage} compact />
                  ) : null}
                  {segment === 'upcoming' && actorIsPortal && canPatientReschedule(item) ? (
                    <Pressable
                      onPress={() => setMoving(item)}
                      accessibilityRole="button"
                      accessibilityLabel={`Reschedule the appointment on ${formatDate(item.start_time)}`}
                      style={({ pressed }) => [styles.moveBtn, pressed && { opacity: 0.6 }]}
                    >
                      <CalendarClock size={16} color={colors.accent} />
                      <Text style={styles.moveLabel}>Reschedule</Text>
                    </Pressable>
                  ) : null}
                </View>
              </View>

              {isJoinable(item) ? (
                <Pressable
                  onPress={() => void Linking.openURL(item.meeting_url as string).catch(() => undefined)}
                  accessibilityRole="button"
                  accessibilityLabel="Join this video visit"
                  style={styles.joinBtn}
                >
                  <Video size={18} color={colors.onAccent} />
                </Pressable>
              ) : segment === 'upcoming' && actorIsPortal && canPatientCancel(item) ? (
                <Pressable
                  onPress={() => confirmCancel(item)}
                  disabled={cancelling !== null}
                  accessibilityRole="button"
                  accessibilityLabel={`Cancel the appointment on ${formatDate(item.start_time)}`}
                  accessibilityHint="Asks you to confirm before cancelling"
                  style={({ pressed }) => [styles.cancelBtn, pressed && { opacity: 0.7 }]}
                >
                  <Text style={styles.cancelLabel}>{cancelling === item.id ? '…' : 'Cancel'}</Text>
                </Pressable>
              ) : null}
            </Card>
          );
        }}
      />
      )}
      <RescheduleSheet appointment={moving} onClose={() => setMoving(null)} onMoved={onMoved} />
    </View>
  );
};

const useStyles = makeStyles((c) => StyleSheet.create({
  fill: { flex: 1, backgroundColor: c.bg },
  segmentWrap: { paddingTop: space.md, paddingBottom: space.sm },
  segment: {
    minHeight: 44,
    flexDirection: 'row',
    gap: 3,
    padding: 3,
    borderRadius: 9,
    backgroundColor: c.surface,
    borderWidth: 1,
    borderColor: c.hairline,
  },
  segmentItem: { flex: 1, borderRadius: 7, alignItems: 'center', justifyContent: 'center' },
  segmentItemOn: { backgroundColor: c.raised },
  segmentLabel: { ...type.sm, color: c.textMuted },
  segmentLabelOn: { color: c.text, fontWeight: '600' },
  list: { paddingVertical: space.sm, gap: space.sm, flexGrow: 1 },
  note: { ...type.sm, color: c.successText, paddingBottom: space.xs },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.md },
  dateCol: { width: 46, alignItems: 'center' },
  month: { ...type.xs, color: c.textMuted, letterSpacing: 0.5 },
  day: { ...type.xl, color: c.text, fontWeight: '700' },
  rule: { width: 1, alignSelf: 'stretch', backgroundColor: c.hairline },
  grow: { flex: 1, minWidth: 0 },
  title: { ...type.md, color: c.text, fontWeight: '600' },
  meta: { ...type.sm, color: c.textSecondary, marginTop: 3 },
  chips: { flexDirection: 'row', gap: 6, marginTop: space.sm },
  actions: { flexDirection: 'row', flexWrap: 'wrap', columnGap: space.lg, alignItems: 'center' },
  moveBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 36, marginTop: space.xs, paddingHorizontal: 2 },
  moveLabel: { ...type.sm, fontWeight: '600', color: c.accent },
  cancelBtn: {
    minHeight: 44,
    minWidth: 64,
    paddingHorizontal: space.sm,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: c.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cancelLabel: { ...type.sm, color: c.danger, fontWeight: '600' },
  joinBtn: {
    width: 44,
    height: 44,
    borderRadius: radius.md,
    backgroundColor: c.accentFrom,
    alignItems: 'center',
    justifyContent: 'center',
  },
}));
