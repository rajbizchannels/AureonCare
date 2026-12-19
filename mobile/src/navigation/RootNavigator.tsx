import React from 'react';
import { AppState, View } from 'react-native';
import { NavigationContainer, DarkTheme, DefaultTheme, createNavigationContainerRef, type Theme } from '@react-navigation/native';
import { listenForTaps } from '@/lib/pushRegistration';
import { pushTarget } from '@/lib/push';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import {
  CalendarDays, CalendarPlus, FileText, FlaskConical, Home, ListTodo, MessageSquare,
  MoreHorizontal, Receipt, Settings, Stethoscope, Tent, Users,
} from 'lucide-react-native';
import { useSession } from '@/context/SessionContext';
import { useLayout } from '@/lib/device';
import { canUseCamps, type Action, type Module, type Role, type Shell } from '@/lib/permissions';
import { SignInScreen } from '@/screens/SignInScreen';
import { ServerScreen } from '@/screens/ServerScreen';
import { MoreScreen } from '@/screens/MoreScreen';
import { SecurityScreen } from '@/screens/SecurityScreen';
import { PracticeSwitcherScreen } from '@/screens/PracticeSwitcherScreen';
import { PatientBookScreen } from '@/screens/patient/BookScreen';
import { NotificationsScreen } from '@/screens/NotificationsScreen';
import { MessagesScreen } from '@/screens/messaging/MessagesScreen';
import { FormsScreen } from '@/screens/forms/FormsScreen';
import { CampsScreen } from '@/screens/camps/CampsScreen';
import { AdminScreen } from '@/screens/admin/AdminScreen';
import { PatientHomeScreen } from '@/screens/patient/HomeScreen';
import { PatientVisitsScreen } from '@/screens/patient/VisitsScreen';
import { PatientPaperworkScreen } from '@/screens/patient/PaperworkScreen';
import { StaffTodayScreen } from '@/screens/staff/TodayScreen';
import { ApprovalsScreen } from '@/screens/staff/ApprovalsScreen';
import { StaffScheduleScreen } from '@/screens/staff/ScheduleScreen';
import { StaffPatientsScreen } from '@/screens/staff/PatientsScreen';
import { StaffOrdersScreen } from '@/screens/staff/OrdersScreen';
import { StaffBillingScreen } from '@/screens/staff/BillingScreen';
import { StaffChartScreen } from '@/screens/staff/ChartScreen';
import { TasksScreen } from '@/screens/staff/TasksScreen';
import { ActivePatientProvider } from '@/context/ActivePatientContext';
import { FindPracticeScreen } from '@/screens/FindPracticeScreen';
import { PatientSickNotesScreen } from '@/screens/patient/SickNotesScreen';
import { PatientPrivacyScreen } from '@/screens/patient/PrivacyScreen';
import { PatientProfileScreen } from '@/screens/patient/ProfileScreen';
import { PatientBillingScreen } from '@/screens/patient/BillingScreen';
import { PatientClassesScreen } from '@/screens/patient/ClassesScreen';
import { RecallsScreen } from '@/screens/staff/RecallsScreen';
import { StaffWaitlistScreen } from '@/screens/staff/WaitlistScreen';
import { canManageWaitlist } from '@/lib/waitlist';
import { StaffInvoicesScreen } from '@/screens/staff/InvoicesScreen';
import { canViewPayments } from '@/lib/payments';
import { DeleteAccountScreen } from '@/screens/DeleteAccountScreen';
import { PatientMealPlanScreen } from '@/screens/patient/MealPlanScreen';
import { PatientFoodDiaryScreen } from '@/screens/patient/FoodDiaryScreen';
import { NO_PORTAL_FEATURES, type PortalFeatures } from '@/lib/api';
import { ChartSickNotesScreen } from '@/screens/staff/ChartSickNotesScreen';
import { FormFillScreen } from '@/screens/forms/FormFillScreen';
import { FormTemplatesScreen } from '@/screens/forms/FormTemplatesScreen';
import { Loading } from '@/components/ui';
import { makeStyles } from '@/theme';

