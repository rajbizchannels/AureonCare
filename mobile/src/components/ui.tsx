import React from 'react';
import {
  ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View,
  type StyleProp, type TextStyle, type ViewStyle,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { radius, space, type, HIT_SLOP_MIN } from '@/theme/tokens';
import { makeStyles, useTheme } from '@/theme';

/** Screen frame. Edges are handled here so no screen paints under the notch. */
export const Screen: React.FC<{
  children: React.ReactNode;
  scroll?: boolean;
  edges?: ('top' | 'bottom')[];
}> = ({ children, scroll = false, edges = ['top'] }) => {
  const styles = useStyles();
  return (
    <SafeAreaView style={styles.screen} edges={edges}>
      {scroll ? (
        <ScrollView
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          {children}
        </ScrollView>
      ) : (
        children
      )}
    </SafeAreaView>
  );
};

export const Card: React.FC<{ children: React.ReactNode; style?: StyleProp<ViewStyle> }> = ({
  children,
  style,
}) => {
  const styles = useStyles();
  return <View style={[styles.card, style]}>{children}</View>;
};

/**
 * The app's one primary action style — the cyan→blue gradient of the web app,
 * flattened to one tone so no gradient dependency is needed for a control
 * this small. `expo-linear-gradient` is the upgrade if it ever needs the ramp.
 * The tone is cyan-700 in both schemes: white on the web's cyan-500 is 2.4:1.
 */
export const PrimaryButton: React.FC<{
  label: string;
  onPress: () => void;
  disabled?: boolean;
  busy?: boolean;
  icon?: React.ReactNode;
  style?: StyleProp<ViewStyle>;
}> = ({ label, onPress, disabled, busy, icon, style }) => {
  const { colors } = useTheme();
  const styles = useStyles();
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled || busy}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ pressed }) => [
        styles.primary,
        (disabled || busy) && styles.primaryDisabled,
        pressed && styles.pressed,
        style,
      ]}
    >
      {busy ? (
        <ActivityIndicator color={colors.onAccent} />
      ) : (
        <>
          {icon}
          <Text style={styles.primaryLabel}>{label}</Text>
        </>
      )}
    </Pressable>
  );
};

export const SecondaryButton: React.FC<{
  label: string;
  onPress: () => void;
  icon?: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  disabled?: boolean;
  busy?: boolean;
  /** Red label, for an action that removes something (cancel a visit). */
  destructive?: boolean;
  accessibilityHint?: string;
}> = ({ label, onPress, icon, style, disabled, busy, destructive, accessibilityHint }) => {
  const { colors } = useTheme();
  const styles = useStyles();
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled || busy}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled: Boolean(disabled || busy), busy: Boolean(busy) }}
      style={({ pressed }) => [
        styles.secondary,
        (disabled || busy) && styles.primaryDisabled,
        pressed && styles.pressed,
        style,
      ]}
    >
      {busy ? (
        <ActivityIndicator color={colors.textStrong} />
      ) : (
        <>
          {icon}
          <Text style={[styles.secondaryLabel, destructive && styles.destructiveLabel]}>{label}</Text>
        </>
      )}
    </Pressable>
  );
};

/**
 * One-of-several, inline. Used where a screen answers two or three related
 * questions that do not each deserve a tab — a patient's documents versus the
 * forms they have been asked for, a camp's desk versus its board.
 */
