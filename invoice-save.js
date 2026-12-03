/* Calculator: save the invoice you built to a client on the Database, and open it again later to edit it.
   Saved on the booking as invoices: [{ id, no, date, title, total, due, inPortal, doc, snap, savedAt, updatedAt }].
     total = invoice total before any deposit line (all invoices added up become the booking Total)
     doc   = what the invoice says (lines, totals, notes, bank details), so the client portal can show it
     snap  = the calculator settings, so Edit opens it here exactly as it was
   Open for editing: calculator.html?inv=<booking id>.<invoice id>   New for a client: calculator.html?for=<booking id>
   Needs the calculator's own globals: state, render, buildInvoice, PAY, packageLabel, CLOUD_DB, $. */
(function(){
  var IDS = ['qtype','tier','pkgQty','miniMode','basis','transport','km','overtime','otHours','rush','promoCode','discType','discValue','discLabel','client','invno','invdate','invnotes','payMode','depPct'];
  var EDIT = null;   // { order, invId } while editing a saved invoice
  var P = new URLSearchParams(location.search), want = P.get('inv') || '', forId = P.get('for') || '';
  function g(id){ return document.getElementById(id); }
  function txt(el){ return el ? String(el.innerText || el.textContent || '').trim() : ''; }
  function rid(){ return Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }
  function today(){ var d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
  function toast(m){ try{ dmToast(m); }catch(e){ alert(m); } }

  function snapshot(){
    var inp = {}; IDS.forEach(function(id){ var el = g(id); if(el) inp[id] = el.value; });
    return { v:1, state:JSON.parse(JSON.stringify(state)), inputs:inp, payMode:PAY.mode, depPct:PAY.depositPct };
  }
  function restore(s){
    if(!s || !s.state) return;
    IDS.forEach(function(id){ var el = g(id); if(el && s.inputs && s.inputs[id] != null) el.value = s.inputs[id]; });
    state = JSON.parse(JSON.stringify(s.state));
    if(s.payMode) PAY.mode = s.payMode; if(s.depPct != null) PAY.depositPct = +s.depPct;
    // show or hide the fields that depend on a choice, exactly like picking it by hand
    ['transport','overtime','discType'].forEach(function(id){ var el = g(id); if(el) el.dispatchEvent(new Event('change')); });
    state.transport.km = +(s.state.transport && s.state.transport.km) || 0; state.overtime.hours = +(s.state.overtime && s.state.overtime.hours) || 0;
    var q = g('qtype'); if(q) q.value = state.type;
    render();
  }
  /* read the printable invoice the calculator just built, so the portal can show the same thing */
  function docOf(){
    buildInvoice();
    var rows = [].slice.call(document.querySelectorAll('#psBody tr')).map(function(tr){ var c = tr.children; return { d:txt(c[0]), q:txt(c[1]), u:txt(c[2]), a:txt(c[3]) }; }).filter(function(r){ return r.d && r.d !== ' '; });
    var dep = g('psDepRow') && g('psDepRow').style.display !== 'none';
    return {
      no:txt(g('psInvNo')), client:txt(g('psClient')), date:txt(g('psDate')), rows:rows, subtotal:txt(g('psSubtotal')),
      dep:dep ? { l:txt(g('psDepLbl')), v:txt(g('psDepVal')) } : null, totLbl:txt(g('psTotLbl')), total:txt(g('psTotal')), due:txt(g('psDue')),
      notes:[].slice.call(document.querySelectorAll('#psNotes .note-row')).map(function(n){ return { k:txt(n.querySelector('.nk')), v:txt(n.querySelector('.nv')) }; }),
      bank:[].slice.call(document.querySelectorAll('#psBank > div')).map(function(r){ return { k:txt(r.querySelector('.bk')), v:txt(r.querySelector('.bv')) }; }),
      confirm:txt(g('psConfirm')), terms:txt(g('psTerms')),
      biz:{ name:txt(g('ivbName')), role:txt(g('ivbRole')), email:txt(g('ivbEmail')), web:txt(g('ivbWeb')), phone:txt(g('ivbPhone')), city:[txt(g('ivbCity1')), txt(g('ivbCity2'))].filter(Boolean).join(', ') }
    };
  }
  async function saveTo(o, isNew){
    var db = CLOUD_DB; if(!db) return toast('Log in first.');
    if(!g('invno').value.trim()) g('invno').value = String(((o.invoices || []).length || 0) + 1);
    if(!g('invdate').value) g('invdate').value = today();
    if(!g('client').value.trim()) g('client').value = o.customer || '';
    var d = docOf(), sub = Math.round(+window.INV_SUB || 0), list = Array.isArray(o.invoices) ? o.invoices.slice() : [];
    if(!sub) return toast('The invoice is R0. Add a package or items first.');
    var keep = EDIT && EDIT.order.id === o.id ? list.find(function(x){ return x.id === EDIT.invId; }) : null;
    var inv = { id:keep ? keep.id : rid(), no:g('invno').value.trim(), date:g('invdate').value, title:String(packageLabel() || 'Invoice').slice(0, 120), total:sub, due:Math.round((typeof invoiceTotal !== 'undefined' ? +invoiceTotal : 0) || sub),
      inPortal:keep ? keep.inPortal !== false : true, doc:d, snap:snapshot(), savedAt:keep ? keep.savedAt : new Date().toISOString(), updatedAt:new Date().toISOString() };
    if(keep) list[list.indexOf(keep)] = inv; else list.push(inv);
    var all = list.reduce(function(a, x){ return a + (+x.total || 0); }, 0);
    var up = { invoices:list, total:all };
    if(!o.product) up.product = inv.title;
    try{
      await db.collection('orders').doc(o.id).set(up, { merge:true });
      o.invoices = list; o.total = all; EDIT = { order:o, invId:inv.id };
      history.replaceState(null, '', 'calculator.html?inv=' + encodeURIComponent(o.id + '.' + inv.id));
      paint();
      toast((keep ? 'Invoice updated for ' : 'Invoice saved to ') + (o.customer || 'the client') + '. Booking total is now R' + all.toLocaleString('en-ZA') + '.');
    }catch(err){ alert('Could not save: ' + err.message); }
  }
  function paint(){
    var b = g('saveInvBtn'), n = g('invEditNote'); if(!b) return;
    if(EDIT){ b.textContent = '💾 Update invoice for ' + (EDIT.order.customer || 'client'); n.innerHTML = 'Editing invoice ' + (g('invno').value ? '#' + g('invno').value + ' ' : '') + 'saved to <b>' + (EDIT.order.customer || 'a client') + '</b>. <a href="#" id="invNewCopy">Save as a new invoice instead</a> · <a href="database.html">Open Database</a>'; n.style.display = 'block';
      g('invNewCopy').onclick = function(ev){ ev.preventDefault(); var o = EDIT.order; EDIT = { order:o, invId:'' }; g('invno').value = String((o.invoices || []).length + 1); saveTo(o); }; }
    else { b.textContent = '💾 Save to client'; n.style.display = 'none'; }
  }
  function ask(){
    if(EDIT && EDIT.invId) return saveTo(EDIT.order);
    FOM_CLIENTPICK.open({ db:CLOUD_DB, title:'Save this invoice to a client', sub:'It goes on their booking on the Database, and the booking Total becomes the total of their invoices.', name:g('client').value.trim(), current:forId,
      onPick:function(o, isNew){ saveTo(o, isNew); } });
  }
  /* once logged in: open the invoice asked for in the address */
  async function boot(db){
    if(!(want || forId)) return;
    try{
      var id = want ? want.split('.')[0] : forId, invId = want ? want.split('.').slice(1).join('.') : '';
      var d = await db.collection('orders').doc(id).get(); if(!d.exists) return toast('That client is not on the Database any more.');
      var o = Object.assign({ id:d.id }, d.data()), inv = invId ? (o.invoices || []).find(function(x){ return x.id === invId; }) : null;
      if(inv){ EDIT = { order:o, invId:inv.id }; restore(inv.snap); paint(); toast('Invoice #' + (inv.no || '') + ' for ' + (o.customer || 'the client') + ' opened. Change it, then Update.'); }
      else { EDIT = null; forId = o.id; if(!g('client').value) g('client').value = o.customer || ''; g('invno').value = String((o.invoices || []).length + 1); if(!g('invdate').value) g('invdate').value = today();
        g('saveInvBtn').textContent = '💾 Save to ' + (o.customer || 'client'); g('saveInvBtn').onclick = function(){ saveTo(o, false); }; render(); }
      want = ''; forId = forId || '';
    }catch(err){ console.warn('invoice open', err); }
  }
  // the button, under Export PDF invoice
  var ex = g('exportBtn');
  if(ex){
    var b = document.createElement('button'); b.className = 'btn ghost block'; b.id = 'saveInvBtn'; b.type = 'button'; b.style.marginTop = '10px'; b.textContent = '💾 Save to client';
    var n = document.createElement('div'); n.id = 'invEditNote'; n.style.cssText = 'display:none;margin-top:8px;font-size:12.5px;line-height:1.45;color:var(--ink-soft)';
    ex.after(b, n); b.onclick = ask;
  }
  window.FOM_INVSAVE = { boot:boot };
})();