/**
 * One app, four shells, derived from the account.
 *
 * The role is never asked for. `POST /api/auth/login` answers with the
 * account, `shellFor(role)` picks the arrangement, and every tab inside that
 * arrangement is then filtered against the same permission matrix the web app
 * uses (`src/lib/permissions.ts`). A receptionist and a doctor run the same
 * binary and see different apps because their accounts differ, not because
 * they installed different things.
 *
 * Two rules keep the tab bar honest:
 *
 *   1. A tab appears only if its module is viewable. A receptionist has no
 *      `ehr.view`, so Chart and Orders are not merely disabled for them —
 *      they do not exist, because a tab that 403s on arrival is worse than
 *      no tab.
 *   2. A phone never shows more than five. Everything else lives in More,
 *      which is a real destination rather than an overflow bin. Tablets
 *      promote a declared handful back up; the scope doc's line holds —
 *      "phone is for doing, tablet is for working".
 */

/**
 * The navigation chrome in the current scheme: React Navigation's own theme
 * (which colours the default header, card and tab bar), the tab bar, and the
 * stack headers. Built once per scheme, like screen styles.
 */
const useNavChrome = makeStyles((c, _t, scheme) => {
  const base = scheme === 'light' ? DefaultTheme : DarkTheme;
  const navTheme: Theme = {
    ...base,
    dark: scheme === 'dark',
    colors: {
      ...base.colors,
      background: c.bg,
      card: c.surface,
      border: c.hairline,
      primary: c.accent,
      text: c.text,
      notification: c.dangerFill,
    },
  };
  const tabScreenOptions = {
    headerStyle: { backgroundColor: c.surface },
    headerTitleStyle: { color: c.text },
    headerShadowVisible: false,
    tabBarStyle: { backgroundColor: c.surface, borderTopColor: c.hairline },
    tabBarActiveTintColor: c.accent,
    tabBarInactiveTintColor: c.textMuted,
    tabBarBadgeStyle: { backgroundColor: c.dangerFill, color: c.onAccent },
  } as const;
  const stackScreenOptions = {
    headerShown: false,
    headerStyle: { backgroundColor: c.surface },
    headerTitleStyle: { color: c.text },
    headerTintColor: c.accent,
    headerShadowVisible: false,
    contentStyle: { backgroundColor: c.bg },
  } as const;
  return { navTheme, tabScreenOptions, stackScreenOptions };
});

const Tabs = createBottomTabNavigator();
const Stack = createNativeStackNavigator();

type Nav = { navigate: (screen: string) => void };
type IconProps = { color: string; size: number };

/** Everything a tab's visibility rule is allowed to look at. */
interface Ctx {
  role: Role | undefined;
  /**
   * Specialty-gated patient features from `GET /patient-portal/:id/features`.
   * All false for staff, for a patient without a portal session, and while
   * loading or when the server lacks the route: hiding is the safe default.
   */
  features: PortalFeatures;
  can: (module: Module, action?: Action) => boolean;
  canAdmin: (key: 'users' | 'roles' | 'plans' | 'settings') => boolean;
}

interface TabSpec {
  key: string;
  name: string;
  /** Header title, when it should differ from the tab label. */
  title?: string;
  Icon: React.ComponentType<IconProps>;
  component: React.ComponentType;
  /** Omitted means "always, for the shells that list it". */
  requires?: (ctx: Ctx) => boolean;
  /** Draws the unread count on the tab, the way the web header's bell does. */
  badge?: 'unread';
}

/**
 * Unread messages, for the tab badge.
 *
 * Polled rather than pushed because push notifications are not registered
 * yet. A minute is frequent enough for a badge and cheap enough to leave
 * running; a failure is swallowed, since a missing badge is a smaller problem
 * than an error banner over a working app.
 */
const useUnreadCount = (enabled: boolean): number => {
  const { api } = useSession();
  const [count, setCount] = React.useState(0);

  React.useEffect(() => {
    if (!enabled) {
      setCount(0);
      return;
    }
    let alive = true;
    const tick = () => {
      // Never poll from the background: it costs battery and radio time for a
      // badge nobody can see.
      if (AppState.currentState !== 'active') return;
      api
        .unreadCount()
        .then((n) => {
          if (alive) setCount(n);
        })
        .catch(() => {});
    };
    tick();
    const timer = setInterval(tick, 60_000);
    // Coming back to the app is when the badge matters most; do not wait up
    // to a minute for the next tick.
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') tick();
    });
    return () => {
      alive = false;
      clearInterval(timer);
      sub.remove();
    };
  }, [api, enabled]);

  return count;
};

