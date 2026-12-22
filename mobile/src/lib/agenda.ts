/**
 * Rules for the two landing screens (patient Home, staff Today) that decide
 * what is "next", what can be joined, cancelled or paid. Pure and unit tested
 * (tests/agenda.test.mjs): these are the decisions a person acts on, so they
 * are kept out of the screens where they could only be checked by eye.
 */

import { timeOf } from './time.ts';

export interface AgendaItem {
  id: string;
  status: string | null;
  start_time: string;
  end_time?: string | null;
  meeting_url?: string | null;
}

/** Statuses that mean the visit is not going to happen, or already has. */
const CLOSED = /^(cancelled|canceled|completed|no_show|no-show)$/i;

export const isClosed = (status: string | null | undefined): boolean => CLOSED.test(String(status ?? ''));

/** End of a visit, falling back to 30 minutes after its start when the row has none. */
const endOf = (item: AgendaItem): number => {
  const end = timeOf(item.end_time ?? '');
  if (!Number.isNaN(end)) return end;
  return timeOf(item.start_time) + 30 * 60_000;
};

/**
 * The visit a person should be thinking about now: one in progress, else the
 * soonest still to start. Closed visits never count.
 */
export const nextVisit = <T extends AgendaItem>(items: readonly T[], now = Date.now()): T | undefined =>
  items
    .filter((a) => !isClosed(a.status) && !Number.isNaN(timeOf(a.start_time)) && endOf(a) > now)
    .sort((a, b) => timeOf(a.start_time) - timeOf(b.start_time))[0];

/** Minutes before the start that the Join button appears. */
export const JOIN_EARLY_MINUTES = 15;

/**
 * Whether "Join" should be offered. From 15 minutes before the start until
 * the scheduled end: earlier and people sit in an empty room wondering if
 * they have the wrong link; later and the link is usually dead.
 */
export const isJoinable = (item: AgendaItem, now = Date.now()): boolean => {
  if (!item.meeting_url || isClosed(item.status)) return false;
  const start = timeOf(item.start_time);
  if (Number.isNaN(start)) return false;
  return now >= start - JOIN_EARLY_MINUTES * 60_000 && now <= endOf(item);
};

/**
 * Whether the patient may cancel from the app: only a future visit that is
 * still open, never one that has started or a closed one. The server applies
 * the practice's own rules (notice period, online cancellation) on top.
 */
export const canPatientCancel = (item: AgendaItem, now = Date.now()): boolean => {
  if (isClosed(item.status) || /^in[_-]progress$/i.test(String(item.status ?? ''))) return false;
  const start = timeOf(item.start_time);
  return !Number.isNaN(start) && start > now;
};

/** Said in the confirmation before a patient cancels; the server decides whether a fee applies. */
export const CANCEL_FEE_WARNING =
  'If it is inside your practice’s notice period, a late-cancellation fee may be added to your account.';

/** The fee part of `POST …/appointments/:id/cancel`'s answer. */
export interface CancellationFee {
  amount: number | string;
  invoiceId?: string | null;
  invoiceNumber?: string | null;
  currency?: string | null;
}

/**
 * What to tell the patient after a cancellation: that it is done, and when the
 * server raised a late-cancellation fee, how much and where to pay it.
 */
export const cancelledMessage = (fee: CancellationFee | null | undefined, currency?: string | null): string => {
  const amount = Number(fee?.amount);
  if (!fee || !Number.isFinite(amount) || amount <= 0) return 'Appointment cancelled.';
  const money = formatMoney(amount, fee.currency ?? currency);
  const invoice = fee.invoiceNumber ? ` (invoice ${fee.invoiceNumber})` : '';
  return `Appointment cancelled. A late-cancellation fee of ${money} was added to your account${invoice}. You can pay it in More → Billing.`;
};

/** "in 40 minutes" reads better than a timestamp for something imminent. */
export const relativeTo = (iso: string, now = Date.now()): string => {
  const minutes = Math.round((timeOf(iso) - now) / 60_000);
  if (Number.isNaN(minutes)) return '';
  if (minutes <= 0) return 'now';
  if (minutes < 60) return `in ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `in ${hours} ${hours === 1 ? 'hour' : 'hours'}`;
  const days = Math.round(hours / 24);
  return `in ${days} ${days === 1 ? 'day' : 'days'}`;
};

export const greetingFor = (now: Date): string => {
  const hour = now.getHours();
  if (hour < 12) return 'Good morning';
  if (hour < 18) return 'Good afternoon';
  return 'Good evening';
};

/** Counts for the staff Today header: booked, still to come, done. */
export const daySummary = (items: readonly AgendaItem[], now = Date.now()) => {
  let remaining = 0;
  let done = 0;
  let cancelled = 0;
  for (const a of items) {
    const s = String(a.status ?? '').toLowerCase();
    if (s === 'cancelled' || s === 'canceled') cancelled += 1;
    else if (s === 'completed') done += 1;
    else if (endOf(a) > now) remaining += 1;
  }
  return { booked: items.length - cancelled, remaining, done };
};

/**
 * The next status a clinician can move a visit to from the app, or null.
 * Only the forward steps of a normal visit: no-show and cancel can carry fees
 * (services/appointmentFees.js), so they stay on the web where the policy is
 * shown alongside them.
 */
export const nextStatusStep = (
  status: string | null | undefined
): { status: 'in_progress' | 'completed'; label: string } | null => {
  const s = String(status ?? 'scheduled').toLowerCase();
  if (s === 'scheduled' || s === 'confirmed' || s === '') return { status: 'in_progress', label: 'Start visit' };
  if (s === 'in_progress' || s === 'in-progress') return { status: 'completed', label: 'Complete' };
  return null;
};

// ── Invoices ────────────────────────────────────────────────────────────────

export interface InvoiceLike {
  id: string;
  status: string | null;
  balanceDue: number | string | null;
  dueDate?: string | null;
}

export const balanceOf = (invoice: InvoiceLike): number => {
  const n = Number(invoice.balanceDue ?? 0);
  return Number.isFinite(n) ? n : 0;
};

/** Invoices with something left to pay, oldest due date first. */
export const unpaidInvoices = <T extends InvoiceLike>(invoices: readonly T[]): T[] =>
  invoices
    .filter((i) => balanceOf(i) > 0.004 && !/^(paid|void|cancelled|canceled|draft|refunded)$/i.test(String(i.status ?? '')))
    .sort((a, b) => {
      const at = timeOf(a.dueDate ?? '');
      const bt = timeOf(b.dueDate ?? '');
      return (Number.isNaN(at) ? Infinity : at) - (Number.isNaN(bt) ? Infinity : bt);
    });

export const totalOutstanding = (invoices: readonly InvoiceLike[]): number =>
  Math.round(unpaidInvoices(invoices).reduce((sum, i) => sum + balanceOf(i), 0) * 100) / 100;

/**
 * Money in the practice's currency. Falls back to a plain two-decimal number
 * when the currency code is missing or the platform's Intl lacks it.
 */
export const formatMoney = (amount: number, currency: string | null | undefined): string => {
  if (currency) {
    try {
      return new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(amount);
    } catch {
      /* fall through */
    }
  }
  return amount.toFixed(2);
};
