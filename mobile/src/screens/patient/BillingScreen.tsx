import React, { useCallback, useMemo, useState } from 'react';
import { Alert, FlatList, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { CreditCard, Plus, Receipt } from 'lucide-react-native';
import * as WebBrowser from 'expo-web-browser';
import { useSession } from '@/context/SessionContext';
import { Card, Chip, EmptyState, ErrorNote, PrimaryButton, SecondaryButton, Skeleton } from '@/components/ui';
import { DocumentActions } from '@/components/DocumentActions';
import { formatDate, humanStatus, useResource } from '@/lib/useResource';
import { balanceOf, formatMoney, totalOutstanding } from '@/lib/agenda';
import { isPastDue } from '@/lib/format';
import { useLayout } from '@/lib/device';
import { space, type } from '@/theme/tokens';
import { makeStyles, useTheme } from '@/theme';
import type { PatientInvoice, PatientInvoices } from '@/lib/api';
import { autopayConsent, cardLabel, expiryLabel, isExpired, usableCards, type SavedCard } from '@/lib/savedCards';

/**
 * The patient's invoices and a way to pay them.
 *
 * Payment is the practice's hosted Stripe checkout, opened in the system
 * browser sheet (SFSafariViewController / Custom Tabs). The card number is
 * typed on Stripe's page and never touches this app, which is both the safe
 * design and the one the app stores accept for paying a real-world service.
 * When the sheet closes the list is re-read, because only the server knows
 * whether the payment went through.
 *
 * Saved cards: a patient can keep cards with the practice (added on Stripe's
 * page too) and pay an invoice with one in a tap. If the bank asks for a check,
 * nothing is charged and the hosted page opens instead, where the check runs.
 */
export const PatientBillingScreen: React.FC = () => {
  const { colors } = useTheme();
  const styles = useStyles();
  const { api, account, actorIsPortal } = useSession();
  const { gutter, maxContentWidth } = useLayout();
  const [paying, setPaying] = useState<string | null>(null);
  const [payError, setPayError] = useState<string | null>(null);
  const [docError, setDocError] = useState<string | null>(null);
  const patientId = account?.id;

  const billing = useResource<PatientInvoices>(
    () =>
      patientId && actorIsPortal
        ? api.listPatientInvoices(patientId)
        : Promise.resolve({ invoices: [], cardPayments: false }),
    [api, patientId, actorIsPortal]
  );

  const cards = useResource<{ enabled: boolean; cards: SavedCard[]; autopayCardId?: string | null; practiceName?: string | null }>(
    () =>
      patientId && actorIsPortal
        ? api.listSavedCards(patientId).catch(() => ({ enabled: false, cards: [] }))
        : Promise.resolve({ enabled: false, cards: [] }),
    [api, patientId, actorIsPortal]
  );
  const [cardBusy, setCardBusy] = useState<string | null>(null);
  const savedCards = cards.data?.cards ?? [];
  const autopayCardId = cards.data?.autopayCardId ?? null;

  const invoices = billing.data?.invoices ?? [];
  const currency = billing.data?.currency ?? null;
  const outstanding = useMemo(() => totalOutstanding(invoices), [invoices]);

  const pay = useCallback(
    async (invoice: PatientInvoice) => {
      if (!patientId) return;
      setPaying(invoice.id);
      setPayError(null);
      try {
        const { url } = await api.startInvoicePayment(patientId, invoice.id);
        await WebBrowser.openBrowserAsync(url, {
          presentationStyle: WebBrowser.WebBrowserPresentationStyle.PAGE_SHEET,
        });
        await Promise.all([billing.reload(), cards.reload()]);
      } catch (e) {
        setPayError(e instanceof Error ? e.message : 'Could not start the payment.');
      } finally {
        setPaying(null);
      }
    },
    [api, patientId, billing, cards]
  );

  const payHosted = pay;

  const chargeSaved = useCallback(
    async (invoice: PatientInvoice, card: SavedCard) => {
      if (!patientId) return;
      setPaying(invoice.id);
      setPayError(null);
      try {
        const out = await api.payWithSavedCard(patientId, invoice.id, card.id);
        if (out.status === 'requires_action') {
          setPaying(null);
          await payHosted(invoice);
          return;
        }
        await billing.reload();
      } catch (e) {
        setPayError(e instanceof Error ? e.message : 'The payment did not go through.');
      } finally {
        setPaying(null);
      }
    },
    [api, patientId, billing, payHosted]
  );

  const choosePayment = useCallback(
    (invoice: PatientInvoice) => {
      const usable = usableCards(savedCards);
      if (usable.length === 0) {
        void payHosted(invoice);
        return;
      }
      const amount = formatMoney(balanceOf(invoice), currency);
      // Alert shows at most three buttons on Android: the first saved card, another card, cancel.
      Alert.alert(`Pay ${amount}`, `Invoice ${invoice.invoiceNumber ?? ''}`.trim(), [
        { text: `Pay with ${cardLabel(usable[0]!)}`, onPress: () => void chargeSaved(invoice, usable[0]!) },
        { text: usable.length > 1 ? 'Use another card' : 'Use a different card', onPress: () => void payHosted(invoice) },
        { text: 'Cancel', style: 'cancel' },
      ]);
    },
    [savedCards, currency, chargeSaved, payHosted]
  );

  const addCard = useCallback(async () => {
    if (!patientId) return;
    setCardBusy('add');
    setPayError(null);
    try {
      const { url } = await api.startCardSetup(patientId);
      await WebBrowser.openBrowserAsync(url, { presentationStyle: WebBrowser.WebBrowserPresentationStyle.PAGE_SHEET });
      await cards.reload();
    } catch (e) {
      setPayError(e instanceof Error ? e.message : 'Could not add a card.');
    } finally {
      setCardBusy(null);
    }
  }, [api, patientId, cards]);

  const chooseAutopay = useCallback(
    (card: SavedCard) => {
      if (!patientId) return;
      Alert.alert('Pay invoices automatically?', autopayConsent(cards.data?.practiceName, card), [
        { text: 'Not now', style: 'cancel' },
        {
          text: 'I agree',
          onPress: async () => {
            setCardBusy(card.id);
            setPayError(null);
            try {
              await api.enableAutopay(patientId, card.id);
              await cards.reload();
            } catch (e) {
              setPayError(e instanceof Error ? e.message : 'Could not turn on automatic payment.');
            } finally {
              setCardBusy(null);
            }
          },
        },
      ]);
    },
    [api, patientId, cards]
  );

  const stopAutopay = useCallback(async () => {
    if (!patientId) return;
    setCardBusy('autopay');
    setPayError(null);
    try {
      await api.disableAutopay(patientId);
      await cards.reload();
    } catch (e) {
      setPayError(e instanceof Error ? e.message : 'Could not turn off automatic payment.');
    } finally {
      setCardBusy(null);
    }
  }, [api, patientId, cards]);

  const removeCard = useCallback(
    (card: SavedCard) => {
      if (!patientId) return;
      Alert.alert('Remove this card?', `${cardLabel(card)} will no longer be kept by your practice.`, [
        { text: 'Keep', style: 'cancel' },
        {
          text: 'Remove',
          style: 'destructive',
          onPress: async () => {
            setCardBusy(card.id);
            setPayError(null);
            try {
              await api.removeSavedCard(patientId, card.id);
              await cards.reload();
            } catch (e) {
              setPayError(e instanceof Error ? e.message : 'Could not remove the card.');
            } finally {
              setCardBusy(null);
            }
          },
        },
      ]);
    },
    [api, patientId, cards]
  );

  if (!actorIsPortal) {
    return (
      <EmptyState
        icon={<Receipt size={34} color={colors.textFaint} />}
        title="Billing is in the patient portal"
        hint="Sign in with your patient portal account to see and pay invoices."
      />
    );
  }

  const header = (
    <View style={styles.header}>
      <Card style={outstanding > 0 ? styles.dueCard : undefined}>
        <Text style={styles.dueLabel}>BALANCE DUE</Text>
        <Text style={styles.dueAmount} accessibilityLabel={`Balance due ${formatMoney(outstanding, currency)}`}>
          {formatMoney(outstanding, currency)}
        </Text>
        {outstanding > 0 && billing.data && !billing.data.cardPayments ? (
          <Text style={styles.dueHint}>
            Your practice does not take card payments in the app yet. Contact them to pay.
          </Text>
        ) : null}
      </Card>
      {cards.data?.enabled ? (
        <Card style={styles.docCard}>
          <Text style={styles.docTitle}>Saved cards</Text>
          <Text style={styles.meta}>
            Kept securely by Stripe for your practice. Only the last four digits are shown here.
            {autopayCardId ? ' New invoices are paid automatically on their due date; you are told each time.' : ''}
          </Text>
          {savedCards.map((c) => {
            const expired = isExpired(c);
            return (
              <View key={c.id} style={styles.cardRow}>
                <CreditCard size={18} color={colors.textSecondary} />
                <View style={styles.grow}>
                  <Text style={styles.cardName}>{cardLabel(c)}</Text>
                  <Text style={[styles.meta, expired ? styles.expired : null]}>
                    {expired ? 'Expired' : expiryLabel(c)}
                  </Text>
                  {autopayCardId === c.id ? (
                    <View style={styles.autopayRow}>
                      <Chip label="Autopay on" tone="success" />
                      <SecondaryButton
                        label="Turn off"
                        busy={cardBusy === 'autopay'}
                        disabled={cardBusy !== null && cardBusy !== 'autopay'}
                        onPress={() => void stopAutopay()}
                      />
                    </View>
                  ) : !expired ? (
                    <SecondaryButton
                      label="Use for autopay"
                      busy={cardBusy === c.id}
                      disabled={cardBusy !== null && cardBusy !== c.id}
                      onPress={() => chooseAutopay(c)}
                      style={styles.autopayBtn}
                      accessibilityHint="Lets your practice charge this card for new invoices when they are due"
                    />
                  ) : null}
                </View>
                <SecondaryButton
                  label="Remove"
                  destructive
                  busy={cardBusy === c.id}
                  disabled={cardBusy !== null && cardBusy !== c.id}
                  onPress={() => removeCard(c)}
                  accessibilityHint={`Removes ${cardLabel(c)}`}
                />
              </View>
            );
          })}
          <SecondaryButton
            label={savedCards.length ? 'Add another card' : 'Add a card'}
            icon={<Plus size={16} color={colors.accent} />}
            busy={cardBusy === 'add'}
            disabled={cardBusy !== null && cardBusy !== 'add'}
            onPress={() => void addCard()}
            style={styles.addCard}
          />
        </Card>
      ) : null}
      {patientId && !billing.error ? (
        <Card style={styles.docCard}>
          <Text style={styles.docTitle}>Statement</Text>
          <Text style={styles.meta}>Everything billed and paid this year, as a PDF.</Text>
          <DocumentActions
            doc={{ kind: 'statement', patientId }}
            label="Statement for this year"
            onError={setDocError}
          />
        </Card>
      ) : null}
      {billing.error ? <ErrorNote message={billing.error} onRetry={() => void billing.retry()} /> : null}
      {payError ? <ErrorNote message={payError} /> : null}
      {docError ? <ErrorNote message={docError} /> : null}
    </View>
  );

  if (billing.loading) {
    return (
      <View style={[styles.fill, { paddingHorizontal: gutter, paddingTop: space.lg }]}>
        <Skeleton rows={4} />
      </View>
    );
  }

  return (
    <FlatList
      style={styles.fill}
      data={invoices}
      keyExtractor={(i) => i.id}
      ListHeaderComponent={header}
      contentContainerStyle={[
        styles.list,
        { paddingHorizontal: gutter, maxWidth: maxContentWidth, alignSelf: 'center', width: '100%' },
      ]}
      refreshControl={
        <RefreshControl refreshing={billing.refreshing} onRefresh={billing.refresh} tintColor={colors.accent} />
      }
      initialNumToRender={10}
      windowSize={7}
      ListEmptyComponent={
        billing.error ? null : (
          <EmptyState
            icon={<Receipt size={34} color={colors.textFaint} />}
            title="No invoices"
            hint="Invoices from your practice will appear here."
          />
        )
      }
      renderItem={({ item }) => {
        const balance = balanceOf(item);
        const open = balance > 0.004;
        const late = open && isPastDue(item.dueDate);
        return (
          <Card style={styles.row}>
            <View style={styles.rowTop}>
              <View style={styles.grow}>
                <Text style={styles.number}>Invoice {item.invoiceNumber ?? ''}</Text>
                <Text style={styles.meta}>
                  {[
                    item.issueDate ? `Issued ${formatDate(item.issueDate)}` : null,
                    item.dueDate ? `Due ${formatDate(item.dueDate)}` : null,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </Text>
              </View>
              <Chip
                label={late ? 'overdue' : open ? humanStatus(item.status) || 'due' : 'paid'}
                tone={late ? 'danger' : open ? 'warning' : 'success'}
              />
            </View>
            <View style={styles.rowBottom}>
              <Text style={styles.amount}>
                {formatMoney(open ? balance : Number(item.totalAmount ?? 0), currency)}
                {open ? <Text style={styles.meta}>  to pay</Text> : null}
              </Text>
              {open && billing.data?.cardPayments ? (
                <PrimaryButton
                  label="Pay"
                  icon={<CreditCard size={16} color={colors.onAccent} />}
                  busy={paying === item.id}
                  disabled={paying !== null && paying !== item.id}
                  onPress={() => choosePayment(item)}
                  style={styles.payBtn}
                />
              ) : null}
            </View>
            <DocumentActions
              doc={{ kind: 'invoice', invoiceId: item.id, invoiceNumber: item.invoiceNumber }}
              label="Invoice"
              onError={setDocError}
              style={styles.docRow}
            />
            <DocumentActions
              doc={{ kind: 'superbill', invoiceId: item.id, invoiceNumber: item.invoiceNumber }}
              label="Superbill (for your insurer)"
              onError={setDocError}
              style={styles.docRow}
            />
          </Card>
        );
      }}
    />
  );
};

const useStyles = makeStyles((c, t) => StyleSheet.create({
  fill: { flex: 1, backgroundColor: c.bg },
  list: { paddingVertical: space.lg, gap: space.sm, flexGrow: 1 },
  header: { gap: space.md, marginBottom: space.sm },
  dueCard: { backgroundColor: t.warningSoft, borderColor: t.warningBorder },
  dueLabel: { ...type.xs, color: c.textSecondary, fontWeight: '700', letterSpacing: 0.6 },
  dueAmount: { ...type.display, fontSize: 28, lineHeight: 34, color: c.text, fontWeight: '700', marginTop: 4 },
  dueHint: { ...type.sm, color: c.textSecondary, marginTop: space.sm },
  row: { gap: space.md, padding: space.md },
  rowTop: { flexDirection: 'row', alignItems: 'flex-start', gap: space.md },
  rowBottom: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.md },
  grow: { flex: 1, minWidth: 0 },
  number: { ...type.md, color: c.text, fontWeight: '600' },
  meta: { ...type.sm, color: c.textSecondary, fontWeight: '400' },
  amount: { ...type.lg, color: c.text, fontWeight: '600', flexShrink: 1 },
  payBtn: { minWidth: 96 },
  docCard: { gap: space.xs },
  docTitle: { ...type.md, color: c.text, fontWeight: '600' },
  cardRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingVertical: space.xs },
  cardName: { ...type.md, color: c.text, fontWeight: '500' },
  expired: { color: c.danger },
  addCard: { alignSelf: 'flex-start', marginTop: space.xs },
  autopayRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm, marginTop: space.xs },
  autopayBtn: { alignSelf: 'flex-start', marginTop: space.xs },
  docRow: { borderTopWidth: 1, borderTopColor: c.hairline, paddingTop: space.xs },
}));
