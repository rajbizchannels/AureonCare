import React, { useEffect, useState } from 'react';
import { Printer, Loader2 } from 'lucide-react';
import { cj, pdfBlob } from '../clinical/clinicalApi';
import { openPdf } from '../../utils/openPdf';

/**
 * Setting up printing onto pre-printed (red-ink) ADA claim forms: print the alignment page, hold
 * it over a blank form, and enter how far the crosses are off. Right and down are positive.
 */
const AdaPrintSetup = ({ theme, addNotification, canEdit = true }) => {
  const dark = theme === 'dark';
  const [open, setOpen] = useState(false);
  const [vals, setVals] = useState({ offsetXmm: 0, offsetYmm: 0, edition: '2019' });
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    cj('/claims/ada-print/settings').then(setVals).catch((e) => addNotification && addNotification('alert', e.message));
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const save = async () => {
    setBusy(true);
    try {
      setVals(await cj('/claims/ada-print/settings', { method: 'PUT', body: { offsetXmm: Number(vals.offsetXmm), offsetYmm: Number(vals.offsetYmm) } }));
      addNotification && addNotification('success', 'ADA print alignment saved');
    } catch (e) { addNotification && addNotification('alert', e.message); } finally { setBusy(false); }
  };
  const alignment = async () => {
    try { await openPdf(() => pdfBlob('/claims/ada-print/alignment.pdf'), 'ADA_alignment.pdf'); } catch (e) { addNotification && addNotification('alert', e.message); }
  };

  const input = `w-24 px-2 py-1 rounded border text-sm ${dark ? 'bg-slate-800 border-slate-600 text-white' : 'bg-white border-gray-300 text-gray-900'}`;
  const muted = dark ? 'text-slate-400' : 'text-gray-600';
  return (
    <div className="inline-block">
      <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open}
        className={`mt-2 ml-2 inline-flex items-center gap-1.5 px-3 py-1 rounded-full border text-sm ${dark ? 'border-slate-600 text-slate-300 hover:bg-slate-700' : 'border-gray-300 text-gray-700 hover:bg-gray-100'}`}>
        <Printer className="w-3.5 h-3.5" />ADA printing
      </button>
      {open ? (
        <div className={`mt-2 p-4 rounded-lg border text-sm space-y-3 ${dark ? 'border-slate-700 bg-slate-800/60 text-slate-200' : 'border-gray-200 bg-white text-gray-800'}`} data-testid="ada-print-setup">
          <p className={muted}>
            For payers that want the red-ink ADA form (ADA {vals.edition} edition). Load blank forms in the printer and print at 100 % (actual size), not “fit to page”.
            First print the alignment page on plain paper, hold it over a blank form against the light, and measure how far the crosses are from the start of their boxes.
          </p>
          <div className="flex flex-wrap items-end gap-3">
            <button type="button" onClick={alignment} className="px-3 py-1.5 rounded-lg text-sm font-medium bg-cyan-700 hover:bg-cyan-800 text-white">Print alignment page</button>
            <label className="flex flex-col text-xs">Right (mm)
              <input type="number" step="0.5" min="-15" max="15" className={input} value={vals.offsetXmm} disabled={!canEdit}
                onChange={(e) => setVals({ ...vals, offsetXmm: e.target.value })} />
            </label>
            <label className="flex flex-col text-xs">Down (mm)
              <input type="number" step="0.5" min="-15" max="15" className={input} value={vals.offsetYmm} disabled={!canEdit}
                onChange={(e) => setVals({ ...vals, offsetYmm: e.target.value })} />
            </label>
            {canEdit ? (
              <button type="button" onClick={save} disabled={busy} className={`px-3 py-1.5 rounded-lg text-sm border ${dark ? 'border-slate-600 hover:bg-slate-700' : 'border-gray-300 hover:bg-gray-100'} disabled:opacity-60`}>
                {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : 'Save'}
              </button>
            ) : null}
          </div>
          <p className={`text-xs ${muted}`}>Negative numbers move the print left or up. Print the alignment page again after saving to confirm.</p>
        </div>
      ) : null}
    </div>
  );
};

export default AdaPrintSetup;
