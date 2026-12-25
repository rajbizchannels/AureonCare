import React from 'react';
import useWhatsAppAvailable, { whatsappKey } from './hooks/useWhatsAppAvailable';
import useEuErx from './hooks/useEuErx';
import useFileSecurityAccess from './hooks/useFileSecurityAccess';
import { X, AlertCircle } from 'lucide-react';
import { GoogleOAuthProvider } from '@react-oauth/google';
import { MsalProvider } from '@azure/msal-react';
import { PublicClientApplication } from '@azure/msal-browser';

// Context
import { AppProvider, useApp } from './context/AppContext';
import ActivityIndicator from './components/common/ActivityIndicator';

// OAuth Config
import { googleOAuthConfig, microsoftOAuthConfig } from './config/oauthConfig';

// API
import api from './api/apiService';

// Config
import { getTranslations, applyTerminology } from './config/translations';
import { getModules } from './config/modules';
import { hasAccess, isModuleVisible, LISTING_NAV } from './config/planFeatures';
import ListingHomeView from './views/ListingHomeView';
import {
  getNavigation,
  getPatientNavigation,
  filterNavigation,
  pruneNavigation,
  findNavLocation,
  defaultItemFor,
} from './config/navigation';

// App shell (3-pane layout)
import AppShell from './components/layout/AppShell';

// Views
import DashboardView from './views/DashboardView';
import UploadReviewView from './views/UploadReviewView';
import PracticeManagementView from './views/PracticeManagementView';
import ProviderManagementView from './views/ProviderManagementView';
import EHRView from './views/EHRView';
import TelehealthView from './views/TelehealthView';
import RCMView from './views/RCMView';
import ReportsView from './views/ReportsView';
import CRMView from './views/CRMView';
import IntegrationsView from './views/IntegrationsView';
import FHIRView from './views/FHIRView';
import AdminPanelView from './views/AdminPanelView';
import FileSecurityTab from './components/admin/FileSecurityTab';
import OfferingManagementView from './views/OfferingManagementView';
import PatientDiagnosisView from './views/PatientDiagnosisView';
import PatientHistoryDirectoryView from './views/PatientHistoryDirectoryView';
import GroupSessionsView from './views/GroupSessionsView';
import MembershipsView from './views/MembershipsView';
import GiftVouchersView from './views/GiftVouchersView';
import RecallsView from './views/RecallsView';
import EligibilityWorklistView from './views/EligibilityWorklistView';
import MedMonitoringView from './views/MedMonitoringView';
import RemedyLibraryView from './views/RemedyLibraryView';
import HerbalLibraryView from './views/HerbalLibraryView';
import RepertoryView from './views/RepertoryView';
import { useClinicalFeatures } from './components/clinical/clinicalApi';
import CampaignsManagementView from './views/CampaignsManagementView';
import AppointmentTypesManagementView from './views/AppointmentTypesManagementView';
import PatientIntakeView from './views/PatientIntakeView';
import PharmacyManagementView from './views/PharmacyManagementView';
import LaboratoryManagementView from './views/LaboratoryManagementView';
import ClinicalServicesView from './views/ClinicalServicesView';
import WaitlistManagementView from './views/WaitlistManagementView';
import FormManagementView from './views/FormManagementView';
import MessagesView from './views/MessagesView';
import AccountsView from './views/AccountsView';
import InventoryView from './views/InventoryView';
import CampsManagementView from './views/CampsManagementView';
import PracticeSetupWizardView from './views/PracticeSetupWizardView';
import NotificationSettingsView from './views/NotificationSettingsView';
import usePracticeSetup from './hooks/usePracticeSetup';

// Public pages
import PublicBookingPage from './components/scheduling/PublicBookingPage';

// Modals
import LoginPage from './components/modals/LoginPage';
import PatientLoginPage from './components/modals/PatientLoginPage';
import SignupPage from './components/modals/SignupPage';
import LicenceBanner from './components/LicenceBanner';
import useSelfHosted from './hooks/useSelfHosted';
import SignupCompletePage from './components/modals/SignupCompletePage';
import AcceptInvitePage from './components/modals/AcceptInvitePage';
import PortalActivatePage from './components/modals/PortalActivatePage';
import JoinPracticePage from './components/modals/JoinPracticePage';
import DirectorySearchPage from './components/directory/DirectorySearchPage';
import PublicPageShell from './components/layout/PublicPageShell';
import ForgotPasswordModal from './components/modals/ForgotPasswordModal';
import Toaster from './components/common/Toaster';
import InlineFormScroller from './components/common/InlineFormScroller';
import PracticeChooser from './components/layout/PracticeChooser';
import ViewEditModal from './components/modals/ViewEditModal';
import UserProfileModal from './components/modals/UserProfileModal';

import NewPaymentForm from './components/forms/NewPaymentForm';
import NewUserForm from './components/forms/NewUserForm';
import NewInsurancePayerForm from './components/forms/NewInsurancePayerForm';
import NewAppointmentTypeForm from './components/forms/NewAppointmentTypeForm';
import NewHealthcareOfferingForm from './components/forms/NewHealthcareOfferingForm';
import NewCampaignForm from './components/forms/NewCampaignForm';
import NewPharmacyForm from './components/forms/NewPharmacyForm';
import NewLaboratoryForm from './components/forms/NewLaboratoryForm';

// Panels
import NotificationsPanel from './components/panels/NotificationsPanel';
import SearchPanel from './components/panels/SearchPanel';

// Help System Components
import HelpDrawer from './components/help/HelpDrawer';
import OnboardingTour from './components/help/OnboardingTour';
import EnhancedAIAssistant from './components/help/EnhancedAIAssistant';
import FloatingAssistantButton from './components/help/FloatingAssistantButton';

// Quick Views
import AppointmentsQuickView from './components/quickViews/AppointmentsQuickView';
import TasksQuickView from './components/quickViews/TasksQuickView';
import RevenueQuickView from './components/quickViews/RevenueQuickView';
import PatientsQuickView from './components/quickViews/PatientsQuickView';

// Initialize MSAL instance for Microsoft OAuth
const msalInstance = new PublicClientApplication(microsoftOAuthConfig);

// Lazy-load PatientPortalView so it lands in a separate Webpack chunk,
// preventing scope-hoisting TDZ when the main bundle is concatenated.
const PatientPortalView = React.lazy(() => import('./views/PatientPortalView'));

