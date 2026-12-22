import React, { useCallback, useEffect, useState } from 'react';
import useWhatsAppAvailable, { whatsappKey } from '../hooks/useWhatsAppAvailable';
import { BellRing, Loader2, Mail, Plus, X, Check, Phone, ChevronDown, ChevronUp } from 'lucide-react';
import { cj } from '../components/clinical/clinicalApi';
import AIAssistButton from '../components/integrations/AIAssistButton';

/**
 * Scheduling ▸ Recalls: patients due back (e.g. six-monthly check-ups), and the rules that create
 * those recalls when a matching visit is completed. Backend: /api/recalls (services/recalls.js).
 */
const WINDOWS = [['overdue', 'Overdue'], ['30', 'Due in 30 days'], ['60', 'Due in 60 days'], ['all', 'All due']];
const STATUSES = [['due', 'Due'], ['booked', 'Booked'], ['done', 'Done'], ['dismissed', 'Dismissed'], ['all', 'All']];
const LEVEL = { high: 'bg-red-600 text-white', medium: 'bg-amber-700 text-white', low: 'bg-slate-500 text-white' };
const REBOOK = { likely: 'likely to rebook', uncertain: 'may need a nudge', unlikely: 'unlikely to rebook' };
const CHANNELS = [['phone', 'Phone'], ['whatsapp', 'WhatsApp'], ['email', 'Email'], ['sms', 'SMS'], ['letter', 'Letter'], ['in_person', 'In person']];
const OUTCOMES = [['booked', 'Booked an appointment'], ['call_back', 'Call back later'], ['left_message', 'Left a message'], ['no_answer', 'No answer'], ['declined', 'Declined (dismiss recall)'], ['wrong_number', 'Wrong number'], ['sent', 'Message sent']];

