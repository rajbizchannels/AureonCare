/**
 * Tap to Pay on the phone itself (no reader), through Stripe's Terminal SDK. The pure parts:
 * what a test-mode practice gets (Stripe's simulated reader), and plain-language messages for
 * the SDK's error codes. The SDK's native module is only in store and development builds,
 * never in Expo Go or the web preview.
 */

/** A connection token from a Stripe test-mode account: connect the simulated Tap to Pay reader. */
export const isTestToken = (secret: string | null | undefined): boolean => /^pst_test_/.test(String(secret ?? ''));

export interface TerminalError { code?: string; message?: string }

/** True when the staff member or the patient backed out, so nothing needs saying beyond "cancelled". */
export const wasCancelled = (e: TerminalError | null | undefined): boolean =>
  !!e && /cancel/i.test(String(e.code ?? ''));

export function tapToPayMessage(e: TerminalError | null | undefined): string {
  const code = String(e?.code ?? '');
  if (wasCancelled(e)) return 'Payment cancelled. Nothing was charged.';
  if (/TapToPayUnsupportedDevice|UnsupportedOperation|TapToPayUnsupportedOS|UNSUPPORTED/i.test(code)) {
    return 'This phone can’t take Tap to Pay. It needs an iPhone XS or newer on a recent iOS, or an Android phone with NFC.';
  }
  if (/TermsOfService|ToS|TosAcceptance/i.test(code)) {
    return 'Accept Apple’s Tap to Pay terms on this iPhone first (the prompt shows when you connect), then try again.';
  }
  if (/Passcode|DeviceBanned|Jailbroken|Tamper|Debug/i.test(code)) {
    return 'Tap to Pay is blocked on this phone. It needs a screen passcode and no developer options or modified system.';
  }
  if (/LocationServices|Location/i.test(code)) return 'Allow location access for AureonCare. Stripe needs it to take card payments.';
  if (/NFC/i.test(code)) return 'Turn on NFC in this phone’s settings, then try again.';
  if (/Declined|CardRead|CardRemoved|Timeout/i.test(code)) {
    return e?.message ? `The card wasn’t accepted: ${e.message}` : 'The card wasn’t accepted. Ask for another card or try again.';
  }
  if (/Network|Offline|Connection|NotConnected/i.test(code)) return 'No connection to Stripe. Check the internet connection and try again.';
  return e?.message || 'Tap to Pay could not take the payment.';
}
