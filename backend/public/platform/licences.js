/* Platform console — Licences tab: licences for practices that run AureonCare on their own
 * computer (routes/platformLicences.js). Plain DOM, helpers borrowed from console.js
 * (window.ACConsole); everything from the server is escaped before it is inserted.
 */
(function () {
  'use strict';
  var C = window.ACConsole;
  if (!C) return;
  var api = C.api, esc = C.esc, toast = C.toast, $ = C.$;
  var tenants = [];

  function limit(n) { return Number(n) === -1 ? 'Unlimited' : esc(n); }
  function day(d) { return d ? esc(String(d).slice(0, 10)) : '—'; }
  function inYear() { var d = new Date(); d.setFullYear(d.getFullYear() + 1); d.setDate(d.getDate() - 1); return d.toISOString().slice(0, 10); }
  function stateOf(l) {
    if (l.status === 'revoked') return '<span class="pill void">revoked</span>';
    var t = new Date().toISOString().slice(0, 10);
    var until = String(l.validUntil).slice(0, 10);
    if (until < t) return '<span class="pill overdue">ended</span>';
    var days = Math.round((Date.parse(until) - Date.parse(t)) / 86400000);
    return days <= 45 ? '<span class="pill partially_paid">ends in ' + days + ' d</span>' : '<span class="pill paid">active</span>';
  }

  function saveFile(name, text) {
    var url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
    var a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 5000);
  }

  async function load() {
    var body = $('licBody');
    body.innerHTML = '<p class="muted">Loading…</p>';
    try {
      var res = await Promise.all([api('/licences'), api('/tenants').catch(function () { return []; }), api('/licences/connect').catch(function () { return []; })]);
      tenants = res[1] || [];
      render(res[0] || []);
      renderConnect(res[2] || []);
    } catch (e) { body.innerHTML = '<p class="error">' + esc(e.message) + '</p>'; }
  }

  // Installations using AureonCare Connect. Deliveries waiting for them are sealed to their own
  // key; only the count is known here.
  function renderConnect(list) {
    var box = document.createElement('div');
    box.className = 'card';
    var rows = list.map(function (r) {
      return '<tr><td>' + esc(r.practice_name || '') + '<div class="muted small">' + esc(r.licence_number || '') + '</div></td>' +
        '<td>' + esc((r.services || []).join(', ') || '—') + '</td>' +
        '<td>' + esc((r.numbers || []).join(', ') || '—') + '</td>' +
        '<td>' + (r.last_seen_at ? esc(new Date(r.last_seen_at).toLocaleString()) : '—') + '</td>' +
        '<td>' + esc(String(r.waiting || 0)) + '</td>' +
        '<td>' + (r.status === 'active' ? '<span class="pill ok">On</span>' : '<span class="pill">Off' + (r.disabled_reason ? ' (' + esc(r.disabled_reason) + ')' : '') + '</span>') +
        (r.terms_accepted_by ? '<div class="muted small">by ' + esc(r.terms_accepted_by) + '</div>' : '') + '</td></tr>';
    }).join('');
    box.innerHTML = '<h3>AureonCare Connect</h3><p class="muted small">Installed servers relaying WhatsApp and Zoom through the cloud. What waits for them is encrypted to their own key; only the count shows here.</p>' +
      (list.length ? '<table><thead><tr><th>Practice</th><th>Services</th><th>WhatsApp numbers</th><th>Last contact</th><th>Waiting</th><th>State</th></tr></thead><tbody>' + rows + '</tbody></table>'
        : '<p class="muted">No installation has switched Connect on.</p>');
    $('licBody').appendChild(box);
  }

  function render(list) {
    var rows = list.map(function (l) {
      return '<tr class="click" data-id="' + esc(l.id) + '"><td>' + esc(l.number) + '</td><td>' + esc(l.licensee) +
        (l.contactEmail ? '<div class="muted small">' + esc(l.contactEmail) + '</div>' : '') + '</td>' +
        '<td>' + limit(l.maxProviders) + '</td><td>' + limit(l.maxLocations) + '</td>' +
        '<td>' + day(l.validFrom) + ' – ' + day(l.validUntil) + '</td><td>' + stateOf(l) + '</td></tr>';
    }).join('');
    var opts = '<option value="">— none —</option>' + tenants.map(function (t) { return '<option value="' + esc(t.id) + '">' + esc(t.name) + '</option>'; }).join('');
    $('licBody').innerHTML =
      '<div class="card"><h3>Issue a licence</h3>' +
      '<p class="muted small">For a practice that installs AureonCare on its own computer. Send them the licence file with the installer; they add it during setup, or later under Settings → Licence. The installed server checks it offline.</p>' +
      '<form id="licForm" class="row wrap">' +
      '<label>Practice (licensee)<input name="licensee" required maxlength="200"></label>' +
      '<label>Contact email<input name="contactEmail" type="email"></label>' +
      '<label>Country<input name="country" maxlength="2" placeholder="DE" style="width:5em"></label>' +
      '<label>Providers<input name="maxProviders" type="number" min="1" placeholder="Unlimited"></label>' +
      '<label>Locations<input name="maxLocations" type="number" min="1" placeholder="Unlimited"></label>' +
      '<label>Valid from<input name="validFrom" type="date" value="' + new Date().toISOString().slice(0, 10) + '"></label>' +
      '<label>Valid until<input name="validUntil" type="date" required value="' + inYear() + '"></label>' +
      '<label>Billed to (ledger customer)<select name="tenantId">' + opts + '</select></label>' +
      '<label style="width:100%">Notes (not on the licence)<input name="notes" maxlength="2000"></label>' +
      '<p style="width:100%"><button type="submit" class="primary">Issue licence</button></p></form></div>' +
      '<div id="licDetail"></div>' +
      '<div class="card"><h3>Licences issued</h3>' + (list.length
        ? '<table><thead><tr><th>Number</th><th>Practice</th><th>Providers</th><th>Locations</th><th>Valid</th><th>Status</th></tr></thead><tbody>' + rows + '</tbody></table>'
        : '<p class="muted">None yet.</p>') + '</div>';

    $('licForm').onsubmit = async function (e) {
      e.preventDefault();
      var f = e.target, data = {};
      ['licensee', 'contactEmail', 'country', 'maxProviders', 'maxLocations', 'validFrom', 'validUntil', 'tenantId', 'notes'].forEach(function (k) { data[k] = f[k].value.trim(); });
      try {
        var l = await api('/licences', { method: 'POST', body: data });
        toast('Licence ' + l.number + ' issued.');
        await load();
        show(l.id);
      } catch (err) { toast(err.message, true); }
    };
    Array.prototype.forEach.call(document.querySelectorAll('#licBody tr.click'), function (tr) {
      tr.onclick = function () { show(tr.dataset.id); };
    });
  }

  async function show(id) {
    var box = $('licDetail');
    try {
      var l = await api('/licences/' + encodeURIComponent(id));
      box.innerHTML = '<div class="card"><div class="row between"><h3>' + esc(l.number) + ' — ' + esc(l.licensee) + '</h3>' + stateOf(l) + '</div>' +
        '<p class="small">Providers: ' + limit(l.maxProviders) + ' · Locations: ' + limit(l.maxLocations) + ' · Valid ' + day(l.validFrom) + ' – ' + day(l.validUntil) +
        (l.tenantName ? ' · Billed to ' + esc(l.tenantName) : '') + ' · Issued by ' + esc(l.issuedBy || '—') + '</p>' +
        (l.notes ? '<p class="small muted">' + esc(l.notes) + '</p>' : '') +
        (l.status === 'revoked' ? '<p class="small error">Revoked ' + day(l.revokedAt) + ': ' + esc(l.revokeReason) + '</p>' : '') +
        '<textarea readonly rows="6" style="width:100%;font-family:monospace;font-size:12px" id="licText">' + esc(l.licenceText) + '</textarea>' +
        '<p class="row"><button type="button" id="licSave" class="primary">Download licence file</button>' +
        '<button type="button" id="licCopy">Copy</button>' +
        (l.status === 'active' ? '<button type="button" id="licRevoke">Revoke</button>' : '') + '</p>' +
        '<p class="muted small">A server that is offline can\'t be told about a revocation: a revoked licence keeps working there until its end date. To change terms, issue a replacement.</p></div>';
      $('licSave').onclick = function () {
        api('/licences/' + encodeURIComponent(id) + '/download').catch(function () {}); // records the download
        saveFile('AureonCare-' + l.number + '.aclicence', l.licenceText);
      };
      $('licCopy').onclick = function () {
        navigator.clipboard.writeText(l.licenceText).then(function () { toast('Copied.'); }, function () { $('licText').select(); });
      };
      if ($('licRevoke')) $('licRevoke').onclick = async function () {
        var reason = window.prompt('Why is this licence being revoked?');
        if (!reason) return;
        try { await api('/licences/' + encodeURIComponent(id) + '/revoke', { method: 'POST', body: { reason: reason } }); toast('Revoked.'); await load(); show(id); }
        catch (err) { toast(err.message, true); }
      };
      box.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } catch (e) { toast(e.message, true); }
  }

  window.ACLicences = { load: load };
})();
