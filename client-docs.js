/* Database, client panel, "Contract and invoice": the invoices and the contract you saved to this client from the
   calculator and the contract page. Edit opens them there with everything filled in.
   o.invoices = [{ id, no, date, title, total, due, inPortal, doc, snap }]   (calculator, Save to client)
   o.contract = { fields, html, savedAt, updatedAt }                          (contract page, Save to client) */
(function(){
  function e(t){ return String(t == null ? '' : t).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'); }
  function R(n){ return 'R' + Math.round(+n || 0).toLocaleString('en-ZA').replace(/,/g, ' '); }
  function nice(v){ if(!v) return ''; var d = new Date(String(v).slice(0, 10) + 'T00:00:00'); return isNaN(d) ? v : d.toLocaleDateString('en-ZA', { day:'numeric', month:'short', year:'numeric' }); }
  function css(){
    if(document.getElementById('cdCss')) return;
    var s = document.createElement('style'); s.id = 'cdCss';
    s.textContent = '.cd-row{display:flex;flex-wrap:wrap;gap:8px 10px;align-items:center;justify-content:space-between;border:1px solid var(--line);border-radius:14px;padding:10px 12px;margin:0 0 8px}' +
      '.cd-row b{font-size:14.5px}.cd-row small{display:block;font-size:12.5px;color:var(--ink-soft)}.cd-acts{display:flex;flex-wrap:wrap;gap:6px}.cd-acts .op-btn{font-size:12.5px;padding:7px 10px}' +
      '.cd-pill{border:0;border-radius:99px;padding:6px 11px;font:600 12px/1 inherit;cursor:pointer;background:var(--line);color:var(--ink)}.cd-pill.on{background:#1e7d43;color:#fff}' +
      '.cd-row.paid{border-color:#1e7d43;background:rgba(30,125,67,.07)}.cd-paid{display:inline-block;margin-left:6px;font-size:11px;font-weight:800;letter-spacing:.06em;color:#fff;background:#1e7d43;border-radius:99px;padding:3px 8px;vertical-align:middle}.cd-part{display:inline-block;margin-left:6px;font-size:11px;font-weight:700;color:#8a5a00;background:#fff1d6;border-radius:99px;padding:3px 8px;vertical-align:middle}' +
      '.cd-h{font-size:12px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:var(--ink-soft);margin:6px 0 8px}.cd-tip{font-size:12.5px;color:var(--ink-soft);margin:0 0 10px}';
    document.head.appendChild(s);
  }
  /* what the client has paid (booking Paid) goes to the invoices in order, oldest first */
  function payState(o){
    var left = +o.paid || 0;
    return (Array.isArray(o.invoices) ? o.invoices : []).map(function(x){ var t = +x.total || 0, p = Math.max(0, Math.min(t, left)); left -= p; return { paid:p, full:t > 0 && p >= t }; });
  }
  function html(o, i){
    css();
    var PS = payState(o), inv = Array.isArray(o.invoices) ? o.invoices : [], c = o.contract && o.contract.html ? o.contract : null, sum = inv.reduce(function(a, x){ return a + (+x.total || 0); }, 0);
    return '<div id="cdBox" style="margin-top:10px">' +
      '<div class="cd-h">Contract</div>' +
      (c ? '<div class="cd-row"><div><b>' + e((c.fields && (c.fields.package || c.fields.shootType)) || 'Contract') + '</b><small>Saved ' + e(nice(c.updatedAt || c.savedAt)) + (o.contractSigned ? ' · ✓ signed' + (o.signedName ? ' by ' + e(o.signedName) : '') : ' · waiting for their signature in the portal') + '</small></div>' +
          '<div class="cd-acts"><a class="op-btn" href="contract.html?o=' + encodeURIComponent(o.id) + '">Edit</a><button type="button" class="op-btn red" data-cd="crm">Remove</button></div></div>'
        : '<p class="cd-tip">No contract saved yet. Make it on the Contract page and tap Save to client, and they can read and sign it in their portal.</p>') +
      (c ? '' : '<div class="cd-acts" style="margin:0 0 12px"><a class="op-btn" href="contract.html?o=' + encodeURIComponent(o.id) + '">+ Make contract</a></div>') +
      '<div class="cd-h">Invoices' + (inv.length ? ' · ' + R(sum) + ' total' : '') + '</div>' +
      (inv.length ? inv.map(function(x, k){
        var ps = PS[k] || {};
        return '<div class="cd-row' + (ps.full ? ' paid' : '') + '" data-cdk="' + k + '"><div><b>Invoice #' + e(x.no || k + 1) + ' · ' + R(x.total) + (ps.full ? ' <span class="cd-paid">✓ PAID</span>' : ps.paid ? ' <span class="cd-part">' + R(ps.paid) + ' paid</span>' : '') + '</b><small>' + e(x.title || '') + (x.date ? ' · ' + e(nice(x.date)) : '') + (+x.due && +x.due !== +x.total ? ' · due now ' + R(x.due) : '') + '</small></div>' +
          '<div class="cd-acts"><button type="button" class="cd-pill' + (x.inPortal !== false ? ' on' : '') + '" data-cd="portal" title="Show this invoice in their portal">' + (x.inPortal !== false ? '✓ In portal' : 'Hidden') + '</button>' +
          '<a class="op-btn" href="calculator.html?inv=' + encodeURIComponent(o.id + '.' + x.id) + '">Edit</a><button type="button" class="op-btn red" data-cd="rm">Delete</button></div></div>';
      }).join('') : '<p class="cd-tip">No invoices saved yet. Build one in the calculator and tap Save to client.</p>') +
      '<div class="cd-acts" style="margin:0 0 4px"><a class="op-btn pri" href="calculator.html?for=' + encodeURIComponent(o.id) + '">+ New invoice</a></div>' +
      (inv.some(function(x){ return x.inPortal !== false; }) && o.invoiceUrl ? '<p class="cd-tip" style="margin-top:8px">The portal shows your saved invoices, so the uploaded invoice link below is hidden from the client. Clear it if you no longer need it.</p>' : '') +
      '</div>';
  }
  function mount(body, o){
    var box = body.querySelector('#cdBox'); if(!box) return;
    box.onclick = function(ev){
      var b = ev.target.closest('[data-cd]'); if(!b) return;
      var a = b.dataset.cd, r = b.closest('[data-cdk]'), list = Array.isArray(o.invoices) ? o.invoices : [], x = r ? list[+r.dataset.cdk] : null;
      if(a === 'portal' && x){ x.inPortal = x.inPortal === false; }
      else if(a === 'rm' && x){
        if(!confirm('Delete invoice #' + (x.no || '') + ' (' + R(x.total) + ') from ' + (o.customer || 'this client') + '?\n\nTheir booking total goes down by ' + R(x.total) + '.')) return;
        o.invoices = list.filter(function(y){ return y !== x; });
        o.total = Math.max(0, (+o.total || 0) - (+x.total || 0));
      }
      else if(a === 'crm'){
        if(!confirm('Remove the saved contract from ' + (o.customer || 'this client') + '\'s portal?' + (o.contractSigned ? '\n\nThey already signed it. The signature stays on the booking.' : ''))) return;
        o.contract = null;
      }
      else return;
      store.update(o.id); if(typeof OPEN_ID !== 'undefined' && OPEN_ID === o.id) renderPanel(false);
    };
  }
  window.FOM_DOCS = { html:html, mount:mount };
})();
