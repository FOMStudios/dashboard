/* Database, client panel, "People on this booking": more people for the same booking (a couple, two parents, two
   business partners). Each one gets their own portal login (same as the main client), their own hearts and their own
   signature, and you choose what each one sees.
   o.people = [{ id, name, email, phone, see:{ gal, contract, inv, sign }, loginAt, added }]
   o.peopleEmails = the emails in lower case (the portal finds the booking by it, the Firestore rules allow it)
   Their hearts:     o['fav_' + key]   Their signature: o['sign_' + key] = { name, data, at }
   key = email in lower case with every character that is not a-z or 0-9 turned into _ (same in the rules, portal and gallery).
   Needs from database.html: store, renderPanel, OPEN_ID, createClientLogin, lgPanel, waNum. */
(function(){
  function e(t){ return String(t == null ? '' : t).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'); }
  function key(m){ return String(m || '').trim().toLowerCase().replace(/[^a-z0-9]/g, '_'); }
  var SEE = [['gal', 'Galleries'], ['contract', 'Contract'], ['inv', 'Invoices and payments'], ['sign', 'Can sign']];
  function list(o){ return Array.isArray(o.people) ? o.people : []; }
  function save(o){
    o.peopleEmails = list(o).map(function(p){ return String(p.email || '').trim().toLowerCase(); }).filter(Boolean);
    store.update(o.id); if(typeof OPEN_ID !== 'undefined' && OPEN_ID === o.id) renderPanel(false);
  }
  function css(){
    if(document.getElementById('ppCss')) return;
    var s = document.createElement('style'); s.id = 'ppCss';
    s.textContent = '.pp-card{border:1px solid var(--line);border-radius:14px;padding:12px;margin:0 0 10px}.pp-top{display:flex;justify-content:space-between;gap:8px;align-items:center;margin-bottom:8px}' +
      '.pp-top b{font-size:15px}.pp-top small{display:block;font-size:12px;color:var(--ink-soft)}.pp-g{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:8px}' +
      '.pp-g input{width:100%;box-sizing:border-box;padding:9px 11px;border:1px solid var(--line);border-radius:10px;font:inherit;background:var(--bg);color:var(--ink);min-width:0}' +
      '.pp-g label{display:block;font-size:11.5px;font-weight:600;color:var(--ink-soft);margin:0 0 3px}.pp-see{display:flex;flex-wrap:wrap;gap:6px;margin:10px 0 8px}' +
      '.pp-see button{border:1px solid var(--line);background:none;color:var(--ink);border-radius:99px;padding:7px 11px;font:600 12.5px/1 inherit;cursor:pointer}.pp-see button.on{background:#1e7d43;border-color:#1e7d43;color:#fff}' +
      '.pp-acts{display:flex;flex-wrap:wrap;gap:6px}.pp-acts .op-btn{font-size:12.5px;padding:7px 10px}.pp-st{font-size:12px;color:var(--ink-soft);margin-top:6px}';
    document.head.appendChild(s);
  }
  function card(o, p, k){
    var sv = Object.assign({ gal:true, contract:true, inv:true, sign:true }, p.see || {}), kk = key(p.email), sg = kk && o['sign_' + kk], fav = kk && o['fav_' + kk];
    return '<div class="pp-card" data-ppk="' + k + '"><div class="pp-top"><div><b>' + e(p.name || 'New person') + '</b><small>' + (p.email ? e(p.email) : 'Add their email so they can log in') + '</small></div>' +
      '<button type="button" class="op-btn red" data-pp="rm" title="Remove from this booking">Remove</button></div>' +
      '<div class="pp-g"><div><label>Name</label><input data-pf="name" value="' + e(p.name) + '" autocomplete="off"></div><div><label>Email (their login)</label><input data-pf="email" type="email" value="' + e(p.email) + '" autocomplete="off"></div><div><label>WhatsApp</label><input data-pf="phone" inputmode="tel" value="' + e(p.phone) + '" autocomplete="off"></div></div>' +
      '<div class="pp-see">' + SEE.map(function(x){ return '<button type="button" data-see="' + x[0] + '" class="' + (sv[x[0]] ? 'on' : '') + '">' + (sv[x[0]] ? '✓ ' : '') + x[1] + '</button>'; }).join('') + '</div>' +
      '<div class="pp-acts"><button type="button" class="op-btn' + (p.loginAt ? ' pri' : '') + '" data-pp="login">' + (p.loginAt ? '✓ Login created' : 'Create login') + '</button></div>' +
      '<div class="pp-st">' + [sv.sign && (o.contract || o.contractUrl) ? (sg ? '✓ Signed as ' + e(sg.name) : 'Has not signed yet') : '', Array.isArray(fav) && fav.length ? '♥ ' + fav.length + ' favourite' + (fav.length === 1 ? '' : 's') : ''].filter(Boolean).join(' · ') + '</div></div>';
  }
  function html(o){
    css();
    var l = list(o);
    return '<section class="op-sec" id="ppSec"><h3>People on this booking</h3>' +
      '<p class="pp-st" style="margin:0 0 10px">' + (l.length ? 'Each person has their own login, hearts and signature. Tap the green buttons to choose what they see.' : 'Two clients for one shoot (a couple, parents, partners)? Add them here. Each gets their own login, their own hearts and can sign the contract too.') + '</p>' +
      l.map(function(p, k){ return card(o, p, k); }).join('') +
      '<div class="op-acts"><button type="button" class="op-btn pri" data-pp="add">+ Add person</button></div></section>';
  }
  function proxy(o, p){
    // the login window works on "a booking"; give it one that is this person, and keep what it saves on the person
    var x = Object.assign({}, o, { customer:p.name || o.customer, clientEmail:String(p.email || '').trim().toLowerCase(), clientPhone:p.phone || '' });
    Object.defineProperty(x, 'portalLoginAt', { get:function(){ return p.loginAt || ''; }, set:function(v){ if(v && !p.loginAt){ p.loginAt = v; save(o); } }, enumerable:true, configurable:true });
    return x;
  }
  function mount(body, o){
    var sec = body.querySelector('#ppSec'); if(!sec) return;
    sec.addEventListener('change', function(ev){
      var inp = ev.target.closest('[data-pf]'); if(!inp) return; var r = inp.closest('[data-ppk]'), p = list(o)[+r.dataset.ppk]; if(!p) return;
      var v = inp.value.trim();
      if(inp.dataset.pf === 'email'){
        v = v.toLowerCase();
        if(v && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v)){ alert('That email does not look right.'); inp.focus(); return; }
        if(v && (v === String(o.clientEmail || '').toLowerCase() || list(o).some(function(y){ return y !== p && String(y.email || '').toLowerCase() === v; }))){ alert('That email is already on this booking.'); inp.value = p.email || ''; return; }
        if(p.loginAt && v !== p.email && !confirm('Their login was made with ' + p.email + '. Change the email? You will need to create a new login for ' + v + '.')){ inp.value = p.email; return; }
        if(v !== p.email) p.loginAt = '';
      }
      p[inp.dataset.pf] = v; save(o);
    });
    sec.addEventListener('click', function(ev){
      var b = ev.target.closest('[data-pp],[data-see]'); if(!b) return;
      if(b.dataset.pp === 'add'){ if(!Array.isArray(o.people)) o.people = []; o.people.push({ id:Date.now().toString(36), name:'', email:'', phone:'', see:{ gal:true, contract:true, inv:true, sign:true }, added:new Date().toISOString() }); save(o);
        setTimeout(function(){ var c = document.querySelectorAll('#ppSec [data-ppk]'); var last = c[c.length - 1]; if(last){ var n = last.querySelector('[data-pf="name"]'); if(n) n.focus(); } }, 60); return; }
      var r = b.closest('[data-ppk]'), p = r ? list(o)[+r.dataset.ppk] : null; if(!p) return;
      if(b.dataset.see){ p.see = Object.assign({ gal:true, contract:true, inv:true, sign:true }, p.see || {}); p.see[b.dataset.see] = !p.see[b.dataset.see]; save(o); return; }
      if(b.dataset.pp === 'rm'){
        if(!confirm('Remove ' + (p.name || 'this person') + ' from the booking? They can no longer open it in the portal' + (p.loginAt ? ' (their login stays, but shows no booking)' : '') + '.')) return;
        o.people = list(o).filter(function(y){ return y !== p; }); save(o); return;
      }
      if(b.dataset.pp === 'login'){
        if(!p.email){ alert('Add their email first.'); return; }
        var x = proxy(o, p);
        if(p.loginAt){ lgPanel(x, b); return; }
        createClientLogin(x, b);
      }
    });
  }
  window.FOM_PEOPLE = { html:html, mount:mount, key:key };
})();
