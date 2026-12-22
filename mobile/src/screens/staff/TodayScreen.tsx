import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator, AppState, Linking, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View,
} from 'react-native';
import { Check, ChevronRight, FileWarning, ListTodo, Tent, Video, X } from 'lucide-react-native';
import type { Appointment, Camp, PendingReview, Task } from '@/lib/api';
import { useSession } from '@/context/SessionContext';
import { useActivePatient } from '@/context/ActivePatientContext';
import { Card, Chip, ErrorNote, PrimaryButton, SecondaryButton, SectionLabel, Skeleton } from '@/components/ui';
import { daySummary, greetingFor, isJoinable, nextStatusStep, nextVisit, relativeTo } from '@/lib/agenda';
import { useLayout } from '@/lib/device';
import { canUseCamps } from '@/lib/permissions';
import { formatTime, fullName, humanStatus, isPastDue, isToday } from '@/lib/useResource';
import { hasLiveBoard } from '@/lib/camps';
import { radius, space, type } from '@/theme/tokens';
import { makeStyles, useTheme } from '@/theme';
import { timeOf } from '@/lib/time';

/** What this screen needs from the navigator it is mounted in. */
interface Nav {
  navigate: (screen: string, params?: Record<string, unknown>) => void;
}

/**
 * The staff landing screen, composed from what this account may actually see.
 *
 * Four roles share this screen and get four different days out of it. A
 * clinician opens on the review queue and their list; a receptionist has no
 * `ehr.view` so the queue is not merely empty for them, it is not requested —
 * asking would 403 and paint a red error across the first thing they see each
 * morning.
 *
 * Every section is both capability-gated and empty-gated: nothing renders a
 * panel to say it has nothing to say.
 *
 * And everything on it is a door. A landing screen that reports the day but
 * makes you navigate somewhere else to act on it costs two taps for every
 * item and teaches people to skip it. So each row launches the place it is
 * about: an appointment opens that patient, the camp banner opens that camp's
 * board, the task count opens Tasks.
 */
