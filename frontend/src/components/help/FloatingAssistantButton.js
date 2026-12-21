import React, { useEffect, useRef, useState } from 'react';
import { Bot, X } from 'lucide-react';

// The assistant launcher floats over the page. It can be dragged anywhere
// (it snaps to the nearest side so it never sits over the middle of a form),
// and tucked away into a small tab at the screen edge. Position is per
// browser.
const KEY = 'ac.assistantButton';
const SIZE = 44;
const MARGIN = 12;

function load() {
  try { return JSON.parse(localStorage.getItem(KEY)) || null; } catch { return null; }
}
function save(v) {
  try { localStorage.setItem(KEY, JSON.stringify(v)); } catch { /* private mode */ }
}
function clampY(y) {
  const max = (typeof window !== 'undefined' ? window.innerHeight : 800) - SIZE - MARGIN;
  return Math.min(Math.max(MARGIN, y), Math.max(MARGIN, max));
}

export default function FloatingAssistantButton({ onOpen, label = 'AI assistant' }) {
  const saved = load();
  const [side, setSide] = useState(saved?.side === 'left' ? 'left' : 'right');
  const [y, setY] = useState(() => clampY(saved?.y ?? (window.innerHeight - SIZE - 24)));
  const [tucked, setTucked] = useState(!!saved?.tucked);
  const [drag, setDrag] = useState(null); // {x, y} while dragging
  const start = useRef(null);

  useEffect(() => { save({ side, y, tucked }); }, [side, y, tucked]);
  useEffect(() => {
    const onResize = () => setY((v) => clampY(v));
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const onPointerDown = (e) => {
    if (e.button !== undefined && e.button !== 0) return;
    start.current = { px: e.clientX, py: e.clientY, moved: false };
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };
  const onPointerMove = (e) => {
    const s = start.current;
    if (!s) return;
    if (!s.moved && Math.hypot(e.clientX - s.px, e.clientY - s.py) < 6) return;
    s.moved = true;
    setDrag({ x: e.clientX - SIZE / 2, y: clampY(e.clientY - SIZE / 2) });
  };
  const onPointerUp = (e) => {
    const s = start.current;
    start.current = null;
    if (!s) return;
    if (!s.moved) { if (tucked) setTucked(false); else onOpen(); return; }
    setSide(e.clientX < window.innerWidth / 2 ? 'left' : 'right');
    setY(clampY(e.clientY - SIZE / 2));
    setDrag(null);
  };

  const style = drag
    ? { left: drag.x, top: drag.y, transition: 'none' }
    : { [side]: tucked ? -SIZE + 14 : MARGIN, top: y };

  return (
    <div className="fixed z-40 group select-none" style={{ ...style, width: SIZE, height: SIZE, touchAction: 'none' }}>
      <button
        type="button"
        aria-label={tucked ? `Show ${label}` : label}
        title={tucked ? `Show ${label}` : `${label} — drag to move`}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={() => { start.current = null; setDrag(null); }}
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); tucked ? setTucked(false) : onOpen(); } }}
        className={`w-full h-full rounded-full bg-gradient-to-br from-cyan-700 to-blue-700 text-white shadow-lg flex items-center justify-center transition-all ${
          drag ? 'cursor-grabbing opacity-100 scale-105' : 'cursor-grab opacity-70 hover:opacity-100 focus-visible:opacity-100'
        }`}
      >
        <Bot className="w-5 h-5" />
      </button>
      {!tucked && !drag && (
        <button
          type="button"
          aria-label={`Tuck ${label} away`}
          title="Tuck away to the edge"
          onClick={(e) => { e.stopPropagation(); setTucked(true); }}
          className="absolute -top-1.5 -left-1.5 w-5 h-5 rounded-full bg-slate-700 text-white border border-white/40 items-center justify-center hidden group-hover:flex focus-visible:flex"
        >
          <X className="w-3 h-3" />
        </button>
      )}
    </div>
  );
}
