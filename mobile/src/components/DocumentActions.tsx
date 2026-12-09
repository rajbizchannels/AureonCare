import React, { useCallback, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { Eye, FileText, Share2 } from 'lucide-react-native';
import { useSession } from '@/context/SessionContext';
import { documentFilename, documentKey, type DocRef } from '@/lib/documents';
import { downloadDocument, shareDocument, viewDocument, type DownloadedFile } from '@/lib/viewer';
import { space, type } from '@/theme/tokens';
import { makeStyles, useTheme } from '@/theme';

/** Re-download after this long, so a long-open screen does not share a stale copy. */
const FRESH_MS = 5 * 60_000;

/**
 * Download a document once and View or Share it. Exposed as a hook so a
 * screen with its own buttons can use it; `DocumentActions` is the usual row.
 */
export const useDocument = (doc: DocRef, onError: (message: string | null) => void) => {
  const { api, account, actorIsPortal } = useSession();
  const [busy, setBusy] = useState<'view' | 'share' | null>(null);
  const cache = useRef<{ key: string; file: DownloadedFile; at: number } | null>(null);

  const run = useCallback(
    async (what: 'view' | 'share') => {
      if (busy) return;
      setBusy(what);
      onError(null);
      try {
        const patientId = actorIsPortal ? account?.id : undefined;
        const key = documentKey(doc, { portal: actorIsPortal, patientId });
        let file = cache.current && cache.current.key === key && Date.now() - cache.current.at < FRESH_MS
          ? cache.current.file
          : null;
        if (!file) {
          file = await downloadDocument(api.documentSource(doc, patientId), documentFilename(doc));
          cache.current = { key, file, at: Date.now() };
        }
        if (what === 'view') await viewDocument(file);
        else await shareDocument(file);
      } catch (e) {
        onError(e instanceof Error ? e.message : 'Could not open this document.');
      } finally {
        setBusy(null);
      }
    },
    [api, account?.id, actorIsPortal, busy, doc, onError]
  );

  return { busy, view: () => void run('view'), share: () => void run('share') };
};

/**
 * "[icon] Label   View   Share": a document's two actions, side by side.
 * Errors go to the screen (`onError`) so they show where its other errors do.
 */
export const DocumentActions: React.FC<{
  doc: DocRef;
  label?: string;
  onError: (message: string | null) => void;
  style?: StyleProp<ViewStyle>;
}> = ({ doc, label, onError, style }) => {
  const { colors } = useTheme();
  const styles = useStyles();
  const { busy, view, share } = useDocument(doc, onError);
  const name = label ?? documentFilename(doc);

  return (
    <View style={[styles.row, style]}>
      {label !== '' ? (
        <View style={styles.labelWrap}>
          <FileText size={15} color={colors.textSecondary} />
          <Text numberOfLines={1} style={styles.label}>{name}</Text>
        </View>
      ) : null}
      <Pressable
        onPress={view}
        disabled={busy !== null}
        accessibilityRole="button"
        accessibilityLabel={`View ${name}`}
        accessibilityState={{ busy: busy === 'view', disabled: busy !== null }}
        hitSlop={6}
        style={({ pressed }) => [styles.action, pressed && styles.pressed]}
      >
        {busy === 'view' ? <ActivityIndicator size="small" color={colors.accent} /> : <Eye size={16} color={colors.accent} />}
        <Text style={styles.actionText}>View</Text>
      </Pressable>
      <Pressable
        onPress={share}
        disabled={busy !== null}
        accessibilityRole="button"
        accessibilityLabel={`Share ${name}`}
        accessibilityState={{ busy: busy === 'share', disabled: busy !== null }}
        hitSlop={6}
        style={({ pressed }) => [styles.action, pressed && styles.pressed]}
      >
        {busy === 'share' ? <ActivityIndicator size="small" color={colors.accent} /> : <Share2 size={16} color={colors.accent} />}
        <Text style={styles.actionText}>Share</Text>
      </Pressable>
    </View>
  );
};

const useStyles = makeStyles((c) => StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 40 },
  labelWrap: { flexDirection: 'row', alignItems: 'center', gap: 6, flex: 1, minWidth: 0 },
  label: { ...type.sm, color: c.textSecondary, flexShrink: 1 },
  action: { flexDirection: 'row', alignItems: 'center', gap: 5, minHeight: 40, paddingHorizontal: 2 },
  actionText: { ...type.sm, color: c.accent, fontWeight: '600' },
  pressed: { opacity: 0.6 },
}));
