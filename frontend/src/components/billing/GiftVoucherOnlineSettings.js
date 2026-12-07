import React, { useEffect, useState } from 'react';
import { Globe, Loader2, ExternalLink } from 'lucide-react';
import { cj } from '../clinical/clinicalApi';

/** Gift vouchers ▸ Sell online: preset amounts, custom amounts, expiry and terms for the public page. */
const GiftVoucherOnlineSettings = ({ theme, addNotification }) => {
  const dark = theme === 'dark';
  const text = dark ? 'text-white' : 'text-gray-900';
  const muted = dark ? 'text-slate-400' : 'text-gray-600';
  const input = `px-3 py-2 text-sm border rounded-lg ${dark ? 'bg-slate-700 border-slate-600 text-white' : 'bg-white border-gray-300 text-gray-900'}`;
  const [s, setS] = useState(null);
  const [amounts, setAmounts] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { cj('/gift-vouchers/online-settings').then((r) => { setS(r); setAmounts(r.amounts.join(', ')); }).catch(() => setS(false)); }, []);
  if (s === false) return null;
  if (!s) return <p className={muted}><Loader2 className="w-4 h-4 inline animate-spin" /></p>;
  const save = async () => {
    setBusy(true);
    try {
      const out = await cj('/gift-vouchers/online-settings', { method: 'PUT', body: {
        enabled: s.enabled, amounts: amounts.split(/[,\s]+/).filter(Boolean).map(Number), allow_custom: s.allow_custom,
        min: Number(s.min), max: Number(s.max), expiry_months: Number(s.expiry_months), terms: s.terms } });
      setS({ ...s, ...out }); addNotification?.('success', 'Online voucher sales saved.');
    } catch (e) { addNotification?.('alert', e.message); } finally { setBusy(false); }
  };
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  return (
    <div className={`rounded-xl border p-4 ${dark ? 'bg-slate-800/60 border-slate-700' : 'bg-white border-gray-200'}`} data-testid="voucher-online">
      <h2 className={`font-semibold flex items-center gap-2 ${text}`}><Globe className="w-5 h-5 text-teal-500" /> Sell online</h2>
      <p className={`text-sm mt-1 ${muted}`}>Anyone can buy a voucher from your public practice page and pay by card into your Stripe account. The code is emailed to the buyer (and the recipient) as soon as they have paid.</p>
      {!s.cardPaymentsReady && <p className={`text-sm mt-2 ${dark ? 'text-amber-400' : 'text-amber-700'}`}>Card payments are not ready yet — finish Settings → Card payments first.</p>}
      {s.profileOff && <p className={`text-sm mt-2 ${dark ? 'text-amber-400' : 'text-amber-700'}`}>Your public practice page is switched off (Settings → Practice Profile), so there is nowhere to buy from yet.</p>}
      <label className={`mt-3 flex items-center gap-2 text-sm ${text}`}><input type="checkbox" checked={!!s.enabled} onChange={(e) => setS({ ...s, enabled: e.target.checked })} /> Sell gift vouchers on my public page</label>
      <div className="grid sm:grid-cols-4 gap-3 mt-3">
        <label className={`text-xs ${muted} sm:col-span-2`}>Amounts offered (comma-separated)<input className={`${input} w-full mt-1`} value={amounts} onChange={(e) => setAmounts(e.target.value)} /></label>
        <label className={`text-xs ${muted}`}>Other amount: minimum<input type="number" className={`${input} w-full mt-1`} value={s.min} onChange={(e) => setS({ ...s, min: e.target.value })} disabled={!s.allow_custom} /></label>
        <label className={`text-xs ${muted}`}>Other amount: maximum<input type="number" className={`${input} w-full mt-1`} value={s.max} onChange={(e) => setS({ ...s, max: e.target.value })} disabled={!s.allow_custom} /></label>
      </div>
      <div className="grid sm:grid-cols-4 gap-3 mt-3 items-end">
        <label className={`flex items-center gap-2 text-sm ${text}`}><input type="checkbox" checked={!!s.allow_custom} onChange={(e) => setS({ ...s, allow_custom: e.target.checked })} /> Allow other amounts</label>
        <label className={`text-xs ${muted}`}>Valid for (months, 0 = no expiry)<input type="number" min="0" max="60" className={`${input} w-full mt-1`} value={s.expiry_months} onChange={(e) => setS({ ...s, expiry_months: e.target.value })} /></label>
        <label className={`text-xs ${muted} sm:col-span-2`}>Terms shown to buyers<input className={`${input} w-full mt-1`} value={s.terms || ''} onChange={(e) => setS({ ...s, terms: e.target.value })} placeholder="Non-refundable. Not exchangeable for cash." /></label>
      </div>
      <div className="flex flex-wrap items-center gap-3 mt-3">
        <button type="button" disabled={busy} onClick={save} className="px-4 py-2 rounded-lg text-sm font-medium bg-cyan-600 text-white disabled:opacity-50">Save</button>
        {s.publicUrl && s.enabled && <a href={`${origin}${s.publicUrl}`} target="_blank" rel="noopener noreferrer" className={`text-sm ${dark ? 'text-cyan-400' : 'text-cyan-700'} inline-flex items-center gap-1`}>Open the voucher page <ExternalLink className="w-4 h-4" /></a>}
      </div>
    </div>
  );
};

export default GiftVoucherOnlineSettings;
