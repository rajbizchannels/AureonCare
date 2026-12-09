import React, { useCallback, useMemo, useState } from 'react';
import { Alert, FlatList, Linking, Platform, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { CalendarCheck, CalendarClock, ListOrdered, Mail, Phone, Trash2 } from 'lucide-react-native';
import { useSession } from '@/context/SessionContext';
import { Card, Chip, EmptyState, ErrorNote, Field, PrimaryButton, SecondaryButton, Segmented, Skeleton } from '@/components/ui';
import { formatDate, useResource } from '@/lib/useResource';
import { localDay } from '@/lib/time';
import { useLayout } from '@/lib/device';
import {
  WAITLIST_FILTERS, canRemoveFromWaitlist, mailtoUrl, offerHoursLeft, patientName, preferences, sortWaitlist,
  telUrl, waitlistStatus, type StaffWaitlistEntry, type WaitlistStatus,
} from '@/lib/waitlist';
import { radius, space, type } from '@/theme/tokens';
import { makeStyles, useTheme } from '@/theme';

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Confirm on native; on web (screenshots, tests) `Alert` has no buttons, so go straight on. */
const confirm = (title: string, message: string, action: string, onYes: () => void, destructive = false): void => {
  if (Platform.OS === 'web') { onYes(); return; }
  Alert.alert(title, message, [
    { text: 'Not now', style: 'cancel' },
    { text: action, style: destructive ? 'destructive' : 'default', onPress: onYes },
  ]);
};

/**
 * The waitlist, from the front desk (admin and receptionist only, as the
 * routes are). Who is waiting and what they asked for; call or email them
 * from the row; when a slot frees up, offer it to the next person for that
 * day (the server picks by priority, then who has waited longest, and holds
 * it for 24 hours but does not contact them); mark someone booked; and, for
 * an admin, remove an entry. Booking the slot itself is done in Schedule or
 * on the web calendar.
 */
export const StaffWaitlistScreen: React.FC = () => {
  const { colors } = useTheme();
  const styles = useStyles();
  const { api, role } = useSession();
  const { gutter, maxContentWidth } = useLayout();
  const [status, setStatus] = useState<WaitlistStatus | 'all'>('active');
  const [dateFilter, setDateFilter] = useState('');
  const [slotDate, setSlotDate] = useState(() => localDay(new Date()));
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [offeredId, setOfferedId] = useState<string | null>(null);

  const date = DAY.test(dateFilter.trim()) ? dateFilter.trim() : '';
  const list = useResource<StaffWaitlistEntry[]>(
    () => api.listStaffWaitlist({ status, date: date || undefined }),
    [api, status, date]
  );
  const rows = useMemo(() => sortWaitlist(list.data ?? []), [list.data]);
  const canRemove = canRemoveFromWaitlist(role);

  const run = useCallback(
    async (key: string, work: () => Promise<string | void>) => {
      setBusy(key);
      setError(null);
      setNote(null);
      try {
        const message = await work();
        if (message) setNote(message);
        await list.reload();
      } catch (e) {
        setError(e instanceof Error ? e.message : 'That did not work. Try again.');
      } finally {
        setBusy(null);
      }
    },
    [list]
  );

  const offer = useCallback(
    (when: string, providerId?: string | number | null) => {
      if (!DAY.test(when)) {
        setError('Enter the date of the free slot as YYYY-MM-DD.');
        return;
      }
      void run(`offer:${when}:${providerId ?? ''}`, async () => {
        const out = await api.offerWaitlistSlot({ date: when, providerId });
        setOfferedId(String(out.patient.waitlistId));
        if (status !== 'notified' && status !== 'all') setStatus('notified');
        return `Offered to ${out.patient.name} for 24 hours. Call or email them now: the server does not contact them.`;
      });
    },
    [api, run, status]
  );

  const markBooked = useCallback(
    (e: StaffWaitlistEntry) =>
      confirm('Mark as booked?', `${patientName(e)} comes off the waitlist. Book the visit in Schedule if you have not yet.`, 'Mark booked', () =>
        void run(`booked:${e.id}`, async () => {
          await api.markWaitlistBooked(e.id);
          return `${patientName(e)} is marked as booked.`;
        })
      ),
    [api, run]
  );

  const remove = useCallback(
    (e: StaffWaitlistEntry) =>
      confirm('Remove from the waitlist?', `${patientName(e)} will no longer be offered slots.`, 'Remove', () =>
        void run(`remove:${e.id}`, async () => {
          await api.removeWaitlistEntry(e.id);
          return `${patientName(e)} was removed from the waitlist.`;
        }), true
      ),
    [api, run]
  );

  const open = useCallback((url: string | null, what: string) => {
    if (!url) return;
    void Linking.openURL(url).catch(() => setError(`This device cannot ${what}.`));
  }, []);

  if (list.loading) {
    return (
      <View style={[styles.fill, { paddingHorizontal: gutter, paddingTop: space.lg }]}>
        <Skeleton rows={4} />
      </View>
    );
  }

  const header = (
    <View style={styles.header}>
      <Card style={styles.offerCard}>
        <Text style={styles.offerTitle}>A slot opened up?</Text>
        <Text style={styles.meta}>Offer it to the next person waiting for that day. You then call or email them.</Text>
        <View style={styles.offerRow}>
          <Field
            label="Date of the free slot"
            value={slotDate}
            onChangeText={setSlotDate}
            autoCapitalize="none"
            placeholder="YYYY-MM-DD"
            style={styles.grow}
          />
          <PrimaryButton
            label="Offer"
            icon={<CalendarClock size={16} color={colors.onAccent} />}
            busy={busy === `offer:${slotDate.trim()}:`}
            disabled={busy !== null}
            onPress={() => offer(slotDate.trim())}
            style={styles.offerBtn}
          />
        </View>
      </Card>

      <Segmented<WaitlistStatus | 'all'> options={WAITLIST_FILTERS} value={status} onChange={setStatus} />
      <Field
        label="Wanted date"
        hint={date ? undefined : 'Any date. Type YYYY-MM-DD to show one day.'}
        value={dateFilter}
        onChangeText={setDateFilter}
        autoCapitalize="none"
        placeholder="Any date"
      />
      {list.error ? <ErrorNote message={list.error} onRetry={() => void list.retry()} /> : null}
      {error ? <ErrorNote message={error} /> : null}
      {note ? <Text style={styles.note} accessibilityLiveRegion="polite">{note}</Text> : null}
    </View>
  );

  return (
    <FlatList
      style={styles.fill}
      data={rows}
      keyExtractor={(e) => String(e.id)}
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={[styles.list, { paddingHorizontal: gutter, maxWidth: maxContentWidth, alignSelf: 'center', width: '100%' }]}
      refreshControl={<RefreshControl refreshing={list.refreshing} onRefresh={list.refresh} tintColor={colors.accent} />}
      ListHeaderComponent={header}
      initialNumToRender={10}
      windowSize={9}
      ListEmptyComponent={
        list.error ? null : (
          <EmptyState
            icon={<ListOrdered size={34} color={colors.textFaint} />}
            title="Nobody here"
            hint={status === 'active' ? 'Patients who join the waitlist from the portal or the app appear here.' : 'Nothing with this status.'}
          />
        )
      }
      renderItem={({ item }) => {
        const s = waitlistStatus(item.status);
        const open_ = item.status === 'active' || item.status === 'notified';
        const tel = telUrl(item.patientPhone);
        const mail = mailtoUrl(item.patientEmail, { firstName: item.patientFirstName, date: formatDate(item.preferredDate) });
        const left = item.status === 'notified' ? offerHoursLeft(item.expiresAt) : null;
        return (
          <Card style={[styles.row, offeredId === String(item.id) && styles.highlight]}>
            <View style={styles.top}>
              <View style={styles.grow}>
                <Text style={styles.name}>{patientName(item)}</Text>
                <Text style={styles.meta}>Wants {formatDate(item.preferredDate)} · {preferences(item).join(' · ')}</Text>
                {item.reason ? <Text style={styles.reason} numberOfLines={2}>“{item.reason}”</Text> : null}
                <Text style={styles.small}>
                  {`Waiting since ${formatDate(item.createdAt)}`}
                  {Number(item.priority ?? 0) > 0 ? ` · priority ${item.priority}` : ''}
                  {left ? ` · offer held ${left} h more` : ''}
                </Text>
              </View>
              <Chip label={s.label} tone={s.tone} />
            </View>
            <View style={styles.actions}>
              {tel ? (
                <SecondaryButton label="Call" icon={<Phone size={16} color={colors.textStrong} />} onPress={() => open(tel, 'place calls')} style={styles.action} />
              ) : null}
              {mail ? (
                <SecondaryButton label="Email" icon={<Mail size={16} color={colors.textStrong} />} onPress={() => open(mail, 'send email')} style={styles.action} />
              ) : null}
              {item.status === 'active' ? (
                <SecondaryButton
                  label="Offer this day"
                  icon={<CalendarClock size={16} color={colors.textStrong} />}
                  busy={busy === `offer:${item.preferredDate}:${item.providerId ?? ''}`}
                  disabled={busy !== null}
                  accessibilityHint="Offers a slot on this day to whoever is next for it, which may be someone else"
                  onPress={() => offer(String(item.preferredDate).slice(0, 10), item.providerId)}
                  style={styles.action}
                />
              ) : null}
              {open_ ? (
                <SecondaryButton
                  label="Mark booked"
                  icon={<CalendarCheck size={16} color={colors.textStrong} />}
                  busy={busy === `booked:${item.id}`}
                  disabled={busy !== null}
                  onPress={() => markBooked(item)}
                  style={styles.action}
                />
              ) : null}
              {open_ && canRemove ? (
                <SecondaryButton
                  label="Remove"
                  destructive
                  icon={<Trash2 size={16} color={colors.danger} />}
                  busy={busy === `remove:${item.id}`}
                  disabled={busy !== null}
                  onPress={() => remove(item)}
                  style={styles.action}
                />
              ) : null}
            </View>
            {!tel && !mail ? <Text style={styles.small}>No phone or email on file.</Text> : null}
          </Card>
        );
      }}
    />
  );
};

const useStyles = makeStyles((c, t) => StyleSheet.create({
  fill: { flex: 1, backgroundColor: c.bg },
  list: { paddingVertical: space.lg, gap: space.sm, flexGrow: 1 },
  header: { gap: space.md, marginBottom: space.xs },
  offerCard: { gap: space.xs },
  offerTitle: { ...type.md, color: c.text, fontWeight: '600' },
  offerRow: { flexDirection: 'row', alignItems: 'flex-end', gap: space.sm, marginTop: space.xs },
  offerBtn: { minWidth: 100 },
  note: { ...type.sm, color: c.successText },
  row: { gap: space.md, padding: space.md },
  highlight: { borderColor: c.accent, backgroundColor: t.accentSoft },
  top: { flexDirection: 'row', alignItems: 'flex-start', gap: space.md },
  grow: { flex: 1, minWidth: 0 },
  name: { ...type.md, color: c.text, fontWeight: '600' },
  meta: { ...type.sm, color: c.textSecondary, marginTop: 2 },
  reason: { ...type.sm, color: c.textStrong, marginTop: space.xs, fontStyle: 'italic' },
  small: { ...type.xs, color: c.textMuted, marginTop: space.xs },
  actions: { flexDirection: 'row', gap: space.sm, flexWrap: 'wrap' },
  action: { minHeight: 40, paddingHorizontal: space.md, borderRadius: radius.md },
}));
