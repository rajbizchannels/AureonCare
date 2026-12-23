import React, { useState, useEffect, useMemo } from 'react';
import useWhatsAppAvailable, { whatsappKey } from '../hooks/useWhatsAppAvailable';
import SickNoteRequestPanel from '../components/patients/SickNoteRequestPanel';
import PortalBillsPanel from '../components/portal/PortalBillsPanel';
import PortalClassesPanel from '../components/portal/PortalClassesPanel';
import PortalMealPlanPanel from '../components/portal/PortalMealPlanPanel';
import PortalFoodDiaryPanel from '../components/portal/PortalFoodDiaryPanel';
import PortalPart2Panel from '../components/portal/PortalPart2Panel';
import { usePortalFeatures } from '../components/portal/portalApi';
import { openPdf } from '../utils/openPdf';
import { Calendar, FileText, User, Edit, Check, X, Lock, Trash2, XCircle, Upload, Printer, MessageCircle, Activity, Pill, Plus, Heart, Star, Clock, ClipboardList, AlertCircle, ChevronRight, Search, Stethoscope, ToggleLeft, ToggleRight, Receipt, Users, Apple, CalendarClock } from 'lucide-react';
import DynamicFormRenderer from '../components/forms/DynamicFormRenderer';
import { FORM_TEMPLATES } from '../data/formTemplates';
import { formatDate, formatTime, toLocalDateString } from '../utils/formatters';
import { getTranslations } from '../config/translations';
import { useApp } from '../context/AppContext';
import ConfirmationModal from '../components/modals/ConfirmationModal';
import MedicalRecordUploadForm from '../components/forms/MedicalRecordUploadForm';
import { useAudit } from '../hooks/useAudit';
import { useShellTab } from '../hooks/useShellTab';
import { apiFetch } from '../api/apiService';
import GoogleCalendarIntegration from '../components/calendar/GoogleCalendarIntegration';
import AddToCalendarButton from '../components/calendar/AddToCalendarButton';
import { useCalendarSync } from '../components/calendar/useCalendarSync';
import ThemedSelect from '../components/forms/ThemedSelect';
import SecureMessaging from '../components/messaging/SecureMessaging';
import WhatsAppAlertsCard from '../components/whatsapp/WhatsAppAlertsCard';
import DeleteAccountDialog from '../components/account/DeleteAccountDialog';
import { passwordProblem, PASSWORD_MIN_LENGTH } from '../utils/passwordPolicy';

// A provider record carries its specialty as `specialization` (providers table)
// or `specialty` (users table), depending on which query filled it in.
const providerSpecialtyOf = (provider) =>
  (provider.specialization || provider.specialty || '').trim();

const providerNameOf = (provider) =>
  `${provider.firstName || provider.first_name || ''} ${provider.lastName || provider.last_name || ''}`.trim();

// A request is waiting for the patient until it is completed — the same rule the server
// (PUT /portal/:id/form-requests/:sid) and the mobile app use.
const FORM_DONE = ['submitted', 'reviewed', 'approved', 'completed'];
const isFormOutstanding = (f) => !FORM_DONE.includes(String(f.status || '').toLowerCase());

