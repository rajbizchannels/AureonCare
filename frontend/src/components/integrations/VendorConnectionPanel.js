/**
 * One panel per vendor group (constants/adminConstants VENDOR_GROUPS): a dropdown picks the
 * vendor, and only that vendor's fields are shown. Each vendor has an environment switch and
 * Save, Test connection and Enable/disable buttons. A saved secret shows as "•••• saved" with a
 * Replace action. The server never returns it, and a blank secret on save keeps the stored one.
 *
 * In a `single` group (the clearinghouse), switching a vendor on makes it THE clearinghouse:
 * the server switches the others off.
 */
import React, { useEffect, useMemo, useState } from 'react';
import PropTypes from 'prop-types';
import { Save, PlugZap, Power } from 'lucide-react';
import api from '../../api/apiService';
import InfoTip from '../common/InfoTip';
import { getSetupTip } from '../../constants/integrationSetupTips';

const rowSettings = (row) => (row && row.settings && typeof row.settings === 'object' ? row.settings : {});

/** Stored value of a non-secret field, from its column or the settings JSON. */
const storedValue = (row, f) => {
  if (!row) return '';
  const v = f.where === 'settings' ? rowSettings(row)[f.name] : row[f.name];
  return v === null || v === undefined ? '' : String(v);
};
const secretSaved = (row, f) => Boolean(row && (row[`has_${f.name}`] || rowSettings(row)[`has_${f.name}`]));

/** Every required field is present (secrets: saved on the server). */
export function isVendorConfigured(row, def) {
  if (!row || !def) return false;
  return def.fields.every((f) => f.optional || (f.kind === 'secret' ? secretSaved(row, f) : storedValue(row, f).trim() !== ''));
}

const initialForm = (row, def) => {
  const form = { sandbox_mode: row ? row.sandbox_mode !== false : true };
  for (const f of def.fields) form[f.name] = f.kind === 'secret' ? '' : storedValue(row, f);
  return form;
};

