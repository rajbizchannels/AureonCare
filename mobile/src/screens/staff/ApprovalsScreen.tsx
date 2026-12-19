import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { Check, Eye, FileWarning, X } from 'lucide-react-native';
import type { PendingReview } from '@/lib/api';
import { useSession } from '@/context/SessionContext';
import { useDocument } from '@/components/DocumentActions';
import { Card, EmptyState, ErrorNote, Loading } from '@/components/ui';
import { useLayout } from '@/lib/device';
import { radius, space, type } from '@/theme/tokens';
import { makeStyles, useTheme } from '@/theme';

/**
 * Approvals: documents patients sent through secure messages, waiting for a
 * member of staff to accept them into the chart or reject them.
 *
 * Staff only. The screen is reached from the Today card and the More menu,
 * both of which are hidden from patients; it checks again here so a stray
 * navigation never shows a patient the practice's queue.
 */
export const ApprovalsScreen: React.FC = () => {
  const { colors } = useTheme();
  const styles = useStyles();
  const { api, role, can } = useSession();
  const { gutter } = useLayout();
  const allowed = role !== 'patient' && can('ehr');

  const [rows, setRows] = useState<PendingReview[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setRows(await api.listPendingReviews(100));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load the approvals queue.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [api]);

  useEffect(() => {
    if (allowed) void load();
    else setLoading(false);
  }, [allowed, load]);

  const decide = useCallback(
    async (record: PendingReview, decision: 'accepted' | 'rejected') => {
      setBusyId(record.id);
      try {
        await api.reviewDocument(record.id, decision);
        setRows((current) => current.filter((r) => r.id !== record.id));
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Could not record that decision.');
      } finally {
        setBusyId(null);
      }
    },
    [api]
  );

  if (!allowed) {
    return <EmptyState title="Not available" hint="Approvals are for practice staff." />;
  }
  if (loading) return <Loading />;

  return (
    <View style={styles.fill}>
      {error ? (
        <View style={{ paddingHorizontal: gutter, paddingTop: space.md }}>
          <ErrorNote message={error} onRetry={() => void load()} />
        </View>
      ) : null}
      <FlatList
        data={rows}
        keyExtractor={(r) => r.id}
        contentContainerStyle={[{ padding: gutter, gap: space.md }, rows.length === 0 && styles.emptyContainer]}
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
        ListHeaderComponent={
          rows.length > 0 ? (
            <Text style={styles.intro}>
              Documents patients sent through secure messages. Open each one before accepting it into the chart.
            </Text>
          ) : null
        }
        ListEmptyComponent={
          <EmptyState
            icon={<FileWarning size={36} color={colors.textFaint} />}
            title="Nothing waiting for approval"
            hint="When a patient sends a document, it appears here until someone accepts or rejects it."
          />
        }
        renderItem={({ item }) => (
          <ApprovalRow
            record={item}
            busy={busyId === item.id}
            onDecide={(decision) => void decide(item, decision)}
            onError={setError}
          />
        )}
      />
    </View>
  );
};

const ApprovalRow: React.FC<{
  record: PendingReview;
  busy: boolean;
  onDecide: (decision: 'accepted' | 'rejected') => void;
  onError: (message: string | null) => void;
}> = ({ record, busy, onDecide, onError }) => {
  const { colors } = useTheme();
  const styles = useStyles();
  const attachment = (record.attachments || []).find((a) => a?.messageAttachmentId);
  const doc = useDocument(
    {
      kind: 'record',
      recordId: record.id,
      attachmentId: attachment?.messageAttachmentId ?? '',
      name: attachment?.originalName ?? record.title,
    },
    onError
  );
  const received = record.created_at ? new Date(String(record.created_at).replace(' ', 'T')) : null;

  return (
    <Card>
      <Text numberOfLines={2} style={styles.title}>{record.title || 'Untitled document'}</Text>
      <Text style={styles.meta}>
        {[record.patient_name || 'Unknown patient', record.patient_mrn, received && !Number.isNaN(received.getTime()) ? `received ${received.toLocaleDateString()}` : null]
          .filter(Boolean)
          .join(' · ')}
      </Text>
      <View style={styles.actions}>
        {/* Open comes first: reviewing means reading, not rubber-stamping. */}
        <Pressable
          onPress={doc.view}
          disabled={!attachment || doc.busy !== null}
          accessibilityRole="button"
          accessibilityLabel={`Open ${record.title}`}
          style={({ pressed }) => [styles.secondary, pressed && styles.pressed, !attachment && styles.disabled]}
        >
          {doc.busy ? <ActivityIndicator size="small" color={colors.accent} /> : <Eye size={15} color={colors.accent} />}
          <Text style={styles.secondaryLabel}>Open</Text>
        </Pressable>
        <View style={styles.fill} />
        <Pressable
          onPress={() => onDecide('rejected')}
          disabled={busy}
          accessibilityRole="button"
          accessibilityLabel={`Reject ${record.title}`}
          style={({ pressed }) => [styles.secondary, pressed && styles.pressed]}
        >
          <X size={15} color={colors.textSecondary} />
          <Text style={[styles.secondaryLabel, { color: colors.textSecondary }]}>Reject</Text>
        </Pressable>
        <Pressable
          onPress={() => onDecide('accepted')}
          disabled={busy}
          accessibilityRole="button"
          accessibilityLabel={`Accept ${record.title}`}
          style={({ pressed }) => [styles.accept, pressed && styles.pressed]}
        >
          {busy ? (
            <ActivityIndicator size="small" color={colors.onAccent} />
          ) : (
            <>
              <Check size={15} color={colors.onAccent} />
              <Text style={styles.acceptLabel}>Accept</Text>
            </>
          )}
        </Pressable>
      </View>
    </Card>
  );
};

const useStyles = makeStyles((c) => StyleSheet.create({
  fill: { flex: 1 },
  emptyContainer: { flexGrow: 1, justifyContent: 'center' },
  intro: { ...type.sm, color: c.textSecondary },
  title: { ...type.md, color: c.text, fontWeight: '600' },
  meta: { ...type.sm, color: c.textSecondary, marginTop: 2 },
  actions: { flexDirection: 'row', alignItems: 'center', gap: space.sm, marginTop: space.md },
  secondary: {
    flexDirection: 'row', alignItems: 'center', gap: 5, minHeight: 40,
    paddingHorizontal: space.md, borderRadius: radius.md, borderWidth: 1, borderColor: c.border,
  },
  secondaryLabel: { ...type.sm, color: c.accent, fontWeight: '600' },
  accept: {
    flexDirection: 'row', alignItems: 'center', gap: 5, minHeight: 40,
    paddingHorizontal: space.md, borderRadius: radius.md, backgroundColor: c.accent,
  },
  acceptLabel: { ...type.sm, color: c.onAccent, fontWeight: '600' },
  pressed: { opacity: 0.6 },
  disabled: { opacity: 0.4 },
}));
