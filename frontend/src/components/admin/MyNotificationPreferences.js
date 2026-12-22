import React, { useState } from 'react';
import { Bell, Mail, Phone, MessageCircle, Check, X, Edit2, ToggleLeft, ToggleRight, Loader2 } from 'lucide-react';
import { isPhoneValid, validateOptionalPhone, normalisePhone } from '../../utils/validators';

/**
 * Settings → My preferences: how this person is notified. Each channel shows where it goes (the
 * email address, the SMS number and the WhatsApp number from the person's profile) and a switch.
 * The numbers can be changed here; the profile is updated with them:
 *   SMS      → users.phone (the profile's phone number)
 *   WhatsApp → users.preferences.whatsappNumber (falls back to the phone number until set)
 * The email address is shown only; it is the sign-in and changes from the profile.
 * When one number is saved while the other is empty, the person is asked whether to use the
 * same number for both. "No" keeps the other one empty (WhatsApp then no longer borrows the
 * phone number).
 */

function NumberRow({ theme, value, placeholder, label, onSave }) {
  const dark = theme === 'dark';
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async () => {
    const val = normalisePhone(draft.trim());
    const err = validateOptionalPhone(val);
    if (err) { setError(err); return; }
    setBusy(true);
    const ok = await onSave(val);
    setBusy(false);
    if (ok) { setEditing(false); setError(''); }
  };
  return (
    <div className="flex items-center gap-2">
      <Phone className={`w-4 h-4 flex-shrink-0 ${dark ? 'text-slate-400' : 'text-gray-400'}`} />
      {editing ? (
        <>
          <div className="flex-1 flex flex-col gap-1">
            <input
              type="tel" aria-label={label} value={draft} placeholder={placeholder} autoFocus
              onChange={(e) => { setDraft(e.target.value); setError(''); }}
              onKeyDown={(e) => { if (e.key === 'Enter') save(); if (e.key === 'Escape') setEditing(false); }}
              className={`w-full text-sm px-2 py-1 rounded border focus:outline-none ${error ? 'border-red-500' : 'focus:border-green-500'} ${dark ? 'bg-slate-600 border-slate-500 text-white' : 'bg-white border-gray-300 text-gray-900'}`}
            />
            {error ? <p className="text-xs text-red-500">{error}</p> : null}
          </div>
          <button type="button" title="Save" aria-label={`Save ${label}`} disabled={busy} onClick={save}
            className="p-1 rounded text-green-500 hover:bg-green-500/10 transition-colors flex-shrink-0 disabled:opacity-50">
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
          </button>
          <button type="button" title="Cancel" aria-label="Cancel" onClick={() => { setEditing(false); setError(''); }}
            className={`p-1 rounded transition-colors flex-shrink-0 ${dark ? 'text-slate-400 hover:bg-slate-600' : 'text-gray-400 hover:bg-gray-200'}`}>
            <X className="w-4 h-4" />
          </button>
        </>
      ) : (
        <>
          <span className={`flex-1 text-sm ${value ? (dark ? 'text-slate-200' : 'text-gray-800') : (dark ? 'text-slate-500' : 'text-gray-400')}`}>
            {value || 'No number yet'}
          </span>
          <button type="button" title={`Change ${label}`} aria-label={`Change ${label}`}
            onClick={() => { setDraft(value || ''); setEditing(true); }}
            className={`p-1 rounded transition-colors ${dark ? 'text-slate-400 hover:text-white hover:bg-slate-600' : 'text-gray-400 hover:text-gray-700 hover:bg-gray-200'}`}>
            <Edit2 className="w-4 h-4" />
          </button>
        </>
      )}
    </div>
  );
}

function Switch({ on, disabled, label, onClick }) {
  return (
    <button role="switch" aria-checked={!!on} aria-label={`${label}: ${on ? 'on' : 'off'}`} type="button" disabled={disabled} onClick={onClick}
      className="inline-flex shrink-0 items-center transition-opacity hover:opacity-80 disabled:opacity-50 disabled:cursor-not-allowed">
      {on ? <ToggleRight className="w-6 h-6 text-green-500" /> : <ToggleLeft className="w-6 h-6 text-gray-400" />}
    </button>
  );
}