const PatientPortalView = ({ theme, api, addNotification, user, activeTab: shellTab, onTabChange, requestedTab = null }) => {
  const { language, setLanguage } = useApp();
  const t = getTranslations(language);
  const whatsappAvailable = useWhatsAppAvailable(whatsappKey(user));
  // profile (overview), appointments, diagnoses, prescriptions, records,
  // forms, bookAppointment — listed in the shell's secondary pane when the
  // portal is rendered inside it.
  const [currentView, setCurrentView, tabsInShell] = useShellTab(shellTab, onTabChange, 'profile');

  // Google Calendar status, read once and shared by the connect card and the
  // per-appointment "Add to Google Calendar" buttons.
  const calendarSync = useCalendarSync(user?.id);
  // The food diary tab appears only where the practice's specialties switch it on (nutrition).
  // Specialty features of the patient's practice: Classes, Meal plan and Food diary appear only where
  // the practice's specialties use them (services/clinicalFeatures.js).
  const portalFeatures = usePortalFeatures(api, user?.id);
  // 42 CFR Part 2: the Privacy tab appears only for a patient the practice marked as Part 2.
  const [part2, setPart2] = React.useState(null);
  React.useEffect(() => {
    if (!user?.id || !api.portalGetPart2) return;
    api.portalGetPart2(user.id).then(setPart2).catch(() => setPart2(null));
  }, [api, user?.id]);
  const foodDiaryOn = portalFeatures.foodDiary;

  // Data states
  const [appointments, setAppointments] = useState([]);
  const [medicalRecords, setMedicalRecords] = useState([]);
  const [diagnoses, setDiagnoses] = useState([]);
  const [sickNotes, setSickNotes] = useState([]);
  const [prescriptions, setPrescriptions] = useState([]);
  const [providers, setProviders] = useState([]);
  const [loadingProviders, setLoadingProviders] = useState(false);
  const [providersError, setProvidersError] = useState(null);
  const [appointmentTypes, setAppointmentTypes] = useState([]);
  const [, setLoadingAppointmentTypes] = useState(false);
  const [waitlistEntries, setWaitlistEntries] = useState([]);
  const [, setLoadingWaitlist] = useState(false);
  // Drives the badge on the Messages tab. Polled rather than pushed — the
  // deployment has no websocket server wired up yet.
  const [, setUnreadMessages] = useState(0); // the top bar's Messages button shows the unread count
  const [editingProfile, setEditingProfile] = useState(false);
  const [profileData, setProfileData] = useState(user || {});
  const [showConfirmation, setShowConfirmation] = useState(false);
  const [confirmationMessage, setConfirmationMessage] = useState('');
  const [pharmacies, setPharmacies] = useState([]);
  const [preferredPharmacies, setPreferredPharmacies] = useState([]);
  const [selectedPharmacyId, setSelectedPharmacyId] = useState('');
  const [selectedPrescription, setSelectedPrescription] = useState(null);
  const [showChangePassword, setShowChangePassword] = useState(false);
  const [passwordData, setPasswordData] = useState({
    currentPassword: '',
    newPassword: '',
    confirmPassword: ''
  });
  const [whatsappEnabled, setWhatsappEnabled] = useState(false);
  const [loadingWhatsApp, setLoadingWhatsApp] = useState(true);
  const [whatsappPhoneNumber, setWhatsappPhoneNumber] = useState('');
  const [featuredOfferings, setFeaturedOfferings] = useState([]);
  const [loadingOfferings, setLoadingOfferings] = useState(false);
  const [hidesFeaturedOfferings, setHidesFeaturedOfferings] = useState(false);
  const [insurancePayers, setInsurancePayers] = useState([]);
  const [loadingPayers, setLoadingPayers] = useState(true);
  const [pendingForms, setPendingForms] = useState([]);
  const [loadingForms, setLoadingForms] = useState(false);
  const [activePendingForm, setActivePendingForm] = useState(null);
  const [activeFormData, setActiveFormData] = useState({});
  const [activeFormErrors, setActiveFormErrors] = useState({});
  const [submittingForm, setSubmittingForm] = useState(false);

  // Appointment booking state
  const [bookingData, setBookingData] = useState({
    date: '',
    time: '',
    type: 'General Consultation',
    providerId: '',
    reason: ''
  });
  const [availableSlots, setAvailableSlots] = useState([]);
  const [loadingSlots, setLoadingSlots] = useState(false);
  // Narrows the booking provider list. Kept out of bookingData so clearing the
  // form after a booking leaves the patient's search where they left it.
  const [providerSpecialtyFilter, setProviderSpecialtyFilter] = useState('');
  const [providerSearchQuery, setProviderSearchQuery] = useState('');

  // Appointment editing state
  const [editingAppointment, setEditingAppointment] = useState(null);
  const [editAppointmentData, setEditAppointmentData] = useState({
    date: '',
    time: '',
    type: '',
    providerId: '',
    reason: ''
  });
  const [editAvailableSlots, setEditAvailableSlots] = useState([]);
  const [loadingEditSlots, setLoadingEditSlots] = useState(false);
  // Reschedule mode: the edit form shows only the slot picker and confirms the move.
  const [rescheduleMode, setRescheduleMode] = useState(false);
  const [showDeleteAccount, setShowDeleteAccount] = useState(false);
  const [appointmentToDelete, setAppointmentToDelete] = useState(null);
  const [appointmentToCancel, setAppointmentToCancel] = useState(null);
  const [waitlistConfirmation, setWaitlistConfirmation] = useState(null);
  const [cancellationReason, setCancellationReason] = useState('');
  const [showUploadForm, setShowUploadForm] = useState(false);
  const [recordToDelete, setRecordToDelete] = useState(null);
  const [editingRecord, setEditingRecord] = useState(null);
  const [editRecordData, setEditRecordData] = useState({ title: '', description: '', providerId: '' });

  // Specialties actually present among this practice's providers, de-duplicated
  // case-insensitively so "Cardiology" and "cardiology" collapse to one entry.
  const specialtyOptions = useMemo(() => {
    const byKey = new Map();
    providers.forEach((provider) => {
      const specialty = providerSpecialtyOf(provider);
      if (specialty && !byKey.has(specialty.toLowerCase())) {
        byKey.set(specialty.toLowerCase(), specialty);
      }
    });
    return [...byKey.values()].sort((a, b) => a.localeCompare(b));
  }, [providers]);

  const filteredProviders = useMemo(() => {
    const query = providerSearchQuery.trim().toLowerCase();
    return providers.filter((provider) => {
      const specialty = providerSpecialtyOf(provider);
      if (providerSpecialtyFilter && specialty.toLowerCase() !== providerSpecialtyFilter.toLowerCase()) {
        return false;
      }
      if (!query) return true;
      return `${providerNameOf(provider)} ${specialty}`.toLowerCase().includes(query);
    });
  }, [providers, providerSpecialtyFilter, providerSearchQuery]);

  // A provider the filter has hidden must not stay selected, or the patient
  // submits a booking against someone they can no longer see.
  useEffect(() => {
    if (!bookingData.providerId) return;
    const stillListed = filteredProviders.some(
      (provider) => String(provider.id) === String(bookingData.providerId)
    );
    if (!stillListed) {
      setBookingData((prev) => ({ ...prev, providerId: '', time: '' }));
    }
  }, [filteredProviders, bookingData.providerId]);

  const { logViewAccess } = useAudit();

  useEffect(() => {
    logViewAccess('PatientPortalView', {
      module: 'Patient Portal',
      patient_id: user?.id,
    });
  }, [logViewAccess, user?.id]);

  // Open a tab the shell asked for — the header's Messages icon, today. Keyed
  // on the nonce rather than the tab name so asking for the same tab twice
  // still reopens it after the patient has navigated away.
  useEffect(() => {
    if (requestedTab?.tab) setCurrentView(requestedTab.tab);
    if (requestedTab?.appointmentId) setPendingAppointmentAction({ id: String(requestedTab.appointmentId), action: requestedTab.action || null });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requestedTab?.nonce]);

  // An email link named one appointment: act on it once the list has loaded. A visit
  // that is gone, past or already cancelled just leaves the patient on the list.
  const [pendingAppointmentAction, setPendingAppointmentAction] = useState(null);
  useEffect(() => {
    if (!pendingAppointmentAction || !appointments.length) return;
    const apt = appointments.find((a) => String(a.id) === pendingAppointmentAction.id);
    setPendingAppointmentAction(null);
    if (!apt) return;
    const upcoming = new Date(apt.start_time || apt.startTime) > new Date() && !['cancelled', 'completed', 'no_show'].includes(String(apt.status || '').toLowerCase());
    if (!upcoming) {
      addNotification('info', t.appointmentNoLongerChangeable || 'That appointment can no longer be changed.');
      return;
    }
    if (pendingAppointmentAction.action === 'cancel') setAppointmentToCancel(apt);
    else if (pendingAppointmentAction.action === 'reschedule') handleEditAppointment(apt, { reschedule: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingAppointmentAction, appointments]);

  // Keep the Messages tab badge current. Failures stay silent: an unreachable
  // count is not worth an error toast on a page showing five other things.
  useEffect(() => {
    let cancelled = false;
    const refresh = async () => {
      try {
        const count = await api.getUnreadMessageCount();
        if (!cancelled) setUnreadMessages(count);
      } catch {
        /* badge simply stays as-is */
      }
    };
    refresh();
    const timer = setInterval(refresh, 60000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [api]);

  // Load featured offerings hide preference
  const loadFeaturedOfferingsPreference = () => {
    try {
      const hidden = localStorage.getItem('hideFeaturedOfferings');
      setHidesFeaturedOfferings(hidden === 'true');
    } catch (error) {
      console.error('Error loading featured offerings preference:', error);
    }
  };

  // Load WhatsApp notification preference
  const loadWhatsAppPreference = async () => {
    if (user && user.id) {
      try {
        const preferences = await api.portalGetNotificationPreferences(user.id);
        const whatsappPref = preferences.find(p => p.channel_type === 'whatsapp');
        // Email and SMS switches live in the same preferences table.
        const byChannel = (c) => preferences.find(p => p.channel_type === c);
        setProfileData(prev => ({
          ...prev,
          ...(byChannel('email') ? { email_notifications: byChannel('email').is_enabled } : {}),
          ...(byChannel('sms') ? { sms_notifications: byChannel('sms').is_enabled } : {}),
        }));
        if (whatsappPref) {
          setWhatsappEnabled(whatsappPref.is_enabled);
          setWhatsappPhoneNumber(whatsappPref.contact_info || user.phone || '');
        } else {
          // Default to user's phone number if no preference exists
          setWhatsappPhoneNumber(user.phone || '');
        }
      } catch (error) {
        console.error('Error loading WhatsApp preference:', error);
        // Default to user's phone number on error
        setWhatsappPhoneNumber(user.phone || '');
      } finally {
        setLoadingWhatsApp(false);
      }
    } else {
      setLoadingWhatsApp(false);
    }
  };

  const fetchProviders = async () => {
    setLoadingProviders(true);
    setProvidersError(null);
    try {
      // SEC-14: removed user id/role logging.

      if (!user || !user.id) {
        throw new Error('User not authenticated');
      }

      const providersList = await api.portalGetProviders(user.id);
      console.log('Providers loaded:', providersList?.length || 0);
      setProviders(providersList || []);
      if (!providersList || providersList.length === 0) {
        setProvidersError('No providers available');
      }
    } catch (error) {
      console.error('Error fetching providers:', error);
      const errorMsg = error.message || 'Failed to load providers';
      setProvidersError(errorMsg);
      addNotification('alert', t.failedToLoadProviders || errorMsg);
    } finally {
      setLoadingProviders(false);
    }
  };

  const fetchAppointmentTypes = async () => {
    setLoadingAppointmentTypes(true);
    try {
      const types = await api.portalGetAppointmentTypes(user.id);
      setAppointmentTypes(types || []);
      // Set default type if types are loaded and current type is default
      if (types && types.length > 0 && bookingData.type === 'General Consultation') {
        const defaultType = types.find(t => t.name === 'General Consultation') || types[0];
        setBookingData(prev => ({ ...prev, type: defaultType.name }));
      }
    } catch (error) {
      console.error('Error fetching appointment types:', error);
      // Fallback to default types if API fails
      setAppointmentTypes([
        { id: 1, name: 'General Consultation' },
        { id: 2, name: 'Follow-up' },
        { id: 3, name: 'Check-up' },
        { id: 4, name: 'Physical Exam' }
      ]);
    } finally {
      setLoadingAppointmentTypes(false);
    }
  };

  const fetchWaitlist = async () => {
    setLoadingWaitlist(true);
    try {
      const entries = await api.portalGetWaitlist(user.id);
      setWaitlistEntries(entries || []);
    } catch (error) {
      console.error('Error fetching waitlist:', error);
    } finally {
      setLoadingWaitlist(false);
    }
  };

  const fetchInsurancePayers = async () => {
    setLoadingPayers(true);
    try {
      const payers = await api.portalGetInsurancePayers(user.id); // active payers only
      setInsurancePayers(payers || []);
    } catch (error) {
      console.error('Error fetching insurance payers:', error);
      addNotification('alert', 'Failed to load insurance payers');
    } finally {
      setLoadingPayers(false);
    }
  };

  const fetchPharmacyData = async () => {
    try {
      // Fetch all pharmacies for selection
      const allPharmacies = await api.portalGetPharmacies(user.id);
      setPharmacies(allPharmacies || []);

      // Fetch patient's preferred pharmacies
      if (user?.id) {
        const patientPreferred = await api.portalGetPreferredPharmacies(user.id);
        setPreferredPharmacies(patientPreferred || []);

        // Set the primary preferred pharmacy as selected
        // Reset to empty if no preferred pharmacy exists
        const primary = patientPreferred?.find(p => p.isPreferred || p.is_preferred);
        if (primary) {
          // The API returns the full pharmacy object with the pharmacy's ID as 'id'
          setSelectedPharmacyId(primary.id);
        } else {
          // No preferred pharmacy found, reset selection
          setSelectedPharmacyId('');
        }
      }
    } catch (error) {
      console.error('Error fetching pharmacy data:', error);
      setPharmacies([]);
      setPreferredPharmacies([]);
      setSelectedPharmacyId('');
    }
  };

  const fetchPendingForms = async () => {
    if (!user?.id) return;
    setLoadingForms(true);
    try {
      const submissions = await api.getPatientFormRequests(user.id);
      setPendingForms(submissions || []);
    } catch (error) {
      console.error('Error fetching pending forms:', error);
    } finally {
      setLoadingForms(false);
    }
  };

  const loadFeaturedOfferings = async () => {
    try {
      setLoadingOfferings(true);
      const offerings = await api.portalGetOfferings(user.id, { featured: true });
      setFeaturedOfferings(offerings || []);
    } catch (error) {
      console.error('Error loading featured offerings:', error);
    } finally {
      setLoadingOfferings(false);
    }
  };

  const fetchPatientData = async () => {
    try {
      // The user object from patient portal login is the patient record itself
      const patientId = user.id;

      // SEC-14: removed patient ID logging.

      // Fetch appointments, medical records, diagnoses, prescriptions, and full profile for the patient
      const [appts, records, diags, presc, profile] = await Promise.all([
        // Portal endpoints only: each returns this patient's own rows (the old staff
        // calls fetched every appointment in the practice and filtered here).
        api.getPatientAppointments(patientId),
        api.getPatientMedicalRecords(patientId),
        api.portalGetDiagnoses(patientId).catch(() => []),
        api.portalGetActivePrescriptions(patientId).catch(() => []),
        api.getPatientProfile(patientId).catch(() => null)
      ]);
      setAppointments(appts);
      setMedicalRecords(records);
      setDiagnoses(diags);
      setPrescriptions(presc);
      api.portalGetSickNotes(patientId).then(setSickNotes).catch(() => setSickNotes([]));

      // Update profileData with the full profile from database
      if (profile) {
        let updatedProfile = { ...profile };
        // Parse address if it's a string
        if (profile.address && typeof profile.address === 'string') {
          const addressParts = profile.address.split(',').map(p => p.trim());
          updatedProfile.address_street = addressParts[0] || '';
          updatedProfile.address_city = addressParts[1] || '';
          const stateZip = (addressParts[2] || '').split(' ');
          updatedProfile.address_state = stateZip[0] || '';
          updatedProfile.address_zip = stateZip[1] || '';
        }
        updatedProfile.address = profile.address || '';

        // Ensure country is preserved
        updatedProfile.country = profile.country || '';

        // Convert language code to full name for display
        const codeToNameMap = {
          'en': 'English',
          'es': 'Spanish',
          'fr': 'French',
          'de': 'German',
          'ar': 'Arabic'
        };
        if (updatedProfile.language && codeToNameMap[updatedProfile.language]) {
          updatedProfile.language = codeToNameMap[updatedProfile.language];
        } else if (!updatedProfile.language) {
          updatedProfile.language = 'English'; // Default
        }

        setProfileData(updatedProfile);
      }
    } catch (error) {
      console.error('Error fetching patient data:', error);
      addNotification('alert', t.failedToLoadPatientData);
    }
  };

  useEffect(() => {
    if (user) {
      // Initialize profile data from user
      let parsedUser = { ...user };

      // Always preserve the original address field (even if null/empty)
      parsedUser.address = user.address || '';

      // Ensure country is preserved
      parsedUser.country = user.country || '';

      // Convert language code to full name for display
      const codeToNameMap = {
        'en': 'English',
        'es': 'Spanish',
        'fr': 'French',
        'de': 'German',
        'ar': 'Arabic'
      };
      if (parsedUser.language && codeToNameMap[parsedUser.language]) {
        parsedUser.language = codeToNameMap[parsedUser.language];
      } else if (!parsedUser.language) {
        parsedUser.language = 'English'; // Default
      }

      setProfileData(parsedUser);
      fetchPatientData();
      fetchProviders();
      fetchPharmacyData();
      fetchWaitlist();
      loadFeaturedOfferings();
      fetchInsurancePayers();
      fetchPendingForms();
    }
    // Fetch appointment types on component mount (doesn't require user)
    fetchAppointmentTypes();
    // Load WhatsApp preference
    loadWhatsAppPreference();
    // Load featured offerings hide preference
    loadFeaturedOfferingsPreference();
    // Deliberate trigger: load everything when the signed-in user changes. The fetchers are
    // new functions on every render; listing them would refetch the whole portal per render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user]);

  const handleDismissFeaturedOfferings = () => {
    try {
      localStorage.setItem('hideFeaturedOfferings', 'true');
      setHidesFeaturedOfferings(true);
      addNotification('success', 'Featured offerings hidden. You can clear browser data to show them again.');
    } catch (error) {
      console.error('Error saving featured offerings preference:', error);
      addNotification('alert', 'Failed to save preference');
    }
  };

  // Handle ESC key to close prescription modal
  useEffect(() => {
    const handleEscKey = (event) => {
      if (event.key === 'Escape' && selectedPrescription) {
        setSelectedPrescription(null);
      }
    };

    document.addEventListener('keydown', handleEscKey);
    return () => document.removeEventListener('keydown', handleEscKey);
  }, [selectedPrescription]);

  const handleJoinWaitlist = async () => {
    if (!bookingData.date || !bookingData.providerId) {
      addNotification('alert', 'Please select a date and provider first');
      return;
    }

    try {
      const result = await api.portalAddToWaitlist(user.id, {
        providerId: bookingData.providerId,
        preferredDate: bookingData.date,
        appointmentType: bookingData.type,
        reason: bookingData.reason
      });

      const provider = providers.find(p => String(p.id) === String(bookingData.providerId));
      const providerName = provider
        ? `Dr. ${provider.first_name} ${provider.last_name}`
        : 'your provider';

      setWaitlistConfirmation({
        providerName,
        date: bookingData.date,
        appointmentType: bookingData.type,
        message: result.message,
      });
      fetchWaitlist();

      // Optionally reset form
      setBookingData({ date: '', time: '', type: appointmentTypes[0]?.name || 'General Consultation', providerId: '', reason: '' });
      setAvailableSlots([]);
    } catch (error) {
      console.error('Error joining waitlist:', error);
      addNotification('alert', error.message || 'Failed to join waitlist');
    }
  };

  const handleRemoveFromWaitlist = async (id) => {
    try {
      const result = await api.portalRemoveFromWaitlist(user.id, id);
      addNotification('success', result.message || 'Removed from waitlist');
      fetchWaitlist();
    } catch (error) {
      console.error('Error removing from waitlist:', error);
      addNotification('alert', error.message || 'Failed to remove from waitlist');
    }
  };

  const fetchAvailableSlots = async (providerId, date) => {
    if (!providerId || !date) {
      setAvailableSlots([]);
      return;
    }

    setLoadingSlots(true);
    try {
      // The portal's own slot list: the same rules the booking itself is checked against.
      const slots = await api.portalGetAppointmentSlots(user.id, { providerId, date, appointmentType: bookingData.type });
      setAvailableSlots(Array.isArray(slots) ? slots : []);
    } catch (error) {
      console.error('Error fetching available slots:', error);
      setAvailableSlots([]);
    } finally {
      setLoadingSlots(false);
    }
  };

  // Fetch available slots when provider or date changes (booking)
  useEffect(() => {
    if (bookingData.providerId && bookingData.date) {
      fetchAvailableSlots(bookingData.providerId, bookingData.date);
    } else {
      setAvailableSlots([]);
    }
    // The appointment type sets the slot length. fetchAvailableSlots is recreated each render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bookingData.providerId, bookingData.date, bookingData.type]);

  const fetchEditAvailableSlots = async (providerId, date) => {
    if (!providerId || !date) {
      setEditAvailableSlots([]);
      return;
    }

    setLoadingEditSlots(true);
    try {
      // appointment_id: the slots keep this appointment's length and it never blocks its own time.
      const slots = await api.portalGetAppointmentSlots(user.id, { providerId, date, appointmentId: editingAppointment && editingAppointment.id });
      setEditAvailableSlots(Array.isArray(slots) ? slots : []);
    } catch (error) {
      console.error('Error fetching available slots for editing:', error);
      setEditAvailableSlots([]);
    } finally {
      setLoadingEditSlots(false);
    }
  };

  // Fetch available slots when provider or date changes (editing)
  useEffect(() => {
    if (editingAppointment && editAppointmentData.providerId && editAppointmentData.date) {
      fetchEditAvailableSlots(editAppointmentData.providerId, editAppointmentData.date);
    } else {
      setEditAvailableSlots([]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editAppointmentData.providerId, editAppointmentData.date, editingAppointment]);

  const handleAddPreferredPharmacy = async () => {
    if (!selectedPharmacyId || !user?.id) {
      addNotification('alert', t.pleaseSelectPharmacy);
      return;
    }

    try {
      // Save the new preferred pharmacy (backend will delete old ones and insert new one)
      await api.portalAddPreferredPharmacy(user.id, selectedPharmacyId, true);

      // Clear current preferred pharmacies immediately to prevent showing stale data
      setPreferredPharmacies([]);

      // Refresh preferred pharmacies list from database
      await fetchPharmacyData();

      addNotification('success', t.preferredPharmacyUpdated);

      // Show success confirmation
      setConfirmationMessage('Your preferred pharmacy has been updated successfully!');
      setShowConfirmation(true);
    } catch (error) {
      console.error('Error adding preferred pharmacy:', error);
      addNotification('alert', t.failedToUpdatePharmacy);
    }
  };

  const fetchMedicalRecords = async () => {
    try {
      const patientId = user.id;
      const records = await api.getPatientMedicalRecords(patientId);
      setMedicalRecords(records);
    } catch (error) {
      console.error('Error fetching medical records:', error);
    }
  };

  const handleBookAppointment = async (e) => {
    e.preventDefault();
    try {
      // Format date and time without timezone conversion
      // User selects local time, we should send exactly what they selected
      const dateStr = bookingData.date.split('T')[0]; // YYYY-MM-DD
      const timeStr = bookingData.time; // HH:MM
      const startTimeStr = `${dateStr} ${timeStr}:00`; // YYYY-MM-DD HH:MM:SS

      // The chosen slot carries its end (the appointment type's length); 30 minutes otherwise.
      const chosen = availableSlots.find(sl => String(sl.startTime || '').slice(0, 16) === `${dateStr}T${timeStr}`);
      const [hours, minutes] = timeStr.split(':').map(Number);
      const endMinutes = minutes + 30;
      const endHours = hours + Math.floor(endMinutes / 60);
      const endMins = endMinutes % 60;
      const endTimeStr = chosen && chosen.endTime
        ? String(chosen.endTime).replace('T', ' ')
        : `${dateStr} ${String(endHours).padStart(2, '0')}:${String(endMins).padStart(2, '0')}:00`;
      const durationMinutes = chosen && chosen.endTime
        ? Math.round((new Date(chosen.endTime) - new Date(chosen.startTime)) / 60000)
        : 30;

      const appointmentData = {
        // Send the user's id as both patient_id and user_id for backend to resolve
        patient_id: user.id,
        user_id: user.id,
        provider_id: bookingData.providerId || null,
        start_time: startTimeStr,
        end_time: endTimeStr,
        duration_minutes: durationMinutes,
        appointment_type: bookingData.type,
        reason: bookingData.reason,
        status: 'Scheduled'
      };

      // SEC-14: no PHI (appointment/user objects) to the console.
      await api.portalBookAppointment(user.id, appointmentData);

      addNotification('success', t.appointmentBookedSuccessfully);

      // Show success confirmation
      setConfirmationMessage('Your appointment has been booked successfully!');
      setShowConfirmation(true);

      // Auto-navigate to appointments view after confirmation
      setTimeout(() => {
        setCurrentView('appointments');
        setBookingData({ date: '', time: '', type: 'General Consultation', providerId: '', reason: '' });
        fetchPatientData();
      }, 2000);
    } catch (error) {
      console.error('Error booking appointment:', error);
      console.error('Full error details:', error.response?.data);
      const errorMsg = error.response?.data?.error || error.message || 'Failed to book appointment';
      const errorDetails = error.response?.data?.details;

      // Show detailed error message
      addNotification('alert', errorDetails ? `${errorMsg}\n${errorDetails}` : errorMsg);

      // Don't show confirmation popup on error
      setShowConfirmation(false);
    }
  };

  const handleEditAppointment = (appointment, { reschedule = false } = {}) => {
    // Prevent editing canceled or completed appointments
    if (appointment.status === 'cancelled' || appointment.status === 'canceled') {
      addNotification('alert', 'Cannot edit a cancelled appointment');
      return;
    }
    if (appointment.status === 'completed') {
      addNotification('alert', 'Cannot edit a completed appointment');
      return;
    }

    // Parse the start_time to get date and time
    const startTime = new Date(appointment.start_time);
    const date = toLocalDateString(startTime);
    const time = startTime.toTimeString().slice(0, 5);

    setRescheduleMode(reschedule);
    setEditingAppointment(appointment);
    setEditAppointmentData({
      date: date,
      time: time,
      type: appointment.appointment_type || 'General Consultation',
      providerId: appointment.provider_id || '',
      reason: appointment.reason || ''
    });
  };

  const closeAppointmentEditor = () => {
    setEditingAppointment(null);
    setRescheduleMode(false);
    setEditAppointmentData({ date: '', time: '', type: '', providerId: '', reason: '' });
    setEditAvailableSlots([]);
  };

  // A new time or provider is a reschedule (the server checks the slot, the notice period and the
  // practice's rules, and keeps any deposit on the same appointment); otherwise only the reason changes.
  const handleUpdateAppointment = async (e) => {
    e.preventDefault();
    if (!editingAppointment) return;
    const dateStr = (editAppointmentData.date || '').split('T')[0]; // YYYY-MM-DD
    const timeStr = editAppointmentData.time; // HH:MM
    const startTimeStr = dateStr && timeStr ? `${dateStr} ${timeStr}:00` : null; // practice clock time
    const current = new Date(editingAppointment.start_time);
    const currentStr = `${toLocalDateString(current)} ${current.toTimeString().slice(0, 5)}:00`;
    const providerChanged = Boolean(editAppointmentData.providerId)
      && String(editAppointmentData.providerId) !== String(editingAppointment.provider_id || '');
    const moving = Boolean(startTimeStr && (startTimeStr !== currentStr || providerChanged));
    try {
      if (moving) {
        const moved = await api.portalRescheduleAppointment(user.id, editingAppointment.id, {
          start_time: startTimeStr,
          ...(providerChanged ? { provider_id: editAppointmentData.providerId } : {}),
          ...(!rescheduleMode && editAppointmentData.reason ? { reason: editAppointmentData.reason } : {}),
        });
        const depositNote = moved && moved.deposit && moved.deposit.carriedOver
          ? ' Your deposit stays with this appointment.' : '';
        addNotification('success', t.appointmentRescheduled || 'Appointment rescheduled');
        setConfirmationMessage(`Your appointment has been moved to ${formatDate(startTimeStr.replace(' ', 'T'))} at ${formatTime(startTimeStr.replace(' ', 'T'))}.${depositNote}`);
      } else {
        await api.updatePatientAppointment(user.id, editingAppointment.id, { reason: editAppointmentData.reason });
        addNotification('success', t.appointmentUpdatedSuccessfully || 'Appointment updated successfully');
        setConfirmationMessage('Your appointment has been updated successfully!');
      }
      setShowConfirmation(true);
      closeAppointmentEditor();
      fetchPatientData();
    } catch (error) {
      console.error('Error updating appointment:', error.message);
      // The server says why (taken, outside hours, too close to the appointment, not allowed online).
      addNotification('alert', error.message || t.failedToUpdateAppointment || 'Failed to update appointment');
      if (error.conflictType) fetchEditAvailableSlots(editAppointmentData.providerId, editAppointmentData.date);
    }
  };

  const handleDeleteAppointment = async () => {
    if (!appointmentToDelete) return;

    try {
      await api.deletePatientAppointment(user.id, appointmentToDelete.id);

      addNotification('success', t.appointmentDeletedSuccessfully || 'Appointment deleted successfully');

      // Show success confirmation
      setConfirmationMessage('Your appointment has been deleted successfully!');
      setShowConfirmation(true);

      // Reset state and refresh data
      setAppointmentToDelete(null);
      fetchPatientData();
    } catch (error) {
      console.error('Error deleting appointment:', error);
      addNotification('alert', t.failedToDeleteAppointment || 'Failed to delete appointment');
      setAppointmentToDelete(null);
    }
  };

  const handleDeleteRecord = async () => {
    if (!recordToDelete) return;

    try {
      const response = await apiFetch(`/patient-portal/${user.id}/medical-records/${recordToDelete.id}`, {
        method: 'DELETE',
        headers: {
          'Content-Type': 'application/json',
        },
      });

      if (!response.ok) {
        throw new Error('Failed to delete record');
      }

      addNotification('success', 'Medical record deleted successfully');
      setRecordToDelete(null);
      fetchMedicalRecords();
    } catch (error) {
      console.error('Error deleting medical record:', error);
      addNotification('alert', 'Failed to delete medical record');
      setRecordToDelete(null);
    }
  };

  const handleUpdateRecord = async (e) => {
    e.preventDefault();
    if (!editingRecord) return;

    try {
      const response = await apiFetch(`/patient-portal/${user.id}/medical-records/${editingRecord.id}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          title: editRecordData.title,
          description: editRecordData.description,
          providerId: editRecordData.providerId || null,
        }),
      });

      if (!response.ok) {
        throw new Error('Failed to update record');
      }

      addNotification('success', 'Medical record updated successfully');
      setEditingRecord(null);
      setEditRecordData({ title: '', description: '', providerId: '' });
      fetchMedicalRecords();
    } catch (error) {
      console.error('Error updating medical record:', error);
      addNotification('alert', 'Failed to update medical record');
    }
  };

  const handleCancelAppointment = async () => {
    if (!appointmentToCancel) return;

    try {
      const result = await api.portalCancelAppointment(user.id, appointmentToCancel.id, {
        reason: cancellationReason || 'Patient cancelled',
      });

      addNotification('success', 'Appointment cancelled successfully');

      // Show success confirmation. A late cancellation carries the practice's fee.
      const fee = result && result.fee;
      setConfirmationMessage(fee && Number(fee.amount) > 0
        ? `Your appointment has been cancelled. A late-cancellation fee of ${Number(fee.amount).toFixed(2)} applies; you will find it under Bills.`
        : 'Your appointment has been cancelled successfully!');
      setShowConfirmation(true);

      // Reset state and refresh data
      setAppointmentToCancel(null);
      setCancellationReason('');
      fetchPatientData();
    } catch (error) {
      console.error('Error cancelling appointment:', error);
      addNotification('alert', error.message || 'Failed to cancel appointment');
      setAppointmentToCancel(null);
      setCancellationReason('');
    }
  };

  const handleUpdateProfile = async (e) => {
    e.preventDefault();
    try {
      // Update patient profile
      const updated = await api.updatePatientProfile(user.id, {
        first_name: profileData.first_name,
        last_name: profileData.last_name,
        phone: profileData.phone,
        email: profileData.email,
        address: profileData.address,
        date_of_birth: profileData.date_of_birth || profileData.dob,
        height: profileData.height,
        weight: profileData.weight,
        blood_type: profileData.blood_type,
        allergies: profileData.allergies,
        past_history: profileData.past_history,
        family_history: profileData.family_history,
        current_medications: profileData.current_medications,
        language: profileData.language,
        country: profileData.country,
        insurance_payer_id: profileData.insurance_payer_id || null
      });

      // Update preferred pharmacy if one is selected
      if (selectedPharmacyId && user?.id) {
        try {
          await api.portalAddPreferredPharmacy(user.id, selectedPharmacyId, true);
          // Clear and refresh pharmacy data
          setPreferredPharmacies([]);
          await fetchPharmacyData();
        } catch (pharmacyError) {
          console.error('Error updating preferred pharmacy:', pharmacyError);
          // Don't fail the whole save if just pharmacy update fails
          addNotification('alert', 'Profile saved but pharmacy update failed');
        }
      }

      // Convert language code to full name for display (in case backend returns code)
      const codeToNameMap = {
        'en': 'English',
        'es': 'Spanish',
        'fr': 'French',
        'de': 'German',
        'ar': 'Arabic'
      };
      let updatedProfile = { ...updated };
      if (updatedProfile.language && codeToNameMap[updatedProfile.language]) {
        updatedProfile.language = codeToNameMap[updatedProfile.language];
      } else if (!updatedProfile.language) {
        updatedProfile.language = profileData.language || 'English'; // Preserve the language that was set
      }

      // Ensure country is preserved - use the value we just sent if backend doesn't return it
      if (!updatedProfile.country) {
        updatedProfile.country = profileData.country || '';
      }

      setProfileData(updatedProfile);
      setEditingProfile(false);
      addNotification('success', t.profileUpdatedSuccessfully);

      // Update language in AppContext if it changed
      if (profileData.language) {
        const languageMap = {
          'English': 'en',
          'Spanish': 'es',
          'French': 'fr',
          'German': 'de',
          'Arabic': 'ar'
        };
        const languageCode = languageMap[profileData.language] || profileData.language;
        setLanguage(languageCode);
      }

      // Refresh profile data from database to ensure all fields are up to date
      await fetchPatientData();

      // Show success confirmation
      setConfirmationMessage('Your profile has been updated successfully!');
      setShowConfirmation(true);
    } catch (error) {
      console.error('Error updating profile:', error);
      addNotification('alert', t.failedToUpdateProfile);
    }
  };

  const handleChangePassword = async (e) => {
    e.preventDefault();

    // Validate passwords match
    if (passwordData.newPassword !== passwordData.confirmPassword) {
      addNotification('alert', t.passwordsDoNotMatch || 'Passwords do not match');
      return;
    }

    // Validate password length
    const pwProblem = passwordProblem(passwordData.newPassword);
    if (pwProblem) {
      addNotification('alert', pwProblem);
      return;
    }

    try {
      await api.portalChangePassword(user.id, passwordData.currentPassword, passwordData.newPassword);

      addNotification('success', t.passwordChangedSuccessfully || 'Password changed successfully');
      setShowChangePassword(false);
      setPasswordData({ currentPassword: '', newPassword: '', confirmPassword: '' });

      // Show success confirmation
      setConfirmationMessage('Your password has been changed successfully!');
      setShowConfirmation(true);
    } catch (error) {
      console.error('Error changing password:', error);
      addNotification('alert', error.response?.data?.error || t.failedToChangePassword || 'Failed to change password');
    }
  };

  const handleNotificationToggle = async (notificationType) => {
    const updatedValue = !profileData[notificationType];

    try {
      // Optimistically update UI
      setProfileData({
        ...profileData,
        [notificationType]: updatedValue
      });

      // Save to backend — the portal's notification preferences, one row per channel.
      await api.portalSetNotificationPreference(user.id,
        notificationType === 'email_notifications' ? 'email' : 'sms', updatedValue);

      addNotification('success', `${notificationType === 'email_notifications' ? 'Email' : 'SMS'} notifications ${updatedValue ? 'enabled' : 'disabled'}`);
    } catch (error) {
      console.error('Error updating notification preference:', error);
      // Revert on error
      setProfileData({
        ...profileData,
        [notificationType]: !updatedValue
      });
      addNotification('alert', 'Failed to update notification preference');
    }
  };

  const handleWhatsAppToggle = async () => {
    const newValue = !whatsappEnabled;
    setWhatsappEnabled(newValue);

    try {
      await api.portalSetNotificationPreference(user.id, 'whatsapp', newValue, whatsappPhoneNumber);
      addNotification('success', `WhatsApp notifications ${newValue ? 'enabled' : 'disabled'}`);
    } catch (error) {
      console.error('Error updating WhatsApp preference:', error);
      setWhatsappEnabled(!newValue); // Revert on error
      addNotification('alert', 'Failed to update WhatsApp preference');
    }
  };

  const handleWhatsAppPhoneUpdate = async () => {
    try {
      await api.portalSetNotificationPreference(user.id, 'whatsapp', whatsappEnabled, whatsappPhoneNumber);
      addNotification('success', 'WhatsApp phone number updated');
    } catch (error) {
      console.error('Error updating WhatsApp phone:', error);
      addNotification('alert', 'Failed to update WhatsApp phone number');
    }
  };

  // Appointments View
  const renderAppointments = () => (
    <div className="space-y-6">
      {/* Renders nothing unless the practice has Google Calendar configured */}
      <GoogleCalendarIntegration
        patientId={user?.id}
        theme={theme}
        addNotification={addNotification}
        sync={calendarSync}
      />

      <div className="flex justify-between items-center">
        <h2 className={`text-2xl font-bold ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>
          {t.myAppointments}
        </h2>
        <button
          onClick={() => setCurrentView('bookAppointment')}
          className="flex items-center gap-2 px-4 py-2 bg-blue-600 hover:bg-blue-700 rounded-lg text-white font-medium transition-colors"
        >
          <Plus className="w-4 h-4" />
          {t.bookAppointmentTab || 'Book Appointment'}
        </button>
      </div>
      {appointments.length === 0 ? (
        <div className={`text-center py-12 rounded-xl border ${theme === 'dark' ? 'border-slate-700' : 'border-gray-300'}`}>
          <Calendar className={`w-12 h-12 mx-auto mb-4 ${theme === 'dark' ? 'text-slate-600' : 'text-gray-400'}`} />
          <p className={`${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>{t.noAppointmentsFound}</p>
        </div>
      ) : (
        <div className="space-y-4">
          {appointments.map((apt) => (
            <div
              key={apt.id}
              className={`p-6 rounded-xl border ${theme === 'dark' ? 'bg-slate-800/50 border-slate-700' : 'bg-gray-100/50 border-gray-300'}`}
            >
              {editingAppointment?.id === apt.id ? (
                // Edit mode
                <form onSubmit={handleUpdateAppointment} className="space-y-4">
                  {rescheduleMode && (
                    <div>
                      <h3 className={`font-semibold text-lg ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>
                        {t.rescheduleAppointment || 'Reschedule appointment'}
                      </h3>
                      <p className={`text-sm mt-1 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>
                        {t.currentlyBookedFor || 'Currently'}: {formatDate(apt.start_time)} at {formatTime(apt.start_time)}
                      </p>
                    </div>
                  )}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div>
                      <label className={`block text-sm mb-2 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>
                        {t.dateRequired}
                      </label>
                      <input
                        type="date"
                        value={editAppointmentData.date}
                        onChange={(e) => setEditAppointmentData({...editAppointmentData, date: e.target.value, providerId: rescheduleMode ? editAppointmentData.providerId : '', time: ''})}
                        required
                        min={new Date().toISOString().split('T')[0]}
                        className={`w-full px-4 py-2 border rounded-lg ${theme === 'dark' ? 'bg-slate-700 border-slate-600 text-white' : 'bg-white border-gray-300 text-gray-900'}`}
                      />
                    </div>
                    {!rescheduleMode && (
                    <div>
                      <label className={`block text-sm mb-2 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>
                        {t.appointmentTypeRequired}
                      </label>
                      <ThemedSelect
                        theme={theme}
                        value={editAppointmentData.type}
                        onChange={(e) => setEditAppointmentData({...editAppointmentData, type: e.target.value})}
                      >
                        {/* Only types the practice still offers are listed. One this booking
                            already has that is no longer offered stays, marked, so it is kept. */}
                        {editingAppointment?.appointment_type && appointmentTypes.length > 0
                          && !appointmentTypes.some(type => type.name === editingAppointment.appointment_type) && (
                          <option value={editingAppointment.appointment_type}>
                            {`${editingAppointment.appointment_type} (${t.noLongerOffered || 'no longer offered'})`}
                          </option>
                        )}
                        {appointmentTypes.map(type => (
                          <option key={type.id} value={type.name}>{type.name}</option>
                        ))}
                      </ThemedSelect>
                    </div>
                    )}
                  </div>

                  {/* Provider Selection - shown after date */}
                  {editAppointmentData.date && (
                    <div>
                      <label className={`block text-sm mb-2 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>
                        {t.selectProvider}
                      </label>
                      {loadingProviders ? (
                        <div className={`w-full px-4 py-2 border rounded-lg ${theme === 'dark' ? 'bg-slate-700 border-slate-600 text-slate-400' : 'bg-gray-100 border-gray-300 text-gray-500'}`}>
                          Loading providers...
                        </div>
                      ) : providersError ? (
                        <div className={`w-full px-4 py-2 border rounded-lg ${theme === 'dark' ? 'bg-red-900/20 border-red-700 text-red-400' : 'bg-red-50 border-red-300 text-red-600'}`}>
                          {providersError}
                        </div>
                      ) : (
                        <ThemedSelect
                          theme={theme}
                          value={editAppointmentData.providerId}
                          onChange={(e) => setEditAppointmentData({...editAppointmentData, providerId: e.target.value, time: ''})}
                          required
                        >
                          <option value="">Select a provider</option>
                          {providers.map(provider => (
                            <option key={provider.id} value={provider.id}>
                              Dr. {provider.firstName || provider.first_name} {provider.lastName || provider.last_name} {(provider.specialization || provider.specialty) ? `- ${provider.specialization || provider.specialty}` : ''}
                            </option>
                          ))}
                        </ThemedSelect>
                      )}
                    </div>
                  )}

                  {/* Time Slot Selection - shown after provider */}
                  {editAppointmentData.providerId && editAppointmentData.date && (
                    <div>
                      <label className={`block text-sm mb-2 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>
                        {t.timeRequired}
                      </label>
                      {loadingEditSlots ? (
                        <div className={`w-full px-4 py-2 border rounded-lg ${theme === 'dark' ? 'bg-slate-700 border-slate-600 text-slate-400' : 'bg-gray-100 border-gray-300 text-gray-500'}`}>
                          Loading available times...
                        </div>
                      ) : editAvailableSlots.length > 0 ? (
                        <ThemedSelect
                          theme={theme}
                          value={editAppointmentData.time}
                          onChange={(e) => setEditAppointmentData({...editAppointmentData, time: e.target.value})}
                          required
                        >
                          <option value="">Select a time slot</option>
                          {editAvailableSlots.map((slot, index) => {
                            const startTime = new Date(slot.startTime);
                            const timeString = startTime.toLocaleTimeString('en-US', {
                              hour: '2-digit',
                              minute: '2-digit',
                              hour12: true
                            });
                            const isoTime = startTime.toTimeString().substring(0, 5);
                            return (
                              <option key={index} value={isoTime}>
                                {timeString}
                              </option>
                            );
                          })}
                        </ThemedSelect>
                      ) : (
                        <div className={`w-full px-4 py-2 border rounded-lg ${theme === 'dark' ? 'bg-slate-700 border-slate-600 text-red-400' : 'bg-red-50 border-red-300 text-red-600'}`}>
                          No available time slots for this date. Please select a different date or provider.
                        </div>
                      )}
                    </div>
                  )}

                  {/* Reason for Visit */}
                  {!rescheduleMode && (
                  <div>
                    <label className={`block text-sm mb-2 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>
                      {t.reasonForVisit}
                    </label>
                    <textarea
                      value={editAppointmentData.reason}
                      onChange={(e) => setEditAppointmentData({...editAppointmentData, reason: e.target.value})}
                      placeholder={t.describeSymptoms}
                      rows="3"
                      className={`w-full px-4 py-2 border rounded-lg ${theme === 'dark' ? 'bg-slate-700 border-slate-600 text-white' : 'bg-white border-gray-300 text-gray-900'}`}
                    />
                  </div>
                  )}
                  {/* Confirm step: says plainly what will change before the move is made. */}
                  {rescheduleMode && editAppointmentData.date && editAppointmentData.time && (
                    <div className={`p-3 rounded-lg text-sm ${theme === 'dark' ? 'bg-blue-900/30 text-blue-200' : 'bg-blue-50 text-blue-800'}`}>
                      {t.moveAppointmentFrom || 'Move your appointment from'} {formatDate(apt.start_time)} {formatTime(apt.start_time)} {t.to || 'to'}{' '}
                      {formatDate(`${editAppointmentData.date}T${editAppointmentData.time}:00`)} {formatTime(`${editAppointmentData.date}T${editAppointmentData.time}:00`)}?
                      {apt.deposit_status && apt.deposit_status !== 'none' && (
                        <span className="block mt-1">{t.depositCarriedOver || 'Your deposit stays with this appointment.'}</span>
                      )}
                    </div>
                  )}
                  <div className="flex gap-3">
                    <button
                      type="submit"
                      disabled={rescheduleMode && !editAppointmentData.time}
                      className="flex items-center gap-2 px-4 py-2 bg-green-700 hover:bg-green-800 disabled:opacity-50 rounded-lg text-white font-medium transition-colors"
                    >
                      <Check className="w-4 h-4" />
                      {rescheduleMode ? (t.confirmNewTime || 'Confirm new time') : t.saveChanges}
                    </button>
                    <button
                      type="button"
                      onClick={closeAppointmentEditor}
                      className={`flex items-center gap-2 px-4 py-2 rounded-lg font-medium transition-colors ${theme === 'dark' ? 'bg-slate-700 hover:bg-slate-600 text-slate-300' : 'bg-gray-200 hover:bg-gray-300 text-gray-700'}`}
                    >
                      <X className="w-4 h-4" />
                      {t.cancel}
                    </button>
                  </div>
                </form>
              ) : (
                // View mode
                <div className="flex justify-between items-start">
                  <div className="flex-1">
                    <p className={`text-xs font-medium mb-1 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-500'}`}>
                      {t.provider || 'Provider'}
                    </p>
                    <h3 className={`font-semibold text-lg ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>
                      {apt.provider_first_name && apt.provider_last_name
                        ? `Dr. ${apt.provider_first_name} ${apt.provider_last_name}`
                        : apt.provider?.first_name && apt.provider?.last_name
                        ? `Dr. ${apt.provider.first_name} ${apt.provider.last_name}`
                        : apt.doctor || t.providerTBD}
                    </h3>
                    {apt.provider_specialization && (
                      <p className={`text-xs mt-0.5 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-500'}`}>
                        {apt.provider_specialization}
                      </p>
                    )}
                    <p className={`text-sm mt-1 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>
                      {formatDate(apt.start_time)} at {formatTime(apt.start_time)}
                    </p>
                    <p className={`text-sm mt-1 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>
                      {t.type}: {apt.appointment_type || t.generalConsultation}
                    </p>
                    {apt.reason && (
                      <p className={`text-sm mt-1 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>
                        {t.reason}: {apt.reason}
                      </p>
                    )}
                  </div>
                  <div className="flex flex-col items-end gap-2">
                    <span className={`px-3 py-1 rounded-full text-xs font-medium ${
                      apt.status === 'scheduled' ? 'bg-blue-500/20 text-blue-700 dark:text-blue-400' :
                      apt.status === 'completed' ? 'bg-green-500/20 text-green-700 dark:text-green-400' :
                      apt.status === 'cancelled' ? 'bg-red-500/20 text-red-700 dark:text-red-400' :
                      'bg-yellow-500/20 text-yellow-700 dark:text-yellow-400'
                    }`}>
                      {apt.status === 'scheduled' ? t.scheduled :
                       apt.status === 'cancelled' ? 'Cancelled' :
                       apt.status === 'completed' ? 'Completed' :
                       apt.status}
                    </span>
                    <div className="flex gap-2 mt-2">
                      {['scheduled', 'confirmed', 'pending'].includes(apt.status) && new Date(apt.start_time) > new Date() && (
                        <button
                          onClick={() => handleEditAppointment(apt, { reschedule: true })}
                          className={`flex items-center gap-1 px-3 py-2 rounded-lg text-sm transition-colors ${theme === 'dark' ? 'bg-slate-700 hover:bg-slate-600 text-blue-300' : 'bg-gray-200 hover:bg-gray-300 text-blue-700'}`}
                          title={t.reschedule || 'Reschedule'}
                        >
                          <CalendarClock className="w-4 h-4" />
                          {t.reschedule || 'Reschedule'}
                        </button>
                      )}
                      {apt.status !== 'cancelled' && apt.status !== 'completed' && (
                        <button
                          onClick={() => handleEditAppointment(apt)}
                          className={`p-2 rounded-lg transition-colors ${theme === 'dark' ? 'bg-slate-700 hover:bg-slate-600 text-cyan-400' : 'bg-gray-200 hover:bg-gray-300 text-cyan-600'}`}
                          title="Edit appointment"
                        >
                          <Edit className="w-4 h-4" />
                        </button>
                      )}
                      {apt.status !== 'cancelled' && apt.status !== 'completed' && (
                        <button
                          onClick={() => setAppointmentToCancel(apt)}
                          className={`p-2 rounded-lg transition-colors ${theme === 'dark' ? 'bg-slate-700 hover:bg-slate-600 text-orange-400' : 'bg-gray-200 hover:bg-gray-300 text-orange-600'}`}
                          title="Cancel appointment"
                        >
                          <XCircle className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                    {apt.status !== 'cancelled' && (
                      <AddToCalendarButton
                        appointmentId={apt.id}
                        patientId={user?.id}
                        connected={calendarSync.connected}
                        theme={theme}
                        addNotification={addNotification}
                      />
                    )}
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Waitlist Entries */}
      {waitlistEntries.length > 0 && (
        <div className="mt-8">
          <h3 className={`text-xl font-semibold mb-4 ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>
            Waitlist Requests
          </h3>
          <div className="space-y-3">
            {waitlistEntries.map((entry) => (
              <div
                key={entry.id}
                className={`p-4 rounded-xl border ${theme === 'dark' ? 'bg-slate-800/50 border-slate-700' : 'bg-orange-50/50 border-orange-200'}`}
              >
                <div className="flex justify-between items-start">
                  <div className="flex-1">
                    <div className="flex items-center gap-2 mb-2">
                      <span className={`px-2 py-1 rounded text-xs font-medium ${
                        entry.status === 'active' ? 'bg-orange-500/20 text-orange-700 dark:text-orange-400' :
                        entry.status === 'notified' ? 'bg-blue-500/20 text-blue-700 dark:text-blue-400' :
                        'bg-gray-500/20 text-gray-700 dark:text-gray-400'
                      }`}>
                        {entry.status === 'active' ? 'Waiting' :
                         entry.status === 'notified' ? 'Notified' :
                         entry.status}
                      </span>
                    </div>
                    <p className={`text-sm font-medium ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>
                      {entry.providerFirstName && entry.providerLastName
                        ? `Dr. ${entry.providerFirstName} ${entry.providerLastName}`
                        : 'Any Available Provider'}
                    </p>
                    <p className={`text-sm mt-1 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>
                      Preferred Date: {formatDate(entry.preferredDate)}
                    </p>
                    {entry.appointmentType && (
                      <p className={`text-sm mt-1 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>
                        Type: {entry.appointmentType}
                      </p>
                    )}
                    {entry.notifiedAt && (
                      <p className={`text-xs mt-1 ${theme === 'dark' ? 'text-green-400' : 'text-green-600'}`}>
                        Notified: {formatDate(entry.notifiedAt)}
                      </p>
                    )}
                  </div>
                  {entry.status === 'active' && (
                    <button
                      onClick={() => handleRemoveFromWaitlist(entry.id)}
                      className={`p-2 rounded-lg transition-colors ${theme === 'dark' ? 'bg-slate-700 hover:bg-slate-600 text-red-400' : 'bg-white hover:bg-gray-100 text-red-600'}`}
                      title="Remove from waitlist"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );

  // Sick notes the practice issued — view and print. A voided one prints marked VOID.
  // The locked PDF (print only), in a new tab.
  const printSickNote = (n) => {
    openPdf(() => api.portalGetSickNotePdf(user.id, n.id), `sick-note-${n.reference}.pdf`)
      .catch((e) => addNotification('alert', e.message));
  };
  const renderSickNotes = () => (
    <div className="space-y-6">
      <h2 className={`text-2xl font-bold ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>{t.sickNotes || 'Sick Notes'}</h2>
      <SickNoteRequestPanel patientId={user.id} theme={theme} api={api} addNotification={addNotification}
                            onChanged={() => api.portalGetSickNotes(user.id).then(setSickNotes).catch(() => {})} />
      {sickNotes.length === 0 ? (
        <div className={`text-center py-12 rounded-xl border ${theme === 'dark' ? 'border-slate-700' : 'border-gray-300'}`}>
          <FileText className={`w-12 h-12 mx-auto mb-4 ${theme === 'dark' ? 'text-slate-600' : 'text-gray-400'}`} />
          <p className={theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}>No sick notes.</p>
        </div>
      ) : (
        <div className="space-y-3">
          {sickNotes.map((n) => (
            <div key={n.id} className={`p-4 rounded-xl border flex flex-wrap justify-between gap-3 ${theme === 'dark' ? 'bg-slate-800/50 border-slate-700' : 'bg-gray-100/50 border-gray-300'} ${n.status === 'voided' ? 'opacity-70' : ''}`}>
              <div className="min-w-0">
                <div className={`font-semibold ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>
                  {n.fitness === 'not_fit' ? 'Not fit' : 'May be fit'} · {formatDate(n.startDate)} – {formatDate(n.endDate)} ({n.days} day{n.days === 1 ? '' : 's'})
                  {n.status === 'voided' && <span className="ml-2 text-xs font-semibold text-red-600">VOID</span>}
                </div>
                <div className={`text-sm ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>{n.reference} · {n.issuerName}</div>
              </div>
              <button type="button" onClick={() => printSickNote(n)}
                      className="self-start inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-medium bg-teal-700 hover:bg-teal-800 text-white">
                <FileText className="w-4 h-4" /> View / print
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );

  // Diagnoses View
  const renderDiagnoses = () => (
    <div className="space-y-6">
      <h2 className={`text-2xl font-bold ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>
        {t.diagnoses || 'Diagnoses'}
      </h2>
      {diagnoses.length === 0 ? (
        <div className={`text-center py-12 rounded-xl border ${theme === 'dark' ? 'border-slate-700' : 'border-gray-300'}`}>
          <Activity className={`w-12 h-12 mx-auto mb-4 ${theme === 'dark' ? 'text-slate-600' : 'text-gray-400'}`} />
          <p className={`${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>{t.noDiagnosesFound || 'No diagnoses found'}</p>
        </div>
      ) : (
        <div className="space-y-4">
          {diagnoses.map((diagnosis) => (
            <div
              key={diagnosis.id}
              className={`p-6 rounded-xl border ${theme === 'dark' ? 'bg-slate-800/50 border-slate-700' : 'bg-gray-100/50 border-gray-300'}`}
            >
              <div className="flex justify-between items-start">
                <div className="flex-1">
                  <h3 className={`font-semibold text-lg ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>
                    {diagnosis.diagnosisName || diagnosis.diagnosis_name}
                  </h3>
                  {diagnosis.diagnosisCode && (
                    <p className={`text-sm mt-1 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>
                      <strong>Code:</strong> {diagnosis.diagnosisCode || diagnosis.diagnosis_code}
                    </p>
                  )}
                  {diagnosis.description && (
                    <p className={`text-sm mt-2 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>
                      {diagnosis.description}
                    </p>
                  )}
                  <div className="flex gap-4 mt-3">
                    {diagnosis.severity && (
                      <span className={`px-3 py-1 rounded-full text-xs font-medium ${
                        diagnosis.severity === 'Severe'
                          ? 'bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400'
                          : diagnosis.severity === 'Moderate'
                          ? 'bg-yellow-100 text-yellow-700 dark:bg-yellow-900/30 dark:text-yellow-400'
                          : 'bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400'
                      }`}>
                        {diagnosis.severity}
                      </span>
                    )}
                    {diagnosis.status && (
                      <span className={`px-3 py-1 rounded-full text-xs font-medium ${
                        diagnosis.status === 'Active'
                          ? 'bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400'
                          : diagnosis.status === 'Resolved'
                          ? 'bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400'
                          : 'bg-gray-100 text-gray-700 dark:bg-gray-900/30 dark:text-gray-400'
                      }`}>
                        {diagnosis.status}
                      </span>
                    )}
                  </div>
                </div>
              </div>
              <p className={`text-sm mt-3 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>
                {t.diagnosedDate || 'Diagnosed'}: {formatDate(diagnosis.diagnosedDate || diagnosis.diagnosed_date)}
              </p>
              {diagnosis.providerName && (
                <p className={`text-sm mt-1 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>
                  {t.provider || 'Provider'}: {diagnosis.providerName || diagnosis.provider_name}
                </p>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );

  // Medical Records View
  const renderMedicalRecords = () => (
    <div className="space-y-6">
      <div className="flex justify-between items-center">
        <h2 className={`text-2xl font-bold ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>
          {t.medicalRecords}
        </h2>
        {!showUploadForm && (
          <button
            onClick={() => setShowUploadForm(true)}
            className="flex items-center gap-2 px-4 py-2 bg-cyan-700 hover:bg-cyan-800 rounded-lg text-white font-medium transition-colors"
          >
            <Upload className="w-4 h-4" />
            Upload Record
          </button>
        )}
      </div>

      {showUploadForm && (
        <MedicalRecordUploadForm
          portal
          patientId={user.id}
          theme={theme}
          providers={providers}
          onSuccess={(record) => {
            setShowUploadForm(false);
            fetchMedicalRecords();
            addNotification('success', 'Sent to your care team. It shows in your records as "awaiting review" until the practice checks it.');
          }}
          onCancel={() => setShowUploadForm(false)}
        />
      )}

      {medicalRecords.length === 0 ? (
        <div className={`text-center py-12 rounded-xl border ${theme === 'dark' ? 'border-slate-700' : 'border-gray-300'}`}>
          <FileText className={`w-12 h-12 mx-auto mb-4 ${theme === 'dark' ? 'text-slate-600' : 'text-gray-400'}`} />
          <p className={`${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>{t.noMedicalRecordsFound}</p>
        </div>
      ) : (
        <div className="space-y-4">
          {medicalRecords.map((record) => (
            <div
              key={record.id}
              className={`p-6 rounded-xl border ${theme === 'dark' ? 'bg-slate-800/50 border-slate-700' : 'bg-gray-100/50 border-gray-300'}`}
            >
              <div className="flex justify-between items-start">
                <div className="flex-1">
                  <h3 className={`font-semibold text-lg ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>
                    {record.title || record.record_type}
                  </h3>
                </div>
                <div className="flex gap-2">
                  <button
                    onClick={() => {
                      setEditingRecord(record);
                      setEditRecordData({
                        title: record.title || '',
                        description: record.description || '',
                        providerId: record.provider?.id || '',
                      });
                    }}
                    className={`p-2 rounded-lg hover:bg-blue-100 transition-colors ${theme === 'dark' ? 'hover:bg-blue-900/20' : ''}`}
                    title="Edit record"
                  >
                    <Edit className="w-5 h-5 text-blue-500" />
                  </button>
                  <button
                    onClick={() => setRecordToDelete(record)}
                    className={`p-2 rounded-lg hover:bg-red-100 transition-colors ${theme === 'dark' ? 'hover:bg-red-900/20' : ''}`}
                    title="Delete record"
                  >
                    <Trash2 className="w-5 h-5 text-red-500" />
                  </button>
                </div>
              </div>
              <p className={`text-sm mt-1 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>
                {t.date}: {formatDate(record.record_date)}
              </p>
              {record.provider && (
                <p className={`text-sm mt-1 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>
                  {t.provider}: Dr. {record.provider.first_name} {record.provider.last_name}
                </p>
              )}
              {record.description && (
                <p className={`text-sm mt-2 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>
                  {record.description}
                </p>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );

  // Profile View
  const renderProfile = () => (
    <div className="space-y-6">
      <div className="flex justify-between items-center">
        <div className="flex items-center gap-4">
          <div className={`w-16 h-16 bg-gradient-to-br from-purple-600 to-pink-600 rounded-full flex items-center justify-center text-xl font-bold text-white`}>
            {user?.avatar || `${user?.first_name?.charAt(0) || ''}${user?.last_name?.charAt(0) || ''}`.toUpperCase()}
          </div>
          <div>
            <h2 className={`text-2xl font-bold ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>
              {user?.first_name} {user?.last_name}
            </h2>
            <p className={`text-sm ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>{user?.email}</p>
          </div>
        </div>
        {!editingProfile && (
          <button
            onClick={() => setEditingProfile(true)}
            className="flex items-center gap-2 px-4 py-2 bg-cyan-700 hover:bg-cyan-800 rounded-lg text-white font-medium transition-colors"
          >
            <Edit className="w-4 h-4" />
            {t.editProfile}
          </button>
        )}
      </div>

      {/* Pending Forms Alert */}
      {!editingProfile && pendingForms.filter(f => isFormOutstanding(f)).length > 0 && (
        <div className={`p-4 rounded-xl border flex items-center justify-between ${theme === 'dark' ? 'bg-teal-900/20 border-teal-700/50' : 'bg-teal-50 border-teal-200'}`}>
          <div className="flex items-center gap-3">
            <AlertCircle className="w-5 h-5 text-teal-500 flex-shrink-0" />
            <div>
              <p className={`font-semibold text-sm ${theme === 'dark' ? 'text-teal-300' : 'text-teal-800'}`}>
                You have {pendingForms.filter(f => isFormOutstanding(f)).length} form{pendingForms.filter(f => isFormOutstanding(f)).length > 1 ? 's' : ''} requested — please complete them
              </p>
              <p className={`text-xs mt-0.5 ${theme === 'dark' ? 'text-teal-400' : 'text-teal-600'}`}>
                Forms sent by your care team are waiting in your "Forms Requested" tab
              </p>
            </div>
          </div>
          <button
            onClick={() => setCurrentView('forms')}
            className="flex items-center gap-1 px-3 py-2 bg-teal-700 hover:bg-teal-800 text-white rounded-lg text-sm font-medium transition-colors flex-shrink-0"
          >
            Fill Now <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Featured Healthcare Offerings - Top Priority */}
      {!editingProfile && !loadingOfferings && !hidesFeaturedOfferings && featuredOfferings.length > 0 && (
        <div className={`p-6 rounded-xl border relative ${theme === 'dark' ? 'bg-gradient-to-br from-teal-900/20 to-blue-900/20 border-teal-700/50' : 'bg-gradient-to-br from-teal-50 to-blue-50 border-teal-200'}`}>
          <button
            onClick={handleDismissFeaturedOfferings}
            className={`absolute top-4 right-4 p-1 rounded-lg transition-colors ${theme === 'dark' ? 'hover:bg-slate-700 text-slate-400' : 'hover:bg-gray-200 text-gray-600'}`}
            title="Hide featured offerings"
          >
            <X className="w-4 h-4" />
          </button>
          <div className="flex items-center gap-3 mb-4">
            <Star className="w-6 h-6 text-yellow-400" />
            <h4 className={`text-lg font-semibold ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>
              {t.featuredOfferings || 'Featured Healthcare Services'}
            </h4>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {featuredOfferings.slice(0, 4).map(offering => (
              <div
                key={offering.id}
                className={`p-4 rounded-lg border transition-all hover:scale-105 cursor-pointer ${
                  theme === 'dark'
                    ? 'bg-slate-800/50 border-slate-600 hover:border-teal-500/50'
                    : 'bg-white border-gray-300 hover:border-teal-600/50'
                }`}
                onClick={() => setCurrentView('bookAppointment')}
              >
                <div className="flex items-start justify-between mb-2">
                  <div className="flex items-center gap-2">
                    <Heart className="w-6 h-6 text-teal-400" />
                    <Star className="w-3 h-3 text-yellow-400" />
                  </div>
                  {offering.durationMinutes && (
                    <div className={`flex items-center gap-1 text-xs ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>
                      <Clock className="w-3 h-3" />
                      {offering.durationMinutes} min
                    </div>
                  )}
                </div>
                <h5 className={`font-semibold mb-1 ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>
                  {offering.name}
                </h5>
                <p className={`text-xs mb-3 line-clamp-2 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>
                  {offering.description || t.noDescription || 'Learn more about this service'}
                </p>
                <div className="flex flex-wrap gap-1">
                  {offering.availableOnline && (
                    <span className={`px-2 py-0.5 text-xs rounded ${theme === 'dark' ? 'bg-blue-900/50 text-blue-300' : 'bg-blue-100 text-blue-700'}`}>
                      {t.availableOnline || 'Online'}
                    </span>
                  )}
                  {offering.cptCodes && offering.cptCodes.length > 0 && (
                    <span className={`px-2 py-0.5 text-xs rounded ${theme === 'dark' ? 'bg-purple-900/50 text-purple-300' : 'bg-purple-100 text-purple-700'}`}>
                      CPT
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>
          <button
            onClick={() => setCurrentView('bookAppointment')}
            className={`mt-4 w-full px-4 py-2 rounded-lg font-medium transition-colors ${
              theme === 'dark'
                ? 'bg-teal-500/20 hover:bg-teal-500/30 text-teal-400'
                : 'bg-teal-100 hover:bg-teal-200 text-teal-700'
            }`}
          >
            {t.bookAppointment || 'Book an Appointment'}
          </button>
        </div>
      )}

      {editingProfile ? (
        <form onSubmit={handleUpdateProfile} className={`p-6 rounded-xl border ${theme === 'dark' ? 'bg-slate-800/50 border-slate-700' : 'bg-gray-100/50 border-gray-300'}`}>
          {/* Name, date of birth and email identify the patient to the practice and to sign-in:
              the practice changes them, not the portal (the server refuses changes too). */}
          <p id="identity-note" className={`mb-4 text-sm ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>
            {t.profileIdentityNote || 'To change your name, date of birth or email, contact your practice — they are how your practice and sign-in recognise you.'}
          </p>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className={`block text-sm mb-2 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>
                {t.firstName}
              </label>
              <input
                type="text"
                value={profileData.first_name || ''}
                readOnly
                aria-describedby="identity-note"
                className={`w-full px-4 py-2 border rounded-lg cursor-not-allowed ${theme === 'dark' ? 'bg-slate-800 border-slate-700 text-slate-300' : 'bg-gray-100 border-gray-300 text-gray-700'}`}
              />
            </div>
            <div>
              <label className={`block text-sm mb-2 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>
                {t.lastName}
              </label>
              <input
                type="text"
                value={profileData.last_name || ''}
                readOnly
                aria-describedby="identity-note"
                className={`w-full px-4 py-2 border rounded-lg cursor-not-allowed ${theme === 'dark' ? 'bg-slate-800 border-slate-700 text-slate-300' : 'bg-gray-100 border-gray-300 text-gray-700'}`}
              />
            </div>
            <div>
              <label className={`block text-sm mb-2 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>
                {t.phone}
              </label>
              <input
                type="tel"
                value={profileData.phone || ''}
                onChange={(e) => setProfileData({ ...profileData, phone: e.target.value })}
                className={`w-full px-4 py-2 border rounded-lg ${theme === 'dark' ? 'bg-slate-700 border-slate-600 text-white' : 'bg-white border-gray-300 text-gray-900'}`}
              />
            </div>
            <div>
              <label className={`block text-sm mb-2 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>
                {t.email}
              </label>
              <input
                type="email"
                value={profileData.email || ''}
                readOnly
                aria-describedby="identity-note"
                className={`w-full px-4 py-2 border rounded-lg cursor-not-allowed ${theme === 'dark' ? 'bg-slate-800 border-slate-700 text-slate-300' : 'bg-gray-100 border-gray-300 text-gray-700'}`}
              />
            </div>
            <div className="col-span-2">
              <label className={`block text-sm mb-2 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>{t.address || 'Address'}</label>
              <textarea
                value={profileData.address || ''}
                onChange={(e) => setProfileData({ ...profileData, address: e.target.value })}
                placeholder="Enter your full address"
                rows="3"
                className={`w-full px-4 py-2 border rounded-lg ${theme === 'dark' ? 'bg-slate-700 border-slate-600 text-white' : 'bg-white border-gray-300 text-gray-900'}`}
              />
            </div>
            <div>
              <label className={`block text-sm mb-2 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>{t.dateOfBirth}</label>
              <input
                type="date"
                value={((profileData.date_of_birth || profileData.dob) || '').split('T')[0]}
                readOnly
                aria-describedby="identity-note"
                className={`w-full px-4 py-2 border rounded-lg cursor-not-allowed ${theme === 'dark' ? 'bg-slate-800 border-slate-700 text-slate-300' : 'bg-gray-100 border-gray-300 text-gray-700'}`}
              />
            </div>
            <div>
              <label className={`block text-sm mb-2 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>{t.height}</label>
              <input
                type="text"
                value={profileData.height || ''}
                onChange={(e) => setProfileData({...profileData, height: e.target.value})}
                placeholder="e.g., 5'10&quot;"
                className={`w-full px-4 py-2 border rounded-lg ${theme === 'dark' ? 'bg-slate-700 border-slate-600 text-white' : 'bg-white border-gray-300 text-gray-900'}`}
              />
            </div>
            <div>
              <label className={`block text-sm mb-2 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>{t.weight}</label>
              <input
                type="text"
                value={profileData.weight || ''}
                onChange={(e) => setProfileData({...profileData, weight: e.target.value})}
                placeholder="e.g., 180 lbs"
                className={`w-full px-4 py-2 border rounded-lg ${theme === 'dark' ? 'bg-slate-700 border-slate-600 text-white' : 'bg-white border-gray-300 text-gray-900'}`}
              />
            </div>
            <div>
              <label className={`block text-sm mb-2 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>{t.bloodType}</label>
              <input
                type="text"
                value={profileData.blood_type || ''}
                onChange={(e) => setProfileData({...profileData, blood_type: e.target.value})}
                placeholder="e.g., O+"
                className={`w-full px-4 py-2 border rounded-lg ${theme === 'dark' ? 'bg-slate-700 border-slate-600 text-white' : 'bg-white border-gray-300 text-gray-900'}`}
              />
            </div>
            <div>
              <label className={`block text-sm mb-2 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>{t.languagePreference}</label>
              <ThemedSelect
                theme={theme}
                value={profileData.language || 'English'}
                onChange={(e) => setProfileData({...profileData, language: e.target.value})}
              >
                <option value="English">English</option>
                <option value="Spanish">Spanish</option>
                <option value="French">French</option>
                <option value="German">German</option>
                <option value="Arabic">Arabic</option>
              </ThemedSelect>
            </div>
            <div>
              <label className={`block text-sm mb-2 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>Country</label>
              <ThemedSelect
                theme={theme}
                value={String(profileData.country || '')}
                onChange={(e) => setProfileData({...profileData, country: e.target.value})}
              >
                <option value="">Select Country</option>
                <option value="US">United States</option>
                <option value="CA">Canada</option>
                <option value="GB">United Kingdom</option>
                <option value="AU">Australia</option>
                <option value="DE">Germany</option>
                <option value="FR">France</option>
                <option value="ES">Spain</option>
                <option value="IT">Italy</option>
                <option value="NL">Netherlands</option>
                <option value="BE">Belgium</option>
                <option value="CH">Switzerland</option>
                <option value="AT">Austria</option>
                <option value="SE">Sweden</option>
                <option value="NO">Norway</option>
                <option value="DK">Denmark</option>
                <option value="FI">Finland</option>
                <option value="IE">Ireland</option>
                <option value="PT">Portugal</option>
                <option value="PL">Poland</option>
                <option value="CZ">Czech Republic</option>
                <option value="GR">Greece</option>
                <option value="JP">Japan</option>
                <option value="CN">China</option>
                <option value="IN">India</option>
                <option value="BR">Brazil</option>
                <option value="MX">Mexico</option>
                <option value="AR">Argentina</option>
                <option value="ZA">South Africa</option>
                <option value="NZ">New Zealand</option>
                <option value="SG">Singapore</option>
                <option value="HK">Hong Kong</option>
                <option value="KR">South Korea</option>
              </ThemedSelect>
            </div>
            <div>
              <label className={`block text-sm mb-2 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>
                {t.insurancePayer || 'Insurance Payer'}
              </label>
              <ThemedSelect
                theme={theme}
                value={profileData.insurance_payer_id || ''}
                onChange={(e) => setProfileData({...profileData, insurance_payer_id: e.target.value})}
              >
                <option value="">
                  {loadingPayers ? 'Loading insurance payers...' : (t.selectInsurancePayer || 'Select Insurance Payer')}
                </option>
                {insurancePayers.map(payer => (
                  <option key={payer.id} value={payer.id}>
                    {payer.name} ({payer.payer_id})
                  </option>
                ))}
              </ThemedSelect>
            </div>
            <div className="col-span-2">
              <label className={`block text-sm mb-2 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>{t.allergies}</label>
              <textarea
                value={profileData.allergies || ''}
                onChange={(e) => setProfileData({...profileData, allergies: e.target.value})}
                placeholder="List any allergies..."
                rows="3"
                className={`w-full px-4 py-2 border rounded-lg ${theme === 'dark' ? 'bg-slate-700 border-slate-600 text-white' : 'bg-white border-gray-300 text-gray-900'}`}
              />
            </div>
            <div className="col-span-2">
              <label className={`block text-sm mb-2 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>{t.pastHistory}</label>
              <textarea
                value={profileData.past_history || ''}
                onChange={(e) => setProfileData({...profileData, past_history: e.target.value})}
                placeholder="Previous medical conditions..."
                rows="3"
                className={`w-full px-4 py-2 border rounded-lg ${theme === 'dark' ? 'bg-slate-700 border-slate-600 text-white' : 'bg-white border-gray-300 text-gray-900'}`}
              />
            </div>
            <div className="col-span-2">
              <label className={`block text-sm mb-2 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>{t.familyHistory}</label>
              <textarea
                value={profileData.family_history || ''}
                onChange={(e) => setProfileData({...profileData, family_history: e.target.value})}
                placeholder="Family medical history..."
                rows="3"
                className={`w-full px-4 py-2 border rounded-lg ${theme === 'dark' ? 'bg-slate-700 border-slate-600 text-white' : 'bg-white border-gray-300 text-gray-900'}`}
              />
            </div>
            <div className="col-span-2">
              <label className={`block text-sm mb-2 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>{t.currentMedications}</label>
              <textarea
                value={profileData.current_medications || ''}
                onChange={(e) => setProfileData({...profileData, current_medications: e.target.value})}
                placeholder="List current medications..."
                rows="3"
                className={`w-full px-4 py-2 border rounded-lg ${theme === 'dark' ? 'bg-slate-700 border-slate-600 text-white' : 'bg-white border-gray-300 text-gray-900'}`}
              />
            </div>
          </div>

          {/* Preferred Pharmacy Section */}
          <div className="mt-6 pt-6 border-t border-slate-600/50">
            <h4 className={`text-lg font-semibold mb-4 ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>{t.preferredPharmacy || 'Preferred Pharmacy'}</h4>
            <div className="space-y-4">
              <div>
                <label className={`block text-sm mb-2 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>
                  {t.selectPharmacy || 'Select Pharmacy'}
                </label>
                <ThemedSelect
                  theme={theme}
                  value={selectedPharmacyId}
                  onChange={(e) => setSelectedPharmacyId(e.target.value)}
                >
                  <option value="">Select a pharmacy</option>
                  {pharmacies.map((pharmacy) => (
                    <option key={pharmacy.id} value={pharmacy.id}>
                      {pharmacy.pharmacyName || pharmacy.name || pharmacy.chainName} - {pharmacy.addressLine1 || pharmacy.address_line1}, {pharmacy.city}, {pharmacy.state}
                    </option>
                  ))}
                </ThemedSelect>
              </div>
              {preferredPharmacies.length > 0 && (
                <div className="mt-4">
                  <p className={`text-sm mb-2 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>Current Preferred Pharmacy:</p>
                  {preferredPharmacies.map((pharmacy) => (
                    <div key={pharmacy.id} className={`p-3 rounded-lg ${theme === 'dark' ? 'bg-slate-700' : 'bg-gray-100'}`}>
                      <p className={`font-medium ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>{pharmacy.pharmacyName || pharmacy.name || pharmacy.chainName}</p>
                      <p className={`text-sm ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>
                        {pharmacy.addressLine1 || pharmacy.address_line1}
                        {pharmacy.addressLine2 && `, ${pharmacy.addressLine2}`}
                        {`, ${pharmacy.city}, ${pharmacy.state} ${pharmacy.zipCode || pharmacy.zip_code || ''}`}
                      </p>
                      {pharmacy.phone && <p className={`text-sm ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>{pharmacy.phone}</p>}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Settings Section */}
          <div className="mt-6 pt-6 border-t border-slate-600/50">
            <h4 className={`text-lg font-semibold mb-4 ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>{t.settings || 'Settings'}</h4>

            {/* Notification Preferences */}
            <div className="space-y-3 mb-4">
              <h5 className={`text-sm font-semibold ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>{t.notifications || 'Notifications'}</h5>

              {/* Email Notifications Toggle */}
              <div className="flex items-center justify-between">
                <label className={`text-sm ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>
                  {t.emailNotifications || 'Email Notifications'}
                </label>
                <button
                  role="switch" aria-checked={!!(profileData.email_notifications)}
                  type="button"
                  onClick={() => handleNotificationToggle('email_notifications')}
                  className="inline-flex shrink-0 items-center transition-opacity hover:opacity-80 disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:opacity-50"
                >
                  {(profileData.email_notifications) ? <ToggleRight className="w-6 h-6 text-green-400" /> : <ToggleLeft className="w-6 h-6 text-gray-400" />}
                </button>
              </div>

              {/* SMS Notifications Toggle */}
              <div className="flex items-center justify-between">
                <label className={`text-sm ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>
                  {t.smsAlerts || 'SMS Alerts'}
                </label>
                <button
                  role="switch" aria-checked={!!(profileData.sms_notifications)}
                  type="button"
                  onClick={() => handleNotificationToggle('sms_notifications')}
                  className="inline-flex shrink-0 items-center transition-opacity hover:opacity-80 disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:opacity-50"
                >
                  {(profileData.sms_notifications) ? <ToggleRight className="w-6 h-6 text-green-400" /> : <ToggleLeft className="w-6 h-6 text-gray-400" />}
                </button>
              </div>

              {/* WhatsApp Notifications Toggle */}
              {whatsappAvailable && (<div className="space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <MessageCircle className="w-4 h-4 text-green-500" />
                    <label className={`text-sm ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>
                      {t.whatsappNotifications || 'WhatsApp Notifications'}
                    </label>
                  </div>
                  <button
                    role="switch" aria-checked={!!(whatsappEnabled)}
                    type="button"
                    disabled={loadingWhatsApp}
                    onClick={handleWhatsAppToggle}
                    className="inline-flex shrink-0 items-center transition-opacity hover:opacity-80 disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:opacity-50"
                  >
                    {(whatsappEnabled) ? <ToggleRight className="w-6 h-6 text-green-400" /> : <ToggleLeft className="w-6 h-6 text-gray-400" />}
                  </button>
                </div>

                {whatsappEnabled && (
                  <div className="ml-6 animate-fadeIn">
                    <label className={`block text-xs mb-1 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>
                      {t.whatsappPhoneNumber || 'WhatsApp Phone Number'}
                    </label>
                    <input
                      type="tel"
                      value={whatsappPhoneNumber}
                      onChange={(e) => setWhatsappPhoneNumber(e.target.value)}
                      onBlur={handleWhatsAppPhoneUpdate}
                      placeholder="+1 (555) 123-4567"
                      className={`w-full px-3 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-green-500 ${
                        theme === 'dark'
                          ? 'bg-slate-700 border-slate-600 text-white placeholder-slate-400'
                          : 'bg-white border-gray-300 text-gray-900 placeholder-gray-400'
                      }`}
                    />
                  </div>
                )}
              </div>)}
            </div>
          </div>

          {/* WhatsApp alerts from the practice's own number (notify-only) */}
          <div className="mt-6">
            <WhatsAppAlertsCard api={api} theme={theme} addNotification={addNotification} />
          </div>

          {/* Security Section */}
          <div className="mt-6 pt-6 border-t border-slate-600/50">
            <div className="flex items-center justify-between mb-4">
              <h4 className={`text-lg font-semibold ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>{t.security || 'Security'}</h4>
              <button
                type="button"
                onClick={() => {
                  setShowChangePassword(!showChangePassword);
                  if (!showChangePassword) {
                    setPasswordData({ currentPassword: '', newPassword: '', confirmPassword: '' });
                  }
                }}
                className={`px-3 py-1 rounded-lg text-sm font-medium transition-colors ${
                  showChangePassword
                    ? 'bg-red-500/20 hover:bg-red-500/30 text-red-400'
                    : 'bg-cyan-500/20 hover:bg-cyan-500/30 text-cyan-400'
                }`}
              >
                {showChangePassword ? (t.cancel || 'Cancel') : (t.changePassword || 'Change Password')}
              </button>
            </div>

            {showChangePassword && (
              <div className="space-y-4 mb-4">
                <div>
                  <label className={`block text-sm mb-2 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>
                    {t.currentPassword || 'Current Password'}
                  </label>
                  <input
                    type="password"
                    value={passwordData.currentPassword}
                    onChange={(e) => setPasswordData({ ...passwordData, currentPassword: e.target.value })}
                    className={`w-full px-4 py-2 border rounded-lg focus:outline-none focus:border-cyan-500 ${
                      theme === 'dark'
                        ? 'bg-slate-700 border-slate-600 text-white'
                        : 'bg-white border-gray-300 text-gray-900'
                    }`}
                  />
                </div>
                <div>
                  <label className={`block text-sm mb-2 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>
                    {t.newPassword || 'New Password'}
                  </label>
                  <input
                    type="password"
                    value={passwordData.newPassword}
                    onChange={(e) => setPasswordData({ ...passwordData, newPassword: e.target.value })}
                    className={`w-full px-4 py-2 border rounded-lg focus:outline-none focus:border-cyan-500 ${
                      theme === 'dark'
                        ? 'bg-slate-700 border-slate-600 text-white'
                        : 'bg-white border-gray-300 text-gray-900'
                    }`}
                    minLength={PASSWORD_MIN_LENGTH}
                  />
                </div>
                <div>
                  <label className={`block text-sm mb-2 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>
                    {t.confirmNewPassword || 'Confirm New Password'}
                  </label>
                  <input
                    type="password"
                    value={passwordData.confirmPassword}
                    onChange={(e) => setPasswordData({ ...passwordData, confirmPassword: e.target.value })}
                    className={`w-full px-4 py-2 border rounded-lg focus:outline-none focus:border-cyan-500 ${
                      theme === 'dark'
                        ? 'bg-slate-700 border-slate-600 text-white'
                        : 'bg-white border-gray-300 text-gray-900'
                    }`}
                    minLength={PASSWORD_MIN_LENGTH}
                  />
                </div>
                <button
                  type="button"
                  onClick={handleChangePassword}
                  className="w-full px-4 py-2 bg-gradient-to-r from-cyan-700 to-blue-600 hover:from-cyan-800 hover:to-blue-700 rounded-lg font-medium transition-colors text-white flex items-center justify-center gap-2"
                >
                  <Lock className="w-4 h-4" />
                  {t.updatePassword || 'Update Password'}
                </button>
              </div>
            )}
          </div>

          <div className="flex gap-3 mt-6">
            <button
              type="submit"
              className="flex items-center gap-2 px-4 py-2 bg-green-700 hover:bg-green-800 rounded-lg text-white font-medium transition-colors"
            >
              <Check className="w-4 h-4" />
              {t.saveChanges}
            </button>
            <button
              type="button"
              onClick={() => setEditingProfile(false)}
              className={`flex items-center gap-2 px-4 py-2 rounded-lg font-medium transition-colors ${theme === 'dark' ? 'bg-slate-700 hover:bg-slate-600 text-slate-300' : 'bg-gray-200 hover:bg-gray-300 text-gray-700'}`}
            >
              <X className="w-4 h-4" />
              {t.cancel}
            </button>
          </div>
        </form>
      ) : (
        <div className={`p-6 rounded-xl border ${theme === 'dark' ? 'bg-slate-800/50 border-slate-700' : 'bg-gray-100/50 border-gray-300'}`}>
          <h4 className={`text-lg font-semibold mb-4 ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>{t.personalInformation}</h4>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6 mb-6">
            <div>
              <p className={`text-sm ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>{t.firstName}</p>
              <p className={`font-medium ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>
                {profileData?.first_name || user?.first_name || t.notProvided}
              </p>
            </div>
            <div>
              <p className={`text-sm ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>{t.lastName}</p>
              <p className={`font-medium ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>
                {profileData?.last_name || user?.last_name || t.notProvided}
              </p>
            </div>
          </div>

          <h4 className={`text-lg font-semibold mb-4 ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>{t.contactInformation}</h4>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div>
              <p className={`text-sm ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>{t.email}</p>
              <p className={`font-medium ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>
                {profileData?.email || user?.email || t.notProvided}
              </p>
            </div>
            <div>
              <p className={`text-sm ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>{t.phone}</p>
              <p className={`font-medium ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>
                {profileData?.phone || user?.phone || t.notProvided}
              </p>
            </div>
            <div className="col-span-2">
              <p className={`text-sm ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>{t.address}</p>
              <p className={`font-medium ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>
                {profileData?.address || user?.address || t.notProvided}
              </p>
            </div>
            <div>
              <p className={`text-sm ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>Country</p>
              <p className={`font-medium ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>
                {(() => {
                  const countryMap = {
                    'US': 'United States',
                    'CA': 'Canada',
                    'GB': 'United Kingdom',
                    'AU': 'Australia',
                    'DE': 'Germany',
                    'FR': 'France',
                    'ES': 'Spain',
                    'IT': 'Italy',
                    'NL': 'Netherlands',
                    'BE': 'Belgium',
                    'CH': 'Switzerland',
                    'AT': 'Austria',
                    'SE': 'Sweden',
                    'NO': 'Norway',
                    'DK': 'Denmark',
                    'FI': 'Finland',
                    'IE': 'Ireland',
                    'PT': 'Portugal',
                    'PL': 'Poland',
                    'CZ': 'Czech Republic',
                    'GR': 'Greece',
                    'JP': 'Japan',
                    'CN': 'China',
                    'IN': 'India',
                    'BR': 'Brazil',
                    'MX': 'Mexico',
                    'AR': 'Argentina',
                    'ZA': 'South Africa',
                    'NZ': 'New Zealand',
                    'SG': 'Singapore',
                    'HK': 'Hong Kong',
                    'KR': 'South Korea'
                  };
                  const country = profileData?.country || user?.country;
                  return country ? (countryMap[country] || country) : t.notProvided;
                })()}
              </p>
            </div>
            <div>
              <p className={`text-sm ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>{t.languagePreference || 'Language'}</p>
              <p className={`font-medium ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>
                {profileData?.language || user?.language || t.notProvided}
              </p>
            </div>
            <div>
              <p className={`text-sm ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>{t.insurancePayer || 'Insurance Payer'}</p>
              <p className={`font-medium ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>
                {(() => {
                  const payerId = profileData?.insurance_payer_id || user?.insurance_payer_id;
                  if (!payerId) return t.notProvided;
                  const payer = insurancePayers.find(p => p.id === payerId);
                  return payer ? `${payer.name} (${payer.payer_id})` : t.notProvided;
                })()}
              </p>
            </div>
            <div>
              <p className={`text-sm ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>{t.dateOfBirth}</p>
              <p className={`font-medium ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>
                {profileData?.date_of_birth ? formatDate(profileData.date_of_birth) : profileData?.dob ? formatDate(profileData.dob) : user?.date_of_birth ? formatDate(user.date_of_birth) : user?.dob ? formatDate(user.dob) : t.notProvided}
              </p>
            </div>
          </div>

          {/* Medical Information Section */}
          <div className={`mt-6 p-6 rounded-xl border ${theme === 'dark' ? 'bg-slate-700/50 border-slate-600' : 'bg-gray-50 border-gray-200'}`}>
            <h4 className={`text-lg font-semibold mb-4 ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>{t.medicalInformation}</h4>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <p className={`text-sm ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>{t.height}</p>
                <p className={`font-medium ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>{profileData?.height || user?.height || t.notProvided}</p>
              </div>
              <div>
                <p className={`text-sm ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>{t.weight}</p>
                <p className={`font-medium ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>{profileData?.weight || user?.weight || t.notProvided}</p>
              </div>
              <div>
                <p className={`text-sm ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>{t.bloodType}</p>
                <p className={`font-medium ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>{profileData?.blood_type || user?.blood_type || t.notProvided}</p>
              </div>
              <div className="col-span-2">
                <p className={`text-sm mb-1 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>{t.allergies}</p>
                <p className={`font-medium ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>{profileData?.allergies || user?.allergies || t.notProvided}</p>
              </div>
              <div className="col-span-2">
                <p className={`text-sm mb-1 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>{t.pastHistory}</p>
                <p className={`font-medium ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>{profileData?.past_history || user?.past_history || t.notProvided}</p>
              </div>
              <div className="col-span-2">
                <p className={`text-sm mb-1 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>{t.familyHistory}</p>
                <p className={`font-medium ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>{profileData?.family_history || user?.family_history || t.notProvided}</p>
              </div>
              <div className="col-span-2">
                <p className={`text-sm mb-1 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>{t.currentMedications}</p>
                <p className={`font-medium ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>{profileData?.current_medications || user?.current_medications || t.notProvided}</p>
              </div>
            </div>
          </div>

          {/* Preferred Pharmacy Section */}
          <div className={`mt-6 p-6 rounded-xl border ${theme === 'dark' ? 'bg-slate-700/50 border-slate-600' : 'bg-gray-50 border-gray-200'}`}>
            <h4 className={`text-lg font-semibold mb-4 ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>{t.preferredPharmacy}</h4>

            {/* Current Preferred Pharmacy */}
            {preferredPharmacies.length > 0 ? (
              <div className="space-y-2 mb-4">
                {preferredPharmacies.map((pharmacy) => (
                  <div
                    key={pharmacy.id || pharmacy.pharmacyId}
                    className={`p-3 rounded-lg border ${theme === 'dark' ? 'bg-slate-800/50 border-slate-700' : 'bg-white border-gray-200'}`}
                  >
                    <p className={`font-medium ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>
                      {pharmacy.pharmacyName || pharmacy.pharmacy_name}
                      {(pharmacy.isPreferred || pharmacy.is_preferred) && (
                        <span className="ml-2 px-2 py-0.5 bg-green-500/20 text-green-700 dark:text-green-400 rounded text-xs">{t.primary}</span>
                      )}
                    </p>
                    <p className={`text-sm ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>
                      {pharmacy.addressLine1 || pharmacy.address_line1}, {pharmacy.city}, {pharmacy.state} {pharmacy.zipCode || pharmacy.zip_code}
                    </p>
                    {pharmacy.phone && (
                      <p className={`text-sm ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>
                        {t.phone}: {pharmacy.phone}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            ) : (
              <p className={`text-sm mb-4 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>
                {t.noPreferredPharmacy}
              </p>
            )}

            {/* Change Preferred Pharmacy (shown when editing) */}
            {editingProfile && (
              <div className="space-y-3">
                <div>
                  <label className={`block text-sm font-medium mb-2 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>
                    {preferredPharmacies.length > 0 ? t.changePreferredPharmacy : t.selectPreferredPharmacy}
                  </label>
                  <ThemedSelect
                    theme={theme}
                    value={selectedPharmacyId}
                    onChange={(e) => setSelectedPharmacyId(e.target.value)}
                  >
                    <option value="">{t.selectPharmacyPrompt}</option>
                    {pharmacies.map((pharmacy) => (
                      <option key={pharmacy.id} value={pharmacy.id}>
                        {pharmacy.pharmacyName || pharmacy.pharmacy_name} - {pharmacy.city}, {pharmacy.state}
                      </option>
                    ))}
                  </ThemedSelect>
                </div>
                <button
                  onClick={handleAddPreferredPharmacy}
                  disabled={!selectedPharmacyId}
                  type="button"
                  className={`px-4 py-2 rounded-lg font-medium transition-colors ${
                    selectedPharmacyId
                      ? 'bg-cyan-700 hover:bg-cyan-800 text-white'
                      : 'bg-gray-300 text-gray-500 cursor-not-allowed'
                  }`}
                >
                  {preferredPharmacies.length > 0 ? t.updatePreferredPharmacy : t.setPreferredPharmacy}
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {!editingProfile && (
        <div className={`mt-6 rounded-xl p-4 border ${theme === 'dark' ? 'border-red-900/60 bg-red-950/20' : 'border-red-200 bg-red-50'}`}>
          <h3 className={`font-semibold ${theme === 'dark' ? 'text-red-300' : 'text-red-700'}`}>Delete my account</h3>
          <p className={`text-sm mt-1 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-600'}`}>
            Closes your portal sign-in. Your practice keeps your medical record, appointments and invoices, as the law requires.
          </p>
          <button
            type="button"
            onClick={() => setShowDeleteAccount(true)}
            className="mt-3 px-4 py-2 rounded-lg text-sm font-medium bg-red-600 hover:bg-red-700 text-white"
          >
            Delete my account
          </button>
        </div>
      )}
      {showDeleteAccount && (
        <DeleteAccountDialog
          theme={theme}
          api={api}
          mode="patient"
          patientId={user.id}
          addNotification={addNotification}
          onClose={() => setShowDeleteAccount(false)}
          onDeleted={async () => {
            try { await api.logout(); } catch (e) { /* signed out locally anyway */ }
            api.clearToken();
            window.location.assign('/');
          }}
        />
      )}
    </div>
  );

  // Print prescription handler
  const handlePrintPrescription = (rx) => {
    // SEC-14: removed prescription (PHI) logging.

    // Create a print-friendly HTML document
    const printWindow = window.open('', '_blank');

    if (!printWindow) {
      addNotification('alert', 'Pop-up blocked. Please allow pop-ups to print prescriptions.');
      return;
    }

    const patientName = `${user.firstName || user.first_name || ''} ${user.lastName || user.last_name || ''}`.trim();
    const providerName = rx.providerFirstName && rx.providerLastName
      ? `Dr. ${rx.providerFirstName} ${rx.providerLastName}`
      : rx.providerName
      ? `Dr. ${rx.providerName}`
      : 'N/A';
    const currentDate = new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });
    const prescribedDate = rx.prescribedDate || rx.prescribed_date
      ? new Date(rx.prescribedDate || rx.prescribed_date).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' })
      : currentDate;

    const printContent = `
      <!DOCTYPE html>
      <html>
        <head>
          <title>Prescription - ${patientName}</title>
          <style>
            @page {
              size: letter;
              margin: 0.5in;
            }

            body {
              font-family: 'Arial', 'Helvetica', sans-serif;
              margin: 0;
              padding: 20px;
              color: #000;
              background: #fff;
              font-size: 12pt;
            }

            .prescription-container {
              max-width: 7.5in;
              margin: 0 auto;
              border: 2px solid #000;
              padding: 30px;
            }

            .header {
              text-align: center;
              border-bottom: 2px solid #000;
              padding-bottom: 20px;
              margin-bottom: 20px;
            }

            .header h1 {
              margin: 0 0 10px 0;
              font-size: 24pt;
              font-weight: bold;
            }

            .header p {
              margin: 5px 0;
              font-size: 11pt;
            }

            .section {
              margin: 20px 0;
              padding: 15px;
              border: 1px solid #ccc;
              background: #f9f9f9;
            }

            .section-title {
              font-weight: bold;
              font-size: 14pt;
              margin-bottom: 10px;
              border-bottom: 1px solid #000;
              padding-bottom: 5px;
            }

            .info-row {
              display: flex;
              margin: 8px 0;
              padding: 5px 0;
            }

            .info-label {
              font-weight: bold;
              width: 150px;
              flex-shrink: 0;
            }

            .info-value {
              flex: 1;
            }

            .medication-box {
              background: #fff;
              border: 2px solid #000;
              padding: 20px;
              margin: 20px 0;
              font-size: 13pt;
            }

            .rx-symbol {
              font-size: 36pt;
              font-weight: bold;
              margin-bottom: 10px;
            }

            .footer {
              margin-top: 40px;
              padding-top: 20px;
              border-top: 1px solid #000;
              font-size: 10pt;
            }

            .signature-line {
              margin-top: 40px;
              border-top: 2px solid #000;
              width: 300px;
              padding-top: 10px;
            }

            .status-badge {
              display: inline-block;
              padding: 5px 10px;
              border-radius: 15px;
              font-size: 10pt;
              font-weight: bold;
              margin-top: 10px;
            }

            .status-active {
              background: #e8f5e9;
              color: #2e7d32;
            }

            .status-inactive {
              background: #f5f5f5;
              color: #666;
            }

            @media print {
              body {
                padding: 0;
              }

              .prescription-container {
                border: none;
              }

              .no-print {
                display: none;
              }
            }
          </style>
        </head>
        <body>
          <div class="prescription-container">
            <div class="header">
              <h1>℞ PRESCRIPTION</h1>
              <p><strong>Date Prescribed:</strong> ${prescribedDate}</p>
              <p><strong>Printed:</strong> ${currentDate}</p>
            </div>

            <div class="section">
              <div class="section-title">Patient Information</div>
              <div class="info-row">
                <span class="info-label">Patient Name:</span>
                <span class="info-value">${patientName}</span>
              </div>
              <div class="info-row">
                <span class="info-label">Date of Birth:</span>
                <span class="info-value">${profileData?.date_of_birth || profileData?.dob || user.dateOfBirth || user.date_of_birth || 'N/A'}</span>
              </div>
              <div class="info-row">
                <span class="info-label">Address:</span>
                <span class="info-value">${profileData?.address || user.address || user.addressLine1 || 'N/A'}</span>
              </div>
            </div>

            <div class="section">
              <div class="section-title">Prescriber Information</div>
              <div class="info-row">
                <span class="info-label">Prescriber:</span>
                <span class="info-value">${providerName}</span>
              </div>
              ${rx.providerSpecialization ? `
              <div class="info-row">
                <span class="info-label">Specialization:</span>
                <span class="info-value">${rx.providerSpecialization}</span>
              </div>
              ` : ''}
            </div>

            <div class="medication-box">
              <div class="rx-symbol">℞</div>
              <div class="info-row">
                <span class="info-label">Medication:</span>
                <span class="info-value"><strong>${rx.medicationName || rx.medication_name || 'N/A'}</strong></span>
              </div>
              ${rx.ndcCode || rx.ndc_code ? `
              <div class="info-row">
                <span class="info-label">NDC Code:</span>
                <span class="info-value">${rx.ndcCode || rx.ndc_code}</span>
              </div>
              ` : ''}
              <div class="info-row">
                <span class="info-label">Dosage:</span>
                <span class="info-value"><strong>${rx.dosage || 'N/A'}</strong></span>
              </div>
              <div class="info-row">
                <span class="info-label">Frequency:</span>
                <span class="info-value"><strong>${rx.frequency || 'N/A'}</strong></span>
              </div>
              ${rx.duration ? `
              <div class="info-row">
                <span class="info-label">Duration:</span>
                <span class="info-value"><strong>${rx.duration}</strong></span>
              </div>
              ` : ''}
              <div class="info-row">
                <span class="info-label">Quantity:</span>
                <span class="info-value"><strong>${rx.quantity || 'N/A'}</strong></span>
              </div>
              <div class="info-row">
                <span class="info-label">Refills:</span>
                <span class="info-value"><strong>${rx.refills || rx.refillsRemaining || 0}</strong></span>
              </div>
              ${rx.instructions ? `
              <div class="info-row" style="margin-top: 15px; padding-top: 15px; border-top: 1px solid #ccc;">
                <span class="info-label">Instructions:</span>
                <span class="info-value">${rx.instructions}</span>
              </div>
              ` : ''}
              ${rx.substitutionAllowed !== undefined ? `
              <div class="info-row" style="margin-top: 10px;">
                <span class="info-label">Generic Substitution:</span>
                <span class="info-value">${rx.substitutionAllowed || rx.substitution_allowed ? 'Allowed' : 'Not Allowed (Dispense as Written)'}</span>
              </div>
              ` : ''}
            </div>

            ${rx.pharmacyName || rx.pharmacy_name ? `
            <div class="section">
              <div class="section-title">Pharmacy Information</div>
              <div class="info-row">
                <span class="info-label">Pharmacy Name:</span>
                <span class="info-value">${rx.pharmacyName || rx.pharmacy_name}</span>
              </div>
              ${rx.pharmacyAddress ? `
              <div class="info-row">
                <span class="info-label">Address:</span>
                <span class="info-value">${rx.pharmacyAddress}</span>
              </div>
              ` : ''}
              ${rx.pharmacyPhone ? `
              <div class="info-row">
                <span class="info-label">Phone:</span>
                <span class="info-value">${rx.pharmacyPhone}</span>
              </div>
              ` : ''}
            </div>
            ` : ''}

            <div class="signature-line">
              <strong>Provider Signature</strong>
            </div>

            <div class="footer">
              <div class="status-badge ${rx.status === 'Active' ? 'status-active' : 'status-inactive'}">
                Status: ${rx.status || 'N/A'}
              </div>
              <p style="margin: 15px 0 5px 0; font-size: 9pt; color: #666;">
                <strong>Note:</strong> This prescription is valid for ${rx.refills || rx.refillsRemaining || 0} refill(s).
                Contact your healthcare provider if you have any questions or concerns about this medication.
              </p>
              <p style="margin: 5px 0; font-size: 8pt; color: #999;">
                This is a printed copy of your prescription. Please present this to your pharmacy as needed.
              </p>
            </div>
          </div>
        </body>
      </html>
    `;

    printWindow.document.write(printContent);
    printWindow.document.close();

    // Wait for content to load, then print
    printWindow.onload = () => {
      printWindow.focus();
      printWindow.print();
      // Close window after printing (optional - user may want to keep it open)
      // printWindow.close();
    };

    console.log('[PatientPortal] Print window opened successfully');
  };

  // Prescriptions View
  const renderPrescriptions = () => (
    <div className="space-y-6">
      <h2 className={`text-2xl font-bold ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>
        {t.myPrescriptions}
      </h2>
      {prescriptions.length === 0 ? (
        <div className={`text-center py-12 rounded-xl border ${theme === 'dark' ? 'border-slate-700' : 'border-gray-300'}`}>
          <FileText className={`w-12 h-12 mx-auto mb-4 ${theme === 'dark' ? 'text-slate-600' : 'text-gray-400'}`} />
          <p className={`${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>{t.noPrescriptionsFound}</p>
        </div>
      ) : (
        <div className="space-y-4">
          {prescriptions.map((rx) => (
            <div
              key={rx.id}
              onClick={() => setSelectedPrescription(rx)}
              className={`p-6 rounded-xl border cursor-pointer transition-all hover:shadow-lg ${theme === 'dark' ? 'bg-slate-800/50 border-slate-700 hover:bg-slate-700/50' : 'bg-gray-100/50 border-gray-300 hover:bg-gray-200/50'}`}
            >
              <div className="flex justify-between items-start">
                <div className="flex-1">
                  <h3 className={`font-semibold text-lg ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>
                    {rx.medicationName || rx.medication_name}
                  </h3>
                  {(rx.providerFirstName || rx.providerLastName || rx.providerName) && (
                    <p className={`text-xs mt-1 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-500'}`}>
                      {t.prescribedBy || 'Prescribed by'}: Dr. {rx.providerFirstName && rx.providerLastName ? `${rx.providerFirstName} ${rx.providerLastName}` : rx.providerName}
                      {rx.providerSpecialization && ` (${rx.providerSpecialization})`}
                    </p>
                  )}
                  <p className={`text-sm mt-1 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>
                    {t.dosage}: {rx.dosage}
                  </p>
                  <p className={`text-sm mt-1 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>
                    {t.frequency}: {rx.frequency}
                  </p>
                  {rx.duration && (
                    <p className={`text-sm mt-1 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>
                      {t.duration}: {rx.duration}
                    </p>
                  )}
                  <p className={`text-sm mt-1 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>
                    {t.quantity}: {rx.quantity || t.notApplicable}
                  </p>
                  {rx.instructions && (
                    <p className={`text-sm mt-2 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>
                      {t.instructions}: {rx.instructions}
                    </p>
                  )}
                  <p className={`text-sm mt-1 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>
                    {t.refills}: {rx.refills || rx.refillsRemaining || t.notApplicable}
                  </p>
                  {(rx.pharmacyName || rx.pharmacy_name) && (
                    <p className={`text-sm mt-1 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>
                      {t.pharmacy}: {rx.pharmacyName || rx.pharmacy_name}
                    </p>
                  )}
                </div>
                <div className="flex flex-col items-end gap-2">
                  <span className={`px-3 py-1 rounded-full text-xs font-medium ${
                    rx.status === 'Active' ? 'bg-green-500/20 text-green-700 dark:text-green-400' : 'bg-gray-500/20 text-gray-700 dark:text-gray-400'
                  }`}>
                    {rx.status}
                  </span>
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      handlePrintPrescription(rx);
                    }}
                    className={`flex items-center gap-1 px-3 py-1.5 rounded-lg transition-colors ${
                      theme === 'dark'
                        ? 'bg-slate-700 hover:bg-slate-600 text-slate-300'
                        : 'bg-gray-200 hover:bg-gray-300 text-gray-700'
                    }`}
                    title="Print Prescription"
                  >
                    <Printer className="w-4 h-4" />
                    <span className="text-xs font-medium">Print</span>
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );

  // Book Appointment View
  const renderBookAppointment = () => (
    <div className="space-y-6">
      <h2 className={`text-2xl font-bold ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>
        {t.bookAppointmentTab}
      </h2>
      <form onSubmit={handleBookAppointment} className={`p-6 rounded-xl border ${theme === 'dark' ? 'bg-slate-800/50 border-slate-700' : 'bg-gray-100/50 border-gray-300'}`}>
        <div className="space-y-4">
          {/* Step 1: Date Selection */}
          <div>
            <label className={`block text-sm mb-2 font-medium ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>
              1. {t.dateRequired}
            </label>
            <input
              type="date"
              value={bookingData.date}
              onChange={(e) => setBookingData({...bookingData, date: e.target.value, time: ''})}
              required
              min={new Date().toISOString().split('T')[0]}
              className={`w-full px-4 py-2 border rounded-lg ${theme === 'dark' ? 'bg-slate-700 border-slate-600 text-white' : 'bg-white border-gray-300 text-gray-900'}`}
            />
          </div>

          {/* Step 2: Provider Selection. Not gated on the date — searching for a
              provider by specialty is how a patient decides who to book with, so
              it has to be reachable before they have a date in mind. */}
          <div>
            <label className={`block text-sm mb-2 font-medium ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>
              2. {t.selectProvider}
            </label>
            {loadingProviders ? (
              <div className={`w-full px-4 py-2 border rounded-lg ${theme === 'dark' ? 'bg-slate-700 border-slate-600 text-slate-400' : 'bg-gray-100 border-gray-300 text-gray-500'}`}>
                Loading providers...
              </div>
            ) : providersError ? (
              <div className={`w-full px-4 py-2 border rounded-lg ${theme === 'dark' ? 'bg-red-900/20 border-red-700 text-red-400' : 'bg-red-50 border-red-300 text-red-600'}`}>
                {providersError}. Please refresh the page or contact support.
              </div>
            ) : providers.length === 0 ? (
              /* No providers and no error: the fetch never ran, because it is
                 gated on `user` being loaded. Say so rather than rendering a
                 search box over an empty list, which looks like broken search. */
              <div className={`w-full px-4 py-2 border rounded-lg ${theme === 'dark' ? 'bg-red-900/20 border-red-700 text-red-400' : 'bg-red-50 border-red-300 text-red-600'}`}>
                {t.failedToLoadProviders || 'Failed to load providers'}. Please refresh the page or contact support.
              </div>
            ) : (
              <div className="space-y-3">
                {/* Narrow the list before picking: by specialty, by name, or both. */}
                <div className={`grid grid-cols-1 gap-3 ${specialtyOptions.length > 0 ? 'sm:grid-cols-2' : ''}`}>
                  {specialtyOptions.length > 0 && (
                    <div>
                      <label className={`block text-xs mb-1 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>
                        <Stethoscope className="w-3 h-3 inline mr-1" />
                        {t.filterBySpecialty || 'Filter by Specialty'}
                      </label>
                      <ThemedSelect
                        theme={theme}
                        value={providerSpecialtyFilter}
                        onChange={(e) => setProviderSpecialtyFilter(e.target.value)}
                      >
                        <option value="">{t.allSpecialties || 'All Specialties'}</option>
                        {specialtyOptions.map(specialty => (
                          <option key={specialty} value={specialty}>{specialty}</option>
                        ))}
                      </ThemedSelect>
                    </div>
                  )}
                  <div>
                    <label className={`block text-xs mb-1 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>
                      <Search className="w-3 h-3 inline mr-1" />
                      {t.search || 'Search'}
                    </label>
                    <input
                      type="text"
                      value={providerSearchQuery}
                      onChange={(e) => setProviderSearchQuery(e.target.value)}
                      placeholder={t.searchProvidersPlaceholder || 'Search by provider name or specialty...'}
                      className={`w-full min-h-[42px] px-3 py-2 border rounded-lg outline-none transition-colors ${theme === 'dark' ? 'bg-slate-800 border-slate-600 text-white placeholder-slate-500 focus:border-blue-500' : 'bg-white border-gray-300 text-gray-900 placeholder-gray-400 focus:border-blue-500'}`}
                    />
                  </div>
                </div>

                {filteredProviders.length === 0 ? (
                  <div className={`w-full px-4 py-2 border rounded-lg text-sm ${theme === 'dark' ? 'bg-slate-700 border-slate-600 text-slate-400' : 'bg-gray-100 border-gray-300 text-gray-600'}`}>
                    {t.noProvidersMatch || 'No providers match your search'}
                  </div>
                ) : (
                  <ThemedSelect
                    theme={theme}
                    value={bookingData.providerId}
                    onChange={(e) => setBookingData({...bookingData, providerId: e.target.value, time: ''})}
                    required
                  >
                    <option value="">Select a provider</option>
                    {filteredProviders.map(provider => (
                      <option key={provider.id} value={provider.id}>
                        Dr. {providerNameOf(provider)} {providerSpecialtyOf(provider) ? `- ${providerSpecialtyOf(provider)}` : ''}
                      </option>
                    ))}
                  </ThemedSelect>
                )}
              </div>
            )}
          </div>

          {/* Step 3: Time Slot Selection (only after provider is selected) */}
          {bookingData.providerId && bookingData.date && (
            <div>
              <label className={`block text-sm mb-2 font-medium ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>
                3. {t.timeRequired}
              </label>
              {loadingSlots ? (
                <div className={`w-full px-4 py-2 border rounded-lg ${theme === 'dark' ? 'bg-slate-700 border-slate-600 text-slate-400' : 'bg-gray-100 border-gray-300 text-gray-500'}`}>
                  Loading available times...
                </div>
              ) : availableSlots.length > 0 ? (
                <ThemedSelect
                  theme={theme}
                  value={bookingData.time}
                  onChange={(e) => setBookingData({...bookingData, time: e.target.value})}
                  required
                >
                  <option value="">Select a time slot</option>
                  {availableSlots.map((slot, index) => {
                    const startTime = new Date(slot.startTime);
                    const timeString = startTime.toLocaleTimeString('en-US', {
                      hour: '2-digit',
                      minute: '2-digit',
                      hour12: true
                    });
                    const isoTime = startTime.toTimeString().substring(0, 5);
                    return (
                      <option key={index} value={isoTime}>
                        {timeString}
                      </option>
                    );
                  })}
                </ThemedSelect>
              ) : (
                <div className="space-y-3">
                  <div className={`w-full px-4 py-2 border rounded-lg ${theme === 'dark' ? 'bg-slate-700 border-slate-600 text-red-400' : 'bg-red-50 border-red-300 text-red-600'}`}>
                    No available time slots for this date. Please select a different date or provider.
                  </div>
                  <button
                    type="button"
                    onClick={handleJoinWaitlist}
                    className={`w-full px-4 py-2 rounded-lg font-medium transition-colors ${theme === 'dark' ? 'bg-orange-700 hover:bg-orange-800 text-white' : 'bg-orange-700 hover:bg-orange-800 text-white'}`}
                  >
                    Join Waitlist - Get notified when a slot opens
                  </button>
                  <p className={`text-xs text-center ${theme === 'dark' ? 'text-slate-400' : 'text-gray-500'}`}>
                    You'll be notified via email if this slot becomes available
                  </p>
                </div>
              )}
            </div>
          )}

          {/* Appointment Type and Reason */}
          <div>
            <label className={`block text-sm mb-2 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>
              {t.appointmentTypeRequired}
            </label>
            <ThemedSelect
              theme={theme}
              value={bookingData.type}
              onChange={(e) => setBookingData({...bookingData, type: e.target.value})}
            >
              {appointmentTypes.map(type => (
                <option key={type.id} value={type.name}>{type.name}</option>
              ))}
            </ThemedSelect>
          </div>
          <div>
            <label className={`block text-sm mb-2 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>
              {t.reasonForVisit}
            </label>
            <textarea
              value={bookingData.reason}
              onChange={(e) => setBookingData({...bookingData, reason: e.target.value})}
              placeholder={t.describeSymptoms}
              rows="4"
              className={`w-full px-4 py-2 border rounded-lg ${theme === 'dark' ? 'bg-slate-700 border-slate-600 text-white' : 'bg-white border-gray-300 text-gray-900'}`}
            />
          </div>
        </div>
        <div className="flex gap-3 mt-6">
          <button
            type="submit"
            className="flex items-center gap-2 px-4 py-2 bg-green-700 hover:bg-green-800 rounded-lg text-white font-medium transition-colors"
          >
            <Check className="w-4 h-4" />
            {t.bookAppointmentTab}
          </button>
          <button
            type="button"
            onClick={() => setCurrentView('dashboard')}
            className={`flex items-center gap-2 px-4 py-2 rounded-lg font-medium transition-colors ${theme === 'dark' ? 'bg-slate-700 hover:bg-slate-600 text-slate-300' : 'bg-gray-200 hover:bg-gray-300 text-gray-700'}`}
          >
            <X className="w-4 h-4" />
            {t.cancel}
          </button>
        </div>
      </form>
    </div>
  );

  // The practice's own questions come from the server (portal form-request detail); the
  // built-in list is only a fallback for an older server.
  const handleOpenForm = async (submission) => {
    setActiveFormErrors({});
    try {
      const d = await api.portalGetFormRequest(user.id, submission.id);
      if (d && Array.isArray(d.fields) && d.fields.length) {
        setActivePendingForm({ submission, fields: d.fields });
        setActiveFormData(d.submission?.form_data || submission.form_data || {});
        return;
      }
    } catch (e) { /* fall back below */ }
    const template = FORM_TEMPLATES.find(t =>
      t.name === submission.template_name ||
      (submission.metadata?.template_slug && t.id === submission.metadata.template_slug)
    );
    setActivePendingForm({ submission, fields: template?.fields || [] });
    setActiveFormData(submission.form_data || {});
  };

  const handleSubmitForm = async () => {
    if (!activePendingForm) return;
    setSubmittingForm(true);
    try {
      await api.portalSubmitForm(user.id, activePendingForm.submission.id, activeFormData);
      setPendingForms(prev => prev.map(f =>
        f.id === activePendingForm.submission.id ? { ...f, status: 'submitted', form_data: activeFormData } : f
      ));
      setActivePendingForm(null);
      setActiveFormData({});
      setActiveFormErrors({});
      addNotification('success', `"${activePendingForm.submission.template_name}" submitted successfully`);
    } catch (err) {
      console.error('Error submitting form:', err);
      if (err.fieldErrors) {
        // The server checked the answers: show each problem next to its question.
        setActiveFormErrors(err.fieldErrors);
        addNotification('alert', `Some answers need attention (${Object.keys(err.fieldErrors).length}).`);
      } else {
        addNotification('alert', err.message || 'Failed to submit form. Please try again.');
      }
    } finally {
      setSubmittingForm(false);
    }
  };

  /** Save a blob to the device under its original filename. */
  const saveBlob = (blob, fileName) => {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName || 'document';
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  const handleDownloadRequestedDocument = async (submission) => {
    try {
      const blob = await api.downloadRequestedDocument(submission.id, user.id);
      saveBlob(blob, submission.document_name);
    } catch (error) {
      console.error('Error downloading requested document:', error);
      addNotification('alert', error.message || 'Could not open the document');
    }
  };

  const handleAcknowledgeDocument = async (submission) => {
    try {
      await api.acknowledgeRequestedDocument(submission.id, user.id);
      addNotification(
        'success',
        submission.document_action === 'sign' ? 'Document signed' : 'Document confirmed'
      );
      await fetchPendingForms();
    } catch (error) {
      console.error('Error acknowledging document:', error);
      addNotification('alert', error.message || 'Could not complete the request');
    }
  };

  const renderForms = () => {
    const draft = pendingForms.filter(f => isFormOutstanding(f));
    const submitted = pendingForms.filter(f => !isFormOutstanding(f));

    return (
      <div className="space-y-6">
        {loadingForms ? (
          <div className="flex justify-center py-12">
            <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-teal-500" />
          </div>
        ) : (
          <>
            {draft.length === 0 && submitted.length === 0 && (
              <div className={`text-center py-12 rounded-xl border ${theme === 'dark' ? 'border-slate-700 text-slate-400' : 'border-gray-200 text-gray-500'}`}>
                <ClipboardList className="w-12 h-12 mx-auto mb-3 opacity-40" />
                <p className="font-medium">No forms assigned</p>
                <p className="text-sm mt-1">Forms will appear here when assigned by your care team</p>
              </div>
            )}

            {draft.length > 0 && (
              <div>
                <h3 className={`text-lg font-semibold mb-3 flex items-center gap-2 ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>
                  <AlertCircle className="w-5 h-5 text-teal-500" />
                  Forms Requested ({draft.length})
                </h3>
                <div className="space-y-3">
                  {draft.map(submission => {
                    // A request sent from a secure message carries a document
                    // instead of a template — there are no fields to render, so
                    // it is read and acknowledged rather than filled in.
                    const isDocument = Boolean(submission.document_attachment_id);

                    return (
                      <div key={submission.id} className={`flex items-center justify-between p-4 rounded-xl border ${theme === 'dark' ? 'bg-slate-800 border-slate-700' : 'bg-white border-gray-200'}`}>
                        <div className="flex items-center gap-3">
                          <div className="w-10 h-10 rounded-lg bg-teal-500/10 flex items-center justify-center flex-shrink-0">
                            {isDocument
                              ? <FileText className="w-5 h-5 text-teal-500" />
                              : <ClipboardList className="w-5 h-5 text-teal-500" />}
                          </div>
                          <div>
                            <p className={`font-medium ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>
                              {submission.document_name || submission.template_name}
                            </p>
                            <p className={`text-xs ${theme === 'dark' ? 'text-slate-400' : 'text-gray-500'}`}>
                              Assigned {new Date(submission.created_at).toLocaleDateString()} ·{' '}
                              {isDocument
                                ? (submission.document_action === 'sign' ? 'Signature required' : 'Please read and confirm')
                                : 'Action required'}
                            </p>
                          </div>
                        </div>

                        {isDocument ? (
                          <div className="flex items-center gap-2">
                            <button
                              onClick={() => handleDownloadRequestedDocument(submission)}
                              className={`flex items-center gap-2 px-3 py-2 rounded-lg text-sm font-medium transition-colors ${
                                theme === 'dark' ? 'bg-slate-700 hover:bg-slate-600 text-slate-200' : 'bg-gray-100 hover:bg-gray-200 text-gray-700'
                              }`}
                            >
                              <FileText className="w-4 h-4" /> Open
                            </button>
                            <button
                              onClick={() => handleAcknowledgeDocument(submission)}
                              className="flex items-center gap-2 px-4 py-2 bg-teal-700 hover:bg-teal-800 text-white rounded-lg text-sm font-medium transition-colors"
                            >
                              {submission.document_action === 'sign' ? 'Sign' : 'Confirm'}
                              <Check className="w-4 h-4" />
                            </button>
                          </div>
                        ) : (
                          <button
                            onClick={() => handleOpenForm(submission)}
                            className="flex items-center gap-2 px-4 py-2 bg-teal-700 hover:bg-teal-800 text-white rounded-lg text-sm font-medium transition-colors"
                          >
                            Fill Now <ChevronRight className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {submitted.length > 0 && (
              <div>
                <h3 className={`text-lg font-semibold mb-3 ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>
                  Completed Forms ({submitted.length})
                </h3>
                <div className="space-y-3">
                  {submitted.map(submission => (
                    <div key={submission.id} className={`flex items-center justify-between p-4 rounded-xl border ${theme === 'dark' ? 'bg-slate-800 border-slate-700' : 'bg-white border-gray-200'}`}>
                      <div className="flex items-center gap-3">
                        <div className="w-10 h-10 rounded-lg bg-green-500/10 flex items-center justify-center flex-shrink-0">
                          <Check className="w-5 h-5 text-green-500" />
                        </div>
                        <div>
                          <p className={`font-medium ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>{submission.template_name}</p>
                          <p className={`text-xs capitalize ${theme === 'dark' ? 'text-slate-400' : 'text-gray-500'}`}>
                            {submission.status} · {submission.submitted_at ? new Date(submission.submitted_at).toLocaleDateString() : new Date(submission.updated_at).toLocaleDateString()}
                          </p>
                        </div>
                      </div>
                      <span className="px-3 py-1 bg-green-500/10 text-green-500 rounded-full text-xs font-medium capitalize">{submission.status}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </>
        )}

        {/* Form Filling Modal */}
        {activePendingForm && (
          <div className="fixed inset-0 bg-black/60 flex items-start justify-center z-50 p-4 overflow-y-auto">
            <div className={`max-w-3xl w-full my-8 rounded-xl shadow-2xl ${theme === 'dark' ? 'bg-slate-900' : 'bg-white'}`}>
              <div className={`p-6 border-b flex items-center justify-between ${theme === 'dark' ? 'border-slate-700' : 'border-gray-200'}`}>
                <div>
                  <h3 className={`text-xl font-bold ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>
                    {activePendingForm.submission.template_name}
                  </h3>
                  <p className={`text-sm mt-1 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-500'}`}>Please fill out all required fields</p>
                </div>
                <button
                  onClick={() => { setActivePendingForm(null); setActiveFormData({}); }}
                  className={`p-2 rounded-lg transition-colors ${theme === 'dark' ? 'hover:bg-slate-700' : 'hover:bg-gray-100'}`}
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
              <div className="p-6">
                {activePendingForm.fields.length > 0 ? (
                  <DynamicFormRenderer
                    fields={activePendingForm.fields}
                    formData={activeFormData}
                    onChange={(d) => { setActiveFormData(d); if (Object.keys(activeFormErrors).length) setActiveFormErrors({}); }}
                    errors={activeFormErrors}
                    theme={theme}
                    language="en"
                    userRole="patient"
                    searchMedications={(q) => api.portalSearchMedications(user.id, q)}
                    loadPayers={() => api.portalGetInsurancePayers(user.id)}
                  />
                ) : (
                  <div className={`p-6 rounded-lg text-center ${theme === 'dark' ? 'bg-slate-800 text-slate-400' : 'bg-gray-50 text-gray-500'}`}>
                    <ClipboardList className="w-10 h-10 mx-auto mb-2 opacity-40" />
                    <p>This form's fields are not available for online completion.</p>
                    <p className="text-sm mt-1">Please contact your care team for assistance.</p>
                  </div>
                )}
              </div>
              <div className={`p-6 border-t flex gap-3 ${theme === 'dark' ? 'border-slate-700' : 'border-gray-200'}`}>
                <button
                  onClick={handleSubmitForm}
                  disabled={submittingForm}
                  className="flex items-center gap-2 px-6 py-3 bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white rounded-lg font-medium transition-colors"
                >
                  {submittingForm ? <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-white" /> : <Check className="w-4 h-4" />}
                  {submittingForm ? 'Submitting...' : 'Submit Form'}
                </button>
                <button
                  onClick={() => { setActivePendingForm(null); setActiveFormData({}); }}
                  className={`px-6 py-3 rounded-lg font-medium transition-colors ${theme === 'dark' ? 'bg-slate-700 hover:bg-slate-600 text-white' : 'bg-gray-200 hover:bg-gray-300 text-gray-700'}`}
                >
                  Save & Close
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  };

  // Main Portal Layout
  return (
    <>
      {/* Waitlist Confirmation */}
      <ConfirmationModal
        theme={theme}
        isOpen={!!waitlistConfirmation}
        onClose={() => setWaitlistConfirmation(null)}
        onConfirm={() => setWaitlistConfirmation(null)}
        title={t.addedToWaitlist || "You're on the waitlist"}
        message={waitlistConfirmation
          ? `We'll contact you if a ${waitlistConfirmation.appointmentType || 'appointment'} slot opens with ${waitlistConfirmation.providerName} on ${formatDate(waitlistConfirmation.date)}. Your request is listed under Waitlist Requests below.`
          : ''}
        type="success"
        confirmText={t.gotIt || 'Got it'}
        showCancel={false}
      />

      {/* Delete Appointment Confirmation Modal */}
      <ConfirmationModal
        theme={theme}
        isOpen={!!appointmentToDelete}
        onClose={() => setAppointmentToDelete(null)}
        onConfirm={handleDeleteAppointment}
        title={t.confirmDelete || "Confirm Delete"}
        message={`Are you sure you want to delete this appointment${appointmentToDelete ? ` with ${appointmentToDelete.provider_first_name ? `Dr. ${appointmentToDelete.provider_first_name} ${appointmentToDelete.provider_last_name}` : 'the provider'} on ${formatDate(appointmentToDelete.start_time)}?` : '?'}`}
        type="warning"
        confirmText={t.delete || "Delete"}
        cancelText={t.cancel || "Cancel"}
        showCancel={true}
      />

      {/* Delete Record Confirmation Modal */}
      <ConfirmationModal
        theme={theme}
        isOpen={!!recordToDelete}
        onClose={() => setRecordToDelete(null)}
        onConfirm={handleDeleteRecord}
        title={t.confirmDelete || "Confirm Delete"}
        message={`Are you sure you want to delete this medical record${recordToDelete ? ` "${recordToDelete.title || recordToDelete.record_type}"?` : '?'} This action cannot be undone.`}
        type="warning"
        confirmText={t.delete || "Delete"}
        cancelText={t.cancel || "Cancel"}
        showCancel={true}
      />

      {/* Edit Record Modal */}
      {editingRecord && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
          <div className={`max-w-2xl w-full rounded-xl shadow-xl ${theme === 'dark' ? 'bg-slate-800' : 'bg-white'}`}>
            <div className={`p-6 border-b ${theme === 'dark' ? 'border-slate-700' : 'border-gray-200'}`}>
              <div className="flex justify-between items-center">
                <h3 className={`text-xl font-semibold ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>
                  Edit Medical Record
                </h3>
                <button
                  onClick={() => {
                    setEditingRecord(null);
                    setEditRecordData({ title: '', description: '', providerId: '' });
                  }}
                  className={`p-2 rounded-lg hover:bg-gray-100 ${theme === 'dark' ? 'hover:bg-slate-700' : ''}`}
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>
            <form onSubmit={handleUpdateRecord} className="p-6 space-y-4">
              <div>
                <label className={`block text-sm mb-2 font-medium ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>
                  Title *
                </label>
                <input
                  type="text"
                  value={editRecordData.title}
                  onChange={(e) => setEditRecordData({ ...editRecordData, title: e.target.value })}
                  className={`w-full px-4 py-2 border rounded-lg ${
                    theme === 'dark' ? 'bg-slate-700 border-slate-600 text-white' : 'bg-white border-gray-300 text-gray-900'
                  }`}
                  required
                />
              </div>

              <div>
                <label className={`block text-sm mb-2 font-medium ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>
                  Description
                </label>
                <textarea
                  value={editRecordData.description}
                  onChange={(e) => setEditRecordData({ ...editRecordData, description: e.target.value })}
                  rows="4"
                  className={`w-full px-4 py-2 border rounded-lg ${
                    theme === 'dark' ? 'bg-slate-700 border-slate-600 text-white' : 'bg-white border-gray-300 text-gray-900'
                  }`}
                />
              </div>

              {providers && providers.length > 0 && (
                <div>
                  <label className={`block text-sm mb-2 font-medium ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>
                    Provider
                  </label>
                  <ThemedSelect
                    theme={theme}
                    value={editRecordData.providerId}
                    onChange={(e) => setEditRecordData({ ...editRecordData, providerId: e.target.value })}
                  >
                    <option value="">Select a provider</option>
                    {providers.map((provider) => (
                      <option key={provider.id} value={provider.id}>
                        Dr. {provider.firstName || provider.first_name} {provider.lastName || provider.last_name}{(provider.specialty || provider.specialization) ? ` - ${provider.specialty || provider.specialization}` : ''}
                      </option>
                    ))}
                  </ThemedSelect>
                </div>
              )}

              <div className="flex gap-3 pt-4">
                <button
                  type="submit"
                  className="flex-1 py-2 px-4 rounded-lg font-medium transition-colors bg-cyan-700 hover:bg-cyan-800 text-white"
                >
                  Save Changes
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setEditingRecord(null);
                    setEditRecordData({ title: '', description: '', providerId: '' });
                  }}
                  className={`px-6 py-2 rounded-lg font-medium ${
                    theme === 'dark'
                      ? 'bg-slate-700 hover:bg-slate-600 text-white'
                      : 'bg-gray-200 hover:bg-gray-300 text-gray-700'
                  }`}
                >
                  Cancel
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Cancel Appointment Modal */}
      {appointmentToCancel && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
          <div className={`max-w-md w-full rounded-xl shadow-xl ${theme === 'dark' ? 'bg-slate-800' : 'bg-white'}`}>
            <div className={`p-6 border-b ${theme === 'dark' ? 'border-slate-700' : 'border-gray-200'}`}>
              <h3 className={`text-lg font-semibold ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>
                Cancel Appointment
              </h3>
            </div>
            <div className="p-6 space-y-4">
              <p className={`text-sm ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>
                Are you sure you want to cancel your appointment with{' '}
                {appointmentToCancel.provider_first_name ? (
                  `Dr. ${appointmentToCancel.provider_first_name} ${appointmentToCancel.provider_last_name}`
                ) : (
                  'the provider'
                )}{' '}
                on {formatDate(appointmentToCancel.start_time)} at {formatTime(appointmentToCancel.start_time)}?
              </p>
              <div>
                <label className={`block text-sm mb-2 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>
                  Reason for cancellation (optional)
                </label>
                <textarea
                  value={cancellationReason}
                  onChange={(e) => setCancellationReason(e.target.value)}
                  placeholder="Please provide a reason for cancelling..."
                  rows="3"
                  className={`w-full px-4 py-2 border rounded-lg ${theme === 'dark' ? 'bg-slate-700 border-slate-600 text-white placeholder-slate-500' : 'bg-white border-gray-300 text-gray-900 placeholder-gray-400'}`}
                />
              </div>
            </div>
            <div className={`p-6 border-t flex gap-3 ${theme === 'dark' ? 'border-slate-700' : 'border-gray-200'}`}>
              <button
                onClick={handleCancelAppointment}
                className="flex-1 px-4 py-2 bg-orange-700 hover:bg-orange-800 text-white rounded-lg font-medium transition-colors"
              >
                Cancel Appointment
              </button>
              <button
                onClick={() => {
                  setAppointmentToCancel(null);
                  setCancellationReason('');
                }}
                className={`flex-1 px-4 py-2 rounded-lg font-medium transition-colors ${theme === 'dark' ? 'bg-slate-700 hover:bg-slate-600 text-slate-300' : 'bg-gray-200 hover:bg-gray-300 text-gray-700'}`}
              >
                Keep Appointment
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Success Confirmation Modal */}
      <ConfirmationModal
        theme={theme}
        isOpen={showConfirmation}
        onClose={() => setShowConfirmation(false)}
        onConfirm={() => setShowConfirmation(false)}
        title="Success!"
        message={confirmationMessage}
        type="success"
        confirmText="OK"
        showCancel={false}
      />
      <div className="space-y-6">

      {/* Navigation Tabs — the app shell's secondary pane replaces these */}
      {!tabsInShell && (
      <div className={`flex gap-2 border-b ${theme === 'dark' ? 'border-slate-700' : 'border-gray-300'}`}>
        {[
          { id: 'profile', label: t.overviewTab || 'Overview', icon: User, count: null },
          { id: 'appointments', label: t.appointmentsTab || 'Appointments', icon: Calendar, count: appointments.length },
          { id: 'diagnoses', label: t.diagnosesTab || 'Diagnoses', icon: Activity, count: diagnoses.length },
          { id: 'prescriptions', label: t.prescriptionsTab || 'Prescriptions', icon: Pill, count: prescriptions.length },
          { id: 'records', label: t.recordsTab || 'Records', icon: FileText, count: medicalRecords.length },
          { id: 'sickNotes', label: t.sickNotes || 'Sick Notes', icon: FileText, count: sickNotes.length || null },
          { id: 'bills', label: t.billsTab || 'Bills', icon: Receipt, count: null },
          ...(part2?.protected ? [{ id: 'part2', label: t.privacyTab || 'Privacy', icon: Lock, count: null }] : []),
          ...(portalFeatures.groupClasses ? [{ id: 'classes', label: t.classesTab || 'Classes', icon: Users, count: null }] : []),
          ...(portalFeatures.mealPlans ? [{ id: 'mealPlan', label: t.mealPlanTab || 'Meal plan', icon: Apple, count: null }] : []),
          ...(foodDiaryOn ? [{ id: 'foodDiary', label: t.foodDiaryTab || 'Food diary', icon: Apple, count: null }] : []),
          { id: 'forms', label: 'Forms Requested', icon: ClipboardList, count: pendingForms.filter(f => isFormOutstanding(f)).length || null, highlight: pendingForms.filter(f => isFormOutstanding(f)).length > 0 }
          // Messages: opened from the Messages button in the top bar (App.js → goToMessages), not a tab.
        ].map((tab) => (
          <button
            key={tab.id}
            onClick={() => setCurrentView(tab.id)}
            className={`flex items-center gap-2 px-4 py-3 font-medium transition-colors ${
              currentView === tab.id
                ? `border-b-2 ${theme === 'dark' ? 'border-blue-500 text-blue-500' : 'border-blue-600 text-blue-600'}`
                : `${theme === 'dark' ? 'text-slate-400 hover:text-slate-300' : 'text-gray-600 hover:text-gray-900'}`
            }`}
          >
            <tab.icon className="w-4 h-4" />
            {tab.label}
            {tab.count !== null && (
              <span className={`ml-1 px-2 py-0.5 rounded-full text-xs font-medium ${
                tab.highlight && currentView !== tab.id
                  ? 'bg-teal-700 text-white'
                  : currentView === tab.id
                    ? `${theme === 'dark' ? 'bg-blue-500/20' : 'bg-blue-100'}`
                    : `${theme === 'dark' ? 'bg-slate-700' : 'bg-gray-200'}`
              }`}>
                {tab.count}
              </span>
            )}
          </button>
        ))}
      </div>
      )}

      {/* Content */}
      {currentView === 'profile' && renderProfile()}
      {currentView === 'appointments' && renderAppointments()}
      {currentView === 'bookAppointment' && renderBookAppointment()}
      {currentView === 'diagnoses' && renderDiagnoses()}
      {currentView === 'prescriptions' && renderPrescriptions()}
      {currentView === 'records' && renderMedicalRecords()}
      {currentView === 'sickNotes' && renderSickNotes()}
      {currentView === 'forms' && renderForms()}
      {currentView === 'classes' && portalFeatures.groupClasses && <PortalClassesPanel theme={theme} api={api} patientId={user.id} addNotification={addNotification} />}
      {currentView === 'mealPlan' && portalFeatures.mealPlans && <PortalMealPlanPanel theme={theme} api={api} patientId={user.id} addNotification={addNotification} />}
      {currentView === 'foodDiary' && foodDiaryOn && <PortalFoodDiaryPanel theme={theme} api={api} patientId={user.id} addNotification={addNotification} />}
      {currentView === 'part2' && part2?.protected && <PortalPart2Panel theme={theme} api={api} patientId={user.id} addNotification={addNotification} data={part2} onChange={setPart2} />}
      {currentView === 'bills' && <PortalBillsPanel theme={theme} api={api} patientId={user.id} addNotification={addNotification} />}
      {currentView === 'messages' && (
        <SecureMessaging
          theme={theme}
          api={api}
          addNotification={addNotification}
          user={user}
          // Staff reach this view too, via the "what the patient sees" preview.
          // Their credential resolves to a staff actor server-side, so the
          // surface has to match — hardcoding 'patient' would label their own
          // messages as someone else's.
          mode={user?.role === 'patient' ? 'patient' : 'staff'}
        />
      )}

      {/* Prescription Details Modal */}
      {selectedPrescription && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center p-4 z-50" onClick={() => setSelectedPrescription(null)}>
          <div
            className={`max-w-2xl w-full rounded-xl border p-6 ${theme === 'dark' ? 'bg-slate-800 border-slate-700' : 'bg-white border-gray-300'}`}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex justify-between items-start mb-6">
              <div>
                <h3 className={`text-2xl font-bold ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>
                  {selectedPrescription.medicationName || selectedPrescription.medication_name}
                </h3>
                <span className={`inline-block mt-2 px-3 py-1 rounded-full text-xs font-medium ${
                  selectedPrescription.status === 'Active' ? 'bg-green-500/20 text-green-700 dark:text-green-400' : 'bg-gray-500/20 text-gray-700 dark:text-gray-400'
                }`}>
                  {selectedPrescription.status}
                </span>
              </div>
              <button
                onClick={() => setSelectedPrescription(null)}
                className={`p-2 rounded-lg transition-colors ${theme === 'dark' ? 'hover:bg-slate-700' : 'hover:bg-gray-100'}`}
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-4">
              {/* Provider Information */}
              {(selectedPrescription.providerFirstName || selectedPrescription.providerLastName || selectedPrescription.providerName) && (
                <div className={`p-4 rounded-lg ${theme === 'dark' ? 'bg-slate-700/50' : 'bg-gray-100'}`}>
                  <p className={`text-sm font-semibold mb-1 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>
                    {t.prescribedBy || 'Prescribed by'}
                  </p>
                  <p className={`text-base font-medium ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>
                    Dr. {selectedPrescription.providerFirstName && selectedPrescription.providerLastName
                      ? `${selectedPrescription.providerFirstName} ${selectedPrescription.providerLastName}`
                      : selectedPrescription.providerName}
                  </p>
                  {selectedPrescription.providerSpecialization && (
                    <p className={`text-sm ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>
                      {selectedPrescription.providerSpecialization}
                    </p>
                  )}
                </div>
              )}

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <p className={`text-sm ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>{t.dosage}</p>
                  <p className={`font-medium ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>{selectedPrescription.dosage || t.notApplicable}</p>
                </div>
                <div>
                  <p className={`text-sm ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>{t.frequency}</p>
                  <p className={`font-medium ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>{selectedPrescription.frequency || t.notApplicable}</p>
                </div>
                <div>
                  <p className={`text-sm ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>{t.duration}</p>
                  <p className={`font-medium ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>{selectedPrescription.duration || t.notApplicable}</p>
                </div>
                <div>
                  <p className={`text-sm ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>{t.quantity}</p>
                  <p className={`font-medium ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>{selectedPrescription.quantity || t.notApplicable}</p>
                </div>
                <div>
                  <p className={`text-sm ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>{t.refills}</p>
                  <p className={`font-medium ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>{selectedPrescription.refills || selectedPrescription.refillsRemaining || t.notApplicable}</p>
                </div>
                {(selectedPrescription.pharmacyName || selectedPrescription.pharmacy_name) && (
                  <div>
                    <p className={`text-sm ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>{t.pharmacy}</p>
                    <p className={`font-medium ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>{selectedPrescription.pharmacyName || selectedPrescription.pharmacy_name}</p>
                  </div>
                )}
              </div>

              {selectedPrescription.instructions && (
                <div>
                  <p className={`text-sm ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>{t.instructions}</p>
                  <p className={`font-medium ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>{selectedPrescription.instructions}</p>
                </div>
              )}

              {selectedPrescription.prescribedDate && (
                <div>
                  <p className={`text-sm ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>{t.prescribedDate}</p>
                  <p className={`font-medium ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>{formatDate(selectedPrescription.prescribedDate || selectedPrescription.prescribed_date)}</p>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
    </>
  );
};

export default PatientPortalView;
