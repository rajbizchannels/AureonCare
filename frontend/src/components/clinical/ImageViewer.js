import React, { useEffect, useRef, useState } from 'react';
import { ZoomIn, ZoomOut, RotateCw, Contrast, Sun, Ruler, RefreshCcw, Loader2 } from 'lucide-react';
import { apiFetch } from '../../api/apiService';

/** The image of a clinical_images row, as an object URL (fetched with the session; never cached). */
export function useImageUrl(id) {
  const [src, setSrc] = useState(null);
  useEffect(() => {
    let url = null; let live = true;
    setSrc(null);
    if (!id) return undefined;
    apiFetch(`/imaging/${id}/image`).then((r) => (r.ok ? r.blob() : null)).then((b) => { if (b && live) { url = URL.createObjectURL(b); setSrc(url); } }).catch(() => {});
    return () => { live = false; if (url) URL.revokeObjectURL(url); };
  }, [id]);
  return src;
}

const btn = (dark, on) => `inline-flex items-center gap-1 px-2 py-1 rounded text-xs border ${on ? 'bg-cyan-700 text-white border-cyan-600' : dark ? 'border-slate-600 text-slate-200' : 'border-gray-300 text-gray-700'}`;

/**
 * Viewer for one image: zoom (buttons or wheel), pan (drag), rotate, brightness, contrast, invert
 * (useful for X-rays), and a ruler — in millimetres when the image carries its pixel spacing (DICOM),
 * otherwise in pixels. Nothing is changed on the stored image.
 */
