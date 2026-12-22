import React, { useCallback, useEffect, useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { useSession } from '@/context/SessionContext';
import { Card, ErrorNote, Field, Loading, PrimaryButton, SectionLabel } from '@/components/ui';
import { formatDate, fullName, useResource } from '@/lib/useResource';
import { useLayout } from '@/lib/device';
import { changes, formFrom, formProblem, type PortalProfile, type ProfileForm } from '@/lib/profile';
import { space, type } from '@/theme/tokens';
import { makeStyles } from '@/theme';

/**
 * The patient's own profile. Contact details, emergency contact and the health details
 * they keep up to date are editable here; name, date of birth and email identify them to
 * the practice and to sign-in, so those are shown with a note to ask the practice.
 * Only changed fields are sent (src/lib/profile.ts).
 */
export const PatientProfileScreen: React.FC = () => {
  const styles = useStyles();
  const { api, account } = useSession();
  const { gutter, maxContentWidth } = useLayout();
  const profile = useResource<PortalProfile | null>(
    () => (account ? api.getPortalProfile(account.id) : Promise.resolve(null)),
    [api, account?.id]
  );
  const [form, setForm] = useState<ProfileForm | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => { if (profile.data) setForm(formFrom(profile.data)); }, [profile.data]);

  const set = (patch: Partial<ProfileForm>) => { setSaved(false); setError(null); setForm((f) => (f ? { ...f, ...patch } : f)); };
  const setEmergency = (patch: Partial<ProfileForm['emergency']>) =>
    set({ emergency: { ...(form as ProfileForm).emergency, ...patch } });

  const save = useCallback(async () => {
    if (!form || !profile.data || !account || saving) return;
    const problem = formProblem(form);
    if (problem) { setError(problem); return; }
    const patch = changes(profile.data, form);
    if (!patch) { setSaved(true); return; }
    setSaving(true);
    try {
      const next = await api.updatePortalProfile(account.id, patch);
      profile.set({ ...profile.data, ...next });
      setSaved(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save your profile.');
    } finally {
      setSaving(false);
    }
  }, [api, account, form, profile, saving]);

  if (profile.loading || (!form && !profile.error)) return <Loading />;
  if (!profile.data || !form) return <View style={{ padding: gutter }}><ErrorNote message={profile.error ?? 'Could not load your profile.'} /></View>;
  const p = profile.data;

  return (
    <KeyboardAvoidingView style={styles.fill} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView contentContainerStyle={[styles.content, { paddingHorizontal: gutter, maxWidth: maxContentWidth }]} keyboardShouldPersistTaps="handled">
        <SectionLabel>About you</SectionLabel>
        <Card style={styles.card}>
          <Row label="Name" value={fullName(p.first_name ?? undefined, p.last_name ?? undefined)} />
          <Row label="Date of birth" value={formatDate(p.date_of_birth ?? undefined) || '—'} />
          <Row label="Email" value={p.email ?? '—'} />
          {p.mrn ? <Row label="Patient number" value={String(p.mrn)} /> : null}
          <Text style={styles.note}>To change these, contact your practice — they are how your practice and sign-in recognise you.</Text>
        </Card>

        <SectionLabel>Contact</SectionLabel>
        <Field label="Phone" value={form.phone} onChangeText={(v) => set({ phone: v })} keyboardType="phone-pad" autoComplete="tel" textContentType="telephoneNumber" />
        <Field label="Address" value={form.address} onChangeText={(v) => set({ address: v })} multiline autoComplete="street-address" />

        <SectionLabel>Reminders</SectionLabel>
        {account ? <SmsReminderSwitch patientId={account.id} phone={form.phone} /> : null}

        <SectionLabel>Emergency contact</SectionLabel>
        <Field label="Name" value={form.emergency.name} onChangeText={(v) => setEmergency({ name: v })} />
        <Field label="Phone" value={form.emergency.phone} onChangeText={(v) => setEmergency({ phone: v })} keyboardType="phone-pad" />
        <Field label="Relationship" value={form.emergency.relationship} onChangeText={(v) => setEmergency({ relationship: v })} />

        <SectionLabel>Health details</SectionLabel>
        <Field label="Allergies" value={form.allergies} onChangeText={(v) => set({ allergies: v })} multiline hint="Your care team reviews what you add here." />
        <Field label="Medicines you take" value={form.currentMedications} onChangeText={(v) => set({ currentMedications: v })} multiline />

        {error ? <ErrorNote message={error} /> : null}
        {saved && !error ? <Text style={styles.saved} accessibilityLiveRegion="polite">Saved.</Text> : null}
        <PrimaryButton label="Save changes" onPress={() => void save()} busy={saving} />
      </ScrollView>
    </KeyboardAvoidingView>
  );
};

/**
 * Text-message reminders are opt-in: off until the patient switches them on here (or in the
 * web portal). Texts go to the phone above and say only who and when; replying STOP ends them.
 */
const SmsReminderSwitch: React.FC<{ patientId: string; phone: string }> = ({ patientId, phone }) => {
  const styles = useStyles();
  const { api } = useSession();
  const [on, setOn] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    api.getMyNotificationPrefs(patientId)
      .then((rows) => { if (live) setOn(!!rows.find((r) => r.channel_type === 'sms' && r.is_enabled)); })
      .catch(() => { if (live) setOn(false); });
    return () => { live = false; };
  }, [api, patientId]);
  const change = async (next: boolean) => {
    if (next && !phone.trim()) { setError('Add your mobile number above first.'); return; }
    setBusy(true); setError(null); setOn(next);
    try { await api.setMyNotificationPref(patientId, { channel_type: 'sms', is_enabled: next }); }
    catch (e) { setOn(!next); setError(e instanceof Error ? e.message : 'Could not save.'); }
    finally { setBusy(false); }
  };
  return (
    <Card style={styles.card}>
      <View style={styles.row}>
        <Text style={[styles.rowValue, styles.switchLabel]}>Text me before appointments</Text>
        <Switch value={!!on} disabled={on === null || busy} onValueChange={(v) => void change(v)} accessibilityLabel="Text message reminders" />
      </View>
      <Text style={styles.note}>Sent to your phone number above, if your practice sends texts. Texts say who and when, nothing about why. Reply STOP to end them.</Text>
      {error ? <ErrorNote message={error} /> : null}
    </Card>
  );
};

const Row: React.FC<{ label: string; value: string }> = ({ label, value }) => {
  const styles = useStyles();
  return (
    <View style={styles.row}>
      <Text style={styles.rowLabel}>{label}</Text>
      <Text style={styles.rowValue}>{value}</Text>
    </View>
  );
};

const useStyles = makeStyles((c) => StyleSheet.create({
  fill: { flex: 1, backgroundColor: c.bg },
  content: { paddingVertical: space.lg, gap: space.md, width: '100%', alignSelf: 'center', paddingBottom: space.xl * 2 },
  card: { gap: space.sm },
  row: { flexDirection: 'row', justifyContent: 'space-between', gap: space.md },
  rowLabel: { ...type.sm, color: c.textSecondary },
  rowValue: { ...type.sm, color: c.text, flexShrink: 1, textAlign: 'right' },
  note: { ...type.xs, color: c.textMuted },
  switchLabel: { textAlign: 'left', flex: 1 },
  saved: { ...type.sm, color: c.successText },
}));
