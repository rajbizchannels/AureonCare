import React, { useCallback, useEffect, useState } from 'react';
import { FileWarning, Check, X, Loader2, RefreshCw, Inbox } from 'lucide-react';
import { formatDate } from '../utils/formatters';

/**
 * Patients → Records → Uploads to review.
 *
 * Documents patients send through secure messages land in their chart as
 * "awaiting review" until someone on the staff accepts or rejects them. The
 * page is opened from the top-bar Approvals button or the dashboard's Approvals
 * pending card, both of which appear only while something is waiting.
 */
const UploadReviewView = ({ theme, api, addNotification, t = {}, onCountChange }) => {
  const dark = theme === 'dark';
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [busyId, setBusyId] = useState(null);
  // In-app preview: { record, url, mime, loading, error }.
  const [preview, setPreview] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setRows(await api.getPendingDocumentReviews(100));
      setError(null);
    } catch (e) {
      setError(e.message || 'Failed to load documents awaiting review');
    } finally {
      setLoading(false);
    }
  }, [api]);

  useEffect(() => { load(); }, [load]);

  // Keep the top-bar count in step with what is on screen.
  useEffect(() => { if (!loading && onCountChange) onCountChange(rows.length); }, [rows, loading, onCountChange]);

  // Show the document inside the app; nothing is saved to the computer.
  const open = async (record) => {
    const attachment = (record.attachments || []).find((a) => a?.messageAttachmentId);
    setPreview({ record, url: null, mime: attachment?.mimeType || '', loading: Boolean(attachment), error: attachment ? null : 'This record has no document attached.' });
    if (!attachment) return;
    try {
      const blob = await api.downloadRecordAttachment(record.id, attachment.messageAttachmentId, record.patient_id);
      const mime = blob.type || attachment.mimeType || '';
      const url = URL.createObjectURL(mime && blob.type !== mime ? new Blob([blob], { type: mime }) : blob);
      setPreview((p) => (p && p.record.id === record.id ? { ...p, url, mime, loading: false } : (URL.revokeObjectURL(url), p)));
    } catch (e) {
      setPreview((p) => (p && p.record.id === record.id ? { ...p, loading: false, error: e.message || 'Could not open this document.' } : p));
    }
  };

  const closePreview = useCallback(() => {
    setPreview((p) => { if (p?.url) URL.revokeObjectURL(p.url); return null; });
  }, []);

  useEffect(() => {
    if (!preview) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') closePreview(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [preview, closePreview]);

  const decide = async (record, decision) => {
    setBusyId(record.id);
    try {
      await api.reviewPatientDocument(record.id, decision);
      addNotification('success', decision === 'accepted'
        ? `Accepted "${record.title}" into ${record.patient_name}'s chart`
        : `Rejected "${record.title}"`);
      setRows((current) => current.filter((d) => d.id !== record.id));
      if (preview?.record.id === record.id) closePreview();
    } catch (e) {
      addNotification('alert', e.message || 'Failed to review document');
    } finally {
      setBusyId(null);
    }
  };

  const card = dark ? 'bg-slate-800/50 border-slate-700' : 'bg-white border-gray-200';
  const muted = dark ? 'text-slate-400' : 'text-gray-500';
  const strong = dark ? 'text-white' : 'text-gray-900';

  return (
    <div className="p-6 space-y-4">
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-2.5">
          <div className="p-2 rounded-lg bg-amber-500/15">
            <FileWarning className="w-5 h-5 text-amber-600" />
          </div>
          <div>
            <h1 className={`text-xl font-semibold ${strong}`}>{t.uploadsToReview || 'Uploads to review'}</h1>
            <p className={`text-sm ${muted}`}>
              Documents patients sent through secure messages. Click one to preview it before accepting it into the chart.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={load}
          disabled={loading}
          className={`inline-flex items-center gap-2 px-3 py-2 rounded-lg border text-sm ${dark ? 'border-slate-600 text-slate-200 hover:bg-slate-700' : 'border-gray-300 text-gray-700 hover:bg-gray-50'}`}
        >
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} /> Refresh
        </button>
      </div>

      <div className={`rounded-xl border ${card}`}>
        {loading && rows.length === 0 ? (
          <div className={`p-8 flex items-center justify-center gap-2 text-sm ${muted}`}>
            <Loader2 className="w-4 h-4 animate-spin" /> Loading…
          </div>
        ) : error ? (
          <div className="p-8 text-center text-sm text-red-600">{error}</div>
        ) : rows.length === 0 ? (
          <div className={`p-10 flex flex-col items-center gap-2 text-center ${muted}`}>
            <Inbox className="w-8 h-8" />
            <p className={`font-medium ${strong}`}>Nothing waiting for review</p>
            <p className="text-sm">When a patient sends a document, it appears here until someone accepts or rejects it.</p>
          </div>
        ) : (
          <ul className={`divide-y ${dark ? 'divide-slate-700' : 'divide-gray-200'}`}>
            {rows.map((record) => (
              <li key={record.id} className="p-4 flex items-center gap-3 flex-wrap">
                <button
                  type="button"
                  onClick={() => open(record)}
                  title="Preview"
                  className={`min-w-0 flex-1 text-left rounded-lg -m-2 p-2 ${dark ? 'hover:bg-slate-700/50' : 'hover:bg-gray-50'}`}
                >
                  <p className={`font-medium truncate ${strong}`}>{record.title || 'Untitled document'}</p>
                  <p className={`text-sm ${muted}`}>
                    {record.patient_name || 'Unknown patient'}
                    {record.patient_mrn ? ` · ${record.patient_mrn}` : ''}
                    {record.created_at ? ` · received ${formatDate(record.created_at)}` : ''}
                  </p>
                  {record.description ? <p className={`text-sm mt-1 ${muted}`}>{record.description}</p> : null}
                </button>
                <button
                  type="button"
                  disabled={busyId === record.id}
                  onClick={() => decide(record, 'accepted')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60"
                >
                  {busyId === record.id ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />} Accept
                </button>
                <button
                  type="button"
                  disabled={busyId === record.id}
                  onClick={() => decide(record, 'rejected')}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-sm disabled:opacity-60 ${dark ? 'border-red-500/40 text-red-300 hover:bg-red-500/10' : 'border-red-300 text-red-700 hover:bg-red-50'}`}
                >
                  <X className="w-4 h-4" /> Reject
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      {preview && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
          onClick={closePreview}
          role="dialog"
          aria-modal="true"
          aria-label={`Preview of ${preview.record.title || 'document'}`}
        >
          <div
            className={`w-full max-w-4xl h-[90vh] flex flex-col rounded-xl border shadow-2xl ${dark ? 'bg-slate-900 border-slate-700' : 'bg-white border-gray-200'}`}
            onClick={(e) => e.stopPropagation()}
          >
            <div className={`flex items-center gap-3 px-4 py-3 border-b ${dark ? 'border-slate-700' : 'border-gray-200'}`}>
              <div className="min-w-0 flex-1">
                <p className={`font-semibold truncate ${strong}`}>{preview.record.title || 'Untitled document'}</p>
                <p className={`text-xs ${muted}`}>
                  {preview.record.patient_name || 'Unknown patient'}
                  {preview.record.patient_mrn ? ` · ${preview.record.patient_mrn}` : ''}
                </p>
              </div>
              <button
                type="button"
                disabled={busyId === preview.record.id}
                onClick={() => decide(preview.record, 'rejected')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-sm disabled:opacity-60 ${dark ? 'border-red-500/40 text-red-300 hover:bg-red-500/10' : 'border-red-300 text-red-700 hover:bg-red-50'}`}
              >
                <X className="w-4 h-4" /> Reject
              </button>
              <button
                type="button"
                disabled={busyId === preview.record.id}
                onClick={() => decide(preview.record, 'accepted')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60"
              >
                {busyId === preview.record.id ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />} Accept
              </button>
              <button
                type="button"
                onClick={closePreview}
                aria-label="Close preview"
                className={`p-2 rounded-lg ${dark ? 'hover:bg-slate-800 text-slate-300' : 'hover:bg-gray-100 text-gray-600'}`}
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className={`flex-1 min-h-0 flex items-center justify-center ${dark ? 'bg-slate-950' : 'bg-gray-100'} rounded-b-xl overflow-hidden`}>
              {preview.loading ? (
                <div className={`flex items-center gap-2 text-sm ${muted}`}><Loader2 className="w-4 h-4 animate-spin" /> Loading preview…</div>
              ) : preview.error ? (
                <p className="text-sm text-red-600 p-6 text-center">{preview.error}</p>
              ) : preview.mime.startsWith('image/') ? (
                <img src={preview.url} alt={preview.record.title || 'Uploaded document'} className="max-w-full max-h-full object-contain" />
              ) : preview.mime === 'application/pdf' ? (
                <iframe src={preview.url} title={preview.record.title || 'Document preview'} className="w-full h-full border-0" />
              ) : (
                <p className={`text-sm p-6 text-center ${muted}`}>
                  This file type cannot be previewed in the app. Accept it to file it in the chart, where it can be opened.
                </p>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default UploadReviewView;