const ImageViewer = ({ image, theme, height = 460, label }) => {
  const dark = theme === 'dark';
  const src = useImageUrl(image && image.id);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [rot, setRot] = useState(0);
  const [bright, setBright] = useState(100);
  const [contrast, setContrast] = useState(100);
  const [invert, setInvert] = useState(false);
  const [measuring, setMeasuring] = useState(false);
  const [pts, setPts] = useState([]);
  const [nat, setNat] = useState({ w: image && image.width, h: image && image.height });
  const drag = useRef(null);
  const imgRef = useRef(null);
  const boxRef = useRef(null);

  const reset = () => { setZoom(1); setPan({ x: 0, y: 0 }); setRot(0); setBright(100); setContrast(100); setInvert(false); setPts([]); };
  const imageId = image && image.id;
  useEffect(() => { reset(); }, [imageId]);

  // Wheel zoom without scrolling the page.
  useEffect(() => {
    const el = boxRef.current;
    if (!el) return undefined;
    const onWheel = (e) => { e.preventDefault(); setZoom((z) => Math.min(12, Math.max(0.25, z * (e.deltaY < 0 ? 1.15 : 1 / 1.15)))); };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  const toImage = (e) => {
    const r = imgRef.current.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * nat.w, y: ((e.clientY - r.top) / r.height) * nat.h };
  };
  const onDown = (e) => {
    if (measuring && rot === 0 && imgRef.current) {
      const p = toImage(e);
      setPts((cur) => (cur.length >= 2 ? [p] : [...cur, p]));
      return;
    }
    drag.current = { x: e.clientX, y: e.clientY, pan };
  };
  const onMove = (e) => { if (drag.current) setPan({ x: drag.current.pan.x + (e.clientX - drag.current.x) / zoom, y: drag.current.pan.y + (e.clientY - drag.current.y) / zoom }); };
  const onUp = () => { drag.current = null; };

  const spacing = image && image.pixel_spacing_mm ? Number(image.pixel_spacing_mm) : null;
  let distance = null;
  if (pts.length === 2) {
    const px = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
    distance = spacing ? `${(px * spacing).toFixed(1)} mm` : `${Math.round(px)} px`;
  }

  return (
    <figure className="min-w-0" data-testid="image-viewer">
      <div className="flex flex-wrap gap-1 mb-2 items-center">
        <button type="button" className={btn(dark)} onClick={() => setZoom((z) => Math.min(12, z * 1.25))} aria-label="Zoom in"><ZoomIn className="w-3.5 h-3.5" /></button>
        <button type="button" className={btn(dark)} onClick={() => setZoom((z) => Math.max(0.25, z / 1.25))} aria-label="Zoom out"><ZoomOut className="w-3.5 h-3.5" /></button>
        <button type="button" className={btn(dark)} onClick={() => { setRot((r) => (r + 90) % 360); setPts([]); }} aria-label="Rotate"><RotateCw className="w-3.5 h-3.5" /></button>
        <button type="button" className={btn(dark, invert)} onClick={() => setInvert((v) => !v)} aria-pressed={invert}><Contrast className="w-3.5 h-3.5" /> Invert</button>
        <button type="button" className={btn(dark, measuring)} onClick={() => { setMeasuring((v) => !v); setPts([]); }} aria-pressed={measuring} disabled={rot !== 0}
          title={rot !== 0 ? 'Rotate back to measure' : spacing ? 'Click two points (mm)' : 'Click two points (pixels — no calibration in this image)'}><Ruler className="w-3.5 h-3.5" /> Measure</button>
        <button type="button" className={btn(dark)} onClick={reset}><RefreshCcw className="w-3.5 h-3.5" /> Reset</button>
        <label className={`inline-flex items-center gap-1 text-xs ${dark ? 'text-slate-300' : 'text-gray-600'}`}><Sun className="w-3.5 h-3.5" />
          <input type="range" min="30" max="250" value={bright} onChange={(e) => setBright(Number(e.target.value))} aria-label="Brightness" className="w-20" /></label>
        <label className={`inline-flex items-center gap-1 text-xs ${dark ? 'text-slate-300' : 'text-gray-600'}`}><Contrast className="w-3.5 h-3.5" />
          <input type="range" min="30" max="300" value={contrast} onChange={(e) => setContrast(Number(e.target.value))} aria-label="Contrast" className="w-20" /></label>
        <span className={`text-xs ${dark ? 'text-slate-400' : 'text-gray-500'}`}>{Math.round(zoom * 100)}%</span>
        {distance && <span className="text-xs font-semibold text-amber-500" data-testid="measure-result">{distance}</span>}
      </div>
      <div ref={boxRef} className="relative overflow-hidden rounded-lg bg-black select-none" style={{ height, cursor: measuring ? 'crosshair' : drag.current ? 'grabbing' : 'grab', touchAction: 'none' }}
        onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerLeave={onUp}>
        {!src ? <div className="absolute inset-0 flex items-center justify-center text-white"><Loader2 className="w-5 h-5 animate-spin" /></div> : (
          <div className="absolute inset-0 flex items-center justify-center" style={{ transform: `scale(${zoom}) translate(${pan.x}px, ${pan.y}px) rotate(${rot}deg)`, transformOrigin: 'center' }}>
            <div className="relative" style={{ maxWidth: '100%', maxHeight: '100%' }}>
              <img ref={imgRef} src={src} alt={label || image.title || 'Clinical image'} draggable={false}
                onLoad={(e) => setNat({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })}
                style={{ maxHeight: height, maxWidth: '100%', display: 'block', filter: `brightness(${bright}%) contrast(${contrast}%)${invert ? ' invert(1)' : ''}` }} />
              {pts.length > 0 && nat.w && (
                <svg className="absolute inset-0 w-full h-full pointer-events-none" viewBox={`0 0 ${nat.w} ${nat.h}`} preserveAspectRatio="none">
                  {pts.map((p, i) => <circle key={i} cx={p.x} cy={p.y} r={Math.max(2, nat.w / 200) / zoom} fill="#f59e0b" />)}
                  {pts.length === 2 && <line x1={pts[0].x} y1={pts[0].y} x2={pts[1].x} y2={pts[1].y} stroke="#f59e0b" strokeWidth={Math.max(1, nat.w / 400) / zoom} />}
                </svg>
              )}
            </div>
          </div>
        )}
      </div>
      {label && <figcaption className={`text-xs mt-1 ${dark ? 'text-slate-300' : 'text-gray-600'}`}>{label}</figcaption>}
    </figure>
  );
};

export default ImageViewer;
