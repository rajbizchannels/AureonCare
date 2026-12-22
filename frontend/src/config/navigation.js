import {
  Webhook,
  Home,
  LayoutDashboard,
  CalendarDays,
  Calendar,
  List,
  ListOrdered,
  Clock,
  Stethoscope,
  CalendarClock,
  SlidersHorizontal,
  Users,
  FileText,
  Activity,
  ClipboardList,
  ClipboardCheck,
  History,
  UserCircle,
  MessageSquare,
  HeartPulse,
  Video,
  Pill,
  Microscope,
  Database,
  Radar,
  DollarSign,
  FileCheck,
  CreditCard,
  TrendingUp,
  AlertCircle,
  Shield,
  Receipt,
  Wallet,
  MessageCircle,
  Gift,
  BellRing,
  Leaf,
  Sprout,
  ShieldCheck,
  ShieldAlert,
  Mic,
  FileSignature,
  BookOpen,
  ArrowLeftRight,
  TrendingDown,
  Package,
  ArrowUpDown,
  ShoppingCart,
  Truck,
  Tag,
  MapPin,
  Globe,
  Megaphone,
  Send,
  Tent,
  Sparkles,
  BarChart3,
  Settings,
  Building2,
  UserCog,
  KeyRound,
  Plug,
  HardDrive,
  Archive,
  ScrollText,
  FileUp,
  Bell,
} from 'lucide-react';

import { ADMIN_TABS } from '../constants/adminConstants';
import { getReportCategories } from '../views/ReportsView';

/**
 * ── AureonCare navigation model ──────────────────────────────────────────────
 *
 * The platform is framed as a three-pane app shell:
 *
 *   pane 1  PrimaryNav    workspace groups (Home, Scheduling, Patients, …)
 *   pane 2  SecondaryNav  the modules / sub-modules inside the active group
 *   pane 3  content       the module view itself
 *
 * A nav item is one of:
 *   { module, tab }  → renders `module` and selects its `tab` (sub-module)
 *   { action }       → opens a quick-view drawer instead of switching modules
 *
 * `access` is the id used for the plan + role gate (see planFeatures.hasAccess).
 * It defaults to `module`, and is set explicitly when a sub-module lives inside
 * a different licensed module (e.g. Campaigns is gated by CRM).
 *
 * No module was dropped in the redesign — every previously reachable module id
 * appears exactly once below.
 */
