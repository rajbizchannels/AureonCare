import React, { useCallback, useState } from 'react';
import { ActionSheetIOS, Alert, FlatList, Linking, Platform, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { BellRing, Mail, Phone } from 'lucide-react-native';
import { useSession } from '@/context/SessionContext';
import { Card, Chip, EmptyState, ErrorNote, SecondaryButton, Skeleton } from '@/components/ui';
import { formatDate, fullName, isPastDue, useResource } from '@/lib/useResource';
import { useLayout } from '@/lib/device';
import { space, type } from '@/theme/tokens';
import { makeStyles, useTheme } from '@/theme';
import type { Recall, RecallCallOutcome } from '@/lib/api';

const OUTCOMES: { value: RecallCallOutcome; label: string }[] = [
  { value: 'booked', label: 'Booked an appointment' },
  { value: 'left_message', label: 'Left a message' },
  { value: 'no_answer', label: 'No answer' },
  { value: 'declined', label: 'Declined (closes the recall)' },
];

/**
 * Patients due back (hygiene recall, annual review, follow-up). The phone is
 * the right tool for this list: call the patient from the row, then record how
 * the call went, or send the email reminder. Rules and bulk reminders stay on
 * the web. Uses `/api/recalls`, which requires the appointments module.
 */
export const RecallsScreen: React.FC = () => {
  const { colors } = useTheme();
  const styles = useStyles();
  const { api } = useSession();
  const { gutter, maxContentWidth } = useLayout();
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const recalls = useResource<Recall[]>(() => api.listDueRecalls(), [api]);

  const remind = useCallback(
    async (r: Recall) => {
      setBusy(r.id);
      setNote(null);
      try {
        const out = await api.remindRecall(r.id);
        setNote(out.sent ? `Reminder sent to ${fullName(r.first_name, r.last_name)}.` : out.reason ?? 'Not sent.');
        await recalls.reload();
      } catch (e) {
        setNote(e instanceof Error ? e.message : 'Could not send the reminder.');
      } finally {
        setBusy(null);
      }
    },
    [api, recalls]
  );

  const record = useCallback(
    async (r: Recall, outcome: RecallCallOutcome) => {
      setBusy(r.id);
      setNote(null);
      try {
        await api.logRecallCall(r.id, outcome);
        await recalls.reload();
      } catch (e) {
        setNote(e instanceof Error ? e.message : 'Could not record the call.');
      } finally {
        setBusy(null);
      }
    },
    [api, recalls]
  );

  const askOutcome = useCallback(
    (r: Recall) => {
      const title = `How did the call with ${fullName(r.first_name, r.last_name)} go?`;
      if (Platform.OS === 'ios') {
        ActionSheetIOS.showActionSheetWithOptions(
          { title, options: [...OUTCOMES.map((o) => o.label), 'Cancel'], cancelButtonIndex: OUTCOMES.length, destructiveButtonIndex: 3 },
          (i) => {
            const o = OUTCOMES[i];
            if (o) void record(r, o.value);
          }
        );
      } else {
        Alert.alert(title, undefined, [
          ...OUTCOMES.slice(0, 2).map((o) => ({ text: o.label, onPress: () => void record(r, o.value) })),
          { text: 'No answer', onPress: () => void record(r, 'no_answer') },
        ]);
      }
    },
    [record]
  );

  const call = useCallback(
    (r: Recall) => {
      if (!r.phone) return;
      void Linking.openURL(`tel:${r.phone.replace(/[^\d+]/g, '')}`)
        .then(() => setTimeout(() => askOutcome(r), 600))
        .catch(() => setNote('This device cannot place calls.'));
    },
    [askOutcome]
  );

  if (recalls.loading) {
    return (
      <View style={[styles.fill, { paddingHorizontal: gutter, paddingTop: space.lg }]}>
        <Skeleton rows={4} />
      </View>
    );
  }

  return (
    <FlatList
      style={styles.fill}
      data={recalls.data ?? []}
      keyExtractor={(r) => r.id}
      contentContainerStyle={[
        styles.list,
        { paddingHorizontal: gutter, maxWidth: maxContentWidth, alignSelf: 'center', width: '100%' },
      ]}
      refreshControl={
        <RefreshControl refreshing={recalls.refreshing} onRefresh={recalls.refresh} tintColor={colors.accent} />
      }
      initialNumToRender={12}
      windowSize={9}
      ListHeaderComponent={
        <View style={styles.header}>
          {recalls.error ? <ErrorNote message={recalls.error} onRetry={() => void recalls.retry()} /> : null}
          {note ? <Text style={styles.note}>{note}</Text> : null}
        </View>
      }
      ListEmptyComponent={
        recalls.error ? null : (
          <EmptyState
            icon={<BellRing size={34} color={colors.textFaint} />}
            title="No recalls due"
            hint="Patients due back for a recall appear here."
          />
        )
      }
      renderItem={({ item }) => {
        const late = isPastDue(item.due_date);
        return (
          <Card style={styles.row}>
            <View style={styles.top}>
              <View style={styles.grow}>
                <Text style={styles.name}>{fullName(item.first_name, item.last_name)}</Text>
                <Text style={styles.meta}>
                  {item.label} · due {formatDate(item.due_date)}
                  {item.contact_count ? ` · contacted ${item.contact_count}×` : ''}
                </Text>
              </View>
              <Chip label={late ? 'overdue' : 'due'} tone={late ? 'danger' : 'warning'} />
            </View>
            <View style={styles.actions}>
              {item.phone ? (
                <SecondaryButton
                  label="Call"
                  icon={<Phone size={16} color={colors.textStrong} />}
                  onPress={() => call(item)}
                  disabled={busy !== null}
                  style={styles.grow}
                />
              ) : null}
              {item.email ? (
                <SecondaryButton
                  label="Email reminder"
                  icon={<Mail size={16} color={colors.textStrong} />}
                  busy={busy === item.id}
                  disabled={busy !== null && busy !== item.id}
                  onPress={() => void remind(item)}
                  style={styles.grow}
                />
              ) : null}
            </View>
          </Card>
        );
      }}
    />
  );
};

const useStyles = makeStyles((c) => StyleSheet.create({
  fill: { flex: 1, backgroundColor: c.bg },
  list: { paddingVertical: space.lg, gap: space.sm, flexGrow: 1 },
  header: { gap: space.sm },
  note: { ...type.sm, color: c.textStrong },
  row: { gap: space.md, padding: space.md },
  top: { flexDirection: 'row', alignItems: 'flex-start', gap: space.md },
  grow: { flex: 1, minWidth: 0 },
  name: { ...type.md, color: c.text, fontWeight: '600' },
  meta: { ...type.sm, color: c.textSecondary, marginTop: 2 },
  actions: { flexDirection: 'row', gap: space.sm, flexWrap: 'wrap' },
}));
