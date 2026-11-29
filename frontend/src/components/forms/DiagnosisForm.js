import React, { useState, useEffect, useCallback, useMemo } from 'react';
import AIAssistButton from '../integrations/AIAssistButton';
import { extractSoap, toPlainText } from '../integrations/markdown';

import { Activity, X, Save, FileText, Pill, Microscope, Plus, Trash2, ClipboardList, ChevronDown, ChevronUp } from 'lucide-react';
import { FORM_TEMPLATES } from '../../data/formTemplates';
import MedicalCodeMultiSelect from './MedicalCodeMultiSelect';
import LabCPTMultiSelect from './LabCPTMultiSelect';
import ThemedSelect from './ThemedSelect';
import ResultRecipientsMultiSelect from './ResultRecipientsMultiSelect';
import ConfirmationModal from '../modals/ConfirmationModal';
import EPrescribeModal from '../modals/ePrescribeModal';
import { useAudit } from '../../hooks/useAudit';
import { getTranslations } from '../../config/translations';
import { useOptionalApp } from '../../context/AppContext';

const EMPTY_T = {};
const useT = () => getTranslations(useOptionalApp()?.language || 'en');

// Add AI-suggested codes the reviewer ticked, skipping any already on the form.
const mergeCodes = (existing = [], incoming = []) => {
  const have = new Set(existing.map((c) => String(c.code).toUpperCase()));
  return [...existing, ...incoming.filter((c) => !have.has(String(c.code).toUpperCase()))];
};

