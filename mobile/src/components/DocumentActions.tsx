import React from 'react';
import { Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { Eye, FileText } from 'lucide-react-native';
import { documentFilename, type DocRef } from '@/lib/documents';
import { DocumentPreviewModal, useDocumentPreview } from '@/components/DocumentPreview';
import { space, type } from '@/theme/tokens';
import { makeStyles, useTheme } from '@/theme';

/**
 * "[icon] Label   View": opens the document in the in-app preview.
 *
 * There is no Share button. The phone's share sheet would let health
 * information leave the practice with no record of where it went; the
 * preview offers Forward instead, which sends it to someone inside the
 * practice through secure messaging. Download errors show inside the
 * preview, so `onError` is only cleared here.
 */
export const DocumentActions: React.FC<{
  doc: DocRef;
  label?: string;
  onError: (message: string | null) => void;
  style?: StyleProp<ViewStyle>;
}> = ({ doc, label, onError, style }) => {
  const { colors } = useTheme();
  const styles = useStyles();
  const previewer = useDocumentPreview();
  const name = label || documentFilename(doc);

  const open = () => {
    onError(null);
    void previewer.preview(doc, { title: name });
  };

  return (
    <View style={[styles.row, style]}>
      {label !== '' ? (
        <View style={styles.labelWrap}>
          <FileText size={15} color={colors.textSecondary} />
          <Text numberOfLines={1} style={styles.label}>{name}</Text>
        </View>
      ) : null}
      <Pressable
        onPress={open}
        accessibilityRole="button"
        accessibilityLabel={`View ${name}`}
        hitSlop={6}
        style={({ pressed }) => [styles.action, pressed && styles.pressed]}
      >
        <Eye size={16} color={colors.accent} />
        <Text style={styles.actionText}>View</Text>
      </Pressable>
      <DocumentPreviewModal {...previewer.modalProps} />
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
