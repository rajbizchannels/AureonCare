/**
 * Self-service account deletion (pure, unit tested in
 * tests/accountDeletion.test.mjs). Staff use `GET /account/deletion` and
 * `DELETE /account`; patients the portal twins
 * `GET /patient-portal/:id/account/deletion` and `POST …/account/delete`.
 * The server checks the phrase and the password again and owns every rule
 * (last admin, a paid subscription the person owns, lockout after repeated
 * wrong passwords); this only keeps the obvious mistakes off the wire.
 */

export const CONFIRM_PHRASE_FALLBACK = 'DELETE MY ACCOUNT';

export interface DeletionBlocker {
  code: string;
  practiceId?: string | null;
  practiceName?: string | null;
  message?: string | null;
}

export interface DeletionSummary {
  canDelete: boolean;
  blockers: DeletionBlocker[];
  confirmPhrase: string;
  deletes: string[];
  keeps: string[];
}

/** Tolerates a partial answer: missing lists read as empty, a missing phrase as the documented one. */
export const normaliseSummary = (raw: Partial<DeletionSummary> | null | undefined): DeletionSummary => {
  const blockers = Array.isArray(raw?.blockers) ? raw!.blockers : [];
  return {
    canDelete: Boolean(raw?.canDelete) && blockers.length === 0,
    blockers,
    confirmPhrase: (raw?.confirmPhrase && String(raw.confirmPhrase)) || CONFIRM_PHRASE_FALLBACK,
    deletes: Array.isArray(raw?.deletes) ? raw!.deletes.map(String) : [],
    keeps: Array.isArray(raw?.keeps) ? raw!.keeps.map(String) : [],
  };
};

/** The server's sentence when it sent one; otherwise a plain one by code. */
export const blockerText = (b: DeletionBlocker): string => {
  if (b.message) return b.message;
  const where = b.practiceName ? ` of ${b.practiceName}` : '';
  if (b.code === 'last_admin') return `You are the only administrator${where}. Make someone else an administrator first.`;
  if (b.code === 'owner_subscription') {
    return `You own a practice${b.practiceName ? ` (${b.practiceName})` : ''} with a running paid subscription. Cancel it or hand the practice over first.`;
  }
  return 'Something on your account has to be resolved first. Contact privacy@aureoncare.tech.';
};

/** Typed exactly, but forgiving about case and surrounding spaces (the server trims; we upper-case for it). */
export const phraseMatches = (typed: string, phrase: string): boolean =>
  typed.trim().toUpperCase() === phrase.trim().toUpperCase();

export const deletionProblem = (
  input: { phrase: string; password: string },
  summary: DeletionSummary,
  { viaProvider = false }: { viaProvider?: boolean } = {},
): { field: 'confirm' | 'password' | null; message: string } | null => {
  if (!summary.canDelete) return { field: null, message: 'This account cannot be deleted yet. See above.' };
  if (!phraseMatches(input.phrase, summary.confirmPhrase)) {
    return { field: 'confirm', message: `Type ${summary.confirmPhrase} to confirm.` };
  }
  // A Google/Microsoft account confirms by signing in again instead of a password.
  if (!viaProvider && !input.password) return { field: 'password', message: 'Enter your password to confirm.' };
  return null;
};

/**
 * The body for a Google/Microsoft confirmation: the one-time handoff code from a fresh sign-in
 * through the server's broker, and the PKCE verifier only this app holds. The server redeems it
 * and checks the provider account is linked to this person (services/accountDeletion.js).
 */
export const providerDeletionBody = (proof: { mobileCode: string; codeVerifier: string }, summary: DeletionSummary) => ({
  confirm: summary.confirmPhrase,
  mobileCode: proof.mobileCode,
  codeVerifier: proof.codeVerifier,
});

/** The body both routes take for a password confirmation. */
export const deletionBody = (input: { password: string }, summary: DeletionSummary) => ({
  confirm: summary.confirmPhrase,
  password: input.password,
});
