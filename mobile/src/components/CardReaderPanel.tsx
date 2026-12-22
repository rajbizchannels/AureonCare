import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { CreditCard } from 'lucide-react-native';
import { useSession } from '@/context/SessionContext';
import { Card, ErrorNote, Field, PrimaryButton, SecondaryButton, Segmented, Skeleton } from '@/components/ui';
import { TapToPayPanel, tapToPayBuildSupport } from '@/components/TapToPayPanel';
import { useResource } from '@/lib/useResource';
import { prefs } from '@/lib/storage';
import {
  POLL_MS, defaultReader, keepPolling, readerAmount, readerMessage,
  type CardReader, type ReaderPaymentStatus,
} from '@/lib/cardReader';
import { radius, space, type } from '@/theme/tokens';
import { makeStyles, useTheme } from '@/theme';

/**
 * Take a card in person on one of the practice's Stripe Terminal readers.
 * The server sends the amount to the reader; the patient taps, inserts or
 * swipes there, and this panel watches until Stripe says paid or failed.
 * The app never sees the card.
 */
type PanelProps = {
  invoiceId: string;
  balanceDue: number;
  money: (v: number) => string;
  onPaid: () => void;
  onClose: () => void;
};

/**
 * Card in person: on one of the practice's readers, or (in store builds on a capable phone) with
 * Tap to Pay on this phone, no reader needed.
 */
export const CardReaderPanel: React.FC<PanelProps> = (props) => {
  const phone = tapToPayBuildSupport();
  const [mode, setMode] = useState<'reader' | 'phone'>('reader');
  if (!phone) return <ReaderPanel {...props} />;
  return (
    <View style={{ gap: space.sm }}>
      <Segmented
        options={[{ value: 'reader', label: 'Card reader' }, { value: 'phone', label: 'Tap to Pay on this phone' }]}
        value={mode}
        onChange={setMode}
      />
      {mode === 'phone' ? <TapToPayPanel {...props} /> : <ReaderPanel {...props} />}
    </View>
  );
};

