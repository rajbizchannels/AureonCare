import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, FlatList, Image, Modal, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { WebView } from 'react-native-webview';
import * as FileSystem from 'expo-file-system/legacy';
import { Download, Forward, X } from 'lucide-react-native';
import type { Recipient } from '@/lib/api';
import { useSession } from '@/context/SessionContext';
import { documentFilename, type DocRef } from '@/lib/documents';
import { downloadDocument, saveDocumentToDevice, type DownloadedFile } from '@/lib/viewer';
import { space, type } from '@/theme/tokens';
import { makeStyles, useTheme } from '@/theme';

/**
 * In-app preview of a document: images are shown natively, PDFs are drawn page
 * by page in a WebView (pdf.js), so nothing is handed to another app or saved
 * outside the app's own cache.
 *
 * There is deliberately no Share: the phone's share sheet would let health
 * information leave the practice (personal email, chat apps) with no record.
 * Forward sends the file to someone inside the practice through secure
 * messaging, where it stays encrypted and audited. Staff can forward to any
 * colleague; a patient only to their own care team.
 *
 * A patient also gets Save: their own records are theirs to keep (HIPAA
 * right of access), so they may save a copy to their phone. Staff never do.
 */

// pdf.js renders inside the WebView. Only the library is fetched; the document
// itself is passed in from the phone and never leaves it.
const PDFJS = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174';

const pdfHtml = (base64: string, dark: boolean): string => `<!doctype html><html><head>
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=5">
<style>html,body{margin:0;background:${dark ? '#0f172a' : '#e5e7eb'}}canvas{display:block;margin:8px auto;width:calc(100% - 16px);height:auto;background:#fff;box-shadow:0 1px 3px rgba(0,0,0,.3)}</style>
<script src="${PDFJS}/pdf.min.js"></script></head><body><div id="pages"></div><script>
(function(){
  var send=function(m){window.ReactNativeWebView&&window.ReactNativeWebView.postMessage(m)};
  try{
    pdfjsLib.GlobalWorkerOptions.workerSrc='${PDFJS}/pdf.worker.min.js';
    var raw=atob(${JSON.stringify(base64)}),bytes=new Uint8Array(raw.length);
    for(var i=0;i<raw.length;i++)bytes[i]=raw.charCodeAt(i);
    pdfjsLib.getDocument({data:bytes}).promise.then(async function(pdf){
      var holder=document.getElementById('pages');
      for(var n=1;n<=pdf.numPages;n++){
        var page=await pdf.getPage(n);
        var base=page.getViewport({scale:1});
        var vp=page.getViewport({scale:(window.innerWidth*(window.devicePixelRatio||1))/base.width});
        var c=document.createElement('canvas');c.width=vp.width;c.height=vp.height;holder.appendChild(c);
        await page.render({canvasContext:c.getContext('2d'),viewport:vp}).promise;
        if(n===1)send('ready');
      }
    }).catch(function(e){send('error:'+(e&&e.message||'unreadable'))});
  }catch(e){send('error:'+(e&&e.message||'pdf.js unavailable'))}
})();
</script></body></html>`;

type Content =
  | { kind: 'image'; uri: string }
  | { kind: 'pdf'; html: string }
  | { kind: 'other' };

