import { useEffect, useState } from 'react';

// Whether this web app is served by an installed (self-hosted) AureonCare server rather than
// the cloud. Asked once per page load; the cloud answers { selfHosted: false }.
let cached = null;
let pending = null;
export function loadSelfHosted() {
  if (cached) return Promise.resolve(cached);
  if (!pending) {
    pending = fetch('/api/self-hosted', { credentials: 'include' })
      .then((r) => (r.ok ? r.json() : { selfHosted: false }))
      .catch(() => ({ selfHosted: false }))
      .then((d) => { cached = d || { selfHosted: false }; return cached; });
  }
  return pending;
}

export default function useSelfHosted() {
  const [info, setInfo] = useState(cached);
  useEffect(() => { let live = true; loadSelfHosted().then((d) => { if (live) setInfo(d); }); return () => { live = false; }; }, []);
  return info; // null while unknown
}
