import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Loader2, Receipt, Trash2, Check, FileText } from 'lucide-react';
import { cj } from './clinicalApi';
import MedicalCodeMultiSelect from '../forms/MedicalCodeMultiSelect';

// Planned and completed treatment can take several CDT codes on one tooth at once (e.g. a root
// canal, core build-up and crown planned together); each code is still saved as its own chart
// entry, so it keeps its own fee, can be marked done on its own and invoices as its own line.
// A condition or existing work describes the tooth's state, which is one code at most.
const MULTI_CODE_TYPES = ['planned', 'completed'];

/** Payer frequency / limitation guidance for one CDT code, or null. */
const Guidance = ({ code, muted }) => {
  if (!code) return null;
  const rule = (code.payer_rules || [])[0];
  return (
    <span className={`block mt-1 text-xs ${muted}`} data-testid="cdt-guidance">
      {code.description}
      {rule && (rule.frequency || rule.limitations) ? <><br /><strong>{rule.source}:</strong> {rule.frequency || ''}{rule.frequency && rule.limitations ? ' — ' : ''}{rule.limitations ? `${rule.limitations.slice(0, 260)}${rule.limitations.length > 260 ? '…' : ''}` : ''}</> : null}
    </span>
  );
};

// Colour of a tooth by what is charted on it.
const STATE_STYLE = {
  caries: 'bg-red-600 text-white', fracture: 'bg-red-600 text-white', periapical_lesion: 'bg-red-600 text-white',
  missing: 'bg-gray-500 text-white line-through', extraction: 'bg-gray-500 text-white',
  filling: 'bg-blue-600 text-white', crown: 'bg-indigo-600 text-white', root_canal: 'bg-purple-600 text-white',
  implant: 'bg-teal-700 text-white', bridge_pontic: 'bg-indigo-600 text-white', bridge_abutment: 'bg-indigo-600 text-white',
  veneer: 'bg-sky-700 text-white', sealant: 'bg-emerald-700 text-white',
};
const UPPER = ['18', '17', '16', '15', '14', '13', '12', '11', '21', '22', '23', '24', '25', '26', '27', '28'];
const LOWER = ['48', '47', '46', '45', '44', '43', '42', '41', '31', '32', '33', '34', '35', '36', '37', '38'];
const UPPER_P = ['55', '54', '53', '52', '51', '61', '62', '63', '64', '65'];
const LOWER_P = ['85', '84', '83', '82', '81', '71', '72', '73', '74', '75'];

