import React, { useState, useEffect, useMemo } from 'react';
import { Microscope, X, Save, ToggleLeft, ToggleRight } from 'lucide-react';
import LabCPTMultiSelect from './LabCPTMultiSelect';
import ResultRecipientsMultiSelect from './ResultRecipientsMultiSelect';
import ConfirmationModal from '../modals/ConfirmationModal';
import { useAudit } from '../../hooks/useAudit';
import ThemedSelect from './ThemedSelect';
import { getTranslations } from '../../config/translations';
import { useOptionalApp } from '../../context/AppContext';

const EMPTY_T = {};
const useT = () => getTranslations(useOptionalApp()?.language || 'en');

const NewLabOrderForm = ({
  theme,
  api,
  patient,
  patients = [],
  providers = [],
  user,
  onClose,
  onSuccess,
  addNotification,
  t: tProp = EMPTY_T,
  editLabOrder = null,
  createDiagnosisOption = false
}) => {
  const { logFormView, logCreate, logUpdate, logError, startAction } = useAudit();
  const contextT = useT();
  const t = useMemo(() => ({ ...contextT, ...tProp }), [contextT, tProp]);
  const [formData, setFormData] = useState({
    patientId: patient?.id || '',
    providerId: user?.id || '',
    laboratoryId: '',
    cptCodes: [],
    priority: 'routine',
    status: 'one-time',
    statusDate: new Date().toISOString().split('T')[0],
    frequency: '',
    class: 'clinic-collect',
    recipients: [],
    instructions: '',
    clinicalNotes: '',
    diagnosisCodes: [],
    linkedDiagnosisId: ''
  });
  const [laboratories, setLaboratories] = useState([]);
  const [, setLoadingLaboratories] = useState(true);
  const [diagnoses, setDiagnoses] = useState([]);
  const [loadingDiagnoses, setLoadingDiagnoses] = useState(false);
  const [showConfirmation, setShowConfirmation] = useState(false);
  const [showSuccessConfirmation, setShowSuccessConfirmation] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [createDiagnosis, setCreateDiagnosis] = useState(false);

  // Log form view on mount
  useEffect(() => {
    startAction();
    logFormView('NewLabOrderForm', {
      module: 'EHR',
      patient_id: patient?.id || formData.patientId,
      provider_id: user?.id || formData.providerId,
      metadata: {
        mode: editLabOrder ? 'edit' : 'create',
        order_id: editLabOrder?.id,
      },
    });
  }, [editLabOrder, formData.patientId, formData.providerId, logFormView, patient?.id, startAction, user?.id]);

  // Load laboratories on mount
  useEffect(() => {
    const loadLaboratories = async () => {
      try {
        const labs = await api.getLaboratories(true);
        setLaboratories(labs);
      } catch (error) {
        console.error('Error loading laboratories:', error);
      } finally {
        setLoadingLaboratories(false);
      }
    };
    loadLaboratories();
  }, [api]);

  // Load diagnoses when patient changes
  useEffect(() => {
    const loadDiagnoses = async () => {
      if (!formData.patientId) {
        setDiagnoses([]);
        return;
      }

      setLoadingDiagnoses(true);
      try {
        const patientDiagnoses = await api.getDiagnoses?.(formData.patientId);
        setDiagnoses(patientDiagnoses || []);
      } catch (error) {
        console.error('Error loading diagnoses:', error);
        setDiagnoses([]);
      } finally {
        setLoadingDiagnoses(false);
      }
    };
    loadDiagnoses();
  }, [formData.patientId, api]);

  // If editing, populate form
  useEffect(() => {
    if (editLabOrder) {
      const testCodes = editLabOrder.test_codes
        ? (typeof editLabOrder.test_codes === 'string' ? JSON.parse(editLabOrder.test_codes) : editLabOrder.test_codes)
        : [];
      const diagCodes = editLabOrder.diagnosis_codes
        ? (typeof editLabOrder.diagnosis_codes === 'string' ? JSON.parse(editLabOrder.diagnosis_codes) : editLabOrder.diagnosis_codes)
        : [];
      const resultRecipients = editLabOrder.result_recipients
        ? (typeof editLabOrder.result_recipients === 'string' ? JSON.parse(editLabOrder.result_recipients) : editLabOrder.result_recipients)
        : [];

      setFormData({
        patientId: editLabOrder.patient_id || patient?.id || '',
        providerId: editLabOrder.provider_id || user?.id || '',
        laboratoryId: editLabOrder.laboratory_id || '',
        cptCodes: testCodes.map(code => ({ code, description: '' })),
        priority: editLabOrder.priority || 'routine',
        status: editLabOrder.order_status || 'one-time',
        statusDate: editLabOrder.order_status_date || new Date().toISOString().split('T')[0],
        frequency: editLabOrder.frequency || '',
        class: editLabOrder.collection_class || 'clinic-collect',
        recipients: Array.isArray(resultRecipients) ? resultRecipients : [],
        instructions: editLabOrder.special_instructions || '',
        clinicalNotes: editLabOrder.clinical_notes || '',
        diagnosisCodes: diagCodes
      });
    }
  }, [editLabOrder, patient, user]);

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

  // Handle diagnosis selection
  const handleDiagnosisChange = async (diagnosisId) => {
    setFormData({ ...formData, linkedDiagnosisId: diagnosisId });

    if (!diagnosisId) {
      // Clear diagnosis codes if no diagnosis selected
      setFormData(prev => ({ ...prev, diagnosisCodes: [], linkedDiagnosisId: '' }));
      return;
    }

    // Find the selected diagnosis
    const selectedDiagnosis = diagnoses.find(d => d.id === diagnosisId);
    if (!selectedDiagnosis) return;

    // Extract ICD codes from diagnosisCode field
    const diagnosisCodes = selectedDiagnosis.diagnosisCode
      ? selectedDiagnosis.diagnosisCode.split(',').map(c => c.trim()).filter(Boolean)
      : [];

    // Extract CPT codes from notes if present
    let cptCodes = [];
    if (selectedDiagnosis.notes && typeof selectedDiagnosis.notes === 'string') {
      const cptMatch = selectedDiagnosis.notes.match(/CPT Codes:\s*([^]*?)(?:\n\n|$)/);
      if (cptMatch) {
        const cptSection = cptMatch[1];
        const cptCodeMatches = cptSection.matchAll(/(\d+)\s*\(/g);
        const cptCodeStrings = Array.from(cptCodeMatches).map(match => match[1]).filter(Boolean);

        // Fetch full CPT code objects
        const cptCodePromises = cptCodeStrings.map(async (codeStr) => {
          try {
            const codeData = await api.getMedicalCodeByCode(codeStr);
            return codeData;
          } catch (err) {
            console.warn(`Could not load CPT code ${codeStr}:`, err);
            return { code: codeStr, description: '' };
          }
        });

        cptCodes = await Promise.all(cptCodePromises);
        cptCodes = cptCodes.filter(Boolean);
      }
    }

    setFormData(prev => ({
      ...prev,
      linkedDiagnosisId: diagnosisId,
      diagnosisCodes: diagnosisCodes,
      cptCodes: cptCodes.length > 0 ? cptCodes : prev.cptCodes,
      clinicalNotes: selectedDiagnosis.description || prev.clinicalNotes
    }));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();

    // Validation
    if (!formData.patientId) {
      addNotification('alert', t.labOrderSelectPatient || 'Please select a patient.');
      return;
    }

    if (formData.cptCodes.length === 0) {
      addNotification('alert', t.labOrderSelectTest || 'Please select at least one lab test (CPT code).');
      return;
    }

    if (!formData.laboratoryId) {
      addNotification('alert', t.labOrderSelectLaboratory || 'Please select a laboratory.');
      return;
    }

    if (formData.status === 'recurring' && !formData.frequency) {
      addNotification('alert', t.labOrderSelectFrequency || 'Please select a frequency for recurring orders.');
      return;
    }

    if (formData.status === 'one-time' && !formData.statusDate) {
      addNotification('alert', t.labOrderSelectDate || 'Please select a scheduled date for One-Time orders.');
      return;
    }

    setShowConfirmation(true);
  };

  const handleActualSubmit = async () => {
    setIsSubmitting(true);
    // NOT closed here: ConfirmationModal awaits this handler and closes itself
    // afterwards, showing a spinner meanwhile. Closing it first took that away and
    // left the user on a screen with no sign that anything was happening.

    // Convert recipients array to JSON
    const recipientIds = formData.recipients && formData.recipients.length > 0
      ? formData.recipients.map(r => ({ id: r.id, name: r.name, type: r.type }))
      : [];

    const labOrderData = {
      patient_id: formData.patientId,
      provider_id: formData.providerId,
      laboratory_id: formData.laboratoryId,
      linked_diagnosis_id: formData.linkedDiagnosisId || null,
      order_type: 'lab_test',
      priority: formData.priority,
      diagnosis_codes: formData.diagnosisCodes,
      test_codes: formData.cptCodes.map(c => c.code),
      clinical_notes: formData.clinicalNotes || null,
      special_instructions: formData.instructions || null,
      order_status: formData.status,
      order_status_date: formData.statusDate || null,
      frequency: formData.frequency || null,
      collection_class: formData.class,
      result_recipients: JSON.stringify(recipientIds),
      send_to_vendor: false
    };

    try {
      let result;
      if (editLabOrder) {
        result = await api.updateLabOrder(editLabOrder.id, labOrderData);

        // Log successful update
        logUpdate('NewLabOrderForm', editLabOrder, labOrderData, {
          module: 'EHR',
          resource_id: editLabOrder.id,
          patient_id: formData.patientId,
          provider_id: formData.providerId,
          metadata: {
            priority: formData.priority,
            status: formData.status,
            testCodes: formData.cptCodes.map(c => c.code),
          },
        });
      } else {
        result = await api.createLabOrder(labOrderData);

        // Log successful creation
        logCreate('NewLabOrderForm', labOrderData, {
          module: 'EHR',
          resource_id: result.id,
          patient_id: formData.patientId,
          provider_id: formData.providerId,
          metadata: {
            priority: formData.priority,
            status: formData.status,
            testCodes: formData.cptCodes.map(c => c.code),
          },
        });
      }

      const selectedPatient = patients.find(p => p.id === formData.patientId) || patient;
      const patientName = selectedPatient
        ? `${selectedPatient.first_name || selectedPatient.firstName || ''} ${selectedPatient.last_name || selectedPatient.lastName || ''}`.trim()
        : (t.labOrderPatientLower || 'patient');
      await addNotification('success', (editLabOrder ? (t.labOrderUpdatedFor || 'Lab order updated for {patient}') : (t.labOrderCreatedFor || 'Lab order created for {patient}')).replace('{patient}', patientName));

      // Create diagnosis if requested (only for new orders)
      if (createDiagnosis && !editLabOrder && createDiagnosisOption) {
        try {
          const diagnosisData = {
            patientId: formData.patientId,
            providerId: formData.providerId,
            diagnosisCode: formData.diagnosisCodes.join(', '),
            diagnosisName: `Lab order: ${formData.cptCodes.map(c => c.code).join(', ')}`,
            description: formData.clinicalNotes || 'Lab order created',
            severity: 'Moderate',
            status: 'Active',
            diagnosedDate: new Date().toISOString().split('T')[0],
            notes: `Lab order ${result.order_number} created`
          };
          await api.createDiagnosis(diagnosisData);
          await addNotification('success', t.labOrderDiagnosisCreated || 'Diagnosis created for lab order');
        } catch (err) {
          console.error('Error creating diagnosis:', err);
          addNotification('alert', t.labOrderDiagnosisFailed || 'Lab order created but failed to create diagnosis');
        }
      }

      setShowSuccessConfirmation(true);
      setTimeout(() => {
        onSuccess(result);
        onClose();
      }, 1500);
    } catch (err) {
      console.error('Error saving lab order:', err);
      addNotification('alert', editLabOrder ? (t.labOrderFailedUpdate || 'Failed to update lab order. Please try again.') : (t.labOrderFailedCreate || 'Failed to create lab order. Please try again.'));

      // Log error
      logError('NewLabOrderForm', 'form', err.message || 'Failed to save lab order', {
        module: 'EHR',
        patient_id: formData.patientId,
        provider_id: formData.providerId,
        metadata: { formData: labOrderData },
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <>
      <ConfirmationModal
        theme={theme}
        isOpen={showConfirmation}
        onClose={() => setShowConfirmation(false)}
        onConfirm={handleActualSubmit}
        title={editLabOrder ? (t.labOrderUpdateTitle || 'Update Lab Order') : (t.labOrderCreateTitle || 'Create Lab Order')}
        message={editLabOrder ? (t.labOrderConfirmUpdate || 'Are you sure you want to update this lab order?') : (t.labOrderConfirmCreate || 'Are you sure you want to create this lab order?')}
        type="confirm"
        confirmText={editLabOrder ? (t.update || 'Update') : (t.create || 'Create')}
        cancelText={t.cancel || 'Cancel'}
      />

      <ConfirmationModal
        theme={theme}
        isOpen={showSuccessConfirmation}
        onClose={() => setShowSuccessConfirmation(false)}
        onConfirm={() => {
          setShowSuccessConfirmation(false);
          onSuccess();
          onClose();
        }}
        title={t.success || 'Success'}
        message={editLabOrder ? (t.labOrderUpdatedSuccess || 'Lab order updated successfully.') : (t.labOrderCreatedSuccess || 'Lab order created successfully.')}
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
              <div className="w-10 h-10 bg-gradient-to-br from-blue-500 to-cyan-500 rounded-lg flex items-center justify-center">
                <Microscope className={`w-5 h-5 ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`} />
              </div>
              <h2 className={`text-2xl font-bold ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>
                {editLabOrder ? (t.labOrderEditTitle || 'Edit Lab Order') : (t.labOrderNewTitle || 'New Lab Order')}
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
              {/* No Laboratories Message */}
              {laboratories.length === 0 && (
                <div className={`p-4 rounded-lg border-2 border-dashed ${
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

              {/* Patient */}
              {!patient && (
                <div>
                  <label className={`block text-sm font-medium mb-2 ${theme === 'dark' ? 'text-gray-300' : 'text-gray-700'}`}>
                    {t.patient || 'Patient'} *
                  </label>
                  <ThemedSelect
                    theme={theme}
                    required
                    value={formData.patientId}
                    onChange={(e) => setFormData({ ...formData, patientId: e.target.value })}
                  >
                    <option value="">{t.selectPatient || 'Select Patient'}</option>
                    {patients.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.first_name || p.firstName} {p.last_name || p.lastName} - MRN: {p.mrn || (t.notApplicable || 'N/A')}
                      </option>
                    ))}
                  </ThemedSelect>
                </div>
              )}

              {patient && (
                <div>
                  <label className={`block text-sm font-medium mb-2 ${theme === 'dark' ? 'text-gray-300' : 'text-gray-700'}`}>
                    {t.patient || 'Patient'}
                  </label>
                  <div className={`w-full px-3 py-2 border rounded-lg ${
                    theme === 'dark'
                      ? 'bg-slate-800/50 border-slate-600 text-gray-300'
                      : 'bg-gray-50 border-gray-300 text-gray-700'
                  }`}>
                    {patient.first_name || patient.firstName} {patient.last_name || patient.lastName} - MRN: {patient.mrn || (t.notApplicable || 'N/A')}
                  </div>
                </div>
              )}

              {/* Linked Diagnosis (Optional) */}
              {formData.patientId && (
                <div>
                  <label className={`block text-sm font-medium mb-2 ${theme === 'dark' ? 'text-gray-300' : 'text-gray-700'}`}>
                    {t.labOrderLinkedDiagnosis || 'Linked Diagnosis (Optional)'}
                  </label>
                  {loadingDiagnoses ? (
                    <div className={`w-full px-3 py-2 border rounded-lg ${
                      theme === 'dark'
                        ? 'bg-slate-800 border-slate-600 text-gray-400'
                        : 'bg-gray-50 border-gray-300 text-gray-600'
                    }`}>
                      {t.labOrderLoadingDiagnoses || 'Loading diagnoses...'}
                    </div>
                  ) : diagnoses.length > 0 ? (
                    <ThemedSelect
                      theme={theme}
                      value={formData.linkedDiagnosisId}
                      onChange={(e) => handleDiagnosisChange(e.target.value)}
                    >
                      <option value="">{t.labOrderNoLinkedDiagnosis || 'No linked diagnosis'}</option>
                      {diagnoses.map((diagnosis) => (
                        <option key={diagnosis.id} value={diagnosis.id}>
                          {diagnosis.diagnosisName || diagnosis.diagnosisCode || (t.labOrderUnnamedDiagnosis || 'Unnamed Diagnosis')} - {diagnosis.diagnosedDate ? new Date(diagnosis.diagnosedDate).toLocaleDateString() : (t.notApplicable || 'N/A')}
                        </option>
                      ))}
                    </ThemedSelect>
                  ) : (
                    <div className={`w-full px-3 py-2 border rounded-lg ${
                      theme === 'dark'
                        ? 'bg-slate-800/50 border-slate-600 text-gray-400'
                        : 'bg-gray-50 border-gray-300 text-gray-600'
                    }`}>
                      {t.labOrderNoDiagnoses || 'No diagnoses found for this patient'}
                    </div>
                  )}
                  {formData.linkedDiagnosisId && formData.diagnosisCodes.length > 0 && (
                    <div className="mt-2">
                      <p className={`text-xs font-medium mb-1 ${theme === 'dark' ? 'text-gray-400' : 'text-gray-600'}`}>
                        {t.labOrderIcdCodes || 'ICD-10 Codes from Diagnosis:'}
                      </p>
                      <div className="flex flex-wrap gap-1">
                        {formData.diagnosisCodes.map((code, idx) => (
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
                </div>
              )}

              {/* Lab Tests (CPT Codes) */}
              <LabCPTMultiSelect
                theme={theme}
                api={api}
                value={formData.cptCodes}
                onChange={(codes) => setFormData({ ...formData, cptCodes: codes })}
                label={`${t.labOrderLabTests || 'Lab Tests (CPT Codes)'} *`}
                placeholder={t.labOrderSelectCptCodes || 'Select lab test CPT codes...'}
              />

              {/* Laboratory and Priority */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className={`block text-sm font-medium mb-2 ${theme === 'dark' ? 'text-gray-300' : 'text-gray-700'}`}>
                    {t.labOrderLaboratory || 'Laboratory'} *
                  </label>
                  <ThemedSelect
                    theme={theme}
                    required
                    value={formData.laboratoryId}
                    onChange={(e) => setFormData({ ...formData, laboratoryId: e.target.value })}
                  >
                    <option value="">{t.labOrderSelectLaboratoryOption || 'Select Laboratory'}</option>
                    {laboratories.map((lab) => (
                      <option key={lab.id} value={lab.id}>
                        {lab.labName}
                      </option>
                    ))}
                  </ThemedSelect>
                </div>

                <div>
                  <label className={`block text-sm font-medium mb-2 ${theme === 'dark' ? 'text-gray-300' : 'text-gray-700'}`}>
                    {t.priority || 'Priority'}
                  </label>
                  <ThemedSelect
                    theme={theme}
                    value={formData.priority}
                    onChange={(e) => setFormData({ ...formData, priority: e.target.value })}
                  >
                    <option value="routine">{t.labOrderRoutine || 'Routine'}</option>
                    <option value="urgent">{t.labOrderUrgent || 'Urgent'}</option>
                    <option value="stat">{t.labOrderStat || 'STAT'}</option>
                  </ThemedSelect>
                </div>
              </div>

              {/* Status and Date/Frequency */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className={`block text-sm font-medium mb-2 ${theme === 'dark' ? 'text-gray-300' : 'text-gray-700'}`}>
                    {t.status || 'Status'} *
                  </label>
                  <ThemedSelect
                    theme={theme}
                    required
                    value={formData.status}
                    onChange={(e) => setFormData({ ...formData, status: e.target.value })}
                  >
                    <option value="one-time">{t.labOrderOneTime || 'One-Time'}</option>
                    <option value="recurring">{t.labOrderRecurring || 'Recurring'}</option>
                  </ThemedSelect>
                </div>

                <div>
                  {formData.status === 'recurring' ? (
                    <>
                      <label className={`block text-sm font-medium mb-2 ${theme === 'dark' ? 'text-gray-300' : 'text-gray-700'}`}>
                        {t.frequency || 'Frequency'} *
                      </label>
                      <ThemedSelect
                        theme={theme}
                        required
                        value={formData.frequency}
                        onChange={(e) => setFormData({ ...formData, frequency: e.target.value })}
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
                      <label className={`block text-sm font-medium mb-2 ${theme === 'dark' ? 'text-gray-300' : 'text-gray-700'}`}>
                        {formData.status === 'one-time' ? `${t.scheduledDate || 'Scheduled Date'} *` : (t.labOrderLatestDate || 'Latest Date')}
                      </label>
                      <input
                        type="date"
                        required={formData.status === 'one-time'}
                        value={formData.statusDate}
                        min={new Date().toISOString().split('T')[0]}
                        max={new Date(new Date().setFullYear(new Date().getFullYear() + 1)).toISOString().split('T')[0]}
                        onChange={(e) => setFormData({ ...formData, statusDate: e.target.value })}
                        className={`w-full px-3 py-2 border rounded-lg outline-none transition-colors ${
                          theme === 'dark'
                            ? 'bg-slate-800 border-slate-600 text-white focus:border-blue-500'
                            : 'bg-white border-gray-300 text-gray-900 focus:border-blue-500'
                        }`}
                      />
                    </>
                  )}
                </div>
              </div>

              {/* Collection Class and Recipients */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className={`block text-sm font-medium mb-2 ${theme === 'dark' ? 'text-gray-300' : 'text-gray-700'}`}>
                    {t.labOrderCollectionClass || 'Collection Class'} *
                  </label>
                  <ThemedSelect
                    theme={theme}
                    required
                    value={formData.class}
                    onChange={(e) => setFormData({ ...formData, class: e.target.value })}
                  >
                    <option value="clinic-collect">{t.labOrderClinicCollect || 'Clinic Collect'}</option>
                    <option value="lab-collect">{t.labOrderLabCollect || 'Lab Collect'}</option>
                  </ThemedSelect>
                </div>

                <div>
                  <ResultRecipientsMultiSelect
                    theme={theme}
                    value={formData.recipients || []}
                    onChange={(recipients) => setFormData({ ...formData, recipients })}
                    label={`${t.labOrderResultRecipients || 'Result Recipients'} *`}
                    placeholder={t.labOrderSelectRecipients || 'Select who should receive the lab results...'}
                    required={true}
                    doctor={user}
                    staff={providers.filter(p => p.role === 'staff')}
                    patient={patient || (formData.patientId && patients.find(p => p.id === formData.patientId))}
                  />
                </div>
              </div>

              {/* Clinical Notes */}
              <div>
                <label className={`block text-sm font-medium mb-2 ${theme === 'dark' ? 'text-gray-300' : 'text-gray-700'}`}>
                  {t.clinicalNotes || 'Clinical Notes'}
                </label>
                <textarea
                  value={formData.clinicalNotes}
                  onChange={(e) => setFormData({ ...formData, clinicalNotes: e.target.value })}
                  placeholder={t.labOrderClinicalIndication || 'Clinical indication for lab tests...'}
                  rows={3}
                  className={`w-full px-3 py-2 border rounded-lg outline-none transition-colors ${
                    theme === 'dark'
                      ? 'bg-slate-800 border-slate-600 text-white placeholder-gray-500 focus:border-blue-500'
                      : 'bg-white border-gray-300 text-gray-900 placeholder-gray-400 focus:border-blue-500'
                  }`}
                />
              </div>

              {/* Special Instructions */}
              <div>
                <label className={`block text-sm font-medium mb-2 ${theme === 'dark' ? 'text-gray-300' : 'text-gray-700'}`}>
                  {t.labOrderSpecialInstructions || 'Special Instructions'}
                </label>
                <input
                  type="text"
                  value={formData.instructions}
                  onChange={(e) => setFormData({ ...formData, instructions: e.target.value })}
                  placeholder={t.labOrderInstructionsPlaceholder || 'e.g., Fasting required, collect in morning'}
                  className={`w-full px-3 py-2 border rounded-lg outline-none transition-colors ${
                    theme === 'dark'
                      ? 'bg-slate-800 border-slate-600 text-white placeholder-gray-500 focus:border-blue-500'
                      : 'bg-white border-gray-300 text-gray-900 placeholder-gray-400 focus:border-blue-500'
                  }`}
                />
              </div>

              {/* Create Diagnosis Option */}
              {!editLabOrder && createDiagnosisOption && (
                <div className={`p-4 rounded-lg border ${theme === 'dark' ? 'bg-slate-800/50 border-slate-600' : 'bg-blue-50 border-blue-200'}`}>
                  <div className="flex items-center justify-between">
                    <span className={`text-sm font-medium ${theme === 'dark' ? 'text-gray-300' : 'text-gray-700'}`}>
                      {t.labOrderCreateDiagnosis || 'Create diagnosis record for this lab order'}
                    </span>
                    <button
                      role="switch" aria-checked={!!(createDiagnosis)}
                      type="button"
                      onClick={() => setCreateDiagnosis(!createDiagnosis)}
                      className="inline-flex shrink-0 items-center transition-opacity hover:opacity-80 disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:opacity-50"
                    >
                      {(createDiagnosis) ? <ToggleRight className="w-6 h-6 text-green-400" /> : <ToggleLeft className="w-6 h-6 text-gray-400" />}
                    </button>
                  </div>
                  {createDiagnosis && (
                    <p className={`text-xs mt-2 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>
                      {t.labOrderDiagnosisAuto || 'A diagnosis will be automatically created with this lab order information.'}
                    </p>
                  )}
                </div>
              )}
            </div>
          </form>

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
                  : 'bg-gradient-to-r from-blue-500 to-cyan-500 hover:from-blue-600 hover:to-cyan-600'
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
                  {editLabOrder ? (t.labOrderUpdateOrder || 'Update Order') : (t.labOrderCreateOrder || 'Create Order')}
                </>
              )}
            </button>
          </div>
      </div>
    </>
  );
};

export default NewLabOrderForm;