export const StaffTodayScreen: React.FC<{ navigation?: Nav }> = ({ navigation }) => {
  const { colors, tint } = useTheme();
  const styles = useStyles();
  const { api, account, role, can } = useSession();
  const { setPatient } = useActivePatient();
  const { gutter, isTablet } = useLayout();
  const [opening, setOpening] = useState<string | null>(null);

  const mayReview = can('ehr');
  const maySeeSchedule = can('appointments');
  const maySeeTasks = can('practiceManagement');
  const maySeeCamps = canUseCamps(role);

  const [queue, setQueue] = useState<PendingReview[]>([]);
  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [camps, setCamps] = useState<Camp[]>([]);
  const [refreshing, setRefreshing] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [stepping, setStepping] = useState<string | null>(null);
  const mayEditVisits = can('appointments', 'edit');
  const [error, setError] = useState<string | null>(null);

  /**
   * Four independent reads, settled together.
   *
   * `allSettled` rather than `all`: a practice on a plan without camps gets a
   * 402 from that one endpoint, and one gated feature must not blank the
   * other three sections.
   */
  const load = useCallback(async () => {
    const [reviews, appts, taskRows, campRows] = await Promise.allSettled([
      mayReview ? api.listPendingReviews(10) : Promise.resolve([]),
      maySeeSchedule ? api.listAppointments() : Promise.resolve([]),
      maySeeTasks ? api.listTasks() : Promise.resolve([]),
      maySeeCamps ? api.listCamps({ status: 'in_progress' }) : Promise.resolve([]),
    ]);

    if (reviews.status === 'fulfilled') setQueue(reviews.value);
    if (appts.status === 'fulfilled') setAppointments(appts.value);
    if (taskRows.status === 'fulfilled') setTasks(taskRows.value);
    if (campRows.status === 'fulfilled') setCamps(campRows.value);

    // Only the two that define the screen are worth interrupting it for.
    const broke = [reviews, appts].find((r) => r.status === 'rejected');
    setError(
      broke && broke.status === 'rejected'
        ? broke.reason instanceof Error
          ? broke.reason.message
          : 'Could not load today.'
        : null
    );
    setRefreshing(false);
    setLoaded(true);
  }, [api, mayReview, maySeeSchedule, maySeeTasks, maySeeCamps]);

  useEffect(() => {
    void load();
  }, [load]);

  // A day screen left open in a pocket goes stale: re-read it on return to
  // the app, at most once a minute.
  useEffect(() => {
    let last = Date.now();
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active' && Date.now() - last > 60_000) {
        last = Date.now();
        void load();
      }
    });
    return () => sub.remove();
  }, [load]);

  /** Start or complete a visit, updating the row in place. */
  const stepVisit = useCallback(
    async (appointment: Appointment, status: 'in_progress' | 'completed') => {
      setStepping(appointment.id);
      setError(null);
      try {
        const updated = await api.setAppointmentStatus(appointment.id, status);
        setAppointments((rows) =>
          rows.map((r) => (r.id === appointment.id ? { ...r, ...updated, status: updated?.status ?? status } : r))
        );
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Could not update the visit.');
      } finally {
        setStepping(null);
      }
    },
    [api]
  );

  const review = useCallback(
    async (record: PendingReview, decision: 'accepted' | 'rejected') => {
      setBusyId(record.id);
      try {
        await api.reviewDocument(record.id, decision);
        // Drop it locally rather than refetching: the row is gone either way
        // and the queue should not flicker while the request settles.
        setQueue((rows) => rows.filter((r) => r.id !== record.id));
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Could not record that decision.');
      } finally {
        setBusyId(null);
      }
    },
    [api]
  );

  /**
   * Open a patient wherever their id turns up.
   *
   * Rows carry a patient_id and a name, not a patient row, so the record is
   * fetched and put in ActivePatientContext before navigating — which is what
   * makes Patients and Chart both land on the right person. A failed fetch
   * still navigates: an empty roster the person can search is better than a
   * tap that does nothing.
   */
  const openPatient = useCallback(
    async (patientId: string | null | undefined, key: string) => {
      if (!patientId || !can('patients')) return;
      setOpening(key);
      try {
        setPatient(await api.getPatient(patientId));
      } catch {
        /* fall through — Patients opens on its roster */
      } finally {
        setOpening(null);
        navigation?.navigate('Patients');
      }
    },
    [api, can, navigation, setPatient]
  );

  const todays = useMemo(
    () =>
      appointments
        .filter((a) => isToday(a.start_time))
        .sort((a, b) => timeOf(a.start_time) - timeOf(b.start_time)),
    [appointments]
  );

  const openTasks = useMemo(
    () => tasks.filter((t) => !/^(completed|complete|done|closed|cancelled)$/i.test(String(t.status ?? ''))),
    [tasks]
  );

  const running = useMemo(() => camps.filter(hasLiveBoard), [camps]);
  const upNext = useMemo(() => nextVisit(todays), [todays]);
  const summary = useMemo(() => daySummary(todays), [todays]);
  const step = upNext && mayEditVisits ? nextStatusStep(upNext.status) : null;

  const overdue = useMemo(() => openTasks.filter((t) => isPastDue(t.dueDate)).length, [openTasks]);

  const name = [account?.firstName, account?.lastName].filter(Boolean).join(' ') || 'there';

  return (
    <ScrollView
      style={styles.fill}
      contentContainerStyle={[styles.content, { paddingHorizontal: gutter }]}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={() => {
            setRefreshing(true);
            void load();
          }}
          tintColor={colors.accent}
        />
      }
    >
      <View>
        <Text style={styles.greeting} accessibilityRole="header">
          {greetingFor(new Date())}, {name}
        </Text>
        <Text style={styles.date}>
          {new Date().toLocaleDateString(undefined, {
            weekday: 'long',
            day: 'numeric',
            month: 'long',
          })}
        </Text>
      </View>

      {error ? <ErrorNote message={error} onRetry={() => void load()} /> : null}

      {!loaded ? <Skeleton rows={3} /> : null}

      {loaded && maySeeSchedule ? (
        <View style={styles.stats} accessibilityRole="summary">
          <Stat label="Booked today" value={summary.booked} />
          <Stat label="Still to come" value={summary.remaining} />
          <Stat label="Completed" value={summary.done} />
        </View>
      ) : null}

      {/* The visit that matters now, with the two things done to it from a
          phone: join the video room, and move it along. */}
      {loaded && upNext ? (
        <Card style={styles.nowCard}>
          <View style={styles.nowHeader}>
            <Text style={styles.nowLabel}>
              {/^in[_-]progress$/i.test(upNext.status) ? 'IN PROGRESS' : 'NEXT UP'}
            </Text>
            <Text style={styles.nowWhen}>
              {formatTime(upNext.start_time)} · {relativeTo(upNext.start_time)}
            </Text>
          </View>
          <Pressable
            onPress={() => void openPatient(upNext.patient_id, upNext.id)}
            disabled={!can('patients')}
            accessibilityRole="button"
            accessibilityLabel={`Open ${upNext.patient ?? 'patient'}`}
            style={({ pressed }) => [pressed && styles.pressed]}
          >
            <Text style={styles.nowPatient}>{upNext.patient ?? 'Patient'}</Text>
            <Text style={styles.fileMeta}>
              {[upNext.reason ?? upNext.appointment_type, upNext.doctor, upNext.meeting_url ? 'Video visit' : null]
                .filter(Boolean)
                .join(' · ')}
            </Text>
          </Pressable>
          {isJoinable(upNext) || step ? (
            <View style={styles.nowActions}>
              {isJoinable(upNext) ? (
                <PrimaryButton
                  label="Join video"
                  icon={<Video size={16} color={colors.onAccent} />}
                  onPress={() => void Linking.openURL(upNext.meeting_url as string).catch(() => undefined)}
                  style={styles.fill}
                />
              ) : null}
              {step ? (
                <SecondaryButton
                  label={step.label}
                  busy={stepping === upNext.id}
                  onPress={() => void stepVisit(upNext, step.status)}
                  style={styles.fill}
                />
              ) : null}
            </View>
          ) : null}
        </Card>
      ) : null}

      {/* A camp in progress outranks everything else on the screen: somebody is
          standing in a field with a queue in front of them. */}
      {running.length > 0 && (
        <Pressable
          onPress={() =>
            // One running camp opens straight onto its board; several open the
            // list, because picking is the next decision either way.
            navigation?.navigate('Camps', running.length === 1 ? { campId: running[0]?.id } : undefined)
          }
          accessibilityRole="button"
          accessibilityLabel={
            running.length === 1 ? `Open ${running[0]?.name}` : `Open ${running.length} running camps`
          }
          style={({ pressed }) => [pressed && styles.pressed]}
        >
          <Card style={styles.campCard}>
            <View style={styles.rowHeader}>
              <View style={[styles.icon, { backgroundColor: tint.successSoft }]}>
                <Tent size={17} color={colors.success} />
              </View>
              <View style={styles.fill}>
                <Text style={styles.queueTitle}>
                  {running.length === 1 ? running[0]?.name : `${running.length} camps running`}
                </Text>
                <Text style={styles.queueHint}>
                  {running.length === 1
                    ? `${running[0]?.registrationCount ?? 0} registered${running[0]?.locationName ? ` · ${running[0].locationName}` : ''}`
                    : 'Tap to run a desk or watch a board'}
                </Text>
              </View>
              <ChevronRight size={18} color={colors.textFaint} />
            </View>
          </Card>
        </Pressable>
      )}

      {mayReview && queue.length > 0 && (
        <Card style={styles.queueCard}>
          <View style={styles.rowHeader}>
            <View style={[styles.icon, { backgroundColor: tint.warningSoft }]}>
              <FileWarning size={18} color={colors.warningText} />
            </View>
            <View style={styles.fill}>
              <Text style={styles.queueTitle}>Patient uploads awaiting review</Text>
              <Text style={styles.queueHint}>Sent through secure messaging</Text>
            </View>
            <Chip label={String(queue.length)} tone="warning" />
            <Pressable
              onPress={() => navigation?.navigate('Approvals')}
              accessibilityRole="button"
              accessibilityLabel="Open the approvals queue"
              hitSlop={8}
              style={({ pressed }) => [styles.viewAll, pressed && styles.pressed]}
            >
              <Text style={styles.viewAllText}>View all</Text>
              <ChevronRight size={14} color={colors.accent} />
            </Pressable>
          </View>

          <View style={styles.queueRows}>
            {queue.map((record) => (
              <View
                key={record.id}
                style={[styles.queueRow, isTablet && styles.queueRowWide]}
              >
                {/* Tapping the document opens the patient it belongs to —
                    reviewing means knowing whose it is. Accept and reject stay
                    separate controls so neither is hit by accident. */}
                <Pressable
                  onPress={() => void openPatient(record.patient_id, record.id)}
                  disabled={!can('patients')}
                  accessibilityRole="button"
                  accessibilityLabel={`Open ${record.patient_name ?? 'patient'}`}
                  style={({ pressed }) => [styles.fill, pressed && styles.pressed]}
                >
                  <Text numberOfLines={1} style={styles.fileName}>{record.title}</Text>
                  <Text style={styles.fileMeta}>
                    {opening === record.id
                      ? 'Opening…'
                      : [record.patient_name, record.patient_mrn].filter(Boolean).join(' · ')}
                  </Text>
                </Pressable>

                <View style={styles.queueActions}>
                  {/* Accept sits after the file name, never before a chance to
                      read it — reviewing means reading, not rubber-stamping. */}
                  <Pressable
                    onPress={() => void review(record, 'accepted')}
                    disabled={busyId === record.id}
                    accessibilityRole="button"
                    accessibilityLabel={`Accept ${record.title}`}
                    style={styles.accept}
                  >
                    {busyId === record.id ? (
                      <ActivityIndicator color={colors.onAccent} size="small" />
                    ) : (
                      <>
                        <Check size={13} color={colors.onAccent} />
                        <Text style={styles.acceptLabel}>Accept</Text>
                      </>
                    )}
                  </Pressable>
                  <Pressable
                    onPress={() => void review(record, 'rejected')}
                    disabled={busyId === record.id}
                    accessibilityRole="button"
                    accessibilityLabel={`Reject ${record.title}`}
                    style={styles.reject}
                  >
                    <X size={14} color={colors.textSecondary} />
                  </Pressable>
                </View>
              </View>
            ))}
          </View>
        </Card>
      )}

      {maySeeSchedule && (
        <View style={styles.section}>
          <SectionLabel>Today's schedule</SectionLabel>
          <Card style={todays.length ? styles.listCard : undefined}>
            {todays.length === 0 ? (
              <Text style={styles.placeholder}>Nothing booked for today.</Text>
            ) : (
              todays.slice(0, 6).map((appointment, index) => (
                <Pressable
                  key={appointment.id}
                  onPress={() => void openPatient(appointment.patient_id, appointment.id)}
                  disabled={!can('patients')}
                  accessibilityRole="button"
                  accessibilityLabel={`${formatTime(appointment.start_time)}, ${appointment.patient ?? 'patient'}`}
                  style={({ pressed }) => [
                    styles.apptRow,
                    index > 0 && styles.apptRowDivided,
                    pressed && styles.pressed,
                  ]}
                >
                  <Text style={styles.apptTime}>{formatTime(appointment.start_time)}</Text>
                  <View style={styles.fill}>
                    {/* Who, then why. A list of reasons with no names is no use
                        on a ward round; the name is what you are looking for. */}
                    <Text numberOfLines={1} style={styles.apptTitle}>
                      {appointment.patient ?? appointment.reason ?? 'Appointment'}
                    </Text>
                    <Text numberOfLines={1} style={styles.fileMeta}>
                      {opening === appointment.id
                        ? 'Opening…'
                        : [
                            appointment.reason ?? appointment.appointment_type,
                            appointment.provider
                              ? fullName(appointment.provider.first_name, appointment.provider.last_name, '')
                              : appointment.doctor,
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                    </Text>
                  </View>
                  <Chip label={`${humanStatus(appointment.status)}${appointment.responded_via === 'whatsapp' ? ' · via WhatsApp' : ''}`} tone="neutral" />
                </Pressable>
              ))
            )}
          </Card>
          {todays.length > 6 ? (
            <Text style={styles.more}>and {todays.length - 6} more in Schedule</Text>
          ) : null}
        </View>
      )}

      {maySeeTasks && openTasks.length > 0 && (
        <Pressable
          onPress={() => navigation?.navigate('Tasks')}
          accessibilityRole="button"
          accessibilityLabel={`${openTasks.length} open tasks`}
          style={({ pressed }) => [pressed && styles.pressed]}
        >
          <Card style={styles.rowHeader}>
            <View style={[styles.icon, { backgroundColor: tint.accentSoft }]}>
              <ListTodo size={17} color={colors.accent} />
            </View>
            <View style={styles.fill}>
              <Text style={styles.queueTitle}>
                {openTasks.length} open task{openTasks.length === 1 ? '' : 's'}
              </Text>
              <Text style={styles.queueHint}>
                {overdue > 0 ? `${overdue} overdue` : 'None overdue'}
              </Text>
            </View>
            <ChevronRight size={18} color={colors.textFaint} />
          </Card>
        </Pressable>
      )}
    </ScrollView>
  );
};

