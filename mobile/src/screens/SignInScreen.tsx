import React, { useCallback, useEffect, useState } from 'react';
import {
  Image, KeyboardAvoidingView, Linking, Platform, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View,
} from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { ArrowLeft, Server, ShieldCheck } from 'lucide-react-native';
import { useSession } from '@/context/SessionContext';
import { ErrorNote, PrimaryButton, Screen } from '@/components/ui';
import { SocialSignInButton } from '@/components/SocialSignInButton';
import { PROVIDER_LABEL, type Provider } from '@/lib/socialSignIn';
import { radius, space, type } from '@/theme/tokens';
import { makeStyles, useTheme } from '@/theme';

/**
 * One email box for both audiences, and a second step when the practice asks
 * for one.
 *
 * The person signing in should not have to know whether they are a "staff
 * account" or a "portal account" — the session layer tries both and the
 * account's role decides which shell opens. Nothing here picks a role.
 */

type Step =
  | { name: 'credentials' }
  | { name: 'second-factor'; prompt: string; ticket?: string }
  | { name: 'enrol-elsewhere'; prompt: string }
  // The practice requires 2FA and this account has none: set it up here, then sign in.
  | { name: 'enrol'; ticket: string; setup: { base32: string; otpauthUrl: string; qrDataUrl: string | null } | null }
  | { name: 'recovery-codes'; codes: string[]; enter: () => Promise<void> };

