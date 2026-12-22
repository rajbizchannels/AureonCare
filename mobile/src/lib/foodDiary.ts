/**
 * The patient's food diary (`/patient-portal/:id/food-diary`, migration 119,
 * backend/services/foodDiary.js): shapes, the day's totals against the meal
 * plan's targets, and the request body for a new entry. Pure and unit tested
 * (tests/foodDiary.test.mjs).
 *
 * Shown only when `/features` reports `foodDiary` (nutrition practices); the
 * routes answer 403 elsewhere.
 */

export const MEALS = ['breakfast', 'morning_snack', 'lunch', 'afternoon_snack', 'dinner', 'evening_snack'] as const;
export type Meal = (typeof MEALS)[number];

export const MEAL_LABELS: Record<Meal, string> = {
  breakfast: 'Breakfast',
  morning_snack: 'Morning snack',
  lunch: 'Lunch',
  afternoon_snack: 'Afternoon snack',
  dinner: 'Dinner',
  evening_snack: 'Evening snack',
};

/** One logged line. Nutrients are a snapshot taken when it was logged; null when unknown (typed in). */
export interface DiaryEntry {
  id: string;
  entry_date: string;
  meal: Meal | string;
  entry_time: string | null;
  food_source: 'catalogue' | 'practice' | 'free' | string;
  name: string;
  quantity_g: number | null;
  serving_note: string | null;
  kcal: number | null;
  protein_g: number | null;
  carbs_g: number | null;
  fat_g: number | null;
  fibre_g: number | null;
  notes: string | null;
  has_photo: boolean;
  /** Only what the patient logged themselves can be removed by them. */
  logged_by: 'patient' | 'staff' | string;
  created_at: string;
}

export interface DiaryTargets {
  planId: string;
  title: string | null;
  kcal: number | null;
  protein_g: number | null;
  carbs_g: number | null;
  fat_g: number | null;
}

export interface DiaryReview {
  id: string;
  period_start: string;
  period_end: string;
  comment: string;
  reviewed_at: string;
  reviewed_by_name: string | null;
}

export interface DiaryPage {
  from: string;
  to: string;
  entries: DiaryEntry[];
  targets: DiaryTargets | null;
  reviews: DiaryReview[];
  meals?: string[];
  mealLabels?: Record<string, string>;
}

/** A hit from `/food-diary/foods?q=` (catalogue or the practice's own foods). */
export interface FoodHit {
  source: 'catalogue' | 'practice' | string;
  id: string | number;
  name: string;
  category?: string | null;
  /** Per 100 g. */
  kcal?: number | string | null;
  default_serving_g?: number | string | null;
  serving_label?: string | null;
}

export const mealLabel = (meal: string, labels?: Record<string, string>): string =>
  labels?.[meal] ?? MEAL_LABELS[meal as Meal] ?? meal.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());

const pad = (n: number) => String(n).padStart(2, '0');

/** The local calendar day, "YYYY-MM-DD". */
export const isoDay = (d: Date): string => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** A day string moved by n days (calendar arithmetic, immune to DST). */
export function shiftDay(day: string, n: number): string {
  const [y, m, d] = day.split('-').map(Number);
  return isoDay(new Date(y as number, (m as number) - 1, (d as number) + n));
}

const num = (v: unknown): number | null => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
const r1 = (v: number) => Math.round(v * 10) / 10;

export interface DayTotals {
  entries: number;
  kcal: number;
  protein_g: number;
  carbs_g: number;
  fat_g: number;
  fibre_g: number;
  /** Lines typed in without nutrients: the totals are a floor, not the whole day. */
  unknown: number;
}

/** What was eaten on one day, summed from its entries. */
export function dayTotals(entries: DiaryEntry[], day: string): DayTotals {
  const out: DayTotals = { entries: 0, kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0, fibre_g: 0, unknown: 0 };
  for (const e of entries) {
    if (String(e.entry_date).slice(0, 10) !== day) continue;
    out.entries += 1;
    if (num(e.kcal) === null) out.unknown += 1;
    for (const k of ['kcal', 'protein_g', 'carbs_g', 'fat_g', 'fibre_g'] as const) {
      const v = num(e[k]);
      if (v !== null) out[k] = r1(out[k] + v);
    }
  }
  return out;
}

/** How far through a target a value is (0–1, capped for drawing) and whether it went over. */
export function progress(value: number, target: number | null | undefined): { fraction: number; over: boolean } | null {
  const t = num(target);
  if (t === null || t <= 0) return null;
  return { fraction: Math.max(0, Math.min(1, value / t)), over: value > t * 1.05 };
}

/** The day's entries grouped by meal, in meal order; meals with nothing still appear (to add to). */
export function byMeal(entries: DiaryEntry[], day: string, meals: readonly string[] = MEALS): { meal: string; entries: DiaryEntry[] }[] {
  const onDay = entries.filter((e) => String(e.entry_date).slice(0, 10) === day);
  const known = new Set(meals);
  const extra = [...new Set(onDay.map((e) => e.meal).filter((m) => !known.has(m)))];
  return [...meals, ...extra].map((meal) => ({ meal, entries: onDay.filter((e) => e.meal === meal) }));
}

