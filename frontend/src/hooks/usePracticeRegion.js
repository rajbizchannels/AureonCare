import { useEffect, useState } from 'react';
import { apiFetch } from '../api/apiService';

// Which regional features apply to the signed-in practice: { us, europe, country }.
// US: the clearinghouse, Surescripts and Labcorp. Europe (EU, EEA, CH, UK): European
// e-prescribing. Until the answer arrives, and on an error, neither is shown.
const known = new Map(); // key → region | Promise<region>
const NONE = { us: false, europe: false, country: null, loaded: false };

export default function usePracticeRegion(key) {
  const k = key ? String(key) : null;
  const hit = k ? known.get(k) : undefined;
  const [region, setRegion] = useState(hit && !(hit instanceof Promise) ? hit : NONE);
  useEffect(() => {
    if (!k) return undefined;
    let alive = true;
    let v = known.get(k);
    if (v === undefined) {
      v = apiFetch('/vendor-integration-settings/region')
        .then((r) => (r.ok ? r.json() : NONE))
        .then((r) => { const out = { us: !!r.us, europe: !!r.europe, country: r.country || null, loaded: true }; known.set(k, out); return out; })
        .catch(() => { known.delete(k); return { ...NONE, loaded: true }; });
      known.set(k, v);
    }
    Promise.resolve(v).then((r) => { if (alive) setRegion(r); });
    return () => { alive = false; };
  }, [k]);
  return region;
}

/** Forget cached answers, after the practice's country changes. */
export const refreshPracticeRegion = () => known.clear();
