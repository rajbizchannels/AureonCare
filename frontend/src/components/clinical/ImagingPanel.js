import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Upload, Loader2, Trash2, Columns, X, Save, ScanLine } from 'lucide-react';
import { cj } from './clinicalApi';
import ImageViewer, { useImageUrl } from './ImageViewer';
import { isDicom, parseDicom, toRgba, defaultWindow, pixelSpacing, DicomError } from '../../utils/dicom';

/**
 * Patient chart → Imaging: X-rays, intra-oral images, scans and clinical photos, with a viewer and a
 * side-by-side compare. A DICOM file is opened here in the browser and a viewing copy (PNG or JPEG) is
 * uploaded with its calibration; the original stays in the practice's imaging system. JPEG and PNG
 * files are uploaded as they are (shrunk if very large). Never shown in the patient portal.
 */
const MAX_EDGE = 3072;
const MAX_BYTES = 3 * 1024 * 1024; // keeps an upload under the hosting platform's request limit
const DICOM_MODALITY = { DX: 'xray', CR: 'xray', RG: 'xray', IO: 'intraoral_xray', PX: 'panoramic', CT: 'ct', MR: 'mri', US: 'ultrasound', XC: 'photo', OP: 'photo', ES: 'photo' };

const toBase64 = (blob) => new Promise((resolve, reject) => { const r = new FileReader(); r.onload = () => resolve(String(r.result).split(',')[1]); r.onerror = () => reject(new Error('Could not read the file.')); r.readAsDataURL(blob); });
const canvasBlob = (canvas, type, q) => new Promise((resolve) => canvas.toBlob(resolve, type, q));

/** Draws an image (or RGBA pixels) into a canvas no larger than MAX_EDGE, then encodes it small enough to upload. */
async function encode(draw, w, h) {
  const scale = Math.min(1, MAX_EDGE / Math.max(w, h));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(w * scale); canvas.height = Math.round(h * scale);
  draw(canvas.getContext('2d'), canvas.width, canvas.height);
  let blob = await canvasBlob(canvas, 'image/png');
  if (!blob || blob.size > MAX_BYTES) blob = await canvasBlob(canvas, 'image/jpeg', 0.92);
  if (blob && blob.size > MAX_BYTES) blob = await canvasBlob(canvas, 'image/jpeg', 0.8);
  if (!blob) throw new Error('This browser could not prepare the image.');
  return { blob, scale, width: canvas.width, height: canvas.height };
}

const loadImage = (url) => new Promise((resolve, reject) => { const i = new Image(); i.onload = () => resolve(i); i.onerror = () => reject(new Error('That file is not an image this browser can open (use JPEG, PNG or DICOM).')); i.src = url; });

/** A File → { contentBase64, preview, source_format, dicom_meta, pixel_spacing_mm, taken_on, modality } */
export async function prepareImage(file) {
  const buf = await file.arrayBuffer();
  if (isDicom(buf) || /\.dcm$/i.test(file.name)) {
    let d;
    try { d = parseDicom(buf); } catch (e) { throw e instanceof DicomError ? e : new Error('This DICOM file could not be read.'); }
    const spacing0 = pixelSpacing(d.info);
    let out;
    if (d.pixel.jpeg) {
      const url = URL.createObjectURL(new Blob([d.pixel.jpeg], { type: 'image/jpeg' }));
      try { const img = await loadImage(url); out = await encode((g, w, h) => g.drawImage(img, 0, 0, w, h), img.naturalWidth, img.naturalHeight); } finally { URL.revokeObjectURL(url); }
    } else {
      const rgba = toRgba(d, defaultWindow(d));
      const full = document.createElement('canvas'); full.width = d.info.Columns; full.height = d.info.Rows;
      full.getContext('2d').putImageData(new ImageData(rgba, d.info.Columns, d.info.Rows), 0, 0);
      out = await encode((g, w, h) => g.drawImage(full, 0, 0, w, h), d.info.Columns, d.info.Rows);
    }
    const sd = String(d.meta.StudyDate || '');
    return {
      contentBase64: await toBase64(out.blob), preview: URL.createObjectURL(out.blob), source_format: 'dicom', dicom_meta: d.meta,
      pixel_spacing_mm: spacing0 ? spacing0 / out.scale : null,
      taken_on: /^\d{8}$/.test(sd) ? `${sd.slice(0, 4)}-${sd.slice(4, 6)}-${sd.slice(6, 8)}` : null,
      modality: DICOM_MODALITY[d.meta.Modality] || null, size: out.blob.size,
    };
  }
  if (!/^image\/(jpeg|png)$/.test(file.type) && !/\.(jpe?g|png)$/i.test(file.name)) throw new Error('Upload a JPEG, PNG or DICOM (.dcm) file.');
  const url = URL.createObjectURL(file);
  try {
    const img = await loadImage(url);
    // Small enough already: upload the file as it is (the server strips its metadata).
    if (file.size <= MAX_BYTES && Math.max(img.naturalWidth, img.naturalHeight) <= MAX_EDGE) {
      return { contentBase64: await toBase64(file), preview: URL.createObjectURL(file), source_format: 'image', size: file.size };
    }
    const out = await encode((g, w, h) => g.drawImage(img, 0, 0, w, h), img.naturalWidth, img.naturalHeight);
    return { contentBase64: await toBase64(out.blob), preview: URL.createObjectURL(out.blob), source_format: 'image', size: out.blob.size };
  } finally { URL.revokeObjectURL(url); }
}

