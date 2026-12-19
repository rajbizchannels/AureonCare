import React, { useState, useEffect } from 'react';
import { Upload, X, FileText, Image, File, Calendar } from 'lucide-react';
import ConfirmationModal from '../modals/ConfirmationModal';
import { useAudit } from '../../hooks/useAudit';
import api, { apiFetch } from '../../api/apiService';
import ThemedSelect from './ThemedSelect';
import { guidelineText, noteFor } from '../../utils/uploadGuidelines';
import { useOptionalApp } from '../../context/AppContext';
import useAcceptedTypes, { refusalFor } from '../../hooks/useAcceptedTypes';

const readFileAsBase64 = (file) =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
    reader.onerror = () => reject(new Error(`Could not read ${file.name}`));
    reader.readAsDataURL(file);
  });

/** Secure messaging's per-file cap, which a portal upload travels through. */
const PORTAL_MAX_BYTES = 5 * 1024 * 1024;

/**
 * `portal`: the patient is uploading from their portal. The staff endpoint is not theirs
 * to call, so the file goes to their care team as a secure message instead, the way the
 * mobile app sends it. The server files it in their records as "awaiting review", which
 * puts it in the practice's Approvals queue.
 */
const MedicalRecordUploadForm = ({ patientId, onSuccess, onCancel, theme = 'light', providers = [], portal = false }) => {
  const acceptLists = useAcceptedTypes('medical_records');
  const lang = useOptionalApp()?.language || 'en';
  const { logFormView, logCreate, logError, startAction } = useAudit();
  const [formData, setFormData] = useState({
    title: '',
    description: '',
    classification: 'General',
    providerId: '',
    recordDate: new Date().toISOString().split('T')[0],
    // 'local' keeps the document on this server, which is what an
    // on-premises install wants. Cloud options appear only once a provider is
    // connected in Admin Settings.
    destination: 'local',
    file: null
  });
  const [storageProviders, setStorageProviders] = useState([]);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState('');
  // Upload scanning: a file held for a security review, or accepted with active content removed.
  const [notice, setNotice] = useState('');
  const [preview, setPreview] = useState(null);
  const [showConfirmation, setShowConfirmation] = useState(false);

  // Which cloud destinations are available to offer.
  useEffect(() => {
    if (portal) return undefined; // patients do not choose where the practice stores files
    let cancelled = false;
    apiFetch('/backup/cloud/providers')
      .then(r => (r.ok ? r.json() : { providers: [] }))
      .then(d => { if (!cancelled) setStorageProviders(d.providers || []); })
      .catch(() => { if (!cancelled) setStorageProviders([]); });
    return () => { cancelled = true; };
  }, [portal]);

  // Log form view on mount
  useEffect(() => {
    startAction();
    logFormView('MedicalRecordUploadForm', {
      module: 'EHR',
      patient_id: patientId,
      metadata: {
        availableProviders: providers?.length || 0,
      },
    });
  }, [logFormView, patientId, providers?.length, startAction]);

  const classifications = [
    'General',
    'Lab Results',
    'Imaging',
    'Prescription',
    'Vaccination Record',
    'Insurance',
    'Consultation Notes',
    'Surgery Report',
    'Discharge Summary',
    'Other'
  ];

  const handleFileChange = (e) => {
    const file = e.target.files[0];
    if (file) {
      // Validate file size (10MB limit)
      if (file.size > (portal ? PORTAL_MAX_BYTES : 10 * 1024 * 1024)) {
        setError(`File size must be less than ${portal ? 5 : 10}MB`);
        return;
      }

      // Only the types the practice accepts (Settings → Security → File security).
      const typeIssue = refusalFor(file, acceptLists);
      if (typeIssue) {
        setError(typeIssue);
        return;
      }

      setFormData({ ...formData, file });
      setError('');

      // Create preview for images
      if (file.type.startsWith('image/')) {
        const reader = new FileReader();
        reader.onloadend = () => {
          setPreview(reader.result);
        };
        reader.readAsDataURL(file);
      } else {
        setPreview(null);
      }
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();

    if (!formData.file) {
      setError('Please select a file to upload');
      return;
    }

    if (!formData.title.trim()) {
      setError('Please enter a title for this record');
      return;
    }

    // Show confirmation before uploading
    setShowConfirmation(true);
  };

  const sendAsPatient = async () => {
    const team = await api.getMessageCareTeam();
    const members = Array.isArray(team) ? team.filter((m) => m && m.id) : [];
    const recipient = members.find((m) => m.id === formData.providerId) || members[0];
    if (!recipient) {
      throw new Error('Your practice has not set up anyone to receive documents yet. Please contact the practice.');
    }
    const title = formData.title.trim();
    const description = formData.description.trim();
    const thread = await api.createMessageThread({
      subject: `Document: ${title}`,
      body: description || `I have uploaded "${title}" for my records.`,
      participants: [{ kind: recipient.kind || 'user', id: recipient.id }],
    });
    const sent = await api.sendMessage(thread.id, {
      body: `Attached: ${formData.file.name}`,
      attachments: [{
        fileName: formData.file.name,
        mimeType: formData.file.type || 'application/octet-stream',
        contentBase64: await readFileAsBase64(formData.file),
        disposition: 'records',
        title,
        note: description || title,
      }],
    });
    const refused = (sent && sent.refused) || [];
    const held = (sent && sent.held) || [];
    if (refused.length) throw new Error(refused.map((r) => r.message).filter(Boolean).join(' ') || 'This file was not accepted.');
    setFormData((f) => ({ ...f, title: '', description: '', file: null }));
    setPreview(null);
    if (held.length) {
      setNotice(held.map((h) => h.message).filter(Boolean).join(' ') || 'The file is being held for a security review.');
      return;
    }
    if (onSuccess) onSuccess({ threadId: thread.id, pendingReview: true });
  };

  const handleActualSubmit = async () => {
    setUploading(true);
    setError('');

    const uploadData = {
      title: formData.title,
      description: formData.description,
      classification: formData.classification,
      fileName: formData.file?.name,
      fileSize: formData.file?.size,
      fileType: formData.file?.type,
    };

    if (portal) {
      try {
        await sendAsPatient();
      } catch (error) {
        console.error('Upload error:', error);
        setError(error.message || 'Failed to upload file');
      } finally {
        setUploading(false);
      }
      return;
    }

    try {
      const uploadFormData = new FormData();
      uploadFormData.append('file', formData.file);
      uploadFormData.append('patientId', patientId);
      uploadFormData.append('title', formData.title);
      uploadFormData.append('description', formData.description);
      uploadFormData.append('classification', formData.classification);
      uploadFormData.append('recordDate', formData.recordDate);
      uploadFormData.append('destination', formData.destination);
      if (formData.providerId) {
        uploadFormData.append('providerId', formData.providerId);
      }

      const response = await apiFetch('/medical-records/with-file', {
        method: 'POST',
        body: uploadFormData
      });

      if (!response.ok) {
        const errorData = await response.json();
        throw new Error(errorData.error || 'Upload failed');
      }

      const result = await response.json();
      setNotice('');

      // Held for a security review: nothing was filed yet. The practice's reviewers release
      // it (it is then filed with these details) or block it.
      if (response.status === 202 && result.held) {
        setNotice(result.message || 'The file is being held for a security review.');
        setFormData((f) => ({ ...f, file: null }));
        setPreview(null);
        return;
      }
      if (result.securityNote) setNotice(result.securityNote);

      // The record saved but the cloud copy did not. Say so rather than
      // letting the clinician believe the document reached the provider.
      if (result.cloudError) {
        setError(`Saved to this server, but the copy to the cloud failed: ${result.cloudError}`);
      }

      // Log successful upload
      logCreate('MedicalRecordUploadForm', uploadData, {
        module: 'EHR',
        resource_id: result.id,
        patient_id: patientId,
        provider_id: formData.providerId || undefined,
        metadata: {
          classification: formData.classification,
          fileName: formData.file?.name,
          fileSize: formData.file?.size,
        },
      });

      // Reset form
      setFormData({
        destination: formData.destination,
        title: '',
        description: '',
        classification: 'General',
        providerId: '',
        recordDate: new Date().toISOString().split('T')[0],
        file: null
      });
      setPreview(null);

      if (onSuccess) {
        onSuccess(result);
      }
    } catch (error) {
      console.error('Upload error:', error);
      setError(error.message || 'Failed to upload file');

      // Log error
      logError('MedicalRecordUploadForm', 'form', error.message || 'Failed to upload file', {
        module: 'EHR',
        patient_id: patientId,
        provider_id: formData.providerId || undefined,
        metadata: { formData: uploadData },
      });
    } finally {
      setUploading(false);
    }
  };

  const getFileIcon = () => {
    if (!formData.file) return <File className="w-8 h-8" />;

    const type = formData.file.type;
    if (type.startsWith('image/')) {
      return <Image className="w-8 h-8 text-blue-500" />;
    } else if (type === 'application/pdf') {
      return <FileText className="w-8 h-8 text-red-500" />;
    } else {
      return <FileText className="w-8 h-8 text-gray-500" />;
    }
  };

  return (
    <>
      <ConfirmationModal
        theme={theme}
        isOpen={showConfirmation}
        onClose={() => setShowConfirmation(false)}
        onConfirm={handleActualSubmit}
        title="Upload Medical Record"
        message={`Upload "${formData.title}" dated ${formData.recordDate}?`}
        type="confirm"
        confirmText="Upload"
        cancelText="Cancel"
      />
      <div className={`p-6 rounded-xl border ${theme === 'dark' ? 'bg-slate-800 border-slate-700' : 'bg-white border-gray-200'}`}>
      <div className="flex justify-between items-center mb-6">
        <h3 className={`text-xl font-bold ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>
          Upload Medical Record
        </h3>
        {onCancel && (
          <button
            onClick={onCancel}
            className={`p-2 rounded-lg hover:bg-gray-100 ${theme === 'dark' ? 'hover:bg-slate-700' : ''}`}
          >
            <X className="w-5 h-5" />
          </button>
        )}
      </div>

      <form onSubmit={handleSubmit} className="space-y-4">
        {/* File Upload Area */}
        <div>
          <label className={`block text-sm mb-2 font-medium ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>
            File Upload *
          </label>
          <div className={`border-2 border-dashed rounded-lg p-6 text-center ${
            theme === 'dark' ? 'border-slate-600 bg-slate-700/50' : 'border-gray-300 bg-gray-50'
          }`}>
            {!formData.file ? (
              <div>
                <Upload className={`w-12 h-12 mx-auto mb-3 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-400'}`} />
                <label className="cursor-pointer">
                  <span className="text-cyan-500 hover:text-cyan-600 font-medium">Click to upload</span>
                  <span className={`${theme === 'dark' ? 'text-slate-400' : 'text-gray-500'}`}> or drag and drop</span>
                  <input
                    type="file"
                    onChange={handleFileChange}
                    className="hidden"
                    accept={acceptLists.accept}
                  />
                </label>
                <p className={`text-xs mt-2 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-500'}`}>
                  {guidelineText('medicalRecord', lang)}
                </p>
                <p className={`text-xs mt-1 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-500'}`}>
                  {noteFor('medicalRecord', lang)}
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                {preview ? (
                  <img src={preview} alt="Preview" className="max-h-48 mx-auto rounded" />
                ) : (
                  <div className="flex items-center justify-center">
                    {getFileIcon()}
                  </div>
                )}
                <div className={`flex items-center justify-center gap-2 ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>
                  <span className="font-medium">{formData.file.name}</span>
                  <span className="text-sm">({(formData.file.size / 1024).toFixed(0)} KB)</span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setFormData({ ...formData, file: null });
                    setPreview(null);
                  }}
                  className="text-red-500 hover:text-red-600 text-sm font-medium"
                >
                  Remove file
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Title */}
        <div>
          <label className={`block text-sm mb-2 font-medium ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>
            Title *
          </label>
          <input
            type="text"
            value={formData.title}
            onChange={(e) => setFormData({ ...formData, title: e.target.value })}
            placeholder="e.g., Blood Test Results - January 2024"
            className={`w-full px-4 py-2 border rounded-lg ${
              theme === 'dark' ? 'bg-slate-700 border-slate-600 text-white' : 'bg-white border-gray-300 text-gray-900'
            }`}
            required
          />
        </div>

        {/* Record Date */}
        <div>
          <label className={`block text-sm mb-2 font-medium ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>
            <span className="flex items-center gap-1">
              <Calendar className="w-4 h-4" />
              Record Date *
            </span>
          </label>
          <input
            type="date"
            value={formData.recordDate}
            max={new Date().toISOString().split('T')[0]}
            onChange={(e) => setFormData({ ...formData, recordDate: e.target.value })}
            className={`w-full px-4 py-2 border rounded-lg ${
              theme === 'dark' ? 'bg-slate-700 border-slate-600 text-white' : 'bg-white border-gray-300 text-gray-900'
            }`}
            required
          />
          <p className={`text-xs mt-1 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-500'}`}>
            Date the record was created or the event occurred
          </p>
        </div>

        {/* Classification */}
        <div>
          <label className={`block text-sm mb-2 font-medium ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>
            Classification
          </label>
          <ThemedSelect
            theme={theme}
            value={formData.classification}
            onChange={(e) => setFormData({ ...formData, classification: e.target.value })}
          >
            {classifications.map((classification) => (
              <option key={classification} value={classification}>
                {classification}
              </option>
            ))}
          </ThemedSelect>
        </div>

        {/* Storage destination — only worth showing once somewhere else to
            put the file exists. */}
        {!portal && storageProviders.length > 0 && (
          <div>
            <label className={`block text-sm mb-2 font-medium ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>
              Store in
            </label>
            <ThemedSelect
              theme={theme}
              value={formData.destination}
              onChange={(e) => setFormData({ ...formData, destination: e.target.value })}
            >
              <option value="local">This server (stays on premises)</option>
              {storageProviders.map((p) => (
                <option key={p.provider} value={p.provider}>{p.label}</option>
              ))}
            </ThemedSelect>
            <p className={`text-xs mt-1 ${theme === 'dark' ? 'text-slate-400' : 'text-gray-500'}`}>
              {formData.destination === 'local'
                ? 'The document is kept on this server and is not sent anywhere else.'
                : `A copy is placed in the AureonCare Uploads folder on ${
                    storageProviders.find(p => p.provider === formData.destination)?.label || 'the provider'
                  }.`}
            </p>
          </div>
        )}

        {/* Provider Selection */}
        {providers && providers.length > 0 && (
          <div>
            <label className={`block text-sm mb-2 font-medium ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>
              Provider (Optional)
            </label>
            <ThemedSelect
              theme={theme}
              value={formData.providerId}
              onChange={(e) => setFormData({ ...formData, providerId: e.target.value })}
            >
              <option value="">Select a provider</option>
              {providers.map((provider) => (
                <option key={provider.id} value={provider.id}>
                  Dr. {provider.firstName || provider.first_name} {provider.lastName || provider.last_name}{provider.specialty || provider.specialization ? ` - ${provider.specialty || provider.specialization}` : ''}
                </option>
              ))}
            </ThemedSelect>
          </div>
        )}

        {/* Description */}
        <div>
          <label className={`block text-sm mb-2 font-medium ${theme === 'dark' ? 'text-slate-300' : 'text-gray-700'}`}>
            Description (Optional)
          </label>
          <textarea
            value={formData.description}
            onChange={(e) => setFormData({ ...formData, description: e.target.value })}
            placeholder="Add any additional notes about this record..."
            rows="3"
            className={`w-full px-4 py-2 border rounded-lg ${
              theme === 'dark' ? 'bg-slate-700 border-slate-600 text-white' : 'bg-white border-gray-300 text-gray-900'
            }`}
          />
        </div>

        {/* Error Message */}
        {error && (
          <div className="p-4 bg-red-100 border border-red-200 rounded-lg">
            <p className="text-red-700 text-sm">{error}</p>
          </div>
        )}
        {notice && (
          <div role="status" className={`p-4 rounded-lg border ${theme === 'dark' ? 'bg-amber-900/30 border-amber-700 text-amber-200' : 'bg-amber-50 border-amber-200 text-amber-900'}`}>
            <p className="text-sm">{notice}</p>
          </div>
        )}

        {/* Action Buttons */}
        <div className="flex gap-3 pt-4">
          <button
            type="submit"
            disabled={uploading || !formData.file}
            className={`flex-1 py-2 px-4 rounded-lg font-medium transition-colors ${
              uploading || !formData.file
                ? 'bg-gray-300 text-gray-500 cursor-not-allowed'
                : 'bg-cyan-700 hover:bg-cyan-800 text-white'
            }`}
          >
            {uploading ? 'Uploading...' : 'Upload Record'}
          </button>
          {onCancel && (
            <button
              type="button"
              onClick={onCancel}
              className={`px-6 py-2 rounded-lg font-medium ${
                theme === 'dark'
                  ? 'bg-slate-700 hover:bg-slate-600 text-white'
                  : 'bg-gray-200 hover:bg-gray-300 text-gray-700'
              }`}
            >
              Cancel
            </button>
          )}
        </div>
      </form>
    </div>
    </>
  );
};

export default MedicalRecordUploadForm;
