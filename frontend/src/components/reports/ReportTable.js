import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, ChevronsUpDown, SlidersHorizontal, Eye, GripVertical, ArrowUp, ArrowDown, Search, RotateCcw } from 'lucide-react';

/**
 * The table every report shows its records in.
 *
 *  - ID columns (id, anything_id, uuid) are not shown in the table; the row's popup shows them.
 *  - Click a header to sort (ascending, descending, off). Numbers, dates and text sort as such.
 *  - Drag a header to move the column, or use Columns to show, hide and reorder them.
 *  - The layout is remembered per report in this browser (best effort; works without storage).
 */

export const isIdColumn = (col) => /^(id|uuid)$/i.test(col) || /_(id|uuid)$/i.test(col) || /^id_/i.test(col);
export const humanise = (col) => String(col).replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());

const DEFAULT_VISIBLE = 8;
const STORE_PREFIX = 'ac.reportColumns.';

/** The columns a table can show: the given ones (or every key in the data), minus IDs. */
export function availableColumns(data, columns) {
  const keys = [];
  if (columns && columns.length) keys.push(...columns);
  else for (const row of (data || []).slice(0, 50)) for (const k of Object.keys(row || {})) if (!keys.includes(k)) keys.push(k);
  return keys.filter((k) => !isIdColumn(k));
}

/**
 * Merge a saved layout with the columns the data now has: saved order first (dropping columns that
 * are gone), new columns after, visible as saved; with no layout the first eight are visible.
 */
export function resolveLayout(available, saved) {
  if (!saved || !Array.isArray(saved.order)) {
    return { order: [...available], hidden: available.slice(DEFAULT_VISIBLE) };
  }
  const order = saved.order.filter((c) => available.includes(c));
  for (const c of available) if (!order.includes(c)) order.push(c);
  const hidden = (saved.hidden || []).filter((c) => available.includes(c));
  return { order, hidden };
}

/** Compare two cell values: numbers as numbers, dates as dates, otherwise text (empty last). */
export function compareValues(a, b) {
  const empty = (v) => v === null || v === undefined || v === '';
  if (empty(a) && empty(b)) return 0;
  if (empty(a)) return 1;
  if (empty(b)) return -1;
  const na = Number(a), nb = Number(b);
  if (!Number.isNaN(na) && !Number.isNaN(nb) && String(a).trim() !== '' && String(b).trim() !== '') return na - nb;
  const iso = /^\d{4}-\d{2}-\d{2}/;
  if (iso.test(String(a)) && iso.test(String(b))) return new Date(a) - new Date(b);
  return String(a).localeCompare(String(b), undefined, { sensitivity: 'base', numeric: true });
}

export function sortRows(rows, col, dir) {
  if (!col || !dir) return rows;
  const sign = dir === 'desc' ? -1 : 1;
  return [...rows].sort((x, y) => {
    const c = compareValues(x[col], y[col]);
    // Empty values stay at the end whichever way the column is sorted.
    const ex = x[col] === null || x[col] === undefined || x[col] === '';
    const ey = y[col] === null || y[col] === undefined || y[col] === '';
    if (ex !== ey) return ex ? 1 : -1;
    return sign * c;
  });
}

/**
 * The rows and columns to export: the table's current view when it is showing `data`, otherwise every
 * non-ID column of `data`. Headers are the on-screen names.
 */
export function exportView(view, data) {
  const usable = view && view.data === data && Array.isArray(view.columns) && view.columns.length;
  const columns = usable ? view.columns : availableColumns(data);
  const rows = usable ? view.rows : (data || []);
  return { columns, headers: columns.map(humanise), rows };
}

export function moveColumn(order, from, to) {
  if (from === to || from < 0 || to < 0 || from >= order.length || to >= order.length) return order;
  const next = [...order];
  const [c] = next.splice(from, 1);
  next.splice(to, 0, c);
  return next;
}

