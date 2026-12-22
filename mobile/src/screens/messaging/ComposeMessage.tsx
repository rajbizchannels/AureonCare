import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { ArrowLeft, Check, Search } from 'lucide-react-native';
import type { ApiClient, Recipient, Thread } from '@/lib/api';
import { ErrorNote, Field, PrimaryButton, SectionLabel } from '@/components/ui';
import { useLayout } from '@/lib/device';
import { radius, space, type, HIT_SLOP_MIN } from '@/theme/tokens';
import { makeStyles, useTheme } from '@/theme';

const keyOf = (r: Pick<Recipient, 'kind' | 'id'>) => `${r.kind}:${r.id}`;

/**
 * Start a new conversation.
 *
 * Patients choose from their own care team (`GET /messages/care-team`) and
 * never see the staff directory: the server refuses `/recipients` for a
 * patient actor, and this screen does not ask. Staff search colleagues and
 * patients (`GET /messages/recipients?q=`). The server decides the thread
 * type and, for a patient author, pins the thread to that patient.
 */
export const ComposeMessage: React.FC<{
  api: ApiClient;
  isPatient: boolean;
  patientId?: string;
  onCancel: () => void;
  onCreated: (thread: Thread) => void;
}> = ({ api, isPatient, patientId, onCancel, onCreated }) => {
  const { colors } = useTheme();
  const styles = useStyles();
  const { gutter } = useLayout();
  const [query, setQuery] = useState('');
  const [options, setOptions] = useState<Recipient[]>([]);
  const [searching, setSearching] = useState(false);
  const [picked, setPicked] = useState<Recipient[]>([]);
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Patients: the care team, once. Staff: a debounced directory search.
  useEffect(() => {
    let alive = true;
    const run = async () => {
      setSearching(true);
      try {
        if (isPatient) {
          const team = await api.listCareTeam(patientId);
          if (alive) setOptions(team);
        } else {
          const { staff, patients } = await api.listRecipients(query.trim());
          if (alive) setOptions([...staff, ...patients].slice(0, 30));
        }
      } catch (e) {
        if (alive) setError(e instanceof Error ? e.message : 'Could not load recipients.');
      } finally {
        if (alive) setSearching(false);
      }
    };
    const timer = setTimeout(() => void run(), isPatient ? 0 : 300);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [api, isPatient, patientId, query]);

  const pickedKeys = useMemo(() => new Set(picked.map(keyOf)), [picked]);

  const toggle = useCallback((r: Recipient) => {
    setPicked((rows) => (rows.some((x) => keyOf(x) === keyOf(r)) ? rows.filter((x) => keyOf(x) !== keyOf(r)) : [...rows, r]));
  }, []);

  const canSend = picked.length > 0 && subject.trim().length > 0 && body.trim().length > 0 && !sending;

  const send = useCallback(async () => {
    if (!canSend) return;
    setSending(true);
    setError(null);
    try {
      const thread = await api.createThread({
        subject: subject.trim(),
        body: body.trim(),
        participants: picked.map((r) => ({ kind: r.kind, id: r.id })),
      });
      onCreated(thread);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not send. Try again.');
    } finally {
      setSending(false);
    }
  }, [api, body, canSend, onCreated, picked, subject]);

  const includesPatient = !isPatient && picked.some((r) => r.kind === 'patient');

  return (
    <View style={styles.fill}>
      <View style={[styles.header, { paddingHorizontal: gutter }]}>
        <Pressable onPress={onCancel} accessibilityRole="button" accessibilityLabel="Back to messages" style={styles.back}>
          <ArrowLeft size={20} color={colors.accent} />
        </Pressable>
        <Text style={styles.title} accessibilityRole="header">
          New message
        </Text>
      </View>
      <ScrollView
        contentContainerStyle={[styles.content, { paddingHorizontal: gutter }]}
        keyboardShouldPersistTaps="handled"
      >
        <SectionLabel>{isPatient ? 'To your care team' : 'To'}</SectionLabel>
        {!isPatient ? (
          <View style={styles.searchRow}>
            <Search size={16} color={colors.textMuted} />
            <Field
              label=""
              value={query}
              onChangeText={setQuery}
              placeholder="Search colleagues or patients"
              accessibilityLabel="Search recipients"
              autoCorrect={false}
              style={styles.grow}
            />
          </View>
        ) : null}
        {searching ? <ActivityIndicator color={colors.accent} /> : null}
        {!searching && options.length === 0 ? (
          <Text style={styles.hint}>
            {isPatient ? 'Your practice has not set up a care team you can message yet.' : 'No matches.'}
          </Text>
        ) : null}
        <View style={styles.options}>
          {options.map((r) => {
            const on = pickedKeys.has(keyOf(r));
            return (
              <Pressable
                key={keyOf(r)}
                onPress={() => toggle(r)}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: on }}
                accessibilityLabel={`${r.displayName}${r.kind === 'patient' ? ', patient' : r.role ? `, ${r.role}` : ''}`}
                style={[styles.option, on && styles.optionOn]}
              >
                <View style={styles.grow}>
                  <Text style={styles.optionName}>{r.displayName}</Text>
                  <Text style={styles.hint}>
                    {r.kind === 'patient'
                      ? ['Patient', r.mrn].filter(Boolean).join(' · ')
                      : [r.specialty, r.role].filter(Boolean).join(' · ')}
                  </Text>
                </View>
                {on ? <Check size={18} color={colors.accent} /> : null}
              </Pressable>
            );
          })}
        </View>

        {includesPatient ? (
          <Text style={styles.warn}>A patient is on this conversation and will read everything written in it.</Text>
        ) : null}

        <Field label="Subject" value={subject} onChangeText={setSubject} maxLength={200} />
        <Field
          label="Message"
          value={body}
          onChangeText={setBody}
          multiline
          textAlignVertical="top"
          inputStyle={styles.body}
        />
        {isPatient ? (
          <Text style={styles.hint}>
            Do not use messages for emergencies. Call your local emergency number instead.
          </Text>
        ) : null}
        {error ? <ErrorNote message={error} /> : null}
        <PrimaryButton label="Send" onPress={() => void send()} disabled={!canSend} busy={sending} />
      </ScrollView>
    </View>
  );
};

const useStyles = makeStyles((c, t) => StyleSheet.create({
  fill: { flex: 1, backgroundColor: c.bg },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    paddingVertical: space.sm,
    borderBottomWidth: 1,
    borderBottomColor: c.hairline,
  },
  back: { width: HIT_SLOP_MIN, height: HIT_SLOP_MIN, alignItems: 'center', justifyContent: 'center' },
  title: { ...type.lg, color: c.text, fontWeight: '600' },
  content: { paddingVertical: space.lg, gap: space.md },
  searchRow: { flexDirection: 'row', alignItems: 'flex-end', gap: space.sm },
  grow: { flex: 1, minWidth: 0 },
  options: { gap: space.sm },
  option: {
    minHeight: HIT_SLOP_MIN + 8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: c.border,
    backgroundColor: c.surface,
  },
  optionOn: { borderColor: c.accentFrom, backgroundColor: t.accentSoft },
  optionName: { ...type.base, color: c.text, fontWeight: '600' },
  hint: { ...type.sm, color: c.textSecondary },
  warn: { ...type.sm, color: c.warningText },
  body: { minHeight: 140, paddingTop: space.md },
}));
