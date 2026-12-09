import React, { useCallback, useMemo, useState } from 'react';
import { Alert, Linking, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import {
  CalendarDays, CalendarPlus, ChevronRight, ClipboardList, CreditCard, MessageSquare, Video,
} from 'lucide-react-native';
import { useSession } from '@/context/SessionContext';
import {
  Card, ErrorNote, PrimaryButton, SecondaryButton, SectionLabel, Skeleton,
} from '@/components/ui';
import { formatDate, formatTime, fullName, isUpcoming, useResource } from '@/lib/useResource';
import {
  CANCEL_FEE_WARNING, canPatientCancel, cancelledMessage, formatMoney, greetingFor, isJoinable, nextVisit, relativeTo, totalOutstanding,
  unpaidInvoices,
} from '@/lib/agenda';
import { useLayout } from '@/lib/device';
import { radius, space, type, HIT_SLOP_MIN } from '@/theme/tokens';
import { makeStyles, useTheme } from '@/theme';
import type { Appointment, FormSubmission, PatientInvoices } from '@/lib/api';
import { timeOf } from '@/lib/time';
import { removeCalendarEvent } from '@/lib/deviceCalendar';
import { useCalendarScope } from '@/components/CalendarButton';

const OUTSTANDING_FORM = /^(pending|requested|sent|in_progress|draft)$/i;

interface HomeData {
  appointments: Appointment[];
  unread: number;
  billing: PatientInvoices | null;
  forms: FormSubmission[];
}

/**
 * The patient's landing screen, modelled on what client-portal apps converge
 * on: the next visit with the actions that apply to it (join, cancel), then
 * whatever is waiting on the patient — a balance to pay, forms to complete,
 * unread messages. Each card is a door to the place that finishes the job,
 * and a card with nothing to say is not drawn.
 *
 * One request fan-out, settled together: a practice without billing (or a
 * patient signed in with a staff-issued credential, who cannot reach the
 * portal-only routes) must not blank the appointment card.
 */
export const PatientHomeScreen: React.FC<{
  onOpenMessages: () => void;
  onOpenVisits: () => void;
  onOpenBook: () => void;
  onOpenBilling: () => void;
  onOpenForms: () => void;
}> = ({ onOpenMessages, onOpenVisits, onOpenBook, onOpenBilling, onOpenForms }) => {
  const { colors } = useTheme();
  const styles = useStyles();
  const { api, account, actorIsPortal } = useSession();
  const calendarScope = useCalendarScope();
  const { gutter, maxContentWidth } = useLayout();
  const [cancelling, setCancelling] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const patientId = account?.id;

  const home = useResource<HomeData>(async () => {
    if (!patientId) return { appointments: [], unread: 0, billing: null, forms: [] };
    const [appointments, unread, billing, forms] = await Promise.allSettled([
      api.listPatientAppointments(patientId),
      api.unreadCount(),
      actorIsPortal ? api.listPatientInvoices(patientId) : Promise.resolve(null),
      actorIsPortal ? api.listFormSubmissions(patientId) : Promise.resolve([]),
    ]);
    // The appointment list is the screen; if it failed, say so.
    if (appointments.status === 'rejected') throw appointments.reason;
    return {
      appointments: appointments.value,
      unread: unread.status === 'fulfilled' ? unread.value : 0,
      billing: billing.status === 'fulfilled' ? billing.value : null,
      forms: forms.status === 'fulfilled' ? forms.value : [],
    };
  }, [api, patientId, actorIsPortal]);

  const appointments = home.data?.appointments ?? [];
  const next = useMemo(() => nextVisit(appointments), [appointments]);
  const recent = useMemo(
    () =>
      appointments
        .filter((a) => !isUpcoming(a.start_time))
        .sort((a, b) => timeOf(b.start_time) - timeOf(a.start_time))
        .slice(0, 3),
    [appointments]
  );
  const invoices = home.data?.billing?.invoices ?? [];
  const owed = useMemo(() => totalOutstanding(invoices), [invoices]);
  const owedCount = useMemo(() => unpaidInvoices(invoices).length, [invoices]);
  const formsDue = useMemo(
    () => (home.data?.forms ?? []).filter((f) => OUTSTANDING_FORM.test(String(f.status ?? ''))).length,
    [home.data?.forms]
  );
  const unread = home.data?.unread ?? 0;

  const join = useCallback(async (url: string) => {
    // Prefer the provider's own app; the OS falls back to a browser when it is
    // not installed, which is the behaviour we want rather than a webview.
    await Linking.openURL(url).catch(() =>
      setActionError('Could not open the video visit link. Try again, or contact your practice.')
    );
  }, []);

  const confirmCancel = useCallback(
    (appointment: Appointment) => {
      if (!patientId) return;
      Alert.alert(
        'Cancel this appointment?',
        `${formatDate(appointment.start_time)} at ${formatTime(appointment.start_time)}. ${CANCEL_FEE_WARNING}`,
        [
          { text: 'Keep it', style: 'cancel' },
          {
            text: 'Cancel appointment',
            style: 'destructive',
            onPress: () => {
              setCancelling(appointment.id);
              setActionError(null);
              setNotice(null);
              api
                .cancelAppointment(patientId, appointment.id)
                .then((out) => {
                  setNotice(cancelledMessage(out?.fee, home.data?.billing?.currency));
                  return removeCalendarEvent(calendarScope, appointment.id).catch(() => false);
                })
                .then(() => home.reload())
                .catch((e: unknown) =>
                  setActionError(e instanceof Error ? e.message : 'Could not cancel. Try again.')
                )
                .finally(() => setCancelling(null));
            },
          },
        ]
      );
    },
    [api, patientId, home, calendarScope]
  );

  return (
    <ScrollView
      style={styles.fill}
      contentContainerStyle={[styles.content, { paddingHorizontal: gutter, maxWidth: maxContentWidth }]}
      refreshControl={
        <RefreshControl refreshing={home.refreshing} onRefresh={home.refresh} tintColor={colors.accent} />
      }
    >
      <View accessibilityRole="header">
        <Text style={styles.greeting}>
          {greetingFor(new Date())}, {account?.firstName ?? 'there'}
        </Text>
        <Text style={styles.date}>
          {new Date().toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })}
        </Text>
      </View>

      {home.loading ? <Skeleton rows={3} /> : null}
      {home.error ? <ErrorNote message={home.error} onRetry={() => void home.retry()} /> : null}
      {actionError ? <ErrorNote message={actionError} /> : null}
      {notice ? <Text style={styles.notice} accessibilityLiveRegion="polite">{notice}</Text> : null}

      {!home.loading && next ? (
        <Card style={styles.nextCard}>
          <View style={styles.nextHeader}>
            <Text style={styles.nextLabel}>NEXT VISIT</Text>
            <Text style={styles.nextWhen}>{relativeTo(next.start_time)}</Text>
          </View>

          <Text style={styles.nextTitle}>{next.reason ?? next.appointment_type ?? 'Appointment'}</Text>
          <Text style={styles.nextProvider}>
            {fullName(next.provider?.first_name, next.provider?.last_name, 'Your care team')}
          </Text>
          <Text style={styles.nextMeta}>
            {formatDate(next.start_time)} · {formatTime(next.start_time)}
            {next.meeting_url ? ' · Video visit' : ''}
          </Text>
          {next.meeting_url && !isJoinable(next) ? (
            <Text style={styles.nextHint}>The Join button appears 15 minutes before the start.</Text>
          ) : null}

          <View style={styles.nextActions}>
            {isJoinable(next) ? (
              <PrimaryButton
                label="Join video visit"
                icon={<Video size={17} color={colors.onAccent} />}
                onPress={() => void join(next.meeting_url as string)}
                style={styles.fullWidth}
              />
            ) : null}
            <View style={styles.actionRow}>
              <SecondaryButton label="All visits" onPress={onOpenVisits} style={styles.grow} />
              {canPatientCancel(next) && actorIsPortal ? (
                <SecondaryButton
                  label="Cancel"
                  destructive
                  busy={cancelling === next.id}
                  onPress={() => confirmCancel(next)}
                  accessibilityHint="Asks you to confirm before cancelling"
                  style={styles.grow}
                />
              ) : null}
            </View>
          </View>
        </Card>
      ) : null}

      {!home.loading && !home.error && !next ? (
        <DoorCard
          icon={<CalendarPlus size={19} color={colors.accent} />}
          title="No upcoming appointments"
          hint="Book a time that suits you"
          onPress={onOpenBook}
        />
      ) : null}

      {owed > 0 ? (
        <DoorCard
          icon={<CreditCard size={19} color={colors.warningText} />}
          title={`${formatMoney(owed, home.data?.billing?.currency)} to pay`}
          hint={`${owedCount} ${owedCount === 1 ? 'invoice' : 'invoices'}${home.data?.billing?.cardPayments ? ' · Pay by card' : ''}`}
          onPress={onOpenBilling}
          tone="warning"
        />
      ) : null}

      {formsDue > 0 ? (
        <DoorCard
          icon={<ClipboardList size={19} color={colors.accent} />}
          title={`${formsDue} ${formsDue === 1 ? 'form' : 'forms'} to complete`}
          hint="Your practice needs these before your visit"
          onPress={onOpenForms}
        />
      ) : null}

      {unread > 0 ? (
        <DoorCard
          icon={<MessageSquare size={19} color={colors.accent} />}
          title={`${unread} unread ${unread === 1 ? 'message' : 'messages'}`}
          hint="From your care team"
          onPress={onOpenMessages}
          tone="accent"
        />
      ) : null}

      {recent.length > 0 ? (
        <View style={styles.section}>
          <SectionLabel>Recent visits</SectionLabel>
          {recent.map((a) => (
            <Pressable
              key={a.id}
              onPress={onOpenVisits}
              accessibilityRole="button"
              accessibilityLabel={`${a.reason ?? 'Visit'} on ${formatDate(a.start_time)}, open your visits`}
              style={({ pressed }) => [pressed && styles.pressed]}
            >
              <Card style={styles.pastRow}>
                <CalendarDays size={17} color={colors.textSecondary} />
                <View style={styles.grow}>
                  <Text style={styles.pastTitle}>{a.reason ?? a.appointment_type ?? 'Visit'}</Text>
                  <Text style={styles.hint}>
                    {formatDate(a.start_time)} ·{' '}
                    {fullName(a.provider?.first_name, a.provider?.last_name, 'Care team')}
                  </Text>
                </View>
                <ChevronRight size={17} color={colors.textFaint} />
              </Card>
            </Pressable>
          ))}
        </View>
      ) : null}
    </ScrollView>
  );
};

