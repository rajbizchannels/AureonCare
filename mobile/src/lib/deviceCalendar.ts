import { Platform } from 'react-native';
import * as Calendar from 'expo-calendar';
import { prefs } from './storage';
import {
  buildCalendarEvent, eventFingerprint, linkKey, parseLinks, planCalendarSync,
  type CalendarAppointment, type CalendarAudience, type CalendarEventDetails, type CalendarLink, type CalendarLinks,
} from './calendarEvents';

/**
 * Put an appointment in the phone's own calendar, once.
 *
 * Permission is asked only when someone taps "Add to calendar", never at
 * launch. The event id is remembered per appointment (AsyncStorage, scoped to
 * the account and server), so a second tap updates the same event, and a
 * changed time is written to it rather than added as a duplicate. If the
 * person deleted the event in their calendar app, it is created again.
 */

export type CalendarResult = 'created' | 'updated' | 'unchanged';

export class CalendarPermissionError extends Error {
  constructor() {
    super('AureonCare needs access to your calendar to add this. You can allow it in Settings.');
    this.name = 'CalendarPermissionError';
  }
}

let cache: CalendarLinks | null = null;
const listeners = new Set<(links: CalendarLinks) => void>();

export async function loadCalendarLinks(): Promise<CalendarLinks> {
  if (!cache) cache = parseLinks(await prefs.get('calendarLinks'));
  return cache;
}

async function saveLinks(next: CalendarLinks): Promise<void> {
  cache = next;
  await prefs.set('calendarLinks', JSON.stringify(next));
  listeners.forEach((fn) => fn(next));
}

/** Be told when links change (another screen added or removed an event). */
export function onCalendarLinks(fn: (links: CalendarLinks) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

async function ensurePermission(prompt: boolean): Promise<boolean> {
  const current = await Calendar.getCalendarPermissionsAsync();
  if (current.granted) return true;
  if (!prompt || !current.canAskAgain) return false;
  return (await Calendar.requestCalendarPermissionsAsync()).granted;
}

/** The calendar new events go into: the default one, else a writable primary, else our own. */
async function targetCalendarId(): Promise<string> {
  if (Platform.OS === 'ios') {
    const def = await Calendar.getDefaultCalendarAsync().catch(() => null);
    if (def?.id && def.allowsModifications) return def.id;
  }
  const all = await Calendar.getCalendarsAsync(Calendar.EntityTypes.EVENT);
  const writable = all.filter((c) => c.allowsModifications);
  const pick = writable.find((c) => c.isPrimary) ?? writable.find((c) => c.source?.isLocalAccount === false) ?? writable[0];
  if (pick) return pick.id;
  // No writable calendar at all (rare): make a local one.
  return Calendar.createCalendarAsync({
    title: 'AureonCare',
    color: '#0e7490',
    entityType: Calendar.EntityTypes.EVENT,
    name: 'aureoncare',
    ownerAccount: 'personal',
    accessLevel: Calendar.CalendarAccessLevel.OWNER,
    source: { isLocalAccount: true, name: 'AureonCare', type: 'LOCAL' },
  });
}

const details = (e: CalendarEventDetails) => ({
  title: e.title,
  startDate: e.startDate,
  endDate: e.endDate,
  location: e.location,
  notes: e.notes,
  ...(e.url && Platform.OS === 'ios' ? { url: e.url } : {}),
  timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  alarms: [{ relativeOffset: -60 }],
});

/** Add the appointment to the device calendar, or bring an earlier event up to date. */
export async function syncAppointmentToCalendar(
  appointment: CalendarAppointment,
  opts: { scope: string; audience: CalendarAudience; practiceName?: string | null; place?: string | null }
): Promise<CalendarResult> {
  if (Platform.OS === 'web') throw new Error('Adding to a calendar works in the phone app.');
  const event = buildCalendarEvent(appointment, opts);
  if (!event) throw new Error('This appointment has no readable time.');
  if (!(await ensurePermission(true))) throw new CalendarPermissionError();

  const links = { ...(await loadCalendarLinks()) };
  const key = linkKey(opts.scope, appointment.id);
  const link = links[key];
  const plan = planCalendarSync(link, event);
  const fingerprint = eventFingerprint(event);
  const remember = async (eventId: string, calendarId: string) => {
    links[key] = { eventId, calendarId, fingerprint, start: event.startDate.getTime() } satisfies CalendarLink;
    await saveLinks(links);
  };

  if (link && plan !== 'create') {
    // Still there? The person may have deleted it in their calendar app.
    const exists = await Calendar.getEventAsync(link.eventId).then(() => true, () => false);
    if (exists) {
      if (plan === 'none') return 'unchanged';
      await Calendar.updateEventAsync(link.eventId, details(event));
      await remember(link.eventId, link.calendarId);
      return 'updated';
    }
  }
  const calendarId = await targetCalendarId();
  const eventId = await Calendar.createEventAsync(calendarId, details(event));
  await remember(eventId, calendarId);
  return 'created';
}

/**
 * After a reschedule: update the event only if one was added before. Never
 * prompts; does nothing without permission or a link.
 */
export async function refreshCalendarEvent(
  appointment: CalendarAppointment,
  opts: { scope: string; audience: CalendarAudience; practiceName?: string | null; place?: string | null }
): Promise<CalendarResult | null> {
  if (Platform.OS === 'web') return null;
  const links = await loadCalendarLinks();
  if (!links[linkKey(opts.scope, appointment.id)]) return null;
  if (!(await ensurePermission(false))) return null;
  return syncAppointmentToCalendar(appointment, opts);
}

/** After a cancellation: delete the event this app added, if any. Never prompts. */
export async function removeCalendarEvent(scope: string, appointmentId: string): Promise<boolean> {
  if (Platform.OS === 'web') return false;
  const links = { ...(await loadCalendarLinks()) };
  const key = linkKey(scope, appointmentId);
  const link = links[key];
  if (!link) return false;
  if (await ensurePermission(false)) await Calendar.deleteEventAsync(link.eventId).catch(() => undefined);
  delete links[key];
  await saveLinks(links);
  return true;
}