export const getNavigation = (t = {}) => [
  // ── Home ──────────────────────────────────────────────────────────────────
  {
    id: 'home',
    label: t.home || 'Home',
    icon: Home,
    color: 'from-cyan-500 to-blue-500',
    sections: [
      {
        id: 'home.overview',
        label: null,
        items: [
          {
            // Home holds one destination, so the shell drops its secondary pane
            // and the dashboard fills the content area. Listing the dashboard's
            // drill-downs here only repeated the cards already on the page.
            id: 'home.dashboard',
            label: t.dashboard || 'Dashboard',
            description: t.dashboardDescription || 'Today at a glance',
            icon: LayoutDashboard,
            module: 'dashboard',
            access: 'dashboard',
          },
        ],
      },
    ],
  },

  // ── Scheduling ────────────────────────────────────────────────────────────
  {
    id: 'scheduling',
    label: t.scheduling || 'Scheduling',
    icon: CalendarDays,
    color: 'from-blue-500 to-cyan-500',
    sections: [
      {
        id: 'scheduling.calendar',
        label: t.calendar || 'Calendar',
        items: [
          {
            id: 'scheduling.calendarView',
            label: t.calendar || 'Calendar',
            description: t.calendarDescription || 'Day, week and month schedule',
            icon: Calendar,
            module: 'practiceManagement',
            tab: 'calendar',
          },
          {
            id: 'scheduling.appointmentList',
            label: t.appointments || 'Appointments',
            description: t.appointmentListDescription || 'Searchable appointment list',
            icon: List,
            module: 'practiceManagement',
            tab: 'list',
          },
          {
            id: 'scheduling.groupSessions',
            label: t.groupSessions || 'Group Sessions',
            description: t.groupSessionsDescription || 'Classes and groups with places and a waitlist',
            icon: Users,
            module: 'groupSessions',
            access: 'practiceManagement',
            feature: 'groupClasses',
          },
          {
            id: 'scheduling.waitlist',
            label: t.waitlist || 'Waitlist',
            description: t.waitlistDescription || 'Patients waiting for a slot',
            icon: Clock,
            module: 'waitlist',
            access: 'practiceManagement',
          },
          {
            id: 'scheduling.recalls',
            label: 'Recalls',
            description: 'Patients due back for check-ups',
            icon: BellRing,
            module: 'recalls',
            access: 'practiceManagement',
          },
          {
            id: 'scheduling.eligibility',
            label: 'Insurance checks',
            description: 'Eligibility for the next day’s appointments, checked overnight',
            icon: ShieldCheck,
            module: 'eligibilityWorklist',
            access: 'practiceManagement',
            usOnly: true,
          },
        ],
      },
      {
        id: 'scheduling.camps',
        label: t.camps || 'Medical Camps',
        items: [
          {
            id: 'scheduling.campsPlan',
            label: t.campTabPlan || 'Camp Planning',
            description: t.campsPlanDescription || 'Venue, services, staff, stations and supplies',
            icon: Tent,
            module: 'camps',
            tab: 'plan',
            access: 'camps',
          },
          {
            id: 'scheduling.campsDesk',
            label: t.campTabDesk || 'Registration Desk',
            description: t.campsDeskDescription || 'Fast walk-in capture and queue tokens',
            icon: UserCircle,
            module: 'camps',
            tab: 'desk',
            access: 'camps',
          },
          {
            id: 'scheduling.campsBoard',
            label: t.campTabBoard || 'Station Board',
            description: t.campsBoardDescription || 'Live queues and waiting times per station',
            icon: ListOrdered,
            module: 'camps',
            tab: 'board',
            access: 'camps',
          },
          {
            id: 'scheduling.campsReport',
            label: t.campTabReport || 'Camp Outcomes',
            description: t.campsReportDescription || 'Throughput, referrals and the sponsor report',
            icon: BarChart3,
            module: 'camps',
            tab: 'report',
            access: 'camps',
          },
        ],
      },
      {
        id: 'scheduling.providers',
        label: t.providers || 'Providers',
        items: [
          {
            id: 'scheduling.providerManagement',
            label: t.providerManagement || 'Provider Scheduling',
            description: t.providerManagementDescription || 'Availability and coverage',
            icon: Stethoscope,
            module: 'providerManagement',
          },
        ],
      },
      {
        id: 'scheduling.setup',
        label: t.setup || 'Setup',
        items: [
          {
            id: 'scheduling.appointmentTypes',
            label: t.appointmentTypes || 'Appointment Types',
            description: t.appointmentTypesDescription || 'Durations, colours and rules',
            icon: SlidersHorizontal,
            module: 'appointmentTypes',
            access: 'practiceManagement',
          },
        ],
      },
    ],
  },

  // ── Patients ──────────────────────────────────────────────────────────────
  {
    id: 'patients',
    label: t.patients || 'Patients',
    icon: Users,
    color: 'from-purple-500 to-pink-500',
    sections: [
      {
        id: 'patients.records',
        label: t.records || 'Records',
        items: [
          {
            id: 'patients.ehr',
            label: t.ehr || 'Patient Records',
            description: t.ehrDescription || 'Charts, demographics and history',
            icon: FileText,
            module: 'ehr',
          },
          {
            id: 'patients.history',
            label: t.patientHistory || 'Patient History',
            description: t.patientHistoryDescription || 'Longitudinal chart timeline',
            icon: History,
            module: 'patientHistory',
            access: 'ehr',
          },
        ],
      },
      {
        id: 'patients.forms',
        label: t.formsAndIntake || 'Forms & Intake',
        items: [
          {
            id: 'patients.intake',
            label: t.patientIntake || 'Patient Intake',
            description: t.patientIntakeDescription || 'Intake packets and status',
            icon: ClipboardCheck,
            module: 'intakeForms',
            access: 'ehr',
          },
          {
            id: 'patients.formTemplates',
            label: t.formTemplates || 'Form Templates',
            icon: ClipboardList,
            module: 'formManagement',
            tab: 'templates',
            access: 'formManagement',
          },
          {
            id: 'patients.formSubmissions',
            label: t.formSubmissions || 'Form Submissions',
            icon: FileCheck,
            module: 'formManagement',
            tab: 'submissions',
            access: 'formManagement',
          },
          {
            id: 'patients.formAudit',
            label: t.formAuditLog || 'Form Audit Log',
            icon: ScrollText,
            module: 'formManagement',
            tab: 'audit',
            access: 'formManagement',
          },
        ],
      },
      {
        id: 'patients.engagement',
        label: t.engagement || 'Engagement',
        items: [
          {
            // Secure messaging spans care-team and patient conversations, so it
            // sits in Engagement next to the portal rather than under Clinical:
            // the thread list is the same inbox either way.
            id: 'patients.messages',
            label: t.messages || 'Messages',
            description: t.messagesDescription || 'Secure conversations with colleagues and patients',
            icon: MessageSquare,
            module: 'messages',
          },
          {
            id: 'patients.portal',
            label: t.patientPortal || 'Patient Portal',
            description: t.patientPortalNavDescription || 'What the patient sees',
            icon: UserCircle,
            module: 'patientPortal',
            tab: 'profile',
            children: [
              {
                id: 'patients.portalAppointments',
                label: t.appointmentsTab || 'Appointments',
                icon: Calendar,
                module: 'patientPortal',
                tab: 'appointments',
              },
              {
                id: 'patients.portalDiagnoses',
                label: t.diagnosesTab || 'Diagnoses',
                icon: Activity,
                module: 'patientPortal',
                tab: 'diagnoses',
              },
              {
                id: 'patients.portalPrescriptions',
                label: t.prescriptionsTab || 'Prescriptions',
                icon: Pill,
                module: 'patientPortal',
                tab: 'prescriptions',
              },
              {
                id: 'patients.portalRecords',
                label: t.recordsTab || 'Records',
                icon: FileText,
                module: 'patientPortal',
                tab: 'records',
              },
              {
                id: 'patients.portalSickNotes',
                label: t.sickNotes || 'Sick Notes',
                icon: FileText,
                module: 'patientPortal',
                tab: 'sickNotes',
              },
              {
                id: 'patients.portalForms',
                label: t.formsRequested || 'Forms Requested',
                icon: ClipboardList,
                module: 'patientPortal',
                tab: 'forms',
              },
              {
                id: 'patients.portalMessages',
                label: t.messages || 'Messages',
                icon: MessageSquare,
                module: 'patientPortal',
                tab: 'messages',
              },
            ],
          },
        ],
      },
    ],
  },

  // ── Clinical ──────────────────────────────────────────────────────────────
  {
    id: 'clinical',
    label: t.clinical || 'Clinical',
    icon: HeartPulse,
    color: 'from-green-500 to-emerald-500',
    sections: [
      {
        id: 'clinical.care',
        label: t.careDelivery || 'Care Delivery',
        items: [
          {
            id: 'clinical.telehealth',
            label: t.telehealth || 'Telehealth',
            description: t.telehealthDescription || 'Virtual visits and sessions',
            icon: Video,
            module: 'telehealth',
          },
          {
            // Coding an encounter is clinical work, not a way to look a patient
            // up — under Patients it read as a step towards choosing one.
            id: 'clinical.diagnosis',
            label: t.diagnoses || 'Diagnoses',
            description: t.diagnosesDescription || 'Encounter diagnoses and coding',
            icon: Activity,
            module: 'patientDiagnosis',
            access: 'ehr',
          },
          {
            // Psychiatry: every patient with an overdue check or a result out of range.
            id: 'clinical.medMonitoring',
            label: 'Medication monitoring',
            description: 'Overdue blood tests and results out of range',
            icon: BellRing,
            module: 'medMonitoring',
            access: 'ehr',
            feature: 'medicationMonitoring',
          },
          {
            // Homeopathy specialty: homeopathic materia medica and the practice's own remedies.
            id: 'clinical.remedyLibrary',
            label: 'Remedy library',
            description: 'Homeopathic remedies, keynotes and potencies',
            icon: Leaf,
            module: 'remedyLibrary',
            access: 'ehr',
            feature: 'homeopathy',
          },
          {
            id: 'clinical.repertory',
            label: 'Repertory',
            description: 'Rubric search and repertorisation',
            icon: BookOpen,
            module: 'repertory',
            access: 'ehr',
            feature: 'homeopathy',
          },
          {
            // Complementary medicine: TCM and Western herbs, the practice's formulas and stock links.
            id: 'clinical.herbalLibrary',
            label: 'Herbal library',
            description: 'Herbs, classical formulas and dispensing stock',
            icon: Sprout,
            module: 'herbalLibrary',
            access: 'ehr',
            feature: 'herbalFormulas',
          },
        ],
      },
      {
        id: 'clinical.network',
        label: t.clinicalServices || 'Clinical Services',
        items: [
          {
            id: 'clinical.pharmacies',
            label: t.pharmacies || 'Pharmacies',
            description: t.pharmaciesDescription || 'Pharmacy directory',
            icon: Pill,
            module: 'pharmacies',
            access: 'clinicalServices',
          },
          {
            id: 'clinical.laboratories',
            label: t.laboratories || 'Laboratories',
            description: t.laboratoriesDescription || 'Laboratory directory',
            icon: Microscope,
            module: 'laboratories',
            access: 'clinicalServices',
          },
          {
            id: 'clinical.fhir',
            label: t.fhirResources || 'FHIR Resources',
            description: t.fhirDescription || 'Interoperability sync and resources',
            icon: Database,
            module: 'fhir',
            tab: 'resources',
            access: 'clinicalServices',
          },
          {
            id: 'clinical.fhirTracking',
            label: t.fhirTracking || 'FHIR Tracking',
            description: t.fhirTrackingDescription || 'Prescription and lab order errors',
            icon: Radar,
            module: 'fhir',
            tab: 'tracking',
            access: 'clinicalServices',
          },
        ],
      },
    ],
  },

  // ── Billing ───────────────────────────────────────────────────────────────
  {
    id: 'billing',
    label: t.billing || 'Billing',
    icon: DollarSign,
    color: 'from-yellow-500 to-orange-500',
    sections: [
      {
        id: 'billing.revenueCycle',
        label: t.revenueCycle || 'Revenue Cycle',
        items: [
          {
            id: 'billing.claims',
            label: t.claims || 'Claims',
            description: t.claimsDescription || 'Submit and track claims',
            icon: DollarSign,
            module: 'rcm',
            tab: 'claims',
          },
          {
            id: 'billing.preapprovals',
            label: t.preAuthorizations || 'Pre-Authorizations',
            icon: FileCheck,
            module: 'rcm',
            tab: 'preapprovals',
          },
          {
            id: 'billing.payments',
            label: t.payments || 'Payments',
            icon: CreditCard,
            module: 'rcm',
            tab: 'payments',
          },
          {
            id: 'billing.paymentPostings',
            label: t.paymentPostings || 'Payment Postings',
            icon: TrendingUp,
            module: 'rcm',
            tab: 'payment-postings',
          },
          {
            id: 'billing.denials',
            label: t.denials || 'Denials',
            icon: AlertCircle,
            module: 'rcm',
            tab: 'denials',
          },
        ],
      },
      {
        id: 'billing.patientBilling',
        label: t.patientBilling || 'Patient Billing',
        items: [
          {
            id: 'billing.invoices',
            label: t.quotesAndInvoices || 'Quotes & Invoices',
            icon: Receipt,
            module: 'rcm',
            tab: 'billing',
          },
          {
            id: 'billing.memberships',
            label: t.memberships || 'Memberships',
            description: t.membershipsDescription || 'Recurring plans for patients',
            icon: CreditCard,
            module: 'memberships',
            access: 'rcm',
          },
          {
            id: 'billing.giftVouchers',
            label: 'Gift vouchers',
            description: 'Sell vouchers and take them as payment',
            icon: Gift,
            module: 'giftVouchers',
            access: 'rcm',
          },
        ],
      },
      {
        id: 'billing.setup',
        label: t.setup || 'Setup',
        items: [
          {
            id: 'billing.payers',
            label: t.insurancePayers || 'Insurance Payers',
            icon: Shield,
            module: 'rcm',
            tab: 'payers',
          },
        ],
      },
    ],
  },

  // ── Operations (accounting + inventory) ───────────────────────────────────
  {
    id: 'operations',
    label: t.operations || 'Operations',
    icon: Wallet,
    color: 'from-emerald-500 to-teal-500',
    sections: [
      {
        id: 'operations.accounting',
        label: t.accounts || 'Accounting',
        items: [
          {
            id: 'operations.accountsOverview',
            label: t.accountingOverview || 'Accounting Overview',
            icon: LayoutDashboard,
            module: 'accounts',
            tab: 'overview',
          },
          {
            id: 'operations.chartOfAccounts',
            label: t.chartOfAccounts || 'Chart of Accounts',
            icon: BookOpen,
            module: 'accounts',
            tab: 'accounts',
          },
          {
            id: 'operations.journal',
            label: t.journal || 'Journal',
            icon: FileText,
            module: 'accounts',
            tab: 'journal',
          },
          {
            id: 'operations.receivables',
            label: t.receivables || 'Receivables',
            icon: TrendingUp,
            module: 'accounts',
            tab: 'ar',
          },
          {
            id: 'operations.payables',
            label: t.payables || 'Payables',
            icon: TrendingDown,
            module: 'accounts',
            tab: 'ap',
          },
          {
            id: 'operations.reconciliation',
            label: t.reconciliation || 'Reconciliation',
            icon: ArrowLeftRight,
            module: 'accounts',
            tab: 'reconcile',
          },
          {
            id: 'operations.statements',
            label: t.statements || 'Statements',
            icon: Receipt,
            module: 'accounts',
            tab: 'statements',
          },
        ],
      },
      {
        id: 'operations.inventory',
        label: t.inventory || 'Inventory',
        items: [
          {
            id: 'operations.inventoryOverview',
            label: t.inventoryOverview || 'Inventory Overview',
            icon: LayoutDashboard,
            module: 'inventory',
            tab: 'overview',
          },
          {
            id: 'operations.items',
            label: t.items || 'Items',
            icon: Package,
            module: 'inventory',
            tab: 'items',
          },
          {
            id: 'operations.stock',
            label: t.stock || 'Stock',
            icon: ArrowUpDown,
            module: 'inventory',
            tab: 'stock',
          },
          {
            id: 'operations.purchaseOrders',
            label: t.purchaseOrders || 'Purchase Orders',
            icon: ShoppingCart,
            module: 'inventory',
            tab: 'orders',
          },
          {
            id: 'operations.suppliers',
            label: t.suppliers || 'Suppliers',
            icon: Truck,
            module: 'inventory',
            tab: 'suppliers',
          },
          {
            id: 'operations.categories',
            label: t.categories || 'Categories',
            icon: Tag,
            module: 'inventory',
            tab: 'categories',
          },
        ],
      },
    ],
  },

  // ── Growth ────────────────────────────────────────────────────────────────
  {
    id: 'growth',
    label: t.growth || 'Growth',
    icon: Megaphone,
    color: 'from-red-500 to-rose-500',
    sections: [
      {
        id: 'growth.crm',
        label: t.crm || 'CRM',
        items: [
          {
            id: 'growth.crmOverview',
            label: t.crmOverview || 'CRM Overview',
            description: t.crmDescription || 'Pipeline and engagement',
            icon: Users,
            module: 'crm',
          },
          {
            id: 'growth.campaigns',
            label: t.campaigns || 'Campaigns',
            description: t.campaignsDescription || 'Outreach and reminders',
            icon: Send,
            module: 'campaigns',
            access: 'crm',
          },
        ],
      },
      {
        id: 'growth.catalog',
        label: t.catalog || 'Service Catalog',
        items: [
          {
            id: 'growth.offerings',
            label: t.services || 'Services',
            description: t.offeringsDescription || 'Bookable healthcare services',
            icon: Sparkles,
            module: 'offerings',
            tab: 'offerings',
          },
          {
            id: 'growth.packages',
            label: t.packages || 'Packages',
            icon: ShoppingCart,
            module: 'offerings',
            tab: 'packages',
          },
          {
            id: 'growth.serviceCategories',
            label: t.categories || 'Categories',
            icon: Tag,
            module: 'offerings',
            tab: 'categories',
          },
          {
            id: 'growth.promotions',
            label: t.promotions || 'Promotions',
            icon: Megaphone,
            module: 'offerings',
            tab: 'promotions',
          },
          {
            id: 'growth.catalogStats',
            label: t.statistics || 'Statistics',
            icon: BarChart3,
            module: 'offerings',
            tab: 'statistics',
          },
        ],
      },
    ],
  },

  // ── Insights ──────────────────────────────────────────────────────────────
  // The report catalogue is the sub-module tree: one branch per category, one
  // leaf per report. Built from the same getReportCategories() the view uses, so
  // the two can never drift apart.
  {
    id: 'insights',
    label: t.insights || 'Insights',
    icon: BarChart3,
    color: 'from-cyan-500 to-blue-500',
    sections: [
      {
        id: 'insights.reports',
        label: t.reports || 'Reports',
        items: getReportCategories(t).map((category) => ({
          id: `insights.${category.id}`,
          label: category.name,
          icon: category.icon,
          // Compliance reports read the audit trail — administrators only (server-enforced too).
          access: category.id === 'compliance' ? 'adminPanel' : 'reports',
          children: category.reports.map((report) => ({
            id: `insights.${category.id}.${report.id}`,
            label: report.name,
            icon: report.icon,
            module: 'reports',
            tab: `${category.id}:${report.id}`,
            access: category.id === 'compliance' ? 'adminPanel' : 'reports',
          })),
        })),
      },
      {
        id: 'insights.custom',
        label: t.tools || 'Tools',
        items: [
          {
            id: 'insights.customReport',
            label: t.customReport || 'Custom Report',
            description: t.customReportDescription || 'Build a report from raw data',
            icon: SlidersHorizontal,
            module: 'reports',
            tab: 'custom',
            access: 'reports',
          },
        ],
      },
    ],
  },

  // ── Admin & Settings (anchored to the bottom of the rail) ─────────────────
  {
    id: 'settings',
    label: t.settings || 'Settings',
    icon: Settings,
    color: 'from-slate-500 to-slate-700',
    placement: 'bottom',
    sections: [
      {
        id: 'settings.personal',
        label: t.mySettings || 'My settings',
        items: [
          {
            // Every staff member: which notifications they receive, per channel. The page
            // lists only what their role is eligible for (the server decides).
            id: 'settings.notifications',
            label: t.myNotifications || 'My notifications',
            description: t.myNotificationsDescription || 'Choose what you are told about, and how',
            icon: Bell,
            module: 'notificationSettings',
          },
          {
            // Email / SMS / WhatsApp alerts on the person's own account. Was a card on the
            // User Management page, which now holds only user management.
            id: 'settings.myPreferences',
            label: t.myPreferences || 'My preferences',
            description: t.myPreferencesNavDescription || 'Email, SMS and WhatsApp alerts on your account',
            icon: SlidersHorizontal,
            module: 'admin',
            tab: ADMIN_TABS.MY_PREFERENCES,
            access: 'adminPanel',
          },
        ],
      },
      {
        id: 'settings.practice',
        label: t.practice || 'Practice',
        items: [
          {
            id: 'settings.clinic',
            label: t.clinicSettings || 'Practice Settings',
            icon: Building2,
            module: 'admin',
            tab: ADMIN_TABS.CLINIC,
            access: 'adminPanel',
          },
          {
            id: 'settings.practiceSetup',
            label: t.setupTitle || 'Practice Setup',
            description: t.setupNavDescription || 'Specialty, starter services, forms and terminology',
            icon: Sparkles,
            module: 'practiceSetup',
            access: 'adminPanel',
          },
          {
            id: 'settings.practiceProfile',
            label: t.practiceProfile || 'Practice Profile',
            description: t.practiceProfileNavDescription || 'Public page: Off, link only or searchable',
            icon: Globe,
            module: 'admin',
            tab: ADMIN_TABS.PROFILE,
            access: 'adminPanel',
          },
          {
            id: 'settings.locations',
            label: t.locations || 'Locations',
            icon: MapPin,
            module: 'admin',
            tab: ADMIN_TABS.LOCATIONS,
            access: 'adminPanel',
          },
          {
            id: 'settings.hours',
            label: t.workingHours || 'Working Hours',
            icon: Clock,
            module: 'admin',
            tab: ADMIN_TABS.HOURS,
            access: 'adminPanel',
          },
          {
            id: 'settings.appointmentSettings',
            label: t.appointmentSettings || 'Appointment Settings',
            icon: CalendarClock,
            module: 'admin',
            tab: ADMIN_TABS.APPOINTMENTS,
            access: 'adminPanel',
          },
        ],
      },
      {
        // Who is in the practice and what they may do. User Management holds only the people
        // (accounts, invitations, status); how people may join and sign in sits beside it.
        id: 'settings.access',
        label: t.accessControl || 'Access Control',
        items: [
          {
            id: 'settings.users',
            label: t.userManagement || 'User Management',
            description: t.userManagementNavDescription || 'Users, invitations and account status',
            icon: UserCog,
            module: 'admin',
            tab: ADMIN_TABS.USERS,
            access: 'adminPanel',
          },
          {
            id: 'settings.roles',
            label: t.rolesPermissions || 'Roles & Permissions',
            icon: KeyRound,
            module: 'admin',
            tab: ADMIN_TABS.ROLES,
            access: 'adminPanel',
          },
          {
            id: 'settings.teamAccess',
            label: t.teamAccessSecurity || 'Team access & security',
            description: t.teamAccessNavDescription || 'Email domains, join requests, idle timeout and two-factor policy',
            icon: ShieldCheck,
            module: 'admin',
            tab: ADMIN_TABS.TEAM_ACCESS,
            access: 'adminPanel',
          },
        ],
      },
      {
        // Upload scanning. Its own module (not an admin-panel tab) so that staff granted the
        // Security / File quarantine permission can review files without the rest of Settings.
        id: 'settings.security',
        label: t.securitySection || 'Security',
        items: [
          {
            id: 'settings.fileSecurity',
            label: t.fileSecurity || 'File security',
            description: t.fileSecurityNavDescription || 'Quarantine, blocked files, activity log and allowed file types',
            icon: ShieldAlert,
            module: 'fileSecurity',
            access: 'fileSecurity',
          },
        ],
      },
      {
        // Billing, payments and agreements used to be listed under Access Control.
        id: 'settings.billing',
        label: t.billingAgreements || 'Billing & Agreements',
        items: [
          {
            id: 'settings.plans',
            label: t.subscriptionPlans || 'Subscription Plans',
            icon: CreditCard,
            module: 'admin',
            tab: ADMIN_TABS.PLANS,
            access: 'adminPanel',
          },
          {
            id: 'settings.cardPayments',
            label: t.cardPayments || 'Card payments',
            description: t.cardPaymentsNavDescription || 'Patients pay invoices by card, into your own Stripe account',
            icon: Wallet,
            module: 'admin',
            tab: ADMIN_TABS.CARD_PAYMENTS,
            access: 'adminPanel',
          },
          {
            id: 'settings.dpa',
            label: 'Data processing agreement',
            description: 'GDPR agreement and subprocessors',
            icon: FileSignature,
            module: 'admin',
            tab: ADMIN_TABS.DPA,
            access: 'adminPanel',
          },
          {
            id: 'settings.baa',
            label: 'Business Associate Agreement',
            description: 'HIPAA agreement for US practices',
            icon: FileSignature,
            module: 'admin',
            tab: ADMIN_TABS.BAA,
            access: 'adminPanel',
          },
        ],
      },
      {
        id: 'settings.system',
        label: t.system || 'System',
        items: [
          {
            id: 'settings.integrations',
            label: t.integrations || 'Integrations',
            description: t.integrationsNavDescription || 'Vendor connections and AI',
            icon: Plug,
            module: 'integrations',
            // Vendors and AI used to be configured inside the admin panel's telehealth tab, which
            // every plan has. Gated like the other System items so moving them here
            // takes nothing away from any plan.
            access: 'adminPanel',
          },
          {
            id: 'settings.whatsapp',
            label: 'WhatsApp',
            description: 'Your own WhatsApp number for new-message alerts',
            icon: MessageCircle,
            module: 'admin',
            tab: ADMIN_TABS.WHATSAPP,
            access: 'adminPanel',
            whatsapp: true, // hidden for US practices
          },
          {
            id: 'settings.sms',
            label: 'SMS reminders',
            description: 'Text appointment reminders through Twilio or Vonage',
            icon: MessageSquare,
            module: 'admin',
            tab: ADMIN_TABS.SMS,
            access: 'adminPanel',
          },
          {
            id: 'settings.speechToText',
            label: 'Speech-to-text',
            description: 'Visit recording for the AI scribe (Deepgram or Whisper)',
            icon: Mic,
            module: 'admin',
            tab: ADMIN_TABS.SPEECH_TO_TEXT,
            access: 'adminPanel',
          },
          {
            id: 'settings.euErx',
            label: 'E-prescribing (Europe)',
            description: 'E-Rezept, NHS EPS, ordonnance numérique and other national services',
            icon: Pill,
            module: 'admin',
            tab: ADMIN_TABS.EU_ERX,
            access: 'adminPanel',
            europe: true, // only for practices in the EU, EEA or Switzerland
          },
          {
            id: 'settings.telehealthSetup',
            label: t.telehealthSetup || 'Telehealth Setup',
            icon: Video,
            module: 'admin',
            tab: ADMIN_TABS.TELEHEALTH,
            access: 'adminPanel',
          },
          {
            id: 'settings.apiWebhooks',
            label: t.apiWebhooks || 'API & webhooks',
            description: t.apiWebhooksNavDescription || 'Connect other apps: API keys, webhooks, FHIR',
            icon: Webhook,
            module: 'admin',
            tab: ADMIN_TABS.API_WEBHOOKS,
            access: 'adminPanel',
          },
          {
            id: 'settings.dataImport',
            label: t.dataImport || 'Import Data',
            description: t.dataImportNavDescription || 'Patients, stock, services and more — CSV, Excel or API',
            icon: FileUp,
            module: 'admin',
            tab: ADMIN_TABS.IMPORT,
            access: 'adminPanel',
          },
          {
            id: 'settings.backup',
            label: t.backupRestore || 'Backup & Restore',
            icon: HardDrive,
            module: 'admin',
            tab: ADMIN_TABS.BACKUP,
            access: 'adminPanel',
          },
          {
            id: 'settings.archive',
            label: t.archiveManagement || 'Archive Management',
            icon: Archive,
            module: 'admin',
            tab: ADMIN_TABS.ARCHIVE,
            access: 'adminPanel',
          },
          {
            id: 'settings.audit',
            label: t.auditLogs || 'Audit Logs',
            icon: ScrollText,
            module: 'admin',
            tab: ADMIN_TABS.AUDIT,
            access: 'adminPanel',
          },
        ],
      },
    ],
  },
];

