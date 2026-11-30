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
  herbalPrescriptions: ['complementary_medicine', 'nutrition'],
  mealPlans: ['nutrition', 'complementary_medicine', 'endocrinology', 'general_practice', 'internal_medicine', 'fertility', 'paediatrics'],
};
export const featuresFor = (codes = []) => Object.fromEntries(Object.entries(FEATURE_SPECIALTIES).map(([k, list]) => [k, codes.some((c) => list.includes(c))]));

let cache = null;
export function useClinicalFeatures(enabled = true) {
  const [features, setFeatures] = useState(cache);
  useEffect(() => {
    if (!enabled || cache) return;
    cj('/practice-setup/state').then((s) => { cache = featuresFor(s.specialtyCodes || []); setFeatures(cache); })
      .catch(() => setFeatures(featuresFor([])));
  }, [enabled]);
  return features || featuresFor([]);
}
