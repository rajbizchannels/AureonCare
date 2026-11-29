import React, { useState, useEffect } from 'react';
import AIAssistButton from '../integrations/AIAssistButton';
import { AlertCircle, X, Save } from 'lucide-react';
import ConfirmationModal from '../modals/ConfirmationModal';
import { useAudit } from '../../hooks/useAudit';
import ThemedSelect from './ThemedSelect';
import { getTranslations } from '../../config/translations';
import { useOptionalApp } from '../../context/AppContext';

const useT = () => getTranslations(useOptionalApp()?.language || 'en');

const NewDenialForm = ({ theme, api, patients, claims, insurancePayers, onClose, onSuccess, addNotification }) => {
  const t = useT();
  const { logFormView, logCreate, logError, startAction } = useAudit();
  const [formData, setFormData] = useState({
    patientId: '',
    claimId: '',
    insurance_payer_id: '',
    denial_date: new Date().toISOString().split('T')[0],
    denial_amount: '',
    denied_service_date: '',
    denial_reason_code: '',
    denial_reason_description: '',
    denial_category: 'Other',
    appeal_deadline: '',
    priority: 'medium',
    eob_number: '',
    era_number: '',
    notes: ''
  });

  const [processing, setProcessing] = useState(false);
  const [showConfirmation, setShowConfirmation] = useState(false);
  const [filteredClaims, setFilteredClaims] = useState([]);

  // value is stored on the denial (English); label is what the user sees
  const denialCategories = [
    { value: 'Medical Necessity', label: t.denialFormCatMedicalNecessity || 'Medical Necessity' },
    { value: 'Prior Authorization Required', label: t.priorAuthorizationRequired || 'Prior Authorization Required' },
    { value: 'Timely Filing', label: t.denialFormCatTimelyFiling || 'Timely Filing' },
    { value: 'Coordination of Benefits', label: t.denialFormCatCoordination || 'Coordination of Benefits' },
    { value: 'Duplicate Claim', label: t.denialFormCatDuplicate || 'Duplicate Claim' },
    { value: 'Invalid/Missing Information', label: t.denialFormCatInvalid || 'Invalid/Missing Information' },
    { value: 'Non-Covered Service', label: t.denialFormCatNonCovered || 'Non-Covered Service' },
    { value: 'Patient Eligibility', label: t.denialFormCatEligibility || 'Patient Eligibility' },
    { value: 'Coding Error', label: t.denialFormCatCoding || 'Coding Error' },
    { value: 'Other', label: t.other || 'Other' }
  ];
  const categoryLabel = (v) => (denialCategories.find((c) => c.value === v) || {}).label || v;

  const priorities = [
    { id: 'low', name: t.low || 'Low', color: 'text-gray-500' },
    { id: 'medium', name: t.medium || 'Medium', color: 'text-yellow-500' },
    { id: 'high', name: t.high || 'High', color: 'text-orange-500' },
    { id: 'urgent', name: t.denialFormPriorityUrgent || 'Urgent', color: 'text-red-500' }
  ];

  // Common denial reason codes
  // `description` is the translated label in the list; `english` is what gets saved, so the
  // standard reason text on the claim record stays the same whatever the user's language.
  const denialReasonCodes = [
    { code: 'CO-16', description: t.denialFormReasonCO16 || 'Claim/service lacks information', english: 'Claim/service lacks information' },
    { code: 'CO-18', description: t.denialFormReasonCO18 || 'Duplicate claim/service', english: 'Duplicate claim/service' },
    { code: 'CO-22', description: t.denialFormReasonCO22 || 'Payment adjusted because this care may be covered by another payer', english: 'Payment adjusted because this care may be covered by another payer' },
    { code: 'CO-45', description: t.denialFormReasonCO45 || 'Charge exceeds fee schedule/maximum allowable', english: 'Charge exceeds fee schedule/maximum allowable' },
    { code: 'CO-50', description: t.denialFormReasonCO50 || 'Non-covered service', english: 'Non-covered service' },
    { code: 'CO-96', description: t.denialFormReasonCO96 || 'Non-covered charges', english: 'Non-covered charges' },
    { code: 'CO-109', description: t.denialFormReasonCO109 || 'Claim not covered by this payer', english: 'Claim not covered by this payer' },
    { code: 'CO-197', description: t.denialFormReasonCO197 || 'Precertification/authorization/notification absent', english: 'Precertification/authorization/notification absent' },
    { code: 'PR-1', description: t.denialFormReasonPR1 || 'Deductible amount', english: 'Deductible amount' },
    { code: 'PR-2', description: t.denialFormReasonPR2 || 'Coinsurance amount', english: 'Coinsurance amount' },
    { code: 'PR-3', description: t.denialFormReasonPR3 || 'Copayment amount', english: 'Copayment amount' },
    { code: 'OA-23', description: t.denialFormReasonOA23 || 'Indication of medical necessity missing', english: 'Indication of medical necessity missing' },
    { code: 'OA-109', description: t.denialFormReasonOA109 || 'Claim not covered by this payer', english: 'Claim not covered by this payer' }
  ];

  // Log form view on mount
  useEffect(() => {
    startAction();
    logFormView('NewDenialForm', {
      module: 'RCM',
      metadata: {
        mode: 'create',
        availablePatients: patients?.length || 0,
        availableClaims: claims?.length || 0,
      },
    });
  }, [claims?.length, logFormView, patients?.length, startAction]);

  // ESC key handler
  useEffect(() => {
    const handleEsc = (e) => {
      if (e.key === 'Escape' && !processing) {
        e.stopImmediatePropagation();
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', handleEsc, true);
    return () => window.removeEventListener('keydown', handleEsc, true);
  }, [onClose, processing]);

  // Filter claims when patient is selected
  useEffect(() => {
    if (formData.patientId) {
      const patientClaims = claims.filter(c => c.patient_id?.toString() === formData.patientId);
      setFilteredClaims(patientClaims);
    } else {
      setFilteredClaims(claims);
    }
  }, [formData.patientId, claims]);

  // Auto-populate insurance payer and amounts from selected claim
  useEffect(() => {
    if (formData.claimId) {
      const selectedClaim = claims.find(c => c.id.toString() === formData.claimId);
      if (selectedClaim) {
        // Find insurance payer
        const payer = insurancePayers.find(ip =>
          ip.payer_id === selectedClaim.payer_id || ip.name === selectedClaim.payer
        );
        if (payer) {
          setFormData(prev => ({ ...prev, insurance_payer_id: payer.id }));
        }

        // Auto-populate denial amount with claim amount
        if (selectedClaim.amount) {
          setFormData(prev => ({ ...prev, denial_amount: selectedClaim.amount.toString() }));
        }

        // Auto-populate service date
        if (selectedClaim.service_date) {
          setFormData(prev => ({ ...prev, denied_service_date: selectedClaim.service_date }));
        }
      }
    }
  }, [formData.claimId, claims, insurancePayers]);

  // Auto-calculate appeal deadline (90 days from denial date)
  useEffect(() => {
    if (formData.denial_date) {
      const denialDate = new Date(formData.denial_date);
      denialDate.setDate(denialDate.getDate() + 90);
      const appealDeadline = denialDate.toISOString().split('T')[0];
      setFormData(prev => ({ ...prev, appeal_deadline: appealDeadline }));
    }
  }, [formData.denial_date]);

  const handleSubmit = async (e) => {
    e.preventDefault();

    // Validation
    if (!formData.patientId || !formData.claimId || !formData.denial_amount || !formData.denial_date) {
      addNotification('error', t.denialFormRequiredFields || 'Please fill in all required fields');
      return;
    }

    // Show confirmation before submitting
    setShowConfirmation(true);
  };

  const handleActualSubmit = async () => {
    setProcessing(true);

    const patient = patients.find(p => p.id.toString() === formData.patientId);
    const claim = claims.find(c => c.id.toString() === formData.claimId);

    const denialData = {
      claim_id: formData.claimId,
      patient_id: formData.patientId,
      insurance_payer_id: formData.insurance_payer_id,
      denial_date: formData.denial_date,
      denial_amount: parseFloat(formData.denial_amount),
      denied_service_date: formData.denied_service_date || null,
      denial_reason_code: formData.denial_reason_code,
      denial_reason_description: formData.denial_reason_description,
      denial_category: formData.denial_category,
      appeal_status: 'not_appealed',
      appeal_deadline: formData.appeal_deadline,
      status: 'open',
      eob_number: formData.eob_number,
      era_number: formData.era_number,
      priority: formData.priority,
      notes: formData.notes,
      created_by: 'Current User' // This should come from auth context
    };

    try {
      const result = await api.createDenial(denialData);

      // Log successful creation
      logCreate('NewDenialForm', denialData, {
        module: 'RCM',
        resource_id: result.id,
        patient_id: formData.patientId,
        claim_id: formData.claimId,
        metadata: {
          denial_category: formData.denial_category,
          denial_amount: formData.denial_amount,
          priority: formData.priority,
        },
      });

      addNotification(
        (t.denialFormCreatedFor || 'Denial created successfully for {name} - {claim}').replace('{name}', `${patient?.first_name} ${patient?.last_name}`).replace('{claim}', claim?.claim_number),
        'success'
      );

      // NOT closed here: ConfirmationModal awaits this handler and closes itself
    // afterwards, showing a spinner meanwhile. Closing it first took that away and
    // left the user on a screen with no sign that anything was happening.
      onSuccess(result);
      onClose();
    } catch (error) {
      console.error('Error creating denial:', error);

      // Log error
      logError('NewDenialForm', 'form', error.message || 'Failed to create denial', {
        module: 'RCM',
        patient_id: formData.patientId,
        claim_id: formData.claimId,
        metadata: { formData: denialData },
      });

      addNotification('error', error.message || (t.denialFormCreateFailed || 'Failed to create denial'));
    } finally {
      setProcessing(false);
    }
  };

  const isDark = theme === 'dark';

  return (
    <>
      <form onSubmit={handleSubmit} className="space-y-6">
        {/* Header */}
        <div className="flex items-center justify-between mb-6">
          <div className="flex items-center gap-3">
            <div className={`p-3 rounded-xl ${isDark ? 'bg-red-500/20' : 'bg-red-50'}`}>
              <AlertCircle className="text-red-500" size={24} />
            </div>
            <div>
              <h3 className={`text-xl font-semibold ${isDark ? 'text-white' : 'text-gray-900'}`}>
                {t.denialFormNew || 'New Denial'}
              </h3>
              <p className={`text-sm ${isDark ? 'text-gray-400' : 'text-gray-600'}`}>
                {t.denialFormSubtitle || 'Record claim denial for appeal management'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={processing}
            className={`p-2 rounded-lg transition-colors ${
              isDark
                ? 'hover:bg-gray-700 text-gray-400 hover:text-white'
                : 'hover:bg-gray-100 text-gray-600 hover:text-gray-900'
            }`}
          >
            <X size={20} />
          </button>
        </div>

        {/* Patient & Claim Selection */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className={`block text-sm font-medium mb-2 ${isDark ? 'text-gray-200' : 'text-gray-700'}`}>
              {t.patient || 'Patient'} <span className="text-red-500">*</span>
            </label>
            <ThemedSelect
              theme={theme}
              focusClass="focus:border-red-500 focus:ring-2 focus:ring-red-500/20"
              value={formData.patientId}
              onChange={(e) => setFormData({ ...formData, patientId: e.target.value, claimId: '' })}
              required
            >
              <option value="">{t.denialFormSelectPatient || 'Select patient...'}</option>
              {patients.map((patient) => (
                <option key={patient.id} value={patient.id}>
                  {patient.first_name} {patient.last_name} - {patient.date_of_birth}
                </option>
              ))}
            </ThemedSelect>
          </div>

          <div>
            <label className={`block text-sm font-medium mb-2 ${isDark ? 'text-gray-200' : 'text-gray-700'}`}>
              {t.claim || 'Claim'} <span className="text-red-500">*</span>
            </label>
            <ThemedSelect
              theme={theme}
              focusClass="focus:border-red-500 focus:ring-2 focus:ring-red-500/20"
              value={formData.claimId}
              onChange={(e) => setFormData({ ...formData, claimId: e.target.value })}
              required
              disabled={!formData.patientId}
            >
              <option value="">{t.denialFormSelectClaim || 'Select claim...'}</option>
              {filteredClaims.map((claim) => (
                <option key={claim.id} value={claim.id}>
                  {claim.claim_number} - ${claim.amount} - {claim.status}
                </option>
              ))}
            </ThemedSelect>
          </div>
        </div>

        {/* Insurance Payer (Auto-populated) */}
        <div>
          <label className={`block text-sm font-medium mb-2 ${isDark ? 'text-gray-200' : 'text-gray-700'}`}>
            {t.insurancePayer || 'Insurance Payer'}
          </label>
          <ThemedSelect
            theme={theme}
            focusClass="focus:border-red-500 focus:ring-2 focus:ring-red-500/20"
            value={formData.insurance_payer_id}
            onChange={(e) => setFormData({ ...formData, insurance_payer_id: e.target.value })}
          >
            <option value="">{t.denialFormSelectPayer || 'Select insurance payer...'}</option>
            {insurancePayers.map((payer) => (
              <option key={payer.id} value={payer.id}>
                {payer.name} ({payer.payer_id})
              </option>
            ))}
          </ThemedSelect>
        </div>

        {/* Denial Details */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div>
            <label className={`block text-sm font-medium mb-2 ${isDark ? 'text-gray-200' : 'text-gray-700'}`}>
              {t.denialFormDate || 'Denial Date'} <span className="text-red-500">*</span>
            </label>
            <input
              type="date"
              value={formData.denial_date}
              onChange={(e) => setFormData({ ...formData, denial_date: e.target.value })}
              required
              className={`w-full px-4 py-3 rounded-lg border ${
                isDark
                  ? 'bg-gray-700 border-gray-600 text-white'
                  : 'bg-white border-gray-300 text-gray-900'
              } focus:outline-none focus:ring-2 focus:ring-red-500/20 focus:border-red-500`}
            />
          </div>

          <div>
            <label className={`block text-sm font-medium mb-2 ${isDark ? 'text-gray-200' : 'text-gray-700'}`}>
              {t.denialFormAmount || 'Denial Amount'} <span className="text-red-500">*</span>
            </label>
            <div className="relative">
              <span className={`absolute left-4 top-1/2 transform -translate-y-1/2 ${isDark ? 'text-gray-400' : 'text-gray-500'}`}>
                $
              </span>
              <input
                type="number"
                step="0.01"
                min="0"
                value={formData.denial_amount}
                onChange={(e) => setFormData({ ...formData, denial_amount: e.target.value })}
                required
                className={`w-full pl-8 pr-4 py-3 rounded-lg border ${
                  isDark
                    ? 'bg-gray-700 border-gray-600 text-white placeholder-gray-400'
                    : 'bg-white border-gray-300 text-gray-900 placeholder-gray-500'
                } focus:outline-none focus:ring-2 focus:ring-red-500/20 focus:border-red-500`}
                placeholder="0.00"
              />
            </div>
          </div>

          <div>
            <label className={`block text-sm font-medium mb-2 ${isDark ? 'text-gray-200' : 'text-gray-700'}`}>
              {t.serviceDate || 'Service Date'}
            </label>
            <input
              type="date"
              value={formData.denied_service_date}
              onChange={(e) => setFormData({ ...formData, denied_service_date: e.target.value })}
              className={`w-full px-4 py-3 rounded-lg border ${
                isDark
                  ? 'bg-gray-700 border-gray-600 text-white'
                  : 'bg-white border-gray-300 text-gray-900'
              } focus:outline-none focus:ring-2 focus:ring-red-500/20 focus:border-red-500`}
            />
          </div>
        </div>

        {/* Denial Reason */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className={`block text-sm font-medium mb-2 ${isDark ? 'text-gray-200' : 'text-gray-700'}`}>
              {t.denialFormReasonCode || 'Denial Reason Code'}
            </label>
            <ThemedSelect
              theme={theme}
              focusClass="focus:border-red-500 focus:ring-2 focus:ring-red-500/20"
              value={formData.denial_reason_code}
              onChange={(e) => {
                const selected = denialReasonCodes.find(r => r.code === e.target.value);
                setFormData({
                  ...formData,
                  denial_reason_code: e.target.value,
                  denial_reason_description: selected ? selected.english : formData.denial_reason_description
                });
              }}
            >
              <option value="">{t.denialFormSelectReasonCode || 'Select reason code...'}</option>
              {denialReasonCodes.map((reason) => (
                <option key={reason.code} value={reason.code}>
                  {reason.code} - {reason.description}
                </option>
              ))}
            </ThemedSelect>
          </div>

          <div>
            <label className={`block text-sm font-medium mb-2 ${isDark ? 'text-gray-200' : 'text-gray-700'}`}>
              {t.denialFormCategory || 'Denial Category'}
            </label>
            <ThemedSelect
              theme={theme}
              focusClass="focus:border-red-500 focus:ring-2 focus:ring-red-500/20"
              value={formData.denial_category}
              onChange={(e) => setFormData({ ...formData, denial_category: e.target.value })}
            >
              {denialCategories.map((category) => (
                <option key={category.value} value={category.value}>
                  {category.label}
                </option>
              ))}
            </ThemedSelect>
          </div>
        </div>

        {/* Denial Reason Description */}
        <div>
          <label className={`block text-sm font-medium mb-2 ${isDark ? 'text-gray-200' : 'text-gray-700'}`}>
            {t.denialFormReasonDescription || 'Denial Reason Description'}
          </label>
          <textarea
            value={formData.denial_reason_description}
            onChange={(e) => setFormData({ ...formData, denial_reason_description: e.target.value })}
            rows={2}
            className={`w-full px-4 py-3 rounded-lg border ${
              isDark
                ? 'bg-gray-700 border-gray-600 text-white placeholder-gray-400'
                : 'bg-white border-gray-300 text-gray-900 placeholder-gray-500'
            } focus:outline-none focus:ring-2 focus:ring-red-500/20 focus:border-red-500`}
            placeholder={t.denialFormReasonDescriptionPlaceholder || 'Detailed reason for denial...'}
          />
        </div>

        {/* Appeal Deadline & Priority */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className={`block text-sm font-medium mb-2 ${isDark ? 'text-gray-200' : 'text-gray-700'}`}>
              {t.denialFormAppealDeadline || 'Appeal Deadline'} <span className="text-xs text-gray-400">{t.denialFormAppealAuto || '(Auto-calculated: 90 days)'}</span>
            </label>
            <input
              type="date"
              value={formData.appeal_deadline}
              onChange={(e) => setFormData({ ...formData, appeal_deadline: e.target.value })}
              className={`w-full px-4 py-3 rounded-lg border ${
                isDark
                  ? 'bg-gray-700 border-gray-600 text-white'
                  : 'bg-white border-gray-300 text-gray-900'
              } focus:outline-none focus:ring-2 focus:ring-red-500/20 focus:border-red-500`}
            />
          </div>

          <div>
            <label className={`block text-sm font-medium mb-2 ${isDark ? 'text-gray-200' : 'text-gray-700'}`}>
              {t.priority || 'Priority'}
            </label>
            <ThemedSelect
              theme={theme}
              focusClass="focus:border-red-500 focus:ring-2 focus:ring-red-500/20"
              value={formData.priority}
              onChange={(e) => setFormData({ ...formData, priority: e.target.value })}
            >
              {priorities.map((priority) => (
                <option key={priority.id} value={priority.id}>
                  {priority.name}
                </option>
              ))}
            </ThemedSelect>
          </div>
        </div>

        {/* ERA/EOB Numbers */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className={`block text-sm font-medium mb-2 ${isDark ? 'text-gray-200' : 'text-gray-700'}`}>
              {t.denialFormEraNumber || 'ERA Number'}
            </label>
            <input
              type="text"
              value={formData.era_number}
              onChange={(e) => setFormData({ ...formData, era_number: e.target.value })}
              className={`w-full px-4 py-3 rounded-lg border ${
                isDark
                  ? 'bg-gray-700 border-gray-600 text-white placeholder-gray-400'
                  : 'bg-white border-gray-300 text-gray-900 placeholder-gray-500'
              } focus:outline-none focus:ring-2 focus:ring-red-500/20 focus:border-red-500`}
              placeholder={t.denialFormEraPlaceholder || 'Electronic Remittance Advice #'}
            />
          </div>

          <div>
            <label className={`block text-sm font-medium mb-2 ${isDark ? 'text-gray-200' : 'text-gray-700'}`}>
              {t.denialFormEobNumber || 'EOB Number'}
            </label>
            <input
              type="text"
              value={formData.eob_number}
              onChange={(e) => setFormData({ ...formData, eob_number: e.target.value })}
              className={`w-full px-4 py-3 rounded-lg border ${
                isDark
                  ? 'bg-gray-700 border-gray-600 text-white placeholder-gray-400'
                  : 'bg-white border-gray-300 text-gray-900 placeholder-gray-500'
              } focus:outline-none focus:ring-2 focus:ring-red-500/20 focus:border-red-500`}
              placeholder={t.denialFormEobPlaceholder || 'Explanation of Benefits #'}
            />
          </div>
        </div>

        {/* Notes */}
        <div>
          <div className="flex items-center justify-between gap-2 mb-2">
            <label className={`block text-sm font-medium ${isDark ? 'text-gray-200' : 'text-gray-700'}`}>
              {t.notes || 'Notes'}
            </label>
            {/* AI reviews the denial and drafts an appeal; only on click, inserted only after review */}
            <AIAssistButton featureKey="claim_scrubbing" theme={theme}
              patientId={formData.patientId || null} entityType="claim" entityId={formData.claimId || null}
              labelKey="aiDraftAppeal" label={t.aiDraftAppeal || 'Draft appeal'}
              getInput={() => {
                const claim = (claims || []).find((c) => String(c.id) === String(formData.claimId));
                return [
                  claim && `Claim: ${claim.claim_number || claim.claimNumber || claim.id}, amount ${claim.amount || ''}, codes ${claim.diagnosis_codes || claim.diagnosisCodes || ''} ${claim.procedure_codes || claim.procedureCodes || ''}`,
                  `Denial reason: ${formData.denial_reason_code || ''} ${formData.denial_reason_description || ''}`,
                  formData.denial_amount && `Denied amount: ${formData.denial_amount}`,
                  formData.notes && `Notes: ${formData.notes}`,
                ].filter(Boolean).join('\n');
              }}
              onApply={(text) => setFormData((prev) => ({ ...prev, notes: text }))} />
          </div>
          <textarea
            value={formData.notes}
            onChange={(e) => setFormData({ ...formData, notes: e.target.value })}
            rows={3}
            className={`w-full px-4 py-3 rounded-lg border ${
              isDark
                ? 'bg-gray-700 border-gray-600 text-white placeholder-gray-400'
                : 'bg-white border-gray-300 text-gray-900 placeholder-gray-500'
            } focus:outline-none focus:ring-2 focus:ring-red-500/20 focus:border-red-500`}
            placeholder={t.denialFormNotesPlaceholder || 'Additional notes about this denial...'}
          />
        </div>

        {/* Action Buttons */}
        <div className="flex gap-3 pt-4">
          <button
            type="submit"
            disabled={processing}
            className="flex-1 bg-red-500 hover:bg-red-600 text-white px-6 py-3 rounded-lg font-medium transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
          >
            <Save size={20} />
            {processing ? (t.denialFormCreating || 'Creating...') : (t.denialFormCreate || 'Create Denial')}
          </button>
          <button
            type="button"
            onClick={onClose}
            disabled={processing}
            className={`px-6 py-3 rounded-lg font-medium transition-colors ${
              isDark
                ? 'bg-gray-700 hover:bg-gray-600 text-white'
                : 'bg-gray-200 hover:bg-gray-300 text-gray-900'
            } disabled:opacity-50 disabled:cursor-not-allowed`}
          >
            {t.cancel || 'Cancel'}
          </button>
        </div>
      </form>

      {/* Confirmation Modal */}
      {showConfirmation && (
        <ConfirmationModal
          theme={theme}
          title={t.denialFormConfirmTitle || 'Confirm Denial'}
          message={
            <div className="space-y-2">
              <p>{t.denialFormReviewDetails || 'Please review the denial details:'}</p>
              <div className={`mt-4 p-4 rounded-lg ${isDark ? 'bg-gray-700' : 'bg-gray-50'}`}>
                <p><strong>{t.denialFormAmountColon || 'Denial Amount:'}</strong> ${formData.denial_amount}</p>
                <p><strong>{t.denialFormDateColon || 'Denial Date:'}</strong> {formData.denial_date}</p>
                <p><strong>{t.denialFormAppealDeadlineColon || 'Appeal Deadline:'}</strong> {formData.appeal_deadline}</p>
                <p><strong>{t.denialFormCategoryColon || 'Category:'}</strong> {categoryLabel(formData.denial_category)}</p>
                <p><strong>{t.denialFormPriorityColon || 'Priority:'}</strong> {((priorities.find((pr) => pr.id === formData.priority) || {}).name || formData.priority).toLowerCase()}</p>
              </div>
            </div>
          }
          isOpen={showConfirmation}
          onConfirm={handleActualSubmit}
          onClose={() => setShowConfirmation(false)}
          confirmText={t.denialFormCreate || 'Create Denial'}
        />
      )}
    </>
  );
};

export default NewDenialForm;
