import React, { useCallback, useEffect, useRef, useState } from 'react';
import { NativeModules, Platform, StyleSheet, Text } from 'react-native';
import { Nfc } from 'lucide-react-native';
import type * as TerminalSdk from '@stripe/stripe-terminal-react-native';
import { useSession } from '@/context/SessionContext';
import { Card, ErrorNote, Field, PrimaryButton, SecondaryButton, Skeleton } from '@/components/ui';
import { readerAmount, type ReaderPaymentStatus } from '@/lib/cardReader';
import { isTestToken, tapToPayMessage, wasCancelled } from '@/lib/tapToPay';
import { space, type } from '@/theme/tokens';
import { makeStyles, useTheme } from '@/theme';

/** Stripe's Terminal SDK is native: it is in store and development builds, not Expo Go or the web. */
export const tapToPayBuildSupport = (): boolean =>
  (Platform.OS === 'ios' || Platform.OS === 'android') && !!NativeModules.StripeTerminalReactNative;

const sdk = (): typeof TerminalSdk => require('@stripe/stripe-terminal-react-native') as typeof TerminalSdk;

type Props = {
  invoiceId: string;
  balanceDue: number;
  money: (v: number) => string;
  onPaid: () => void;
  onClose: () => void;
};

/**
 * Tap to Pay on this phone: the patient taps a contactless card or wallet on the back of the
 * staff member's iPhone or NFC Android phone. Stripe's SDK reads the card (the app never sees
 * it) and confirms the PaymentIntent the server made on the practice's account; the server then
 * records the payment on the invoice (or the webhook does, if the app closes first).
 */
export const TapToPayPanel: React.FC<Props> = (props) => {
  const { api } = useSession();
  const location = useRef<{ locationId: string; merchantDisplayName?: string; test: boolean } | null>(null);
  const tokenProvider = useCallback(async () => {
    const t = await api.terminalConnectionToken();
    location.current = { locationId: t.locationId, merchantDisplayName: t.merchantDisplayName, test: isTestToken(t.secret) };
    return t.secret;
  }, [api]);
  const { StripeTerminalProvider } = sdk();
  return (
    <StripeTerminalProvider tokenProvider={tokenProvider} logLevel="error">
      <TapToPayInner {...props} location={location} />
    </StripeTerminalProvider>
  );
};

