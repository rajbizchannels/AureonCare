import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Switch, Text, View } from 'react-native';
import {
  RecordingPresets, requestRecordingPermissionsAsync, setAudioModeAsync, useAudioRecorder,
} from 'expo-audio';
import * as FileSystem from 'expo-file-system/legacy';
import { ArrowLeftRight, Mic, Pause, Play, Square, X } from 'lucide-react-native';
import { useSession } from '@/context/SessionContext';
import { ErrorNote, PrimaryButton, Segmented } from '@/components/ui';
import {
  audioType, clock, formatTranscript, SEGMENT_SECONDS,
  type ConsentGivenBy, type ConsentMethod, type SegmentResult,
} from '@/lib/visitRecording';
import { radius, space, type } from '@/theme/tokens';
import { makeStyles, useTheme } from '@/theme';

/** The phone's language (two letters) for the transcription; most visits are in it. */
const deviceLanguage = (): string => {
  try { return (Intl.DateTimeFormat().resolvedOptions().locale || 'en').slice(0, 2).toLowerCase(); } catch { return 'en'; }
};

type Stage = 'idle' | 'consent' | 'recording' | 'paused' | 'done';

// Mono, speech-rate AAC: about 1 MB for each 3-minute part, well under the 4 MB upload limit.
const OPTIONS = { ...RecordingPresets.HIGH_QUALITY, numberOfChannels: 1, sampleRate: 16000, bitRate: 48000 };

const METHODS: { value: ConsentMethod; label: string }[] = [
  { value: 'verbal', label: 'Verbally' }, { value: 'written', label: 'In writing' }, { value: 'portal', label: 'Portal' },
];
const GIVERS: { value: ConsentGivenBy; label: string }[] = [
  { value: 'patient', label: 'Patient' }, { value: 'guardian', label: 'Guardian' }, { value: 'representative', label: 'Representative' },
];

/**
 * Record a visit on the phone for the AI scribe. The clinician confirms the patient agreed
 * (recorded on the server before the microphone opens), then the visit is recorded in parts of
 * three minutes; each part is uploaded to the practice's speech-to-text account and deleted from
 * the phone. The transcript, labelled Clinician / Patient, comes back through `onTranscript`.
 * "Patient withdrew consent" stops, tells the server, and clears the transcript.
 */