const readLayout = (key) => { try { const v = window.localStorage.getItem(STORE_PREFIX + key); return v ? JSON.parse(v) : null; } catch { return null; } };
const writeLayout = (key, v) => { try { window.localStorage.setItem(STORE_PREFIX + key, JSON.stringify(v)); } catch { /* storage unavailable */ } };
const clearLayout = (key) => { try { window.localStorage.removeItem(STORE_PREFIX + key); } catch { /* storage unavailable */ } };

export default function ReportTable({ data = [], columns = [], theme, onRowClick, title, renderCell, storageKey, t = {}, perPage = 15, viewRef }) {
  const dark = theme === 'dark';
  // Keyed by the column names, not the array: callers pass a new array on every render.
  const signature = availableColumns(data, columns).join('\u0001');
  const available = useMemo(() => (signature ? signature.split('\u0001') : []), [signature]);
  const key = storageKey ? `${storageKey}:${[...available].sort().join(',')}` : null;
  const [layout, setLayout] = useState(() => resolveLayout(available, key ? readLayout(key) : null));
  useEffect(() => { setLayout(resolveLayout(available, key ? readLayout(key) : null)); }, [available, key]);
  const save = (next) => { setLayout(next); if (key) writeLayout(key, next); };

  const [search, setSearch] = useState('');
  const [sort, setSort] = useState({ col: null, dir: null });
  const [page, setPage] = useState(1);
  const [menuOpen, setMenuOpen] = useState(false);
  const dragFrom = useRef(null);
  const menuRef = useRef(null);

  useEffect(() => {
    if (!menuOpen) return undefined;
    const close = (e) => { if (menuRef.current && !menuRef.current.contains(e.target)) setMenuOpen(false); };
    const esc = (e) => { if (e.key === 'Escape') setMenuOpen(false); };
    document.addEventListener('mousedown', close); document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', esc); };
  }, [menuOpen]);

  const visible = layout.order.filter((c) => !layout.hidden.includes(c));
  const q = search.trim().toLowerCase();
  const filtered = q ? data.filter((row) => visible.some((c) => String(row[c] ?? '').toLowerCase().includes(q))) : data;
  const sorted = sortRows(filtered, sort.col, sort.dir);
  // What is on screen, for the exports: visible columns in order, rows searched and sorted (all pages).
  if (viewRef) viewRef.current = { columns: visible, rows: sorted, data };
  const pages = Math.max(1, Math.ceil(sorted.length / perPage));
  const current = Math.min(page, pages);
  const paged = sorted.slice((current - 1) * perPage, current * perPage);

  const cycleSort = (col) => {
    setSort((s) => (s.col !== col ? { col, dir: 'asc' } : s.dir === 'asc' ? { col, dir: 'desc' } : { col: null, dir: null }));
    setPage(1);
  };
  const toggleHidden = (col) => {
    const hidden = layout.hidden.includes(col) ? layout.hidden.filter((c) => c !== col) : [...layout.hidden, col];
    if (layout.order.every((c) => hidden.includes(c))) return; // keep at least one column
    save({ ...layout, hidden });
  };
  const move = (col, delta) => {
    const i = layout.order.indexOf(col);
    save({ ...layout, order: moveColumn(layout.order, i, i + delta) });
  };
  const dropOn = (col) => {
    const from = layout.order.indexOf(dragFrom.current);
    const to = layout.order.indexOf(col);
    dragFrom.current = null;
    if (from >= 0 && to >= 0) save({ ...layout, order: moveColumn(layout.order, from, to) });
  };
  const reset = () => { if (key) clearLayout(key); setLayout(resolveLayout(available, null)); setSort({ col: null, dir: null }); };

  const muted = dark ? 'text-slate-400' : 'text-gray-500';
  const btn = `flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-sm ${dark ? 'border-slate-700 text-slate-300 hover:bg-slate-800' : 'border-gray-300 text-gray-700 hover:bg-gray-50'}`;
  const cell = renderCell || ((row, col) => (row[col] === null || row[col] === undefined ? '—' : String(row[col])));

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        {title && <h4 className={`text-sm font-semibold ${dark ? 'text-white' : 'text-gray-900'}`}>{title}</h4>}
        <div className="flex flex-wrap items-center gap-2">
          <div className={`flex items-center gap-2 px-3 py-1.5 rounded-lg border ${dark ? 'bg-slate-800/60 border-slate-700' : 'bg-gray-50 border-gray-300'}`}>
            <Search className={`w-4 h-4 ${muted}`} aria-hidden="true" />
            <input value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} aria-label={t.reportsViewSearchRecords || 'Search records'}
              placeholder={t.reportsViewSearchRecords || 'Search records...'}
              className={`bg-transparent text-sm outline-none w-40 ${dark ? 'text-white placeholder-slate-500' : 'text-gray-900 placeholder-gray-400'}`} />
          </div>
          <div className="relative" ref={menuRef}>
            <button type="button" className={btn} onClick={() => setMenuOpen((o) => !o)} aria-expanded={menuOpen} aria-haspopup="true">
              <SlidersHorizontal className="w-4 h-4" aria-hidden="true" /> {t.reportsViewColumns || 'Columns'}
              <span className={`text-xs ${muted}`}>{visible.length}/{layout.order.length}</span>
            </button>
            {menuOpen && (
              <div role="dialog" aria-label={t.reportsViewColumns || 'Columns'}
                className={`absolute right-0 z-30 mt-1 w-72 max-h-80 overflow-y-auto rounded-xl border p-2 shadow-xl ${dark ? 'bg-slate-900 border-slate-700' : 'bg-white border-gray-200'}`}>
                <p className={`px-2 pb-2 text-xs ${muted}`}>{t.reportsViewColumnsHelp || 'Tick to show. Use the arrows, or drag a column header, to change the order.'}</p>
                <ul>
                  {layout.order.map((col, i) => (
                    <li key={col} className={`flex items-center gap-2 rounded-lg px-2 py-1 ${dark ? 'hover:bg-slate-800' : 'hover:bg-gray-50'}`}>
                      <input id={`col-${col}`} type="checkbox" checked={!layout.hidden.includes(col)} onChange={() => toggleHidden(col)} />
                      <label htmlFor={`col-${col}`} className={`flex-1 truncate text-sm ${dark ? 'text-slate-200' : 'text-gray-800'}`}>{humanise(col)}</label>
                      <button type="button" onClick={() => move(col, -1)} disabled={i === 0} aria-label={`Move ${humanise(col)} up`} className={`p-1 rounded disabled:opacity-30 ${muted}`}><ArrowUp className="w-3.5 h-3.5" /></button>
                      <button type="button" onClick={() => move(col, 1)} disabled={i === layout.order.length - 1} aria-label={`Move ${humanise(col)} down`} className={`p-1 rounded disabled:opacity-30 ${muted}`}><ArrowDown className="w-3.5 h-3.5" /></button>
                    </li>
                  ))}
                </ul>
                <button type="button" onClick={reset} className={`mt-2 flex w-full items-center justify-center gap-1.5 rounded-lg px-2 py-1.5 text-sm ${dark ? 'text-slate-300 hover:bg-slate-800' : 'text-gray-700 hover:bg-gray-100'}`}>
                  <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" /> {t.reportsViewResetColumns || 'Reset columns'}
                </button>
              </div>
            )}
          </div>
          <span className={`text-xs ${muted}`}>{(t.reportsViewCountRecords || '{count} records').replace('{count}', filtered.length)}</span>
        </div>
      </div>
      <div className="overflow-x-auto rounded-xl border" style={{ borderColor: dark ? '#334155' : '#e2e8f0' }}>
        <table className="w-full text-sm">
          <thead>
            <tr className={dark ? 'bg-slate-800' : 'bg-gray-50'}>
              {visible.map((col) => {
                const dir = sort.col === col ? sort.dir : null;
                return (
                  <th key={col} scope="col" draggable
                    aria-sort={dir === 'asc' ? 'ascending' : dir === 'desc' ? 'descending' : 'none'}
                    onDragStart={(e) => { dragFrom.current = col; try { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', col); } catch { /* jsdom */ } }}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={(e) => { e.preventDefault(); dropOn(col); }}
                    className={`px-2 py-3 text-left text-xs font-semibold uppercase tracking-wider whitespace-nowrap ${muted}`}>
                    <span className="flex items-center gap-1">
                      <GripVertical className="w-3 h-3 cursor-grab opacity-50" aria-hidden="true" />
                      <button type="button" onClick={() => cycleSort(col)} className={`flex items-center gap-1 uppercase ${dark ? 'hover:text-slate-200' : 'hover:text-gray-800'}`}
                        title={t.reportsViewSortHint || 'Sort'}>
                        {humanise(col)}
                        {dir === 'asc' ? <ChevronUp className="w-3 h-3" /> : dir === 'desc' ? <ChevronDown className="w-3 h-3" /> : <ChevronsUpDown className="w-3 h-3 opacity-40" />}
                      </button>
                    </span>
                  </th>
                );
              })}
              {onRowClick && <th scope="col" className="px-4 py-3"><span className="sr-only">{t.reportsViewRecordDetails || 'Record details'}</span></th>}
            </tr>
          </thead>
          <tbody>
            {paged.length === 0
              ? <tr><td colSpan={visible.length + 1} className={`px-4 py-8 text-center text-sm ${muted}`}>{t.reportsViewNoData || 'No data'}</td></tr>
              : paged.map((row, i) => (
                <tr key={i} onClick={() => onRowClick && onRowClick(row)}
                  onKeyDown={(e) => { if (onRowClick && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); onRowClick(row); } }}
                  tabIndex={onRowClick ? 0 : undefined}
                  className={`border-t transition-colors ${dark ? 'border-slate-700 hover:bg-slate-700/40' : 'border-gray-100 hover:bg-gray-50'} ${onRowClick ? 'cursor-pointer' : ''}`}>
                  {visible.map((col) => (
                    <td key={col} className={`px-4 py-2.5 whitespace-nowrap ${dark ? 'text-slate-300' : 'text-gray-700'}`}>{cell(row, col)}</td>
                  ))}
                  {onRowClick && <td className="px-4 py-2.5"><Eye className={`w-4 h-4 ${dark ? 'text-slate-500' : 'text-gray-400'}`} aria-hidden="true" /></td>}
                </tr>
              ))}
          </tbody>
        </table>
      </div>
      {pages > 1 && (
        <div className="flex items-center justify-between">
          <p className={`text-xs ${muted}`}>{(t.auditPageOf || 'Page {page} of {pages}').replace('{page}', current).replace('{pages}', pages)}</p>
          <div className="flex gap-1">
            <button type="button" onClick={() => setPage(Math.max(1, current - 1))} disabled={current === 1} className={`${btn} text-xs disabled:opacity-40`}>{t.reportsViewPrev || 'Prev'}</button>
            {Array.from({ length: Math.min(5, pages) }, (_, i) => {
              const pg = Math.max(1, Math.min(pages - 4, current - 2)) + i;
              return (
                <button type="button" key={pg} onClick={() => setPage(pg)}
                  className={`px-3 py-1 rounded-lg text-xs border ${current === pg ? 'bg-blue-600 border-blue-500 text-white' : dark ? 'border-slate-700 text-slate-400 hover:bg-slate-800' : 'border-gray-300 text-gray-600 hover:bg-gray-50'}`}>{pg}</button>
              );
            })}
            <button type="button" onClick={() => setPage(Math.min(pages, current + 1))} disabled={current === pages} className={`${btn} text-xs disabled:opacity-40`}>{t.next || 'Next'}</button>
          </div>
        </div>
      )}
    </div>
  );
}
