/**
 * Staff recording of payments taken at the desk or by bank (cash, cheque,
 * bank transfer, other) against an invoice. Pure and unit tested
 * (tests/payments.test.mjs).
 *
 * The routes follow Accounts → Payments in Roles & Permissions: viewing for
 * most staff, recording for admin and billing manager by default, voiding for
 * admin. A practice can change those grants, so the role checks here only hide
 * buttons; the server decides, and its 403 is shown as written.
 */

import { can, type Role } from './permissions.ts';

/** A row from `GET /billing/invoices` (camelCased by the server; numerics may be strings). */
export interface StaffInvoice {
  id: string;
  invoiceNumber: string;
  patientId?: string | null;
  patientName?: string | null;
  providerName?: string | null;
  status: string;
  issueDate?: string | null;
  dueDate?: string | null;
  totalAmount: number | string | null;
  amountPaid: number | string | null;
  balanceDue: number | string | null;
}

export interface InvoicePaymentSummary {
  id: string;
  invoiceNumber: string;
  status: string;
  totalAmount: number;
  amountPaid: number;
  balanceDue: number;
}

export interface PaymentRow {
  id: string;
  paymentNumber: string | null;
  amount: number;
  /** 'cash' | 'cheque' | 'bank_transfer' | 'other', or a card method from Stripe. */
  method: string;
  receivedOn: string | null;
  reference: string | null;
  notes: string | null;
  status: string;
  manual: boolean;
  voidedAt: string | null;
  voidReason: string | null;
  recordedBy: string | null;
}

export interface InvoicePayments {
  invoice: InvoicePaymentSummary;
  payments: PaymentRow[];
}

export type ManualMethod = 'cash' | 'cheque' | 'bank_transfer' | 'other';

export const MANUAL_METHODS: { value: ManualMethod; label: string }[] = [
  { value: 'cash', label: 'Cash' },
  { value: 'cheque', label: 'Cheque' },
  { value: 'bank_transfer', label: 'Bank transfer' },
  { value: 'other', label: 'Other' },
];

/** Body of `POST /billing/invoices/:id/payments`. */
export interface ManualPaymentInput {
  method: ManualMethod;
  amount: number;
  reference?: string;
  received_on?: string;
  notes?: string;
}

/**
 * The server's default grants (utils/permissionRegistry.js) give a nurse no
 * Accounts access, although the web's role table shows it; follow the server.
 */
export const canViewPayments = (role: Role | undefined): boolean =>
  role !== 'nurse' && can(role, 'accounts', 'view');
export const canRecordPayments = (role: Role | undefined): boolean => can(role, 'accounts', 'create');
/** Voiding needs the delete grant, which by default only an admin holds. */
export const canVoidPayments = (role: Role | undefined): boolean => role === 'admin';

const CLOSED = ['paid', 'cancelled', 'canceled', 'void', 'voided', 'refunded'];

export const isClosedInvoice = (status: string | null | undefined): boolean =>
  CLOSED.includes(String(status ?? '').toLowerCase());

export const num = (v: number | string | null | undefined): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

export const methodLabel = (method: string | null | undefined): string => {
  const m = String(method ?? '').toLowerCase();
  const manual = MANUAL_METHODS.find((x) => x.value === m || (m === 'check' && x.value === 'cheque'));
  if (manual) return manual.label;
  if (m.includes('card') || m === 'stripe') return 'Card';
  return m ? m.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase()) : 'Payment';
};

/** A manual payment that is still in force may be voided; card payments are refunded in Stripe. */
export const isVoidable = (p: PaymentRow): boolean => p.manual && p.status === 'completed' && !p.voidedAt;

export type InvoiceFilter = 'open' | 'all';

/** Open invoices (a balance and not closed) or all; matched on number or patient name. */
export const filterInvoices = <T extends StaffInvoice>(rows: readonly T[], filter: InvoiceFilter, query = ''): T[] => {
  const q = query.trim().toLowerCase();
  return rows.filter((r) => {
    if (filter === 'open' && (isClosedInvoice(r.status) || r.status === 'draft' || num(r.balanceDue) <= 0)) return false;
    if (!q) return true;
    return [r.invoiceNumber, r.patientName].some((v) => String(v ?? '').toLowerCase().includes(q));
  });
};

export interface PaymentDraft {
  method: ManualMethod;
  amount: string;
  reference: string;
  receivedOn: string;
  notes: string;
}

export const blankPaymentDraft = (balanceDue: number, today: string): PaymentDraft => ({
  method: 'cash',
  amount: balanceDue > 0 ? balanceDue.toFixed(2) : '',
  reference: '',
  receivedOn: today,
  notes: '',
});

/** Reads "12,50" as well as "12.50": a comma decimal is the norm in much of the world. */
export const parseAmount = (text: string): number => {
  const cleaned = String(text ?? '').trim().replace(/\s/g, '').replace(',', '.');
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return NaN;
  return Number(cleaned);
};

/**
 * The same checks the server makes, so the common mistakes are caught before
 * a round trip. The server still has the last word.
 */
export const paymentProblem = (
  d: PaymentDraft,
  balanceDue: number,
  today: string,
): { field: 'amount' | 'reference' | 'received_on'; message: string } | null => {
  const amount = parseAmount(d.amount);
  if (!(amount > 0)) return { field: 'amount', message: 'Enter an amount more than zero, like 40.00.' };
  if (amount > balanceDue + 0.005) {
    return { field: 'amount', message: `The amount is more than the balance due (${balanceDue.toFixed(2)}).` };
  }
  if (d.method === 'cheque' && !d.reference.trim()) {
    return { field: 'reference', message: 'Enter the cheque number as the reference.' };
  }
  if (d.receivedOn && !/^\d{4}-\d{2}-\d{2}$/.test(d.receivedOn)) {
    return { field: 'received_on', message: 'The date received must be YYYY-MM-DD.' };
  }
  if (d.receivedOn && d.receivedOn > today) {
    return { field: 'received_on', message: 'The date received cannot be in the future.' };
  }
  return null;
};

export const paymentBody = (d: PaymentDraft): ManualPaymentInput => ({
  method: d.method,
  amount: parseAmount(d.amount),
  ...(d.reference.trim() ? { reference: d.reference.trim() } : {}),
  ...(d.receivedOn ? { received_on: d.receivedOn } : {}),
  ...(d.notes.trim() ? { notes: d.notes.trim() } : {}),
});

/** Folds a record or void answer into what is on screen: new invoice totals, the payment replaced or added first. */
export const applyPaymentResult = (
  current: InvoicePayments | null,
  out: { payment: PaymentRow; invoice: InvoicePaymentSummary },
): InvoicePayments => ({
  invoice: out.invoice,
  payments: [out.payment, ...(current?.payments ?? []).filter((p) => p.id !== out.payment.id)],
});

/** The list row after a change, so the invoice list matches without a reload. */
export const withTotals = <T extends StaffInvoice>(row: T, inv: InvoicePaymentSummary): T => ({
  ...row,
  status: inv.status,
  amountPaid: inv.amountPaid,
  balanceDue: inv.balanceDue,
});
