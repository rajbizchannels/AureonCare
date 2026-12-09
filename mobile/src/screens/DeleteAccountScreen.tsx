import React, { useCallback, useMemo, useState } from 'react';
import { Alert, Linking, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { CircleAlert, CircleCheck, CircleMinus, Mail, TriangleAlert } from 'lucide-react-native';
import { useSession } from '@/context/SessionContext';
import { Card, ErrorNote, Field, Loading, PrimaryButton, SectionLabel } from '@/components/ui';
import { useResource } from '@/lib/useResource';
import { useLayout } from '@/lib/device';
import { accountDeletionMailto } from '@/lib/legal';
import {
  blockerText, deletionBody, deletionProblem, normaliseSummary, type DeletionSummary,
} from '@/lib/accountDeletion';
import { radius, space, type } from '@/theme/tokens';
import { makeStyles, useTheme } from '@/theme';

/**
 * Self-service account deletion, for patients and staff alike. Shows what the
 * server will delete and keep (its own lists), any blocker (the last admin of
 * a practice, the owner of a paid subscription), then asks for the phrase and
 * the password. Every refusal is the server's sentence, shown as-is. On
 * success the session ends and sign-in says the account was deleted.
 *
 * An account that signs in only with Google or Microsoft has no password to
 * give here: the server would take a fresh provider token, which the app's
 * server-brokered sign-in does not hand to the phone. The email request stays
 * for that case, and for anyone who would rather ask a person.
 */
export const DeleteAccountScreen: React.FC = () => {
  const { colors } = useTheme();
  const styles = useStyles();
  const { api, account, accountDeleted } = useSession();
  const { gutter, maxContentWidth } = useLayout();
  const [phrase, setPhrase] = useState('');
  const [password, setPassword] = useState('');
  const [problem, setProblem] = useState<{ field: string | null; message: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [blockers, setBlockers] = useState<DeletionSummary['blockers'] | null>(null);

  const raw = useResource(() => api.getDeletionSummary(), [api]);
  const summary = useMemo(() => {
    const s = normaliseSummary(raw.data);
    // A 409 at delete time can report blockers that appeared since the screen loaded.
    return blockers ? { ...s, blockers, canDelete: false } : s;
  }, [raw.data, blockers]);

  const emailInstead = useCallback(() => {
    void Linking.openURL(accountDeletionMailto(account?.email)).catch(() =>
      Alert.alert('No email app', 'Email privacy@aureoncare.tech to ask for your account to be deleted.')
    );
  }, [account?.email]);

  const run = useCallback(async () => {
    setBusy(true);
    try {
      await api.deleteOwnAccount(deletionBody({ password }, summary));
      setPassword('');
      await accountDeleted();
    } catch (e) {
      const body = (e as { body?: { field?: string; blockers?: DeletionSummary['blockers'] } }).body;
      if (Array.isArray(body?.blockers) && body!.blockers.length) setBlockers(body!.blockers);
      setProblem({
        field: body?.field ?? null,
        message: e instanceof Error ? e.message : 'Could not delete the account. Try again.',
      });
    } finally {
      setBusy(false);
    }
  }, [api, password, summary, accountDeleted]);

  const submit = useCallback(() => {
    const p = deletionProblem({ phrase, password }, summary);
    if (p) {
      setProblem(p);
      return;
    }
    setProblem(null);
    Alert.alert(
      'Delete your account now?',
      'You will be signed out on every device and cannot sign in again with this account. This cannot be undone.',
      [
        { text: 'Keep my account', style: 'cancel' },
        { text: 'Delete', style: 'destructive', onPress: () => void run() },
      ]
    );
  }, [phrase, password, summary, run]);

  if (raw.loading) return <Loading />;

  return (
    <ScrollView
      contentContainerStyle={[styles.content, { paddingHorizontal: gutter, maxWidth: maxContentWidth }]}
      keyboardShouldPersistTaps="handled"
    >
      <View style={styles.warning} accessibilityRole="alert">
        <TriangleAlert size={20} color={colors.danger} />
        <Text style={styles.warningText}>
          Deleting your account is permanent. Your practice keeps the records it must keep by law;
          your sign-in and access go.
        </Text>
      </View>

      {raw.error ? <ErrorNote message={raw.error} onRetry={() => void raw.retry()} /> : null}

      {summary.deletes.length ? (
        <>
          <SectionLabel>Deleted</SectionLabel>
          <Card style={styles.list}>
            {summary.deletes.map((line) => (
              <View key={line} style={styles.item}>
                <CircleMinus size={16} color={colors.danger} />
                <Text style={styles.itemText}>{line}</Text>
              </View>
            ))}
          </Card>
        </>
      ) : null}

      {summary.keeps.length ? (
        <>
          <SectionLabel>Kept</SectionLabel>
          <Card style={styles.list}>
            {summary.keeps.map((line) => (
              <View key={line} style={styles.item}>
                <CircleCheck size={16} color={colors.textMuted} />
                <Text style={styles.itemText}>{line}</Text>
              </View>
            ))}
          </Card>
        </>
      ) : null}

      {summary.blockers.length ? (
        <>
          <SectionLabel>Before you can delete</SectionLabel>
          {summary.blockers.map((b, i) => (
            <View key={`${b.code}-${b.practiceId ?? i}`} style={styles.blocker}>
              <CircleAlert size={18} color={colors.warning} />
              <Text style={styles.blockerText}>{blockerText(b)}</Text>
            </View>
          ))}
        </>
      ) : null}

      {!raw.error ? (
        <Card style={styles.form}>
          <Field
            label={`Type ${summary.confirmPhrase}`}
            value={phrase}
            onChangeText={setPhrase}
            autoCapitalize="characters"
            autoCorrect={false}
            editable={summary.canDelete}
            hint={problem?.field === 'confirm' ? problem.message : undefined}
          />
          <Field
            label="Your password"
            value={password}
            onChangeText={setPassword}
            secureTextEntry
            autoComplete="current-password"
            textContentType="password"
            editable={summary.canDelete}
            hint={problem?.field === 'password' ? problem.message : undefined}
          />
          {problem && problem.field !== 'confirm' && problem.field !== 'password' ? (
            <ErrorNote message={problem.message} />
          ) : null}
          <PrimaryButton
            label="Delete my account"
            onPress={submit}
            busy={busy}
            disabled={!summary.canDelete || busy}
            style={styles.danger}
          />
        </Card>
      ) : null}

      <Pressable
        onPress={emailInstead}
        accessibilityRole="link"
        accessibilityHint="Opens an email to the privacy office"
        style={({ pressed }) => [styles.emailRow, pressed && { opacity: 0.6 }]}
      >
        <Mail size={16} color={colors.accent} />
        <Text style={styles.emailText}>
          Sign in with Google or Microsoft only, or prefer to ask a person? Email the privacy office instead.
        </Text>
      </Pressable>
    </ScrollView>
  );
};

const useStyles = makeStyles((c, t) => StyleSheet.create({
  content: { paddingVertical: space.lg, gap: space.sm, paddingBottom: space.xl * 3, alignSelf: 'center', width: '100%' },
  warning: {
    flexDirection: 'row',
    gap: space.md,
    alignItems: 'flex-start',
    padding: space.md,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: c.danger,
    backgroundColor: t.dangerSoft,
  },
  warningText: { ...type.sm, color: c.text, flex: 1, fontWeight: '600' },
  list: { gap: space.sm },
  item: { flexDirection: 'row', gap: space.sm, alignItems: 'flex-start' },
  itemText: { ...type.sm, color: c.textSecondary, flex: 1 },
  blocker: {
    flexDirection: 'row',
    gap: space.sm,
    alignItems: 'flex-start',
    padding: space.md,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: c.warning,
    backgroundColor: t.warningSoft,
  },
  blockerText: { ...type.sm, color: c.text, flex: 1 },
  form: { gap: space.sm, marginTop: space.sm },
  // dangerFill is the red that white text reads on, in both schemes (danger is a text colour).
  danger: { backgroundColor: c.dangerFill },
  emailRow: { flexDirection: 'row', gap: space.sm, alignItems: 'flex-start', paddingVertical: space.md },
  emailText: { ...type.sm, color: c.accent, flex: 1, fontWeight: '600' },
}));
