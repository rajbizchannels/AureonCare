/**
 * InfoTip — a small "i" next to an integration's title that shows short setup steps.
 *
 * Opens on hover, on keyboard focus, and on tap/click (which pins it open, for touch screens);
 * Escape or a click outside closes it. The steps live in a role="tooltip" element that the
 * button names with aria-describedby, so screen readers read them with the button.
 *
 *   <InfoTip theme={theme} label="How to set up Availity" tip={getSetupTip('availity')} />
 *
 * `tip` = { title, steps: [string], note? } (see constants/integrationSetupTips.js).
 */
import React, { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import PropTypes from 'prop-types';
import { Info } from 'lucide-react';

const InfoTip = ({ tip, label, theme, align = 'left' }) => {
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [pinned, setPinned] = useState(false);
  const wrapRef = useRef(null);
  const tipRef = useRef(null);
  const [shift, setShift] = useState(0);
  const tipId = `infotip-${useId().replace(/[^A-Za-z0-9_-]/g, '')}`;
  const open = hovered || focused || pinned;
  const dark = theme === 'dark';

  useEffect(() => {
    if (!pinned) return undefined;
    const onDown = (e) => { if (wrapRef.current && !wrapRef.current.contains(e.target)) setPinned(false); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('touchstart', onDown);
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('touchstart', onDown); };
  }, [pinned]);

  // Keep the panel inside the viewport on narrow screens: nudge it left (or right) by the overflow.
  useLayoutEffect(() => {
    if (!open) { setShift(0); return; }
    const el = tipRef.current;
    if (!el || typeof window === 'undefined') return;
    const rect = el.getBoundingClientRect();
    if (!rect.width) return; // no layout (e.g. a test DOM): nothing to measure
    const margin = 8;
    const left = rect.left - shift;
    const right = rect.right - shift;
    let next = 0;
    if (right > window.innerWidth - margin) next = window.innerWidth - margin - right;
    if (left + next < margin) next = margin - left;
    if (next !== shift) setShift(next);
  }, [open, shift]);

  if (!tip || !Array.isArray(tip.steps) || tip.steps.length === 0) return null;
  const close = () => { setPinned(false); setHovered(false); setFocused(false); };

  return (
    <span
      ref={wrapRef}
      className="relative inline-flex items-center align-middle"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onKeyDown={(e) => { if (e.key === 'Escape' && open) { e.stopPropagation(); close(); } }}
    >
      <button
        type="button"
        aria-label={label || `How to set up ${tip.title || 'this integration'}`}
        aria-describedby={tipId}
        aria-expanded={open}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        onClick={(e) => { e.preventDefault(); e.stopPropagation(); setPinned((p) => !p); }}
        className={`inline-flex items-center justify-center w-5 h-5 rounded-full focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
          dark ? 'text-slate-400 hover:text-sky-300' : 'text-gray-500 hover:text-indigo-600'
        }`}
      >
        <Info className="w-4 h-4" aria-hidden="true" />
      </button>
      <span
        id={tipId}
        ref={tipRef}
        role="tooltip"
        hidden={!open}
        style={shift ? { transform: `translateX(${shift}px)` } : undefined}
        className={`absolute top-full mt-2 z-50 w-80 max-w-[calc(100vw-2rem)] rounded-lg border p-3 text-left text-xs font-normal leading-relaxed shadow-lg ${
          align === 'right' ? 'right-0' : 'left-0'
        } ${dark ? 'bg-slate-900 border-slate-600 text-slate-200' : 'bg-white border-gray-300 text-gray-700'}`}
      >
        {tip.title && (
          <span className={`block mb-1 font-semibold ${dark ? 'text-white' : 'text-gray-900'}`}>{tip.title}</span>
        )}
        <ol className="list-decimal pl-4 space-y-1">
          {tip.steps.map((s) => <li key={s} className="break-words">{s}</li>)}
        </ol>
        {tip.note && (
          <span className={`block mt-2 ${dark ? 'text-amber-300' : 'text-amber-700'}`}>{tip.note}</span>
        )}
      </span>
    </span>
  );
};

InfoTip.propTypes = {
  tip: PropTypes.shape({
    title: PropTypes.string,
    steps: PropTypes.arrayOf(PropTypes.string).isRequired,
    note: PropTypes.string,
  }),
  label: PropTypes.string,
  theme: PropTypes.string,
  align: PropTypes.oneOf(['left', 'right']),
};

export default InfoTip;
