import React, { useState, useEffect } from 'react';
import { DollarSign, X, Save, Bot, Search, Plus, Trash2, Shield } from 'lucide-react';
import ConfirmationModal from '../modals/ConfirmationModal';
import { useAudit } from '../../hooks/useAudit';
import ThemedSelect from './ThemedSelect';
import EligibilityCheck from '../rcm/EligibilityCheck';
import ClaimCheckDialog from '../rcm/ClaimCheckDialog';

const NewClaimForm = ({ theme, api, patients, claims, editingClaim, onClose, onSuccess, addNotification, t = {} }) => {
  const { logFormView, logCreate, logUpdate, logError, startAction } = useAudit();
  const [formData, setFormData] = useState({
    patientId: editingClaim?.patient_id?.toString() || '',
    payerId: editingClaim?.payer_id?.toString() || '',
    serviceDate: editingClaim?.service_date?.split('T')[0] || '',
    amount: editingClaim?.amount?.toString() || '',
    notes: editingClaim?.notes || '',
    preapprovalId: editingClaim?.preapproval_id?.toString() || ''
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
        addNotification('alert', t.claimFormLoadPayersFailed || 'Failed to load insurance payers');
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
      addNotification('alert', t.claimFormSelectPatientPayer || 'Please select a patient with an assigned insurance payer');
      return;
    }

    if (selectedDiagnoses.length === 0) {
      addNotification('alert', t.claimFormAddDiagnosis || 'Please add at least one diagnosis code');
      return;
    }

    if (selectedProcedures.length === 0) {
      addNotification('alert', t.claimFormAddProcedure || 'Please add at least one procedure code');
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
      preapproval_id: formData.preapprovalId || null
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

        const patientName = patient ? `${patient.first_name} ${patient.last_name}` : t.patient || 'Patient';
        await addNotification('success', (t.claimFormUpdatedFor || 'Claim updated successfully for {name}').replace('{name}', patientName));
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

        const patientName = patient ? `${patient.first_name} ${patient.last_name}` : t.patient || 'Patient';
        await addNotification('claim', `${t.newClaimCreated || 'New claim created'} ${claimNo} ${t.createdFor || 'Created For'} ${patientName}`);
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
      addNotification('alert', editingClaim ? (t.claimFormUpdateFailed || 'Failed to update claim. Please try again.') : (t.failedToCreateClaim || 'Failed to create claim'));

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
        title={editingClaim ? (t.claimFormUpdate || 'Update Claim') : (t.createClaim || 'Create Claim')}
        confirmLabel={editingClaim ? (t.claimFormUpdate || 'Update Claim') : (t.claimFormSave || 'Save claim')}
        note={draftCheck && draftCheck.error
          ? (t.claimFormCheckError || 'The claim could not be checked ({error}). You can still save it; it will be checked before submission.').replace('{error}', draftCheck.error)
          : draftCheck && draftCheck.scrub && draftCheck.scrub.status === 'failed'
            ? (t.claimFormCheckFailedNote || 'You can save the claim now, but it cannot be submitted until the errors are fixed.') : null}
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
        title={t.success || 'Success'}
        message={t.claimCreatedSuccess || 'Claim has been created successfully'}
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
              {editingClaim ? (t.claimFormEdit || 'Edit Claim') : (t.newClaim || 'New Claim')}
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
                  {t.patient || 'Patient'} <span className="text-red-400">*</span>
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
                  {t.insurancePayer || 'Insurance Payer'} <span className="text-red-400">*</span>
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
                          {t.claimFormPayerIdLabel || 'Payer ID:'} {selectedPatientInsurer.payer_id}
                        </p>
                        {selectedPatientInsurer.prior_authorization_required && (
                          <p className={`text-xs mt-1 ${theme === 'dark' ? 'text-blue-400' : 'text-blue-600'}`}>
                            ✓ {t.claimFormPriorAuthRequired || 'Prior authorization required by this payer'}
                          </p>
                        )}
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className={`p-4 rounded-lg border ${theme === 'dark' ? 'bg-slate-700/50 border-slate-600' : 'bg-gray-50 border-gray-300'}`}>
                    <p className={`text-sm ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>
                      {formData.patientId ? (t.claimFormNoPayerAssigned || 'No insurance payer assigned to this patient') : (t.claimFormSelectPatientToViewPayer || 'Select a patient to view insurance payer')}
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
                  {t.preauthorization || 'Pre-Authorization'}
                </label>
                <ThemedSelect
                  theme={theme}
                  focusClass="focus:border-yellow-500"
                  value={formData.preapprovalId}
                  onChange={(e) => setFormData({...formData, preapprovalId: e.target.value})}
                  disabled={loadingPreapprovals || !formData.patientId}
                >
                  <option value="">
                    {!formData.patientId ? (t.claimFormSelectPatientFirst || 'Select patient first') : loadingPreapprovals ? (t.claimFormLoading || 'Loading...') : (preapprovals.length === 0 ? (t.claimFormNoPreauths || 'No pre-authorizations available') : (t.claimFormNoneOptional || 'None (optional)'))}
                  </option>
                  {preapprovals.map(pa => (
                    <option key={pa.id} value={pa.id}>
                      {pa.preapproval_number} - {pa.requested_service} ({pa.status})
                    </option>
                  ))}
                </ThemedSelect>
                {preapprovals.length > 0 && formData.preapprovalId && (
                  <p className={`mt-1 text-xs ${theme === 'dark' ? 'text-green-400' : 'text-green-600'}`}>
                    ✓ {t.claimFormLinkedPreauth || 'This claim will be linked to the selected pre-authorization'}
                  </p>
                )}
              </div>

              <div>
                <label className={`block text-sm font-medium mb-2 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>
                  {t.serviceDate || 'Service Date'} <span className="text-red-400">*</span>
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
                  {t.claimAmount || 'Claim Amount'} <span className="text-red-400">*</span>
                </label>
                <input
                  type="number"
                  required
                  min="0"
                  step="0.01"
                  value={formData.amount}
                  onChange={(e) => setFormData({...formData, amount: e.target.value})}
                  placeholder={t.amountPlaceholder || 'Enter amount'}
                  className={`w-full px-4 py-2 border rounded-lg focus:outline-none focus:border-yellow-500 ${theme === 'dark' ? 'bg-slate-800 border-slate-700 text-white placeholder-slate-500' : 'bg-gray-100 border-gray-300 text-gray-900 placeholder-gray-400'}`}
                />
              </div>
            </div>

            {/* Diagnosis Codes Search and Selection */}
            <div>
              <label className={`block text-sm font-medium mb-2 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>
                {t.diagnosisCodes || 'Diagnosis Codes'} <span className="text-red-400">*</span>
              </label>

              {/* Existing Patient Diagnoses Dropdown */}
              {formData.patientId && existingDiagnoses.length > 0 && (
                <div className="mb-3">
                  <label className={`block text-xs font-medium mb-1 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`}>
                    {t.selectFromExistingDiagnoses || 'Select from existing diagnoses'}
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
                    <option value="">{loadingDiagnoses ? (t.claimFormLoading || 'Loading...') : (t.selectDiagnosis || 'Select Diagnosis')}</option>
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
                  placeholder={t.searchDiagnosisCodes || 'Search diagnosis codes'}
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
                <p className={`text-xs mt-2 ${theme === 'dark' ? 'text-slate-500' : 'text-gray-500'}`}>
                  {t.searchAndSelectDiagnoses || 'Search and select diagnoses'}
                </p>
              )}
            </div>

            {/* Procedure Codes Search and Selection */}
            <div>
              <label className={`block text-sm font-medium mb-2 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>
                {t.procedureCodes || 'Procedure Codes'} <span className="text-red-400">*</span>
              </label>

              {/* Search Input */}
              <div className="relative mb-3">
                <Search className={`absolute left-3 top-1/2 -translate-y-1/2 w-5 h-5 ${theme === 'dark' ? 'text-slate-500' : 'text-gray-400'}`} />
                <input
                  type="text"
                  value={procedureSearch}
                  onChange={(e) => setProcedureSearch(e.target.value)}
                  placeholder={t.searchProcedureCodes || 'Search procedure codes'}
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
                <p className={`text-xs mt-2 ${theme === 'dark' ? 'text-slate-500' : 'text-gray-500'}`}>
                  {t.searchAndSelectProcedures || 'Search and select procedures'}
                </p>
              )}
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
                placeholder={t.clinicalNotesPlaceholder || 'Enter clinical notes...'}
                className={`w-full px-4 py-2 border rounded-lg focus:outline-none focus:border-yellow-500 resize-none ${theme === 'dark' ? 'bg-slate-800 border-slate-700 text-white placeholder-slate-500' : 'bg-gray-100 border-gray-300 text-gray-900 placeholder-gray-400'}`}
              />
            </div>

            {/* AI Assistant Info */}
            <div className="p-4 bg-cyan-500/10 border border-cyan-500/30 rounded-lg">
              <div className="flex items-start gap-3">
                <Bot className="w-5 h-5 text-cyan-400 flex-shrink-0 mt-0.5" />
                <div>
                  <p className="text-cyan-400 text-sm font-medium mb-1">{t.aiCodingAssistant || 'AI Coding Assistant'}</p>
                  <p className={`text-xs ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>
                    {t.aiCodingAssistantDescription || 'Intelligent medical coding suggestions'}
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
              {editingClaim ? (t.claimFormUpdate || 'Update Claim') : (t.createClaim || 'Create Claim')}
            </button>
          </div>
        </form>
      </div>
    </>
  );
};

export default NewClaimForm;
