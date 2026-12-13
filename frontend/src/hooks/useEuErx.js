import { useEffect, useState } from 'react';
import { cj } from '../components/clinical/clinicalApi';

// European e-prescribing status for the signed-in practice: { available, enabled, network,
// patientId, prescriberId, simulated, ... }. Practices outside the EU/EEA/CH get
// { available: false } and every European e-prescribing option is hidden. One lookup per
// person; refresh() after the settings change.
const known = new Map(); // key → status | Promise<status>
const OFF = { available: false };

export default function useEuErx(key) {
  const k = key ? String(key) : null;
  const hit = k ? known.get(k) : undefined;
  const [status, setStatus] = useState(hit && !(hit instanceof Promise) ? hit : OFF);
  useEffect(() => {
    if (!k) return undefined;
    let alive = true;
    let v = known.get(k);
    if (v === undefined) {
      v = cj('/eu-erx/status').then((s) => { known.set(k, s); return s; }).catch(() => { known.delete(k); return OFF; });
      known.set(k, v);
    }
    Promise.resolve(v).then((s) => { if (alive) setStatus(s || OFF); });
    return () => { alive = false; };
  }, [k]);
  return status;
}

/** Forget cached statuses, after the settings are saved. */
export const refreshEuErx = () => known.clear();
