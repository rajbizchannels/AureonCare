import React, { useCallback, useState } from 'react';
import { Alert, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { X } from 'lucide-react-native';
import { useSession } from '@/context/SessionContext';
import { ErrorNote, Field, PrimaryButton, Segmented } from '@/components/ui';
import { composeNote, hasDraft, SOAP_LABELS, type NoteMode, type SoapParts } from '@/lib/quickNote';
import { space, type } from '@/theme/tokens';
import { makeStyles, useTheme } from '@/theme';

const MODES: { value: NoteMode; label: string }[] = [
  { value: 'free', label: 'Note' },
  { value: 'soap', label: 'SOAP' },
];
const EMPTY: SoapParts = { s: '', o: '', a: '', p: '' };

/**
 * A quick clinical note for one patient, from the phone. Saved to their record as a
 * 'clinical_note' signed by the person signed in. The keyboard's microphone dictates.
 */
export const QuickNoteSheet: React.FC<{
  patient: { id: string; name: string } | null;
  onClose: () => void;
  onSaved: () => void;
}> = ({ patient, onClose, onSaved }) => {
  const { colors } = useTheme();
  const styles = useStyles();
  const { api } = useSession();
  const [mode, setMode] = useState<NoteMode>('free');
  const [title, setTitle] = useState('');
  const [text, setText] = useState('');
  const [soap, setSoap] = useState<SoapParts>(EMPTY);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const reset = useCallback(() => {
    setMode('free'); setTitle(''); setText(''); setSoap(EMPTY); setError(null); setBusy(false);
  }, []);

  const close = useCallback(() => {
    if (!hasDraft(mode, { text, soap })) { reset(); onClose(); return; }
    Alert.alert('Discard this note?', 'What you wrote will not be saved.', [
      { text: 'Keep writing', style: 'cancel' },
      { text: 'Discard', style: 'destructive', onPress: () => { reset(); onClose(); } },
    ]);
  }, [mode, text, soap, reset, onClose]);

  const save = useCallback(async () => {
    if (!patient) return;
    const note = composeNote(mode, { text, soap, title });
    if (!note.ok) { setError(note.error); return; }
    setBusy(true); setError(null);
    try {
      await api.createClinicalNote(patient.id, { title: note.title, description: note.description });
      reset();
      onSaved();
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save the note.');
      setBusy(false);
    }
  }, [api, patient, mode, text, soap, title, reset, onSaved, onClose]);

  return (
    <Modal visible={patient !== null} animationType="slide" presentationStyle="pageSheet" onRequestClose={close}>
      <SafeAreaView style={styles.fill} edges={['top', 'bottom']}>
        <View style={styles.header}>
          <View style={styles.grow}>
            <Text style={styles.heading} accessibilityRole="header">Quick note</Text>
            {patient ? <Text style={styles.sub}>{patient.name}</Text> : null}
          </View>
          <Pressable onPress={close} accessibilityRole="button" accessibilityLabel="Close" hitSlop={10} style={styles.close}>
            <X size={22} color={colors.textStrong} />
          </Pressable>
        </View>
        <KeyboardAvoidingView style={styles.fill} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
            <Segmented options={MODES} value={mode} onChange={setMode} />
            <Field label="Title (optional)" value={title} onChangeText={setTitle} placeholder={mode === 'soap' ? 'SOAP note' : 'First line of the note'} maxLength={80} />
            {mode === 'free' ? (
              <Field
                label="Note" value={text} onChangeText={setText} multiline autoFocus
                placeholder="Type, or tap the keyboard's microphone to dictate"
                inputStyle={styles.big} textAlignVertical="top"
              />
            ) : (
              (Object.keys(SOAP_LABELS) as (keyof SoapParts)[]).map((k) => (
                <Field
                  key={k} label={SOAP_LABELS[k]} value={soap[k]} multiline
                  onChangeText={(v) => setSoap((cur) => ({ ...cur, [k]: v }))}
                  inputStyle={styles.medium} textAlignVertical="top"
                />
              ))
            )}
            {error ? <ErrorNote message={error} /> : null}
            <Text style={styles.hint}>Saved to the patient's record as a clinical note, signed by you.</Text>
            <PrimaryButton label="Save note" onPress={() => void save()} busy={busy} disabled={busy} />
          </ScrollView>
        </KeyboardAvoidingView>
      </SafeAreaView>
    </Modal>
  );
};

const useStyles = makeStyles((c) => StyleSheet.create({
  fill: { flex: 1, backgroundColor: c.bg },
  grow: { flex: 1 },
  header: {
    flexDirection: 'row', alignItems: 'center', paddingHorizontal: space.lg, paddingVertical: space.md,
    borderBottomWidth: 1, borderBottomColor: c.hairline,
  },
  heading: { ...type.lg, color: c.text, fontWeight: '700' },
  sub: { ...type.sm, color: c.textSecondary },
  close: { minWidth: 44, minHeight: 44, alignItems: 'flex-end', justifyContent: 'center' },
  content: { padding: space.lg, gap: space.md },
  big: { minHeight: 180 },
  medium: { minHeight: 80 },
  hint: { ...type.xs, color: c.textMuted },
}));
