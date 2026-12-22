import React, { useEffect, useRef, useState } from 'react';
import { Mic, Pause, Play, Square, Loader2, ArrowLeftRight, X } from 'lucide-react';
import { cj } from './clinicalApi';
import { apiFetch } from '../../api/apiService';

/**
 * Record a visit for the AI scribe. The patient's agreement is recorded first; then the microphone
 * (and, for a video visit on this computer, the call's sound) is recorded in segments of a few
 * minutes, each sent to the practice's speech-to-text account and dropped. The transcript comes
 * back here, labelled by speaker where the provider can tell them apart, for the clinician to read
 * before the scribe drafts the note. Nothing is recorded without consent, and withdrawing it stops
 * recording and clears the transcript.
 */
const SEGMENT_MS = 3 * 60 * 1000;
const pickMime = () => {
  if (typeof MediaRecorder === 'undefined') return null;
  for (const m of ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus']) {
    try { if (MediaRecorder.isTypeSupported(m)) return m; } catch { /* keep looking */ }
  }
  return '';
};
const fmt = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

/** Segments → "Clinician: …" lines (speakers 0/1, swappable), or plain text without speaker labels. */
export function formatTranscript(segments, { swap = false } = {}) {
  const names = swap ? ['Patient', 'Clinician'] : ['Clinician', 'Patient'];
  const out = [];
  for (const seg of segments) {
    if (!seg) continue;
    for (const u of seg.utterances || []) {
      const who = u.speaker === null || u.speaker === undefined ? null : (names[u.speaker] || `Speaker ${u.speaker + 1}`);
      const last = out[out.length - 1];
      if (last && last.who === who) last.text += ` ${u.text}`;
      else out.push({ who, text: u.text });
    }
  }
  return out.map((l) => (l.who ? `${l.who}: ${l.text}` : l.text)).join('\n');
}