export function Segmented<T extends string>({
  options,
  value,
  onChange,
  style,
}: {
  options: { value: T; label: string; badge?: number }[];
  value: T;
  onChange: (next: T) => void;
  style?: StyleProp<ViewStyle>;
}): React.ReactElement {
  const styles = useStyles();
  return (
    <View style={[styles.segmented, style]}>
      {options.map((option) => {
        const on = option.value === value;
        return (
          <Pressable
            key={option.value}
            onPress={() => onChange(option.value)}
            accessibilityRole="tab"
            accessibilityState={{ selected: on }}
            style={[styles.segment, on && styles.segmentOn]}
          >
            <Text numberOfLines={1} style={[styles.segmentLabel, on && styles.segmentLabelOn]}>
              {option.label}
              {option.badge ? `  ${option.badge}` : ''}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/**
 * A labelled text input, styled once so forms do not each re-invent it.
 *
 * `style` lands on the wrapper, not the input, because that is what callers
 * reach for it to do: putting two fields side by side means giving the
 * *field* `flex: 1`. Applying it to the TextInput instead left the wrapper
 * sizing to its content, so a row of two fields ran off the edge of the
 * screen. `inputStyle` is the way in for the inner control.
 */
export const Field: React.FC<
  { label: string; hint?: string; inputStyle?: StyleProp<TextStyle> } &
  React.ComponentProps<typeof TextInput>
> = ({ label, hint, style, inputStyle, ...input }) => {
  const { colors, scheme } = useTheme();
  const styles = useStyles();
  return (
    <View style={[styles.field, style as StyleProp<ViewStyle>]}>
      {label ? <Text style={styles.fieldLabel}>{label}</Text> : null}
      <TextInput
        accessibilityLabel={label || undefined}
        placeholderTextColor={colors.textMuted}
        keyboardAppearance={scheme}
        {...input}
        style={[styles.input, inputStyle]}
      />
      {hint ? <Text style={styles.fieldHint}>{hint}</Text> : null}
    </View>
  );
};

export type ChipTone = 'neutral' | 'accent' | 'success' | 'warning' | 'danger';

export const Chip: React.FC<{ label: string; tone?: ChipTone }> = ({ label, tone = 'neutral' }) => {
  const styles = useStyles();
  const tones = useChipTones();
  return (
    <View style={[styles.chip, tones[tone].container]}>
      <Text style={[styles.chipLabel, tones[tone].label]}>{label}</Text>
    </View>
  );
};

export const SectionLabel: React.FC<{ children: string }> = ({ children }) => {
  const styles = useStyles();
  return <Text style={styles.sectionLabel}>{children.toUpperCase()}</Text>;
};

export const Divider: React.FC = () => {
  const styles = useStyles();
  return <View style={styles.divider} />;
};

export const Loading: React.FC<{ label?: string }> = ({ label }) => {
  const { colors } = useTheme();
  const styles = useStyles();
  return (
    <View style={styles.centre}>
      <ActivityIndicator color={colors.accent} />
      {label ? <Text style={styles.centreLabel}>{label}</Text> : null}
    </View>
  );
};

export const EmptyState: React.FC<{ icon?: React.ReactNode; title: string; hint?: string }> = ({
  icon,
  title,
  hint,
}) => {
  const styles = useStyles();
  return (
    <View style={styles.centre}>
      {icon}
      <Text style={styles.emptyTitle}>{title}</Text>
      {hint ? <Text style={styles.centreLabel}>{hint}</Text> : null}
    </View>
  );
};

/**
 * A failure, said plainly, with a way out. `onRetry` adds a Retry button:
 * an error with nothing to press teaches people to force-quit the app.
 */
export const ErrorNote: React.FC<{ message: string; onRetry?: () => void }> = ({ message, onRetry }) => {
  const styles = useStyles();
  return (
    <View style={styles.errorNote} accessibilityRole="alert" accessibilityLiveRegion="polite">
      <Text style={styles.errorText}>{message}</Text>
      {onRetry ? (
        <Pressable
          onPress={onRetry}
          accessibilityRole="button"
          accessibilityLabel="Try again"
          hitSlop={8}
          style={({ pressed }) => [styles.retry, pressed && styles.pressed]}
        >
          <Text style={styles.retryLabel}>Try again</Text>
        </Pressable>
      ) : null}
    </View>
  );
};

/**
 * Placeholder rows while a list loads. Shaped like the content so the screen
 * does not jump when it arrives, which a centred spinner always does.
 */
export const Skeleton: React.FC<{ rows?: number; style?: StyleProp<ViewStyle> }> = ({ rows = 3, style }) => {
  const styles = useStyles();
  return (
    <View
      style={[styles.skeletonWrap, style]}
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel="Loading"
    >
      {Array.from({ length: rows }, (_, i) => (
        <View key={i} style={styles.skeletonCard}>
          <View style={[styles.skeletonLine, { width: '55%' }]} />
          <View style={[styles.skeletonLine, styles.skeletonThin, { width: '80%' }]} />
        </View>
      ))}
    </View>
  );
};

const useChipTones = makeStyles(
  (c, t): Record<ChipTone, { container: ViewStyle; label: { color: string } }> => ({
    neutral: { container: { backgroundColor: t.neutralSoft }, label: { color: c.textSecondary } },
    accent: { container: { backgroundColor: c.accentFrom }, label: { color: c.onAccent } },
    success: { container: { backgroundColor: t.successSoft }, label: { color: c.successText } },
    warning: { container: { backgroundColor: t.warningSoft }, label: { color: c.warningText } },
    danger: { container: { backgroundColor: t.dangerSoft }, label: { color: c.danger } },
  })
);

const useStyles = makeStyles((c, t) => StyleSheet.create({
  screen: { flex: 1, backgroundColor: c.bg },
  scrollContent: { padding: space.lg, gap: space.md, paddingBottom: space.xl * 2 },
  card: {
    backgroundColor: c.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: c.border,
    padding: space.lg,
  },
  primary: {
    minHeight: HIT_SLOP_MIN,
    borderRadius: radius.md,
    backgroundColor: c.accentFrom,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.sm,
    paddingHorizontal: space.lg,
  },
  primaryDisabled: { opacity: 0.45 },
  primaryLabel: { ...type.lg, color: c.onAccent, fontWeight: '600' },
  secondary: {
    minHeight: HIT_SLOP_MIN,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: c.border,
    backgroundColor: c.raised,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.sm,
    paddingHorizontal: space.lg,
  },
  secondaryLabel: { ...type.md, color: c.textStrong, fontWeight: '500' },
  destructiveLabel: { color: c.danger },
  pressed: { opacity: 0.7 },
  chip: {
    // minHeight, not height: a fixed height clipped the label at large
    // accessibility text sizes.
    minHeight: 22,
    paddingVertical: 2,
    paddingHorizontal: space.sm,
    borderRadius: radius.pill,
    justifyContent: 'center',
  },
  chipLabel: { ...type.xs, fontWeight: '600' },
  sectionLabel: {
    ...type.xs,
    color: c.textMuted,
    fontWeight: '700',
    letterSpacing: 0.6,
  },
  divider: { height: 1, backgroundColor: c.hairline },
  segmented: {
    flexDirection: 'row',
    backgroundColor: c.raised,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: c.border,
    padding: 3,
    gap: 3,
  },
  segment: {
    flex: 1,
    minHeight: HIT_SLOP_MIN - 6,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.sm,
    paddingHorizontal: space.sm,
  },
  segmentOn: { backgroundColor: c.accentFrom },
  segmentLabel: { ...type.sm, color: c.textSecondary, fontWeight: '600' },
  segmentLabelOn: { color: c.onAccent },
  field: { gap: space.xs },
  fieldLabel: { ...type.sm, color: c.textStrong },
  fieldHint: { ...type.xs, color: c.textMuted },
  input: {
    minHeight: HIT_SLOP_MIN,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: c.borderStrong,
    backgroundColor: c.raised,
    paddingHorizontal: space.md,
    color: c.text,
    ...type.md,
  },
  centre: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: space.md, padding: space.xl },
  centreLabel: { ...type.base, color: c.textSecondary, textAlign: 'center' },
  emptyTitle: { ...type.lg, color: c.text, fontWeight: '600', textAlign: 'center' },
  errorNote: {
    borderRadius: radius.md,
    backgroundColor: t.dangerSoft,
    borderWidth: 1,
    borderColor: t.dangerBorder,
    padding: space.md,
  },
  errorText: { ...type.base, color: c.danger },
  retry: { alignSelf: 'flex-start', marginTop: space.sm, minHeight: 32, justifyContent: 'center' },
  retryLabel: { ...type.base, color: c.accent, fontWeight: '600' },
  skeletonWrap: { gap: space.sm },
  skeletonCard: {
    backgroundColor: c.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: c.hairline,
    padding: space.lg,
    gap: space.sm,
  },
  skeletonLine: { height: 14, borderRadius: radius.sm, backgroundColor: c.raised },
  skeletonThin: { height: 10, opacity: 0.7 },
}));
