import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Pill, Plus, Search, X } from 'lucide-react';

/**
 * MedicationMultiSelect — "current medications" as chips.
 *
 * Search the medication catalogue (the same search ePrescribe uses), pick several, and add a
 * medicine that is not in the catalogue by typing it and pressing Enter. The value is an array
 * of medicine names ("Metformin 500 mg"). A value saved while the question was a free-text box
 * (a string) is read as one medicine per line (or per ";"), so old answers show as chips.
 *
 * Chips and dropdown follow MedicalCodeMultiSelect (Diagnosis form) in both themes.
 */

/** A catalogue row (ePrescribe's shape, or the portal's) as the name shown on its chip. */
export const medicationLabel = (m) => {
  if (m === null || m === undefined) return '';
  if (typeof m !== 'object') return String(m).trim();
  const name = m.genericName || m.generic_name || m.brandName || m.brand_name || m.drugName || m.drug_name || m.name || '';
  const strength = m.strength || '';
  return `${name}${strength && !String(name).includes(strength) ? ` ${strength}` : ''}`.trim();
};

/** Any stored value — array, legacy text, nothing — as a clean, de-duplicated list of names. */
export const toMedicationList = (value) => {
  let items;
  if (Array.isArray(value)) items = value;
  else if (typeof value === 'string') items = value.split(/\r?\n|;/);
  else if (value === null || value === undefined || value === '') items = [];
  else items = [value];
  const seen = new Set();
  const out = [];
  items.forEach((it) => {
    const name = medicationLabel(it);
    if (!name || seen.has(name.toLowerCase())) return;
    seen.add(name.toLowerCase());
    out.push(name);
  });
  return out;
};

