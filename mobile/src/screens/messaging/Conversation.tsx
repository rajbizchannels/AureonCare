import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator, FlatList, KeyboardAvoidingView, Platform, Pressable,
  StyleSheet, Text, TextInput, View,
} from 'react-native';
import {
  AlertTriangle, ArrowLeft, Camera, FileCheck, Paperclip, Send, ShieldAlert,
} from 'lucide-react-native';
import * as ImagePicker from 'expo-image-picker';
import type { ApiClient, Disposition, Message, OutgoingAttachment, Thread } from '@/lib/api';
import { Loading } from '@/components/ui';
import { DocumentPreviewModal, useDocumentPreview } from '@/components/DocumentPreview';
import { useLayout } from '@/lib/device';
import { radius, space, type } from '@/theme/tokens';
import { makeStyles, useTheme } from '@/theme';

/**
 * A file in a message: tap to open it in the phone's viewer (PDF or image),
 * long-press to share. Held or blocked files answer with the server's reason.
 */
const AttachmentLink: React.FC<{
  id: string;
  name: string;
  mine: boolean;
  onOpen: (id: string, name: string) => void;
}> = ({ id, name, mine, onOpen }) => {
  const { colors } = useTheme();
  const styles = useStyles();
  // Tap previews inside the app. There is no share: files leave only by
  // Forward, to someone inside the practice (see DocumentPreview).
  return (
    <Pressable
      onPress={() => onOpen(id, name)}
      accessibilityRole="button"
      accessibilityLabel={`Preview ${name}`}
      hitSlop={4}
      style={({ pressed }) => [styles.attachment, pressed && { opacity: 0.6 }]}
    >
      <Paperclip size={13} color={mine ? colors.onAccent : colors.accent} />
      <Text numberOfLines={1} style={[styles.attachmentName, styles.attachmentLink, mine && styles.bodyMine]}>
        {name}
      </Text>
    </Pressable>
  );
};

const FILING_LABEL: Record<string, string> = {
  patient_records: 'Filed to Patient Records',
  forms_requested: 'Added to Forms Requested',
};

/** Attachment cap mirrors the server's: 5 MB, five per message. */
const MAX_BYTES = 5 * 1024 * 1024;

