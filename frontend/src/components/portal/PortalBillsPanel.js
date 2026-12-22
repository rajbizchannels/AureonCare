import React, { useEffect, useState } from 'react';
import { Receipt, Loader2, CreditCard, FileText, Download } from 'lucide-react';
import { openPdf } from '../../utils/openPdf';
import PortalMembershipSection from './PortalMembershipSection';
import PortalSavedCards, { cardLabel, isExpired } from './PortalSavedCards';
import { formatCurrency, formatDate } from '../../utils/formatters';

/**
 * Patient portal → Bills: the patient's own invoices and, when the practice takes card payments,
 * "Pay now" — a secure Stripe page in the practice's own Stripe account.
 */
const PortalBillsPanel = ({ theme, api, patientId, addNotification }) => {
  const dark = theme === 'dark';
  const text = dark ? 'text-white' : 'text-gray-900';
  const muted = dark ? 'text-slate-400' : 'text-gray-600';
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState(null);

  const [cards, setCards] = useState(null);
  const loadInvoices = React.useCallback(
    () => api.portalGetInvoices(patientId).then(setData).catch(() => setData({ invoices: [], cardPayments: false })),
    [api, patientId]);
  const loadCards = React.useCallback(
    () => (api.portalListCards ? api.portalListCards(patientId).then(setCards).catch(() => setCards(null)) : Promise.resolve()),
    [api, patientId]);
  useEffect(() => { loadInvoices(); }, [loadInvoices]);
  useEffect(() => { if (data?.cardPayments) loadCards(); }, [data?.cardPayments, loadCards]);

  // The card a one-click payment uses: the autopay card if set, else the first one still in date.
  const usable = (cards?.enabled !== false ? cards?.cards || [] : []).filter((c) => !isExpired(c));
  const quickCard = usable.find((c) => c.id === cards?.autopayCardId) || usable[0] || null;

  const payWithSaved = async (inv) => {
    if (!window.confirm(`Pay ${formatCurrency(inv.balanceDue, data.currency || undefined)} with ${cardLabel(quickCard)}?`)) return;
    setBusy(inv.id);
    try {
      const out = await api.portalPayWithSavedCard(patientId, inv.id, quickCard.id);
      if (out.status === 'paid') {
        addNotification?.('success', 'Paid — thank you. A receipt is on its way by email.');
        await loadInvoices();
        setBusy(null);
      } else {
        addNotification?.('info', 'Your bank needs you to confirm this payment. Nothing was charged; opening the secure payment page.');
        const { url } = await api.portalPayInvoice(patientId, inv.id);
        window.location.assign(url);
      }
    } catch (e) {
      addNotification?.('alert', e.message);
      setBusy(null);
    }
  };

  const pay = async (inv) => {
    setBusy(inv.id);
    try {
      const { url } = await api.portalPayInvoice(patientId, inv.id);
      window.location.assign(url);
    } catch (e) {
      addNotification?.('alert', e.message);
      setBusy(null);
    }
  };

  if (!data) return <div className={muted}><Loader2 className="w-4 h-4 inline animate-spin" /> Loading…</div>;
  const owed = data.invoices.filter((i) => Number(i.balanceDue) > 0 && i.status !== 'paid');
  const cur = data.currency || undefined;

  return (
    <div className="space-y-4" data-testid="portal-bills">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className={`text-xl font-semibold flex items-center gap-2 ${text}`}><Receipt className="w-5 h-5" /> Bills</h2>
        {data.invoices.length ? (
          <button type="button" onClick={() => openPdf(() => api.portalStatement(patientId), 'statement.pdf').catch((e) => addNotification?.('alert', e.message))}
            className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border text-sm ${dark ? 'border-slate-600 text-white' : 'border-gray-300 text-gray-800'}`}>
            <Download className="w-4 h-4" /> Statement
          </button>
        ) : null}
      </div>
      {owed.length ? (
        <p className={`text-sm ${muted}`}>
          You owe {formatCurrency(owed.reduce((n, i) => n + Number(i.balanceDue), 0), cur)}.
          {data.cardPayments ? ' You can pay by card below; the payment goes straight to your practice.' : ' Ask your practice how to pay.'}
        </p>
      ) : <p className={`text-sm ${muted}`}>Nothing to pay.</p>}
      <div className={`rounded-xl border divide-y ${dark ? 'border-slate-700 divide-slate-700' : 'border-gray-200 divide-gray-200'}`}>
        {data.invoices.length === 0 ? <p className={`p-4 text-sm ${muted}`}>No bills yet.</p> : data.invoices.map((i) => (
          <div key={i.id} className="p-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className={`font-medium ${text}`}>{i.invoiceNumber}</p>
              <p className={`text-xs ${muted}`}>{formatDate(i.issueDate)}{i.dueDate ? ` · due ${formatDate(i.dueDate)}` : ''} · {String(i.status || '').replace('_', ' ')}</p>
            </div>
            <div className="flex items-center gap-3">
              <span className={`text-sm ${Number(i.balanceDue) > 0 ? 'text-red-500' : 'text-green-500'}`}>
                {Number(i.balanceDue) > 0 ? `${formatCurrency(i.balanceDue, cur)} due` : `${formatCurrency(i.totalAmount, cur)} paid`}
              </span>
              <button type="button" title="Invoice (PDF)" data-testid="portal-invoice-pdf"
                onClick={() => openPdf(() => api.portalInvoicePdf(patientId, i.id), `invoice-${i.invoiceNumber}.pdf`).catch((e) => addNotification?.('alert', e.message))}
                className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-xs ${dark ? 'border-slate-600 text-white' : 'border-gray-300 text-gray-800'}`}>
                <Download className="w-3.5 h-3.5" /> Invoice
              </button>
              <button type="button" title="Superbill — send it to your insurer for reimbursement"
                onClick={() => openPdf(() => api.portalSuperbill(patientId, i.id), `superbill-${i.invoiceNumber}.pdf`).catch((e) => addNotification?.('alert', e.message))}
                className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-xs ${dark ? 'border-slate-600 text-white' : 'border-gray-300 text-gray-800'}`}>
                <FileText className="w-3.5 h-3.5" /> Superbill
              </button>
              {data.cardPayments && quickCard && Number(i.balanceDue) > 0 && i.status !== 'paid' ? (
                <button type="button" onClick={() => payWithSaved(i)} disabled={!!busy} data-testid="pay-saved"
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-blue-600 text-white text-sm font-medium disabled:opacity-60">
                  {busy === i.id ? <Loader2 className="w-4 h-4 animate-spin" /> : <CreditCard className="w-4 h-4" />} Pay with •••• {quickCard.last4}
                </button>
              ) : null}
              {data.cardPayments && Number(i.balanceDue) > 0 && i.status !== 'paid' ? (
                <button type="button" onClick={() => pay(i)} disabled={!!busy} className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-lg ${quickCard ? (dark ? 'border border-slate-600 text-white' : 'border border-gray-300 text-gray-800') : 'bg-blue-600 text-white'} text-sm font-medium disabled:opacity-60`}>
                  {busy === i.id && !quickCard ? <Loader2 className="w-4 h-4 animate-spin" /> : <CreditCard className="w-4 h-4" />} {quickCard ? 'Pay with another card' : 'Pay now'}
                </button>
              ) : null}
            </div>
          </div>
        ))}
      </div>
      {data.cardPayments && cards && cards.enabled !== false ? (
        <PortalSavedCards theme={theme} api={api} patientId={patientId} addNotification={addNotification} cards={cards} onChange={loadCards} />
      ) : null}
      <PortalMembershipSection theme={theme} api={api} patientId={patientId} addNotification={addNotification} />
    </div>
  );
};

export default PortalBillsPanel;
