/* Calculator, Shot by A only: one tap to load Amarah's price list into her calculator (Data keeps working as before).
   Price list: Mini shoot 30 min R400, Photography 1 hour R800, Photo + Video 1 hour R1200 and 30 min R600.
   Worked out from it (the same as her Prices page): Photography 2 hours R1400 and 3 hours R1900, Photo + Video 2 hours R2100
   and 3 hours R2900. In the calculator Bronze / Silver / Gold = 1 / 2 / 3 hours. Video only has no price on her list,
   so it gets the photography prices until you change it in Data. The 30 minute Photo + Video is one of "your packages".
   CONFIG.sbaPriceList marks it as done, so the card only shows once. */
(function(){
  var MARK = '2026-12';
  function apply(){
    var C = CONFIG;
    C.packagePrice.photo = { Bronze:800, Silver:1400, Gold:1900 };
    C.packagePrice.video = { Bronze:800, Silver:1400, Gold:1900 };
    C.packagePrice.combo = { Bronze:1200, Silver:2100, Gold:2900 };
    C.tierHours = { Bronze:1, Silver:2, Gold:3 };
    C.tierFreeHours = { Bronze:0, Silver:0, Gold:0 };
    C.specialPrice.mini = 400;
    C.extraPackages = (C.extraPackages || []).filter(function(p){ return p.id !== 'pv30'; });
    C.extraPackages.push({ id:'pv30', name:'Photo + Video (30 min)', price:600, ph:0.5, vh:0.5, rev:1, oh:1, items:{}, contents:'30 minute coverage, 15 edited photos, 1 short reel (15 to 30 seconds)' });
    C.tierLabel = { Bronze:'1 hour', Silver:'2 hours', Gold:'3 hours' };
    C.sbaPriceList = MARK;
  }
  function save(db){
    var j = JSON.stringify(JSON.parse(JSON.stringify(CONFIG)));
    try{ localStorage.setItem(LS_KEY, j); }catch(e){}
    return db.collection('settings').doc(FOM_BIZ.sid('calculator')).set({ json:j, updatedAt:firebase.firestore.FieldValue.serverTimestamp() });
  }
  async function check(db){
    if(!(window.FOM_BIZ && FOM_BIZ.isSba)) return;
    if(CONFIG.sbaPriceList === MARK){
      // price list loaded before the tier names existed: name them 1, 2 and 3 hours once
      if(!Object.keys(CONFIG.tierLabel || {}).length){ CONFIG.tierLabel = { Bronze:'1 hour', Silver:'2 hours', Gold:'3 hours' }; save(db); buildTypeOptions(); render(); }
      return;
    }
    var host = document.querySelector('.card') || document.body; if(document.getElementById('sbaPl')) return;
    var c = document.createElement('div'); c.id = 'sbaPl';
    c.style.cssText = 'margin:0 0 16px;padding:14px 16px;border-radius:16px;background:#f7ecec;border:1px solid #e6c9c9;color:#3a1010;font-size:14px;line-height:1.45';
    c.innerHTML = '<b>Load Amarah\'s price list?</b><br>Mini R400, Photography R800 / R1400 / R1900 (1, 2, 3 hours), Photo + Video R1200 / R2100 / R2900 and a 30 minute Photo + Video for R600. Same prices as her Prices page. You can still change everything in Data.' +
      '<div style="display:flex;gap:8px;margin-top:10px;flex-wrap:wrap"><button type="button" class="btn" id="sbaPlGo">Load price list</button><button type="button" class="btn ghost" id="sbaPlNo">Not now</button></div>';
    host.parentNode.insertBefore(c, host);
    document.getElementById('sbaPlNo').onclick = function(){ c.remove(); };
    document.getElementById('sbaPlGo').onclick = async function(){
      apply();
      try{ await save(db); }catch(e){ alert('Loaded here, but could not save it online: ' + e.message); }
      buildTypeOptions(); buildExtraOptions(); render(); renderInvoiceExtras();
      c.innerHTML = '<b>Price list loaded.</b> The calculator now uses Amarah\'s prices. Check them in Data.';
      setTimeout(function(){ c.remove(); }, 6000);
    };
  }
  window.FOM_SBACALC = { check:check, apply:apply };
})();
