import React, { useState, useEffect } from 'react';
import { GitBranch, X, Save } from 'lucide-react';
import { useAudit } from '../../hooks/useAudit';
import ThemedSelect from './ThemedSelect';
import { getTranslations } from '../../config/translations';
import { useOptionalApp } from '../../context/AppContext';

const useT = () => getTranslations(useOptionalApp()?.language || 'en');

const NewIntakeFlowForm = ({ theme, api, patients, editingFlow, onClose, onSuccess, addNotification }) => {
  const t = useT();
  const { logFormView, logCreate, logUpdate, logError, startAction } = useAudit();
  const [formData, setFormData] = useState({
    patient_id: editingFlow?.patient_id || '',
    flow_type: editingFlow?.flow_type || 'new_patient',
    flow_name: editingFlow?.flow_name || '',
    total_steps: editingFlow?.total_steps || 5,
    current_step: editingFlow?.current_step || 1,
    status: editingFlow?.status || 'in_progress',
    notes: editingFlow?.notes || ''
  });

  const [processing, setProcessing] = useState(false);

  const flowTypes = [
    { id: 'new_patient', name: t.intakeFlowTypeNewPatient || 'New Patient Onboarding' },
    { id: 'annual_checkup', name: t.intakeFlowTypeAnnual || 'Annual Checkup' },
    { id: 'pre_surgery', name: t.intakeFlowTypePreSurgery || 'Pre-Surgery Preparation' },
    { id: 'custom', name: t.intakeFlowTypeCustom || 'Custom Workflow' }
  ];

  const statusOptions = [
    { id: 'in_progress', name: t.inProgress || 'In Progress' },
    { id: 'completed', name: t.completed || 'Completed' },
    { id: 'abandoned', name: t.intakeFlowStatusAbandoned || 'Abandoned' },
    { id: 'expired', name: t.invExpired || 'Expired' }
  ];

  // Log form view on mount
  useEffect(() => {
    startAction();
    logFormView('NewIntakeFlowForm', {
      module: 'Patient Intake',
      metadata: {
        mode: editingFlow ? 'edit' : 'create',
        flow_id: editingFlow?.id || null,
        availablePatients: patients?.length || 0,
      },
    });
  }, [editingFlow, logFormView, patients?.length, startAction]);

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

    const flowData = {
      patient_id: formData.patient_id,
      flow_type: formData.flow_type,
      flow_name: formData.flow_name,
      total_steps: parseInt(formData.total_steps),
      current_step: parseInt(formData.current_step),
      status: formData.status,
      notes: formData.notes
    };

    try {
      let result;
      if (editingFlow) {
        result = await api.updateIntakeFlow(editingFlow.id, flowData);

        // Log successful update
        logUpdate('NewIntakeFlowForm', flowData, {
          module: 'Patient Intake',
          resource_id: editingFlow.id,
          patient_id: formData.patient_id,
          metadata: {
            flow_type: formData.flow_type,
            flow_name: formData.flow_name,
            status: formData.status,
          },
        });

        const patientName = patient ? `${patient.first_name} ${patient.last_name}` : (t.intakeFlowPatientFallback || 'patient');
        await addNotification('success', (t.intakeFlowUpdatedFor || 'Intake flow updated successfully for {name}').replace('{name}', patientName));
      } else {
        result = await api.createIntakeFlow(flowData);

        // Log successful creation
        logCreate('NewIntakeFlowForm', flowData, {
          module: 'Patient Intake',
          resource_id: result.id,
          patient_id: formData.patient_id,
          metadata: {
            flow_type: formData.flow_type,
            flow_name: formData.flow_name,
            total_steps: formData.total_steps,
          },
        });

        const patientName = patient ? `${patient.first_name} ${patient.last_name}` : (t.intakeFlowPatientFallback || 'patient');
        await addNotification('success', (t.intakeFlowCreatedFor || 'Intake flow created successfully for {name}').replace('{name}', patientName));
      }

      onSuccess(result);
    } catch (err) {
      console.error('Error saving intake flow:', err);

      // Log error
      logError('NewIntakeFlowForm', 'form', err.message || (editingFlow ? 'Failed to update intake flow' : 'Failed to create intake flow'), {
        module: 'Patient Intake',
        patient_id: formData.patient_id,
        metadata: { formData: flowData },
      });

      await addNotification('error', editingFlow ? (t.intakeFlowUpdateFailed || 'Failed to update intake flow') : (t.intakeFlowCreateFailed || 'Failed to create intake flow'));
    } finally {
      setProcessing(false);
    }
  };

  return (
    <div className={`h-full flex flex-col ${theme === 'dark' ? 'bg-slate-900' : 'bg-gray-50'}`}>
      <div className={`p-6 border-b flex items-center justify-between bg-gradient-to-r from-green-500/10 to-emerald-500/10 ${theme === 'dark' ? 'bg-slate-900 border-slate-700' : 'bg-white border-gray-300'}`}>
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 bg-gradient-to-br from-green-500 to-emerald-500 rounded-lg flex items-center justify-center">
            <GitBranch className={`w-5 h-5 ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`} />
          </div>
          <h2 className={`text-2xl font-bold ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>
            {editingFlow ? (t.intakeFlowEditTitle || 'Edit Intake Flow') : (t.intakeFlowNewTitle || 'New Intake Flow')}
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
                focusClass="focus:border-green-500"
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
                {t.intakeFlowTypeLabel || 'Flow Type'} <span className="text-red-400">*</span>
              </label>
              <ThemedSelect
                theme={theme}
                focusClass="focus:border-green-500"
                required
                disabled={processing}
                value={formData.flow_type}
                onChange={(e) => setFormData({...formData, flow_type: e.target.value})}
              >
                {flowTypes.map(type => (
                  <option key={type.id} value={type.id}>{type.name}</option>
                ))}
              </ThemedSelect>
            </div>
          </div>

          <div>
            <label className={`block text-sm font-medium mb-2 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>
              {t.intakeFlowNameLabel || 'Flow Name'} <span className="text-red-400">*</span>
            </label>
            <input
              type="text"
              required
              disabled={processing}
              value={formData.flow_name}
              onChange={(e) => setFormData({...formData, flow_name: e.target.value})}
              placeholder={t.intakeFlowNamePlaceholder || 'e.g., New Patient Onboarding - John Doe'}
              className={`w-full px-4 py-2 border rounded-lg focus:outline-none focus:border-green-500 ${theme === 'dark' ? 'bg-slate-800 border-slate-700 text-white placeholder-slate-500' : 'bg-gray-100 border-gray-300 text-gray-900 placeholder-gray-400'}`}
            />
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label className={`block text-sm font-medium mb-2 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>
                {t.intakeFlowTotalSteps || 'Total Steps'} <span className="text-red-400">*</span>
              </label>
              <input
                type="number"
                required
                disabled={processing}
                min="1"
                max="20"
                value={formData.total_steps}
                onChange={(e) => setFormData({...formData, total_steps: e.target.value})}
                className={`w-full px-4 py-2 border rounded-lg focus:outline-none focus:border-green-500 ${theme === 'dark' ? 'bg-slate-800 border-slate-700 text-white' : 'bg-gray-100 border-gray-300 text-gray-900'}`}
              />
            </div>

            <div>
              <label className={`block text-sm font-medium mb-2 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>
                {t.intakeFlowCurrentStep || 'Current Step'} <span className="text-red-400">*</span>
              </label>
              <input
                type="number"
                required
                disabled={processing}
                min="1"
                max={formData.total_steps}
                value={formData.current_step}
                onChange={(e) => setFormData({...formData, current_step: e.target.value})}
                className={`w-full px-4 py-2 border rounded-lg focus:outline-none focus:border-green-500 ${theme === 'dark' ? 'bg-slate-800 border-slate-700 text-white' : 'bg-gray-100 border-gray-300 text-gray-900'}`}
              />
            </div>

            <div>
              <label className={`block text-sm font-medium mb-2 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>
                {t.status || 'Status'} <span className="text-red-400">*</span>
              </label>
              <ThemedSelect
                theme={theme}
                focusClass="focus:border-green-500"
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

          <div>
            <label className={`block text-sm font-medium mb-2 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>
              {t.notes || 'Notes'}
            </label>
            <textarea
              disabled={processing}
              value={formData.notes}
              onChange={(e) => setFormData({...formData, notes: e.target.value})}
              rows="4"
              placeholder={t.intakeFlowNotesPlaceholder || 'Add notes about the workflow progress...'}
              className={`w-full px-4 py-2 border rounded-lg focus:outline-none focus:border-green-500 resize-none ${theme === 'dark' ? 'bg-slate-800 border-slate-700 text-white placeholder-slate-500' : 'bg-gray-100 border-gray-300 text-gray-900 placeholder-gray-400'}`}
            />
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
            className={`flex-1 px-6 py-3 bg-gradient-to-r from-green-500 to-emerald-500 hover:from-green-600 hover:to-emerald-600 rounded-lg font-medium transition-colors flex items-center justify-center gap-2 ${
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
                {editingFlow ? (t.intakeFlowUpdateBtn || 'Update Flow') : (t.intakeFlowCreateBtn || 'Create Flow')}
              </>
            )}
          </button>
        </div>
      </form>
    </div>
  );
};

export default NewIntakeFlowForm;