export const Conversation: React.FC<{
  api: ApiClient;
  thread: Thread;
  isPatient: boolean;
  meId: string | undefined;
  onBack: () => void;
  onSent: () => void;
}> = ({ api, thread, isPatient, meId, onBack, onSent }) => {
  const { colors } = useTheme();
  const styles = useStyles();
  const { isSplit } = useLayout();
  const [messages, setMessages] = useState<Message[]>([]);
  const [loading, setLoading] = useState(true);
  const [draft, setDraft] = useState('');
  const [pending, setPending] = useState<OutgoingAttachment | null>(null);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const listRef = useRef<FlatList<Message>>(null);

  const load = useCallback(
    async (quiet = false) => {
      if (!quiet) setLoading(true);
      try {
        setMessages(await api.listMessages(thread.id));
        setError(null);
      } catch (e) {
        if (!quiet) setError(e instanceof Error ? e.message : 'Could not load messages.');
      } finally {
        if (!quiet) setLoading(false);
      }
    },
    [api, thread.id]
  );

  useEffect(() => {
    setDraft('');
    setPending(null);
    void load();
    void api.markThreadRead(thread.id).catch(() => undefined);
  }, [thread.id, load, api]);

  // Poll only while a thread is open — the scope doc's rule, so an idle app
  // is not spending battery on a conversation nobody is reading.
  useEffect(() => {
    const timer = setInterval(() => void load(true), 15000);
    return () => clearInterval(timer);
  }, [load]);

  const attach = useCallback(async () => {
    const permission = await ImagePicker.requestCameraPermissionsAsync();
    if (!permission.granted) {
      setError('Camera access is needed to attach a photo.');
      return;
    }
    const shot = await ImagePicker.launchCameraAsync({ base64: true, quality: 0.6 });
    if (shot.canceled || !shot.assets[0]) return;

    const asset = shot.assets[0];
    if (!asset.base64) {
      setError('Could not read that photo.');
      return;
    }
    // base64 inflates by ~4/3; check the decoded size against the server's cap.
    if ((asset.base64.length * 3) / 4 > MAX_BYTES) {
      setError('That photo is larger than 5MB.');
      return;
    }
    // The camera hands back JPEG (or PNG) bytes even when the original name says .HEIC, and
    // the server refuses a name that does not match the content, so name it by its type.
    const mimeType = asset.mimeType === 'image/png' ? 'image/png' : 'image/jpeg';
    const base = (asset.fileName ?? `photo-${Date.now()}`).replace(/\.[^.]*$/, '');
    setPending({
      fileName: `${base}.${mimeType === 'image/png' ? 'png' : 'jpg'}`,
      mimeType,
      contentBase64: asset.base64,
      disposition: 'records',
    });
  }, []);

  const send = useCallback(async () => {
    const body = draft.trim();
    if (!body && !pending) return;
    setSending(true);
    try {
      const sent = await api.sendMessage(thread.id, body || 'Attached.', pending ? [pending] : []);
      setDraft('');
      setPending(null);
      await load(true);
      onSent();
      // The security scan may hold a photo for review or refuse it; say so rather than fail silently.
      const notices = [...(sent.held ?? []), ...(sent.refused ?? [])].map((n) => n.message).filter(Boolean);
      setError(notices.length ? notices.join(' ') : null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not send.');
    } finally {
      setSending(false);
    }
  }, [api, draft, pending, thread.id, load, onSent]);

  const canSend = Boolean(draft.trim() || pending);

  const previewer = useDocumentPreview();
  const openAttachment = useCallback(
    (attachmentId: string, name: string) =>
      void previewer.preview({ kind: 'messageAttachment', attachmentId, name }, { title: name }),
    [previewer.preview]
  );

  return (
    <KeyboardAvoidingView
      style={styles.fill}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      keyboardVerticalOffset={Platform.OS === 'ios' ? 88 : 0}
    >
      <View style={styles.header}>
        {/* On a split tablet the list is already on screen, so Back is noise. */}
        {!isSplit && (
          <Pressable onPress={onBack} accessibilityRole="button" accessibilityLabel="Back" style={styles.backBtn}>
            <ArrowLeft size={22} color={colors.textSecondary} />
          </Pressable>
        )}
        <View style={styles.fill}>
          <Text numberOfLines={1} style={styles.subject}>{thread.subject}</Text>
          <Text numberOfLines={1} style={styles.participants}>
            {thread.participants.map((p) => p.displayName).join(', ')}
          </Text>
        </View>
      </View>

      {thread.threadType === 'patient' && !isPatient && (
        <View style={styles.warning}>
          <AlertTriangle size={14} color={colors.warningText} />
          <Text style={styles.warningText}>
            The patient is a participant and can read every message here.
          </Text>
        </View>
      )}

      {loading ? (
        <Loading />
      ) : (
        <FlatList
          ref={listRef}
          data={messages}
          keyExtractor={(m) => m.id}
          contentContainerStyle={styles.transcript}
          onContentSizeChange={() => listRef.current?.scrollToEnd({ animated: false })}
          renderItem={({ item }) => {
            if (item.messageType === 'system') {
              return <Text style={styles.systemNote}>{item.body}</Text>;
            }
            const mine = String(item.senderId) === String(meId);
            return (
              <View style={[styles.bubbleRow, mine ? styles.alignEnd : styles.alignStart]}>
                <View style={styles.bubbleWrap}>
                  <View style={[styles.bubbleMeta, mine && styles.alignEnd]}>
                    <Text style={styles.sender}>{mine ? 'You' : item.senderName}</Text>
                    <Text style={styles.time}>
                      {new Date(item.sentAt).toLocaleTimeString(undefined, {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </Text>
                  </View>

                  <View style={[styles.bubble, mine ? styles.bubbleMine : styles.bubbleTheirs]}>
                    {item.deletedAt ? (
                      <Text style={styles.withdrawn}>This message was withdrawn.</Text>
                    ) : item.undecryptable ? (
                      <View style={styles.inlineRow}>
                        <ShieldAlert size={14} color={colors.textSecondary} />
                        <Text style={styles.withdrawn}>This message could not be decrypted.</Text>
                      </View>
                    ) : (
                      <Text style={[styles.body, mine && styles.bodyMine]}>{item.body}</Text>
                    )}

                    {item.attachments.map((a) => (
                      <AttachmentLink key={a.id} id={a.id} name={a.fileName} mine={mine} onOpen={openAttachment} />
                    ))}

                    {/* Where the document was filed — the sender should never
                        have to open the chart to find out. */}
                    {item.filings
                      .filter((f) => f.destination !== 'conversation')
                      .map((f, i) => (
                        <View key={`${f.destination}-${i}`} style={styles.filing}>
                          <FileCheck size={12} color={mine ? colors.onAccent : colors.textSecondary} />
                          <Text style={[styles.filingText, mine && styles.bodyMine]}>
                            {FILING_LABEL[f.destination]}
                          </Text>
                        </View>
                      ))}
                  </View>
                </View>
              </View>
            );
          }}
        />
      )}

      {error ? <Text style={styles.error}>{error}</Text> : null}

      <View style={styles.composer}>
        {pending && (
          <View style={styles.pending}>
            <Paperclip size={14} color={colors.textSecondary} />
            <View style={styles.fill}>
              <Text numberOfLines={1} style={styles.pendingName}>{pending.fileName}</Text>
              <Text style={styles.pendingNote}>
                {isPatient ? 'Will be added to your records' : 'Will be filed to Patient Records'}
              </Text>
            </View>
            <Pressable onPress={() => setPending(null)} accessibilityLabel="Remove attachment">
              <Text style={styles.remove}>Remove</Text>
            </Pressable>
          </View>
        )}

        <View style={styles.composerRow}>
          <Pressable onPress={attach} accessibilityLabel="Attach a photo" style={styles.iconBtn}>
            <Camera size={21} color={colors.textSecondary} />
          </Pressable>
          <TextInput
            value={draft}
            onChangeText={setDraft}
            placeholder="Write a secure message…"
            placeholderTextColor={colors.textMuted}
            multiline
            style={styles.input}
          />
          <Pressable
            onPress={send}
            disabled={!canSend || sending}
            accessibilityRole="button"
            accessibilityLabel="Send"
            style={[styles.sendBtn, !canSend && styles.sendBtnIdle]}
          >
            {sending ? <ActivityIndicator color={colors.onAccent} /> : <Send size={19} color={colors.onAccent} />}
          </Pressable>
        </View>

        <Text style={styles.composerNote}>
          {isPatient
            ? 'Documents you send are added to your records for your care team to review.'
            : 'Documents you send are filed to the patient chart.'}
        </Text>
      </View>
      <DocumentPreviewModal {...previewer.modalProps} />
    </KeyboardAvoidingView>
  );
};

const useStyles = makeStyles((c, t) => StyleSheet.create({
  fill: { flex: 1, minWidth: 0 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    paddingHorizontal: space.md,
    paddingVertical: space.md,
    borderBottomWidth: 1,
    borderBottomColor: c.hairline,
    backgroundColor: c.surface,
  },
  backBtn: { width: 40, height: 44, alignItems: 'center', justifyContent: 'center' },
  subject: { ...type.lg, color: c.text, fontWeight: '600' },
  participants: { ...type.xs, color: c.textMuted, marginTop: 2 },
  warning: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    paddingHorizontal: space.lg,
    paddingVertical: space.sm,
    backgroundColor: t.warningSoft,
  },
  warningText: { ...type.xs, color: c.warningText, flex: 1 },
  transcript: { padding: space.lg, gap: space.md },
  systemNote: { ...type.xs, color: c.textMuted, textAlign: 'center' },
  bubbleRow: { flexDirection: 'row' },
  alignEnd: { justifyContent: 'flex-end', alignSelf: 'flex-end' },
  alignStart: { justifyContent: 'flex-start' },
  bubbleWrap: { maxWidth: '82%' },
  bubbleMeta: { flexDirection: 'row', alignItems: 'baseline', gap: space.sm, marginBottom: 4 },
  sender: { ...type.xs, color: c.textStrong, fontWeight: '600' },
  time: { ...type.xs, color: c.textMuted },
  bubble: { borderRadius: radius.lg, paddingHorizontal: 14, paddingVertical: 10, gap: 6 },
  bubbleMine: { backgroundColor: c.accentTo },
  bubbleTheirs: { backgroundColor: c.raised, borderWidth: 1, borderColor: c.border },
  body: { ...type.base, color: c.textOnRaised },
  bodyMine: { color: c.onAccent },
  withdrawn: { ...type.base, color: c.textSecondary, fontStyle: 'italic' },
  inlineRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  attachment: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 4, minHeight: 32 },
  attachmentName: { ...type.xs, color: c.accent, flex: 1 },
  attachmentLink: { textDecorationLine: 'underline' },
  filing: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  filingText: { ...type.xs, color: c.textSecondary },
  error: { ...type.sm, color: c.danger, paddingHorizontal: space.lg, paddingBottom: space.sm },
  composer: {
    borderTopWidth: 1,
    borderTopColor: c.hairline,
    backgroundColor: c.surface,
    padding: space.md,
    gap: space.sm,
  },
  pending: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    backgroundColor: c.raised,
    borderRadius: radius.md,
    padding: space.sm,
  },
  pendingName: { ...type.xs, color: c.text, fontWeight: '500' },
  pendingNote: { ...type.xs, color: c.textMuted },
  remove: { ...type.xs, color: c.accent },
  composerRow: { flexDirection: 'row', alignItems: 'flex-end', gap: space.sm },
  iconBtn: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  input: {
    flex: 1,
    minHeight: 44,
    maxHeight: 120,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: c.borderStrong,
    backgroundColor: c.raised,
    paddingHorizontal: space.md,
    paddingTop: 12,
    color: c.text,
    ...type.md,
  },
  sendBtn: {
    width: 44,
    height: 44,
    borderRadius: radius.md,
    backgroundColor: c.accentFrom,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sendBtnIdle: { backgroundColor: c.border },
  composerNote: { ...type.xs, color: c.textMuted },
}));
