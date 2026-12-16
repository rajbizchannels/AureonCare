import React, { useState, useEffect, useCallback } from 'react';
import {
  User, Calendar, Activity, FileText, Pill,
  Edit, Trash2, Plus, Clock, Phone, Microscope, Printer,
  Heart, Ruler, Scale, Droplet, Users, Video, Loader2, Download,
  Smile, PersonStanding, LineChart, Lock, Apple, BadgeCheck, ScanLine, BellRing, Leaf, Sprout
} from 'lucide-react';
import { formatDate, formatTime } from '../utils/formatters';
import { isProvider, isPatient } from '../utils/rolePermissions';
import DiagnosisForm from '../components/forms/DiagnosisForm';
import NewLabOrderForm from '../components/forms/NewLabOrderForm';
import NewAppointmentForm from '../components/forms/NewAppointmentForm';
import MedicalRecordUploadForm from '../components/forms/MedicalRecordUploadForm';
import PatientHealthMetricsForm from '../components/forms/PatientHealthMetricsForm';
import ConfirmationModal from '../components/modals/ConfirmationModal';
import EPrescribeModal from '../components/modals/ePrescribeModal';
import { useAudit } from '../hooks/useAudit';
import ThemedSelect from '../components/forms/ThemedSelect';
import AIAssistButton from '../components/integrations/AIAssistButton';
import PortalInvitePanel from '../components/patients/PortalInvitePanel';
import SickNotesPanel from '../components/patients/SickNotesPanel';
import DentalChartPanel from '../components/clinical/DentalChartPanel';
import GumChartPanel from '../components/clinical/GumChartPanel';
import BodyChartPanel from '../components/clinical/BodyChartPanel';
import OutcomeMeasuresPanel from '../components/clinical/OutcomeMeasuresPanel';
import PsychotherapyNotesPanel from '../components/clinical/PsychotherapyNotesPanel';
import Part2Panel from '../components/clinical/Part2Panel';
import InsuranceDetailsPanel from '../components/billing/InsuranceDetailsPanel';
import MealPlansPanel from '../components/clinical/MealPlansPanel';
import MembershipPanel from '../components/clinical/MembershipPanel';
import VitalsPanel from '../components/clinical/VitalsPanel';
import ImagingPanel from '../components/clinical/ImagingPanel';
import FoodDiaryPanel from '../components/clinical/FoodDiaryPanel';
import MedMonitoringPanel, { MonitoringAlerts } from '../components/clinical/MedMonitoringPanel';
import RemediesPanel from '../components/clinical/RemediesPanel';
import HerbalFormulasPanel from '../components/clinical/HerbalFormulasPanel';
import { useClinicalFeatures } from '../components/clinical/clinicalApi';

// Compact one-line summaries of chart rows, used as the context an AI assist button
// OFFERS to send (the user sees and can edit it before anything is sent).
const pick = (row, keys) => keys.map((k) => row && row[k]).filter((v) => v !== undefined && v !== null && v !== '').join(' · ');
const summariseChart = ({ diagnoses = [], prescriptions = [], labOrders = [], appointments = [], medicalRecords = [] }) => [
  diagnoses.length && `Diagnoses:\n${diagnoses.slice(0, 20).map((d) => `- ${pick(d, ['diagnosis_name', 'diagnosisName', 'diagnosis_code', 'diagnosisCode', 'status', 'diagnosed_date', 'diagnosedDate'])}`).join('\n')}`,
  prescriptions.length && `Prescriptions:\n${prescriptions.slice(0, 20).map((r) => `- ${pick(r, ['medication_name', 'medicationName', 'dosage', 'frequency', 'status'])}`).join('\n')}`,
  labOrders.length && `Lab orders:\n${labOrders.slice(0, 20).map((o) => `- ${pick(o, ['test_name', 'testName', 'status', 'priority', 'results', 'result', 'notes'])}`).join('\n')}`,
  medicalRecords.length && `Records:\n${medicalRecords.slice(0, 10).map((m) => `- ${pick(m, ['record_type', 'recordType', 'title', 'description', 'record_date', 'recordDate'])}`).join('\n')}`,
  appointments.length && `Appointments:\n${appointments.slice(0, 20).map((a) => `- ${pick(a, ['start_time', 'startTime', 'appointment_type', 'appointmentType', 'status'])}`).join('\n')}`,
].filter(Boolean).join('\n\n');