function Thumb({ im, selected, onOpen, onPick, dark }) {
  const src = useImageUrl(im.id);
  return (
    <div className={`rounded-lg border-2 overflow-hidden ${selected ? 'border-cyan-500' : dark ? 'border-slate-700' : 'border-gray-200'}`}>
      <button type="button" onClick={onOpen} className="block w-full h-28 bg-black" aria-label={`Open ${im.title || im.modality_label} ${String(im.taken_on).slice(0, 10)}`}>
        {src ? <img src={src} alt="" className="w-full h-full object-contain" /> : <Loader2 className="w-4 h-4 animate-spin text-white mx-auto" />}
      </button>
      <div className="p-1.5 text-xs">
        <div className="font-medium truncate">{im.title || im.modality_label}</div>
        <div className={dark ? 'text-slate-400' : 'text-gray-500'}>{String(im.taken_on).slice(0, 10)}{im.tooth ? ` · tooth ${im.tooth.replace(/,/g, ', ')}` : ''}{im.body_site ? ` · ${im.body_site}` : ''}</div>
        <label className="flex items-center gap-1 mt-1"><input type="checkbox" checked={selected} onChange={onPick} /> Compare</label>
      </div>
    </div>
  );
}

const ImagingPanel = ({ patientId, theme, addNotification, dental = false }) => {
  const dark = theme === 'dark';
  const muted = dark ? 'text-slate-400' : 'text-gray-500';
  const input = `px-2 py-1.5 rounded border text-sm ${dark ? 'bg-slate-900 border-slate-600 text-white' : 'bg-white border-gray-300 text-gray-900'}`;
  const card = `p-4 rounded-xl border ${dark ? 'bg-slate-800/50 border-slate-700' : 'bg-white border-gray-200'}`;
  const [meta, setMeta] = useState({});
  const [images, setImages] = useState(null);
  const [toothFilter, setToothFilter] = useState('');
  const [draft, setDraft] = useState(null); // prepared upload + form
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(null);
  const [report, setReport] = useState('');
  const [pick, setPick] = useState([]);
  const fileRef = useRef(null);
  const notify = useRef(addNotification); notify.current = addNotification;

  const load = useCallback(() => cj(`/imaging/patients/${patientId}${toothFilter && /^[1-8][1-8]$/.test(toothFilter) ? `?tooth=${toothFilter}` : ''}`)
    .then(setImages).catch((e) => { setImages([]); notify.current?.('alert', e.message); }), [patientId, toothFilter]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { cj('/imaging/meta').then((m) => setMeta(m.modalities || {})).catch(() => {}); }, []);
  useEffect(() => { setReport(open ? open.report || '' : ''); }, [open]);

  const choose = async (file) => {
    if (!file) return;
    setBusy(true);
    try {
      const p = await prepareImage(file);
      setDraft({ ...p, file: file.name, modality: p.modality || (dental ? 'intraoral_xray' : 'xray'), taken_on: p.taken_on || new Date().toISOString().slice(0, 10), title: '', tooth: '', body_site: '' });
    } catch (e) { addNotification?.('alert', e.message); } finally { setBusy(false); if (fileRef.current) fileRef.current.value = ''; }
  };
  const upload = async () => {
    setBusy(true);
    try {
      const { preview, file, size, ...body } = draft;
      await cj(`/imaging/patients/${patientId}`, { method: 'POST', body });
      URL.revokeObjectURL(preview);
      setDraft(null); addNotification?.('success', 'Image saved to the record.');
      await load();
    } catch (e) { addNotification?.('alert', e.data && e.data.message ? e.data.message : e.message); } finally { setBusy(false); }
  };
  const saveReport = async () => {
    try { const u = await cj(`/imaging/${open.id}`, { method: 'PUT', body: { report } }); setOpen(u); addNotification?.('success', 'Report saved.'); load(); } catch (e) { addNotification?.('alert', e.message); }
  };
  const remove = async (im) => {
    if (!window.confirm('Remove this image from the record?')) return;
    try { await cj(`/imaging/${im.id}`, { method: 'DELETE' }); setOpen(null); setPick((p) => p.filter((x) => x !== im.id)); load(); } catch (e) { addNotification?.('alert', e.message); }
  };
  const togglePick = (id) => setPick((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id].slice(-2)));
  const compared = (images || []).filter((i) => pick.includes(i.id)).sort((a, b) => String(a.taken_on).localeCompare(String(b.taken_on)));

  return (
    <div className="space-y-4" data-testid="imaging-panel">
      <div className={card}>
        <div className="flex flex-wrap items-center gap-2">
          <label className={`inline-flex items-center gap-1 px-3 py-2 rounded-lg text-sm cursor-pointer bg-cyan-600 text-white ${busy ? 'opacity-50 pointer-events-none' : ''}`}>
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />} Upload image
            <input ref={fileRef} type="file" accept="image/jpeg,image/png,.dcm,application/dicom" className="hidden" aria-label="Upload image" onChange={(e) => choose(e.target.files && e.target.files[0])} />
          </label>
          <span className={`text-xs ${muted}`}>JPEG, PNG or DICOM (.dcm). A DICOM file is opened in your browser; a viewing copy is stored and the original stays in your imaging system.</span>
          {dental && (
            <label className="text-sm ml-auto flex items-center gap-1">Tooth
              <input className={`${input} w-16`} value={toothFilter} onChange={(e) => setToothFilter(e.target.value.replace(/\D/g, '').slice(0, 2))} placeholder="all" aria-label="Show images for tooth" />
            </label>
          )}
        </div>
        {draft && (
          <div className="mt-3 grid md:grid-cols-[180px_1fr] gap-3" data-testid="imaging-draft">
            <img src={draft.preview} alt="Preview" className="w-full h-40 object-contain bg-black rounded" />
            <div className="grid sm:grid-cols-2 gap-2 text-sm">
              <label>Type<select className={`${input} w-full mt-1`} value={draft.modality} onChange={(e) => setDraft({ ...draft, modality: e.target.value })} aria-label="Image type">
                {Object.entries(meta).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
              <label>Taken on<input type="date" className={`${input} w-full mt-1`} value={draft.taken_on} onChange={(e) => setDraft({ ...draft, taken_on: e.target.value })} /></label>
              <label>Title<input className={`${input} w-full mt-1`} value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} placeholder={dental ? 'e.g. Bitewing right' : 'e.g. Lumbar spine lateral'} /></label>
              {dental
                ? <label>Teeth (FDI)<input className={`${input} w-full mt-1`} value={draft.tooth} onChange={(e) => setDraft({ ...draft, tooth: e.target.value })} placeholder="e.g. 46, 47" /></label>
                : <label>Body site<input className={`${input} w-full mt-1`} value={draft.body_site} onChange={(e) => setDraft({ ...draft, body_site: e.target.value })} placeholder="e.g. Lumbar spine" /></label>}
              <p className={`text-xs ${muted} sm:col-span-2`}>{draft.file} · {Math.round(draft.size / 1024)} KB{draft.source_format === 'dicom' ? ` · DICOM ${draft.dicom_meta.Modality || ''}${draft.pixel_spacing_mm ? ` · calibrated (${draft.pixel_spacing_mm.toFixed(3)} mm/pixel)` : ' · no calibration'}` : ''}</p>
              <div className="flex gap-2 sm:col-span-2">
                <button type="button" onClick={upload} disabled={busy} className="px-4 py-2 rounded-lg bg-cyan-600 text-white text-sm disabled:opacity-50">Save to record</button>
                <button type="button" onClick={() => { URL.revokeObjectURL(draft.preview); setDraft(null); }} className={`px-4 py-2 rounded-lg border text-sm ${dark ? 'border-slate-600' : 'border-gray-300'}`}>Cancel</button>
              </div>
            </div>
          </div>
        )}
      </div>

      {compared.length === 2 && !open && (
        <div className={card} data-testid="imaging-compare">
          <div className="flex justify-between items-center mb-2"><h3 className="font-semibold flex items-center gap-1"><Columns className="w-4 h-4" /> Compare</h3>
            <button type="button" onClick={() => setPick([])} aria-label="Close compare"><X className="w-4 h-4" /></button></div>
          <div className="grid lg:grid-cols-2 gap-3">
            {compared.map((im, i) => <ImageViewer key={im.id} image={im} theme={theme} height={380} label={`${i === 0 ? 'Earlier' : 'Later'} · ${String(im.taken_on).slice(0, 10)} · ${im.title || im.modality_label}`} />)}
          </div>
        </div>
      )}

      {open && (
        <div className={card} data-testid="imaging-open">
          <div className="flex justify-between items-start gap-2 mb-2">
            <div>
              <h3 className="font-semibold flex items-center gap-1"><ScanLine className="w-4 h-4" /> {open.title || open.modality_label}</h3>
              <p className={`text-xs ${muted}`}>{open.modality_label} · {String(open.taken_on).slice(0, 10)}{open.tooth ? ` · tooth ${open.tooth.replace(/,/g, ', ')}` : ''}{open.body_site ? ` · ${open.body_site}` : ''}
                {open.pixel_spacing_mm ? ' · calibrated' : ''}{open.uploaded_by ? ` · uploaded by ${open.uploaded_by}` : ''}</p>
            </div>
            <div className="flex gap-2">
              <button type="button" onClick={() => remove(open)} className="text-red-500" aria-label="Remove image"><Trash2 className="w-4 h-4" /></button>
              <button type="button" onClick={() => setOpen(null)} aria-label="Close image"><X className="w-4 h-4" /></button>
            </div>
          </div>
          <ImageViewer image={open} theme={theme} />
          <label className="block text-sm mt-3">Report / findings
            <textarea rows={3} className={`${input} w-full mt-1`} value={report} onChange={(e) => setReport(e.target.value)} placeholder="What the image shows" /></label>
          <div className="flex items-center gap-2 mt-2">
            <button type="button" onClick={saveReport} className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-cyan-600 text-white text-sm"><Save className="w-4 h-4" /> Save report</button>
            {open.reported_at && <span className={`text-xs ${muted}`}>Last reported {String(open.reported_at).slice(0, 10)}{open.reported_by_name ? ` by ${open.reported_by_name}` : ''}</span>}
          </div>
        </div>
      )}

      {!images ? <p className={muted}><Loader2 className="w-4 h-4 inline animate-spin" /> Loading…</p> : !images.length ? (
        <p className={`text-sm ${muted}`}>{toothFilter ? `No images for tooth ${toothFilter}.` : 'No images yet. Upload an X-ray, scan or photo above.'}</p>
      ) : (
        <>
          {pick.length === 1 && <p className={`text-xs ${muted}`}>Tick one more image to compare.</p>}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
            {images.map((im) => <Thumb key={im.id} im={im} dark={dark} selected={pick.includes(im.id)} onOpen={() => setOpen(im)} onPick={() => togglePick(im.id)} />)}
          </div>
        </>
      )}
    </div>
  );
};

export default ImagingPanel;
