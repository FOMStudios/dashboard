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
        var x = { label:T(t.label, 40), price:P(t.price), time:T(t.time, 60), deliv:T(t.deliv, 60), items:(t.items || []).map(function(i){ return T(i, 120); }).filter(Boolean).slice(0, 10) }; if(t.pop) x.pop = true; return x; }).filter(function(t){ return t.price !== '' || t.label; }) };
        if(g.off) o.off = true; if(T(g.img, 200)) o.img = T(g.img, 200); return o; }).filter(function(g){ return g.name; }),
      extras:(p.extras || []).slice(0, 20).map(function(x){ return { name:T(x.name, 80), price:P(x.price) }; }).filter(function(x){ return x.name; }) };
  }
  var BOX = null;
  function tierRow(t){
    return '<div class="wp-t"><div class="ws-grid"><div class="ws-f"><label>Option</label><input data-t="label" maxlength="40" value="' + e(t.label) + '" placeholder="1 hour"></div><div class="ws-f"><label>Price (R)</label><input data-t="price" maxlength="20" inputmode="numeric" value="' + e(t.price) + '" placeholder="800"></div>' +
      '<div class="ws-f"><label>Coverage line</label><input data-t="time" maxlength="60" value="' + e(t.time) + '" placeholder="1 hour coverage"></div>' +
      '<div class="ws-f"><label>Short summary</label><input data-t="deliv" maxlength="60" value="' + e(t.deliv) + '" placeholder="30-40 Photos"></div>' +
      '<div class="ws-f ws-wide"><label>What they get (one per line)</label><textarea data-t="items" style="min-height:70px">' + e((t.items || []).join('\n')) + '</textarea></div></div>' +
      '<div class="wp-acts"><label class="wp-chk"><input type="checkbox" data-t="pop"' + (t.pop ? ' checked' : '') + '> Most booked</label><span>' + MV + '<button type="button" class="wp-x" data-wp="rmt">Remove option</button></span></div></div>';
  }
  function groupCard(g){
    return '<div class="wp-g" data-img="' + e(g.img || '') + '"><div class="wp-gh"><label class="ws-toggle"><input type="checkbox" data-g="on"' + (g.off ? '' : ' checked') + '><span class="sw"></span><b>Show</b></label><span>' + MV + '<button type="button" class="wp-x" data-wp="rmg">Remove package</button></span></div>' +
      '<div class="ws-grid"><div class="ws-f ws-wide"><label>Package name</label><input data-g="name" maxlength="50" value="' + e(g.name) + '" placeholder="Photography"></div><div class="ws-f ws-wide"><label>Short line under the name</label><input data-g="sub" maxlength="200" value="' + e(g.sub) + '"></div></div>' +
      '<div class="wp-ts">' + (g.tiers || []).map(tierRow).join('') + '</div><button type="button" class="wp-add" data-wp="addt">+ Add option (e.g. another hour)</button></div>';
  }
  function draw(p){
    BOX = document.getElementById('wpBox'); if(!BOX) return;
    p = norm(p);
    BOX.innerHTML = (IS_SBA ? '<div class="ws-grid"><div class="ws-f ws-wide"><label>Line under the heading (optional)</label><input data-p="lead" maxlength="300" value="' + e(p.lead) + '" placeholder="Simple packages for events, birthdays..."></div><div class="ws-f ws-wide"><label>Note under the prices</label><input data-p="note" maxlength="140" value="' + e(p.note) + '"></div></div>' : '<p class="ws-help">Each package is a photo card on the Prices page; tap it and the options show as tabs. The card photo stays the same when you rename or move a package.</p>') +
      '<div class="wp-gs">' + p.groups.map(groupCard).join('') + '</div><button type="button" class="wp-add" data-wp="addg">+ Add package</button>' +
      (IS_SBA ? '<h3 class="wp-h">Extras</h3><div class="wp-ex">' + p.extras.map(exRow).join('') + '</div><button type="button" class="wp-add" data-wp="adde">+ Add extra</button>' : '') +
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
        tiers:[].map.call(g.querySelectorAll('.wp-t'), function(t){ return { label:q(t, '[data-t=label]'), price:q(t, '[data-t=price]'), time:q(t, '[data-t=time]'), deliv:q(t, '[data-t=deliv]'), items:q(t, '[data-t=items]').split('\n'), pop:t.querySelector('[data-t=pop]').checked }; }) }; }),
      extras:[].map.call(BOX.querySelectorAll('.wp-e'), function(r){ return { name:q(r, '[data-e=name]'), price:q(r, '[data-e=price]') }; }) });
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
      '.wp-h{font-size:15px;margin:22px 0 6px}.wp-e{display:grid;grid-template-columns:1fr 100px auto;gap:8px;margin:8px 0}.wp-e input{border:1px solid var(--line);border-radius:12px;padding:11px 12px;font:inherit;background:var(--bg);color:var(--ink);min-width:0}' +
      '.wp-t textarea{width:100%;box-sizing:border-box;border:1px solid var(--line);border-radius:12px;padding:10px 12px;font:inherit;background:var(--bg);color:var(--ink)}';
    document.head.appendChild(s);
  }
  css();
  window.FOM_WSPRICES = { DEF:DEF, norm:norm, draw:draw, read:read };
})();