export const DocumentPreviewModal: React.FC<{
  visible: boolean;
  title: string;
  subtitle?: string | null;
  file: DownloadedFile | null;
  loading: boolean;
  error: string | null;
  onClose: () => void;
  /** Extra controls under the document, such as Accept and Reject. */
  footer?: React.ReactNode;
}> = ({ visible, title, subtitle, file, loading, error, onClose, footer }) => {
  const { colors, isDark } = useTheme() as ReturnType<typeof useTheme> & { isDark?: boolean };
  const styles = useStyles();
  const [content, setContent] = useState<Content | null>(null);
  const [renderError, setRenderError] = useState<string | null>(null);
  const { actorIsPortal } = useSession();
  const [saveNote, setSaveNote] = useState<string | null>(null);
  useEffect(() => setSaveNote(null), [file]);
  const save = async () => {
    if (!file) return;
    setSaveNote(null);
    try {
      const saved = await saveDocumentToDevice(file);
      if (saved && Platform.OS === 'android') setSaveNote('Saved to your phone.');
    } catch (e) {
      setSaveNote(e instanceof Error ? e.message : 'Could not save this file.');
    }
  };
  const [pdfReady, setPdfReady] = useState(false);

  useEffect(() => {
    let alive = true;
    setContent(null);
    setRenderError(null);
    setPdfReady(false);
    if (!file) return undefined;
    (async () => {
      if (file.mime.startsWith('image/')) {
        if (alive) setContent({ kind: 'image', uri: file.uri });
      } else if (file.mime === 'application/pdf') {
        try {
          const base64 = await FileSystem.readAsStringAsync(file.uri, { encoding: FileSystem.EncodingType.Base64 });
          if (alive) setContent({ kind: 'pdf', html: pdfHtml(base64, Boolean(isDark)) });
        } catch {
          if (alive) setRenderError('This PDF could not be read.');
        }
      } else if (alive) {
        setContent({ kind: 'other' });
      }
    })();
    return () => {
      alive = false;
    };
  }, [file, isDark]);

  const [forwarding, setForwarding] = useState(false);
  useEffect(() => { if (!visible) setForwarding(false); }, [visible]);

  const problem = error ?? renderError;

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose} presentationStyle="fullScreen">
      <SafeAreaView style={styles.screen} edges={['top', 'bottom']}>
        <View style={styles.header}>
          <View style={styles.fill}>
            <Text numberOfLines={1} style={styles.title}>{title}</Text>
            {subtitle ? <Text numberOfLines={1} style={styles.subtitle}>{subtitle}</Text> : null}
          </View>
          {file && actorIsPortal ? (
            <Pressable
              onPress={() => void save()}
              accessibilityRole="button"
              accessibilityLabel="Save to your phone"
              hitSlop={8}
              style={styles.forwardButton}
            >
              <Download size={18} color={colors.accent} />
              <Text style={styles.forwardLabel}>Save</Text>
            </Pressable>
          ) : null}
          {file ? (
            <Pressable
              onPress={() => setForwarding(true)}
              accessibilityRole="button"
              accessibilityLabel="Forward to a colleague"
              hitSlop={8}
              style={styles.forwardButton}
            >
              <Forward size={18} color={colors.accent} />
              <Text style={styles.forwardLabel}>Forward</Text>
            </Pressable>
          ) : null}
          <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel="Close preview" hitSlop={8} style={styles.iconButton}>
            <X size={22} color={colors.text} />
          </Pressable>
        </View>

        <View style={styles.body}>
          {loading ? (
            <View style={styles.centre}>
              <ActivityIndicator color={colors.accent} />
              <Text style={styles.note}>Loading preview…</Text>
            </View>
          ) : problem ? (
            <View style={styles.centre}>
              <Text style={styles.error}>{problem}</Text>
            </View>
          ) : content?.kind === 'image' ? (
            <Image source={{ uri: content.uri }} style={styles.image} resizeMode="contain" accessibilityLabel={title} />
          ) : content?.kind === 'pdf' ? (
            <>
              <WebView
                source={{ html: content.html }}
                originWhitelist={['*']}
                javaScriptEnabled
                style={styles.web}
                onMessage={(e) => {
                  const m = e.nativeEvent.data;
                  if (m === 'ready') setPdfReady(true);
                  else if (m.startsWith('error:')) setRenderError('This PDF could not be shown here. Forward it to a colleague to read it on the web.');
                }}
              />
              {!pdfReady ? (
                <View style={[StyleSheet.absoluteFill, styles.centre]} pointerEvents="none">
                  <ActivityIndicator color={colors.accent} />
                </View>
              ) : null}
            </>
          ) : content?.kind === 'other' ? (
            <View style={styles.centre}>
              <Text style={styles.note}>This file type cannot be previewed in the app.</Text>
            </View>
          ) : (
            <View style={styles.centre}>
              <ActivityIndicator color={colors.accent} />
            </View>
          )}
        </View>

        {saveNote ? <Text style={styles.forwardMessage}>{saveNote}</Text> : null}
        {footer ? <View style={styles.footer}>{footer}</View> : null}
        {forwarding && file ? (
          <ForwardPanel file={file} title={title} onDone={() => setForwarding(false)} />
        ) : null}
      </SafeAreaView>
    </Modal>
  );
};

