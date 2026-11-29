import React, { useCallback, useEffect, useState } from 'react';
import { CreditCard, ExternalLink, Loader2, CheckCircle, AlertTriangle, RefreshCw } from 'lucide-react';
import { apiFetch } from '../../api/apiService';
import { countryOptions } from '../../utils/practiceRegion';
import { getTranslations } from '../../config/translations';
import { useOptionalApp } from '../../context/AppContext';

const useT = () => getTranslations(useOptionalApp()?.language || 'en');

/**
 * Settings → Card payments: the practice connects ITS OWN Stripe account so patients can pay
 * invoices by card. Payments are charged on the practice's account (its name is on the patient's
 * statement, the money goes to its Stripe balance); AureonCare only records them on the invoice.
 */
const CardPaymentsTab = ({ theme, addNotification }) => {
  const t = useT();
  const dark = theme === 'dark';
  const card = `rounded-xl border p-5 ${dark ? 'bg-slate-800/60 border-slate-700' : 'bg-white border-gray-200'}`;
  const text = dark ? 'text-white' : 'text-gray-900';
  const muted = dark ? 'text-slate-400' : 'text-gray-600';
  const [s, setS] = useState(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');

  const [country, setCountry] = useState('');
  const call = useCallback(async (path, method = 'GET', payload) => {
    const r = await apiFetch(`/card-payments${path}`, { method, ...(payload ? { body: JSON.stringify(payload) } : {}) });
    const body = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(body.error || (t.cardPayRequestFailed || 'Request failed ({status})').replace('{status}', r.status));
    return body;
  }, [t]);

  useEffect(() => {
    let back = false;
    try { back = new URLSearchParams(window.location.search).has('card_payments'); } catch { /* no URL */ }
    // Back from Stripe's onboarding page: re-read the account so the status is current.
    (back ? call('/refresh', 'POST') : call('')).then(setS).catch((e) => setError(e.message));
    if (back) {
      try {
        const p = new URLSearchParams(window.location.search); p.delete('card_payments');
        const q = p.toString();
        window.history.replaceState(null, '', window.location.pathname + (q ? `?${q}` : '') + window.location.hash);
      } catch { /* ignore */ }
    }
  }, [call]);

  const run = async (what, fn) => {
    setBusy(what); setError('');
    try { await fn(); } catch (e) { setError(e.message); addNotification?.('alert', e.message); } finally { setBusy(''); }
  };
  const connect = () => run('connect', async () => {
    if (s && !s.connected && !country) throw new Error(t.cardPayChooseCountryError || 'Choose the country your practice is registered in.');
    const { url } = await call('/connect', 'POST', s && !s.connected ? { country } : undefined);
    window.location.assign(url);
  });
  useEffect(() => { if (s && s.country && !country) setCountry(s.country); }, [s, country]);
  const refresh = () => run('refresh', async () => setS(await call('/refresh', 'POST')));
  const disconnect = () => {
    if (!window.confirm(t.cardPayDisconnectConfirm || 'Stop taking card payments in AureonCare? Your Stripe account, its payments and payouts are not affected.')) return;
    run('disconnect', async () => { setS(await call('', 'DELETE')); addNotification?.('success', t.cardPaySwitchedOff || 'Card payments are switched off.'); });
  };

  if (!s && !error) return <div className={muted}><Loader2 className="w-4 h-4 inline animate-spin" /> {t.directoryLoadingMore || 'Loading…'}</div>;

  return (
    <div className="space-y-4 max-w-3xl" data-testid="card-payments">
      <div>
        <h2 className={`text-xl font-semibold flex items-center gap-2 ${text}`}><CreditCard className="w-5 h-5" /> {t.cardPayments || 'Card payments'}</h2>
        <p className={`mt-1 text-sm ${muted}`}>
          {t.cardPayIntro1 || 'Patients pay invoices by card on a secure Stripe page — from a link you send or from their patient portal. The payment is made to'}{' '}
          <strong>{t.cardPayIntroStrong || 'your own Stripe account'}</strong>
          {t.cardPayIntro2 || ': your practice name is on the patient’s card statement, the money goes to your Stripe balance, and you handle refunds in your Stripe dashboard. Payments and refunds are recorded on the invoice automatically.'}
        </p>
      </div>

      {error ? <div className="rounded-lg border border-red-300 bg-red-50 text-red-800 p-3 text-sm">{error}</div> : null}

      {s && (
        <div className={card}>
          {!s.platformConfigured ? (
            <p className={`text-sm ${muted}`}>{t.cardPayNotAvailable || 'Card payments are not available on this AureonCare installation yet.'}</p>
          ) : !s.connected ? (
            <>
              <p className={`text-sm ${text}`}>{t.cardPayConnectIntro || 'Connect a Stripe account to start. You can sign in to an existing Stripe account or open a new one; Stripe asks for your business and bank details.'}</p>
              <label className={`mt-4 block text-sm font-medium ${text}`} htmlFor="card-payments-country">{t.cardPayCountryLabel || 'Country your practice is registered in'}</label>
              <select id="card-payments-country" value={country} onChange={(e) => setCountry(e.target.value)} data-testid="card-payments-country"
                className={`mt-1 w-full max-w-sm rounded-lg border px-3 py-2 text-sm ${dark ? 'bg-slate-900 border-slate-600 text-white' : 'bg-white border-gray-300 text-gray-900'}`}>
                <option value="">{t.cardPayChooseCountry || 'Choose a country…'}</option>
                {countryOptions(typeof navigator !== 'undefined' ? (navigator.language || 'en').slice(0, 2) : 'en').map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}
              </select>
              <p className={`mt-1 text-xs ${muted}`}>{t.cardPayCountryHint || 'Stripe uses this for your account and it cannot be changed later. It is also saved to Clinic Settings if none is set there.'}</p>
              <button type="button" onClick={connect} disabled={!!busy} className="mt-4 inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-600 text-white text-sm font-medium disabled:opacity-60">
                {busy === 'connect' ? <Loader2 className="w-4 h-4 animate-spin" /> : null} {t.cardPayConnectStripe || 'Connect Stripe'}
              </button>
            </>
          ) : (
            <>
              <div className="flex items-start gap-3">
                {s.ready ? <CheckCircle className="w-5 h-5 text-green-500 mt-0.5" /> : <AlertTriangle className="w-5 h-5 text-amber-500 mt-0.5" />}
                <div>
                  <p className={`font-medium ${text}`}>{s.ready ? (t.cardPayReadyTitle || 'Patients can pay by card') : (t.cardPayFinishTitle || 'Finish setting up with Stripe')}</p>
                  <p className={`text-sm ${muted}`}>
                    {s.ready
                      ? (s.payoutsEnabled ? (t.cardPayPayoutsOn || 'Payouts to your bank are on.') : (t.cardPayPayoutsOff || 'Stripe has not switched on payouts yet — check your Stripe dashboard.'))
                      : (s.detailsSubmitted ? (t.cardPayReviewing || 'Stripe is reviewing your details. This usually takes a few minutes.') : (t.cardPayNeedsDetails || 'Stripe still needs some details before you can take payments.'))}
                  </p>
                  <p className={`text-xs mt-1 ${muted}`}>{(t.cardPayAccountId || 'Stripe account {id}').replace('{id}', s.accountId)}{s.feeBps ? ` · ${(t.cardPayFee || 'AureonCare fee {fee}% per payment').replace('{fee}', (s.feeBps / 100).toFixed(2))}` : ''}</p>
                </div>
              </div>
              <div className="mt-4 flex flex-wrap gap-2">
                {!s.ready ? (
                  <button type="button" onClick={connect} disabled={!!busy} className="inline-flex items-center gap-2 px-3 py-2 rounded-lg bg-blue-600 text-white text-sm font-medium disabled:opacity-60">
                    {busy === 'connect' ? <Loader2 className="w-4 h-4 animate-spin" /> : null} {t.cardPayContinueStripe || 'Continue in Stripe'}
                  </button>
                ) : null}
                <a href="https://dashboard.stripe.com/" target="_blank" rel="noreferrer" className={`inline-flex items-center gap-1 px-3 py-2 rounded-lg border text-sm ${dark ? 'border-slate-600 text-white' : 'border-gray-300 text-gray-800'}`}>
                  {t.cardPayDashboard || 'Stripe dashboard'} <ExternalLink className="w-3 h-3" />
                </a>
                <button type="button" onClick={refresh} disabled={!!busy} className={`inline-flex items-center gap-1 px-3 py-2 rounded-lg border text-sm ${dark ? 'border-slate-600 text-white' : 'border-gray-300 text-gray-800'}`}>
                  {busy === 'refresh' ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />} {t.refresh || 'Refresh'}
                </button>
                <button type="button" onClick={disconnect} disabled={!!busy} className="px-3 py-2 rounded-lg text-sm text-red-600 hover:underline">{t.cardPayDisconnect || 'Disconnect'}</button>
              </div>
            </>
          )}
        </div>
      )}

      <div className={card}>
        <h3 className={`font-semibold ${text}`}>{t.cardPayHowTitle || 'How patients pay'}</h3>
        <ul className={`mt-2 text-sm list-disc pl-5 space-y-1 ${muted}`}>
          <li>{t.cardPayHow1a || 'Under Billing → Invoices, choose'} <em>{t.cardPayHow1Em || 'Pay link'}</em> {t.cardPayHow1b || 'on a sent invoice and send the link to the patient (email, WhatsApp or SMS).'}</li>
          <li>{t.cardPayHow2 || 'Patients signed in to the portal see what they owe and can pay there.'}</li>
          <li>{t.cardPayHow3 || 'The Stripe page shows only “Invoice INV-…” and the amount — never the care given.'}</li>
        </ul>
      </div>
    </div>
  );
};

export default CardPaymentsTab;
