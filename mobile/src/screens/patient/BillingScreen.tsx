import React, { useCallback, useMemo, useState } from 'react';
import { FlatList, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { CreditCard, Receipt } from 'lucide-react-native';
import * as WebBrowser from 'expo-web-browser';
import { useSession } from '@/context/SessionContext';
import { Card, Chip, EmptyState, ErrorNote, PrimaryButton, Skeleton } from '@/components/ui';
import { DocumentActions } from '@/components/DocumentActions';
import { formatDate, humanStatus, useResource } from '@/lib/useResource';
import { balanceOf, formatMoney, totalOutstanding } from '@/lib/agenda';
import { isPastDue } from '@/lib/format';
import { useLayout } from '@/lib/device';
import { space, type } from '@/theme/tokens';
import { makeStyles, useTheme } from '@/theme';
import type { PatientInvoice, PatientInvoices } from '@/lib/api';

/**
 * The patient's invoices and a way to pay them.
 *
 * Payment is the practice's hosted Stripe checkout, opened in the system
 * browser sheet (SFSafariViewController / Custom Tabs). The card number is
 * typed on Stripe's page and never touches this app, which is both the safe
 * design and the one the app stores accept for paying a real-world service.
 * When the sheet closes the list is re-read, because only the server knows
 * whether the payment went through.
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
        await billing.reload();
      } catch (e) {
        setPayError(e instanceof Error ? e.message : 'Could not start the payment.');
      } finally {
        setPaying(null);
      }
    },
    [api, patientId, billing]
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
                  onPress={() => void pay(item)}
                  style={styles.payBtn}
                />
              ) : null}
            </View>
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
  docRow: { borderTopWidth: 1, borderTopColor: c.hairline, paddingTop: space.xs },
}));
