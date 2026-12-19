import React, { useCallback, useEffect, useState } from 'react';
import { MessageCircle, Loader2, CheckCircle, AlertTriangle, ToggleLeft, ToggleRight } from 'lucide-react';
import { apiFetch } from '../../api/apiService';
import InfoTip from '../common/InfoTip';
import { getSetupTip, integrationUrls } from '../../constants/integrationSetupTips';

/**
 * Settings → WhatsApp: the practice connects ITS OWN WhatsApp Business number. WhatsApp is used
 * for alerts only ("you have a new secure message"); conversations stay in AureonCare. Colleagues
 * and patients each verify their own phone from their notification settings / portal.
 *
 * Two ways to connect: Meta's Embedded Signup popup (when AureonCare is set up as a Meta Tech
 * Provider), or pasting the phone number ID, WhatsApp Business Account ID and a permanent token
 * from the practice's own Meta app.
 */
const loadFacebookSdk = (appId, version) => new Promise((resolve, reject) => {
  if (window.FB) { resolve(window.FB); return; }
  window.fbAsyncInit = () => { window.FB.init({ appId, autoLogAppEvents: true, xfbml: false, version }); resolve(window.FB); };
  const s = document.createElement('script');
  s.src = 'https://connect.facebook.net/en_US/sdk.js';
  s.async = true; s.defer = true; s.crossOrigin = 'anonymous';
  s.onerror = () => reject(new Error('Could not load Meta’s sign-up window. Check that pop-ups and connect.facebook.net are allowed.'));
  document.body.appendChild(s);
});