/**
 * Navigation for a signed-in patient.
 *
 * A patient's whole app is their portal, so Home *is* the portal: appointments,
 * diagnoses, prescriptions, records and requested forms sit under it as the
 * portal's own tabs. The group holds a single destination, which makes the
 * shell drop its secondary pane — panes 2 and 3 merge into one surface — and
 * none of the practice-side modules are reachable from here.
 */
export const getPatientNavigation = (t = {}) => [
  {
    id: 'home',
    label: t.home || 'Home',
    icon: Home,
    color: 'from-cyan-500 to-blue-500',
    sections: [
      {
        id: 'home.portal',
        label: null,
        items: [
          {
            id: 'home.patientPortal',
            label: t.patientPortal || 'Patient Portal',
            description: t.patientPortalNavDescription || 'Your health at a glance',
            icon: UserCircle,
            module: 'patientPortal',
          },
        ],
      },
    ],
  },
];

/** The plan/role gate id for an item (falls back to its module id). */
export const accessIdFor = (item) => item.access || item.module;

/** Depth-first flatten of an item list, parents before their children. */
const flattenItems = (items = []) =>
  items.reduce((all, item) => all.concat(item, flattenItems(item.children)), []);

const filterItems = (items, canAccess) =>
  items
    .filter((item) => canAccess(accessIdFor(item), item))
    .map((item) =>
      item.children ? { ...item, children: filterItems(item.children, canAccess) } : item
    );

