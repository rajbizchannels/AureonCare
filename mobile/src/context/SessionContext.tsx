import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import {
  ApiClient, ApiError,
  type Account, type Credential, type UnauthorizedReason,
} from '@/lib/api';
import {
  can as canDo, canAdmin as canDoAdmin, shellFor,
  type Action, type AdminGrants, type Module, type Role, type Shell,
} from '@/lib/permissions';
import { credentials, prefs } from '@/lib/storage';
import { clearDocumentCache } from '@/lib/viewer';
import { registerForPush, unregisterPush } from '@/lib/pushRegistration';
import { DEFAULT_SERVER_URL, loadServerUrl, saveServerUrl } from '@/lib/server';
import * as Crypto from 'expo-crypto';
import * as Linking from 'expo-linking';
import * as WebBrowser from 'expo-web-browser';
import {
  base64ToBase64Url, landingFor, parseReturnUrl, returnErrorMessage, startUrl, verifierFromBytes,
  type Provider,
} from '@/lib/socialSignIn';

/**
 * Who is signed in, against which server, and with which credential.
 *
 * The shell a person sees is derived from `account.role` and nothing else —
 * the app never asks. Everything role-shaped is exposed from here (`shell`,
 * `can`, `canAdmin`) so no screen has to reach for the matrix itself and no
 * two screens can disagree about what a receptionist may open.
 */

type Status = 'loading' | 'signed-out' | 'signed-in';

/**
 * Sign-in is not always one step. When the practice requires a second factor
 * the password call comes back with the challenge and no token, and the screen
 * asks for the code. Modelled as a returned value rather than a thrown error
 * because it is a normal outcome, not a failure.
 */
export type SignInOutcome =
  | { kind: 'signed-in' }
  | { kind: 'mfa-required'; message: string }
  | { kind: 'mfa-enrolment-required'; message: string; enrolmentToken: string | null };


/** Google/Microsoft sign-in: done, cancelled, or a 2FA step still to take. */
export type ProviderOutcome =
  | 'signed-in'
  | 'cancelled'
  | { kind: 'mfa-code'; ticket: string; message: string }
  | { kind: 'mfa-enrolment-required'; enrolmentToken: string; message: string };

/** Why the last session ended on its own: the server's reasons, or the account was deleted. */
export type EndedReason = UnauthorizedReason | 'deleted';

interface SessionValue {
  status: Status;
  account: Account | null;
  role: Role | undefined;
  shell: Shell;
  serverUrl: string;
  api: ApiClient;
  isPatient: boolean;
  /**
   * True when the credential is a portal session rather than a staff JWT.
   * The portal's self-service routes authorise on that session, so a patient
   * holding a staff-issued JWT cannot reach them — screens check this and say
   * so rather than letting the call 401.
   */
  actorIsPortal: boolean;
  /**
   * True when this session was restored from the Keychain at launch rather
   * than just signed into, which is when biometric unlock asks (BiometricGate).
   */
  restoredSession: boolean;
  /** Set when the last session ended by itself, so sign-in can say why. */
  endedReason: EndedReason | null;
  can(module: Module, action?: Action): boolean;
  canAdmin(key: keyof AdminGrants): boolean;
  signInWithPassword(email: string, password: string, mfaCode?: string): Promise<SignInOutcome>;
  /** 2FA set-up during sign-in (the practice requires it): start with the ticket the sign-in returned. */
  startMfaSetup(enrolmentToken: string): Promise<{ base32: string; otpauthUrl: string; qrDataUrl: string | null }>;
  /**
   * Finish it with a code from the new authenticator. Returns the recovery codes to show once,
   * and `enter`, which opens the app — called after the person confirms they saved them.
   */
  finishMfaSetup(enrolmentToken: string, code: string): Promise<{ backupCodes: string[]; enter: () => Promise<void> }>;
  /**
   * Google / Microsoft in the system browser, brokered by the server. Resolves 'cancelled'
   * when the person closed the browser or declined; throws with a message to show otherwise.
   */
  signInWithProvider(provider: Provider): Promise<ProviderOutcome>;
  /** The 2FA code after a Google/Microsoft sign-in that asked for one. */
  finishMfaCode(mfaTicket: string, code: string): Promise<void>;
  /**
   * A fresh Google/Microsoft sign-in that proves who is holding the phone without starting a
   * session: the one-time code and its verifier, for the server to redeem (account deletion).
   */
  confirmWithProvider(provider: Provider): Promise<{ mobileCode: string; codeVerifier: string } | null>;
  signOut(): Promise<void>;
  /**
   * After the server deleted the account: forget everything this device holds
   * for it (tokens, cached account, unlock setting, calendar links, documents)
   * and land on sign-in with a note. No logout call: the server has already
   * ended every session.
   */
  accountDeleted(): Promise<void>;
  changeServer(origin: string): Promise<void>;
  /** Re-read the account, so a role change lands without a sign-out. */
  refreshAccount(): Promise<void>;
  /** Continue in another practice this account belongs to. */
  switchPractice(practiceId: string): Promise<void>;
}