/**
 * The patient's specialty-gated features, read once per session. Only a
 * portal session can call the route; everyone else gets "none".
 */
const usePortalFeatures = (): PortalFeatures => {
  const { api, account, actorIsPortal } = useSession();
  const [features, setFeatures] = React.useState<PortalFeatures>(NO_PORTAL_FEATURES);
  React.useEffect(() => {
    if (!actorIsPortal || !account?.id) {
      setFeatures(NO_PORTAL_FEATURES);
      return;
    }
    let alive = true;
    void api.portalFeatures(account.id).then((f) => {
      if (alive) setFeatures(f);
    });
    return () => {
      alive = false;
    };
  }, [api, account?.id, actorIsPortal]);
  return features;
};

// ── the catalogue ───────────────────────────────────────────────────────────
//
// Declared once and referenced by key, so a screen cannot be wired into one
// shell with a capability check and into another without.

const TAB: Record<string, TabSpec> = {
  visits: { key: 'visits', name: 'Visits', Icon: CalendarDays, component: PatientVisitsScreen },
  paperwork: {
    key: 'paperwork',
    name: 'Records',
    Icon: FileText,
    component: PatientPaperworkScreen,
  },
  book: {
    key: 'book',
    name: 'Book',
    Icon: CalendarPlus,
    component: PatientBookScreen,
    requires: (c) => c.can('appointments', 'create'),
  },
  today: { key: 'today', name: 'Today', Icon: Home, component: StaffTodayScreen },
  schedule: {
    key: 'schedule',
    name: 'Schedule',
    Icon: CalendarDays,
    component: StaffScheduleScreen,
    requires: (c) => c.can('appointments'),
  },
  messages: {
    key: 'messages',
    name: 'Messages',
    Icon: MessageSquare,
    component: MessagesScreen,
    requires: (c) => c.can('messages'),
    badge: 'unread',
  },
  patients: {
    key: 'patients',
    name: 'Patients',
    Icon: Users,
    component: StaffPatientsScreen,
    requires: (c) => c.can('patients'),
  },
  chart: {
    key: 'chart',
    name: 'Chart',
    Icon: Stethoscope,
    component: StaffChartScreen,
    requires: (c) => c.can('ehr'),
  },
  orders: {
    key: 'orders',
    name: 'Orders',
    Icon: FlaskConical,
    component: StaffOrdersScreen,
    requires: (c) => c.can('ehr'),
  },
  billing: {
    key: 'billing',
    name: 'Billing',
    title: 'Revenue cycle',
    Icon: Receipt,
    component: StaffBillingScreen,
    requires: (c) => c.can('rcm'),
  },
  tasks: {
    key: 'tasks',
    name: 'Tasks',
    Icon: ListTodo,
    component: TasksScreen,
    requires: (c) => c.role !== 'patient' && c.can('practiceManagement'),
  },
  camps: {
    key: 'camps',
    name: 'Camps',
    Icon: Tent,
    component: CampsScreen,
    requires: (c) => canUseCamps(c.role),
  },
  admin: {
    key: 'admin',
    name: 'Practice',
    Icon: Settings,
    component: AdminScreen,
    requires: (c) => c.canAdmin('users'),
  },
};

/**
 * The four arrangements. Order is the tab order, and `More` is appended by the
 * builder so no shell can forget it.
 *
 * A phone shows `base`; a tablet shows `base` plus `tabletExtras`. The extras
 * are named per shell rather than computed, because "what deserves promoting
 * on a bigger screen" is a judgement about the job, not about permissions —
 * a front desk wants camps and takings, a clinician wants the chart.
 */