/** Tooth chart (FDI, Universal shown alongside) with conditions, treatment plan and CDT-coded procedures. */
const DentalChartPanel = ({ patientId, theme, addNotification }) => {
  const dark = theme === 'dark';
  const muted = dark ? 'text-slate-400' : 'text-gray-600';
  const card = `rounded-xl border p-4 ${dark ? 'bg-slate-800/60 border-slate-700' : 'bg-white border-gray-200'}`;
  const input = `px-3 py-2 rounded-lg border text-sm ${dark ? 'bg-slate-900 border-slate-600 text-white' : 'bg-white border-gray-300 text-gray-900'}`;
  const [meta, setMeta] = useState(null);
  const [chart, setChart] = useState(null);
  const [primary, setPrimary] = useState(false);
  const [tooth, setTooth] = useState(null);
  const [form, setForm] = useState({ entry_type: 'condition', condition: 'caries', surfaces: [], cdt_code: '', fee: '', notes: '' });
  const [codes, setCodes] = useState([]);
  const [busy, setBusy] = useState(false);
  const [pick, setPick] = useState([]);
  const [multiCodes, setMultiCodes] = useState([]);   // [{ code, description, type: 'CDT', payer_rules }]
  const [codeFees, setCodeFees] = useState({});       // code -> fee, for multiCodes
  const multi = MULTI_CODE_TYPES.includes(form.entry_type);
  // MedicalCodeMultiSelect searches through `api.searchMedicalCodes`; the dental chart's own
  // CDT list (with payer rules) answers it here.
  const cdtApi = useMemo(() => ({
    searchMedicalCodes: (q) => cj(`/dental-chart/codes?q=${encodeURIComponent(q)}`).then((rows) => (rows || []).map((r) => ({ ...r, type: 'CDT' }))),
  }), []);

  const load = useCallback(() => cj(`/dental-chart/patients/${patientId}`).then(setChart).catch((e) => addNotification?.('alert', e.message)), [patientId, addNotification]);
  useEffect(() => { cj('/dental-chart/meta').then(setMeta).catch(() => {}); load(); }, [load]);
  useEffect(() => {
    const q = form.cdt_code.trim();
    const h = setTimeout(() => cj(`/dental-chart/codes?q=${encodeURIComponent(q)}`).then(setCodes).catch(() => {}), 200);
    return () => clearTimeout(h);
  }, [form.cdt_code]);

  const universal = useMemo(() => Object.fromEntries(meta ? [...meta.permanent, ...meta.primary].map((x) => [x.fdi, x.universal]) : []), [meta]);
  const state = useMemo(() => Object.fromEntries((chart?.teeth || []).map((t) => [t.tooth, t])), [chart]);

  const save = async () => {
    setBusy(true);
    const base = { tooth, surfaces: form.surfaces, entry_type: form.entry_type, condition: form.condition || null, notes: form.notes || null };
    // One entry per code when several are picked; otherwise one entry as before.
    const entries = multi && multiCodes.length
      ? multiCodes.map((c) => ({ ...base, cdt_code: c.code, fee: codeFees[c.code] ?? '' }))
      : [{ ...base, cdt_code: (multi ? '' : form.cdt_code.trim()) || null, fee: form.fee }];
    let saved = 0;
    try {
      for (const body of entries) {
        await cj(`/dental-chart/patients/${patientId}`, { method: 'POST', body });
        saved += 1;
      }
      setForm({ ...form, cdt_code: '', fee: '', notes: '', surfaces: [] });
      setMultiCodes([]);
      setCodeFees({});
      addNotification?.('success', entries.length > 1 ? `Tooth ${tooth}: ${entries.length} procedures charted.` : `Tooth ${tooth} charted.`);
    } catch (e) {
      // Codes already saved are not re-sent: keep only the ones still to do.
      if (saved) setMultiCodes((list) => list.slice(saved));
      addNotification?.('alert', saved ? `${saved} of ${entries.length} charted; ${e.message}` : e.message);
    } finally {
      setBusy(false);
      if (saved) load();
    }
  };
  const complete = async (id) => { try { await cj(`/dental-chart/entries/${id}`, { method: 'PUT', body: { entry_type: 'completed' } }); load(); } catch (e) { addNotification?.('alert', e.message); } };
  const remove = async (id) => { if (!window.confirm('Remove this chart entry? It is kept in the record as removed.')) return; try { await cj(`/dental-chart/entries/${id}`, { method: 'DELETE' }); load(); } catch (e) { addNotification?.('alert', e.message); } };
  const invoice = async () => {
    try {
      const out = await cj(`/dental-chart/patients/${patientId}/invoice`, { method: 'POST', body: { entry_ids: pick } });
      setPick([]);
      addNotification?.('success', `Draft invoice ${out.invoiceNumber} created — review and send it under Billing → Invoices.`);
    } catch (e) { addNotification?.('alert', e.message); }
  };

  // Dental claim (837D): saved as a claim under Billing → Claims, and the file is downloaded
  // for upload to the clearinghouse. Missing practice/patient/payer details come back as a list.
  const claim = async () => {
    try {
      const out = await cj(`/dental-chart/patients/${patientId}/claim-837d`, { method: 'POST', body: { entry_ids: pick } });
      const url = URL.createObjectURL(new Blob([out.ediContent], { type: 'text/plain' }));
      const a = document.createElement('a'); a.href = url; a.download = out.fileName; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setPick([]);
      addNotification?.('success', `Dental claim ${out.claimNumber} created and its 837D file downloaded — upload it to your clearinghouse. It is listed under Billing → Claims.`);
    } catch (e) { addNotification?.('alert', e.message); }
  };

  const Tooth = ({ fdi }) => {
    const s = state[fdi]?.state;
    const planned = (state[fdi]?.planned || []).length;
    const cls = s ? (STATE_STYLE[s.condition] || 'bg-blue-600 text-white') : dark ? 'bg-slate-700 text-slate-200' : 'bg-gray-100 text-gray-800';
    return (
      <button type="button" onClick={() => setTooth(fdi)} aria-pressed={tooth === fdi}
        title={`Tooth ${fdi} (Universal ${universal[fdi] || '?'})${s ? ` — ${meta?.conditions[s.condition] || s.condition}` : ''}${planned ? ` · ${planned} planned` : ''}`}
        className={`relative w-9 h-11 rounded-md text-[11px] font-medium flex flex-col items-center justify-center border ${cls} ${tooth === fdi ? 'ring-2 ring-cyan-500' : ''} ${dark ? 'border-slate-600' : 'border-gray-300'}`}>
        <span>{fdi}</span><span className="opacity-70 text-[9px]">{universal[fdi]}</span>
        {planned ? <span className="absolute -top-1 -right-1 w-3 h-3 rounded-full bg-amber-500" aria-label="treatment planned" /> : null}
      </button>
    );
  };
  const Row = ({ teeth }) => <div className="flex gap-1 justify-center flex-wrap">{teeth.map((t) => <Tooth key={t} fdi={t} />)}</div>;

  if (!meta || !chart) return <div className={muted}><Loader2 className="w-4 h-4 inline animate-spin" /> Loading the dental chart…</div>;
  const completed = chart.entries.filter((e) => e.entry_type === 'completed');
  return (
    <div className="space-y-4" data-testid="dental-chart">
      <div className={card}>
        <div className="flex items-center justify-between mb-3">
          <h3 className="font-semibold">Dental chart <span className={`text-xs font-normal ${muted}`}>FDI numbers, Universal below</span></h3>
          <label className="text-sm flex items-center gap-2"><input type="checkbox" checked={primary} onChange={(e) => setPrimary(e.target.checked)} /> Primary teeth</label>
        </div>
        <div className="space-y-2">
          <p className={`text-xs ${muted}`}>Upper — patient's right on the left</p>
          <Row teeth={primary ? UPPER_P : UPPER} />
          <div className={`border-t ${dark ? 'border-slate-700' : 'border-gray-200'}`} />
          <Row teeth={primary ? LOWER_P : LOWER} />
          <p className={`text-xs ${muted}`}>Lower</p>
        </div>
        <div className={`mt-3 flex flex-wrap gap-3 text-xs ${muted}`}>
          <span><span className="inline-block w-3 h-3 rounded bg-red-500 align-middle mr-1" />Caries / fracture</span>
          <span><span className="inline-block w-3 h-3 rounded bg-blue-500 align-middle mr-1" />Restoration</span>
          <span><span className="inline-block w-3 h-3 rounded bg-gray-400 align-middle mr-1" />Missing</span>
          <span><span className="inline-block w-3 h-3 rounded-full bg-amber-500 align-middle mr-1" />Treatment planned</span>
        </div>
      </div>

      {tooth && (
        <div className={card}>
          <h3 className="font-semibold mb-3">Tooth {tooth} <span className={`text-sm font-normal ${muted}`}>(Universal {universal[tooth]})</span></h3>
          <div className="grid gap-3 md:grid-cols-2">
            <label className="text-sm">Type
              <select className={`${input} w-full mt-1`} value={form.entry_type} onChange={(e) => setForm({ ...form, entry_type: e.target.value })}>
                <option value="condition">Condition found</option><option value="existing">Existing work</option>
                <option value="planned">Planned treatment</option><option value="completed">Treatment done today</option>
              </select>
            </label>
            <label className="text-sm">Condition / work
              <select className={`${input} w-full mt-1`} value={form.condition} onChange={(e) => setForm({ ...form, condition: e.target.value })}>
                <option value="">—</option>
                {Object.entries(meta.conditions).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </label>
            <fieldset className="text-sm"><legend>Surfaces</legend>
              <div className="flex gap-1 mt-1">
                {meta.surfaces.map((s) => {
                  const on = form.surfaces.includes(s);
                  return <button key={s} type="button" aria-pressed={on} onClick={() => setForm({ ...form, surfaces: on ? form.surfaces.filter((x) => x !== s) : [...form.surfaces, s] })}
                    className={`w-8 h-8 rounded border text-xs ${on ? 'bg-cyan-700 text-white border-cyan-600' : dark ? 'border-slate-600' : 'border-gray-300'}`}>{s}</button>;
                })}
              </div>
              <span className={`text-xs ${muted}`}>Mesial, Occlusal, Distal, Buccal, Lingual, Incisal</span>
            </fieldset>
            {multi ? (
              <div className="text-sm md:col-span-2" data-testid="cdt-multi">
                <MedicalCodeMultiSelect
                  theme={theme}
                  api={cdtApi}
                  value={multiCodes}
                  onChange={(list) => setMultiCodes(list.map((c) => ({ ...c, type: 'CDT' })))}
                  codeType="cdt"
                  label="CDT codes"
                  placeholder="Search CDT codes by code or description, e.g. D2391"
                />
                {multiCodes.length > 0 && (
                  <ul className="mt-2 space-y-2">
                    {multiCodes.map((c) => (
                      <li key={c.code} className={`rounded-lg border p-2 ${dark ? 'border-slate-700' : 'border-gray-200'}`}>
                        <div className="flex items-center gap-2">
                          <span className="font-medium">{c.code}</span>
                          <label className="ml-auto flex items-center gap-1 text-xs">Fee
                            <input type="number" min="0" step="0.01" aria-label={`Fee for ${c.code}`} className={`${input} w-28`}
                              value={codeFees[c.code] ?? ''} onChange={(e) => setCodeFees({ ...codeFees, [c.code]: e.target.value })} />
                          </label>
                        </div>
                        <Guidance code={c} muted={muted} />
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ) : (
              <label className="text-sm">CDT code
                <input className={`${input} w-full mt-1`} list="cdt-codes" value={form.cdt_code} onChange={(e) => setForm({ ...form, cdt_code: e.target.value.toUpperCase().split(' ')[0] })} placeholder="e.g. D2391" />
                <datalist id="cdt-codes">{codes.map((c) => <option key={c.code} value={c.code}>{c.description}</option>)}</datalist>
                <Guidance code={codes.find((x) => x.code === form.cdt_code.trim())} muted={muted} />
              </label>
            )}
            {!(multi && multiCodes.length) && (
              <label className="text-sm">Fee<input type="number" min="0" step="0.01" className={`${input} w-full mt-1`} value={form.fee} onChange={(e) => setForm({ ...form, fee: e.target.value })} /></label>
            )}
            <label className="text-sm">Notes<input className={`${input} w-full mt-1`} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></label>
          </div>
          <div className="mt-3 flex gap-2">
            <button type="button" onClick={save} disabled={busy} className="px-4 py-2 rounded-lg bg-cyan-700 text-white text-sm disabled:opacity-60">{busy ? 'Saving…' : 'Add to chart'}</button>
            <button type="button" onClick={() => setTooth(null)} className={`px-4 py-2 rounded-lg border text-sm ${dark ? 'border-slate-600' : 'border-gray-300'}`}>Close</button>
          </div>
          <ul className="mt-4 divide-y divide-gray-200/30 text-sm">
            {chart.entries.filter((e) => e.tooth === tooth).map((e) => (
              <li key={e.id} className="py-2 flex justify-between gap-3">
                <span><strong className="capitalize">{e.entry_type}</strong> · {meta.conditions[e.condition] || e.condition || ''} {e.surfaces.length ? `(${e.surfaces.join('')})` : ''} {e.cdt_code ? `· ${e.cdt_code} ${e.description || ''}` : ''}</span>
                <span className={muted}>{String(e.performed_on || e.created_at).slice(0, 10)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className={card}>
        <h3 className="font-semibold mb-2">Treatment plan</h3>
        {chart.treatmentPlan.length ? (
          <ul className="divide-y divide-gray-200/30 text-sm">
            {chart.treatmentPlan.map((e) => (
              <li key={e.id} className="py-2 flex items-center justify-between gap-3">
                <span>Tooth {e.tooth} {e.surfaces.length ? `(${e.surfaces.join('')})` : ''} · {e.cdt_code || ''} {e.description || ''} {e.fee != null ? `· ${Number(e.fee).toFixed(2)}` : ''}</span>
                <span className="flex gap-1">
                  <button type="button" onClick={() => complete(e.id)} className="p-1.5 rounded hover:bg-emerald-500/10" title="Mark done"><Check className="w-4 h-4 text-emerald-600" /></button>
                  <button type="button" onClick={() => remove(e.id)} className="p-1.5 rounded hover:bg-red-500/10" title="Remove"><Trash2 className="w-4 h-4 text-red-500" /></button>
                </span>
              </li>
            ))}
          </ul>
        ) : <p className={`text-sm ${muted}`}>Nothing planned.</p>}
      </div>

      <div className={card}>
        <h3 className="font-semibold mb-2">Completed procedures</h3>
        {completed.length ? (
          <>
            <ul className="text-sm space-y-1">
              {completed.map((e) => (
                <li key={e.id}><label className="flex items-center gap-2">
                  <input type="checkbox" checked={pick.includes(e.id)} onChange={(ev) => setPick(ev.target.checked ? [...pick, e.id] : pick.filter((x) => x !== e.id))} />
                  {String(e.performed_on).slice(0, 10)} · tooth {e.tooth} · {e.cdt_code || '—'} {e.description || ''} {e.fee != null ? `· ${Number(e.fee).toFixed(2)}` : ''}
                </label></li>
              ))}
            </ul>
            <button type="button" disabled={!pick.length} onClick={invoice} className="mt-3 inline-flex items-center gap-1 px-3 py-2 rounded-lg bg-blue-600 text-white text-sm disabled:opacity-50"><Receipt className="w-4 h-4" /> Invoice selected</button>
            <button type="button" disabled={!pick.length} onClick={claim} data-testid="dental-claim-837d" title="Insurance claim file (X12 837D) for the selected procedures"
              className={`mt-3 ml-2 inline-flex items-center gap-1 px-3 py-2 rounded-lg border text-sm disabled:opacity-50 ${dark ? 'border-slate-600 text-white' : 'border-gray-300 text-gray-800'}`}><FileText className="w-4 h-4" /> Dental claim (837D)</button>
          </>
        ) : <p className={`text-sm ${muted}`}>No procedures recorded yet.</p>}
      </div>
    </div>
  );
};

export default DentalChartPanel;