const DiagnosisForm = ({
  theme,
  api,
  patient, // Optional - if provided, patient dropdown will be pre-selected
  patients = [], // List of all patients for dropdown
  providers = [],
  user, // Logged-in user
  onClose,
  onSuccess,
  onPrescribe, // Optional callback to open prescription modal
  addNotification,
  t: tProp = EMPTY_T,
  editDiagnosis = null, // If provided, we're editing an existing diagnosis
  allowPatientSelection = false // If true, show patient dropdown; if false, show patient name as label
}) => {
  const contextT = useT();
  const t = useMemo(() => ({ ...contextT, ...tProp }), [contextT, tProp]);
  const PRIORITY_LABELS = {
    routine: t.labOrderRoutine || 'Routine',
    urgent: t.labOrderUrgent || 'Urgent',
    stat: t.labOrderStat || 'STAT'
  };
  const CLASS_LABELS = {
    'clinic-collect': t.labOrderClinicCollect || 'Clinic Collect',
    'lab-collect': t.labOrderLabCollect || 'Lab Collect'
  };
  const ORDER_STATUS_LABELS = {
    completed: t.completed || 'Completed',
    pending: t.pending || 'Pending'
  };
  const RECIPIENT_TYPE_LABELS = {
    doctor: t.dxFormRecipientDoctor || 'doctor',
    staff: t.dxFormRecipientStaff || 'staff',
    patient: t.dxFormRecipientPatient || 'patient'
  };
  const [formData, setFormData] = useState({
    patientId: patient?.id || '',
    providerId: user?.id || '', // Default to logged-in user
    icdCodes: [],
    cptCodes: [],
    medications: [], // Selected medications for automatic prescription creation
    labOrders: [], // Lab tests to order: [{cptCodes, laboratoryId, priority, instructions, status, statusDate, frequency, class, recipient}]
    diagnosisName: '',
    severity: 'Moderate',
    status: 'Active',
    diagnosedDate: new Date().toISOString().split('T')[0],
    soapNotes: ''
  });
  const [laboratories, setLaboratories] = useState([]);
  const [, setLoadingLaboratories] = useState(true);
  const [showConfirmation, setShowConfirmation] = useState(false);
  const [showSuccessConfirmation, setShowSuccessConfirmation] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [savedDiagnosisResult, setSavedDiagnosisResult] = useState(null);
  const [linkedPrescriptions, setLinkedPrescriptions] = useState([]);
  const [linkedLabOrders, setLinkedLabOrders] = useState([]);
  const [, setPendingSubmit] = useState(null);

  // Medication search state
  const [medicationSearchQuery] = useState('');
  const [, setSearchMedications] = useState([]);
  const [, setLoadingMedications] = useState(false);

  // ePrescribe modal state
  const [showEPrescribeForm, setShowEPrescribeForm] = useState(false);
  const [preSelectedMedication, setPreSelectedMedication] = useState(null);
  // Medications an accepted AI draft suggested; each opens in ePrescribe when the
  // prescriber chooses to prescribe it. Nothing is prescribed automatically.
  const [aiMedSuggestions, setAiMedSuggestions] = useState([]);

  // Optional forms to assign to patient
  const [showFormsSection, setShowFormsSection] = useState(false);
  const [selectedDiagnosisForms, setSelectedDiagnosisForms] = useState([]);
  const DIAGNOSIS_FORM_OPTIONS = FORM_TEMPLATES.filter(tpl =>
    ['clinical', 'medical', 'consent'].includes(tpl.category_slug)
  ).slice(0, 12);

  // AUDIT LOGGING: Initialize audit hook
  const { logFormView, logCreate, logUpdate, logError, startAction } = useAudit();

  // AUDIT LOGGING: Log form view when component mounts
  useEffect(() => {
    startAction(); // Start timing for duration tracking
    logFormView('DiagnosisForm', {
      module: 'EHR',
      patient_id: patient?.id || formData.patientId,
      metadata: {
        mode: editDiagnosis ? 'edit' : 'create',
        diagnosis_id: editDiagnosis?.id,
      },
    });
  }, [editDiagnosis, formData.patientId, logFormView, patient?.id, startAction]); // Only log once on mount

  // Load laboratories on mount
  useEffect(() => {
    const loadLaboratories = async () => {
      try {
        const labs = await api.getLaboratories(true); // Only active laboratories
        setLaboratories(Array.isArray(labs) ? labs : []);
      } catch (error) {
        console.error('Error loading laboratories:', error);
      } finally {
        setLoadingLaboratories(false);
      }
    };
    loadLaboratories();
  }, [api]);

  // If editing, populate form with existing diagnosis data
  useEffect(() => {
    const loadCodesFromDiagnosis = async () => {
      if (editDiagnosis) {
        // Start with basic form data
        const newFormData = {
          patientId: editDiagnosis.patientId || patient?.id || '',
          providerId: editDiagnosis.providerId || user?.id || '',
          icdCodes: [],
          cptCodes: [],
          medications: [], // Initialize for edit mode
          labOrders: [], // Initialize for edit mode
          diagnosisName: editDiagnosis.diagnosisName || '',
          severity: editDiagnosis.severity || 'Moderate',
          status: editDiagnosis.status || 'Active',
          diagnosedDate: editDiagnosis.diagnosedDate || new Date().toISOString().split('T')[0],
          soapNotes: editDiagnosis.soapNotes || ''
        };

        // Parse and load ICD codes from comma-separated diagnosisCode string
        if (editDiagnosis.diagnosisCode && typeof editDiagnosis.diagnosisCode === 'string') {
          const icdCodeStrings = editDiagnosis.diagnosisCode.split(',').map(c => c.trim()).filter(Boolean);

          // Fetch full code objects for each ICD code
          const icdCodePromises = icdCodeStrings.map(async (codeStr) => {
            try {
              const codeData = await api.getMedicalCodeByCode(codeStr);
              return codeData;
            } catch (err) {
              console.warn(`Could not load ICD code ${codeStr}:`, err);
              return null;
            }
          });

          const icdCodesData = await Promise.all(icdCodePromises);
          newFormData.icdCodes = icdCodesData.filter(Boolean);
        }

        setFormData(newFormData);

        // Load linked prescriptions for this diagnosis
        if (editDiagnosis.id) {
          try {
            const prescriptions = await api.getPrescriptionsByDiagnosisId?.(editDiagnosis.id);
            if (prescriptions && prescriptions.length > 0) {
              setLinkedPrescriptions(prescriptions);
            }
          } catch (err) {
            console.log('Could not load linked prescriptions:', err);
          }
        }

        // Load linked lab orders for this diagnosis (by matching patient and diagnosis codes)
        if (editDiagnosis.id && editDiagnosis.patientId) {
          try {
            const labOrders = await api.getLabOrders?.({ patient_id: editDiagnosis.patientId });
            if (labOrders && labOrders.length > 0) {
              // Filter lab orders that contain any of the diagnosis codes from this diagnosis
              const diagnosisCodesList = editDiagnosis.diagnosisCode
                ? editDiagnosis.diagnosisCode.split(',').map(c => c.trim()).filter(Boolean)
                : [];

              // If we have diagnosis codes, filter by matching codes; otherwise show all patient's lab orders
              if (diagnosisCodesList.length > 0) {
                const relatedLabOrders = labOrders.filter(order => {
                  const orderDiagCodes = order.diagnosis_codes
                    ? (typeof order.diagnosis_codes === 'string' ? JSON.parse(order.diagnosis_codes) : order.diagnosis_codes)
                    : [];
                  return orderDiagCodes.some(code => diagnosisCodesList.includes(code));
                });
                setLinkedLabOrders(relatedLabOrders);
              } else {
                // No diagnosis codes yet, show all lab orders for this patient
                setLinkedLabOrders(labOrders);
              }
            }
          } catch (err) {
            console.log('Could not load linked lab orders:', err);
          }
        }
      } else if (user?.id) {
        // Default provider to logged-in user for new diagnoses
        setFormData(prev => ({ ...prev, providerId: user.id }));
      }
    };

    loadCodesFromDiagnosis();
  }, [editDiagnosis, patient, user, api]);

  // ESC key handler
  useEffect(() => {
    const handleEsc = (e) => {
      if (e.key === 'Escape') {
        e.stopImmediatePropagation();
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', handleEsc, true);
    return () => window.removeEventListener('keydown', handleEsc, true);
  }, [onClose]);

  // Search medications - wrapped in useCallback to prevent unnecessary re-renders
  const handleSearchMedications = useCallback(async () => {
    if (!medicationSearchQuery || medicationSearchQuery.length < 2) {
      return;
    }

    setLoadingMedications(true);
    setSearchMedications([]); // Clear previous results

    try {
      const data = await api.searchMedications(medicationSearchQuery, null, null, 50);

      if (data && Array.isArray(data)) {
        setSearchMedications(data);
      } else {
        setSearchMedications([]);
        addNotification('alert', t.dxFormInvalidData || 'Received invalid data format from server');
      }
    } catch (error) {
      console.error('Error searching medications:', error);

      // Check for specific error types
      if (error.message && error.message.includes('501')) {
        // See the note in ePrescribeModal: the migration number means nothing to a
        // clinician and reads as a broken product.
        addNotification('alert', t.dxFormSearchUnavailable || 'Medication search is not available yet. Please contact your administrator.');
      } else if (error.message && error.message.includes('Failed to fetch')) {
        addNotification('alert', t.dxFormCannotConnect || 'Cannot connect to server. Please check if the backend is running.');
      } else if (error.message && error.message.includes('404')) {
        addNotification('alert', t.dxFormSearchNotFound || 'Medication search endpoint not found. Migration 015 may not be installed.');
      } else if (error.message && error.message.includes('500')) {
        addNotification('alert', t.dxFormServerError || 'Server error while searching medications. Check console for details.');
      } else {
        addNotification('alert', (t.dxFormSearchFailed || 'Failed to search medications: {message}').replace('{message}', error.message));
      }

      setSearchMedications([]);
    } finally {
      setLoadingMedications(false);
    }
  }, [medicationSearchQuery, api, addNotification, t]);

  // Auto-search as user types (debounced)
  useEffect(() => {
    if (!medicationSearchQuery || medicationSearchQuery.length < 2) {
      setSearchMedications([]);
      return;
    }

    const timeoutId = setTimeout(() => {
      handleSearchMedications();
    }, 300); // 300ms debounce

    return () => clearTimeout(timeoutId);
  }, [medicationSearchQuery, handleSearchMedications]);



  const handleSubmit = async (e) => {
    e.preventDefault();

    // Validation
    if (!formData.diagnosisName && formData.icdCodes.length === 0) {
      addNotification('alert', t.dxFormNameOrCodeRequired || 'Please provide either a diagnosis name or select at least one ICD code.');
      return;
    }

    if (!formData.patientId) {
      addNotification('alert', t.dxFormPatientRequired || 'Patient information is required.');
      return;
    }

    if (formData.labOrders.some((o) => !o.laboratoryId)) {
      addNotification('alert', t.dxChooseLabForOrders || 'Choose a laboratory for each lab order.');
      return;
    }

    // Show confirmation before submitting
    setPendingSubmit(e);
    setShowConfirmation(true);
  };

  const handleActualSubmit = async () => {
    setIsSubmitting(true);

    // Prepare diagnosis data - store codes as comma-separated string for backward compatibility
    const diagnosisData = {
      patientId: formData.patientId,
      providerId: formData.providerId || null,
      appointmentId: null,
      diagnosisCode: formData.icdCodes.length > 0 ? formData.icdCodes.map(c => c.code).join(', ') : null,
      diagnosisName: formData.diagnosisName || (formData.icdCodes.length > 0 ? formData.icdCodes[0].description : ''),
      severity: formData.severity,
      status: formData.status,
      diagnosedDate: formData.diagnosedDate,
      soapNotes: formData.soapNotes || null,
      // Store additional metadata in notes for full details
      metadata: {
        icdCodes: formData.icdCodes,
        cptCodes: formData.cptCodes
      }
    };

    try {
      let result;
      if (editDiagnosis) {
        // Update existing diagnosis
        result = await api.updateDiagnosis(editDiagnosis.id, diagnosisData);
      } else {
        // Create new diagnosis
        result = await api.createDiagnosis(diagnosisData);
      }

      // Find patient name from patients array or use provided patient
      const selectedPatient = patients.find(p => String(p.id) === String(formData.patientId)) || patient;
      const patientName = selectedPatient ? `${selectedPatient.first_name || selectedPatient.firstName || ''} ${selectedPatient.last_name || selectedPatient.lastName || ''}`.trim() : (t.labOrderPatientLower || 'patient');
      await addNotification('diagnosis', (editDiagnosis ? (t.dxFormUpdatedFor || 'Diagnosis updated for {patient}') : (t.dxFormCreatedFor || 'Diagnosis created for {patient}')).replace('{patient}', patientName));

      // Auto-create prescriptions for selected medications
      const createdPrescriptions = [];
      if (formData.medications && formData.medications.length > 0 && !editDiagnosis) {
        for (const medication of formData.medications) {
          try {
            const prescriptionData = {
              patient_id: formData.patientId,
              provider_id: formData.providerId,
              medication_name: medication.drug_name || medication.brand_name,
              dosage: medication.strength || '',
              frequency: 'As directed',
              duration: '30 days',
              quantity: 30,
              refills: 0,
              instructions: `For ${diagnosisData.diagnosisName || 'diagnosis'}`,
              status: 'Active',
              diagnosis_id: result.id, // Link to diagnosis
              ndc_code: medication.ndc_code
            };
            const prescription = await api.createPrescription(prescriptionData);
            createdPrescriptions.push(prescription);
          } catch (err) {
            console.error('Error creating prescription for medication:', medication.drug_name, err);
          }
        }

        if (createdPrescriptions.length > 0) {
          await addNotification('success', (t.dxFormPrescriptionsCreated || 'Created {count} prescription(s) from selected medications').replace('{count}', createdPrescriptions.length));
        }
      }

      // Auto-create lab orders if specified
      const createdLabOrders = [];
      if (formData.labOrders && formData.labOrders.length > 0 && !editDiagnosis) {
        for (const labOrder of formData.labOrders) {
          try {
            // Convert recipients array to JSON
            const recipientIds = labOrder.recipients && labOrder.recipients.length > 0
              ? labOrder.recipients.map(r => ({ id: r.id, name: r.name, type: r.type }))
              : [];

            const labOrderData = {
              patient_id: formData.patientId,
              provider_id: formData.providerId,
              laboratory_id: labOrder.laboratoryId,
              order_type: 'lab_test',
              priority: labOrder.priority || 'routine',
              diagnosis_codes: formData.icdCodes.map(c => c.code),
              test_codes: labOrder.cptCodes ? labOrder.cptCodes.map(c => c.code) : [],
              clinical_notes: `For ${diagnosisData.diagnosisName || 'diagnosis'}`,
              special_instructions: labOrder.instructions || null,
              order_status: labOrder.status || 'one-time',
              order_status_date: labOrder.statusDate || null,
              frequency: labOrder.frequency || null,
              collection_class: labOrder.class || 'clinic-collect',
              result_recipients: JSON.stringify(recipientIds),
              send_to_vendor: false
            };
            const createdLabOrder = await api.createLabOrder(labOrderData);
            createdLabOrders.push(createdLabOrder);
          } catch (err) {
            console.error('Error creating lab order:', err);
          }
        }

        if (createdLabOrders.length > 0) {
          await addNotification('success', (t.dxFormLabOrdersCreated || 'Created {count} lab order(s)').replace('{count}', createdLabOrders.length));
        }
      }

      // Trigger any selected optional forms for the patient (non-blocking)
      if (selectedDiagnosisForms.length > 0 && formData.patientId) {
        for (const tmpl of selectedDiagnosisForms) {
          api.createFormSubmission({
            // SLUG, not id: these options come from the frontend seed array where `id` is
            // a slug string, not the uuid of a form_templates row. The server resolves it
            // (backend/routes/form-management.js) and pins the version from that row.
            template_slug: tmpl.slug || tmpl.id,
            template_name: tmpl.name,
            patient_id: formData.patientId,
            form_data: {},
            status: 'draft',
            language: 'en',
            metadata: {
              trigger: 'practice_sent',
              template_slug: tmpl.id || tmpl.slug,
              diagnosis_id: result.id
            }
          }).catch(err => console.error('Non-critical: Could not create form submission:', err));
        }
        await addNotification('success', (t.dxFormFormsSent || '{count} form(s) sent to patient').replace('{count}', selectedDiagnosisForms.length));
      }

      // Save result for potential prescription creation
      setSavedDiagnosisResult({ result, selectedPatient, createdPrescriptions });

      // AUDIT LOGGING: Log successful form submission
      if (editDiagnosis) {
        logUpdate(
          'DiagnosisForm',
          {
            ...editDiagnosis,
            diagnosisCode: editDiagnosis.diagnosisCode,
          },
          diagnosisData,
          {
            module: 'EHR',
            resource_id: result.id,
            patient_id: formData.patientId,
            provider_id: formData.providerId,
            metadata: {
              prescriptions_created: createdPrescriptions.length,
              lab_orders_created: createdLabOrders.length,
            },
          }
        );
      } else {
        logCreate('DiagnosisForm', diagnosisData, {
          module: 'EHR',
          resource_id: result.id,
          patient_id: formData.patientId,
          provider_id: formData.providerId,
          metadata: {
            prescriptions_created: createdPrescriptions.length,
            lab_orders_created: createdLabOrders.length,
          },
        });
      }

      // Show success confirmation and auto-close after 2 seconds
      setShowSuccessConfirmation(true);
      setTimeout(() => {
        onSuccess(result);
        onClose();
      }, 2000);
    } catch (err) {
      console.error('Error saving diagnosis:', err);
      const action = editDiagnosis ? 'update' : 'create';

      // AUDIT LOGGING: Log error
      logError('DiagnosisForm', 'form', err.message || `Failed to ${action} diagnosis`, {
        module: 'EHR',
        patient_id: formData.patientId,
        provider_id: formData.providerId,
        metadata: {
          action,
          formData: diagnosisData,
        },
      });

      addNotification('alert', editDiagnosis ? (t.dxFormFailedUpdate || 'Failed to update diagnosis. Please try again.') : (t.dxFormFailedCreate || 'Failed to create diagnosis. Please try again.'));
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <>
      {/* Confirmation before submit */}
      <ConfirmationModal
        theme={theme}
        isOpen={showConfirmation}
        onClose={() => {
          setShowConfirmation(false);
          setPendingSubmit(null);
        }}
        onConfirm={handleActualSubmit}
        title={editDiagnosis ? (t.dxFormUpdateTitle || 'Update Diagnosis') : (t.dxFormCreateTitle || 'Create Diagnosis')}
        message={editDiagnosis ? (t.dxFormConfirmUpdate || 'Are you sure you want to update this diagnosis?') : (t.dxFormConfirmCreate || 'Are you sure you want to create this diagnosis?')}
        type="confirm"
        confirmText={editDiagnosis ? (t.update || 'Update') : (t.create || 'Create')}
        cancelText={t.cancel || 'Cancel'}
      />

      {/* Success confirmation after submit */}
      <ConfirmationModal
        theme={theme}
        isOpen={showSuccessConfirmation}
        onClose={() => setShowSuccessConfirmation(false)}
        onConfirm={() => {
          setShowSuccessConfirmation(false);
          onSuccess(savedDiagnosisResult?.result);
          onClose();
        }}
        title={t.success || 'Success'}
        message={
          editDiagnosis
            ? (t.dxFormUpdatedSuccess || 'Diagnosis has been updated successfully.')
            : (t.dxFormCreatedSuccess || 'Diagnosis has been created successfully.')
        }
        type="success"
        confirmText={t.ok || 'OK'}
        showCancel={false}
      />

      <div className={`h-full flex flex-col ${theme === 'dark' ? 'bg-slate-900' : 'bg-gray-50'}`}>
          {/* Header */}
          <div
            className={`p-6 border-b flex items-center justify-between ${
              theme === 'dark' ? 'bg-slate-900 border-slate-700' : 'bg-white border-gray-300'
            }`}
          >
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 bg-gradient-to-br from-green-500 to-teal-500 rounded-lg flex items-center justify-center">
                <Activity className={`w-5 h-5 ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`} />
              </div>
              <h2 className={`text-2xl font-bold ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>
                {editDiagnosis ? (t.dxFormEditTitle || 'Edit Diagnosis') : (t.newDiagnosis || 'New Diagnosis')}
              </h2>
            </div>
            <button
              onClick={onClose}
              className={`p-2 rounded-lg transition-colors ${
                theme === 'dark' ? 'hover:bg-slate-800' : 'hover:bg-gray-100'
              }`}
            >
              <X className={`w-5 h-5 ${theme === 'dark' ? 'text-gray-400' : 'text-gray-500'}`} />
            </button>
          </div>

          {/* Form */}
          <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-6">
            <div className="space-y-4">
              {/* Patient - Dropdown if allowPatientSelection, otherwise read-only label */}
              <div>
                <label className={`block text-sm font-medium mb-2 ${theme === 'dark' ? 'text-gray-300' : 'text-gray-700'}`}>
                  {t.patient || 'Patient'} {allowPatientSelection && <span className="text-red-500">*</span>}
                </label>
                {allowPatientSelection ? (
                  <ThemedSelect
                    theme={theme}
                    value={formData.patientId}
                    onChange={(e) => setFormData({ ...formData, patientId: e.target.value })}
                    required
                  >
                    <option value="">{t.dxFormSelectPatient || 'Select a patient...'}</option>
                    {patients.map((p) => {
                      const patientName = `${p.first_name || p.firstName || ''} ${p.last_name || p.lastName || ''}`.trim();
                      const mrn = p.mrn || (t.notApplicable || 'N/A');
                      return (
                        <option key={p.id} value={p.id}>
                          {patientName} - MRN: {mrn}
                        </option>
                      );
                    })}
                  </ThemedSelect>
                ) : (
                  <div className={`w-full px-3 py-2 border rounded-lg ${
                    theme === 'dark'
                      ? 'bg-slate-800/50 border-slate-600 text-gray-300'
                      : 'bg-gray-50 border-gray-300 text-gray-700'
                  }`}>
                    {(() => {
                      const selectedPatient = patients.find(p => String(p.id) === String(formData.patientId)) || patient;
                      if (selectedPatient) {
                        const patientName = `${selectedPatient.first_name || selectedPatient.firstName || ''} ${selectedPatient.last_name || selectedPatient.lastName || ''}`.trim();
                        const mrn = selectedPatient.mrn || (t.notApplicable || 'N/A');
                        return `${patientName} - MRN: ${mrn}`;
                      }
                      return t.dxFormNoPatientSelected || 'No patient selected';
                    })()}
                  </div>
                )}
              </div>

              {/* ── Visit details ── */}
              <h3 className={`pt-2 text-xs font-semibold uppercase tracking-wide ${theme === 'dark' ? 'text-slate-400' : 'text-gray-500'}`}>
                {t.dxSectionVisit || 'Visit details'}
              </h3>

              {/* Row: Provider, Date */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {/* Provider (Read-only, shows logged-in user) */}
                <div>
                  <label className={`block text-sm font-medium mb-2 ${theme === 'dark' ? 'text-gray-300' : 'text-gray-700'}`}>
                    {t.provider || 'Provider'}
                  </label>
                  <div className={`w-full px-3 py-2 border rounded-lg ${
                    theme === 'dark'
                      ? 'bg-slate-800/50 border-slate-600 text-gray-300'
                      : 'bg-gray-50 border-gray-300 text-gray-700'
                  }`}>
                    {user ? `${user.first_name || user.firstName || ''} ${user.last_name || user.lastName || ''}`.trim() || (t.dxFormCurrentUser || 'Current User') : (t.notSpecified || 'Not specified')}
                  </div>
                </div>

                {/* Diagnosis Date */}
                <div>
                  <label className={`block text-sm font-medium mb-2 ${theme === 'dark' ? 'text-gray-300' : 'text-gray-700'}`}>
                    {t.dxFormDiagnosisDate || 'Diagnosis Date'}
                  </label>
                  <input
                    type="date"
                    value={formData.diagnosedDate}
                    onChange={(e) => setFormData({ ...formData, diagnosedDate: e.target.value })}
                    className={`w-full px-3 py-2 border rounded-lg outline-none transition-colors ${
                      theme === 'dark'
                        ? 'bg-slate-800 border-slate-600 text-white focus:border-blue-500'
                        : 'bg-white border-gray-300 text-gray-900 focus:border-blue-500'
                    }`}
                  />
                </div>
              </div>

              {/* ── Diagnosis & notes ── */}
              <h3 className={`pt-2 text-xs font-semibold uppercase tracking-wide ${theme === 'dark' ? 'text-slate-400' : 'text-gray-500'}`}>
                {t.dxSectionAssessment || 'Diagnosis & notes'}
              </h3>

              {/* Diagnosis Name */}
              <div>
                <label className={`block text-sm font-medium mb-2 ${theme === 'dark' ? 'text-gray-300' : 'text-gray-700'}`}>
                  {t.dxFormDiagnosisName || 'Diagnosis Name'}
                  {formData.icdCodes.length === 0 && <span className="text-red-500 ml-1">*</span>}
                </label>
                <input
                  type="text"
                  value={formData.diagnosisName}
                  onChange={(e) => setFormData({ ...formData, diagnosisName: e.target.value })}
                  placeholder={t.dxFormNamePlaceholder || 'E.g., Essential Hypertension'}
                  className={`w-full px-3 py-2 border rounded-lg outline-none transition-colors ${
                    theme === 'dark'
                      ? 'bg-slate-800 border-slate-600 text-white placeholder-gray-500 focus:border-blue-500'
                      : 'bg-white border-gray-300 text-gray-900 placeholder-gray-400 focus:border-blue-500'
                  }`}
                />
              </div>

              {/* SOAP Notes */}
              <div>
                <div className="flex items-center justify-between gap-2 mb-2">
                  <label className={`block text-sm font-medium ${theme === 'dark' ? 'text-gray-300' : 'text-gray-700'}`}>
                    <div className="flex items-center gap-2">
                      <FileText className="w-4 h-4" />
                      {t.dxFormSoapNotes || 'SOAP Notes'}
                    </div>
                  </label>
                  {/* AI drafts a SOAP note from the visit text; only on click, inserted only after review */}
                  <AIAssistButton featureKey="ambient_scribe" theme={theme} t={t}
                    patientId={formData.patientId || null} entityType="diagnosis" entityId={editDiagnosis?.id || null}
                    getInput={() => formData.soapNotes || ''}
                    applyTransform={(md) => toPlainText(extractSoap(md) || md)}
                    applyLabelKey="aiUpdateSoap" applyLabel="Update SOAP text"
                    onApply={(text) => setFormData((prev) => ({ ...prev, soapNotes: text }))}
                    onApplyCodes={({ icd, cpt }) => setFormData((prev) => ({
                      ...prev, icdCodes: mergeCodes(prev.icdCodes, icd), cptCodes: mergeCodes(prev.cptCodes, cpt),
                    }))}
                    onApplyMedications={(list) => setAiMedSuggestions((prev) => [
                      ...prev,
                      ...list.filter((m) => !prev.some((p) => p.name.toLowerCase() === m.name.toLowerCase())),
                    ])}
                    onApplyLabTests={(tests) => setFormData((prev) => ({
                      ...prev,
                      labOrders: [
                        ...prev.labOrders,
                        ...tests.map((test) => ({
                          cptCodes: test.match ? [{ code: test.match.code, description: test.match.description || test.name }] : [],
                          // One laboratory on file: use it. Otherwise the user picks.
                          laboratoryId: laboratories.length === 1 ? laboratories[0].id : '',
                          priority: 'routine',
                          instructions: `${t.dxAiSuggestedTest || 'AI-suggested test'}: ${test.name}`,
                          status: 'one-time',
                          statusDate: new Date().toISOString().split('T')[0],
                          frequency: '',
                          class: 'clinic-collect',
                          recipients: [],
                        })),
                      ],
                    }))} />
                </div>
                <textarea
                  value={formData.soapNotes}
                  onChange={(e) => setFormData({ ...formData, soapNotes: e.target.value })}
                  placeholder={[t.dxFormSoapSubjective || "Subjective: Patient's symptoms and complaints", t.dxFormSoapObjective || 'Objective: Measurable findings and observations', t.dxFormSoapAssessment || 'Assessment: Clinical diagnosis and evaluation', t.dxFormSoapPlan || 'Plan: Treatment plan and next steps'].join('\n')}
                  rows={6}
                  className={`w-full px-3 py-2 border rounded-lg outline-none transition-colors font-mono text-sm ${
                    theme === 'dark'
                      ? 'bg-slate-800 border-slate-600 text-white placeholder-gray-500 focus:border-blue-500'
                      : 'bg-white border-gray-300 text-gray-900 placeholder-gray-400 focus:border-blue-500'
                  }`}
                />
              </div>

              {/* Suggest codes sits under the note it reads; the user still picks codes below */}
              <div className="flex flex-wrap items-center gap-2 -mt-1">
                <AIAssistButton featureKey="coding_suggestions" theme={theme} t={t}
                  patientId={formData.patientId || null} entityType="diagnosis" entityId={editDiagnosis?.id || null}
                  labelKey="aiSuggestCodes" label="Suggest codes"
                  getInput={() => [
                    formData.diagnosisName && `Diagnosis: ${formData.diagnosisName}`,
                    formData.soapNotes && `Note:\n${formData.soapNotes}`,
                  ].filter(Boolean).join('\n\n')}
                  onApplyCodes={({ icd, cpt }) => setFormData((prev) => ({
                    ...prev, icdCodes: mergeCodes(prev.icdCodes, icd), cptCodes: mergeCodes(prev.cptCodes, cpt),
                  }))} />
                <span className={`text-xs ${theme === 'dark' ? 'text-slate-500' : 'text-gray-500'}`}>
                  {t.aiSuggestCodesHint || 'Uses the diagnosis name and SOAP note above'}
                </span>
              </div>

              {/* ── Codes & status ── */}
              <h3 className={`pt-2 text-xs font-semibold uppercase tracking-wide ${theme === 'dark' ? 'text-slate-400' : 'text-gray-500'}`}>
                {t.dxSectionCoding || 'Codes & status'}
              </h3>

              {/* ICD Codes */}
              <MedicalCodeMultiSelect
                theme={theme}
                api={api}
                value={formData.icdCodes}
                onChange={(codes) => setFormData({ ...formData, icdCodes: codes })}
                codeType="icd"
                label={t.dxFormIcdCodes || 'ICD-10 Diagnosis Codes'}
                placeholder={t.dxFormSearchIcd || 'Search for ICD codes by code or description...'}
              />

              {/* CPT Codes */}
              <MedicalCodeMultiSelect
                theme={theme}
                api={api}
                value={formData.cptCodes}
                onChange={(codes) => setFormData({ ...formData, cptCodes: codes })}
                codeType="cpt"
                label={t.dxFormCptCodes || 'CPT Procedure Codes'}
                placeholder={t.dxFormSearchCpt || 'Search for CPT codes by code or description...'}
              />

              {/* Row: Severity, Status */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {/* Severity */}
                <div>
                  <label className={`block text-sm font-medium mb-2 ${theme === 'dark' ? 'text-gray-300' : 'text-gray-700'}`}>
                    {t.dxFormSeverity || 'Severity'}
                  </label>
                  <ThemedSelect
                    theme={theme}
                    value={formData.severity}
                    onChange={(e) => setFormData({ ...formData, severity: e.target.value })}
                  >
                    <option value="Mild">{t.dxFormMild || 'Mild'}</option>
                    <option value="Moderate">{t.dxFormModerate || 'Moderate'}</option>
                    <option value="Severe">{t.dxFormSevere || 'Severe'}</option>
                  </ThemedSelect>
                </div>

                {/* Status */}
                <div>
                  <label className={`block text-sm font-medium mb-2 ${theme === 'dark' ? 'text-gray-300' : 'text-gray-700'}`}>
                    {t.status || 'Status'}
                  </label>
                  <ThemedSelect
                    theme={theme}
                    value={formData.status}
                    onChange={(e) => setFormData({ ...formData, status: e.target.value })}
                  >
                    <option value="Active">{t.active || 'Active'}</option>
                    <option value="Resolved">{t.dxFormResolved || 'Resolved'}</option>
                    <option value="Chronic">{t.dxFormChronic || 'Chronic'}</option>
                  </ThemedSelect>
                </div>
              </div>

              {/* ── Orders ── */}
              <h3 className={`pt-2 text-xs font-semibold uppercase tracking-wide ${theme === 'dark' ? 'text-slate-400' : 'text-gray-500'}`}>
                {t.dxSectionOrders || 'Orders'}
              </h3>

              {/* Medications */}
              <div>
                <label className={`block text-sm font-medium mb-2 ${theme === 'dark' ? 'text-gray-300' : 'text-gray-700'}`}>
                  <div className="flex items-center gap-2">
                    <Pill className="w-4 h-4" />
                    {t.dxFormMedicationsLabel || 'Medications (Optional - Will auto-create prescriptions)'}
                  </div>
                </label>

                <div className="space-y-3">
                  {/* ePrescribe Form - shown when user clicks "Add Prescription" */}
                  {showEPrescribeForm && (
                    <div className={`p-4 rounded-lg border ${theme === 'dark' ? 'bg-slate-800/50 border-slate-600' : 'bg-gray-50 border-gray-300'}`}>
                  <EPrescribeModal
                    theme={theme}
                    api={api}
                    patient={patients.find(p => String(p.id) === String(formData.patientId)) || patient}
                    provider={user}
                    initialMedication={preSelectedMedication}
                    inline={true}
                    onClose={() => {
                      setShowEPrescribeForm(false);
                      setPreSelectedMedication(null);
                    }}
                    onSuccess={(prescriptions) => {
                      setShowEPrescribeForm(false);
                      setPreSelectedMedication(null);
                      addNotification('success', (t.dxFormRxCreatedViaEprescribe || '{count} prescription(s) created via ePrescribe').replace('{count}', Array.isArray(prescriptions) ? prescriptions.length : 1));
                      // Optionally, add prescriptions to linkedPrescriptions state
                      if (Array.isArray(prescriptions)) {
                        setLinkedPrescriptions(prev => [...prev, ...prescriptions]);
                      } else {
                        setLinkedPrescriptions(prev => [...prev, prescriptions]);
                      }
                    }}
                    addNotification={addNotification}
                  />
                </div>
              )}

              {/* AI-suggested medications waiting for the prescriber */}
              {aiMedSuggestions.length > 0 && !showEPrescribeForm && (
                <div className={`rounded-lg border p-3 space-y-2 ${theme === 'dark' ? 'border-indigo-500/40 bg-indigo-500/5' : 'border-indigo-200 bg-indigo-50/50'}`}
                  data-testid="ai-med-suggestions">
                  <p className={`text-xs font-medium ${theme === 'dark' ? 'text-indigo-300' : 'text-indigo-700'}`}>
                    {t.dxAiSuggestedMeds || 'AI-suggested medications — prescribe each one to check dose and interactions'}
                  </p>
                  {aiMedSuggestions.map((med) => (
                    <div key={med.name} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                      <span className={theme === 'dark' ? 'text-slate-200' : 'text-gray-800'}>
                        {med.matchType === 'alternative' && med.match ? (
                          <>
                            <span className="font-semibold">{med.match.drug_name || med.match.brand_name}</span>
                            <span className="ml-1 px-1.5 py-0.5 rounded text-[10px] bg-amber-500/20 text-amber-600">
                              {(t.dxAlternativeTo || 'alternative to {drug}').replace('{drug}', `${med.name}${med.strength ? ` ${med.strength}` : ''}`)}
                            </span>
                          </>
                        ) : (
                          <><span className="font-semibold">{med.name}</span>{med.strength ? ` ${med.strength}` : ''}</>
                        )}
                        {med.instructions ? <span className={theme === 'dark' ? 'text-slate-400' : 'text-gray-500'}> — {med.instructions}</span> : null}
                      </span>
                      <span className="flex gap-2">
                        <button type="button"
                          onClick={() => {
                            if (!formData.patientId) { addNotification('error', t.dxFormSelectPatientFirst || 'Please select Patient'); return; }
                            if (!med.match) {
                              addNotification('alert', `${t.dxSearchInEprescribe || 'Search for this medication in ePrescribe'}: ${med.name}`);
                            }
                            setPreSelectedMedication(med.match || null);
                            setShowEPrescribeForm(true);
                            setAiMedSuggestions((list) => list.filter((m) => m.name !== med.name));
                          }}
                          className="px-2.5 py-1 rounded-md text-xs font-medium bg-blue-600 hover:bg-blue-700 text-white">
                          {t.dxPrescribe || 'Prescribe'}
                        </button>
                        <button type="button"
                          onClick={() => setAiMedSuggestions((list) => list.filter((m) => m.name !== med.name))}
                          className={`px-2.5 py-1 rounded-md text-xs ${theme === 'dark' ? 'bg-slate-700 text-slate-200' : 'bg-gray-200 text-gray-700'}`}>
                          {t.dxDismiss || 'Dismiss'}
                        </button>
                      </span>
                    </div>
                  ))}
                </div>
              )}

              {/* Add Prescription Button */}
              {!showEPrescribeForm && (
                <button
                  type="button"
                  onClick={() => {
                    // Validate patient selection
                    if (!formData.patientId) {
                      addNotification('error', t.dxFormSelectPatientFirst || 'Please select Patient');
                      return;
                    }
                    setShowEPrescribeForm(true);
                  }}
                  className={`w-full px-4 py-3 rounded-lg border-2 border-dashed transition-colors flex items-center justify-center gap-2 ${
                    theme === 'dark'
                      ? 'border-slate-600 text-slate-400 hover:border-blue-500 hover:text-blue-400 hover:bg-blue-500/5'
                      : 'border-gray-300 text-gray-600 hover:border-blue-500 hover:text-blue-600 hover:bg-blue-50'
                  }`}
                  title={t.dxFormAddNewPrescription || 'Add a new prescription'}
                >
                  <Plus className="w-4 h-4" />
                  {t.dxFormAddPrescription || 'Add Prescription'}
                </button>
              )}
            </div>
          </div>

              {/* Lab Orders */}
              <div>
                <label className={`block text-sm font-medium mb-2 ${theme === 'dark' ? 'text-gray-300' : 'text-gray-700'}`}>
                  <div className="flex items-center gap-2">
                    <Microscope className="w-4 h-4" />
                    {t.dxFormLabOrdersLabel || 'Lab Orders (Optional - Will create orders)'}
                    </div>
                  </label>
                  <div className="space-y-3">
                    {formData.labOrders.map((labOrder, index) => (
                      <div
                        key={index}
                        className={`p-4 rounded-lg border ${
                          theme === 'dark' ? 'bg-slate-800/50 border-slate-600' : 'bg-gray-50 border-gray-300'
                        }`}
                      >
                        <div className="space-y-3">
                          {/* CPT Codes Multiselect */}
                          <div>
                            <LabCPTMultiSelect
                              theme={theme}
                              api={api}
                              value={labOrder.cptCodes || []}
                              onChange={(codes) => {
                                const updated = [...formData.labOrders];
                                updated[index].cptCodes = codes;
                                setFormData({ ...formData, labOrders: updated });
                              }}
                              label={`${t.labOrderLabTests || 'Lab Tests (CPT Codes)'} *`}
                              placeholder={t.labOrderSelectCptCodes || 'Select lab test CPT codes...'}
                            />
                          </div>

                          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                            {/* Laboratory */}
                            <div>
                              <label className={`block text-xs font-medium mb-1 ${
                                theme === 'dark' ? 'text-slate-400' : 'text-gray-600'
                              }`}>
                                {t.labOrderLaboratory || 'Laboratory'} *
                              </label>
                              <ThemedSelect
                                theme={theme}
                                className="text-sm"
                                required
                                value={labOrder.laboratoryId}
                                onChange={(e) => {
                                  const updated = [...formData.labOrders];
                                  updated[index].laboratoryId = e.target.value;
                                  setFormData({ ...formData, labOrders: updated });
                                }}
                              >
                                <option value="">{t.labOrderSelectLaboratoryOption || 'Select Laboratory'}</option>
                                {laboratories.map((lab) => (
                                  <option key={lab.id} value={lab.id}>
                                    {lab.labName}
                                  </option>
                                ))}
                              </ThemedSelect>
                            </div>

                            {/* Priority */}
                            <div>
                              <label className={`block text-xs font-medium mb-1 ${
                                theme === 'dark' ? 'text-slate-400' : 'text-gray-600'
                              }`}>
                                {t.priority || 'Priority'}
                              </label>
                              <ThemedSelect
                                theme={theme}
                                className="text-sm"
                                value={labOrder.priority || 'routine'}
                                onChange={(e) => {
                                  const updated = [...formData.labOrders];
                                  updated[index].priority = e.target.value;
                                  setFormData({ ...formData, labOrders: updated });
                                }}
                              >
                                <option value="routine">{t.labOrderRoutine || 'Routine'}</option>
                                <option value="urgent">{t.labOrderUrgent || 'Urgent'}</option>
                                <option value="stat">{t.labOrderStat || 'STAT'}</option>
                              </ThemedSelect>
                            </div>

                            {/* Status */}
                            <div>
                              <label className={`block text-xs font-medium mb-1 ${
                                theme === 'dark' ? 'text-slate-400' : 'text-gray-600'
                              }`}>
                                {t.status || 'Status'} *
                              </label>
                              <ThemedSelect
                                theme={theme}
                                className="text-sm"
                                required
                                value={labOrder.status || 'one-time'}
                                onChange={(e) => {
                                  const updated = [...formData.labOrders];
                                  updated[index].status = e.target.value;
                                  setFormData({ ...formData, labOrders: updated });
                                }}
                              >
                                <option value="one-time">{t.labOrderOneTime || 'One-Time'}</option>
                                <option value="recurring">{t.labOrderRecurring || 'Recurring'}</option>
                              </ThemedSelect>
                            </div>

                            {/* Conditional Date or Frequency based on Status */}
                            <div>
                              {labOrder.status === 'recurring' ? (
                                <>
                                  <label className={`block text-xs font-medium mb-1 ${
                                    theme === 'dark' ? 'text-slate-400' : 'text-gray-600'
                                  }`}>
                                    {t.frequency || 'Frequency'} *
                                  </label>
                                  <ThemedSelect
                                    theme={theme}
                                    className="text-sm"
                                    required
                                    value={labOrder.frequency || ''}
                                    onChange={(e) => {
                                      const updated = [...formData.labOrders];
                                      updated[index].frequency = e.target.value;
                                      setFormData({ ...formData, labOrders: updated });
                                    }}
                                  >
                                    <option value="">{t.labOrderSelectFrequencyOption || 'Select Frequency'}</option>
                                    <option value="daily">{t.labOrderDaily || 'Daily'}</option>
                                    <option value="weekly">{t.labOrderWeekly || 'Weekly'}</option>
                                    <option value="biweekly">{t.labOrderBiWeekly || 'Bi-Weekly'}</option>
                                    <option value="monthly">{t.labOrderMonthly || 'Monthly'}</option>
                                    <option value="quarterly">{t.labOrderQuarterly || 'Quarterly'}</option>
                                    <option value="annually">{t.labOrderAnnually || 'Annually'}</option>
                                  </ThemedSelect>
                                </>
                              ) : (
                                <>
                                  <label className={`block text-xs font-medium mb-1 ${
                                    theme === 'dark' ? 'text-slate-400' : 'text-gray-600'
                                  }`}>
                                    {t.dxFormCollectionDate || 'Collection Date'}
                                  </label>
                                  <input
                                    type="date"
                                    value={labOrder.statusDate || ''}
                                    min={new Date().toISOString().split('T')[0]}
                                    max={new Date(new Date().setFullYear(new Date().getFullYear() + 1)).toISOString().split('T')[0]}
                                    onChange={(e) => {
                                      const updated = [...formData.labOrders];
                                      updated[index].statusDate = e.target.value;
                                      setFormData({ ...formData, labOrders: updated });
                                    }}
                                    className={`w-full px-3 py-2 text-sm border rounded-lg outline-none transition-colors ${
                                      theme === 'dark'
                                        ? 'bg-slate-800 border-slate-600 text-white focus:border-blue-500'
                                        : 'bg-white border-gray-300 text-gray-900 focus:border-blue-500'
                                    }`}
                                  />
                                </>
                              )}
                            </div>

                            {/* Class */}
                            <div>
                              <label className={`block text-xs font-medium mb-1 ${
                                theme === 'dark' ? 'text-slate-400' : 'text-gray-600'
                              }`}>
                                {t.labOrderCollectionClass || 'Collection Class'} *
                              </label>
                              <ThemedSelect
                                theme={theme}
                                className="text-sm"
                                required
                                value={labOrder.class || 'clinic-collect'}
                                onChange={(e) => {
                                  const updated = [...formData.labOrders];
                                  updated[index].class = e.target.value;
                                  setFormData({ ...formData, labOrders: updated });
                                }}
                              >
                                <option value="clinic-collect">{t.labOrderClinicCollect || 'Clinic Collect'}</option>
                                <option value="lab-collect">{t.labOrderLabCollect || 'Lab Collect'}</option>
                              </ThemedSelect>
                            </div>

                            {/* Result Recipients */}
                            <div className="md:col-span-2">
                              <ResultRecipientsMultiSelect
                                theme={theme}
                                value={labOrder.recipients || []}
                                onChange={(recipients) => {
                                  const updated = [...formData.labOrders];
                                  updated[index].recipients = recipients;
                                  setFormData({ ...formData, labOrders: updated });
                                }}
                                label={`${t.labOrderResultRecipients || 'Result Recipients'} *`}
                                placeholder={t.labOrderSelectRecipients || 'Select who should receive the lab results...'}
                                required={true}
                                doctor={user}
                                staff={providers.filter(p => p.role === 'staff')}
                                patient={patient || (formData.patientId && patients.find(p => String(p.id) === String(formData.patientId)))}
                              />
                            </div>
                          </div>

                          {/* Special Instructions */}
                          <div>
                            <label className={`block text-xs font-medium mb-1 ${
                              theme === 'dark' ? 'text-slate-400' : 'text-gray-600'
                            }`}>
                              {t.labOrderSpecialInstructions || 'Special Instructions'}
                            </label>
                            <input
                              type="text"
                              value={labOrder.instructions || ''}
                              onChange={(e) => {
                                const updated = [...formData.labOrders];
                                updated[index].instructions = e.target.value;
                                setFormData({ ...formData, labOrders: updated });
                              }}
                              placeholder={t.dxFormFastingPlaceholder || 'Fasting required, etc.'}
                              className={`w-full px-3 py-2 text-sm border rounded-lg outline-none transition-colors ${
                                theme === 'dark'
                                  ? 'bg-slate-800 border-slate-600 text-white placeholder-gray-500 focus:border-blue-500'
                                  : 'bg-white border-gray-300 text-gray-900 placeholder-gray-400 focus:border-blue-500'
                              }`}
                            />
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={() => {
                            const updated = formData.labOrders.filter((_, i) => i !== index);
                            setFormData({ ...formData, labOrders: updated });
                          }}
                          className={`mt-3 flex items-center gap-2 text-xs font-medium transition-colors ${
                            theme === 'dark'
                              ? 'text-red-400 hover:text-red-300'
                              : 'text-red-600 hover:text-red-700'
                          }`}
                        >
                          <Trash2 className="w-3 h-3" />
                          {t.dxFormRemoveLabOrder || 'Remove Lab Order'}
                        </button>
                      </div>
                    ))}

                    {/* No Laboratories Message */}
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
                              {t.labOrderNoLabs || 'No Laboratories Available'}
                            </p>
                            <p className={`text-sm mt-1 ${
                              theme === 'dark' ? 'text-yellow-400' : 'text-yellow-700'
                            }`}>
                              {t.labOrderAddLabPrefix || 'Please add a laboratory first from the'} <strong>{t.labOrderLabManagement || 'Laboratory Management'}</strong> {t.labOrderAddLabSuffix || 'module before creating lab orders.'}
                            </p>
                          </div>
                        </div>
                      </div>
                    )}

                    <button
                      type="button"
                      onClick={() => {
                        if (laboratories.length === 0) return;
                        setFormData({
                          ...formData,
                          labOrders: [
                            ...formData.labOrders,
                            {
                              cptCodes: [],
                              laboratoryId: '',
                              priority: 'routine',
                              instructions: '',
                              status: 'one-time',
                              statusDate: new Date().toISOString().split('T')[0],
                              frequency: '',
                              class: 'clinic-collect',
                              recipients: []
                            }
                          ]
                        });
                      }}
                      disabled={laboratories.length === 0}
                      className={`w-full px-4 py-3 rounded-lg border-2 border-dashed transition-colors flex items-center justify-center gap-2 ${
                        laboratories.length === 0
                          ? 'border-gray-400 text-gray-400 cursor-not-allowed opacity-50'
                          : theme === 'dark'
                            ? 'border-slate-600 text-slate-400 hover:border-blue-500 hover:text-blue-400 hover:bg-blue-500/5'
                            : 'border-gray-300 text-gray-600 hover:border-blue-500 hover:text-blue-600 hover:bg-blue-50'
                      }`}
                      title={laboratories.length === 0 ? (t.dxFormNoLabsInSystem || 'No laboratories available in the system') : (t.dxFormAddNewLabOrder || 'Add a new lab order')}
                    >
                      <Plus className="w-4 h-4" />
                      {laboratories.length === 0 ? (t.dxFormNoLabsAvailable || 'No Labs Available') : (t.dxFormAddLabOrder || 'Add Lab Order')}
                    </button>
                  </div>
              </div>

              {/* Attach Forms to Patient (Optional) */}
              <div className={`rounded-xl border ${theme === 'dark' ? 'border-slate-700' : 'border-gray-200'}`}>
                <button
                  type="button"
                  onClick={() => setShowFormsSection(p => !p)}
                  className={`w-full flex items-center justify-between px-4 py-3 rounded-xl text-left ${theme === 'dark' ? 'text-gray-300 hover:bg-slate-800' : 'text-gray-700 hover:bg-gray-50'}`}
                >
                  <div className="flex items-center gap-2">
                    <ClipboardList className="w-4 h-4 text-teal-500" />
                    <span className="text-sm font-medium">{t.dxFormSendForms || 'Send Forms to Patient'} <span className={`text-xs font-normal ${theme === 'dark' ? 'text-slate-400' : 'text-gray-500'}`}>{t.newPatientOptional || '(Optional)'}{selectedDiagnosisForms.length > 0 ? ` · ${(t.newPatientSelectedCount || '{count} selected').replace('{count}', selectedDiagnosisForms.length)}` : ''}</span></span>
                  </div>
                  {showFormsSection ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                </button>
                {showFormsSection && (
                  <div className={`px-4 pb-4 border-t ${theme === 'dark' ? 'border-slate-700' : 'border-gray-100'}`}>
                    <p className={`text-xs mt-3 mb-3 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-500'}`}>
                      {t.dxFormFormsHelp || 'Selected forms will be sent to the patient\'s "Forms Requested" portal tab for completion.'}
                    </p>
                    <div className="space-y-1 max-h-48 overflow-y-auto">
                      {DIAGNOSIS_FORM_OPTIONS.map(tmpl => {
                        const isSelected = selectedDiagnosisForms.some(f => (f.id || f.slug) === (tmpl.id || tmpl.slug));
                        return (
                          <label
                            key={tmpl.id || tmpl.slug}
                            className={`flex items-center gap-3 px-3 py-2 rounded-lg cursor-pointer transition-colors ${
                              isSelected
                                ? theme === 'dark' ? 'bg-teal-900/30 border border-teal-700/50' : 'bg-teal-50 border border-teal-200'
                                : theme === 'dark' ? 'hover:bg-slate-700' : 'hover:bg-gray-50'
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={isSelected}
                              onChange={e => setSelectedDiagnosisForms(prev =>
                                e.target.checked ? [...prev, tmpl] : prev.filter(f => (f.id || f.slug) !== (tmpl.id || tmpl.slug))
                              )}
                              className="w-4 h-4 rounded text-teal-500"
                            />
                            <div className="flex-1 min-w-0">
                              <p className={`text-sm font-medium ${theme === 'dark' ? 'text-slate-200' : 'text-gray-800'}`}>{tmpl.name}</p>
                              <p className={`text-xs truncate ${theme === 'dark' ? 'text-slate-400' : 'text-gray-500'}`}>{tmpl.subcategory || tmpl.template_type}</p>
                            </div>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>

            </div>
          </form>

          {/* Linked Prescriptions (shown when editing) */}
          {editDiagnosis && linkedPrescriptions.length > 0 && (
            <div className={`px-6 py-4 border-t ${theme === 'dark' ? 'border-slate-700 bg-slate-900/30' : 'border-gray-300 bg-gray-50'}`}>
              <h4 className={`text-sm font-semibold mb-3 flex items-center gap-2 ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>
                <Pill className="w-4 h-4" />
                {t.dxFormLinkedPrescriptions || 'Prescriptions Created from this Diagnosis'} ({linkedPrescriptions.length})
              </h4>
              <div className="space-y-2">
                {linkedPrescriptions.map((rx) => (
                  <div
                    key={rx.id}
                    className={`p-3 rounded-lg border ${
                      theme === 'dark' ? 'bg-slate-800 border-slate-600' : 'bg-white border-gray-200'
                    }`}
                  >
                    <div className="flex justify-between items-start">
                      <div className="flex-1">
                        <p className={`font-medium ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>
                          {rx.medicationName || rx.medication_name}
                        </p>
                        <p className={`text-xs mt-1 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>
                          {rx.dosage} • {rx.frequency}
                        </p>
                      </div>
                      <span className={`px-2 py-1 rounded-full text-xs font-medium ${
                        rx.status === 'Active'
                          ? 'bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400'
                          : 'bg-gray-100 text-gray-700 dark:bg-gray-900/30 dark:text-gray-400'
                      }`}>
                        {rx.status}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Linked Lab Orders (shown when editing) */}
          {editDiagnosis && linkedLabOrders.length > 0 && (
            <div className={`px-6 py-4 border-t ${theme === 'dark' ? 'border-slate-700 bg-slate-900/30' : 'border-gray-300 bg-gray-50'}`}>
              <h4 className={`text-sm font-semibold mb-3 flex items-center gap-2 ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>
                <Microscope className="w-4 h-4" />
                {t.dxFormLinkedLabOrders || 'Lab Orders Created from this Diagnosis'} ({linkedLabOrders.length})
              </h4>
              <div className="space-y-3">
                {linkedLabOrders.map((order) => {
                  const testCodes = order.test_codes ? (typeof order.test_codes === 'string' ? JSON.parse(order.test_codes) : order.test_codes) : [];
                  const recipients = order.result_recipients ? (typeof order.result_recipients === 'string' ? JSON.parse(order.result_recipients) : order.result_recipients) : [];

                  // Helper function to get color for recipient type
                  const getRecipientColor = (type) => {
                    switch (type) {
                      case 'doctor':
                        return theme === 'dark' ? 'bg-blue-900/50 text-blue-200 border-blue-700' : 'bg-blue-100 text-blue-800 border-blue-300';
                      case 'staff':
                        return theme === 'dark' ? 'bg-green-900/50 text-green-200 border-green-700' : 'bg-green-100 text-green-800 border-green-300';
                      case 'patient':
                        return theme === 'dark' ? 'bg-orange-900/50 text-orange-200 border-orange-700' : 'bg-orange-100 text-orange-800 border-orange-300';
                      default:
                        return theme === 'dark' ? 'bg-gray-900/50 text-gray-200 border-gray-700' : 'bg-gray-100 text-gray-800 border-gray-300';
                    }
                  };

                  return (
                    <div
                      key={order.id}
                      className={`p-4 rounded-lg border ${
                        theme === 'dark' ? 'bg-slate-800 border-slate-600' : 'bg-white border-gray-200'
                      }`}
                    >
                      <div className="flex justify-between items-start mb-2">
                        <div className="flex-1">
                          <p className={`font-medium ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>
                            {order.order_number}
                          </p>
                          <div className="flex flex-wrap gap-1 mt-2">
                            {testCodes.slice(0, 3).map((code, idx) => (
                              <span
                                key={idx}
                                className={`px-2 py-0.5 rounded text-xs font-medium ${
                                  theme === 'dark' ? 'bg-purple-900/30 text-purple-400' : 'bg-purple-100 text-purple-700'
                                }`}
                              >
                                {code}
                              </span>
                            ))}
                            {testCodes.length > 3 && (
                              <span className={`text-xs ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>
                                {(t.dxFormMoreCount || '+{count} more').replace('{count}', testCodes.length - 3)}
                              </span>
                            )}
                          </div>
                          <p className={`text-xs mt-2 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>
                            {t.dxFormPriorityLabel || 'Priority:'} {(PRIORITY_LABELS[order.priority || 'routine'] || (order.priority || 'routine')).toUpperCase()} • {t.dxFormClassLabel || 'Class:'} {(CLASS_LABELS[order.collection_class || 'clinic-collect'] || (order.collection_class || 'clinic-collect').replace('-', ' ')).toUpperCase()}
                          </p>
                        </div>
                        <span className={`px-2 py-1 rounded-full text-xs font-medium ${
                          order.status === 'completed'
                            ? 'bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400'
                            : order.status === 'pending'
                              ? 'bg-yellow-100 text-yellow-700 dark:bg-yellow-900/30 dark:text-yellow-400'
                              : 'bg-gray-100 text-gray-700 dark:bg-gray-900/30 dark:text-gray-400'
                        }`}>
                          {(ORDER_STATUS_LABELS[order.status] || order.status?.replace('_', ' '))?.toUpperCase()}
                        </span>
                      </div>

                      {/* Result Recipients */}
                      {recipients && recipients.length > 0 && (
                        <div className="mt-2 pt-2 border-t" style={{borderColor: theme === 'dark' ? '#475569' : '#e5e7eb'}}>
                          <p className={`text-xs font-medium mb-1.5 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>
                            {t.dxFormResultRecipientsLabel || 'Result Recipients:'}
                          </p>
                          <div className="flex flex-wrap gap-1.5">
                            {recipients.map((recipient, idx) => (
                              <span
                                key={idx}
                                className={`inline-flex items-center gap-1 px-2 py-1 rounded text-xs font-medium border ${getRecipientColor(recipient.type)}`}
                              >
                                <span>{recipient.name}</span>
                                <span className="opacity-75">({RECIPIENT_TYPE_LABELS[recipient.type] || recipient.type})</span>
                              </span>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Footer */}
          <div
            className={`p-6 border-t flex justify-end gap-3 ${
              theme === 'dark' ? 'border-slate-700 bg-slate-900' : 'border-gray-300 bg-gray-50'
            }`}
          >
            <button
              type="button"
              onClick={onClose}
              disabled={isSubmitting}
              className={`px-6 py-2 rounded-lg font-medium transition-colors ${
                theme === 'dark'
                  ? 'bg-slate-700 text-white hover:bg-slate-600'
                  : 'bg-gray-200 text-gray-800 hover:bg-gray-300'
              } ${isSubmitting ? 'opacity-50 cursor-not-allowed' : ''}`}
            >
              {t.cancel || 'Cancel'}
            </button>
            <button
              type="submit"
              onClick={handleSubmit}
              disabled={isSubmitting}
              className={`px-6 py-2 rounded-lg font-medium text-white transition-colors flex items-center gap-2 ${
                isSubmitting
                  ? 'bg-gray-400 cursor-not-allowed'
                  : 'bg-gradient-to-r from-green-500 to-teal-500 hover:from-green-600 hover:to-teal-600'
              }`}
            >
              {isSubmitting ? (
                <>
                  <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-white"></div>
                  {t.saving || 'Saving...'}
                </>
              ) : (
                <>
                  <Save className="w-4 h-4" />
                  {editDiagnosis ? (t.dxFormUpdateTitle || 'Update Diagnosis') : (t.dxFormSaveDiagnosis || 'Save Diagnosis')}
                </>
              )}
            </button>
          </div>
      </div>
    </>
  );
};

export default DiagnosisForm;
