import React, { useCallback, useMemo, useState } from 'react';
import {
  Alert, FlatList, Modal, Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Banknote, CreditCard, Receipt, Search, X } from 'lucide-react-native';
import { useSession } from '@/context/SessionContext';
import {
  Card, Chip, EmptyState, ErrorNote, Field, PrimaryButton, SecondaryButton, SectionLabel, Segmented, Skeleton,
} from '@/components/ui';
import type { ChipTone } from '@/components/ui';
import { DocumentActions } from '@/components/DocumentActions';
import { CardReaderPanel } from '@/components/CardReaderPanel';
import { formatDate, humanStatus, useResource } from '@/lib/useResource';
import { useLayout } from '@/lib/device';
import { localDay } from '@/lib/time';
import {
  MANUAL_METHODS, applyPaymentResult, blankPaymentDraft, canRecordPayments, canVoidPayments, filterInvoices,
  isClosedInvoice, isVoidable, methodLabel, num, paymentBody, paymentProblem, withTotals,
  type InvoiceFilter, type InvoicePayments, type PaymentDraft, type PaymentRow, type StaffInvoice,
} from '@/lib/payments';
import { radius, space, type } from '@/theme/tokens';
import { makeStyles, useTheme } from '@/theme';

const money = (v: number | string | null | undefined): string =>
  num(v).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const statusTone = (status: string): ChipTone => {
  const s = status.toLowerCase();
  if (s === 'paid') return 'success';
  if (s === 'overdue') return 'danger';
  if (s === 'partially_paid' || s === 'sent') return 'warning';
  return 'neutral';
};

/**
 * Invoices and the payments on them, for staff with Accounts → Payments.
 * Recording cash, cheque, bank transfer or other is for admin and billing
 * manager by default; voiding a manual payment is for an admin. Card payments
 * come from Stripe and are refunded there, not here.
 */
export const StaffInvoicesScreen: React.FC = () => {
  const { colors } = useTheme();
  const styles = useStyles();
  const { api } = useSession();
  const { gutter } = useLayout();
  const [filter, setFilter] = useState<InvoiceFilter>('open');
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState<StaffInvoice | null>(null);

  const invoices = useResource<StaffInvoice[]>(() => api.listStaffInvoices(), [api]);
  const rows = useMemo(() => filterInvoices(invoices.data ?? [], filter, query), [invoices.data, filter, query]);

  const onChanged = useCallback(
    (id: string, inv: InvoicePayments['invoice']) =>
      invoices.set((invoices.data ?? []).map((r) => (r.id === id ? withTotals(r, inv) : r))),
    [invoices]
  );

  return (
    <View style={styles.fill}>
      <View style={[styles.head, { paddingHorizontal: gutter }]}>
        <Segmented
          options={[{ value: 'open', label: 'Balance due' }, { value: 'all', label: 'All' }]}
          value={filter}
          onChange={setFilter}
        />
        <View style={styles.search}>
          <Search size={16} color={colors.textMuted} />
          <TextInput
            value={query}
            onChangeText={setQuery}
            placeholder="Invoice number or patient"
            placeholderTextColor={colors.textMuted}
            accessibilityLabel="Search invoices"
            style={styles.searchInput}
            autoCorrect={false}
          />
        </View>
      </View>
      {invoices.error ? (
        <View style={{ paddingHorizontal: gutter }}>
          <ErrorNote message={invoices.error} onRetry={() => void invoices.retry()} />
        </View>
      ) : null}
      {invoices.loading ? (
        <View style={{ paddingHorizontal: gutter }}><Skeleton rows={4} /></View>
      ) : (
        <FlatList
          data={rows}
          keyExtractor={(r) => r.id}
          contentContainerStyle={[styles.list, { paddingHorizontal: gutter }]}
          refreshControl={
            <RefreshControl refreshing={invoices.refreshing} onRefresh={invoices.refresh} tintColor={colors.accent} />
          }
          ListEmptyComponent={
            invoices.error ? null : (
              <EmptyState
                icon={<Receipt size={34} color={colors.textFaint} />}
                title={filter === 'open' ? 'Nothing owed' : 'No invoices'}
                hint={query ? 'No invoice matches that search.' : undefined}
              />
            )
          }
          renderItem={({ item }) => (
            <Pressable
              onPress={() => setOpen(item)}
              accessibilityRole="button"
              accessibilityLabel={`Invoice ${item.invoiceNumber}, ${item.patientName ?? ''}, balance ${money(item.balanceDue)}`}
            >
              {({ pressed }) => (
                <Card style={[styles.row, pressed && styles.pressed]}>
                  <View style={styles.grow}>
                    <Text style={styles.title}>{item.invoiceNumber}</Text>
                    <Text style={styles.meta} numberOfLines={1}>
                      {[item.patientName, item.issueDate ? formatDate(item.issueDate) : null].filter(Boolean).join(' · ')}
                    </Text>
                  </View>
                  <View style={styles.right}>
                    <Text style={styles.amount}>{money(item.balanceDue)}</Text>
                    <Chip label={humanStatus(item.status)} tone={statusTone(item.status)} />
                  </View>
                </Card>
              )}
            </Pressable>
          )}
        />
      )}
      <PaymentsSheet invoice={open} onClose={() => setOpen(null)} onChanged={onChanged} />
    </View>
  );
};