const WhatsAppTab = ({ theme, addNotification }) => {
  const dark = theme === 'dark';
  const card = `rounded-xl border p-5 ${dark ? 'bg-slate-800/60 border-slate-700' : 'bg-white border-gray-200'}`;
  const text = dark ? 'text-white' : 'text-gray-900';
  const muted = dark ? 'text-slate-400' : 'text-gray-600';
  const input = `w-full px-3 py-2 text-sm border rounded-lg ${dark ? 'bg-slate-700 border-slate-600 text-white' : 'bg-white border-gray-300 text-gray-900'}`;
  const btn = 'px-4 py-2 rounded-lg text-sm font-medium disabled:opacity-50';
  const [s, setS] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [form, setForm] = useState({ phoneNumberId: '', wabaId: '', accessToken: '', appSecret: '' });
  const [tpl, setTpl] = useState({ templateName: '', templateLanguage: '' });
  const [pin, setPin] = useState('');
  const [test, setTest] = useState({ to: '', templateName: 'welcome2aureoncare', language: 'en_US' });
  const [testResult, setTestResult] = useState('');
  // "Let patients confirm or cancel from WhatsApp" (Confirm / Reschedule / Cancel buttons).
  const [apptButtons, setApptButtons] = useState(null);

  const call = useCallback(async (path, method = 'GET', payload) => {
    const r = await apiFetch(`/whatsapp/connection${path}`, { method, ...(payload ? { body: JSON.stringify(payload) } : {}) });
    const body = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(body.error || `Request failed (${r.status})`);
    return body;
  }, []);
  const reload = useCallback(() => call('').then((x) => { setS(x); setTpl({ templateName: x.templateName || '', templateLanguage: x.templateLanguage || '' }); }), [call]);
  useEffect(() => { reload().catch((e) => setError(e.message)); }, [reload]);
  useEffect(() => { call('/appointment-buttons').then(setApptButtons).catch(() => setApptButtons(null)); }, [call]);
  const toggleApptButtons = () => run('apptButtons', async () => {
    const next = await call('/appointment-buttons', 'PUT', { enabled: !(apptButtons && apptButtons.enabled) });
    setApptButtons(next);
    addNotification?.('success', next.enabled ? 'Patients can now confirm or cancel from WhatsApp.' : 'WhatsApp appointment buttons are off.');
  });

  const run = async (what, fn) => {
    setBusy(what); setError('');
    try { await fn(); } catch (e) { setError(e.message); addNotification?.('alert', e.message); } finally { setBusy(''); }
  };

  const connectManual = (e) => {
    e.preventDefault();
    run('manual', async () => {
      await call('', 'POST', form);
      setForm({ phoneNumberId: '', wabaId: '', accessToken: '', appSecret: '' });
      await reload();
      addNotification?.('success', 'WhatsApp is connected.');
    });
  };

  const connectEmbedded = () => run('embedded', async () => {
    if (pin && !/^\d{6}$/.test(pin)) throw new Error('The two-step verification PIN is 6 digits.');
    const es = s.embeddedSignup;
    const FB = await loadFacebookSdk(es.appId, es.graphVersion);
    let session = null;
    const onMessage = (ev) => {
      if (!/(^|\.)facebook\.com$/.test(new URL(ev.origin).hostname)) return;
      try {
        const d = typeof ev.data === 'string' ? JSON.parse(ev.data) : ev.data;
        if (d && d.type === 'WA_EMBEDDED_SIGNUP' && d.event === 'FINISH' && d.data) session = d.data;
      } catch { /* other messages */ }
    };
    window.addEventListener('message', onMessage);
    try {
      const code = await new Promise((resolve, reject) => FB.login((resp) => {
        if (resp && resp.authResponse && resp.authResponse.code) resolve(resp.authResponse.code);
        else reject(new Error('WhatsApp sign-up was cancelled.'));
      }, { config_id: es.configId, response_type: 'code', override_default_response_type: true, extras: { setup: {}, sessionInfoVersion: '3' } }));
      // The FINISH message can land just after the login callback.
      for (let i = 0; i < 20 && !session; i += 1) await new Promise((r) => setTimeout(r, 150));
      if (!session || !session.phone_number_id) throw new Error('Meta did not say which number was chosen. Please try again.');
      await call('/embedded', 'POST', { code, phoneNumberId: session.phone_number_id, wabaId: session.waba_id, pin: pin || undefined });
      await reload();
      addNotification?.('success', 'WhatsApp is connected.');
    } finally {
      window.removeEventListener('message', onMessage);
    }
  });

  const save = (payload, done) => run('save', async () => { await call('', 'PATCH', payload); await reload(); addNotification?.('success', done); });
  const disconnect = () => {
    if (!window.confirm('Disconnect this WhatsApp number? Alerts stop straight away. Your number and WhatsApp Business account are not affected.')) return;
    run('disconnect', async () => { await call('', 'DELETE'); await reload(); });
  };

  if (!s && !error) return <div className={muted}><Loader2 className="w-4 h-4 inline animate-spin" /> Loading…</div>;

  return (
    <div className="space-y-4 max-w-3xl" data-testid="whatsapp-settings">
      <div>
        <h2 className={`text-xl font-semibold flex items-center gap-2 ${text}`}><MessageCircle className="w-5 h-5 text-green-500" /> WhatsApp
          <InfoTip theme={theme} label="How to set up WhatsApp"
            tip={getSetupTip('whatsapp', { ...integrationUrls(), whatsappWebhookUrl: s && s.webhookUrl })} /></h2>
        <p className={`mt-1 text-sm ${muted}`}>
          Connect your practice’s own WhatsApp Business number. AureonCare uses it for <strong>alerts only</strong>: when someone has a new secure message,
          they get a short WhatsApp message from your number telling them to sign in. Nothing from the conversation is sent on WhatsApp, and nobody sees anyone else’s phone number.
          Patients and colleagues switch alerts on themselves by verifying their phone.
        </p>
      </div>

      {error ? <div className="rounded-lg border border-red-300 bg-red-50 text-red-800 p-3 text-sm">{error}</div> : null}

      {s && s.connected ? (
        <>
          <div className={card}>
            <p className={`text-sm flex items-center gap-2 ${text}`}><CheckCircle className="w-4 h-4 text-green-500" />
              Connected: <strong>{s.displayPhoneNumber || s.phoneNumberId}</strong>{s.verifiedName ? ` (${s.verifiedName})` : ''}</p>
            {s.lastError ? <p className="mt-2 text-sm text-amber-600 flex gap-2"><AlertTriangle className="w-4 h-4 shrink-0" /> {s.lastError}</p> : null}
            {s.ownApp && s.webhookVerifyToken ? (
              <div className={`mt-3 text-sm ${muted}`}>
                <p>In your Meta app → WhatsApp → Configuration → Webhook, enter these, click <em>Verify and save</em>, and subscribe to <strong>messages</strong>:</p>
                <p className="mt-1">Callback URL: <code className={text}>{s.webhookUrl}</code></p>
                <p>Verify token: <code className={text}>{s.webhookVerifyToken}</code></p>
              </div>
            ) : null}
            {!s.webhookReady ? <p className="mt-2 text-sm text-amber-600 flex gap-2"><AlertTriangle className="w-4 h-4 shrink-0" /> Replies and phone verification need the WhatsApp webhook, which is not set up on this server yet. Contact AureonCare support.</p> : null}
            {s.stats ? (
              <p className={`mt-2 text-sm ${muted}`}>{s.stats.verified_contacts} verified people · {s.stats.alerts_30d} alerts in the last 30 days{s.stats.opted_out ? ` · ${s.stats.opted_out} opted out` : ''}{s.stats.problems_30d ? ` · ${s.stats.problems_30d} not delivered` : ''}</p>
            ) : null}
            <div className="mt-4">
              <label className={`block text-sm font-medium ${text}`} htmlFor="wa-mode">Mode</label>
              <select id="wa-mode" className={`${input} mt-1 max-w-xs`} value={s.mode} disabled={!!busy}
                onChange={(e) => save({ mode: e.target.value }, e.target.value === 'off' ? 'WhatsApp alerts are paused.' : 'WhatsApp alerts are on.')}>
                <option value="notify_only">Alerts only (recommended)</option>
                <option value="off">Paused</option>
                <option value="relay" disabled>Two-way messaging (coming later)</option>
              </select>
            </div>
          </div>

          <div className={card}>
            <h3 className={`font-semibold ${text}`}>Alert template</h3>
            <p className={`mt-1 text-sm ${muted}`}>
              WhatsApp only allows a free-form message within 24 hours of the person last writing to your number. After that, alerts must use a template approved in WhatsApp Manager —
              category <em>Utility</em>, with two variables: <code>{'{{1}}'}</code> your practice name and <code>{'{{2}}'}</code> the sign-in link — for example
              “You have a new secure message from {'{{1}}'}. Please sign in to AureonCare at {'{{2}}'} to read it.” Without one, those alerts are skipped.
            </p>
            <div className="mt-3 grid sm:grid-cols-2 gap-3">
              <div>
                <label className={`block text-sm ${text}`} htmlFor="wa-tpl">Template name</label>
                <input id="wa-tpl" className={`${input} mt-1`} placeholder="new_secure_message" value={tpl.templateName} onChange={(e) => setTpl({ ...tpl, templateName: e.target.value })} />
              </div>
              <div>
                <label className={`block text-sm ${text}`} htmlFor="wa-lang">Language code</label>
                <input id="wa-lang" className={`${input} mt-1`} placeholder="en" value={tpl.templateLanguage} onChange={(e) => setTpl({ ...tpl, templateLanguage: e.target.value })} />
              </div>
            </div>
            <button type="button" disabled={!!busy} className={`${btn} mt-3 bg-cyan-700 text-white`} onClick={() => save(tpl, 'Template saved.')}>Save template</button>
          </div>

          <form className={card} data-testid="wa-test" onSubmit={(e) => {
            e.preventDefault();
            setTestResult('');
            run('test', async () => {
              const r = await call('/test', 'POST', test);
              setTestResult(`Sent “${r.template}” to ${r.to}. Message ID ${r.messageId}.`);
              addNotification?.('success', 'Test message sent.');
            });
          }}>
            <h3 className={`font-semibold ${text}`}>Send a test message</h3>
            <p className={`mt-1 text-sm ${muted}`}>
              Sends an approved template with no variables to one phone, to check the connection. The default is <code>welcome2aureoncare</code> (language <code>en_US</code>);
              Meta's ready-made <code>hello_world</code> or a template you created in WhatsApp Manager works too. The template must exist in <em>this number's</em> WhatsApp account,
              in exactly that language. Only numbers Meta allows can receive messages from a test number.
            </p>
            <div className="mt-3 grid sm:grid-cols-3 gap-3">
              <div>
                <label className={`block text-sm ${text}`} htmlFor="wa-test-to">Send to (international format)</label>
                <input id="wa-test-to" className={`${input} mt-1`} placeholder="+49 176 1234567" inputMode="tel" required value={test.to} onChange={(e) => setTest({ ...test, to: e.target.value })} />
              </div>
              <div>
                <label className={`block text-sm ${text}`} htmlFor="wa-test-tpl">Template name</label>
                <input id="wa-test-tpl" className={`${input} mt-1`} required value={test.templateName} onChange={(e) => setTest({ ...test, templateName: e.target.value })} />
              </div>
              <div>
                <label className={`block text-sm ${text}`} htmlFor="wa-test-lang">Language code</label>
                <input id="wa-test-lang" className={`${input} mt-1`} required value={test.language} onChange={(e) => setTest({ ...test, language: e.target.value })} />
              </div>
            </div>
            <button type="submit" disabled={!!busy} className={`${btn} mt-3 bg-cyan-700 text-white inline-flex items-center gap-2`}>
              {busy === 'test' ? <Loader2 className="w-4 h-4 animate-spin" /> : <MessageCircle className="w-4 h-4" />} Send test message
            </button>
            {testResult ? <p className="mt-2 text-sm text-green-600 flex gap-2"><CheckCircle className="w-4 h-4 shrink-0" /> {testResult}</p> : null}
          </form>

          <button type="button" disabled={!!busy} className={`${btn} ${dark ? 'bg-slate-700 text-slate-200' : 'bg-gray-100 text-gray-800'}`} onClick={disconnect}>Disconnect number</button>
        </>
      ) : s ? (
        <>
          {s.embeddedSignup ? (
            <div className={card}>
              <h3 className={`font-semibold ${text}`}>Connect with WhatsApp (recommended)</h3>
              <p className={`mt-1 text-sm ${muted}`}>Sign in with Facebook, choose or create your WhatsApp Business account and number, and you are done. Use a number that is not already in the WhatsApp app on a phone.</p>
              <label className={`mt-3 block text-sm ${text}`} htmlFor="wa-pin">Choose a 6-digit two-step verification PIN for the number (needed for new numbers)</label>
              <input id="wa-pin" inputMode="numeric" maxLength={6} className={`${input} mt-1 max-w-[10rem]`} value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))} />
              <button type="button" disabled={!!busy} className={`${btn} mt-3 bg-green-700 text-white`} onClick={connectEmbedded}>
                {busy === 'embedded' ? <Loader2 className="w-4 h-4 inline animate-spin" /> : null} Connect WhatsApp
              </button>
            </div>
          ) : null}
          <form className={card} onSubmit={connectManual}>
            <h3 className={`font-semibold ${text}`}>{s.embeddedSignup ? 'Or use your own Meta app' : 'Connect your WhatsApp Business number'}</h3>
            <p className={`mt-1 text-sm ${muted}`}>From your Meta app’s WhatsApp → API Setup page and Business Settings → System users (a permanent token with whatsapp_business_messaging and whatsapp_business_management).</p>
            <div className="mt-3 space-y-3">
              <div>
                <label className={`block text-sm ${text}`} htmlFor="wa-phone-id">Phone number ID</label>
                <input id="wa-phone-id" required className={`${input} mt-1`} value={form.phoneNumberId} onChange={(e) => setForm({ ...form, phoneNumberId: e.target.value })} />
              </div>
              <div>
                <label className={`block text-sm ${text}`} htmlFor="wa-waba">WhatsApp Business Account ID</label>
                <input id="wa-waba" className={`${input} mt-1`} value={form.wabaId} onChange={(e) => setForm({ ...form, wabaId: e.target.value })} />
              </div>
              <div>
                <label className={`block text-sm ${text}`} htmlFor="wa-token">Permanent access token</label>
                <input id="wa-token" required type="password" autoComplete="off" className={`${input} mt-1`} value={form.accessToken} onChange={(e) => setForm({ ...form, accessToken: e.target.value })} />
              </div>
              <div>
                <label className={`block text-sm ${text}`} htmlFor="wa-secret">App secret of your Meta app</label>
                <input id="wa-secret" type="password" autoComplete="off" className={`${input} mt-1`} value={form.appSecret} onChange={(e) => setForm({ ...form, appSecret: e.target.value })} />
                <p className={`mt-1 text-xs ${muted}`}>Your app → App settings → Basic. Needed so AureonCare can trust the replies your app forwards (phone verification, STOP). After connecting you get the webhook address and verify token to enter in your app.</p>
              </div>
            </div>
            <button type="submit" disabled={!!busy} className={`${btn} mt-3 bg-cyan-700 text-white`}>
              {busy === 'manual' ? <Loader2 className="w-4 h-4 inline animate-spin" /> : null} Connect
            </button>
          </form>
        </>
      ) : null}

      {apptButtons ? (
        <div className={card} data-testid="whatsapp-appointment-buttons">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h3 className={`font-semibold ${text}`}>Let patients confirm or cancel from WhatsApp</h3>
              <p className={`mt-1 text-sm ${muted}`}>
                Appointment reminders get <strong>Confirm</strong>, <strong>Reschedule</strong> and <strong>Cancel</strong> buttons, and booking messages
                get <strong>Reschedule</strong> and <strong>Cancel</strong>. Confirm marks the appointment confirmed; Reschedule sends a link to pick a new
                time in the patient portal; Cancel asks once more, then cancels under your usual online-cancellation rules (notice period, late fee).
                The calendar shows “via WhatsApp” on appointments patients answered this way.
              </p>
              {apptButtons.templatesApproved < 2 ? (
                <p className="mt-2 text-sm text-amber-600 flex gap-2"><AlertTriangle className="w-4 h-4 shrink-0" />
                  The button messages are waiting for WhatsApp’s approval. Until then, reminders go out as now, without buttons.</p>
              ) : null}
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={!!apptButtons.enabled}
              aria-label="Let patients confirm or cancel from WhatsApp"
              disabled={busy === 'apptButtons'}
              onClick={toggleApptButtons}
              className="inline-flex shrink-0 items-center transition-opacity hover:opacity-80 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {apptButtons.enabled ? <ToggleRight className="w-8 h-8 text-green-500" /> : <ToggleLeft className={`w-8 h-8 ${dark ? 'text-slate-500' : 'text-gray-400'}`} />}
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
};

export default WhatsAppTab;
