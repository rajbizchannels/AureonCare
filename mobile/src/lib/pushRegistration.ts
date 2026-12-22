/**
 * Registering this phone for push notifications, and handling taps.
 *
 * After sign-in the app asks for permission (once; the system remembers the answer), gets this
 * phone's Expo push token and sends it to the server for the signed-in account. Sign-out tells
 * the server to stop, before the credential is dropped. More → Notifications can turn it off on
 * this phone only.
 *
 * The Expo push token needs the EAS project id (app.json → extra.eas.projectId, written by
 * `eas init`). Without it — and on simulators, which cannot receive pushes — registration is
 * skipped quietly.
 */
import { Platform } from 'react-native';
import Constants from 'expo-constants';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import type { ApiClient } from './api';
import { prefs } from './storage';
import { isExpoPushToken, platformName, shouldRegister } from './push';

// Shown in the foreground too: a banner and the sound, like any messaging app.
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false,
  }),
});

const projectId = (): string | undefined =>
  (Constants.expoConfig?.extra as { eas?: { projectId?: string } } | undefined)?.eas?.projectId
  ?? (Constants as unknown as { easConfig?: { projectId?: string } }).easConfig?.projectId;

export type PushSetupResult = 'registered' | 'unchanged' | 'denied' | 'off' | 'unsupported' | 'failed';

/** Ask for permission if needed and send this phone's token to the server. */
export async function registerForPush(api: ApiClient, { ask = true }: { ask?: boolean } = {}): Promise<PushSetupResult> {
  try {
    const enabled = await prefs.get('pushEnabled');
    if (enabled === 'off') return 'off';
    if (!Device.isDevice || !projectId()) return 'unsupported';

    if (Platform.OS === 'android') {
      await Notifications.setNotificationChannelAsync('default', {
        name: 'AureonCare', importance: Notifications.AndroidImportance.HIGH,
        lockscreenVisibility: Notifications.AndroidNotificationVisibility.PRIVATE,
      });
    }
    let { status } = await Notifications.getPermissionsAsync();
    if (status !== 'granted' && ask) ({ status } = await Notifications.requestPermissionsAsync());
    if (status !== 'granted') return 'denied';

    const { data: token } = await Notifications.getExpoPushTokenAsync({ projectId: projectId() });
    if (!isExpoPushToken(token)) return 'failed';
    const stored = await prefs.get('pushToken');
    if (!shouldRegister(enabled, stored, token)) return 'unchanged';
    await api.registerPushDevice({ token, platform: platformName(Platform.OS), appVersion: Constants.expoConfig?.version ?? null });
    await prefs.set('pushToken', token);
    return 'registered';
  } catch (e) {
    console.warn('[push] registration failed', e);
    return 'failed';
  }
}

/** Tell the server to stop pushing to this phone. Never throws: sign-out must always work. */
export async function unregisterPush(api: ApiClient): Promise<void> {
  try {
    const token = await prefs.get('pushToken');
    if (token) await api.unregisterPushDevice(token);
  } finally {
    await prefs.set('pushToken', null);
  }
}

/** More → Notifications switch. Turning it on registers straight away. */
export async function setPushEnabled(api: ApiClient, on: boolean): Promise<PushSetupResult> {
  if (!on) {
    await prefs.set('pushEnabled', 'off');
    await unregisterPush(api);
    return 'off';
  }
  await prefs.set('pushEnabled', null);
  await prefs.set('pushToken', null);
  return registerForPush(api, { ask: true });
}

export const isPushEnabled = async (): Promise<boolean> => (await prefs.get('pushEnabled')) !== 'off';

/** Calls `onTap(data)` for a notification the person taps (also the one that cold-started the app). */
export function listenForTaps(onTap: (data: Record<string, unknown> | undefined) => void): () => void {
  const sub = Notifications.addNotificationResponseReceivedListener((r) => {
    onTap(r.notification.request.content.data as Record<string, unknown> | undefined);
  });
  Notifications.getLastNotificationResponseAsync()
    .then((r) => { if (r) onTap(r.notification.request.content.data as Record<string, unknown> | undefined); })
    .catch(() => undefined);
  return () => sub.remove();
}