const PaymentsSheet: React.FC<{
  invoice: StaffInvoice | null;
  onClose: () => void;
  onChanged: (id: string, inv: InvoicePayments['invoice']) => void;
}> = ({ invoice, onClose, onChanged }) => {
  const { colors } = useTheme();
  const styles = useStyles();
  const { api, account } = useSession();
  const role = account?.role;
  const today = localDay(new Date());
  const [data, setData] = useState<InvoicePayments | null>(null);
  const [draft, setDraft] = useState<PaymentDraft | null>(null);
  const [problem, setProblem] = useState<{ field?: string; message: string } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [voiding, setVoiding] = useState<{ id: string; reason: string } | null>(null);
  const [docError, setDocError] = useState<string | null>(null);
  const [reading, setReading] = useState(false);

  const loaded = useResource<InvoicePayments | null>(
    () => (invoice ? api.getInvoicePayments(invoice.id) : Promise.resolve(null)),
    [api, invoice?.id]
  );
  const current = data && data.invoice.id === invoice?.id ? data : loaded.data;
  const inv = current?.invoice ?? (invoice
    ? { id: invoice.id, invoiceNumber: invoice.invoiceNumber, status: invoice.status,
        totalAmount: num(invoice.totalAmount), amountPaid: num(invoice.amountPaid), balanceDue: num(invoice.balanceDue) }
    : null);
  const closed = inv ? isClosedInvoice(inv.status) || inv.status === 'draft' : true;

  const close = useCallback(() => {
    setData(null);
    setDraft(null);
    setProblem(null);
    setNotice(null);
    setVoiding(null);
    setDocError(null);
    setReading(false);
    onClose();
  }, [onClose]);

  const applied = useCallback(
    (out: { payment: PaymentRow; invoice: InvoicePayments['invoice'] }) => {
      setData(applyPaymentResult(current ?? null, out));
      if (invoice) onChanged(invoice.id, out.invoice);
    },
    [current, invoice, onChanged]
  );

  const submit = useCallback(async () => {
    if (!invoice || !draft || !inv) return;
    const p = paymentProblem(draft, inv.balanceDue, today);
    if (p) {
      setProblem(p);
      return;
    }
    setBusy(true);
    setProblem(null);
    try {
      const out = await api.recordInvoicePayment(invoice.id, paymentBody(draft));
      applied(out);
      setDraft(null);
      setNotice(`Payment ${out.payment.paymentNumber ?? ''} recorded.`.replace('  ', ' '));
    } catch (e) {
      const field = (e as { body?: { field?: string } }).body?.field;
      setProblem({ field, message: e instanceof Error ? e.message : 'Could not record the payment.' });
    } finally {
      setBusy(false);
    }
  }, [api, invoice, draft, inv, today, applied]);

  const confirmVoid = useCallback(async () => {
    if (!invoice || !voiding || !voiding.reason.trim()) return;
    setBusy(true);
    setProblem(null);
    try {
      const out = await api.voidInvoicePayment(invoice.id, voiding.id, voiding.reason.trim());
      applied(out);
      setVoiding(null);
      setNotice('Payment voided.');
    } catch (e) {
      setProblem({ message: e instanceof Error ? e.message : 'Could not void the payment.' });
    } finally {
      setBusy(false);
    }
  }, [api, invoice, voiding, applied]);

  // A reader payment is recorded by the server; re-read the invoice and its payments.
  const readerPaid = useCallback(async () => {
    if (!invoice) return;
    try {
      const fresh = await api.getInvoicePayments(invoice.id);
      setData(fresh);
      onChanged(invoice.id, fresh.invoice);
      setNotice('Card payment taken on the reader and recorded.');
    } catch {
      void loaded.reload();
    }
  }, [api, invoice, onChanged, loaded]);

  const set = (patch: Partial<PaymentDraft>) => setDraft((d) => (d ? { ...d, ...patch } : d));
  const fieldError = (f: string) => (problem?.field === f ? problem.message : undefined);

  return (
    <Modal visible={invoice !== null} animationType="slide" presentationStyle="pageSheet" onRequestClose={close}>
      <SafeAreaView style={styles.fill} edges={['top', 'bottom']}>
        <View style={styles.sheetHeader}>
          <Text style={styles.heading} accessibilityRole="header">
            {invoice ? `Invoice ${invoice.invoiceNumber}` : 'Invoice'}
          </Text>
          <Pressable onPress={close} accessibilityRole="button" accessibilityLabel="Close" hitSlop={10} style={styles.close}>
            <X size={22} color={colors.textStrong} />
          </Pressable>
        </View>
        {invoice && inv ? (
          <ScrollView contentContainerStyle={styles.sheet} keyboardShouldPersistTaps="handled">
            <Card style={styles.summary}>
              <Text style={styles.meta}>{invoice.patientName ?? 'Patient'}</Text>
              <View style={styles.totals}>
                <Total label="Total" value={money(inv.totalAmount)} />
                <Total label="Paid" value={money(inv.amountPaid)} />
                <Total label="Balance due" value={money(inv.balanceDue)} strong />
              </View>
              <View style={styles.summaryFoot}>
                <Chip label={humanStatus(inv.status)} tone={statusTone(inv.status)} />
                <DocumentActions
                  doc={{ kind: 'invoice', invoiceId: invoice.id, invoiceNumber: invoice.invoiceNumber }}
                  label=""
                  onError={setDocError}
                />
              </View>
              <DocumentActions
                doc={{ kind: 'superbill', invoiceId: invoice.id, invoiceNumber: invoice.invoiceNumber }}
                label="Superbill (for the patient's insurer)"
                onError={setDocError}
              />
              {docError ? <Text style={styles.errorText}>{docError}</Text> : null}
            </Card>

            {notice ? <Text style={styles.notice} accessibilityLiveRegion="polite">{notice}</Text> : null}
            {problem && !draft ? <ErrorNote message={problem.message} /> : null}

            {reading ? (
              <CardReaderPanel
                invoiceId={invoice.id}
                balanceDue={inv.balanceDue}
                money={(v) => money(v)}
                onPaid={() => void readerPaid()}
                onClose={() => setReading(false)}
              />
            ) : draft ? (
              <Card style={styles.form}>
                <Text style={styles.formTitle}>Record a payment</Text>
                <View style={styles.methods}>
                  {MANUAL_METHODS.map((m) => {
                    const on = draft.method === m.value;
                    return (
                      <Pressable
                        key={m.value}
                        onPress={() => set({ method: m.value })}
                        accessibilityRole="radio"
                        accessibilityState={{ selected: on }}
                        style={[styles.pill, on && styles.pillOn]}
                      >
                        <Text style={[styles.pillLabel, on && styles.onAccent]}>{m.label}</Text>
                      </Pressable>
                    );
                  })}
                </View>
                <Field
                  label="Amount"
                  value={draft.amount}
                  onChangeText={(amount) => set({ amount })}
                  keyboardType="decimal-pad"
                  hint={fieldError('amount') ?? `Balance due ${money(inv.balanceDue)}`}
                />
                <Field
                  label={draft.method === 'cheque' ? 'Cheque number' : 'Reference (optional)'}
                  value={draft.reference}
                  onChangeText={(reference) => set({ reference })}
                  autoCapitalize="characters"
                  hint={fieldError('reference')}
                />
                <Field
                  label="Date received"
                  value={draft.receivedOn}
                  onChangeText={(receivedOn) => set({ receivedOn })}
                  placeholder="YYYY-MM-DD"
                  hint={fieldError('received_on')}
                />
                <Field
                  label="Notes (optional)"
                  value={draft.notes}
                  onChangeText={(notes) => set({ notes })}
                  multiline
                />
                {problem && !['amount', 'reference', 'received_on'].includes(problem.field ?? '') ? (
                  <ErrorNote message={problem.message} />
                ) : null}
                <PrimaryButton label="Record payment" onPress={() => void submit()} busy={busy} />
                <SecondaryButton label="Cancel" onPress={() => { setDraft(null); setProblem(null); }} />
              </Card>
            ) : canRecordPayments(role) && !closed ? (
              <View style={styles.actions}>
                <PrimaryButton
                  label="Take card payment"
                  icon={<CreditCard size={18} color={colors.onAccent} />}
                  onPress={() => {
                    setNotice(null);
                    setProblem(null);
                    setReading(true);
                  }}
                />
                <SecondaryButton
                  label="Record cash, cheque or transfer"
                  icon={<Banknote size={18} color={colors.accent} />}
                  onPress={() => {
                    setNotice(null);
                    setProblem(null);
                    setDraft(blankPaymentDraft(inv.balanceDue, today));
                  }}
                />
              </View>
            ) : null}

            <SectionLabel>Payments</SectionLabel>
            {loaded.loading && !current ? (
              <Skeleton rows={2} />
            ) : loaded.error ? (
              <ErrorNote message={loaded.error} onRetry={() => void loaded.retry()} />
            ) : (current?.payments ?? []).length === 0 ? (
              <Text style={styles.meta}>No payments on this invoice yet.</Text>
            ) : (
              (current?.payments ?? []).map((p) => (
                <Card key={p.id} style={styles.payment}>
                  <View style={styles.paymentTop}>
                    <View style={styles.grow}>
                      <Text style={[styles.title, p.voidedAt && styles.struck]}>
                        {money(p.amount)} · {methodLabel(p.method)}
                      </Text>
                      <Text style={styles.meta}>
                        {[p.receivedOn ? formatDate(p.receivedOn) : null, p.reference, p.recordedBy].filter(Boolean).join(' · ')}
                      </Text>
                      {p.voidedAt ? (
                        <Text style={styles.voided}>Voided{p.voidReason ? `: ${p.voidReason}` : ''}</Text>
                      ) : null}
                    </View>
                    {canVoidPayments(role) && isVoidable(p) && voiding?.id !== p.id ? (
                      <Pressable
                        onPress={() => setVoiding({ id: p.id, reason: '' })}
                        accessibilityRole="button"
                        accessibilityLabel={`Void payment ${p.paymentNumber ?? ''}`}
                        style={styles.voidBtn}
                      >
                        <Text style={styles.voidLabel}>Void</Text>
                      </Pressable>
                    ) : null}
                  </View>
                  {voiding?.id === p.id ? (
                    <View style={styles.voidForm}>
                      <Field
                        label="Reason for voiding"
                        value={voiding.reason}
                        onChangeText={(reason) => setVoiding({ id: p.id, reason })}
                        placeholder="Recorded twice, wrong invoice…"
                      />
                      <View style={styles.voidActions}>
                        <SecondaryButton label="Keep" onPress={() => setVoiding(null)} style={styles.grow} />
                        <SecondaryButton
                          label="Void payment"
                          destructive
                          busy={busy}
                          disabled={!voiding.reason.trim()}
                          onPress={() =>
                            Alert.alert('Void this payment?', 'The invoice balance goes back up. This is recorded in the audit log.', [
                              { text: 'Keep it', style: 'cancel' },
                              { text: 'Void', style: 'destructive', onPress: () => void confirmVoid() },
                            ])
                          }
                          style={styles.grow}
                        />
                      </View>
                    </View>
                  ) : null}
                </Card>
              ))
            )}
            {(current?.payments ?? []).some((p) => !p.manual) ? (
              <Text style={styles.hint}>Card payments are refunded in Stripe, not voided here.</Text>
            ) : null}
          </ScrollView>
        ) : null}
      </SafeAreaView>
    </Modal>
  );
};

