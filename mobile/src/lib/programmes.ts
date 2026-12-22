/**
 * Rules for the specialty-gated patient screens: classes (group sessions) and
 * shared meal plans. Pure and tested (tests/programmes.test.mjs).
 *
 * Whether either screen exists at all is decided by
 * `GET /patient-portal/:id/features` (ApiClient.portalFeatures). Classes are
 * for specialties that run groups; meal plans only for nutrition practices.
 */

export interface PortalFeatureFlags {
  groupClasses: boolean;
  mealPlans: boolean;
  foodDiary: boolean;
}

/** What the class row offers the patient. */
export type ClassAction = 'join' | 'waitlist' | 'leave' | 'leave-waitlist' | 'full';

export const classAction = (s: {
  myStatus: string | null;
  spotsLeft: number;
  allowWaitlist: boolean;
}): ClassAction => {
  if (s.myStatus === 'booked') return 'leave';
  if (s.myStatus === 'waitlisted') return 'leave-waitlist';
  if (s.spotsLeft > 0) return 'join';
  return s.allowWaitlist ? 'waitlist' : 'full';
};

/** The server's meal order (services/mealPlans.js MEALS). */
export const MEAL_ORDER = ['breakfast', 'morning_snack', 'lunch', 'afternoon_snack', 'dinner', 'evening_snack'] as const;

export const mealLabel = (meal: string): string => {
  const s = meal.replace(/_/g, ' ');
  return s.charAt(0).toUpperCase() + s.slice(1);
};

/**
 * One day of a plan as meals in order, each with its lines. A line with
 * `day_number` 0 applies to every day, as the server's summary treats it.
 */
export const dayOfPlan = <T extends { meal: string; day_number: number }>(
  items: readonly T[],
  day: number
): { meal: string; items: T[] }[] => {
  const forDay = items.filter((i) => Number(i.day_number) === 0 || Number(i.day_number) === day);
  const known = new Set<string>(MEAL_ORDER);
  const order = [...MEAL_ORDER, ...new Set(forDay.map((i) => i.meal).filter((m) => !known.has(m)))];
  return order
    .map((meal) => ({ meal, items: forDay.filter((i) => i.meal === meal) }))
    .filter((g) => g.items.length > 0);
};
