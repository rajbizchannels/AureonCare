import React, { useCallback, useState } from 'react';
import {
  Alert, KeyboardAvoidingView, Platform, Pressable, RefreshControl, ScrollView, StyleSheet, Switch, Text, View,
} from 'react-native';
import { ShieldCheck, Ban } from 'lucide-react-native';
import { useSession } from '@/context/SessionContext';
import { Card, Chip, ErrorNote, Field, Loading, PrimaryButton, SectionLabel, Segmented } from '@/components/ui';
import { useResource } from '@/lib/useResource';
import { useLayout } from '@/lib/device';
import {
  basisText, blankConsent, consentMeta, consentProblem, consentStatus, consentTitle,
  type Part2ConsentDraft, type Part2ConsentType, type Part2Overview,
} from '@/lib/part2';
import { space, type } from '@/theme/tokens';
import { makeStyles, useTheme } from '@/theme';

/**
 * Privacy: the patient's 42 CFR Part 2 consents and every time their substance use disorder
 * records were shared (42 CFR 2.24). The patient signs a consent here (the 2.31 elements, an
 * agreement and their typed name) or revokes one. Shown only when the practice has Part 2 records
 * for them (portal features → part2).
 */
export const PatientPrivacyScreen: React.FC = () => {
  const { colors } = useTheme();
  const styles = useStyles();
  const { api, account } = useSession();
  const { gutter, maxContentWidth } = useLayout();
  const [draft, setDraft] = useState<Part2ConsentDraft | null>(null);
  const [agree, setAgree] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  const data = useResource<Part2Overview>(async () => {
    if (!account) return { protected: false, consents: [], disclosures: [] };
    return api.getMyPart2(account.id);
  }, [api, account?.id]);

  const fullName = `${account?.firstName ?? ''} ${account?.lastName ?? ''}`.trim();

  const sign = useCallback(async () => {
    if (!account || !draft || busy) return;
    const problem = consentProblem(draft, agree, fullName);
    if (problem) { setError(problem); return; }
    setBusy('sign'); setError(null);
    try {
      await api.signPart2Consent(account.id, { ...draft, agree: true });
      setDraft(null); setAgree(false);
      setInfo('Consent signed.');
      await data.reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save the consent.');
    } finally { setBusy(null); }
  }, [api, account, draft, agree, busy, fullName, data]);

  const revoke = useCallback((id: string) => {
    if (!account) return;
    Alert.alert('Revoke this consent?', 'Your practice will no longer share your records on the strength of it. Anything already shared is not recalled.', [
      { text: 'Keep it', style: 'cancel' },
      {
        text: 'Revoke', style: 'destructive', onPress: async () => {
          setBusy(id); setError(null);
          try { await api.revokePart2Consent(account.id, id); setInfo('Consent revoked.'); await data.reload(); }
          catch (e) { setError(e instanceof Error ? e.message : 'Could not revoke the consent.'); }
          finally { setBusy(null); }
        },
      },
    ]);
  }, [api, account, data]);

  if (data.loading) return <Loading />;
  const d = data.data ?? { protected: false, consents: [], disclosures: [] };
  const set = (patch: Partial<Part2ConsentDraft>) => { setError(null); setDraft((x) => (x ? { ...x, ...patch } : x)); };

  return (
    <KeyboardAvoidingView style={styles.fill} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView
        contentContainerStyle={[styles.content, { paddingHorizontal: gutter, maxWidth: maxContentWidth }]}
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={data.refreshing} onRefresh={data.refresh} tintColor={colors.accent} />}
      >
        {data.error ? <ErrorNote message={data.error} onRetry={data.reload} /> : null}
        <Text style={styles.intro}>
          Some of your records are protected by a federal law, 42 CFR Part 2. Your practice shares them outside the practice only
          with your written consent, or with medical staff in an emergency.
        </Text>
        {error ? <ErrorNote message={error} /> : null}
        {info && !error ? <Text style={styles.info} accessibilityLiveRegion="polite">{info}</Text> : null}

        <SectionLabel>Your consents</SectionLabel>
        {d.consents.length === 0 ? <Text style={styles.meta}>You have not given a consent.</Text> : null}
        {d.consents.map((c) => {
          const status = consentStatus(c);
          return (
            <Card key={c.id} style={styles.card}>
              <View style={styles.headRow}>
                <Text style={styles.title}>{consentTitle(c)}</Text>
                <Chip label={status === 'active' ? 'Active' : status === 'revoked' ? 'Revoked' : 'Expired'} tone={status === 'active' ? 'success' : 'neutral'} />
              </View>
              <Text style={styles.meta}>{consentMeta(c)}</Text>
              {status === 'active' ? (
                <Pressable onPress={() => revoke(c.id)} disabled={busy === c.id} accessibilityRole="button" style={styles.action}>
                  <Ban size={16} color={colors.danger} />
                  <Text style={styles.revoke}>{busy === c.id ? 'Revoking…' : 'Revoke'}</Text>
                </Pressable>
              ) : null}
            </Card>
          );
        })}

        {!draft ? (
          <PrimaryButton label="Give a consent" icon={<ShieldCheck size={16} color={colors.onAccent} />}
            onPress={() => { setInfo(null); setError(null); setAgree(false); setDraft(blankConsent()); }} />
        ) : (
          <Card style={styles.form}>
            <SectionLabel>Give a consent</SectionLabel>
            <Text style={styles.label}>Who may receive my records</Text>
            <Segmented<Part2ConsentType>
              value={draft.consent_type}
              onChange={(v) => set({ consent_type: v })}
              options={[{ value: 'tpo', label: 'My care and insurance' }, { value: 'specific', label: 'Someone I name' }]}
            />
            <Text style={styles.hint}>
              {draft.consent_type === 'tpo'
                ? 'My treating providers and health plans, for treatment, payment and health care operations.'
                : 'One person or organisation, for one purpose.'}
            </Text>
            {draft.consent_type === 'specific' ? (
              <>
                <Field label="Recipient" value={draft.recipient ?? ''} onChangeText={(v) => set({ recipient: v })} placeholder="e.g. My employer's assistance program" />
                <Field label="Purpose" value={draft.purpose ?? ''} onChangeText={(v) => set({ purpose: v })} placeholder="e.g. Return-to-work clearance" />
              </>
            ) : null}
            <Field label="What may be shared" value={draft.information_scope} onChangeText={(v) => set({ information_scope: v })}
              placeholder="e.g. My diagnoses, medications and attendance" />
            <View style={styles.row}>
              <Field style={styles.grow} label="Ends on" value={draft.expires_on ?? ''} onChangeText={(v) => set({ expires_on: v })} placeholder="YYYY-MM-DD" autoCapitalize="none" />
              <Field style={styles.grow} label="…or when" value={draft.expiry_event ?? ''} onChangeText={(v) => set({ expiry_event: v })} />
            </View>
            <Text style={styles.hint}>
              You can revoke this consent at any time, except for what was already shared on the strength of it. Your treatment,
              payment or eligibility for benefits does not depend on signing it (except where the law allows).
            </Text>
            <View style={styles.agreeRow}>
              <Switch value={agree} onValueChange={(v) => { setError(null); setAgree(v); }} accessibilityLabel="I agree to my records being shared as described" />
              <Text style={styles.agreeText}>I agree to my substance use disorder records being shared as described above.</Text>
            </View>
            <Field label="Type your full name to sign" value={draft.signed_by_name} onChangeText={(v) => set({ signed_by_name: v })}
              autoComplete="name" placeholder={fullName || undefined} />
            <PrimaryButton label="Sign consent" onPress={() => void sign()} busy={busy === 'sign'} />
            <Pressable onPress={() => setDraft(null)} accessibilityRole="button" style={styles.cancelRow}><Text style={styles.cancelText}>Cancel</Text></Pressable>
          </Card>
        )}

        <SectionLabel>When your records were shared</SectionLabel>
        {d.disclosures.length === 0 ? <Text style={styles.meta}>Not shared with anyone outside the practice.</Text> : null}
        {d.disclosures.map((x) => (
          <Card key={x.id} style={styles.card}>
            <Text style={styles.title}>{x.recipient}</Text>
            {x.description ? <Text style={styles.meta}>{x.description}</Text> : null}
            <Text style={styles.meta}>{new Date(x.disclosed_at).toLocaleString()} · {basisText(x.basis)}</Text>
          </Card>
        ))}
      </ScrollView>
    </KeyboardAvoidingView>
  );
};

const useStyles = makeStyles((c) => StyleSheet.create({
  fill: { flex: 1, backgroundColor: c.bg },
  content: { paddingVertical: space.lg, gap: space.md, width: '100%', alignSelf: 'center', paddingBottom: space.xl * 2 },
  intro: { ...type.sm, color: c.textSecondary },
  info: { ...type.sm, color: c.successText },
  card: { gap: space.xs },
  form: { gap: space.sm },
  headRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm, justifyContent: 'space-between' },
  title: { ...type.md, color: c.text, fontWeight: '600', flex: 1 },
  meta: { ...type.sm, color: c.textSecondary },
  label: { ...type.sm, color: c.textStrong },
  hint: { ...type.xs, color: c.textMuted },
  row: { flexDirection: 'row', gap: space.sm },
  grow: { flex: 1 },
  agreeRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  agreeText: { ...type.sm, color: c.text, flex: 1 },
  action: { flexDirection: 'row', alignItems: 'center', gap: space.xs, minHeight: 40, marginTop: space.xs },
  revoke: { ...type.sm, color: c.danger, fontWeight: '600' },
  cancelRow: { minHeight: 40, alignItems: 'center', justifyContent: 'center' },
  cancelText: { ...type.sm, color: c.textSecondary },
}));
