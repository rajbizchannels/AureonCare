/* Platform console — Ledger tab: AureonCare's own books (routes/platformLedger.js).
 *
 * Plain DOM like console.js, whose helpers it borrows (window.ACConsole). Everything
 * server-provided is escaped before it is inserted. Amounts travel in minor units (cents)
 * and are entered in major units.
 */
(function () {
  'use strict';
  var C = window.ACConsole;
  if (!C) return;
  var api = C.api, esc = C.esc, toast = C.toast, $ = C.$;
  var BASE = '/ledger';
  var state = { tab: 'overview', currency: null, tenants: [], accounts: [], settings: null };

  // ── helpers ────────────────────────────────────────────────────────────────
  function money(minor, cur) {
    var c = String(cur || state.currency || 'usd').toUpperCase();
    try { return new Intl.NumberFormat(undefined, { style: 'currency', currency: c }).format(Number(minor || 0) / 100); }
    catch (e) { return (Number(minor || 0) / 100).toFixed(2) + ' ' + c; }
  }
  function day(d) { return d ? '<span style="white-space:nowrap">' + esc(String(d).slice(0, 10)) + '</span>' : '—'; }
  function today() { return new Date().toISOString().slice(0, 10); }
  function yearStart() { return today().slice(0, 4) + '-01-01'; }
  function monthStart() { return today().slice(0, 8) + '01'; }
  function q(params) {
    var parts = [];
    Object.keys(params).forEach(function (k) {
      if (params[k] !== undefined && params[k] !== null && params[k] !== '') parts.push(encodeURIComponent(k) + '=' + encodeURIComponent(params[k]));
    });
    return parts.length ? '?' + parts.join('&') : '';
  }
  function body() { return $('lgBody'); }
  function pill(status, dueDate) {
    var s = status;
    if ((status === 'open' || status === 'partially_paid') && dueDate && String(dueDate).slice(0, 10) < today()) s = 'overdue';
    return '<span class="pill ' + esc(s) + '">' + esc(s.replace('_', ' ')) + '</span>';
  }
  function tenantOptions(selected, blank) {
    return (blank ? '<option value="">' + esc(blank) + '</option>' : '') + state.tenants.map(function (t) {
      return '<option value="' + esc(t.id) + '"' + (t.id === selected ? ' selected' : '') + '>' + esc(t.name) + '</option>';
    }).join('');
  }
  function accountOptions(filter, selected) {
    return state.accounts.filter(function (a) { return a.active && (!filter || filter(a)); }).map(function (a) {
      return '<option value="' + esc(a.code) + '"' + (a.code === selected ? ' selected' : '') + '>' + esc(a.code + ' ' + a.name) + '</option>';
    }).join('');
  }
  function table(cols, rows, opts) {
    opts = opts || {};
    if (!rows.length) return '<p class="muted">' + esc(opts.empty || 'Nothing yet.') + '</p>';
    return '<table><thead><tr>' + cols.map(function (c) { return '<th' + (c.n ? ' class="n"' : '') + '>' + esc(c.h) + '</th>'; }).join('') +
      '</tr></thead><tbody>' + rows.map(function (r) {
        return '<tr' + (opts.rowAttr ? ' ' + opts.rowAttr(r) : '') + '>' + cols.map(function (c) {
          return '<td' + (c.n ? ' class="n"' : '') + '>' + c.v(r) + '</td>';
        }).join('') + '</tr>';
      }).join('') + (opts.foot || '') + '</tbody></table>';
  }
  async function busy(btn, fn) {
    if (btn) btn.disabled = true;
    try { return await fn(); } catch (e) { toast(e.message, true); } finally { if (btn) btn.disabled = false; }
  }
  function ask(label, min) {
    var v = window.prompt(label);
    if (v == null) return null;
    v = v.trim();
    if (v.length < (min || 5)) { toast('Please give at least ' + (min || 5) + ' characters.', true); return null; }
    return v;
  }
  function printUrl(path) { return '/api/platform' + BASE + path; }

  // ── load ───────────────────────────────────────────────────────────────────
  async function load() {
    try {
      var res = await Promise.all([api('/tenants'), api(BASE + '/accounts'), api(BASE + '/settings'), api(BASE + '/currencies')]);
      state.tenants = res[0] || []; state.accounts = res[1] || []; state.settings = res[2];
      var curs = res[3] || [];
      if (!curs.length) curs = ['usd'];
      if (!state.currency || curs.indexOf(state.currency) < 0) state.currency = curs.indexOf('eur') >= 0 ? 'eur' : curs[0];
      $('lgCurrency').innerHTML = curs.map(function (c) {
        return '<option value="' + esc(c) + '"' + (c === state.currency ? ' selected' : '') + '>' + esc(c.toUpperCase()) + '</option>';
      }).join('');
      render();
    } catch (e) { body().innerHTML = '<p class="error">' + esc(e.message) + '</p>'; }
  }
  $('lgCurrency').addEventListener('change', function () { state.currency = this.value; render(); });
  $('lgTabs').addEventListener('click', function (e) {
    var b = e.target.closest('button[data-lg]');
    if (!b) return;
    state.tab = b.dataset.lg;
    Array.prototype.forEach.call($('lgTabs').querySelectorAll('button'), function (x) { x.classList.toggle('active', x === b); });
    render();
  });
  function render() {
    body().innerHTML = '<p class="muted">Loading…</p>';
    ({ overview: overview, invoices: invoices, payments: payments, credits: credits, receivables: receivables,
       journal: journal, reports: reports, periods: periods, accounts: accounts, settings: settings }[state.tab] || overview)()
      .catch(function (e) { body().innerHTML = '<p class="error">' + esc(e.message) + '</p>'; });
  }

  // ── overview ───────────────────────────────────────────────────────────────
  async function overview() {
    var o = await api(BASE + '/overview' + q({ currency: state.currency }));
    function stat(k, v, cls) { return '<div class="stat"><div class="k">' + esc(k) + '</div><div class="v ' + (cls || '') + '">' + v + '</div></div>'; }
    body().innerHTML =
      '<div class="stats">' +
        stat('Cash (bank + Stripe)', money(o.cash)) + stat('Bank', money(o.bank)) + stat('Stripe balance', money(o.stripe)) +
        stat('Owed by practices', money(o.receivable)) +
        stat('Overdue', money(o.overdueMinor) + ' <span class="small muted">(' + o.overdueInvoices + ')</span>', o.overdueMinor > 0 ? 'neg' : '') +
        stat('Open invoices', String(o.openInvoices)) + stat('Tax payable', money(o.taxPayable)) +
        stat('Revenue this month', money(o.revenueMonth)) + stat('Net income this month', money(o.netIncomeMonth), o.netIncomeMonth < 0 ? 'neg' : '') +
        stat('Revenue this year', money(o.revenueYear)) + stat('Net income this year', money(o.netIncomeYear), o.netIncomeYear < 0 ? 'neg' : '') +
      '</div>' +
      '<p class="small muted">Stripe payments, refunds and adjustments from the Billing tab are posted automatically' +
      (o.unpostedEvents ? '; <strong>' + o.unpostedEvents + '</strong> could not be posted yet. <button id="lgSync">Try again</button>' : '.') + '</p>' +
      '<div class="card"><h3>Monthly invoicing</h3><p class="small muted">Invoices the practices AureonCare bills itself (not through Stripe) for their plan and extra places. ' +
      'Automatic invoicing on the 1st is <strong>' + (state.settings && state.settings.auto_invoice ? 'on' : 'off') + '</strong> (Settings).</p>' +
      '<div class="row"><label style="margin:0">Month <input id="lgRunMonth" type="month" value="' + today().slice(0, 7) + '" style="width:auto"></label>' +
      '<button id="lgRunPreview">Preview</button><button id="lgRunIssue" class="primary" hidden>Issue these invoices</button></div><div id="lgRunOut"></div></div>';
    var sync = $('lgSync');
    if (sync) sync.addEventListener('click', function () { busy(sync, async function () { var r = await api(BASE + '/sync', { method: 'POST' }); toast(r.posted + ' posted'); overview(); }); });
    $('lgRunPreview').addEventListener('click', function () { runInvoicing(true, this); });
    $('lgRunIssue').addEventListener('click', function () {
      var n = document.querySelectorAll('.lgRunPick:checked').length;
      if (!window.confirm('Issue ' + n + ' invoice(s) now, for the ticked practices? They are posted to the books straight away.')) return;
      runInvoicing(false, this);
    });
  }
  async function runInvoicing(dryRun, btn) {
    await busy(btn, async function () {
      var picked = dryRun ? null : Array.prototype.map.call(document.querySelectorAll('.lgRunPick:checked'), function (c) { return c.value; });
      if (picked && !picked.length) { toast('Tick at least one practice to invoice.', true); return; }
      var r = await api(BASE + '/invoices/run', { method: 'POST', body: { period: $('lgRunMonth').value, dryRun: dryRun, tenantIds: picked } });
      var drafts = r.results.filter(function (x) { return x.draft || x.invoiceId; });
      var problems = r.results.filter(function (x) { return x.error; });
      var skipped = r.results.filter(function (x) { return x.skipped; });
      var reasons = {};
      skipped.forEach(function (x) { var k = String(x.skipped).replace(/ \(.*\)$/, '').replace(/until .*/, 'until a later date'); reasons[k] = (reasons[k] || 0) + 1; });
      $('lgRunOut').innerHTML = (drafts.length ? table([
        { h: '', v: function (x) { return x.draft ? '<input type="checkbox" class="lgRunPick" value="' + esc(x.tenantId) + '" checked aria-label="Invoice ' + esc(x.tenantName) + '">' : ''; } },
        { h: 'Practice', v: function (x) { return esc(x.tenantName); } },
        { h: dryRun ? 'Will be invoiced for' : 'Result', v: function (x) {
          if (x.draft) return x.draft.lines.map(function (l) { return esc(l.description) + (l.quantity > 1 ? ' × ' + l.quantity : ''); }).join('<br>');
          return 'Issued ' + esc(x.invoiceNumber);
        } },
        { h: 'Amount', n: true, v: function (x) {
          return x.draft ? money(x.draft.subtotalMinor, x.draft.currency) + ' <span class="small muted">+ tax</span>' : money(x.totalMinor, x.currency);
        } },
      ], drafts) : '<p class="muted">' + (dryRun ? 'No practice is due an invoice for this month.' : 'No invoices were issued.') + '</p>') +
        (problems.length ? '<p class="error">' + problems.map(function (x) { return esc(x.tenantName + ': ' + x.error); }).join('<br>') + '</p>' : '') +
        (skipped.length ? '<details><summary class="small muted">' + skipped.length + ' practice(s) not invoiced: ' +
          esc(Object.keys(reasons).map(function (k) { return reasons[k] + ' ' + k.toLowerCase(); }).join(', ')) + '</summary>' +
          table([{ h: 'Practice', v: function (x) { return esc(x.tenantName); } }, { h: 'Why not', v: function (x) { return esc(x.skipped); } }], skipped) + '</details>' : '');
      var future = $('lgRunMonth').value > today().slice(0, 7);
      if (dryRun && future) {
        $('lgRunOut').insertAdjacentHTML('afterbegin', '<p class="small muted">A preview of next month. These invoices can be issued from the 1st' +
          (state.settings && state.settings.auto_invoice ? ', when the automatic run issues them.' : '.') + '</p>');
      }
      $('lgRunIssue').hidden = !dryRun || !drafts.length || future;
      if (!dryRun) { toast(drafts.length + ' invoice(s) issued'); state.settings = await api(BASE + '/settings'); }
    });
  }

  // ── invoices ───────────────────────────────────────────────────────────────
  async function invoices(filter) {
    filter = filter || state.invFilter || { status: 'unpaid' };
    state.invFilter = filter;
    var rows = await api(BASE + '/invoices' + q({ status: filter.status, tenantId: filter.tenantId }));
    rows = rows.filter(function (i) { return i.currency === state.currency; });
    body().innerHTML =
      '<div class="row between"><div class="row">' +
        '<select id="lgInvStatus" style="width:auto">' + [['unpaid', 'Unpaid'], ['overdue', 'Overdue'], ['', 'All'], ['paid', 'Paid'], ['void', 'Void'], ['written_off', 'Written off']].map(function (o) {
          return '<option value="' + o[0] + '"' + (o[0] === (filter.status || '') ? ' selected' : '') + '>' + o[1] + '</option>';
        }).join('') + '</select>' +
        '<select id="lgInvTenant" style="width:auto">' + tenantOptions(filter.tenantId, 'All practices') + '</select></div>' +
        '<button id="lgNewInv" class="primary">New invoice</button></div>' +
      '<div id="lgInvForm"></div>' +
      table([
        { h: 'Number', v: function (i) { return esc(i.invoice_number); } },
        { h: 'Practice', v: function (i) { return esc(i.tenant_name); } },
        { h: 'Issued', v: function (i) { return day(i.issue_date); } },
        { h: 'Due', v: function (i) { return day(i.due_date); } },
        { h: 'Total', n: true, v: function (i) { return money(i.total_minor, i.currency); } },
        { h: 'Balance', n: true, v: function (i) { return money(i.balance_minor, i.currency); } },
        { h: 'Status', v: function (i) { return pill(i.status, i.due_date); } },
      ], rows, { rowAttr: function (i) { return 'class="click" data-inv="' + esc(i.id) + '"'; }, empty: 'No invoices match.' }) +
      '<div id="lgInvDetail"></div>';
    $('lgInvStatus').addEventListener('change', function () { invoices({ status: this.value, tenantId: $('lgInvTenant').value }); });
    $('lgInvTenant').addEventListener('change', function () { invoices({ status: $('lgInvStatus').value, tenantId: this.value }); });
    $('lgNewInv').addEventListener('click', invoiceForm);
    body().querySelectorAll('tr[data-inv]').forEach(function (tr) { tr.addEventListener('click', function () { invoiceDetail(tr.dataset.inv); }); });
  }

  function lineRow() {
    return '<tr><td><input name="d" placeholder="Description" required></td><td><input name="qt" type="number" min="0.001" step="any" value="1" style="width:70px"></td>' +
      '<td><input name="u" type="number" step="0.01" placeholder="0.00" style="width:100px"></td>' +
      '<td><select name="a">' + accountOptions(function (a) { return a.type === 'revenue' && a.subtype !== 'contra'; }, '4090') + '</select></td>' +
      '<td><button type="button" class="link" data-rm>Remove</button></td></tr>';
  }
  function invoiceForm() {
    var s = state.settings || {};
    $('lgInvForm').innerHTML = '<form id="lgInvF" class="card inline"><h3>New invoice</h3>' +
      '<label>Practice<select name="tenantId" required>' + tenantOptions(null, 'Choose…') + '</select></label>' +
      '<label>Currency<input name="currency" value="' + esc(state.currency.toUpperCase()) + '" maxlength="3" required></label>' +
      '<label>Issue date<input name="issueDate" type="date" value="' + today() + '"></label>' +
      '<label>Due date <span class="small">(blank: ' + esc(s.payment_terms_days) + ' days)</span><input name="dueDate" type="date"></label>' +
      '<label>' + esc(s.tax_label || 'Tax') + ' % <span class="small">(blank: practice or default rate)</span><input name="taxRate" type="number" min="0" max="99" step="0.001"></label>' +
      '<label>Notes<input name="notes"></label>' +
      '<table class="lines"><thead><tr><th>Description</th><th>Qty</th><th>Unit price</th><th>Revenue account</th><th></th></tr></thead><tbody>' + lineRow() + '</tbody></table>' +
      '<p class="row"><button type="button" id="lgAddLine">Add line</button><button type="submit" class="primary">Issue invoice</button><button type="button" id="lgCancelInv">Cancel</button></p></form>';
    var f = $('lgInvF');
    $('lgAddLine').addEventListener('click', function () { f.querySelector('tbody').insertAdjacentHTML('beforeend', lineRow()); });
    $('lgCancelInv').addEventListener('click', function () { $('lgInvForm').innerHTML = ''; });
    f.addEventListener('click', function (e) { if (e.target.matches('[data-rm]') && f.querySelectorAll('tbody tr').length > 1) e.target.closest('tr').remove(); });
    f.addEventListener('submit', function (e) {
      e.preventDefault();
      var btn = f.querySelector('button[type=submit]');
      busy(btn, async function () {
        var lines = Array.prototype.map.call(f.querySelectorAll('tbody tr'), function (tr) {
          return { description: tr.querySelector('[name=d]').value, quantity: tr.querySelector('[name=qt]').value,
            unitPrice: tr.querySelector('[name=u]').value, account: tr.querySelector('[name=a]').value };
        });
        var inv = await api(BASE + '/invoices', { method: 'POST', body: { tenantId: f.tenantId.value, currency: f.currency.value, issueDate: f.issueDate.value,
          dueDate: f.dueDate.value || null, taxRate: f.taxRate.value, notes: f.notes.value, lines: lines } });
        toast('Invoice ' + inv.invoice_number + ' issued');
        await invoices();
        invoiceDetail(inv.id);
      });
    });
  }

  async function invoiceDetail(id) {
    var i = await api(BASE + '/invoices/' + id);
    var open = i.status === 'open' || i.status === 'partially_paid';
    var el = $('lgInvDetail');
    el.innerHTML = '<div class="card"><div class="row between"><h3>' + esc(i.invoice_number) + ' · ' + esc(i.tenant_name) + ' ' + pill(i.status, i.due_date) + '</h3>' +
      '<div class="row"><a href="' + esc(printUrl('/invoices/' + i.id + '/print')) + '" target="_blank" rel="noopener">Print</a>' +
      '<a href="' + esc(printUrl('/invoices/' + i.id + '/pdf')) + '" download>PDF</a>' +
      '<a href="' + esc(printUrl('/invoices/' + i.id + '/xrechnung.xml')) + '" download title="E-invoice (XRechnung 3.0, EN 16931)">XRechnung</a>' +
      (i.status !== 'void' ? '<button data-a="email">Email</button>' : '') +
      (open ? '<button data-a="pay">Record payment</button>' : '') +
      (i.status !== 'void' ? '<button data-a="credit">Credit note</button>' : '') +
      (open ? '<button data-a="writeoff">Write off</button>' : '') +
      (i.status === 'open' && !Number(i.paid_minor) && !Number(i.credited_minor) ? '<button data-a="void">Void</button>' : '') + '</div></div>' +
      '<div class="meta">Issued ' + day(i.issue_date) + ' · due ' + day(i.due_date) + (i.period_start ? ' · period ' + day(i.period_start) + ' to ' + day(i.period_end) : '') +
      ' · by ' + esc(i.created_by_label || '') + (i.void_reason ? ' · voided: ' + esc(i.void_reason) : '') + '</div>' +
      table([
        { h: 'Description', v: function (l) { return esc(l.description); } },
        { h: 'Qty', n: true, v: function (l) { return esc(Number(l.quantity)); } },
        { h: 'Unit', n: true, v: function (l) { return money(l.unit_minor, i.currency); } },
        { h: 'Account', v: function (l) { return esc(l.account_code); } },
        { h: 'Amount', n: true, v: function (l) { return money(l.amount_minor, i.currency); } },
      ], i.lines, { foot:
        '<tr><td colspan="4" class="n">' + esc(i.tax_label || 'Tax') + ' ' + Number(i.tax_rate) + '%</td><td class="n">' + money(i.tax_minor, i.currency) + '</td></tr>' +
        '<tr class="tot"><td colspan="4" class="n">Total</td><td class="n">' + money(i.total_minor, i.currency) + '</td></tr>' +
        '<tr><td colspan="4" class="n">Paid / credited / written off</td><td class="n">' + money(Number(i.paid_minor) + Number(i.credited_minor) + Number(i.written_off_minor), i.currency) + '</td></tr>' +
        '<tr class="tot"><td colspan="4" class="n">Balance</td><td class="n">' + money(i.balance_minor, i.currency) + '</td></tr>' }) +
      (i.allocations.length ? '<h3 style="margin-top:12px">Applied</h3>' + table([
        { h: 'From', v: function (a) { return a.credit_note_number ? 'Credit note ' + esc(a.credit_note_number) : 'Payment ' + day(a.received_on) + ' ' + esc(a.method || '') + (a.reference ? ' (' + esc(a.reference) + ')' : ''); } },
        { h: 'Amount', n: true, v: function (a) { return money(a.amount_minor, i.currency); } },
      ], i.allocations) : '') + '<div id="lgInvMail"></div><div id="lgInvAct"></div></div>';
    el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    emailHistory($('lgInvMail'), i.id);
    el.onclick = function (e) {
      var b = e.target.closest('button[data-a]');
      if (!b) return;
      var a = b.dataset.a;
      if (a === 'pay') return paymentForm($('lgInvAct'), { tenantId: i.tenant_id, invoiceId: i.id, amount: i.balance_minor / 100, currency: i.currency, after: function () { invoices(); } });
      if (a === 'credit') return creditForm($('lgInvAct'), { invoice: i, after: function () { invoices(); } });
      if (a === 'email') {
        return busy(b, async function () {
          try {
            var r = await api(BASE + '/invoices/' + i.id + '/email', { method: 'POST' });
            toast('Emailed to ' + r.recipient + (r.eInvoice ? ' with the e-invoice' : ''));
          } catch (err) { toast(err.message, true); }
          emailHistory($('lgInvMail'), i.id);
        });
      }
      var reason = ask(a === 'void' ? 'Why is this invoice being voided?' : 'Why is this invoice being written off?');
      if (!reason) return;
      busy(b, async function () {
        await api(BASE + '/invoices/' + i.id + '/' + (a === 'void' ? 'void' : 'write-off'), { method: 'POST', body: { reason: reason } });
        toast(a === 'void' ? 'Invoice voided' : 'Invoice written off');
        await invoices(); invoiceDetail(i.id);
      });
    };
  }

  // ── payments ───────────────────────────────────────────────────────────────
  function paymentForm(el, o) {
    o = o || {};
    el.innerHTML = '<form class="card inline" id="lgPayF"><h3>Record a payment received</h3>' +
      '<label>Practice<select name="tenantId" required ' + (o.invoiceId ? 'disabled' : '') + '>' + tenantOptions(o.tenantId, 'Choose…') + '</select></label>' +
      '<label>Amount<input name="amount" type="number" min="0.01" step="0.01" required value="' + (o.amount ? esc(Number(o.amount).toFixed(2)) : '') + '"></label>' +
      '<label>Currency<input name="currency" maxlength="3" required value="' + esc(String(o.currency || state.currency).toUpperCase()) + '" ' + (o.invoiceId ? 'readonly' : '') + '></label>' +
      '<label>Received on<input name="receivedOn" type="date" value="' + today() + '" max="' + today() + '"></label>' +
      '<label>Method<select name="method"><option value="bank_transfer">Bank transfer</option><option value="direct_debit">Direct debit</option><option value="card">Card</option><option value="cheque">Cheque</option><option value="cash">Cash</option><option value="other">Other</option></select></label>' +
      '<label>Paid into<select name="depositAccount">' + accountOptions(function (a) { return a.type === 'asset' && a.subtype === 'cash'; }, '1000') + '</select></label>' +
      '<label>Reference<input name="reference" placeholder="Bank reference"></label><label>Note<input name="note"></label>' +
      '<p class="small muted" style="width:100%">' + (o.invoiceId ? 'Applied to this invoice; anything over its balance stays as credit for the practice.' : 'Applied to the practice\'s oldest unpaid invoices; anything left over stays as credit.') + '</p>' +
      '<button type="submit" class="primary">Record payment</button> <button type="button" data-x>Cancel</button></form>';
    var f = el.querySelector('form');
    f.querySelector('[data-x]').addEventListener('click', function () { el.innerHTML = ''; });
    f.addEventListener('submit', function (e) {
      e.preventDefault();
      busy(f.querySelector('button[type=submit]'), async function () {
        await api(BASE + '/payments', { method: 'POST', body: { tenantId: o.tenantId || f.tenantId.value, invoiceId: o.invoiceId || null,
          amount: f.amount.value, currency: f.currency.value, receivedOn: f.receivedOn.value, method: f.method.value,
          depositAccount: f.depositAccount.value, reference: f.reference.value, note: f.note.value } });
        toast('Payment recorded');
        el.innerHTML = '';
        if (o.after) o.after(); else payments();
      });
    });
  }
  async function payments() {
    var rows = (await api(BASE + '/payments')).filter(function (p) { return p.currency === state.currency; });
    body().innerHTML = '<div class="row between"><span></span><button id="lgNewPay" class="primary">Record payment</button></div><div id="lgPayForm"></div>' +
      table([
        { h: 'Received', v: function (p) { return day(p.received_on); } },
        { h: 'Practice', v: function (p) { return esc(p.tenant_name); } },
        { h: 'Method', v: function (p) { return esc(String(p.method).replace('_', ' ')) + (p.reference ? ' <span class="small muted">' + esc(p.reference) + '</span>' : ''); } },
        { h: 'Amount', n: true, v: function (p) { return money(p.amount_minor, p.currency); } },
        { h: 'Unapplied', n: true, v: function (p) { return p.unapplied_minor ? money(p.unapplied_minor, p.currency) : ''; } },
        { h: '', v: function (p) { return p.status === 'void' ? '<span class="pill void">void</span>' : '<button data-void="' + esc(p.id) + '">Void</button>'; } },
      ], rows, { empty: 'No payments recorded in ' + state.currency.toUpperCase() + '.' });
    $('lgNewPay').addEventListener('click', function () { paymentForm($('lgPayForm')); });
    body().querySelectorAll('button[data-void]').forEach(function (b) {
      b.addEventListener('click', function () {
        var reason = ask('Why is this payment being voided (e.g. bounced, recorded twice)?');
        if (!reason) return;
        busy(b, async function () { await api(BASE + '/payments/' + b.dataset.void + '/void', { method: 'POST', body: { reason: reason } }); toast('Payment voided'); payments(); });
      });
    });
  }

  // ── credit notes ───────────────────────────────────────────────────────────
  function creditForm(el, o) {
    o = o || {};
    var i = o.invoice;
    el.innerHTML = '<form class="card inline"><h3>Issue a credit note' + (i ? ' against ' + esc(i.invoice_number) : '') + '</h3>' +
      (i ? '' : '<label>Practice<select name="tenantId" required>' + tenantOptions(null, 'Choose…') + '</select></label>' +
        '<label>Currency<input name="currency" maxlength="3" value="' + esc(state.currency.toUpperCase()) + '" required></label>') +
      '<label>Amount before tax<input name="amount" type="number" min="0.01" step="0.01" required></label>' +
      '<label>Tax %<input name="taxRate" type="number" min="0" max="99" step="0.001" value="' + (i ? esc(Number(i.tax_rate)) : '') + '"></label>' +
      '<label style="width:98%">Reason (shown on the credit note)<input name="reason" minlength="5" required></label>' +
      '<button type="submit" class="primary">Issue credit note</button> <button type="button" data-x>Cancel</button></form>';
    var f = el.querySelector('form');
    f.querySelector('[data-x]').addEventListener('click', function () { el.innerHTML = ''; });
    f.addEventListener('submit', function (e) {
      e.preventDefault();
      busy(f.querySelector('button[type=submit]'), async function () {
        var cn = await api(BASE + '/credit-notes', { method: 'POST', body: { invoiceId: i ? i.id : null, tenantId: i ? null : f.tenantId.value,
          currency: i ? null : f.currency.value, amount: f.amount.value, taxRate: f.taxRate.value, reason: f.reason.value } });
        toast('Credit note ' + cn.credit_note_number + ' issued');
        el.innerHTML = '';
        if (o.after) o.after(); else credits();
      });
    });
  }
  async function credits() {
    var rows = (await api(BASE + '/credit-notes')).filter(function (c) { return c.currency === state.currency; });
    body().innerHTML = '<div class="row between"><span class="small muted">A credit note reduces what a practice owes and lowers revenue. To refund money, also record it in the bank (Journal).</span>' +
      '<button id="lgNewCn" class="primary">New credit note</button></div><div id="lgCnForm"></div>' +
      table([
        { h: 'Number', v: function (c) { return '<a href="' + esc(printUrl('/credit-notes/' + c.id + '/print')) + '" target="_blank" rel="noopener">' + esc(c.credit_note_number) + '</a>'; } },
        { h: 'Issued', v: function (c) { return day(c.issue_date); } },
        { h: 'Practice', v: function (c) { return esc(c.tenant_name); } },
        { h: 'Invoice', v: function (c) { return esc(c.invoice_number || ''); } },
        { h: 'Reason', v: function (c) { return esc(c.reason); } },
        { h: 'Total', n: true, v: function (c) { return money(c.total_minor, c.currency); } },
        { h: '', v: function (c) {
          return '<a href="' + esc(printUrl('/credit-notes/' + c.id + '/pdf')) + '" download>PDF</a> · <a href="' + esc(printUrl('/credit-notes/' + c.id + '/xrechnung.xml')) + '" download>XRechnung</a> · ' +
            '<button class="small" data-cnmail="' + esc(c.id) + '">Email</button>';
        } },
      ], rows, { empty: 'No credit notes in ' + state.currency.toUpperCase() + '.' });
    $('lgNewCn').addEventListener('click', function () { creditForm($('lgCnForm')); });
    body().onclick = function (e) {
      var b = e.target.closest('button[data-cnmail]');
      if (!b) return;
      busy(b, async function () {
        try { var r = await api(BASE + '/credit-notes/' + b.dataset.cnmail + '/email', { method: 'POST' }); toast('Emailed to ' + r.recipient); }
        catch (err) { toast(err.message, true); }
      });
    };
  }

  // ── receivables and statements ─────────────────────────────────────────────
  async function receivables() {
    var r = await api(BASE + '/reports/receivables' + q({ currency: state.currency }));
    body().innerHTML = '<p class="small muted">What each practice owes, from the books, with unpaid invoices by how late they are. A negative balance is a credit in the practice\'s favour. Click a practice for its statement and billing details.</p>' +
      table([
        { h: 'Practice', v: function (x) { return esc(x.tenantName); } },
        { h: 'Balance', n: true, v: function (x) { return '<span class="' + (x.balance < 0 ? 'ok' : '') + '">' + money(x.balance) + '</span>'; } },
        { h: 'Not due', n: true, v: function (x) { return x.current ? money(x.current) : ''; } },
        { h: '1-30 days', n: true, v: function (x) { return x.d1_30 ? money(x.d1_30) : ''; } },
        { h: '31-60', n: true, v: function (x) { return x.d31_60 ? money(x.d31_60) : ''; } },
        { h: '61-90', n: true, v: function (x) { return x.d61_90 ? money(x.d61_90) : ''; } },
        { h: 'Over 90', n: true, v: function (x) { return x.d90 ? '<span class="neg">' + money(x.d90) + '</span>' : ''; } },
      ], r.rows, { rowAttr: function (x) { return x.tenantId ? 'class="click" data-t="' + esc(x.tenantId) + '"' : ''; },
        empty: 'No practice owes anything in ' + state.currency.toUpperCase() + '.',
        foot: r.rows.length ? '<tr class="tot"><td>Total</td><td class="n">' + money(r.totals.balance) + '</td><td class="n">' + money(r.totals.current) + '</td><td class="n">' + money(r.totals.d1_30) +
          '</td><td class="n">' + money(r.totals.d31_60) + '</td><td class="n">' + money(r.totals.d61_90) + '</td><td class="n">' + money(r.totals.d90) + '</td></tr>' : '' }) +
      '<div class="card"><h3>Any practice</h3><div class="row"><select id="lgStmtT" style="width:auto">' + tenantOptions(null, 'Choose a practice…') + '</select></div></div><div id="lgStmt"></div>';
    body().querySelectorAll('tr[data-t]').forEach(function (tr) { tr.addEventListener('click', function () { statement(tr.dataset.t); }); });
    $('lgStmtT').addEventListener('change', function () { if (this.value) statement(this.value); });
  }
  async function statement(tenantId, from, to) {
    from = from || yearStart(); to = to || today();
    var res;
    try {
      res = await Promise.all([
        api(BASE + '/practices/' + tenantId + '/statement' + q({ currency: state.currency, from: from, to: to })),
        api(BASE + '/practices/' + tenantId + '/billing'),
      ]);
    } catch (e) {
      $('lgStmt').innerHTML = '<div class="card"><p class="neg">Could not load this practice: ' + esc((e && e.message) || 'error') + '</p></div>';
      return;
    }
    var st = res[0], b = res[1];
    var el = $('lgStmt');
    el.innerHTML = '<div class="card"><div class="row between"><h3>' + esc(b.name) + '</h3><div class="row">' +
      '<label style="margin:0">From <input type="date" id="lgStF" value="' + esc(from) + '" style="width:auto"></label>' +
      '<label style="margin:0">To <input type="date" id="lgStTo" value="' + esc(to) + '" style="width:auto"></label>' +
      '<a target="_blank" rel="noopener" href="' + esc(printUrl('/practices/' + tenantId + '/statement.html' + q({ currency: state.currency, from: from, to: to }))) + '">Print statement</a></div></div>' +
      table([
        { h: 'Date', v: function (l) { return day(l.date); } },
        { h: 'Description', v: function (l) { return esc(l.memo); } },
        { h: 'Charges', n: true, v: function (l) { return l.charge ? money(l.charge) : ''; } },
        { h: 'Payments / credits', n: true, v: function (l) { return l.credit ? money(l.credit) : ''; } },
        { h: 'Balance', n: true, v: function (l) { return money(l.balance); } },
      ], [{ date: from, memo: 'Opening balance', balance: st.opening }].concat(st.lines), { foot: '<tr class="tot"><td>' + esc(to) + '</td><td>Closing balance</td><td></td><td></td><td class="n">' + money(st.closing) + '</td></tr>' }) +
      '<form class="inline" id="lgBillF" style="margin-top:12px"><h3>Billing details</h3>' +
      ((b.from_practice || []).length ? '<p class="small muted" style="width:100%">Filled in from the practice\'s own Practice Settings: ' +
        esc(b.from_practice.join(', ').replace('billing_email', 'billing email')) + '. Invoices use these until you enter different ones here.</p>' : '') +
      '<label>Bill to name<input name="billing_name" value="' + esc(b.billing_name || '') + '" placeholder="' + esc(b.name) + '"></label>' +
      '<label>Billing email<input name="billing_email" type="email" value="' + esc(b.billing_email || '') + '" placeholder="' + esc(b.admin_email || '') + '"></label>' +
      '<label>E-invoice email <span class="small">(blank: billing email)</span><input name="einvoice_email" type="email" value="' + esc(b.einvoice_email || '') + '"></label>' +
      '<label>Street<input name="street" value="' + esc(b.street || '') + '"></label>' +
      '<label>Postcode<input name="postcode" value="' + esc(b.postcode || '') + '" style="width:7em"></label>' +
      '<label>City<input name="city" value="' + esc(b.city || '') + '"></label>' +
      '<label>Country<input name="country" maxlength="2" placeholder="DE" value="' + esc(b.country || '') + '" style="width:4em"></label>' +
      '<label>VAT ID (USt-IdNr.)<input name="vat_id" value="' + esc(b.vat_id || '') + '"></label>' +
      '<label>Their reference <span class="small">(Leitweg-ID or order no.)</span><input name="buyer_reference" value="' + esc(b.buyer_reference || '') + '"></label>' +
      '<label>Tax treatment<select name="tax_category">' + [['', 'Automatic'], ['S', 'Standard rate (S)'], ['AE', 'Reverse charge, EU business (AE)'], ['O', 'Outside EU, not subject to German VAT (O)'], ['E', 'Exempt (E)'], ['Z', 'Zero rated (Z)']].map(function (o) {
        return '<option value="' + o[0] + '"' + ((b.tax_category || '') === o[0] ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('') + '</select></label>' +
      '<label>Address as text <span class="small">(older invoices)</span><input name="billing_address" value="' + esc(b.billing_address || '') + '"></label>' +
      '<label>Tax number<input name="tax_id" value="' + esc(b.tax_id || '') + '"></label>' +
      '<label>Tax % for this practice <span class="small">(blank: default)</span><input name="tax_rate" type="number" min="0" max="99" step="0.001" value="' + esc(b.tax_rate == null ? '' : Number(b.tax_rate)) + '"></label>' +
      '<label>Tax note on invoices <span class="small">(e.g. reverse charge)</span><input name="tax_note" value="' + esc(b.tax_note || '') + '"></label>' +
      '<label>Payment terms, days <span class="small">(blank: default)</span><input name="payment_terms_days" type="number" min="0" max="120" value="' + esc(b.payment_terms_days == null ? '' : b.payment_terms_days) + '"></label>' +
      '<label class="check"><input type="checkbox" name="no_subscription_invoices"' + (b.no_subscription_invoices ? ' checked' : '') + '> Never invoice this practice for its subscription (e.g. AureonCare\'s own practice)</label>' +
      '<label class="check"><input type="checkbox" name="no_billing_emails"' + (b.no_billing_emails ? ' checked' : '') + '> Send this practice no billing emails (invoices are still issued)</label>' +
      '<p style="width:100%"><button type="submit" class="primary">Save billing details</button></p><div id="lgBillReady" style="width:100%"></div></form>' +
      '<div id="lgBillMail"></div></div>';
    el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    readiness($('lgBillReady'), tenantId);
    emailHistory($('lgBillMail'), null, tenantId);
    function reload() { statement(tenantId, $('lgStF').value, $('lgStTo').value); }
    $('lgStF').addEventListener('change', reload); $('lgStTo').addEventListener('change', reload);
    var f = $('lgBillF');
    f.addEventListener('submit', function (e) {
      e.preventDefault();
      busy(f.querySelector('button'), async function () {
        var data = {};
        ['billing_name', 'billing_email', 'billing_address', 'tax_id', 'tax_rate', 'tax_note', 'payment_terms_days',
          'einvoice_email', 'street', 'postcode', 'city', 'country', 'vat_id', 'buyer_reference', 'tax_category'].forEach(function (k) { data[k] = f[k].value; });
        data.no_subscription_invoices = f.no_subscription_invoices.checked;
        data.no_billing_emails = f.no_billing_emails.checked;
        await api(BASE + '/practices/' + tenantId + '/billing', { method: 'PUT', body: data });
        toast('Billing details saved');
        readiness($('lgBillReady'), tenantId);
      });
    });
  }

  // ── journal ────────────────────────────────────────────────────────────────
  var SOURCES = { invoice: 'Invoice', invoice_void: 'Invoice void', payment: 'Payment', payment_void: 'Payment void', credit_note: 'Credit note',
    write_off: 'Write-off', billing_event: 'Stripe / billing', manual: 'Manual', reversal: 'Reversal' };
  async function journal(f) {
    f = f || state.jFilter || { from: monthStart(), to: today() };
    state.jFilter = f;
    var rows = (await api(BASE + '/journal' + q({ from: f.from, to: f.to, source: f.source, q: f.q, limit: 300 }))).filter(function (e) { return e.currency === state.currency; });
    body().innerHTML = '<div class="row between"><div class="row">' +
      '<label style="margin:0">From <input type="date" id="lgJF" value="' + esc(f.from || '') + '" style="width:auto"></label>' +
      '<label style="margin:0">To <input type="date" id="lgJT" value="' + esc(f.to || '') + '" style="width:auto"></label>' +
      '<select id="lgJS" style="width:auto"><option value="">All sources</option>' + Object.keys(SOURCES).map(function (k) { return '<option value="' + k + '"' + (k === f.source ? ' selected' : '') + '>' + SOURCES[k] + '</option>'; }).join('') + '</select>' +
      '<input id="lgJQ" placeholder="Search descriptions" value="' + esc(f.q || '') + '" style="width:180px"></div>' +
      '<div class="row"><a href="' + esc(printUrl('/export.csv' + q({ from: f.from, to: f.to, currency: state.currency }))) + '">Export CSV</a><button id="lgNewJ" class="primary">New journal entry</button></div></div>' +
      '<div id="lgJForm"></div>' +
      table([
        { h: '#', v: function (e) { return esc(e.entry_number); } },
        { h: 'Date', v: function (e) { return day(e.entry_date); } },
        { h: 'Description', v: function (e) { return esc(e.memo) + (e.reversed ? ' <span class="pill void">reversed</span>' : ''); } },
        { h: 'Source', v: function (e) { return esc(SOURCES[e.source] || e.source); } },
        { h: 'Practice', v: function (e) { return esc(e.tenant_name || ''); } },
        { h: 'Amount', n: true, v: function (e) { return money(e.amount_minor, e.currency); } },
      ], rows, { rowAttr: function (e) { return 'class="click" data-e="' + esc(e.id) + '"'; }, empty: 'No entries in this range.' }) + '<div id="lgJDetail"></div>';
    function re() { journal({ from: $('lgJF').value, to: $('lgJT').value, source: $('lgJS').value, q: $('lgJQ').value }); }
    ['lgJF', 'lgJT', 'lgJS'].forEach(function (id) { $(id).addEventListener('change', re); });
    $('lgJQ').addEventListener('keydown', function (e) { if (e.key === 'Enter') re(); });
    $('lgNewJ').addEventListener('click', journalForm);
    body().querySelectorAll('tr[data-e]').forEach(function (tr) { tr.addEventListener('click', function () { entryDetail(tr.dataset.e); }); });
  }
  async function entryDetail(id) {
    var e = await api(BASE + '/journal/' + id);
    var canReverse = !e.reverses_entry_id && !e.reversed_by_id && ['invoice', 'payment', 'credit_note', 'write_off'].indexOf(e.source) < 0;
    var el = $('lgJDetail');
    el.innerHTML = '<div class="card"><div class="row between"><h3>#' + esc(e.entry_number) + ' · ' + day(e.entry_date) + '</h3>' +
      (canReverse ? '<button id="lgRev">Reverse</button>' : '') + '</div>' +
      '<p>' + esc(e.memo) + '</p><div class="meta">' + esc(SOURCES[e.source] || e.source) + ' · posted by ' + esc(e.created_by_label || '') + ' on ' + esc(C.fmt(e.created_at)) +
      (e.reversed_by_number ? ' · reversed by #' + esc(e.reversed_by_number) : '') + '</div>' +
      table([
        { h: 'Account', v: function (l) { return esc(l.account_code + ' ' + l.account_name); } },
        { h: 'Detail', v: function (l) { return esc(l.description || ''); } },
        { h: 'Debit', n: true, v: function (l) { return l.debit_minor ? money(l.debit_minor, e.currency) : ''; } },
        { h: 'Credit', n: true, v: function (l) { return l.credit_minor ? money(l.credit_minor, e.currency) : ''; } },
      ], e.lines) + '</div>';
    el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    var rev = $('lgRev');
    if (rev) rev.addEventListener('click', function () {
      var reason = ask('Why is this entry being reversed?');
      if (!reason) return;
      busy(rev, async function () { var r = await api(BASE + '/journal/' + id + '/reverse', { method: 'POST', body: { reason: reason } }); toast('Reversed by #' + r.entry_number); await journal(); entryDetail(r.id); });
    });
  }
  function jLine() {
    return '<tr><td><select name="a">' + accountOptions(null) + '</select></td><td><select name="t"><option value="">—</option>' + tenantOptions(null) + '</select></td>' +
      '<td><input name="dr" type="number" min="0" step="0.01" style="width:100px"></td><td><input name="cr" type="number" min="0" step="0.01" style="width:100px"></td>' +
      '<td><input name="ds" placeholder="Detail"></td><td><button type="button" class="link" data-rm>Remove</button></td></tr>';
  }
  function journalForm() {
    var el = $('lgJForm');
    el.innerHTML = '<form class="card" id="lgJFm"><h3>New journal entry</h3><p class="small muted">For anything without its own screen: supplier bills, Stripe payouts to the bank (Dr 1000 Bank, Cr 1010 Stripe balance), Stripe fees (Dr 5000, Cr 1010), owner funding, tax paid.</p>' +
      '<div class="inline"><label>Date<input name="date" type="date" value="' + today() + '" required></label><label>Currency<input name="currency" maxlength="3" value="' + esc(state.currency.toUpperCase()) + '" required></label>' +
      '<label style="width:98%">Description<input name="memo" minlength="5" required></label></div>' +
      '<table class="lines"><thead><tr><th>Account</th><th>Practice</th><th>Debit</th><th>Credit</th><th>Detail</th><th></th></tr></thead><tbody>' + jLine() + jLine() + '</tbody></table>' +
      '<p class="row"><button type="button" id="lgJAdd">Add line</button><span id="lgJBal" class="small"></span></p>' +
      '<p class="row"><button type="submit" class="primary">Post entry</button><button type="button" data-x>Cancel</button></p></form>';
    var f = $('lgJFm');
    function bal() {
      var d = 0, c = 0;
      f.querySelectorAll('tbody tr').forEach(function (tr) { d += Math.round((Number(tr.querySelector('[name=dr]').value) || 0) * 100); c += Math.round((Number(tr.querySelector('[name=cr]').value) || 0) * 100); });
      $('lgJBal').innerHTML = 'Debits ' + money(d, f.currency.value) + ' · credits ' + money(c, f.currency.value) + ' · ' +
        (d === c && d > 0 ? '<span class="ok">balanced</span>' : '<span class="neg">difference ' + money(Math.abs(d - c), f.currency.value) + '</span>');
    }
    f.addEventListener('input', bal); bal();
    $('lgJAdd').addEventListener('click', function () { f.querySelector('tbody').insertAdjacentHTML('beforeend', jLine()); });
    f.querySelector('[data-x]').addEventListener('click', function () { el.innerHTML = ''; });
    f.addEventListener('click', function (e) { if (e.target.matches('[data-rm]') && f.querySelectorAll('tbody tr').length > 2) { e.target.closest('tr').remove(); bal(); } });
    f.addEventListener('submit', function (e) {
      e.preventDefault();
      busy(f.querySelector('button[type=submit]'), async function () {
        var lines = Array.prototype.map.call(f.querySelectorAll('tbody tr'), function (tr) {
          return { account: tr.querySelector('[name=a]').value, tenantId: tr.querySelector('[name=t]').value || null,
            debit: tr.querySelector('[name=dr]').value, credit: tr.querySelector('[name=cr]').value, description: tr.querySelector('[name=ds]').value };
        }).filter(function (l) { return Number(l.debit) || Number(l.credit); });
        var r = await api(BASE + '/journal', { method: 'POST', body: { date: f.date.value, currency: f.currency.value, memo: f.memo.value, lines: lines } });
        toast('Entry #' + r.entry_number + ' posted');
        el.innerHTML = '';
        await journal(); entryDetail(r.id);
      });
    });
  }

  // ── reports ────────────────────────────────────────────────────────────────
  async function reports(kind) {
    kind = kind || state.report || 'pl';
    state.report = kind;
    var r = state.reportRange || { from: yearStart(), to: today(), code: '1000' };
    body().innerHTML = '<div class="row"><select id="lgRk" style="width:auto">' +
      [['pl', 'Profit and loss'], ['bs', 'Balance sheet'], ['tb', 'Trial balance'], ['acct', 'Account ledger']].map(function (o) {
        return '<option value="' + o[0] + '"' + (o[0] === kind ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('') + '</select>' +
      (kind === 'pl' || kind === 'acct' ? '<label style="margin:0">From <input type="date" id="lgRf" value="' + esc(r.from) + '" style="width:auto"></label>' : '') +
      '<label style="margin:0">' + (kind === 'pl' || kind === 'acct' ? 'To' : 'As of') + ' <input type="date" id="lgRt" value="' + esc(r.to) + '" style="width:auto"></label>' +
      (kind === 'acct' ? '<select id="lgRa" style="width:auto">' + accountOptions(null, r.code) + '</select>' : '') +
      '<button id="lgRprint">Print</button></div><div id="lgRout"><p class="muted">Loading…</p></div>';
    function re() {
      state.reportRange = { from: $('lgRf') ? $('lgRf').value : r.from, to: $('lgRt').value, code: $('lgRa') ? $('lgRa').value : r.code };
      reports($('lgRk').value);
    }
    ['lgRk', 'lgRf', 'lgRt', 'lgRa'].forEach(function (id) { if ($(id)) $(id).addEventListener('change', re); });
    $('lgRprint').addEventListener('click', function () { window.print(); });
    var out = $('lgRout');
    var cur = state.currency;
    function rowsOf(list) { return list.map(function (a) { return '<tr><td>' + esc(a.code + ' ' + a.name) + '</td><td class="n">' + money(a.balance, cur) + '</td></tr>'; }).join(''); }
    function tot(label, v) { return '<tr class="tot"><td>' + esc(label) + '</td><td class="n">' + money(v, cur) + '</td></tr>'; }
    if (kind === 'pl') {
      var p = await api(BASE + '/reports/profit-and-loss' + q({ currency: cur, from: r.from, to: r.to }));
      out.innerHTML = '<h3>Profit and loss, ' + esc(p.from) + ' to ' + esc(p.to) + '</h3><table><tbody>' +
        '<tr><th colspan="2">Revenue</th></tr>' + rowsOf(p.revenue) + rowsOf(p.contra) + tot('Net revenue', p.totals.netRevenue) +
        '<tr><th colspan="2">Expenses</th></tr>' + rowsOf(p.expenses) + tot('Total expenses', p.totals.expenses) +
        tot('Net income', p.totals.netIncome) + '</tbody></table>';
    } else if (kind === 'bs') {
      var b = await api(BASE + '/reports/balance-sheet' + q({ currency: cur, asOf: r.to }));
      out.innerHTML = '<h3>Balance sheet as of ' + esc(b.asOf) + ' ' + (b.balanced ? '<span class="pill paid">balances</span>' : '<span class="pill overdue">does not balance</span>') + '</h3><table><tbody>' +
        '<tr><th colspan="2">Assets</th></tr>' + rowsOf(b.assets) + tot('Total assets', b.totals.assets) +
        '<tr><th colspan="2">Liabilities</th></tr>' + rowsOf(b.liabilities) + tot('Total liabilities', b.totals.liabilities) +
        '<tr><th colspan="2">Equity</th></tr>' + rowsOf(b.equity) +
        '<tr><td>Earnings of earlier years</td><td class="n">' + money(b.earnings.priorYears, cur) + '</td></tr>' +
        '<tr><td>Earnings this year</td><td class="n">' + money(b.earnings.currentYear, cur) + '</td></tr>' + tot('Total equity', b.totals.equity) +
        tot('Liabilities and equity', b.totals.liabilitiesAndEquity) + '</tbody></table>';
    } else if (kind === 'tb') {
      var t = await api(BASE + '/reports/trial-balance' + q({ currency: cur, asOf: r.to }));
      out.innerHTML = '<h3>Trial balance as of ' + esc(t.asOf) + ' ' + (t.balanced ? '<span class="pill paid">balances</span>' : '<span class="pill overdue">does not balance</span>') + '</h3>' +
        table([
          { h: 'Account', v: function (a) { return esc(a.code + ' ' + a.name); } },
          { h: 'Debit', n: true, v: function (a) { return a.debitBalance ? money(a.debitBalance, cur) : ''; } },
          { h: 'Credit', n: true, v: function (a) { return a.creditBalance ? money(a.creditBalance, cur) : ''; } },
        ], t.lines, { foot: '<tr class="tot"><td>Total</td><td class="n">' + money(t.totals.debit, cur) + '</td><td class="n">' + money(t.totals.credit, cur) + '</td></tr>', empty: 'Nothing posted yet.' });
    } else {
      var l = await api(BASE + '/reports/account/' + encodeURIComponent(r.code) + q({ currency: cur, from: r.from, to: r.to }));
      out.innerHTML = '<h3>' + esc(l.account.code + ' ' + l.account.name) + ', ' + esc(l.from) + ' to ' + esc(l.to) + '</h3>' +
        table([
          { h: 'Date', v: function (x) { return day(x.entry_date); } },
          { h: '#', v: function (x) { return x.entry_number ? esc(x.entry_number) : ''; } },
          { h: 'Description', v: function (x) { return esc(x.memo) + (x.tenant_name ? ' <span class="small muted">' + esc(x.tenant_name) + '</span>' : ''); } },
          { h: 'Debit', n: true, v: function (x) { return x.debit_minor ? money(x.debit_minor, cur) : ''; } },
          { h: 'Credit', n: true, v: function (x) { return x.credit_minor ? money(x.credit_minor, cur) : ''; } },
          { h: 'Balance', n: true, v: function (x) { return money(x.balance, cur); } },
        ], [{ entry_date: l.from, memo: 'Opening balance', balance: l.opening }].concat(l.lines),
        { foot: '<tr class="tot"><td colspan="5">Closing balance</td><td class="n">' + money(l.closing, cur) + '</td></tr>' });
    }
  }

  // ── months ─────────────────────────────────────────────────────────────────
  async function periods() {
    var rows = await api(BASE + '/periods');
    body().innerHTML = '<p class="small muted">Close a month once its books are final: nothing can then be posted into it. A Stripe payment that arrives late for a closed month is posted on the first day of the next open month, and says so. Only an owner can reopen a month.</p>' +
      table([
        { h: 'Month', v: function (p) { return esc(p.period_start.slice(0, 7)); } },
        { h: 'Entries', n: true, v: function (p) { return esc(p.entries); } },
        { h: 'Status', v: function (p) { return '<span class="pill ' + (p.status === 'closed' ? 'closed' : 'active') + '">' + esc(p.status) + '</span>' + (p.note ? ' <span class="small muted">reopened: ' + esc(p.note) + '</span>' : ''); } },
        { h: '', v: function (p) {
          if (p.status === 'closed') return '<button data-re="' + esc(p.period_start.slice(0, 7)) + '">Reopen</button>';
          return p.period_start < monthStart() ? '<button data-cl="' + esc(p.period_start.slice(0, 7)) + '">Close</button>' : '<span class="small muted">current month</span>';
        } },
      ], rows);
    body().querySelectorAll('button[data-cl]').forEach(function (b) {
      b.addEventListener('click', function () {
        if (!window.confirm('Close ' + b.dataset.cl + '? Nothing more can be posted into it.')) return;
        busy(b, async function () { await api(BASE + '/periods/' + b.dataset.cl + '/close', { method: 'POST' }); toast(b.dataset.cl + ' closed'); periods(); });
      });
    });
    body().querySelectorAll('button[data-re]').forEach(function (b) {
      b.addEventListener('click', function () {
        var reason = ask('Why is ' + b.dataset.re + ' being reopened?', 10);
        if (!reason) return;
        busy(b, async function () { await api(BASE + '/periods/' + b.dataset.re + '/reopen', { method: 'POST', body: { reason: reason } }); toast(b.dataset.re + ' reopened'); periods(); });
      });
    });
  }

  // ── chart of accounts ──────────────────────────────────────────────────────
  async function accounts() {
    state.accounts = await api(BASE + '/accounts');
    body().innerHTML = table([
      { h: 'Code', v: function (a) { return esc(a.code); } },
      { h: 'Name', v: function (a) { return esc(a.name) + (a.description ? '<div class="small muted">' + esc(a.description) + '</div>' : ''); } },
      { h: 'Type', v: function (a) { return esc(a.type) + (a.subtype ? ' <span class="small muted">' + esc(a.subtype) + '</span>' : ''); } },
      { h: '', v: function (a) {
        return '<button class="link" data-ren="' + esc(a.code) + '">Rename</button>' +
          (a.is_system ? '<span class="small muted">system</span>' : '<button class="link" data-act="' + esc(a.code) + '" data-on="' + (a.active ? '0' : '1') + '">' + (a.active ? 'Deactivate' : 'Activate') + '</button>');
      } },
    ], state.accounts) +
      '<form class="card inline" id="lgAccF" style="margin-top:12px"><h3>Add an account</h3>' +
      '<label>Code <span class="small">(1… assets, 2… liabilities, 3… equity, 4… revenue, 5-9… expenses)</span><input name="code" pattern="\\d{4,6}" required></label>' +
      '<label>Name<input name="name" required></label>' +
      '<label>Type<select name="type"><option value="asset">Asset</option><option value="liability">Liability</option><option value="equity">Equity</option><option value="revenue">Revenue</option><option value="expense" selected>Expense</option></select></label>' +
      '<label>Description<input name="description"></label><button type="submit" class="primary">Add account</button></form>';
    body().querySelectorAll('button[data-ren]').forEach(function (b) {
      b.addEventListener('click', function () {
        var name = window.prompt('New name for ' + b.dataset.ren);
        if (!name || !name.trim()) return;
        busy(b, async function () { await api(BASE + '/accounts/' + b.dataset.ren, { method: 'PUT', body: { name: name.trim() } }); accounts(); });
      });
    });
    body().querySelectorAll('button[data-act]').forEach(function (b) {
      b.addEventListener('click', function () {
        busy(b, async function () { await api(BASE + '/accounts/' + b.dataset.act, { method: 'PUT', body: { active: b.dataset.on === '1' } }); accounts(); });
      });
    });
    var f = $('lgAccF');
    f.addEventListener('submit', function (e) {
      e.preventDefault();
      busy(f.querySelector('button'), async function () {
        await api(BASE + '/accounts', { method: 'POST', body: { code: f.code.value, name: f.name.value, type: f.type.value, description: f.description.value } });
        toast('Account added'); accounts();
      });
    });
  }

  // ── settings ───────────────────────────────────────────────────────────────
  async function settings() {
    var s = state.settings = await api(BASE + '/settings');
    function inp(k, label, extra) { return '<label>' + label + '<input name="' + k + '" value="' + esc(s[k] == null ? '' : s[k]) + '" ' + (extra || '') + '></label>'; }
    var defs = s.text_defaults || {}; var ph = s.text_placeholders || {};
    function textArea(k, label, rows) {
      var v = s[k] && String(s[k]).trim() ? s[k] : (defs[k] || '');
      return '<label style="width:98%">' + label + ' <a href="#" class="small lgDefText" data-k="' + k + '">Use the default text</a>' +
        '<textarea name="' + k + '" rows="' + rows + '" style="width:100%;margin-top:4px;padding:8px;border:1px solid var(--line);border-radius:6px;font:inherit">' + esc(v) + '</textarea></label>';
    }
    function area(k, label) { return '<label style="width:98%">' + label + '<textarea name="' + k + '" rows="3" style="width:100%;margin-top:4px;padding:8px;border:1px solid var(--line);border-radius:6px;font:inherit">' + esc(s[k] || '') + '</textarea></label>'; }
    body().innerHTML = '<form class="card inline" id="lgSetF"><h3>Company and invoices</h3>' +
      inp('company_name', 'Company name (a sole trader includes their full name, e.g. AureonCare, Inh. Max Mustermann)', 'required') + inp('company_email', 'Billing email', 'type="email"') + inp('company_tax_id', 'Tax number (Steuernummer)') +
      inp('company_vat_id', 'VAT ID (USt-IdNr.)') + inp('company_registration', 'Commercial register, if registered (e.g. HRB 12345, Amtsgericht Berlin); leave empty for a sole trader') +
      inp('company_street', 'Street') + inp('company_postcode', 'Postcode') + inp('company_city', 'City') + inp('company_country', 'Country', 'maxlength="2"') +
      inp('company_contact_name', 'Billing contact name') + inp('company_phone', 'Billing contact phone') +
      inp('iban', 'IBAN') + inp('bic', 'BIC') + inp('bank_name', 'Bank') +
      inp('invoice_prefix', 'Invoice number prefix', 'maxlength="10"') + inp('credit_note_prefix', 'Credit note prefix', 'maxlength="10"') +
      inp('payment_terms_days', 'Payment terms (days)', 'type="number" min="0" max="120"') + inp('tax_label', 'Tax name (VAT, GST, sales tax)') +
      inp('default_tax_rate', 'Default tax %', 'type="number" min="0" max="99" step="0.001"') +
      area('company_address', 'Company address') + textArea('bank_details', 'How to pay (printed on unpaid invoices)', 6) + textArea('invoice_footer', 'Invoice footer', 3) +
      '<p class="small muted" style="width:98%">Placeholders, filled in on each invoice: ' + Object.keys(ph).map(function (k) { return '<code>{' + esc(k) + '}</code> ' + esc(ph[k]); }).join(', ') +
      '. Your address, tax number, VAT ID, bank account and contact are printed at the bottom of every invoice anyway, so these texts don\'t need to repeat them.</p>' +
      '<label class="check"><input type="checkbox" name="auto_invoice"' + (s.auto_invoice ? ' checked' : '') + '> Issue the month\'s subscription invoices automatically on the 1st (practices not billed by Stripe)</label>' +
      '<label class="check"><input type="checkbox" name="small_business"' + (s.small_business ? ' checked' : '') + '> Small business, no VAT charged (§ 19 UStG)</label>' +
      '<h3 style="width:100%;margin-top:12px">Billing emails</h3>' +
      ['email_invoices:Email each invoice when it is issued (PDF and XRechnung)', 'email_credit_notes:Email credit notes', 'email_receipts:Email a receipt when a payment is recorded', 'email_reminders:Send payment reminders (before the due date, and 1 and 14 days after it)'].map(function (x) {
        var k = x.split(':')[0]; return '<label class="check"><input type="checkbox" name="' + k + '"' + (s[k] ? ' checked' : '') + '> ' + esc(x.slice(k.length + 1)) + '</label>'; }).join('') +
      inp('reminder_days_before', 'Reminder, days before due', 'type="number" min="0" max="30"') + inp('email_bcc', 'Send a copy of each to', 'type="email"') +
      '<div id="lgSetReady" style="width:100%"></div>' +
      '<button type="submit" class="primary">Save settings</button></form>';
    var f = $('lgSetF');
    f.querySelectorAll('.lgDefText').forEach(function (l) {
      l.addEventListener('click', function (e) { e.preventDefault(); f[l.dataset.k].value = defs[l.dataset.k] || ''; f[l.dataset.k].focus(); });
    });
    f.addEventListener('submit', function (e) {
      e.preventDefault();
      busy(f.querySelector('button'), async function () {
        var data = {};
        ['company_name', 'company_email', 'company_tax_id', 'invoice_prefix', 'credit_note_prefix', 'payment_terms_days', 'tax_label', 'default_tax_rate',
          'company_address', 'bank_details', 'invoice_footer', 'company_vat_id', 'company_registration', 'company_street', 'company_postcode',
          'company_city', 'company_country', 'company_contact_name', 'company_phone', 'iban', 'bic', 'bank_name', 'reminder_days_before', 'email_bcc'].forEach(function (k) { data[k] = f[k].value; });
        ['auto_invoice', 'small_business', 'email_invoices', 'email_credit_notes', 'email_receipts', 'email_reminders'].forEach(function (k) { data[k] = f[k].checked; });
        state.settings = await api(BASE + '/settings', { method: 'PUT', body: data });
        toast('Settings saved');
        readiness($('lgSetReady'));
      });
    });
    readiness($('lgSetReady'));
  }

  // What the e-invoice (XRechnung) still needs, for the company or one practice.
  async function readiness(el, tenantId) {
    if (!el) return;
    try {
      var r = await api(BASE + '/einvoice/readiness' + (tenantId ? '?tenantId=' + encodeURIComponent(tenantId) : ''));
      el.innerHTML = r.missing.length
        ? '<p class="error small">E-invoice (XRechnung) not ready' + (tenantId ? ' for this practice' : '') + '. Missing: ' + esc(r.missing.join(', ')) + '. German practices get no invoice email until this is complete.</p>'
        : '<p class="small" style="color:var(--ok,#047857)">E-invoice (XRechnung 3.0) ready' + (tenantId ? ', tax treatment ' + esc(r.category) : '') + '.</p>';
    } catch (e) { el.innerHTML = ''; }
  }

  var STAGES = { issued: 'Invoice', resend: 'Sent again', reminder: 'Reminder', overdue_1: 'Overdue', overdue_14: 'Second reminder', receipt: 'Receipt', credit_note: 'Credit note' };
  async function emailHistory(el, docId, tenantId) {
    if (!el) return;
    try {
      var rows = await api(BASE + '/emails' + q({ docId: docId || '', tenantId: tenantId || '', limit: 20 }));
      el.innerHTML = rows.length ? '<h3 style="margin-top:12px">Emails</h3>' + table([
        { h: 'When', v: function (r) { return esc(new Date(r.created_at).toLocaleString()); } },
        { h: 'What', v: function (r) { return esc(STAGES[r.stage] || r.stage); } },
        { h: 'To', v: function (r) { return esc(r.recipient || ''); } },
        { h: 'Result', v: function (r) { return (r.status === 'sent' ? 'Sent' : r.status === 'failed' ? '<span class="error">Failed</span>' : 'Not sent') + (r.detail ? '<div class="small muted">' + esc(r.detail) + '</div>' : ''); } },
      ], rows) : '';
    } catch (e) { el.innerHTML = ''; }
  }

  window.ACLedger = { load: load };
})();
