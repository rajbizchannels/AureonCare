import React, { useCallback, useEffect, useState } from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Send, ShieldAlert, X } from 'lucide-react-native';
import { useSession } from '@/context/SessionContext';
import { ApiError } from '@/lib/api';
import { Card, Chip, ErrorNote, Field, PrimaryButton } from '@/components/ui';
import {
  canMarkPart2, canSendEuErx, cleanBody, erxPrompt,
  type ErxPrompt, type EuErxSendBody, type EuErxSent, type EuErxStatus, type Part2Table,
} from '@/lib/entryActions';
import { space, type } from '@/theme/tokens';
import { makeStyles, useTheme } from '@/theme';

export interface EntryTarget {
  table: Part2Table;
  id: string;
  title: string;
  subtitle?: string;
  /** Prescriptions only: already sent to a national service. */
  erxReference?: string | null;
}

/**
 * One chart entry's actions: the Part 2 flag (clinicians and admins), and for a
 * prescription in Europe, "Send to {network}". When the service needs a detail
 * the practice has not stored (NHS number, prescriber number, product code),
 * the server says which, and the sheet asks for just that one and resends.
 */
export const EntryActionsSheet: React.FC<{
  target: EntryTarget | null;
  isProtected: boolean;
  erx: EuErxStatus | null;
  onClose: () => void;
  onChanged: () => void;
}> = ({ target, isProtected, erx, onClose, onChanged }) => {
  const { colors } = useTheme();
  const styles = useStyles();
  const { api, role, can } = useSession();
  const [flag, setFlag] = useState(isProtected);
  const [flagBusy, setFlagBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [prompt, setPrompt] = useState<ErxPrompt | null>(null);
  const [answers, setAnswers] = useState<EuErxSendBody>({});
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState<EuErxSent | null>(null);

  useEffect(() => {
    setFlag(isProtected); setError(null); setPrompt(null); setAnswers({}); setSent(null); setSending(false);
  }, [target, isProtected]);

  const mayMark = canMarkPart2(role);
  const isRx = target?.table === 'prescriptions';
  const maySend = isRx && canSendEuErx(erx) && can('ehr', 'create');
  const alreadySent = Boolean(target?.erxReference) || Boolean(sent);

  const toggle = useCallback(async (on: boolean) => {
    if (!target) return;
    setFlagBusy(true); setError(null); setFlag(on);
    try {
      const r = await api.setPart2Entry(target.table, target.id, on);
      setFlag(r.protected);
      onChanged();
    } catch (e) {
      setFlag(!on);
      setError(e instanceof Error ? e.message : 'Could not change the Part 2 flag.');
    } finally { setFlagBusy(false); }
  }, [api, target, onChanged]);

  const send = useCallback(async () => {
    if (!target) return;
    setSending(true); setError(null);
    try {
      const r = await api.sendEuErx(target.id, cleanBody(answers));
      setSent(r); setPrompt(null); setAnswers({});
      onChanged();
    } catch (e) {
      const ask = e instanceof ApiError ? erxPrompt(e.body) : null;
      if (ask) { setPrompt(ask); setError(null); }
      else if (e instanceof ApiError && typeof e.body?.code === 'string' && e.body.code.startsWith('part2')) setError(`${e.message} Record a Part 2 consent for this disclosure first.`);
      else setError(e instanceof Error ? e.message : 'Could not send the prescription.');
    } finally { setSending(false); }
  }, [api, target, answers, onChanged]);

  return (
    <Modal visible={target !== null} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <SafeAreaView style={styles.fill} edges={['top', 'bottom']}>
        <View style={styles.header}>
          <View style={styles.grow}>
            <Text style={styles.heading} accessibilityRole="header" numberOfLines={2}>{target?.title ?? ''}</Text>
            {target?.subtitle ? <Text style={styles.sub}>{target.subtitle}</Text> : null}
          </View>
          <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel="Close" hitSlop={10} style={styles.close}>
            <X size={22} color={colors.textStrong} />
          </Pressable>
        </View>
        <KeyboardAvoidingView style={styles.fill} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
            <Card>
              <View style={styles.row}>
                <ShieldAlert size={18} color={flag ? colors.danger : colors.textMuted} />
                <View style={styles.grow}>
                  <Text style={styles.rowTitle}>42 CFR Part 2</Text>
                  <Text style={styles.hint}>
                    Substance use disorder information. Sharing a marked entry outside treatment needs the patient's written consent.
                  </Text>
                </View>
                <Switch
                  value={flag}
                  onValueChange={(v) => void toggle(v)}
                  disabled={!mayMark || flagBusy}
                  accessibilityLabel="Mark as 42 CFR Part 2"
                />
              </View>
              {!mayMark ? <Text style={styles.hint}>Only clinicians and admins can change this.</Text> : null}
            </Card>

            {maySend ? (
              <Card>
                <View style={styles.row}>
                  <Send size={18} color={colors.accent} />
                  <View style={styles.grow}>
                    <Text style={styles.rowTitle}>{erx?.network ?? 'E-prescription'}</Text>
                    <Text style={styles.hint}>
                      {alreadySent ? 'Sent to the national service.' : 'Send this prescription so any pharmacy can dispense it.'}
                    </Text>
                  </View>
                  {erx?.simulated ? <Chip label="Test mode" tone="warning" /> : null}
                </View>
                {sent || target?.erxReference ? (
                  <View style={styles.result}>
                    <Text style={styles.resultLabel}>Prescription number</Text>
                    <Text style={styles.resultValue} selectable>{sent?.reference ?? target?.erxReference}</Text>
                    {sent?.accessCode ? <Text style={styles.hint} selectable>Access code: {sent.accessCode}</Text> : null}
                    {sent?.patientCode ? <Text style={styles.hint} selectable>Patient code: {sent.patientCode}</Text> : null}
                    {sent?.optionCode ? <Text style={styles.hint} selectable>Option code: {sent.optionCode}</Text> : null}
                  </View>
                ) : (
                  <>
                    {prompt ? (
                      <View style={styles.prompt}>
                        <Text style={styles.promptText}>{prompt.message}</Text>
                        <Field
                          label={prompt.label}
                          value={answers[prompt.field] ?? ''}
                          onChangeText={(v) => setAnswers((cur) => ({ ...cur, [prompt.field]: v }))}
                          placeholder={prompt.example ?? ''}
                          autoCapitalize="characters"
                          autoCorrect={false}
                          autoFocus
                        />
                      </View>
                    ) : null}
                    <PrimaryButton
                      label={prompt ? 'Send' : `Send to ${erx?.network ?? 'pharmacy'}`}
                      onPress={() => void send()}
                      busy={sending}
                      disabled={sending || (prompt ? !(answers[prompt.field] ?? '').trim() : false)}
                    />
                  </>
                )}
              </Card>
            ) : null}

            {error ? <ErrorNote message={error} /> : null}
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
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  rowTitle: { ...type.md, color: c.text, fontWeight: '600' },
  hint: { ...type.xs, color: c.textMuted, marginTop: 2 },
  prompt: { gap: space.sm, marginVertical: space.sm },
  promptText: { ...type.sm, color: c.text },
  result: { marginTop: space.md, gap: 2 },
  resultLabel: { ...type.xs, color: c.textMuted, fontWeight: '700', letterSpacing: 0.5 },
  resultValue: { ...type.lg, color: c.text, fontWeight: '700' },
}));
