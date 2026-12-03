/* Website page (Shot by A): the Prices page editor. Saved on siteContent/site_sba as prices:
   { lead, note, groups:[{ name, sub, off, tiers:[{ label, price, time, items:[], pop }] }], extras:[{ name, price }] }
   fomstudios.co.za/shotbya/prices.html shows it (and uses DEF below until something is published).
   DEF is Amarah's price list (Mini R400, Photography 1 hour R800, Photo + Video 1 hour R1200 and 30 min R600)
   with the 2 and 3 hour options and the extras worked out from it. Keep it the same as PRICES in portfolio/_tools/build_sba.py. */
(function(){
  var SBA_DEF = {
    lead:'', note:'All prices exclude transport costs',
    groups:[
      { name:'Mini Shoot', sub:'A quick session for one person, a couple or a small family.', tiers:[
        { label:'30 minutes', price:400, time:'30 minute coverage', items:['15 edited photos','Online gallery to view and download'] } ] },
      { name:'Photography', sub:'Birthdays, events, corporate and wellness days, and family portraits.', tiers:[
        { label:'1 hour', price:800, time:'1 hour coverage', items:['30 to 40 edited photos','Online gallery to view and download'] },
        { label:'2 hours', price:1400, time:'2 hour coverage', items:['60 to 80 edited photos','Online gallery to view and download'], pop:true },
        { label:'3 hours', price:1900, time:'3 hour coverage', items:['90 to 110 edited photos','Online gallery to view and download'] } ] },
      { name:'Photo + Video', sub:'Photos plus a short video reel of the day.', tiers:[
        { label:'30 minutes', price:600, time:'30 minute coverage', items:['15 edited photos','1 short reel (15 to 30 seconds)'] },
        { label:'1 hour', price:1200, time:'1 hour coverage', items:['30 to 40 edited photos','1 reel (30 to 60 seconds)'], pop:true },
        { label:'2 hours', price:2100, time:'2 hour coverage', items:['60 to 80 edited photos','2 reels (30 to 60 seconds)'] } ] }
    ],
    extras:[ { name:'Extra hour, photography', price:600 }, { name:'Extra hour, photo + video', price:900 }, { name:'Extra reel (30 to 60 seconds)', price:250 }, { name:'Extra edited photo', price:20 } ]
  };
  /* FOM Studios: the packages on fomstudios.co.za/prices.html (same as GROUPS in portfolio prices.html). deliv = the short line on the card */
  var FOM_DEF = { lead:'', note:'', extras:[], groups:[
    { name:'Mini Shoot', img:'assets/sm/card1.jpg', tiers:[ { label:'', price:500, time:'30 Minute Coverage', deliv:'20 Photos / 1 Reel', items:['Photography (20 Edited Photos) OR Videography (1 x 30 Second Reel)','30 Minute Coverage'] } ] },
    { name:'Photography', img:'assets/sm/card2.jpg', tiers:[
      { label:'Bronze', price:800, time:'2 Hour Coverage', deliv:'30-40 Photos', items:['1 Photographer','30-40 Edited Photos','2 Hour Coverage'] },
      { label:'Silver', price:1300, time:'4 Hour Coverage', deliv:'40-50 Photos', items:['1 Photographer','40-50 Edited Photos','4 Hour Coverage'] },
      { label:'Gold', price:1800, time:'6 Hour Coverage', deliv:'50-60 Photos', items:['1 Photographer','50-60 Edited Photos','6 Hour Coverage'] } ] },
    { name:'Videography', img:'assets/sm/card3.jpg', tiers:[
      { label:'Bronze', price:1000, time:'2 Hour Coverage', deliv:'1 Reel', items:['1 Videographer','1 (30-60) Second Reel','2 rounds of revisions on the reel','2 Hour Coverage'] },
      { label:'Silver', price:1700, time:'4 Hour Coverage', deliv:'2 Reels', items:['1 Videographer','2 (30-60) Second Reels','2 rounds of revisions on the reel','4 Hour Coverage'] },
      { label:'Gold', price:3000, time:'6 Hour Coverage', deliv:'2 Reels + Drone', items:['1 Videographer','1 (2-3) Minute Reel','1 (30-60) Second Reel','Drone Coverage','2 rounds of revisions on the reel','6 Hour Coverage'] } ] },
    { name:'Photography & Videography', img:'assets/sm/card4.jpg', tiers:[
      { label:'Bronze', price:1500, time:'2 Hour Coverage', deliv:'Photos + 1 Reel', items:['1 Photographer','1 Videographer','1 (30-60) Second Reel','30-40 Edited Photos','2 rounds of revisions on the reel','2 Hour Coverage'] },
      { label:'Silver', price:2700, time:'4 Hour Coverage', deliv:'Photos + 2 Reels', items:['1 Photographer','1 Videographer','2 (30-60) Second Reels','40-50 Edited Photos','2 rounds of revisions on the reel','4 Hour Coverage'] },
      { label:'Gold', price:4500, time:'6 Hour Coverage', deliv:'Photos + Drone + Reels', items:['1 Photographer','1 Videographer','1 (2-3) Minute Reel','1 (30-60) Second Reel','50-60 Edited Photos','Drone Coverage','2 rounds of revisions on the reel','6 Hour Coverage'] } ] },
    { name:'Padel League', img:'assets/sm/card5.jpg', tiers:[ { label:'', price:'R2500/wk', time:'6 Hour Game Day Coverage', deliv:'Reel + Photos weekly', items:['1 Videographer','6 Hour Game Day Coverage','1 Photographer','1 (2-3) Minute Game Day Reel Per Week','Professionally Edited Photos Per Week'] } ] }
  ] };
  var IS_SBA = !!(window.FOM_BIZ && FOM_BIZ.isSba), DEF = IS_SBA ? SBA_DEF : FOM_DEF;
  function e(t){ return String(t == null ? '' : t).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'); }
  function T(v, m){ return String(v == null ? '' : v).trim().slice(0, m || 120); }
  function P(v){ var s = T(v, 20).replace(/^R\s*/i, '').replace(/\s/g, ''); return /^\d+(\.\d+)?$/.test(s) ? +s : T(v, 20); }   // a number, or text like "On request"
  function norm(p){
    if(!p || !Array.isArray(p.groups) || !p.groups.length) p = DEF;
    return { lead:T(p.lead, 300), note:T(p.note, 140) || DEF.note,
      groups:p.groups.slice(0, 12).map(function(g){ var o = { name:T(g.name, 50), sub:T(g.sub, 200), tiers:(g.tiers || []).slice(0, 6).map(function(t){
        var x = { label:T(t.label, 40), price:P(t.price), was:P(t.was), saleEnd:/^\d{4}-\d{2}-\d{2}$/.test(String(t.saleEnd || '')) ? String(t.saleEnd) : '', time:T(t.time, 60), deliv:T(t.deliv, 60), items:(t.items || []).map(function(i){ return T(i, 120); }).filter(Boolean).slice(0, 10) }; if(t.pop) x.pop = true; if(x.was === '' || x.was === x.price){ delete x.was; x.saleEnd = ''; } if(!x.saleEnd) delete x.saleEnd; return x; }).filter(function(t){ return t.price !== '' || t.label; }) };
        if(g.off) o.off = true; if(T(g.img, 200)) o.img = T(g.img, 200); return o; }).filter(function(g){ return g.name; }),
      extras:(p.extras || []).slice(0, 20).map(function(x){ return { name:T(x.name, 80), price:P(x.price) }; }).filter(function(x){ return x.name; }) };
  }
  var BOX = null;
  function tierRow(t){
    return '<div class="wp-t"><div class="ws-grid"><div class="ws-f"><label>Option</label><input data-t="label" maxlength="40" value="' + e(t.label) + '" placeholder="1 hour"></div><div class="ws-f"><label>Price (R)</label><input data-t="price" maxlength="20" inputmode="numeric" value="' + e(t.price) + '" placeholder="800"></div>' +
      '<div class="ws-f"><label>Was (sale, optional)</label><input data-t="was" maxlength="20" inputmode="numeric" value="' + e(t.was == null ? '' : t.was) + '" placeholder="Shown crossed out"></div><div class="ws-f"><label>Sale ends (optional)</label><input data-t="saleEnd" type="date" value="' + e(t.saleEnd || '') + '"></div>' +
      (t.was && t.saleEnd && t.saleEnd < today() ? '<p class="ws-help ws-wide" style="margin:0;color:#b3261e">This sale ended on ' + e(t.saleEnd) + '. The page shows ' + e(t.was) + ' again. Clear Was and Sale ends, or set a new date.</p>' : '') +
      '<div class="ws-f"><label>Coverage line</label><input data-t="time" maxlength="60" value="' + e(t.time) + '" placeholder="1 hour coverage"></div>' +
      '<div class="ws-f"><label>Short summary</label><input data-t="deliv" maxlength="60" value="' + e(t.deliv) + '" placeholder="30-40 Photos"></div>' +
      '<div class="ws-f ws-wide"><label>What they get (one per line)</label><textarea data-t="items" style="min-height:70px">' + e((t.items || []).join('\n')) + '</textarea></div></div>' +
      '<div class="wp-acts"><label class="wp-chk"><input type="checkbox" data-t="pop"' + (t.pop ? ' checked' : '') + '> Most booked</label><span>' + MV + '<button type="button" class="wp-x" data-wp="rmt">Remove option</button></span></div></div>';
  }
  function groupCard(g){
    return '<div class="wp-g" data-img="' + e(g.img || '') + '"><div class="wp-gh"><label class="ws-toggle"><input type="checkbox" data-g="on"' + (g.off ? '' : ' checked') + '><span class="sw"></span><b>Show</b></label><span>' + MV + '<button type="button" class="wp-x" data-wp="rmg">Remove package</button></span></div>' +
      '<div class="wp-pic"><span class="wp-th"' + (g.img ? ' style="background-image:url(\'' + e(picUrl(g.img)) + '\')"' : '') + '>' + (g.img ? '' : 'No photo') + '</span><span class="wp-pb"><b>Card photo</b><span><button type="button" class="wp-add" data-wp="pick">Choose from gallery</button><button type="button" class="wp-add" data-wp="upl">Upload my own</button>' + (g.img ? '<button type="button" class="wp-x" data-wp="nopic">Remove</button>' : '') + '</span></span></div>' +
      '<div class="ws-grid"><div class="ws-f ws-wide"><label>Package name</label><input data-g="name" maxlength="50" value="' + e(g.name) + '" placeholder="Photography"></div><div class="ws-f ws-wide"><label>Short line under the name</label><input data-g="sub" maxlength="200" value="' + e(g.sub) + '"></div></div>' +
      '<div class="wp-ts">' + (g.tiers || []).map(tierRow).join('') + '</div><button type="button" class="wp-add" data-wp="addt">+ Add option (e.g. another hour)</button></div>';
  }
  function draw(p){
    BOX = document.getElementById('wpBox'); if(!BOX) return;
    p = norm(p);
    BOX.innerHTML = (IS_SBA ? '<div class="ws-grid"><div class="ws-f ws-wide"><label>Line under the heading (optional)</label><input data-p="lead" maxlength="300" value="' + e(p.lead) + '" placeholder="Simple packages for events, birthdays..."></div><div class="ws-f ws-wide"><label>Note under the prices</label><input data-p="note" maxlength="140" value="' + e(p.note) + '"></div></div>' : '<p class="ws-help">Each package is a photo card on the Prices page; tap it and the options show as tabs. The card photo stays the same when you rename or move a package.</p>') +
      '<div class="wp-gs">' + p.groups.map(groupCard).join('') + '</div><button type="button" class="wp-add" data-wp="addg">+ Add package</button>' +
      (IS_SBA ? '<h3 class="wp-h">Extras</h3><div class="wp-ex">' + p.extras.map(exRow).join('') + '</div><button type="button" class="wp-add" data-wp="adde">+ Add extra</button>' : '') +
      '<div class="wp-sync"><b>Use these prices in the calculator</b><span>Copies the prices above into your calculator (Calculator, Data), so you change prices in one place. You see every change first.</span><button type="button" class="wp-add" data-wp="sync">Sync to calculator</button></div>' +
      '<p class="ws-help" style="margin-top:12px"><a href="#" data-wp="reset">Start again from ' + (IS_SBA ? 'the price list</a> (Mini R400, Photography R800 an hour, Photo + Video R1200 an hour and R600 for 30 min)' : 'the prices that were on the site</a>') + '</p>';
  }
  function exRow(x){ return '<div class="wp-e"><input data-e="name" maxlength="80" value="' + e(x.name) + '" placeholder="Extra hour"><input data-e="price" maxlength="20" inputmode="numeric" value="' + e(x.price) + '" placeholder="R"><span class="wp-mv">' + MV + '<button type="button" class="wp-x" data-wp="rme" aria-label="Remove">×</button></span></div>'; }
  // move up / down buttons (packages, options and extras)
  var MV = '<button type="button" class="wp-m" data-wp="up" title="Move up" aria-label="Move up">↑</button><button type="button" class="wp-m" data-wp="down" title="Move down" aria-label="Move down">↓</button>';
  function read(){
    if(!BOX) return null;
    var q = function(r, s){ var el = r.querySelector(s); return el ? el.value : ''; };
    return norm({ lead:q(BOX, '[data-p=lead]'), note:q(BOX, '[data-p=note]'),
      groups:[].map.call(BOX.querySelectorAll('.wp-g'), function(g){ return { name:q(g, '[data-g=name]'), sub:q(g, '[data-g=sub]'), off:!g.querySelector('[data-g=on]').checked, img:g.dataset.img || '',
        tiers:[].map.call(g.querySelectorAll('.wp-t'), function(t){ return { label:q(t, '[data-t=label]'), price:q(t, '[data-t=price]'), time:q(t, '[data-t=time]'), deliv:q(t, '[data-t=deliv]'), was:q(t, '[data-t=was]'), saleEnd:q(t, '[data-t=saleEnd]'), items:q(t, '[data-t=items]').split('\n'), pop:t.querySelector('[data-t=pop]').checked }; }) }; }),
      extras:[].map.call(BOX.querySelectorAll('.wp-e'), function(r){ return { name:q(r, '[data-e=name]'), price:q(r, '[data-e=price]') }; }) });
  }
  /* card photos: 'r2:<file>' (uploaded, served by the gallery Worker), a site path like assets/sm/card1.jpg, or https */
  function today(){ var d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
  var WK = 'https://fom-gallery.cold-moon-d65c.workers.dev';
  function picUrl(s){ s = String(s || ''); if(!s) return ''; if(s.indexOf('r2:') === 0) return WK + '/file?g=portfolio%2F&n=' + encodeURIComponent(s.slice(3)); if(/^https?:\/\//.test(s)) return s; return 'https://www.fomstudios.co.za/' + s.replace(/^\//, ''); }
  function setPic(card, src){
    card.dataset.img = src || '';
    var th = card.querySelector('.wp-th'); th.style.backgroundImage = src ? 'url(\'' + picUrl(src) + '\')' : ''; th.textContent = src ? '' : 'No photo';
    var pb = card.querySelector('.wp-pb > span'), rm = pb.querySelector('[data-wp=nopic]');
    if(src && !rm){ pb.insertAdjacentHTML('beforeend', '<button type="button" class="wp-x" data-wp="nopic">Remove</button>'); } else if(!src && rm) rm.remove();
    change();
  }
  async function gallery(card){
    var ov = document.createElement('div'); ov.className = 'wp-ov';
    ov.innerHTML = '<div class="wp-box"><h3 style="margin:0 0 4px">Choose a card photo</h3><p class="ws-help" style="margin:0 0 10px">Your photos from the Photos page.</p><div class="wp-grid">Loading...</div><div style="text-align:right;margin-top:10px"><button type="button" class="wp-add" data-c>Cancel</button></div></div>';
    document.body.appendChild(ov);
    ov.addEventListener('click', function(ev){ if(ev.target === ov || ev.target.closest('[data-c]')) ov.remove(); var b = ev.target.closest('[data-src]'); if(b){ setPic(card, b.dataset.src); ov.remove(); } });
    var list = [];
    try{ var sn = await db.collection('siteContent').doc(IS_SBA ? 'portfolio_sba' : 'portfolio').get(); list = JSON.parse((sn.exists && sn.data().json) || '[]'); }catch(err){}
    list = (Array.isArray(list) ? list : []).filter(function(x){ return x && x.src && !x.hide; });
    if(!IS_SBA) FOM_DEF.groups.forEach(function(g){ if(g.img && !list.some(function(x){ return x.src === g.img; })) list.push({ src:g.img, cap:g.name + ' (current card)' }); });
    ov.querySelector('.wp-grid').innerHTML = list.length ? list.map(function(x){ return '<button type="button" data-src="' + e(x.src) + '" title="' + e(x.cap || '') + '" style="background-image:url(\'' + e(picUrl(x.src)) + '\')"></button>'; }).join('') : 'No photos yet. Add some on the Photos page, or upload your own.';
  }
  var upCard = null, fin = document.createElement('input'); fin.type = 'file'; fin.accept = 'image/*'; fin.style.display = 'none';
  fin.addEventListener('change', async function(){
    var f = fin.files && fin.files[0]; fin.value = ''; var card = upCard; upCard = null; if(!f || !card) return;
    var b = card.querySelector('[data-wp=upl]'); b.disabled = true; b.textContent = 'Uploading...';
    try{
      var blob = await ghShrink(f, 1600), name = 'price-card-' + (IS_SBA ? 'sba' : 'fom') + '-' + Date.now().toString(36) + '.jpg';
      var u = firebase.auth().currentUser; if(!u) throw new Error('not signed in');
      var res = await fetch(WK + '/admin/upload?n=' + encodeURIComponent(name), { method:'POST', headers:{ 'Content-Type':'image/jpeg', Authorization:'Bearer ' + await u.getIdToken() }, body:blob });
      var j = await res.json().catch(function(){ return {}; }); if(!res.ok || !j.ok) throw new Error(j.error || ('upload failed (' + res.status + ')'));
      setPic(card, 'r2:' + (j.name || name));
    }catch(err){ alert('Upload failed: ' + err.message); }
    b.disabled = false; b.textContent = 'Upload my own';
  });
  document.addEventListener('DOMContentLoaded', function(){ document.body.appendChild(fin); });
  /* Sync to calculator: the website prices go into this business's calculator settings (settings/calculator or calculator_sba).
     Photography / Videography / Photo + Video options go to Bronze, Silver, Gold: by name (Bronze, or the name shown, e.g. 1 hour),
     else by hours (1 hour = the tier with 1 coverage hour). Mini Shoot and Padel League go to the special prices. Anything else
     only updates one of "your packages" with the same name. Text prices (On request) are skipped. */
  function kind(n){ n = String(n || '').toLowerCase(); if(/mini/.test(n)) return 'mini'; if(/padel/.test(n)) return 'padel';
    var ph = /photo/.test(n), vi = /video/.test(n); return ph && vi ? 'combo' : vi ? 'video' : ph ? 'photo' : ''; }
  function hoursOf(l){ l = String(l || '').toLowerCase(); var m = l.match(/(\d+(?:[.,]\d+)?)\s*(h|hour|hr)/); if(m) return +m[1].replace(',', '.'); m = l.match(/(\d+)\s*min/); return m ? +m[1] / 60 : null; }
  async function sync(){
    var P = read(), ref = db.collection('settings').doc(FOM_BIZ.sid('calculator')), C = {};
    try{ var sn = await ref.get(); C = sn.exists && sn.data().json ? JSON.parse(sn.data().json) : {}; }catch(err){ alert('Could not open the calculator settings: ' + err.message); return; }
    C.packagePrice = C.packagePrice || { photo:{}, video:{}, combo:{} }; C.specialPrice = C.specialPrice || {}; C.tierHours = C.tierHours || { Bronze:1, Silver:2, Gold:4 }; C.extraPackages = Array.isArray(C.extraPackages) ? C.extraPackages : [];
    var TL = C.tierLabel || {}, T3 = ['Bronze', 'Silver', 'Gold'], ch = [], skip = [], R = function(v){ return 'R' + (+v || 0); };
    function tierFor(label, i, n){
      var l = String(label || '').trim().toLowerCase(); if(!l) return n === 1 ? 'Bronze' : T3[i] || null;
      var t = T3.find(function(x){ return x.toLowerCase() === l || String(TL[x] || '').toLowerCase() === l; }); if(t) return t;
      var h = hoursOf(l); if(h != null){ t = T3.find(function(x){ return +C.tierHours[x] === h; }); if(t) return t; }
      return null;
    }
    function setNum(obj, key, v, what){ if(+obj[key] !== +v){ ch.push(what + ': ' + (obj[key] != null ? R(obj[key]) + ' to ' : '') + R(v)); obj[key] = +v; } }
    // names match loosely: "Photo + Video (30 minutes)" is the same as "Photo + Video (30 min)"
    var nk = function(t){ return String(t || '').toLowerCase().replace(/minutes?|mins?/g, 'min').replace(/hours?|hrs?/g, 'h').replace(/and|&|\+/g, '').replace(/[^a-z0-9]/g, ''); };
    function extra(name, v){ var x = C.extraPackages.find(function(y){ return nk(y.name) === nk(name); }); if(!x) return false; setNum(x, 'price', v, 'Your package "' + x.name + '"'); return true; }
    P.groups.forEach(function(g){
      var k = kind(g.name);
      g.tiers.forEach(function(t, i){
        var nm = g.name + (t.label ? ' (' + t.label + ')' : '');
        if(t.was != null && t.was !== '' && t.saleEnd && t.saleEnd < today()) t = Object.assign({}, t, { price:t.was });   // sale over: the normal price
        if(typeof t.price !== 'number'){ skip.push(nm + ': price is text'); return; }
        if(k === 'mini' || k === 'padel'){ if(i === 0) setNum(C.specialPrice, k, t.price, g.name); else if(!extra(nm, t.price)) skip.push(nm + ': not in the calculator'); return; }
        if(k){ var tr = tierFor(t.label, i, g.tiers.length); if(tr){ C.packagePrice[k] = C.packagePrice[k] || {}; setNum(C.packagePrice[k], tr, t.price, g.name + ', ' + (TL[tr] || tr)); return; } }
        if(!extra(nm, t.price) && !extra(g.name, t.price)) skip.push(nm + ': not in the calculator (add it in Data, Your packages, with this name to sync it)');
      });
    });
    var ov = document.createElement('div'); ov.className = 'wp-ov';
    ov.innerHTML = '<div class="wp-box"><h3 style="margin:0 0 8px">Sync to calculator</h3><div style="overflow-y:auto;min-height:0;flex:1;font-size:14px;line-height:1.5">' +
      (ch.length ? '<b>These calculator prices change:</b><ul style="margin:6px 0 12px;padding-left:18px">' + ch.map(function(x){ return '<li>' + e(x) + '</li>'; }).join('') + '</ul>' : '<p>The calculator already has these prices. Nothing to change.</p>') +
      (skip.length ? '<b>Left as they are:</b><ul style="margin:6px 0;padding-left:18px;color:var(--ink-soft)">' + skip.map(function(x){ return '<li>' + e(x) + '</li>'; }).join('') + '</ul>' : '') +
      '</div><div style="display:flex;gap:8px;justify-content:flex-end;margin-top:12px"><button type="button" class="wp-add" data-c>Cancel</button>' + (ch.length ? '<button type="button" class="wp-add" data-go style="background:#1e7d43;color:#fff;border-color:#1e7d43">Update calculator</button>' : '') + '</div></div>';
    document.body.appendChild(ov);
    ov.addEventListener('click', async function(ev){
      if(ev.target === ov || ev.target.closest('[data-c]')){ ov.remove(); return; }
      if(!ev.target.closest('[data-go]')) return;
      try{ await ref.set({ json:JSON.stringify(C), updatedAt:firebase.firestore.FieldValue.serverTimestamp() }); ov.remove(); if(window.toast) toast('Calculator updated (' + ch.length + ' price' + (ch.length === 1 ? '' : 's') + ').'); else alert('Calculator updated.'); }
      catch(err){ alert('Could not save: ' + err.message); }
    });
  }
  function change(){ document.getElementById('wpBox').dispatchEvent(new Event('change', { bubbles:true })); }
  document.addEventListener('click', function(ev){
    var b = ev.target.closest('[data-wp]'); if(!b || !BOX || !BOX.contains(b)) return; ev.preventDefault();
    var a = b.dataset.wp, tmp = document.createElement('div');
    if(a === 'addt'){ tmp.innerHTML = tierRow({ label:'', price:'', time:'', items:[] }); b.previousElementSibling.appendChild(tmp.firstChild); }
    else if(a === 'addg'){ tmp.innerHTML = groupCard({ name:'', sub:'', tiers:[{ label:'', price:'', time:'', items:[] }] }); b.previousElementSibling.appendChild(tmp.firstChild); }
    else if(a === 'adde'){ tmp.innerHTML = exRow({ name:'', price:'' }); b.previousElementSibling.appendChild(tmp.firstChild); }
    else if(a === 'up' || a === 'down'){
      var it = b.closest('.wp-t') || b.closest('.wp-e') || b.closest('.wp-g'), sib = a === 'up' ? it.previousElementSibling : it.nextElementSibling;
      if(!sib) return;
      if(a === 'up') it.parentNode.insertBefore(it, sib); else it.parentNode.insertBefore(sib, it);
      it.style.transition = 'background .6s'; it.style.background = 'rgba(30,125,67,.10)'; setTimeout(function(){ it.style.background = ''; }, 500);
    }
    else if(a === 'pick'){ gallery(b.closest('.wp-g')); return; }
    else if(a === 'upl'){ upCard = b.closest('.wp-g'); if(!fin.parentNode) document.body.appendChild(fin); fin.click(); return; }
    else if(a === 'nopic'){ setPic(b.closest('.wp-g'), ''); return; }
    else if(a === 'sync'){ sync(); return; }
    else if(a === 'rmt') b.closest('.wp-t').remove();
    else if(a === 'rmg'){ if(!confirm('Remove this package from the Prices page?')) return; b.closest('.wp-g').remove(); }
    else if(a === 'rme') b.closest('.wp-e').remove();
    else if(a === 'reset'){ if(!confirm('Replace everything here with the price list prices? Press Publish afterwards to put it live.')) return; draw(DEF); }
    change();
  });
  function css(){
    var s = document.createElement('style');
    s.textContent = '.wp-g{border:1px solid var(--line);border-radius:16px;padding:14px;margin:14px 0}.wp-gh{display:flex;justify-content:space-between;align-items:center;margin-bottom:10px}' +
      '.wp-t{border-top:1px dashed var(--line);padding-top:12px;margin-top:12px}.wp-acts{display:flex;justify-content:space-between;align-items:center;margin-top:8px}.wp-chk{display:flex;gap:6px;align-items:center;font-size:13px;font-weight:600}' +
      '.wp-x{border:0;background:none;color:#b3261e;font:600 13px/1 inherit;cursor:pointer;padding:6px}.wp-add{border:1px dashed var(--line);background:none;color:var(--ink);border-radius:12px;padding:10px 14px;font:600 13.5px/1 inherit;cursor:pointer;margin-top:10px}' +
      '.wp-m{border:1px solid var(--line);background:var(--bg);color:var(--ink);border-radius:8px;width:30px;height:30px;font:700 14px/1 inherit;cursor:pointer;margin-right:4px}.wp-e .wp-mv{display:flex;align-items:center}' +
      '.wp-pic{display:flex;gap:12px;align-items:center;margin:0 0 12px}.wp-th{flex:none;width:86px;height:110px;border-radius:12px;background:#e9e7e0 center/cover;display:grid;place-items:center;font-size:11px;color:var(--ink-soft)}.wp-pb{display:flex;flex-direction:column;gap:4px}.wp-pb > span{display:flex;flex-wrap:wrap;gap:6px}.wp-pb .wp-add{margin-top:0}' +
      '.wp-ov{position:fixed;inset:0;z-index:9000;background:rgba(12,13,16,.55);display:flex;align-items:center;justify-content:center;padding:14px}.wp-box{background:var(--card,#fff);color:var(--ink);border-radius:18px;padding:16px;width:100%;max-width:640px;max-height:86vh;display:flex;flex-direction:column}' +
      '.wp-grid{flex:1;min-height:0;overflow-y:auto;display:grid;grid-template-columns:repeat(auto-fill,minmax(96px,1fr));gap:8px}.wp-grid button{aspect-ratio:3/4;border:0;border-radius:10px;background:#ddd center/cover;cursor:pointer}' +
      '.wp-sync{margin-top:18px;padding:14px;border-radius:14px;background:rgba(30,125,67,.07);border:1px solid rgba(30,125,67,.25);display:flex;flex-direction:column;gap:4px}.wp-sync span{font-size:13px;color:var(--ink-soft)}.wp-sync .wp-add{align-self:flex-start}' +
      '.wp-h{font-size:15px;margin:22px 0 6px}.wp-e{display:grid;grid-template-columns:1fr 100px auto;gap:8px;margin:8px 0}.wp-e input{border:1px solid var(--line);border-radius:12px;padding:11px 12px;font:inherit;background:var(--bg);color:var(--ink);min-width:0}' +
      '.wp-t textarea{width:100%;box-sizing:border-box;border:1px solid var(--line);border-radius:12px;padding:10px 12px;font:inherit;background:var(--bg);color:var(--ink)}';
    document.head.appendChild(s);
  }
  css();
  window.FOM_WSPRICES = { DEF:DEF, norm:norm, draw:draw, read:read };
})();