// Helper function to convert string to Title Case
const toTitleCase = (str) => {
  if (!str) return '';
  return str
    .replace(/-/g, ' ')
    .replace(/_/g, ' ')
    .split(' ')
    .map(word => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
    .join(' ');
};

const PatientHistoryView = ({ theme, api, addNotification, user, patient, initialTab = 'overview', embedded = false }) => {
  const [activeTab, setActiveTab] = useState(initialTab);
  // Specialty-driven chart sections (Practice Setup): dental chart, body chart, outcome measures,
  // psychotherapy notes (mental health only, clinicians only — the API enforces both).
  const isStaff = user?.role !== 'patient';
  const clinical = useClinicalFeatures(isStaff);
  const clinician = ['doctor', 'nurse', 'admin', 'therapist', 'psychologist', 'counsellor'].includes(user?.role);
  const [loading, setLoading] = useState(true);

  // Data states
  const [patientData, setPatientData] = useState(patient || {});
  const [appointments, setAppointments] = useState([]);
  const [diagnoses, setDiagnoses] = useState([]);
  const [prescriptions, setPrescriptions] = useState([]);
  const [labOrders, setLabOrders] = useState([]);
  const [medicalRecords, setMedicalRecords] = useState([]);
  const [providers, setProviders] = useState([]);
  const [patients, setPatients] = useState([]);
  const [laboratories, setLaboratories] = useState([]);

  // Modal states
  const [showDiagnosisForm, setShowDiagnosisForm] = useState(false);
  const [editingDiagnosis, setEditingDiagnosis] = useState(null);
  const [deletingDiagnosis, setDeletingDiagnosis] = useState(null);

  // Prescription modal states
  const [showPrescriptionForm, setShowPrescriptionForm] = useState(false);
  const [editingPrescription, setEditingPrescription] = useState(null);
  const [deletingPrescription, setDeletingPrescription] = useState(null);
  const [showEPrescribeModal, setShowEPrescribeModal] = useState(false);

  // Lab order modal states
  const [showLabOrderForm, setShowLabOrderForm] = useState(false);
  const [editingLabOrder, setEditingLabOrder] = useState(null);
  const [deletingLabOrder, setDeletingLabOrder] = useState(null);

  // Appointment modal states
  const [showAppointmentForm, setShowAppointmentForm] = useState(false);

  // Medical records upload state
  const [showRecordUploadForm, setShowRecordUploadForm] = useState(false);

  // Patient edit state
  const [, setEditingPatient] = useState(false);

  // Health metrics edit state
  const [showHealthMetricsForm, setShowHealthMetricsForm] = useState(false);

  // Lab order filter state
  const [labOrderStatusFilter, setLabOrderStatusFilter] = useState('all');

  // Telehealth state
  const [telehealthLoading, setTelehealthLoading] = useState(false);

  const { logViewAccess } = useAudit();

  // Update active tab when initialTab prop changes (for search navigation)
  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    logViewAccess('PatientHistoryView', {
      module: 'EHR',
      patient_id: patient?.id,
    });
  }, [logViewAccess, patient?.id]);

  const fetchProviders = useCallback(async () => {
    try {
      const data = await api.getProviders();
      setProviders(data);
    } catch (error) {
      console.error('Error fetching providers:', error);
    }
  }, [api]);

  const fetchPatients = useCallback(async () => {
    try {
      const data = await api.getPatients();
      setPatients(data);
    } catch (error) {
      console.error('Error fetching patients:', error);
    }
  }, [api]);

  const fetchLaboratories = useCallback(async () => {
    try {
      const labs = await api.getLaboratories(true);
      setLaboratories(labs || []);
    } catch (error) {
      console.error('Error fetching laboratories:', error);
      setLaboratories([]);
    }
  }, [api]);

  const fetchPatientHistory = useCallback(async () => {
    setLoading(true);
    try {
      const patientId = patient.id;

      // Fetch all patient data in parallel
      const [appts, diags, presc, labOrds, records, fullPatient] = await Promise.all([
        api.getAppointments().then(all => all.filter(a => a.patient_id?.toString() === patientId?.toString())),
        api.getDiagnoses ? api.getDiagnoses(patientId) : Promise.resolve([]),
        api.getPatientActivePrescriptions ? api.getPatientActivePrescriptions(patientId).catch(() => []) : Promise.resolve([]),
        api.getLabOrders ? api.getLabOrders({ patient_id: patientId }).catch(() => []) : Promise.resolve([]),
        api.getMedicalRecords ? api.getMedicalRecords(patientId) : Promise.resolve([]),
        api.getPatientProfile ? api.getPatientProfile(patientId).catch(() => patient) : Promise.resolve(patient)
      ]);

      setAppointments(appts);
      setDiagnoses(diags);
      setPrescriptions(presc);
      setLabOrders(labOrds);
      setMedicalRecords(records);
      // An endpoint answering with an array (or anything without an id) must not
      // replace the patient we already have: [] is truthy, so it would win the
      // fallback and leave the chart with no identity — which silently breaks
      // e-prescribing, since that modal refuses to open without patient.id.
      const resolved = fullPatient && !Array.isArray(fullPatient) && fullPatient.id
        ? fullPatient
        : patient;
      setPatientData(resolved);
    } catch (error) {
      console.error('Error fetching patient history:', error);
      addNotification('error', 'Failed to load patient history');
    } finally {
      setLoading(false);
    }
  }, [api, patient, addNotification]);

  useEffect(() => {
    if (patient?.id) {
      fetchPatientHistory();
      fetchProviders();
      fetchPatients();
      fetchLaboratories();
    }
  }, [patient?.id, fetchPatientHistory, fetchProviders, fetchPatients, fetchLaboratories]);

  // Close all forms when tab changes
  useEffect(() => {
    setShowDiagnosisForm(false);
    setShowPrescriptionForm(false);
    setShowLabOrderForm(false);
    setShowAppointmentForm(false);
    setShowRecordUploadForm(false);
    setEditingPatient(false);
    setShowHealthMetricsForm(false);
    setEditingDiagnosis(null);
    setEditingPrescription(null);
    setEditingLabOrder(null);
  }, [activeTab]);

  /** Open a document that arrived through a secure message and was filed here. */
  const handleDownloadRecordDocument = async (record, attachment) => {
    try {
      const blob = await api.downloadRecordAttachment(
        record.id,
        attachment.messageAttachmentId,
        record.patient_id
      );
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = attachment.originalName || 'document';
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    } catch (error) {
      console.error('Error downloading document:', error);
      addNotification('error', error.message || 'Failed to download document');
    }
  };

  /** Accept or reject a patient-supplied document into the chart. */
  const handleReviewDocument = async (record, decision) => {
    try {
      await api.reviewPatientDocument(record.id, decision);
      addNotification('success', decision === 'accepted' ? 'Document accepted into the chart' : 'Document rejected');
      await fetchPatientHistory();
    } catch (error) {
      console.error('Error reviewing document:', error);
      addNotification('error', error.message || 'Failed to review document');
    }
  };

  const handleDeleteDiagnosis = async () => {
    if (!deletingDiagnosis) return;

    try {
      await api.deleteDiagnosis(deletingDiagnosis.id);
      addNotification('success', 'Diagnosis deleted successfully');
      setDeletingDiagnosis(null);
      fetchPatientHistory();
    } catch (error) {
      console.error('Error deleting diagnosis:', error);
      addNotification('error', 'Failed to delete diagnosis');
    }
  };

  const handleDeletePrescription = async () => {
    if (!deletingPrescription) return;

    try {
      await api.deletePrescription(deletingPrescription.id);
      addNotification('success', 'Prescription deleted successfully');
      setDeletingPrescription(null);
      fetchPatientHistory();
    } catch (error) {
      console.error('Error deleting prescription:', error);
      addNotification('error', 'Failed to delete prescription');
    }
  };

  const handleDeleteLabOrder = async () => {
    if (!deletingLabOrder) return;

    try {
      await api.cancelLabOrder(deletingLabOrder.id, 'Cancelled by user');
      addNotification('success', 'Lab order cancelled successfully');
      setDeletingLabOrder(null);
      fetchPatientHistory();
    } catch (error) {
      console.error('Error deleting lab order:', error);
      addNotification('error', 'Failed to cancel lab order');
    }
  };


  const handleStartTelehealth = async (apt = null) => {
    // Only providers and patients may launch telehealth sessions
    if (!isProvider(user) && !isPatient(user)) {
      addNotification('error', 'Only providers and patients can start telehealth sessions.');
      return;
    }

    // If no appointment passed (header button), find the nearest upcoming Telehealth appointment
    let targetApt = apt;
    if (!targetApt) {
      const upcoming = appointments
        .filter(a => {
          const s = (a.status || '').toLowerCase();
          const t = (a.type || a.appointment_type || '').toLowerCase();
          return t === 'telehealth' && s !== 'cancelled' && s !== 'canceled' && s !== 'completed';
        })
        .sort((a, b) => new Date(a.start_time) - new Date(b.start_time));
      targetApt = upcoming[0] || null;
    }

    // If the appointment already has a pre-generated meeting URL, open it directly
    if (targetApt?.meeting_url) {
      window.open(targetApt.meeting_url, '_blank', 'noopener,noreferrer');
      addNotification('success', 'Joining telehealth session...');
      return;
    }

    setTelehealthLoading(true);

    // Open a blank window synchronously to avoid popup blocker
    // (browsers block window.open after async calls)
    const meetingWindow = window.open('about:blank', '_blank');

    try {
      // Check if a telehealth provider is configured
      const settings = await api.getTelehealthSettings();
      const enabledProvider = settings?.find(p => p.is_enabled);

      if (!enabledProvider) {
        if (meetingWindow) meetingWindow.close();
        addNotification('error', 'No telehealth provider configured. Please configure Zoom, Google Meet, or Webex in the Admin Panel.');
        return;
      }

      // Create a telehealth session
      const sessionData = {
        appointmentId: targetApt?.id || null,
        patientId: patient.id,
        providerId: targetApt?.provider_id || user?.id,
        startTime: new Date().toISOString(),
        duration: targetApt?.duration_minutes || 30,
        recordingEnabled: false
      };

      const newSession = await api.createTelehealthSession(sessionData);

      // Navigate the pre-opened window to the meeting URL
      const meetingUrl = newSession.meeting_url || newSession.meetingDetails?.meetingUrl;
      if (meetingUrl && meetingWindow) {
        meetingWindow.location.href = meetingUrl;
        addNotification('success', `Telehealth session started with ${patientData.first_name} ${patientData.last_name}`);
      } else {
        if (meetingWindow) meetingWindow.close();
        if (meetingUrl) {
          // Fallback: try opening directly if the pre-opened window was blocked
          window.open(meetingUrl, '_blank');
          addNotification('success', `Telehealth session started with ${patientData.first_name} ${patientData.last_name}`);
        } else {
          addNotification('error', 'Session created but no meeting URL was returned.');
        }
      }
    } catch (error) {
      console.error('Error starting telehealth session:', error);
      if (meetingWindow) meetingWindow.close();
      addNotification('error', 'Failed to start telehealth session: ' + (error.message || 'Unknown error'));
    } finally {
      setTelehealthLoading(false);
    }
  };

  const renderPatientChart = () => {
    // Parse previous_medications if it's a string
    let previousMeds = patientData.previous_medications || [];
    if (typeof previousMeds === 'string') {
      try {
        previousMeds = JSON.parse(previousMeds);
      } catch (e) {
        previousMeds = [];
      }
    }

    return (
      <div className={`p-6 rounded-xl border ${theme === 'dark' ? 'bg-slate-800/30 border-slate-700' : 'bg-white border-gray-300'}`}>
        <div className="max-w-4xl mx-auto space-y-6">
          {/* Medication monitoring alerts (psychiatry): red results and overdue checks, at the top of the chart */}
          {isStaff && clinical.medicationMonitoring && (patientData.id || patient?.id) ? (
            <MonitoringAlerts patientId={patientData.id || patient.id} compact onOpen={() => setActiveTab('monitoring')} />
          ) : null}
          {/* Patient Header Card */}
          <div className="p-6 rounded-xl">
            <div className="flex items-center justify-between mb-6">
              <div className="flex items-center gap-4">
                <div className="w-20 h-20 bg-gradient-to-br from-purple-600 to-pink-600 rounded-full flex items-center justify-center text-white font-bold text-2xl">
                  {patientData.first_name?.charAt(0)}{patientData.last_name?.charAt(0)}
                </div>
                <div>
                  <h3 className={`font-semibold text-2xl ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>
                    {patientData.first_name} {patientData.last_name}
                  </h3>
                  {/* Ask the chart a question; read-only, nothing is written back */}
                  {user?.role !== 'patient' && (
                    <div className="mt-1">
                      <AIAssistButton featureKey="chart_copilot" theme={theme} patientId={patientData.id || null}
                        entityType="patient" entityId={patientData.id || null}
                        labelKey="aiAskChart" label="Ask the chart"
                        getInput={() => `Question: \n\n${summariseChart({ diagnoses, prescriptions, labOrders, appointments, medicalRecords })}`} />
                    </div>
                  )}
                  <p className={`text-sm ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>
                    MRN: {patientData.mrn || 'N/A'}
                  </p>
                </div>
              </div>
              <button
                onClick={() => setShowHealthMetricsForm(true)}
                className="flex items-center gap-2 px-4 py-2 bg-gradient-to-r from-purple-600 to-pink-600 hover:from-purple-700 hover:to-pink-700 text-white rounded-lg transition-all shadow-md hover:shadow-lg font-medium"
              >
                <Edit className="w-4 h-4" />
                Edit Patient Chart
              </button>
            </div>

            {/* Personal Information */}
            <h4 className={`text-lg font-semibold mb-4 flex items-center gap-2 ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>
              <User className="w-5 h-5 text-blue-500" />
              Personal Information
            </h4>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6 mb-6">
              <div>
                <p className={`text-sm ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>First Name</p>
                <p className={`font-medium ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>
                  {patientData.first_name || 'Not provided'}
                </p>
              </div>
              <div>
                <p className={`text-sm ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>Last Name</p>
                <p className={`font-medium ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>
                  {patientData.last_name || 'Not provided'}
                </p>
              </div>
              <div>
                <p className={`text-sm ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>Date of Birth</p>
                <p className={`font-medium ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>
                  {patientData.date_of_birth ? formatDate(patientData.date_of_birth) : patientData.dob ? formatDate(patientData.dob) : 'Not provided'}
                </p>
              </div>
              <div>
                <p className={`text-sm ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>Gender</p>
                <p className={`font-medium ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>
                  {patientData.gender || 'Not provided'}
                </p>
              </div>
            </div>

            {/* Contact Information */}
            <h4 className={`text-lg font-semibold mb-4 flex items-center gap-2 ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>
              <Phone className="w-5 h-5 text-green-500" />
              Contact Information
            </h4>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <div>
                <p className={`text-sm ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>Email</p>
                <p className={`font-medium ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>
                  {patientData.email || 'Not provided'}
                </p>
              </div>
              <div>
                <p className={`text-sm ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>Phone</p>
                <p className={`font-medium ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>
                  {patientData.phone || 'Not provided'}
                </p>
              </div>
              {user?.role !== 'patient' && (patientData.id || patient?.id) && (
                <div className="col-span-2">
                  <p className={`text-sm mb-1 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>Patient portal</p>
                  <PortalInvitePanel patientId={patientData.id || patient.id} theme={theme} api={api} addNotification={addNotification} />
                </div>
              )}
              <div className="col-span-2">
                <p className={`text-sm ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>Address</p>
                <p className={`font-medium ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>
                  {patientData.address || 'Not provided'}
                </p>
              </div>
              {patientData.country && (
                <div>
                  <p className={`text-sm ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>Country</p>
                  <p className={`font-medium ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>
                    {patientData.country || 'Not provided'}
                  </p>
                </div>
              )}
              {patientData.language && (
                <div>
                  <p className={`text-sm ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>Language</p>
                  <p className={`font-medium ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>
                    {patientData.language || 'Not provided'}
                  </p>
                </div>
              )}
            </div>
          </div>

          {/* Vitals and body measures, recorded and trended in the chart itself (staff) */}
          {isStaff && (patientData.id || patient?.id) ? (
          <div className={`p-6 rounded-xl border ${theme === 'dark' ? 'bg-slate-800/50 border-slate-700' : 'bg-gray-50 border-gray-200'}`} data-testid="chart-vitals">
            <p className={`text-sm mb-3 flex items-center gap-2 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>
              <Droplet className="w-4 h-4 text-red-500" /> Blood group: <strong>{patientData.blood_type || 'not recorded'}</strong>
            </p>
            <VitalsPanel patientId={patientData.id || patient.id} theme={theme} addNotification={addNotification} />
          </div>
          ) : null}
          {/* Food diary the patient keeps in the portal, reviewed here in the chart (nutrition practices) */}
          {isStaff && clinical.foodDiary && (patientData.id || patient?.id) ? (
          <div className={`p-6 rounded-xl border ${theme === 'dark' ? 'bg-slate-800/50 border-slate-700' : 'bg-gray-50 border-gray-200'}`} data-testid="chart-food-diary">
            <FoodDiaryPanel patientId={patientData.id || patient.id} theme={theme} addNotification={addNotification} />
          </div>
          ) : null}
          {isStaff && (patientData.id || patient?.id) ? (
          null
          ) : (
          <div className={`p-6 rounded-xl border ${theme === 'dark' ? 'bg-slate-800/50 border-slate-700' : 'bg-gray-50 border-gray-200'}`}>
            <h4 className={`text-lg font-semibold mb-4 flex items-center gap-2 ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>
              <Ruler className="w-5 h-5 text-blue-500" />
              Physical Measurements
            </h4>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
              <div className={`p-4 rounded-lg ${theme === 'dark' ? 'bg-slate-700/50' : 'bg-white border border-gray-200'}`}>
                <div className="flex items-center gap-2 mb-2">
                  <Ruler className={`w-4 h-4 ${theme === 'dark' ? 'text-blue-400' : 'text-blue-600'}`} />
                  <p className={`text-sm font-medium ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>Height</p>
                </div>
                <p className={`text-xl font-bold ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>
                  {patientData.height || 'Not recorded'}
                </p>
              </div>
              <div className={`p-4 rounded-lg ${theme === 'dark' ? 'bg-slate-700/50' : 'bg-white border border-gray-200'}`}>
                <div className="flex items-center gap-2 mb-2">
                  <Scale className={`w-4 h-4 ${theme === 'dark' ? 'text-green-400' : 'text-green-600'}`} />
                  <p className={`text-sm font-medium ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>Weight</p>
                </div>
                <p className={`text-xl font-bold ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>
                  {patientData.weight || 'Not recorded'}
                </p>
              </div>
              <div className={`p-4 rounded-lg ${theme === 'dark' ? 'bg-slate-700/50' : 'bg-white border border-gray-200'}`}>
                <div className="flex items-center gap-2 mb-2">
                  <Droplet className={`w-4 h-4 ${theme === 'dark' ? 'text-red-400' : 'text-red-600'}`} />
                  <p className={`text-sm font-medium ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>Blood Group</p>
                </div>
                <p className={`text-xl font-bold ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>
                  {patientData.blood_type || 'Not recorded'}
                </p>
              </div>
            </div>
          </div>
          )}

          {/* Social History Card */}
          <div className={`p-6 rounded-xl border ${theme === 'dark' ? 'bg-slate-800/50 border-slate-700' : 'bg-gray-50 border-gray-200'}`}>
            <h4 className={`text-lg font-semibold mb-4 flex items-center gap-2 ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>
              <Users className="w-5 h-5 text-purple-500" />
              Social History
            </h4>
            <div className={`p-4 rounded-lg ${theme === 'dark' ? 'bg-slate-700/50' : 'bg-white border border-gray-200'}`}>
              <p className={`${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'} whitespace-pre-wrap`}>
                {patientData.social_history || 'No social history recorded. Add information about smoking status, alcohol use, occupation, and other lifestyle factors by Editing Physical info in Patient Chart .'}
              </p>
            </div>
          </div>

          {/* Previous Medications Card */}
          <div className={`p-6 rounded-xl border ${theme === 'dark' ? 'bg-slate-800/50 border-slate-700' : 'bg-gray-50 border-gray-200'}`}>
            <h4 className={`text-lg font-semibold mb-4 flex items-center gap-2 ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>
              <Pill className="w-5 h-5 text-orange-500" />
              Previous Medications
            </h4>
            {previousMeds.length === 0 ? (
              <div className={`p-4 rounded-lg text-center ${theme === 'dark' ? 'bg-slate-700/50' : 'bg-white border border-gray-200'}`}>
                <Pill className={`w-8 h-8 mx-auto mb-2 ${theme === 'dark' ? 'text-slate-500' : 'text-gray-400'}`} />
                <p className={`${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>
                  No previous medications recorded. Add past medications by editing Medical History in Patient Chart.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {previousMeds.map((med, index) => (
                  <div
                    key={med.ndc_code || index}
                    className={`p-4 rounded-lg flex items-start gap-3 ${
                      theme === 'dark' ? 'bg-slate-700/50' : 'bg-white border border-gray-200'
                    }`}
                  >
                    <div className={`p-2 rounded-lg ${theme === 'dark' ? 'bg-orange-900/30' : 'bg-orange-100'}`}>
                      <Pill className={`w-4 h-4 ${theme === 'dark' ? 'text-orange-400' : 'text-orange-600'}`} />
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className={`font-medium ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>
                        {med.drug_name}
                      </p>
                      <p className={`text-sm ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>
                        {med.strength && <span>{med.strength}</span>}
                        {med.strength && med.dosage_form && <span> - </span>}
                        {med.dosage_form && <span>{med.dosage_form}</span>}
                      </p>
                      {med.generic_name && (
                        <p className={`text-xs italic ${theme === 'dark' ? 'text-slate-400' : 'text-gray-500'}`}>
                          {med.generic_name}
                        </p>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Additional Medical Information */}
          <div className={`p-6 rounded-xl border ${theme === 'dark' ? 'bg-slate-800/50 border-slate-700' : 'bg-gray-50 border-gray-200'}`}>
            <h4 className={`text-lg font-semibold mb-4 flex items-center gap-2 ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>
              <Activity className="w-5 h-5 text-teal-500" />
              Medical History
            </h4>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className={`p-4 rounded-lg ${theme === 'dark' ? 'bg-slate-700/50' : 'bg-white border border-gray-200'}`}>
                <p className={`text-sm font-medium mb-1 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>
                  Allergies
                </p>
                <p className={`${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>
                  {patientData.allergies || 'None recorded'}
                </p>
              </div>
              <div className={`p-4 rounded-lg ${theme === 'dark' ? 'bg-slate-700/50' : 'bg-white border border-gray-200'}`}>
                <p className={`text-sm font-medium mb-1 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>
                  Current Medications
                </p>
                <p className={`${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>
                  {patientData.current_medications || 'None recorded'}
                </p>
              </div>
              <div className={`p-4 rounded-lg ${theme === 'dark' ? 'bg-slate-700/50' : 'bg-white border border-gray-200'}`}>
                <p className={`text-sm font-medium mb-1 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>
                  Past Medical History
                </p>
                <p className={`${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>
                  {patientData.past_history || 'None recorded'}
                </p>
              </div>
              <div className={`p-4 rounded-lg ${theme === 'dark' ? 'bg-slate-700/50' : 'bg-white border border-gray-200'}`}>
                <p className={`text-sm font-medium mb-1 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>
                  Family History
                </p>
                <p className={`${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>
                  {patientData.family_history || 'None recorded'}
                </p>
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  };

  const renderRecords = () => (
    <div className="space-y-4">
      <div className="flex items-center justify-between mb-4">
        <h3 className={`text-xl font-bold ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>
          Medical Records
        </h3>
        <button
          onClick={() => setShowRecordUploadForm(true)}
          className="flex items-center gap-2 px-4 py-2 bg-gradient-to-r from-purple-600 to-pink-600 hover:from-purple-700 hover:to-pink-700 text-white rounded-lg transition-all shadow-md hover:shadow-lg font-medium"
        >
          <Plus className="w-4 h-4" />
          Upload Record
        </button>
      </div>
      {medicalRecords.length === 0 ? (
        <div className={`text-center py-12 rounded-xl border ${theme === 'dark' ? 'border-slate-700' : 'border-gray-300'}`}>
          <FileText className={`w-12 h-12 mx-auto mb-4 ${theme === 'dark' ? 'text-slate-600' : 'text-gray-400'}`} />
          <p className={`${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>No medical records found</p>
        </div>
      ) : (
        <div className="space-y-4">
          {medicalRecords.map((record) => (
            <div
              key={record.id}
              className={`p-6 rounded-xl border ${theme === 'dark' ? 'bg-slate-800/50 border-slate-700' : 'bg-white border-gray-300'}`}
            >
              <div className="flex justify-between items-start gap-3">
                <div className="flex-1">
                  <h4 className={`font-semibold text-lg ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>
                    {record.title || record.record_type}
                  </h4>

                  {/* Provenance. A document the patient sent has not been
                      verified by anyone here, and must not sit in the chart
                      looking like clinic-authored content. */}
                  {record.source === 'secure_message' && (
                    <div className="flex items-center gap-2 mt-1.5 flex-wrap">
                      <span className={`px-2 py-0.5 rounded-full text-xs ${theme === 'dark' ? 'bg-slate-700 text-slate-300' : 'bg-gray-100 text-gray-600'}`}>
                        From a secure message
                      </span>
                      {record.review_status === 'pending_review' && (
                        <span className="px-2 py-0.5 rounded-full text-xs font-medium bg-amber-500/15 text-amber-600">
                          Patient upload · awaiting review
                        </span>
                      )}
                      {record.review_status === 'accepted' && (
                        <span className="px-2 py-0.5 rounded-full text-xs font-medium bg-green-500/15 text-green-600">
                          Reviewed
                        </span>
                      )}
                      {record.review_status === 'rejected' && (
                        <span className="px-2 py-0.5 rounded-full text-xs font-medium bg-red-500/15 text-red-500">
                          Rejected
                        </span>
                      )}
                    </div>
                  )}
                </div>

                {record.review_status === 'pending_review' && (
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleReviewDocument(record, 'accepted')}
                      className="px-3 py-1.5 rounded-lg text-xs font-medium bg-gradient-to-r from-cyan-700 to-blue-600 text-white hover:from-cyan-800 hover:to-blue-700"
                    >
                      Accept
                    </button>
                    <button
                      type="button"
                      onClick={() => handleReviewDocument(record, 'rejected')}
                      className={`px-3 py-1.5 rounded-lg text-xs font-medium ${
                        theme === 'dark' ? 'bg-slate-700 text-slate-300 hover:bg-slate-600' : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
                      }`}
                    >
                      Reject
                    </button>
                  </div>
                )}
              </div>

              {/* Documents that came in through a message live in the
                  encrypted attachment store, so they download through the
                  chart-scoped route rather than a /uploads path. */}
              {record.source === 'secure_message' && Array.isArray(record.attachments) && (
                <div className="mt-2 space-y-1">
                  {record.attachments.filter((a) => a?.messageAttachmentId).map((attachment) => (
                    <button
                      key={attachment.messageAttachmentId}
                      type="button"
                      onClick={() => handleDownloadRecordDocument(record, attachment)}
                      className={`flex items-center gap-2 text-sm hover:underline ${theme === 'dark' ? 'text-cyan-400' : 'text-cyan-600'}`}
                    >
                      <Download className="w-4 h-4 shrink-0" />
                      <span className="truncate">{attachment.originalName}</span>
                    </button>
                  ))}
                </div>
              )}
              <p className={`text-sm mt-1 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>
                Date: {formatDate(record.record_date)}
              </p>
              {record.provider && (
                <p className={`text-sm mt-1 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>
                  Provider: Dr. {record.provider.first_name} {record.provider.last_name}
                </p>
              )}
              {record.description && (
                <p className={`text-sm mt-2 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>
                  {record.description}
                </p>
              )}
              {record.diagnosis && (
                <p className={`text-sm mt-2 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>
                  <strong>Diagnosis:</strong> {record.diagnosis}
                </p>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );

  const renderDiagnoses = () => (
    <div className="space-y-4">
      <div className="flex justify-between items-center mb-4">
        <h3 className={`text-xl font-bold ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>
          Diagnoses
        </h3>
        <button
          onClick={() => {
            setEditingDiagnosis(null);
            setShowDiagnosisForm(true);
          }}
          className="flex items-center gap-2 px-4 py-2 bg-gradient-to-r from-green-700 to-teal-700 hover:from-green-800 hover:to-teal-800 rounded-lg text-white font-medium transition-colors"
        >
          <Plus className="w-4 h-4" />
          New Diagnosis
        </button>
      </div>

      {diagnoses.length === 0 ? (
        <div className={`text-center py-8 rounded-xl border ${theme === 'dark' ? 'border-slate-700' : 'border-gray-300'}`}>
          <Activity className={`w-10 h-10 mx-auto mb-3 ${theme === 'dark' ? 'text-slate-600' : 'text-gray-400'}`} />
          <p className={`${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>No diagnoses found</p>
        </div>
      ) : (
        <div className="space-y-4">
          {diagnoses.map((diagnosis) => (
            <div
              key={diagnosis.id}
              className={`p-6 rounded-xl border ${theme === 'dark' ? 'bg-slate-800/50 border-slate-700' : 'bg-white border-gray-300'}`}
            >
              <div className="flex justify-between items-start">
                <div className="flex-1">
                  <h4 className={`font-semibold text-lg ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>
                    {diagnosis.diagnosisName || diagnosis.diagnosis_name || 'Diagnosis'}
                  </h4>
                  {diagnosis.diagnosisCode && (
                    <p className={`text-sm mt-1 font-mono ${theme === 'dark' ? 'text-blue-400' : 'text-blue-600'}`}>
                      Code: {diagnosis.diagnosisCode || diagnosis.diagnosis_code}
                    </p>
                  )}
                </div>
                <div className="flex items-center gap-2">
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
                        : 'bg-purple-100 text-purple-700 dark:bg-purple-900/30 dark:text-purple-400'
                    }`}>
                      {diagnosis.status}
                    </span>
                  )}
                  <button
                    onClick={() => {
                      setEditingDiagnosis(diagnosis);
                      setShowDiagnosisForm(true);
                    }}
                    className={`p-2 rounded-lg hover:bg-blue-100 transition-colors ${theme === 'dark' ? 'hover:bg-blue-900/20' : ''}`}
                    title="Edit diagnosis"
                  >
                    <Edit className="w-4 h-4 text-blue-500" />
                  </button>
                  <button
                    onClick={() => setDeletingDiagnosis(diagnosis)}
                    className={`p-2 rounded-lg hover:bg-red-100 transition-colors ${theme === 'dark' ? 'hover:bg-red-900/20' : ''}`}
                    title="Delete diagnosis"
                  >
                    <Trash2 className="w-4 h-4 text-red-500" />
                  </button>
                </div>
              </div>

              <div className="mt-3 grid grid-cols-1 md:grid-cols-2 gap-3">
                <p className={`text-sm ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>
                  <strong>Date:</strong> {formatDate(diagnosis.diagnosedDate || diagnosis.diagnosed_date)}
                </p>
                {diagnosis.provider && (
                  <p className={`text-sm ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>
                    <strong>Provider:</strong> Dr. {diagnosis.provider.first_name || diagnosis.provider.firstName} {diagnosis.provider.last_name || diagnosis.provider.lastName}
                  </p>
                )}
              </div>

              {diagnosis.description && (
                <p className={`text-sm mt-3 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>
                  <strong>Description:</strong> {diagnosis.description}
                </p>
              )}

              {diagnosis.notes && (
                <p className={`text-sm mt-2 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>
                  <strong>Notes:</strong> {diagnosis.notes}
                </p>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );

  const renderPrescriptions = () => (
    <div className="space-y-4">
      <div className="flex justify-between items-center mb-4">
        <h3 className={`text-xl font-bold ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>
          Prescriptions
        </h3>
        <button
          onClick={() => {
            setEditingPrescription(null);
            setShowPrescriptionForm(true);
          }}
          className="flex items-center gap-2 px-4 py-2 bg-gradient-to-r from-purple-600 to-pink-600 hover:from-purple-700 hover:to-pink-700 rounded-lg text-white font-medium transition-colors"
        >
          <Plus className="w-4 h-4" />
          New ePrescription
        </button>
      </div>
      {prescriptions.length === 0 ? (
        <div className={`text-center py-12 rounded-xl border ${theme === 'dark' ? 'border-slate-700' : 'border-gray-300'}`}>
          <Pill className={`w-12 h-12 mx-auto mb-4 ${theme === 'dark' ? 'text-slate-600' : 'text-gray-400'}`} />
          <p className={`${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>No active prescriptions found</p>
        </div>
      ) : (
        <div className="space-y-4">
          {prescriptions.map((rx) => (
            <div
              key={rx.id}
              className={`p-6 rounded-xl border ${theme === 'dark' ? 'bg-slate-800/50 border-slate-700' : 'bg-white border-gray-300'}`}
            >
              <div className="flex justify-between items-start">
                <div className="flex-1">
                  <h4 className={`font-semibold text-lg ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>
                    {rx.medicationName || rx.medication_name}
                  </h4>
                  {(rx.providerFirstName || rx.providerLastName || rx.providerName) && (
                    <p className={`text-xs mt-1 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-500'}`}>
                      Prescribed by: Dr. {rx.providerFirstName && rx.providerLastName ? `${rx.providerFirstName} ${rx.providerLastName}` : rx.providerName}
                      {rx.providerSpecialization && ` (${rx.providerSpecialization})`}
                    </p>
                  )}
                  {(rx.prescribedDate || rx.prescribed_date) && (
                    <p className={`text-xs mt-1 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-500'}`}>
                      Date: {new Date(rx.prescribedDate || rx.prescribed_date).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' })}
                    </p>
                  )}
                  <p className={`text-sm mt-1 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>
                    Dosage: {rx.dosage}
                  </p>
                  <p className={`text-sm mt-1 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>
                    Frequency: {rx.frequency}
                  </p>
                  {rx.duration && (
                    <p className={`text-sm mt-1 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>
                      Duration: {rx.duration}
                    </p>
                  )}
                  <p className={`text-sm mt-1 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>
                    Quantity: {rx.quantity || 'N/A'}
                  </p>
                  {rx.instructions && (
                    <p className={`text-sm mt-2 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>
                      Instructions: {rx.instructions}
                    </p>
                  )}
                  <p className={`text-sm mt-1 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>
                    Refills: {rx.refills || rx.refillsRemaining || 'N/A'}
                  </p>
                  {(rx.pharmacyName || rx.pharmacy_name) && (
                    <p className={`text-sm mt-1 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>
                      Pharmacy: {rx.pharmacyName || rx.pharmacy_name}
                    </p>
                  )}
                </div>
                <div className="flex flex-col items-end gap-2">
                  <span className={`px-3 py-1 rounded-full text-xs font-medium ${
                    rx.status === 'Active'
                      ? 'bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400'
                      : 'bg-gray-100 text-gray-700 dark:bg-gray-900/30 dark:text-gray-400'
                  }`}>
                    {rx.status}
                  </span>
                  <div className="flex items-center gap-2 mt-2">
                    <button
                      onClick={() => {
                        setEditingPrescription(rx);
                        setShowPrescriptionForm(true);
                      }}
                      className={`p-2 rounded-lg hover:bg-blue-100 transition-colors ${theme === 'dark' ? 'hover:bg-blue-900/20' : ''}`}
                      title="Edit prescription"
                    >
                      <Edit className="w-4 h-4 text-blue-500" />
                    </button>
                    <button
                      onClick={() => setDeletingPrescription(rx)}
                      className={`p-2 rounded-lg hover:bg-red-100 transition-colors ${theme === 'dark' ? 'hover:bg-red-900/20' : ''}`}
                      title="Delete prescription"
                    >
                      <Trash2 className="w-4 h-4 text-red-500" />
                    </button>
                  </div>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );

  const printLabOrder = (order) => {
    const printWindow = window.open('', '_blank');
    const testCodes = order.test_codes ? (typeof order.test_codes === 'string' ? JSON.parse(order.test_codes) : order.test_codes) : [];
    const diagnosisCodes = order.diagnosis_codes ? (typeof order.diagnosis_codes === 'string' ? JSON.parse(order.diagnosis_codes) : order.diagnosis_codes) : [];

    printWindow.document.write(`
      <!DOCTYPE html>
      <html>
      <head>
        <title>Lab Order - ${order.order_number}</title>
        <style>
          body { font-family: Arial, sans-serif; padding: 40px; color: #000; }
          .header { border-bottom: 2px solid #000; padding-bottom: 20px; margin-bottom: 20px; }
          .header h1 { margin: 0; font-size: 24px; }
          .header p { margin: 5px 0; color: #555; }
          .section { margin: 20px 0; }
          .section-title { font-size: 16px; font-weight: bold; margin-bottom: 10px; border-bottom: 1px solid #ccc; padding-bottom: 5px; }
          .field { margin: 8px 0; }
          .field-label { font-weight: bold; display: inline-block; width: 150px; }
          .field-value { display: inline; }
          .badge { display: inline-block; padding: 4px 8px; background: #e5e7eb; border-radius: 4px; font-size: 12px; margin: 2px; }
          .badge-priority { background: #fef3c7; }
          .badge-urgent { background: #fecaca; }
          .footer { margin-top: 40px; border-top: 1px solid #ccc; padding-top: 20px; font-size: 12px; color: #666; }
          @media print {
            body { padding: 20px; }
          }
        </style>
      </head>
      <body>
        <div class="header">
          <h1>Laboratory Order</h1>
          <p>Order Number: ${order.order_number}</p>
          <p>Order Date: ${formatDate(order.created_at)}</p>
        </div>

        <div class="section">
          <div class="section-title">Patient Information</div>
          <div class="field">
            <span class="field-label">Name:</span>
            <span class="field-value">${patientData.first_name} ${patientData.last_name}</span>
          </div>
          <div class="field">
            <span class="field-label">MRN:</span>
            <span class="field-value">${patientData.mrn || 'N/A'}</span>
          </div>
          <div class="field">
            <span class="field-label">Date of Birth:</span>
            <span class="field-value">${patientData.date_of_birth ? formatDate(patientData.date_of_birth) : patientData.dob ? formatDate(patientData.dob) : 'N/A'}</span>
          </div>
        </div>

        <div class="section">
          <div class="section-title">Order Details</div>
          <div class="field">
            <span class="field-label">Priority:</span>
            <span class="badge ${order.priority === 'urgent' || order.priority === 'stat' ? 'badge-urgent' : 'badge-priority'}">${(order.priority || 'routine').toUpperCase()}</span>
          </div>
          ${order.order_status ? `
          <div class="field">
            <span class="field-label">Status:</span>
            <span class="field-value">${order.order_status.replace('-', ' ').toUpperCase()}</span>
          </div>` : ''}
          ${order.order_status_date ? `
          <div class="field">
            <span class="field-label">${order.order_status === 'future' ? 'Scheduled Date:' : 'Latest Date:'}</span>
            <span class="field-value">${formatDate(order.order_status_date)}</span>
          </div>` : ''}
          ${order.frequency ? `
          <div class="field">
            <span class="field-label">Frequency:</span>
            <span class="field-value">${toTitleCase(order.frequency)}</span>
          </div>` : ''}
          ${order.collection_class ? `
          <div class="field">
            <span class="field-label">Collection Class:</span>
            <span class="field-value">${toTitleCase(order.collection_class)}</span>
          </div>` : ''}
          ${order.result_recipients ? `
          <div class="field">
            <span class="field-label">Result Recipients:</span>
            <span class="field-value">${(() => {
              let recipients = order.result_recipients;
              if (typeof recipients === 'string') {
                try {
                  recipients = JSON.parse(recipients);
                } catch (e) {
                  return toTitleCase(recipients.replace(/-/g, ', '));
                }
              }
              if (Array.isArray(recipients)) {
                return recipients.map(r => typeof r === 'object' ? (r.name || r.type || r) : r).map(r => toTitleCase(String(r))).join(', ');
              }
              return '';
            })()}</span>
          </div>` : ''}
        </div>

        <div class="section">
          <div class="section-title">Laboratory Tests</div>
          ${testCodes.length > 0 ? testCodes.map(code => `<div class="badge">${code}</div>`).join('') : '<p>No test codes specified</p>'}
        </div>

        ${diagnosisCodes.length > 0 ? `
        <div class="section">
          <div class="section-title">Diagnosis Codes</div>
          ${diagnosisCodes.map(code => `<div class="badge">${code}</div>`).join('')}
        </div>` : ''}

        ${order.clinical_notes ? `
        <div class="section">
          <div class="section-title">Clinical Notes</div>
          <p>${order.clinical_notes}</p>
        </div>` : ''}

        ${order.special_instructions ? `
        <div class="section">
          <div class="section-title">Special Instructions</div>
          <p>${order.special_instructions}</p>
        </div>` : ''}

        <div class="footer">
          <p>Printed on: ${new Date().toLocaleString()}</p>
          <p>This is an official laboratory order. Please retain for your records.</p>
        </div>

        <script>
          window.onload = () => {
            window.print();
          };
        </script>
      </body>
      </html>
    `);
    printWindow.document.close();
  };

  const renderLabOrders = () => {
    // Filter lab orders based on selected status
    const filteredLabOrders = labOrderStatusFilter === 'all'
      ? labOrders
      : labOrders.filter(order => order.status === labOrderStatusFilter);

    return (
      <div className="space-y-4">
        <div className="flex justify-between items-center mb-4">
          <h3 className={`text-xl font-bold ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>
            Lab Orders
          </h3>
          <div className="flex items-center gap-3">
            {/* Plain-language explanation for the patient; provider reviews before sharing */}
            {user?.role !== 'patient' && (
              <AIAssistButton featureKey="lab_explanations" theme={theme} patientId={patientData.id || null}
                entityType="lab_orders" entityId={patientData.id || null}
                labelKey="aiExplainResults" label="Explain results"
                getInput={() => summariseChart({ labOrders })} />
            )}
            {/* Status Filter Dropdown */}
            <div className="flex items-center gap-2">
              <label className={`text-sm font-medium ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>
                Filter by Status:
              </label>
              <ThemedSelect
                theme={theme}
                value={labOrderStatusFilter}
                onChange={(e) => setLabOrderStatusFilter(e.target.value)}
              >
                <option value="all">All Status</option>
                <option value="pending">Pending</option>
                <option value="sent_to_lab">Sent to Lab</option>
                <option value="completed">Completed</option>
                <option value="cancelled">Cancelled</option>
              </ThemedSelect>
            </div>
            <button
              onClick={() => {
                if (laboratories.length > 0) {
                  setEditingLabOrder(null);
                  setShowLabOrderForm(true);
                }
              }}
              disabled={laboratories.length === 0}
              className={`flex items-center gap-2 px-4 py-2 rounded-lg font-medium transition-colors ${
                laboratories.length === 0
                  ? 'bg-gray-300 text-gray-500 cursor-not-allowed'
                  : 'bg-gradient-to-r from-blue-600 to-cyan-700 hover:from-blue-700 hover:to-cyan-800 text-white'
              }`}
              title={laboratories.length === 0 ? 'No laboratories available. Add a laboratory first from Laboratory Management.' : 'Create new lab order'}
            >
              <Plus className="w-4 h-4" />
              New Lab Order
            </button>
          </div>
        </div>

      {/* No Laboratories Warning */}
      {laboratories.length === 0 && (
        <div className={`p-4 rounded-lg border-2 border-dashed mb-3 ${
          theme === 'dark' ? 'border-yellow-700 bg-yellow-900/20' : 'border-yellow-300 bg-yellow-50'
        }`}>
          <div className="flex items-start gap-3">
            <Microscope className={`w-5 h-5 mt-0.5 flex-shrink-0 ${
              theme === 'dark' ? 'text-yellow-400' : 'text-yellow-600'
            }`} />
            <div>
              <p className={`font-semibold text-sm ${
                theme === 'dark' ? 'text-yellow-300' : 'text-yellow-800'
              }`}>
                No Laboratories Available
              </p>
              <p className={`text-sm mt-1 ${
                theme === 'dark' ? 'text-yellow-400' : 'text-yellow-700'
              }`}>
                Please add a laboratory first from the <strong>Laboratory Management</strong> module before creating lab orders.
              </p>
            </div>
          </div>
        </div>
      )}

      {filteredLabOrders.length === 0 ? (
        <div className={`text-center py-12 rounded-xl border ${theme === 'dark' ? 'border-slate-700' : 'border-gray-300'}`}>
          <Microscope className={`w-12 h-12 mx-auto mb-4 ${theme === 'dark' ? 'text-slate-600' : 'text-gray-400'}`} />
          <p className={`${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>
            {labOrders.length === 0 ? 'No lab orders found' : `No lab orders with status "${labOrderStatusFilter}"`}
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {filteredLabOrders.map((order) => {
            const testCodes = order.test_codes ? (typeof order.test_codes === 'string' ? JSON.parse(order.test_codes) : order.test_codes) : [];
            const diagnosisCodes = order.diagnosis_codes ? (typeof order.diagnosis_codes === 'string' ? JSON.parse(order.diagnosis_codes) : order.diagnosis_codes) : [];

            return (
              <div
                key={order.id}
                className={`p-6 rounded-xl border ${theme === 'dark' ? 'bg-slate-800/50 border-slate-700' : 'bg-white border-gray-300'}`}
              >
                <div className="flex justify-between items-start">
                  <div className="flex-1">
                    <div className="flex items-center gap-3 mb-2">
                      <h4 className={`font-semibold text-lg ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>
                        {order.order_number}
                      </h4>
                      <span className={`px-3 py-1 rounded-full text-xs font-medium ${
                        order.status === 'completed'
                          ? 'bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400'
                          : order.status === 'pending'
                            ? 'bg-yellow-100 text-yellow-700 dark:bg-yellow-900/30 dark:text-yellow-400'
                            : order.status === 'sent_to_lab'
                              ? 'bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400'
                              : 'bg-gray-100 text-gray-700 dark:bg-gray-900/30 dark:text-gray-400'
                      }`}>
                        {order.status?.replace('_', ' ').toUpperCase()}
                      </span>
                      <span className={`px-2 py-1 rounded-full text-xs font-medium ${
                        order.priority === 'stat'
                          ? 'bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400'
                          : order.priority === 'urgent'
                            ? 'bg-orange-100 text-orange-700 dark:bg-orange-900/30 dark:text-orange-400'
                            : 'bg-gray-100 text-gray-700 dark:bg-gray-900/30 dark:text-gray-400'
                      }`}>
                        {(order.priority || 'routine').toUpperCase()}
                      </span>
                    </div>

                    <p className={`text-sm mb-2 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>
                      Order Date: {formatDate(order.created_at)}
                    </p>

                    {order.provider_name && (
                      <p className={`text-xs mb-2 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-500'}`}>
                        Ordered by: Dr. {order.provider_name}
                      </p>
                    )}

                    {testCodes.length > 0 && (
                      <div className="mb-2">
                        <p className={`text-xs font-medium mb-1 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>
                          Test Codes (CPT):
                        </p>
                        <div className="flex flex-wrap gap-1">
                          {testCodes.map((code, idx) => (
                            <span
                              key={idx}
                              className={`px-2 py-1 rounded text-xs font-medium ${
                                theme === 'dark' ? 'bg-blue-900/30 text-blue-400' : 'bg-blue-100 text-blue-700'
                              }`}
                            >
                              {code}
                            </span>
                          ))}
                        </div>
                      </div>
                    )}

                    {diagnosisCodes.length > 0 && (
                      <div className="mb-2">
                        <p className={`text-xs font-medium mb-1 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>
                          Diagnosis Codes (ICD):
                        </p>
                        <div className="flex flex-wrap gap-1">
                          {diagnosisCodes.map((code, idx) => (
                            <span
                              key={idx}
                              className={`px-2 py-1 rounded text-xs font-medium ${
                                theme === 'dark' ? 'bg-purple-900/30 text-purple-400' : 'bg-purple-100 text-purple-700'
                              }`}
                            >
                              {code}
                            </span>
                          ))}
                        </div>
                      </div>
                    )}

                    {order.order_status && (
                      <p className={`text-sm mt-2 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>
                        Order Type: <span className="font-medium">{toTitleCase(order.order_status)}</span>
                        {order.order_status_date && ` - ${order.order_status === 'future' ? 'Scheduled' : 'By'}: ${formatDate(order.order_status_date)}`}
                        {order.frequency && ` - Frequency: ${toTitleCase(order.frequency)}`}
                      </p>
                    )}

                    {order.collection_class && (
                      <p className={`text-sm mt-1 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>
                        Collection: <span className="font-medium">{toTitleCase(order.collection_class)}</span>
                      </p>
                    )}

                    {order.result_recipients && (
                      <p className={`text-sm mt-1 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>
                        Recipients: <span className="font-medium">
                          {(() => {
                            let recipients = order.result_recipients;
                            // Parse if it's a JSON string
                            if (typeof recipients === 'string') {
                              try {
                                recipients = JSON.parse(recipients);
                              } catch (e) {
                                // If parsing fails, treat as a plain string
                                return toTitleCase(recipients.replace(/-/g, ', '));
                              }
                            }
                            // Handle array of objects with name/type properties
                            if (Array.isArray(recipients)) {
                              return recipients
                                .map(r => typeof r === 'object' ? (r.name || r.type || r) : r)
                                .map(r => toTitleCase(String(r)))
                                .join(', ');
                            }
                            return '';
                          })()}
                        </span>
                      </p>
                    )}

                    {order.special_instructions && (
                      <p className={`text-sm mt-2 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>
                        Instructions: {order.special_instructions}
                      </p>
                    )}
                  </div>

                  <div className="flex flex-col gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setEditingLabOrder(order);
                        setShowLabOrderForm(true);
                      }}
                      className={`p-2 rounded-lg transition-colors ${
                        theme === 'dark'
                          ? 'hover:bg-blue-900/30 text-blue-400'
                          : 'hover:bg-blue-50 text-blue-600'
                      }`}
                      title="Edit Lab Order"
                    >
                      <Edit className="w-5 h-5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeletingLabOrder(order)}
                      className={`p-2 rounded-lg transition-colors ${
                        theme === 'dark'
                          ? 'hover:bg-red-900/30 text-red-400'
                          : 'hover:bg-red-50 text-red-600'
                      }`}
                      title="Cancel Lab Order"
                    >
                      <Trash2 className="w-5 h-5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => printLabOrder(order)}
                      className={`p-2 rounded-lg transition-colors ${
                        theme === 'dark'
                          ? 'hover:bg-green-900/30 text-green-400'
                          : 'hover:bg-green-50 text-green-600'
                      }`}
                      title="Print Lab Order"
                    >
                      <Printer className="w-5 h-5" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
      </div>
    );
  };

  const renderAppointments = () => (
    <div className="space-y-4">
      <div className="flex items-center justify-between mb-4">
        <h3 className={`text-xl font-bold ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>
          Appointments
        </h3>
        <div className="flex items-center gap-2">
        {/* No-show risk from this patient's history; staff decide what to do */}
        {user?.role !== 'patient' && (
          <AIAssistButton featureKey="no_show_prediction" theme={theme} patientId={patientData.id || null}
            entityType="patient" entityId={patientData.id || null}
            labelKey="aiNoShowRisk" label="No-show risk"
            getInput={() => summariseChart({ appointments })} />
        )}
        <button
          onClick={() => setShowAppointmentForm(true)}
          className="flex items-center gap-2 px-4 py-2 bg-gradient-to-r from-purple-600 to-pink-600 hover:from-purple-700 hover:to-pink-700 text-white rounded-lg transition-all shadow-md hover:shadow-lg font-medium"
        >
          <Plus className="w-4 h-4" />
          New Appointment
        </button>
        </div>
      </div>
      {appointments.length === 0 ? (
        <div className={`text-center py-12 rounded-xl border ${theme === 'dark' ? 'border-slate-700' : 'border-gray-300'}`}>
          <Calendar className={`w-12 h-12 mx-auto mb-4 ${theme === 'dark' ? 'text-slate-600' : 'text-gray-400'}`} />
          <p className={`${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>No appointments found</p>
        </div>
      ) : (
        <div className="space-y-4">
          {appointments.map((appt) => (
            <div
              key={appt.id}
              className={`p-4 rounded-xl border ${theme === 'dark' ? 'bg-slate-800/50 border-slate-700' : 'bg-white border-gray-300'}`}
            >
              <div className="flex justify-between items-start">
                <div>
                  <h4 className={`font-semibold ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>
                    {appt.type || 'Appointment'}
                  </h4>
                  <div className={`flex items-center gap-2 mt-1 text-sm ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>
                    <Clock className="w-4 h-4" />
                    <span>{formatDate(appt.start_time)} at {formatTime(appt.start_time)}</span>
                  </div>
                  {appt.reason && (
                    <p className={`text-sm mt-2 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>
                      {appt.reason}
                    </p>
                  )}
                  {/* Meeting URL badge — visible to providers and patients */}
                  {appt.meeting_url && (isProvider(user) || isPatient(user)) && (
                    <div className="flex items-center gap-2 mt-2">
                      <a
                        href={appt.meeting_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className={`inline-flex items-center gap-1 px-3 py-1 rounded-full text-xs font-medium transition-colors ${
                          theme === 'dark'
                            ? 'bg-cyan-500/20 text-cyan-700 dark:text-cyan-400 hover:bg-cyan-500/30'
                            : 'bg-cyan-100 text-cyan-700 hover:bg-cyan-200'
                        }`}
                      >
                        <Video className="w-3 h-3" />
                        Join Meeting
                      </a>
                    </div>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  {!['completed', 'cancelled', 'canceled'].includes((appt.status || '').toLowerCase()) &&
                    (appt.type || appt.appointment_type || '').toLowerCase() === 'telehealth' &&
                    (isProvider(user) || isPatient(user)) && (
                    <button
                      onClick={() => handleStartTelehealth(appt)}
                      disabled={telehealthLoading}
                      className={`p-2 rounded-lg transition-colors ${
                        theme === 'dark'
                          ? 'hover:bg-cyan-500/20 text-cyan-400'
                          : 'hover:bg-cyan-100 text-cyan-600'
                      } disabled:opacity-50`}
                      title="Start Telehealth Session"
                    >
                      <Video className="w-4 h-4" />
                    </button>
                  )}
                  <span className={`px-3 py-1 rounded-full text-xs font-medium ${
                    (appt.status || '').toLowerCase() === 'completed'
                      ? 'bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400'
                      : ['cancelled', 'canceled'].includes((appt.status || '').toLowerCase())
                      ? 'bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400'
                      : 'bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400'
                  }`}>
                    {appt.status}
                  </span>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );

  if (loading) {
    return (
      <div className={`flex items-center justify-center ${embedded ? 'py-16' : 'min-h-screen'}`}>
        <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-blue-500"></div>
      </div>
    );
  }

  // Embedded, the chart sits inside a row that already names the patient and
  // supplies its own frame, so it drops the page chrome and the centring rail.
  const frame = embedded ? '' : 'max-w-7xl mx-auto px-6';
  const canStartTelehealth = isProvider(user) || isPatient(user);

  return (
    <div className={embedded ? '' : `min-h-screen ${theme === 'dark' ? 'bg-slate-900' : 'bg-gray-50'}`}>
      {(!embedded || canStartTelehealth) && (
        <div className={`border-b ${theme === 'dark' ? 'bg-slate-800 border-slate-700' : 'bg-white border-gray-200'}`}>
          <div className={`${frame} py-4`}>
            <div className={`flex items-center ${embedded ? 'justify-end' : 'justify-between'}`}>
              {!embedded && (
                <div>
                  <h1 className={`text-2xl font-bold ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>
                    {patientData.first_name} {patientData.last_name}
                  </h1>
                  <p className={`text-sm ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>
                    Patient History
                  </p>
                </div>
              )}
              {canStartTelehealth && (
                <button
                  onClick={() => handleStartTelehealth()}
                  disabled={telehealthLoading}
                  className="flex items-center gap-2 px-4 py-2 bg-gradient-to-r from-cyan-700 to-blue-600 hover:from-cyan-800 hover:to-blue-700 disabled:opacity-50 disabled:cursor-not-allowed text-white rounded-lg transition-all shadow-md hover:shadow-lg font-medium"
                  title="Start Telehealth Session"
                >
                  {telehealthLoading ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Video className="w-4 h-4" />
                  )}
                  {telehealthLoading ? 'Starting...' : 'Start Telehealth Session'}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Tab Navigation */}
      <div className={`border-b ${theme === 'dark' ? 'bg-slate-800 border-slate-700' : 'bg-white border-gray-200'}`}>
        <div className={frame}>
          <div className="flex gap-1 overflow-x-auto">
            {[
              { id: 'overview', label: 'Patient Chart', icon: Heart, count: null },
              { id: 'diagnoses', label: 'Diagnoses', icon: Activity, count: diagnoses.length },
              { id: 'prescriptions', label: 'Prescriptions', icon: Pill, count: prescriptions.length },
              { id: 'labOrders', label: 'Lab Orders', icon: Microscope, count: labOrders.length },
              { id: 'appointments', label: 'Appointments', icon: Calendar, count: appointments.length },
              { id: 'records', label: 'Records', icon: FileText, count: medicalRecords.length },
              // Staff only: the patient sees their own notes in the portal.
              ...(user?.role !== 'patient' ? [{ id: 'sickNotes', label: 'Sick Notes', icon: FileText, count: null }] : []),
              ...(isStaff && clinical.dentalChart ? [{ id: 'dental', label: 'Dental Chart', icon: Smile, count: null }] : []),
              ...(isStaff && clinical.dentalChart ? [{ id: 'perio', label: 'Gum Chart', icon: Smile, count: null }] : []),
              ...(isStaff && clinical.bodyChart ? [{ id: 'bodyChart', label: 'Body Chart', icon: PersonStanding, count: null }] : []),
              ...(isStaff && clinical.outcomeMeasures ? [{ id: 'outcomes', label: 'Outcome Measures', icon: LineChart, count: null }] : []),
              ...(isStaff && clinician && clinical.psychotherapyNotes ? [{ id: 'psychNotes', label: 'Psychotherapy Notes', icon: Lock, count: null }] : []),
              ...(isStaff && clinical.mealPlans ? [{ id: 'mealPlans', label: 'Meal Plans', icon: Apple, count: null }] : []),
              ...(isStaff && clinical.imaging ? [{ id: 'imaging', label: 'Imaging', icon: ScanLine, count: null }] : []),
              ...(isStaff && clinical.medicationMonitoring ? [{ id: 'monitoring', label: 'Monitoring', icon: BellRing, count: null }] : []),
              ...(isStaff && clinical.homeopathy ? [{ id: 'remedies', label: 'Remedies', icon: Leaf, count: null }] : []),
              ...(isStaff && clinical.herbalFormulas ? [{ id: 'herbal', label: 'Herbal formulas', icon: Sprout, count: null }] : []),
              ...(isStaff ? [{ id: 'membership', label: 'Membership', icon: BadgeCheck, count: null }] : []),
              ...(isStaff ? [{ id: 'insurance', label: 'Insurance', icon: BadgeCheck, count: null }] : []),
              ...(isStaff ? [{ id: 'part2', label: '42 CFR Part 2', icon: Lock, count: null }] : [])
            ].map(tab => {
              const Icon = tab.icon;
              return (
                <button
                  key={tab.id}
                  onClick={() => setActiveTab(tab.id)}
                  className={`flex items-center gap-2 px-4 py-3 border-b-2 shrink-0 whitespace-nowrap transition-colors ${
                    activeTab === tab.id
                      ? theme === 'dark'
                        ? 'border-blue-500 text-blue-400'
                        : 'border-blue-500 text-blue-600'
                      : theme === 'dark'
                        ? 'border-transparent text-slate-400 hover:text-slate-300'
                        : 'border-transparent text-gray-600 hover:text-gray-900'
                  }`}
                >
                  <Icon className="w-4 h-4" />
                  <span className="font-medium">{tab.label}</span>
                  {tab.count !== null && (
                    <span className={`ml-1 px-2 py-0.5 rounded-full text-xs font-medium ${
                      activeTab === tab.id
                        ? theme === 'dark'
                          ? 'bg-blue-500/20 text-blue-300'
                          : 'bg-blue-100 text-blue-700'
                        : theme === 'dark'
                          ? 'bg-slate-700 text-slate-300'
                          : 'bg-gray-200 text-gray-700'
                    }`}>
                      {tab.count}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Inline Forms Area - Between tabs and content */}
      <div className={`${frame} py-6`}>
        {/* Appointment Form - shown when adding new appointment.
            `patients` is the full list, not just this one: `patient` is the DEFAULT
            selection and the booking can still be reassigned. Passing only [patientData]
            left the dropdown with nothing to change to. */}
        {showAppointmentForm && (
          <div className={`mb-6 p-6 rounded-xl border ${theme === 'dark' ? 'bg-slate-800/30 border-slate-700' : 'bg-white border-gray-300'}`}>
            <NewAppointmentForm
              theme={theme}
              api={api}
              patients={patients.length ? patients : [patientData]}
              patient={patientData}
              users={providers}
              user={user}
              onClose={() => setShowAppointmentForm(false)}
              onSuccess={() => {
                setShowAppointmentForm(false);
                addNotification('success', 'Appointment scheduled successfully');
                fetchPatientHistory();
              }}
              addNotification={addNotification}
              t={{}}
            />
          </div>
        )}

        {/* Medical Record Upload Form - shown when uploading records */}
        {showRecordUploadForm && (
          <div className={`mb-6 p-6 rounded-xl border ${theme === 'dark' ? 'bg-slate-800/30 border-slate-700' : 'bg-white border-gray-300'}`}>
            <MedicalRecordUploadForm
              patientId={patientData.id}
              theme={theme}
              providers={providers}
              onSuccess={() => {
                setShowRecordUploadForm(false);
                addNotification('success', 'Medical record uploaded successfully');
                fetchPatientHistory();
              }}
              onCancel={() => setShowRecordUploadForm(false)}
            />
          </div>
        )}

        {/* Health Metrics Form - shown when editing health metrics from Patient Chart tab */}
        {activeTab === 'overview' && showHealthMetricsForm && (
          <div className={`mb-6 p-6 rounded-xl border-2 ${theme === 'dark' ? 'bg-slate-800/30 border-slate-600' : 'bg-white border-gray-400'}`}>
            <PatientHealthMetricsForm
              theme={theme}
              api={api}
              patient={patientData}
              onClose={() => setShowHealthMetricsForm(false)}
              onSuccess={() => {
                setShowHealthMetricsForm(false);
                fetchPatientHistory();
              }}
              addNotification={addNotification}
            />
          </div>
        )}

        {/* Diagnosis Form - shown when adding/editing diagnosis in Diagnoses tab */}
        {activeTab === 'diagnoses' && showDiagnosisForm && (
          <div className={`mb-6 p-6 rounded-xl border-2 ${theme === 'dark' ? 'bg-slate-800/30 border-slate-600' : 'bg-white border-gray-400'}`}>
            <DiagnosisForm
              theme={theme}
              api={api}
              patient={patientData}
              patients={patients}
              providers={providers}
              user={user}
              editDiagnosis={editingDiagnosis}
              onClose={() => {
                setShowDiagnosisForm(false);
                setEditingDiagnosis(null);
              }}
              onSuccess={() => {
                setShowDiagnosisForm(false);
                setEditingDiagnosis(null);
                addNotification('success', editingDiagnosis ? 'Diagnosis updated successfully' : 'Diagnosis created successfully');
                fetchPatientHistory();
              }}
              addNotification={addNotification}
            />
          </div>
        )}

        {/* Lab Order Form - shown when adding/editing lab order in Lab Orders tab */}
        {activeTab === 'labOrders' && showLabOrderForm && (
          <div className={`mb-6 p-6 rounded-xl border-2 ${theme === 'dark' ? 'bg-slate-800/30 border-slate-600' : 'bg-white border-gray-400'}`}>
            <NewLabOrderForm
              theme={theme}
              api={api}
              patient={patientData}
              patients={patients}
              providers={providers}
              user={user}
              editLabOrder={editingLabOrder}
              onClose={() => {
                setShowLabOrderForm(false);
                setEditingLabOrder(null);
              }}
              onSuccess={() => {
                setShowLabOrderForm(false);
                setEditingLabOrder(null);
                addNotification('success', editingLabOrder ? 'Lab order updated successfully' : 'Lab order created successfully');
                fetchPatientHistory();
              }}
              addNotification={addNotification}
              t={{}}
              createDiagnosisOption={false}
            />
          </div>
        )}

        {/* Prescription Form - shown when adding/editing prescription in Prescriptions tab */}
        {activeTab === 'prescriptions' && showPrescriptionForm && (
          <div className={`mb-6 p-6 rounded-xl border ${theme === 'dark' ? 'bg-slate-800/30 border-slate-700' : 'bg-white border-gray-300'}`}>
            <EPrescribeModal
              theme={theme}
              api={api}
              patient={patientData}
              provider={user}
              prescription={editingPrescription}
              inline={true}
              onClose={() => {
                setShowPrescriptionForm(false);
                setEditingPrescription(null);
              }}
              onSuccess={() => {
                setShowPrescriptionForm(false);
                setEditingPrescription(null);
                addNotification('success', editingPrescription ? 'Prescription updated successfully' : 'Prescription created successfully');
                fetchPatientHistory();
              }}
              addNotification={addNotification}
            />
          </div>
        )}

        {/* Content Area - Based on Active Tab */}
        {activeTab === 'overview' && renderPatientChart()}
        {activeTab === 'diagnoses' && renderDiagnoses()}
        {activeTab === 'prescriptions' && renderPrescriptions()}
        {activeTab === 'labOrders' && renderLabOrders()}
        {activeTab === 'appointments' && renderAppointments()}
        {activeTab === 'records' && renderRecords()}
        {activeTab === 'dental' && isStaff && (patientData?.id || patient?.id) && (
          <DentalChartPanel patientId={patientData?.id || patient?.id} theme={theme} addNotification={addNotification} />
        )}
        {activeTab === 'perio' && isStaff && (patientData?.id || patient?.id) && (
          <GumChartPanel patientId={patientData?.id || patient?.id} theme={theme} addNotification={addNotification} />
        )}
        {activeTab === 'bodyChart' && isStaff && (patientData?.id || patient?.id) && (
          <BodyChartPanel patientId={patientData?.id || patient?.id} theme={theme} addNotification={addNotification} />
        )}
        {activeTab === 'outcomes' && isStaff && (patientData?.id || patient?.id) && (
          <OutcomeMeasuresPanel patientId={patientData?.id || patient?.id} theme={theme} />
        )}
        {activeTab === 'mealPlans' && isStaff && (patientData?.id || patient?.id) && (
          <MealPlansPanel patientId={patientData?.id || patient?.id} theme={theme} addNotification={addNotification} />
        )}
        {activeTab === 'imaging' && isStaff && clinical.imaging && (patientData?.id || patient?.id) && (
          <ImagingPanel patientId={patientData?.id || patient?.id} theme={theme} addNotification={addNotification} dental={!!clinical.dentalChart} />
        )}
        {activeTab === 'monitoring' && isStaff && clinical.medicationMonitoring && (patientData?.id || patient?.id) && (
          <MedMonitoringPanel patientId={patientData?.id || patient?.id} theme={theme} addNotification={addNotification} />
        )}
        {activeTab === 'remedies' && isStaff && clinical.homeopathy && (patientData?.id || patient?.id) && (
          <RemediesPanel patientId={patientData?.id || patient?.id} theme={theme} addNotification={addNotification} />
        )}
        {activeTab === 'herbal' && isStaff && clinical.herbalFormulas && (patientData?.id || patient?.id) && (
          <HerbalFormulasPanel patientId={patientData?.id || patient?.id} theme={theme} addNotification={addNotification} />
        )}
        {activeTab === 'membership' && isStaff && (patientData?.id || patient?.id) && (
          <MembershipPanel patientId={patientData?.id || patient?.id} theme={theme} addNotification={addNotification} />
        )}
        {activeTab === 'insurance' && isStaff && (patientData?.id || patient?.id) && (
          <InsuranceDetailsPanel patientId={patientData?.id || patient?.id} theme={theme} addNotification={addNotification} />
        )}
        {activeTab === 'part2' && isStaff && (patientData?.id || patient?.id) && (
          <Part2Panel patientId={patientData?.id || patient?.id} theme={theme} addNotification={addNotification} role={user?.role} />
        )}
        {activeTab === 'psychNotes' && isStaff && clinician && (patientData?.id || patient?.id) && (
          <PsychotherapyNotesPanel patientId={patientData?.id || patient?.id} theme={theme} addNotification={addNotification} />
        )}
        {activeTab === 'sickNotes' && user?.role !== 'patient' && (patientData?.id || patient?.id) && (
          <SickNotesPanel patientId={patientData?.id || patient?.id} theme={theme} api={api} addNotification={addNotification} />
        )}
      </div>

      {/* Modals */}
      {showEPrescribeModal && (
        <EPrescribeModal
          theme={theme}
          patient={patientData}
          provider={user}
          api={api}
          prescription={editingPrescription}
          onClose={() => {
            setShowEPrescribeModal(false);
            setEditingPrescription(null);
          }}
          onSuccess={() => {
            setShowEPrescribeModal(false);
            setEditingPrescription(null);
            addNotification('success', editingPrescription ? 'Prescription updated successfully' : 'Prescription created successfully');
            fetchPatientHistory();
          }}
          addNotification={addNotification}
        />
      )}

      {/* Delete Lab Order Confirmation */}
      <ConfirmationModal
        theme={theme}
        isOpen={!!deletingLabOrder}
        onClose={() => setDeletingLabOrder(null)}
        onConfirm={handleDeleteLabOrder}
        title="Cancel Lab Order"
        message="Are you sure you want to cancel this lab order? This action cannot be undone."
        type="danger"
        confirmText="Cancel Order"
        cancelText="Keep Order"
      />

      {/* Delete Prescription Confirmation */}
      <ConfirmationModal
        theme={theme}
        isOpen={!!deletingPrescription}
        onClose={() => setDeletingPrescription(null)}
        onConfirm={handleDeletePrescription}
        title="Delete Prescription"
        message="Are you sure you want to delete this prescription? This action cannot be undone."
        type="danger"
        confirmText="Delete"
        cancelText="Cancel"
      />

      {/* Delete Diagnosis Confirmation */}
      <ConfirmationModal
        theme={theme}
        isOpen={!!deletingDiagnosis}
        onClose={() => setDeletingDiagnosis(null)}
        onConfirm={handleDeleteDiagnosis}
        title="Delete Diagnosis"
        message="Are you sure you want to delete this diagnosis? This action cannot be undone."
        type="danger"
        confirmText="Delete"
        cancelText="Cancel"
      />
    </div>
  );
};

export default PatientHistoryView;
