/* Contract page: save the contract you filled in to a client on the Database. They read and sign it in their portal.
   Saved on the booking as contract: { fields, html, savedAt, updatedAt } (html = the finished contract, as in the preview).
   Edit later: contract.html?o=<booking id> (Database, client panel, Contract and invoice, Edit).
   Needs the contract page's globals: fields(), buildContract(), refreshPreview(), $. */
(function(){
  var MAP = { client:'cClient', shootType:'cShootType', date:'cDate', time:'cTime', location:'cLocation', duration:'cDuration', package:'cPackage', addons:'cAddons', delivery:'cDelivery', total:'cTotal', deposit:'cDeposit', balanceBy:'cBalanceBy', revisions:'cRevisions', editRate:'cEditRate' };
  var DB = null, CUR = null, want = new URLSearchParams(location.search).get('o') || '';
  function g(id){ return document.getElementById(id); }
  function toast(m){ try{ ctToast(m); }catch(e){ alert(m); } }
  function fill(f){ Object.keys(MAP).forEach(function(k){ var el = g(MAP[k]); if(el && f[k] != null && f[k] !== '') el.value = f[k]; }); refreshPreview(); }
  async function saveTo(o){
    if(!DB) return toast('Log in first.');
    var f = fields();
    if(!f.client){ g('cClient').value = o.customer || ''; f = fields(); }
    var up = { contract:{ fields:f, html:buildContract(f), savedAt:(o.contract && o.contract.savedAt) || new Date().toISOString(), updatedAt:new Date().toISOString() } };
    if(o.contractSigned){
      if(!confirm((o.customer || 'This client') + ' already signed the contract.\n\nSaving the changed contract asks them to sign again in their portal (the old signature is removed). Continue?')) return;
      Object.assign(up, { contractSigned:false, signatureData:null, signedName:'', signedAt:null });
    }
    // fill the booking's empty basics from the contract
    if(!o.shootDate && f.date) up.shootDate = f.date;
    if(!o.shootTime && f.time) up.shootTime = f.time;
    if(!o.product && f.package) up.product = f.package;
    if(!(+o.total) && f.total) up.total = f.total;
    try{
      await DB.collection('orders').doc(o.id).set(up, { merge:true });
      Object.assign(o, up); CUR = o; paint();
      history.replaceState(null, '', 'contract.html?o=' + encodeURIComponent(o.id));
      toast('Contract saved to ' + (o.customer || 'the client') + '. They can read and sign it in their portal.');
    }catch(err){ alert('Could not save: ' + err.message); }
  }
  function paint(){
    var b = g('ctSaveBtn'), n = g('ctSaveNote'); if(!b) return;
    if(CUR){ b.textContent = '💾 Update contract for ' + (CUR.customer || 'client'); n.style.display = 'block';
      n.innerHTML = 'Saved to <b>' + (CUR.customer || 'a client') + '</b>' + (CUR.contractSigned ? ' (signed)' : ', waiting for their signature') + '. <a href="#" id="ctOther">Save to a different client</a> · <a href="database.html">Open Database</a>';
      g('ctOther').onclick = function(ev){ ev.preventDefault(); CUR = null; paint(); ask(); }; }
    else { b.textContent = '💾 Save to client'; n.style.display = 'none'; }
  }
  function ask(){
    if(CUR) return saveTo(CUR);
    FOM_CLIENTPICK.open({ db:DB, title:'Save this contract to a client', sub:'It goes on their booking, and they read and sign it in their portal.', name:g('cClient').value.trim(),
      fill:{ shootDate:g('cDate').value, shootTime:g('cTime').value.trim(), product:g('cPackage').value.trim(), total:+g('cTotal').value || 0 },
      onPick:function(o){ saveTo(o); } });
  }
  async function boot(db){
    DB = db; if(!want) return;
    try{
      var d = await db.collection('orders').doc(want).get(); want = ''; if(!d.exists) return toast('That client is not on the Database any more.');
      var o = Object.assign({ id:d.id }, d.data()); CUR = o;
      if(o.contract && o.contract.fields){ fill(o.contract.fields); toast('Contract for ' + (o.customer || 'the client') + ' opened. Change it, then Update.'); }
      else { fill({ client:o.customer, date:o.shootDate, time:o.shootTime, package:o.product, total:+o.total || '' }); toast('New contract for ' + (o.customer || 'the client') + ', filled in from their booking.'); }
      paint();
    }catch(err){ console.warn('contract open', err); }
  }
  var pb = g('printBtn');
  if(pb){
    var b = document.createElement('button'); b.className = 'btn ghost'; b.id = 'ctSaveBtn'; b.type = 'button'; b.textContent = '💾 Save to client'; b.onclick = ask;
    pb.parentNode.appendChild(b);
    var n = document.createElement('div'); n.id = 'ctSaveNote'; n.style.cssText = 'display:none;margin-top:8px;font-size:12.5px;line-height:1.45;color:var(--ink-soft)';
    pb.parentNode.after(n);
  }
  window.FOM_CTSAVE = { boot:boot };
})();
