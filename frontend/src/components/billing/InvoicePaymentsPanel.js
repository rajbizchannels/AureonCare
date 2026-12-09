import React, { useCallback, useEffect, useState } from 'react';
import { X, Plus, Ban } from 'lucide-react';
import { formatCurrency, formatDate } from '../../utils/formatters';

const METHODS = [
  { value: 'cash', label: 'Cash' },
  { value: 'cheque', label: 'Cheque' },
  { value: 'bank_transfer', label: 'Bank transfer' },
  { value: 'other', label: 'Other' },
];
const methodLabel = (m) => (METHODS.find((x) => x.value === m) || { label: String(m || '').replace(/_/g, ' ') }).label;
const todayStr = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/**
 * Payments on one invoice: the list (card payments from Stripe and payments taken at the desk or by
 * bank), "Record payment" for cash / cheque / bank transfer / other, and Void with a reason for a
 * manual payment recorded in error. Recording and voiding follow Accounts → Payments permissions
 * (admin and billing manager by default); the server enforces them, `canRecord` only hides buttons.
 */
const InvoicePaymentsPanel = ({ theme, api, invoice, currency, canRecord, onClose, onChanged, addNotification }) => {
  const dark = theme === 'dark';
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({ method: 'cash', amount: '', received_on: todayStr(), reference: '', notes: '' });
  const [fieldError, setFieldError] = useState(null);
  const [saving, setSaving] = useState(false);
  const [voiding, setVoiding] = useState(null); // { id, reason }

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setData(await api.getInvoicePayments(invoice.id));
    } catch (err) {
      addNotification('alert', err.message);
    } finally {
      setLoading(false);
    }
  }, [api, invoice.id, addNotification]);
  useEffect(() => { load(); }, [load]);

  const inv = (data && data.invoice) || {
    invoiceNumber: invoice.invoiceNumber, status: invoice.status, totalAmount: Number(invoice.totalAmount || 0),
    amountPaid: Number(invoice.amountPaid || 0), balanceDue: Number(invoice.balanceDue || 0),
  };
  const closed = ['paid', 'cancelled', 'canceled', 'void'].includes(inv.status);

  const openForm = () => {
    setForm({ method: 'cash', amount: String(inv.balanceDue || ''), received_on: todayStr(), reference: '', notes: '' });
    setFieldError(null);
    setShowForm(true);
  };

  const applied = (out) => {
    setData((d) => ({ invoice: out.invoice, payments: [out.payment, ...((d && d.payments) || []).filter((p) => p.id !== out.payment.id)] }));
    if (onChanged) onChanged(out.invoice);
  };

  const submit = async (e) => {
    e.preventDefault();
    setSaving(true);
    setFieldError(null);
    try {
      const out = await api.recordInvoicePayment(invoice.id, {
        method: form.method, amount: Number(form.amount), received_on: form.received_on,
        reference: form.reference || undefined, notes: form.notes || undefined,
      });
      applied(out);
      setShowForm(false);
      addNotification('success', `Payment ${out.payment.paymentNumber} recorded`);
    } catch (err) {
      setFieldError({ field: err.field, message: err.message });
    } finally {
      setSaving(false);
    }
  };

  const confirmVoid = async () => {
    if (!voiding || !voiding.reason.trim()) return;
    try {
      const out = await api.voidInvoicePayment(invoice.id, voiding.id, voiding.reason.trim());
      applied(out);
      setVoiding(null);
      addNotification('success', 'Payment voided');
    } catch (err) {
      addNotification('alert', err.message);
    }
  };

  const input = `w-full px-3 py-2 border rounded-lg text-sm ${dark ? 'bg-slate-700 border-slate-600 text-white' : 'bg-white border-gray-300 text-gray-900'}`;
  const label = `block text-xs mb-1 ${dark ? 'text-slate-400' : 'text-gray-600'}`;
  const muted = dark ? 'text-slate-400' : 'text-gray-600';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" role="dialog" aria-modal="true" aria-label="Invoice payments">
      <div className={`w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-xl border p-6 ${dark ? 'bg-slate-900 border-slate-700' : 'bg-white border-gray-300'}`}>
        <div className="flex items-start justify-between mb-4">
          <div>
            <h3 className={`text-lg font-semibold ${dark ? 'text-white' : 'text-gray-900'}`}>Payments — {inv.invoiceNumber}</h3>
            <p className={`text-sm ${muted}`}>
              Total {formatCurrency(inv.totalAmount, currency)} · Paid {formatCurrency(inv.amountPaid, currency)} ·{' '}
              <span className={inv.balanceDue > 0 ? 'text-red-400' : 'text-green-500'}>Balance {formatCurrency(inv.balanceDue, currency)}</span> · {String(inv.status || '').replace(/_/g, ' ')}
            </p>
          </div>
          <button onClick={onClose} className={`p-2 rounded-lg ${dark ? 'hover:bg-slate-800 text-slate-300' : 'hover:bg-gray-100 text-gray-700'}`} aria-label="Close">
            <X className="w-5 h-5" />
          </button>
        </div>

        {canRecord && !closed && !showForm && (
          <button onClick={openForm} data-testid="record-payment"
            className="mb-4 flex items-center gap-2 px-4 py-2 rounded-lg bg-green-700 hover:bg-green-800 text-white text-sm font-medium">
            <Plus className="w-4 h-4" /> Record payment
          </button>
        )}

        {showForm && (
          <form onSubmit={submit} className={`mb-6 p-4 rounded-lg border space-y-3 ${dark ? 'border-slate-700 bg-slate-800/50' : 'border-gray-200 bg-gray-50'}`}>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className={label} htmlFor="mp-method">Method</label>
                <select id="mp-method" className={input} value={form.method} onChange={(e) => setForm({ ...form, method: e.target.value })}>
                  {METHODS.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
                </select>
              </div>
              <div>
                <label className={label} htmlFor="mp-amount">Amount</label>
                <input id="mp-amount" className={input} type="number" min="0.01" step="0.01" max={inv.balanceDue || undefined} required
                  value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} />
              </div>
              <div>
                <label className={label} htmlFor="mp-date">Received on</label>
                <input id="mp-date" className={input} type="date" max={todayStr()} required
                  value={form.received_on} onChange={(e) => setForm({ ...form, received_on: e.target.value })} />
              </div>
            </div>
            <div>
              <label className={label} htmlFor="mp-ref">{form.method === 'cheque' ? 'Cheque number (required)' : 'Reference'}</label>
              <input id="mp-ref" className={input} required={form.method === 'cheque'} maxLength={200}
                value={form.reference} onChange={(e) => setForm({ ...form, reference: e.target.value })} />
            </div>
            <div>
              <label className={label} htmlFor="mp-notes">Notes</label>
              <textarea id="mp-notes" className={input} rows="2" maxLength={2000}
                value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
            </div>
            {fieldError && <p className="text-sm text-red-500" role="alert">{fieldError.message}</p>}
            <div className="flex gap-2">
              <button type="submit" disabled={saving} className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-sm font-medium">
                {saving ? 'Saving…' : 'Save payment'}
              </button>
              <button type="button" onClick={() => setShowForm(false)} className={`px-4 py-2 rounded-lg text-sm ${dark ? 'bg-slate-700 text-slate-200' : 'bg-gray-200 text-gray-800'}`}>
                Cancel
              </button>
            </div>
          </form>
        )}

        {loading ? (
          <p className={`text-sm ${muted}`}>Loading payments…</p>
        ) : !data || data.payments.length === 0 ? (
          <p className={`text-sm ${muted}`}>No payments on this invoice yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className={`text-left border-b ${dark ? 'border-slate-700 text-slate-400' : 'border-gray-200 text-gray-600'}`}>
                  <th className="py-2 pr-3">Date</th><th className="py-2 pr-3">Method</th><th className="py-2 pr-3">Amount</th>
                  <th className="py-2 pr-3">Reference</th><th className="py-2 pr-3">Status</th><th className="py-2" />
                </tr>
              </thead>
              <tbody>
                {data.payments.map((p) => (
                  <tr key={p.id} className={`border-b align-top ${dark ? 'border-slate-800 text-slate-200' : 'border-gray-100 text-gray-800'}`}>
                    <td className="py-2 pr-3 whitespace-nowrap">{p.receivedOn ? formatDate(p.receivedOn) : '—'}</td>
                    <td className="py-2 pr-3">{p.manual ? methodLabel(p.method) : `${methodLabel(p.method)} (card)`}</td>
                    <td className={`py-2 pr-3 ${p.status === 'voided' ? 'line-through opacity-60' : ''}`}>{formatCurrency(p.amount, currency)}</td>
                    <td className="py-2 pr-3">
                      {p.reference || '—'}
                      {p.notes && <span className={`block text-xs ${muted}`}>{p.notes}</span>}
                      {p.recordedBy && <span className={`block text-xs ${muted}`}>Recorded by {p.recordedBy}</span>}
                    </td>
                    <td className="py-2 pr-3">
                      {p.status === 'voided'
                        ? <span className="text-red-400" title={p.voidReason || ''}>Voided{p.voidReason ? `: ${p.voidReason}` : ''}</span>
                        : String(p.status || '').replace(/_/g, ' ')}
                    </td>
                    <td className="py-2 text-right">
                      {canRecord && p.manual && p.status === 'completed' && (
                        voiding && voiding.id === p.id ? (
                          <div className="flex flex-col gap-1 items-end">
                            <input aria-label="Reason for voiding" placeholder="Reason" className={input} autoFocus
                              value={voiding.reason} onChange={(e) => setVoiding({ ...voiding, reason: e.target.value })} />
                            <div className="flex gap-1">
                              <button onClick={confirmVoid} disabled={!voiding.reason.trim()} className="px-2 py-1 rounded bg-red-600 text-white text-xs disabled:opacity-50">Void</button>
                              <button onClick={() => setVoiding(null)} className={`px-2 py-1 rounded text-xs ${dark ? 'bg-slate-700 text-slate-200' : 'bg-gray-200 text-gray-800'}`}>Keep</button>
                            </div>
                          </div>
                        ) : (
                          <button onClick={() => setVoiding({ id: p.id, reason: '' })} title="Void (recorded in error)"
                            className={`p-1.5 rounded ${dark ? 'hover:bg-slate-800 text-red-400' : 'hover:bg-gray-100 text-red-600'}`}>
                            <Ban className="w-4 h-4" />
                          </button>
                        )
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {data.payments.some((p) => !p.manual) && (
              <p className={`mt-3 text-xs ${muted}`}>Card payments are refunded in Stripe, not voided here.</p>
            )}
          </div>
        )}
      </div>
    </div>
  );
};

export default InvoicePaymentsPanel;
