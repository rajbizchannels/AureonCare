import React, { useCallback, useEffect, useRef, useState } from 'react';
import { CreditCard, Link2, Copy, ExternalLink, Loader2, XCircle, CheckCircle } from 'lucide-react';

// Takes a real card payment for one of the patient's open invoices, through Stripe on the
// practice's own account: on a card reader (the patient taps or inserts the card) or with a pay
// link (Stripe's hosted page). The payment is recorded on the invoice by the server once Stripe
// confirms it. AureonCare never sees the card number.
const POLL_MS = 2500;

const money = (n, currency) => {
  try { return new Intl.NumberFormat(undefined, { style: 'currency', currency: (currency || 'usd').toUpperCase() }).format(Number(n) || 0); }
  catch { return (Number(n) || 0).toFixed(2); }
};

const ChargeCardPanel = ({ api, theme, patientId, addNotification, onPaid }) => {
  const dark = theme === 'dark';
  const muted = dark ? 'text-slate-400' : 'text-gray-600';
  const strong = dark ? 'text-white' : 'text-gray-900';
  const field = `w-full px-3 py-2 border rounded-lg text-sm ${dark ? 'bg-slate-800 border-slate-700 text-white' : 'bg-white border-gray-300 text-gray-900'}`;
  const btn = `inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-sm font-medium disabled:opacity-50 ${dark ? 'border border-slate-600 text-slate-200 hover:bg-slate-700' : 'border border-gray-300 text-gray-700 hover:bg-gray-50'}`;

  const [invoices, setInvoices] = useState(null);
  const [invoiceId, setInvoiceId] = useState('');
  const [readers, setReaders] = useState(null); // { enabled, readers, reason }
  const [readerId, setReaderId] = useState('');
  const [amount, setAmount] = useState('');
  const [pending, setPending] = useState(null); // { intentId, readerId, amount, currency }
  const [result, setResult] = useState(null); // { status, message }
  const [link, setLink] = useState(null);
  const [busy, setBusy] = useState(false);
  const timer = useRef(null);

  useEffect(() => {
    setInvoices(null); setInvoiceId(''); setLink(null); setResult(null);
    if (!patientId) return;
    let live = true;
    api.getBillingInvoices({ patient_id: patientId })
      .then((rows) => { if (!live) return; const open = (Array.isArray(rows) ? rows : []).filter((i) => Number(i.balance_due) > 0 && !['void', 'cancelled', 'draft'].includes(String(i.status))); setInvoices(open); if (open.length === 1) setInvoiceId(String(open[0].id)); })
      .catch(() => { if (live) setInvoices([]); });
    return () => { live = false; };
  }, [api, patientId]);

  useEffect(() => {
    let live = true;
    api.getCardReaders().then((r) => { if (!live) return; setReaders(r); const online = (r.readers || []).find((x) => x.online); if (online) setReaderId(online.id); })
      .catch((e) => { if (live) setReaders({ enabled: false, readers: [], reason: e.message }); });
    return () => { live = false; };
  }, [api]);

  useEffect(() => () => clearTimeout(timer.current), []);
  const invoice = (invoices || []).find((i) => String(i.id) === String(invoiceId));
  useEffect(() => { setAmount(invoice ? String(Number(invoice.balance_due).toFixed(2)) : ''); setLink(null); setResult(null); }, [invoiceId]); // eslint-disable-line react-hooks/exhaustive-deps

  const poll = useCallback((p) => {
    clearTimeout(timer.current);
    timer.current = setTimeout(async () => {
      try {
        const s = await api.getReaderPaymentStatus(invoiceId, p.intentId, p.readerId);
        if (s.status === 'paid') { setPending(null); setResult({ status: 'paid', message: `${money(s.amount, p.currency)} paid by card.` }); addNotification?.('success', `Card payment of ${money(s.amount, p.currency)} received.`); onPaid?.(s); return; }
        if (s.status === 'failed' || s.status === 'cancelled') { setPending(null); setResult({ status: s.status, message: s.message || (s.status === 'cancelled' ? 'The payment was cancelled. Nothing was charged.' : 'The card was not charged.') }); return; }
        poll(p);
      } catch (e) { poll(p); }
    }, POLL_MS);
  }, [api, invoiceId, addNotification, onPaid]);

  const startReader = async () => {
    setBusy(true); setResult(null);
    try {
      const p = await api.startReaderPayment(invoiceId, { readerId, amount: Number(amount) });
      const next = { ...p, readerId: p.readerId || readerId };
      setPending(next); poll(next);
    } catch (e) { setResult({ status: 'failed', message: e.message }); }
    finally { setBusy(false); }
  };
  const cancelReader = async () => {
    if (!pending) return;
    clearTimeout(timer.current);
    try { await api.cancelReaderPayment(invoiceId, pending.intentId, pending.readerId); } catch (_) { /* status poll shows the outcome */ }
    setPending(null); setResult({ status: 'cancelled', message: 'The payment was cancelled. Nothing was charged.' });
  };
  const makeLink = async () => {
    setBusy(true);
    try { const r = await api.createInvoicePayLink(invoiceId); setLink(r.url); }
    catch (e) { addNotification?.('alert', e.message); }
    finally { setBusy(false); }
  };

  if (!patientId) return <p className={`text-sm ${muted}`}>Choose the patient first.</p>;
  if (invoices === null) return <p className={`text-sm flex items-center gap-2 ${muted}`}><Loader2 className="w-4 h-4 animate-spin" /> Loading invoices…</p>;
  if (!invoices.length) {
    return <p className={`text-sm ${muted}`}>This patient has no open invoice. A card can only be charged against an invoice: create one in Billing → Invoices, or record a payment received elsewhere below.</p>;
  }
  const readerOk = readers && readers.enabled && (readers.readers || []).length > 0;
  const amt = Number(amount);
  const amountOk = invoice && amt > 0 && amt <= Number(invoice.balance_due) + 0.001;

  return (
    <div className="space-y-3" data-testid="charge-card-panel">
      <label className="block text-sm"><span className={`font-medium ${strong}`}>Invoice</span>
        <select value={invoiceId} onChange={(e) => setInvoiceId(e.target.value)} disabled={!!pending} className={`${field} mt-1`}>
          <option value="">Choose an open invoice</option>
          {invoices.map((i) => <option key={i.id} value={i.id}>{i.invoice_number || 'Invoice'} · {money(i.balance_due, i.currency)} due</option>)}
        </select>
      </label>
      {invoice ? (
        <>
          <div className={`rounded-lg border p-3 ${dark ? 'border-slate-700' : 'border-gray-200'}`}>
            <h4 className={`text-sm font-semibold flex items-center gap-1.5 ${strong}`}><CreditCard className="w-4 h-4" /> Card reader</h4>
            {!readers ? <p className={`text-xs mt-1 ${muted}`}>Loading readers…</p>
              : !readerOk ? <p className={`text-xs mt-1 ${muted}`}>{readers.reason || 'No card reader is registered. Readers are added in the practice\'s Stripe dashboard (Terminal → Readers); card payments are set up in Settings → Card payments.'}</p>
                : (
                  <div className="grid gap-2 mt-2 sm:grid-cols-3 items-end">
                    <label className="text-xs sm:col-span-1"><span className={muted}>Reader</span>
                      <select value={readerId} onChange={(e) => setReaderId(e.target.value)} disabled={!!pending} className={`${field} mt-1`}>
                        {readers.readers.map((r) => <option key={r.id} value={r.id} disabled={!r.online}>{r.label}{r.online ? '' : ' (offline)'}</option>)}
                      </select>
                    </label>
                    <label className="text-xs"><span className={muted}>Amount</span>
                      <input type="number" min="0.01" step="0.01" max={invoice.balance_due} value={amount} onChange={(e) => setAmount(e.target.value)} disabled={!!pending} className={`${field} mt-1`} />
                    </label>
                    {pending ? (
                      <button type="button" onClick={cancelReader} className={btn}><XCircle className="w-4 h-4" /> Cancel</button>
                    ) : (
                      <button type="button" onClick={startReader} disabled={busy || !readerId || !amountOk} className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-sm font-medium bg-green-600 hover:bg-green-700 text-white disabled:opacity-50">
                        {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <CreditCard className="w-4 h-4" />} Charge on reader
                      </button>
                    )}
                  </div>
                )}
            {pending ? <p className={`text-sm mt-2 flex items-center gap-2 ${strong}`} role="status"><Loader2 className="w-4 h-4 animate-spin" /> Waiting for the patient to tap or insert their card…</p> : null}
          </div>

          <div className={`rounded-lg border p-3 ${dark ? 'border-slate-700' : 'border-gray-200'}`}>
            <h4 className={`text-sm font-semibold flex items-center gap-1.5 ${strong}`}><Link2 className="w-4 h-4" /> Pay link</h4>
            <p className={`text-xs mt-1 ${muted}`}>A secure Stripe page for the full balance. Open it on this computer for the patient, or send it to them. The invoice is marked paid when they pay.</p>
            {link ? (
              <div className="flex flex-wrap items-center gap-2 mt-2">
                <a href={link} target="_blank" rel="noreferrer" className={btn}><ExternalLink className="w-4 h-4" /> Open</a>
                <button type="button" className={btn} onClick={() => navigator.clipboard?.writeText(link).then(() => addNotification?.('success', 'Link copied.'))}><Copy className="w-4 h-4" /> Copy link</button>
              </div>
            ) : (
              <button type="button" onClick={makeLink} disabled={busy || !!pending} className={`${btn} mt-2`}><Link2 className="w-4 h-4" /> Create pay link</button>
            )}
          </div>
        </>
      ) : null}
      {result ? (
        <p role={result.status === 'paid' ? 'status' : 'alert'} className={`text-sm flex items-center gap-1.5 ${result.status === 'paid' ? (dark ? 'text-green-300' : 'text-green-700') : (dark ? 'text-red-300' : 'text-red-700')}`}>
          {result.status === 'paid' ? <CheckCircle className="w-4 h-4" /> : <XCircle className="w-4 h-4" />} {result.message}
        </p>
      ) : null}
    </div>
  );
};

export default ChargeCardPanel;
