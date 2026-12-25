/* Server and backups: the control window behind the AureonCare tray icon. */
(function () {
  const $ = (s) => document.querySelector(s);
  const page = $('#page'), actions = $('#actions');
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const when = (iso) => (iso ? new Date(iso).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : 'never');
  const mb = (n) => `${(n / 1048576).toFixed(n > 104857600 ? 0 : 1)} MB`;
  let S = null;
  let showKey = false;
  let msg = '';

  const STATE = {
    running: ['ok', 'Running'], starting: ['warn', 'Starting…'], backing_up: ['warn', 'Backing up…'],
    restoring: ['warn', 'Restoring…'], stopped: ['err', 'Stopped'], error: ['err', 'Needs attention'],
  };

  function note(text, kind = 'ok') { msg = text ? `<div class="note ${kind}" role="status">${icon(kind === 'err' ? 'triangle-alert' : 'circle-check')}<p>${esc(text)}</p></div>` : ''; const m = $('#msg'); if (m) m.innerHTML = msg; }

  async function load() { S = await window.ac.status(); render(); }

  function render() {
    if (S.mode === 'client') return renderClient();
    const [kind, label] = STATE[S.state] || ['warn', S.state];
    const b = S.backup || {};
    page.innerHTML = `
      <h1 style="display:flex;align-items:center;gap:10px">${esc(S.practiceName || 'AureonCare')} <span class="pill ${kind}">${esc(label)}</span></h1>
      <p class="lead">${esc(S.message || '')}</p>
      <div id="msg">${msg}</div>
      ${S.state === 'error' ? `<p><button class="btn primary" id="retry">${icon('rotate-ccw')}Start again</button> <button class="btn" id="logs">${icon('folder-open')}Open the logs folder</button></p>` : ''}

      <div class="card">
        <h3>${icon('wifi')}The practice's other computers</h3>
        <label class="toggle" style="margin:6px 0 10px"><input type="checkbox" id="lan" ${S.lan.enabled ? 'checked' : ''}><span class="track"></span><span>Allow other computers in the practice to use AureonCare</span></label>
        ${S.lan.enabled ? `
          <p class="muted small" style="margin:0 0 6px">On each of them, install AureonCare and choose "Connect to the practice's AureonCare". It finds this computer by itself; if not, enter one of these addresses:</p>
          <ul class="list small">${S.lan.urls.map((u) => `<li><span class="grow fp">${esc(u.replace(/^https:\/\//, ''))}</span></li>`).join('')}</ul>
          <p class="small" style="margin:10px 0 4px">Security code to compare on the other computer:</p>
          <div class="key fp" style="font-size:15px">${esc(S.lan.fingerprint || '…')}</div>` : '<p class="muted small">Only this computer can use AureonCare.</p>'}
      </div>

      <div class="card">
        <h3>${icon('hard-drive')}Backups</h3>
        <p class="small ${b.lastError ? '' : 'muted'}" style="margin:4px 0 10px">${b.lastError ? `<span class="pill err">Last backup failed</span> ${esc(b.lastError)}` : `Last backup: <b>${esc(when(b.lastAt))}</b>`}</p>
        <div class="row">
          <label class="f"><span>Every night at</span><input type="time" id="bt" value="${esc(b.time || '02:00')}"></label>
          <label class="f"><span>Backups to keep</span><input type="number" id="bk" min="1" max="365" value="${esc(b.keep || 14)}"></label>
        </div>
        <label class="f"><span>Folder</span><div style="display:flex;gap:10px"><input type="text" id="bd" value="${esc(b.dir)}" readonly><button class="btn" id="pickDir">${icon('folder-open')}Change…</button></div>
          <small>Choose a USB drive, a network drive or a synced folder, so a copy is kept away from this computer.</small></label>
        <p style="display:flex;gap:10px;flex-wrap:wrap">
          <button class="btn primary" id="bnow" ${S.state !== 'running' ? 'disabled' : ''}>${icon('hard-drive')}Back up now</button>
          <button class="btn" id="bopen">${icon('folder-open')}Open the backup folder</button>
          <button class="btn" id="brestore">${icon('archive-restore')}Restore a backup…</button>
        </p>
        ${(b.recent || []).length ? `<ul class="list small">${b.recent.map((r) => `<li><span class="grow">${esc(when(r.at))}</span><span class="faint">${esc(mb(r.size))}</span></li>`).join('')}</ul>` : ''}
      </div>

      <div class="card">
        <h3>${icon('key-round')}Recovery key</h3>
        <p class="muted small">Needed to restore a backup. Keep a printed copy somewhere safe, away from this computer.</p>
        ${showKey ? `<div class="key">${esc(S.recoveryKey)}</div><p><button class="btn" id="copyKey">${icon('copy')}Copy</button> <button class="btn" id="hideKey">Hide</button></p>` : '<button class="btn" id="showKey">Show the recovery key</button>'}
      </div>

      <div class="card">
        <h3>${icon('mail')}Email</h3>
        <p class="muted small">So AureonCare can send appointment reminders, invoices and password resets. Your email provider gives these details ("SMTP"). Optional.</p>
        <div class="row">
          <label class="f"><span>Server</span><input type="text" id="sh" value="${esc(S.smtp ? S.smtp.host : '')}" placeholder="smtp.example.com"></label>
          <label class="f"><span>Port</span><input type="number" id="sp" value="${esc(S.smtp ? S.smtp.port : 587)}"></label>
          <label class="f"><span>User name</span><input type="text" id="su" value="${esc(S.smtp ? S.smtp.user : '')}" autocomplete="off"></label>
          <label class="f"><span>Password</span><input type="password" id="sw" placeholder="${S.smtp ? 'unchanged' : ''}" autocomplete="new-password"></label>
        </div>
        <label class="f"><span>Send from</span><input type="email" id="sf" value="${esc(S.smtp ? S.smtp.from : '')}" placeholder="reception@yourpractice.com"></label>
        <button class="btn" id="saveSmtp">Save email settings</button> ${S.smtp ? '<button class="btn link" id="clearSmtp">Remove</button>' : ''}
      </div>

      <div class="card">
        <label class="toggle"><input type="checkbox" id="auto" ${S.openAtLogin ? 'checked' : ''}><span class="track"></span><span>Start AureonCare when this computer starts</span></label>
        <p class="small faint" style="margin:10px 0 0">AureonCare ${esc(S.version)} · ${esc(S.hostname)} · <button class="btn link small" id="logs2">Logs</button></p>
      </div>`;
    actions.innerHTML = '';
    const open = document.createElement('button');
    open.className = 'btn primary'; open.innerHTML = `Open AureonCare${icon('external-link')}`;
    open.disabled = S.state !== 'running';
    open.onclick = () => window.ac.openApp();
    actions.appendChild(open);
    wire();
  }

  function wire() {
    const on = (id, fn) => { const el = document.getElementById(id); if (el) el.onclick = fn; };
    const run = async (btn, label, fn, ok) => {
      const el = document.getElementById(btn); const html = el && el.innerHTML;
      if (el) { el.disabled = true; el.innerHTML = icon('loader-circle', 'spin') + esc(label); }
      try { await fn(); if (ok) note(ok); } catch (e) { note(e.message, 'err'); }
      finally { await load(); if (el && document.body.contains(el)) { el.disabled = false; el.innerHTML = html; } }
    };
    on('retry', () => run('retry', 'Starting…', () => window.ac.retry()));
    on('logs', () => window.ac.openFolder('logs'));
    on('logs2', () => window.ac.openFolder('logs'));
    const lan = $('#lan'); if (lan) lan.onchange = () => run(null, '', () => window.ac.setLan(lan.checked));
    const saveOpts = () => window.ac.backupOptions({ time: $('#bt').value, keep: Number($('#bk').value) }).then(load).catch((e) => note(e.message, 'err'));
    $('#bt').onchange = saveOpts; $('#bk').onchange = saveOpts;
    on('pickDir', async () => { const d = await window.ac.pickFolder({ title: 'Folder for AureonCare backups' }); if (d) await run(null, '', () => window.ac.backupOptions({ dir: d }), 'Backups will be saved in the new folder.'); });
    on('bnow', () => run('bnow', 'Backing up…', () => window.ac.backupNow(), 'Backup made and checked.'));
    on('bopen', () => window.ac.openFolder('backups'));
    on('brestore', restore);
    on('showKey', () => { showKey = true; render(); });
    on('hideKey', () => { showKey = false; render(); });
    on('copyKey', () => navigator.clipboard.writeText(S.recoveryKey).then(() => note('Recovery key copied.')));
    on('saveSmtp', () => run('saveSmtp', 'Saving…', () => window.ac.saveSmtp({ host: $('#sh').value, port: $('#sp').value, user: $('#su').value, pass: $('#sw').value, from: $('#sf').value }), 'Email settings saved.'));
    on('clearSmtp', () => run('clearSmtp', 'Removing…', () => window.ac.saveSmtp(null), 'Email settings removed.'));
    const auto = $('#auto'); if (auto) auto.onchange = () => window.ac.setAutostart(auto.checked).then(load);
  }

  async function restore() {
    const r = await window.ac.pickFile({ title: 'AureonCare backup', extensions: ['acbackup'] });
    if (!r) return;
    page.innerHTML = `
      <h1>Restore a backup</h1>
      <div class="note warn">${icon('triangle-alert')}<p>Everything in AureonCare now is replaced by the backup from <b>${esc(r.file)}</b>. Anything entered since that backup is lost. Make a backup now first if you may need today's work.</p></div>
      <label class="f"><span>Recovery key (leave empty for this practice's own key)</span><input type="text" id="rk" spellcheck="false" autocomplete="off"></label>
      <div id="msg"></div>`;
    actions.innerHTML = '';
    const cancel = document.createElement('button'); cancel.className = 'btn'; cancel.textContent = 'Cancel'; cancel.onclick = load;
    const go = document.createElement('button'); go.className = 'btn primary'; go.innerHTML = icon('archive-restore') + 'Replace with the backup';
    go.onclick = async () => {
      go.disabled = true; cancel.disabled = true; go.innerHTML = icon('loader-circle', 'spin') + 'Restoring… this can take a few minutes';
      try { await window.ac.restore({ file: r.file, recoveryKey: $('#rk').value.trim() || undefined }); note('The backup is restored.'); await load(); }
      catch (e) { note(e.message, 'err'); go.disabled = false; cancel.disabled = false; go.innerHTML = icon('archive-restore') + 'Replace with the backup'; }
    };
    actions.append(cancel, go);
  }

  function renderClient() {
    const c = S.client || {};
    page.innerHTML = `
      <h1>Connected to ${esc(c.name || 'your practice')}</h1>
      <p class="lead">This computer uses AureonCare from the practice's main computer. No patient records are kept here.</p>
      <div class="card"><p class="small" style="margin:0 0 6px">Address</p><div class="fp">${esc(c.url)}</div>
        <p class="small" style="margin:12px 0 6px">Security code</p><div class="key fp" style="font-size:15px">${esc(c.fingerprint)}</div></div>
      <div class="card"><label class="toggle"><input type="checkbox" id="auto" ${S.openAtLogin ? 'checked' : ''}><span class="track"></span><span>Open AureonCare when this computer starts</span></label></div>
      <div id="msg">${msg}</div>`;
    actions.innerHTML = '';
    const other = document.createElement('button'); other.className = 'btn left'; other.textContent = 'Connect to another…';
    other.onclick = async () => { await window.ac.forgetServer(); location.href = 'setup.html'; };
    const open = document.createElement('button'); open.className = 'btn primary'; open.innerHTML = `Open AureonCare${icon('external-link')}`; open.onclick = () => window.ac.openApp();
    actions.append(other, open);
    $('#auto').onchange = (e) => window.ac.setAutostart(e.target.checked).then(load);
  }

  window.ac.onStatus(() => load());
  load();
})();