const SessionContext = createContext<SessionValue | null>(null);

export const useSession = (): SessionValue => {
  const value = useContext(SessionContext);
  if (!value) throw new Error('useSession must be used inside <SessionProvider>');
  return value;
};

export const SessionProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [status, setStatus] = useState<Status>('loading');
  const [account, setAccount] = useState<Account | null>(null);
  const [serverUrl, setServerUrl] = useState<string>(DEFAULT_SERVER_URL);
  const [credential, setCredential] = useState<Credential | null>(null);
  const [endedReason, setEndedReason] = useState<EndedReason | null>(null);
  const [restoredSession, setRestoredSession] = useState(false);

  // One client instance per (server, credential) pair rather than one per call,
  // so a token refresh or server change propagates everywhere at once.
  const api = useMemo(() => new ApiClient(serverUrl, credential), [serverUrl, credential]);

  // Push notifications: register this phone for the signed-in account (asks for permission the
  // first time). A no-op on simulators, without an EAS project id, or when turned off here.
  useEffect(() => {
    if (status !== 'signed-in' || !credential) return;
    registerForPush(api).catch(() => undefined);
  }, [status, credential, api]);

  // ── Boot: restore server, then any stored credential ─────────────────────
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const url = await loadServerUrl();
      const staff = await credentials.getStaffToken();
      const portal = await credentials.getPortalToken();
      const storedAccount = await prefs.get('account');

      if (cancelled) return;
      setServerUrl(url);

      const parsed = storedAccount ? (JSON.parse(storedAccount) as Account) : null;
      if (parsed && (staff || portal)) {
        setCredential(
          staff
            ? { kind: 'staff', token: staff }
            : { kind: 'portal', token: portal as string, patientId: parsed.id }
        );
        setAccount(parsed);
        setRestoredSession(true);
        setStatus('signed-in');
      } else {
        setStatus('signed-out');
      }
    })().catch(() => {
      if (!cancelled) setStatus('signed-out');
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const establish = useCallback(async (next: Credential, nextAccount: Account) => {
    if (next.kind === 'staff') {
      await credentials.setStaffToken(next.token);
      await credentials.setPortalToken(null);
    } else {
      await credentials.setPortalToken(next.token);
      await credentials.setStaffToken(null);
    }
    await prefs.set('account', JSON.stringify(nextAccount));
    setCredential(next);
    setAccount(nextAccount);
    setEndedReason(null);
    setRestoredSession(false);
    setStatus('signed-in');
  }, []);

  /**
   * One email box, two backends. Staff live in `users` and get a JWT; portal
   * patients live in `patients` and get a session token. The person should not
   * have to know which they are, so this tries staff first and falls back to
   * the portal — and only reports failure when both refuse.
   *
   * The second factor interrupts that fallback. A 401 carrying `mfaRequired`
   * means the staff password was *correct*, so trying the portal with it would
   * be both pointless and a wasted rate-limit slot — and the person would be
   * told "invalid email or password" about a password that was right.
   */
  const startMfaSetup = useCallback(
    (enrolmentToken: string) => new ApiClient(serverUrl, null).mfaSetupAtSignIn(enrolmentToken),
    [serverUrl]
  );

  const finishMfaSetup = useCallback(
    async (enrolmentToken: string, code: string) => {
      const { token, user, backupCodes } = await new ApiClient(serverUrl, null).mfaFinishSetupAtSignIn(enrolmentToken, code);
      return { backupCodes: backupCodes || [], enter: () => establish({ kind: 'staff', token }, user) };
    },
    [serverUrl, establish]
  );

  const finishMfaCode = useCallback(
    async (mfaTicket: string, code: string) => {
      const { token, user } = await new ApiClient(serverUrl, null).mfaCodeAtSignIn(mfaTicket, code);
      await establish({ kind: 'staff', token }, user);
    },
    [serverUrl, establish]
  );

  const signInWithPassword = useCallback(
    async (email: string, password: string, mfaCode?: string): Promise<SignInOutcome> => {
      const client = new ApiClient(serverUrl, null);

      try {
        const { token, user } = await client.signInStaff(email, password, mfaCode);
        await establish({ kind: 'staff', token }, user);
        return { kind: 'signed-in' };
      } catch (error) {
        if (error instanceof ApiError && error.mfaRequired) {
          return { kind: 'mfa-required', message: error.message };
        }
        if (error instanceof ApiError && error.mfaEnrolmentRequired) {
          return { kind: 'mfa-enrolment-required', message: error.message, enrolmentToken: error.enrolmentToken };
        }
        // 403 `patientAccount` is not a refusal to act on — it is the staff
        // endpoint saying "right password, wrong door". Without it in this
        // list the error escaped and every patient was told their correct
        // password was invalid.
        const isAuthFailure =
          error instanceof ApiError &&
          (error.status === 401 || error.status === 404 || error.patientAccount);
        if (!isAuthFailure) throw error;
      }

      // A code was entered, so this is the second leg of a staff sign-in. The
      // portal has no second factor, so falling through to it here would turn
      // "that code is not valid" into "invalid email or password".
      if (mfaCode) throw new ApiError(401, 'That code is not valid.');

      const portal = await client.signInPortal(email, password);
      await establish(
        { kind: 'portal', token: portal.sessionToken, patientId: portal.patient.id },
        { ...portal.patient, role: 'patient' }
      );
      return { kind: 'signed-in' };
    },
    [serverUrl, establish]
  );

  /** The browser leg of a Google/Microsoft sign-in: a one-time code and its verifier, or null if cancelled. */
  const providerHandoff = useCallback(
    async (provider: Provider): Promise<{ code: string; verifier: string } | null> => {
      // PKCE between this app and the server: whoever else receives the app link cannot
      // redeem the code without this verifier.
      const verifier = verifierFromBytes(Crypto.getRandomBytes(64));
      const challenge = base64ToBase64Url(await Crypto.digestStringAsync(
        Crypto.CryptoDigestAlgorithm.SHA256, verifier, { encoding: Crypto.CryptoEncoding.BASE64 }
      ));
      // aureoncare://auth in a build; exp://…/--/auth in Expo Go (the server must allow it).
      const redirect = Linking.createURL('auth');
      const result = await WebBrowser.openAuthSessionAsync(
        startUrl(serverUrl, provider, redirect, challenge), redirect
      );
      if (result.type !== 'success') return null;
      const back = parseReturnUrl(result.url);
      if (back.kind === 'error') {
        const message = returnErrorMessage(provider, back);
        if (!message) return null;
        throw new ApiError(400, message);
      }
      return { code: back.code, verifier };
    },
    [serverUrl]
  );

  const confirmWithProvider = useCallback(
    async (provider: Provider) => {
      const h = await providerHandoff(provider);
      return h ? { mobileCode: h.code, codeVerifier: h.verifier } : null;
    },
    [providerHandoff]
  );

  const signInWithProvider = useCallback(
    async (provider: Provider): Promise<ProviderOutcome> => {
      const h = await providerHandoff(provider);
      if (!h) return 'cancelled';
      const back = { code: h.code };
      const verifier = h.verifier;

      const client = new ApiClient(serverUrl, null);
      let redeemed;
      try {
        redeemed = await client.redeemMobileOAuth(back.code, verifier);
      } catch (error) {
        // Two-factor applies to Google/Microsoft too: the code, or setting it up first.
        if (error instanceof ApiError && error.mfaTicket) {
          return { kind: 'mfa-code', ticket: error.mfaTicket, message: error.message };
        }
        if (error instanceof ApiError && error.mfaEnrolmentRequired && error.enrolmentToken) {
          return { kind: 'mfa-enrolment-required', enrolmentToken: error.enrolmentToken, message: error.message };
        }
        throw error;
      }
      const landing = landingFor(redeemed);
      if (landing.kind === 'portal') {
        await establish(
          { kind: 'portal', token: landing.sessionToken, patientId: landing.patient.id },
          { ...(landing.patient as unknown as Account), role: 'patient' } as Account
        );
      } else {
        await establish({ kind: 'staff', token: landing.token }, landing.user as Account);
      }
      return 'signed-in';
    },
    [serverUrl, establish, providerHandoff]
  );

  const endSession = useCallback(async (reason: EndedReason | null) => {
    // Cookies older builds let the phone keep would otherwise ride along with the next sign-in.
    void new ApiClient(serverUrl, null).clearServerCookies();
    await credentials.clear();
    await prefs.set('account', null);
    // Downloaded PDFs and documents are health information: none survive the session.
    await clearDocumentCache();
    setCredential(null);
    setAccount(null);
    setEndedReason(reason);
    setStatus('signed-out');
  }, [serverUrl]);

  /**
   * Signing out tells the server first.
   *
   * `/auth/logout` bumps `token_version`, which revokes the JWT on every
   * device; the portal route deletes the session row. Clearing only the
   * Keychain left a live token on a phone someone had just handed back. The
   * call cannot block the local clear — if the network is down, getting the
   * person off this device still has to work.
   *
   * Not called for a session the server has already rejected: the credential
   * is dead, and a revocation request with it would only 401.
   */
  const signOut = useCallback(async () => {
    // Stop pushes to this phone first, while the credential still works.
    if (credential) await unregisterPush(api).catch(() => undefined);
    if (credential) await api.signOut();
    await endSession(null);
  }, [api, credential, endSession]);

  const accountDeleted = useCallback(async () => {
    await Promise.all([
      prefs.set('biometrics', null),
      prefs.set('calendarLinks', null),
    ]);
    await endSession('deleted');
  }, [endSession]);

  /**
   * A rejected credential ends the session rather than leaving the app in a
   * signed-in state where every screen fails. Routine rather than exceptional:
   * the backend can revoke a JWT (SEC-09), portal sessions lapse after 24h,
   * and a practice can set an idle timeout that signs people out mid-shift.
   *
   * The reason is carried through so the sign-in screen can say "signed out
   * after 15 minutes of inactivity" instead of silently reappearing.
   */
  useEffect(() => {
    // One check at a time: coming back to the app reloads every open screen at once.
    let checking = false;
    let alive = true;
    api.setUnauthorizedHandler((reason) => {
      // An idle timeout is the server saying the session is over: no need to ask again.
      if (reason === 'timed-out') {
        void endSession(reason);
        return;
      }
      // A 401 can also be one route refusing this kind of account. Sign out only when the
      // session itself is refused, or a refresh on returning from the share sheet ended it.
      if (checking) return;
      checking = true;
      void api
        .sessionAlive()
        .then((ok) => {
          if (alive && !ok) void endSession(reason);
        })
        .finally(() => {
          checking = false;
        });
    });
    return () => {
      alive = false;
      api.setUnauthorizedHandler(null);
    };
  }, [api, endSession]);

  /**
   * Roles change while someone is signed in — a nurse is promoted, a locum's
   * access is narrowed. The stored account is a cache of the last sign-in, so
   * this re-reads it from the server and re-renders the shell if it moved.
   */
  const refreshAccount = useCallback(async () => {
    if (!credential) return;
    const fresh = await api.me();
    await prefs.set('account', JSON.stringify(fresh));
    setAccount((prev) => ({ ...prev, ...fresh }));
  }, [api, credential]);

  /**
   * Continue in another practice.
   *
   * One person can work at several, and hold a *different role* in each — a
   * nurse at one, an admin at another. So this is not a filter over the same
   * session: the server issues a new token for the new membership, and the
   * app adopts the account that comes back with it. The shell re-derives,
   * because `shellFor(role)` reads the account that just changed.
   *
   * `establish` replaces the stored credential, so the old practice's token
   * is gone from the Keychain rather than lingering beside the new one.
   */
  const switchPractice = useCallback(
    async (practiceId: string) => {
      const { token, user } = await api.switchPractice(practiceId);
      await establish({ kind: 'staff', token }, user);
    },
    [api, establish]
  );

  /**
   * Changing the server invalidates the session by definition — the token was
   * issued by a different deployment — so this signs out rather than leaving a
   * credential that will start 401ing on the next request.
   */
  const changeServer = useCallback(
    async (origin: string) => {
      await saveServerUrl(origin);
      setServerUrl(origin);
      await signOut();
    },
    [signOut]
  );

  const role = account?.role;

  const value = useMemo<SessionValue>(
    () => ({
      status,
      account,
      role,
      shell: shellFor(role),
      serverUrl,
      api,
      isPatient: role === 'patient',
      actorIsPortal: credential?.kind === 'portal',
      endedReason,
      restoredSession,
      can: (module, action = 'view') => canDo(role, module, action),
      canAdmin: (key) => canDoAdmin(role, key),
      signInWithPassword,
      startMfaSetup,
      finishMfaSetup,
      finishMfaCode,
      signInWithProvider,
      confirmWithProvider,
      signOut,
      accountDeleted,
      changeServer,
      refreshAccount,
      switchPractice,
    }),
    [
      status, account, role, serverUrl, api, endedReason, credential, restoredSession,
      signInWithPassword, startMfaSetup, finishMfaSetup, finishMfaCode, signInWithProvider, confirmWithProvider, signOut, accountDeleted, changeServer, refreshAccount,
      switchPractice,
    ]
  );

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
};
