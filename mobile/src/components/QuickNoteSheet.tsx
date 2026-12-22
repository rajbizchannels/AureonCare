import React, { useCallback, useState } from 'react';
import { Alert, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Sparkles, X } from 'lucide-react-native';
import { useSession } from '@/context/SessionContext';
import { ErrorNote, Field, PrimaryButton, SecondaryButton, Segmented } from '@/components/ui';
import { VisitRecorder } from '@/components/VisitRecorder';
import { draftToPlain, scribeInput } from '@/lib/visitRecording';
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
  // Visit recording: the transcript, and the AI scribe's draft once asked for.
  const [transcript, setTranscript] = useState('');
  const [aiDraft, setAiDraft] = useState<{ id: string; text: string } | null>(null);
  const [drafting, setDrafting] = useState(false);
  const [reviewed, setReviewed] = useState(false);

  const reset = useCallback(() => {
    setMode('free'); setTitle(''); setText(''); setSoap(EMPTY); setError(null); setBusy(false);
    setTranscript(''); setAiDraft(null); setReviewed(false);
  }, []);

  const draftWithAi = useCallback(async () => {
    if (!patient) return;
    const input = scribeInput(transcript, mode === 'free' ? text : '');
    if (!input) { setError('Record the visit or type some notes first.'); return; }
    setDrafting(true); setError(null);
    try {
      const out = await api.runAiFeature('ambient_scribe', { input, patientId: patient.id, entityType: 'medical_record' });
      const plain = draftToPlain(out.draft);
      setAiDraft({ id: out.id, text: plain });
      setMode('free'); setText(plain); setReviewed(false);
      if (!title) setTitle('Visit note');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The AI scribe could not draft the note.');
    } finally {
      setDrafting(false);
    }
  }, [api, patient, transcript, mode, text, title]);

  const close = useCallback(() => {
    if (!hasDraft(mode, { text, soap }) && !transcript) { reset(); onClose(); return; }
    Alert.alert('Discard this note?', 'What you wrote will not be saved.', [
      { text: 'Keep writing', style: 'cancel' },
      { text: 'Discard', style: 'destructive', onPress: () => { reset(); onClose(); } },
    ]);
  }, [mode, text, soap, transcript, reset, onClose]);

  const save = useCallback(async () => {
    if (!patient) return;
    const note = composeNote(mode, { text, soap, title });
    if (!note.ok) { setError(note.error); return; }
    if (aiDraft && !reviewed) { setError('Confirm you have reviewed the AI draft before saving.'); return; }
    setBusy(true); setError(null);
    try {
      // The AI draft is a suggestion until the clinician signs it off: record the review first.
      if (aiDraft) {
        await api.reviewAiSuggestion(aiDraft.id, {
          action: note.description.trim() === aiDraft.text.trim() ? 'accept' : 'edit', finalText: note.description, attested: true,
        });
      }
      await api.createClinicalNote(patient.id, { title: note.title, description: note.description });
      reset();
      onSaved();
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save the note.');
      setBusy(false);
    }
  }, [api, patient, mode, text, soap, title, aiDraft, reviewed, reset, onSaved, onClose]);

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
            {patient ? <VisitRecorder patientId={patient.id} onTranscript={setTranscript} /> : null}
            {transcript ? (
              <Field label="Visit transcript" value={transcript} onChangeText={setTranscript} multiline
                inputStyle={styles.medium} textAlignVertical="top" />
            ) : null}
            {transcript || text ? (
              <SecondaryButton label={drafting ? 'Drafting…' : 'Draft SOAP note with AI'} busy={drafting} disabled={drafting}
                icon={<Sparkles size={16} color={colors.accent} />} onPress={() => { void draftWithAi(); }} />
            ) : null}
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
            {aiDraft ? (
              <View style={styles.reviewRow}>
                <Switch value={reviewed} onValueChange={setReviewed} accessibilityLabel="I have reviewed the AI draft" />
                <Text style={styles.reviewText}>I have read and corrected this AI draft; it is my clinical note.</Text>
              </View>
            ) : null}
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
  reviewRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  reviewText: { ...type.sm, color: c.text, flex: 1 },
}));