function VendorConnectionPanel({ groupKey, group, rows, onChanged, theme, notify = () => {} }) {
  const dark = theme === 'dark';
  const types = Object.keys(group.vendors);
  const rowOf = (type) => rows.find((r) => r.vendor_type === type) || null;

  const preferred = useMemo(() => {
    const on = types.find((t) => rowOf(t) && rowOf(t).is_enabled);
    const configured = types.find((t) => isVendorConfigured(rowOf(t), group.vendors[t]));
    return on || configured || types[0];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [selected, setSelected] = useState(preferred);
  const def = group.vendors[selected];
  const row = rowOf(selected);
  const [form, setForm] = useState(() => initialForm(row, def));
  const [replacing, setReplacing] = useState({});
  const [busy, setBusy] = useState('');
  const [result, setResult] = useState(null);

  // Reset the form when the vendor changes or its stored row changes (after a save).
  const rowStamp = JSON.stringify(row || {});
  useEffect(() => {
    setForm(initialForm(row, def));
    setReplacing({});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected, rowStamp]);
  useEffect(() => { setResult(null); }, [selected]);

  const configured = isVendorConfigured(row, def);
  const enabled = Boolean(row && row.is_enabled);
  const inUse = group.single ? types.find((t) => rowOf(t) && rowOf(t).is_enabled) : null;

  const text = dark ? 'text-slate-300' : 'text-gray-700';
  const muted = dark ? 'text-slate-400' : 'text-gray-500';
  const field = `px-3 py-2 rounded text-sm border focus:outline-none focus:ring-2 focus:ring-indigo-500 ${
    dark ? 'bg-slate-900 text-white border-slate-700' : 'bg-white text-gray-900 border-gray-300'}`;
  const input = `w-full ${field}`;
  const btn2 = `px-3 py-2 rounded-lg text-sm font-medium flex items-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed ${
    dark ? 'bg-slate-700 hover:bg-slate-600 text-white' : 'bg-gray-200 hover:bg-gray-300 text-gray-900'}`;
  const idFor = (name) => `${groupKey}-${selected}-${name}`;

  const buildPayload = () => {
    const body = { sandbox_mode: form.sandbox_mode };
    const settings = {};
    for (const f of def.fields) {
      let v = form[f.name];
      if (f.kind === 'secret') {
        if (secretSaved(row, f) && !replacing[f.name]) continue;
        if (!v) continue;
      } else {
        v = String(v || '').trim();
        if (f.kind === 'number') v = v === '' ? '' : Number(v);
      }
      if (f.where === 'settings') settings[f.name] = v; else body[f.name] = v;
    }
    if (Object.keys(settings).length) body.settings = settings;
    return body;
  };

  const run = async (what, fn) => {
    setBusy(what);
    try { await fn(); } finally { setBusy(''); }
  };

  const save = () => run('save', async () => {
    try {
      await api.saveVendorIntegrationSettings(selected, buildPayload());
      setResult(null);
      notify('success', `${def.label} settings saved`);
      await onChanged();
    } catch (err) {
      setResult({ success: false, message: err.message });
    }
  });

  const test = () => run('test', async () => {
    try {
      const r = await api.testVendorIntegration(selected);
      setResult({ success: Boolean(r && r.success), message: (r && (r.message || r.error)) || 'No answer' });
    } catch (err) {
      setResult({ success: false, message: err.message });
    }
    await onChanged();
  });

  const toggle = () => run('toggle', async () => {
    try {
      await api.toggleVendorIntegration(selected, !enabled);
      await onChanged();
    } catch (err) {
      setResult({ success: false, message: err.message });
    }
  });

  const status = enabled ? ['Active', 'bg-green-500/20', dark ? 'text-green-300' : 'text-green-700']
    : configured ? ['Configured', 'bg-yellow-500/20', dark ? 'text-yellow-300' : 'text-yellow-800']
      : ['Not configured', 'bg-red-500/15', dark ? 'text-red-300' : 'text-red-700'];
  const [envOn, envOff] = def.envLabels || ['Sandbox', 'Production'];

  return (
    <section aria-labelledby={`${groupKey}-title`} className={`rounded-lg p-4 ${dark ? 'bg-slate-800/50' : 'bg-white/70'}`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h4 id={`${groupKey}-title`} className={`font-semibold ${dark ? 'text-white' : 'text-gray-900'}`}>{group.title}</h4>
          <p className={`text-xs mt-0.5 ${muted}`}>{group.description}</p>
        </div>
        {group.single && (
          <span className={`text-xs px-2 py-1 rounded ${inUse ? 'bg-green-500/20' : 'bg-gray-500/15'} ${inUse ? (dark ? 'text-green-300' : 'text-green-700') : muted}`}>
            {inUse ? `In use: ${group.vendors[inUse].label}` : 'None in use'}
          </span>
        )}
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <label htmlFor={`${groupKey}-vendor`} className={`text-sm font-medium ${text}`}>{group.single ? 'Vendor' : 'Connection'}</label>
        <select id={`${groupKey}-vendor`} value={selected} onChange={(e) => setSelected(e.target.value)}
          className={`${field} min-w-[12rem] max-w-full`}>
          {types.map((t) => {
            const r = rowOf(t);
            const suffix = r && r.is_enabled ? (group.single ? ' (in use)' : ' (on)') : '';
            return <option key={t} value={t}>{group.vendors[t].label}{suffix}</option>;
          })}
        </select>
        <InfoTip theme={theme} tip={getSetupTip(selected)} label={`How to set up ${def.label}`} />
        <span className={`text-xs px-2 py-1 rounded ${status[1]} ${status[2]}`}>{status[0]}</span>
      </div>
      {def.summary && <p className={`text-xs mt-2 ${muted}`}>{def.summary}</p>}

      <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-3">
        {def.fields.map((f) => {
          const saved = f.kind === 'secret' && secretSaved(row, f) && !replacing[f.name];
          return (
            <div key={f.name}>
              <label htmlFor={idFor(f.name)} className={`block text-xs font-medium mb-1 ${muted}`}>
                {f.label}{f.optional ? ' (optional)' : ''}
              </label>
              {saved ? (
                <div className="flex items-center gap-2">
                  <span id={idFor(f.name)} className={`flex-1 px-3 py-2 rounded text-sm border ${dark ? 'border-slate-700 text-slate-300' : 'border-gray-300 text-gray-700'}`}>•••• saved</span>
                  <button type="button" className={btn2} onClick={() => setReplacing((p) => ({ ...p, [f.name]: true }))}
                    aria-label={`Replace ${f.label.toLowerCase()}`}>Replace</button>
                </div>
              ) : (
                <input id={idFor(f.name)} className={input} autoComplete="off"
                  type={f.kind === 'secret' ? 'password' : f.kind === 'number' ? 'number' : 'text'}
                  value={form[f.name] || ''} placeholder={f.placeholder || ''}
                  onChange={(e) => setForm((p) => ({ ...p, [f.name]: e.target.value }))} />
              )}
            </div>
          );
        })}
      </div>

      <fieldset className="mt-3">
        <legend className={`text-xs font-medium mb-1 ${muted}`}>Environment</legend>
        <div className={`inline-flex rounded-lg border overflow-hidden ${dark ? 'border-slate-600' : 'border-gray-300'}`}>
          {[[true, envOn], [false, envOff]].map(([val, lbl]) => (
            <button key={lbl} type="button" aria-pressed={form.sandbox_mode === val}
              onClick={() => setForm((p) => ({ ...p, sandbox_mode: val }))}
              className={`px-3 py-1.5 text-sm ${form.sandbox_mode === val
                ? 'bg-indigo-500 text-white'
                : dark ? 'bg-slate-900 text-slate-300 hover:bg-slate-700' : 'bg-white text-gray-700 hover:bg-gray-100'}`}>
              {lbl}
            </button>
          ))}
        </div>
      </fieldset>

      <div className="mt-4 flex flex-wrap gap-2">
        <button type="button" onClick={save} disabled={Boolean(busy)}
          className="px-4 py-2 rounded-lg text-sm font-medium flex items-center gap-2 bg-indigo-500 hover:bg-indigo-600 text-white disabled:opacity-50">
          <Save className="w-4 h-4" />{busy === 'save' ? 'Saving...' : 'Save'}
        </button>
        <button type="button" onClick={test} disabled={Boolean(busy) || !row} className={btn2}
          title={!row ? 'Save first' : undefined}>
          <PlugZap className="w-4 h-4" />{busy === 'test' ? 'Testing...' : 'Test connection'}
        </button>
        <button type="button" onClick={toggle} disabled={Boolean(busy) || (!enabled && !configured)} className={btn2}
          title={!enabled && !configured ? 'Save the required details first' : undefined}>
          <Power className="w-4 h-4" />
          {enabled ? (group.single ? 'Stop using' : 'Disable') : (group.single ? 'Use as clearinghouse' : 'Enable')}
        </button>
      </div>
      {group.single && !enabled && inUse && inUse !== selected && (
        <p className={`text-xs mt-2 ${muted}`}>
          Using {def.label} switches {group.vendors[inUse].label} off.
        </p>
      )}

      {result && (
        <p role="status" className={`mt-3 text-sm px-3 py-2 rounded ${result.success
          ? (dark ? 'bg-green-500/10 text-green-300' : 'bg-green-50 text-green-800')
          : (dark ? 'bg-red-500/10 text-red-300' : 'bg-red-50 text-red-800')}`}>
          {result.message}
        </p>
      )}
      {!result && row && row.test_status && (
        <p className={`mt-2 text-xs ${row.test_status === 'success' ? (dark ? 'text-green-400' : 'text-green-700') : (dark ? 'text-red-400' : 'text-red-700')}`}>
          Last test {row.test_status === 'success' ? 'passed' : 'failed'}{row.test_message ? ` — ${row.test_message}` : ''}
        </p>
      )}
    </section>
  );
}

VendorConnectionPanel.propTypes = {
  groupKey: PropTypes.string.isRequired,
  group: PropTypes.object.isRequired,
  rows: PropTypes.array.isRequired,
  onChanged: PropTypes.func.isRequired,
  theme: PropTypes.string,
  notify: PropTypes.func,
};

export default VendorConnectionPanel;
