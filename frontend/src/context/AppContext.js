import { showToast } from '../utils/toast';
import React, { createContext, useState, useEffect, useContext, useCallback } from 'react';
import api, { PORTAL_MARKER } from '../api/apiService';
import {
  wasThisTabReloaded, installTabMarker, anotherSignedInTab, broadcast, onTabMessage,
} from '../utils/sessionTab';
import { getTranslations } from '../config/translations';
import { getInitialLanguage, getCurrentLanguage, normalizeLanguage, saveLanguage, setCurrentLanguage, isRtl } from '../utils/language';

// Create the context
const AppContext = createContext();

const OAUTH_DEPARTURE_KEY = 'aureoncare.oauthDeparture';
const OAUTH_DEPARTURE_TTL_MS = 15 * 60 * 1000;

/**
 * Record that we are about to hand the browser to an external OAuth provider.
 *
 * Call this immediately before navigating away. The return trip is a fresh page
 * load, which would otherwise be treated as a refresh and end the session — the
 * user would come back from Google only to face the login page.
 */
export const markOAuthDeparture = () => {
  try {
    sessionStorage.setItem(OAUTH_DEPARTURE_KEY, String(Date.now()));
  } catch (error) {
    /* storage unavailable — the return trip will just ask for a fresh login */
  }
};

/** True when this page load is the return leg of an OAuth round trip. */
const isOAuthReturn = () => {
  try {
    const departedAt = Number(sessionStorage.getItem(OAUTH_DEPARTURE_KEY));
    sessionStorage.removeItem(OAUTH_DEPARTURE_KEY);
    return Boolean(departedAt) && Date.now() - departedAt < OAUTH_DEPARTURE_TTL_MS;
  } catch (error) {
    return false;
  }
};

/**
 * Forget what this tab remembered about a session. Used when a page load starts a NEW
 * browser session, and whenever the signed-in identity ends.
 */
const clearStoredSession = () => {
  try {
    sessionStorage.removeItem('isAuthenticated');
    sessionStorage.removeItem('user');
    sessionStorage.removeItem('token');
    sessionStorage.removeItem('portalSessionToken');
    sessionStorage.removeItem('portalSessionActive');
  } catch (error) {
    /* storage unavailable — nothing to clear */
  }
};

/**
 * How this page load began (SEC-40, option b). Evaluated once per page load, BEFORE the tab
 * marker is refreshed:
 *   - a reload of this tab, or the return leg of an OAuth round trip the app started,
 *     resumes — once the server confirms the session (see bootstrapSession);
 *   - anything else is a new browser session and starts signed out.
 *
 * This replaced "every page load starts signed out", which only cleared the screen: the
 * HttpOnly session cookie stayed valid on the server, so the user looked logged out while
 * their session could still read patient data, and the tab's remembered identity could
 * disagree with the cookie it shared with other tabs.
 */
const BOOT = {
  resume: isOAuthReturn() || wasThisTabReloaded(),
};
installTabMarker();