const RecallsView = ({ theme, addNotification, user }) => {
  const whatsappAvailable = useWhatsAppAvailable(whatsappKey(user));
  const dark = theme === 'dark';
  const text = dark ? 'text-white' : 'text-gray-900';
  const muted = dark ? 'text-slate-400' : 'text-gray-600';
  const card = `rounded-xl border p-4 ${dark ? 'bg-slate-800/60 border-slate-700' : 'bg-white border-gray-200'}`;
  const input = `px-3 py-2 text-sm border rounded-lg ${dark ? 'bg-slate-700 border-slate-600 text-white' : 'bg-white border-gray-300 text-gray-900'}`;
  const btn = 'inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-sm font-medium disabled:opacity-50';
  const isAdmin = user && user.role === 'admin';
  const [status, setStatus] = useState('due');
  const [win, setWin] = useState('30');
  const [sort, setSort] = useState('priority');
  const [level, setLevel] = useState('all');
  const [open, setOpen] = useState(null); // recall id with its contact panel open
  const [contact, setContact] = useState({ channel: 'phone', outcome: 'no_answer', note: '', call_back_on: '' });
  const [history, setHistory] = useState({});
  const [rows, setRows] = useState(null);
  const [rules, setRules] = useState([]);
  const [types, setTypes] = useState([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [showRule, setShowRule] = useState(false);
  const [rule, setRule] = useState({ name: '', appointment_type: '', interval_months: 6, interval_days: 0, remind_days_before: 14, notify_patient: true });

  const load = useCallback(async () => {
    try {
      const [r, rl] = await Promise.all([cj(`/recalls?status=${status}&window=${status === 'due' ? win : 'all'}&sort=${sort}`), cj('/recalls/rules')]);
      setRows(r); setRules(rl); setError('');
    } catch (e) { setError(e.message); }
  }, [status, win, sort]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { cj('/appointment-fees/types').then((t) => setTypes(t.map((x) => x.name))).catch(() => {}); }, []);

  const run = async (fn, ok) => { setBusy(true); try { const out = await fn(); if (ok) addNotification?.('success', typeof ok === 'function' ? ok(out) : ok); await load(); } catch (e) { addNotification?.('alert', e.message); } finally { setBusy(false); } };
  const remind = (r) => run(async () => { const out = await cj(`/recalls/${r.id}/remind`, { method: 'POST' }); if (!out.sent) throw new Error(out.reason || 'Not sent'); return out; }, `Reminder emailed to ${r.first_name}.`);
  const remindAll = () => run(() => cj('/recalls/remind-due', { method: 'POST' }), (o) => `${o.sent} reminder${o.sent === 1 ? '' : 's'} sent${o.skipped ? `, ${o.skipped} skipped (no email or email not set up)` : ''}.`);
  const setRecall = (r, body, msg) => run(() => cj(`/recalls/${r.id}`, { method: 'PATCH', body }), msg);
  const saveRule = (e) => { e.preventDefault(); run(async () => { await cj('/recalls/rules', { method: 'POST', body: { ...rule, interval_months: Number(rule.interval_months), interval_days: Number(rule.interval_days), remind_days_before: Number(rule.remind_days_before) } }); setShowRule(false); }, 'Recall rule saved.'); };
  const openContact = async (r) => {
    if (open === r.id) { setOpen(null); return; }
    setOpen(r.id); setContact({ channel: r.priority && r.priority.channel !== 'none' ? r.priority.channel : 'phone', outcome: 'no_answer', note: '', call_back_on: '' });
    try { const h = await cj(`/recalls/${r.id}/contacts`); setHistory((x) => ({ ...x, [r.id]: h })); } catch { /* history is optional */ }
  };
  const saveContact = (r) => run(async () => {
    await cj(`/recalls/${r.id}/contacts`, { method: 'POST', body: { ...contact, call_back_on: contact.call_back_on || undefined } });
    setOpen(null);
  }, 'Contact recorded.');
  const shown = (rows || []).filter((r) => level === 'all' || (r.priority && r.priority.level === level));
  const toggleRule = (r) => run(() => cj(`/recalls/rules/${r.id}`, { method: 'PUT', body: { is_active: !r.is_active } }), r.is_active ? 'Rule paused.' : 'Rule active.');

  return (
    <div className="space-y-4 max-w-6xl" data-testid="recalls">
      <div className="flex flex-wrap justify-between items-start gap-3">
        <div>
          <h1 className={`text-2xl font-bold flex items-center gap-2 ${text}`}><BellRing className="w-6 h-6 text-teal-500" /> Recalls</h1>
          <p className={`text-sm mt-1 ${muted}`}>Patients due back. A recall is created when a visit that matches a rule is completed, marked booked when they book, and reminded by email before it falls due.</p>
        </div>
        <button type="button" disabled={busy} onClick={remindAll} className={`${btn} bg-cyan-700 text-white`}><Mail className="w-4 h-4" /> Send due reminders</button>
      </div>
      {error ? <div className="rounded-lg border border-red-300 bg-red-50 text-red-800 p-3 text-sm">{error}</div> : null}

      <div className="flex flex-wrap gap-2">
        <select aria-label="Status" className={input} value={status} onChange={(e) => setStatus(e.target.value)}>{STATUSES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
        {status === 'due' && <select aria-label="When" className={input} value={win} onChange={(e) => setWin(e.target.value)}>{WINDOWS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>}
        {status === 'due' && <select aria-label="Order" className={input} value={sort} onChange={(e) => setSort(e.target.value)}><option value="priority">Contact first</option><option value="due">By due date</option></select>}
        {status === 'due' && <select aria-label="Priority" className={input} value={level} onChange={(e) => setLevel(e.target.value)}><option value="all">All priorities</option><option value="high">High priority</option><option value="medium">Medium</option><option value="low">Low</option></select>}
        {status === 'due' && <span className={`text-xs self-center ${muted}`}>Priority comes from how overdue the recall is, the patient's attendance and earlier recalls, and contact so far.</span>}
      </div>

      <div className={`${card} overflow-x-auto`}>
        {!rows ? <p className={muted}><Loader2 className="w-4 h-4 inline animate-spin" /> Loading…</p> : !shown.length ? <p className={`text-sm ${muted}`}>Nobody in this list.</p> : (
          <table className="w-full text-sm">
            <thead><tr className={muted}><th className="text-left font-normal py-1">Patient</th><th className="text-left font-normal">Priority</th><th className="text-left font-normal">Recall</th><th className="text-left font-normal">Due</th><th className="text-left font-normal">Contact</th><th className="text-left font-normal">Reminded</th><th /></tr></thead>
            <tbody>
              {shown.map((r) => (
                <React.Fragment key={r.id}>
                <tr className={`border-t ${dark ? 'border-slate-700 text-slate-200' : 'border-gray-100 text-gray-800'}`} data-testid="recall-row">
                  <td className="py-2">{r.first_name} {r.last_name}</td>
                  <td className="py-2">{r.priority ? (
                    <span title={r.priority.reasons.join(' · ')}>
                      <span className={`px-1.5 py-0.5 rounded text-xs font-medium ${LEVEL[r.priority.level]}`}>{r.priority.level}</span>
                      <span className={`block text-xs ${muted}`}>{REBOOK[r.priority.rebook]}{r.call_back_on ? ` · call back ${String(r.call_back_on).slice(0, 10)}` : ''}</span>
                    </span>) : <span className={muted}>—</span>}</td>
                  <td>{r.label}</td>
                  <td className={r.overdue ? 'text-red-500 font-medium' : ''}>{String(r.due_date).slice(0, 10)}{r.overdue ? ' · overdue' : ''}{r.status === 'booked' && r.booked_for ? ` · booked ${String(r.booked_for).slice(0, 10)}` : ''}</td>
                  <td className={muted}>{r.email || r.phone || '—'}</td>
                  <td className={muted}>{r.contact_count ? `${r.contact_count}× · ${String(r.last_contacted_at).slice(0, 10)}` : '—'}</td>
                  <td className="text-right whitespace-nowrap">
                    {r.status === 'due' && <button type="button" disabled={busy || !r.email} title={r.email ? 'Email a reminder' : 'No email address'} onClick={() => remind(r)} className={`${btn} text-cyan-600`}><Mail className="w-4 h-4" /> Remind</button>}
                    {r.status === 'due' && <button type="button" disabled={busy} onClick={() => openContact(r)} className={`${btn} text-cyan-600`} aria-expanded={open === r.id}><Phone className="w-4 h-4" /> Log contact {open === r.id ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}</button>}
                    {r.status === 'due' && <button type="button" disabled={busy} onClick={() => setRecall(r, { status: 'dismissed' }, 'Recall dismissed.')} className={`${btn} ${muted}`}><X className="w-4 h-4" /> Dismiss</button>}
                    {['dismissed', 'done'].includes(r.status) && <button type="button" disabled={busy} onClick={() => setRecall(r, { status: 'due' }, 'Recall reopened.')} className={`${btn} text-cyan-600`}><Check className="w-4 h-4" /> Reopen</button>}
                  </td>
                </tr>
                {open === r.id && (
                  <tr className={dark ? 'bg-slate-900/40' : 'bg-gray-50'}>
                    <td colSpan={7} className="p-3">
                      {r.priority && <p className={`text-xs mb-2 ${muted}`}>Why: {r.priority.reasons.join(' · ')}. Suggested channel: {r.priority.channel === 'none' ? 'no contact details' : r.priority.channel}.</p>}
                      <div className="flex flex-wrap gap-2 items-end">
                        <label className={`text-xs ${muted}`}>How<select className={`${input} block mt-1`} value={contact.channel} onChange={(e) => setContact({ ...contact, channel: e.target.value })}>{CHANNELS.filter(([v]) => v !== 'whatsapp' || whatsappAvailable).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
                        <label className={`text-xs ${muted}`}>Outcome<select className={`${input} block mt-1`} value={contact.outcome} onChange={(e) => setContact({ ...contact, outcome: e.target.value })}>{OUTCOMES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
                        {contact.outcome === 'call_back' && <label className={`text-xs ${muted}`}>Call back on<input type="date" className={`${input} block mt-1`} value={contact.call_back_on} onChange={(e) => setContact({ ...contact, call_back_on: e.target.value })} /></label>}
                        <label className={`text-xs ${muted} flex-1 min-w-[12rem]`}>Note<input className={`${input} block mt-1 w-full`} value={contact.note} onChange={(e) => setContact({ ...contact, note: e.target.value })} placeholder="e.g. prefers mornings" /></label>
                        <button type="button" disabled={busy} onClick={() => saveContact(r)} className={`${btn} bg-cyan-700 text-white`}>Save</button>
                        <AIAssistButton featureKey="recall_outreach" theme={theme} patientId={r.patient_id} entityType="recall" entityId={r.id}
                          label="AI outreach suggestion" getInput={() => r.ai_summary || r.label}
                          applyLabel="Use as note" onApply={(text) => setContact((c) => ({ ...c, note: String(text).slice(0, 2000) }))} />
                      </div>
                      {(history[r.id] || []).length > 0 && (
                        <ul className={`mt-2 text-xs space-y-0.5 ${muted}`}>
                          {history[r.id].map((h) => <li key={h.id}>{String(h.contacted_at).slice(0, 16).replace('T', ' ')} · {h.channel} · {h.outcome.replace('_', ' ')}{h.note ? ` · ${h.note}` : ''}{h.contacted_by_name ? ` · ${h.contacted_by_name}` : ''}</li>)}
                        </ul>
                      )}
                    </td>
                  </tr>
                )}
                </React.Fragment>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <div className={card}>
        <div className="flex justify-between items-center gap-2">
          <h2 className={`font-semibold ${text}`}>Recall rules</h2>
          {isAdmin && <button type="button" onClick={() => setShowRule(!showRule)} className={`${btn} bg-slate-600 text-white`}><Plus className="w-4 h-4" /> New rule</button>}
        </div>
        {showRule && (
          <form onSubmit={saveRule} className="mt-3 grid sm:grid-cols-3 gap-3 items-end" aria-label="New recall rule">
            <label className={`text-xs ${muted}`}>Name<input required className={`${input} w-full mt-1`} placeholder="Six-month check-up" value={rule.name} onChange={(e) => setRule({ ...rule, name: e.target.value })} /></label>
            <label className={`text-xs ${muted}`}>After this appointment type
              <select required className={`${input} w-full mt-1`} value={rule.appointment_type} onChange={(e) => setRule({ ...rule, appointment_type: e.target.value })}>
                <option value="">Choose…</option>{types.map((t) => <option key={t} value={t}>{t}</option>)}
              </select>
            </label>
            <div className="flex gap-2">
              <label className={`text-xs ${muted}`}>Months<input type="number" min="0" max="120" className={`${input} w-20 mt-1`} value={rule.interval_months} onChange={(e) => setRule({ ...rule, interval_months: e.target.value })} /></label>
              <label className={`text-xs ${muted}`}>+ days<input type="number" min="0" max="365" className={`${input} w-20 mt-1`} value={rule.interval_days} onChange={(e) => setRule({ ...rule, interval_days: e.target.value })} /></label>
            </div>
            <label className={`text-xs ${muted}`}>Remind (days before due)<input type="number" min="0" max="120" className={`${input} w-24 mt-1 block`} value={rule.remind_days_before} onChange={(e) => setRule({ ...rule, remind_days_before: e.target.value })} /></label>
            <label className={`flex items-center gap-2 text-sm ${text}`}><input type="checkbox" checked={rule.notify_patient} onChange={(e) => setRule({ ...rule, notify_patient: e.target.checked })} /> Email the patient automatically</label>
            <button type="submit" disabled={busy} className={`${btn} bg-cyan-700 text-white justify-center`}>Save rule</button>
          </form>
        )}
        <ul className="mt-3 space-y-1">
          {rules.map((r) => (
            <li key={r.id} className={`flex flex-wrap justify-between gap-2 text-sm ${r.is_active ? text : muted}`}>
              <span><strong>{r.name}</strong> — {r.interval_months ? `${r.interval_months} month${r.interval_months === 1 ? '' : 's'}` : ''}{r.interval_days ? ` ${r.interval_days} days` : ''} after “{r.appointment_type}”{r.notify_patient ? `, reminded ${r.remind_days_before} days before` : ', no automatic email'}{r.is_active ? '' : ' · paused'}</span>
              {isAdmin && <button type="button" onClick={() => toggleRule(r)} className={`${btn} py-0 text-cyan-600`}>{r.is_active ? 'Pause' : 'Activate'}</button>}
            </li>
          ))}
          {!rules.length && <li className={`text-sm ${muted}`}>No rules yet{isAdmin ? ' — add one, e.g. “Scale and polish” every 6 months.' : '.'}</li>}
        </ul>
      </div>
    </div>
  );
};

export default RecallsView;