function App() {
  const {
    // Auth & Navigation
    isAuthenticated,
    setIsAuthenticated,
    showForgotPassword,
    sessionChecking,
    sessionNotice,
    setShowForgotPassword,
    currentModule,
    setCurrentModule,
    currentView,
    setCurrentView,

    // UI State
    theme,
    setTheme,
    language,
    planTier,
    planResolved,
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
    showChangePassword,
    setShowChangePassword,
    appointmentViewType,
    setAppointmentViewType,
    calendarViewType,
    setCalendarViewType,
    currency,
    setCurrency,

    // Data
    appointments,
    setAppointments,
    patients,
    setPatients,
    providers,
    claims,
    setClaims,
    payments,
    notifications,
    tasks,
    setTasks,
    users,
    setUsers,
    user,
    setUser,

    // Loading & Error
    loading,
    error,
    setError,

    // Helper Functions
    updateUserPreferences,
    addNotification,
    completeTask,
    clearNotification,
    clearAllNotifications
  } = useApp();

  // The practice's specialty configuration: what the navigation hides, and what the
  // labels say. Fails quiet — an unconfigured practice gets the generic product.
  // Practice setup is not part of the free Listing plan; wait until the plan is known.
  const { setup: practiceSetup, reload: reloadPracticeSetup, shouldOfferWizard } = usePracticeSetup(planResolved && planTier !== 'listing' ? user : null);
  // Dismissed for this session only. Pressing "Skip for now" INSIDE the wizard is what
  // records the decision on the server; waving the banner away should not.
  const [wizardDismissed, setWizardDismissed] = React.useState(false);

  // Get translations and modules. Terminology overrides resolve as
  // packOverride ?? translations[locale][key], so a dental practice reads "Chair Visit"
  // where the product says "Appointment" without forking the locale files.
  // A pack's terminology exists per UI language (practiceSetup.terminologyByLanguage); an
  // administrator's own wording (practiceSetup.terminology, set in Admin) replaces that map.
  const t = applyTerminology(getTranslations(language), practiceSetup && (
    (practiceSetup.terminologyByLanguage && practiceSetup.terminologyByLanguage[language])
    || practiceSetup.terminology));
  const allModules = getModules(t);
  // Plan tier and role decide what this practice MAY see; the specialty pack only decides
  // what it sees by DEFAULT, and only ever subtracts. hasModuleAccess stays the
  // entitlement question — anything gating a capability must keep using it.
  const hasModuleAccess = (moduleId) => hasAccess(planTier, moduleId, user);
  const modules = allModules.filter(
    (module) => isModuleVisible(planTier, module.id, user, practiceSetup)
  );

  // Local state for patient history
  const [selectedPatient, setSelectedPatient] = React.useState(null);
  const [patientHistoryInitialTab, setPatientHistoryInitialTab] = React.useState('overview');

  // Local state for campaigns and appointment types
  const [, setEditingCampaign] = React.useState(null);
  const [, setEditingAppointmentType] = React.useState(null);

  // CRM refresh trigger - increment this to force CRM counts to refresh
  const [crmRefreshKey] = React.useState(0);

  // Help system state
  const [showHelpDrawer, setShowHelpDrawer] = React.useState(false);
  const [currentContext, setCurrentContext] = React.useState('dashboard');
  const [showOnboarding, setShowOnboarding] = React.useState(false);

  // Don't auto-show onboarding - let users trigger it manually from help menu
  // React.useEffect(() => {
  //   if (isAuthenticated && user?.role) {
  //     const hasSeenOnboarding = localStorage.getItem(`onboarding_${user.role}_complete`);
  //     if (!hasSeenOnboarding) {
  //       setShowOnboarding(true);
  //     }
  //   }
  // }, [isAuthenticated, user]);

  // Check URL parameters for help redirect after login
  React.useEffect(() => {
    if (isAuthenticated) {
      const urlParams = new URLSearchParams(window.location.search);
      const hash = window.location.hash;

      // Check if help parameter is present in URL or hash
      if (urlParams.get('help') === 'true' || hash.includes('#help')) {
        setShowHelpDrawer(true);

        // Clean up URL parameters
        const newUrl = window.location.pathname;
        window.history.replaceState({}, document.title, newUrl);
      }
    }
  }, [isAuthenticated]);

  // Update current context when module or form changes
  React.useEffect(() => {
    if (showForm) {
      setCurrentContext(`${showForm}-form`);
    } else if (currentModule) {
      setCurrentContext(currentModule);
    }
  }, [currentModule, showForm]);

  // ── Unread messages badge ─────────────────────────────────────────────────
  // Polled, since no websocket server is wired up. Sixty seconds is slower
  // than the messaging view's own refresh: the badge only has to be roughly
  // right, and whoever is actually reading a thread already sees it live.
  const [unreadMessages, setUnreadMessages] = React.useState(0);

  React.useEffect(() => {
    // Not signed in, or on the free Listing plan (no messaging): no badge, no polling.
    if (!isAuthenticated || !planResolved || planTier === 'listing') {
      setUnreadMessages(0);
      return undefined;
    }
    let cancelled = false;
    const refresh = async () => {
      try {
        const count = await api.getUnreadMessageCount();
        if (!cancelled) setUnreadMessages(count);
      } catch {
        // A stale badge is not worth a toast on every screen in the app.
      }
    };
    refresh();
    const timer = setInterval(refresh, 60000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
    // currentModule is a dependency so the badge re-checks on navigation:
    // leaving the messages view should clear it straight away rather than
    // leave a stale count sitting there for the rest of the minute.
  }, [isAuthenticated, currentModule, planTier, planResolved]);

  // Patient uploads awaiting a staff decision. Drives the top-bar Approvals button, which
  // only appears while something is waiting. Polled like the unread badge.
  const [pendingApprovals, setPendingApprovals] = React.useState(0);
  const refreshApprovals = React.useCallback(async () => {
    try {
      const rows = await api.getPendingDocumentReviews(100);
      setPendingApprovals(Array.isArray(rows) ? rows.length : 0);
    } catch {
      // As with the unread badge: a stale count is not worth a toast.
    }
  }, []);
  React.useEffect(() => {
    if (!isAuthenticated || !planResolved || planTier === 'listing' || !user || user.role === 'patient') {
      setPendingApprovals(0);
      return undefined;
    }
    refreshApprovals();
    const timer = setInterval(refreshApprovals, 60000);
    return () => clearInterval(timer);
  }, [isAuthenticated, currentModule, planTier, planResolved, user, refreshApprovals]);

  // ── App-shell navigation ──────────────────────────────────────────────────
  // The shell tracks which sub-module (tab) of a module is on screen. It is
  // stored together with the module it belongs to so that navigating straight
  // to a module from elsewhere in the app (search results, deep links inside a
  // view) falls back to that module's default tab instead of a stale one.
  const [navSelection, setNavSelection] = React.useState({ module: 'dashboard', tab: null });

  // A patient's Home is the portal, not the practice dashboard, and their rail
  // carries nothing else.
  const isPatient = user?.role === 'patient';
  // Specialty-specific items (item.feature) show only when the practice's specialties switch them on.
  const clinicalFeatures = useClinicalFeatures(Boolean(user) && !isPatient);
  // US practices: no WhatsApp anywhere (no BAA with Meta).
  const whatsappAvailable = useWhatsAppAvailable(whatsappKey(user));
  // European e-prescribing settings: EU/EEA/CH practices only.
  const euErx = useEuErx(user && !isPatient ? whatsappKey(user) : null);
  // Settings → Security → File security: admins, and staff granted the permission.
  const fileSecurityAllowed = useFileSecurityAccess(user);
  const allowedNavigation = filterNavigation(
    isPatient ? getPatientNavigation(t) : getNavigation(t),
    (accessId, item) => (accessId === 'fileSecurity' ? fileSecurityAllowed : hasModuleAccess(accessId)) && (!item || !item.feature || Boolean(clinicalFeatures[item.feature]))
      && (!item || !item.whatsapp || whatsappAvailable)
      && (!item || !item.usOnly || !whatsappAvailable) // US-only screens (X12 eligibility): the same US test
      && (!item || !item.europe || euErx.available)
  );
  // The free Listing plan shows only its own screens (the server refuses the rest).
  const navigation = planTier === 'listing' && !isPatient ? pruneNavigation(allowedNavigation, LISTING_NAV) : allowedNavigation;
  const activeModule = isPatient && currentModule === 'dashboard' ? 'patientPortal' : currentModule;

  // Appointments keep their sub-module in appointmentViewType (list/calendar/waitlist).
  const moduleTab = navSelection.module === activeModule ? navSelection.tab : null;
  const activeTab = activeModule === 'practiceManagement' ? appointmentViewType : moduleTab;

  const navLocation = findNavLocation(navigation, activeModule, activeTab);
  const activeGroup = navLocation?.group || navigation[0];
  const activeItem = navLocation?.item;
  const activeTrail = navLocation?.trail || (activeItem ? [activeItem] : []);

  // Selects a sub-module tab from inside a view, keeping the shell in sync.
  const selectModuleTab = (moduleId, tab) => setNavSelection({ module: moduleId, tab });

  // A patient's portal owns its own tab state — the shell does not drive it,
  // because their nav group holds a single destination. So asking it to open a
  // particular tab from outside (the header's Messages icon) is a request it
  // watches, carrying a nonce so clicking twice re-opens rather than no-ops.
  const [portalTabRequest, setPortalTabRequest] = React.useState(null);

  const canMessage = isPatient || hasModuleAccess('messages');

  // An appointment link from an email (`/?type=patient&appointment=<id>&action=cancel`):
  // once the patient is signed in, open their Appointments tab on that visit, with the
  // cancel dialog when asked. The link itself does nothing without a session.
  React.useEffect(() => {
    if (!isAuthenticated || !isPatient) return;
    try {
      const params = new URLSearchParams(window.location.search);
      const appointmentId = params.get('appointment');
      if (!appointmentId) return;
      const action = params.get('action') === 'cancel' ? 'cancel' : params.get('action') === 'reschedule' ? 'reschedule' : null;
      setPortalTabRequest({ tab: 'appointments', appointmentId, action, nonce: Date.now() });
      window.history.replaceState({}, document.title, window.location.pathname);
    } catch { /* no URL */ }
  }, [isAuthenticated, isPatient]);

  // Back from Stripe's Card payments onboarding: open that settings screen (it re-reads the status).
  React.useEffect(() => {
    if (!isAuthenticated || isPatient) return;
    try {
      if (new URLSearchParams(window.location.search).has('card_payments')) handleSelectNavItem({ module: 'admin', tab: 'cardPayments' });
    } catch { /* no URL */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAuthenticated, isPatient]);

  const goToMessages = () => {
    if (isPatient) {
      handleSelectNavItem({ module: 'patientPortal' });
      setPortalTabRequest({ tab: 'messages', nonce: Date.now() });
    } else {
      handleSelectNavItem({ module: 'messages' });
    }
  };

  const handleSelectNavItem = (item) => {
    // Grouping-only branches (a report category, say) have nowhere to go —
    // pane 2 expands them instead.
    if (!item.module && !item.action) return;

    // Snapshot entries open a quick-view drawer instead of switching modules.
    if (item.action) {
      setEditingItem(null);
      setShowForm(null);
      setSelectedItem(item.action);
      return;
    }

    setSelectedItem(null);
    setEditingItem(null);
    setShowForm(null);
    setNavSelection({ module: item.module, tab: item.tab || null });
    if (item.module === 'practiceManagement' && item.tab) {
      setAppointmentViewType(item.tab);
    }
    setCurrentModule(item.module);
  };

  // Anything inside a view that jumps to another module — the dashboard's
  // module tiles and stat cards, most of all — goes through the shell so the
  // rail switches group and pane 2 opens the branch that owns the module.
  const navigateToModule = (moduleId) => handleSelectNavItem({ module: moduleId });

  const handleSelectNavGroup = (group) => {
    if (group.id === activeGroup?.id) return;
    const item = defaultItemFor(group);
    if (item) handleSelectNavItem(item);
  };

  // Modal management: close other modals when opening a new one
  const handleSetEditingItem = (item) => {
    setEditingItem(item);
    if (item) {
      setShowForm(null);
      setSelectedItem(null);
    }
  };

  const handleSetShowForm = (form) => {
    setShowForm(form);
    if (form) {
      setEditingItem(null);
      setSelectedItem(null);
    }
  };

  const handleSetSelectedItem = (item) => {
    setSelectedItem(item);
    if (item) {
      setEditingItem(null);
      setShowForm(null);
    }
  };


  // Provider public booking link: /book/<slug>. Served before the auth gate so
  // the link works for anyone who receives it.
  const bookingSlug = React.useMemo(() => {
    const match = window.location.pathname.match(/^\/book\/([^/?#]+)/);
    return match ? decodeURIComponent(match[1]) : null;
  }, []);
  const [showBookingLogin, setShowBookingLogin] = React.useState(false);

  // Public self-serve routes. Like /book/<slug> these are served before the auth gate,
  // because the whole point is that nobody has an account yet.
  // State rather than a memo: these routes are checked before the auth gate, so once one
  // of them has signed the visitor in (accepting an invite with Google returns a session)
  // it has to be able to stand down and let the app render. A memo with no dependencies
  // never recomputes, and the invitee would stay stuck on the invite page.
  const [publicRoute, setPublicRoute] = React.useState(() => {
    const path = window.location.pathname;
    const params = new URLSearchParams(window.location.search);
    if (/^\/signup\/complete\/?$/.test(path)) return { kind: 'signupComplete', intentId: params.get('intent') };
    if (/^\/signup\/?$/.test(path)) return { kind: 'signup' };
    if (/^\/accept-invite\/?$/.test(path) && params.get('token')) {
      return { kind: 'acceptInvite', token: params.get('token') };
    }
    if (/^\/join\/?$/.test(path)) return { kind: 'join' };
    // Public directory search (Phase 3).
    if (/^\/find\/?$/.test(path)) return { kind: 'find' };
    // Back from paying an invoice on Stripe (card payments, Stripe Connect).
    if (/^\/pay\/done\/?$/.test(path)) return { kind: 'payDone', status: params.get('status'), fromPortal: params.get('from') === 'portal' };
    // Patient portal invitation sent by the practice (Phase 1 onboarding).
    if (/^\/portal\/activate\/?$/.test(path) && params.get('token')) {
      return { kind: 'portalActivate', token: params.get('token') };
    }
    return null;
  });
  const [showSignup, setShowSignup] = React.useState(false);
  // On an installed (self-hosted) server there is one practice and no public sign-up.
  const selfHosted = Boolean(useSelfHosted()?.selfHosted);
  const goToSignIn = React.useCallback(() => { window.location.assign('/'); }, []);

  // Check if URL is patient login page
  const isPatientLoginUrl = React.useMemo(() => {
    const path = window.location.pathname;
    const hash = window.location.hash;
    return path.includes('/patient-login') || hash.includes('#patient-login') || window.location.search.includes('type=patient');
  }, []);


  // Render the appropriate view based on currentModule
  const renderModule = () => {
    switch (activeModule) {
      case 'dashboard':
        // The dashboard loads plan-specific data; wait until the plan is known.
        if (!planResolved) {
          return <div className={`p-8 text-sm ${theme === 'dark' ? 'text-slate-400' : 'text-gray-500'}`}>Loading…</div>;
        }
        if (planTier === 'listing') {
          return (
            <ListingHomeView theme={theme} api={api} appointments={appointments} addNotification={addNotification}
              onNavigate={(module, tab) => handleSelectNavItem({ module, tab })} />
          );
        }
        return (
          <DashboardView
            theme={theme}
            t={t}
            user={user}
            appointments={appointments}
            tasks={tasks}
            claims={claims}
            patients={patients}
            users={users}
            modules={modules}
            hasAccess={hasModuleAccess}
            setSelectedItem={handleSetSelectedItem}
            showForm={showForm}
            setShowForm={handleSetShowForm}
            setCurrentModule={navigateToModule}
            setAppointmentViewType={setAppointmentViewType}
            setCalendarViewType={setCalendarViewType}
            setAppointments={setAppointments}
            setPatients={setPatients}
            setTasks={setTasks}
            setClaims={setClaims}
            api={api}
            completeTask={completeTask}
            updateUserPreferences={updateUserPreferences}
            addNotification={addNotification}
            planTier={planTier}
            currency={currency}
          />
        );
      case 'practiceManagement':
        return (
          <PracticeManagementView
            theme={theme}
            appointments={appointments}
            patients={patients}
            users={users}
            appointmentViewType={appointmentViewType}
            calendarViewType={calendarViewType}
            setAppointmentViewType={setAppointmentViewType}
            setCalendarViewType={setCalendarViewType}
            showForm={showForm}
            setShowForm={handleSetShowForm}
            editingItem={editingItem}
            setEditingItem={handleSetEditingItem}
            currentView={currentView}
            setCurrentView={setCurrentView}
            setAppointments={setAppointments}
            api={api}
            addNotification={addNotification}
            setCurrentModule={setCurrentModule}
            setClaims={setClaims}
            setUsers={setUsers}
            setPatients={setPatients}
            setUser={setUser}
            t={t}
            user={user}
          />
        );
      case 'providerManagement':
        return (
          <ProviderManagementView
            theme={theme}
            providers={providers}
            api={api}
            addNotification={addNotification}
            setCurrentModule={setCurrentModule}
          />
        );
      case 'ehr':
        return (
          <EHRView
            theme={theme}
            patients={patients}
            users={users}
            showForm={showForm}
            setShowForm={handleSetShowForm}
            editingItem={editingItem}
            setEditingItem={handleSetEditingItem}
            currentView={currentView}
            setCurrentView={setCurrentView}
            setCurrentModule={setCurrentModule}
            setPatients={setPatients}
            setAppointments={setAppointments}
            setClaims={setClaims}
            setUsers={setUsers}
            setUser={setUser}
            api={api}
            addNotification={addNotification}
            user={user}
            t={t}
            onViewTelehealth={(patient) => {
              setCurrentModule('telehealth');
              addNotification('info', (t.appStartingTelehealth || 'Starting telehealth session with {name}').replace('{name}', `${patient.first_name} ${patient.last_name}`));
            }}
          />
        );
      case 'diagnosis':
      case 'patientDiagnosis':
        return (
          <PatientDiagnosisView
            theme={theme}
            api={api}
            appointments={appointments}
            patients={patients}
            addNotification={addNotification}
            user={user}
            setCurrentModule={setCurrentModule}
          />
        );
      case 'uploadReview':
        return <UploadReviewView theme={theme} api={api} addNotification={addNotification} t={t} onCountChange={setPendingApprovals} />;
      case 'patientHistory':
        // The roster is the module; a row expands into that patient's chart.
        // Arriving with a patient already picked (search, quick view) simply
        // opens that row.
        return (
          <PatientHistoryDirectoryView
            theme={theme}
            api={api}
            patients={patients}
            addNotification={addNotification}
            user={user}
            t={t}
            initialPatientId={selectedPatient?.id || null}
            initialTab={patientHistoryInitialTab}
          />
        );
      case 'telehealth':
        return (
          <TelehealthView
            theme={theme}
            api={api}
            appointments={appointments}
            patients={patients}
            addNotification={addNotification}
            setCurrentModule={setCurrentModule}
          />
        );
      case 'rcm':
        return (
          <RCMView
            theme={theme}
            activeTab={activeTab || 'claims'}
            onTabChange={(tab) => selectModuleTab('rcm', tab)}
            claims={claims}
            patients={patients}
            setShowForm={handleSetShowForm}
            setEditingItem={handleSetEditingItem}
            setCurrentView={setCurrentView}
            setClaims={setClaims}
            addNotification={addNotification}
            api={api}
            setCurrentModule={setCurrentModule}
            tasks={tasks}
            setTasks={setTasks}
            currency={currency}
            user={user}
          />
        );
      case 'accounts':
        return (
          <AccountsView
            theme={theme}
            activeTab={activeTab || 'overview'}
            onTabChange={(tab) => selectModuleTab('accounts', tab)}
            api={api}
            user={user}
            addNotification={addNotification}
            setCurrentModule={setCurrentModule}
            currency={currency}
          />
        );
      case 'inventory':
        return (
          <InventoryView
            theme={theme}
            activeTab={activeTab || 'overview'}
            onTabChange={(tab) => selectModuleTab('inventory', tab)}
            api={api}
            user={user}
            addNotification={addNotification}
            setCurrentModule={setCurrentModule}
            currency={currency}
          />
        );
      case 'notificationSettings':
        return <NotificationSettingsView theme={theme} t={t} api={api} addNotification={addNotification} />;
      case 'practiceSetup':
        return (
          <PracticeSetupWizardView
            theme={theme}
            t={t}
            api={api}
            user={user}
            addNotification={addNotification}
            onApplied={reloadPracticeSetup}
            language={language}
            onClose={() => setCurrentModule('dashboard')}
          />
        );
      case 'camps':
        return (
          <CampsManagementView
            theme={theme}
            t={t}
            api={api}
            user={user}
            addNotification={addNotification}
            activeTab={activeTab}
            onTabChange={(tab) => selectModuleTab('camps', tab)}
          />
        );
      case 'reports':
        return (
          <ReportsView
            theme={theme}
            activeTab={activeTab}
            onTabChange={(tab) => selectModuleTab('reports', tab)}
            patients={patients}
            appointments={appointments}
            claims={claims}
            payments={payments}
            addNotification={addNotification}
            setCurrentModule={setCurrentModule}
            api={api}
            currency={currency}
            user={user}
          />
        );
      case 'crm':
        return <CRMView theme={theme} api={api} setShowForm={handleSetShowForm} setCurrentModule={setCurrentModule} currentModule={currentModule} crmRefreshKey={crmRefreshKey} t={t} />;
      case 'integrations':
        return <IntegrationsView theme={theme} setCurrentModule={setCurrentModule} t={t} user={user} />;
      case 'clinicalServices':
        return (
          <ClinicalServicesView
            theme={theme}
            api={api}
            patients={patients}
            addNotification={addNotification}
            setCurrentModule={setCurrentModule}
            t={t}
          />
        );
      case 'pharmacies':
        return (
          <PharmacyManagementView
            theme={theme}
            api={api}
            addNotification={addNotification}
            setCurrentModule={setCurrentModule}
            t={t}
          />
        );
      case 'laboratories':
        return (
          <LaboratoryManagementView
            theme={theme}
            api={api}
            addNotification={addNotification}
            setCurrentModule={setCurrentModule}
            t={t}
          />
        );
      case 'fhir':
        return (
          <FHIRView
            theme={theme}
            activeTab={activeTab || 'resources'}
            onTabChange={(tab) => selectModuleTab('fhir', tab)}
            api={api}
            patients={patients}
            addNotification={addNotification}
            setCurrentModule={setCurrentModule}
          />
        );
      case 'messages':
        return (
          <MessagesView
            theme={theme}
            api={api}
            addNotification={addNotification}
            user={user}
            t={t}
          />
        );
      case 'groupSessions':
        return <GroupSessionsView theme={theme} api={api} addNotification={addNotification} />;
      case 'recalls':
        return <RecallsView theme={theme} addNotification={addNotification} user={user} />;
      case 'eligibilityWorklist':
        return <EligibilityWorklistView theme={theme} addNotification={addNotification} />;
      case 'medMonitoring':
        return <MedMonitoringView theme={theme} addNotification={addNotification} onOpenPatient={(patient) => { setSelectedPatient(patient); setPatientHistoryInitialTab('monitoring'); setCurrentModule('patientHistory'); }} />;
      case 'repertory':
        return <RepertoryView theme={theme} addNotification={addNotification} />;
      case 'remedyLibrary':
        return <RemedyLibraryView theme={theme} addNotification={addNotification} />;
      case 'herbalLibrary':
        return <HerbalLibraryView theme={theme} addNotification={addNotification} />;
      case 'giftVouchers':
        return <GiftVouchersView theme={theme} addNotification={addNotification} currency={currency} />;
      case 'memberships':
        return <MembershipsView theme={theme} addNotification={addNotification} currency={currency} />;
      case 'waitlist':
        return (
          <WaitlistManagementView
            theme={theme}
            api={api}
            addNotification={addNotification}
            setCurrentModule={setCurrentModule}
            t={t}
          />
        );
      case 'patientPortal':
        return (
          <React.Suspense fallback={null}>
            <PatientPortalView
              theme={theme}
              activeTab={isPatient ? undefined : activeTab || 'profile'}
              onTabChange={isPatient ? undefined : (tab) => selectModuleTab('patientPortal', tab)}
              // Only meaningful for patients, whose portal owns its own tabs.
              requestedTab={isPatient ? portalTabRequest : null}
              api={api}
              addNotification={addNotification}
              user={user}
            />
          </React.Suspense>
        );
      case 'admin':
        return (
          <AdminPanelView
            theme={theme}
            activeTab={activeTab || 'clinic'}
            onTabChange={(tab) => selectModuleTab('admin', tab)}
            t={t}
            // Needed for Intl formatting (dates, number grouping) in confirmation copy —
            // the browser default does not necessarily match the language on screen.
            language={language}
            users={users}
            setUsers={setUsers}
            setShowForm={handleSetShowForm}
            setEditingItem={handleSetEditingItem}
            setCurrentView={setCurrentView}
            api={api}
            addNotification={addNotification}
            setCurrentModule={setCurrentModule}
            onCurrencyChange={setCurrency}
          />
        );
      case 'fileSecurity':
        return fileSecurityAllowed ? (
          <div className="p-4 sm:p-6">
            <FileSecurityTab theme={theme} addNotification={addNotification} />
          </div>
        ) : null;
      case 'offerings':
        return (
          <OfferingManagementView
            activeTab={activeTab || 'offerings'}
            onTabChange={(tab) => selectModuleTab('offerings', tab)}
            theme={theme}
            api={api}
            user={user}
            addNotification={addNotification}
            setCurrentModule={setCurrentModule}
          />
        );
      case 'campaigns':
        return (
          <CampaignsManagementView
            theme={theme}
            api={api}
            setShowForm={handleSetShowForm}
            setEditingCampaign={setEditingCampaign}
            setCurrentModule={setCurrentModule}
            addNotification={addNotification}
            t={t}
          />
        );
      case 'appointmentTypes':
        return (
          <AppointmentTypesManagementView
            theme={theme}
            api={api}
            setShowForm={handleSetShowForm}
            setEditingAppointmentType={setEditingAppointmentType}
            setCurrentModule={setCurrentModule}
            addNotification={addNotification}
            t={t}
          />
        );
      case 'intakeForms':
        return (
          <PatientIntakeView
            theme={theme}
            api={api}
            patients={patients}
            setCurrentModule={setCurrentModule}
            addNotification={addNotification}
            t={t}
          />
        );
      case 'formManagement':
        return (
          <FormManagementView
            theme={theme}
            activeTab={activeTab || 'templates'}
            onTabChange={(tab) => selectModuleTab('formManagement', tab)}
            api={api}
            patients={patients}
            user={user}
            setCurrentModule={setCurrentModule}
            addNotification={addNotification}
            t={t}
          />
        );
      default:
        return null;
    }
  };

  // Every page shown before sign-in gets the language footer and reading direction.
  const publicPage = (node) => <PublicPageShell theme={theme}>{node}</PublicPageShell>;

  // ── Public self-serve pages ────────────────────────────────────────────────
  if (publicRoute?.kind === 'signup' && !selfHosted) {
    return publicPage(<SignupPage theme={theme} onSignIn={goToSignIn} onBack={goToSignIn} />);
  }
  if (publicRoute?.kind === 'signupComplete') {
    return publicPage(<SignupCompletePage theme={theme} intentId={publicRoute.intentId} onSignIn={goToSignIn} />);
  }
  if (publicRoute?.kind === 'payDone') {
    const paid = publicRoute.status === 'paid';
    const cardSaved = publicRoute.status === 'card_saved';
    return publicPage(
      <div className={`min-h-screen flex items-center justify-center p-6 ${theme === 'dark' ? 'bg-slate-900 text-white' : 'bg-gray-50 text-gray-900'}`}>
        <div className={`max-w-md w-full rounded-2xl border p-8 text-center ${theme === 'dark' ? 'bg-slate-800 border-slate-700' : 'bg-white border-gray-200'}`} data-testid="pay-done">
          <h1 className="text-2xl font-semibold">{cardSaved ? (t.appCardSaved || 'Card saved') : paid ? (t.appPayThanks || 'Thank you — payment received') : (t.appPayNotMade || 'Payment not made')}</h1>
          <p className={`mt-3 text-sm ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>
            {cardSaved ? (t.appCardSavedText || 'Your card is saved with your practice. You can pay with it from your portal or the app, and remove it at any time.')
              : paid ? (t.appPayPaidText || 'Your practice has been paid and the invoice will show as paid shortly. A receipt is on its way by email.')
              : (t.appPayNotPaidText || 'Nothing was charged. You can use the same link again, or pay from your patient portal.')}
          </p>
          <a href="/" className="mt-6 inline-block px-4 py-2 rounded-lg bg-blue-600 text-white text-sm font-medium">{publicRoute.fromPortal ? (t.appBackToPortal || 'Back to your portal') : (t.directorySignIn || 'Sign in')}</a>
        </div>
      </div>
    );
  }
  if (publicRoute?.kind === 'find') {
    return publicPage(<DirectorySearchPage theme={theme} />);
  }
  if (publicRoute?.kind === 'join') {
    return publicPage(<JoinPracticePage theme={theme} api={api} onSignIn={goToSignIn} />);
  }
  if (publicRoute?.kind === 'portalActivate') {
    return publicPage(
      <PortalActivatePage
        theme={theme}
        token={publicRoute.token}
        api={api}
        // Accepting signs the patient in (the server set the portal cookie and the API
        // client stored the session), so go straight into the portal. The URL is reset so a
        // reload does not try to reopen the now-used link.
        onActivated={(patient) => {
          setUser(patient);
          setIsAuthenticated(true);
          setCurrentModule('patientPortal');
          window.history.replaceState({}, '', '/');
          setPublicRoute(null);
        }}
        onSignIn={goToSignIn}
      />
    );
  }
  if (publicRoute?.kind === 'join') {
    return <JoinPracticePage theme={theme} api={api} onSignIn={goToSignIn} />;
  }
  if (publicRoute?.kind === 'acceptInvite') {
    return publicPage(
      <AcceptInvitePage
        theme={theme}
        token={publicRoute.token}
        api={api}
        addNotification={addNotification}
        onAccepted={goToSignIn}
        // Accepting an invite with Google already returns a signed session, so the invitee
        // goes straight into the app rather than being bounced to a sign-in page to prove
        // who they are a second time. The URL is reset so a reload does not re-open the
        // (now redeemed) invite.
        onAuthenticated={(u, t) => {
          api.storeToken(t);
          setUser(u);
          setIsAuthenticated(true);
          // Drop the invite route and its token from the URL — it has been redeemed, so a
          // reload must not try to open it again.
          window.history.replaceState({}, '', '/');
          setPublicRoute(null);
        }}
        onSignIn={goToSignIn}
      />
    );
  }
  // Reached from the "Create a practice" link on the sign-in page, without a URL change.
  if (showSignup && !isAuthenticated) {
    return publicPage(<SignupPage theme={theme} onSignIn={() => setShowSignup(false)} onBack={() => setShowSignup(false)} />);
  }

  // ── Public booking page ────────────────────────────────────────────────────
  // Open to anyone with the link. A patient may sign in from here to have their
  // details filled in; signing in happens in-place, so the session survives.
  if (bookingSlug) {
    if (showBookingLogin && !isAuthenticated) {
      return publicPage(
        <PatientLoginPage
          theme={theme}
          setTheme={setTheme}
          api={api}
          setUser={setUser}
          setIsAuthenticated={setIsAuthenticated}
          addNotification={addNotification}
          setShowForgotPassword={setShowForgotPassword}
          setCurrentModule={setCurrentModule}
          onBack={() => setShowBookingLogin(false)}
        />
      );
    }

    return publicPage(
      <PublicBookingPage
        providerSlug={bookingSlug}
        theme={theme}
        patient={isAuthenticated && user?.role === 'patient' ? user : null}
        onSignIn={() => setShowBookingLogin(true)}
      />
    );
  }

  // Show login page if not authenticated
  // The server is being asked whether this tab's session is still valid (a reload resumes
  // it). Hold a neutral screen rather than flashing the sign-in page.
  if (sessionChecking && !isAuthenticated) {
    return (
      <div className={`min-h-screen flex items-center justify-center ${theme === 'dark' ? 'bg-slate-950' : 'bg-gray-50'}`}
           role="status" aria-label={t.appCheckingSession || 'Checking your session'}>
        <div className="w-8 h-8 rounded-full border-2 border-cyan-500 border-t-transparent animate-spin" />
      </div>
    );
  }

  if (!isAuthenticated) {
    // Show appropriate login page based on URL
    return publicPage(
      <>
        {sessionNotice && (
          <div role="status" className="fixed top-3 left-1/2 -translate-x-1/2 z-50 max-w-lg w-[calc(100%-2rem)] px-4 py-3 rounded-lg bg-amber-50 border border-amber-300 text-amber-900 text-sm shadow">
            {sessionNotice}
          </div>
        )}
        {isPatientLoginUrl ? (
          <PatientLoginPage
            theme={theme}
            setTheme={setTheme}
            api={api}
            setUser={setUser}
            setIsAuthenticated={setIsAuthenticated}
            addNotification={addNotification}
            setShowForgotPassword={setShowForgotPassword}
            setCurrentModule={setCurrentModule}
          />
        ) : (
          <LoginPage
            onCreatePractice={selfHosted ? undefined : () => setShowSignup(true)}
            theme={theme}
            setTheme={setTheme}
            api={api}
            setUser={setUser}
            setIsAuthenticated={setIsAuthenticated}
            addNotification={addNotification}
            setShowForgotPassword={setShowForgotPassword}
            setCurrentModule={setCurrentModule}
          />
        )}
        {showForgotPassword && (
          <ForgotPasswordModal
            theme={theme}
            api={api}
            onClose={() => setShowForgotPassword(false)}
          />
        )}
      </>
    );
  }

  return (
    <>
      {/* Installed (self-hosted) servers: licence ending, ended or missing. */}
      <LicenceBanner api={api} user={user} onOpenLicence={() => handleSelectNavItem({ module: 'admin', tab: 'plans' })} />
      {/* Loading Overlay */}
      {loading && (
        <div className={`fixed inset-0 z-50 flex items-center justify-center ${theme === 'dark' ? 'bg-black/50' : 'bg-black/30'}`}>
          <div className={`rounded-xl p-8 border ${theme === 'dark' ? 'bg-slate-900 border-slate-700' : 'bg-white border-gray-300'}`}>
            <div className="flex flex-col items-center gap-4">
              <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-cyan-500"></div>
              <p className={`${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>{t.appLoadingData || 'Loading data...'}</p>
            </div>
          </div>
        </div>
      )}

      {/* Error Message */}
      {error && (
        <div className="fixed top-4 left-1/2 transform -translate-x-1/2 z-50 max-w-md w-full mx-4">
          <div className="bg-red-500/20 border border-red-500 rounded-lg p-4 flex items-start gap-3">
            <AlertCircle className="w-5 h-5 text-red-400 flex-shrink-0 mt-0.5" />
            <div className="flex-1">
              <p className="text-red-400 font-medium">{t.error || 'Error'}</p>
              <p className="text-red-300 text-sm">{error}</p>
            </div>
            <button onClick={() => setError(null)} className="text-red-400 hover:text-red-300">
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* ── Three-pane app shell ──────────────────────────────────────────── */}
      <AppShell
        theme={theme}
        navigation={navigation}
        activeGroup={activeGroup}
        activeItem={activeItem}
        activeTrail={activeTrail}
        onSelectGroup={handleSelectNavGroup}
        onSelectItem={handleSelectNavItem}
        topBar={{
          user,
          notificationCount: notifications.length,
          messageCount: canMessage ? unreadMessages : 0,
          approvalCount: pendingApprovals,
          onApprovals: () => handleSelectNavItem({ module: 'uploadReview' }),
          onLogoClick: () => handleSelectNavItem({ module: user?.role === 'patient' ? 'patientPortal' : 'dashboard' }),
          onSearch: () => setShowSearch(!showSearch),
          onMessages: canMessage ? goToMessages : null,
          onNotifications: () => setShowNotifications(!showNotifications),
          onHelp: () => setShowHelpDrawer(!showHelpDrawer),
          onProfile: () => {
            // Patients manage their profile from the portal's profile tab
            if (user?.role !== 'patient') handleSetShowForm('userProfile');
          },
          onLogout: async () => {
            // End the session on the SERVER (revokes the JWT and portal sessions, clears the
            // HttpOnly cookies). This used to clear only the screen, leaving the session
            // cookie valid (SEC-40). Local state is cleared whatever the network does.
            try { await api.logout(); } catch (e) { /* signed out locally regardless */ }
            api.clearToken();
            setIsAuthenticated(false);
            setUser(null);
          },
          onToggleTheme: async () => {
            const newTheme = theme === 'dark' ? 'light' : 'dark';
            setTheme(newTheme);
            await updateUserPreferences({ darkMode: newTheme === 'dark' });
            await addNotification('success', newTheme === 'dark' ? (t.appSwitchedToDark || 'Switched to dark mode') : (t.appSwitchedToLight || 'Switched to light mode'));
          },
        }}
      >
        {/* Forms - appointment, patient, task, claim, diagnosis are now handled in their respective views */}
        {/* Only forms not handled by specific views are rendered here */}

        {showForm === 'payment' && (
          <div className="mb-8">
            <NewPaymentForm
              theme={theme}
              api={api}
              patients={patients}
              claims={claims}
              onClose={() => setShowForm(null)}
              onSuccess={(newPayment) => {
                addNotification('success', t.paymentRecordedSuccessfully || 'Payment recorded successfully');
                setShowForm(null);
              }}
              addNotification={addNotification}
              t={t}
            />
          </div>
        )}

        {showForm === 'insurancePayer' && (
          <div className="mb-8">
            <NewInsurancePayerForm
              theme={theme}
              api={api}
              onClose={() => setShowForm(null)}
              onSuccess={() => setShowForm(null)}
              addNotification={addNotification}
              t={t}
            />
          </div>
        )}

        {showForm === 'appointmentType' && (
          <div className="mb-8">
            <NewAppointmentTypeForm
              theme={theme}
              api={api}
              onClose={() => setShowForm(null)}
              onSuccess={() => {
                setShowForm(null);
                addNotification('success', t.appointmentTypeCreated || 'Appointment type created successfully');
              }}
              addNotification={addNotification}
              t={t}
            />
          </div>
        )}

        {showForm === 'healthcareOffering' && (
          <div className="mb-8">
            <NewHealthcareOfferingForm
              theme={theme}
              api={api}
              onClose={() => setShowForm(null)}
              onSuccess={() => {
                setShowForm(null);
                addNotification('success', t.offeringCreated || 'Healthcare offering created successfully');
              }}
              addNotification={addNotification}
              t={t}
            />
          </div>
        )}

        {showForm === 'campaign' && (
          <div className="mb-8">
            <NewCampaignForm
              theme={theme}
              api={api}
              onClose={() => setShowForm(null)}
              onSuccess={() => {
                setShowForm(null);
                addNotification('success', t.campaignCreatedSuccessfully || 'Campaign created successfully');
              }}
              addNotification={addNotification}
              t={t}
            />
          </div>
        )}

        {showForm === 'pharmacy' && (
          <div className="mb-8">
            <NewPharmacyForm
              theme={theme}
              api={api}
              onClose={() => setShowForm(null)}
              onSuccess={() => setShowForm(null)}
              addNotification={addNotification}
              t={t}
            />
          </div>
        )}

        {showForm === 'laboratory' && (
          <div className="mb-8">
            <NewLaboratoryForm
              theme={theme}
              api={api}
              onClose={() => setShowForm(null)}
              onSuccess={() => setShowForm(null)}
              addNotification={addNotification}
              t={t}
            />
          </div>
        )}

        {showForm === 'user' && (
          <div className="mb-8">
            <NewUserForm
              theme={theme}
              api={api}
              onClose={() => setShowForm(null)}
              onSuccess={(newUser) => {
                setUsers([...users, newUser]);
                setShowForm(null);
              }}
              addNotification={addNotification}
              t={t}
            />
          </div>
        )}

        {/* task, diagnosis forms are now handled in DashboardView */}

        {/* Edit Forms for other types (appointment and patient are now handled in their respective views) */}
        {editingItem && editingItem.type !== 'appointment' && editingItem.type !== 'patient' && (
          <div className="mb-8">
            <ViewEditModal
              theme={theme}
              editingItem={editingItem}
              currentView={currentView}
              onClose={() => {
                setEditingItem(null);
                setCurrentView('list');
              }}
              patients={patients}
              users={users}
              api={api}
              addNotification={addNotification}
              setAppointments={setAppointments}
              setPatients={setPatients}
              setClaims={setClaims}
              setUsers={setUsers}
              setUser={setUser}
              user={user}
              t={t}
              currency={currency}
            />
          </div>
        )}

        {/* First-run offer. Non-blocking by design: the wizard is an accelerator, and a
            practice that ignores it gets the ordinary generic product. */}
        {shouldOfferWizard && !wizardDismissed && activeModule !== 'practiceSetup' && (
          <div className={`mb-4 p-4 rounded-lg flex items-start justify-between gap-4 flex-wrap ${
            theme === 'dark' ? 'bg-blue-900/30 text-blue-100' : 'bg-blue-50 text-blue-900'}`}>
            <div>
              <p className="font-medium">{t.setupOfferTitle || 'Set this practice up for your specialty'}</p>
              <p className="text-sm mt-1">
                {t.setupOfferBody || 'Pick your specialty and we will create the services, appointment types and forms it needs. Takes a couple of minutes, and nothing is written until you confirm.'}
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                onClick={() => navigateToModule('practiceSetup')}
                className="px-3 py-2 rounded-lg text-sm text-white bg-blue-600 hover:bg-blue-700"
              >
                {t.setupOfferStart || 'Set up now'}
              </button>
              <button
                onClick={() => setWizardDismissed(true)}
                className={`px-3 py-2 rounded-lg text-sm ${
                  theme === 'dark' ? 'bg-gray-700 hover:bg-gray-600' : 'bg-white hover:bg-gray-100'}`}
              >
                {t.setupOfferLater || 'Not now'}
              </button>
            </div>
          </div>
        )}

        {/* Main View Content */}
        {renderModule()}
      </AppShell>

      {/* Floating AI Assistant Button */}
      {!showAIAssistant && (
        <FloatingAssistantButton onOpen={() => setShowAIAssistant(true)} />
      )}

      {/* Quick Views */}
      {selectedItem === 'appointments' && (
        <AppointmentsQuickView
          theme={theme}
          appointments={appointments}
          patients={patients}
          onClose={() => setSelectedItem(null)}
          onViewAll={() => {
            setSelectedItem(null);
            setCurrentModule('practiceManagement');
          }}
          t={t}
        />
      )}

      {selectedItem === 'tasks' && (
        <TasksQuickView
          theme={theme}
          tasks={tasks}
          onClose={() => setSelectedItem(null)}
          onCompleteTask={completeTask}
          setEditingItem={handleSetEditingItem}
          setCurrentView={setCurrentView}
          t={t}
        />
      )}

      {selectedItem === 'revenue' && (
        <RevenueQuickView
          theme={theme}
          claims={claims}
          patients={patients}
          onClose={() => setSelectedItem(null)}
          onViewAll={() => {
            setSelectedItem(null);
            setCurrentModule('rcm');
          }}
          setEditingItem={handleSetEditingItem}
          setCurrentView={setCurrentView}
          t={t}
          currency={currency}
        />
      )}

      {selectedItem === 'patients' && (
        <PatientsQuickView
          theme={theme}
          t={t}
          patients={patients}
          onClose={() => setSelectedItem(null)}
          onViewAll={() => {
            setSelectedItem(null);
            setCurrentModule('ehr');
          }}
          setEditingItem={handleSetEditingItem}
          setCurrentView={setCurrentView}
          onViewHistory={(patient) => {
            setSelectedPatient(patient);
            setPatientHistoryInitialTab('overview');
            setCurrentModule('patientHistory');
          }}
        />
      )}

      {/* Panels */}
      {showNotifications && (
        <NotificationsPanel
          theme={theme}
          notifications={notifications}
          onClose={() => setShowNotifications(false)}
          clearAllNotifications={clearAllNotifications}
          clearNotification={clearNotification}
        />
      )}

      {showSearch && (
        <SearchPanel
          theme={theme}
          onClose={() => setShowSearch(false)}
          onSelectResult={(result) => {
            console.log('Search result selected:', result?.result_type); // SEC-14: the result may be a patient
            setShowSearch(false);

            // Navigate to the appropriate module and open the record
            const moduleMap = {
              'patient': 'ehr',
              'appointment': 'practiceManagement',
              'provider': 'providerManagement',
              'claim': 'rcm',
              'payment': 'rcm',
              'prescription': 'patientHistory',
              'lab_order': 'patientHistory',
              'diagnosis': 'patientHistory',
              'task': 'dashboard',
              'offering': 'clinicalServices',
              'campaign': 'crm',
              'preapproval': 'rcm',
              'denial': 'rcm',
              'ai_suggestion': 'integrations'
            };

            // A patient's results are their own records; every one of them
            // opens inside the portal rather than a practice-side console.
            const targetModule = isPatient
              ? 'patientPortal'
              : moduleMap[result.result_type] || result.module || 'dashboard';

            if (isPatient) {
              const portalTab = {
                appointment: 'appointments',
                diagnosis: 'diagnoses',
                prescription: 'prescriptions',
                lab_order: 'records',
                patient: 'profile',
              }[result.result_type] || 'profile';
              setNavSelection({ module: 'patientPortal', tab: portalTab });
              setCurrentModule('patientPortal');
              return;
            }

            console.log('Navigating to module:', targetModule, 'with result type:', result.result_type);

            // Clear previous state first to avoid conflicts
            setEditingItem(null);
            setSelectedItem(null);
            setCurrentView('list');

            // Use setTimeout to ensure state is cleared before setting new state
            setTimeout(() => {
              // Handle different result types based on how each module works
              if (result.result_type === 'appointment') {
                // Practice Management handles appointments via editingItem
                setCurrentModule(targetModule);
                handleSetEditingItem({ type: 'appointment', data: result });
                setCurrentView('view');
              } else if (result.result_type === 'patient') {
                // EHR handles patients via editingItem
                // Fetch full patient data from API to get all fields (gender, address, insurance, etc.)
                setCurrentModule(targetModule);

                // Find patient in local state first (might have full data)
                const fullPatient = patients.find(p => p.id === result.id || p.id.toString() === result.id.toString());

                if (fullPatient) {
                  // Use full patient data from local state
                  handleSetEditingItem({ type: 'patient', data: fullPatient });
                  setCurrentView('view');
                } else {
                  // Fetch full patient data from API
                  api.getPatient(result.id).then(patient => {
                    handleSetEditingItem({ type: 'patient', data: patient });
                    setCurrentView('view');
                  }).catch(error => {
                    console.error('Error fetching patient:', error);
                    // Fallback to search result data if fetch fails
                    handleSetEditingItem({ type: 'patient', data: result });
                    setCurrentView('view');
                  });
                }
              } else if (result.result_type === 'provider') {
                // Provider Management uses its own internal state, just navigate to module
                setCurrentModule(targetModule);
                addNotification('info', t.appNavProviderMgmt || 'Navigated to Provider Management. Select the provider from the list.');
              } else if (result.result_type === 'prescription') {
                // For prescriptions, navigate to patient history with prescriptions tab
                if (result.patient_id) {
                  const patient = patients.find(p => p.id === result.patient_id || p.id.toString() === result.patient_id.toString());
                  if (patient) {
                    setSelectedPatient(patient);
                    setPatientHistoryInitialTab('prescriptions');
                    setCurrentModule('patientHistory');
                    addNotification('success', (t.appOpenedPrescriptions || 'Opened patient prescriptions for {name}').replace('{name}', `${patient.first_name} ${patient.last_name}`));
                  } else {
                    setCurrentModule('ehr');
                    addNotification('warning', t.appPatientNotFoundEhr || 'Patient not found. Navigated to EHR module.');
                  }
                } else {
                  setCurrentModule('ehr');
                  addNotification('info', t.appNavEhr || 'Navigated to EHR module.');
                }
              } else if (result.result_type === 'diagnosis') {
                // For diagnoses, navigate to patient history with diagnoses tab
                if (result.patient_id) {
                  const patient = patients.find(p => p.id === result.patient_id || p.id.toString() === result.patient_id.toString());
                  if (patient) {
                    setSelectedPatient(patient);
                    setPatientHistoryInitialTab('diagnoses');
                    setCurrentModule('patientHistory');
                    addNotification('success', (t.appOpenedDiagnoses || 'Opened patient diagnoses for {name}').replace('{name}', `${patient.first_name} ${patient.last_name}`));
                  } else {
                    setCurrentModule('ehr');
                    addNotification('warning', t.appPatientNotFoundEhr || 'Patient not found. Navigated to EHR module.');
                  }
                } else {
                  setCurrentModule('ehr');
                  addNotification('info', t.appNavEhr || 'Navigated to EHR module.');
                }
              } else if (result.result_type === 'lab_order') {
                // For lab orders, navigate to patient history with lab orders tab
                if (result.patient_id) {
                  const patient = patients.find(p => p.id === result.patient_id || p.id.toString() === result.patient_id.toString());
                  if (patient) {
                    setSelectedPatient(patient);
                    setPatientHistoryInitialTab('labOrders');
                    setCurrentModule('patientHistory');
                    addNotification('success', (t.appOpenedLabOrders || 'Opened patient lab orders for {name}').replace('{name}', `${patient.first_name} ${patient.last_name}`));
                  } else {
                    setCurrentModule('ehr');
                    addNotification('warning', t.appPatientNotFoundEhr || 'Patient not found. Navigated to EHR module.');
                  }
                } else {
                  setCurrentModule('ehr');
                  addNotification('info', t.appNavEhr || 'Navigated to EHR module.');
                }
              } else if (result.result_type === 'claim') {
                // For claims, open in ViewEditModal
                setCurrentModule(targetModule);
                handleSetEditingItem({ type: 'claim', data: result });
                setCurrentView('view');
              } else if (['payment', 'denial', 'preapproval'].includes(result.result_type)) {
                // For other RCM items, open in ViewEditModal
                setCurrentModule(targetModule);
                handleSetEditingItem({ type: result.result_type, data: result });
                setCurrentView('view');
              } else if (result.result_type === 'task') {
                // For tasks, open in ViewEditModal
                setCurrentModule(targetModule);
                handleSetEditingItem({ type: 'task', data: result });
                setCurrentView('view');
              } else if (result.result_type === 'offering') {
                // Clinical Services
                setCurrentModule(targetModule);
                addNotification('info', t.appNavClinicalServices || 'Navigated to Clinical Services module. Find the service offering in the list.');
              } else if (result.result_type === 'campaign') {
                // CRM
                setCurrentModule(targetModule);
                addNotification('info', t.appNavCrm || 'Navigated to CRM module. Find the campaign in the campaigns list.');
              }
            }, 50);
          }}
        />
      )}

      {showAIAssistant && (
        <EnhancedAIAssistant
          theme={theme}
          tasks={tasks}
          onClose={() => setShowAIAssistant(false)}
          onSelectItem={setSelectedItem}
          onSelectModule={setCurrentModule}
          currentContext={currentContext}
        />
      )}

      {/* Help Drawer */}
      {showHelpDrawer && (
        <HelpDrawer
          theme={theme}
          isOpen={showHelpDrawer}
          onClose={() => setShowHelpDrawer(false)}
          currentContext={currentContext}
          userRole={user?.role}
          onOpenAI={() => {
            setShowHelpDrawer(false);
            setShowAIAssistant(true);
          }}
        />
      )}

      {/* Onboarding Tour */}
      {showOnboarding && (
        <OnboardingTour
          theme={theme}
          userRole={user?.role}
          onComplete={() => {
            setShowOnboarding(false);
            localStorage.setItem(`onboarding_${user.role}_complete`, 'true');
          }}
          onSkip={() => {
            setShowOnboarding(false);
            localStorage.setItem(`onboarding_${user.role}_complete`, 'true');
          }}
        />
      )}

      {/* User Profile Modal */}
      {showForm === 'userProfile' && (
        <UserProfileModal
          theme={theme}
          user={user}
          language={language}
          onClose={() => setShowForm(null)}
          setCurrentView={setCurrentView}
          setEditingItem={handleSetEditingItem}
          showChangePassword={showChangePassword}
          setShowChangePassword={setShowChangePassword}
          updateUserPreferences={updateUserPreferences}
          setTheme={setTheme}
          api={api}
          addNotification={addNotification}
        />
      )}
    </>
  );
}

// Wrap App with AppProvider and OAuth Providers
export default function AppWithProvider() {
  return (
    <GoogleOAuthProvider clientId={googleOAuthConfig.clientId}>
      <MsalProvider instance={msalInstance}>
        <AppProvider>
          {/* OUTSIDE <App />, deliberately. App returns early for the sign-in, patient
              sign-in and sign-up screens, so an indicator mounted inside it did not exist
              on any of them — which is exactly where the first thing a user ever clicks
              lives. Here it is mounted for every screen, signed in or not. */}
          <ActivityIndicator />
          <Toaster />
          <InlineFormScroller />
          <PracticeChooser />
          <App />
        </AppProvider>
      </MsalProvider>
    </GoogleOAuthProvider>
  );
}