/** Pick someone inside the practice and send them the file through secure messaging. */
const ForwardPanel: React.FC<{ file: DownloadedFile; title: string; onDone: () => void }> = ({ file, title, onDone }) => {
  const { colors } = useTheme();
  const styles = useStyles();
  const { api, actorIsPortal } = useSession();
  const [q, setQ] = useState('');
  const [people, setPeople] = useState<Recipient[]>([]);
  const [loading, setLoading] = useState(true);
  const [sendingTo, setSendingTo] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    const t = setTimeout(async () => {
      try {
        // Staff and only staff: a patient sees their care team, staff see colleagues,
        // never patients.
        const rows = actorIsPortal ? await api.listCareTeam() : (await api.listRecipients(q)).staff;
        const needle = q.trim().toLowerCase();
        const list = (rows || []).filter((r) => r.kind === 'user')
          .filter((r) => !needle || actorIsPortal === false || r.displayName.toLowerCase().includes(needle));
        if (alive) setPeople(list);
      } catch (e) {
        if (alive) setMessage(e instanceof Error ? e.message : 'Could not load colleagues.');
      } finally {
        if (alive) setLoading(false);
      }
    }, 250);
    return () => { alive = false; clearTimeout(t); };
  }, [api, actorIsPortal, q]);

  const send = async (person: Recipient) => {
    setSendingTo(person.id);
    setMessage(null);
    try {
      const contentBase64 = await FileSystem.readAsStringAsync(file.uri, { encoding: FileSystem.EncodingType.Base64 });
      const thread = await api.createThread({
        subject: `Fwd: ${title}`,
        body: `Forwarded document: ${title}`,
        participants: [{ kind: 'user', id: person.id }],
      });
      const sent = await api.sendMessage(thread.id, `Attached: ${file.filename}`, [
        { fileName: file.filename, mimeType: file.mime, contentBase64, disposition: 'none' },
      ]);
      const problems = [...(sent.refused ?? []), ...(sent.held ?? [])].map((n) => n.message).filter(Boolean);
      if (problems.length) setMessage(problems.join(' '));
      else {
        setMessage(`Forwarded to ${person.displayName}.`);
        setTimeout(onDone, 900);
      }
    } catch (e) {
      setMessage(e instanceof Error ? e.message : 'Could not forward.');
    } finally {
      setSendingTo(null);
    }
  };

  return (
    <View style={[StyleSheet.absoluteFill, styles.forwardBackdrop]}>
      <View style={styles.forwardSheet}>
        <View style={styles.header}>
          <Text style={[styles.title, styles.fill]}>{actorIsPortal ? 'Forward to your care team' : 'Forward to a colleague'}</Text>
          <Pressable onPress={onDone} accessibilityRole="button" accessibilityLabel="Cancel forwarding" hitSlop={8} style={styles.iconButton}>
            <X size={20} color={colors.text} />
          </Pressable>
        </View>
        <Text style={styles.forwardHint}>Sent through secure messaging. Only people in your practice can receive it.</Text>
        {!actorIsPortal ? (
          <TextInput
            value={q}
            onChangeText={setQ}
            placeholder="Search colleagues"
            placeholderTextColor={colors.textFaint}
            style={styles.search}
            autoCorrect={false}
          />
        ) : null}
        {message ? <Text style={styles.forwardMessage}>{message}</Text> : null}
        {loading ? (
          <ActivityIndicator color={colors.accent} style={{ margin: space.lg }} />
        ) : (
          <FlatList
            data={people}
            keyExtractor={(p) => p.id}
            keyboardShouldPersistTaps="handled"
            ListEmptyComponent={<Text style={styles.note}>No one found.</Text>}
            renderItem={({ item }) => (
              <Pressable
                onPress={() => void send(item)}
                disabled={sendingTo !== null}
                accessibilityRole="button"
                accessibilityLabel={`Forward to ${item.displayName}`}
                style={({ pressed }) => [styles.person, pressed && { opacity: 0.6 }]}
              >
                <View style={styles.fill}>
                  <Text style={styles.personName}>{item.displayName}</Text>
                  {item.role || item.specialty ? (
                    <Text style={styles.subtitle}>{[item.role, item.specialty].filter(Boolean).join(' · ')}</Text>
                  ) : null}
                </View>
                {sendingTo === item.id ? <ActivityIndicator color={colors.accent} /> : <Forward size={18} color={colors.accent} />}
              </Pressable>
            )}
          />
        )}
      </View>
    </View>
  );
};

