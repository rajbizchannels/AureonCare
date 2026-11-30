import React, { useCallback, useEffect, useState } from 'react';
import { Gift, Plus, Loader2, Search, Undo2, Ban, ExternalLink } from 'lucide-react';
import { cj } from '../components/clinical/clinicalApi';
import { formatCurrency } from '../utils/formatters';
import GiftVoucherOnlineSettings from '../components/billing/GiftVoucherOnlineSettings';

/**
 * Billing ▸ Gift vouchers: sell a voucher (paid at the desk, or on an invoice the buyer pays by
 * card), look one up by code, use it to pay an invoice, reverse a use, void an unused voucher.
 * Backend: /api/gift-vouchers (services/giftVouchers.js).
 */
const SOURCE = { online: ' · bought online' };
const STATUS = { pending_payment: 'Awaiting payment', active: 'Active', redeemed: 'Used up', expired: 'Expired', void: 'Void' };
const DESK = [['', 'Not yet — send an invoice'], ['cash', 'Cash'], ['credit_card', 'Card (terminal)'], ['debit_card', 'Debit card'], ['check', 'Cheque'], ['other', 'Other']];

const GiftVouchersView = ({ theme, addNotification, currency }) => {
  const dark = theme === 'dark';
  const text = dark ? 'text-white' : 'text-gray-900';
  const muted = dark ? 'text-slate-400' : 'text-gray-600';
  const card = `rounded-xl border p-4 ${dark ? 'bg-slate-800/60 border-slate-700' : 'bg-white border-gray-200'}`;
  const input = `w-full px-3 py-2 text-sm border rounded-lg ${dark ? 'bg-slate-700 border-slate-600 text-white' : 'bg-white border-gray-300 text-gray-900'}`;
  const btn = 'inline-flex items-center gap-1 px-3 py-2 rounded-lg text-sm font-medium disabled:opacity-50';
  const money = (n) => formatCurrency(Number(n || 0), currency);
  const [list, setList] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [showSell, setShowSell] = useState(false);
  const [sell, setSell] = useState({ amount: '', purchaser_name: '', purchaser_email: '', recipient_name: '', recipient_email: '', message: '', expires_on: '', paid_at_desk: 'cash' });
  const [sold, setSold] = useState(null);
  const [code, setCode] = useState('');
  const [found, setFound] = useState(null);
  const [invoices, setInvoices] = useState([]);
  const [invoiceId, setInvoiceId] = useState('');
  const [amount, setAmount] = useState('');
  const [detail, setDetail] = useState(null);

  const load = useCallback(() => cj('/gift-vouchers').then((r) => { setList(r); setError(''); }).catch((e) => setError(e.message)), []);
  useEffect(() => { load(); }, [load]);

  const run = async (fn) => { setBusy(true); try { await fn(); } catch (e) { addNotification?.('alert', e.message); } finally { setBusy(false); } };

  const doSell = (e) => {
    e.preventDefault();
    run(async () => {
      const body = { ...sell, amount: Number(sell.amount), paid_at_desk: sell.paid_at_desk || undefined, expires_on: sell.expires_on || undefined };
      const out = await cj('/gift-vouchers', { method: 'POST', body });
      setSold(out); setShowSell(false);
      setSell({ amount: '', purchaser_name: '', purchaser_email: '', recipient_name: '', recipient_email: '', message: '', expires_on: '', paid_at_desk: 'cash' });
      addNotification?.('success', `Voucher ${out.voucher.code} issued.`);
      load();
    });
  };
  const lookUp = (e) => {
    e && e.preventDefault();
    run(async () => {
      const v = await cj(`/gift-vouchers/code/${encodeURIComponent(code)}`);
      setFound(v); setAmount('');
      const all = await cj('/billing/invoices');
      setInvoices((Array.isArray(all) ? all : []).filter((i) => ['sent', 'partially_paid', 'overdue'].includes(i.status) && Number(i.balanceDue) > 0 && i.id !== v.sale_invoice_id));
    });
  };
  const redeem = () => run(async () => {
    const out = await cj('/gift-vouchers/redeem', { method: 'POST', body: { code: found.code, invoice_id: invoiceId, amount: amount === '' ? undefined : Number(amount) } });
    addNotification?.('success', `${money(out.amount)} paid on ${out.invoiceNumber}.`);
    setFound(await cj(`/gift-vouchers/code/${encodeURIComponent(found.code)}`)); setInvoiceId(''); setAmount('');
    load();
  });
  const open = (v) => run(async () => setDetail(await cj(`/gift-vouchers/${v.id}`)));
  const reverse = (r) => run(async () => {
    if (!window.confirm(`Put ${money(r.amount)} back on the voucher and reopen ${r.invoice_number}?`)) return;
    setDetail(await cj(`/gift-vouchers/redemptions/${r.id}/reverse`, { method: 'POST' })); load();
  });
  const voidIt = (v) => run(async () => {
    const reason = window.prompt('Why is this voucher being voided?');
    if (reason === null) return;
    setDetail(await cj(`/gift-vouchers/${v.id}/void`, { method: 'POST', body: { reason } })); load();
  });

  const field = (k, label, props = {}) => (
    <label className={`text-xs ${muted}`}>{label}<input className={`${input} mt-1`} value={sell[k]} onChange={(e) => setSell({ ...sell, [k]: e.target.value })} {...props} /></label>
  );

  return (
    <div className="space-y-4 max-w-5xl" data-testid="gift-vouchers">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className={`text-2xl font-bold flex items-center gap-2 ${text}`}><Gift className="w-6 h-6 text-pink-500" /> Gift vouchers</h1>
          <p className={`mt-1 text-sm ${muted}`}>Sell vouchers at the desk or on an invoice, and take them as payment on any invoice. A voucher sold on an invoice can be used once that invoice is paid.</p>
        </div>
        <button type="button" onClick={() => setShowSell(!showSell)} className={`${btn} bg-cyan-600 text-white`}><Plus className="w-4 h-4" /> Sell a voucher</button>
      </div>
      {error ? <div className="rounded-lg border border-red-300 bg-red-50 text-red-800 p-3 text-sm">{error}</div> : null}

      {showSell && (
        <form onSubmit={doSell} className={card} aria-label="Sell a voucher">
          <div className="grid sm:grid-cols-3 gap-3">
            {field('amount', 'Value', { type: 'number', min: '1', step: '0.01', required: true })}
            {field('purchaser_name', 'Bought by (name)', { required: true })}
            {field('purchaser_email', 'Buyer email', { type: 'email' })}
            {field('recipient_name', 'For (name)')}
            {field('recipient_email', 'Recipient email', { type: 'email' })}
            {field('expires_on', 'Expires (default: one year)', { type: 'date' })}
          </div>
          <label className={`block text-xs mt-3 ${muted}`}>Message<input className={`${input} mt-1`} value={sell.message} onChange={(e) => setSell({ ...sell, message: e.target.value })} /></label>
          <label className={`block text-xs mt-3 ${muted}`}>Paid now?
            <select className={`${input} mt-1 max-w-xs`} value={sell.paid_at_desk} onChange={(e) => setSell({ ...sell, paid_at_desk: e.target.value })}>
              {DESK.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </label>
          <button type="submit" disabled={busy} className={`${btn} mt-3 bg-cyan-600 text-white`}>{busy ? <Loader2 className="w-4 h-4 animate-spin" /> : null} Issue voucher</button>
        </form>
      )}

      {sold && (
        <div className={`${card} border-green-400`}>
          <p className={`text-sm ${text}`}>Voucher <strong className="font-mono text-lg">{sold.voucher.code}</strong> for {money(sold.voucher.initial_amount)} — {STATUS[sold.voucher.status]}. Sale invoice {sold.invoiceNumber}.</p>
          {sold.payUrl ? <a href={sold.payUrl} target="_blank" rel="noopener noreferrer" className={`${btn} mt-2 bg-green-600 text-white`}>Card payment link <ExternalLink className="w-4 h-4" /></a> : null}
        </div>
      )}

      <form onSubmit={lookUp} className={card} aria-label="Use a voucher">
        <p className={`text-sm font-medium mb-2 ${text}`}>Take a voucher as payment</p>
        <div className="flex gap-2">
          <input className={`${input} font-mono uppercase`} placeholder="GV-XXXX-XXXX" value={code} onChange={(e) => setCode(e.target.value)} aria-label="Voucher code" />
          <button type="submit" disabled={busy || !code.trim()} className={`${btn} bg-slate-600 text-white`}><Search className="w-4 h-4" /> Check</button>
        </div>
        {found && (
          <div className="mt-3 space-y-2">
            <p className={`text-sm ${text}`}><span className="font-mono">{found.code}</span> · {STATUS[found.status]} · balance <strong>{money(found.balance)}</strong>{found.expires_on ? ` · expires ${String(found.expires_on).slice(0, 10)}` : ''}</p>
            {found.status === 'active' ? (
              <div className="grid sm:grid-cols-[1fr_10rem_auto] gap-2 items-end">
                <label className={`text-xs ${muted}`}>Invoice to pay
                  <select className={`${input} mt-1`} value={invoiceId} onChange={(e) => setInvoiceId(e.target.value)}>
                    <option value="">Choose an open invoice…</option>
                    {invoices.map((i) => <option key={i.id} value={i.id}>{i.invoiceNumber} · {i.patientName || 'No patient'} · owes {money(i.balanceDue)}</option>)}
                  </select>
                </label>
                <label className={`text-xs ${muted}`}>Amount (blank = all it covers)<input type="number" min="0.01" step="0.01" className={`${input} mt-1`} value={amount} onChange={(e) => setAmount(e.target.value)} /></label>
                <button type="button" disabled={busy || !invoiceId} onClick={redeem} className={`${btn} bg-green-600 text-white`}>Pay with voucher</button>
              </div>
            ) : null}
          </div>
        )}
      </form>

      <div className={`${card} overflow-x-auto`}>
        {!list ? <p className={muted}><Loader2 className="w-4 h-4 inline animate-spin" /> Loading…</p> : !list.length ? <p className={`text-sm ${muted}`}>No vouchers yet.</p> : (
          <table className="w-full text-sm">
            <thead><tr className={muted}><th className="text-left font-normal py-1">Code</th><th className="text-left font-normal">For</th><th className="text-right font-normal">Value</th><th className="text-right font-normal">Balance</th><th className="text-left font-normal pl-3">Status</th><th className="text-left font-normal">Expires</th></tr></thead>
            <tbody>
              {list.map((v) => (
                <tr key={v.id} onClick={() => open(v)} className={`border-t cursor-pointer ${dark ? 'border-slate-700 text-slate-200 hover:bg-slate-700/40' : 'border-gray-100 text-gray-800 hover:bg-gray-50'}`}>
                  <td className="py-1.5 font-mono">{v.code}</td><td>{v.recipient_name || v.purchaser_name || '—'}</td>
                  <td className="text-right">{money(v.initial_amount)}</td><td className="text-right">{money(v.balance)}</td>
                  <td className="pl-3">{STATUS[v.status] || v.status}{SOURCE[v.source] || ''}</td><td>{v.expires_on ? String(v.expires_on).slice(0, 10) : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <GiftVoucherOnlineSettings theme={theme} addNotification={addNotification} />

      {detail && (
        <div className={card} aria-label="Voucher detail">
          <div className="flex justify-between gap-2">
            <p className={`font-medium ${text}`}><span className="font-mono">{detail.code}</span> · {STATUS[detail.status]} · {money(detail.balance)} of {money(detail.initial_amount)} left</p>
            {['active', 'pending_payment'].includes(detail.status) && !detail.redemptions.some((r) => !r.reversed_at)
              ? <button type="button" onClick={() => voidIt(detail)} className={`${btn} text-red-500`}><Ban className="w-4 h-4" /> Void</button> : null}
          </div>
          {detail.message ? <p className={`text-sm mt-1 ${muted}`}>“{detail.message}”</p> : null}
          <ul className="mt-2 space-y-1">
            {detail.redemptions.map((r) => (
              <li key={r.id} className={`flex justify-between text-sm ${r.reversed_at ? 'line-through opacity-60' : ''} ${text}`}>
                <span>{String(r.created_at).slice(0, 10)} · {money(r.amount)} on {r.invoice_number}</span>
                {!r.reversed_at ? <button type="button" onClick={() => reverse(r)} className={`${btn} py-1 text-amber-600`}><Undo2 className="w-4 h-4" /> Reverse</button> : null}
              </li>
            ))}
            {!detail.redemptions.length ? <li className={`text-sm ${muted}`}>Not used yet.</li> : null}
          </ul>
        </div>
      )}
    </div>
  );
};

export default GiftVouchersView;