const ReaderPanel: React.FC<{
  invoiceId: string;
  balanceDue: number;
  money: (v: number) => string;
  onPaid: () => void;
  onClose: () => void;
}> = ({ invoiceId, balanceDue, money, onPaid, onClose }) => {
  const { colors } = useTheme();
  const styles = useStyles();
  const { api } = useSession();
  const readers = useResource<{ enabled: boolean; readers: CardReader[]; reason?: string }>(() => api.listCardReaders(), [api]);
  const [readerId, setReaderId] = useState<string | null>(null);
  const [amount, setAmount] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [run, setRun] = useState<{ intentId: string; readerId: string; amount: number; startedAt: number } | null>(null);
  const [status, setStatus] = useState<ReaderPaymentStatus | null>(null);
  const [detail, setDetail] = useState<string | null>(null);
  const alive = useRef(true);

  useEffect(() => () => { alive.current = false; }, []);

  // Preselect the reader used last on this phone, if it is online.
  useEffect(() => {
    if (!readers.data || readerId) return;
    void prefs.get('lastReader').then((last) => {
      if (alive.current) setReaderId(defaultReader(readers.data?.readers, last));
    });
  }, [readers.data, readerId]);

  // Ask the server how the payment stands until it settles or the time limit passes.
  useEffect(() => {
    if (!run || !keepPolling(status, run.startedAt, Date.now())) return undefined;
    const timer = setTimeout(async () => {
      try {
        const out = await api.readerPaymentStatus(invoiceId, run.intentId, run.readerId);
        if (!alive.current) return;
        setDetail(out.message ?? null);
        setStatus(out.status);
        if (out.status === 'paid') onPaid();
      } catch (e) {
        if (alive.current) setProblem(e instanceof Error ? e.message : 'Could not check the reader.');
        // Keep trying: a dropped connection should not lose a payment.
        if (alive.current) setStatus('waiting');
      }
    }, POLL_MS);
    return () => clearTimeout(timer);
  }, [api, invoiceId, run, status, onPaid]);

  const reader = readers.data?.readers.find((r) => r.id === (run?.readerId ?? readerId));

  const send = useCallback(async () => {
    if (!readerId) { setProblem('Choose a card reader.'); return; }
    const a = readerAmount(amount, balanceDue);
    if (!a.ok) { setProblem(a.message); return; }
    setBusy(true);
    setProblem(null);
    setDetail(null);
    try {
      const whole = Math.abs(a.amount - balanceDue) < 0.005;
      const out = await api.startReaderPayment(invoiceId, readerId, whole ? undefined : a.amount);
      void prefs.set('lastReader', readerId);
      setRun({ intentId: out.intentId, readerId, amount: out.amount, startedAt: Date.now() });
      setStatus('waiting');
    } catch (e) {
      setProblem(e instanceof Error ? e.message : 'Could not send the payment to the reader.');
    } finally {
      setBusy(false);
    }
  }, [api, invoiceId, readerId, amount, balanceDue]);

  const cancel = useCallback(async () => {
    if (!run) return;
    setBusy(true);
    try {
      const out = await api.cancelReaderPayment(invoiceId, run.intentId, run.readerId);
      setStatus(out.status);
      if (out.status === 'paid') onPaid();
    } catch (e) {
      setProblem(e instanceof Error ? e.message : 'Could not cancel. Check the reader.');
    } finally {
      setBusy(false);
    }
  }, [api, invoiceId, run, onPaid]);

  const checkAgain = useCallback(() => {
    if (run) setRun({ ...run, startedAt: Date.now() });
    setStatus('waiting');
  }, [run]);

  if (readers.loading) return <Card style={styles.form}><Skeleton rows={2} /></Card>;
  if (readers.error) return <ErrorNote message={readers.error} onRetry={() => void readers.retry()} />;
  if (!readers.data?.enabled || readers.data.readers.length === 0) {
    return (
      <Card style={styles.form}>
        <Text style={styles.formTitle}>Card reader</Text>
        <Text style={styles.meta}>
          {readers.data?.enabled
            ? 'No card readers are registered yet. An admin adds them in the practice’s Stripe dashboard under Terminal → Readers.'
            : readers.data?.reason ?? 'Card payments are not set up for this practice yet.'}
        </Text>
        <SecondaryButton label="Close" onPress={onClose} />
      </Card>
    );
  }

  if (run && status) {
    const timedOut = status === 'waiting' && !keepPolling(status, run.startedAt, Date.now());
    return (
      <Card style={styles.form}>
        <Text style={styles.formTitle}>{money(run.amount)} on {reader?.label ?? 'the reader'}</Text>
        <Text
          style={[styles.status, status === 'paid' && styles.ok, status === 'failed' && styles.bad]}
          accessibilityLiveRegion="polite"
        >
          {timedOut ? 'Still waiting. Check the reader, then look again.' : readerMessage(status, reader?.label ?? 'the reader', detail)}
        </Text>
        {problem ? <ErrorNote message={problem} /> : null}
        {status === 'waiting' ? (
          <>
            {timedOut ? <PrimaryButton label="Check again" onPress={checkAgain} /> : null}
            <SecondaryButton label="Cancel payment" destructive busy={busy} onPress={() => void cancel()} />
          </>
        ) : status === 'paid' ? (
          <PrimaryButton label="Done" onPress={onClose} />
        ) : (
          <>
            <PrimaryButton label="Try again" onPress={() => { setRun(null); setStatus(null); setProblem(null); }} />
            <SecondaryButton label="Close" onPress={onClose} />
          </>
        )}
      </Card>
    );
  }

  return (
    <Card style={styles.form}>
      <Text style={styles.formTitle}>Take a card payment</Text>
      <View style={styles.readers} accessibilityRole="radiogroup">
        {readers.data.readers.map((r) => {
          const on = readerId === r.id;
          return (
            <Pressable
              key={r.id}
              onPress={() => r.online && setReaderId(r.id)}
              disabled={!r.online}
              accessibilityRole="radio"
              accessibilityState={{ selected: on, disabled: !r.online }}
              accessibilityLabel={`${r.label}${r.online ? '' : ', offline'}`}
              style={[styles.reader, on && styles.readerOn, !r.online && styles.readerOff]}
            >
              <CreditCard size={16} color={on ? colors.onAccent : colors.textSecondary} />
              <Text style={[styles.readerLabel, on && styles.onAccent]}>{r.label}</Text>
              {!r.online ? <Text style={styles.offline}>offline</Text> : null}
            </Pressable>
          );
        })}
      </View>
      <Field
        label="Amount"
        value={amount}
        onChangeText={setAmount}
        keyboardType="decimal-pad"
        placeholder={money(balanceDue)}
        hint={`Leave empty to take the full balance of ${money(balanceDue)}`}
      />
      {problem ? <ErrorNote message={problem} /> : null}
      <PrimaryButton
        label="Send to reader"
        icon={<CreditCard size={18} color={colors.onAccent} />}
        busy={busy}
        disabled={!readerId}
        onPress={() => void send()}
      />
      <SecondaryButton label="Cancel" onPress={onClose} />
    </Card>
  );
};

const useStyles = makeStyles((c) => StyleSheet.create({
  form: { gap: space.sm },
  formTitle: { ...type.md, color: c.text, fontWeight: '700' },
  meta: { ...type.sm, color: c.textSecondary },
  status: { ...type.base, color: c.text },
  ok: { color: c.successText, fontWeight: '600' },
  bad: { color: c.danger, fontWeight: '600' },
  readers: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  reader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 40,
    paddingHorizontal: space.md,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: c.borderStrong,
  },
  readerOn: { backgroundColor: c.accentFrom, borderColor: c.accentFrom },
  readerOff: { opacity: 0.55 },
  readerLabel: { ...type.sm, color: c.textSecondary, fontWeight: '600' },
  onAccent: { color: c.onAccent },
  offline: { ...type.xs, color: c.textMuted },
}));
