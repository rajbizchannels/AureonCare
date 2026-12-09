/**
 * Public legal pages, served from the marketing site (frontend/public/*.html).
 * Both stores require the privacy policy to be reachable from inside the app,
 * not only from the listing.
 */
export const LEGAL_LINKS: readonly { label: string; url: string }[] = [
  { label: 'Privacy policy', url: 'https://aureoncare.tech/privacy.html' },
  { label: 'Terms of service', url: 'https://aureoncare.tech/terms.html' },
  { label: 'Subprocessors', url: 'https://aureoncare.tech/subprocessors.html' },
  { label: 'Deleting your account', url: 'https://aureoncare.tech/delete-account.html' },
];

/**
 * Account deletion by email, the fallback to the in-app deletion (More →
 * About → Delete my account): for an account that signs in only with Google
 * or Microsoft, for one blocked by a practice it administers, or for anyone
 * who would rather ask a person. The privacy office deletes the login and
 * explains what the practice must keep.
 */
export const accountDeletionMailto = (email: string | null | undefined): string => {
  const subject = encodeURIComponent('Account deletion request (AureonCare app)');
  const body = encodeURIComponent(
    `Please delete my AureonCare account${email ? ` (${email})` : ''}.\n\n` +
      'I understand my practice may be required by law to keep parts of my clinical record.'
  );
  return `mailto:privacy@aureoncare.tech?subject=${subject}&body=${body}`;
};
