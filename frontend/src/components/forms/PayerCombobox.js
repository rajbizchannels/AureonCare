import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, Shield } from 'lucide-react';

/**
 * PayerCombobox — an insurance payer from the practice's list, or one typed by hand.
 *
 * The value is the payer's NAME (a plain string, as the old free-text box stored), so
 * answers saved before still show. Picking from the list also reports the payer row to
 * onChange(name, payer); typing reports onChange(name, null).
 *
 * Payers come from `payers` (an array) or `loadPayers` (async, called once on mount).
 */
const PayerCombobox = ({
  theme,
  value,
  onChange,
  payers: payersProp,
  loadPayers,
  label,
  required = false,
  placeholder = 'Choose a payer or type one…',
  disabled = false,
  error = false,
  id,
}) => {
  const dark = theme === 'dark';
  const [loaded, setLoaded] = useState([]);
  const [open, setOpen] = useState(false);
  const [highlight, setHighlight] = useState(-1);
  const [filter, setFilter] = useState(false);   // filter by the text only once the user types
  const wrapRef = useRef(null);
  const listId = `${id || 'payer-combobox'}-options`;
  const text = value === null || value === undefined ? '' : String(value);

  // Loaded once: hosts usually pass an inline function, which must not refetch every render.
  const loadRef = useRef(loadPayers);
  loadRef.current = loadPayers;
  const hasList = Boolean(payersProp);
  useEffect(() => {
    if (hasList || !loadRef.current) return undefined;
    let alive = true;
    Promise.resolve()
      .then(() => loadRef.current())
      .then((rows) => { if (alive) setLoaded(Array.isArray(rows) ? rows : []); })
      .catch(() => { if (alive) setLoaded([]); });
    return () => { alive = false; };
  }, [hasList]);

  useEffect(() => {
    const onDown = (e) => { if (wrapRef.current && !wrapRef.current.contains(e.target)) setOpen(false); };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, []);

  const payers = useMemo(() => (payersProp || loaded)
    .filter((p) => p && p.name && p.is_active !== false)
    .sort((a, b) => String(a.name).localeCompare(String(b.name))), [payersProp, loaded]);

  const shown = useMemo(() => {
    const q = text.trim().toLowerCase();
    if (!filter || !q) return payers;
    return payers.filter((p) => String(p.name).toLowerCase().includes(q) || String(p.payer_id || '').toLowerCase().includes(q));
  }, [payers, text, filter]);

  useEffect(() => { setHighlight(-1); }, [shown]);

  const choose = (p) => {
    onChange(p.name, p);
    setOpen(false);
    setFilter(false);
  };

  const onKeyDown = (e) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setOpen(true);
      setHighlight((h) => Math.min(h + 1, shown.length - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlight((h) => Math.max(h - 1, -1));
    } else if (e.key === 'Enter') {
      if (open && highlight >= 0 && shown[highlight]) { e.preventDefault(); choose(shown[highlight]); }
      else if (open) { e.preventDefault(); setOpen(false); }
    } else if (e.key === 'Escape') {
      if (open) { e.preventDefault(); e.stopPropagation(); setOpen(false); }
    }
  };

  const typedNotListed = text.trim() && !payers.some((p) => String(p.name).toLowerCase() === text.trim().toLowerCase());
  const showList = open && !disabled && (shown.length > 0 || payers.length === 0 || typedNotListed);

  return (
    <div className="w-full" ref={wrapRef}>
      {label && (
        <label htmlFor={id} className={`block text-sm font-medium mb-2 ${dark ? 'text-slate-300' : 'text-gray-700'}`}>
          {label}
          {required && <span className="text-red-600 dark:text-red-400 ml-1">*</span>}
        </label>
      )}
      <div className="relative">
        <input
          id={id}
          type="text"
          role="combobox"
          aria-expanded={showList}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-label={label || id ? undefined : 'Insurance provider'}
          value={text}
          disabled={disabled}
          onChange={(e) => { onChange(e.target.value, null); setFilter(true); setOpen(true); }}
          onFocus={() => setOpen(true)}
          onClick={() => setOpen(true)}
          onKeyDown={onKeyDown}
          placeholder={placeholder}
          autoComplete="off"
          className={`w-full pl-4 pr-9 py-2 border rounded-lg text-sm outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/30 ${
            dark ? 'bg-slate-800 border-slate-600 text-white placeholder-slate-500' : 'bg-white border-gray-300 text-gray-900 placeholder-gray-400'
          } ${error ? 'border-red-500' : ''} ${disabled ? 'opacity-60 cursor-not-allowed' : ''}`}
        />
        <button
          type="button"
          tabIndex={-1}
          aria-label="Show payers"
          disabled={disabled}
          onClick={() => { setFilter(false); setOpen((o) => !o); }}
          className={`absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded ${dark ? 'text-slate-400 hover:text-slate-200' : 'text-gray-500 hover:text-gray-700'}`}
        >
          <ChevronDown className="w-4 h-4" />
        </button>

        {showList && (
          <ul
            id={listId}
            role="listbox"
            className={`absolute z-50 w-full mt-1 max-h-60 overflow-auto rounded-lg border shadow-lg text-sm ${
              dark ? 'bg-slate-800 border-slate-600' : 'bg-white border-gray-300'
            }`}
          >
            {shown.map((p, i) => (
              <li
                key={p.id || p.name}
                role="option"
                aria-selected={highlight === i}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => choose(p)}
                onMouseEnter={() => setHighlight(i)}
                className={`px-4 py-2 cursor-pointer flex items-center gap-2 ${
                  highlight === i ? (dark ? 'bg-blue-900/50' : 'bg-blue-50') : (dark ? 'hover:bg-slate-700' : 'hover:bg-gray-50')
                }`}
              >
                <Shield className={`w-4 h-4 shrink-0 ${dark ? 'text-blue-400' : 'text-blue-600'}`} aria-hidden="true" />
                <span className={`truncate ${dark ? 'text-white' : 'text-gray-900'}`}>{p.name}</span>
                {p.payer_id && <span className={`ml-auto text-xs shrink-0 ${dark ? 'text-slate-400' : 'text-gray-500'}`}>{p.payer_id}</span>}
              </li>
            ))}
            {(typedNotListed || payers.length === 0) && (
              <li
                role="presentation"
                className={`px-4 py-2 text-xs ${shown.length ? `border-t ${dark ? 'border-slate-700' : 'border-gray-200'}` : ''} ${dark ? 'text-slate-400' : 'text-gray-500'}`}
              >
                {typedNotListed ? `“${text.trim()}” is not in the list — it will be saved as typed.` : 'No payers listed — type the insurance company name.'}
              </li>
            )}
          </ul>
        )}
      </div>
    </div>
  );
};

export default PayerCombobox;
