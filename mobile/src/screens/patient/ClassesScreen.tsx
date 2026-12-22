import React, { useCallback, useState } from 'react';
import { Alert, FlatList, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { Users } from 'lucide-react-native';
import { useSession } from '@/context/SessionContext';
import { Card, Chip, EmptyState, ErrorNote, PrimaryButton, SecondaryButton, Skeleton } from '@/components/ui';
import { formatDate, formatTime, useResource } from '@/lib/useResource';
import { classAction } from '@/lib/programmes';
import { useLayout } from '@/lib/device';
import { space, type } from '@/theme/tokens';
import { makeStyles, useTheme } from '@/theme';
import type { GroupSession } from '@/lib/api';

/**
 * Group classes the practice takes online bookings for (group therapy,
 * antenatal, exercise and nutrition groups). Book a place, join the waitlist
 * when a class is full, or give a place up. Reached from More only when the
 * practice's specialties use classes (`/features` → groupClasses).
 */
export const PatientClassesScreen: React.FC = () => {
  const { colors } = useTheme();
  const styles = useStyles();
  const { api, account, actorIsPortal } = useSession();
  const { gutter, maxContentWidth } = useLayout();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const patientId = account?.id;

  const classes = useResource<GroupSession[]>(
    () => (patientId && actorIsPortal ? api.listGroupSessions(patientId) : Promise.resolve([])),
    [api, patientId, actorIsPortal]
  );

  const act = useCallback(
    async (s: GroupSession, leave: boolean) => {
      if (!patientId) return;
      setBusy(s.id);
      setError(null);
      try {
        if (leave) await api.leaveGroupSession(patientId, s.id);
        else await api.joinGroupSession(patientId, s.id);
        await classes.reload();
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Could not update your place.');
      } finally {
        setBusy(null);
      }
    },
    [api, patientId, classes]
  );

  const confirmLeave = useCallback(
    (s: GroupSession) =>
      Alert.alert('Give up your place?', `${s.title}, ${formatDate(s.startTime)} at ${formatTime(s.startTime)}.`, [
        { text: 'Keep it', style: 'cancel' },
        { text: 'Give it up', style: 'destructive', onPress: () => void act(s, true) },
      ]),
    [act]
  );

  if (classes.loading) {
    return (
      <View style={[styles.fill, { paddingHorizontal: gutter, paddingTop: space.lg }]}>
        <Skeleton rows={4} />
      </View>
    );
  }

  return (
    <FlatList
      style={styles.fill}
      data={classes.data ?? []}
      keyExtractor={(s) => s.id}
      contentContainerStyle={[
        styles.list,
        { paddingHorizontal: gutter, maxWidth: maxContentWidth, alignSelf: 'center', width: '100%' },
      ]}
      refreshControl={
        <RefreshControl refreshing={classes.refreshing} onRefresh={classes.refresh} tintColor={colors.accent} />
      }
      ListHeaderComponent={
        classes.error || error ? (
          <ErrorNote
            message={(classes.error ?? error) as string}
            onRetry={classes.error ? () => void classes.retry() : undefined}
          />
        ) : null
      }
      ListEmptyComponent={
        classes.error ? null : (
          <EmptyState
            icon={<Users size={34} color={colors.textFaint} />}
            title="No classes open for booking"
            hint="Classes your practice runs will appear here."
          />
        )
      }
      renderItem={({ item }) => {
        const action = classAction(item);
        return (
          <Card style={styles.row}>
            <View style={styles.top}>
              <View style={styles.grow}>
                <Text style={styles.title}>{item.title}</Text>
                <Text style={styles.meta}>
                  {formatDate(item.startTime)} · {formatTime(item.startTime)}–{formatTime(item.endTime)}
                  {item.providerName?.trim() ? ` · ${item.providerName}` : ''}
                </Text>
              </View>
              {action === 'leave' ? <Chip label="booked" tone="success" /> : null}
              {action === 'leave-waitlist' ? (
                <Chip label={`waitlist #${item.myWaitlistPosition ?? '?'}`} tone="warning" />
              ) : null}
            </View>
            <View style={styles.bottom}>
              <Text style={styles.meta}>
                {item.spotsLeft > 0 ? `${item.spotsLeft} of ${item.capacity} places left` : 'Full'}
              </Text>
              {action === 'join' || action === 'waitlist' ? (
                <PrimaryButton
                  label={action === 'join' ? 'Book a place' : 'Join waitlist'}
                  busy={busy === item.id}
                  disabled={busy !== null && busy !== item.id}
                  onPress={() => void act(item, false)}
                />
              ) : action === 'leave' || action === 'leave-waitlist' ? (
                <SecondaryButton
                  label={action === 'leave' ? 'Cancel place' : 'Leave waitlist'}
                  destructive
                  busy={busy === item.id}
                  onPress={() => confirmLeave(item)}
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
  row: { gap: space.md, padding: space.md },
  top: { flexDirection: 'row', alignItems: 'flex-start', gap: space.md },
  bottom: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.md, flexWrap: 'wrap' },
  grow: { flex: 1, minWidth: 0 },
  title: { ...type.md, color: c.text, fontWeight: '600' },
  meta: { ...type.sm, color: c.textSecondary },
}));
