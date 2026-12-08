import * as LocalAuthentication from 'expo-local-authentication';
import { prefs } from './storage';

/**
 * Face ID / Touch ID / fingerprint unlock for a session that is already
 * signed in. It does not replace the password or the server's session rules:
 * it only stops someone who picks up an unlocked phone from opening a
 * patient's record. The token still lives in the Keychain / Keystore and the
 * server still expires it.
 */

/** Seconds in the background before the app asks again. */
export const RELOCK_AFTER_MS = 60_000;

export interface BiometricSupport {
  available: boolean;
  /** "Face ID", "Touch ID", "fingerprint", or a generic word. */
  label: string;
}

export const biometricSupport = async (): Promise<BiometricSupport> => {
  try {
    const [hardware, enrolled, types] = await Promise.all([
      LocalAuthentication.hasHardwareAsync(),
      LocalAuthentication.isEnrolledAsync(),
      LocalAuthentication.supportedAuthenticationTypesAsync(),
    ]);
    const T = LocalAuthentication.AuthenticationType;
    const label = types.includes(T.FACIAL_RECOGNITION)
      ? 'Face unlock'
      : types.includes(T.FINGERPRINT)
        ? 'Fingerprint unlock'
        : 'Biometric unlock';
    return { available: hardware && enrolled, label };
  } catch {
    return { available: false, label: 'Biometric unlock' };
  }
};

export const biometricsEnabled = async (): Promise<boolean> => (await prefs.get('biometrics')) === 'on';

export const setBiometricsEnabled = (on: boolean): Promise<void> => prefs.set('biometrics', on ? 'on' : null);

/** Ask the OS to verify the person. The device passcode is the fallback. */
export const authenticate = async (promptMessage = 'Unlock AureonCare'): Promise<boolean> => {
  try {
    const result = await LocalAuthentication.authenticateAsync({
      promptMessage,
      cancelLabel: 'Cancel',
      disableDeviceFallback: false,
    });
    return result.success;
  } catch {
    return false;
  }
};
