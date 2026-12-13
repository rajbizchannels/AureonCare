import React, { useState } from 'react';
import { Loader2, RefreshCw } from 'lucide-react';
import { cj } from '../clinical/clinicalApi';

/**
 * The payer's latest answer on a claim (X12 277, kept as claims.payer_status) and a button to ask
 * again. A claim "needs follow-up" when the payer rejected or denied it, asked for information, has
 * no record of it, or has said nothing 30 days after it was sent.
 */
export const PAYER_STATUS = {
  received: { label: 'Received', tone: 'blue' },
  accepted: { label: 'Accepted', tone: 'blue' },
  pending: { label: 'Pending', tone: 'slate' },
  info_requested: { label: 'Info requested', tone: 'amber' },
  paid: { label: 'Paid', tone: 'green' },
  finalized: { label: 'Finalised', tone: 'green' },
  denied: { label: 'Denied', tone: 'red' },
  rejected: { label: 'Rejected', tone: 'red' },
  not_found: { label: 'Not on file', tone: 'amber' },
  error: { label: 'No answer', tone: 'amber' },
  incomplete: { label: 'Details missing', tone: 'amber' },
};
const TONE = {
  blue: 'text-blue-700 bg-blue-500/10 dark:text-blue-300',
  slate: 'text-slate-600 bg-slate-500/10 dark:text-slate-300',
  amber: 'text-amber-800 bg-amber-500/15 dark:text-amber-200',
  green: 'text-green-700 bg-green-500/10 dark:text-green-300',
  red: 'text-red-700 bg-red-500/10 dark:text-red-300',
};
const FOLLOW_UP = new Set(['rejected', 'denied', 'info_requested', 'not_found', 'error', 'incomplete']);
const DAY = 86400000;

export function needsFollowUp(claim, now = Date.now()) {
  if (!claim) return false;
  if (FOLLOW_UP.has(claim.payer_status)) return true;
  const sent = claim.submitted_to_clearinghouse_at || (String(claim.status || '').toLowerCase() === 'submitted' ? claim.updated_at || claim.created_at : null);
  if (!sent) return false;
  const final = ['paid', 'finalized', 'denied', 'rejected'].includes(claim.payer_status) || ['paid', 'closed', 'void'].includes(String(claim.status || '').toLowerCase());
  return !final && now - new Date(sent).getTime() > 30 * DAY;
}

const ClaimPayerStatus = ({ claim, theme, addNotification, onUpdated }) => {
  const [busy, setBusy] = useState(false);
  const dark = theme === 'dark';
  const s = claim.payer_status ? (PAYER_STATUS[claim.payer_status] || { label: claim.payer_status, tone: 'slate' }) : null;
  const sentAlready = claim.submitted_to_clearinghouse_at || String(claim.status || '').toLowerCase() === 'submitted';

  const ask = async () => {
    setBusy(true);
    try {
      const { check } = await cj(`/claims/${claim.id}/status-check`, { method: 'POST' });
      onUpdated && onUpdated({ ...claim, payer_status: check.category, payer_status_text: check.statusText, payer_status_at: check.checkedAt,
        payer_claim_number: check.payerClaimNumber || claim.payer_claim_number, status: check.category === 'denied' ? 'Denied' : check.category === 'rejected' ? 'Rejected' : claim.status });
      addNotification && addNotification(['denied', 'rejected'].includes(check.category) ? 'alert' : 'success',
        `${claim.claim_number || 'Claim'}: ${check.label}${check.paidAmount ? ` — paid ${check.paidAmount}` : ''}${check.category === 'denied' ? ' (added to Denials)' : ''}`);
    } catch (e) {
      addNotification && addNotification('alert', e.data && Array.isArray(e.data.missing) && e.data.missing.length ? `${e.message} Add ${e.data.missing.join('; ')}.` : e.message);
    } finally { setBusy(false); }
  };

  return (
    <div className="flex items-center gap-1.5" data-testid="claim-payer-status">
      {s ? (
        <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${TONE[s.tone]}`}
          title={[claim.payer_status_text, claim.payer_status_at ? `checked ${new Date(claim.payer_status_at).toLocaleString()}` : null].filter(Boolean).join(' · ')}>
          {s.label}
        </span>
      ) : null}
      {needsFollowUp(claim) ? <span className="w-2 h-2 rounded-full bg-red-500" title="Needs follow-up" aria-label="Needs follow-up" /> : null}
      {sentAlready ? (
        <button type="button" onClick={ask} disabled={busy} aria-label={`Check payer status for ${claim.claim_number || 'claim'}`}
          title="Ask the payer for the claim status (276/277)"
          className={`p-1 rounded ${dark ? 'hover:bg-slate-700 text-slate-400' : 'hover:bg-gray-200 text-gray-600'} disabled:opacity-60`}>
          {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
        </button>
      ) : null}
    </div>
  );
};

export default ClaimPayerStatus;