/** A one-line summary that opens the place where the job is finished. */
const DoorCard: React.FC<{
  icon: React.ReactNode;
  title: string;
  hint: string;
  onPress: () => void;
  tone?: 'accent' | 'warning';
}> = ({ icon, title, hint, onPress, tone }) => {
  const { colors } = useTheme();
  const styles = useStyles();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${title}. ${hint}`}
      style={({ pressed }) => [pressed && styles.pressed]}
    >
      <Card
        style={[
          styles.doorCard,
          tone === 'accent' && styles.doorAccent,
          tone === 'warning' && styles.doorWarning,
        ]}
      >
        {icon}
        <View style={styles.grow}>
          <Text style={styles.doorTitle}>{title}</Text>
          <Text style={styles.hint}>{hint}</Text>
        </View>
        <ChevronRight size={17} color={colors.textFaint} />
      </Card>
    </Pressable>
  );
};

const useStyles = makeStyles((c, t) => StyleSheet.create({
  fill: { flex: 1, backgroundColor: c.bg },
  notice: { ...type.sm, color: c.successText },
  content: { paddingVertical: space.lg, gap: space.md, alignSelf: 'center', width: '100%' },
  greeting: { ...type.display, color: c.text, fontWeight: '700', letterSpacing: -0.3 },
  date: { ...type.base, color: c.textSecondary, marginTop: 2 },
  nextCard: { backgroundColor: t.accentSoft },
  nextHeader: { flexDirection: 'row', alignItems: 'center', gap: space.sm, marginBottom: space.md },
  nextLabel: { ...type.xs, color: c.accent, fontWeight: '700', letterSpacing: 0.6 },
  nextWhen: { ...type.xs, color: c.textMuted },
  nextTitle: { ...type.lg, color: c.text, fontWeight: '600' },
  nextProvider: { ...type.base, color: c.textStrong, marginTop: 2 },
  nextMeta: { ...type.sm, color: c.textSecondary, marginTop: 4 },
  nextHint: { ...type.xs, color: c.textMuted, marginTop: space.sm },
  nextActions: { gap: space.sm, marginTop: space.md },
  actionRow: { flexDirection: 'row', gap: space.sm, flexWrap: 'wrap' },
  fullWidth: { alignSelf: 'stretch' },
  grow: { flex: 1, minWidth: 0 },
  doorCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    minHeight: HIT_SLOP_MIN + space.lg,
    paddingVertical: space.md,
  },
  doorAccent: { borderColor: c.accentFrom },
  doorWarning: { borderColor: t.warningBorder },
  doorTitle: { ...type.base, color: c.text, fontWeight: '600' },
  hint: { ...type.sm, color: c.textSecondary },
  pressed: { opacity: 0.7 },
  section: { gap: space.sm, marginTop: space.sm },
  pastRow: { flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.md, borderRadius: radius.lg },
  pastTitle: { ...type.base, color: c.text, fontWeight: '500' },
}));
