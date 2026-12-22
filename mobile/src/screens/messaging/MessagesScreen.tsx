import React, { useCallback, useEffect, useState } from 'react';
import { AppState, View, StyleSheet } from 'react-native';
import { useRoute } from '@react-navigation/native';
import { SquarePen } from 'lucide-react-native';
import { PrimaryButton } from '@/components/ui';
import { useLayout } from '@/lib/device';
import { ComposeMessage } from './ComposeMessage';
import type { Thread } from '@/lib/api';
import { useSession } from '@/context/SessionContext';
import { SplitView } from '@/components/SplitView';
import { ThreadList } from './ThreadList';
import { Conversation } from './Conversation';
import { space } from '@/theme/tokens';
import { makeStyles, useTheme } from '@/theme';

/**
 * The inbox. One screen on a phone (list, then conversation), two panes on a
 * wide tablet — SplitView decides, so this component does not care which.
 */
export const MessagesScreen: React.FC = () => {
  const { colors } = useTheme();
  const styles = useStyles();
  const { api, account, isPatient } = useSession();
  const [threads, setThreads] = useState<Thread[]>([]);
  const [selected, setSelected] = useState<Thread | null>(null);
  const [composing, setComposing] = useState(false);
  const { gutter } = useLayout();
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // A tapped push notification passes the thread to open (lib/push.ts).
  const route = useRoute();
  const wantedThread = (route.params as { threadId?: string } | undefined)?.threadId ?? null;

  useEffect(() => {
    if (!wantedThread || !threads.length) return;
    const t = threads.find((r) => r.id === wantedThread);
    if (t) { setComposing(false); setSelected(t); }
  }, [wantedThread, threads]);

  const load = useCallback(
    async (quiet = false) => {
      if (!quiet) setLoading(true);
      try {
        const rows = await api.listThreads({ status: 'open' });
        setThreads(rows);
        setError(null);
        // Keep the open conversation's own row fresh (unread, status) without
        // yanking the reader out of it.
        setSelected((current) =>
          current ? rows.find((r) => r.id === current.id) ?? current : current
        );
      } catch (e) {
        // A failed background refresh must not interrupt someone mid-reply, but an
        // empty list must not pass for "no conversations" when loading failed.
        setError(e instanceof Error && e.message ? e.message : 'Something went wrong.');
        if (!quiet) setThreads([]);
      } finally {
        if (!quiet) setLoading(false);
        setRefreshing(false);
      }
    },
    [api]
  );

  useEffect(() => {
    void load();
  }, [load]);

  // The list polls more slowly than an open conversation does.
  useEffect(() => {
    const timer = setInterval(() => {
      if (AppState.currentState === 'active') void load(true);
    }, 30000);
    return () => clearInterval(timer);
  }, [load]);

  const select = useCallback(
    (thread: Thread) => {
      setSelected(thread);
      setComposing(false);
      // Clear the badge locally first; the next poll re-derives the truth.
      setThreads((rows) =>
        rows.map((r) => (r.id === thread.id ? { ...r, unreadCount: 0 } : r))
      );
    },
    []
  );

  return (
    <View style={styles.fill}>
      <SplitView
        hasSelection={Boolean(selected) || composing}
        emptyDetail={{
          title: 'Select a conversation',
          hint: 'Messages are encrypted at rest and access is audited.',
        }}
        master={
          <View style={styles.fill}>
          <View style={[styles.newRow, { paddingHorizontal: gutter }]}>
            <PrimaryButton
              label="New message"
              icon={<SquarePen size={16} color={colors.onAccent} />}
              onPress={() => {
                setSelected(null);
                setComposing(true);
              }}
            />
          </View>
          <ThreadList
            threads={threads}
            loading={loading}
            refreshing={refreshing}
            error={threads.length === 0 ? error : null}
            onRefresh={() => {
              setRefreshing(true);
              void load(true);
            }}
            onSelect={select}
            selectedId={selected?.id ?? null}
            meId={account?.id}
            emptyHint={
              isPatient
                ? 'Start a conversation with your care team.'
                : 'Start one with a colleague or a patient.'
            }
          />
          </View>
        }
        detail={
          composing ? (
            <ComposeMessage
              api={api}
              isPatient={isPatient}
              patientId={isPatient ? account?.id : undefined}
              onCancel={() => setComposing(false)}
              onCreated={(thread) => {
                setComposing(false);
                setSelected(thread);
                void load(true);
              }}
            />
          ) : selected ? (
            <Conversation
              api={api}
              thread={selected}
              isPatient={isPatient}
              meId={account?.id}
              onBack={() => setSelected(null)}
              onSent={() => void load(true)}
            />
          ) : null
        }
      />
    </View>
  );
};

const useStyles = makeStyles((c) => StyleSheet.create({
  fill: { flex: 1, backgroundColor: c.bg },
  newRow: { paddingTop: space.md, paddingBottom: space.xs },
}));
