/**
 * What goes into a device-calendar event for an appointment, and whether an
 * event made earlier needs creating, updating or nothing. Pure and unit
 * tested (tests/calendarEvents.test.mjs); the calendar itself is touched in
 * deviceCalendar.ts.
 *
 * Privacy: a phone calendar syncs to iCloud, Google and often a work account,
 * and shows on a lock screen. A **staff** event therefore carries the
 * patient's initials only, and nothing clinical (no reason, notes or visit
 * type). A **patient** event names the clinician and the visit type, which is
 * their own information, but never the reason they gave.
 */

import { toDate } from './time.ts';

export type CalendarAudience = 'patient' | 'staff';

/** The fields of an appointment row this needs (portal and staff rows both have them). */
export interface CalendarAppointment {
  id: string;
  start_time: string;
  end_time?: string | null;
  duration_minutes?: number | null;
  appointment_type?: string | null;
  meeting_url?: string | null;
  status?: string | null;
  provider?: { first_name?: string | null; last_name?: string | null } | null;
  /** Staff rows: "First Last", joined by GET /appointments. */
  patient?: string | null;
  doctor?: string | null;
}

export interface CalendarEventDetails {
  title: string;
  startDate: Date;
  endDate: Date;
  location: string;
  notes: string;
  url?: string;
}

const DEFAULT_MINUTES = 30;

/** "Robin Demo" → "R.D."; "Mary-Jane van Dyke" → "M.V.D."; empty → "" */
export function initials(name: string | null | undefined): string {
  return String(name ?? '')
    .split(/[\s-]+/)
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => `${part[0]!.toUpperCase()}.`)
    .join('');
}

const clinicianName = (a: CalendarAppointment): string => {
  const p = a.provider;
  const fromProvider = [p?.first_name, p?.last_name].map((s) => (s ?? '').trim()).filter(Boolean).join(' ');
  return fromProvider || (a.doctor ?? '').trim();
};

/** Only http(s) links go into an event; anything else is dropped. */
const safeUrl = (u: string | null | undefined): string | undefined => {
  const s = String(u ?? '').trim();
  return /^https?:\/\/\S+$/i.test(s) ? s : undefined;
};

/** End time: the row's own, else start + duration, else start + 30 minutes. */
export function endOf(a: CalendarAppointment, start: Date): Date {
  const end = toDate(a.end_time ?? null);
  if (end && end.getTime() > start.getTime()) return end;
  const minutes = Number(a.duration_minutes) > 0 ? Number(a.duration_minutes) : DEFAULT_MINUTES;
  return new Date(start.getTime() + minutes * 60_000);
}

/**
 * The event for an appointment, or null when its start cannot be read.
 * `place` is the site's name when known; a video visit uses its link.
 */
export function buildCalendarEvent(
  a: CalendarAppointment,
  opts: { audience: CalendarAudience; practiceName?: string | null; place?: string | null }
): CalendarEventDetails | null {
  const start = toDate(a.start_time);
  if (!start) return null;
  const url = safeUrl(a.meeting_url);
  const practice = (opts.practiceName ?? '').trim();
  const place = (opts.place ?? '').trim();
  const location = url ? (place ? `${place} / video` : 'Video visit') : place || practice;
  const lines: string[] = [];

  let title: string;
  if (opts.audience === 'staff') {
    const who = initials(a.patient);
    title = who ? `Visit: ${who}` : 'Patient visit';
    if (url) lines.push(`Video link: ${url}`);
    lines.push('Details are in AureonCare.');
  } else {
    const kind = (a.appointment_type ?? '').trim() || 'Appointment';
    const clinician = clinicianName(a);
    title = clinician ? `${kind} with ${clinician}` : kind;
    if (practice) lines.push(practice);
    if (url) lines.push(`Join the video visit: ${url}`);
    lines.push('Manage this appointment in the AureonCare app.');
  }

  return { title, startDate: start, endDate: endOf(a, start), location, notes: lines.join('\n'), ...(url ? { url } : {}) };
}

/**
 * A short fingerprint of what the event shows. Stored with the event id, so
 * a changed time (a reschedule) or a new video link is noticed and the event
 * updated instead of a second one being added.
 */
export function eventFingerprint(e: CalendarEventDetails): string {
  return [e.startDate.getTime(), e.endDate.getTime(), e.title, e.location, e.url ?? ''].join('|');
}

/** What this app remembers per appointment (in local storage, never on the server). */
export interface CalendarLink {
  eventId: string;
  calendarId: string;
  fingerprint: string;
  /** For the "time changed" hint, without reading the calendar. */
  start: number;
}

export type CalendarLinks = Record<string, CalendarLink>;

/** Links are kept per account and server, so two people on one phone do not share them. */
export const linkKey = (scope: string, appointmentId: string): string => `${scope}#${appointmentId}`;

export type CalendarAction = 'create' | 'update' | 'none';

/** Create when there is no event yet; update when what it shows changed; otherwise nothing. */
export function planCalendarSync(link: CalendarLink | null | undefined, event: CalendarEventDetails): CalendarAction {
  if (!link || !link.eventId) return 'create';
  return link.fingerprint === eventFingerprint(event) ? 'none' : 'update';
}

/** Cancelled, completed or no-show visits are not offered for the calendar. */
export const calendarEligible = (a: CalendarAppointment, now = Date.now()): boolean => {
  if (/^(cancelled|canceled|completed|no_show|no-show)$/i.test(String(a.status ?? ''))) return false;
  const start = toDate(a.start_time);
  return Boolean(start) && endOf(a, start as Date).getTime() > now;
};

/** Parse stored links, tolerating a missing or corrupt value. */
export function parseLinks(raw: string | null | undefined): CalendarLinks {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: CalendarLinks = {};
    for (const [k, v] of Object.entries(parsed as Record<string, Partial<CalendarLink>>)) {
      if (v && typeof v.eventId === 'string' && typeof v.calendarId === 'string' && typeof v.fingerprint === 'string') {
        out[k] = { eventId: v.eventId, calendarId: v.calendarId, fingerprint: v.fingerprint, start: Number(v.start) || 0 };
      }
    }
    return out;
  } catch {
    return {};
  }
}
