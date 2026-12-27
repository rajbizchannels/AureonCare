import { useEffect, useState } from 'react';

// Whether this web app is served by an installed (self-hosted) AureonCare server rather than
// the cloud, and what it can connect (Google/Microsoft sign-in apps, AureonCare Connect).
// Asked once per page load; the cloud answers { selfHosted: false }.
let cached = null;
let pending = null;
const listeners = new Set();

export function loadSelfHosted() {
  if (cached) return Promise.resolve(cached);
  if (!pending) {
    pending = fetch('/api/self-hosted', { credentials: 'include' })
      .then((r) => (r.ok ? r.json() : { selfHosted: false }))
      .catch(() => ({ selfHosted: false }))
      .then((d) => { cached = d || { selfHosted: false }; pending = null; listeners.forEach((f) => f(cached)); return cached; });
  }
  return pending;
}

/** Ask again (after AureonCare Connect is switched on or off). */
export function refreshSelfHosted() {
  cached = null;
  return loadSelfHosted();
}

export default function useSelfHosted() {
  const [info, setInfo] = useState(cached);
  useEffect(() => {
    let live = true;
    const on = (d) => { if (live) setInfo(d); };
    listeners.add(on);
    loadSelfHosted().then(on);
    return () => { live = false; listeners.delete(on); };
  }, []);
  return info; // null while unknown
}
