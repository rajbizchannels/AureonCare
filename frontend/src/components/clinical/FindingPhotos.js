import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Camera, Loader2, Trash2, Columns, Layers } from 'lucide-react';
import { apiFetch } from '../../api/apiService';
import { cj } from './clinicalApi';

/**
 * Photos of one body-chart finding, compared over time (e.g. a mole at each skin check).
 * The image is shrunk in the browser to at most 2048 px as a JPEG (which also drops EXIF / GPS)
 * before upload; the server strips metadata again and stores it encrypted. Never in the portal.
 */
const MAX_EDGE = 2048;

async function shrink(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => { const i = new Image(); i.onload = () => resolve(i); i.onerror = () => reject(new Error('That file is not an image this browser can read (use JPEG or PNG).')); i.src = url; });
    const scale = Math.min(1, MAX_EDGE / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(img.naturalWidth * scale); canvas.height = Math.round(img.naturalHeight * scale);
    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.88);
    return dataUrl.slice(dataUrl.indexOf(',') + 1);
  } finally { URL.revokeObjectURL(url); }
}

function usePhotoUrl(id) {
  const [src, setSrc] = useState(null);
  useEffect(() => {
    let url = null; let live = true;
    if (!id) return undefined;
    apiFetch(`/body-chart/photos/${id}`).then((r) => (r.ok ? r.blob() : null)).then((b) => { if (b && live) { url = URL.createObjectURL(b); setSrc(url); } }).catch(() => {});
    return () => { live = false; if (url) URL.revokeObjectURL(url); };
  }, [id]);
  return src;
}

function Photo({ p, className = '', onClick, selected }) {
  const src = usePhotoUrl(p && p.id);
  return (
    <button type="button" onClick={onClick} className={`relative overflow-hidden rounded-lg border-2 ${selected ? 'border-cyan-500' : 'border-transparent'} ${className}`} aria-label={`Photo ${String(p.taken_on).slice(0, 10)}`}>
      {src ? <img src={src} alt={p.caption || `Taken ${String(p.taken_on).slice(0, 10)}`} className="w-full h-full object-cover" /> : <span className="flex items-center justify-center w-full h-full"><Loader2 className="w-4 h-4 animate-spin" /></span>}
      <span className="absolute bottom-0 left-0 right-0 text-[10px] bg-black/60 text-white px-1">{String(p.taken_on).slice(0, 10)}</span>
    </button>
  );
}

function Big({ p, label }) {
  const src = usePhotoUrl(p && p.id);
  return (
    <figure className="min-w-0">
      {src ? <img src={src} alt={label} className="w-full max-h-[420px] object-contain rounded-lg bg-black/20" /> : <div className="h-64 flex items-center justify-center"><Loader2 className="w-5 h-5 animate-spin" /></div>}
      <figcaption className="text-xs mt-1 opacity-80">{label}{p.caption ? ` · ${p.caption}` : ''}</figcaption>
    </figure>
  );
}

function Overlay({ a, b }) {
  const srcA = usePhotoUrl(a.id); const srcB = usePhotoUrl(b.id);
  const [mix, setMix] = useState(50);
  return (
    <div>
      <div className="relative w-full h-[420px] bg-black/20 rounded-lg overflow-hidden">
        {srcA && <img src={srcA} alt={`Earlier ${String(a.taken_on).slice(0, 10)}`} className="absolute inset-0 w-full h-full object-contain" />}
        {srcB && <img src={srcB} alt={`Later ${String(b.taken_on).slice(0, 10)}`} className="absolute inset-0 w-full h-full object-contain" style={{ opacity: mix / 100 }} />}
      </div>
      <label className="flex items-center gap-3 text-xs mt-2">{String(a.taken_on).slice(0, 10)}
        <input type="range" min="0" max="100" value={mix} onChange={(e) => setMix(Number(e.target.value))} className="flex-1" aria-label="Blend between the two photos" />
        {String(b.taken_on).slice(0, 10)}</label>
    </div>
  );
}