const Stat: React.FC<{ label: string; value: number }> = ({ label, value }) => {
  const styles = useStyles();
  return (
    <View style={styles.stat} accessible accessibilityLabel={`${label}: ${value}`}>
      <Text style={styles.statValue}>{value}</Text>
      <Text style={styles.statLabel} numberOfLines={2}>
        {label}
      </Text>
    </View>
  );
};

const useStyles = makeStyles((c, t) => StyleSheet.create({
  viewAll: { flexDirection: 'row', alignItems: 'center', gap: 2, minHeight: 40, paddingLeft: space.sm },
  viewAllText: { ...type.sm, color: c.accent, fontWeight: '600' },
  fill: { flex: 1, minWidth: 0 },
  stats: { flexDirection: 'row', gap: space.sm },
  stat: {
    flex: 1,
    backgroundColor: c.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: c.border,
    paddingVertical: space.md,
    paddingHorizontal: space.md,
  },
  statValue: { ...type.display, color: c.text, fontWeight: '700' },
  statLabel: { ...type.xs, color: c.textSecondary, marginTop: 2 },
  nowCard: { backgroundColor: t.accentSoft, gap: space.sm },
  nowHeader: { flexDirection: 'row', alignItems: 'center', gap: space.sm, flexWrap: 'wrap' },
  nowLabel: { ...type.xs, color: c.accent, fontWeight: '700', letterSpacing: 0.6 },
  nowWhen: { ...type.xs, color: c.textMuted },
  nowPatient: { ...type.lg, color: c.text, fontWeight: '600' },
  nowActions: { flexDirection: 'row', gap: space.sm, marginTop: space.xs, flexWrap: 'wrap' },
  content: { paddingVertical: space.lg, gap: space.lg, backgroundColor: c.bg },
  greeting: { ...type.display, color: c.text, fontWeight: '700', letterSpacing: -0.3 },
  date: { ...type.sm, color: c.textSecondary, marginTop: 2 },
  error: { ...type.sm, color: c.danger },
  campCard: { borderColor: c.success },
  queueCard: { borderColor: t.warningBorder },
  rowHeader: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  icon: {
    width: 34,
    height: 34,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
  },
  queueTitle: { ...type.base, color: c.text, fontWeight: '600' },
  queueHint: { ...type.xs, color: c.textSecondary, marginTop: 2 },
  queueRows: { gap: space.sm, marginTop: space.md },
  queueRow: {
    backgroundColor: t.tileFill,
    borderRadius: radius.sm,
    padding: space.md,
    gap: space.sm,
  },
  // Phones stack the row; tablets have the width to put actions inline.
  queueRowWide: { flexDirection: 'row', alignItems: 'center' },
  fileName: { ...type.sm, color: c.text, fontWeight: '600' },
  fileMeta: { ...type.xs, color: c.textSecondary, marginTop: 2 },
  queueActions: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  accept: {
    minHeight: 44,
    paddingHorizontal: space.md,
    borderRadius: radius.sm,
    backgroundColor: c.accentFrom,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  acceptLabel: { ...type.xs, color: c.onAccent, fontWeight: '600' },
  reject: {
    width: 44,
    height: 44,
    borderRadius: radius.sm,
    backgroundColor: t.neutralSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pressed: { opacity: 0.7 },
  section: { gap: space.sm },
  listCard: { paddingVertical: space.sm },
  apptRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingVertical: space.sm,
  },
  apptRowDivided: { borderTopWidth: 1, borderTopColor: c.hairline },
  apptTime: { ...type.sm, color: c.accent, fontWeight: '700', minWidth: 72 },
  apptTitle: { ...type.base, color: c.text, fontWeight: '500' },
  placeholder: { ...type.base, color: c.textSecondary },
  more: { ...type.xs, color: c.textMuted },
}));
