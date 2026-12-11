import React from 'react';
import { CreditCard, Loader2, Plus, Trash2, Repeat } from 'lucide-react';

const BRANDS = {
  visa: 'Visa', mastercard: 'Mastercard', amex: 'American Express', discover: 'Discover', diners: 'Diners Club',
  jcb: 'JCB', unionpay: 'UnionPay', cartes_bancaires: 'Cartes Bancaires', eftpos_au: 'eftpos', interac: 'Interac',
};
export const brandName = (b) => {
  const k = String(b || '').toLowerCase();
  return BRANDS[k] || (k ? k.charAt(0).toUpperCase() + k.slice(1) : 'Card');
};
export const cardLabel = (c) => (c.last4 ? `${brandName(c.brand)} •••• ${c.last4}` : brandName(c.brand));
export const isExpired = (c, now = new Date()) => {
  if (!c.expMonth || !c.expYear) return false;
  const y = now.getFullYear(); const m = now.getMonth() + 1;
  return c.expYear < y || (c.expYear === y && c.expMonth < m);
};
/** Same words the server stores with the consent (backend/services/autopay.js). */
export const autopayConsent = (practiceName, c) =>
  `I authorise ${practiceName || 'my practice'} to charge ${c.last4 ? `my card ending ${c.last4}` : 'my saved card'} for invoices they send me, on or after each invoice's due date, until I turn automatic payment off.`;

/**
 * Patient portal → Bills → Saved cards: add (Stripe-hosted page), remove, and autopay.
 * The card details never reach this app; the server only returns brand, last four and expiry.
 */
const PortalSavedCards = ({ theme, api, patientId, addNotification, cards, onChange }) => {
  const dark = theme === 'dark';
  const text = dark ? 'text-white' : 'text-gray-900';
  const muted = dark ? 'text-slate-400' : 'text-gray-600';
  const btn = `inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-xs ${dark ? 'border-slate-600 text-white' : 'border-gray-300 text-gray-800'}`;
  const [busy, setBusy] = React.useState(null);
  const [consentFor, setConsentFor] = React.useState(null);
  const [agreed, setAgreed] = React.useState(false);

  const run = async (key, fn, ok) => {
    setBusy(key);
    try { await fn(); if (ok) addNotification?.('success', ok); await onChange?.(); }
    catch (e) { addNotification?.('alert', e.message); }
    finally { setBusy(null); }
  };
  const addCard = async () => {
    setBusy('add');
    try { const { url } = await api.portalStartCardSetup(patientId); window.location.assign(url); }
    catch (e) { addNotification?.('alert', e.message); setBusy(null); }
  };

  const list = cards?.cards || [];
  return (
    <section className={`rounded-xl border p-4 space-y-3 ${dark ? 'border-slate-700' : 'border-gray-200'}`} data-testid="portal-saved-cards">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className={`font-semibold flex items-center gap-2 ${text}`}><CreditCard className="w-4 h-4" /> Saved cards</h3>
        <button type="button" onClick={addCard} disabled={!!busy} className={btn} data-testid="add-card">
          {busy === 'add' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />} Add a card
        </button>
      </div>
      {list.length === 0 ? (
        <p className={`text-sm ${muted}`}>No saved cards. Save one to pay bills in one click or to turn on automatic payment.</p>
      ) : (
        <ul className="space-y-2">
          {list.map((c) => {
            const auto = cards.autopayCardId === c.id;
            const expired = isExpired(c);
            return (
              <li key={c.id} className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className={`text-sm font-medium ${text}`}>{cardLabel(c)}</p>
                    <p className={`text-xs ${expired ? 'text-red-600 dark:text-red-400' : muted}`}>
                      {c.expMonth && c.expYear ? `${expired ? 'Expired' : 'Expires'} ${String(c.expMonth).padStart(2, '0')}/${String(c.expYear).slice(-2)}` : ''}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {auto ? (
                      <>
                        <span className="inline-flex items-center gap-1 px-2 py-1 rounded-full text-xs bg-green-100 text-green-800 dark:bg-green-900/40 dark:text-green-300"><Repeat className="w-3 h-3" /> Autopay on</span>
                        <button type="button" className={btn} disabled={!!busy} onClick={() => run('off', () => api.portalDisableAutopay(patientId), 'Automatic payment is off.')}>Turn off</button>
                      </>
                    ) : !expired ? (
                      <button type="button" className={btn} disabled={!!busy} onClick={() => { setConsentFor(c.id); setAgreed(false); }} data-testid={`autopay-${c.id}`}>Use for autopay</button>
                    ) : null}
                    <button type="button" className={btn} disabled={!!busy} aria-label={`Remove ${cardLabel(c)}`}
                      onClick={() => { if (window.confirm(`Remove ${cardLabel(c)}?${auto ? ' Automatic payment will turn off.' : ''}`)) run(c.id, () => api.portalRemoveCard(patientId, c.id), 'Card removed.'); }}>
                      {busy === c.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />} Remove
                    </button>
                  </div>
                </div>
                {consentFor === c.id ? (
                  <div className={`rounded-lg p-3 text-sm space-y-2 ${dark ? 'bg-slate-800' : 'bg-gray-50'}`} data-testid="autopay-consent">
                    <label className={`flex items-start gap-2 ${text}`}>
                      <input type="checkbox" className="mt-1" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} />
                      <span>{autopayConsent(cards.practiceName, c)}</span>
                    </label>
                    <div className="flex gap-2">
                      <button type="button" disabled={!agreed || !!busy} className="px-3 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-medium disabled:opacity-60"
                        onClick={() => run('on', () => api.portalEnableAutopay(patientId, c.id), 'Automatic payment is on.').then(() => setConsentFor(null))}>
                        Turn on autopay
                      </button>
                      <button type="button" className={btn} onClick={() => setConsentFor(null)}>Cancel</button>
                    </div>
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
};

export default PortalSavedCards;