export const VisitRecorder: React.FC<{
  patientId: string;
  appointmentId?: string | null;
  onTranscript: (text: string) => void;
}> = ({ patientId, appointmentId = null, onTranscript }) => {
  const { colors } = useTheme();
  const styles = useStyles();
  const { api } = useSession();
  const recorder = useAudioRecorder(OPTIONS);
  const [status, setStatus] = useState<{ configured: boolean; diarization?: boolean } | null>(null);
  const [stage, setStage] = useState<Stage>('idle');
  const [agreed, setAgreed] = useState(false);
  const [method, setMethod] = useState<ConsentMethod>('verbal');
  const [givenBy, setGivenBy] = useState<ConsentGivenBy>('patient');
  const [parts, setParts] = useState<(SegmentResult | null)[]>([]);
  const [pending, setPending] = useState(0);
  const [seconds, setSeconds] = useState(0);
  const [swap, setSwap] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const live = useRef({ consentId: null as string | null, index: 0, elapsedInPart: 0, rotating: false, active: false });

  useEffect(() => {
    let on = true;
    api.scribeStatus().then((s) => { if (on) setStatus(s); }).catch(() => { if (on) setStatus({ configured: false }); });
    return () => { on = false; };
  }, [api]);

  useEffect(() => { onTranscript(formatTranscript(parts, swap)); }, [parts, swap, onTranscript]);

  const upload = useCallback(async (uri: string | null, index: number) => {
    const consentId = live.current.consentId;
    if (!uri || !consentId) return;
    setPending((n) => n + 1);
    try {
      const out = await api.transcribeVisitPart(
        { patientId, consentId, segment: index, language: deviceLanguage(), contentType: audioType(uri) }, uri);
      setParts((prev) => { const next = [...prev]; next[index] = out; return next; });
    } catch (e) {
      setError(`Part ${index + 1} could not be transcribed: ${e instanceof Error ? e.message : 'unknown error'}`);
    } finally {
      setPending((n) => n - 1);
      // The audio is not kept anywhere: not on the server, and not on the phone once sent.
      FileSystem.deleteAsync(uri, { idempotent: true }).catch(() => {});
    }
  }, [api, patientId]);

  /** Close the current part and send it; start the next unless stopping. */
  const closePart = useCallback(async (andContinue: boolean) => {
    const L = live.current;
    if (L.rotating) return;
    L.rotating = true;
    try {
      await recorder.stop();
      const uri = recorder.uri;
      const index = L.index; L.index += 1; L.elapsedInPart = 0;
      void upload(uri, index);
      if (andContinue && L.active) {
        await recorder.prepareToRecordAsync();
        recorder.record();
      }
    } finally {
      L.rotating = false;
    }
  }, [recorder, upload]);

  // The running clock, and a new part every three minutes.
  useEffect(() => {
    if (stage !== 'recording') return undefined;
    const t = setInterval(() => {
      setSeconds((s) => s + 1);
      const L = live.current;
      L.elapsedInPart += 1;
      if (L.elapsedInPart >= SEGMENT_SECONDS) void closePart(true);
    }, 1000);
    return () => clearInterval(t);
  }, [stage, closePart]);

  const begin = useCallback(async () => {
    setError(null);
    if (!agreed) { setError('Confirm that the patient agreed before recording.'); return; }
    const perm = await requestRecordingPermissionsAsync();
    if (!perm.granted) { setError('Microphone access is off. Allow it in Settings to record visits.'); return; }
    try {
      const consent = await api.recordVisitConsent({ patientId, appointmentId, method, givenBy });
      await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
      live.current = { consentId: consent.id, index: 0, elapsedInPart: 0, rotating: false, active: true };
      await recorder.prepareToRecordAsync();
      recorder.record();
      setParts([]); setSeconds(0); setStage('recording');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not start recording.');
    }
  }, [agreed, api, patientId, appointmentId, method, givenBy, recorder]);

  const pause = useCallback(() => { recorder.pause(); setStage('paused'); }, [recorder]);
  const resume = useCallback(() => { recorder.record(); setStage('recording'); }, [recorder]);

  const stop = useCallback(async () => {
    live.current.active = false;
    setStage('done');
    await closePart(false).catch(() => {});
    await setAudioModeAsync({ allowsRecording: false }).catch(() => {});
  }, [closePart]);

  const withdraw = useCallback(async () => {
    const L = live.current;
    L.active = false;
    try { await recorder.stop(); } catch { /* not recording */ }
    if (recorder.uri) FileSystem.deleteAsync(recorder.uri, { idempotent: true }).catch(() => {});
    const id = L.consentId;
    L.consentId = null;
    setParts([]); setStage('idle'); setAgreed(false);
    if (id) await api.withdrawVisitConsent(id).catch(() => {});
    await setAudioModeAsync({ allowsRecording: false }).catch(() => {});
  }, [api, recorder]);

  // Leaving the sheet mid-recording stops the microphone.
  useEffect(() => () => { if (live.current.active) { live.current.active = false; recorder.stop().catch(() => {}); } }, [recorder]);

  if (!status) return null;
  if (!status.configured) {
    return <Text style={styles.muted}>Visit recording is not set up for this practice (Settings → Speech-to-text on the web).</Text>;
  }

  return (
    <View style={styles.box}>
      {stage === 'idle' ? (
        <Pressable accessibilityRole="button" onPress={() => setStage('consent')} style={styles.recordBtn}>
          <Mic size={16} color="#fff" />
          <Text style={styles.recordLabel}>Record visit</Text>
        </Pressable>
      ) : null}

      {stage === 'consent' ? (
        <View style={styles.gap}>
          <View style={styles.row}>
            <Switch value={agreed} onValueChange={setAgreed} accessibilityLabel="The patient agreed to recording" />
            <Text style={styles.text}>The patient agreed to this visit being recorded and transcribed for the note. Audio is not kept.</Text>
          </View>
          <Text style={styles.label}>How</Text>
          <Segmented options={METHODS} value={method} onChange={setMethod} />
          <Text style={styles.label}>Given by</Text>
          <Segmented options={GIVERS} value={givenBy} onChange={setGivenBy} />
          <PrimaryButton label="Start recording" onPress={begin} />
          <Pressable accessibilityRole="button" onPress={() => setStage('idle')} style={styles.link}>
            <Text style={styles.muted}>Cancel</Text>
          </Pressable>
        </View>
      ) : null}

      {stage === 'recording' || stage === 'paused' || stage === 'done' ? (
        <View style={styles.gap}>
          <View style={styles.row}>
            {stage !== 'done' ? <View style={[styles.dot, { backgroundColor: stage === 'recording' ? colors.danger : colors.warning }]} /> : null}
            <Text style={styles.text} accessibilityLiveRegion="polite">
              {stage === 'recording' ? 'Recording' : stage === 'paused' ? 'Paused' : 'Recorded'} {clock(seconds)}
            </Text>
            {pending > 0 ? <ActivityIndicator size="small" color={colors.accent} /> : null}
            {pending > 0 ? <Text style={styles.muted}>Transcribing…</Text> : null}
          </View>
          <View style={styles.row}>
            {stage === 'recording' ? (
              <Pressable accessibilityRole="button" onPress={pause} style={styles.chip}><Pause size={14} color={colors.text} /><Text style={styles.text}>Pause</Text></Pressable>
            ) : null}
            {stage === 'paused' ? (
              <Pressable accessibilityRole="button" onPress={resume} style={styles.chip}><Play size={14} color={colors.text} /><Text style={styles.text}>Resume</Text></Pressable>
            ) : null}
            {stage !== 'done' ? (
              <Pressable accessibilityRole="button" onPress={() => { void stop(); }} style={styles.chip}><Square size={14} color={colors.text} /><Text style={styles.text}>Stop</Text></Pressable>
            ) : null}
            {status.diarization && parts.some(Boolean) ? (
              <Pressable accessibilityRole="button" onPress={() => setSwap((v) => !v)} style={styles.chip}>
                <ArrowLeftRight size={14} color={colors.text} /><Text style={styles.text}>Swap speakers</Text>
              </Pressable>
            ) : null}
          </View>
          <Pressable accessibilityRole="button" onPress={() => { void withdraw(); }} style={styles.row}>
            <X size={14} color={colors.danger} />
            <Text style={[styles.text, { color: colors.danger }]}>Patient withdrew consent</Text>
          </Pressable>
        </View>
      ) : null}

      {error ? <ErrorNote message={error} /> : null}
    </View>
  );
};

const useStyles = makeStyles((c) => StyleSheet.create({
  box: { borderWidth: 1, borderColor: c.border, borderRadius: radius.md, padding: space.sm, gap: space.sm, backgroundColor: c.raised },
  gap: { gap: space.sm },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.sm, flexWrap: 'wrap' },
  recordBtn: { flexDirection: 'row', alignItems: 'center', gap: space.xs, alignSelf: 'flex-start', minHeight: 44,
    paddingHorizontal: space.md, borderRadius: radius.md, backgroundColor: '#b91c1c' },
  recordLabel: { ...type.md, color: '#fff', fontWeight: '600' },
  chip: { flexDirection: 'row', alignItems: 'center', gap: space.xs, minHeight: 40, paddingHorizontal: space.sm,
    borderRadius: radius.md, borderWidth: 1, borderColor: c.borderStrong },
  dot: { width: 10, height: 10, borderRadius: 5 },
  text: { ...type.md, color: c.text, flexShrink: 1 },
  label: { ...type.sm, color: c.textSecondary },
  muted: { ...type.sm, color: c.textSecondary },
  link: { minHeight: 40, justifyContent: 'center' },
}));
