import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Linking, Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { CameraView, useCameraPermissions, type BarcodeScanningResult } from 'expo-camera';
import { X } from 'lucide-react-native';
import { ErrorNote, PrimaryButton } from '@/components/ui';
import { normaliseGtin } from '@/lib/foodDiary';
import { space, type } from '@/theme/tokens';
import { makeStyles, useTheme } from '@/theme';

/**
 * Full-screen camera that reads the barcode on packaged food (EAN-13, EAN-8, UPC-A, UPC-E).
 * A read that fails its check digit is ignored and scanning carries on; a good read is handed
 * to `onCode` as a 14-digit GTIN, which looks the food up. While that runs the camera pauses,
 * and if it fails the message shows and scanning resumes.
 */
export const BarcodeScannerSheet: React.FC<{
  visible: boolean;
  onClose: () => void;
  /** Resolve to close the sheet; throw (with a message) to show it and keep scanning. */
  onCode: (gtin: string) => Promise<void>;
}> = ({ visible, onClose, onCode }) => {
  const { colors } = useTheme();
  const styles = useStyles();
  const [permission, requestPermission] = useCameraPermissions();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const lastCode = useRef<string | null>(null);

  useEffect(() => {
    if (!visible) { setBusy(false); setError(null); lastCode.current = null; }
  }, [visible]);

  const onScanned = useCallback(async (r: BarcodeScanningResult) => {
    if (busy) return;
    const gtin = normaliseGtin(r.data, r.type);
    if (!gtin || gtin === lastCode.current) return; // misread, or the same product already tried
    lastCode.current = gtin;
    setBusy(true);
    setError(null);
    try {
      await onCode(gtin);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'That product could not be found.');
    } finally {
      setBusy(false);
    }
  }, [busy, onCode]);

  let body: React.ReactNode;
  if (!permission) {
    body = <ActivityIndicator color={colors.textStrong} />;
  } else if (!permission.granted) {
    body = (
      <View style={styles.ask}>
        <Text style={styles.askText}>
          Allow camera access to scan the barcode on packaged food.
        </Text>
        {permission.canAskAgain ? (
          <PrimaryButton label="Allow camera" onPress={() => { void requestPermission(); }} />
        ) : (
          <PrimaryButton label="Open settings" onPress={() => { void Linking.openSettings(); }} />
        )}
      </View>
    );
  } else {
    body = (
      <View style={styles.fill}>
        <CameraView
          style={styles.fill}
          facing="back"
          barcodeScannerSettings={{ barcodeTypes: ['ean13', 'ean8', 'upc_a', 'upc_e'] }}
          onBarcodeScanned={busy ? undefined : onScanned}
        />
        <View style={styles.overlay} pointerEvents="none">
          <View style={styles.frame} />
          <Text style={styles.overlayText}>{busy ? 'Looking it up…' : 'Point at the barcode on the pack'}</Text>
        </View>
      </View>
    );
  }

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="fullScreen" onRequestClose={onClose}>
      <SafeAreaView style={styles.root} edges={['top', 'bottom']}>
        <View style={styles.header}>
          <Text style={styles.heading} accessibilityRole="header">Scan a barcode</Text>
          <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel="Close" hitSlop={10}>
            <X size={22} color={colors.textStrong} />
          </Pressable>
        </View>
        {error ? <View style={styles.error}><ErrorNote message={error} /></View> : null}
        <View style={styles.fill}>{body}</View>
      </SafeAreaView>
    </Modal>
  );
};

const useStyles = makeStyles((c) => StyleSheet.create({
  root: { flex: 1, backgroundColor: c.bg },
  fill: { flex: 1, justifyContent: 'center' },
  header: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: space.lg, paddingVertical: space.md, borderBottomWidth: 1, borderBottomColor: c.hairline,
  },
  heading: { ...type.lg, fontWeight: '700', color: c.textStrong },
  error: { paddingHorizontal: space.lg, paddingTop: space.md },
  ask: { padding: space.xl, gap: space.lg, alignItems: 'stretch' },
  askText: { ...type.base, color: c.textStrong, textAlign: 'center' },
  overlay: { ...StyleSheet.absoluteFillObject, alignItems: 'center', justifyContent: 'center', gap: space.lg },
  frame: { width: '78%', height: 150, borderWidth: 3, borderColor: '#ffffff', borderRadius: 14 },
  overlayText: {
    ...type.base, color: '#ffffff', backgroundColor: 'rgba(0,0,0,0.55)',
    paddingHorizontal: space.md, paddingVertical: space.xs, borderRadius: 8, overflow: 'hidden',
  },
}));
