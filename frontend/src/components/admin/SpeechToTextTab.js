import React, { useEffect, useState } from 'react';
import { Loader2, Mic } from 'lucide-react';
import InfoTip from '../common/InfoTip';
import { cj } from '../clinical/clinicalApi';

const TIPS = {
  deepgram: {
    title: 'Deepgram',
    steps: [
      'Sign up or sign in at console.deepgram.com.',
      'Create a project, then API Keys → Create a new API key with the Member role. Copy it (it is shown once).',
      'US practices: ask Deepgram for its HIPAA Business Associate Agreement and sign it before recording patients.',
      'European practices: set the API host to api.eu.deepgram.com so audio is processed in the EU (check your contract covers EU processing).',
      'Paste the key here, tick "Use this account" and save.',
    ],
    note: 'English visits use Deepgram\'s medical model; other languages use its general model. Speakers are labelled.',
  },
  openai: {
    title: 'OpenAI-compatible (Whisper)',
    steps: [
      'OpenAI: create a key at platform.openai.com → API keys; base URL https://api.openai.com/v1, model whisper-1.',
      'Self-hosted (faster-whisper, whisper.cpp server, or any service with an OpenAI-style /audio/transcriptions endpoint): enter its HTTPS base URL and model name; a key only if your server needs one.',
      'US practices using OpenAI: a HIPAA BAA is needed (OpenAI offers one on eligible plans) before recording patients.',
      'Save, then try a short recording from a patient\'s visit note.',
    ],
    note: 'Whisper does not label speakers: the transcript comes as one block for the clinician to read through.',
  },
};

/** Settings → Speech-to-text: the account visit recordings are transcribed with (AI scribe). */
export default function SpeechToTextTab({ theme, addNotification }) {
  const dark = theme === 'dark';
  const muted = dark ? 'text-slate-400' : 'text-gray-600';
  const input = `w-full px-3 py-2 rounded-lg border text-sm ${dark ? 'bg-slate-900 border-slate-600 text-white' : 'bg-white border-gray-300 text-gray-900'}`;
  const card = `p-4 rounded-xl border ${dark ? 'bg-slate-800/50 border-slate-700' : 'bg-white border-gray-200'}`;
  const [cfg, setCfg] = useState(null);
  const [error, setError] = useState(null);
  const [form, setForm] = useState({ provider: 'deepgram', enabled: false, values: {} });
  const [busy, setBusy] = useState(false);

  const load = (c) => { setCfg(c); setForm({ provider: c.provider, enabled: c.enabled, values: { ...c.values } }); };
  useEffect(() => { cj('/scribe/config').then(load).catch((e) => setError(e.message)); }, []);

  if (error) return <p className={muted}>{error}</p>;
  if (!cfg) return <Loader2 className="w-5 h-5 animate-spin" />;
  const p = cfg.providers[form.provider];
  const sameProvider = form.provider === cfg.provider;
  const save = async () => {
    setBusy(true);
    try {
      const values = {};
      for (const f of p.fields) values[f.key] = form.values[f.key] ?? '';
      load(await cj('/scribe/config', { method: 'PUT', body: { ...form, values } }));
      addNotification?.('success', 'Speech-to-text settings saved.');
    } catch (e) { addNotification?.('alert', e.message); } finally { setBusy(false); }
  };

  return (
    <div className={`space-y-4 max-w-3xl ${dark ? 'text-white' : 'text-gray-900'}`} data-testid="stt-tab">
      <div>
        <h2 className="text-xl font-semibold flex items-center gap-2">
          <Mic className="w-5 h-5" /> Speech-to-text (visit recording)
          <InfoTip theme={theme} label={`How to set up ${p.label}`} tip={TIPS[form.provider]} />
        </h2>
        <p className={`text-sm mt-1 ${muted}`}>
          Clinicians can record a visit (with the patient&apos;s agreement) from the visit note; the recording is transcribed with this account and the AI scribe drafts the note from the transcript.
          Audio is sent in short segments, transcribed and dropped: AureonCare does not keep recordings.
        </p>
        <p className={`text-sm mt-2 font-medium ${cfg.active ? 'text-emerald-700 dark:text-emerald-400' : muted}`}>
          {cfg.active ? `Visit recording is on, through ${cfg.providers[cfg.provider].label}.` : 'Visit recording is off: no account is switched on.'}
        </p>
      </div>
      <div className={`${card} grid gap-3 md:grid-cols-2`}>
        <label className="text-sm">Provider
          <select className={`${input} mt-1`} value={form.provider}
            onChange={(e) => setForm({ provider: e.target.value, enabled: false, values: e.target.value === cfg.provider ? { ...cfg.values } : {} })}>
            {Object.entries(cfg.providers).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
          </select>
        </label>
        <label className="text-sm flex items-end gap-2 pb-2">
          <input type="checkbox" checked={form.enabled} onChange={(e) => setForm({ ...form, enabled: e.target.checked })} /> Use this account
        </label>
        {p.fields.map((f) => (
          <label key={f.key} className="text-sm">
            {f.label}{f.required ? ' *' : ''}
            <input type={f.secret ? 'password' : 'text'} className={`${input} mt-1`} value={form.values[f.key] || ''} autoComplete="off" aria-label={f.label}
              placeholder={f.secret && sameProvider && cfg.secretsSet[f.key] ? 'Saved — leave empty to keep' : (f.placeholder || '')}
              onChange={(e) => setForm((x) => ({ ...x, values: { ...x.values, [f.key]: e.target.value } }))} />
          </label>
        ))}
      </div>
      <button type="button" onClick={save} disabled={busy} className="px-4 py-2 rounded-lg bg-cyan-700 text-white text-sm disabled:opacity-60">Save</button>
    </div>
  );
}
