import React, { useState, useEffect } from 'react';
import { FileCheck, X, Save } from 'lucide-react';
import { useAudit } from '../../hooks/useAudit';
import ThemedSelect from './ThemedSelect';
import { getTranslations } from '../../config/translations';
import { useOptionalApp } from '../../context/AppContext';

const useT = () => getTranslations(useOptionalApp()?.language || 'en');

const NewConsentFormForm = ({ theme, api, patients, editingConsent, onClose, onSuccess, addNotification }) => {
  const t = useT();
  const { logFormView, logCreate, logUpdate, logError, startAction } = useAudit();
  const [formData, setFormData] = useState({
    patient_id: editingConsent?.patient_id || '',
    consent_type: editingConsent?.consent_type || 'treatment',
    consent_title: editingConsent?.consent_title || '',
    consent_description: editingConsent?.consent_description || '',
    consent_content: editingConsent?.consent_content || '',
    version: editingConsent?.version || '1.0',
    status: editingConsent?.status || 'pending'
  });

  const [processing, setProcessing] = useState(false);

  // Log form view on mount
  useEffect(() => {
    startAction();
    logFormView('NewConsentFormForm', {
      module: 'Admin',
      patient_id: editingConsent?.patient_id,
      metadata: {
        mode: editingConsent ? 'edit' : 'create',
        consent_type: editingConsent?.consent_type,
      },
    });
  }, [editingConsent, logFormView, startAction]);

  const consentTypes = [
    { id: 'treatment', name: t.consentFormTypeTreatment || 'Treatment Consent' },
    { id: 'privacy', name: t.consentFormTypePrivacy || 'Privacy & HIPAA' },
    { id: 'release_of_information', name: t.consentFormTypeRelease || 'Release of Information' },
    { id: 'financial', name: t.consentFormTypeFinancial || 'Financial Responsibility' },
    { id: 'research', name: t.consentFormTypeResearch || 'Research Participation' },
    { id: 'telehealth', name: t.consentFormTypeTelehealth || 'Telehealth Services' },
    { id: 'custom', name: t.consentFormTypeCustom || 'Custom Consent' }
  ];

  const statusOptions = [
    { id: 'pending', name: t.consentFormStatusPending || 'Pending Signature' },
    { id: 'signed', name: t.consentFormStatusSigned || 'Signed' },
    { id: 'declined', name: t.campOutcomeDeclined || 'Declined' },
    { id: 'expired', name: t.invExpired || 'Expired' },
    { id: 'revoked', name: t.consentFormStatusRevoked || 'Revoked' }
  ];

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

  const handleSubmit = async (e) => {
    e.preventDefault();
    setProcessing(true);

    const patient = patients.find(p => p.id?.toString() === formData.patient_id);

    const consentData = {
      patient_id: formData.patient_id,
      consent_type: formData.consent_type,
      consent_title: formData.consent_title,
      consent_description: formData.consent_description,
      consent_content: formData.consent_content,
      version: formData.version,
      status: formData.status
    };

    try {
      let result;
      if (editingConsent) {
        result = await api.updateConsentForm(editingConsent.id, consentData);

        // Log update
        logUpdate('NewConsentFormForm', editingConsent, consentData, {
          module: 'Admin',
          resource_id: editingConsent.id,
          patient_id: formData.patient_id,
          metadata: {
            consent_type: consentData.consent_type,
            consent_title: consentData.consent_title,
            status: consentData.status,
          },
        });

        const patientName = patient ? `${patient.first_name} ${patient.last_name}` : (t.consentFormPatientFallback || 'patient');
        await addNotification('success', (t.consentFormUpdatedFor || 'Consent form updated successfully for {name}').replace('{name}', patientName));
      } else {
        result = await api.createConsentForm(consentData);

        // Log creation
        logCreate('NewConsentFormForm', consentData, {
          module: 'Admin',
          resource_id: result.id,
          patient_id: formData.patient_id,
          metadata: {
            consent_type: consentData.consent_type,
            consent_title: consentData.consent_title,
            status: consentData.status,
          },
        });

        const patientName = patient ? `${patient.first_name} ${patient.last_name}` : (t.consentFormPatientFallback || 'patient');
        await addNotification('success', (t.consentFormCreatedFor || 'Consent form created successfully for {name}').replace('{name}', patientName));
      }

      onSuccess(result);
    } catch (err) {
      console.error('Error saving consent form:', err);
      await addNotification('error', editingConsent ? (t.consentFormUpdateFailed || 'Failed to update consent form') : (t.consentFormCreateFailed || 'Failed to create consent form'));

      // Log error
      logError('NewConsentFormForm', 'form', err.message || `Failed to ${editingConsent ? 'update' : 'create'} consent form`, {
        module: 'Admin',
        patient_id: formData.patient_id,
        metadata: { formData: consentData, mode: editingConsent ? 'edit' : 'create' },
      });
    } finally {
      setProcessing(false);
    }
  };

  return (
    <div className={`h-full flex flex-col ${theme === 'dark' ? 'bg-slate-900' : 'bg-gray-50'}`}>
      <div className={`p-6 border-b flex items-center justify-between bg-gradient-to-r from-purple-500/10 to-pink-500/10 ${theme === 'dark' ? 'bg-slate-900 border-slate-700' : 'bg-white border-gray-300'}`}>
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 bg-gradient-to-br from-purple-500 to-pink-500 rounded-lg flex items-center justify-center">
            <FileCheck className={`w-5 h-5 ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`} />
          </div>
          <h2 className={`text-2xl font-bold ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>
            {editingConsent ? (t.consentFormEditTitle || 'Edit Consent Form') : (t.consentFormNewTitle || 'New Consent Form')}
          </h2>
        </div>
        {!processing && (
          <button onClick={onClose} className={`p-2 rounded-lg transition-colors ${theme === 'dark' ? 'hover:bg-slate-800' : 'hover:bg-gray-100'}`}>
            <X className={`w-5 h-5 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-600'}`} />
          </button>
        )}
      </div>

      <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-6">
        <div className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className={`block text-sm font-medium mb-2 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>
                {t.patient || 'Patient'} <span className="text-red-400">*</span>
              </label>
              <ThemedSelect
                theme={theme}
                focusClass="focus:border-purple-500"
                required
                disabled={processing}
                value={formData.patient_id}
                onChange={(e) => setFormData({...formData, patient_id: e.target.value})}
              >
                <option value="">{t.selectPatient || 'Select Patient'}</option>
                {patients.map(p => (
                  <option key={p.id} value={p.id}>{p.first_name} {p.last_name} - {p.mrn}</option>
                ))}
              </ThemedSelect>
            </div>

            <div>
              <label className={`block text-sm font-medium mb-2 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>
                {t.consentFormTypeLabel || 'Consent Type'} <span className="text-red-400">*</span>
              </label>
              <ThemedSelect
                theme={theme}
                focusClass="focus:border-purple-500"
                required
                disabled={processing}
                value={formData.consent_type}
                onChange={(e) => setFormData({...formData, consent_type: e.target.value})}
              >
                {consentTypes.map(type => (
                  <option key={type.id} value={type.id}>{type.name}</option>
                ))}
              </ThemedSelect>
            </div>
          </div>

          <div>
            <label className={`block text-sm font-medium mb-2 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>
              {t.consentFormTitleLabel || 'Consent Title'} <span className="text-red-400">*</span>
            </label>
            <input
              type="text"
              required
              disabled={processing}
              value={formData.consent_title}
              onChange={(e) => setFormData({...formData, consent_title: e.target.value})}
              placeholder={t.consentFormTitlePlaceholder || 'e.g., Informed Consent for Treatment'}
              className={`w-full px-4 py-2 border rounded-lg focus:outline-none focus:border-purple-500 ${theme === 'dark' ? 'bg-slate-800 border-slate-700 text-white placeholder-slate-500' : 'bg-gray-100 border-gray-300 text-gray-900 placeholder-gray-400'}`}
            />
          </div>

          <div>
            <label className={`block text-sm font-medium mb-2 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>
              {t.description || 'Description'}
            </label>
            <textarea
              disabled={processing}
              value={formData.consent_description}
              onChange={(e) => setFormData({...formData, consent_description: e.target.value})}
              rows="2"
              placeholder={t.consentFormDescPlaceholder || 'Brief description of the consent form...'}
              className={`w-full px-4 py-2 border rounded-lg focus:outline-none focus:border-purple-500 resize-none ${theme === 'dark' ? 'bg-slate-800 border-slate-700 text-white placeholder-slate-500' : 'bg-gray-100 border-gray-300 text-gray-900 placeholder-gray-400'}`}
            />
          </div>

          <div>
            <label className={`block text-sm font-medium mb-2 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>
              {t.consentFormContentLabel || 'Consent Content'} <span className="text-red-400">*</span>
            </label>
            <textarea
              required
              disabled={processing}
              value={formData.consent_content}
              onChange={(e) => setFormData({...formData, consent_content: e.target.value})}
              rows="8"
              placeholder={t.consentFormContentPlaceholder || 'Enter the full text of the consent form...'}
              className={`w-full px-4 py-2 border rounded-lg focus:outline-none focus:border-purple-500 resize-none ${theme === 'dark' ? 'bg-slate-800 border-slate-700 text-white placeholder-slate-500' : 'bg-gray-100 border-gray-300 text-gray-900 placeholder-gray-400'}`}
            />
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className={`block text-sm font-medium mb-2 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>
                {t.version || 'Version'} <span className="text-red-400">*</span>
              </label>
              <input
                type="text"
                required
                disabled={processing}
                value={formData.version}
                onChange={(e) => setFormData({...formData, version: e.target.value})}
                placeholder={t.consentFormVersionPlaceholder || 'e.g., 1.0, 2.1'}
                className={`w-full px-4 py-2 border rounded-lg focus:outline-none focus:border-purple-500 ${theme === 'dark' ? 'bg-slate-800 border-slate-700 text-white placeholder-slate-500' : 'bg-gray-100 border-gray-300 text-gray-900 placeholder-gray-400'}`}
              />
            </div>

            <div>
              <label className={`block text-sm font-medium mb-2 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>
                {t.status || 'Status'} <span className="text-red-400">*</span>
              </label>
              <ThemedSelect
                theme={theme}
                focusClass="focus:border-purple-500"
                required
                disabled={processing}
                value={formData.status}
                onChange={(e) => setFormData({...formData, status: e.target.value})}
              >
                {statusOptions.map(status => (
                  <option key={status.id} value={status.id}>{status.name}</option>
                ))}
              </ThemedSelect>
            </div>
          </div>
        </div>

        <div className={`flex gap-3 mt-6 pt-6 border-t ${theme === 'dark' ? 'border-slate-700' : 'border-gray-300'}`}>
          <button
            type="button"
            onClick={onClose}
            disabled={processing}
            className={`flex-1 px-6 py-3 rounded-lg font-medium transition-colors ${
              processing ? 'opacity-50 cursor-not-allowed' : ''
            } ${theme === 'dark' ? 'bg-slate-700 hover:bg-slate-600 text-white' : 'bg-gray-200 hover:bg-gray-300 text-gray-900'}`}
          >
            {t.cancel || 'Cancel'}
          </button>
          <button
            type="submit"
            disabled={processing}
            className={`flex-1 px-6 py-3 bg-gradient-to-r from-purple-500 to-pink-500 hover:from-purple-600 hover:to-pink-600 rounded-lg font-medium transition-colors flex items-center justify-center gap-2 ${
              processing ? 'opacity-75 cursor-wait' : ''
            } text-white`}
          >
            {processing ? (
              <>
                <div className="animate-spin rounded-full h-5 w-5 border-b-2 border-white"></div>
                {t.saving || 'Saving...'}
              </>
            ) : (
              <>
                <Save className="w-5 h-5" />
                {editingConsent ? (t.consentFormUpdateBtn || 'Update Consent') : (t.consentFormCreateBtn || 'Create Consent')}
              </>
            )}
          </button>
        </div>
      </form>
    </div>
  );
};

export default NewConsentFormForm;