// AppProvider component
const AppProvider = ({ children }) => {
  // Authentication and UI state - use sessionStorage for authentication (clears on tab/window close)
  // Never initialised from storage: who is signed in is decided by the server during
  // bootstrapSession below. `sessionChecking` covers that moment so no sign-in page flashes.
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [sessionChecking, setSessionChecking] = useState(true);
  // Shown on the sign-in page when another tab ended or replaced this tab's session.
  const [sessionNotice, setSessionNotice] = useState(null);
  const [showForgotPassword, setShowForgotPassword] = useState(false);
  const [currentModule, setCurrentModule] = useState('dashboard');
  const [currentView, setCurrentView] = useState('list');
  // Browser language (or a choice saved from a public-page footer) until a signed-in
  // user's profile language replaces it.
  const [language, setLanguage] = useState(getInitialLanguage);

  useEffect(() => {
    setCurrentLanguage(language);
    document.documentElement.lang = language;
  }, [language]);

  // A visitor picking a language on a public page: show it and remember it.
  const chooseLanguage = useCallback((code) => {
    const lang = normalizeLanguage(code);
    if (!lang) return;
    saveLanguage(lang);
    setLanguage(lang);
  }, []);
  const [theme, setTheme] = useState('dark');
  // Tailwind's `dark:` variants follow this class (darkMode: 'class'), so they track the
  // app's own theme toggle rather than the operating system's colour scheme.
  useEffect(() => {
    try { document.documentElement.classList.toggle('dark', theme === 'dark'); } catch (_) { /* no DOM */ }
  }, [theme]);
  const [planTier, setPlanTier] = useState('professional');
  // True once the practice's real plan is known (read at the start of fetchAllData). Screens that
  // differ by plan — the Listing home, the messages badge — wait for it.
  const [planResolved, setPlanResolved] = useState(false);
  const [selectedItem, setSelectedItem] = useState(null);
  const [showNotifications, setShowNotifications] = useState(false);
  const [showSearch, setShowSearch] = useState(false);
  const [showAIAssistant, setShowAIAssistant] = useState(false);
  const [showForm, setShowForm] = useState(null);
  const [editingItem, setEditingItem] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [showChangePassword, setShowChangePassword] = useState(false);
  const [appointmentViewType, setAppointmentViewType] = useState('list'); // 'list' or 'calendar'
  const [calendarViewType, setCalendarViewType] = useState('week'); // 'day' or 'week'
  const [currency, setCurrency] = useState('USD');

  // Data state
  const [appointments, setAppointments] = useState([]);
  const [patients, setPatients] = useState([]);
  const [claims, setClaims] = useState([]);
  const [payments, setPayments] = useState([]);
  const [notifications, setNotifications] = useState([]);
  const [tasks, setTasks] = useState([]);
  const [users, setUsers] = useState([]);

  // User state - stored in sessionStorage (clears on tab close, not readable cross-tab)
  const [user, setUser] = useState(() => {
    // One-time migration: remove stale 'user' entry left in localStorage by the old code.
    try { localStorage.removeItem('user'); } catch (error) { /* storage unavailable */ }
    return null;   // set from the server's answer, never from storage
  });

  // Persist authentication status to sessionStorage (clears on tab/window close)
  useEffect(() => {
    try {
      if (isAuthenticated) {
        sessionStorage.setItem('isAuthenticated', 'true');
      } else {
        sessionStorage.removeItem('isAuthenticated');
        sessionStorage.removeItem('user');
        sessionStorage.removeItem('portalSessionToken');
        sessionStorage.removeItem('portalSessionActive');
      }
    } catch (error) {
      console.error('Error saving authentication status:', error);
    }
  }, [isAuthenticated]);

  // Persist user data to sessionStorage whenever it changes
  useEffect(() => {
    try {
      if (user) {
        // SEC-15: persist ONLY non-PHI identity/UI fields. The full record (and the
        // patient's clinical fields in particular) must not sit in web storage where any
        // injected script can read it; views fetch what they need from the API.
        const PERSISTABLE = [
          'id', 'role', 'active_role', 'activeRole', 'email',
          'first_name', 'last_name', 'firstName', 'lastName', 'name',
          'avatar', 'language', 'country', 'timezone', 'specialty',
          'status', 'preferences', 'practice', 'practice_id', 'practiceId', 'phone',
        ];
        const minimal = {};
        for (const k of PERSISTABLE) if (user[k] !== undefined) minimal[k] = user[k];
        sessionStorage.setItem('user', JSON.stringify(minimal));
      } else {
        sessionStorage.removeItem('user');
      }
    } catch (error) {
      console.error('Error saving user to sessionStorage:', error);
    }
  }, [user]);

  // Sync language and theme when user changes (e.g., after login or profile update)
  useEffect(() => {
    if (user) {
      // Language mapping: full names to codes
      const languageMap = {
        'English': 'en',
        'Spanish': 'es',
        'French': 'fr',
        'German': 'de',
        'Arabic': 'ar'
      };

      // Load language from user profile setting (with fallback to preferences)
      // No profile language keeps the one already on screen (browser or footer choice).
      let userLanguage = null;
      if (user.language) {
        userLanguage = normalizeLanguage(languageMap[user.language] || user.language);
      } else if (user.preferences?.language) {
        userLanguage = normalizeLanguage(user.preferences.language);
      }
      if (userLanguage) setLanguage(userLanguage);

      // Sync theme from user preferences
      if (user.preferences?.darkMode !== undefined) {
        setTheme(user.preferences.darkMode ? 'dark' : 'light');
      }

      // Load plan tier from preferences
      if (user.preferences?.planTier) {
        setPlanTier(user.preferences.planTier);
      }
    }
  }, [user]);

  // ── Session: resume on reload, start signed out in a new browser session ────────────
  /** Who the server says this browser's session belongs to, or null. */
  const sessionFromServer = useCallback(async () => {
    let portalHint = false;
    try { portalHint = Boolean(sessionStorage.getItem(PORTAL_MARKER)); } catch { portalHint = false; }
    const staff = async () => { try { return await api.getCurrentUser(); } catch { return null; } };
    const portal = async () => { try { return (await api.getPortalSession()).patient || null; } catch { return null; } };
    // Ask the likelier one first; fall back to the other.
    return portalHint ? ((await portal()) || (await staff())) : ((await staff()) || (await portal()));
  }, []);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        if (BOOT.resume) {
          const who = await sessionFromServer();
          if (!alive) return;
          if (who) {
            setUser(who);
            setIsAuthenticated(true);
          } else {
            clearStoredSession();
          }
        } else {
          // A new browser session starts signed out — on the server too, unless another
          // AureonCare tab in this browser is still signed in (its session is left alone).
          clearStoredSession();
          if (!(await anotherSignedInTab())) {
            await api.endBrowserSession().catch(() => {});
          }
        }
      } finally {
        if (alive) setSessionChecking(false);
      }
    })();
    return () => { alive = false; };
  }, [sessionFromServer]);

  // Tell the other tabs when the signed-in identity changes (sign-in, sign-out, restore),
  // and react to theirs. A change made because ANOTHER tab said so is not re-broadcast.
  const lastIdentity = React.useRef(null);
  const quietChange = React.useRef(false);
  const currentId = isAuthenticated && user ? String(user.id) : null;
  useEffect(() => {
    if (sessionChecking) return;
    if (currentId === lastIdentity.current) return;
    const previous = lastIdentity.current;
    lastIdentity.current = currentId;
    if (quietChange.current) { quietChange.current = false; return; }
    if (previous !== null || currentId !== null) broadcast({ type: 'session', userId: currentId });
  }, [currentId, sessionChecking]);

  const dropSession = useCallback((notice) => {
    quietChange.current = true;
    api.clearToken();
    clearStoredSession();
    setIsAuthenticated(false);
    setUser(null);
    if (notice) setSessionNotice(notice);
  }, []);

  useEffect(() => onTabMessage((msg) => {
    if (msg.type === 'ping') {
      if (isAuthenticated) broadcast({ type: 'pong', nonce: msg.nonce });
      return;
    }
    // Phase 1: the session cookie is shared by every tab, so when one tab switches practice
    // the others must reload into it rather than keep showing the previous practice's data.
    if (msg.type === 'practice-switched') {
      if (isAuthenticated) window.location.reload();
      return;
    }
    if (msg.type !== 'session' || !isAuthenticated || !user) return;
    if (msg.userId === null) {
      dropSession(getTranslations(getCurrentLanguage()).appSignedOutOtherTab || 'You signed out in another tab.');
    } else if (String(msg.userId) !== String(user.id)) {
      // The session cookie is shared by every tab: another tab signed in as someone else,
      // so this tab must not keep showing — or acting as — the previous person.
      dropSession(getTranslations(getCurrentLanguage()).appSignedOutDifferentUser || 'Someone signed in as a different user in another tab, so this tab was signed out.');
    }
  }), [isAuthenticated, user, dropSession]);

  // When the tab comes back into focus, confirm the session still belongs to the person on
  // screen (it may have expired, timed out for inactivity, or been replaced).
  useEffect(() => {
    if (!isAuthenticated) return undefined;
    let last = 0;
    const check = async () => {
      // Closing a file picker hands focus back to the page: that is someone mid-upload,
      // not someone returning to a stale tab, so it is no time to re-check the session.
      const active = typeof document !== 'undefined' ? document.activeElement : null;
      if (active && active.tagName === 'INPUT' && active.type === 'file') return;
      if (Date.now() - last < 30 * 1000) return;
      last = Date.now();
      let who = await sessionFromServer();
      // One failed look-up (a dropped request as the tab wakes) must not sign anyone out:
      // ask again before believing the session has gone.
      if (!who) {
        await new Promise((resolve) => setTimeout(resolve, 1500));
        who = await sessionFromServer();
      }
      if (!who) dropSession(getTranslations(getCurrentLanguage()).appSessionEnded || 'Your session has ended. Please sign in again.');
      else if (user && String(who.id) !== String(user.id)) {
        dropSession(getTranslations(getCurrentLanguage()).appSignedOutDifferentUser || 'Someone signed in as a different user in another tab, so this tab was signed out.');
      }
    };
    window.addEventListener('focus', check);
    return () => window.removeEventListener('focus', check);
  }, [isAuthenticated, user, sessionFromServer, dropSession]);

  // Once the signed-in identity ends, nothing of theirs stays in memory for whoever signs
  // in next on this tab.
  useEffect(() => {
    if (isAuthenticated) return;
    setAppointments([]); setPatients([]); setClaims([]); setPayments([]);
    setNotifications([]); setTasks([]); setUsers([]);
    setSelectedItem(null); setEditingItem(null);
  }, [isAuthenticated]);
  // Arriving from the trial confirmation link, or back from subscribing on Stripe.
  useEffect(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      const trial = params.get('trial');
      const notices = {
        ready: 'Your free trial workspace is ready — sign in with the email and password you chose, then set up two-factor authentication with an authenticator app on your phone (required). It includes sample data to explore; remove it any time under Settings → Import Data.',
        expired: 'That confirmation link has expired or was already used. If your workspace is ready, sign in; otherwise start the trial again.',
        failed: 'We could not create your workspace. Please try again, or contact support@aureoncare.tech.',
        domain: 'Your email domain is now verified by an existing practice on AureonCare, so a new practice cannot be created with it. Ask that practice\'s administrator to invite you, or use "Ask to join".',
      };
      const listingDone = params.get('listing') === 'ready' ? 'Your free listing is ready — sign in (you will set up two-factor authentication first) to set up your public page and online booking.' : null;
      const msg = listingDone || (trial ? notices[trial] : null) || (params.get('subscribed') === '1' ? 'Thank you — your subscription is being set up. It shows under Settings → Subscription Plans within a minute.' : null);
      if (msg) {
        setSessionNotice(msg);
        params.delete('trial'); params.delete('subscribed'); params.delete('listing');
        const q = params.toString();
        window.history.replaceState(null, '', window.location.pathname + (q ? `?${q}` : '') + window.location.hash);
      }
    } catch { /* no URL params */ }
  }, []);
  useEffect(() => { if (isAuthenticated) setSessionNotice(null); }, [isAuthenticated]);
  useEffect(() => { if (!isAuthenticated) setPlanResolved(false); }, [isAuthenticated]);

  /**
   * Fetches all data from the backend API
   * @param {boolean} includeUser - Whether to fetch user data (only after authentication)
   */
  const fetchAllData = useCallback(async (includeUser = false) => {
    console.log('AppContext: fetchAllData called, includeUser:', includeUser);
    // A portal patient has no staff session: every loader below is a staff route and
    // answered 401/403 (users, claims, appointments of the whole practice…). The patient
    // portal loads its own data through /api/patient-portal/:id.
    if (user?.role === 'patient') { setPlanResolved(true); setLoading(false); return; }
    setLoading(true);
    setError(null);
    try {
      console.log('AppContext: Starting data fetch...');
      // The practice's real plan decides what the app shows. On the free Listing plan only the
      // public page, booking requests and confirmed bookings exist, so nothing else is loaded.
      const sub = api.getCurrentSubscription ? await api.getCurrentSubscription().catch(() => null) : null;
      const listing = Boolean(sub && sub.features && (sub.features.listing === true || sub.features.listing === 'true'));
      const tier = sub && (sub.tier || sub.plan_name);
      if (listing) setPlanTier('listing');
      else if (tier && ['essentials', 'clinical_pro', 'enterprise', 'onprem'].includes(tier)) setPlanTier(tier);
      setPlanResolved(true);
      const none = () => Promise.resolve([]);
      const dataPromises = [
        api.getAppointments().catch(err => { console.error('Failed to fetch appointments:', err); return []; }),
        listing ? none() : api.getPatients().catch(err => { console.error('Failed to fetch patients:', err); return []; }),
        listing ? none() : api.getClaims().catch(err => { console.error('Failed to fetch claims:', err); return []; }),
        listing ? none() : api.getPayments().catch(err => { console.error('Failed to fetch payments:', err); return []; }),
        api.getNotifications(user?.id).catch(err => { console.error('Failed to fetch notifications:', err); return []; }),
        listing ? none() : api.getTasks().catch(err => { console.error('Failed to fetch tasks:', err); return []; }),
        api.getUsers().catch(err => { console.error('Failed to fetch users:', err); return []; })
      ];

      // Only fetch user data if includeUser is true (after authentication)
      if (includeUser && user?.id) {
        dataPromises.push(api.getUser(user.id).catch(() => null));
      }

      const results = await Promise.all(dataPromises);
      const [appointmentsData, patientsData, claimsData, paymentsData, notificationsData, tasksData, usersData, userData] = results;

      // Derive display status for past scheduled appointments locally.
      // Doing N PUT/PATCH calls on every load is costly and error-prone
      // (FK drift can cause 500s). Status persists via normal appointment
      // workflows; here we only adjust the in-memory representation.
      const now = new Date();
      const updatedAppointments = appointmentsData.map((apt) => {
        if (apt.start_time && (apt.status === 'scheduled' || !apt.status)) {
          try {
            const startTime = new Date(apt.start_time.replace(' ', 'T'));
            if (startTime < now) {
              return { ...apt, status: 'completed' };
            }
          } catch (error) {
            console.error('Error parsing appointment time:', error);
          }
        }
        return apt;
      });

      setAppointments(updatedAppointments);
      setPatients(patientsData);
      setClaims(claimsData);
      setPayments(paymentsData);
      setNotifications(notificationsData);
      setTasks(tasksData);
      setUsers(usersData);

      // Only update user data if we fetched it and includeUser is true
      if (includeUser && userData) {
        // Ensure required fields exist, but don't override with static defaults
        const userWithDefaults = {
          ...userData,
          avatar: userData.avatar || `${userData.first_name?.charAt(0) || ''}${userData.last_name?.charAt(0) || ''}`.toUpperCase() || 'U',
          // Only set practice default if it's explicitly null/undefined
          practice: userData.practice !== undefined && userData.practice !== null ? userData.practice : 'Medical Practice',
          preferences: userData.preferences || {
            emailNotifications: true,
            smsAlerts: true,
            darkMode: true
          }
        };

        setUser(userWithDefaults);

        // Language mapping: full names to codes
        const languageMap = {
          'English': 'en',
          'Spanish': 'es',
          'French': 'fr',
          'German': 'de',
          'Arabic': 'ar'
        };

        // Sync theme from user preferences
        if (userWithDefaults.preferences) {
          if (userWithDefaults.preferences.darkMode !== undefined) {
            setTheme(userWithDefaults.preferences.darkMode ? 'dark' : 'light');
          }
          // Load plan tier from preferences
          if (userWithDefaults.preferences.planTier) {
            setPlanTier(userWithDefaults.preferences.planTier);
          }
        }

        // Load language from user profile setting (with fallback to preferences)
        // No profile language keeps the one already on screen (browser or footer choice).
        let userLanguage = null;
        if (userWithDefaults.language) {
          userLanguage = normalizeLanguage(languageMap[userWithDefaults.language] || userWithDefaults.language);
        } else if (userWithDefaults.preferences?.language) {
          userLanguage = normalizeLanguage(userWithDefaults.preferences.language);
        }
        if (userLanguage) setLanguage(userLanguage);
      }
    } catch (err) {
      console.error('Error fetching data:', err);
      setError(getTranslations(getCurrentLanguage()).appLoadFailed || 'Failed to load data. Please check if the backend server is running.');
    } finally {
      setLoading(false);
    }
  }, [user]);

  // Load practice data once the user is authenticated. Every API router sits
  // behind `authenticate`, so fetching before sign-in only produced a wave of
  // 401s on the login screen. Re-runs when `user` changes (fetchAllData is
  // keyed on it), which is what refreshes data straight after login.
  useEffect(() => {
    if (!isAuthenticated) return;
    fetchAllData();
  }, [isAuthenticated, fetchAllData]);

  // Load currency from clinic settings after authentication
  useEffect(() => {
    if (!isAuthenticated || user?.role === 'patient') return;
    api.getClinicSettings()
      .then(s => { if (s?.currency) setCurrency(s.currency); })
      .catch(() => {});
  }, [isAuthenticated, user?.role]);

  /**
   * Updates user preferences in the backend and local state
   * @param {Object} newPreferences - The new preferences to merge with existing ones
   * @returns {boolean} - Returns true if successful, false otherwise
   */
  const updateUserPreferences = async (newPreferences) => {
    const t = getTranslations(language);
    try {
      const updatedUser = {
        ...user,
        preferences: {
          ...user.preferences,
          ...newPreferences
        }
      };

      // Update backend
      await api.updateUser(user.id, { preferences: updatedUser.preferences });

      // Update local state
      setUser(updatedUser);

      return true;
    } catch (error) {
      console.error('Error updating preferences:', error);
      await addNotification('alert', t.failedToSavePreferences);
      return false;
    }
  };

  /**
   * Adds a new notification
   * @param {string} type - The type of notification (e.g., 'alert', 'info', 'success')
   * @param {string} message - The notification message
   */
  // Read by addNotification, which must keep a stable identity (see below).
  const roleRef = React.useRef(user?.role);
  useEffect(() => { roleRef.current = user?.role; }, [user]);

  /**
   * Stable across renders on purpose.
   *
   * Views put addNotification in the dependency array of the useCallback that
   * fetches their data. When this function was re-created on every context
   * render, adding a notification invalidated that callback, re-ran the fetch
   * effect and flipped the view back to its loading branch — unmounting
   * whatever the user had open. In the patient chart that silently discarded
   * an in-progress prescription: the medication was added to the list, the
   * notification fired, and the form came back empty.
   *
   * api is a module import and setNotifications is a setter, so there is
   * nothing to depend on.
   */
  const addNotification = useCallback(async (type, message) => {
    // Also on screen, not only behind the bell (see utils/toast.js).
    showToast(type, message);
    // Patients have no staff notification store (staff-only endpoint): keep theirs on screen.
    if (roleRef.current === 'patient') {
      setNotifications(prev => [{ id: `local-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        type, message, read: false, created_at: new Date().toISOString() }, ...prev]);
      return;
    }
    try {
      const newNotif = await api.createNotification({ type, message, read: false });
      setNotifications(prev => [newNotif, ...prev]);
    } catch (err) {
      console.error('Error creating notification:', err);
    }
  }, []);

  /**
   * Marks a task as completed
   * @param {number|string} taskId - The ID of the task to complete
   */
  const completeTask = async (taskId) => {
    try {
      const task = tasks.find(t => t.id === taskId);
      if (task) {
        const updated = await api.updateTask(taskId, { ...task, status: 'Completed' });
        setTasks(prevTasks => prevTasks.map(t =>
          t.id === taskId ? updated : t
        ));
      }
    } catch (err) {
      console.error('Error completing task:', err);
    }
  };

  /**
   * Clears a single notification
   * @param {number|string} notifId - The ID of the notification to clear
   */
  const clearNotification = async (notifId) => {
    try {
      // Resolves for a 404 too: already gone is the result the user wanted.
      await api.deleteNotification(notifId);
      setNotifications(prevNotifications => prevNotifications.filter(n => n.id !== notifId));
    } catch (err) {
      // Anything else is a real failure and the row stays, which is truthful — it was not
      // deleted. Not surfaced through addNotification: reporting a failure to clear a
      // notification by adding another notification is circular.
      console.error('Error clearing notification:', err.message || err);
    }
  };

  /**
   * Clears all notifications
   */
  const clearAllNotifications = async () => {
    try {
      await api.clearAllNotifications();
      setNotifications([]);
    } catch (err) {
      console.error('Error clearing all notifications:', err);
    }
  };

  // Context value object containing all state and functions
  const value = {
    sessionChecking,
    sessionNotice,
    dropSession,
    // Authentication and UI state
    isAuthenticated,
    setIsAuthenticated,
    showForgotPassword,
    setShowForgotPassword,
    currentModule,
    setCurrentModule,
    currentView,
    setCurrentView,
    language,
    setLanguage,
    chooseLanguage,
    isRtl: isRtl(language),
    theme,
    setTheme,
    planTier,
    planResolved,
    setPlanTier,
    selectedItem,
    setSelectedItem,
    showNotifications,
    setShowNotifications,
    showSearch,
    setShowSearch,
    showAIAssistant,
    setShowAIAssistant,
    showForm,
    setShowForm,
    editingItem,
    setEditingItem,
    loading,
    setLoading,
    error,
    setError,
    showChangePassword,
    setShowChangePassword,
    appointmentViewType,
    setAppointmentViewType,
    calendarViewType,
    setCalendarViewType,
    currency,
    setCurrency,

    // Data state
    appointments,
    setAppointments,
    patients,
    setPatients,
    claims,
    setClaims,
    payments,
    setPayments,
    notifications,
    setNotifications,
    tasks,
    setTasks,
    users,
    setUsers,

    // User state
    user,
    setUser,

    // API service
    api,

    // Helper functions
    fetchAllData,
    updateUserPreferences,
    addNotification,
    completeTask,
    clearNotification,
    clearAllNotifications
  };

  return (
    <AppContext.Provider value={value}>
      {children}
    </AppContext.Provider>
  );
};

// Custom hook to use the AppContext
export const useApp = () => {
  const context = useContext(AppContext);
  if (!context) {
    throw new Error('useApp must be used within an AppProvider');
  }
  return context;
};

/** Like useApp, but returns null outside the provider instead of throwing. */
export const useOptionalApp = () => useContext(AppContext) || null;

// Export AppProvider as both named and default export
export { AppProvider };
export default AppProvider;
