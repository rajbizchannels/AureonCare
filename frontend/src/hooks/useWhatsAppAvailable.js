import { useEffect, useState } from 'react';
import api from '../api/apiService';

// Is WhatsApp offered at all to this practice? US practices get { usPractice: true } (Meta signs no
// HIPAA BAA, so the server refuses every WhatsApp send for them) and every WhatsApp option is
// hidden. Anything else, including an error, leaves it shown. One lookup per signed-in person.
const known = new Map(); // key → boolean | Promise<boolean>

export default function useWhatsAppAvailable(key) {
  const k = key ? String(key) : null;
  const hit = k ? known.get(k) : undefined;
  const [available, setAvailable] = useState(typeof hit === 'boolean' ? hit : true);
  useEffect(() => {
    if (!k) return undefined;
    let alive = true;
    let v = known.get(k);
    if (v === undefined) {
      v = api.whatsappMe()
        .then((r) => { const ok = !(r && r.usPractice === true); known.set(k, ok); return ok; })
        .catch(() => { known.delete(k); return true; });
      known.set(k, v);
    }
    Promise.resolve(v).then((ok) => { if (alive) setAvailable(ok); });
    return () => { alive = false; };
  }, [k]);
  return available;
}

/** The cache key for a signed-in person in a practice. */
export const whatsappKey = (u) => (u && u.id ? `${u.id}:${u.practiceId || u.practice_id || ''}` : null);
