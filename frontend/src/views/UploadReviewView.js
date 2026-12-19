import React, { useCallback, useEffect, useState } from 'react';
import { FileWarning, Download, Check, X, Loader2, RefreshCw, Inbox } from 'lucide-react';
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

  const open = async (record) => {
    const attachment = (record.attachments || []).find((a) => a?.messageAttachmentId);
    if (!attachment) { addNotification('alert', 'This record has no document attached'); return; }
    try {
      const blob = await api.downloadRecordAttachment(record.id, attachment.messageAttachmentId, record.patient_id);
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = attachment.originalName || record.title || 'document';
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    } catch (e) {
      addNotification('alert', e.message || 'Failed to open document');
    }
  };

  const decide = async (record, decision) => {
    setBusyId(record.id);
    try {
      await api.reviewPatientDocument(record.id, decision);
      addNotification('success', decision === 'accepted'
        ? `Accepted "${record.title}" into ${record.patient_name}'s chart`
        : `Rejected "${record.title}"`);
      setRows((current) => current.filter((d) => d.id !== record.id));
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
              Documents patients sent through secure messages. Open each one before accepting it into the chart.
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
                <div className="min-w-0 flex-1">
                  <p className={`font-medium truncate ${strong}`}>{record.title || 'Untitled document'}</p>
                  <p className={`text-sm ${muted}`}>
                    {record.patient_name || 'Unknown patient'}
                    {record.patient_mrn ? ` · ${record.patient_mrn}` : ''}
                    {record.created_at ? ` · received ${formatDate(record.created_at)}` : ''}
                  </p>
                  {record.description ? <p className={`text-sm mt-1 ${muted}`}>{record.description}</p> : null}
                </div>
                <button
                  type="button"
                  onClick={() => open(record)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-sm ${dark ? 'border-slate-600 text-slate-200 hover:bg-slate-700' : 'border-gray-300 text-gray-700 hover:bg-gray-50'}`}
                >
                  <Download className="w-4 h-4" /> Open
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
    </div>
  );
};

export default UploadReviewView;
