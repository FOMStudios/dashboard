/* Pick a client (booking) from the Database, or make a new one. Used by the calculator (Save invoice to client)
   and the contract page (Save contract to client).
   FOM_CLIENTPICK.open({ db, title, sub, name, current, onPick(order) })
     order = an existing booking { id, ...fields } or a NEW one already created (same fields as Database, New client).
   Only bookings of the business you are working in (FOM_BIZ) are listed. */
(function(){
  function e(t){ return String(t == null ? '' : t).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'); }
  function css(){
    if(document.getElementById('cpCss')) return;
    var s = document.createElement('style'); s.id = 'cpCss';
    s.textContent = '.cp-ov{position:fixed;inset:0;background:rgba(12,13,16,.55);z-index:9000;display:flex;align-items:flex-end;justify-content:center}' +
      '@media(min-width:700px){.cp-ov{align-items:center}}' +
      '.cp-box{background:var(--bg,#f3f2ed);color:var(--ink,#111);width:100%;max-width:520px;max-height:88vh;display:flex;flex-direction:column;border-radius:22px 22px 0 0;padding:18px 18px calc(16px + env(safe-area-inset-bottom,0px));box-sizing:border-box}' +
      '@media(min-width:700px){.cp-box{border-radius:22px}}' +
      '.cp-box h3{margin:0 0 4px;font-size:19px}.cp-sub{margin:0 0 12px;font-size:13px;color:var(--ink-soft,#666)}' +
      '.cp-tabs{display:flex;gap:6px;margin:0 0 10px}.cp-tabs button{flex:1;border:1px solid var(--line,#ccc);background:none;border-radius:99px;padding:9px;font:600 13.5px/1 inherit;color:inherit;cursor:pointer}.cp-tabs button.on{background:var(--ink,#111);color:var(--bg,#fff);border-color:transparent}' +
      '.cp-q{width:100%;box-sizing:border-box;padding:11px 13px;border:1px solid var(--line,#ccc);border-radius:12px;font:inherit;background:var(--card,#fff);color:inherit;margin:0 0 8px}' +
      '.cp-list{flex:1;min-height:120px;overflow-y:auto;-webkit-overflow-scrolling:touch;display:grid;gap:6px;align-content:start}' +
      '.cp-row{display:flex;justify-content:space-between;gap:10px;align-items:center;text-align:left;border:1px solid var(--line,#ddd);background:var(--card,#fff);color:inherit;border-radius:12px;padding:10px 12px;cursor:pointer;font:inherit}' +
      '.cp-row b{display:block;font-size:14.5px}.cp-row small{color:var(--ink-soft,#666);font-size:12px}.cp-row.cur{border-color:var(--accent,#02367B);box-shadow:0 0 0 2px var(--accent,#02367B) inset}' +
      '.cp-f{margin:0 0 9px}.cp-f label{display:block;font-size:12px;font-weight:600;color:var(--ink-soft,#666);margin:0 0 4px}.cp-f input{width:100%;box-sizing:border-box;padding:11px 13px;border:1px solid var(--line,#ccc);border-radius:12px;font:inherit;background:var(--card,#fff);color:inherit}' +
      '.cp-err{color:#b3261e;font-size:13px;min-height:16px;margin:4px 0}.cp-acts{display:flex;gap:8px;justify-content:flex-end;margin-top:10px}' +
      '.cp-acts button{border:0;border-radius:99px;padding:12px 18px;font:700 14px/1 inherit;cursor:pointer;background:var(--line,#ddd);color:inherit}.cp-acts .go{background:var(--accent,#02367B);color:#fff}';
    document.head.appendChild(s);
  }
  async function open(x){
    css();
    var db = x.db; if(!db){ alert('Log in first, then try again.'); return; }
    var ov = document.createElement('div'); ov.className = 'cp-ov';
    ov.innerHTML = '<div class="cp-box" role="dialog"><h3>' + e(x.title || 'Save to a client') + '</h3><p class="cp-sub">' + e(x.sub || 'Pick the client on your Database, or make a new one.') + '</p>' +
      '<div class="cp-tabs"><button type="button" data-t="old" class="on">Existing client</button><button type="button" data-t="new">+ New client</button></div>' +
      '<div id="cpOld" style="display:flex;flex-direction:column;flex:1;min-height:0"><input class="cp-q" id="cpQ" placeholder="Search name, phone or email" autocomplete="off"><div class="cp-list" id="cpL"><small style="color:var(--ink-soft,#666)">Loading your clients...</small></div></div>' +
      '<div id="cpNew" style="display:none"><div class="cp-f"><label>Client name</label><input id="cpN" autocomplete="off"></div><div class="cp-f"><label>WhatsApp number</label><input id="cpP" inputmode="tel" autocomplete="off"></div><div class="cp-f"><label>Email (for their portal login)</label><input id="cpE" type="email" autocomplete="off"></div></div>' +
      '<div class="cp-err" id="cpErr"></div><div class="cp-acts"><button type="button" id="cpX">Cancel</button><button type="button" class="go" id="cpGo" style="display:none">Create and save</button></div></div>';
    document.body.appendChild(ov);
    var $ = function(id){ return ov.querySelector('#' + id); }, close = function(){ ov.remove(); };
    $('cpX').onclick = close; ov.onclick = function(ev){ if(ev.target === ov) close(); };
    $('cpN').value = x.name || '';
    ov.querySelector('.cp-tabs').onclick = function(ev){ var b = ev.target.closest('[data-t]'); if(!b) return;
      ov.querySelectorAll('.cp-tabs button').forEach(function(y){ y.classList.toggle('on', y === b); });
      var nw = b.dataset.t === 'new'; $('cpOld').style.display = nw ? 'none' : 'flex'; $('cpNew').style.display = nw ? 'block' : 'none'; $('cpGo').style.display = nw ? '' : 'none';
      if(nw) setTimeout(function(){ $('cpN').focus(); }, 50); };
    var all = [];
    try{
      var snap = await db.collection('orders').get();
      all = FOM_BIZ.mine(snap.docs.map(function(d){ return Object.assign({ id:d.id }, d.data()); })).filter(function(o){ return !o.test; });
      all.sort(function(a, b){ return String(b.shootDate || '').localeCompare(String(a.shootDate || '')); });
    }catch(err){ $('cpL').innerHTML = '<small style="color:#b3261e">Could not load your clients: ' + e(err.message) + '</small>'; }
    function draw(){
      var q = $('cpQ').value.trim().toLowerCase(), nm = String(x.name || '').trim().toLowerCase();
      var list = all.filter(function(o){ return !q || [o.customer, o.clientPhone, o.clientEmail, o.product, o.orderId].join(' ').toLowerCase().indexOf(q) >= 0; });
      // the client whose name matches the invoice/contract goes to the top
      if(!q && nm) list.sort(function(a, b){ return (String(b.customer || '').toLowerCase() === nm) - (String(a.customer || '').toLowerCase() === nm); });
      $('cpL').innerHTML = list.length ? list.slice(0, 200).map(function(o){
        return '<button type="button" class="cp-row' + (o.id === x.current ? ' cur' : '') + '" data-id="' + e(o.id) + '"><span><b>' + e(o.customer || 'No name') + '</b><small>' + e([o.orderId, o.product, o.shootDate].filter(Boolean).join(' · ')) + '</small></span><small>' + e(o.status || '') + '</small></button>';
      }).join('') : '<small style="color:var(--ink-soft,#666)">No clients match. Use + New client.</small>';
    }
    if(all.length || !$('cpL').querySelector('small[style*="b3261e"]')) draw();
    $('cpQ').oninput = draw;
    if(x.name){ $('cpQ').placeholder = 'Search (top: ' + x.name + ')'; }
    $('cpL').onclick = function(ev){ var b = ev.target.closest('[data-id]'); if(!b) return; var o = all.find(function(y){ return y.id === b.dataset.id; }); if(o){ close(); x.onPick(o); } };
    $('cpGo').onclick = async function(){
      var n = $('cpN').value.trim(), em = $('cpE').value.trim();
      if(!n){ $('cpErr').textContent = 'Type the client name.'; return; }
      if(em && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(em)){ $('cpErr').textContent = 'That email does not look right.'; return; }
      this.disabled = true; this.textContent = 'Creating...';
      var o = { orderId:'#' + (all.length + 1), customer:n, clientPhone:$('cpP').value.trim(), product:'', shootDate:'', status:'Pending', total:0, paid:0, payment:'EFT', deadline:'', notes:'', clientEmail:em, shootTime:'',
        contractUrl:'', invoiceUrl:'', deliverablesUrl:'', deliverablesReady:false, portalMessage:'', galleryFolder:'', galleryExpiry:'' };
      Object.assign(o, x.fill || {});
      FOM_BIZ.tag(o); o.createdAt = firebase.firestore.FieldValue.serverTimestamp();
      try{ var ref = await db.collection('orders').add(o); o.id = ref.id; close(); x.onPick(o, true); }
      catch(err){ this.disabled = false; this.textContent = 'Create and save'; $('cpErr').textContent = 'Could not create the client: ' + err.message; }
    };
  }
  window.FOM_CLIENTPICK = { open:open };
})();