export const SignInScreen: React.FC<{ onOpenServer: () => void; onOpenFindPractice?: () => void }> = ({ onOpenServer, onOpenFindPractice }) => {
  const { colors } = useTheme();
  const styles = useStyles();
  const { signInWithPassword, signInWithProvider, startMfaSetup, finishMfaSetup, finishMfaCode, serverUrl, endedReason } = useSession();
  const [savedCodes, setSavedCodes] = useState(false);
  const [providerBusy, setProviderBusy] = useState<Provider | null>(null);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [step, setStep] = useState<Step>({ name: 'credentials' });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // A failed attempt should not keep shouting while the person fixes it.
  useEffect(() => setError(null), [email, password, code]);

  const attempt = useCallback(
    async (mfaCode?: string) => {
      setBusy(true);
      try {
        const outcome = await signInWithPassword(email.trim(), password, mfaCode);
        if (outcome.kind === 'mfa-required') {
          setStep({ name: 'second-factor', prompt: outcome.message });
          setCode('');
        } else if (outcome.kind === 'mfa-enrolment-required') {
          if (outcome.enrolmentToken) {
            const ticket = outcome.enrolmentToken;
            setStep({ name: 'enrol', ticket, setup: null });
            setCode('');
            const setup = await startMfaSetup(ticket);
            setStep({ name: 'enrol', ticket, setup });
          } else {
            setStep({ name: 'enrol-elsewhere', prompt: outcome.message });
          }
        }
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Could not sign in.');
      } finally {
        setBusy(false);
      }
    },
    [email, password, signInWithPassword, startMfaSetup]
  );

  const finishEnrol = useCallback(async () => {
    if (step.name !== 'enrol') return;
    const trimmed = code.trim();
    if (trimmed.length < 6) {
      setError('Enter the 6-digit code from your authenticator app.');
      return;
    }
    setBusy(true);
    try {
      const { backupCodes, enter } = await finishMfaSetup(step.ticket, trimmed);
      setSavedCodes(false);
      setStep({ name: 'recovery-codes', codes: backupCodes, enter });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'That code is not valid.');
    } finally {
      setBusy(false);
    }
  }, [step, code, finishMfaSetup]);

  // Google / Microsoft open the system browser; the server does the provider sign-in and
  // the answer opens the same shell a password would (staff, or the patient's portal).
  const withProvider = useCallback(
    async (provider: Provider) => {
      if (busy || providerBusy) return;
      setError(null);
      setProviderBusy(provider);
      try {
        const out = await signInWithProvider(provider);   // 'cancelled' simply leaves the screen as it was
        if (typeof out === 'object' && out.kind === 'mfa-code') {
          setCode('');
          setStep({ name: 'second-factor', prompt: `Signed in with ${PROVIDER_LABEL[provider]}. ${out.message}`, ticket: out.ticket });
        } else if (typeof out === 'object' && out.kind === 'mfa-enrolment-required') {
          setCode('');
          setStep({ name: 'enrol', ticket: out.enrolmentToken, setup: null });
          const setup = await startMfaSetup(out.enrolmentToken);
          setStep({ name: 'enrol', ticket: out.enrolmentToken, setup });
        }
      } catch (e) {
        setError(e instanceof Error ? e.message : `Could not sign in with ${PROVIDER_LABEL[provider]}.`);
      } finally {
        setProviderBusy(null);
      }
    },
    [busy, providerBusy, signInWithProvider, startMfaSetup]
  );

  const submitCredentials = useCallback(() => {
    if (!email.trim() || !password) {
      setError('Enter your email and password.');
      return;
    }
    void attempt();
  }, [email, password, attempt]);

  const submitCode = useCallback(() => {
    const trimmed = code.trim();
    if (!trimmed) {
      setError('Enter the code from your authenticator app.');
      return;
    }
    // After Google/Microsoft the code goes with the ticket; after a password, with the password.
    if (step.name === 'second-factor' && step.ticket) {
      const ticket = step.ticket;
      setBusy(true);
      finishMfaCode(ticket, trimmed)
        .catch((e) => setError(e instanceof Error ? e.message : 'That code is not valid.'))
        .finally(() => setBusy(false));
      return;
    }
    void attempt(trimmed);
  }, [code, attempt, step, finishMfaCode]);

  const restart = useCallback(() => {
    setStep({ name: 'credentials' });
    setCode('');
    setError(null);
  }, []);

  const host = serverUrl.replace(/^https?:\/\//, '');

  return (
    <Screen edges={['top', 'bottom']}>
      <KeyboardAvoidingView
        style={styles.fill}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <View style={styles.body}>
          <Text style={styles.wordmark}>AureonCare</Text>

          {step.name === 'credentials' ? (
            <>
              <Text style={styles.title}>Sign in</Text>
              <Text style={styles.subtitle}>Practice account or patient portal</Text>

              {/* An idle sign-out looks exactly like being thrown out for no
                  reason unless it is named. */}
              {endedReason === 'timed-out' ? (
                <View style={styles.notice}>
                  <Text style={styles.noticeText}>
                    You were signed out after a period of inactivity. Sign in to carry on.
                  </Text>
                </View>
              ) : endedReason === 'deleted' ? (
                <View style={styles.notice} accessibilityLiveRegion="polite">
                  <Text style={styles.noticeText}>
                    Your account was deleted and you have been signed out everywhere. A confirmation
                    email is on its way.
                  </Text>
                </View>
              ) : null}

              <View style={styles.field}>
                <Text style={styles.label}>Email</Text>
                <TextInput
                  value={email}
                  onChangeText={setEmail}
                  autoCapitalize="none"
                  autoComplete="email"
                  keyboardType="email-address"
                  textContentType="username"
                  placeholder="you@example.com"
                  placeholderTextColor={colors.textMuted}
                  style={[styles.input, error ? styles.inputError : null]}
                />
              </View>

              <View style={styles.field}>
                <Text style={styles.label}>Password</Text>
                <TextInput
                  value={password}
                  onChangeText={setPassword}
                  secureTextEntry
                  autoComplete="current-password"
                  textContentType="password"
                  onSubmitEditing={submitCredentials}
                  returnKeyType="go"
                  style={styles.input}
                />
              </View>

              {error ? <ErrorNote message={error} /> : null}

              <PrimaryButton
                label="Sign in"
                onPress={submitCredentials}
                busy={busy}
                style={styles.submit}
              />

              <View style={styles.orRow} accessibilityElementsHidden importantForAccessibility="no">
                <View style={styles.orLine} />
                <Text style={styles.orText}>or</Text>
                <View style={styles.orLine} />
              </View>
              {/* Each provider's own button style (src/components/SocialSignInButton.tsx). */}
              {(['google', 'microsoft'] as const).map((provider) => (
                <SocialSignInButton
                  key={provider}
                  provider={provider}
                  busy={providerBusy === provider}
                  disabled={busy || (providerBusy !== null && providerBusy !== provider)}
                  onPress={() => void withProvider(provider)}
                />
              ))}
            </>
          ) : step.name === 'second-factor' ? (
            <>
              <View style={styles.badge}>
                <ShieldCheck size={18} color={colors.accent} />
              </View>
              <Text style={styles.title}>Two-factor</Text>
              <Text style={styles.subtitle}>{step.prompt}</Text>

              <View style={styles.field}>
                <Text style={styles.label}>Six-digit code</Text>
                <TextInput
                  value={code}
                  onChangeText={setCode}
                  autoFocus
                  keyboardType="number-pad"
                  // iOS fills this straight from the SMS/authenticator banner.
                  textContentType="oneTimeCode"
                  autoComplete="one-time-code"
                  maxLength={10}
                  onSubmitEditing={submitCode}
                  returnKeyType="go"
                  style={[styles.input, styles.codeInput, error ? styles.inputError : null]}
                />
                <Text style={styles.hint}>
                  A recovery code works here too, if you cannot reach your authenticator.
                </Text>
              </View>

              {error ? <ErrorNote message={error} /> : null}

              <PrimaryButton label="Verify" onPress={submitCode} busy={busy} style={styles.submit} />

              <Pressable onPress={restart} accessibilityRole="button" style={styles.backRow}>
                <ArrowLeft size={14} color={colors.textSecondary} />
                <Text style={styles.backLabel}>Use a different account</Text>
              </Pressable>
            </>
          ) : step.name === 'enrol' ? (
            <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingBottom: space.lg }}>
              <View style={styles.badge}>
                <ShieldCheck size={18} color={colors.accent} />
              </View>
              <Text style={styles.title}>Set up two-factor</Text>
              <Text style={styles.subtitle}>
                Your practice requires a code from an authenticator app as well as your password. Install one
                (Google or Microsoft Authenticator, 1Password, Authy or similar) if you have not already.
              </Text>
              {step.setup ? (
                <>
                  <PrimaryButton label="Add to authenticator app" style={styles.submit}
                    onPress={() => { void Linking.openURL(step.setup!.otpauthUrl).catch(() => setError('No authenticator app opened. Copy the key below into it instead.')); }} />
                  <Text style={styles.hint}>Or type this key into the app:</Text>
                  <Pressable accessibilityRole="button" accessibilityLabel="Copy key"
                    onPress={() => { void Clipboard.setStringAsync(step.setup!.base32); }}>
                    <Text selectable style={styles.keyText} testID="mfa-key">{step.setup.base32}</Text>
                  </Pressable>
                  {step.setup.qrDataUrl ? (
                    <>
                      <Text style={styles.hint}>Using another device? Scan this:</Text>
                      <Image source={{ uri: step.setup.qrDataUrl }} style={{ width: 180, height: 180, alignSelf: 'center', backgroundColor: '#fff', marginVertical: space.sm }}
                        accessibilityLabel="QR code for your authenticator app" />
                    </>
                  ) : null}
                  <View style={styles.field}>
                    <Text style={styles.label}>Six-digit code from the app</Text>
                    <TextInput value={code} onChangeText={setCode} keyboardType="number-pad" textContentType="oneTimeCode"
                      autoComplete="one-time-code" maxLength={8} onSubmitEditing={finishEnrol} returnKeyType="go"
                      accessibilityLabel="Six-digit code"
                      style={[styles.input, styles.codeInput, error ? styles.inputError : null]} />
                  </View>
                </>
              ) : <Text style={styles.hint}>Preparing set-up…</Text>}
              {error ? <ErrorNote message={error} /> : null}
              {step.setup ? <PrimaryButton label="Turn on and sign in" onPress={finishEnrol} busy={busy} style={styles.submit} /> : null}
              <Pressable onPress={restart} accessibilityRole="button" style={styles.backRow}>
                <ArrowLeft size={14} color={colors.textSecondary} />
                <Text style={styles.backLabel}>Cancel and go back</Text>
              </Pressable>
            </ScrollView>
          ) : step.name === 'recovery-codes' ? (
            <ScrollView contentContainerStyle={{ paddingBottom: space.lg }}>
              <Text style={styles.title}>Save your recovery codes</Text>
              <Text style={styles.subtitle}>
                Two-factor authentication is on. Each code signs you in once if you lose your phone. They are not shown again.
              </Text>
              <View testID="recovery-codes" style={styles.field}>
                {step.codes.map((c) => <Text key={c} selectable style={styles.codeLine}>{c}</Text>)}
              </View>
              <Pressable accessibilityRole="button" onPress={() => { void Clipboard.setStringAsync(step.codes.join('\n')); }} style={styles.backRow}>
                <Text style={styles.backLabel}>Copy all codes</Text>
              </Pressable>
              <View style={styles.switchRow}>
                <Switch value={savedCodes} onValueChange={setSavedCodes} accessibilityLabel="I have saved my recovery codes" />
                <Text style={styles.switchLabel}>I have saved my recovery codes</Text>
              </View>
              {error ? <ErrorNote message={error} /> : null}
              <PrimaryButton label="Continue" disabled={!savedCodes} busy={busy} style={styles.submit}
                onPress={async () => {
                  setBusy(true);
                  try { await step.enter(); } catch (e) { setError(e instanceof Error ? e.message : 'Could not sign in.'); } finally { setBusy(false); }
                }} />
            </ScrollView>
          ) : (
            <>
              <Text style={styles.title}>Set up two-factor</Text>
              <Text style={styles.subtitle}>{step.prompt}</Text>
              <Text style={styles.hint}>
                Enrolment needs a scannable QR code, so it is done in the web app under
                Settings → Security. Once it is on, sign in here as normal.
              </Text>
              <Pressable onPress={restart} accessibilityRole="button" style={styles.backRow}>
                <ArrowLeft size={14} color={colors.textSecondary} />
                <Text style={styles.backLabel}>Back to sign in</Text>
              </Pressable>
            </>
          )}

          <View style={styles.fill} />

          {onOpenFindPractice && step.name === 'credentials' ? (
            <Pressable onPress={onOpenFindPractice} accessibilityRole="link" style={styles.serverRow}>
              <Text style={styles.serverText}>Looking for a doctor?</Text>
              <Text style={styles.findAction}>Find a practice</Text>
            </Pressable>
          ) : null}

          <Pressable
            onPress={onOpenServer}
            accessibilityRole="button"
            accessibilityLabel={`Change server, currently ${host}`}
            style={styles.serverRow}
          >
            <Server size={14} color={colors.textMuted} />
            <Text style={styles.serverText}>{host}</Text>
            <Text style={styles.serverAction}>Change server</Text>
          </Pressable>
        </View>
      </KeyboardAvoidingView>
    </Screen>
  );
};