const SHELLS: Record<Shell, { base: string[]; tabletExtras: string[] }> = {
  patient: {
    // Home is declared directly in the navigator below — it is the only screen
    // that drives navigation, so it cannot come from the catalogue — and it
    // renders first either way.
    base: ['visits', 'book', 'messages'],
    // A patient's tablet is a bigger phone, not a workstation. Nothing to add.
    tabletExtras: [],
  },
  clinician: {
    base: ['today', 'schedule', 'messages', 'patients', 'tasks'],
    tabletExtras: ['chart', 'orders'],
  },
  frontdesk: {
    base: ['today', 'schedule', 'messages', 'patients', 'tasks'],
    tabletExtras: ['camps', 'billing'],
  },
  admin: {
    base: ['today', 'schedule', 'messages', 'patients', 'tasks'],
    tabletExtras: ['chart', 'billing', 'admin'],
  },
};

/**
 * What More offers, beyond the rows every account gets.
 *
 * `tab` names the catalogue entry this row duplicates, when there is one. A
 * tablet that has already promoted Camps to a tab must not also list it here
 * — two doors to one room is how a "More" menu turns back into an overflow
 * bin.
 */
const MORE_ROWS: {
  key: string;
  label: string;
  screen: string;
  tab?: string;
  requires?: (ctx: Ctx) => boolean;
}[] = [
  {
    key: 'paperwork',
    label: 'Records and forms',
    screen: 'Paperwork',
    tab: 'paperwork',
    requires: (c) => c.role === 'patient',
  },
  { key: 'camps', label: 'Medical camps', screen: 'Camps', tab: 'camps', requires: (c) => canUseCamps(c.role) },
  {
    key: 'practices',
    label: 'Switch practice',
    screen: 'Practices',
    requires: (c) => c.role !== 'patient',
  },
  {
    key: 'tasks',
    label: 'Tasks',
    screen: 'Tasks',
    tab: 'tasks',
    requires: (c) => c.role !== 'patient' && c.can('practiceManagement'),
  },
  // The patient's own things, then finding another practice.
  { key: 'billing', label: 'Billing and payments', screen: 'Billing', requires: (c) => c.role === 'patient' },
  { key: 'classes', label: 'Classes', screen: 'Classes', requires: (c) => c.role === 'patient' && c.features.groupClasses },
  { key: 'mealPlan', label: 'Meal plan', screen: 'MealPlan', requires: (c) => c.role === 'patient' && c.features.mealPlans },
  { key: 'foodDiary', label: 'Food diary', screen: 'FoodDiary', requires: (c) => c.role === 'patient' && c.features.foodDiary },
  { key: 'profile', label: 'My profile', screen: 'Profile', requires: (c) => c.role === 'patient' },
  { key: 'sickNotes', label: 'Sick notes', screen: 'SickNotes', requires: (c) => c.role === 'patient' },
  { key: 'privacy', label: 'Privacy and consents', screen: 'Privacy', requires: (c) => c.role === 'patient' && c.features.part2 },
  { key: 'findPractice', label: 'Find a practice', screen: 'FindPractice', requires: (c) => c.role === 'patient' },
  {
    key: 'recalls',
    label: 'Recalls due',
    screen: 'Recalls',
    // The route is gated on the appointments module; staff only.
    requires: (c) => c.role !== 'patient' && c.can('appointments'),
  },
  {
    key: 'waitlist',
    label: 'Waitlist',
    screen: 'Waitlist',
    // /api/waitlist/admin/* authorises admin and receptionist only.
    requires: (c) => canManageWaitlist(c.role),
  },
  {
    key: 'invoices',
    label: 'Invoices and payments',
    screen: 'Invoices',
    // Accounts → Payments (view). Recording and voiding are gated again inside.
    requires: (c) => c.role !== 'patient' && canViewPayments(c.role),
  },
  {
    key: 'approvals',
    label: 'Approvals',
    screen: 'Approvals',
    // Patient uploads awaiting review: staff who can read charts only.
    requires: (c) => c.role !== 'patient' && c.can('ehr'),
  },
  { key: 'notifications', label: 'Notifications', screen: 'Notifications' },
  {
    key: 'forms',
    label: 'Forms',
    screen: 'Forms',
    // Patients reach forms from their Records tab; staff need a way in.
    requires: (c) => c.role !== 'patient' && c.can('ehr'),
  },
  { key: 'admin', label: 'Practice', screen: 'Practice', tab: 'admin', requires: (c) => c.canAdmin('users') },
  { key: 'security', label: 'Two-factor', screen: 'Security', requires: (c) => c.role !== 'patient' },
];

