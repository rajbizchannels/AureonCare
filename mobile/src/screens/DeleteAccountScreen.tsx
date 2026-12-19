import React, { useCallback, useMemo, useState } from 'react';
import { Alert, Linking, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { CircleAlert, CircleCheck, CircleMinus, Mail, TriangleAlert } from 'lucide-react-native';
import { useSession } from '@/context/SessionContext';
import { Card, ErrorNote, Field, Loading, PrimaryButton, SectionLabel } from '@/components/ui';
import { useResource } from '@/lib/useResource';
import { useLayout } from '@/lib/device';
import { accountDeletionMailto } from '@/lib/legal';
import {
  blockerText, deletionBody, deletionProblem, normaliseSummary, providerDeletionBody, type DeletionSummary,
} from '@/lib/accountDeletion';
import { SocialSignInButton } from '@/components/SocialSignInButton';
import { PROVIDER_LABEL, type Provider } from '@/lib/socialSignIn';
import { radius, space, type } from '@/theme/tokens';
import { makeStyles, useTheme } from '@/theme';

/**
 * Self-service account deletion, for patients and staff alike. Shows what the
 * server will delete and keep (its own lists), any blocker (the last admin of
 * a practice, the owner of a paid subscription), then asks for the phrase and
 * the password. Every refusal is the server's sentence, shown as-is. On
 * success the session ends and sign-in says the account was deleted.
 *
 * An account that signs in with Google or Microsoft confirms by signing in
 * with it again: the app runs the server-brokered sign-in and sends the
 * one-time code and its PKCE verifier (never a provider token); the server
 * checks the provider account is this person's. The email request stays for
 * anyone who would rather ask a person.
 */
export const DeleteAccountScreen: React.FC = () => {
  const { colors } = useTheme();
  const styles = useStyles();
  const { api, account, accountDeleted, confirmWithProvider } = useSession();
  const { gutter, maxContentWidth } = useLayout();
  const [phrase, setPhrase] = useState('');
  const [password, setPassword] = useState('');
  const [problem, setProblem] = useState<{ field: string | null; message: string } | null>(null);
  const [busy, setBusy] = useState<false | 'password' | Provider>(false);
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

  const run = useCallback(async (provider?: Provider) => {
    setBusy(provider ?? 'password');
    try {
      if (provider) {
        // A fresh sign-in with the provider, then the deletion in the same breath (the code lives two minutes).
        const proof = await confirmWithProvider(provider);
        if (!proof) return;
        await api.deleteOwnAccount(providerDeletionBody(proof, summary));
      } else {
        await api.deleteOwnAccount(deletionBody({ password }, summary));
      }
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
  }, [api, password, summary, accountDeleted, confirmWithProvider]);

  const submit = useCallback((provider?: Provider) => {
    const p = deletionProblem({ phrase, password }, summary, { viaProvider: Boolean(provider) });
    if (p) {
      setProblem(p);
      return;
    }
    setProblem(null);
    Alert.alert(
      'Delete your account now?',
      provider
        ? `${PROVIDER_LABEL[provider]} will open so you can confirm it is you. You will then be signed out on every device. This cannot be undone.`
        : 'You will be signed out on every device and cannot sign in again with this account. This cannot be undone.',
      [
        { text: 'Keep my account', style: 'cancel' },
        { text: provider ? `Continue with ${PROVIDER_LABEL[provider]}` : 'Delete', style: 'destructive', onPress: () => void run(provider) },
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
          Deleting your account is permanent and cannot be undone. You do not need to give a reason.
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
            onPress={() => submit()}
            busy={busy === 'password'}
            disabled={!summary.canDelete || Boolean(busy)}
            style={styles.danger}
          />
          <Text style={styles.or}>Signed up with Google or Microsoft? Type the phrase above, then confirm with it instead of a password:</Text>
          {(['google', 'microsoft'] as const).map((p) => (
            <SocialSignInButton
              key={p}
              provider={p}
              label={`Confirm with ${PROVIDER_LABEL[p]}`}
              onPress={() => submit(p)}
              busy={busy === p}
              disabled={!summary.canDelete || Boolean(busy)}
            />
          ))}
        </Card>
      ) : null}

      <Text style={styles.fine}>
        Only need to leave one practice? Its administrator can remove you instead, and you keep
        your account for the others. Questions: privacy@aureoncare.tech.
      </Text>

      <Pressable
        onPress={emailInstead}
        accessibilityRole="link"
        accessibilityHint="Opens an email to the privacy office"
        style={({ pressed }) => [styles.emailRow, pressed && { opacity: 0.6 }]}
      >
        <Mail size={16} color={colors.accent} />
        <Text style={styles.emailText}>
          Prefer to ask a person? Email the privacy office instead.
        </Text>
      </Pressable>
    </ScrollView>
  );
};

const useStyles = makeStyles((c, t) => StyleSheet.create({
  fine: { ...type.sm, color: c.textMuted },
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
  or: { ...type.sm, color: c.textSecondary, marginTop: space.sm },
  emailRow: { flexDirection: 'row', gap: space.sm, alignItems: 'flex-start', paddingVertical: space.md },
  emailText: { ...type.sm, color: c.accent, flex: 1, fontWeight: '600' },
}));
