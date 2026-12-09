import React, { useState, useEffect } from 'react';
import AIAssistButton from '../integrations/AIAssistButton';
import { FileCheck, X, Save, Printer, AlertCircle, Shield, Loader2 } from 'lucide-react';
import { useAudit } from '../../hooks/useAudit';
import ThemedSelect from './ThemedSelect';
import MedicalCodeMultiSelect from './MedicalCodeMultiSelect';
import { useClinicalFeatures } from '../clinical/clinicalApi';

// The code search returns { code, description, type }; a preauthorization stores
// { code, display }. Keep both, so chips (description/type) and payload (display) agree.
const asCode = (type) => (c) => ({
  ...c,
  type: c.type || type,
  description: c.description || c.display || c.code,
  display: c.display || c.description || c.code,
});

const NewPreapprovalForm = ({ theme, api, patients, onClose, onSuccess, addNotification, t }) => {
  const { logFormView, logCreate, logError, startAction } = useAudit();
  const [formData, setFormData] = useState({
    patientId: '',
    insurancePayerId: '',
    requestedService: '',
    serviceStartDate: '',
    serviceEndDate: '',
    estimatedCost: '',
    clinicalNotes: ''
  });
  const [showNoClearinghouseModal, setShowNoClearinghouseModal] = useState(false);
  // This form had no busy state at all: submitting a pre-authorisation posts to a
  // clearinghouse, which is among the slowest calls in the app, and the button gave no
  // sign of it.
  const [submitting, setSubmitting] = useState(false);
  const [clearinghouseStatus, setClearinghouseStatus] = useState({ hasClearinghouse: false });
  const [insurancePayers, setInsurancePayers] = useState([]);
  const [, setLoadingPayers] = useState(true);
  const [selectedDiagnoses, setSelectedDiagnoses] = useState([]);
  const [selectedProcedures, setSelectedProcedures] = useState([]);
  // Dental practices request preauthorization with CDT codes (charted in CDT), not CPT.
  const [selectedDentalProcedures, setSelectedDentalProcedures] = useState([]);
  const { dentalChart: dental } = useClinicalFeatures();
  const [selectedPatientInsurer, setSelectedPatientInsurer] = useState(null);
  const [diagnoses, setDiagnoses] = useState([]);
  const [loadingDiagnoses, setLoadingDiagnoses] = useState(false);
  const [selectedDiagnosisId, setSelectedDiagnosisId] = useState('');

  // Log form view on mount
  useEffect(() => {
    startAction();
    logFormView('NewPreapprovalForm', {
      module: 'RCM',
      patient_id: formData.patientId,
      metadata: {
        mode: 'create',
      },
    });
  }, [formData.patientId, logFormView, startAction]);

  // Load diagnoses when patient is selected
  useEffect(() => {
    const loadDiagnoses = async () => {
      if (!formData.patientId) {
        setDiagnoses([]);
        return;
      }

      setLoadingDiagnoses(true);
      try {
        const patientDiagnoses = await api.getDiagnoses(formData.patientId);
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

  // Auto-load insurance payer from patient profile when patient is selected
  useEffect(() => {
    if (formData.patientId) {
      const selectedPatient = patients.find(p => p.id.toString() === formData.patientId);
      if (selectedPatient && selectedPatient.insurance_payer_id) {
        setFormData(prev => ({ ...prev, insurancePayerId: selectedPatient.insurance_payer_id }));

        // Find the insurance payer details
        const payer = insurancePayers.find(ip => ip.id === selectedPatient.insurance_payer_id);
        setSelectedPatientInsurer(payer);
      } else {
        setSelectedPatientInsurer(null);
      }
    }
  }, [formData.patientId, patients, insurancePayers]);

  // Load insurance payers on mount
  useEffect(() => {
    const loadPayers = async () => {
      try {
        const payers = await api.getInsurancePayers(true);
        setInsurancePayers(payers);
      } catch (error) {
        console.error('Error loading insurance payers:', error);
        addNotification('alert', 'Failed to load insurance payers');
      } finally {
        setLoadingPayers(false);
      }
    };
    loadPayers();
  }, [api, addNotification]);

  // Check clearinghouse status on mount
  useEffect(() => {
    const checkClearinghouse = async () => {
      try {
        const status = await api.checkClearinghouseStatus();
        setClearinghouseStatus(status);
      } catch (error) {
        console.error('Error checking clearinghouse status:', error);
      }
    };
    checkClearinghouse();
  }, [api]);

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

  // Handle diagnosis selection - populate form fields from diagnosis
  const handleDiagnosisSelection = async (diagnosisId) => {
    setSelectedDiagnosisId(diagnosisId);

    if (!diagnosisId) {
      // Clear fields if no diagnosis selected
      return;
    }

    const diagnosis = diagnoses.find(d => d.id.toString() === diagnosisId);
    if (!diagnosis) return;

    try {
      // Set the requested service from diagnosis name
      setFormData(prev => ({
        ...prev,
        requestedService: diagnosis.diagnosisName || '',
        clinicalNotes: diagnosis.notes || prev.clinicalNotes
      }));

      // Parse and load ICD codes from diagnosis
      const icdCodes = [];
      if (diagnosis.diagnosisCode && typeof diagnosis.diagnosisCode === 'string') {
        const icdCodeStrings = diagnosis.diagnosisCode.split(',').map(c => c.trim()).filter(Boolean);

        // Fetch full code objects for each ICD code
        for (const codeStr of icdCodeStrings) {
          try {
            const codeData = await api.getMedicalCodeByCode(codeStr);
            if (codeData) {
              icdCodes.push(asCode('ICD-10')({
                code: codeData.code,
                description: codeData.description,
                display: codeData.display || codeData.description || codeStr
              }));
            }
          } catch (error) {
            console.error(`Error fetching ICD code ${codeStr}:`, error);
            // Add as fallback even if fetch fails
            icdCodes.push(asCode('ICD-10')({ code: codeStr, display: codeStr }));
          }
        }
      }
      setSelectedDiagnoses(icdCodes);

      // Parse and load CPT codes from diagnosis notes
      const cptCodes = [];
      if (diagnosis.notes && typeof diagnosis.notes === 'string') {
        const cptMatch = diagnosis.notes.match(/CPT Codes:\s*([^]*?)(?:\n\n|$)/);
        if (cptMatch) {
          const cptSection = cptMatch[1];
          const cptEntries = cptSection.split(';').map(entry => entry.trim()).filter(Boolean);

          for (const entry of cptEntries) {
            const match = entry.match(/^(\d+)\s*\(([^)]+)\)/);
            if (match) {
              const [, code, description] = match;
              cptCodes.push(asCode('CPT')({ code, display: description }));
            }
          }
        }
      }
      setSelectedProcedures(cptCodes);

    } catch (error) {
      console.error('Error loading diagnosis details:', error);
      addNotification('alert', 'Error loading diagnosis details');
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();

    // Validate required fields
    if (!formData.patientId || !formData.insurancePayerId || !formData.requestedService) {
      addNotification('alert', 'Please fill in all required fields');
      return;
    }

    // Check if clearinghouse is integrated
    if (!clearinghouseStatus.hasClearinghouse) {
      setShowNoClearinghouseModal(true);
      return;
    }

    // Proceed with clearinghouse submission
    await submitPreapproval(true);
  };

  const submitPreapproval = async (submitToClearinghouse = false) => {
    // Wrapped here rather than in handleSubmit: the no-clearinghouse modal also submits
    // through this function, so this is the one place both paths pass.
    if (submitting) return;
    setSubmitting(true);
    try {
      return await doSubmitPreapproval(submitToClearinghouse);
    } finally {
      // A rejected submission must leave the button usable; otherwise a validation error
      // from the payer would need a page reload to retry.
      setSubmitting(false);
    }
  };

  const doSubmitPreapproval = async (submitToClearinghouse = false) => {
    // The server assigns the number (PA-YYYY-NNNNNN).
    const preapprovalData = {
      patient_id: formData.patientId,
      insurance_payer_id: formData.insurancePayerId,
      requested_service: formData.requestedService,
      diagnosis_codes: JSON.stringify(selectedDiagnoses.map(d => ({ code: d.code, display: d.display }))),
      procedure_codes: JSON.stringify([...selectedProcedures, ...selectedDentalProcedures].map(p => ({ code: p.code, display: p.display }))),
      service_start_date: formData.serviceStartDate,
      service_end_date: formData.serviceEndDate,
      estimated_cost: parseFloat(formData.estimatedCost) || 0,
      clinical_notes: formData.clinicalNotes,
      submitToClearinghouse: submitToClearinghouse
    };

    try {
      const newPreapproval = await api.createPreapproval(preapprovalData);
      // What the clearinghouse answered, when it was asked: a decision, or why it was not sent.
      if (submitToClearinghouse && newPreapproval && newPreapproval.clearinghouse_error) {
        addNotification('alert', `Pre-authorization saved, but not sent: ${newPreapproval.clearinghouse_error}`);
      } else if (submitToClearinghouse && newPreapproval && newPreapproval.status === 'Approved') {
        addNotification('success', `Pre-authorization approved${newPreapproval.authorization_number ? ` (authorisation ${newPreapproval.authorization_number})` : ''}`);
      } else if (submitToClearinghouse && newPreapproval && newPreapproval.status === 'Denied') {
        addNotification('alert', 'The payer denied this pre-authorization. The response is saved on the request.');
      } else {
        addNotification('success', submitToClearinghouse ? 'Pre-authorization request sent to the clearinghouse' : 'Pre-authorization request created successfully');
      }

      // Log successful creation
      logCreate('NewPreapprovalForm', preapprovalData, {
        module: 'RCM',
        resource_id: newPreapproval.id,
        patient_id: formData.patientId,
        metadata: {
          requestedService: formData.requestedService,
          estimatedCost: formData.estimatedCost,
          submitToClearinghouse,
        },
      });

      onSuccess(newPreapproval);
    } catch (error) {
      console.error('Error creating preapproval:', error);
      addNotification('alert', error.message || 'Failed to create pre-authorization request');

      // Log error
      logError('NewPreapprovalForm', 'form', error.message || 'Failed to create preapproval', {
        module: 'RCM',
        patient_id: formData.patientId,
        metadata: { formData: preapprovalData },
      });
    }
  };

  const handlePrint = () => {
    // Generate print content
    const printWindow = window.open('', '_blank');
    const patient = patients.find(p => p.id.toString() === formData.patientId);
    const insurer = insurancePayers.find(ip => ip.id === formData.insurancePayerId);

    printWindow.document.write(`
      <html>
        <head>
          <title>Pre-Authorization Request</title>
          <style>
            body { font-family: Arial, sans-serif; padding: 40px; }
            h1 { color: #1e40af; border-bottom: 2px solid #1e40af; padding-bottom: 10px; }
            .section { margin: 20px 0; }
            .field { margin: 10px 0; }
            .label { font-weight: bold; }
            table { width: 100%; border-collapse: collapse; margin: 10px 0; }
            th, td { border: 1px solid #ddd; padding: 8px; text-align: left; }
            th { background-color: #f3f4f6; }
          </style>
        </head>
        <body>
          <h1>Prior Authorization Request</h1>
          <div class="section">
            <h2>Patient Information</h2>
            <div class="field"><span class="label">Name:</span> ${patient ? `${patient.first_name} ${patient.last_name}` : 'N/A'}</div>
            <div class="field"><span class="label">MRN:</span> ${patient?.mrn || patient?.medical_record_number || 'N/A'}</div>
          </div>
          <div class="section">
            <h2>Insurance Information</h2>
            <div class="field"><span class="label">Payer:</span> ${insurer?.name || 'N/A'}</div>
            <div class="field"><span class="label">Payer ID:</span> ${insurer?.payer_id || 'N/A'}</div>
          </div>
          <div class="section">
            <h2>Requested Service</h2>
            <div class="field">${formData.requestedService}</div>
          </div>
          <div class="section">
            <h2>Service Dates</h2>
            <div class="field"><span class="label">Start:</span> ${formData.serviceStartDate || 'N/A'}</div>
            <div class="field"><span class="label">End:</span> ${formData.serviceEndDate || 'N/A'}</div>
          </div>
          <div class="section">
            <h2>Diagnosis Codes (ICD-10)</h2>
            <table>
              <tr><th>Code</th><th>Description</th></tr>
              ${selectedDiagnoses.map(d => `<tr><td>${d.code}</td><td>${d.display}</td></tr>`).join('')}
            </table>
          </div>
          <div class="section">
            <h2>Procedure Codes (${selectedDentalProcedures.length ? 'CPT / CDT' : 'CPT'})</h2>
            <table>
              <tr><th>Code</th><th>Description</th></tr>
              ${[...selectedProcedures, ...selectedDentalProcedures].map(p => `<tr><td>${p.code}</td><td>${p.display}</td></tr>`).join('')}
            </table>
          </div>
          <div class="section">
            <h2>Estimated Cost</h2>
            <div class="field">$${formData.estimatedCost || '0.00'}</div>
          </div>
          <div class="section">
            <h2>Clinical Notes</h2>
            <div class="field">${formData.clinicalNotes || 'None'}</div>
          </div>
        </body>
      </html>
    `);
    printWindow.document.close();
    printWindow.print();
  };

  const handleNoClearinghouseAction = async (action) => {
    setShowNoClearinghouseModal(false);
    if (action === 'print') {
      handlePrint();
      // Still save the preapproval without clearinghouse submission
      await submitPreapproval(false);
    } else if (action === 'save') {
      await submitPreapproval(false);
    }
  };

  return (
    <div className="relative">
      {/* Close button - positioned at top right */}
      <button
        onClick={onClose}
        className={`absolute -top-2 -right-2 p-2 rounded-full transition-colors ${
          theme === 'dark'
            ? 'bg-slate-700 hover:bg-slate-600 text-white'
            : 'bg-gray-200 hover:bg-gray-300 text-gray-700'
        }`}
        title="Close (Esc)"
      >
        <X className="w-5 h-5" />
      </button>

      <div className="flex items-center gap-3 mb-6">
        <FileCheck className="w-6 h-6 text-blue-500" />
        <h3 className={`text-xl font-semibold ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>
          Request Pre-Authorization
        </h3>
      </div>

      <form onSubmit={handleSubmit} className="space-y-6">
        {/* Patient Selection */}
        <div>
          <label className={`block text-sm font-medium mb-2 ${theme === 'dark' ? 'text-gray-300' : 'text-gray-700'}`}>
            Patient *
          </label>
          <ThemedSelect
            theme={theme}
            focusClass="focus:ring-2 focus:ring-blue-500 focus:border-transparent"
            value={formData.patientId}
            onChange={(e) => setFormData({ ...formData, patientId: e.target.value })}
            required
          >
            <option value="">Select a patient</option>
            {patients.map(patient => (
              <option key={patient.id} value={patient.id}>
                {patient.first_name} {patient.last_name} - MRN: {patient.mrn || patient.medical_record_number}
              </option>
            ))}
          </ThemedSelect>
        </div>

        {/* Insurance Payer - Auto-populated from patient */}
        <div>
          <label className={`block text-sm font-medium mb-2 ${theme === 'dark' ? 'text-gray-300' : 'text-gray-700'}`}>
            Insurance Payer *
          </label>
          {selectedPatientInsurer ? (
            <div className={`p-4 rounded-lg border ${theme === 'dark' ? 'bg-slate-700 border-slate-600' : 'bg-gray-100 border-gray-300'}`}>
              <div className="flex items-start gap-2">
                <Shield className={`w-5 h-5 ${theme === 'dark' ? 'text-blue-400' : 'text-blue-600'} mt-0.5`} />
                <div>
                  <p className={`font-medium ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>
                    {selectedPatientInsurer.name}
                  </p>
                  <p className={`text-sm ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>
                    Payer ID: {selectedPatientInsurer.payer_id}
                  </p>
                  {selectedPatientInsurer.prior_authorization_required && (
                    <p className={`text-xs mt-1 ${theme === 'dark' ? 'text-blue-400' : 'text-blue-600'}`}>
                      ✓ Prior authorization required by this payer
                    </p>
                  )}
                </div>
              </div>
            </div>
          ) : (
            <div className={`p-4 rounded-lg border ${theme === 'dark' ? 'bg-slate-700/50 border-slate-600' : 'bg-gray-50 border-gray-300'}`}>
              <p className={`text-sm ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>
                {formData.patientId ? 'No insurance payer assigned to this patient' : 'Select a patient to view insurance payer'}
              </p>
            </div>
          )}
        </div>

        {/* Diagnosis Selection - Load data from existing diagnosis */}
        {formData.patientId && (
          <div>
            <label className={`block text-sm font-medium mb-2 ${theme === 'dark' ? 'text-gray-300' : 'text-gray-700'}`}>
              Load from Existing Diagnosis (Optional)
            </label>
            <ThemedSelect
              theme={theme}
              focusClass="focus:ring-2 focus:ring-blue-500 focus:border-transparent"
              value={selectedDiagnosisId}
              onChange={(e) => handleDiagnosisSelection(e.target.value)}
              disabled={loadingDiagnoses || diagnoses.length === 0}
            >
              <option value="">
                {loadingDiagnoses ? 'Loading diagnoses...' : diagnoses.length === 0 ? 'No diagnoses available' : 'Select a diagnosis to auto-fill'}
              </option>
              {diagnoses.map(diagnosis => (
                <option key={diagnosis.id} value={diagnosis.id}>
                  {diagnosis.diagnosisName} - {diagnosis.diagnosedDate ? new Date(diagnosis.diagnosedDate).toLocaleDateString() : 'No date'}
                </option>
              ))}
            </ThemedSelect>
            {selectedDiagnosisId && (
              <p className={`mt-1 text-xs ${theme === 'dark' ? 'text-green-400' : 'text-green-600'}`}>
                ✓ Form fields have been auto-filled from diagnosis. You can still edit all fields below.
              </p>
            )}
          </div>
        )}

        {/* Requested Service */}
        <div>
          <label className={`block text-sm font-medium mb-2 ${theme === 'dark' ? 'text-gray-300' : 'text-gray-700'}`}>
            Requested Service *
          </label>
          <input
            type="text"
            value={formData.requestedService}
            onChange={(e) => setFormData({ ...formData, requestedService: e.target.value })}
            className={`w-full px-4 py-2 rounded-lg border ${
              theme === 'dark'
                ? 'bg-slate-700 border-slate-600 text-white'
                : 'bg-white border-gray-300 text-gray-900'
            } focus:ring-2 focus:ring-blue-500 focus:border-transparent`}
            placeholder="e.g., MRI of the spine, Physical therapy, Surgical procedure"
            required
          />
        </div>

        {/* Service Dates */}
        <div className="grid grid-cols-2 gap-4">
          <div>
            <label className={`block text-sm font-medium mb-2 ${theme === 'dark' ? 'text-gray-300' : 'text-gray-700'}`}>
              Service Start Date
            </label>
            <input
              type="date"
              value={formData.serviceStartDate}
              onChange={(e) => setFormData({ ...formData, serviceStartDate: e.target.value })}
              className={`w-full px-4 py-2 rounded-lg border ${
                theme === 'dark'
                  ? 'bg-slate-700 border-slate-600 text-white'
                  : 'bg-white border-gray-300 text-gray-900'
              } focus:ring-2 focus:ring-blue-500 focus:border-transparent`}
            />
          </div>
          <div>
            <label className={`block text-sm font-medium mb-2 ${theme === 'dark' ? 'text-gray-300' : 'text-gray-700'}`}>
              Service End Date
            </label>
            <input
              type="date"
              value={formData.serviceEndDate}
              onChange={(e) => setFormData({ ...formData, serviceEndDate: e.target.value })}
              className={`w-full px-4 py-2 rounded-lg border ${
                theme === 'dark'
                  ? 'bg-slate-700 border-slate-600 text-white'
                  : 'bg-white border-gray-300 text-gray-900'
              } focus:ring-2 focus:ring-blue-500 focus:border-transparent`}
            />
          </div>
        </div>

        {/* Diagnosis Codes — search, multi-select, chips (as on the Diagnosis form) */}
        <MedicalCodeMultiSelect
          theme={theme}
          api={api}
          value={selectedDiagnoses}
          onChange={(codes) => setSelectedDiagnoses(codes.map(asCode('ICD-10')))}
          codeType="icd"
          label="Diagnosis Codes (ICD-10)"
          placeholder="Search for ICD codes by code or description..."
        />

        {/* Procedure Codes */}
        <MedicalCodeMultiSelect
          theme={theme}
          api={api}
          value={selectedProcedures}
          onChange={(codes) => setSelectedProcedures(codes.map(asCode('CPT')))}
          codeType="cpt"
          label="Procedure Codes (CPT)"
          placeholder="Search for CPT codes by code or description..."
        />

        {/* Dental procedures (CDT) — practices with dentistry switched on */}
        {(dental || selectedDentalProcedures.length > 0) && (
          <MedicalCodeMultiSelect
            theme={theme}
            api={api}
            value={selectedDentalProcedures}
            onChange={(codes) => setSelectedDentalProcedures(codes.map(asCode('CDT')))}
            codeType="cdt"
            label="Dental Procedure Codes (CDT)"
            placeholder="Search for CDT codes by code or description..."
          />
        )}

        {/* Estimated Cost */}
        <div>
          <label className={`block text-sm font-medium mb-2 ${theme === 'dark' ? 'text-gray-300' : 'text-gray-700'}`}>
            Estimated Cost
          </label>
          <input
            type="number"
            step="0.01"
            value={formData.estimatedCost}
            onChange={(e) => setFormData({ ...formData, estimatedCost: e.target.value })}
            className={`w-full px-4 py-2 rounded-lg border ${
              theme === 'dark'
                ? 'bg-slate-700 border-slate-600 text-white'
                : 'bg-white border-gray-300 text-gray-900'
            } focus:ring-2 focus:ring-blue-500 focus:border-transparent`}
            placeholder="0.00"
          />
        </div>

        {/* Clinical Notes */}
        <div>
          <div className="flex items-center justify-between gap-2 mb-2">
            <label className={`block text-sm font-medium ${theme === 'dark' ? 'text-gray-300' : 'text-gray-700'}`}>
              Clinical Notes
            </label>
            {/* AI drafts the medical-necessity letter; only on click, inserted only after review */}
            <AIAssistButton featureKey="prior_auth" theme={theme} t={t}
              patientId={formData.patientId || null} entityType="preapproval"
              labelKey="aiDraftLetter" label="Draft letter"
              getInput={() => [
                formData.requestedService && `Requested service: ${formData.requestedService}`,
                formData.clinicalNotes && `Clinical facts:\n${formData.clinicalNotes}`,
              ].filter(Boolean).join('\n\n')}
              onApply={(text) => setFormData((prev) => ({ ...prev, clinicalNotes: text }))} />
          </div>
          <textarea
            value={formData.clinicalNotes}
            onChange={(e) => setFormData({ ...formData, clinicalNotes: e.target.value })}
            rows="4"
            className={`w-full px-4 py-2 rounded-lg border ${
              theme === 'dark'
                ? 'bg-slate-700 border-slate-600 text-white'
                : 'bg-white border-gray-300 text-gray-900'
            } focus:ring-2 focus:ring-blue-500 focus:border-transparent`}
            placeholder="Enter any additional clinical notes or justification for the pre-authorization request..."
          />
        </div>

        {/* Submit Button */}
        <div className="flex justify-end gap-3 pt-4">
          <button
            type="button"
            onClick={onClose}
            className={`px-6 py-2 rounded-lg transition-colors ${
              theme === 'dark'
                ? 'bg-slate-700 hover:bg-slate-600 text-white'
                : 'bg-gray-200 hover:bg-gray-300 text-gray-900'
            }`}
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={submitting}
            aria-busy={submitting || undefined}
            className={`flex items-center gap-2 px-6 py-2 bg-blue-500 hover:bg-blue-600 text-white rounded-lg transition-colors ${
              submitting ? 'opacity-70 cursor-wait' : ''
            }`}
          >
            {submitting
              ? <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
              : <Save className="w-4 h-4" />}
            {submitting ? 'Submitting…' : 'Submit Pre-Authorization Request'}
          </button>
        </div>
      </form>

      {/* No Clearinghouse Modal */}
      {showNoClearinghouseModal && (
        <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50">
          <div className={`rounded-xl p-6 max-w-md w-full mx-4 ${
            theme === 'dark' ? 'bg-slate-800' : 'bg-white'
          }`}>
            <div className="flex items-start gap-3 mb-4">
              <AlertCircle className="w-6 h-6 text-yellow-500 flex-shrink-0 mt-1" />
              <div>
                <h3 className={`text-lg font-semibold mb-2 ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>
                  No ClearingHouse Integrated
                </h3>
                <p className={`text-sm ${theme === 'dark' ? 'text-gray-400' : 'text-gray-600'}`}>
                  There is no clearinghouse integration configured. However, you can save this request and print it for manual submission.
                </p>
              </div>
            </div>
            <div className="flex gap-3 justify-end">
              <button
                onClick={() => setShowNoClearinghouseModal(false)}
                className={`px-4 py-2 rounded-lg transition-colors ${
                  theme === 'dark'
                    ? 'bg-slate-700 hover:bg-slate-600 text-white'
                    : 'bg-gray-200 hover:bg-gray-300 text-gray-900'
                }`}
              >
                Cancel
              </button>
              <button
                onClick={() => handleNoClearinghouseAction('save')}
                className={`px-4 py-2 rounded-lg transition-colors ${
                  theme === 'dark'
                    ? 'bg-slate-700 hover:bg-slate-600 text-white'
                    : 'bg-gray-200 hover:bg-gray-300 text-gray-900'
                }`}
              >
                Save Only
              </button>
              <button
                onClick={() => handleNoClearinghouseAction('print')}
                className="flex items-center gap-2 px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-lg transition-colors"
              >
                <Printer className="w-4 h-4" />
                Print & Save
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default NewPreapprovalForm;