const MedicationMultiSelect = ({
  theme,
  value,
  onChange,
  search,                 // async (query) => catalogue rows; omitted → typing only
  label,
  required = false,
  placeholder = 'Search medications or type one and press Enter…',
  disabled = false,
  error = false,
  id,
}) => {
  const dark = theme === 'dark';
  const selected = toMedicationList(value);
  const selectedKey = selected.map((s) => s.toLowerCase()).join('\n');
  const [input, setInput] = useState('');
  const [results, setResults] = useState([]);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [highlight, setHighlight] = useState(-1);
  const wrapRef = useRef(null);
  const inputRef = useRef(null);
  const listId = `${id || 'medication-multiselect'}-options`;

  // Hosts usually pass an inline function: keep it in a ref so a re-render never re-searches.
  const searchRef = useRef(search);
  searchRef.current = search;
  const canSearch = Boolean(search);

  // Debounced catalogue search; selected medicines are left out of the list.
  useEffect(() => {
    const q = input.trim();
    if (!canSearch || q.length < 2) { setResults((r) => (r.length ? [] : r)); setLoading(false); return undefined; }
    let alive = true;
    const h = setTimeout(async () => {
      setLoading(true);
      try {
        const rows = await searchRef.current(q);
        if (!alive) return;
        const taken = new Set(selectedKey ? selectedKey.split('\n') : []);
        const seen = new Set();
        const list = [];
        (Array.isArray(rows) ? rows : []).forEach((m) => {
          const name = medicationLabel(m);
          const k = name.toLowerCase();
          if (!name || taken.has(k) || seen.has(k)) return;
          seen.add(k);
          list.push({ name, detail: typeof m === 'object' ? [m.dosageForm || m.dosage_form, m.brandName || m.brand_name].filter(Boolean).join(' · ') : '' });
        });
        setResults(list.slice(0, 20));
        setOpen(true);
      } catch (e) {
        if (alive) setResults([]);
      } finally {
        if (alive) setLoading(false);
      }
    }, 300);
    return () => { alive = false; clearTimeout(h); };
  }, [input, canSearch, selectedKey]);

  useEffect(() => { setHighlight(-1); }, [results]);

  useEffect(() => {
    const onDown = (e) => { if (wrapRef.current && !wrapRef.current.contains(e.target)) setOpen(false); };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, []);

  const add = useCallback((name) => {
    const n = String(name || '').trim();
    if (!n) return;
    if (!selected.some((s) => s.toLowerCase() === n.toLowerCase())) onChange([...selected, n]);
    setInput('');
    setResults([]);
    setOpen(false);
    inputRef.current?.focus();
  }, [selected, onChange]);

  const remove = (name) => onChange(selected.filter((s) => s !== name));

  const typed = input.trim();
  const typedIsNew = typed.length > 0 && !results.some((r) => r.name.toLowerCase() === typed.toLowerCase())
    && !selected.some((s) => s.toLowerCase() === typed.toLowerCase());
  // Options in the dropdown: catalogue matches, then "add as typed".
  const options = [...results.map((r) => ({ ...r, kind: 'catalogue' })), ...(typedIsNew ? [{ name: typed, kind: 'typed' }] : [])];

  const onKeyDown = (e) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setOpen(true);
      setHighlight((h) => Math.min(h + 1, options.length - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlight((h) => Math.max(h - 1, -1));
    } else if (e.key === 'Enter') {
      // Enter never submits the surrounding form from here.
      e.preventDefault();
      if (open && highlight >= 0 && options[highlight]) add(options[highlight].name);
      else if (typed) add(typed);
    } else if (e.key === 'Escape') {
      if (open) { e.preventDefault(); e.stopPropagation(); setOpen(false); }
    } else if (e.key === 'Backspace' && input === '' && selected.length) {
      e.preventDefault();
      remove(selected[selected.length - 1]);
    }
  };

  const showList = open && !disabled && options.length > 0;

  return (
    <div className="w-full" ref={wrapRef}>
      {label && (
        <label htmlFor={id} className={`block text-sm font-medium mb-2 ${dark ? 'text-slate-300' : 'text-gray-700'}`}>
          {label}
          {required && <span className="text-red-600 dark:text-red-400 ml-1">*</span>}
        </label>
      )}
      <div className="relative">
        <div
          className={`min-h-[42px] border rounded-lg p-2 flex flex-wrap items-center gap-2 ${
            dark ? 'bg-slate-800 border-slate-600 text-white' : 'bg-white border-gray-300 text-gray-900'
          } ${error ? 'border-red-500' : ''} ${disabled ? 'opacity-60 cursor-not-allowed' : 'cursor-text'}`}
          onClick={() => !disabled && inputRef.current?.focus()}
          data-testid="medication-chips"
        >
          {selected.map((name) => (
            <span
              key={name}
              className={`inline-flex items-center gap-1 px-2 py-1 rounded text-xs font-medium border ${
                dark ? 'bg-blue-900/50 text-blue-200 border-blue-700' : 'bg-blue-100 text-blue-800 border-blue-300'
              }`}
            >
              <Pill className="w-3 h-3" aria-hidden="true" />
              <span className="max-w-[220px] truncate" title={name}>{name}</span>
              {!disabled && (
                <button
                  type="button"
                  aria-label={`Remove ${name}`}
                  onClick={(e) => { e.stopPropagation(); remove(name); }}
                  className={`ml-1 rounded-full p-0.5 transition-colors hover:bg-red-500 hover:text-white ${dark ? 'text-blue-300' : 'text-blue-600'}`}
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </span>
          ))}
          {!disabled && (
            <div className="flex-1 flex items-center min-w-[160px]">
              <Search className={`w-4 h-4 mr-2 shrink-0 ${dark ? 'text-slate-400' : 'text-gray-500'}`} aria-hidden="true" />
              <input
                id={id}
                ref={inputRef}
                type="text"
                role="combobox"
                aria-expanded={showList}
                aria-controls={listId}
                aria-autocomplete="list"
                aria-label={label || id ? undefined : 'Current medications'}
                value={input}
                onChange={(e) => { setInput(e.target.value); setOpen(true); }}
                onFocus={() => setOpen(true)}
                onKeyDown={onKeyDown}
                placeholder={selected.length === 0 ? placeholder : 'Add another…'}
                className={`flex-1 min-w-0 outline-none bg-transparent text-sm ${dark ? 'text-white placeholder-slate-500' : 'text-gray-900 placeholder-gray-400'}`}
              />
              {loading && (
                <div className={`ml-2 animate-spin rounded-full h-4 w-4 border-b-2 ${dark ? 'border-blue-400' : 'border-blue-600'}`} />
              )}
            </div>
          )}
          {disabled && selected.length === 0 && (
            <span className={`text-sm ${dark ? 'text-slate-400' : 'text-gray-500'}`}>None listed</span>
          )}
        </div>

        {showList && (
          <ul
            id={listId}
            role="listbox"
            className={`absolute z-50 w-full mt-1 max-h-60 overflow-auto rounded-lg border shadow-lg ${
              dark ? 'bg-slate-800 border-slate-600' : 'bg-white border-gray-300'
            }`}
          >
            {options.map((o, i) => (
              <li
                key={`${o.kind}-${o.name}`}
                role="option"
                aria-selected={highlight === i}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => add(o.name)}
                onMouseEnter={() => setHighlight(i)}
                className={`px-4 py-2 cursor-pointer flex items-center gap-2 text-sm ${
                  highlight === i ? (dark ? 'bg-blue-900/50' : 'bg-blue-50') : (dark ? 'hover:bg-slate-700' : 'hover:bg-gray-50')
                } ${o.kind === 'typed' ? `border-t ${dark ? 'border-slate-700' : 'border-gray-200'}` : ''}`}
              >
                {o.kind === 'typed'
                  ? <Plus className={`w-4 h-4 shrink-0 ${dark ? 'text-blue-400' : 'text-blue-600'}`} aria-hidden="true" />
                  : <Pill className={`w-4 h-4 shrink-0 ${dark ? 'text-green-400' : 'text-green-600'}`} aria-hidden="true" />}
                <span className="min-w-0">
                  <span className={`block truncate font-medium ${dark ? 'text-white' : 'text-gray-900'}`}>
                    {o.kind === 'typed' ? `Add “${o.name}”` : o.name}
                  </span>
                  {(o.kind === 'typed' || o.detail) && (
                    <span className={`block truncate text-xs ${dark ? 'text-slate-400' : 'text-gray-500'}`}>
                      {o.kind === 'typed' ? 'Not in the list — add it as typed' : o.detail}
                    </span>
                  )}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
      {!disabled && (
        <p className={`mt-1 text-xs ${dark ? 'text-slate-400' : 'text-gray-500'}`}>
          Type at least 2 letters to search, or type a medicine that is not listed and press Enter. Listed: {selected.length}
        </p>
      )}
    </div>
  );
};

export default MedicationMultiSelect;
