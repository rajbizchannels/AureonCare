/**
 * Push notifications: the parts with no native code, so they can be tested in Node.
 *
 * The server sends `data` with every push (backend/services/pushNotifications.js):
 *   { type: 'message', threadId }            a new secure message
 *   { type: 'appointment', event, appointmentId }
 * Anything else opens the Notifications screen. Lock-screen text is generic by design; the app
 * shows the details once the person has unlocked it and signed in.
 */

export type PushData = { type?: string; threadId?: string; appointmentId?: string | null; event?: string } | null | undefined;

/** Where a tapped notification opens: a tab inside the signed-in "App" screen, or a stack screen. */
export type PushTarget =
  | { kind: 'tab'; screen: string; params?: Record<string, unknown> }
  | { kind: 'stack'; screen: string; params?: Record<string, unknown> };

export const pushTarget = (data: PushData, role: string | null | undefined): PushTarget => {
  const isPatient = role === 'patient';
  const type = data && typeof data === 'object' ? data.type : undefined;
  if (type === 'message') {
    return { kind: 'tab', screen: 'Messages', params: data && data.threadId ? { threadId: data.threadId } : undefined };
  }
  if (type === 'appointment') {
    return { kind: 'tab', screen: isPatient ? 'Visits' : 'Schedule',
      params: data && data.appointmentId ? { appointmentId: data.appointmentId } : undefined };
  }
  return { kind: 'stack', screen: 'Notifications' };
};

/** The platform name the server stores ('ios' | 'android' | 'web' | 'unknown'). */
export const platformName = (os: string | null | undefined): 'ios' | 'android' | 'web' | 'unknown' =>
  os === 'ios' || os === 'android' || os === 'web' ? os : 'unknown';

/** Whether to (re)register: notifications not turned off here, and the token changed or was never sent. */
export const shouldRegister = (enabledPref: string | null, storedToken: string | null, currentToken: string | null): boolean =>
  enabledPref !== 'off' && Boolean(currentToken) && storedToken !== currentToken;

/** Expo push tokens look like ExponentPushToken[xxxxxxxx]; anything else is not sent to the server. */
export const isExpoPushToken = (t: unknown): t is string =>
  typeof t === 'string' && /^(ExponentPushToken|ExpoPushToken)\[[A-Za-z0-9_-]{10,}\]$/.test(t.trim());
