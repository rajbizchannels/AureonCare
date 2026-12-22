/**
 * Formatting shared by the clinical screens. Free of React Native, so node
 * tests it directly (tests/format.test.mjs); useResource.ts re-exports it.
 */
import { timeOf, toDate } from './time.ts';

export const formatDate = (iso: string | null | undefined): string => {
  const date = toDate(iso);
  if (!date) return '';
  return date.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
};

export const formatTime = (iso: string | null | undefined): string => {
  const date = toDate(iso);
  if (!date) return '';
  return date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
};

export const fullName = (
  first: string | null | undefined,
  last: string | null | undefined,
  fallback = 'Unknown'
): string => [first, last].filter(Boolean).join(' ') || fallback;

export const isUpcoming = (iso: string): boolean => timeOf(iso) >= Date.now();

/**
 * `checked_in` → `checked in`.
 *
 * Status columns are snake_case because that is how they are stored and
 * compared; a chip is read by a person. Doing this at each call site is how
 * nine of them ended up printing the raw value.
 */
export const humanStatus = (value: string | null | undefined): string =>
  (value ?? '').replace(/_/g, ' ');

/**
 * A due DATE as the calendar day it names, at local midnight — whether it arrives as
 * "2026-11-22" or the older "2026-11-22T00:00:00.000Z". Read as an instant, UTC midnight is the
 * previous evening west of UTC, and every task due today showed as overdue there.
 */
const calendarDayOf = (due: string | null | undefined): Date | null => {
  if (!due) return null;
  const day = /^\d{4}-\d{2}-\d{2}/.exec(due);
  return toDate(day ? day[0] : due);
};

/**
 * Is this due date in the past?
 *
 * Compared by calendar day, not by instant. `due_date` is a DATE column, so
 * it arrives as midnight — comparing it to `Date.now()` made every task due
 * *today* read as overdue from one minute past midnight, which is both wrong
 * and the most alarming way to be wrong on a screen that paints overdue rows
 * red.
 */
export const isPastDue = (due: string | null | undefined): boolean => {
  const date = calendarDayOf(due);
  if (!date) return false;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const dueDay = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  return dueDay.getTime() < today.getTime();
};

/** Due today, which deserves its own word rather than silence. */
export const isDueToday = (due: string | null | undefined): boolean => {
  const date = calendarDayOf(due);
  if (!date) return false;
  const today = new Date();
  return (
    date.getFullYear() === today.getFullYear() &&
    date.getMonth() === today.getMonth() &&
    date.getDate() === today.getDate()
  );
};

/**
 * Same calendar day in the device's own timezone — which is the one the
 * person reading "Today" is standing in, even when the practice stores
 * timestamps in another.
 */
export const isToday = (iso: string | null | undefined): boolean => {
  const date = toDate(iso);
  if (!date) return false;
  const now = new Date();
  return (
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate()
  );
};