const VisitRecorder = ({ patientId, appointmentId = null, theme, addNotification, onTranscript }) => {
  const dark = theme === 'dark';
  const [status, setStatus] = useState(null);          // /scribe/status
  const [stage, setStage] = useState('idle');          // idle | consent | recording | paused | finishing | done
  const [consent, setConsent] = useState({ agreed: false, method: 'verbal', givenBy: 'patient' });
  const [includeCall, setIncludeCall] = useState(false);
  const [language, setLanguage] = useState(() => (typeof navigator !== 'undefined' && navigator.language ? navigator.language.slice(0, 2) : 'en'));
  const [segments, setSegments] = useState([]);
  const [pending, setPending] = useState(0);
  const [seconds, setSeconds] = useState(0);
  const [swap, setSwap] = useState(false);
  const [error, setError] = useState(null);
  const r = useRef({ consentId: null, stream: null, extra: [], recorder: null, index: 0, timer: null, tick: null, stopping: false, ctx: null });

  useEffect(() => { cj('/scribe/status').then(setStatus).catch(() => setStatus({ configured: false })); }, []);
  useEffect(() => { onTranscript && onTranscript(formatTranscript(segments, { swap })); }, [segments, swap]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => cleanup(), []); // eslint-disable-line react-hooks/exhaustive-deps

  const cleanup = () => {
    const s = r.current;
    clearTimeout(s.timer); clearInterval(s.tick);
    try { if (s.recorder && s.recorder.state !== 'inactive') s.recorder.stop(); } catch { /* already stopped */ }
    [s.stream, ...s.extra].forEach((st) => st && st.getTracks().forEach((t) => t.stop()));
    if (s.ctx) s.ctx.close().catch(() => {});
    Object.assign(s, { stream: null, extra: [], recorder: null, ctx: null });
  };

  const upload = async (blob, index) => {
    setPending((n) => n + 1);
    try {
      const q = new URLSearchParams({ patientId, consentId: r.current.consentId, segment: String(index), language });
      const res = await apiFetch(`/scribe/transcribe?${q}`, { method: 'POST', headers: { 'Content-Type': blob.type || 'audio/webm' }, body: blob });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `Transcription failed (${res.status})`);
      setSegments((prev) => { const next = [...prev]; next[index] = data; return next; });
    } catch (e) {
      setError(`Part ${index + 1} could not be transcribed: ${e.message}`);
    } finally { setPending((n) => n - 1); }
  };

  // One MediaRecorder per segment, so every upload is a complete audio file.
  const startSegment = () => {
    const s = r.current;
    const mime = pickMime();
    const rec = new MediaRecorder(s.stream, { ...(mime ? { mimeType: mime } : {}), audioBitsPerSecond: 32000 });
    const chunks = [];
    const index = s.index; s.index += 1;
    rec.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
    rec.onstop = () => {
      if (chunks.length) upload(new Blob(chunks, { type: (rec.mimeType || mime || 'audio/webm').split(';')[0] }), index);
      if (!s.stopping && s.stream) startSegment();
    };
    rec.start();
    s.recorder = rec;
    clearTimeout(s.timer);
    s.timer = setTimeout(() => { if (rec.state === 'recording') rec.stop(); }, SEGMENT_MS);
  };

  const begin = async () => {
    setError(null);
    if (!consent.agreed) { setError('Tick that the patient agreed before recording.'); return; }
    if (!navigator.mediaDevices || pickMime() === null) { setError('This browser cannot record audio.'); return; }
    let mic;
    try { mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }); }
    catch { setError('Microphone access was refused. Allow it in the browser to record.'); return; }
    const s = r.current;
    let stream = mic;
    if (includeCall) {
      try {
        const call = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true });
        if (call.getAudioTracks().length) {
          const Ctx = window.AudioContext || window.webkitAudioContext;
          const ctx = new Ctx(); const dest = ctx.createMediaStreamDestination();
          ctx.createMediaStreamSource(mic).connect(dest);
          ctx.createMediaStreamSource(new MediaStream(call.getAudioTracks())).connect(dest);
          s.ctx = ctx; s.extra = [mic, call]; stream = dest.stream;
        } else {
          call.getTracks().forEach((t) => t.stop());
          addNotification && addNotification('alert', 'No call sound was shared (tick "Share tab audio" when choosing the call\'s tab). Recording the microphone only.');
        }
      } catch { addNotification && addNotification('alert', 'The call was not shared. Recording the microphone only.'); }
    }
    try {
      const c = await cj('/scribe/consents', { method: 'POST', body: { patientId, appointmentId, method: consent.method, givenBy: consent.givenBy } });
      s.consentId = c.id;
    } catch (e) {
      [mic, ...s.extra].forEach((st) => st.getTracks().forEach((t) => t.stop()));
      setError(e.message); return;
    }
    Object.assign(s, { stream, index: 0, stopping: false });
    setSegments([]); setSeconds(0); setStage('recording');
    s.tick = setInterval(() => setSeconds((x) => x + 1), 1000);
    startSegment();
  };

  const pause = () => { const s = r.current; if (s.recorder && s.recorder.state === 'recording') { s.recorder.pause(); clearInterval(s.tick); setStage('paused'); } };
  const resume = () => { const s = r.current; if (s.recorder && s.recorder.state === 'paused') { s.recorder.resume(); s.tick = setInterval(() => setSeconds((x) => x + 1), 1000); setStage('recording'); } };
  const stop = () => {
    const s = r.current; s.stopping = true;
    clearTimeout(s.timer); clearInterval(s.tick);
    try { if (s.recorder && s.recorder.state !== 'inactive') s.recorder.stop(); } catch { /* stopped */ }
    setTimeout(() => { [s.stream, ...s.extra].forEach((st) => st && st.getTracks().forEach((t) => t.stop())); if (s.ctx) s.ctx.close().catch(() => {}); s.stream = null; }, 0);
    setStage('done');
  };
  const withdraw = async () => {
    const s = r.current; s.stopping = true;
    cleanup();
    setSegments([]); setStage('idle'); setConsent({ agreed: false, method: 'verbal', givenBy: 'patient' });
    if (s.consentId) await cj(`/scribe/consents/${s.consentId}/withdraw`, { method: 'POST' }).catch(() => {});
    s.consentId = null;
    addNotification && addNotification('success', 'Consent withdrawn: recording stopped and the transcript cleared.');
  };

  if (!patientId || !status) return null;
  const muted = dark ? 'text-slate-400' : 'text-gray-600';
  const box = `rounded-lg border p-3 text-sm ${dark ? 'border-slate-600 bg-slate-800/40 text-slate-200' : 'border-gray-200 bg-white text-gray-800'}`;
  const btn = `inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-medium`;
  const select = `px-2 py-1 rounded border text-sm ${dark ? 'bg-slate-800 border-slate-600 text-white' : 'bg-white border-gray-300 text-gray-900'}`;
  if (!status.configured) {
    return <p className={`text-xs ${muted}`} data-testid="visit-recorder-off">Visit recording is not set up (Settings → Speech-to-text).</p>;
  }

  return (
    <div className={box} data-testid="visit-recorder">
      {stage === 'idle' ? (
        <button type="button" onClick={() => setStage('consent')} className={`${btn} bg-red-700 hover:bg-red-800 text-white`}><Mic className="w-4 h-4" />Record visit</button>
      ) : null}

      {stage === 'consent' ? (
        <div className="space-y-2">
          <p className="font-medium">Before recording</p>
          <label className="flex items-start gap-2">
            <input type="checkbox" checked={consent.agreed} onChange={(e) => setConsent({ ...consent, agreed: e.target.checked })} className="mt-1" />
            <span>The patient agreed to this visit being recorded and transcribed to help write the note. The audio is not kept.</span>
          </label>
          <div className="flex flex-wrap gap-3 items-center">
            <label className="flex items-center gap-1">How <select className={select} value={consent.method} onChange={(e) => setConsent({ ...consent, method: e.target.value })} aria-label="How consent was given">
              <option value="verbal">Verbally</option><option value="written">In writing</option><option value="portal">In the portal</option></select></label>
            <label className="flex items-center gap-1">By <select className={select} value={consent.givenBy} onChange={(e) => setConsent({ ...consent, givenBy: e.target.value })} aria-label="Who gave consent">
              <option value="patient">Patient</option><option value="guardian">Parent or guardian</option><option value="representative">Representative</option></select></label>
            <label className="flex items-center gap-1">Language <select className={select} value={language} onChange={(e) => setLanguage(e.target.value)} aria-label="Language spoken">
              {[['en', 'English'], ['es', 'Spanish'], ['fr', 'French'], ['de', 'German'], ['it', 'Italian'], ['pt', 'Portuguese'], ['nl', 'Dutch'], ['sv', 'Swedish'], ['ar', 'Arabic'], ['hi', 'Hindi']]
                .map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
          </div>
          <label className="flex items-start gap-2">
            <input type="checkbox" checked={includeCall} onChange={(e) => setIncludeCall(e.target.checked)} className="mt-1" />
            <span>Video visit on this computer: also record the call&apos;s sound <span className={muted}>(choose the call&apos;s browser tab and tick &quot;Share tab audio&quot;)</span></span>
          </label>
          <div className="flex gap-2">
            <button type="button" onClick={begin} className={`${btn} bg-red-700 hover:bg-red-800 text-white`}><Mic className="w-4 h-4" />Start recording</button>
            <button type="button" onClick={() => setStage('idle')} className={`${btn} border ${dark ? 'border-slate-600' : 'border-gray-300'}`}>Cancel</button>
          </div>
        </div>
      ) : null}

      {['recording', 'paused', 'done'].includes(stage) ? (
        <div className="flex flex-wrap items-center gap-2">
          {stage !== 'done' ? (
            <span className="inline-flex items-center gap-1.5 font-mono" aria-live="polite">
              <span className={`w-2.5 h-2.5 rounded-full ${stage === 'recording' ? 'bg-red-600 animate-pulse' : 'bg-amber-500'}`} />{stage === 'recording' ? 'Recording' : 'Paused'} {fmt(seconds)}
            </span>
          ) : <span className={muted}>Recorded {fmt(seconds)}</span>}
          {stage === 'recording' ? <button type="button" onClick={pause} className={`${btn} border ${dark ? 'border-slate-600' : 'border-gray-300'}`}><Pause className="w-4 h-4" />Pause</button> : null}
          {stage === 'paused' ? <button type="button" onClick={resume} className={`${btn} border ${dark ? 'border-slate-600' : 'border-gray-300'}`}><Play className="w-4 h-4" />Resume</button> : null}
          {stage !== 'done' ? <button type="button" onClick={stop} className={`${btn} bg-slate-700 hover:bg-slate-800 text-white`}><Square className="w-4 h-4" />Stop</button> : null}
          {pending > 0 ? <span className={`inline-flex items-center gap-1 ${muted}`}><Loader2 className="w-4 h-4 animate-spin" />Transcribing…</span> : null}
          {status.diarization && segments.length ? (
            <button type="button" onClick={() => setSwap((v) => !v)} className={`${btn} border ${dark ? 'border-slate-600' : 'border-gray-300'}`} title="Swap who is the clinician and who is the patient">
              <ArrowLeftRight className="w-4 h-4" />Swap speakers
            </button>
          ) : null}
          <button type="button" onClick={withdraw} className={`${btn} ml-auto text-red-700 dark:text-red-400`}><X className="w-4 h-4" />Patient withdrew consent</button>
        </div>
      ) : null}
      {stage === 'done' && pending === 0 && segments.length ? (
        <p className={`mt-2 text-xs ${muted}`}>Transcript below. Read it through, then use the AI scribe to draft the SOAP note from it.</p>
      ) : null}
      {error ? <p className="mt-2 text-sm text-red-700 dark:text-red-400" role="alert">{error}</p> : null}
    </div>
  );
};

export default VisitRecorder;