const RoleTabs: React.FC<{ openServer: () => void; navigate: (screen: string) => void }> = ({
  openServer,
  navigate,
}) => {
  const { role, shell, can, canAdmin } = useSession();
  const { isTablet } = useLayout();
  const features = usePortalFeatures();

  const ctx: Ctx = { role, can, canAdmin, features };
  const plan = SHELLS[shell];

  const keys = [...plan.base, ...(isTablet ? plan.tabletExtras : [])];
  const visible = keys.reduce<TabSpec[]>((acc, key) => {
    const tab = TAB[key];
    if (tab && (!tab.requires || tab.requires(ctx))) acc.push(tab);
    return acc;
  }, []);

  const promoted = new Set(visible.map((tab) => tab.key));
  const moreRows = MORE_ROWS.filter(
    (row) => (!row.requires || row.requires(ctx)) && !(row.tab && promoted.has(row.tab))
  ).map((row) => ({
    label: row.label,
    onPress: () => navigate(row.screen),
  }));

  const unread = useUnreadCount(can('messages'));
  const { tabScreenOptions } = useNavChrome();

  return (
    <Tabs.Navigator screenOptions={tabScreenOptions}>
      {/* The patient home is the one screen that needs to drive navigation, so
          it is declared here rather than in the catalogue. */}
      {shell === 'patient' ? (
        <Tabs.Screen
          name="Home"
          options={{ tabBarIcon: ({ color, size }) => <Home color={color} size={size} /> }}
        >
          {({ navigation }: { navigation: Nav }) => (
            <PatientHomeScreen
              onOpenMessages={() => navigation.navigate('Messages')}
              onOpenVisits={() => navigation.navigate('Visits')}
              onOpenBook={() => navigation.navigate('Book')}
              onOpenBilling={() => navigate('Billing')}
              onOpenForms={() => navigate('Paperwork')}
            />
          )}
        </Tabs.Screen>
      ) : null}

      {visible.map((tab) => (
        <Tabs.Screen
          key={tab.key}
          name={tab.name}
          component={tab.component}
          options={{
            ...(tab.title ? { title: tab.title, tabBarLabel: tab.name } : {}),
            ...(tab.badge === 'unread' && unread > 0 ? { tabBarBadge: unread } : {}),
            tabBarIcon: ({ color, size }: IconProps) => <tab.Icon color={color} size={size} />,
          }}
        />
      ))}

      <Tabs.Screen
        name="More"
        options={{ tabBarIcon: ({ color, size }) => <MoreHorizontal color={color} size={size} /> }}
      >
        {() => (
          <MoreScreen rows={moreRows} onOpenServer={openServer} onDeleteAccount={() => navigate('DeleteAccount')} />
        )}
      </Tabs.Screen>
    </Tabs.Navigator>
  );
};

/**
 * Screens reachable from More rather than from a tab. Pushed onto the root
 * stack so they get a back button and a title for free, and so a tablet
 * promoting one to a tab does not end up with two copies of it mounted.
 */
const DETAIL_SCREENS: { name: string; title: string; component: React.ComponentType }[] = [
  { name: 'Paperwork', title: 'Records and forms', component: PatientPaperworkScreen },
  { name: 'Practices', title: 'Your practices', component: PracticeSwitcherScreen },
  { name: 'Camps', title: 'Medical camps', component: CampsScreen },
  { name: 'Tasks', title: 'Tasks', component: TasksScreen },
  { name: 'Notifications', title: 'Notifications', component: NotificationsScreen },
  { name: 'Forms', title: 'Forms', component: FormsScreen },
  { name: 'Practice', title: 'Practice', component: AdminScreen },
  { name: 'Security', title: 'Two-factor', component: SecurityScreen },
  { name: 'Profile', title: 'My profile', component: PatientProfileScreen },
  { name: 'Billing', title: 'Billing and payments', component: PatientBillingScreen },
  { name: 'Classes', title: 'Classes', component: PatientClassesScreen },
  { name: 'Recalls', title: 'Recalls due', component: RecallsScreen },
  { name: 'Waitlist', title: 'Waitlist', component: StaffWaitlistScreen },
  { name: 'Approvals', title: 'Approvals', component: ApprovalsScreen },
  { name: 'Invoices', title: 'Invoices and payments', component: StaffInvoicesScreen },
  { name: 'DeleteAccount', title: 'Delete my account', component: DeleteAccountScreen },
  { name: 'MealPlan', title: 'Meal plan', component: PatientMealPlanScreen },
  { name: 'FoodDiary', title: 'Food diary', component: PatientFoodDiaryScreen },
  { name: 'SickNotes', title: 'Sick notes', component: PatientSickNotesScreen },
  { name: 'Privacy', title: 'Privacy and consents', component: PatientPrivacyScreen },
  { name: 'FindPractice', title: 'Find a practice', component: FindPracticeScreen },
  { name: 'ChartSickNotes', title: 'Sick notes', component: ChartSickNotesScreen },
  { name: 'FormFill', title: 'Form', component: FormFillScreen },
  { name: 'FormTemplates', title: 'Fill a form', component: FormTemplatesScreen },
];