/**
 * Drop every item the current user cannot reach (canAccess(accessId, item); an item with a `feature`
 * also needs that specialty feature switched on), then drop the sections and groups that end up empty. Returns a new tree — the source is never mutated.
 */
export const filterNavigation = (navigation, canAccess) =>
  navigation
    .map((group) => {
      const sections = group.sections
        .map((section) => ({ ...section, items: filterItems(section.items, canAccess) }))
        .filter((section) => section.items.length > 0);
      return { ...group, sections };
    })
    .filter((group) => group.sections.length > 0);

/** Keep only the items whose id is in `keep` (e.g. the free Listing plan), then drop empty sections and groups. */
export const pruneNavigation = (navigation, keep) => {
  const prune = (items) => items
    .filter((item) => keep.has(item.id) || (item.children && prune(item.children).length))
    .map((item) => (item.children ? { ...item, children: prune(item.children) } : item));
  return navigation
    .map((group) => ({ ...group, sections: group.sections.map((sec) => ({ ...sec, items: prune(sec.items) })).filter((sec) => sec.items.length) }))
    .filter((group) => group.sections.length);
};

/** Flat list of every item in a group — nested children included, in display order. */
export const groupItems = (group) =>
  group ? flattenItems(group.sections.reduce((all, section) => all.concat(section.items), [])) : [];

/** The item a group navigates to when its rail entry is clicked. */
export const defaultItemFor = (group) => groupItems(group).find((item) => item.module) || groupItems(group)[0];

/**
 * Locate the group + item matching the module/tab currently on screen.
 * `tab` is compared loosely: an item without a tab matches any tab, so a module
 * still highlights its first entry when the shell has no sub-module selected.
 *
 * `trail` is the ancestry from the group's top-level item down to the match, so
 * a nested destination (a report inside its category) can name every step.
 */
export const findNavLocation = (navigation, moduleId, tab) => {
  let looseMatch = null;

  const search = (items, ancestors, group) => {
    for (const item of items) {
      const trail = ancestors.concat(item);

      if (item.module === moduleId) {
        if (item.tab && tab && item.tab === tab) return { group, item, trail };
        if (!item.tab && !tab) return { group, item, trail };
        if (!looseMatch) looseMatch = { group, item, trail };
      }

      const nested = search(item.children || [], trail, group);
      if (nested) return nested;
    }
    return null;
  };

  for (const group of navigation) {
    for (const section of group.sections) {
      const match = search(section.items, [], group);
      if (match) return match;
    }
  }

  return looseMatch;
};
