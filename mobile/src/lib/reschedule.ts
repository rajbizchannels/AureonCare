/**
 * Patient reschedule: the decisions behind the slot picker (pure, unit tested
 * in tests/reschedule.test.mjs). The server decides what is free and whether a
 * move is allowed (notice period, practice setting, clashes); this only shapes
 * the request and the picker.
 */

import { canPatientCancel, type AgendaItem } from './agenda.ts';
import { localDay, toDate } from './time.ts';

/** How far ahead the picker offers days. */
export const RESCHEDULE_HORIZON_DAYS = 28;

export interface SlotLike {
  startTime: string;
  endTime?: string | null;
  available?: boolean;
}

/**
 * Offered for a future, open visit with a known clinician: the slots route
 * needs `provider_id`, and a visit with nobody assigned is the practice's to
 * place.
 */
export const canPatientReschedule = (
  item: AgendaItem & { provider_id?: string | null },
  now = Date.now(),
): boolean => Boolean(item.provider_id) && canPatientCancel(item, now);

/** Days to offer, as "YYYY-MM-DD" on the phone's calendar, from today. */
export const rescheduleDays = (now = new Date(), horizon = RESCHEDULE_HORIZON_DAYS): string[] => {
  const out: string[] = [];
  for (let i = 0; i < horizon; i += 1) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + i);
    out.push(localDay(d));
  }
  return out;
};

/**
 * The slot's start as the reschedule route wants it: "YYYY-MM-DD HH:MM:SS" on
 * the practice clock. The slots route answers "YYYY-MM-DDTHH:MM:SS", so this is
 * the same wall-clock time with a space; nothing is converted between zones.
 */
export const slotStartForApi = (startTime: string): string | null => {
  const m = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?/.exec(String(startTime ?? '').trim());
  if (!m) return null;
  return `${m[1]} ${m[2]}:${m[3]}:${m[4] ?? '00'}`;
};

/** Only free slots, soonest first, without the visit's current time. */
export const offerableSlots = <T extends SlotLike>(slots: readonly T[], currentStart?: string | null): T[] => {
  const current = currentStart ? slotStartForApi(currentStart) : null;
  return slots
    .filter((s) => s.available !== false && slotStartForApi(s.startTime) !== null)
    .filter((s) => slotStartForApi(s.startTime) !== current)
    .sort((a, b) => (slotStartForApi(a.startTime) as string).localeCompare(slotStartForApi(b.startTime) as string));
};

export type PartOfDay = 'Morning' | 'Afternoon' | 'Evening';

/** Groups a long day of slots so the list can be scanned. */
export const groupByPartOfDay = <T extends SlotLike>(slots: readonly T[]): { label: PartOfDay; slots: T[] }[] => {
  const groups: Record<PartOfDay, T[]> = { Morning: [], Afternoon: [], Evening: [] };
  for (const s of slots) {
    const hour = toDate(slotStartForApi(s.startTime))?.getHours();
    if (hour === undefined) continue;
    groups[hour < 12 ? 'Morning' : hour < 17 ? 'Afternoon' : 'Evening'].push(s);
  }
  return (Object.keys(groups) as PartOfDay[])
    .filter((label) => groups[label].length > 0)
    .map((label) => ({ label, slots: groups[label] }));
};

/**
 * The visit after a move: the server's row over the one on screen, so joined
 * fields the reschedule answer lacks (the clinician's name) survive.
 */
export const movedAppointment = <T extends { id: string }>(before: T, after: Partial<T>): T => ({
  ...before,
  ...Object.fromEntries(Object.entries(after).filter(([, v]) => v !== undefined)),
  id: before.id,
});