const useStyles = makeStyles((c, t) => StyleSheet.create({
  fill: { flex: 1 },
  body: { flex: 1, paddingHorizontal: space.xl, paddingTop: space.xl, gap: space.md },
  wordmark: {
    ...type.display,
    color: c.text,
    fontWeight: '700',
    letterSpacing: -0.4,
    textAlign: 'center',
    marginBottom: space.xl,
  },
  badge: {
    width: 40,
    height: 40,
    borderRadius: radius.lg,
    backgroundColor: t.accentSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: { ...type.display, color: c.text, fontWeight: '700' },
  subtitle: { ...type.base, color: c.textSecondary, marginBottom: space.sm },
  notice: {
    borderRadius: radius.md,
    backgroundColor: t.warningSoft,
    borderWidth: 1,
    borderColor: t.warningBorder,
    padding: space.md,
  },
  noticeText: { ...type.sm, color: c.textOnRaised },
  field: { gap: space.xs },
  label: { ...type.sm, color: c.textStrong },
  hint: { ...type.xs, color: c.textMuted },
  input: {
    minHeight: 48,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: c.borderStrong,
    backgroundColor: c.raised,
    paddingHorizontal: space.md,
    color: c.text,
    ...type.md,
  },
  codeInput: { ...type.display, letterSpacing: 6, textAlign: 'center' },
  keyText: { ...type.md, color: c.text, fontFamily: Platform.select({ ios: 'Menlo', default: 'monospace' }), padding: space.sm,
    borderRadius: radius.md, borderWidth: 1, borderColor: c.border, backgroundColor: c.raised, textAlign: 'center' },
  codeLine: { ...type.md, color: c.text, fontFamily: Platform.select({ ios: 'Menlo', default: 'monospace' }), paddingVertical: 2 },
  switchRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm, marginTop: space.sm },
  switchLabel: { ...type.md, color: c.text, flex: 1 },
  inputError: { borderColor: c.danger },
  submit: { marginTop: space.sm },
  orRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm, marginVertical: space.xs },
  orLine: { flex: 1, height: 1, backgroundColor: c.border },
  orText: { ...type.xs, color: c.textMuted },
  backRow: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.sm,
  },
  backLabel: { ...type.sm, color: c.textSecondary },
  serverRow: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.sm,
  },
  serverText: { ...type.xs, color: c.textMuted },
  serverAction: { ...type.xs, color: c.textSecondary, textDecorationLine: 'underline' },
  findAction: { ...type.sm, color: c.accent, fontWeight: '600' },
}));