const TapToPayInner: React.FC<Props & {
  location: React.MutableRefObject<{ locationId: string; merchantDisplayName?: string; test: boolean } | null>;
}> = ({ invoiceId, balanceDue, money, onPaid, onClose, location }) => {
  const { colors } = useTheme();
  const styles = useStyles();
  const { api } = useSession();
  const terminal = sdk().useStripeTerminal();
  const [ready, setReady] = useState<'checking' | 'ok' | string>('checking');
  const [amount, setAmount] = useState('');
  const [busy, setBusy] = useState(false);
  const [step, setStep] = useState<string | null>(null);
  const [status, setStatus] = useState<ReaderPaymentStatus | null>(null);
  const [taken, setTaken] = useState<number | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);

  // Start the SDK (fetches the first connection token) and ask whether this phone can do it.
  useEffect(() => {
    void (async () => {
      try {
        if (!terminal.isInitialized) {
          const init = await terminal.initialize();
          if (init.error) throw init.error;
        }
        const simulated = !!location.current?.test;
        const sup = await terminal.supportsReadersOfType({ deviceType: 'tapToPay', discoveryMethod: 'tapToPay', simulated });
        if (!alive.current) return;
        setReady(sup.readerSupportResult ? 'ok' : tapToPayMessage(sup.error ?? { code: 'TapToPayUnsupportedDevice' }));
      } catch (e) {
        if (alive.current) setReady(tapToPayMessage(e as TerminalSdk.StripeError));
      }
    })();
    // initialize once per panel
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const confirmRecorded = useCallback(async (intentId: string) => {
    // The phone has confirmed with Stripe; the server checks Stripe and records it on the invoice.
    for (let i = 0; i < 5; i++) {
      try {
        const out = await api.readerPaymentStatus(invoiceId, intentId, '');
        if (out.status === 'paid') return true;
        if (out.status === 'failed' || out.status === 'cancelled') return false;
      } catch { /* try again */ }
      await new Promise((r) => setTimeout(r, 1500));
    }
    return true; // Stripe took it; the webhook records it if the poll did not.
  }, [api, invoiceId]);

  const take = useCallback(async () => {
    const a = readerAmount(amount, balanceDue);
    if (!a.ok) { setProblem(a.message); return; }
    setBusy(true);
    setProblem(null);
    setStatus(null);
    let intentId: string | null = null;
    try {
      if (!terminal.connectedReader) {
        setStep('Connecting Tap to Pay…');
        if (!location.current) await api.terminalConnectionToken().then((t) => {
          location.current = { locationId: t.locationId, merchantDisplayName: t.merchantDisplayName, test: isTestToken(t.secret) };
        });
        const loc = location.current!;
        const c = await terminal.easyConnect({
          discoveryMethod: 'tapToPay',
          locationId: loc.locationId,
          merchantDisplayName: loc.merchantDisplayName,
          simulated: loc.test,
          tosAcceptancePermitted: true,
          autoReconnectOnUnexpectedDisconnect: true,
        });
        if (c.error) throw c.error;
      }
      const whole = Math.abs(a.amount - balanceDue) < 0.005;
      const pi = await api.startTapToPay(invoiceId, whole ? undefined : a.amount);
      intentId = pi.intentId;
      const r = await terminal.retrievePaymentIntent(pi.clientSecret);
      if (r.error) throw r.error;
      setStep('Ask the patient to hold their card or phone near the top of this phone.');
      const p = await terminal.processPaymentIntent({ paymentIntent: r.paymentIntent });
      if (p.error) throw p.error;
      setStep('Recording the payment…');
      const ok = await confirmRecorded(pi.intentId);
      if (!alive.current) return;
      setTaken(pi.amount);
      setStatus(ok ? 'paid' : 'failed');
      if (ok) onPaid(); else setProblem('Stripe did not confirm the payment. Check the invoice before trying again.');
    } catch (e) {
      const err = e as TerminalSdk.StripeError;
      if (intentId) { try { await api.cancelReaderPayment(invoiceId, intentId, ''); } catch { /* nothing was taken */ } }
      if (!alive.current) return;
      setStatus(wasCancelled(err) ? 'cancelled' : 'failed');
      setProblem(tapToPayMessage(err));
    } finally {
      if (alive.current) { setBusy(false); setStep(null); }
    }
  }, [api, amount, balanceDue, confirmRecorded, invoiceId, location, onPaid, terminal]);

  if (ready === 'checking') return <Card style={styles.form}><Skeleton rows={2} /></Card>;
  if (ready !== 'ok') {
    return (
      <Card style={styles.form}>
        <Text style={styles.formTitle}>Tap to Pay</Text>
        <Text style={styles.meta}>{ready}</Text>
        <SecondaryButton label="Close" onPress={onClose} />
      </Card>
    );
  }

  if (status === 'paid') {
    return (
      <Card style={styles.form}>
        <Text style={styles.formTitle}>{taken !== null ? money(taken) : ''} taken</Text>
        <Text style={[styles.meta, styles.ok]} accessibilityLiveRegion="polite">Payment taken and recorded on the invoice.</Text>
        <PrimaryButton label="Done" onPress={onClose} />
      </Card>
    );
  }

  return (
    <Card style={styles.form}>
      <Text style={styles.formTitle}>Tap to Pay on this phone</Text>
      {location.current?.test ? <Text style={styles.meta}>Stripe test mode: a simulated card is used.</Text> : null}
      <Field
        label="Amount"
        value={amount}
        onChangeText={setAmount}
        keyboardType="decimal-pad"
        placeholder={money(balanceDue)}
        hint={`Leave empty to take the full balance of ${money(balanceDue)}`}
        editable={!busy}
      />
      {step ? <Text style={styles.status} accessibilityLiveRegion="polite">{step}</Text> : null}
      {problem ? <ErrorNote message={problem} /> : null}
      <PrimaryButton
        label={status === 'failed' || status === 'cancelled' ? 'Try again' : 'Tap to Pay'}
        icon={<Nfc size={18} color={colors.onAccent} />}
        busy={busy}
        onPress={() => void take()}
      />
      <SecondaryButton label="Cancel" onPress={onClose} disabled={busy} />
    </Card>
  );
};

const useStyles = makeStyles((c) => StyleSheet.create({
  form: { gap: space.sm },
  formTitle: { ...type.md, color: c.text, fontWeight: '700' },
  meta: { ...type.sm, color: c.textSecondary },
  status: { ...type.base, color: c.text },
  ok: { color: c.successText, fontWeight: '600' },
}));
