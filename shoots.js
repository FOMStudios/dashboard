/* More shoots on one booking (Database page, client panel, "More shoots"), Nov 2026.
   For clients you shoot again and again (every weekend, a monthly session): one booking, one portal login, one chat,
   but each shoot gets its own gallery folder, its own expiry and its own group links.
   Saved on the order as shoots: [{ id, title, date, folder, expiry, live, amount, added }].
   The main gallery stays in Gallery folder. Each shoot folder sits NEXT to it (jane-smith-2026-11-29/), never inside it,
   so the main gallery never lists a shoot's photos.
   The portal lists every live shoot under Deliverables as its own "View gallery" card, newest first.
   Needs from database.html: orders, store, renderPanel, OPEN_ID, GALLERY_WORKER, waNum, waDay, FOM_BIZ, FOM_UPLOAD, FOM_GROUP. */
(function(){
  function e(t){ return String(t == null ? '' : t).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'); }
  function slug(s){ return String(s || '').toLowerCase().normalize('NFKD').replace(/[^\w\s-]/g, '').trim().replace(/[\s_]+/g, '-').replace(/-+/g, '-').slice(0, 40); }
  function iso(d){ return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
  function today(){ return iso(new Date()); }
  function plus(v, n){ var d = new Date((v || today()) + 'T00:00:00'); d.setDate(d.getDate() + n); return iso(d); }
  function nice(v){ if(!v) return ''; var d = new Date(v + 'T00:00:00'); return isNaN(d) ? v : d.toLocaleDateString('en-ZA', { day:'numeric', month:'short' }); }
  function R(n){ return 'R ' + Math.round(+n || 0).toLocaleString('en-ZA').replace(/,/g, ' '); }
  function daysTo(v){ if(!v) return null; var d = new Date(v + 'T00:00:00'), t = new Date(); t.setHours(0,0,0,0); return Math.round((d - t) / 864e5); }
  function list(o){ return Array.isArray(o.shoots) ? o.shoots : []; }
  function save(o){ store.update(o.id); if(typeof OPEN_ID !== 'undefined' && OPEN_ID === o.id) renderPanel(false); }

  /* next to the main folder: "jane-smith/" becomes "jane-smith-2026-11-29/", never "jane-smith/2026-11-29/" */
  function folderFor(o, date, skip){
    var pre = (window.FOM_BIZ && FOM_BIZ.b && FOM_BIZ.b.galleryPrefix) || '';
    var base = o.galleryFolder ? String(o.galleryFolder).replace(/\/+$/, '') : pre + (slug(o.customer) || 'client');
    var f = base + '-' + (date || today()), n = 2, used = {};
    list(o).forEach(function(sh){ if(sh !== skip) used[sh.folder] = 1; });
    if(o.galleryFolder) used[o.galleryFolder] = 1;
    while(used[(n > 2 ? f + '-' + (n - 1) : f) + '/']) n++;
    return (n > 2 ? f + '-' + (n - 1) : f) + '/';
  }
  function meta(sh){
    if(typeof GALLERY_WORKER === 'undefined' || !GALLERY_WORKER || !sh.folder || !sh.expiry) return;
    try{ var u = firebase.auth().currentUser; if(!u) return; u.getIdToken().then(function(t){ return fetch(GALLERY_WORKER.replace(/\/$/, '') + '/meta?g=' + encodeURIComponent(sh.folder), { method:'POST', headers:{ 'Content-Type':'application/json', Authorization:'Bearer ' + t }, body:JSON.stringify({ expiry:sh.expiry, graceDays:7 }) }); }).catch(function(){}); }catch(x){}
  }
  /* the upload and group link windows work on "an order"; give them one that points at this shoot */
  function proxy(o, sh){
    return Object.assign({}, o, { galleryFolder:sh.folder, product:sh.title, shootDate:sh.date, galleryExpiry:sh.expiry, galleryCover:sh.cover && sh.cover.n ? sh.cover : null, groupPicksOn:!!sh.picks, deliverablesReady:!!sh.live, _shoot:sh.id,
      _onReady:function(){ sh.live = true; save(o); } });
  }

  function css(){
    if(document.getElementById('shCss')) return;
    var s = document.createElement('style'); s.id = 'shCss';
    s.textContent = '.sh-row{border:1px solid var(--line);border-radius:14px;padding:12px;margin:0 0 10px}.sh-top{display:flex;justify-content:space-between;gap:10px;align-items:flex-start}' +
      '.sh-t{font-weight:700;font-size:15px}.sh-m{font-size:12.5px;color:var(--ink-soft);margin-top:2px}.sh-m b{color:#b3261e;font-weight:600}' +
      '.sh-live{border:0;border-radius:99px;padding:6px 12px;font:600 12.5px/1 inherit;cursor:pointer;background:var(--line);color:var(--ink);white-space:nowrap}.sh-live.on{background:#1e7d43;color:#fff}' +
      '.sh-acts{display:flex;flex-wrap:wrap;gap:6px;margin-top:10px}.sh-acts .op-btn{font-size:12.5px;padding:7px 10px}.sh-empty{font-size:13px;color:var(--ink-soft);margin:0 0 10px}' +
      '.sh-f{margin:0 0 10px}.sh-f label{display:block;font-size:12px;font-weight:600;color:var(--ink-soft);margin:0 0 4px}.sh-f input{width:100%;box-sizing:border-box;padding:10px 12px;border:1px solid var(--line);border-radius:12px;font:inherit;background:var(--bg);color:var(--ink)}' +
      '.sh-two{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:10px}.sh-f input,.sh-f select{min-width:0;max-width:100%;-webkit-appearance:none;appearance:none}.sh-f input[type=date]{display:block;min-height:48px;text-align:left}@media(max-width:420px){.sh-two{grid-template-columns:1fr;gap:0}}.sh-hint{font-size:12px;color:var(--ink-soft);margin-top:4px}';
    document.head.appendChild(s);
  }

  function row(o, sh, k){
    var d = daysTo(sh.expiry), gone = d !== null && d < 0, soon = d !== null && d >= 0 && d <= 7;
    return '<div class="sh-row" data-shk="' + k + '"><div class="sh-top"><div><div class="sh-t">' + e(sh.title || 'Shoot') + '</div>' +
      '<div class="sh-m">' + (sh.date ? nice(sh.date) + ' · ' : '') + e(sh.folder) + '</div>' +
      '<div class="sh-m">' + (sh.expiry ? (gone ? '<b>Expired ' + nice(sh.expiry) + '</b>' : soon ? '<b>Expires ' + nice(sh.expiry) + ' (' + d + ' day' + (d === 1 ? '' : 's') + ')</b>' : 'Until ' + nice(sh.expiry)) : 'No expiry') +
      (+sh.amount > 0 ? ' · ' + R(sh.amount) + ' added to the total' : ' · Included') + (sh.picks ? ' · 👥 ' + e(String(o.customer || 'They').split(' ')[0]) + ' chooses the group photos' : '') + '</div></div>' +
      '<button type="button" class="sh-live' + (sh.live ? ' on' : '') + '" data-sh="live" title="' + (sh.live ? 'In their portal now. Tap to hide it.' : 'Hidden from their portal. Tap to show it.') + '">' + (sh.live ? '✓ In portal' : 'Hidden') + '</button></div>' +
      '<div class="sh-acts"><button type="button" class="op-btn" data-sh="up">&#11014; Upload</button><button type="button" class="op-btn' + (sh.cover && sh.cover.n ? ' pri' : '') + '" data-sh="hdr" title="The header photo of this shoot\'s gallery (its own, separate from the first gallery)">&#128444; ' + (sh.cover && sh.cover.n ? 'Header set' : 'Header photo') + '</button><button type="button" class="op-btn" data-sh="grp">&#128101; Group link</button>' +
      (sh.live && !gone ? '<button type="button" class="op-btn" data-sh="wa">&#128172; Tell them</button>' : '') +
      '<button type="button" class="op-btn" data-sh="ed">Edit</button><button type="button" class="op-btn red" data-sh="rm">Remove</button></div></div>';
  }
  function html(o, i){
    css();
    var sh = list(o).slice().map(function(x, k){ return { x:x, k:k }; }).sort(function(a, b){ return String(b.x.date || '').localeCompare(String(a.x.date || '')); });
    return '<section class="op-sec" id="shSec"><h3>More shoots</h3>' +
      (sh.length ? sh.map(function(s){ return row(o, s.x, s.k); }).join('') : '<p class="sh-empty">Shooting them again (every weekend, every month)? Add each shoot here. It gets its own gallery, expiry and group link, all inside this booking and their one portal login.</p>') +
      '<div class="op-acts"><button type="button" class="op-btn pri" data-sh="add">+ Add shoot</button></div></section>';
  }

  function form(o, sh){
    css();
    var isNew = !sh, d = sh ? sh.date : today();
    var v = sh || { title:'', date:d, expiry:plus(d > today() ? d : today(), 30), amount:0, picks:!!o.groupPicksOn };
    var ov = document.createElement('div'); ov.className = 'lg-ov';
    ov.innerHTML = '<div class="lg-box" role="dialog" style="max-width:480px"><h3>' + (isNew ? '+ Add a shoot' : 'Edit shoot') + '</h3>' +
      '<p class="lg-sub">' + e(o.customer || 'This client') + ' sees it in their portal as its own gallery.</p>' +
      '<div class="sh-f"><label for="shT">Name the client sees</label><input id="shT" maxlength="60" value="' + e(v.title) + '" placeholder="e.g. Saturday league match"></div>' +
      '<div class="sh-two"><div class="sh-f"><label for="shD">Shoot date</label><input id="shD" type="date" value="' + e(v.date) + '"></div>' +
      '<div class="sh-f"><label for="shE">Gallery expiry</label><input id="shE" type="date" value="' + e(v.expiry) + '"><div class="sh-hint">30 days from the shoot by default</div></div></div>' +
      '<div class="sh-f"><label for="shA">Extra charge (R)</label><input id="shA" type="number" min="0" step="50" inputmode="numeric" value="' + (+v.amount || 0) + '"><div class="sh-hint">0 if it is part of their package. More than 0 adds it to the booking total, so Outstanding goes up.</div></div>' +
      '<div class="sh-f"><label for="shP">Group photos</label><select id="shP" style="width:100%;box-sizing:border-box;padding:10px 12px;border:1px solid var(--line);border-radius:12px;font:inherit;background:var(--bg);color:var(--ink)"><option value="0">I choose them</option><option value="1"' + (v.picks ? ' selected' : '') + '>They choose (in this shoot\'s gallery in their portal)</option></select><div class="sh-hint">With They choose, the group link for this shoot shows only the photos they tick, like the first shoot.</div></div>' +
      '<div class="sh-f"><label for="shF">Gallery folder</label><input id="shF" value="' + e(sh ? sh.folder : folderFor(o, d)) + '"' + (sh ? ' readonly title="Fixed once the shoot exists, so the photos stay linked"' : '') + '><div class="sh-hint">Sits next to the main gallery, never inside it.</div></div>' +
      '<div class="lg-err" id="shErr"></div><div class="lg-acts"><button type="button" id="shX">Cancel</button><button type="button" class="lg-go" id="shOk">' + (isNew ? 'Add shoot' : 'Save') + '</button></div></div>';
    document.body.appendChild(ov);
    var $ = function(id){ return ov.querySelector('#' + id); }, close = function(){ ov.remove(); };
    var touchedE = false, touchedF = false;
    $('shE').oninput = function(){ touchedE = true; };
    $('shF').oninput = function(){ touchedF = true; };
    $('shD').onchange = function(){
      var nd = this.value || today();
      if(!touchedE) $('shE').value = plus(nd > today() ? nd : today(), 30);
      if(isNew && !touchedF) $('shF').value = folderFor(o, nd);
    };
    $('shX').onclick = close; ov.onclick = function(ev){ if(ev.target === ov) close(); };
    $('shOk').onclick = function(){
      var date = $('shD').value || today(), title = $('shT').value.trim() || 'Shoot ' + nice(date), amt = Math.max(0, Math.round(+$('shA').value || 0));
      var f = $('shF').value.trim().replace(/^\/+/, '').replace(/\s+/g, '-'); if(f && !/\/$/.test(f)) f += '/';
      if(!f){ $('shErr').textContent = 'Give the shoot a gallery folder.'; return; }
      if(f === o.galleryFolder || list(o).some(function(x){ return x !== sh && x.folder === f; })){ $('shErr').textContent = 'That folder is already used by this client. Pick another.'; return; }
      if([o.galleryFolder].concat(list(o).filter(function(x){ return x !== sh; }).map(function(x){ return x.folder; })).some(function(g){ return g && (f.indexOf(g) === 0 || g.indexOf(f) === 0); })){ $('shErr').textContent = 'That folder is inside another gallery of this client (or holds one), so photos would show in both. Use one next to it, like ' + folderFor(o, date); return; }
      if(!Array.isArray(o.shoots)) o.shoots = [];
      var old = sh ? +sh.amount || 0 : 0, picks = $('shP').value === '1', pchg = sh && !!sh.picks !== picks;
      if(sh){ sh.title = title; sh.date = date; sh.expiry = $('shE').value; sh.amount = amt; sh.picks = picks; }
      else { sh = { id:Date.now().toString(36) + Math.random().toString(36).slice(2, 5), title:title, date:date, folder:f, expiry:$('shE').value, live:false, amount:amt, added:today(), picks:picks }; o.shoots.push(sh); }
      if(pchg && window.FOM_GROUP && FOM_GROUP.sync) FOM_GROUP.sync(proxy(o, sh));   // existing group links for this shoot follow the new setting
      if(amt !== old) o.total = Math.max(0, (+o.total || 0) + amt - old);
      meta(sh); save(o); close();
      if(isNew && window.FOM_UPLOAD && confirm('Shoot added. Upload its photos now?')) FOM_UPLOAD.open(proxy(o, sh), function(){});
    };
    setTimeout(function(){ $('shT').focus(); }, 50);
  }

  function tell(o, sh){
    var B = (window.FOM_BIZ && FOM_BIZ.b) || {}, f = String(o.customer || '').trim().split(/\s+/)[0] || 'there';
    var msg = 'Hi ' + f + ', your ' + (sh.title || 'latest shoot') + ' photos are ready in your ' + (B.name || '') + ' portal: ' + (B.portal || '') +
      '\nLog in, open your booking and look under Deliverables.' + (sh.expiry ? ' They are available until ' + (typeof waDay === 'function' ? waDay(sh.expiry) : sh.expiry) + ', so save your favourites before then.' : '');
    var n = typeof waNum === 'function' ? waNum(o.clientPhone) : '';
    window.open('https://wa.me/' + n + '?text=' + encodeURIComponent(msg), '_blank', 'noopener');
  }

  function mount(body, o, i){
    var sec = body.querySelector('#shSec'); if(!sec) return;
    sec.onclick = function(ev){
      var b = ev.target.closest('[data-sh]'); if(!b) return;
      var a = b.dataset.sh, r = b.closest('[data-shk]'), sh = r ? list(o)[+r.dataset.shk] : null;
      if(a === 'add') return form(o, null);
      if(!sh) return;
      if(a === 'live'){ sh.live = !sh.live; if(sh.live) meta(sh); save(o); }
      else if(a === 'up'){ if(window.FOM_UPLOAD) FOM_UPLOAD.open(proxy(o, sh), function(){}); }
      else if(a === 'hdr'){
        if(!window.FOM_COVER) return alert('Reload the Database page and try again.');
        var done = function(){ save(o); if(window.FOM_GROUP && FOM_GROUP.sync) FOM_GROUP.sync(proxy(o, sh)); };   // group links set to "same as this shoot" follow it
        FOM_COVER.pick({ folder:sh.folder, title:'Gallery header for ' + (sh.title || 'this shoot'), current:sh.cover || null,
          onSave:function(c){ sh.cover = c; done(); }, onClear:function(){ sh.cover = null; done(); } });
      }
      else if(a === 'grp'){ if(window.FOM_GROUP) FOM_GROUP.open(proxy(o, sh)); }
      else if(a === 'wa') tell(o, sh);
      else if(a === 'ed') form(o, sh);
      else if(a === 'rm'){
        if(!confirm('Remove "' + (sh.title || 'this shoot') + '" from ' + (o.customer || 'this client') + '\'s portal?\n\nThe photos stay in ' + sh.folder + ' (nothing is deleted), the client just stops seeing this gallery.')) return;
        if(+sh.amount > 0 && confirm('Take its ' + R(sh.amount) + ' off the booking total too?')) o.total = Math.max(0, (+o.total || 0) - (+sh.amount || 0));
        var favs = Array.isArray(o.favourites) ? o.favourites : null;
        o.shoots = list(o).filter(function(x){ return x !== sh; });
        if(favs) o.favourites = favs.filter(function(n){ return String(n).indexOf(sh.id + '::') !== 0; });
        save(o);
      }
    };
  }

  window.FOM_SHOOTS = { html:html, mount:mount, folderFor:folderFor };
})();
