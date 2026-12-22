/**
 * Public legal pages linked from More → About (the subprocessor list is
 * linked from the privacy policy). Pages served by the web app at app.aureoncare.tech (frontend/public/*.html).
 * Both stores require the privacy policy to be reachable from inside the app,
 * not only from the listing.
 */
export const LEGAL_LINKS: readonly { label: string; url: string }[] = [
  { label: 'Privacy policy', url: 'https://app.aureoncare.tech/privacy.html' },
  { label: 'Terms of service', url: 'https://app.aureoncare.tech/terms.html' },
];

/**
 * The public account-deletion page. The app shows the same information on
 * its own Delete my account screen; this URL is for the store listings
 * (Google Play requires a web page reachable without the app).
 */
export const DELETE_ACCOUNT_URL = 'https://app.aureoncare.tech/delete-account.html';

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
