import React, { useCallback, useEffect, useRef, useState } from 'react';
import { MessageCircle, Loader2, CheckCircle, AlertTriangle, ToggleLeft, ToggleRight } from 'lucide-react';
import { apiFetch } from '../../api/apiService';
import InfoTip from '../common/InfoTip';
import { getSetupTip, integrationUrls } from '../../constants/integrationSetupTips';
import useSelfHosted from '../../hooks/useSelfHosted';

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

// Where WhatsApp's check of each message AureonCare created stands. Colours follow the app theme.
const TONES = {
  good: ['bg-green-100 text-green-800', 'bg-green-900/40 text-green-300'],
  wait: ['bg-amber-100 text-amber-800', 'bg-amber-900/40 text-amber-300'],
  bad: ['bg-red-100 text-red-800', 'bg-red-900/40 text-red-300'],
  plain: ['bg-gray-100 text-gray-700', 'bg-slate-700 text-slate-300'],
};
const TEMPLATE_STATE = {
  approved: { words: 'Ready', tone: 'good' },
  in_review: { words: 'Being checked by WhatsApp', tone: 'wait' },
  rejected: { words: 'Not accepted', tone: 'bad' },
  paused: { words: 'Paused by WhatsApp', tone: 'bad' },
  disabled: { words: 'Turned off by WhatsApp', tone: 'bad' },
  missing: { words: 'Not added yet', tone: 'bad' },
  adding: { words: 'Adding to WhatsApp…', tone: 'wait' },
  off: { words: 'Off', tone: 'plain' },
  unknown: { words: 'Checking…', tone: 'plain' },
};
const stateOf = (status, dark) => {
  const st = TEMPLATE_STATE[status] || TEMPLATE_STATE.unknown;
  return { words: st.words, tone: TONES[st.tone][dark ? 1 : 0] };
};
const BAD = ['missing', 'rejected', 'disabled'];
const needsSetup = (t) => !t || BAD.includes(t.alert && t.alert.status) || BAD.includes(t.test && t.test.status)
  || (Array.isArray(t.catalogue) && t.catalogue.some((c) => c.selected && BAD.includes(c.status)));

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
  const [test, setTest] = useState({ to: '', templateName: '', language: '' });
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
  // Messages that are chosen but not in the practice's WhatsApp account yet (a practice connected
  // before they existed, or one WhatsApp refused): add them as soon as the page opens, once.
  const [autoSetup, setAutoSetup] = useState(false);
  const autoTried = useRef(false);
  useEffect(() => {
    if (!s || !s.connected || !s.templates || autoTried.current || !needsSetup(s.templates)) return;
    autoTried.current = true;
    setAutoSetup(true);
    call('/templates', 'POST')
      .then((r) => { if (r && r.templates) setS((prev) => ({ ...prev, templates: r.templates })); return reload(); })
      .catch((e) => setError(e.message))
      .finally(() => setAutoSetup(false));
  }, [s, call, reload]);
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

  // Installed server: Meta's sign-up runs on AureonCare's site through AureonCare Connect, in the
  // person's browser; this page waits for the connection to arrive.
  const sh = useSelfHosted();
  const viaConnect = Boolean(sh && sh.selfHosted && sh.connect && sh.connect.whatsapp);
  const connectThroughConnect = () => run('embedded', async () => {
    const r = await apiFetch('/self-hosted/connect/session', { method: 'POST', body: JSON.stringify({ kind: 'whatsapp' }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || 'Could not start the WhatsApp sign-up.');
    window.open(j.url, '_blank', 'noopener');
    addNotification?.('info', 'Finish the WhatsApp sign-up in your browser. This page updates when it is done.');
    for (let i = 0; i < 200; i += 1) {
      await new Promise((res) => setTimeout(res, 3000));
      const st = await call('').catch(() => null);
      if (st && st.connected) { await reload(); addNotification?.('success', 'WhatsApp is connected.'); return; }
    }
    throw new Error('The WhatsApp sign-up did not finish. Click Connect WhatsApp to try again.');
  });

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

          <div className={card} data-testid="wa-messages">
            <h3 className={`font-semibold ${text}`}>WhatsApp messages</h3>
            <p className={`mt-1 text-sm ${muted}`}>
              AureonCare adds its messages to your WhatsApp account for you and keeps them there. WhatsApp checks each one before first use, usually within minutes and at most 24 hours.
              Nothing else to set up.
            </p>
            <ul className="mt-3 space-y-2">
              {[['alert', 'New secure message alert'], ['test', 'Test message']].map(([k, label]) => {
                const st = s.templates && s.templates[k];
                const { tone, words } = stateOf(autoSetup && st && BAD.includes(st.status) ? 'adding' : (st ? st.status : 'unknown'), dark);
                return (
                  <li key={k} className="flex items-center justify-between gap-3 text-sm">
                    <span className={text}>{label}</span>
                    <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${tone}`} title={st && st.reason ? st.reason : undefined}>{words}</span>
                  </li>
                );
              })}
            </ul>
            {s.templates && Array.isArray(s.templates.catalogue) ? (
              <div className="mt-4" data-testid="wa-catalogue">
                <h4 className={`text-sm font-semibold ${text}`}>Messages sent from your number</h4>
                <p className={`mt-1 text-xs ${muted}`}>
                  The switch chooses whether a message goes out from your own number; the label next to it says where WhatsApp’s check stands.
                  A message you switch on is added to your WhatsApp account and checked by WhatsApp (usually minutes, at most 24 hours); one you switch off stays there unused.
                  Until a message is Ready, or while it is off, it goes out from AureonCare’s number instead.
                </p>
                <ul className={`mt-2 divide-y ${dark ? 'divide-slate-700' : 'divide-gray-100'}`}>
                  {s.templates.catalogue.map((c) => {
                    const { tone, words } = stateOf(!c.selected ? 'off' : (autoSetup && BAD.includes(c.status) ? 'adding' : c.status), dark);
                    const toggle = () => run(`cat:${c.key}`, async () => {
                      const keys = s.templates.catalogue.filter((x) => (x.key === c.key ? !x.selected : x.selected)).map((x) => x.key);
                      const r = await call('/templates', 'PUT', { keys });
                      setS((prev) => ({ ...prev, templates: r.templates || prev.templates }));
                      addNotification?.(r.ok ? 'success' : 'alert', r.ok ? (c.selected ? `“${c.label}” switched off.` : `“${c.label}” sent to WhatsApp for checking.`) : 'WhatsApp did not accept a message. Try “Set up again” later.');
                    });
                    return (
                      <li key={c.key} className="flex items-center justify-between gap-3 py-2">
                        <div className="min-w-0">
                          <p className={`text-sm ${text}`}>{c.label}</p>
                          <p className={`text-xs ${muted}`}>{c.use}</p>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <span className={`px-2 py-0.5 rounded-full text-xs font-medium whitespace-nowrap ${tone}`} title={c.reason || undefined}>{words}</span>
                          <button type="button" role="switch" aria-checked={c.selected} aria-label={`${c.label}: ${c.selected ? 'on' : 'off'}`} disabled={!!busy} onClick={toggle}>
                            {busy === `cat:${c.key}` ? <Loader2 className="w-6 h-6 animate-spin" />
                              : c.selected ? <ToggleRight className="w-8 h-8 text-green-500" /> : <ToggleLeft className={`w-8 h-8 ${dark ? 'text-slate-500' : 'text-gray-400'}`} />}
                          </button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ) : null}
            {s.usingOwnAlertTemplate ? <p className={`mt-2 text-xs ${muted}`}>Alerts use your own template, <code>{s.templateName}</code> ({s.templateLanguage}).</p> : null}
            {s.lastError && !autoSetup ? <p className={`mt-3 text-xs flex gap-2 ${dark ? 'text-amber-300' : 'text-amber-700'}`}><AlertTriangle className="w-4 h-4 shrink-0" /> {s.lastError}</p> : null}
            {needsSetup(s.templates) && !autoSetup ? (
              <button type="button" disabled={!!busy} className={`${btn} mt-3 bg-cyan-700 text-white inline-flex items-center gap-2`}
                onClick={() => run('templates', async () => { const r = await call('/templates', 'POST'); await reload();
                  addNotification?.(r.ok ? 'success' : 'alert', r.ok ? 'Sent to WhatsApp for checking.' : 'WhatsApp did not accept the messages. See the note above.'); })}>
                {busy === 'templates' ? <Loader2 className="w-4 h-4 animate-spin" /> : null} Set up again
              </button>
            ) : null}
            <details className="mt-3">
              <summary className={`text-xs cursor-pointer ${muted}`}>Advanced: use my own alert template</summary>
              <p className={`mt-2 text-xs ${muted}`}>Only if you made your own <em>Utility</em> template in WhatsApp Manager, with <code>{'{{1}}'}</code> the practice name and <code>{'{{2}}'}</code> the sign-in link.
                Leave the name empty to go back to AureonCare’s.</p>
              <div className="mt-2 grid sm:grid-cols-2 gap-3">
                <input aria-label="Template name" className={input} placeholder="new_secure_message" value={tpl.templateName} onChange={(e) => setTpl({ ...tpl, templateName: e.target.value })} />
                <input aria-label="Language code" className={input} placeholder="en" value={tpl.templateLanguage} onChange={(e) => setTpl({ ...tpl, templateLanguage: e.target.value })} />
              </div>
              <button type="button" disabled={!!busy} className={`${btn} mt-2 ${dark ? 'bg-slate-700 text-slate-200' : 'bg-gray-100 text-gray-800'}`}
                onClick={() => tpl.templateName.trim()
                  ? save(tpl, 'Template saved.')
                  : run('templates', async () => { await call('', 'PATCH', { templateName: '', templateLanguage: '' }); await call('/templates', 'POST'); await reload(); addNotification?.('success', 'Using AureonCare’s alert message again.'); })}>
                Save
              </button>
            </details>
          </div>

          <form className={card} data-testid="wa-test" onSubmit={(e) => {
            e.preventDefault();
            setTestResult('');
            run('test', async () => {
              const payload = { to: test.to, ...(test.templateName.trim() ? { templateName: test.templateName.trim(), language: test.language.trim() || undefined } : {}) };
              const r = await call('/test', 'POST', payload);
              setTestResult(`Sent to ${r.to}. Check that phone's WhatsApp.`);
              addNotification?.('success', 'Test message sent.');
            });
          }}>
            <h3 className={`font-semibold ${text}`}>Send a test message</h3>
            <p className={`mt-1 text-sm ${muted}`}>Type a phone number with its country code and press Send. It should arrive in WhatsApp within seconds.</p>
            <div className="mt-3 flex flex-col sm:flex-row gap-3 sm:items-end">
              <div className="flex-1">
                <label className={`block text-sm ${text}`} htmlFor="wa-test-to">Send to</label>
                <input id="wa-test-to" className={`${input} mt-1`} placeholder="+49 176 1234567" inputMode="tel" required value={test.to} onChange={(e) => setTest({ ...test, to: e.target.value })} />
              </div>
              <button type="submit" disabled={!!busy || (s.templates && s.templates.test && s.templates.test.status !== 'approved' && !test.templateName.trim())}
                className={`${btn} bg-cyan-700 text-white inline-flex items-center gap-2 justify-center`}>
                {busy === 'test' ? <Loader2 className="w-4 h-4 animate-spin" /> : <MessageCircle className="w-4 h-4" />} Send test message
              </button>
            </div>
            {s.templates && s.templates.test && s.templates.test.status === 'in_review' && !test.templateName.trim()
              ? <p className={`mt-2 text-xs ${muted}`}>Available once WhatsApp has checked the test message (see above).</p> : null}
            {testResult ? <p className="mt-2 text-sm text-green-600 flex gap-2"><CheckCircle className="w-4 h-4 shrink-0" /> {testResult}</p> : null}
            <details className="mt-3">
              <summary className={`text-xs cursor-pointer ${muted}`}>Advanced: send a different template</summary>
              <div className="mt-2 grid sm:grid-cols-2 gap-3">
                <input aria-label="Template name" className={input} placeholder="a template in your own WhatsApp account" value={test.templateName} onChange={(e) => setTest({ ...test, templateName: e.target.value })} />
                <input aria-label="Language code" className={input} placeholder="en_US" value={test.language} onChange={(e) => setTest({ ...test, language: e.target.value })} />
              </div>
              <p className={`mt-2 text-xs ${muted}`}>Only templates in your practice's own WhatsApp account work here. Leave both empty to send AureonCare's test message.</p>
            </details>
          </form>

          <button type="button" disabled={!!busy} className={`${btn} ${dark ? 'bg-slate-700 text-slate-200' : 'bg-gray-100 text-gray-800'}`} onClick={disconnect}>Disconnect number</button>
        </>
      ) : s ? (
        <>
          {viaConnect ? (
            <div className={card}>
              <h3 className={`font-semibold ${text}`}>Connect with WhatsApp (recommended)</h3>
              <p className={`mt-1 text-sm ${muted}`}>Opens Meta's sign-up in your browser, on AureonCare's site. Choose or create your WhatsApp Business account and number. Messages to that number then reach this server through AureonCare Connect.</p>
              <button type="button" disabled={!!busy} className={`${btn} mt-3 bg-green-700 text-white`} onClick={connectThroughConnect}>
                {busy === 'embedded' ? <Loader2 className="w-4 h-4 inline animate-spin" /> : null} Connect WhatsApp
              </button>
            </div>
          ) : sh && sh.selfHosted ? (
            <div className={card}>
              <h3 className={`font-semibold ${text}`}>Patients' replies need AureonCare Connect</h3>
              <p className={`mt-1 text-sm ${muted}`}>This server is not reachable from the internet, so WhatsApp cannot deliver replies or button taps to it. Switch on WhatsApp under Settings → AureonCare Connect to connect in one click. Your own Meta app below can still send alerts.</p>
            </div>
          ) : null}
          {s.embeddedSignup && !viaConnect ? (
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
