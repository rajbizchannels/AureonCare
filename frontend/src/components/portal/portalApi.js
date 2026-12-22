import { useEffect, useState } from 'react';
import { apiFetch } from '../../api/apiService';

/** JSON request to the portal API, with the portal session (cookie or stored token). */
export async function pj(api, path, { method = 'GET', body } = {}) {
  const r = await apiFetch(`/patient-portal${path}`, {
    method, headers: { 'Content-Type': 'application/json', ...(api && api._getPortalAuthHeader ? api._getPortalAuthHeader() : {}) },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(data.error || `Request failed (${r.status})`), { status: r.status, data });
  return data;
}
export async function pblob(api, path) {
  const r = await apiFetch(`/patient-portal${path}`, { headers: { ...(api && api._getPortalAuthHeader ? api._getPortalAuthHeader() : {}) } });
  if (!r.ok) { const d = await r.json().catch(() => ({})); throw new Error(d.error || `Request failed (${r.status})`); }
  return r.blob();
}

/**
 * The specialty features of the patient's practice ({ groupClasses, mealPlans, foodDiary }), so the
 * portal shows only the tabs that apply. All false until known, and when the call fails.
 */
export function usePortalFeatures(api, patientId) {
  const [f, setF] = useState({ groupClasses: false, mealPlans: false, foodDiary: false });
  useEffect(() => {
    if (!patientId) return undefined;
    let live = true;
    pj(api, `/${patientId}/features`).then((x) => { if (live) setF({ groupClasses: !!x.groupClasses, mealPlans: !!x.mealPlans, foodDiary: !!x.foodDiary }); })
      .catch(() => { if (live) setF({ groupClasses: false, mealPlans: false, foodDiary: false }); });
    return () => { live = false; };
  }, [api, patientId]);
  return f;
}
