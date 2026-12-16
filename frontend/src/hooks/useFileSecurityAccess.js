import { useEffect, useState } from 'react';
import { cj } from '../components/clinical/clinicalApi';

// May the signed-in person open Settings → Security → File security?
//
// Administrators always may; patients never. Anyone else depends on the "Security / File
// quarantine" grant in Roles & Permissions, which /auth/me reports as fileSecurityReviewer.
// Sessions that came from a sign-in response (which does not carry the flag) ask the API once.
const known = new Map();

export default function useFileSecurityAccess(user) {
  const role = user && user.role;
  const flag = user ? user.fileSecurityReviewer : undefined;
  const key = user && role !== 'admin' && role !== 'patient' && typeof flag !== 'boolean' ? `${user.id}:${user.practiceId || ''}:${role}` : null;
  const [asked, setAsked] = useState(key ? known.get(key) === true : false);
  useEffect(() => {
    if (!key) return undefined;
    let alive = true;
    let v = known.get(key);
    if (v === undefined) {
      v = cj('/file-security/access').then((a) => Boolean(a && (a.view || a.policyView))).catch(() => false);
      known.set(key, v);
    }
    Promise.resolve(v).then((ok) => { known.set(key, ok); if (alive) setAsked(ok); });
    return () => { alive = false; };
  }, [key]);
  if (!user || role === 'patient') return false;
  if (role === 'admin') return true;
  if (typeof flag === 'boolean') return flag;
  return asked;
}
