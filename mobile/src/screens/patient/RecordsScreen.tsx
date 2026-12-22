import React, { useState } from 'react';
import { FlatList, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { FileText } from 'lucide-react-native';
import { useSession } from '@/context/SessionContext';
import { Card, Chip, EmptyState, ErrorNote, Loading } from '@/components/ui';
import { DocumentActions } from '@/components/DocumentActions';
import { formatDate, fullName, useResource } from '@/lib/useResource';
import { useLayout } from '@/lib/device';
import { space, type } from '@/theme/tokens';
import { makeStyles, useTheme } from '@/theme';
import type { MedicalRecord } from '@/lib/api';

/**
 * The patient's documents, carrying their provenance.
 *
 * A record the patient sent themselves reads "Awaiting review" until a
 * clinician accepts it — the same rule the web chart follows, so nothing
 * unverified is ever presented as though the practice authored it.
 */
export const PatientRecordsScreen: React.FC = () => {
  const { colors } = useTheme();
  const styles = useStyles();
  const { api, account } = useSession();
  const { gutter } = useLayout();
  const [downloadError, setDownloadError] = useState<string | null>(null);

  const records = useResource<MedicalRecord[]>(
    () => (account ? (api.listRecords(account.id) as Promise<MedicalRecord[]>) : Promise.resolve([])),
    [api, account?.id]
  );

  if (records.loading) return <Loading />;

  return (
    <View style={styles.fill}>
      {(records.error || downloadError) && (
        <View style={{ paddingHorizontal: gutter, paddingTop: space.md }}>
          <ErrorNote message={records.error ?? downloadError ?? ''} />
        </View>
      )}

      <FlatList
        data={records.data ?? []}
        keyExtractor={(r) => r.id}
        contentContainerStyle={[styles.list, { paddingHorizontal: gutter }]}
        refreshControl={
          <RefreshControl refreshing={records.refreshing} onRefresh={records.refresh} tintColor={colors.accent} />
        }
        ListEmptyComponent={
          <EmptyState
            icon={<FileText size={34} color={colors.textFaint} />}
            title="No records yet"
            hint="Documents your care team shares will appear here."
          />
        }
        renderItem={({ item }) => {
          const attachment = (item.attachments ?? []).find((a) => a?.messageAttachmentId);
          const fromMessage = item.source === 'secure_message';
          return (
            <Card style={styles.row}>
              <View style={styles.grow}>
                <Text style={styles.title}>{item.title ?? item.record_type}</Text>
                <Text style={styles.meta}>
                  {formatDate(item.record_date)}
                  {item.provider
                    ? ` · ${fullName(item.provider.first_name, item.provider.last_name, 'Care team')}`
                    : ''}
                </Text>

                <View style={styles.chips}>
                  {fromMessage && <Chip label="From a secure message" tone="neutral" />}
                  {item.review_status === 'pending_review' && <Chip label="Awaiting review" tone="warning" />}
                  {item.review_status === 'accepted' && <Chip label="Reviewed" tone="success" />}
                  {item.review_status === 'rejected' && <Chip label="Rejected" tone="danger" />}
                </View>

                {attachment?.messageAttachmentId ? (
                  <DocumentActions
                    doc={{
                      kind: 'record',
                      recordId: item.id,
                      attachmentId: attachment.messageAttachmentId,
                      name: attachment.originalName,
                    }}
                    label={attachment.originalName ?? 'Document'}
                    onError={setDownloadError}
                    style={styles.attachment}
                  />
                ) : null}
              </View>
            </Card>
          );
        }}
      />
    </View>
  );
};

const useStyles = makeStyles((c) => StyleSheet.create({
  fill: { flex: 1, backgroundColor: c.bg },
  list: { paddingVertical: space.md, gap: space.sm, flexGrow: 1 },
  row: { flexDirection: 'row', gap: space.md },
  grow: { flex: 1, minWidth: 0 },
  title: { ...type.md, color: c.text, fontWeight: '600' },
  meta: { ...type.sm, color: c.textSecondary, marginTop: 2 },
  chips: { flexDirection: 'row', gap: 6, flexWrap: 'wrap', marginTop: space.sm },
  attachment: { marginTop: space.sm },
}));