/**
 * Download a document with the session's credential and show it in the
 * preview. `preview(doc, meta)` opens it; spread `modalProps` onto
 * `DocumentPreviewModal`.
 */
export const useDocumentPreview = () => {
  const { api, account, actorIsPortal } = useSession();
  const [state, setState] = useState<{
    visible: boolean;
    title: string;
    subtitle?: string | null;
    file: DownloadedFile | null;
    loading: boolean;
    error: string | null;
  }>({ visible: false, title: '', file: null, loading: false, error: null });

  const preview = useCallback(
    async (doc: DocRef, meta: { title?: string | null; subtitle?: string | null } = {}) => {
      const title = meta.title || documentFilename(doc);
      setState({ visible: true, title, subtitle: meta.subtitle ?? null, file: null, loading: true, error: null });
      try {
        const patientId = actorIsPortal ? account?.id : undefined;
        const file = await downloadDocument(api.documentSource(doc, patientId), documentFilename(doc));
        setState((s) => (s.visible && s.title === title ? { ...s, file, loading: false } : s));
      } catch (e) {
        const message = e instanceof Error ? e.message : 'Could not open this document.';
        setState((s) => (s.visible && s.title === title ? { ...s, loading: false, error: message } : s));
      }
    },
    [api, account?.id, actorIsPortal]
  );

  const close = useCallback(() => setState((s) => ({ ...s, visible: false })), []);

  return { preview, close, modalProps: { ...state, onClose: close } };
};

const useStyles = makeStyles((c) => StyleSheet.create({
  screen: { flex: 1, backgroundColor: c.bg },
  header: {
    flexDirection: 'row', alignItems: 'center', gap: space.sm,
    paddingHorizontal: space.md, paddingVertical: space.sm,
    borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: c.border,
  },
  fill: { flex: 1, minWidth: 0 },
  title: { ...type.md, color: c.text, fontWeight: '600' },
  subtitle: { ...type.sm, color: c.textSecondary },
  iconButton: { minWidth: 40, minHeight: 40, alignItems: 'center', justifyContent: 'center' },
  body: { flex: 1, backgroundColor: c.bg },
  forwardButton: { flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 40, paddingHorizontal: space.sm },
  forwardLabel: { ...type.sm, color: c.accent, fontWeight: '600' },
  forwardBackdrop: { backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'flex-end' },
  forwardSheet: { backgroundColor: c.surface, maxHeight: '75%', borderTopLeftRadius: 16, borderTopRightRadius: 16, paddingBottom: space.lg },
  forwardHint: { ...type.sm, color: c.textSecondary, paddingHorizontal: space.md, paddingTop: space.sm },
  forwardMessage: { ...type.sm, color: c.text, paddingHorizontal: space.md, paddingTop: space.sm },
  search: {
    ...type.base, color: c.text, borderWidth: 1, borderColor: c.border, borderRadius: 8,
    marginHorizontal: space.md, marginTop: space.sm, paddingHorizontal: space.md, minHeight: 44,
  },
  person: {
    flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 52,
    paddingHorizontal: space.md, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: c.border,
  },
  personName: { ...type.base, color: c.text, fontWeight: '600' },
  web: { flex: 1, backgroundColor: 'transparent' },
  image: { flex: 1, width: '100%' },
  centre: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: space.lg, gap: space.sm },
  note: { ...type.sm, color: c.textSecondary, textAlign: 'center' },
  error: { ...type.sm, color: c.danger, textAlign: 'center' },
  footer: {
    flexDirection: 'row', alignItems: 'center', gap: space.sm, padding: space.md,
    borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.border,
  },
}));
