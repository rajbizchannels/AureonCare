import React, { useCallback, useEffect, useState } from 'react';
import { Alert, Linking, Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { Bell, ChevronRight, ExternalLink, Fingerprint, LogOut, Palette, Server } from 'lucide-react-native';
import { isPushEnabled, setPushEnabled } from '@/lib/pushRegistration';
import {
  authenticate, biometricsEnabled, biometricSupport, setBiometricsEnabled, type BiometricSupport,
} from '@/lib/biometrics';
import { LEGAL_LINKS } from '@/lib/legal';
import { useSession } from '@/context/SessionContext';
import { Card, Divider, SectionLabel, Segmented } from '@/components/ui';
import { fullName } from '@/lib/useResource';
import { useLayout } from '@/lib/device';
import { radius, space, type } from '@/theme/tokens';
import { makeStyles, useTheme, type ThemePreference } from '@/theme';

const APPEARANCE: { value: ThemePreference; label: string }[] = [
  { value: 'system', label: 'System' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
];

interface Row {
  label: string;
  value?: string;
  onPress?: () => void;
}

/**
 * Identity, settings and sign-out. Structurally the same for both audiences —
 * only the rows differ — so it is one screen rather than two that drift.
 */
export const MoreScreen: React.FC<{
  rows?: Row[];
  onOpenServer: () => void;
  /** Opens the deletion screen (what is deleted and kept, then confirm). */
  onDeleteAccount: () => void;
}> = ({ rows = [], onOpenServer, onDeleteAccount }) => {
  const { colors, preference, setPreference } = useTheme();
  const styles = useStyles();
  const { account, serverUrl, signOut, isPatient, api } = useSession();
  const { gutter, maxContentWidth } = useLayout();
  const [signingOut, setSigningOut] = useState(false);
  const [bio, setBio] = useState<BiometricSupport | null>(null);
  const [bioOn, setBioOn] = useState(false);
  const [pushOn, setPushOn] = useState(true);
  const [pushNote, setPushNote] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    void isPushEnabled().then((on) => { if (alive) setPushOn(on); });
    return () => { alive = false; };
  }, []);

  /** This phone only: off tells the server to stop pushing here; on asks for permission if needed. */
  const togglePush = useCallback(async (next: boolean) => {
    setPushOn(next);
    const result = await setPushEnabled(api, next);
    setPushNote(
      result === 'denied' ? 'Notifications are blocked for AureonCare in your phone\'s settings.'
        : result === 'unsupported' ? 'This device cannot receive push notifications.'
          : result === 'failed' ? 'Could not turn notifications on. Try again later.' : null,
    );
    if (next && (result === 'denied' || result === 'unsupported' || result === 'failed')) setPushOn(false);
  }, [api]);

  useEffect(() => {
    let alive = true;
    void Promise.all([biometricSupport(), biometricsEnabled()]).then(([support, on]) => {
      if (!alive) return;
      setBio(support);
      setBioOn(on && support.available);
    });
    return () => {
      alive = false;
    };
  }, []);

  /** Turning it on asks once, so nobody locks themselves out with a sensor that is not set up. */
  const toggleBiometrics = useCallback(async (next: boolean) => {
    if (next && !(await authenticate('Confirm to turn on unlock'))) return;
    await setBiometricsEnabled(next);
    setBioOn(next);
  }, []);

  const confirmSignOut = useCallback(() => {
    Alert.alert('Sign out?', 'You will need your password to sign back in.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Sign out',
        style: 'destructive',
        onPress: () => {
          setSigningOut(true);
          void signOut();
        },
      },
    ]);
  }, [signOut]);

  const name = fullName(account?.firstName, account?.lastName, account?.email ?? 'Signed in');
  const initials =
    [account?.firstName?.[0], account?.lastName?.[0]].filter(Boolean).join('').toUpperCase() || '?';

  const settingRows: Row[] = [
    ...rows,
    { label: 'Server', value: serverUrl.replace(/^https?:\/\//, ''), onPress: onOpenServer },
  ];

  return (
    <ScrollView
      contentContainerStyle={[styles.content, { paddingHorizontal: gutter, maxWidth: maxContentWidth }]}
    >
      <View style={styles.identity}>
        <View style={styles.avatar}>
          <Text style={styles.avatarText}>{initials}</Text>
        </View>
        <View style={styles.grow}>
          <Text style={styles.name}>{name}</Text>
          <Text style={styles.subtitle}>
            {isPatient
              ? account?.mrn ?? account?.email ?? ''
              : [account?.specialty, account?.role].filter(Boolean).join(' · ')}
          </Text>
        </View>
      </View>

      <View style={styles.section}>
        <SectionLabel>Settings</SectionLabel>
        <Card style={styles.listCard}>
          {settingRows.map((row, index) => (
            <React.Fragment key={row.label}>
              {index > 0 && <Divider />}
              <Pressable
                onPress={row.onPress}
                disabled={!row.onPress}
                accessibilityRole={row.onPress ? 'button' : undefined}
                style={({ pressed }) => [styles.row, pressed && row.onPress && styles.rowPressed]}
              >
                {row.label === 'Server' ? <Server size={18} color={colors.textSecondary} /> : null}
                <Text style={styles.rowLabel}>{row.label}</Text>
                {row.value ? (
                  <Text numberOfLines={1} style={styles.rowValue}>
                    {row.value}
                  </Text>
                ) : null}
                {row.onPress ? <ChevronRight size={17} color={colors.textFaint} /> : null}
              </Pressable>
            </React.Fragment>
          ))}
        </Card>
      </View>

      <View style={styles.section}>
        <SectionLabel>Appearance</SectionLabel>
        <Card style={styles.appearanceCard}>
          <View style={styles.appearanceHead}>
            <Palette size={18} color={colors.textSecondary} />
            <View style={styles.grow}>
              <Text style={styles.rowLabel}>Theme</Text>
              <Text style={styles.rowHint}>System follows your phone's light or dark setting</Text>
            </View>
          </View>
          <Segmented options={APPEARANCE} value={preference} onChange={setPreference} />
        </Card>
      </View>

      <View style={styles.section}>
        <SectionLabel>Notifications</SectionLabel>
        <Card style={styles.listCard}>
          <View style={styles.row}>
            <Bell size={18} color={colors.textSecondary} />
            <View style={styles.grow}>
              <Text style={styles.rowLabel}>Push notifications</Text>
              <Text style={styles.rowHint}>{pushNote ?? 'New messages and appointment changes. No details show on the lock screen.'}</Text>
            </View>
            <Switch
              value={pushOn}
              onValueChange={(v) => void togglePush(v)}
              accessibilityLabel="Push notifications"
              trackColor={{ true: colors.accentFrom, false: colors.raised }}
            />
          </View>
        </Card>
      </View>

      {bio?.available ? (
        <View style={styles.section}>
          <SectionLabel>Security</SectionLabel>
          <Card style={styles.listCard}>
            <View style={styles.row}>
              <Fingerprint size={18} color={colors.textSecondary} />
              <View style={styles.grow}>
                <Text style={styles.rowLabel}>{bio.label}</Text>
                <Text style={styles.rowHint}>Ask when the app opens, or after a minute away</Text>
              </View>
              <Switch
                value={bioOn}
                onValueChange={(v) => void toggleBiometrics(v)}
                accessibilityLabel={bio.label}
                trackColor={{ true: colors.accentFrom, false: colors.raised }}
              />
            </View>
          </Card>
        </View>
      ) : null}

      <View style={styles.section}>
        <SectionLabel>About</SectionLabel>
        <Card style={styles.listCard}>
          {LEGAL_LINKS.map((link, index) => (
            <React.Fragment key={link.url}>
              {index > 0 && <Divider />}
              <Pressable
                onPress={() => void Linking.openURL(link.url).catch(() => undefined)}
                accessibilityRole="link"
                accessibilityLabel={link.label}
                style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
              >
                <Text style={styles.rowLabel}>{link.label}</Text>
                <ExternalLink size={16} color={colors.textFaint} />
              </Pressable>
            </React.Fragment>
          ))}
          <Divider />
          <Pressable
            onPress={onDeleteAccount}
            accessibilityRole="button"
            accessibilityLabel="Delete my account"
            accessibilityHint="Shows what is deleted and what is kept, then asks you to confirm"
            style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
          >
            <Text style={[styles.rowLabel, styles.dangerLabel]}>Delete my account</Text>
            <ChevronRight size={17} color={colors.textFaint} />
          </Pressable>
        </Card>
      </View>

      {!isPatient && (
        <Card style={styles.note}>
          <Text style={styles.noteText}>
            What you see is set by your role, and the server checks it again on every
            request. Authoring — form templates, custom reports, plans and backups — stays
            on the web app, where there is room to get it right.
          </Text>
        </Card>
      )}

      <Pressable
        onPress={confirmSignOut}
        disabled={signingOut}
        accessibilityRole="button"
        style={({ pressed }) => [styles.signOut, pressed && styles.rowPressed]}
      >
        <LogOut size={17} color={colors.danger} />
        <Text style={styles.signOutLabel}>{signingOut ? 'Signing out…' : 'Sign out'}</Text>
      </Pressable>
    </ScrollView>
  );
};

const useStyles = makeStyles((c) => StyleSheet.create({
  content: {
    paddingVertical: space.lg,
    gap: space.lg,
    alignSelf: 'center',
    width: '100%',
    backgroundColor: c.bg,
  },
  identity: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  avatar: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: c.accentFrom,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: { ...type.xl, color: c.onAccent, fontWeight: '700' },
  grow: { flex: 1, minWidth: 0 },
  name: { ...type.lg, color: c.text, fontWeight: '600' },
  subtitle: { ...type.sm, color: c.textSecondary, marginTop: 2, textTransform: 'capitalize' },
  section: { gap: space.sm },
  listCard: { padding: 0, overflow: 'hidden' },
  appearanceCard: { gap: space.md },
  appearanceHead: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  row: {
    minHeight: 52,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingHorizontal: space.lg,
  },
  rowPressed: { opacity: 0.7 },
  rowLabel: { ...type.md, color: c.text, flex: 1 },
  rowHint: { ...type.xs, color: c.textMuted, marginTop: 2 },
  dangerLabel: { color: c.danger },
  rowValue: { ...type.sm, color: c.textMuted, maxWidth: '50%' },
  note: { backgroundColor: 'transparent', borderStyle: 'dashed' },
  noteText: { ...type.sm, color: c.textMuted },
  signOut: {
    minHeight: 50,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: c.border,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.sm,
  },
  signOutLabel: { ...type.md, color: c.danger, fontWeight: '500' },
}));
