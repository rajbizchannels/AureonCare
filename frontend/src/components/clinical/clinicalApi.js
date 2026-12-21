import { useEffect, useState } from 'react';
import { apiFetch } from '../../api/apiService';

/** JSON request to the API; throws with the server's message. */
export async function cj(path, { method = 'GET', body } = {}) {
  const r = await apiFetch(path, { method, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(data.error || `Request failed (${r.status})`), { status: r.status, data });
  return data;
}

/** A PDF from the API, as a Blob (for utils/openPdf). */
export async function pdfBlob(path) {
  const r = await apiFetch(path);
  if (!r.ok) { const d = await r.json().catch(() => ({})); throw new Error(d.error || `Request failed (${r.status})`); }
  return r.blob();
}

// Which clinical features the practice's specialties switch on (Practice Setup).
// Mirrors backend/services/clinicalFeatures.js — keep the lists in step.
export const FEATURE_SPECIALTIES = {
  psychotherapyNotes: ['behavioral_health', 'psychiatry'],
  dentalChart: ['dentistry', 'orthodontics', 'endodontics', 'periodontics', 'oral_surgery'],
  bodyChart: ['dermatology', 'chiropractic', 'osteopathy', 'physiotherapy', 'complementary_medicine', 'orthopaedics', 'podiatry', 'plastic_surgery', 'sports_medicine', 'spine_surgery', 'joint_replacement'],
  outcomeMeasures: ['behavioral_health', 'psychiatry', 'general_practice', 'internal_medicine', 'geriatrics', 'chiropractic', 'physiotherapy', 'osteopathy', 'complementary_medicine', 'sports_medicine', 'obstetrics_gynae'],
  // Meal plans: nutrition practices only (dietitians and nutritionists).
  mealPlans: ['nutrition'],
  // Food diary: wherever meal plans are on (patients log meals in the portal; reviewed in the chart).
  foodDiary: ['nutrition'],
  // Classes and groups the patient can book in the portal: group therapy, antenatal, exercise and nutrition classes.
  groupClasses: ['nutrition', 'behavioral_health', 'psychiatry', 'physiotherapy', 'complementary_medicine', 'chiropractic', 'osteopathy', 'sports_medicine', 'obstetrics_gynae', 'fertility'],
  // Shared group notes: specialties that run clinical or therapeutic groups (not antenatal / fertility classes).
  groupNotes: ['behavioral_health', 'psychiatry', 'nutrition', 'physiotherapy', 'complementary_medicine', 'chiropractic', 'osteopathy', 'sports_medicine'],
  // X-rays, intra-oral images and scans, with a viewer.
  imaging: ['dentistry', 'orthodontics', 'endodontics', 'periodontics', 'oral_surgery', 'chiropractic', 'osteopathy', 'physiotherapy', 'orthopaedics', 'podiatry', 'sports_medicine', 'spine_surgery', 'joint_replacement', 'rheumatology', 'radiology'],
  // Clozapine, lithium, valproate, carbamazepine and antipsychotic monitoring with alerts.
  medicationMonitoring: ['psychiatry'],
  // Remedy library and the chart's Remedies tab: the Homeopathy specialty only (not all complementary medicine).
  homeopathy: ['homeopathy'],
  // Herbal formula builder and the chart's Herbal formulas tab: TCM, naturopathy and Western herbal practice.
  herbalFormulas: ['complementary_medicine'],
};
export const featuresFor = (codes = []) => Object.fromEntries(Object.entries(FEATURE_SPECIALTIES).map(([k, list]) => [k, codes.some((c) => list.includes(c))]));

// Practice options (Settings → Clinic: what the practice uses). Until known: insurance shown, the rest hidden.
export const DEFAULT_OPTIONS = { memberships: false, part2: false, insurance: true };

let cache = null;
const EVENT = 'aureoncare:clinical-features-changed';
/** Call after the practice's specialties change (Practice Setup → apply a pack): every chart re-reads its features. */
export function refreshClinicalFeatures() {
  cache = null;
  try { window.dispatchEvent(new Event(EVENT)); } catch (_) { /* no window (tests) */ }
}
export function useClinicalFeatures(enabled = true) {
  const [features, setFeatures] = useState(cache);
  const [version, setVersion] = useState(0);
  useEffect(() => {
    const on = () => { cache = null; setVersion((v) => v + 1); };
    window.addEventListener(EVENT, on);
    return () => window.removeEventListener(EVENT, on);
  }, []);
  useEffect(() => {
    if (!enabled) return;
    if (cache) { setFeatures(cache); return; }
    cj('/practice-setup/state').then((s) => { cache = { ...featuresFor(s.specialtyCodes || []), options: { ...DEFAULT_OPTIONS, ...(s.practiceOptions || {}) } }; setFeatures(cache); })
      .catch(() => setFeatures({ ...featuresFor([]), options: DEFAULT_OPTIONS }));
  }, [enabled, version]);
  return features || { ...featuresFor([]), options: DEFAULT_OPTIONS, loading: true };
}
