/* First-run setup: this computer becomes the practice's AureonCare server, connects to the
 * practice's server on another computer, or restores a backup. */
(function () {
  const $ = (s) => document.querySelector(s);
  const page = $('#page'), actions = $('#actions'), stepLabel = $('#stepLabel');
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const A = { licence: '', licenceFile: '', practiceName: '', country: '', timezone: '', admin: { firstName: '', lastName: '', email: '', password: '' }, lanEnabled: true, backupDir: '' };
  let defaults = {};

  const COUNTRIES = ['US', 'GB', 'IE', 'DE', 'AT', 'CH', 'FR', 'BE', 'NL', 'LU', 'IT', 'ES', 'PT', 'DK', 'SE', 'NO', 'FI', 'IS', 'PL', 'CZ', 'SK', 'HU', 'SI', 'HR', 'RO', 'BG', 'GR', 'CY', 'MT', 'EE', 'LV', 'LT', 'CA', 'AU', 'NZ', 'ZA', 'IN', 'AE', 'SA', 'SG', 'MY', 'HK', 'JP', 'KR', 'IL', 'TR', 'BR', 'MX', 'AR', 'CL', 'CO'];
  const regionName = (() => { try { const d = new Intl.DisplayNames([navigator.language || 'en'], { type: 'region' }); return (c) => d.of(c) || c; } catch (_) { return (c) => c; } })();
  const zones = (() => { try { return Intl.supportedValuesOf('timeZone'); } catch (_) { return [defaults.timezone || 'UTC']; } })();

  function render(title, body, buttons, step) {
    stepLabel.textContent = step || '';
    page.innerHTML = body;
    actions.innerHTML = '';
    for (const b of buttons || []) {
      const el = document.createElement('button');
      el.className = `btn ${b.kind || ''} ${b.left ? 'left' : ''}`;
      el.innerHTML = (b.icon && !b.iconAfter ? icon(b.icon) : '') + esc(b.label) + (b.icon && b.iconAfter ? icon(b.icon) : '');
      if (b.id) el.id = b.id;
      el.addEventListener('click', b.onClick);
      actions.appendChild(el);
    }
    document.title = title;
    const first = page.querySelector('input, select, textarea, .choice');
    if (first) first.focus();
  }
  const err = (msg) => `<div class="note err" role="alert">${icon('triangle-alert')}<p>${esc(msg)}</p></div>`;
  function showError(msg) { const e = $('#err'); if (e) e.innerHTML = msg ? err(msg) : ''; }
  const busy = (id, on, label) => { const b = document.getElementById(id); if (b) { b.disabled = on; if (label) b.innerHTML = (on ? icon('loader-circle', 'spin') : '') + esc(label); } };

  // ── start ──────────────────────────────────────────────────────────────────
  function welcome() {
    render('Set up AureonCare', `
      <h1>Welcome to AureonCare</h1>
      <p class="lead">This takes about five minutes. Nothing technical is needed: answer a few questions and AureonCare sets itself up on this computer.</p>
      <div class="choices">
        <button class="choice" id="cServer">${icon('server', 'lg')}<div><b>This is the practice's main computer</b><span>AureonCare and the practice's records will be kept on this computer. Choose a computer that stays on during opening hours.</span></div></button>
        <button class="choice" id="cClient">${icon('monitor', 'lg')}<div><b>Connect to the practice's AureonCare</b><span>AureonCare is already set up on another computer in this practice. This computer will use it over the office network.</span></div></button>
        <button class="choice" id="cRestore">${icon('archive-restore', 'lg')}<div><b>Restore from a backup</b><span>Move AureonCare to this computer, or recover it, from an AureonCare backup file and its recovery key.</span></div></button>
      </div>`, [], '');
    $('#cServer').onclick = licence;
    $('#cClient').onclick = findServer;
    $('#cRestore').onclick = restorePick;
  }

  // ── main computer ──────────────────────────────────────────────────────────
  function licence() {
    render('Licence', `
      <h1>Your AureonCare licence</h1>
      <p class="lead">AureonCare sent you a licence file (it ends in <b>.aclicence</b>) when you bought AureonCare for your own computer. Choose it, or paste its text.</p>
      <div class="card">
        <button class="btn" id="pick">${icon('file-key')}Choose the licence file…</button>
        <span class="muted small" id="picked">${esc(A.licenceFile)}</span>
        <label class="f" style="margin-top:14px"><span>Or paste the licence</span>
          <textarea id="lic" spellcheck="false" placeholder="-----BEGIN AUREONCARE LICENCE-----">${esc(A.licence)}</textarea></label>
      </div>
      <div id="err"></div>
      <p class="small muted">No licence yet? You can add it later in AureonCare (Settings → Licence), but until then AureonCare can only be looked at, not used.</p>`,
    [{ label: 'Back', left: true, icon: 'arrow-left', onClick: welcome },
      { label: 'Add it later', onClick: () => { A.licence = ''; practice(); } },
      { label: 'Continue', kind: 'primary', icon: 'arrow-right', iconAfter: true, onClick: () => {
        A.licence = $('#lic').value.trim();
        if (!/BEGIN AUREONCARE LICENCE[\s\S]+END AUREONCARE LICENCE/.test(A.licence)) return showError('That does not look like an AureonCare licence. Choose the .aclicence file, or paste all of its text including the BEGIN and END lines.');
        practice();
      } }], 'Step 1 of 4');
    $('#pick').onclick = async () => {
      const r = await window.ac.pickFile({ title: 'AureonCare licence', extensions: ['aclicence', 'txt'] }).catch((e) => showError(e.message));
      if (r && r.text) { $('#lic').value = r.text.trim(); A.licenceFile = r.file; $('#picked').textContent = r.file; showError(''); }
    };
  }

  function practice() {
    const country = A.country || defaults.country || '';
    const tz = A.timezone || defaults.timezone || 'UTC';
    const opts = COUNTRIES.map((c) => [c, regionName(c)]).sort((a, b) => a[1].localeCompare(b[1]));
    render('Your practice', `
      <h1>Your practice</h1>
      <p class="lead">These appear on letters, invoices and the patient portal. You can change them later in Settings.</p>
      <div class="card">
        <label class="f"><span>Practice name</span><input type="text" id="pn" value="${esc(A.practiceName)}" maxlength="120" autocomplete="organization"></label>
        <div class="row">
          <label class="f"><span>Country</span><select id="pc"><option value="">Choose…</option>${opts.map(([c, n]) => `<option value="${c}" ${c === country ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select>
            <small>Sets the forms, codes and services that apply where you practise.</small></label>
          <label class="f"><span>Time zone</span><select id="pt">${zones.map((z) => `<option ${z === tz ? 'selected' : ''}>${esc(z)}</option>`).join('')}</select></label>
        </div>
      </div>
      <div id="err"></div>`,
    [{ label: 'Back', left: true, icon: 'arrow-left', onClick: licence },
      { label: 'Continue', kind: 'primary', icon: 'arrow-right', iconAfter: true, onClick: () => {
        A.practiceName = $('#pn').value.trim(); A.country = $('#pc').value; A.timezone = $('#pt').value;
        if (A.practiceName.length < 2) return showError('Enter the practice name.');
        if (!A.country) return showError('Choose the country the practice is in.');
        admin();
      } }], 'Step 2 of 4');
  }

  function admin() {
    const a = A.admin;
    render('Administrator', `
      <h1>Your administrator account</h1>
      <p class="lead">The first person who signs in to AureonCare. They can add the rest of the team. When they first sign in, they will set up two-factor sign-in with an authenticator app on their phone.</p>
      <div class="card">
        <div class="row">
          <label class="f"><span>First name</span><input type="text" id="fn" value="${esc(a.firstName)}" autocomplete="given-name"></label>
          <label class="f"><span>Last name</span><input type="text" id="ln" value="${esc(a.lastName)}" autocomplete="family-name"></label>
        </div>
        <label class="f"><span>Email</span><input type="email" id="em" value="${esc(a.email)}" autocomplete="email"><small>Used to sign in. It does not need to receive email.</small></label>
        <div class="row">
          <label class="f"><span>Password</span><input type="password" id="pw" autocomplete="new-password"><small>At least 12 characters, with upper and lower case letters, a number and a symbol.</small></label>
          <label class="f"><span>Password again</span><input type="password" id="pw2" autocomplete="new-password"></label>
        </div>
      </div>
      <div id="err"></div>`,
    [{ label: 'Back', left: true, icon: 'arrow-left', onClick: practice },
      { label: 'Continue', kind: 'primary', icon: 'arrow-right', iconAfter: true, onClick: () => {
        const pw = $('#pw').value;
        Object.assign(a, { firstName: $('#fn').value.trim(), lastName: $('#ln').value.trim(), email: $('#em').value.trim() });
        if (!a.firstName || !a.lastName) return showError('Enter the administrator\'s first and last name.');
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(a.email)) return showError('Enter a valid email address.');
        if (pw.length < 12 || !/[a-z]/.test(pw) || !/[A-Z]/.test(pw) || !/[0-9]/.test(pw) || !/[^A-Za-z0-9]/.test(pw)) return showError('The password needs at least 12 characters, with upper and lower case letters, a number and a symbol.');
        if (pw !== $('#pw2').value) return showError('The two passwords are not the same.');
        a.password = pw;
        options();
      } }], 'Step 3 of 4');
  }

  function options() {
    A.backupDir = A.backupDir || defaults.backupDir || '';
    render('Network and backups', `
      <h1>Other computers and backups</h1>
      <div class="card">
        <h3>${icon('wifi')}The practice's other computers</h3>
        <p class="muted">Let the practice's other computers, on this office network, use AureonCare from this computer. The connection is encrypted.</p>
        <label class="toggle"><input type="checkbox" id="lan" ${A.lanEnabled ? 'checked' : ''}><span class="track"></span><span>Allow other computers in the practice</span></label>
        <p class="small faint">Your computer may ask whether to let AureonCare accept network connections: choose Allow (private networks only).</p>
      </div>
      <div class="card">
        <h3>${icon('hard-drive')}Backups</h3>
        <p class="muted">AureonCare backs up every night at 2 am (or when this computer is next on) and keeps the last 14 backups. They are encrypted. For safety, choose a folder on a USB drive, a network drive or a synced folder, not only this computer.</p>
        <div style="display:flex;gap:10px;align-items:center"><input type="text" id="bd" value="${esc(A.backupDir)}" readonly><button class="btn" id="pickDir">${icon('folder-open')}Change…</button></div>
      </div>
      <div id="err"></div>`,
    [{ label: 'Back', left: true, icon: 'arrow-left', onClick: admin },
      { label: 'Set up AureonCare', kind: 'primary', icon: 'arrow-right', iconAfter: true, onClick: () => { A.lanEnabled = $('#lan').checked; install(); } }], 'Step 4 of 4');
    $('#pickDir').onclick = async () => { const d = await window.ac.pickFolder({ title: 'Folder for AureonCare backups' }); if (d) { A.backupDir = d; $('#bd').value = d; } };
  }

  function install() {
    const steps = ['Creating the practice database', 'Starting the database', 'Preparing the database', 'Creating your practice and administrator', 'Starting AureonCare'];
    render('Setting up', `
      <h1>Setting up AureonCare</h1>
      <p class="lead">This takes a minute or two. Please keep this window open.</p>
      <ul class="progress" id="prog">${steps.map((s, i) => `<li data-i="${i + 1}">${icon('circle-check')}${esc(s)}</li>`).join('')}</ul>
      <div id="err"></div>`, [], '');
    window.ac.onProgress((p) => {
      document.querySelectorAll('#prog li').forEach((li) => {
        const i = Number(li.dataset.i);
        li.className = i < p.step ? 'done' : i === p.step ? 'now' : '';
        li.querySelector('svg').outerHTML = i === p.step ? icon('loader-circle', 'spin') : icon('circle-check');
      });
    });
    window.ac.setupServer({
      practiceName: A.practiceName, country: A.country, timezone: A.timezone, admin: A.admin,
      licence: A.licence, lanEnabled: A.lanEnabled, backupDir: A.backupDir,
    }).then((r) => { A.admin.password = ''; recoveryKey(r.recoveryKey); })
      .catch((e) => {
        showError(e.message);
        actions.innerHTML = '';
        const back = document.createElement('button'); back.className = 'btn'; back.textContent = 'Back'; back.onclick = options; actions.appendChild(back);
      });
  }

  function recoveryKey(key) {
    render('Recovery key', `
      <h1>Your recovery key</h1>
      <p class="lead">Backups are locked with this key. You need it to restore a backup, for example onto a new computer. <b>Print it or write it down, and keep it somewhere safe away from this computer.</b> AureonCare cannot recover it for you.</p>
      <div class="key" id="key">${esc(key)}</div>
      <p style="margin-top:12px"><button class="btn" id="copy">${icon('copy')}Copy</button> <button class="btn" id="print">${icon('printer')}Print</button></p>
      <p class="small muted">You can see it again later from the AureonCare icon in the ${navigator.platform.startsWith('Mac') ? 'menu bar' : 'system tray'} → Server and backups.</p>
      <label class="toggle"><input type="checkbox" id="saved"><span class="track"></span><span>I have printed or written down the recovery key</span></label>`,
    [{ label: 'Finish', kind: 'primary', id: 'finish', icon: 'arrow-right', iconAfter: true, onClick: done }], '');
    $('#finish').disabled = true;
    $('#saved').onchange = (e) => { $('#finish').disabled = !e.target.checked; };
    $('#copy').onclick = () => navigator.clipboard.writeText(key);
    $('#print').onclick = () => window.print();
  }

  function done() {
    render('Ready', `
      <h1>${icon('circle-check', 'lg')} AureonCare is ready</h1>
      <p class="lead">Sign in as <b>${esc(A.admin.email)}</b>. You will be asked to set up two-factor sign-in with an authenticator app.</p>
      <div class="card"><ul class="list small">
        <li>${icon('power')}<span class="grow">AureonCare starts by itself when this computer starts. Closing its window keeps it running for the other computers; it keeps an icon in the ${navigator.platform.startsWith('Mac') ? 'menu bar' : 'system tray'}.</span></li>
        <li>${icon('wifi')}<span class="grow">${A.lanEnabled ? 'On the practice\'s other computers, install AureonCare and choose "Connect to the practice\'s AureonCare". It finds this computer by itself.' : 'Only this computer can use AureonCare. You can allow the practice\'s other computers later, from the AureonCare icon → Server and backups.'}</span></li>
        <li>${icon('hard-drive')}<span class="grow">The first backup runs tonight. You can also back up now from the AureonCare icon.</span></li>
      </ul></div>`,
    [{ label: 'Open AureonCare', kind: 'primary', icon: 'external-link', iconAfter: true, onClick: () => window.ac.openApp() }], '');
  }

  // ── another computer in the practice ─────────────────────────────────────
  async function findServer() {
    render('Find the practice server', `
      <h1>Connect to the practice's AureonCare</h1>
      <p class="lead">${icon('loader-circle', 'spin')} Looking for AureonCare on this network…</p>`,
    [{ label: 'Back', left: true, icon: 'arrow-left', onClick: welcome }], '');
    const found = await window.ac.discover().catch(() => []);
    render('Find the practice server', `
      <h1>Connect to the practice's AureonCare</h1>
      ${found.length ? `<p class="lead">Found on this network:</p><div class="choices">${found.map((f, i) => `
        <button class="choice" data-i="${i}">${icon('server', 'lg')}<div><b>${esc(f.name || f.host)}</b><span>${esc(f.host)} · ${esc(f.url)}</span></div></button>`).join('')}</div>`
        : '<div class="note warn">' + icon('triangle-alert') + '<p>No AureonCare server answered on this network. Check that the main computer is on, AureonCare is running there, and "Allow other computers" is switched on (AureonCare icon → Server and backups). Or enter its address below.</p></div>'}
      <h2>Enter the address</h2>
      <p class="muted small">On the main computer: AureonCare icon → Server and backups shows the address.</p>
      <div style="display:flex;gap:10px"><input type="text" id="addr" placeholder="e.g. 192.168.1.20 or reception-pc"><button class="btn" id="go">Connect</button></div>
      <div id="err"></div>`,
    [{ label: 'Back', left: true, icon: 'arrow-left', onClick: welcome }, { label: 'Search again', icon: 'rotate-ccw', onClick: findServer }], '');
    document.querySelectorAll('.choice[data-i]').forEach((b) => { b.onclick = () => confirmServer(found[Number(b.dataset.i)]); });
    $('#go').onclick = async () => {
      const v = $('#addr').value.trim();
      if (!v) return showError('Enter the main computer\'s address.');
      busy('go', true, 'Connecting');
      try { confirmServer(await window.ac.probe(v)); } catch (e) { showError(e.message); busy('go', false, 'Connect'); }
    };
  }

  function confirmServer(server) {
    render('Check the connection', `
      <h1>Check it is your practice's computer</h1>
      <p class="lead">To make sure this computer is talking to your practice's AureonCare and nothing in between, compare this code with the one on the main computer (AureonCare icon → Server and backups).</p>
      <div class="card"><b>${esc(server.name || server.host)}</b> <span class="muted">${esc(server.url)}</span>
        <div class="key fp" style="margin-top:10px">${esc(server.fingerprint || 'unknown')}</div></div>
      <div id="err"></div>`,
    [{ label: 'Back', left: true, icon: 'arrow-left', onClick: findServer },
      { label: 'The codes match: connect', kind: 'primary', icon: 'shield-check', onClick: async () => {
        if (!server.fingerprint) return showError('This server did not show a certificate code. Check that AureonCare is up to date on the main computer.');
        try { await window.ac.setupClient(server); await window.ac.openApp(); } catch (e) { showError(e.message); }
      } }], '');
  }

  // ── restore ────────────────────────────────────────────────────────────────
  let restoreFile = null;
  function restorePick() {
    render('Restore a backup', `
      <h1>Restore from a backup</h1>
      <p class="lead">Choose an AureonCare backup file (it ends in <b>.acbackup</b>) and enter the recovery key that was shown when AureonCare was first set up.</p>
      <div class="card">
        <button class="btn" id="pick">${icon('folder-open')}Choose the backup…</button> <span class="muted small" id="picked">${esc(restoreFile || '')}</span>
        <label class="f" style="margin-top:14px"><span>Recovery key</span><input type="text" id="rk" spellcheck="false" autocomplete="off" placeholder="XXXXXXX-XXXXXXX-…"></label>
      </div>
      <div id="err"></div>`,
    [{ label: 'Back', left: true, icon: 'arrow-left', onClick: welcome },
      { label: 'Restore', kind: 'primary', id: 'go', icon: 'archive-restore', onClick: async () => {
        const key = $('#rk').value.trim();
        if (!restoreFile) return showError('Choose the backup file.');
        if (key.replace(/[^A-Za-z0-9]/g, '').length !== 56) return showError('The recovery key has 56 letters and digits (8 groups of 7).');
        busy('go', true, 'Restoring… this can take a few minutes');
        try { await window.ac.restore({ file: restoreFile, recoveryKey: key }); restored(); }
        catch (e) { showError(e.message); busy('go', false, 'Restore'); }
      } }], '');
    $('#pick').onclick = async () => {
      const r = await window.ac.pickFile({ title: 'AureonCare backup', extensions: ['acbackup'] });
      if (r) { restoreFile = r.file; $('#picked').textContent = r.file; }
    };
  }

  function restored() {
    render('Restored', `
      <h1>${icon('circle-check', 'lg')} AureonCare is restored</h1>
      <p class="lead">The practice's records, documents and settings are back, as they were when the backup was made. Everyone signs in as before.</p>
      <div class="note info">${icon('wifi')}<p>If this computer replaces the old main computer, connect the practice's other computers to it again (on each: AureonCare icon → Connection → Connect to another).</p></div>`,
    [{ label: 'Open AureonCare', kind: 'primary', icon: 'external-link', iconAfter: true, onClick: () => window.ac.openApp() }], '');
  }

  window.ac.defaults().then((d) => { defaults = d || {}; }).catch(() => {}).finally(welcome);
})();
