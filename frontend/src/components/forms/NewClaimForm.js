import React, { useState, useEffect } from 'react';
import { DollarSign, X, Save, Bot, Search, Plus, Trash2, Shield } from 'lucide-react';
import ConfirmationModal from '../modals/ConfirmationModal';
import { useAudit } from '../../hooks/useAudit';
import ThemedSelect from './ThemedSelect';
import EligibilityCheck from '../rcm/EligibilityCheck';
import ClaimCheckDialog from '../rcm/ClaimCheckDialog';

const NewClaimForm = ({ theme, api, patients, claims, editingClaim, onClose, onSuccess, addNotification, t }) => {
  const { logFormView, logCreate, logUpdate, logError, startAction } = useAudit();
  const [formData, setFormData] = useState({
    patientId: editingClaim?.patient_id?.toString() || '',
    payerId: editingClaim?.payer_id?.toString() || '',
    serviceDate: editingClaim?.service_date?.split('T')[0] || '',
    amount: editingClaim?.amount?.toString() || '',
    notes: editingClaim?.notes || '',
    preapprovalId: editingClaim?.preapproval_id?.toString() || ''
  });
  // Claim-file details (837): per-line charge/units/modifiers, prior auth, which payer is billed, attachments.
  const [lineDetails, setLineDetails] = useState(() => {
    const out = {};
    const raw = editingClaim?.line_items;
    const list = Array.isArray(raw) ? raw : (typeof raw === 'string' ? (() => { try { return JSON.parse(raw); } catch { return []; } })() : []);
    list.forEach((l) => { if (l && l.code) out[l.code] = { charge: l.charge != null ? String(l.charge) : '', units: String(l.units || 1), modifiers: (l.modifiers || []).join(' ') }; });
    return out;
  });
  const [fileDetails, setFileDetails] = useState({
    priorAuth: editingClaim?.prior_auth_number || '',
    billTo: editingClaim?.payer_responsibility === 'S' ? 'S' : 'P',
    primaryPaid: editingClaim?.primary_paid_amount != null ? String(editingClaim.primary_paid_amount) : '',
    primaryPaidDate: editingClaim?.primary_paid_date ? String(editingClaim.primary_paid_date).slice(0, 10) : '',
    attachments: (() => { const a = editingClaim?.attachments; const l = Array.isArray(a) ? a : []; return l.map((x) => ({ report_type: x.report_type || '', transmission: x.transmission || 'BM', control_number: x.control_number || '' })); })(),
  });
  const [showSubmitConfirmation, setShowSubmitConfirmation] = useState(false);
  const [draftCheck, setDraftCheck] = useState(null); // { scrub, loading } — the claim checked before it is saved
  const [showConfirmation, setShowConfirmation] = useState(false);
  const [insurancePayers, setInsurancePayers] = useState([]);
  const [, setLoadingPayers] = useState(true);
  const [preapprovals, setPreapprovals] = useState([]);
  const [loadingPreapprovals, setLoadingPreapprovals] = useState(false);
  const [selectedDiagnoses, setSelectedDiagnoses] = useState(() => {
    if (editingClaim?.diagnosis_codes) {
      return Array.isArray(editingClaim.diagnosis_codes) ? editingClaim.diagnosis_codes :
             typeof editingClaim.diagnosis_codes === 'string' ? JSON.parse(editingClaim.diagnosis_codes) : [];
    }
    return [];
  });
  const [selectedProcedures, setSelectedProcedures] = useState(() => {
    if (editingClaim?.procedure_codes) {
      return Array.isArray(editingClaim.procedure_codes) ? editingClaim.procedure_codes :
             typeof editingClaim.procedure_codes === 'string' ? JSON.parse(editingClaim.procedure_codes) : [];
    }
    return [];
  });
  const [diagnosisSearch, setDiagnosisSearch] = useState('');
  const [procedureSearch, setProcedureSearch] = useState('');
  const [diagnosisResults, setDiagnosisResults] = useState([]);
  const [procedureResults, setProcedureResults] = useState([]);
  const [searchingDiagnosis, setSearchingDiagnosis] = useState(false);
  const [searchingProcedure, setSearchingProcedure] = useState(false);
  const [existingDiagnoses, setExistingDiagnoses] = useState([]);
  const [loadingDiagnoses, setLoadingDiagnoses] = useState(false);

  const [selectedPatientInsurer, setSelectedPatientInsurer] = useState(null);

  // Log form view on mount
  useEffect(() => {
    startAction();
    logFormView('NewClaimForm', {
      module: 'RCM',
      patient_id: editingClaim?.patient_id,
      metadata: {
        mode: editingClaim ? 'edit' : 'create',
        claim_id: editingClaim?.id,
      },
    });
  }, [claims?.length, editingClaim, logFormView, patients?.length, startAction]);

  // Auto-load insurance payer from patient profile when patient is selected
  useEffect(() => {
    if (formData.patientId) {
      const selectedPatient = patients.find(p => p.id.toString() === formData.patientId);
      if (selectedPatient && selectedPatient.insurance_payer_id) {
        setFormData(prev => ({...prev, payerId: selectedPatient.insurance_payer_id}));

        // Find the insurance payer details
        const payer = insurancePayers.find(ip => ip.id === selectedPatient.insurance_payer_id);
        setSelectedPatientInsurer(payer);
      } else {
        setSelectedPatientInsurer(null);
      }
    }
  }, [formData.patientId, patients, insurancePayers]);

  // Load existing diagnoses when patient is selected
  useEffect(() => {
    const loadPatientDiagnoses = async () => {
      if (!formData.patientId) {
        setExistingDiagnoses([]);
        return;
      }

      setLoadingDiagnoses(true);
      try {
        const diagnoses = await api.getPatientDiagnoses(formData.patientId);
        setExistingDiagnoses(diagnoses || []);
      } catch (error) {
        console.error('Error loading patient diagnoses:', error);
        setExistingDiagnoses([]);
      } finally {
        setLoadingDiagnoses(false);
      }
    };
    loadPatientDiagnoses();
  }, [formData.patientId, api]);

  // Load insurance payers on mount
  useEffect(() => {
    const loadPayers = async () => {
      try {
        const payers = await api.getInsurancePayers(true); // active_only=true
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

  // Load preapprovals when patient is selected
  useEffect(() => {
    const loadPreapprovals = async () => {
      if (!formData.patientId) {
        setPreapprovals([]);
        return;
      }

      setLoadingPreapprovals(true);
      try {
        const approvals = await api.getPreapprovals(formData.patientId);
        // Filter for approved or pending preapprovals
        const activeApprovals = approvals.filter(a =>
          a.status === 'Approved' || a.status === 'Pending' || a.status === 'Submitted'
        );
        setPreapprovals(activeApprovals);
      } catch (error) {
        console.error('Error loading preapprovals:', error);
        setPreapprovals([]);
      } finally {
        setLoadingPreapprovals(false);
      }
    };
    loadPreapprovals();
  }, [formData.patientId, api]);

  // Search diagnoses (ICD codes) with debounce
  useEffect(() => {
    const searchDiagnoses = async () => {
      if (!diagnosisSearch || diagnosisSearch.length < 2) {
        setDiagnosisResults([]);
        return;
      }

      setSearchingDiagnosis(true);
      try {
        const results = await api.searchMedicalCodes(diagnosisSearch, 'icd');
        setDiagnosisResults(results);
      } catch (error) {
        console.error('Error searching diagnoses:', error);
      } finally {
        setSearchingDiagnosis(false);
      }
    };

    const timer = setTimeout(searchDiagnoses, 300);
    return () => clearTimeout(timer);
  }, [diagnosisSearch, api]);

  // Search procedures (CPT codes) with debounce
  useEffect(() => {
    const searchProcedures = async () => {
      if (!procedureSearch || procedureSearch.length < 2) {
        setProcedureResults([]);
        return;
      }

      setSearchingProcedure(true);
      try {
        const results = await api.searchMedicalCodes(procedureSearch, 'cpt');
        setProcedureResults(results);
      } catch (error) {
        console.error('Error searching procedures:', error);
      } finally {
        setSearchingProcedure(false);
      }
    };

    const timer = setTimeout(searchProcedures, 300);
    return () => clearTimeout(timer);
  }, [procedureSearch, api]);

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

  const handleAddDiagnosis = (diagnosis) => {
    if (!selectedDiagnoses.find(d => d.code === diagnosis.code)) {
      setSelectedDiagnoses([...selectedDiagnoses, diagnosis]);
      setDiagnosisSearch('');
      setDiagnosisResults([]);

      // Auto-populate service date from diagnosis date if not already set
      if (diagnosis.diagnosedDate || diagnosis.diagnosed_date) {
        if (!formData.serviceDate) {
          const diagnosisDate = diagnosis.diagnosedDate || diagnosis.diagnosed_date;
          // Format date to YYYY-MM-DD if needed
          const formattedDate = diagnosisDate.split('T')[0];
          setFormData(prev => ({ ...prev, serviceDate: formattedDate }));
        }
      }

      // Auto-populate clinical notes from diagnosis if not already set
      if (diagnosis.notes && typeof diagnosis.notes === 'string') {
        if (!formData.notes || formData.notes.trim() === '') {
          setFormData(prev => ({ ...prev, notes: diagnosis.notes }));
        }

        // If diagnosis has associated CPT codes in notes, extract and add them
        // Only do this when selecting from existing patient diagnoses
        const cptMatch = diagnosis.notes.match(/CPT Codes:\s*([^]*?)(?:\n\n|$)/);
        if (cptMatch) {
          const cptSection = cptMatch[1];
          // Extract codes from format "99213 (Description); 85025 (Description)"
          const cptEntries = cptSection.split(';').map(entry => entry.trim()).filter(Boolean);

          for (const entry of cptEntries) {
            // Parse "99213 (Description)" format
            const match = entry.match(/^(\d+)\s*\(([^)]+)\)/);
            if (match) {
              const [, code, description] = match;
              // Check if this procedure is not already added
              if (!selectedProcedures.find(p => p.code === code)) {
                setSelectedProcedures(prev => [...prev, { code, description }]);
              }
            }
          }
        }
      }
    }
  };

  const handleRemoveDiagnosis = (code) => {
    setSelectedDiagnoses(selectedDiagnoses.filter(d => d.code !== code));
  };

  const handleAddProcedure = (procedure) => {
    if (!selectedProcedures.find(p => p.code === procedure.code)) {
      setSelectedProcedures([...selectedProcedures, procedure]);
      setProcedureSearch('');
      setProcedureResults([]);
    }
  };

  const handleRemoveProcedure = (code) => {
    setSelectedProcedures(selectedProcedures.filter(p => p.code !== code));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();

    if (!formData.payerId) {
      addNotification('alert', 'Please select a patient with an assigned insurance payer');
      return;
    }

    if (selectedDiagnoses.length === 0) {
      addNotification('alert', 'Please add at least one diagnosis code');
      return;
    }

    if (selectedProcedures.length === 0) {
      addNotification('alert', 'Please add at least one procedure code');
      return;
    }

    // Check the claim before it is saved (the same checks gate submission later), then confirm.
    setShowSubmitConfirmation(true);
    setDraftCheck({ scrub: null, loading: true });
    try {
      const scrub = await api.scrubClaimDraft({
        id: editingClaim?.id || null,
        patient_id: formData.patientId,
        payer_id: formData.payerId,
        amount: parseFloat(formData.amount),
        service_date: formData.serviceDate,
        diagnosis_codes: selectedDiagnoses.map(d => d.code || d),
        procedure_codes: selectedProcedures.map(p => p.code || p),
        preapproval_id: formData.preapprovalId || null,
      });
      setDraftCheck({ scrub, loading: false });
    } catch (err) {
      // The check is a help, not a gate, at this point: saving still works without it.
      setDraftCheck({ scrub: null, loading: false, error: err.message });
    }
  };

  const handleActualSubmit = async () => {
    setShowSubmitConfirmation(false);

    const patient = patients.find(p => p.id.toString() === formData.patientId);
    const payer = insurancePayers.find(p => p.id.toString() === formData.payerId);

    const claimData = {
      patient_id: formData.patientId,
      payer: payer?.name || 'Unknown',
      payer_id: formData.payerId,
      amount: parseFloat(formData.amount),
      service_date: formData.serviceDate,
      diagnosis_codes: selectedDiagnoses.map(d => d.code || d),
      procedure_codes: selectedProcedures.map(p => p.code || p),
      notes: formData.notes,
      preapproval_id: formData.preapprovalId || null,
      line_items: selectedProcedures.map((p) => {
        const code = p.code || p;
        const d = lineDetails[code] || {};
        // One procedure without its own charge takes the claim amount.
        const charge = d.charge !== undefined && d.charge !== '' ? parseFloat(d.charge) : (selectedProcedures.length === 1 ? parseFloat(formData.amount) : 0);
        return { code, charge: Number.isFinite(charge) ? charge : 0, units: parseInt(d.units, 10) || 1, modifiers: String(d.modifiers || '').split(/[\s,]+/).filter(Boolean) };
      }),
      prior_auth_number: fileDetails.priorAuth.trim() || null,
      payer_responsibility: fileDetails.billTo,
      primary_paid_amount: fileDetails.billTo === 'S' && fileDetails.primaryPaid !== '' ? parseFloat(fileDetails.primaryPaid) : null,
      primary_paid_date: fileDetails.billTo === 'S' ? (fileDetails.primaryPaidDate || null) : null,
      attachments: fileDetails.attachments.filter((a) => a.report_type && a.control_number),
    };

    try {
      let claim;
      if (editingClaim) {
        // Update existing claim
        claim = await api.updateClaim(editingClaim.id, claimData);

        // Log update
        logUpdate('NewClaimForm', editingClaim, claimData, {
          module: 'RCM',
          resource_id: editingClaim.id,
          patient_id: formData.patientId,
          metadata: {
            amount: claimData.amount,
            diagnosis_count: claimData.diagnosis_codes.length,
            procedure_count: claimData.procedure_codes.length,
          },
        });

        const patientName = patient ? `${patient.first_name} ${patient.last_name}` : t.patient || 'patient';
        await addNotification('success', `Claim updated successfully for ${patientName}`);
      } else {
        // Create new claim
        // The server assigns the claim number (CLM-YYYY-NNNNNN). Counting the
        // claims this screen had loaded gave two users the same number.
        claimData.status = 'pending';
        claim = await api.createClaim(claimData);
        const claimNo = claim?.claim_number || '';

        // Log creation
        logCreate('NewClaimForm', claimData, {
          module: 'RCM',
          resource_id: claim.id,
          patient_id: formData.patientId,
          metadata: {
            claim_number: claimNo,
            amount: claimData.amount,
            diagnosis_count: claimData.diagnosis_codes.length,
            procedure_count: claimData.procedure_codes.length,
          },
        });

        const patientName = patient ? `${patient.first_name} ${patient.last_name}` : t.patient || 'patient';
        await addNotification('claim', `${t.newClaimCreated || 'New claim'} ${claimNo} ${t.createdFor || 'created for'} ${patientName}`);
      }

      // Show success confirmation
      setShowConfirmation(true);

      // Auto-close after 2 seconds
      setTimeout(() => {
        onSuccess(claim);
        onClose();
      }, 2000);
    } catch (err) {
      console.error('Error saving claim:', err);
      addNotification('alert', editingClaim ? 'Failed to update claim. Please try again.' : (t.failedToCreateClaim || 'Failed to create claim. Please try again.'));

      // Log error
      logError('NewClaimForm', 'form', err.message || `Failed to ${editingClaim ? 'update' : 'create'} claim`, {
        module: 'RCM',
        patient_id: formData.patientId,
        metadata: { formData: claimData, mode: editingClaim ? 'edit' : 'create' },
      });
    }
  };

  return (
    <>
      <ClaimCheckDialog
        theme={theme}
        isOpen={showSubmitConfirmation}
        loading={!!(draftCheck && draftCheck.loading)}
        scrub={draftCheck && draftCheck.scrub}
        title={editingClaim ? 'Update Claim' : (t.createClaim || 'Create Claim')}
        confirmLabel={editingClaim ? 'Update Claim' : 'Save claim'}
        note={draftCheck && draftCheck.error
          ? `The claim could not be checked (${draftCheck.error}). You can still save it; it will be checked before submission.`
          : draftCheck && draftCheck.scrub && draftCheck.scrub.status === 'failed'
            ? 'You can save the claim now, but it cannot be submitted until the errors are fixed.' : null}
        onClose={() => { setShowSubmitConfirmation(false); setDraftCheck(null); }}
        onConfirm={async () => { setDraftCheck(null); await handleActualSubmit(); }}
      />
      <ConfirmationModal
        theme={theme}
        isOpen={showConfirmation}
        onClose={() => setShowConfirmation(false)}
        onConfirm={() => {
          // NOT closed here: ConfirmationModal awaits this handler and closes itself
    // afterwards, showing a spinner meanwhile. Closing it first took that away and
    // left the user on a screen with no sign that anything was happening.
          onClose();
        }}
        title={t.success || 'Success!'}
        message={t.claimCreatedSuccess || 'Claim has been created successfully.'}
        type="success"
        confirmText={t.ok || 'OK'}
        showCancel={false}
      />
      <div className={`h-full flex flex-col ${theme === 'dark' ? 'bg-slate-900' : 'bg-gray-50'}`}>
        <div className={`p-6 border-b flex items-center justify-between bg-gradient-to-r from-yellow-500/10 to-orange-500/10 ${theme === 'dark' ? 'bg-slate-900 border-slate-700' : 'bg-white border-gray-300'}`}>
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 bg-gradient-to-br from-yellow-500 to-orange-500 rounded-lg flex items-center justify-center">
              <DollarSign className={`w-5 h-5 ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`} />
            </div>
            <h2 className={`text-2xl font-bold ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>
              {editingClaim ? 'Edit Claim' : (t.newClaim || 'New Claim')}
            </h2>
          </div>
          <button onClick={onClose} className={`p-2 rounded-lg transition-colors ${theme === 'dark' ? 'hover:bg-slate-800' : 'hover:bg-gray-100'}`}>
            <X className={`w-5 h-5 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-6">
          <div className="space-y-6">
            {/* Patient and Payer Selection */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className={`block text-sm font-medium mb-2 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>
                  {t.patient || 'Patient'} <span className="text-red-600 dark:text-red-400">*</span>
                </label>
                <ThemedSelect
                  theme={theme}
                  focusClass="focus:border-yellow-500"
                  required
                  value={formData.patientId}
                  onChange={(e) => setFormData({...formData, patientId: e.target.value})}
                >
                  <option value="">{t.selectPatient || 'Select Patient'}</option>
                  {patients.map(p => (
                    <option key={p.id} value={p.id}>{p.first_name} {p.last_name} - {p.mrn}</option>
                  ))}
                </ThemedSelect>
              </div>

              <div>
                <label className={`block text-sm font-medium mb-2 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>
                  {t.insurancePayer || 'Insurance Payer'} <span className="text-red-600 dark:text-red-400">*</span>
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
                {selectedPatientInsurer && formData.patientId ? (
                  <div className="mt-3">
                    {/* Coverage on the date of service — the pre-submission check reads this too. */}
                    <EligibilityCheck theme={theme} api={api} patientId={formData.patientId} payerId={formData.payerId || null}
                      serviceDate={formData.serviceDate || null} claimId={editingClaim?.id || null} />
                  </div>
                ) : null}
              </div>

              <div>
                <label className={`block text-sm font-medium mb-2 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>
                  {t.preauthorization || 'Pre-Authorization (Prior Authorization)'}
                </label>
                <ThemedSelect
                  theme={theme}
                  focusClass="focus:border-yellow-500"
                  value={formData.preapprovalId}
                  onChange={(e) => setFormData({...formData, preapprovalId: e.target.value})}
                  disabled={loadingPreapprovals || !formData.patientId}
                >
                  <option value="">
                    {!formData.patientId ? 'Select patient first' : loadingPreapprovals ? 'Loading...' : (preapprovals.length === 0 ? 'No pre-authorizations available' : 'None (optional)')}
                  </option>
                  {preapprovals.map(pa => (
                    <option key={pa.id} value={pa.id}>
                      {pa.preapproval_number} - {pa.requested_service} ({pa.status})
                    </option>
                  ))}
                </ThemedSelect>
                {preapprovals.length > 0 && formData.preapprovalId && (
                  <p className={`mt-1 text-xs ${theme === 'dark' ? 'text-green-400' : 'text-green-600'}`}>
                    ✓ This claim will be linked to the selected pre-authorization
                  </p>
                )}
              </div>

              <div>
                <label className={`block text-sm font-medium mb-2 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>
                  {t.serviceDate || 'Service Date'} <span className="text-red-600 dark:text-red-400">*</span>
                </label>
                <input
                  type="date"
                  required
                  value={formData.serviceDate}
                  onChange={(e) => setFormData({...formData, serviceDate: e.target.value})}
                  className={`w-full px-4 py-2 border rounded-lg focus:outline-none focus:border-yellow-500 ${theme === 'dark' ? 'bg-slate-800 border-slate-700 text-white' : 'bg-gray-100 border-gray-300 text-gray-900'}`}
                />
              </div>

              <div>
                <label className={`block text-sm font-medium mb-2 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>
                  {t.claimAmount || 'Claim Amount ($)'} <span className="text-red-600 dark:text-red-400">*</span>
                </label>
                <input
                  type="number"
                  required
                  min="0"
                  step="0.01"
                  value={formData.amount}
                  onChange={(e) => setFormData({...formData, amount: e.target.value})}
                  placeholder={t.amountPlaceholder || '0.00'}
                  className={`w-full px-4 py-2 border rounded-lg focus:outline-none focus:border-yellow-500 ${theme === 'dark' ? 'bg-slate-800 border-slate-700 text-white placeholder-slate-500' : 'bg-gray-100 border-gray-300 text-gray-900 placeholder-gray-400'}`}
                />
              </div>
            </div>

            {/* Diagnosis Codes Search and Selection */}
            <div>
              <label className={`block text-sm font-medium mb-2 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>
                {t.diagnosisCodes || 'Diagnosis Codes (ICD-10)'} <span className="text-red-600 dark:text-red-400">*</span>
              </label>

              {/* Existing Patient Diagnoses Dropdown */}
              {formData.patientId && existingDiagnoses.length > 0 && (
                <div className="mb-3">
                  <label className={`block text-xs font-medium mb-1 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>
                    {t.selectFromExistingDiagnoses || 'Select from existing diagnoses (also loads related CPT codes)'}
                  </label>
                  <ThemedSelect
                    theme={theme}
                    focusClass="focus:border-yellow-500"
                    onChange={(e) => {
                      const diagnosis = existingDiagnoses.find(d => d.diagnosisCode === e.target.value);
                      if (diagnosis) {
                        handleAddDiagnosis({
                          code: diagnosis.diagnosisCode,
                          description: diagnosis.diagnosisName,
                          notes: diagnosis.notes // Include notes to extract CPT codes
                        });
                        e.target.value = '';
                      }
                    }}
                    disabled={loadingDiagnoses}
                  >
                    <option value="">{loadingDiagnoses ? 'Loading...' : (t.selectDiagnosis || 'Select a previous diagnosis')}</option>
                    {existingDiagnoses.map((d) => (
                      <option key={d.id} value={d.diagnosisCode}>
                        {d.diagnosisCode} - {d.diagnosisName}
                      </option>
                    ))}
                  </ThemedSelect>
                </div>
              )}

              {/* Search Input */}
              <div className="relative mb-3">
                <Search className={`absolute left-3 top-1/2 -translate-y-1/2 w-5 h-5 ${theme === 'dark' ? 'text-slate-500' : 'text-gray-400'}`} />
                <input
                  type="text"
                  value={diagnosisSearch}
                  onChange={(e) => setDiagnosisSearch(e.target.value)}
                  placeholder={t.searchDiagnosisCodes || 'Search diagnosis codes or descriptions...'}
                  className={`w-full pl-10 pr-4 py-2 border rounded-lg focus:outline-none focus:border-yellow-500 ${theme === 'dark' ? 'bg-slate-800 border-slate-700 text-white placeholder-slate-500' : 'bg-gray-100 border-gray-300 text-gray-900 placeholder-gray-400'}`}
                />
                {searchingDiagnosis && (
                  <div className="absolute right-3 top-1/2 -translate-y-1/2">
                    <div className="animate-spin rounded-full h-5 w-5 border-b-2 border-yellow-500"></div>
                  </div>
                )}
              </div>

              {/* Search Results Dropdown */}
              {diagnosisResults.length > 0 && (
                <div className={`mb-3 max-h-48 overflow-y-auto border rounded-lg ${theme === 'dark' ? 'bg-slate-800 border-slate-700' : 'bg-white border-gray-300'}`}>
                  {diagnosisResults.map((diagnosis) => (
                    <button
                      key={diagnosis.code}
                      type="button"
                      onClick={() => handleAddDiagnosis(diagnosis)}
                      className={`w-full text-left px-4 py-2 hover:bg-yellow-500/10 transition-colors border-b last:border-b-0 ${theme === 'dark' ? 'border-slate-700' : 'border-gray-200'}`}
                    >
                      <div className="flex items-center justify-between">
                        <div>
                          <span className={`font-mono text-sm ${theme === 'dark' ? 'text-yellow-400' : 'text-yellow-600'}`}>{diagnosis.code}</span>
                          <p className={`text-sm mt-1 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>{diagnosis.description}</p>
                        </div>
                        <Plus className="w-5 h-5 text-yellow-500" />
                      </div>
                    </button>
                  ))}
                </div>
              )}

              {/* Selected Diagnoses */}
              <div className="space-y-2">
                {selectedDiagnoses.map((diagnosis) => (
                  <div key={diagnosis.code} className={`flex items-center justify-between p-3 rounded-lg border ${theme === 'dark' ? 'bg-slate-800/50 border-slate-700' : 'bg-yellow-50 border-yellow-200'}`}>
                    <div>
                      <span className={`font-mono text-sm font-medium ${theme === 'dark' ? 'text-yellow-400' : 'text-yellow-700'}`}>{diagnosis.code}</span>
                      <p className={`text-sm mt-1 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>{diagnosis.description}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleRemoveDiagnosis(diagnosis.code)}
                      className={`p-1 rounded transition-colors ${theme === 'dark' ? 'hover:bg-slate-700' : 'hover:bg-yellow-200'}`}
                    >
                      <Trash2 className="w-4 h-4 text-red-500" />
                    </button>
                  </div>
                ))}
              </div>
              {selectedDiagnoses.length === 0 && (
                <p className={`text-xs mt-2 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-500'}`}>
                  {t.searchAndSelectDiagnoses || 'Search and select diagnosis codes above'}
                </p>
              )}
            </div>

            {/* Procedure Codes Search and Selection */}
            <div>
              <label className={`block text-sm font-medium mb-2 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>
                {t.procedureCodes || 'Procedure Codes (CPT)'} <span className="text-red-600 dark:text-red-400">*</span>
              </label>

              {/* Search Input */}
              <div className="relative mb-3">
                <Search className={`absolute left-3 top-1/2 -translate-y-1/2 w-5 h-5 ${theme === 'dark' ? 'text-slate-500' : 'text-gray-400'}`} />
                <input
                  type="text"
                  value={procedureSearch}
                  onChange={(e) => setProcedureSearch(e.target.value)}
                  placeholder={t.searchProcedureCodes || 'Search procedure codes or descriptions...'}
                  className={`w-full pl-10 pr-4 py-2 border rounded-lg focus:outline-none focus:border-yellow-500 ${theme === 'dark' ? 'bg-slate-800 border-slate-700 text-white placeholder-slate-500' : 'bg-gray-100 border-gray-300 text-gray-900 placeholder-gray-400'}`}
                />
                {searchingProcedure && (
                  <div className="absolute right-3 top-1/2 -translate-y-1/2">
                    <div className="animate-spin rounded-full h-5 w-5 border-b-2 border-yellow-500"></div>
                  </div>
                )}
              </div>

              {/* Search Results Dropdown */}
              {procedureResults.length > 0 && (
                <div className={`mb-3 max-h-48 overflow-y-auto border rounded-lg ${theme === 'dark' ? 'bg-slate-800 border-slate-700' : 'bg-white border-gray-300'}`}>
                  {procedureResults.map((procedure) => (
                    <button
                      key={procedure.code}
                      type="button"
                      onClick={() => handleAddProcedure(procedure)}
                      className={`w-full text-left px-4 py-2 hover:bg-yellow-500/10 transition-colors border-b last:border-b-0 ${theme === 'dark' ? 'border-slate-700' : 'border-gray-200'}`}
                    >
                      <div className="flex items-center justify-between">
                        <div>
                          <span className={`font-mono text-sm ${theme === 'dark' ? 'text-yellow-400' : 'text-yellow-600'}`}>{procedure.code}</span>
                          <p className={`text-sm mt-1 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>{procedure.description}</p>
                        </div>
                        <Plus className="w-5 h-5 text-yellow-500" />
                      </div>
                    </button>
                  ))}
                </div>
              )}

              {/* Selected Procedures */}
              <div className="space-y-2">
                {selectedProcedures.map((procedure) => (
                  <div key={procedure.code} className={`flex items-center justify-between p-3 rounded-lg border ${theme === 'dark' ? 'bg-slate-800/50 border-slate-700' : 'bg-yellow-50 border-yellow-200'}`}>
                    <div>
                      <span className={`font-mono text-sm font-medium ${theme === 'dark' ? 'text-yellow-400' : 'text-yellow-700'}`}>{procedure.code}</span>
                      <p className={`text-sm mt-1 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>{procedure.description}</p>
                      <div className="flex flex-wrap gap-2 mt-2">
                        {[['charge', 'Charge', 'w-24', 'number'], ['units', 'Units', 'w-16', 'number'], ['modifiers', 'Modifiers', 'w-28', 'text']].map(([k, label, w, type]) => (
                          <label key={k} className={`text-xs ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>
                            {label}
                            <input
                              type={type}
                              min={type === 'number' ? '0' : undefined}
                              step={k === 'charge' ? '0.01' : undefined}
                              aria-label={`${label} for ${procedure.code}`}
                              value={(lineDetails[procedure.code] || {})[k] ?? (k === 'units' ? '1' : '')}
                              placeholder={k === 'modifiers' ? 'e.g. 25' : ''}
                              onChange={(e) => setLineDetails((prev) => ({ ...prev, [procedure.code]: { ...(prev[procedure.code] || {}), [k]: e.target.value } }))}
                              className={`block ${w} mt-0.5 px-2 py-1 border rounded ${theme === 'dark' ? 'bg-slate-800 border-slate-700 text-white' : 'bg-white border-gray-300 text-gray-900'}`}
                            />
                          </label>
                        ))}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleRemoveProcedure(procedure.code)}
                      className={`p-1 rounded transition-colors ${theme === 'dark' ? 'hover:bg-slate-700' : 'hover:bg-yellow-200'}`}
                    >
                      <Trash2 className="w-4 h-4 text-red-500" />
                    </button>
                  </div>
                ))}
              </div>
              {selectedProcedures.length === 0 && (
                <p className={`text-xs mt-2 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-500'}`}>
                  {t.searchAndSelectProcedures || 'Search and select procedure codes above'}
                </p>
              )}
            </div>

            {/* Claim file details (837) */}
            <div className={`rounded-lg border p-4 space-y-3 ${theme === 'dark' ? 'border-slate-700' : 'border-gray-200'}`}>
              <p className={`text-sm font-medium ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>Claim file details</p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className={`text-xs ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>
                  Prior authorisation number
                  <input value={fileDetails.priorAuth} onChange={(e) => setFileDetails({ ...fileDetails, priorAuth: e.target.value })}
                    className={`block w-full mt-0.5 px-3 py-2 border rounded-lg ${theme === 'dark' ? 'bg-slate-800 border-slate-700 text-white' : 'bg-white border-gray-300 text-gray-900'}`} />
                </label>
                <label className={`text-xs ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>
                  Bill to
                  <select value={fileDetails.billTo} onChange={(e) => setFileDetails({ ...fileDetails, billTo: e.target.value })}
                    className={`block w-full mt-0.5 px-3 py-2 border rounded-lg ${theme === 'dark' ? 'bg-slate-800 border-slate-700 text-white' : 'bg-white border-gray-300 text-gray-900'}`}>
                    <option value="P">Primary insurance</option>
                    <option value="S">Secondary insurance (after the primary paid)</option>
                  </select>
                </label>
                {fileDetails.billTo === 'S' && (
                  <>
                    <label className={`text-xs ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>
                      Primary paid
                      <input type="number" min="0" step="0.01" value={fileDetails.primaryPaid} onChange={(e) => setFileDetails({ ...fileDetails, primaryPaid: e.target.value })}
                        className={`block w-full mt-0.5 px-3 py-2 border rounded-lg ${theme === 'dark' ? 'bg-slate-800 border-slate-700 text-white' : 'bg-white border-gray-300 text-gray-900'}`} />
                    </label>
                    <label className={`text-xs ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>
                      Primary paid on
                      <input type="date" value={fileDetails.primaryPaidDate} onChange={(e) => setFileDetails({ ...fileDetails, primaryPaidDate: e.target.value })}
                        className={`block w-full mt-0.5 px-3 py-2 border rounded-lg ${theme === 'dark' ? 'bg-slate-800 border-slate-700 text-white' : 'bg-white border-gray-300 text-gray-900'}`} />
                    </label>
                  </>
                )}
              </div>
              <div className="space-y-2">
                <p className={`text-xs ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>Attachments sent separately (X-rays, reports): the payer matches them by control number.</p>
                {fileDetails.attachments.map((a, i) => (
                  <div key={i} className="flex flex-wrap gap-2 items-end">
                    <select aria-label="Attachment type" value={a.report_type} onChange={(e) => setFileDetails({ ...fileDetails, attachments: fileDetails.attachments.map((x, j) => (j === i ? { ...x, report_type: e.target.value } : x)) })}
                      className={`px-2 py-1 border rounded text-sm ${theme === 'dark' ? 'bg-slate-800 border-slate-700 text-white' : 'bg-white border-gray-300 text-gray-900'}`}>
                      <option value="">Type…</option>
                      <option value="RB">Radiology films</option>
                      <option value="RR">Radiology reports</option>
                      <option value="B4">Referral form</option>
                      <option value="OZ">Support data for claim</option>
                      <option value="DG">Diagnostic report</option>
                      <option value="OB">Operative note</option>
                      <option value="PN">Physical therapy notes</option>
                      <option value="EB">Explanation of benefits (other payer)</option>
                      <option value="09">Progress report</option>
                    </select>
                    <select aria-label="How it is sent" value={a.transmission} onChange={(e) => setFileDetails({ ...fileDetails, attachments: fileDetails.attachments.map((x, j) => (j === i ? { ...x, transmission: e.target.value } : x)) })}
                      className={`px-2 py-1 border rounded text-sm ${theme === 'dark' ? 'bg-slate-800 border-slate-700 text-white' : 'bg-white border-gray-300 text-gray-900'}`}>
                      <option value="BM">By mail</option>
                      <option value="FX">By fax</option>
                      <option value="EL">Electronically</option>
                      <option value="EM">By email</option>
                      <option value="FT">File transfer</option>
                    </select>
                    <input aria-label="Control number" placeholder="Control number" value={a.control_number}
                      onChange={(e) => setFileDetails({ ...fileDetails, attachments: fileDetails.attachments.map((x, j) => (j === i ? { ...x, control_number: e.target.value } : x)) })}
                      className={`px-2 py-1 border rounded text-sm ${theme === 'dark' ? 'bg-slate-800 border-slate-700 text-white' : 'bg-white border-gray-300 text-gray-900'}`} />
                    <button type="button" aria-label="Remove attachment" onClick={() => setFileDetails({ ...fileDetails, attachments: fileDetails.attachments.filter((_, j) => j !== i) })}>
                      <Trash2 className="w-4 h-4 text-red-500" />
                    </button>
                  </div>
                ))}
                <button type="button" onClick={() => setFileDetails({ ...fileDetails, attachments: [...fileDetails.attachments, { report_type: '', transmission: 'BM', control_number: '' }] })}
                  className={`text-xs inline-flex items-center gap-1 ${theme === 'dark' ? 'text-yellow-400' : 'text-yellow-800'}`}>
                  <Plus className="w-3 h-3" /> Add attachment
                </button>
              </div>
            </div>

            {/* Clinical Notes */}
            <div>
              <label className={`block text-sm font-medium mb-2 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>
                {t.clinicalNotes || 'Clinical Notes'}
              </label>
              <textarea
                value={formData.notes}
                onChange={(e) => setFormData({...formData, notes: e.target.value})}
                rows="4"
                placeholder={t.clinicalNotesPlaceholder || 'Add any relevant clinical documentation or notes...'}
                className={`w-full px-4 py-2 border rounded-lg focus:outline-none focus:border-yellow-500 resize-none ${theme === 'dark' ? 'bg-slate-800 border-slate-700 text-white placeholder-slate-500' : 'bg-gray-100 border-gray-300 text-gray-900 placeholder-gray-400'}`}
              />
            </div>

            {/* AI Assistant Info */}
            <div className="p-4 bg-cyan-500/10 border border-cyan-500/30 rounded-lg">
              <div className="flex items-start gap-3">
                <Bot className="w-5 h-5 text-cyan-400 flex-shrink-0 mt-0.5" />
                <div>
                  <p className={`${theme === 'dark' ? 'text-cyan-400' : 'text-cyan-700'} text-sm font-medium mb-1`}>{t.aiCodingAssistant || 'AI Coding Assistant'}</p>
                  <p className={`text-xs ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>
                    {t.aiCodingAssistantDescription || 'Search for diagnosis and procedure codes by description or code. Codes are automatically populated from the medical codes database.'}
                  </p>
                </div>
              </div>
            </div>
          </div>

          <div className={`flex gap-3 mt-6 pt-6 border-t ${theme === 'dark' ? 'border-slate-700' : 'border-gray-300'}`}>
            <button
              type="button"
              onClick={onClose}
              className={`flex-1 px-6 py-3 rounded-lg font-medium transition-colors ${theme === 'dark' ? 'bg-slate-700 hover:bg-slate-600 text-white' : 'bg-gray-200 hover:bg-gray-300 text-gray-900'}`}
            >
              {t.cancel || 'Cancel'}
            </button>
            <button
              type="submit"
              className={`flex-1 px-6 py-3 bg-gradient-to-r from-yellow-500 to-orange-500 hover:from-yellow-600 hover:to-orange-600 rounded-lg font-medium transition-colors flex items-center justify-center gap-2 ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}
            >
              <Save className="w-5 h-5" />
              {editingClaim ? 'Update Claim' : (t.createClaim || 'Create Claim')}
            </button>
          </div>
        </form>
      </div>
    </>
  );
};

export default NewClaimForm;