/** Lets a tapped push notification open a screen from outside the tree. */
const navigationRef = createNavigationContainerRef<Record<string, object | undefined>>();

export const RootNavigator: React.FC = () => {
  const { navTheme, stackScreenOptions } = useNavChrome();
  const { status, role } = useSession();

  // A tapped notification opens what it is about once the person is signed in. One that
  // arrives while signed out waits: after sign-in it is opened (the latest one only).
  const pendingTap = React.useRef<Record<string, unknown> | undefined>(undefined);
  const openTap = React.useCallback((data: Record<string, unknown> | undefined) => {
    if (status !== 'signed-in' || !navigationRef.isReady()) { pendingTap.current = data; return; }
    const target = pushTarget(data as never, role);
    try {
      if (target.kind === 'tab') navigationRef.navigate('App', { screen: target.screen, params: target.params });
      else navigationRef.navigate(target.screen, target.params);
    } catch { /* a tab this role does not have: stay put */ }
  }, [status, role]);
  React.useEffect(() => listenForTaps(openTap), [openTap]);
  React.useEffect(() => {
    if (status === 'signed-in' && pendingTap.current) {
      const data = pendingTap.current; pendingTap.current = undefined;
      setTimeout(() => openTap(data), 300);
    }
  }, [status, openTap]);

  return (
    <NavigationContainer theme={navTheme} ref={navigationRef}>
      {status === 'loading' ? (
        <View style={{ flex: 1, backgroundColor: navTheme.colors.background }}>
          <Loading />
        </View>
      ) : status === 'signed-out' ? (
        <Stack.Navigator screenOptions={stackScreenOptions}>
          <Stack.Screen name="SignIn">
            {({ navigation }: { navigation: Nav }) => (
              <SignInScreen
                onOpenServer={() => navigation.navigate('Server')}
                onOpenFindPractice={() => navigation.navigate('FindPractice')}
              />
            )}
          </Stack.Screen>
          <Stack.Screen
            name="FindPractice"
            component={FindPracticeScreen}
            options={{ headerShown: true, title: 'Find a practice' }}
          />
          <Stack.Screen
            name="Server"
            component={ServerScreen}
            options={{ headerShown: true, title: 'Server', presentation: 'modal' }}
          />
        </Stack.Navigator>
      ) : (
        // ActivePatientProvider wraps the whole signed-in stack, not just the
        // tabs, so a patient chosen in Patients is still selected when Chart
        // is opened from a pushed screen.
        <ActivePatientProvider>
          <Stack.Navigator
            screenOptions={stackScreenOptions}
          >
            <Stack.Screen name="App">
              {({ navigation }: { navigation: Nav }) => (
                <RoleTabs
                  openServer={() => navigation.navigate('Server')}
                  navigate={(screen) => navigation.navigate(screen)}
                />
              )}
            </Stack.Screen>

            {DETAIL_SCREENS.map((screen) => (
              <Stack.Screen
                key={screen.name}
                name={screen.name}
                component={screen.component}
                options={{ headerShown: true, title: screen.title }}
              />
            ))}

            <Stack.Screen
              name="Server"
              component={ServerScreen}
              options={{ headerShown: true, title: 'Server', presentation: 'modal' }}
            />
          </Stack.Navigator>
        </ActivePatientProvider>
      )}
    </NavigationContainer>
  );
};
