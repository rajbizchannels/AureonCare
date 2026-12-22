/**
 * The front desk's view of the appointment waitlist (`/api/waitlist/admin/*`,
 * backend/routes/waitlist.js). Pure and unit tested (tests/waitlist.test.mjs).
 *
 * The routes are limited to admin and receptionist, so the screen is offered
 * to those roles only (`canManageWaitlist`). Removing an entry uses
 * `DELETE /waitlist/:id`, which only an admin (or the patient) may do.
 */

import type { Role } from './permissions.ts';

export type WaitlistStatus = 'active' | 'notified' | 'scheduled' | 'cancelled' | 'expired';

/** A row of `GET /waitlist/admin/all`: `SELECT w.*` plus joins, camelCased by the route. */
export interface StaffWaitlistEntry {
  id: string | number;
  patientId: string | number;
  providerId: string | number | null;
  preferredDate: string;
  preferredTimeStart: string | null;
  preferredTimeEnd: string | null;
  appointmentType: string | null;
  reason: string | null;
  priority: number | null;
  status: WaitlistStatus | string;
  notifiedAt: string | null;
  expiresAt: string | null;
  notes?: string | null;
  createdAt: string;
  patientFirstName: string | null;
  patientLastName: string | null;
  patientEmail: string | null;
  patientPhone: string | null;
  providerFirstName?: string | null;
  providerLastName?: string | null;
  providerSpecialization?: string | null;
}

export const canManageWaitlist = (role: Role | undefined): boolean => role === 'admin' || role === 'receptionist';

/** Only an admin may remove someone (the route's own rule). */
export const canRemoveFromWaitlist = (role: Role | undefined): boolean => role === 'admin';

export const WAITLIST_FILTERS: { value: WaitlistStatus | 'all'; label: string }[] = [
  { value: 'active', label: 'Waiting' },
  { value: 'notified', label: 'Offered' },
  { value: 'scheduled', label: 'Booked' },
  { value: 'all', label: 'All' },
];

const STATUS: Record<string, { label: string; tone: 'neutral' | 'accent' | 'success' | 'warning' | 'danger' }> = {
  active: { label: 'Waiting', tone: 'warning' },
  notified: { label: 'Offered', tone: 'accent' },
  scheduled: { label: 'Booked', tone: 'success' },
  cancelled: { label: 'Removed', tone: 'neutral' },
  expired: { label: 'Expired', tone: 'danger' },
};

export const waitlistStatus = (status: string | null | undefined) =>
  STATUS[String(status ?? '')] ?? { label: String(status ?? 'Unknown'), tone: 'neutral' as const };

const hhmm = (t: string | null | undefined): string | null => {
  const m = /^(\d{1,2}):(\d{2})/.exec(String(t ?? ''));
  return m ? `${m[1]!.padStart(2, '0')}:${m[2]}` : null;
};

/** "09:00–12:00", "from 14:00", "until 11:00", or null for any time. */
export function timeWindow(start: string | null | undefined, end: string | null | undefined): string | null {
  const a = hhmm(start);
  const b = hhmm(end);
  if (a && b) return `${a}–${b}`;
  if (a) return `from ${a}`;
  if (b) return `until ${b}`;
  return null;
}

const name = (first?: string | null, last?: string | null): string =>
  [first, last].map((s) => (s ?? '').trim()).filter(Boolean).join(' ');

export const patientName = (e: StaffWaitlistEntry): string => name(e.patientFirstName, e.patientLastName) || 'Patient';

/** What the patient asked for, as short phrases: time, clinician, visit type. */
export function preferences(e: StaffWaitlistEntry): string[] {
  const out: string[] = [];
  const window = timeWindow(e.preferredTimeStart, e.preferredTimeEnd);
  out.push(window ?? 'Any time');
  const provider = name(e.providerFirstName, e.providerLastName);
  out.push(provider ? `with ${provider}` : 'Any clinician');
  if (e.appointmentType) out.push(e.appointmentType);
  return out;
}

/** Waiting first by priority (highest), then longest-waiting, as the route sorts. */
export function sortWaitlist(rows: StaffWaitlistEntry[]): StaffWaitlistEntry[] {
  return [...rows].sort((a, b) => (Number(b.priority ?? 0) - Number(a.priority ?? 0)) || (Date.parse(a.createdAt) - Date.parse(b.createdAt)));
}

/** A `tel:` link, or null when the number has too few digits to dial. */
export function telUrl(phone: string | null | undefined): string | null {
  const raw = String(phone ?? '').trim();
  const plus = raw.startsWith('+') ? '+' : '';
  const digits = raw.replace(/\D/g, '');
  return digits.length >= 5 ? `tel:${plus}${digits}` : null;
}

/**
 * A `mailto:` link to tell the patient a slot is free. Deliberately says
 * nothing clinical: email is not a secure channel, and the reason they gave
 * stays in the app.
 */
export function mailtoUrl(email: string | null | undefined, opts: { firstName?: string | null; practice?: string | null; date?: string | null } = {}): string | null {
  const to = String(email ?? '').trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) return null;
  const hello = opts.firstName ? `Hello ${opts.firstName},` : 'Hello,';
  const when = opts.date ? ` around ${opts.date}` : '';
  const body = `${hello}\n\nAn appointment${when} has become available at ${opts.practice || 'the practice'}. Please call us or reply to this email if you would like it.\n\nThank you`;
  const q = `subject=${encodeURIComponent('An appointment is available')}&body=${encodeURIComponent(body)}`;
  return `mailto:${encodeURIComponent(to).replace('%40', '@')}?${q}`;
}

/** Hours left on an offer, or null when it has none or it has lapsed. */
export function offerHoursLeft(expiresAt: string | null | undefined, now = Date.now()): number | null {
  const t = Date.parse(String(expiresAt ?? ''));
  if (!Number.isFinite(t) || t <= now) return null;
  return Math.max(1, Math.round((t - now) / 3_600_000));
}