const FindingPhotos = ({ finding, theme, addNotification }) => {
  const dark = theme === 'dark';
  const muted = dark ? 'text-slate-400' : 'text-gray-600';
  const input = `px-2 py-1 text-sm border rounded ${dark ? 'bg-slate-700 border-slate-600 text-white' : 'bg-white border-gray-300 text-gray-900'}`;
  const [photos, setPhotos] = useState(null);
  const [pick, setPick] = useState([]);
  const [mode, setMode] = useState('side');
  const [busy, setBusy] = useState(false);
  const [takenOn, setTakenOn] = useState(new Date().toISOString().slice(0, 10));
  const [caption, setCaption] = useState('');
  const fileRef = useRef(null);
  const notifyRef = useRef(addNotification);
  notifyRef.current = addNotification;

  const load = useCallback(() => cj(`/body-chart/findings/${finding.id}/photos`).then((r) => {
    setPhotos(r);
    setPick(r.length >= 2 ? [r[0].id, r[r.length - 1].id] : r.map((x) => x.id));
  }).catch((e) => { setPhotos([]); notifyRef.current?.('alert', e.message); }), [finding.id]);
  useEffect(() => { load(); }, [load]);

  const upload = async (file) => {
    if (!file) return;
    setBusy(true);
    try {
      const contentBase64 = await shrink(file);
      await cj(`/body-chart/findings/${finding.id}/photos`, { method: 'POST', body: { contentBase64, taken_on: takenOn, caption } });
      setCaption(''); addNotification?.('success', 'Photo added.');
      await load();
    } catch (e) { addNotification?.('alert', e.data && e.data.message ? e.data.message : e.message); } finally { setBusy(false); if (fileRef.current) fileRef.current.value = ''; }
  };
  const remove = async (id) => {
    if (!window.confirm('Remove this photo?')) return;
    try { await cj(`/body-chart/photos/${id}`, { method: 'DELETE' }); load(); } catch (e) { addNotification?.('alert', e.message); }
  };
  const toggle = (id) => setPick((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id].slice(-2)));
  const chosen = (photos || []).filter((p) => pick.includes(p.id)).sort((a, b) => String(a.taken_on).localeCompare(String(b.taken_on)));

  return (
    <div className={`mt-2 p-3 rounded-lg ${dark ? 'bg-slate-900/50' : 'bg-gray-50'}`} data-testid="finding-photos">
      <div className="flex flex-wrap items-end gap-2">
        <label className={`text-xs ${muted}`}>Taken on<input type="date" className={`${input} block mt-1`} value={takenOn} onChange={(e) => setTakenOn(e.target.value)} /></label>
        <label className={`text-xs ${muted} flex-1 min-w-[10rem]`}>Caption<input className={`${input} block mt-1 w-full`} value={caption} onChange={(e) => setCaption(e.target.value)} placeholder="e.g. dermatoscope, 10×" /></label>
        <label className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-sm cursor-pointer bg-cyan-700 text-white ${busy ? 'opacity-50 pointer-events-none' : ''}`}>
          {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Camera className="w-4 h-4" />} Add photo
          <input ref={fileRef} type="file" accept="image/jpeg,image/png,.jpg,.jpeg,.png" capture="environment" className="hidden" aria-label="Add photo" onChange={(e) => upload(e.target.files && e.target.files[0])} />
        </label>
      </div>
      {!photos ? <p className={`text-sm mt-2 ${muted}`}><Loader2 className="w-4 h-4 inline animate-spin" /></p> : !photos.length ? <p className={`text-sm mt-2 ${muted}`}>No photos yet. Photos stay in the clinical record and are never shown in the patient portal.</p> : (
        <>
          <div className="flex gap-2 mt-3 overflow-x-auto pb-1">
            {photos.map((p) => (
              <div key={p.id} className="flex flex-col items-center gap-1 shrink-0">
                <Photo p={p} className="w-20 h-20" selected={pick.includes(p.id)} onClick={() => toggle(p.id)} />
                <button type="button" onClick={() => remove(p.id)} className="text-red-500" aria-label="Remove photo"><Trash2 className="w-3.5 h-3.5" /></button>
              </div>
            ))}
          </div>
          {chosen.length === 2 ? (
            <div className="mt-3">
              <div className="flex gap-2 mb-2">
                <button type="button" onClick={() => setMode('side')} aria-pressed={mode === 'side'} className={`inline-flex items-center gap-1 px-2 py-1 rounded text-xs ${mode === 'side' ? 'bg-cyan-700 text-white' : muted}`}><Columns className="w-3.5 h-3.5" /> Side by side</button>
                <button type="button" onClick={() => setMode('overlay')} aria-pressed={mode === 'overlay'} className={`inline-flex items-center gap-1 px-2 py-1 rounded text-xs ${mode === 'overlay' ? 'bg-cyan-700 text-white' : muted}`}><Layers className="w-3.5 h-3.5" /> Overlay</button>
                <span className={`text-xs self-center ${muted}`}>Tap two thumbnails to choose what to compare.</span>
              </div>
              {mode === 'side' ? (
                <div className="grid sm:grid-cols-2 gap-3" data-testid="photo-compare">
                  <Big p={chosen[0]} label={`Earlier · ${String(chosen[0].taken_on).slice(0, 10)}`} />
                  <Big p={chosen[1]} label={`Later · ${String(chosen[1].taken_on).slice(0, 10)}`} />
                </div>
              ) : <Overlay a={chosen[0]} b={chosen[1]} />}
            </div>
          ) : chosen.length === 1 ? <div className="mt-3"><Big p={chosen[0]} label={String(chosen[0].taken_on).slice(0, 10)} /></div> : null}
        </>
      )}
    </div>
  );
};

export default FindingPhotos;