export interface DiaryDraft {
  meal: string;
  /** What was typed: the search text, or the free-text name. */
  query: string;
  picked: FoodHit | null;
  amount: string;
  unit: 'servings' | 'grams';
  notes: string;
}

export const blankDraft = (meal: string = 'breakfast'): DiaryDraft => ({ meal, query: '', picked: null, amount: '', unit: 'servings', notes: '' });

const amountOf = (s: string): number | null => {
  const v = num(String(s).replace(',', '.').trim());
  return v;
};

/** Why this cannot be saved yet, or null. Mirrors the server's checks. */
export function draftProblem(d: DiaryDraft): string | null {
  if (!d.picked && !d.query.trim()) return 'Say what you ate or drank.';
  const a = d.amount.trim() ? amountOf(d.amount) : null;
  if (d.amount.trim() && (a === null || a <= 0)) return 'The amount must be more than 0.';
  if (a !== null && (d.unit === 'grams' || !d.picked) && a > 5000) return 'The amount is 1 to 5000 g.';
  if (a !== null && d.unit === 'servings' && d.picked && a > 50) return 'That is a lot of servings. Check the amount.';
  return null;
}

/**
 * The POST body. A picked food sends its source and id with servings (1 when
 * left blank) or grams; free text sends the name and, in grams, the amount.
 * Free-text amounts are always grams: there is no serving size to multiply.
 */
export function draftBody(d: DiaryDraft, day: string, photoBase64?: string | null): Record<string, unknown> {
  const body: Record<string, unknown> = { entry_date: day, meal: d.meal };
  const a = d.amount.trim() ? amountOf(d.amount) : null;
  if (d.picked) {
    body.food_source = d.picked.source;
    body.food_id = d.picked.id;
    if (d.unit === 'grams' && a !== null) body.quantity_g = a;
    else body.servings = a ?? 1;
  } else {
    body.food_source = 'free';
    body.name = d.query.trim();
    if (a !== null) body.quantity_g = a;
  }
  if (d.notes.trim()) body.notes = d.notes.trim();
  if (photoBase64) body.photoBase64 = photoBase64;
  return body;
}

/** Size to shrink a photo to: the long side at most `max` px (1280, as on the web), never enlarged. */
export function fitWithin(width: number, height: number, max = 1280): { width: number; height: number } {
  if (!(width > 0) || !(height > 0)) return { width: max, height: max };
  const scale = Math.min(1, max / Math.max(width, height));
  return { width: Math.round(width * scale), height: Math.round(height * scale) };
}

/** "1 bowl · 60 g · 230 kcal" for a line. */
export function entryDetail(e: DiaryEntry): string {
  const q = num(e.quantity_g);
  const k = num(e.kcal);
  return [e.serving_note, q !== null ? `${Math.round(q)} g` : null, k !== null ? `${Math.round(k)} kcal` : null].filter(Boolean).join(' · ');
}

/**
 * A scanned EAN-8, UPC-A, EAN-13 or GTIN-14 as the 14-digit GTIN the server stores, or null when
 * the digits or the check digit are wrong (a misread). UPC-E is expanded to UPC-A first.
 * Mirrors `normaliseGtin` in backend/services/fdcLookup.js.
 */
export function normaliseGtin(code: string, symbology?: string): string | null {
  let d = String(code || '').replace(/\D/g, '');
  if ((symbology === 'upc_e' || d.length === 6 || d.length === 7) && d.length >= 6 && d.length <= 8) {
    d = expandUpcE(d);
    if (!d) return null;
  }
  if (![8, 12, 13, 14].includes(d.length)) return null;
  const body = d.slice(0, -1);
  let sum = 0;
  for (let i = 0; i < body.length; i++) sum += Number(body[body.length - 1 - i]) * (i % 2 === 0 ? 3 : 1);
  if ((10 - (sum % 10)) % 10 !== Number(d[d.length - 1])) return null;
  return d.padStart(14, '0');
}

/** UPC-E (6 digits, or 8 with number system and check digit) to the 12-digit UPC-A. */
function expandUpcE(raw: string): string {
  let ns = '0', six = raw, check = '';
  if (raw.length === 8) { ns = raw[0] as string; six = raw.slice(1, 7); check = raw[7] as string; }
  else if (raw.length === 7) { six = raw.slice(0, 6); check = raw[6] as string; }
  if (six.length !== 6 || (ns !== '0' && ns !== '1')) return '';
  const [a, b, c, dd, e, last] = six.split('');
  let body: string;
  if (last === '0' || last === '1' || last === '2') body = `${a}${b}${last}0000${c}${dd}${e}`;
  else if (last === '3') body = `${a}${b}${c}00000${dd}${e}`;
  else if (last === '4') body = `${a}${b}${c}${dd}00000${e}`;
  else body = `${a}${b}${c}${dd}${e}0000${last}`;
  const eleven = ns + body;
  if (check) return eleven + check;
  let sum = 0;
  for (let i = 0; i < 11; i++) sum += Number(eleven[10 - i]) * (i % 2 === 0 ? 3 : 1);
  return eleven + String((10 - (sum % 10)) % 10);
}
