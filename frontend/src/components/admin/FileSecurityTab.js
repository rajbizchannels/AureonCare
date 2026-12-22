import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Ban, CheckCircle2, Clock, FileWarning, History, Loader2, RefreshCw, Search, ShieldAlert, ShieldCheck, SlidersHorizontal, X,
} from 'lucide-react';
import Toggle from '../Toggle';
import InfoTip from '../common/InfoTip';
import { cj } from '../clinical/clinicalApi';

/**
 * Settings → Security → File security.
 *
 * Every uploaded file is scanned inside AureonCare (nothing is sent to an outside service).
 * Suspicious files wait here for a person: release delivers the file where it was going,
 * block deletes it and refuses the same file for good. Every step is in the activity log.
 *
 * Who sees what comes from the permission catalog (Roles & Permissions → Security):
 * view, approve (release/block) and policy edit. Administrators always may.
 */

const TABS = [
  { id: 'quarantine', label: 'Quarantine', icon: ShieldAlert },
  { id: 'blocked', label: 'Blocked', icon: Ban },
  { id: 'activity', label: 'Activity log', icon: History },
  { id: 'policy', label: 'Policy', icon: SlidersHorizontal },
];

const AREA_LABEL = {
  messages: 'Secure messages',
  medical_records: 'Patient documents',
  images: 'Photos and imaging',
  data_import: 'Data imports',
};

const EVENT_LABEL = {
  uploaded: 'Uploaded',
  passed: 'Passed',
  cleaned: 'Cleaned',
  quarantined: 'Held',
  refused: 'Refused',
  released: 'Released',
  blocked: 'Blocked',
  rechecked: 'Re-checked',
  matched: 'Fingerprint match',
};

const FREQ_LABEL = { daily: 'Every day', every3days: 'Every 3 days', weekly: 'Every week', monthly: 'Every month' };

export const formatBytes = (n) => {
  if (n == null) return '—';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
};

const when = (v) => (v ? new Date(v).toLocaleString() : '—');

