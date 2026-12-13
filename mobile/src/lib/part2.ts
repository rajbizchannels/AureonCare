/**
 * 42 CFR Part 2 consents in the app (pure, unit tested in tests/part2.test.mjs).
 *
 * The server (`/patient-portal/:id/part2`) owns every rule: the 2.31 elements, the signer's name
 * matching the record, revoking. This mirrors the checks so obvious mistakes are caught before
 * sending, and words the lists the way the portal does.
 */

export type Part2ConsentType = 'tpo' | 'specific';

export interface Part2Consent {
  id: string;
  consentType: Part2ConsentType;
  recipient: string | null;
  purpose: string | null;
  informationScope: string | null;
  expiresOn: string | null;
  expiryEvent: string | null;
  signedAt: string | null;
  revokedAt: string | null;
  active: boolean;
}

export interface Part2Disclosure {
  id: string;
  basis: string;
  purpose: string;
  recipient: string;
  description: string | null;
  disclosed_at: string;
}

export interface Part2Overview {
  protected: boolean;
  consents: Part2Consent[];
  disclosures: Part2Disclosure[];
}

export interface Part2ConsentDraft {
  consent_type: Part2ConsentType;
  recipient?: string;
  purpose?: string;
  information_scope: string;
  expires_on?: string;
  expiry_event?: string;
  signed_by_name: string;
}

export const BASIS_LABELS: Record<string, string> = {
  consent: 'with your consent',
  medical_emergency: 'in a medical emergency',
  patient_request: 'at your request',
  other_permitted: 'as the law permits',
};

export const blankConsent = (): Part2ConsentDraft => ({
  consent_type: 'tpo', information_scope: '', expiry_event: 'End of my treatment', signed_by_name: '',
});

const day = (v: string | null | undefined) => (v ? String(v).slice(0, 10) : '');

export const consentTitle = (c: Pick<Part2Consent, 'consentType' | 'recipient' | 'purpose'>): string =>
  c.consentType === 'tpo' ? 'Treatment, payment and health care operations' : `${c.recipient ?? ''}: ${c.purpose ?? ''}`;

export const consentMeta = (c: Part2Consent): string => {
  const until = c.expiresOn ? `until ${day(c.expiresOn)}` : `until ${c.expiryEvent ?? 'revoked'}`;
  return [c.informationScope, c.signedAt ? `given ${day(c.signedAt)}` : null, until].filter(Boolean).join(' · ');
};

export const consentStatus = (c: Part2Consent): 'active' | 'revoked' | 'expired' =>
  c.active ? 'active' : c.revokedAt ? 'revoked' : 'expired';

const normName = (v: string) => v.toLowerCase().replace(/[^a-zÀ-ɏ]+/g, '');

/** First problem with a draft, or null. `fullName` is the patient's name on record. */
export const consentProblem = (
  d: Part2ConsentDraft, agree: boolean, fullName: string, today: string = new Date().toISOString().slice(0, 10),
): string | null => {
  if (d.consent_type === 'specific' && !(d.recipient ?? '').trim()) return 'Name who may receive your records.';
  if (d.consent_type === 'specific' && !(d.purpose ?? '').trim()) return 'Say what the records are for.';
  if (!d.information_scope.trim()) return 'Say what may be shared.';
  const until = (d.expires_on ?? '').trim();
  if (!until && !(d.expiry_event ?? '').trim()) return 'Say when the consent ends (a date or an event).';
  if (until && (!/^\d{4}-\d{2}-\d{2}$/.test(until) || until < today)) return 'The end date must be today or later (YYYY-MM-DD).';
  if (!agree) return 'Tick the box to agree.';
  if (!d.signed_by_name.trim()) return 'Type your full name to sign.';
  if (fullName.trim() && normName(d.signed_by_name) !== normName(fullName)) return 'Type your full name exactly as it appears on your record.';
  return null;
};

export const basisText = (basis: string): string => BASIS_LABELS[basis] ?? basis;