export default function MyNotificationPreferences({ theme, t = {}, user, setUser, api, updateUserPreferences, addNotification, whatsappAvailable }) {
  const dark = theme === 'dark';
  const [offer, setOffer] = useState(null); // { to: 'sms' | 'whatsapp', number }
  const [offerBusy, setOfferBusy] = useState(false);
  if (!user) return null;
  const prefs = user.preferences || {};
  const smsNumber = user.phone || '';
  const whatsappNumber = prefs.whatsappNumber ?? user.phone ?? '';
  const saved = () => addNotification?.('success', t.preferenceSaved || 'Preference saved');
  const box = `rounded-lg p-3 space-y-3 ${dark ? 'bg-slate-700/50' : 'bg-gray-50'}`;
  const title = `text-sm font-medium ${dark ? 'text-slate-200' : 'text-gray-800'}`;
  const hint = `text-xs mt-0.5 ${dark ? 'text-slate-400' : 'text-gray-500'}`;

  const toggle = async (key, fallback) => {
    const ok = await updateUserPreferences({ [key]: !(prefs[key] ?? fallback) });
    if (ok) saved();
  };

  // SMS number: the profile's phone number.
  const writeSms = async (val) => {
    try {
      await api.updateUser(user.id, { phone: val });
      setUser?.((prev) => (prev ? { ...prev, phone: val } : prev));
      return true;
    } catch (e) {
      addNotification?.('alert', e.message || 'The number could not be saved');
      return false;
    }
  };
  // WhatsApp number: kept in the profile's preferences.
  const writeWhatsapp = (val) =>
    updateUserPreferences({ whatsappNumber: val, ...(val ? {} : { whatsappNotifications: false }) });

  const saveSms = async (val) => {
    const otherEmpty = whatsappAvailable && !smsNumber && !prefs.whatsappNumber;
    const ok = await writeSms(val);
    if (!ok) return false;
    saved();
    if (val && otherEmpty) setOffer({ to: 'whatsapp', number: val });
    return true;
  };
  const saveWhatsapp = async (val) => {
    const otherEmpty = !smsNumber;
    const ok = await writeWhatsapp(val);
    if (!ok) return false;
    saved();
    if (val && otherEmpty) setOffer({ to: 'sms', number: val });
    return true;
  };
  const answerOffer = async (yes) => {
    const o = offer;
    if (!o) return;
    setOfferBusy(true);
    let ok = true;
    if (o.to === 'sms') {
      if (yes) ok = await writeSms(o.number);
    } else {
      // Yes: store it as the WhatsApp number. No: store "none", so WhatsApp stays empty instead
      // of falling back to the phone number.
      ok = await writeWhatsapp(yes ? o.number : '');
    }
    setOfferBusy(false);
    if (ok) { setOffer(null); if (yes) saved(); }
  };

  const smsOn = (prefs.smsAlerts ?? true) && isPhoneValid(smsNumber);
  const waOn = prefs.whatsappNotifications && isPhoneValid(whatsappNumber);

  return (
    <div className="space-y-6">
      <div className={`rounded-xl border p-5 ${dark ? 'bg-slate-800/50 border-slate-700' : 'bg-white border-gray-200'}`}>
        <h3 className={`text-base font-semibold mb-4 flex items-center gap-2 ${dark ? 'text-white' : 'text-gray-900'}`}>
          <Bell className="w-4 h-4 text-blue-500" />
          My Notification Preferences
        </h3>
        <div className="space-y-4">
          {offer && (
            <div role="alertdialog" aria-label="Use the same number" data-testid="same-number-offer"
              className={`rounded-lg border p-3 flex flex-col sm:flex-row sm:items-center gap-3 ${dark ? 'bg-blue-950/40 border-blue-800 text-blue-100' : 'bg-blue-50 border-blue-200 text-blue-900'}`}>
              <p className="flex-1 text-sm">
                Use <span className="font-medium whitespace-nowrap">{offer.number}</span> for {offer.to === 'sms' ? 'SMS alerts' : 'WhatsApp'} too?
              </p>
              <div className="flex gap-2 shrink-0">
                <button type="button" disabled={offerBusy} onClick={() => answerOffer(true)}
                  className="px-3 py-1.5 rounded-md text-sm font-medium bg-blue-700 hover:bg-blue-800 text-white disabled:opacity-50 inline-flex items-center gap-1.5">
                  {offerBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : null}Yes, use it
                </button>
                <button type="button" disabled={offerBusy} onClick={() => answerOffer(false)}
                  className={`px-3 py-1.5 rounded-md text-sm font-medium border disabled:opacity-50 ${dark ? 'border-slate-600 text-slate-200 hover:bg-slate-700' : 'border-gray-300 text-gray-700 hover:bg-white'}`}>
                  No
                </button>
              </div>
            </div>
          )}
          {/* Email */}
          <div className={box} data-testid="pref-email">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 min-w-0">
                <Mail className="w-4 h-4 text-blue-500 shrink-0" />
                <span className={title}>{t.emailNotifications || 'Email Notifications'}</span>
              </div>
              <Switch on={prefs.emailNotifications ?? true} label="Email notifications" onClick={() => toggle('emailNotifications', true)} />
            </div>
            <div className="flex items-center gap-2">
              <Mail className={`w-4 h-4 flex-shrink-0 ${dark ? 'text-slate-400' : 'text-gray-400'}`} />
              <span className={`flex-1 text-sm break-all ${dark ? 'text-slate-200' : 'text-gray-800'}`}>{user.email || '—'}</span>
            </div>
            <p className={hint}>Your sign-in address. Change it from your profile.</p>
          </div>

          {/* SMS */}
          <div className={box} data-testid="pref-sms">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <Phone className="w-4 h-4 text-blue-500 shrink-0" />
                  <span className={title}>{t.smsAlerts || 'SMS Alerts'}</span>
                </div>
                {!isPhoneValid(smsNumber) ? <p className={hint}>{smsNumber ? 'Enter a valid mobile number' : 'Add a mobile number first'}</p> : null}
              </div>
              <Switch on={smsOn} disabled={!isPhoneValid(smsNumber)} label="SMS alerts" onClick={() => toggle('smsAlerts', true)} />
            </div>
            <NumberRow theme={theme} value={smsNumber} label="SMS number" placeholder="+49 151 2345 6789" onSave={saveSms} />
            <p className={hint}>This is the phone number on your profile.</p>
          </div>

          {/* WhatsApp (not for US practices) */}
          {whatsappAvailable && (
            <div className={box} data-testid="pref-whatsapp">
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <MessageCircle className="w-4 h-4 text-green-500 shrink-0" />
                    <span className={title}>{t.whatsappNotifications || 'WhatsApp Notifications'}</span>
                  </div>
                  {!isPhoneValid(whatsappNumber) ? <p className={hint}>{whatsappNumber ? 'Enter a valid WhatsApp number' : 'Add a WhatsApp number first'}</p> : null}
                </div>
                <Switch on={waOn} disabled={!isPhoneValid(whatsappNumber)} label="WhatsApp notifications" onClick={() => toggle('whatsappNotifications', false)} />
              </div>
              <NumberRow theme={theme} value={whatsappNumber} label="WhatsApp number" placeholder="+49 151 2345 6789" onSave={saveWhatsapp} />
              <p className={hint}>{prefs.whatsappNumber ? 'Saved on your profile as your WhatsApp number.' : prefs.whatsappNumber === '' ? 'No WhatsApp number set.' : 'Using your phone number until you set a different one.'}</p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