export default function FileSecurityTab({ theme, addNotification }) {
  const dark = theme === 'dark';
  const c = useMemo(() => ({
    text: dark ? 'text-white' : 'text-gray-900',
    muted: dark ? 'text-slate-400' : 'text-gray-600',
    card: `rounded-xl border ${dark ? 'bg-slate-800/50 border-slate-700' : 'bg-white border-gray-200'}`,
    row: dark ? 'border-slate-700' : 'border-gray-200',
    head: dark ? 'bg-slate-800 text-slate-300' : 'bg-gray-50 text-gray-600',
    input: `px-3 py-2 rounded-lg border text-sm ${dark ? 'bg-slate-900 border-slate-600 text-white placeholder-slate-500' : 'bg-white border-gray-300 text-gray-900 placeholder-gray-400'}`,
    chip: dark ? 'bg-slate-700 text-slate-200' : 'bg-gray-100 text-gray-700',
    tabOn: dark ? 'bg-slate-700 text-white' : 'bg-white text-gray-900 shadow-sm',
    tabOff: dark ? 'text-slate-400 hover:text-white' : 'text-gray-600 hover:text-gray-900',
    tabBar: dark ? 'bg-slate-800' : 'bg-gray-100',
  }), [dark]);

  const [access, setAccess] = useState(null);
  const [tab, setTab] = useState('quarantine');
  const [error, setError] = useState(null);

  useEffect(() => {
    cj('/file-security/access').then(setAccess).catch((e) => setError(e.message));
  }, []);

  if (error) return <p className={c.muted}>{error}</p>;
  if (!access) return <Loader2 className="w-5 h-5 animate-spin" aria-label="Loading" />;
  if (!access.view && !access.policyView) {
    return <p className={c.muted}>You don&apos;t have access to file security. An administrator can grant it in Roles &amp; Permissions → Security.</p>;
  }

  const tabs = TABS.filter((t) => (t.id === 'policy' ? access.policyView : access.view));
  const active = tabs.some((t) => t.id === tab) ? tab : tabs[0].id;

  return (
    <div className={`space-y-4 ${c.text}`} data-testid="file-security-tab">
      <div>
        <h2 className="text-xl font-semibold flex items-center gap-2">
          <ShieldCheck className="w-5 h-5" /> File security
          <InfoTip theme={theme} label="How file scanning works" tip={{
            title: 'How file scanning works',
            steps: [
              'Every upload is scanned inside AureonCare. No file, and nothing about a file, is sent to an outside service.',
              'The real file type is read from the contents, not the name, and checked against the Policy tab.',
              'Programs, scripts, web pages, archives and Office files with macros are always refused.',
              'PDFs lose scripts, launch actions and attached files; the page content is unchanged.',
              'Files that need a person to look are held here. Release delivers them where they were going; Block deletes them and refuses the same file for good.',
            ],
            note: 'Reviewers decide on the scan findings. Held files are never opened in the browser from this page.',
          }} />
        </h2>
        <p className={`text-sm ${c.muted}`}>Review held files, see what was blocked and who did what, and choose what each area accepts.</p>
      </div>

      <div role="tablist" aria-label="File security" className={`inline-flex flex-wrap gap-1 p-1 rounded-lg ${c.tabBar}`}>
        {tabs.map((t) => {
          const Icon = t.icon;
          return (
            <button key={t.id} role="tab" aria-selected={active === t.id} type="button" onClick={() => setTab(t.id)}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-sm font-medium ${active === t.id ? c.tabOn : c.tabOff}`}>
              <Icon className="w-4 h-4" aria-hidden="true" /> {t.label}
            </button>
          );
        })}
      </div>

      {active === 'quarantine' && <QuarantinePanel c={c} theme={theme} canAct={access.approve} addNotification={addNotification} />}
      {active === 'blocked' && <BlockedPanel c={c} />}
      {active === 'activity' && <ActivityPanel c={c} />}
      {active === 'policy' && <PolicyPanel c={c} theme={theme} canEdit={access.policyEdit} addNotification={addNotification} />}
    </div>
  );
}

// ── Quarantine ───────────────────────────────────────────────────────────────────────────

function QuarantinePanel({ c, theme, canAct, addNotification }) {
  const [status, setStatus] = useState('quarantined');
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [acting, setActing] = useState(null); // { item, action }

  const load = useCallback(() => {
    setError(null);
    cj(`/file-security/quarantine?status=${status}`).then(setData).catch((e) => setError(e.message));
  }, [status]);
  useEffect(() => { load(); }, [load]);

  const counts = (data && data.counts) || {};
  const filters = [
    { id: 'quarantined', label: `Waiting for review${counts.quarantined ? ` (${counts.quarantined})` : ''}` },
    { id: 'released', label: 'Released' },
    { id: 'blocked', label: 'Blocked' },
    { id: 'all', label: 'All' },
  ];

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        {filters.map((f) => (
          <button key={f.id} type="button" onClick={() => setStatus(f.id)} aria-pressed={status === f.id}
            className={`px-3 py-1 rounded-full text-sm border ${status === f.id
              ? 'bg-cyan-700 border-cyan-700 text-white'
              : `${c.row} ${c.muted}`}`}>
            {f.label}
          </button>
        ))}
        <button type="button" onClick={load} className={`ml-auto p-2 rounded-lg ${c.muted}`} aria-label="Refresh"><RefreshCw className="w-4 h-4" /></button>
      </div>
      {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}
      {!data ? <Loader2 className="w-5 h-5 animate-spin" aria-label="Loading" /> : data.items.length === 0 ? (
        <div className={`${c.card} p-6 text-center ${c.muted}`}>
          <CheckCircle2 className="w-6 h-6 mx-auto mb-2 text-emerald-600" />
          {status === 'quarantined' ? 'Nothing is waiting for review.' : 'Nothing here.'}
        </div>
      ) : (
        <ul className="space-y-2" data-testid="quarantine-list">
          {data.items.map((item) => (
            <li key={item.id} className={`${c.card} p-4`}>
              <div className="flex flex-wrap items-start gap-3">
                <FileWarning className={`w-5 h-5 mt-0.5 ${item.status === 'quarantined' ? 'text-amber-600' : c.muted}`} aria-hidden="true" />
                <div className="flex-1 min-w-[14rem]">
                  <p className="font-medium break-all">{item.file_name}</p>
                  <p className={`text-xs ${c.muted}`}>
                    {AREA_LABEL[item.area] || item.area}
                    {item.detected_type ? ` · ${item.detected_type.toUpperCase()}` : ''}
                    {item.size_bytes != null ? ` · ${formatBytes(item.size_bytes)}` : ''}
                    {item.origin === 'fingerprint_match' ? ' · already stored' : ''}
                  </p>
                  <ul className="mt-2 space-y-1">
                    {(item.reasons || []).map((r) => (
                      <li key={r} className="text-sm flex gap-1.5"><ShieldAlert className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" aria-hidden="true" />{r}</li>
                    ))}
                  </ul>
                  <dl className={`mt-2 grid grid-cols-[auto,1fr] gap-x-3 gap-y-0.5 text-xs ${c.muted}`}>
                    <dt>Sent by</dt><dd>{item.uploaded_by_name || (item.uploaded_by_kind === 'system' ? 'System' : 'Unknown')}{item.uploaded_by_kind === 'patient' ? ' (patient)' : ''} · {when(item.uploaded_at)}</dd>
                    {item.context && item.context.threadSubject && (<><dt>Conversation</dt><dd>{item.context.threadSubject}</dd></>)}
                    {item.context && item.context.recordTitle && (<><dt>Record</dt><dd>{item.context.recordTitle}</dd></>)}
                    {item.reviewed_at && (<><dt>{item.status === 'released' ? 'Released by' : 'Blocked by'}</dt><dd>{item.reviewed_by_name || '—'} · {when(item.reviewed_at)}</dd></>)}
                    {item.review_note && (<><dt>Note</dt><dd>{item.review_note}</dd></>)}
                    <dt>Fingerprint</dt><dd className="font-mono break-all">{item.sha256}</dd>
                  </dl>
                </div>
                {item.status === 'quarantined' && canAct && (
                  <div className="flex gap-2">
                    <button type="button" onClick={() => setActing({ item, action: 'release' })}
                      className="px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-sm">Release</button>
                    <button type="button" onClick={() => setActing({ item, action: 'block' })}
                      className="px-3 py-1.5 rounded-lg bg-red-700 hover:bg-red-800 text-white text-sm">Block</button>
                  </div>
                )}
                {item.status !== 'quarantined' && (
                  <span className={`px-2 py-0.5 rounded-full text-xs ${c.chip}`}>{item.status === 'released' ? 'Released' : 'Blocked'}</span>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      {acting && (
        <ReviewDialog c={c} theme={theme} {...acting} onClose={() => setActing(null)}
          onDone={(msg, ok) => { setActing(null); addNotification?.(ok ? 'success' : 'alert', msg); load(); }} />
      )}
    </div>
  );
}

function ReviewDialog({ c, theme, item, action, onClose, onDone }) {
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const dark = theme === 'dark';
  const release = action === 'release';
  const submit = async () => {
    setBusy(true);
    try {
      const r = await cj(`/file-security/quarantine/${item.id}/${action}`, { method: 'POST', body: { note } });
      onDone(r.message || (release ? 'Released.' : 'Blocked.'), true);
    } catch (e) {
      onDone(e.message, false);
    } finally { setBusy(false); }
  };
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" role="dialog" aria-modal="true" aria-labelledby="fs-review-title">
      <div className={`w-full max-w-md rounded-xl p-5 space-y-3 ${dark ? 'bg-slate-800 text-white' : 'bg-white text-gray-900'}`}>
        <div className="flex items-start justify-between gap-3">
          <h3 id="fs-review-title" className="text-lg font-semibold">{release ? 'Release this file?' : 'Block this file permanently?'}</h3>
          <button type="button" onClick={onClose} aria-label="Close" className={c.muted}><X className="w-5 h-5" /></button>
        </div>
        <p className="text-sm break-all font-medium">{item.file_name}</p>
        <p className={`text-sm ${c.muted}`}>
          {release
            ? (item.origin === 'fingerprint_match'
              ? 'The stored file becomes available again.'
              : 'It is checked once more and then delivered where it was going. Only release files you expected from this sender.')
            : 'The file is deleted. Its details and fingerprint are kept, and the same file is refused if anyone uploads it again. This cannot be undone.'}
        </p>
        <label className="block text-sm">
          <span className={c.muted}>Note for the log {release ? '(optional)' : '(recommended)'}</span>
          <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={3} maxLength={2000} className={`mt-1 w-full ${c.input}`} />
        </label>
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className={`px-3 py-1.5 rounded-lg border text-sm ${c.row}`}>Cancel</button>
          <button type="button" onClick={submit} disabled={busy}
            className={`px-3 py-1.5 rounded-lg text-white text-sm disabled:opacity-60 ${release ? 'bg-emerald-700 hover:bg-emerald-800' : 'bg-red-700 hover:bg-red-800'}`}>
            {busy ? <Loader2 className="w-4 h-4 animate-spin inline" /> : release ? 'Release' : 'Block permanently'}
          </button>
        </div>
      </div>
    </div>
  );
}

// ── Blocked ──────────────────────────────────────────────────────────────────────────────

function BlockedPanel({ c }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  useEffect(() => { cj('/file-security/blocked').then(setData).catch((e) => setError(e.message)); }, []);
  if (error) return <p className="text-sm text-red-600 dark:text-red-400">{error}</p>;
  if (!data) return <Loader2 className="w-5 h-5 animate-spin" aria-label="Loading" />;
  if (data.items.length === 0) return <div className={`${c.card} p-6 text-center ${c.muted}`}>No files have been blocked.</div>;
  const SOURCE = { review: 'Blocked by a reviewer', scan: 'Blocked automatically by the scan', fingerprint_list: 'Known malware' };
  return (
    <div className={`${c.card} overflow-x-auto`}>
      <p className={`px-4 pt-3 text-sm ${c.muted}`}>These files were deleted. The same file is refused if anyone uploads it again.</p>
      <table className="w-full text-sm mt-2" data-testid="blocked-table">
        <thead className={c.head}>
          <tr>{['File', 'Reason', 'Sent by', 'Blocked by', 'Fingerprint'].map((h) => <th key={h} scope="col" className="text-left font-medium px-4 py-2">{h}</th>)}</tr>
        </thead>
        <tbody>
          {data.items.map((b) => (
            <tr key={b.id} className={`border-t ${c.row}`}>
              <td className="px-4 py-2 align-top"><span className="break-all font-medium">{b.file_name || '—'}</span>
                <div className={`text-xs ${c.muted}`}>{AREA_LABEL[b.area] || b.area || ''}{b.detected_type ? ` · ${b.detected_type.toUpperCase()}` : ''}</div></td>
              <td className="px-4 py-2 align-top">{b.reason || '—'}<div className={`text-xs ${c.muted}`}>{SOURCE[b.source] || b.source}</div></td>
              <td className="px-4 py-2 align-top">{b.uploaded_by_name || '—'}<div className={`text-xs ${c.muted}`}>{when(b.uploaded_at)}</div></td>
              <td className="px-4 py-2 align-top">{b.blocked_by_name || (b.source === 'review' ? '—' : 'Automatic')}<div className={`text-xs ${c.muted}`}>{when(b.blocked_at)}</div></td>
              <td className="px-4 py-2 align-top font-mono text-xs break-all max-w-[12rem]">{b.sha256}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ── Activity log ─────────────────────────────────────────────────────────────────────────

function ActivityPanel({ c }) {
  const [event, setEvent] = useState('');
  const [q, setQ] = useState('');
  const [items, setItems] = useState(null);
  const [error, setError] = useState(null);
  const [more, setMore] = useState(false);

  const load = useCallback((before) => {
    const params = new URLSearchParams({ limit: '100' });
    if (event) params.set('event', event);
    if (q.trim()) params.set('q', q.trim());
    if (before) params.set('before', before);
    return cj(`/file-security/events?${params}`).then((r) => {
      setItems((prev) => (before ? [...(prev || []), ...r.items] : r.items));
      setMore(r.items.length === 100);
    }).catch((e) => setError(e.message));
  }, [event, q]);
  useEffect(() => { const t = setTimeout(() => load(), 250); return () => clearTimeout(t); }, [load]);

  const tone = (e) => ({
    refused: 'text-red-700 dark:text-red-400', blocked: 'text-red-700 dark:text-red-400', quarantined: 'text-amber-700 dark:text-amber-400',
    matched: 'text-amber-700 dark:text-amber-400', released: 'text-emerald-700 dark:text-emerald-400', cleaned: 'text-cyan-700 dark:text-cyan-400',
  }[e] || '');

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        <label className="relative">
          <span className="sr-only">Search the log</span>
          <Search className={`w-4 h-4 absolute left-2.5 top-2.5 ${c.muted}`} aria-hidden="true" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="File, person or fingerprint" className={`${c.input} pl-8 w-64`} />
        </label>
        <label>
          <span className="sr-only">Event</span>
          <select value={event} onChange={(e) => setEvent(e.target.value)} className={c.input}>
            <option value="">All events</option>
            {Object.entries(EVENT_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </label>
      </div>
      <p className={`text-xs ${c.muted}`}>The log cannot be edited or deleted.</p>
      {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}
      {!items ? <Loader2 className="w-5 h-5 animate-spin" aria-label="Loading" /> : items.length === 0 ? (
        <div className={`${c.card} p-6 text-center ${c.muted}`}>No activity yet.</div>
      ) : (
        <div className={`${c.card} overflow-x-auto`}>
          <table className="w-full text-sm" data-testid="activity-table">
            <thead className={c.head}>
              <tr>{['When', 'Event', 'File', 'Who', 'Details'].map((h) => <th key={h} scope="col" className="text-left font-medium px-4 py-2">{h}</th>)}</tr>
            </thead>
            <tbody>
              {items.map((e) => (
                <tr key={e.id} className={`border-t ${c.row}`}>
                  <td className="px-4 py-2 whitespace-nowrap align-top"><Clock className={`w-3.5 h-3.5 inline mr-1 ${c.muted}`} aria-hidden="true" />{when(e.created_at)}</td>
                  <td className={`px-4 py-2 align-top font-medium ${tone(e.event)}`}>{EVENT_LABEL[e.event] || e.event}</td>
                  <td className="px-4 py-2 align-top break-all">{e.file_name || '—'}<div className={`text-xs ${c.muted}`}>{AREA_LABEL[e.area] || e.area || ''}</div></td>
                  <td className="px-4 py-2 align-top">{e.actor_name || (e.actor_kind === 'system' ? 'System' : '—')}{e.actor_kind === 'patient' ? <span className={`text-xs ${c.muted}`}> (patient)</span> : null}</td>
                  <td className={`px-4 py-2 align-top text-xs ${c.muted}`}>{describeDetail(e)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {more && (
            <div className="p-3 text-center">
              <button type="button" onClick={() => load(items[items.length - 1].created_at)} className={`px-3 py-1.5 rounded-lg border text-sm ${c.row}`}>Load older</button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function describeDetail(e) {
  const d = e.detail || {};
  const parts = [];
  if (Array.isArray(d.reasons) && d.reasons.length) parts.push(d.reasons.join('; '));
  if (Array.isArray(d.cleaned) && d.cleaned.length) parts.push(`Removed: ${d.cleaned.join(', ')}`);
  if (d.note) parts.push(`Note: ${d.note}`);
  if (Array.isArray(d.removed) && d.removed.length) {
    const cloud = d.removed.flatMap((r) => (r.result && r.result.cloud) || []);
    const failed = cloud.filter((x) => x.outcome === 'failed');
    let text = `Removed ${d.removed.length} stored ${d.removed.length === 1 ? 'copy' : 'copies'}`;
    if (cloud.length) text += ` (${cloud.length - failed.length} of ${cloud.length} cloud ${cloud.length === 1 ? 'copy' : 'copies'} deleted)`;
    parts.push(text);
    if (failed.length) parts.push(`Could not delete from ${[...new Set(failed.map((x) => x.label || x.provider))].join(', ')}; remove it there by hand`);
  }
  if (d.uploadedBy && (e.event === 'released' || e.event === 'blocked')) parts.push(`Sent by ${d.uploadedBy}`);
  if (e.event === 'uploaded' && d.size != null) parts.push(formatBytes(d.size));
  if (e.event === 'rechecked') parts.push(d.knownMalware || (d.rules && d.rules.length) ? 'Found a problem' : 'Nothing new found');
  if (d.type && e.event !== 'uploaded' && !parts.length) parts.push(String(d.type).toUpperCase());
  return parts.join(' · ') || '—';
}

// ── Policy ───────────────────────────────────────────────────────────────────────────────

function PolicyPanel({ c, theme, canEdit, addNotification }) {
  const [data, setData] = useState(null);
  const [draft, setDraft] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => cj('/file-security/policy').then((d) => {
    setData(d);
    setDraft({
      ...d.settings,
      allowed: Object.fromEntries(d.policy.areas.filter((a) => a.configurable).map((a) => [a.key, a.allowed])),
    });
  }).catch((e) => setError(e.message)), []);
  useEffect(() => { load(); }, [load]);

  if (error) return <p className="text-sm text-red-600 dark:text-red-400">{error}</p>;
  if (!data || !draft) return <Loader2 className="w-5 h-5 animate-spin" aria-label="Loading" />;
  if (!data.installed) return <p className={c.muted}>File security is not set up yet. Run migration 150_file_security.sql.</p>;

  const typeLabel = Object.fromEntries(data.policy.types.map((t) => [t.key, t.label]));
  const set = (k, v) => setDraft((d) => ({ ...d, [k]: v }));
  const toggleType = (area, type, on) => setDraft((d) => {
    const cur = new Set(d.allowed[area] || []);
    if (on) cur.add(type); else cur.delete(type);
    return { ...d, allowed: { ...d.allowed, [area]: data.policy.types.map((t) => t.key).filter((k) => cur.has(k)) } };
  });

  const save = async () => {
    setBusy(true);
    try {
      await cj('/file-security/policy', { method: 'PUT', body: {
        allowed: draft.allowed,
        recheck_on_release: draft.recheck_on_release,
        fingerprint_list_enabled: draft.fingerprint_list_enabled,
        fingerprint_frequency: draft.fingerprint_frequency,
        compare_new_fingerprints: draft.compare_new_fingerprints,
        community_rules_enabled: draft.community_rules_enabled,
      } });
      addNotification?.('success', 'File security policy saved.');
      await load();
    } catch (e) { addNotification?.('alert', e.message); } finally { setBusy(false); }
  };
  const syncNow = async () => {
    setBusy(true);
    try {
      const r = await cj('/file-security/fingerprints/sync', { method: 'POST' });
      addNotification?.('success', r.matched ? `List updated. ${r.matched} stored file(s) matched and were held for review.` : 'List updated. No stored files matched.');
      await load();
    } catch (e) { addNotification?.('alert', e.message); } finally { setBusy(false); }
  };

  const feed = data.feed || {};
  const last = feed.last_run || null;

  return (
    <div className="space-y-4 max-w-4xl">
      <section className={`${c.card} p-4 space-y-3`} aria-labelledby="fs-types">
        <h3 id="fs-types" className="font-semibold">Allowed file types</h3>
        <p className={`text-sm ${c.muted}`}>The type is read from the file&apos;s contents, not its name.</p>
        <div className="grid gap-4 md:grid-cols-2">
          {data.policy.areas.map((a) => (
            <div key={a.key} className={`rounded-lg border p-3 ${c.row}`}>
              <p className="font-medium text-sm">{AREA_LABEL[a.key] || a.label}</p>
              {!a.quarantine && <p className={`text-xs ${c.muted}`}>Suspicious files are refused here rather than held.</p>}
              <ul className="mt-2 space-y-1.5">
                {(a.configurable ? data.policy.types.map((t) => t.key) : a.allowed).map((key) => (
                  <li key={key}>
                    <Toggle theme={theme} size="sm" label={typeLabel[key] || key}
                      checked={a.configurable ? (draft.allowed[a.key] || []).includes(key) : true}
                      disabled={!canEdit || !a.configurable}
                      onChange={(on) => toggleType(a.key, key, on)} />
                  </li>
                ))}
              </ul>
              {!a.configurable && <p className={`text-xs mt-2 ${c.muted}`}>Fixed: this area only handles these types.</p>}
            </div>
          ))}
        </div>
        <div>
          <p className="font-medium text-sm">Always refused</p>
          <ul className={`mt-1 text-sm list-disc pl-5 ${c.muted}`}>
            {data.policy.alwaysRefused.map((r) => <li key={r}>{r}</li>)}
          </ul>
        </div>
      </section>

      <section className={`${c.card} p-4 space-y-3`} aria-labelledby="fs-review">
        <h3 id="fs-review" className="font-semibold">Review</h3>
        <Toggle theme={theme} label="Re-check a held file when it is released" checked={!!draft.recheck_on_release}
          disabled={!canEdit} onChange={(v) => set('recheck_on_release', v)} />
        <p className={`text-xs ${c.muted}`}>A file that has become known malware since it was held is blocked instead of delivered.</p>
      </section>

      <section className={`${c.card} p-4 space-y-3`} aria-labelledby="fs-community">
        <h3 id="fs-community" className="font-semibold flex items-center gap-2">Community malware rules
          <InfoTip theme={theme} label="About the community malware rules" tip={{
            title: 'Community malware rules',
            steps: [
              'Detection rules for known malware families and attack tools, written by security researchers and packaged by YARA Forge.',
              'They run inside AureonCare on each upload; nothing is sent anywhere.',
              'A match holds the file in Quarantine for review. It is never blocked on a community rule alone.',
            ],
            note: 'Only rule sets under permissive licences are included. The first upload after a restart takes about a second longer while the rules load.',
          }} />
        </h3>
        <Toggle theme={theme} label="Scan uploads with the community rules" checked={draft.community_rules_enabled !== false}
          disabled={!canEdit} onChange={(v) => set('community_rules_enabled', v)} />
        {data.community ? (
          <details className={`text-xs ${c.muted}`}>
            <summary className="cursor-pointer">
              {Number(data.community.rules).toLocaleString()} rules from {data.community.sets.length} rule sets · YARA Forge {data.community.package}, {data.community.created}
            </summary>
            <ul className="mt-2 space-y-0.5">
              {data.community.sets.map((rs) => (
                <li key={rs.name}>{rs.name}: {rs.rules} rules · {rs.licence}</li>
              ))}
            </ul>
          </details>
        ) : (
          <p className={`text-xs ${c.muted}`}>The community rule file is not installed on this server.</p>
        )}
      </section>

      <section className={`${c.card} p-4 space-y-3`} aria-labelledby="fs-list">
        <h3 id="fs-list" className="font-semibold flex items-center gap-2">Known-malware list
          <InfoTip theme={theme} label="About the known-malware list" tip={{
            title: 'Known-malware list',
            steps: [
              'A public list of fingerprints (SHA-256) of known malware is downloaded into AureonCare.',
              'Uploads are compared with it locally. Only the list comes in: no file or fingerprint is sent anywhere.',
              'With "Check stored files" on, files already stored are compared with each new batch, and any match is held here and its download stopped.',
            ],
            note: 'The list is shared by all practices; this setting decides whether your practice uses it and how often it is brought up to date for you.',
          }} />
        </h3>
        <Toggle theme={theme} label="Use the known-malware list" checked={!!draft.fingerprint_list_enabled}
          disabled={!canEdit} onChange={(v) => set('fingerprint_list_enabled', v)} />
        <label className={`flex flex-wrap items-center gap-2 text-sm ${draft.fingerprint_list_enabled ? '' : 'opacity-50'}`}>
          <span>Update the list</span>
          <select value={draft.fingerprint_frequency} disabled={!canEdit || !draft.fingerprint_list_enabled}
            onChange={(e) => set('fingerprint_frequency', e.target.value)} className={c.input}>
            {data.frequencies.map((f) => <option key={f} value={f}>{FREQ_LABEL[f] || f}</option>)}
          </select>
        </label>
        <div className={draft.fingerprint_list_enabled ? '' : 'opacity-50'}>
          <Toggle theme={theme} label="Check stored files against new fingerprints" checked={!!draft.compare_new_fingerprints}
            disabled={!canEdit || !draft.fingerprint_list_enabled} onChange={(v) => set('compare_new_fingerprints', v)} />
        </div>
        <dl className={`grid grid-cols-[auto,1fr] gap-x-3 gap-y-0.5 text-xs ${c.muted}`}>
          <dt>Fingerprints held</dt><dd>{feed.fingerprints != null ? Number(feed.fingerprints).toLocaleString() : '—'}</dd>
          <dt>Last download</dt><dd>{last ? `${when(last.started_at)} · ${last.status === 'ok' ? `${last.added} new` : `failed: ${last.message || ''}`}` : 'Not yet'}</dd>
          <dt>Your practice last updated</dt><dd>{when(draft.last_fingerprint_sync_at)}</dd>
        </dl>
        {canEdit && draft.fingerprint_list_enabled && (
          <button type="button" onClick={syncNow} disabled={busy} className={`px-3 py-1.5 rounded-lg border text-sm ${c.row} disabled:opacity-60`}>
            <RefreshCw className="w-4 h-4 inline mr-1" aria-hidden="true" />Update now
          </button>
        )}
      </section>

      {canEdit ? (
        <button type="button" onClick={save} disabled={busy} className="px-4 py-2 rounded-lg bg-cyan-700 hover:bg-cyan-800 text-white text-sm disabled:opacity-60">
          {busy ? <Loader2 className="w-4 h-4 animate-spin inline" /> : 'Save policy'}
        </button>
      ) : (
        <p className={`text-sm ${c.muted}`}>You can view the policy. An administrator can change it.</p>
      )}
    </div>
  );
}