const Total: React.FC<{ label: string; value: string; strong?: boolean }> = ({ label, value, strong }) => {
  const styles = useStyles();
  return (
    <View style={styles.total}>
      <Text style={[styles.totalValue, strong && styles.totalStrong]}>{value}</Text>
      <Text style={styles.totalLabel}>{label}</Text>
    </View>
  );
};

const useStyles = makeStyles((c) => StyleSheet.create({
  fill: { flex: 1, backgroundColor: c.bg },
  head: { paddingTop: space.md, paddingBottom: space.sm, gap: space.sm },
  search: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    minHeight: 44,
    paddingHorizontal: space.md,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: c.borderStrong,
    backgroundColor: c.surface,
  },
  searchInput: { flex: 1, ...type.base, color: c.text, paddingVertical: space.sm },
  list: { paddingVertical: space.sm, gap: space.sm, flexGrow: 1 },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.md },
  pressed: { opacity: 0.7 },
  grow: { flex: 1, minWidth: 0 },
  right: { alignItems: 'flex-end', gap: 6 },
  title: { ...type.md, color: c.text, fontWeight: '600' },
  meta: { ...type.sm, color: c.textSecondary, marginTop: 2 },
  amount: { ...type.md, color: c.text, fontWeight: '700' },
  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
    borderBottomWidth: 1,
    borderBottomColor: c.hairline,
  },
  heading: { ...type.lg, color: c.text, fontWeight: '700' },
  close: { minWidth: 44, minHeight: 44, alignItems: 'flex-end', justifyContent: 'center' },
  sheet: { padding: space.lg, gap: space.sm, paddingBottom: space.xl * 2 },
  summary: { gap: space.sm },
  totals: { flexDirection: 'row', gap: space.sm },
  total: { flex: 1 },
  totalValue: { ...type.md, color: c.text, fontWeight: '600' },
  totalStrong: { fontWeight: '800' },
  totalLabel: { ...type.xs, color: c.textMuted, marginTop: 2 },
  summaryFoot: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.sm },
  errorText: { ...type.xs, color: c.danger },
  notice: { ...type.sm, color: c.successText },
  form: { gap: space.sm },
  formTitle: { ...type.md, color: c.text, fontWeight: '700' },
  methods: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  pill: {
    minHeight: 36,
    justifyContent: 'center',
    paddingHorizontal: space.md,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: c.borderStrong,
  },
  pillOn: { backgroundColor: c.accentFrom, borderColor: c.accentFrom },
  pillLabel: { ...type.sm, color: c.textSecondary, fontWeight: '600' },
  onAccent: { color: c.onAccent },
  payment: { gap: space.sm, padding: space.md },
  paymentTop: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  struck: { textDecorationLine: 'line-through', color: c.textMuted },
  voided: { ...type.xs, color: c.danger, marginTop: 2 },
  voidBtn: {
    minHeight: 40,
    minWidth: 60,
    paddingHorizontal: space.sm,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: c.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  voidLabel: { ...type.sm, color: c.danger, fontWeight: '600' },
  voidForm: { gap: space.sm },
  voidActions: { flexDirection: 'row', gap: space.sm },
  hint: { ...type.xs, color: c.textMuted },
  actions: { gap: space.sm },
}));
