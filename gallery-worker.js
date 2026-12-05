/* ============================================================
   FOM STUDIOS - Gallery Worker (Cloudflare Workers + R2)
   ------------------------------------------------------------
   Powers gallery.html:
     GET  /list?g=<folder>/           -> JSON list of files in that R2 folder
     GET  /file?g=<folder>/&n=<name>  -> streams a file (add &dl=1 to force download)
     POST /meta?g=<folder>/           -> body {expiry:"yyyy-mm-dd", graceDays:7}
                                         writes <folder>/_gallery.json (drives auto-delete)
   ADMIN ONLY (needs the signed-in Firebase admin token, used by the dashboard Photos page):
     POST /admin/upload?n=<name>&f=<folder>  -> body = the image; saved as <folder>/<name> (folders: portfolio, deck, test-client, shotbya/test-client)
     POST /admin/delete               -> body {n:"<name>", f:"<folder>"}; removes <folder>/<name>
     <folder> is "portfolio" (website photos, the default) or "deck" (pitch deck images).
   Portfolio and deck images are public: GET /file?g=portfolio/&n=<name>  or  g=deck/
   CLIENT CHAT EMAILS (needs a signed-in client or admin token):
     POST /notify   body {o:"<order id>"}
       client caller -> emails you (NOTIFY_TO) their newest messages
       admin caller  -> emails the client your newest replies with a portal link
     Throttled per booking (5 min per direction) so a burst of messages sends one email.
     Needs the secret BREVO_KEY (Brevo API key). Optional variables: FROM_EMAIL, FROM_NAME,
     NOTIFY_TO, PORTAL_URL, ADMIN_URL.
   Scheduled (Cron) run: deletes any folder whose expiry + graceDays has passed.

   SETUP
   1. Create an R2 bucket (your deliverables bucket) and note its name.
   2. Deploy this as a Worker. In the Worker settings bind the bucket:
        Settings -> Variables -> R2 Bucket Bindings -> name it  BUCKET  -> pick your bucket.
   3. Add a Cron Trigger (Settings -> Triggers -> Cron):  0 3 * * *   (daily 03:00 UTC).
   4. Put the Worker URL into gallery.html  CONFIG.worker.
   5. (Optional, recommended) tighten CORS ALLOW_ORIGIN to your site only.

   NOTE ON ACCESS: this version serves any folder by name. Folder names should be
   unguessable (e.g. include a random suffix). For strict per-client security we can
   later verify the client's Firebase login token here before serving.
   ============================================================ */

const ALLOW_ORIGIN = '*';                 // set to 'https://www.fomstudios.co.za' to lock down
const VIDEO = ['mp4','webm','m4v','ogg','mov','avi','mkv'];
const IMAGE = ['jpg','jpeg','png','webp','gif','avif','bmp','heic'];
const ext   = n => (n.split('.').pop() || '').toLowerCase();
const kind  = n => VIDEO.includes(ext(n)) ? 'video' : IMAGE.includes(ext(n)) ? 'image' : 'file';
const cors  = {
  'Access-Control-Allow-Origin': ALLOW_ORIGIN,
  'Access-Control-Allow-Methods': 'GET,POST,DELETE,OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization'
};
const json = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json', ...cors } });

/* ---- admin check: verify the Firebase login token, then confirm the user is in the admins collection ---- */
const PROJECT = 'fom-studios';
let jwks = { at: 0, keys: null };
const b64u = s => { s = s.replace(/-/g, '+').replace(/_/g, '/'); while (s.length % 4) s += '='; return Uint8Array.from(atob(s), c => c.charCodeAt(0)); };
async function firebaseKeys() {
  if (jwks.keys && Date.now() - jwks.at < 3600000) return jwks.keys;
  const r = await fetch('https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com');
  jwks = { at: Date.now(), keys: (await r.json()).keys || [] };
  return jwks.keys;
}
async function verifyAdmin(request, env) {
  const u = await verifyUser(request, env);
  return u && (await isAdminUser(u, env)) ? u.pay : null;
}
async function isAdminUser(u, env) {
  try {
    const pid = env.FIREBASE_PROJECT_ID || PROJECT;
    // the Firestore rules only let a user read their own admins/<uid> doc, so a 200 proves they are an admin
    const r = await fetch(`https://firestore.googleapis.com/v1/projects/${pid}/databases/(default)/documents/admins/${encodeURIComponent(u.pay.sub)}`, { headers: { Authorization: 'Bearer ' + u.token } });
    return r.ok;
  } catch (e) { return false; }
}
/* any signed-in Firebase user (client or admin): returns {pay, token} when the token is genuine */
async function verifyUser(request, env) {
  try {
    const m = /^Bearer (.+)$/.exec(request.headers.get('Authorization') || '');
    if (!m) return null;
    const token = m[1], parts = token.split('.');
    if (parts.length !== 3) return null;
    const dec = new TextDecoder();
    const head = JSON.parse(dec.decode(b64u(parts[0]))), pay = JSON.parse(dec.decode(b64u(parts[1])));
    const pid = env.FIREBASE_PROJECT_ID || PROJECT, now = Math.floor(Date.now() / 1000);
    if (head.alg !== 'RS256' || pay.aud !== pid || pay.iss !== 'https://securetoken.google.com/' + pid) return null;
    if (!pay.sub || !pay.exp || pay.exp < now || (pay.iat || 0) > now + 300) return null;
    const jwk = (await firebaseKeys()).find(k => k.kid === head.kid);
    if (!jwk) return null;
    const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
    const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64u(parts[2]), new TextEncoder().encode(parts[0] + '.' + parts[1]));
    return ok ? { pay, token } : null;
  } catch (e) { return null; }
}

/* ---- Firestore REST helpers (always called with the caller's own token, so the security rules apply) ---- */
function fsVal(v) {
  if (!v) return null;
  if ('stringValue' in v) return v.stringValue;
  if ('booleanValue' in v) return v.booleanValue;
  if ('integerValue' in v) return +v.integerValue;
  if ('doubleValue' in v) return +v.doubleValue;
  if ('timestampValue' in v) return v.timestampValue;
  if ('nullValue' in v) return null;
  if ('arrayValue' in v) return (v.arrayValue.values || []).map(fsVal);
  if ('mapValue' in v) { const o = {}, f = v.mapValue.fields || {}; for (const k in f) o[k] = fsVal(f[k]); return o; }
  return null;
}
const fsObj = d => { const o = {}, f = (d && d.fields) || {}; for (const k in f) o[k] = fsVal(f[k]); return o; };
async function fsGet(env, token, path) {
  const pid = env.FIREBASE_PROJECT_ID || PROJECT;
  const r = await fetch(`https://firestore.googleapis.com/v1/projects/${pid}/databases/(default)/documents/${path}`, { headers: { Authorization: 'Bearer ' + token } });
  return r.ok ? r.json() : null;
}
const htmlEsc = s => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

async function sendBrevo(env, to, toName, subject, html, replyTo) {
  const body = {
    sender: { name: env.FROM_NAME || 'FOM Studios', email: env.FROM_EMAIL || 'info@fomstudios.co.za' },
    to: [{ email: to, name: toName || to }], subject, htmlContent: html
  };
  if (replyTo) body.replyTo = { email: replyTo };
  const r = await fetch('https://api.brevo.com/v3/smtp/email', { method: 'POST', headers: { 'api-key': env.BREVO_KEY, 'Content-Type': 'application/json', accept: 'application/json' }, body: JSON.stringify(body) });
  return r.ok;
}
function chatEmail(title, intro, msgs, who, btnText, btnUrl) {
  const rows = msgs.map(m => `<tr><td style="padding:10px 14px;background:#f1f0ec;border-radius:12px;font-size:15px;line-height:1.55;color:#2a2b2c;white-space:pre-wrap">${htmlEsc(m.text)}<div style="font-size:11.5px;color:#8a8a88;margin-top:6px">${htmlEsc(who)} &middot; ${htmlEsc(new Date(m.at).toLocaleString('en-ZA', { timeZone: 'Africa/Johannesburg', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }))}</div></td></tr><tr><td style="height:8px"></td></tr>`).join('');
  return `<div style="background:#f1f0ec;padding:24px 12px;font-family:-apple-system,Helvetica Neue,Arial,sans-serif"><table role="presentation" width="100%" style="max-width:560px;margin:0 auto;background:#fafaf9;border:1px solid #dcdad3;border-radius:18px"><tr><td style="padding:26px 26px 8px">
    <div style="font-weight:800;letter-spacing:.08em;font-size:13px;color:#02367B">FOM STUDIOS</div>
    <h1 style="font-size:22px;margin:10px 0 6px;color:#2a2b2c">${htmlEsc(title)}</h1>
    <p style="font-size:14.5px;color:#6f6f6d;margin:0 0 16px;line-height:1.6">${intro}</p>
    <table role="presentation" width="100%">${rows}</table>
    <p style="margin:18px 0 24px"><a href="${htmlEsc(btnUrl)}" style="display:inline-block;background:#02367B;color:#fff;text-decoration:none;font-weight:700;font-size:14.5px;padding:13px 24px;border-radius:999px">${htmlEsc(btnText)}</a></p>
  </td></tr></table><p style="text-align:center;font-size:12px;color:#8a8a88;margin-top:14px">FOM Studios &middot; Johannesburg &middot; www.fomstudios.co.za</p></div>`;
}

/* POST /notify {o}: emails the other side about new chat messages on a booking */
const NOTIFY_GAP = 5 * 60 * 1000;
async function handleNotify(request, env) {
  if (request.method !== 'POST') return json({ error: 'POST only' }, 405);
  if (!env.BREVO_KEY) return json({ ok: false, skipped: 'email not set up (add the BREVO_KEY secret)' });
  const u = await verifyUser(request, env);
  if (!u) return json({ error: 'not signed in' }, 401);
  let body = {}; try { body = await request.json(); } catch (e) {}
  const o = String(body.o || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 60);
  if (!o) return json({ error: 'missing o' }, 400);
  const admin = await isAdminUser(u, env);
  // reading the order with the caller's token proves a client owns this booking
  const od = await fsGet(env, u.token, 'orders/' + o);
  if (!od) return json({ error: 'not allowed' }, 403);
  const order = fsObj(od);
  const dir = admin ? 'client' : 'fom', from = admin ? 'fom' : 'client';

  const tKey = `_notify/${o}-${dir}.json`, otherKey = `_notify/${o}-${admin ? 'fom' : 'client'}.json`;
  let last = 0;
  try { const t = await env.BUCKET.get(tKey); if (t) last = (await t.json()).at || 0; } catch (e) {}
  if (Date.now() - last < NOTIFY_GAP) return json({ ok: true, skipped: 'throttled' });

  const list = await fsGet(env, u.token, `chat/${o}/messages?orderBy=${encodeURIComponent('at desc')}&pageSize=12`);
  const msgs = ((list && list.documents) || []).map(fsObj)
    .filter(m => m.from === from && m.at && m.text && Date.parse(m.at) > last).slice(0, 6).reverse();
  if (!msgs.length) return json({ ok: true, skipped: 'nothing new' });

  const name = order.customer || 'your client', booking = [order.orderId, order.product].filter(Boolean).join(' ');
  let sent;
  if (admin) {
    if (!order.clientEmail) return json({ error: 'this booking has no client email' }, 400);
    const first = String(order.customer || '').split(' ')[0] || 'there';
    sent = await sendBrevo(env, order.clientEmail, order.customer, 'New message from FOM Studios',
      chatEmail('You have a new message', `Hi ${htmlEsc(first)}, FOM Studios replied about your booking${booking ? ' (' + htmlEsc(booking) + ')' : ''}.`, msgs, 'FOM Studios', 'Open your portal to reply', (env.PORTAL_URL || 'https://www.fomstudios.co.za/client-portal.html') + '?o=' + encodeURIComponent(o)),
      env.FROM_EMAIL || 'info@fomstudios.co.za');
  } else {
    sent = await sendBrevo(env, env.NOTIFY_TO || 'info@fomstudios.co.za', 'FOM Studios', `New message from ${name}${order.orderId ? ' (' + order.orderId + ')' : ''}`,
      chatEmail('New client message', `<b>${htmlEsc(name)}</b> sent ${msgs.length === 1 ? 'a message' : msgs.length + ' messages'} in the client portal${booking ? ' about ' + htmlEsc(booking) : ''}.`, msgs, name, 'Reply in your dashboard', (env.ADMIN_URL || 'https://fomstudios.github.io/dashboard/messages.html') + '?o=' + encodeURIComponent(o)),
      order.clientEmail || '');
  }
  if (!sent) return json({ ok: false, error: 'Brevo did not accept the email (check BREVO_KEY and that the sender address is verified in Brevo)' }, 502);
  await env.BUCKET.put(tKey, JSON.stringify({ at: Date.now() }), { httpMetadata: { contentType: 'application/json' } });
  // the other side just got a reply, so their next message should email straight away
  try { await env.BUCKET.delete(otherKey); } catch (e) {}
  return json({ ok: true, sent: msgs.length });
}
const safeName = n => String(n || '').toLowerCase().replace(/[^a-z0-9._-]/g, '-').replace(/^[.-]+/, '').slice(0, 80);
const MAX_UPLOAD = 15 * 1024 * 1024;
const ADMIN_FOLDERS = ['portfolio', 'deck', 'test-client', 'shotbya/test-client'];   // test-client folders: the dashboard's Test client (Database page)
const PUBLIC_FOLDERS = ['portfolio/', 'deck/'];
const adminFolder = f => ADMIN_FOLDERS.includes(f) || /^blog\/(fom|sba)\/[a-z0-9-]{4,40}$/.test(f || '') ? f : 'portfolio';   // blog/<biz>/<post id>: photos for a blog post


/* ============================================================
   CLIENT ACTIVITY + PUSH NOTIFICATIONS (to your phone)
   ------------------------------------------------------------
   POST /event                 (client pages) {t:type, o:order id, n:name, b:'fom'|'sba', d:detail}
                               logs the event and pushes it to your subscribed devices
   GET  /push/key              the public key phones subscribe with (made once, kept in R2)
   POST /push/sub    (admin)   {sub, device}  save this device;  DELETE removes it
   POST /push/test   (admin)   send a test notification to every device
   POST /push/orders (admin)   {orders:{id:{n,b,o}}}  known bookings, so names come from your data
   GET  /events      (admin)   ?since=<ms>  the activity log (newest first, last 400)
   Private records live in R2 under _push/ and _events/, which /file and /list never serve.
   ============================================================ */
const EV_TYPES = {
  signed:   { once: true,  title: 'Contract signed',      body: (n, d) => n + ' signed the contract' + (d ? ' (' + d + ')' : '') + '.' },
  portal:   { once: true,  title: 'Portal sign-in',       body: (n) => n + ' signed in to the client portal for the first time.' },
  gallery:  { once: true,  title: 'Gallery opened',       body: (n) => n + ' opened their gallery.' },
  download: { gap: 3600e3, title: 'Download started',     body: (n, d) => n + ' is downloading ' + (d || 'their files') + '.' },
  dlok:     { gap: 60e3,   title: 'Download finished',    body: (n, d) => n + ' saved ' + (d || 'all their files') + '.' },
  dlstop:   { gap: 60e3,   title: 'Download stopped',     body: (n, d) => n + ' stopped downloading: ' + (d || 'not finished') + '.' },
  inspo:    { gap: 600e3,  title: 'Inspiration added',    body: (n, d) => n + ' added ' + (d || 'some') + ' inspiration to their mood board.' },
  favs:     { gap: 1800e3, title: 'Favourites picked',    body: (n, d) => n + ' picked ' + (d || 'their') + ' favourites.' },
  review:   { gap: 60e3,   title: 'New review',           body: (n, d) => n + ' left a review' + (d ? ': ' + d : '') + '.' },
  paid:     { gap: 300e3,  title: 'Card payment',         body: (n, d) => n + ' paid ' + (d || 'by card') + ' (check Yoco to confirm).' },
  enquiry:  { gap: 30e3,   title: 'New enquiry',          body: (n, d) => n + ' sent an enquiry' + (d ? ': ' + d : '') + '.', url: 'leads.html' },   // Book a shoot form on the FOM website
  meeting:  { gap: 30e3,   title: 'Meeting request',      body: (n, d) => n + ' asked to meet' + (d ? ': ' + d : '') + '.', url: 'bookings.html' }   // Book a meeting page on either website
};
const R2J = async (env, key, def) => { try { const o = await env.BUCKET.get(key); return o ? await o.json() : def; } catch (e) { return def; } };
const R2P = (env, key, val) => env.BUCKET.put(key, JSON.stringify(val), { httpMetadata: { contentType: 'application/json' } });
const b64url = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const cat = (...a) => { const n = a.reduce((s, x) => s + x.length, 0), o = new Uint8Array(n); let i = 0; for (const x of a) { o.set(x, i); i += x.length; } return o; };
const te = new TextEncoder();

async function vapid(env) {
  let v = await R2J(env, '_push/vapid.json', null);
  if (v && v.pub && v.jwk) return v;
  const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  v = { jwk: await crypto.subtle.exportKey('jwk', kp.privateKey), pub: b64url(await crypto.subtle.exportKey('raw', kp.publicKey)) };
  await R2P(env, '_push/vapid.json', v);
  return v;
}
async function vapidHeader(env, endpoint) {
  const v = await vapid(env), aud = new URL(endpoint).origin;
  const head = b64url(te.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const body = b64url(te.encode(JSON.stringify({ aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: 'mailto:' + (env.FROM_EMAIL || 'info@fomstudios.co.za') })));
  const key = await crypto.subtle.importKey('jwk', v.jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, te.encode(head + '.' + body));
  return 'vapid t=' + head + '.' + body + '.' + b64url(sig) + ', k=' + v.pub;
}
/* RFC 8291 message encryption (aes128gcm) */
async function hkdf(salt, ikm, info, len) {
  const k = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, k, len * 8));
}
async function encryptPush(sub, payload) {
  const ua = b64u(sub.keys.p256dh), auth = b64u(sub.keys.auth);
  const uaKey = await crypto.subtle.importKey('raw', ua, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const eph = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const asPub = new Uint8Array(await crypto.subtle.exportKey('raw', eph.publicKey));
  const secret = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, eph.privateKey, 256));
  const ikm = await hkdf(auth, secret, cat(te.encode('WebPush: info\0'), ua, asPub), 32);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, te.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, te.encode('Content-Encoding: nonce\0'), 12);
  const k = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, k, cat(te.encode(payload), new Uint8Array([2]))));
  const rs = new Uint8Array([0, 0, 16, 0]);   // record size 4096
  return cat(salt, rs, new Uint8Array([asPub.length]), asPub, ct);
}
async function sendPush(env, sub, msg) {
  const body = await encryptPush(sub, JSON.stringify(msg));
  return fetch(sub.endpoint, { method: 'POST', body, headers: {
    Authorization: await vapidHeader(env, sub.endpoint), 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', TTL: '86400', Urgency: 'high' } });
}
/* Never send the same notification twice: two visitors (or two taps) can arrive at the same moment, both see "time to
   notify" and both send. The first one claims a small R2 marker with a conditional write; the other one sees it and stays quiet.
   Same title and text within 2 minutes = a duplicate. With { byTag: ms } any message with the same tag in that window counts. */
async function pushAll(env, msg, opt) {
  try {
    const tag = String(msg.tag || (msg.title + '|' + msg.body)).replace(/[^a-z0-9_-]/gi, '').slice(0, 80) || 'x';
    const key = '_push/once/' + tag + '.json', sig = String(msg.title || '') + '|' + String(msg.body || '');
    const win = (opt && opt.byTag) || 120e3;
    const cur = await env.BUCKET.get(key);
    let prev = null; if (cur) { try { prev = await cur.json(); } catch (e) {} }
    if (prev && Date.now() - (prev.at || 0) < win && (opt && opt.byTag ? true : prev.sig === sig)) return { sent: 0, skipped: true };
    const ok = await env.BUCKET.put(key, JSON.stringify({ sig, at: Date.now() }), { httpMetadata: { contentType: 'application/json' },
      onlyIf: new Headers(cur ? { 'If-Match': cur.etag } : { 'If-None-Match': '*' }) });
    if (ok === null) return { sent: 0, skipped: true };   // someone else claimed it a moment ago
  } catch (e) { /* if the marker fails, still send */ }
  return pushAllNow(env, msg);
}
async function pushAllNow(env, msg) {
  const subs = await R2J(env, '_push/subs.json', []);
  if (!subs.length) return { sent: 0, devices: 0 };
  let sent = 0; const keep = [];
  for (const s of subs) {
    try {
      const r = await sendPush(env, s.sub, msg);
      if (r.status === 404 || r.status === 410) continue;   // that phone unsubscribed: forget it
      if (r.ok) sent++;
      keep.push(s);
    } catch (e) { keep.push(s); }
  }
  if (keep.length !== subs.length) await R2P(env, '_push/subs.json', keep);
  return { sent, devices: keep.length };
}
const clean = (s, n) => String(s == null ? '' : s).replace(/[\u0000-\u001f<>]/g, ' ').trim().slice(0, n || 80);

async function handlePush(path, request, env) {
  if (path === '/push/key') return json({ key: (await vapid(env)).pub });
  if (!(await verifyAdmin(request, env))) return json({ error: 'not allowed' }, 401);
  let body = {}; try { body = await request.json(); } catch (e) {}
  if (path === '/push/sub') {
    let subs = await R2J(env, '_push/subs.json', []);
    if (request.method === 'DELETE') { subs = subs.filter(s => s.sub.endpoint !== body.endpoint); await R2P(env, '_push/subs.json', subs); return json({ ok: true }); }
    const sub = body.sub;
    if (!sub || !sub.endpoint || !sub.keys || !sub.keys.p256dh || !sub.keys.auth) return json({ error: 'bad subscription' }, 400);
    subs = subs.filter(s => s.sub.endpoint !== sub.endpoint);
    subs.push({ sub, device: clean(body.device, 30), at: Date.now() });
    await R2P(env, '_push/subs.json', subs.slice(-12));
    return json({ ok: true, devices: subs.length });
  }
  if (path === '/push/test') {
    const r = await pushAllNow(env, { title: 'Notifications are on', body: 'You will hear from FOM Studios and Shot by A clients here.', url: 'dashboard.html', tag: 'fom-test' });
    return json({ ok: r.sent > 0, ...r });
  }
  if (path === '/push/orders') {
    const src = (body && body.orders) || {}, out = {};
    Object.keys(src).slice(0, 3000).forEach(id => { const o = src[id] || {}; out[clean(id, 60)] = { n: clean(o.n, 60), b: o.b === 'sba' ? 'sba' : 'fom', o: clean(o.o, 30) }; });
    await R2P(env, '_push/orders.json', out);
    return json({ ok: true, count: Object.keys(out).length });
  }
  return json({ error: 'not found' }, 404);
}

async function handleEvent(request, env, ctx) {
  if (request.method !== 'POST') return json({ error: 'POST only' }, 405);
  let b = {}; try { b = JSON.parse(await request.text()); } catch (e) { return json({ error: 'bad body' }, 400); }
  const type = clean(b.t, 12), def = EV_TYPES[type];
  if (!def) return json({ error: 'unknown event' }, 400);
  const o = clean(b.o, 60).replace(/[^A-Za-z0-9_-]/g, '');
  const known = o ? (await R2J(env, '_push/orders.json', {}))[o] : null;
  const name = (known && known.n) || clean(b.n, 60) || 'A client';
  const biz = known ? known.b : (b.b === 'sba' ? 'sba' : 'fom');
  const detail = clean(b.d, 120);
  const now = Date.now();
  // once-only and throttled events (per booking, or per name when there is no booking)
  const marks = await R2J(env, '_events/marks.json', {});
  const mk = type + ':' + (o || name.toLowerCase());
  if (def.once && marks[mk]) return json({ ok: true, skipped: 'already' });
  if (def.gap && marks[mk] && now - marks[mk] < def.gap) return json({ ok: true, skipped: 'throttled' });
  // bookings we do not know yet: cap so the link cannot be used to spam you
  if (!known) { const k = 'unknown:' + Math.floor(now / 3600e3); marks[k] = (marks[k] || 0) + 1; if (marks[k] > 30) return json({ ok: true, skipped: 'busy' }); }
  marks[mk] = now;
  Object.keys(marks).forEach(k => { if (k.startsWith('unknown:') && +k.split(':')[1] < Math.floor(now / 3600e3) - 2) delete marks[k]; });
  await R2P(env, '_events/marks.json', marks);
  const ev = { id: now.toString(36) + Math.random().toString(36).slice(2, 6), t: type, o, n: name, b: biz, d: detail, at: now, known: !!known };
  const log = await R2J(env, '_events/log.json', []);
  log.unshift(ev); await R2P(env, '_events/log.json', log.slice(0, 400));
  const label = biz === 'sba' ? 'Shot by A: ' : '';
  const msg = { title: label + def.title, body: def.body(name, detail), url: def.url ? def.url + '?biz=' + biz : 'dashboard.html#activity', tag: 'fom-' + type + '-' + (o || name) };
  if (ctx && ctx.waitUntil) ctx.waitUntil(pushAll(env, msg)); else await pushAll(env, msg);
  // Book a shoot form: also email you the whole enquiry (needs the BREVO_KEY secret; NOTIFY_TO changes the address)
  if (type === 'enquiry' && env.BREVO_KEY) {
    const job = sendEnquiryEmail(env, name, detail, clean(b.x, 1500), clean(b.p, 20), clean(b.e, 100)).catch(() => false);
    if (ctx && ctx.waitUntil) ctx.waitUntil(job); else await job;
  }
  return json({ ok: true });
}
async function sendEnquiryEmail(env, name, detail, text, phone, email) {
  const intl = String(phone || '').replace(/\D/g, '').replace(/^0/, '27');
  const first = String(name || '').split(' ')[0] || 'there';
  const wa = intl.length >= 11 ? 'https://wa.me/' + intl + '?text=' + encodeURIComponent('Hi ' + first + ', thanks for your enquiry with FOM Studios! ') : '';
  const admin = (env.ADMIN_URL || 'https://fomstudios.github.io/dashboard/') .replace(/[^/]*$/, '') + 'leads.html?biz=fom';
  const btn = (href, label, dark) => `<a href="${htmlEsc(href)}" style="display:inline-block;background:${dark ? '#02367B' : '#25D366'};color:#fff;text-decoration:none;font-weight:700;font-size:14.5px;padding:13px 22px;border-radius:999px;margin:0 8px 8px 0">${htmlEsc(label)}</a>`;
  const html = `<div style="background:#f1f0ec;padding:24px 12px;font-family:-apple-system,Helvetica Neue,Arial,sans-serif"><table role="presentation" width="100%" style="max-width:560px;margin:0 auto;background:#fafaf9;border:1px solid #dcdad3;border-radius:18px"><tr><td style="padding:26px 26px 18px">
    <div style="font-weight:800;letter-spacing:.08em;font-size:13px;color:#02367B">FOM STUDIOS</div>
    <h1 style="font-size:22px;margin:10px 0 6px;color:#2a2b2c">New enquiry from ${htmlEsc(name)}</h1>
    <p style="font-size:14.5px;color:#6f6f6d;margin:0 0 16px;line-height:1.6">Sent from the Book a shoot form on your website${detail ? ': ' + htmlEsc(detail) : ''}.</p>
    <div style="padding:14px 16px;background:#f1f0ec;border-radius:12px;font-size:15px;line-height:1.6;color:#2a2b2c;white-space:pre-wrap">${htmlEsc(text || detail || '')}</div>
    <p style="margin:18px 0 6px">${wa ? btn(wa, 'Reply on WhatsApp') : ''}${btn(admin, 'Open Leads', true)}</p>
    <p style="font-size:12.5px;color:#8a8a88;margin:6px 0 0">${email ? 'Reply to this email to answer ' + htmlEsc(first) + ' directly. ' : ''}It is also on your Leads page as a New enquiry.</p>
  </td></tr></table></div>`;
  return sendBrevo(env, env.NOTIFY_TO || 'info@fomstudios.co.za', 'FOM Studios', 'New enquiry: ' + name + (detail ? ', ' + detail : ''), html, email || '');
}
async function handleEvents(request, env, url) {
  if (!(await verifyAdmin(request, env))) return json({ error: 'not allowed' }, 401);
  const since = +url.searchParams.get('since') || 0;
  const log = await R2J(env, '_events/log.json', []);
  const subs = await R2J(env, '_push/subs.json', []);
  return json({ events: log.filter(e => e.at > since), devices: subs.map(s => ({ device: s.device, at: s.at, endpoint: s.sub.endpoint })) });
}

const normPrefix = g => { g = (g || '').replace(/^\/+/, ''); if (g && !g.endsWith('/')) g += '/'; return g; };

/* ============================================================
   CLIENT INSPIRATION ON A MOOD BOARD LINK (no login)
   POST /mood/upload?s=<link id>   body: a JPEG the page already resized  -> { ok, url, name }
   POST /mood/delete?s=<link id>&n=<name>                                  -> { ok }
   Only works while that mood board link exists and has not expired (checked against the public
   Firestore moodShare doc). Files live in R2 under mood-client/<link id>/, at most 30 per link,
   and stay after the link ends so the meeting's inspo keeps its pictures.
   ============================================================ */
const MOOD_MAX = 30, MOOD_BYTES = 6 * 1024 * 1024;
async function moodShareLive(env, id) {
  try {
    const pid = env.FIREBASE_PROJECT_ID || PROJECT;
    const r = await fetch(`https://firestore.googleapis.com/v1/projects/${pid}/databases/(default)/documents/moodShare/${encodeURIComponent(id)}`);
    if (!r.ok) return false;                                  // missing, turned off or expired (the rules refuse expired links)
    const exp = ((await r.json()).fields || {}).expiresAt;
    return !exp || !exp.timestampValue || Date.parse(exp.timestampValue) > Date.now();
  } catch (e) { return false; }
}
async function handleMoodClient(path, request, env, url) {
  if (request.method !== 'POST') return json({ error: 'POST only' }, 405);
  const id = String(url.searchParams.get('s') || '');
  if (!/^[A-Za-z0-9]{12,40}$/.test(id)) return json({ error: 'bad link' }, 400);
  if (!(await moodShareLive(env, id))) return json({ error: 'This mood board link has ended.' }, 403);
  const prefix = 'mood-client/' + id + '/';
  if (path === '/mood/delete') {
    const n = safeName(url.searchParams.get('n'));
    if (!n) return json({ error: 'missing n' }, 400);
    await env.BUCKET.delete(prefix + n);
    return json({ ok: true });
  }
  const type = (request.headers.get('Content-Type') || '').split(';')[0];
  if (!/^image\/(jpeg|png|webp)$/.test(type)) return json({ error: 'pictures only' }, 400);
  if (Number(request.headers.get('Content-Length') || 0) > MOOD_BYTES) return json({ error: 'picture too large' }, 413);
  const have = await env.BUCKET.list({ prefix, limit: MOOD_MAX + 1 });
  if (have.objects.length >= MOOD_MAX) return json({ error: 'You can add up to ' + MOOD_MAX + ' pictures.' }, 429);
  const buf = await request.arrayBuffer();
  if (!buf.byteLength || buf.byteLength > MOOD_BYTES) return json({ error: 'bad file size' }, 413);
  const n = Date.now().toString(36) + Math.random().toString(36).slice(2, 6) + (type === 'image/png' ? '.png' : type === 'image/webp' ? '.webp' : '.jpg');
  await env.BUCKET.put(prefix + n, buf, { httpMetadata: { contentType: type } });
  return json({ ok: true, name: n, url: `${url.origin}/file?g=${encodeURIComponent(prefix)}&n=${encodeURIComponent(n)}` });
}


/* ============================================================
   PHOTO SALES (event photos people buy, Nov 2026)
   ------------------------------------------------------------
   R2 layout:
     sales/index.json                public list of events
     sales/<ev>/event.json           public: title, date, place, prices, photos [{n, nums, w, h}]
     sales/<ev>/t/<n>, p/<n>         public watermarked thumbnail (480px) and preview (1400px)
     _sales/<ev>/<n>                 private full-size photo (never served by /file or /list)
     _sales/orders/<o>.json          private orders
     _sales/webhook.json             private Yoco webhook id and signing secret
   Public:  GET /sales/events, GET /sales/event?ev=, POST /sales/checkout,
            GET /sales/order?o=&k=, GET /sales/dl?o=&k=&n=, POST /sales/yoco (Yoco webhook)
   Admin:   POST /sales/admin/upload?ev=&n=&v=t|p|f, POST /sales/admin/save, POST /sales/admin/delete,
            GET /sales/admin/orders?ev=, POST /sales/admin/paid, GET|POST /sales/admin/setup
   Needs the secret YOCO_SECRET_KEY (the same sk_live key as the fom-yoco Worker).
   ============================================================ */
const SALES_SITE = 'https://www.fomstudios.co.za/photos.html';
const SALE_DAYS = 60;                                       // download links work for 60 days
const evId = v => String(v || '').toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 40);
const rnd = n => Array.from(crypto.getRandomValues(new Uint8Array(n)), b => (b % 36).toString(36)).join('');
async function r2json(env, key) { const o = await env.BUCKET.get(key); if (!o) return null; try { return JSON.parse(await o.text()); } catch (e) { return null; } }
const r2put = (env, key, v) => env.BUCKET.put(key, JSON.stringify(v), { httpMetadata: { contentType: 'application/json' } });
function salePrice(ev, items, num) {
  const photo = Math.max(0, +ev.prices?.photo || 0), bundle = Math.max(0, +ev.prices?.bundle || 0);
  if (num && bundle) return { amount: bundle, label: 'All photos of #' + num };
  const per = items.length * photo;
  return { amount: bundle && per > bundle ? bundle : per, label: items.length + ' photo' + (items.length === 1 ? '' : 's') };
}
async function yocoWebhookSecret(env) { const w = await r2json(env, '_sales/webhook.json'); return w && w.secret; }
async function verifyYoco(request, body, env) {
  const secret = await yocoWebhookSecret(env); if (!secret) return false;
  const id = request.headers.get('webhook-id'), ts = request.headers.get('webhook-timestamp'), sig = request.headers.get('webhook-signature') || '';
  if (!id || !ts || Math.abs(Date.now() / 1000 - Number(ts)) > 300) return false;
  const raw = Uint8Array.from(atob(secret.replace(/^whsec_/, '')), c => c.charCodeAt(0));
  const key = await crypto.subtle.importKey('raw', raw, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(id + '.' + ts + '.' + body)));
  const want = btoa(String.fromCharCode(...mac));
  return sig.split(' ').some(p => p.split(',')[1] === want);
}
function voucherEmail(o, forRecipient) {
  const v = o.voucher;
  return `<div style="font-family:Arial,sans-serif;max-width:520px;margin:auto;color:#2a2b2c">${forRecipient ? `<p>Hi ${htmlEsc(v.to || 'there')}, ${htmlEsc(v.from || 'someone special')} sent you a gift from FOM Studios 🎁</p>` : `<p>Hi ${htmlEsc((o.buyer.name || '').split(' ')[0] || 'there')}, thank you! Here is your gift voucher${v.toEmail ? ' (we also emailed it to ' + htmlEsc(v.to || 'them') + ')' : ''}. Forward it or print it.</p>`}
  <div style="background:#111;color:#fff;border-radius:20px;padding:28px 24px;text-align:center;margin:16px 0"><div style="letter-spacing:.2em;font-size:12px;opacity:.7">FOM STUDIOS GIFT VOUCHER</div><div style="font-size:40px;font-weight:800;margin:10px 0">R${v.amount}</div><div style="font-size:15px">${htmlEsc(v.label || '')}</div>${v.to ? `<div style="margin-top:14px;font-size:15px">For ${htmlEsc(v.to)}${v.from ? ', from ' + htmlEsc(v.from) : ''}</div>` : ''}${v.msg ? `<div style="margin-top:10px;font-style:italic;opacity:.85">"${htmlEsc(v.msg)}"</div>` : ''}<div style="margin-top:18px;background:#fff;color:#111;border-radius:12px;padding:12px;font-size:22px;font-weight:800;letter-spacing:.08em">${v.code}</div><div style="font-size:12px;opacity:.7;margin-top:10px">Valid until ${v.expires || 'one year from today'}</div></div>
  <p>To use it, book on <a href="https://www.fomstudios.co.za/?src=email">fomstudios.co.za</a> or WhatsApp 068 690 1120 and quote the code. It works on shoots and prints, and any balance stays on the code.</p><p>FOM Studios</p></div>`;
}
async function markPaid(env, o, how) {
  if (o.status === 'paid') return o;
  o.status = 'paid'; o.paidAt = new Date().toISOString(); o.paidBy = how; if (o.type === 'print' && (o.prints || []).length) o.stage = 'new';
  // limited editions: number each print and count it as sold
  if (o.type === 'print' && (o.prints || []).some(p => p.edition)) {
    const ed = (await r2json(env, 'shop/editions.json')) || {};
    o.prints.forEach(p => { if (!p.edition) return; const from = (ed[p.n] || 0) + 1; ed[p.n] = (ed[p.n] || 0) + p.qty; p.edNos = Array.from({ length: p.qty }, (_, i) => from + i); p.label += ', edition ' + p.edNos.join(', ') + ' of ' + p.edition; });
    await r2put(env, 'shop/editions.json', ed);
  }
  // gift vouchers: the code works from now
  if (o.type === 'voucher' && o.voucher) {
    const v = o.voucher, exp = new Date(Date.now() + 365 * 864e5).toISOString().slice(0, 10);
    v.expires = exp;
    await r2put(env, '_sales/vouchers/' + v.code + '.json', { code: v.code, amount: v.amount, balance: v.amount, label: v.label, to: v.to, from: v.from, order: o.o, created: o.paidAt, expires: exp, used: [] });
  }
  await r2put(env, '_sales/orders/' + o.o + '.json', o);
  const link = SALES_SITE + '?ev=' + o.ev + '&o=' + o.o + '&k=' + o.k;
  await pushAll(env, { title: (o.type === 'voucher' ? 'Gift voucher R' : o.type === 'print' ? 'Print order R' : 'Photo sale R') + o.amount, body: (o.buyer?.name || 'Someone') + ' bought ' + o.label + (o.type === 'print' ? '' : ' from ' + (o.evTitle || o.ev)) + '.', url: 'sales.html?ev=' + o.ev, tag: 'fom-sale-' + o.o }).catch(() => null);
  if (env.BREVO_KEY && o.buyer?.email) {
    const html = o.type === 'voucher' ? voucherEmail(o) : o.type === 'print' ? `<div style="font-family:Arial,sans-serif;max-width:520px;margin:auto;color:#2a2b2c"><h2 style="margin:0 0 10px">Thank you for your order 🖼</h2><p>Hi ${htmlEsc((o.buyer.name || '').split(' ')[0] || 'there')}, we have your order for ${htmlEsc(o.label)} (R${o.amount}).</p>${(o.prints || []).length ? `<p>Your print${o.prints.length === 1 ? ' is' : 's are'} now being made. We will WhatsApp you when ${o.prints.length === 1 ? 'it is' : 'they are'} ready${o.delivery && o.delivery.id !== 'collect' ? ' and on the way' : ' to collect'}.</p>` : ''}${(o.dig || []).length ? `<p><a href="${link}" style="display:inline-block;background:#111;color:#fff;padding:12px 20px;border-radius:999px;text-decoration:none;font-weight:700">Download your digital photos</a></p>` : `<p><a href="${link}">See your order</a></p>`}<p>FOM Studios</p></div>`
      : `<div style="font-family:Arial,sans-serif;max-width:520px;margin:auto;color:#2a2b2c"><h2 style="margin:0 0 10px">Your photos are ready 📸</h2><p>Hi ${htmlEsc((o.buyer.name || '').split(' ')[0] || 'there')}, thank you for buying ${htmlEsc(o.label)} from ${htmlEsc(o.evTitle || 'FOM Studios')}.</p><p><a href="${link}" style="display:inline-block;background:#111;color:#fff;padding:12px 20px;border-radius:999px;text-decoration:none;font-weight:700">Download your photos</a></p><p style="font-size:13px;color:#6f6f6d">The link works for ${SALE_DAYS} days. Tag @fom_studios_ when you post them!</p><p>FOM Studios</p></div>`;
    if (o.type === 'voucher' && o.voucher && o.voucher.toEmail && o.voucher.toEmail !== o.buyer.email) await sendBrevo(env, o.voucher.toEmail, o.voucher.to || '', (o.voucher.from || 'Someone') + ' sent you a FOM Studios gift 🎁', voucherEmail(o, true)).catch(() => null);
    await sendBrevo(env, o.buyer.email, o.buyer.name || '', o.type === 'voucher' ? 'Your FOM Studios gift voucher' : o.type === 'print' ? 'Your FOM Studios order' : 'Your photos from ' + (o.evTitle || 'FOM Studios'), html).catch(() => null);
  }
  return o;
}
async function handleSales(path, request, env, url) {
  const B = env.BUCKET;
  // ---------- public ----------
  if (path === '/sales/events') {
    const idx = (await r2json(env, 'sales/index.json')) || { events: [] };
    const pv = url.searchParams.get('preview') === '1';
    return json({ events: (idx.events || []).filter(e => (e.on || pv) && !e.shop) });
  }
  if (path === '/sales/event') {
    const ev = await r2json(env, 'sales/' + evId(url.searchParams.get('ev')) + '/event.json');
    if (!ev || (!ev.on && url.searchParams.get('preview') !== '1')) return json({ error: 'not found' }, 404);
    return json(ev);
  }
  if (path === '/sales/checkout' && request.method === 'POST') {
    let b = {}; try { b = await request.json(); } catch (e) {}
    const ev = await r2json(env, 'sales/' + evId(b.ev) + '/event.json');
    if (!ev || !ev.on) return json({ error: 'This event is not on sale.' }, 404);
    if (!b.preview && !((await r2json(env, 'shop/config.json')) || {}).live) return json({ error: 'Photo sales open soon.' }, 403);
    if (!env.YOCO_SECRET_KEY) return json({ error: 'Card payments are not set up yet. Please WhatsApp us to buy.' }, 503);
    const all = new Map((ev.photos || []).map(p => [p.n, p]));
    let num = String(b.num || '').trim().toUpperCase().slice(0, 12), items;
    if (num) { items = (ev.photos || []).filter(p => (p.nums || []).map(x => String(x).toUpperCase()).includes(num)).map(p => p.n); if (!items.length) return json({ error: 'No photos with that number.' }, 400); }
    else { items = [...new Set((b.items || []).map(String))].filter(n => all.has(n)).slice(0, 200); num = ''; }
    if (!items.length) return json({ error: 'Pick at least one photo.' }, 400);
    const price = salePrice(ev, items, num);
    if (price.amount < 2) return json({ error: 'This event has no price set yet.' }, 400);
    const buyer = { name: String(b.buyer?.name || '').slice(0, 60), email: String(b.buyer?.email || '').slice(0, 80), phone: String(b.buyer?.phone || '').slice(0, 20) };
    if (!buyer.name || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(buyer.email)) return json({ error: 'Add your name and email so we can send your photos.' }, 400);
    const o = { o: Date.now().toString(36) + rnd(4), k: rnd(16), ev: ev.id, evTitle: ev.title, items, num, label: price.label, amount: price.amount, status: 'pending', created: new Date().toISOString(), buyer };
    const back = SALES_SITE + '?ev=' + ev.id;
    const r = await fetch('https://payments.yoco.com/api/checkouts', { method: 'POST', headers: { Authorization: 'Bearer ' + env.YOCO_SECRET_KEY, 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
      body: JSON.stringify({ amount: Math.round(price.amount * 100), currency: 'ZAR', successUrl: back + '&o=' + o.o + '&k=' + o.k, cancelUrl: back, failureUrl: back, metadata: { sale: o.o, event: ev.id, kind: 'photos' } }) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok || !d.redirectUrl) return json({ error: (d && d.message) || 'Could not start the payment. Please try again.' }, 502);
    o.checkoutId = d.id; await r2put(env, '_sales/orders/' + o.o + '.json', o);
    return json({ redirectUrl: d.redirectUrl, o: o.o });
  }
  if (path === '/sales/order' || path === '/sales/dl') {
    const o = await r2json(env, '_sales/orders/' + safeName(url.searchParams.get('o')) + '.json');
    if (!o || o.k !== url.searchParams.get('k')) return json({ error: 'not found' }, 404);
    const expired = o.paidAt && Date.now() - Date.parse(o.paidAt) > SALE_DAYS * 864e5;
    const dig = o.dig || (o.items || []).map(n => ({ ev: o.ev, n }));   // digital files in this order
    if (path === '/sales/order') {
      if (o.type === 'voucher') return json({ type: 'voucher', status: o.status, label: o.label, amount: o.amount, voucher: o.status === 'paid' ? { code: o.voucher.code, to: o.voucher.to, from: o.voucher.from, msg: o.voucher.msg, expires: o.voucher.expires, label: o.voucher.label } : null });
      const out = { type: o.type || 'photos', status: expired ? 'expired' : o.status, label: o.label, amount: o.amount, ev: o.ev, evTitle: o.evTitle, count: dig.length, stage: o.stage || '', prints: o.prints ? o.prints.map(p => ({ label: p.label, qty: p.qty, thumb: p.thumb })) : undefined, delivery: o.delivery ? o.delivery.label : undefined };
      if (o.status === 'paid' && !expired) out.items = dig.map((d, i) => ({ n: d.n, thumb: `${url.origin}/file?g=${encodeURIComponent('sales/' + d.ev + '/t/')}&n=${encodeURIComponent(d.n)}`, url: `${url.origin}/sales/dl?o=${o.o}&k=${o.k}&i=${i}` }));
      return json(out);
    }
    let d = null; const i = url.searchParams.get('i');
    if (i != null) d = dig[+i]; else { const n0 = url.searchParams.get('n'); d = dig.find(x => x.n === n0); }
    if (o.status !== 'paid' || expired || !d) return json({ error: 'not available' }, 403);
    const n = d.n;
    const f = await B.get('_sales/' + d.ev + '/' + n); if (!f) return json({ error: 'not found' }, 404);
    const h = new Headers(cors); f.writeHttpMetadata(h); h.set('Cache-Control', 'private, max-age=3600');
    h.set('Content-Disposition', `attachment; filename="FOM-${d.ev}-${n.replace(/"/g, '')}"`);
    return new Response(f.body, { headers: h });
  }
  if (path === '/sales/yoco' && request.method === 'POST') {
    const body = await request.text();
    if (!(await verifyYoco(request, body, env))) return json({ error: 'bad signature' }, 401);
    let e = {}; try { e = JSON.parse(body); } catch (x) {}
    if ((e.type || e.event_type) === 'payment.succeeded') {
      const sale = e.payload?.metadata?.sale;
      if (sale) { const o = await r2json(env, '_sales/orders/' + safeName(sale) + '.json'); if (o && Math.round(o.amount * 100) <= (e.payload.amount || 0)) await markPaid(env, o, 'card'); }
    }
    return json({ ok: true });
  }
  if (path === '/sales/live') {   // the master switch for photo sales and prints on the website
    const cfg = (await r2json(env, 'shop/config.json')) || {};
    return new Response(JSON.stringify({ live: !!cfg.live }), { headers: { ...cors, 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=60' } });
  }
  if (path === '/sales/shop') {   // print sizes, frames, prices and delivery (public)
    const cfg = (await r2json(env, 'shop/config.json')) || {};
    const shop = await r2json(env, 'sales/shop/event.json');
    if (shop && shop.photos && shop.photos.some(p => p.edition)) { const ed = (await r2json(env, 'shop/editions.json')) || {}; shop.photos.forEach(p => { if (p.edition) p.sold = ed[p.n] || 0; }); }
    return json({ cfg, shop: shop && shop.on ? shop : null });
  }
  if (path === '/sales/voucher') {   // check a gift voucher code (the calculator and the cart use this)
    const v = await r2json(env, '_sales/vouchers/' + String(url.searchParams.get('c') || '').toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 24) + '.json');
    if (!v) return json({ valid: false, msg: 'Voucher not found.' });
    if (v.expires < new Date().toISOString().slice(0, 10)) return json({ valid: false, msg: 'This voucher expired on ' + v.expires + '.' });
    if (!(v.balance > 0)) return json({ valid: false, msg: 'This voucher has been used.' });
    return json({ valid: true, code: v.code, balance: v.balance, amount: v.amount, label: v.label, expires: v.expires });
  }
  if (path === '/sales/voucher-checkout' && request.method === 'POST') {
    let b = {}; try { b = await request.json(); } catch (e) {}
    const cfg = (await r2json(env, 'shop/config.json')) || {};
    if (!cfg.live && !b.preview) return json({ error: 'Gift vouchers open soon.' }, 403);
    if (!env.YOCO_SECRET_KEY) return json({ error: 'Card payments are not set up yet. Please WhatsApp us.' }, 503);
    const opt = (cfg.vouchers || []).find(x => x.id === b.id);
    let amount = opt ? +opt.amount : Math.round(+b.amount || 0), label = opt ? opt.label : 'Gift voucher';
    if (!opt && (!cfg.voucherCustom || amount < (+cfg.voucherMin || 100) || amount > 20000)) return json({ error: 'Choose a voucher amount.' }, 400);
    const buyer = { name: String(b.buyer?.name || '').slice(0, 60), email: String(b.buyer?.email || '').slice(0, 80), phone: String(b.buyer?.phone || '').slice(0, 20) };
    if (!buyer.name || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(buyer.email)) return json({ error: 'Add your name and email.' }, 400);
    const toEmail = String(b.toEmail || '').slice(0, 80);
    if (toEmail && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(toEmail)) return json({ error: 'Check their email address.' }, 400);
    const code = 'GIFT-' + rnd(4).toUpperCase() + '-' + rnd(4).toUpperCase();
    const o = { o: Date.now().toString(36) + rnd(4), k: rnd(16), type: 'voucher', ev: 'voucher', evTitle: 'FOM Studios', label: label + ' gift voucher', amount, status: 'pending', created: new Date().toISOString(), buyer,
      voucher: { code, amount, label, to: String(b.to || '').slice(0, 60), from: String(b.from || buyer.name).slice(0, 60), msg: String(b.msg || '').slice(0, 240), toEmail } };
    const back = 'https://www.fomstudios.co.za/prints.html#gift';
    const r = await fetch('https://payments.yoco.com/api/checkouts', { method: 'POST', headers: { Authorization: 'Bearer ' + env.YOCO_SECRET_KEY, 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
      body: JSON.stringify({ amount: Math.round(amount * 100), currency: 'ZAR', successUrl: SALES_SITE + '?o=' + o.o + '&k=' + o.k, cancelUrl: back, failureUrl: back, metadata: { sale: o.o, kind: 'voucher' } }) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok || !d.redirectUrl) return json({ error: (d && d.message) || 'Could not start the payment. Please try again.' }, 502);
    o.checkoutId = d.id; await r2put(env, '_sales/orders/' + o.o + '.json', o);
    return json({ redirectUrl: d.redirectUrl, o: o.o });
  }
  if (path === '/sales/print-checkout' && request.method === 'POST') {
    let b = {}; try { b = await request.json(); } catch (e) {}
    if (!env.YOCO_SECRET_KEY) return json({ error: 'Card payments are not set up yet. Please WhatsApp us to order.' }, 503);
    const cfg = (await r2json(env, 'shop/config.json')) || {}, evs = {};
    if (!cfg.live && !b.preview) return json({ error: 'Prints open soon.' }, 403);
    const ev = async id => (evs[id] = evs[id] !== undefined ? evs[id] : await r2json(env, 'sales/' + evId(id) + '/event.json'));
    const prints = [], dig = []; let total = 0, nPrint = 0;
    for (const it of (b.items || []).slice(0, 30)) {
      let thumb = '', src, title = '';
      if (it.src === 'gallery') {
        const g = normPrefix(it.g), n = String(it.n || '');
        if (!g || /^_|^sales\//.test(g) || kind(n) !== 'image' || !(await gkOk(env, g, it.k)) || !(await B.head(g + n))) return json({ error: 'A photo in your cart is no longer available.' }, 400);
        src = { src: 'gallery', g, n }; thumb = `${url.origin}/file?g=${encodeURIComponent(g)}&n=${encodeURIComponent(n)}&k=${await gkFolder(env, g)}`; title = 'Your photo (' + n + ')';
      } else {
        const e = await ev(it.ev); const p = e && e.on && (e.photos || []).find(x => x.n === it.n);
        if (!p) return json({ error: 'A photo in your cart is no longer available.' }, 400);
        if (p.edition && !it.digital) { const ed = (await r2json(env, 'shop/editions.json')) || {}; const left = p.edition - (ed[p.n] || 0) - prints.filter(x => x.n === p.n && x.ev === e.id).reduce((a, x) => a + x.qty, 0); if (left < Math.max(1, Math.round(+it.qty || 1))) return json({ error: left > 0 ? 'Only ' + left + ' left of "' + (p.title || 'this print') + '".' : '"' + (p.title || 'This print') + '" is sold out.' }, 400); }
        src = { src: 'ev', ev: e.id, n: p.n, edition: p.edition || 0 }; thumb = `${url.origin}/file?g=${encodeURIComponent('sales/' + e.id + '/t/')}&n=${encodeURIComponent(p.n)}`; title = p.title || e.title;
        if (it.digital) { const pr = +(e.prices && e.prices.photo) || 0; if (!pr) return json({ error: 'Digital downloads are not on sale for this photo.' }, 400); dig.push({ ev: e.id, n: p.n }); total += pr; continue; }
      }
      const size = (cfg.sizes || []).find(x => x.id === it.size), fin = (cfg.finishes || []).find(x => x.id === it.finish);
      const price = size && fin ? +((cfg.prices || {})[size.id + '|' + fin.id]) || 0 : 0;
      if (!price) return json({ error: 'That size and finish is not available.' }, 400);
      const qty = Math.max(1, Math.min(10, Math.round(+it.qty || 1)));
      prints.push(Object.assign(src, { size: size.id, finish: fin.id, qty, price, thumb, label: title + ', ' + size.label + ', ' + fin.label + (qty > 1 ? ' x' + qty : '') }));
      total += price * qty; nPrint += qty;
    }
    if (!prints.length && !dig.length) return json({ error: 'Your cart is empty.' }, 400);
    let delivery = null;
    if (prints.length) {
      const dv = (cfg.delivery || []).find(x => x.id === (b.delivery && b.delivery.id) && x.on);
      if (!dv) return json({ error: 'Choose how to get your prints.' }, 400);
      const a = b.delivery.address || {};
      delivery = { id: dv.id, label: dv.label, fee: +dv.fee || 0, address: dv.id === 'collect' ? null : { street: String(a.street || '').slice(0, 100), suburb: String(a.suburb || '').slice(0, 60), city: String(a.city || '').slice(0, 60), code: String(a.code || '').slice(0, 10), province: String(a.province || '').slice(0, 30), notes: String(a.notes || '').slice(0, 200) } };
      if (delivery.address && (!delivery.address.street || !delivery.address.city)) return json({ error: 'Add your delivery address.' }, 400);
      total += delivery.fee;
    }
    const buyer = { name: String(b.buyer?.name || '').slice(0, 60), email: String(b.buyer?.email || '').slice(0, 80), phone: String(b.buyer?.phone || '').slice(0, 20) };
    if (!buyer.name || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(buyer.email)) return json({ error: 'Add your name and email.' }, 400);
    if (prints.length && buyer.phone.replace(/\D/g, '').length < 9) return json({ error: 'Add your WhatsApp number so we can update you about your print.' }, 400);
    if (total < 2) return json({ error: 'Nothing to pay.' }, 400);
    const label = [nPrint ? nPrint + ' print' + (nPrint === 1 ? '' : 's') : '', dig.length ? dig.length + ' digital photo' + (dig.length === 1 ? '' : 's') : ''].filter(Boolean).join(' and ');
    const o = { o: Date.now().toString(36) + rnd(4), k: rnd(16), type: 'print', ev: (prints[0] && prints[0].ev) || (dig[0] && dig[0].ev) || 'shop', evTitle: 'FOM Studios', prints, dig, delivery, label, amount: total, status: 'pending', created: new Date().toISOString(), buyer, from: String(b.from || '').slice(0, 40) };
    const back = String(b.back || '').startsWith('https://www.fomstudios.co.za/') ? b.back : 'https://www.fomstudios.co.za/prints.html';
    const r = await fetch('https://payments.yoco.com/api/checkouts', { method: 'POST', headers: { Authorization: 'Bearer ' + env.YOCO_SECRET_KEY, 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
      body: JSON.stringify({ amount: Math.round(total * 100), currency: 'ZAR', successUrl: SALES_SITE + '?o=' + o.o + '&k=' + o.k, cancelUrl: back, failureUrl: back, metadata: { sale: o.o, kind: 'print' } }) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok || !d.redirectUrl) return json({ error: (d && d.message) || 'Could not start the payment. Please try again.' }, 502);
    o.checkoutId = d.id; await r2put(env, '_sales/orders/' + o.o + '.json', o);
    return json({ redirectUrl: d.redirectUrl, o: o.o });
  }

  // ---------- admin ----------
  if (!path.startsWith('/sales/admin/')) return json({ error: 'not found' }, 404);
  if (!(await verifyAdmin(request, env))) return json({ error: 'not allowed' }, 401);
  if (path === '/sales/admin/upload' && request.method === 'POST') {
    const ev = evId(url.searchParams.get('ev')), n = safeName(url.searchParams.get('n')), v = url.searchParams.get('v');
    const type = (request.headers.get('Content-Type') || '').split(';')[0];
    if (!ev || !n || !/^image\//.test(type) || !['t', 'p', 'f'].includes(v)) return json({ error: 'need ev, n, v and an image' }, 400);
    const buf = await request.arrayBuffer();
    if (!buf.byteLength || buf.byteLength > 25 * 1024 * 1024) return json({ error: 'bad file size (25 MB max)' }, 413);
    await B.put(v === 'f' ? '_sales/' + ev + '/' + n : 'sales/' + ev + '/' + v + '/' + n, buf, { httpMetadata: { contentType: type } });
    return json({ ok: true, n });
  }
  if (path === '/sales/admin/save' && request.method === 'POST') {
    let ev = {}; try { ev = await request.json(); } catch (e) {}
    ev.id = evId(ev.id); if (!ev.id) return json({ error: 'missing id' }, 400);
    ev.updated = new Date().toISOString();
    const body = JSON.stringify(ev); if (body.length > 900000) return json({ error: 'too many photos in one event' }, 413);
    await r2put(env, 'sales/' + ev.id + '/event.json', ev);
    const idx = (await r2json(env, 'sales/index.json')) || { events: [] };
    const card = { id: ev.id, title: ev.title || '', date: ev.date || '', place: ev.place || '', cover: ev.cover || (ev.photos && ev.photos[0] && ev.photos[0].n) || '', count: (ev.photos || []).length, on: !!ev.on, shop: !!ev.shop, prices: ev.prices || {} };
    idx.events = [card].concat((idx.events || []).filter(e => e.id !== ev.id)).sort((a, b) => String(b.date).localeCompare(String(a.date)));
    await r2put(env, 'sales/index.json', idx);
    return json({ ok: true });
  }
  if (path === '/sales/admin/delete' && request.method === 'POST') {
    let b = {}; try { b = await request.json(); } catch (e) {}
    const ev = evId(b.ev); if (!ev) return json({ error: 'missing ev' }, 400);
    const names = b.all ? null : (b.n || []).map(safeName);
    for (const pre of ['sales/' + ev + '/', '_sales/' + ev + '/']) {
      let cursor; do { const r = await B.list({ prefix: pre, cursor, limit: 1000 });
        const keys = r.objects.map(o => o.key).filter(k => names ? names.includes(k.split('/').pop()) : true);
        if (keys.length) await B.delete(keys);
        cursor = r.truncated ? r.cursor : undefined; } while (cursor);
    }
    if (b.all) { const idx = (await r2json(env, 'sales/index.json')) || { events: [] }; idx.events = (idx.events || []).filter(e => e.id !== ev); await r2put(env, 'sales/index.json', idx); }
    return json({ ok: true });
  }
  if (path === '/sales/admin/orders') {
    const ev = evId(url.searchParams.get('ev')), out = [];
    let cursor; do { const r = await B.list({ prefix: '_sales/orders/', cursor, limit: 1000 });
      const type = url.searchParams.get('type');
      for (const ob of r.objects) { const o = await r2json(env, ob.key); if (!o) continue;
        if (type === 'print' ? o.type !== 'print' : type === 'voucher' ? o.type !== 'voucher' : (o.type === 'print' || o.type === 'voucher' || (ev && o.ev !== ev))) continue;
        out.push({ o: o.o, type: o.type || 'photos', ev: o.ev, label: o.label, amount: o.amount, status: o.status, stage: o.stage || '', created: o.created, paidAt: o.paidAt, buyer: o.buyer, count: (o.dig || o.items || []).length, prints: o.prints, delivery: o.delivery, from: o.from, link: SALES_SITE + (o.type === 'print' ? '?' : '?ev=' + o.ev + '&') + 'o=' + o.o + '&k=' + o.k }); }
      cursor = r.truncated ? r.cursor : undefined; } while (cursor);
    out.sort((a, b) => String(b.created).localeCompare(String(a.created)));
    return json({ orders: out.slice(0, 500) });
  }
  if (path === '/sales/admin/paid' && request.method === 'POST') {   // paid by EFT or cash: unlock it by hand
    let b = {}; try { b = await request.json(); } catch (e) {}
    const o = await r2json(env, '_sales/orders/' + safeName(b.o) + '.json'); if (!o) return json({ error: 'not found' }, 404);
    await markPaid(env, o, 'manual');
    return json({ ok: true, link: SALES_SITE + '?ev=' + o.ev + '&o=' + o.o + '&k=' + o.k });
  }
  if (path === '/sales/admin/shopcfg' && request.method === 'POST') {
    let c = {}; try { c = await request.json(); } catch (e) {}
    const body = JSON.stringify(c); if (body.length > 50000) return json({ error: 'too big' }, 413);
    c.updated = new Date().toISOString(); await r2put(env, 'shop/config.json', c);
    return json({ ok: true });
  }
  if (path === '/sales/admin/stage' && request.method === 'POST') {
    let b = {}; try { b = await request.json(); } catch (e) {}
    const o = await r2json(env, '_sales/orders/' + safeName(b.o) + '.json'); if (!o) return json({ error: 'not found' }, 404);
    if (!['new', 'ordered', 'ready', 'out', 'delivered'].includes(b.stage)) return json({ error: 'bad stage' }, 400);
    o.stage = b.stage; o.stages = Object.assign(o.stages || {}, { [b.stage]: new Date().toISOString() });
    await r2put(env, '_sales/orders/' + o.o + '.json', o);
    return json({ ok: true });
  }
  if (path === '/sales/admin/file') {   // the full-size file for a print, to send to the lab
    const o = await r2json(env, '_sales/orders/' + safeName(url.searchParams.get('o')) + '.json');
    const p = o && (o.prints || [])[+url.searchParams.get('i')]; if (!p) return json({ error: 'not found' }, 404);
    const f = await B.get(p.src === 'gallery' ? p.g + p.n : '_sales/' + p.ev + '/' + p.n); if (!f) return json({ error: 'file not found' }, 404);
    const h = new Headers(cors); f.writeHttpMetadata(h); h.set('Access-Control-Expose-Headers', 'Content-Disposition'); h.set('Content-Disposition', `attachment; filename="${o.o}-${+url.searchParams.get('i') + 1}-${p.size}-${p.finish}-${p.n.replace(/"/g, '')}"`);
    return new Response(f.body, { headers: h });
  }
  if (path === '/sales/admin/vouchers') {
    const out = []; let cursor;
    do { const r = await B.list({ prefix: '_sales/vouchers/', cursor, limit: 1000 }); for (const ob of r.objects) { const v = await r2json(env, ob.key); if (v) out.push(v); } cursor = r.truncated ? r.cursor : undefined; } while (cursor);
    out.sort((a, b) => String(b.created).localeCompare(String(a.created)));
    return json({ vouchers: out });
  }
  if (path === '/sales/admin/voucher-use' && request.method === 'POST') {
    let b = {}; try { b = await request.json(); } catch (e) {}
    const key = '_sales/vouchers/' + String(b.code || '').toUpperCase().replace(/[^A-Z0-9-]/g, '') + '.json', v = await r2json(env, key);
    if (!v) return json({ error: 'not found' }, 404);
    const amt = Math.min(v.balance, Math.max(0, Math.round(+b.amount || 0)));
    if (!amt) return json({ error: 'Nothing to take off.' }, 400);
    v.balance -= amt; v.used.push({ amount: amt, at: new Date().toISOString(), note: String(b.note || '').slice(0, 100) });
    await r2put(env, key, v);
    return json({ ok: true, balance: v.balance });
  }
  if (path === '/sales/admin/setup') {
    const w = await r2json(env, '_sales/webhook.json');
    if (request.method === 'POST') {
      if (!env.YOCO_SECRET_KEY) return json({ ok: false, msg: 'Add the YOCO_SECRET_KEY secret to the fom-gallery Worker first (same sk_live key as fom-yoco).' });
      if (w && w.id) await fetch('https://payments.yoco.com/api/webhooks/' + w.id, { method: 'DELETE', headers: { Authorization: 'Bearer ' + env.YOCO_SECRET_KEY } }).catch(() => null);
      const r = await fetch('https://payments.yoco.com/api/webhooks', { method: 'POST', headers: { Authorization: 'Bearer ' + env.YOCO_SECRET_KEY, 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'fom-photo-sales', url: url.origin + '/sales/yoco' }) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || !d.secret) return json({ ok: false, msg: 'Yoco did not accept it (' + r.status + '): ' + JSON.stringify(d).slice(0, 160) });
      await r2put(env, '_sales/webhook.json', { id: d.id, secret: d.secret, at: new Date().toISOString() });
      return json({ ok: true, msg: 'Connected. Payments now unlock photos straight away.' });
    }
    return json({ key: !!env.YOCO_SECRET_KEY, webhook: !!(w && w.secret), at: w && w.at });
  }
  return json({ error: 'not found' }, 404);
}

/* ============================================================
   CLIENT BRIEF LINK (no login): the dashboard makes a link per lead, the client taps through
   a short brief on fomstudios.co.za/brief.html, the answers come back to that lead.
   _briefs/index.json  { id: {id, biz, ref, name, type, at, opened, done, n} }   (n = times sent back)
   _briefs/<id>.json   { ...same, answers }
   ============================================================ */
const BRIEF_KEYS = ['type','pkg','cover','length','date','time','area','guests','must','use','vertical','vibe','photos','note'];
function cleanBrief(a) {
  const o = {};
  BRIEF_KEYS.forEach(k => {
    const v = a && a[k];
    if (Array.isArray(v)) o[k] = v.slice(0, k === 'photos' ? 12 : 20).map(x => clean(x, k === 'photos' ? 300 : 80)).filter(x => k !== 'photos' || /^https:\/\//.test(x));
    else if (v != null && v !== '') o[k] = clean(v, k === 'note' ? 800 : 120);
  });
  return o;
}
async function handleBrief(path, request, env, url, ctx) {
  const idx = await R2J(env, '_briefs/index.json', {});
  if (path === '/admin/brief-new' || path === '/admin/briefs') {
    if (!(await verifyAdmin(request, env))) return json({ error: 'not allowed' }, 401);
    if (path === '/admin/briefs') {
      const out = [];
      for (const id of Object.keys(idx)) { const b = idx[id]; out.push(b.done ? await R2J(env, '_briefs/' + id + '.json', b) : b); }
      return json({ briefs: out });
    }
    let b = {}; try { b = await request.json(); } catch (e) {}
    const ref = clean(b.ref, 60).replace(/[^A-Za-z0-9_-]/g, '');
    if (!ref) return json({ error: 'no lead' }, 400);
    let id = Object.keys(idx).find(k => idx[k].ref === ref);
    // the dashboard makes the id itself so WhatsApp opens straight from the tap; accept it when it is new
    const want = String(b.id || '').toLowerCase();
    if (!id && /^[a-z0-9]{8,16}$/.test(want) && !idx[want]) id = want;
    if (!id) { id = (Date.now().toString(36).slice(-4) + crypto.randomUUID().replace(/-/g, '').slice(0, 6)); }
    const rec = Object.assign(idx[id] || { id, at: Date.now(), opened: 0, done: 0, n: 0 }, { biz: b.biz === 'sba' ? 'sba' : 'fom', ref, name: clean(b.name, 60), type: clean(b.type, 40) });
    idx[id] = rec; await R2P(env, '_briefs/index.json', idx);
    if (!rec.done) await R2P(env, '_briefs/' + id + '.json', rec);
    return json({ ok: true, id });
  }
  const id = clean(url.searchParams.get('id'), 20).replace(/[^a-z0-9]/g, '');
  const rec = id && idx[id];
  if (!rec) return json({ error: 'This link is not valid any more. Please ask for a new one.' }, 404);
  if (path === '/brief/get') {
    if (!rec.opened) { rec.opened = Date.now(); idx[id] = rec; await R2P(env, '_briefs/index.json', idx); }
    const full = rec.done ? await R2J(env, '_briefs/' + id + '.json', rec) : rec;
    return json({ biz: rec.biz, name: String(rec.name || '').split(' ')[0], type: rec.type, done: !!rec.done, answers: full.answers || null });
  }
  if (path === '/brief/send' && request.method === 'POST') {
    if (rec.n >= 5) return json({ error: 'Thanks, we already have your answers.' }, 429);
    let b = {}; try { b = JSON.parse(await request.text()); } catch (e) { return json({ error: 'bad body' }, 400); }
    const answers = cleanBrief(b.answers || {});
    rec.done = Date.now(); rec.n = (rec.n || 0) + 1; idx[id] = rec;
    await R2P(env, '_briefs/' + id + '.json', Object.assign({}, rec, { answers }));
    await R2P(env, '_briefs/index.json', idx);
    const first = String(rec.name || 'A client').split(' ')[0];
    const msg = { title: (rec.biz === 'sba' ? 'Shot by A: ' : '') + 'Brief received 📝', body: first + (rec.n > 1 ? ' updated their shoot brief.' : ' sent their shoot brief. Tap to see what they want.'), url: 'leads.html?biz=' + rec.biz + '&open=' + encodeURIComponent(rec.ref), tag: 'fom-brief-' + id };
    if (ctx && ctx.waitUntil) ctx.waitUntil(pushAll(env, msg)); else await pushAll(env, msg);
    return json({ ok: true });
  }
  return json({ error: 'not found' }, 404);
}

/* ============================================================
   CLIENT PORTAL LOGINS (Database page, admin only)
   - Remembers the password you set for each client (R2 _logins/<email>.json, private) so the 👁 button can show it.
   - With the FIREBASE_SA secret (a Firebase service account key, JSON) it can also check if a login exists,
     create one, and change a password, all without emails. Without it, only remembering works.
   POST /admin/login {action:'status'|'set'|'save'|'get', email, password}
   ============================================================ */
let SA_TOKEN = null;
const b64urlStr = s => b64url(new TextEncoder().encode(s));
async function saToken(env) {
  if (SA_TOKEN && SA_TOKEN.exp > Date.now() + 60e3) return SA_TOKEN.t;
  let sa; try { sa = JSON.parse(env.FIREBASE_SA); } catch (e) { throw new Error('The FIREBASE_SA secret is not valid JSON. Paste the whole downloaded key file.'); }
  const now = Math.floor(Date.now() / 1000);
  const head = b64urlStr(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claim = b64urlStr(JSON.stringify({ iss: sa.client_email, scope: 'https://www.googleapis.com/auth/identitytoolkit https://www.googleapis.com/auth/cloud-platform https://www.googleapis.com/auth/webmasters.readonly', aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 }));
  const pem = String(sa.private_key || '').replace(/-----[^-]+-----/g, '').replace(/\s+/g, '');
  const der = Uint8Array.from(atob(pem), c => c.charCodeAt(0));
  const key = await crypto.subtle.importKey('pkcs8', der, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(head + '.' + claim));
  const r = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer&assertion=' + head + '.' + claim + '.' + b64url(sig) });
  const j = await r.json().catch(() => ({}));
  if (!j.access_token) throw new Error('Google did not accept the service account key (' + (j.error_description || j.error || r.status) + ').');
  SA_TOKEN = { t: j.access_token, exp: Date.now() + (j.expires_in || 3600) * 1000 };
  return SA_TOKEN.t;
}
async function idt(env, path, body) {
  const pid = env.FIREBASE_PROJECT_ID || PROJECT;
  const r = await fetch('https://identitytoolkit.googleapis.com/v1/projects/' + pid + path, { method: 'POST', headers: { Authorization: 'Bearer ' + await saToken(env), 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((j.error && j.error.message) || ('Firebase error ' + r.status));
  return j;
}
async function handleLogin(request, env) {
  if (!(await verifyAdmin(request, env))) return json({ error: 'not allowed' }, 401);
  let b = {}; try { b = await request.json(); } catch (e) {}
  const email = clean(b.email, 120).toLowerCase(), action = clean(b.action, 10);
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return json({ error: 'That email address is not valid.' }, 400);
  const key = '_logins/' + email.replace(/[^a-z0-9@._+-]/g, '_') + '.json';
  const sa = !!env.FIREBASE_SA;
  try {
    if (action === 'get') { const r = await R2J(env, key, null); return json({ ok: true, password: r ? r.pw : '', at: r ? r.at : '' }); }
    if (action === 'save') {
      const pw = String(b.password || '').slice(0, 100); if (pw.length < 6) return json({ error: 'Use at least 6 characters.' }, 400);
      await R2P(env, key, { pw, at: new Date().toISOString() }); return json({ ok: true });
    }
    if (action === 'status') {
      if (!sa) return json({ ok: true, sa: false });
      const j = await idt(env, '/accounts:lookup', { email: [email] });
      const u = (j.users || [])[0], saved = await R2J(env, key, null);
      return json({ ok: true, sa: true, exists: !!u, saved: !!saved, lastLogin: u && u.lastLoginAt ? new Date(+u.lastLoginAt).toISOString() : '' });
    }
    if (action === 'set') {
      if (!sa) return json({ error: 'nosa' }, 400);
      const pw = String(b.password || '').slice(0, 100); if (pw.length < 6) return json({ error: 'Use at least 6 characters.' }, 400);
      const j = await idt(env, '/accounts:lookup', { email: [email] }), u = (j.users || [])[0];
      if (u) await idt(env, '/accounts:update', { localId: u.localId, password: pw });
      else await idt(env, '/accounts', { email, password: pw, emailVerified: true });
      await R2P(env, key, { pw, at: new Date().toISOString() });
      return json({ ok: true, created: !u });
    }
  } catch (e) { return json({ error: e.message || 'Could not do that.' }, 500); }
  return json({ error: 'not found' }, 404);
}

/* ============================================================
   GROUP GALLERY LINKS (Nov 2026): one client's gallery shared with a whole group (a Pilates class, a team)
   through a temporary link, without showing the client's folder. Controlled from the Database page.
   _groups/index.json  { s: record }   record = { s, biz, order, name, folder, title, date, files:[names]|null (all),
                       mode: 'free'|'view'|'paid', pin:'1234'|'', expires:'YYYY-MM-DD', on, views, dls, seen:{visitor:1}, created, lastPush, salesUrl }
   _groups/key.json    random HMAC key for the per-visit access keys (made the first time)
   Public:  GET /group/info?s=   POST /group/open {s, pin, v}   GET /group/file?s&n&k   POST /group/hit {s, k, n}
   Admin:   GET /admin/groups?order=   POST /admin/group {...}   (action 'save' | 'delete')
   ============================================================ */
const G_MODES = ['free', 'view', 'paid'];
const gToday = () => new Date(Date.now() + 2 * 3600e3).toISOString().slice(0, 10);   // Johannesburg date
const gEnded = r => !r || !r.on || (r.expires && r.expires < gToday());
async function gKey(env) {
  let k = await R2J(env, '_groups/key.json', null);
  if (!k) { k = { k: crypto.randomUUID() + crypto.randomUUID() }; await R2P(env, '_groups/key.json', k); }
  return crypto.subtle.importKey('raw', new TextEncoder().encode(k.k), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
}
async function gSign(env, r) {
  const sig = await crypto.subtle.sign('HMAC', await gKey(env), new TextEncoder().encode(r.s + '.' + r.expires + '.' + (r.pin || '') + '.' + (r.created || 0)));
  return [...new Uint8Array(sig)].slice(0, 12).map(b => b.toString(16).padStart(2, '0')).join('');
}
async function gFiles(env, r) {
  const out = [], want = Array.isArray(r.files) ? new Set(r.files) : null, pv = new Set();
  let cursor;
  do {
    const l = await env.BUCKET.list({ prefix: r.folder, cursor, limit: 1000 });
    for (const o of l.objects) {
      const name = o.key.slice(r.folder.length);
      if (name.startsWith(PV)) { pv.add(name); continue; }
      if (!name || name.endsWith('/') || name === '_gallery.json') continue;
      const k = kind(name); if (k !== 'image' && k !== 'video') continue;
      if (want && !want.has(name)) continue;
      out.push({ name, size: o.size, kind: k });
    }
    cursor = l.truncated ? l.cursor : undefined;
  } while (cursor);
  out.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  for (const f of out) for (const sz of ['th', 'web']) if (pv.has(PV + sz + '/' + f.name + '.jpg')) f[sz] = 1;
  return out;
}
// client mode: the organiser approves the photos in her portal; until she does, guests see "coming soon"
const gSoon = r => !!r.client && !(Array.isArray(r.files) && r.files.length);
const gPct = (v, d) => { const n = parseFloat(v); return isFinite(n) ? Math.max(0, Math.min(100, Math.round(n))) : d; };
/* ---- edge copies: a whole photo (up to 60 MB) is kept on the Cloudflare server nearest the client
   (Johannesburg for SA), so the second fetch (viewing, then downloading, or another guest) skips the trip to R2.
   Only works on a custom domain: on *.workers.dev Cloudflare ignores the cache, so it is skipped there. */
const EDGE_MAX = 60e6;
async function edgeObj(env, ctx, url, key) {
  const on = !/\.workers\.dev$/.test(url.hostname);
  const ck = new Request('https://edge-cache.fomstudios.co.za/' + encodeURIComponent(key));
  if (on) { try { const hit = await caches.default.match(ck); if (hit) return { body: hit.body, size: +hit.headers.get('content-length') || 0, type: hit.headers.get('content-type') || 'application/octet-stream', etag: hit.headers.get('etag') || '', hit: true }; } catch (e) {} }
  const obj = await env.BUCKET.get(key); if (!obj) return null;
  const type = (obj.httpMetadata && obj.httpMetadata.contentType) || 'application/octet-stream';
  let body = obj.body;
  if (on && obj.size <= EDGE_MAX && ctx && ctx.waitUntil) {
    try {
      const [a, b] = body.tee(); body = a;
      ctx.waitUntil(caches.default.put(ck, new Response(b, { headers: { 'Content-Type': type, 'Content-Length': String(obj.size), etag: obj.httpEtag, 'Cache-Control': 'public, max-age=86400' } })).catch(() => {}));
    } catch (e) {}
  }
  return { body, size: obj.size, type, etag: obj.httpEtag, hit: false };
}
function edgeResp(o, h) {
  h.set('Content-Type', o.type); if (o.etag) h.set('etag', o.etag); h.set('Accept-Ranges', 'bytes'); h.set('Content-Length', String(o.size)); h.set('X-Edge', o.hit ? 'hit' : 'miss');
  h.append('Access-Control-Expose-Headers', 'Content-Length, X-Edge');
  return new Response(o.body, { headers: h });
}

function gPublic(r) { return { cover: r.cover ? { fx: r.cover.fx, fy: r.cover.fy } : null, title: r.title, biz: r.biz, date: r.date || '', expires: r.expires, mode: r.mode, needPin: !!r.pin, ended: gEnded(r), soon: gSoon(r), salesUrl: r.mode === 'paid' ? (r.salesUrl || '') : '' }; }
// one picks file per booking, plus one per extra shoot on that booking (Database, More shoots)
const gPicksKey = (order, shoot) => '_groups/picks/' + String(order).replace(/[^A-Za-z0-9_-]/g, '') + (shoot ? '--' + String(shoot).replace(/[^a-z0-9]/g, '').slice(0, 20) : '') + '.json';
/* is "They choose" on? For the main gallery: groupPicksOn on the booking. For an extra shoot: picks:true on that shoot in the booking's shoots list */
function gPicksOn(d, shoot) {
  if (!shoot) return !!(d.groupPicksOn && d.groupPicksOn.booleanValue);
  const arr = (d.shoots && d.shoots.arrayValue && d.shoots.arrayValue.values) || [];
  for (const v of arr) { const f = (v.mapValue && v.mapValue.fields) || {}; if (f.id && f.id.stringValue === shoot) return { on: !!(f.picks && f.picks.booleanValue), title: (f.title && f.title.stringValue) || '' }; }
  return false;
}
/* the organiser's picks: GET ?order= (the client of that booking, or you), POST {order, picks} (the client, only when you switched it on) */
async function gPicks(request, env, url, idx, ctx) {
  const post = request.method === 'POST';
  let b = {}; if (post) { try { b = await request.json(); } catch (e) {} }
  const order = String(post ? b.order : url.searchParams.get('order') || '').replace(/[^A-Za-z0-9_-]/g, '');
  const shoot = String(post ? b.shoot || '' : url.searchParams.get('shoot') || '').replace(/[^a-z0-9]/g, '').slice(0, 20);
  if (!order) return json({ error: 'no booking' }, 400);
  const u = await verifyUser(request, env); if (!u) return json({ error: 'Please sign in to your portal again.' }, 401);
  // read the booking with their own sign-in: the Firestore rules only allow the client of this booking (or an admin)
  const pid = env.FIREBASE_PROJECT_ID || PROJECT;
  const r = await fetch(`https://firestore.googleapis.com/v1/projects/${pid}/databases/(default)/documents/orders/${encodeURIComponent(order)}`, { headers: { Authorization: 'Bearer ' + u.token } });
  if (!r.ok) return json({ error: 'not allowed' }, 403);
  const d = (await r.json()).fields || {};
  const st = gPicksOn(d, shoot), isOn = shoot ? !!(st && st.on) : !!st;
  const saved = await R2J(env, gPicksKey(order, shoot), { picks: [] });
  if (!post) return json({ ok: true, picks: saved.picks || [], at: saved.at || '', on: isOn });
  if (!isOn) return json({ error: 'Choosing group photos is switched off for this ' + (shoot ? 'shoot.' : 'booking.') }, 403);
  const picks = (Array.isArray(b.picks) ? b.picks : []).map(x => String(x).slice(0, 200)).filter(x => x && !x.includes('..')).slice(0, 3000);
  const name = (d.customer && d.customer.stringValue) || 'Your client', biz = (d.biz && d.biz.stringValue) === 'sba' ? 'sba' : 'fom';
  await R2P(env, gPicksKey(order, shoot), { picks, at: new Date().toISOString(), by: u.pay.email || '' });
  let n = 0;
  for (const s of Object.keys(idx)) if (idx[s].order === order && idx[s].client && (idx[s].shoot || '') === shoot) { idx[s].files = picks; n++; }
  if (n) await R2P(env, '_groups/index.json', idx);
  const msg = { title: (biz === 'sba' ? 'Shot by A: ' : '') + 'Group photos approved 👥', body: String(name).split(' ')[0] + ' approved ' + picks.length + ' photo' + (picks.length === 1 ? '' : 's') + ' for the group' + (shoot && st.title ? ' (' + st.title + ')' : '') + (n ? '. The group link is updated.' : '. Make the group link on the Database page.'), url: 'database.html', tag: 'fom-gpicks-' + order + (shoot ? '-' + shoot : '') };
  if (ctx && ctx.waitUntil) ctx.waitUntil(pushAll(env, msg)); else await pushAll(env, msg);
  return json({ ok: true, picks: picks.length, links: n });
}
async function handleGroup(path, request, env, url, ctx) {
  const idx = await R2J(env, '_groups/index.json', {});
  // ---------- admin ----------
  if (path === '/admin/groups' || path === '/admin/group') {
    if (!(await verifyAdmin(request, env))) return json({ error: 'not allowed' }, 401);
    if (path === '/admin/groups') {
      const order = url.searchParams.get('order') || '';
      const list = Object.values(idx).filter(r => !order || r.order === order).map(r => Object.assign({}, r, { seen: undefined, ended: gEnded(r), soon: gSoon(r) }));
      if (order) for (const g of list) {   // who downloaded (names asked before the first download), newest first
        const pp = await R2J(env, '_groups/people/' + g.s + '.json', {});
        g.people = Object.values(pp).sort((a, b) => (b.last || '').localeCompare(a.last || '')).slice(0, 300);
      }
      const pk = order ? await R2J(env, gPicksKey(order, url.searchParams.get('shoot') || ''), null) : null;
      return json({ groups: list, picks: pk ? pk.picks || [] : null, picksAt: pk ? pk.at || '' : '' });
    }
    let b = {}; try { b = await request.json(); } catch (e) {}
    if (b.action === 'delete') { delete idx[b.s]; await R2P(env, '_groups/index.json', idx); return json({ ok: true }); }
    let r = b.s && idx[b.s];
    if (!r) {
      let s; do { s = crypto.randomUUID().replace(/-/g, '').slice(0, 8); } while (idx[s]);
      r = { s, created: Date.now(), views: 0, dls: 0, seen: {}, on: true };
    }
    const folder = String(b.folder || r.folder || '').replace(/^\/+/, '');
    if (!folder || folder.includes('..') || /^_/.test(folder) || !folder.endsWith('/')) return json({ error: 'Set the client\'s gallery folder first (it ends with /).' }, 400);
    if (b.pin && !/^\d{4}$/.test(String(b.pin))) return json({ error: 'The PIN must be 4 numbers.' }, 400);
    if (!/^\d{4}-\d\d-\d\d$/.test(String(b.expires || ''))) return json({ error: 'Pick an end date.' }, 400);
    Object.assign(r, {
      biz: b.biz === 'sba' ? 'sba' : 'fom', order: clean(b.order, 60), name: clean(b.name, 80), folder,
      title: clean(b.title, 80) || 'Event photos', date: /^\d{4}-\d\d-\d\d$/.test(b.date || '') ? b.date : '',
      files: Array.isArray(b.files) ? b.files.map(x => String(x).slice(0, 200)).slice(0, 3000) : null,
      mode: G_MODES.includes(b.mode) ? b.mode : 'free', pin: b.pin ? String(b.pin) : '', expires: b.expires,
      cover: b.cover && b.cover.n && !String(b.cover.n).includes('..') ? { n: String(b.cover.n).slice(0, 200), fx: gPct(b.cover.fx, 50), fy: gPct(b.cover.fy, 40) } : null,   // the client's gallery header (Database), so the group page looks the same
      coverMode: ['client', 'default', 'own'].includes(b.coverMode) ? b.coverMode : (r.coverMode || 'client'),
      client: !!b.client, on: b.on !== false, shoot: String(b.shoot || r.shoot || '').replace(/[^a-z0-9]/g, '').slice(0, 20), salesUrl: /^https:\/\//.test(b.salesUrl || '') ? String(b.salesUrl).slice(0, 300) : (r.salesUrl || '')
    });
    if (r.client) { const pk = await R2J(env, gPicksKey(r.order, r.shoot), null); r.files = pk && Array.isArray(pk.picks) ? pk.picks : []; }
    idx[r.s] = r; await R2P(env, '_groups/index.json', idx);
    return json({ ok: true, group: Object.assign({}, r, { seen: undefined, ended: gEnded(r), soon: gSoon(r) }) });
  }
  if (path === '/group/picks') return gPicks(request, env, url, idx, ctx);
  // ---------- public ----------
  const s = String(url.searchParams.get('s') || '').replace(/[^a-z0-9]/g, '').slice(0, 12);
  if (path === '/group/info') {
    const r = idx[s]; if (!r) return json({ error: 'This link is not valid.' }, 404);
    return json(gPublic(r));
  }
  if (path === '/group/open' && request.method === 'POST') {
    let b = {}; try { b = JSON.parse(await request.text()); } catch (e) {}
    const r = idx[String(b.s || '').replace(/[^a-z0-9]/g, '')];
    if (!r) return json({ error: 'This link is not valid.' }, 404);
    if (gEnded(r)) return json(Object.assign(gPublic(r), { error: 'ended' }), 410);
    if (r.mode === 'paid' || gSoon(r)) return json(gPublic(r));
    if (r.pin && (r.badAt || 0) > Date.now() - 3600e3 && (r.bad || 0) >= 30) return json({ error: 'Too many wrong PINs. Try again in an hour.' }, 429);
    if (r.pin && String(b.pin || '') !== r.pin) {
      if ((r.badAt || 0) < Date.now() - 3600e3) r.bad = 0;
      r.bad = (r.bad || 0) + 1; r.badAt = Date.now(); idx[r.s] = r; await R2P(env, '_groups/index.json', idx);
      return json({ error: 'That PIN is not right. Check the message you got with the link.' }, 403);
    }
    const k = await gSign(env, r), files = await gFiles(env, r);
    const v = String(b.v || '').replace(/[^a-z0-9]/gi, '').slice(0, 24);
    r.seen = r.seen || {};
    if (v && !r.seen[v] && Object.keys(r.seen).length < 3000) {
      r.seen[v] = 1; r.views = (r.views || 0) + 1;
      const first = r.views === 1, due = Date.now() - (r.lastPush || 0) > 6 * 3600e3;
      if (first || due) {
        r.lastPush = Date.now();
        const msg = { title: (r.biz === 'sba' ? 'Shot by A: ' : '') + 'Group gallery 👥', body: r.title + ': ' + r.views + (r.views === 1 ? ' person has' : ' people have') + ' opened the group link' + (r.dls ? ', ' + r.dls + ' downloads' : '') + '.', url: 'database.html', tag: 'fom-group-' + r.s };
        if (ctx && ctx.waitUntil) ctx.waitUntil(pushAll(env, msg, { byTag: 30 * 60e3 })); else await pushAll(env, msg, { byTag: 30 * 60e3 });
      }
      idx[r.s] = r; await R2P(env, '_groups/index.json', idx);
    }
    const base = url.origin + '/group/file?s=' + r.s + '&k=' + k + '&n=';
    return json(Object.assign(gPublic(r), { k, files: files.map(f => Object.assign(f, { url: base + encodeURIComponent(f.name) }, f.th ? { th: base + encodeURIComponent(PV + 'th/' + f.name + '.jpg') } : {}, f.web ? { web: base + encodeURIComponent(PV + 'web/' + f.name + '.jpg') } : {})) }));
  }
  if (path === '/group/cover') {   // header photo only (no key needed, it is the page banner); stops once the link ends
    const r = idx[s]; if (!r || !r.cover || gEnded(r)) return json({ error: 'not found' }, 404);
    const o = await env.BUCKET.get(r.folder + r.cover.n); if (!o) return json({ error: 'not found' }, 404);
    return new Response(o.body, { headers: { ...cors, 'Content-Type': (o.httpMetadata && o.httpMetadata.contentType) || 'image/jpeg', 'Cache-Control': 'public, max-age=3600' } });
  }
  if (path === '/group/file') {
    const r = idx[s], n = url.searchParams.get('n') || '';
    if (!r || gEnded(r) || r.mode === 'paid' || gSoon(r)) return json({ error: 'This gallery has ended.' }, 410);
    if ((url.searchParams.get('k') || '') !== await gSign(env, r)) return json({ error: 'not allowed' }, 403);
    const pm = /^_fom\/(th|web)\/(.+)\.jpg$/.exec(n), base = pm ? pm[2] : n;   // a preview of an allowed photo is allowed
    if (!n || n.includes('..') || (Array.isArray(r.files) && !r.files.includes(base))) return json({ error: 'not found' }, 404);
    const kd = kind(base); if (kd !== 'image' && kd !== 'video') return json({ error: 'not found' }, 404);
    const key = r.folder + n, range = request.headers.get('range');
    let want = range ? parseRange(range) : null;
    if (want && !('offset' in want) && !('suffix' in want)) want = null;
    if (want) {
      const head = await env.BUCKET.head(key); if (!head) return json({ error: 'not found' }, 404);
      want = fitRange(want, head.size);
      if (!want) return new Response(null, { status: 416, headers: { ...cors, 'Content-Range': `bytes */${head.size}` } });
    }
    if (!want) {
      const o = await edgeObj(env, ctx, url, key); if (!o) return json({ error: 'not found' }, 404);
      const h = new Headers(cors); h.set('Cache-Control', 'private, max-age=3600');
      if (url.searchParams.get('dl') === '1' && r.mode === 'free') h.set('Content-Disposition', `attachment; filename="${n.split('/').pop().replace(/"/g, '')}"`);
      return edgeResp(o, h);
    }
    const obj = await env.BUCKET.get(key, { range: want });
    if (!obj) return json({ error: 'not found' }, 404);
    const h = new Headers(cors); obj.writeHttpMetadata(h); h.set('etag', obj.httpEtag); h.set('Accept-Ranges', 'bytes'); h.set('Cache-Control', 'private, max-age=3600');
    if (url.searchParams.get('dl') === '1' && r.mode === 'free') h.set('Content-Disposition', `attachment; filename="${n.split('/').pop().replace(/"/g, '')}"`);
    if (want) { h.set('Content-Range', `bytes ${want.offset}-${want.offset + want.length - 1}/${obj.size}`); h.set('Content-Length', String(want.length)); return new Response(obj.body, { status: 206, headers: h }); }
    h.set('Content-Length', String(obj.size)); return new Response(obj.body, { headers: h });
  }
  if (path === '/group/hit' && request.method === 'POST') {
    let b = {}; try { b = JSON.parse(await request.text()); } catch (e) {}
    const r = idx[String(b.s || '').replace(/[^a-z0-9]/g, '')];
    if (!r || gEnded(r) || String(b.k || '') !== await gSign(env, r)) return json({ ok: false });
    const c = Math.max(1, Math.min(500, +b.c || 1));
    r.dls = (r.dls || 0) + c;
    const who = b.g && typeof b.g === 'object' ? b.g : null, id = who ? String(who.id || '').replace(/[^a-z0-9]/gi, '').slice(0, 24) : '';
    if (id) {   // one line per person (per phone): name, number, device, files saved, times
      const pk = '_groups/people/' + r.s + '.json', pp = await R2J(env, pk, {}), now = new Date().toISOString();
      const p = pp[id] || { first: now, files: 0, times: 0 };
      Object.assign(p, { n: String(who.n || p.n || '').slice(0, 60), p: String(who.p || p.p || '').replace(/[^\d+ ]/g, '').slice(0, 20), dev: String(who.dev || '').slice(0, 20), last: now });
      p.files += c; p.times += 1; pp[id] = p;
      if (Object.keys(pp).length <= 2000) await R2P(env, pk, pp);
      r.ppl = Object.keys(pp).length;
    }
    idx[r.s] = r; await R2P(env, '_groups/index.json', idx);
    return json({ ok: true });
  }
  return json({ error: 'not found' }, 404);
}

/* ============================================================
   GALLERY UPLOADS FROM THE DASHBOARD (Database page, "⬆ Upload files"): no 100-file limit like the
   Cloudflare dashboard. Small files in one request; big videos in 50 MB parts (R2 multipart).
   POST /admin/gup?g=<folder>&n=<name>                       one file (up to 95 MB)
   POST /admin/gup-start?g&n  -> {u}   PUT /admin/gup-part?g&n&u&p=<1..>  -> {etag}
   POST /admin/gup-done?g&n&u {parts:[{p,etag}]}            POST /admin/gup-abort?g&n&u
   ============================================================ */
const gupFolder = f => { f = String(f || '').replace(/^\/+/, ''); return f && f.endsWith('/') && !f.includes('..') && !/^_/.test(f) && !/^(sales|portfolio|deck|channel|content|leads|hq)\//.test(f) ? f : ''; };
const gupName = n => String(n || '').replace(/[\\/]/g, '-').replace(/[^\w .()+-]/g, '').replace(/^[.\s]+/, '').trim().slice(0, 180);
const PV = '_fom/';   // inside a gallery folder: previews, never listed as client files
async function handleGup(path, request, env, url) {
  if (!(await verifyAdmin(request, env))) return json({ error: 'not allowed' }, 401);
  const g = gupFolder(url.searchParams.get('g')), n = gupName(url.searchParams.get('n'));
  if (!g) return json({ error: 'Set a gallery folder that ends with / first.' }, 400);
  if (!n) return json({ error: 'bad file name' }, 400);
  const key = g + n, type = (request.headers.get('Content-Type') || 'application/octet-stream').split(';')[0];
  if (path === '/admin/gup-prev') {   // fast previews made in the dashboard: <folder>_fom/th/<name>.jpg (640 px) and _fom/web/<name>.jpg (2048 px)
    const sz = url.searchParams.get('s') === 'web' ? 'web' : 'th';
    const buf = await request.arrayBuffer(); if (!buf.byteLength || buf.byteLength > 8e6) return json({ error: 'bad preview' }, 400);
    await env.BUCKET.put(g + PV + sz + '/' + n + '.jpg', buf, { httpMetadata: { contentType: 'image/jpeg' } });
    return json({ ok: true });
  }
  if (path === '/admin/gup') {
    const obj = await env.BUCKET.put(key, request.body, { httpMetadata: { contentType: type } });
    return json({ ok: true, name: n, size: obj ? obj.size : 0 });
  }
  if (path === '/admin/gup-start') { const m = await env.BUCKET.createMultipartUpload(key, { httpMetadata: { contentType: type } }); return json({ ok: true, u: m.uploadId, name: n }); }
  const u = url.searchParams.get('u') || ''; if (!u) return json({ error: 'no upload id' }, 400);
  const m = env.BUCKET.resumeMultipartUpload(key, u);
  if (path === '/admin/gup-part') { const p = +url.searchParams.get('p'); if (!(p >= 1 && p <= 10000)) return json({ error: 'bad part' }, 400); const part = await m.uploadPart(p, request.body); return json({ ok: true, etag: part.etag, p }); }
  if (path === '/admin/gup-done') { let b = {}; try { b = await request.json(); } catch (e) {} const parts = (b.parts || []).map(x => ({ partNumber: +x.p, etag: String(x.etag) })); const obj = await m.complete(parts); return json({ ok: true, name: n, size: obj ? obj.size : 0 }); }
  if (path === '/admin/gup-abort') { try { await m.abort(); } catch (e) {} return json({ ok: true }); }
  return json({ error: 'not found' }, 404);
}

/* ============================================================
   ONE-TAP "PREVIEW AS CLIENT" (needs FIREBASE_SA): the Database makes a one-time code and opens the portal with it;
   the portal swaps the code for a Firebase sign-in token for YOUR admin account, so you never type the password there.
   POST /admin/preview-code {code}  (admin)      POST /preview/redeem {code}  (portal, once, within 2 minutes)
   ============================================================ */
async function saCustomToken(env, uid) {
  const sa = JSON.parse(env.FIREBASE_SA), now = Math.floor(Date.now() / 1000);
  const head = b64urlStr(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claim = b64urlStr(JSON.stringify({ iss: sa.client_email, sub: sa.client_email, aud: 'https://identitytoolkit.googleapis.com/google.identity.identitytoolkit.v1.IdentityToolkit', iat: now, exp: now + 3600, uid }));
  const pem = String(sa.private_key || '').replace(/-----[^-]+-----/g, '').replace(/\s+/g, '');
  const key = await crypto.subtle.importKey('pkcs8', Uint8Array.from(atob(pem), c => c.charCodeAt(0)), { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(head + '.' + claim));
  return head + '.' + claim + '.' + b64url(sig);
}
async function handlePreview(path, request, env) {
  let b = {}; try { b = JSON.parse(await request.text()); } catch (e) {}
  const code = String(b.code || '').replace(/[^a-z0-9]/gi, '').slice(0, 40);
  if (code.length < 20) return json({ error: 'bad code' }, 400);
  const key = '_preview/' + code + '.json';
  if (path === '/admin/preview-code') {
    const pay = await verifyAdmin(request, env); if (!pay) return json({ error: 'not allowed' }, 401);
    if (!env.FIREBASE_SA) return json({ error: 'nosa' }, 400);
    await R2P(env, key, { uid: pay.sub, exp: Date.now() + 120e3 });
    return json({ ok: true });
  }
  const r = await R2J(env, key, null);
  if (!r) return json({ error: 'not ready' }, 404);
  await env.BUCKET.delete(key);
  if (r.exp < Date.now()) return json({ error: 'expired' }, 410);
  try { return json({ ok: true, token: await saCustomToken(env, r.uid) }); } catch (e) { return json({ error: 'Could not sign you in: ' + e.message }, 500); }
}

/* Gallery keys (5 Dec 2026): a client gallery folder only opens with its own key (k), made from a secret that stays in Cloudflare.
   Public folders (website photos, decks, photo sales, blog, mood board uploads) need no key.
   The client portal asks POST /gkey {o, g} with the client's Firebase login: the Worker reads that booking with the client's own
   login (so only the booking's client or people can), checks the folder belongs to it, and returns the key.
   The dashboard gets one admin key a month from GET /admin/gk (admin login), valid this month and last month. */
const GK_PUBLIC = /^(portfolio|deck|sales|blog|mood-client)\//;
let GK_CK = null;
async function gkHmac(env, msg) {
  if (!GK_CK) {
    const sec = env.GALLERY_SECRET || env.FIREBASE_SA || '';
    if (!sec) return '';
    GK_CK = await crypto.subtle.importKey('raw', new TextEncoder().encode('fom-gk:' + sec), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  }
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', GK_CK, new TextEncoder().encode(msg)));
  return [...sig].map(x => x.toString(16).padStart(2, '0')).join('');
}
const gkFolder = async (env, g) => (await gkHmac(env, 'g:' + g)).slice(0, 20);
const gkMonth = (off) => { const d = new Date(); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() - off); return d.toISOString().slice(0, 7); };
const gkAdmin = async (env, off) => (await gkHmac(env, 'admin:' + gkMonth(off || 0))).slice(0, 24);
async function gkOk(env, g, k) {
  if (!g || GK_PUBLIC.test(g)) return true;
  if (!(env.GALLERY_SECRET || env.FIREBASE_SA)) return true;   // no secret set up: stay open rather than break every gallery
  k = String(k || '');
  if (!k) return false;
  if (k.length === 20) return k === await gkFolder(env, g);
  return k === await gkAdmin(env, 0) || k === await gkAdmin(env, 1);
}
const gkSlug = s => (String(s || 'client').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'client');
async function handleGkey(path, request, env) {
  if (path === '/admin/gk') {
    if (!(await verifyAdmin(request, env))) return json({ error: 'not allowed' }, 401);
    return json({ ok: true, k: await gkAdmin(env, 0), month: gkMonth(0) });
  }
  if (request.method !== 'POST') return json({ error: 'POST only' }, 405);
  const u = await verifyUser(request, env);
  if (!u) return json({ error: 'not signed in' }, 401);
  let b = {}; try { b = await request.json(); } catch (e) {}
  const o = String(b.o || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 60);
  const gs = (Array.isArray(b.g) ? b.g : [b.g]).slice(0, 20).map(x => normPrefix(String(x || ''))).filter(Boolean);
  if (!o || !gs.length) return json({ error: 'missing o or g' }, 400);
  const od = await fsGet(env, u.token, 'orders/' + o);   // the client's own login can only read their own booking
  if (!od) return json({ error: 'not allowed' }, 403);
  const ord = fsObj(od), sba = ord.biz === 'sba' || /^shotbya\//.test(ord.galleryFolder || '');
  const mine = new Set([ord.galleryFolder, (sba ? 'shotbya/' : '') + gkSlug(ord.customer) + '/'].concat((ord.shoots || []).map(x => x && x.folder)).filter(Boolean).map(normPrefix));
  const keys = {};
  for (const g of gs) if (mine.has(g) && !/^_/.test(g) && g !== 'shotbya/') keys[g] = await gkFolder(env, g);
  return json({ ok: true, keys });
}

/* Rate limits (5 Dec 2026): Cloudflare's free rate limiting binding, counted per visitor IP.
   Guessing paths (PINs, preview codes, vouchers) and anything that sends a message or saves something get a tight limit;
   everything public gets a generous one so a client scrolling a big gallery never hits it.
   Admin calls are checked by the Firebase login instead (uploads send hundreds of parts). Fails open if the binding is missing. */
const RL_GUESS = new Set(['/group/open', '/preview/redeem', '/sales/voucher']);
const RL_SEND = new Set(['/event', '/notify', '/brief/send', '/mood/upload', '/mood/delete', '/push/sub', '/sales/checkout', '/sales/voucher-checkout', '/sales/print-checkout', '/group/hit', '/meta']);
async function rateCheck(request, env, path) {
  if (path.startsWith('/admin/') && !RL_GUESS.has(path)) return null;
  if (path === '/sales/yoco') return null;   // Yoco's own payment webhook
  const ip = request.headers.get('cf-connecting-ip') || 'x';
  const [rl, tag] = RL_GUESS.has(path) ? [env.RL_GUESS, 'g'] : RL_SEND.has(path) ? [env.RL_SEND, 's'] : [env.RL_PUBLIC, 'p'];
  if (!rl || !rl.limit) return null;
  try {
    const { success } = await rl.limit({ key: tag + ':' + (tag === 'g' ? path + ':' : '') + ip });
    if (success) return null;
  } catch (e) { return null; }
  return new Response(JSON.stringify({ error: 'Too many requests. Please wait a minute and try again.' }), { status: 429, headers: { ...cors, 'Content-Type': 'application/json', 'Retry-After': '60' } });
}

export default {
  async fetch(request, env, ctx) {
    if (request.method === 'OPTIONS') return new Response(null, { headers: cors });
    if (!env.BUCKET) return json({ error: 'R2 bucket not bound (name it BUCKET).' }, 500);

    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, '') || '/';
    { const lim = await rateCheck(request, env, path); if (lim) return lim; }
    const g = normPrefix(url.searchParams.get('g'));
    if (/^_(notify|push|events|sales|channel|remind|briefs|logins|groups|preview|stats)\//.test(g)) return json({ error: 'not found' }, 404);
    if (g === 'shotbya/' && path !== '/admin/upload' && path !== '/admin/delete' && path !== '/admin/rename') return json({ error: 'not found' }, 404);   // 5 Dec 2026: the Shot by A root holds every one of her galleries, never list or serve it as one   // private records (email throttle, push keys, activity log, photo sales originals and orders)
    if (path.startsWith('/sales/')) return handleSales(path, request, env, url);
    if (path === '/admin/remind' && request.method === 'POST') return handleRemind(request, env);
    if ((path === '/admin/preview-code' || path === '/preview/redeem') && request.method === 'POST') return handlePreview(path, request, env);
    if (path.startsWith('/admin/gup')) return handleGup(path, request, env, url);
    if (path.startsWith('/group/') || path === '/admin/groups' || path === '/admin/group') return handleGroup(path, request, env, url, ctx);
    if (path === '/admin/login' && request.method === 'POST') return handleLogin(request, env);
    if (path === '/gkey' || path === '/admin/gk') return handleGkey(path, request, env);
    if (path === '/brief/get' || path === '/brief/send' || path === '/admin/brief-new' || path === '/admin/briefs') return handleBrief(path, request, env, url, ctx);
    if (path === '/event') return handleEvent(request, env, ctx);
    if (path === '/t') return handleTrack(request, env, ctx);
    if (path === '/admin/channel-save') return handleChannelSave(request, env);
    if (path === '/admin/channel-test') return handleChannelTest(request, env);
    if (path.startsWith('/admin/blog-')) return handleBlog(path, request, env);
    if (path === '/admin/gsc' || path === '/admin/gsc-verify') return handleGsc(path, request, env, url);
    if (path === '/admin/stats' || path === '/admin/stats-alerts' || path === '/admin/stats-purge') return handleStatsAdmin(path, request, env, url);
    if (path === '/events') return handleEvents(request, env, url);
    if (path.startsWith('/push/')) return handlePush(path, request, env);
    if (path === '/notify') return handleNotify(request, env);
    if (path === '/mood/upload' || path === '/mood/delete') return handleMoodClient(path, request, env, url);

    // ---- list files in a folder ----
    if (path === '/list') {
      if (!g) return json({ error: 'missing g' }, 400);
      const gk = url.searchParams.get('k') || '';
      if (!(await gkOk(env, g, gk))) return json({ error: 'This gallery link is missing its key. Open it from your client portal.' }, 403);
      const kq = gk ? '&k=' + encodeURIComponent(gk) : '';
      const out = [], pv = new Set();
      let cursor;
      do {
        const r = await env.BUCKET.list({ prefix: g, cursor, limit: 1000 });
        for (const o of r.objects) {
          const name = o.key.slice(g.length);
          if (name.startsWith(PV)) { pv.add(name); continue; }   // fast previews (th 640 px, web 2048 px)
          if (!name || name.endsWith('/') || name === '_gallery.json') continue;  // skip folder markers + manifest
          out.push({
            name,
            size: o.size,
            kind: kind(name),
            url: `${url.origin}/file?g=${encodeURIComponent(g)}&n=${encodeURIComponent(name)}${kq}`
          });
        }
        cursor = r.truncated ? r.cursor : undefined;
      } while (cursor);
      out.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
      for (const f of out) for (const sz of ['th', 'web']) { const pn = PV + sz + '/' + f.name + '.jpg'; if (pv.has(pn)) f[sz] = `${url.origin}/file?g=${encodeURIComponent(g)}&n=${encodeURIComponent(pn)}${kq}`; }
      return json({ files: out });
    }

    // ---- stream a single file (preview or download) ----
    if (path === '/file') {
      const n = url.searchParams.get('n');
      if (!g || !n) return json({ error: 'missing g or n' }, 400);
      if (!(await gkOk(env, g, url.searchParams.get('k')))) return json({ error: 'This gallery link is missing its key. Open it from your client portal.' }, 403);
      const key = g + n;
      // Video players fetch big files in pieces (Range requests). Every piece must say exactly
      // which bytes it holds, or the player stalls (this was the "big MP4 gets stuck" bug).
      const range = request.headers.get('range');
      let want = range ? parseRange(range) : null;
      if (want && !('offset' in want) && !('suffix' in want)) want = null;
      if (want) {
        const head = await env.BUCKET.head(key);
        if (!head) return json({ error: 'not found' }, 404);
        want = fitRange(want, head.size);
        if (!want) return new Response(null, { status: 416, headers: { ...cors, 'Content-Range': `bytes */${head.size}` } });
      }
      if (!want) {   // whole file (downloads, the viewer): through the edge copy
        const o = await edgeObj(env, ctx, url, key);
        if (!o) return json({ error: 'not found' }, 404);
        const h = new Headers(cors);
        h.set('Cache-Control', PUBLIC_FOLDERS.includes(g) ? 'public, max-age=86400' : 'private, max-age=3600');
        if (url.searchParams.get('dl') === '1') h.set('Content-Disposition', `attachment; filename="${n.replace(/"/g, '')}"`);
        return edgeResp(o, h);
      }
      const obj = await env.BUCKET.get(key, { range: want });
      if (!obj) return json({ error: 'not found' }, 404);

      const h = new Headers(cors);
      obj.writeHttpMetadata(h);
      h.set('etag', obj.httpEtag);
      h.set('Accept-Ranges', 'bytes');
      h.set('Cache-Control', PUBLIC_FOLDERS.includes(g) ? 'public, max-age=86400' : 'private, max-age=3600');
      if (url.searchParams.get('dl') === '1') h.set('Content-Disposition', `attachment; filename="${n.replace(/"/g, '')}"`);
      if (want) {
        h.set('Content-Range', `bytes ${want.offset}-${want.offset + want.length - 1}/${obj.size}`);
        h.set('Content-Length', String(want.length));
        return new Response(obj.body, { status: 206, headers: h });
      }
      h.set('Content-Length', String(obj.size));
      return new Response(obj.body, { headers: h });
    }

    // ---- admin: upload / delete portfolio photos and pitch deck images ----
    if (path === '/admin/upload' || path === '/admin/delete' || path === '/admin/rename') {
      if (request.method !== 'POST') return json({ error: 'POST only' }, 405);
      if (!(await verifyAdmin(request, env))) return json({ error: 'not allowed' }, 401);
      if (path === '/admin/upload') {
        const n = safeName(url.searchParams.get('n'));
        const type = (request.headers.get('Content-Type') || '').split(';')[0];
        if (!n || !/^image\//.test(type)) return json({ error: 'need a name and an image' }, 400);
        const len = Number(request.headers.get('Content-Length') || 0);
        if (len > MAX_UPLOAD) return json({ error: 'file too large (15 MB max)' }, 413);
        const buf = await request.arrayBuffer();
        if (buf.byteLength > MAX_UPLOAD || !buf.byteLength) return json({ error: 'bad file size' }, 413);
        await env.BUCKET.put(adminFolder(url.searchParams.get('f')) + '/' + n, buf, { httpMetadata: { contentType: type } });
        return json({ ok: true, name: n, folder: adminFolder(url.searchParams.get('f')) });
      }
      let body = {}; try { body = await request.json(); } catch (e) {}
      const n = safeName(body.n);
      if (!n) return json({ error: 'missing n' }, 400);
      if (path === '/admin/rename') {   // Photos page: give an uploaded photo a new file name (a copy under the new name)
        const to = safeName(body.to), dir = adminFolder(body.f || url.searchParams.get('f')) + '/';
        if (!to || to === n) return json({ error: 'need a new name' }, 400);
        if (await env.BUCKET.head(dir + to)) return json({ error: 'A photo with that name already exists.' }, 409);
        const o = await env.BUCKET.get(dir + n); if (!o) return json({ error: 'not found' }, 404);
        await env.BUCKET.put(dir + to, o.body, { httpMetadata: o.httpMetadata });
        // the old file is kept: mood boards, lead ideas or a gallery header may still point at it
        return json({ ok: true, name: to });
      }
      await env.BUCKET.delete(adminFolder(body.f || url.searchParams.get('f')) + '/' + n);
      return json({ ok: true });
    }

    // ---- write/update a folder's expiry manifest (called by the admin Database) ----
    if (path === '/meta' && request.method === 'POST') {
      if (!g) return json({ error: 'missing g' }, 400);
      if (!(await verifyAdmin(request, env))) return json({ error: 'not allowed' }, 401);   // 5 Dec 2026: only the dashboard sets a gallery's expiry (the nightly clean-up deletes expired galleries)
      let body = {};
      try { body = await request.json(); } catch (e) {}
      const meta = { expiry: body.expiry || '', graceDays: Number(body.graceDays ?? 7), updated: new Date().toISOString() };
      await env.BUCKET.put(g + '_gallery.json', JSON.stringify(meta), { httpMetadata: { contentType: 'application/json' } });
      return json({ ok: true, meta });
    }

    return json({ error: 'not found' }, 404);
  },

  // ---- Cron: auto-delete folders past expiry + grace ----
  async scheduled(event, env, ctx) {
    // hourly: website traffic alerts (spike, daily summary, weekly report)
    if (event.cron === '0 * * * *') {
      if (env.STATS) ctx.waitUntil(statsHourly(env).catch(() => null));
      ctx.waitUntil(gscCron(env).catch(() => null));   // Google: ranking alerts 09:00, Monday snapshot for blog ideas
      if (env.BUCKET) ctx.waitUntil(channelCheck(env).catch(() => null));   // WhatsApp Group: new messages from the scheduled task
      if (env.BUCKET) ctx.waitUntil(remindCheck(env).catch(() => null));    // lead follow-up reminders set on the Leads page
      return;
    }
    ctx.waitUntil((async () => {
      if (!env.BUCKET) return;
      const now = Date.now();
      // find every _gallery.json manifest
      let cursor;
      const manifests = [];
      do {
        const r = await env.BUCKET.list({ cursor, limit: 1000 });
        for (const o of r.objects) if (o.key.endsWith('_gallery.json')) manifests.push(o.key);
        cursor = r.truncated ? r.cursor : undefined;
      } while (cursor);

      for (const mkey of manifests) {
        const prefix = mkey.slice(0, -('_gallery.json'.length));   // folder of this manifest
        let meta;
        try { meta = await (await env.BUCKET.get(mkey)).json(); } catch (e) { continue; }
        if (!meta || !meta.expiry) continue;
        const cutoff = new Date(meta.expiry + 'T23:59:59').getTime() + (Number(meta.graceDays || 7) * 86400000);
        if (now <= cutoff) continue;                                // not past grace yet

        // delete every object under this folder (in batches)
        let c2, keys = [];
        do {
          const r = await env.BUCKET.list({ prefix, cursor: c2, limit: 1000 });
          keys.push(...r.objects.map(o => o.key));
          c2 = r.truncated ? r.cursor : undefined;
        } while (c2);
        for (let i = 0; i < keys.length; i += 100) await env.BUCKET.delete(keys.slice(i, i + 100));
      }
    })());
  }
};

// Turn any range (start-end, start-, or last N bytes) into an exact { offset, length } inside the file.
function fitRange(r, size) {
  if (!size) return null;
  let offset, length;
  if ('suffix' in r) { length = Math.min(r.suffix, size); offset = size - length; }
  else { offset = r.offset; if (offset >= size) return null; length = 'length' in r ? Math.min(r.length, size - offset) : size - offset; }
  return length > 0 ? { offset, length } : null;
}
function parseRange(h) {
  const m = /bytes=(\d*)-(\d*)/.exec(h || '');
  if (!m) return {};
  const start = m[1] ? Number(m[1]) : undefined;
  const end = m[2] ? Number(m[2]) : undefined;
  if (start !== undefined && end !== undefined) return { offset: start, length: end - start + 1 };
  if (start !== undefined) return { offset: start };
  if (end !== undefined) return { suffix: end };
  return {};
}

/* ============================================================
   WEBSITE TRAFFIC (18 Nov 2026)
   Cookieless counts from both websites (portfolio/track.js), stored in the
   Stats Durable Object (SQLite, free plan), shown on the dashboard Traffic page.
     POST /t                    a page view, click, time-on-page or form step (no login; no IP, no cookies kept)
     GET  /admin/stats          admin: aggregates for ?biz=fom|sba&from=yyyy-mm-dd&to=yyyy-mm-dd
     POST /admin/stats-alerts   admin: { biz, alerts:{ daily, weekly, hot, spike } }
   Alerts (to the phones in _push/subs.json): hot visitor (live), traffic spike (hourly check),
   daily summary 18:00 and weekly report Monday 07:00 (South African time), via the hourly cron.
   Days and hours are South African time (UTC+2). Rows older than 400 days are removed.
   ============================================================ */
const SAST = 2 * 3600e3;
const sastDay = ts => new Date(ts + SAST).toISOString().slice(0, 10);
const sastHour = ts => new Date(ts + SAST).getUTCHours();
const SENT_STEPS = ['book_sent_wa', 'book_sent_email', 'meet_sent'];
const ALERT_DEF = { daily: true, weekly: true, hot: true, spike: true, zaOnly: true };
const HOT = { book_open: 'is filling in the Book a shoot form', meet_open: 'is picking a meeting time', whatsapp: 'just tapped WhatsApp' };

export class Stats {
  constructor(state, env) {
    this.sql = state.storage.sql;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS hits (ts INTEGER, day TEXT, hour INTEGER, wd INTEGER, biz TEXT, sid TEXT, type TEXT, path TEXT, label TEXT, src TEXT, dev TEXT, city TEXT, secs INTEGER, scroll INTEGER)`);
    this.sql.exec(`CREATE INDEX IF NOT EXISTS hits_biz_day ON hits (biz, day)`);
    this.sql.exec(`CREATE INDEX IF NOT EXISTS hits_ts ON hits (ts)`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT)`);
    // 19 Nov 2026: rough map position of the visitor's network (about 2 km), for the Traffic map
    try { this.sql.exec('ALTER TABLE hits ADD COLUMN lat REAL'); } catch (e) {}
    try { this.sql.exec('ALTER TABLE hits ADD COLUMN lon REAL'); } catch (e) {}
  }
  q(sql, ...a) { return this.sql.exec(sql, ...a).toArray(); }
  get(k, d) { const r = this.q('SELECT v FROM kv WHERE k = ?', k)[0]; try { return r ? JSON.parse(r.v) : d; } catch (e) { return d; } }
  set(k, v) { this.sql.exec('INSERT INTO kv (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v', k, JSON.stringify(v)); }
  alerts(biz) { return Object.assign({}, ALERT_DEF, (this.get('alerts', {}) || {})[biz] || {}); }

  async fetch(request) {
    const path = new URL(request.url).pathname;
    let b = {}; try { b = await request.json(); } catch (e) {}
    try {
      if (path === '/add') return Response.json(this.add(b));
      if (path === '/query') return Response.json(this.query(b));
      if (path === '/purge') {   // remove every visit from one city (bots that got in before the filter)
        const sids = this.q('SELECT DISTINCT sid FROM hits WHERE biz = ? AND city = ?', b.biz, String(b.city || '')).map(r => r.sid);
        for (const sid of sids) this.sql.exec('DELETE FROM hits WHERE biz = ? AND sid = ?', b.biz, sid);
        return Response.json({ ok: true, removed: sids.length });
      }
      if (path === '/alerts') { if (b.set) { const all = this.get('alerts', {}) || {}; all[b.biz] = Object.assign({}, ALERT_DEF, b.set); this.set('alerts', all); } return Response.json(this.alerts(b.biz)); }
      if (path === '/hourly') return Response.json(this.hourly(b.now || Date.now()));
    } catch (e) { return Response.json({ error: String(e && e.message || e) }, { status: 500 }); }
    return Response.json({ error: 'not found' }, { status: 404 });
  }

  add(h) {
    const ts = h.ts, day = sastDay(ts);
    if (h.country && h.country !== 'ZA' && this.alerts(h.biz).zaOnly) return { ok: true, skipped: 'abroad' };   // only South African visitors count (Traffic page switch)
    // a runaway tab or a script cannot flood the table: at most 400 rows per visit
    const n = this.q('SELECT COUNT(*) AS n FROM hits WHERE sid = ? AND day = ?', h.sid, day)[0].n;
    if (n >= 400) return { ok: true, skipped: 'busy' };
    this.sql.exec('INSERT INTO hits (ts, day, hour, wd, biz, sid, type, path, label, src, dev, city, secs, scroll, lat, lon) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
      ts, day, sastHour(ts), new Date(ts + SAST).getUTCDay(), h.biz, h.sid, h.type, h.path, h.label, h.src, h.dev, h.city, h.secs, h.scroll, h.lat == null ? null : h.lat, h.lon == null ? null : h.lon);
    // hot visitor: once per visit per kind, and at most one per kind every 3 minutes per business
    const kind = h.type === 'step' && HOT[h.label] && h.label !== 'whatsapp' ? h.label : (h.type === 'click' && /^whatsapp\b/i.test(h.label) ? 'whatsapp' : '');
    if (!kind || !this.alerts(h.biz).hot) return { ok: true };
    const marks = this.get('hot', {}) || {}, mk = h.biz + ':' + kind;
    if (marks[h.sid + ':' + kind] || (marks[mk] && ts - marks[mk] < 180e3)) return { ok: true };
    marks[h.sid + ':' + kind] = ts; marks[mk] = ts;
    Object.keys(marks).forEach(k => { if (ts - marks[k] > 86400e3) delete marks[k]; });
    this.set('hot', marks);
    const first = this.q("SELECT src, city FROM hits WHERE sid = ? AND type = 'view' ORDER BY ts LIMIT 1", h.sid)[0] || {};
    const from = [first.src && first.src !== 'Direct' ? 'from ' + first.src : '', first.city ? 'in ' + first.city : ''].filter(Boolean).join(', ');
    return { ok: true, hot: { kind, text: 'Someone' + (from ? ' (' + from + ')' : '') + ' ' + HOT[kind] + (kind === 'whatsapp' && h.path ? ' on ' + pageName(h.path) : '') + '.' } };
  }

  range(biz, from, to) {
    const rows = this.q('SELECT ts, day, hour, wd, sid, type, path, label, src, dev, city, secs, scroll, lat, lon FROM hits WHERE biz = ? AND day >= ? AND day <= ? ORDER BY ts', biz, from, to);
    const visits = new Map(), enquired = new Set();
    for (const r of rows) {
      let v = visits.get(r.sid);
      if (!v) { v = { src: '', dev: r.dev, city: r.city, day: r.day, pages: new Set() }; visits.set(r.sid, v); }
      if (r.lat != null && v.lat == null) { v.lat = r.lat; v.lon = r.lon; if (!v.city) v.city = r.city; }
      if (r.type === 'view') { if (!v.src) v.src = r.src || 'Direct'; v.pages.add(r.path); }
      if (r.type === 'step' && SENT_STEPS.includes(r.label)) enquired.add(r.sid);
    }
    return { rows, visits, enquired };
  }

  query({ biz, from, to, prevFrom, prevTo }) {
    const { rows, visits, enquired } = this.range(biz, from, to);
    const views = rows.filter(r => r.type === 'view'), leaves = rows.filter(r => r.type === 'leave' && r.secs > 0);
    const count = (arr, key) => { const m = {}; arr.forEach(x => { const k = key(x); if (k) m[k] = (m[k] || 0) + 1; }); return Object.entries(m).sort((a, b) => b[1] - a[1]); };
    const days = {};
    for (let d = new Date(from + 'T00:00:00Z'); d <= new Date(to + 'T00:00:00Z'); d = new Date(+d + 86400e3)) days[d.toISOString().slice(0, 10)] = { visits: 0, views: 0, enquiries: 0 };
    visits.forEach((v, sid) => { if (days[v.day]) { days[v.day].visits++; if (enquired.has(sid)) days[v.day].enquiries++; } });
    views.forEach(r => { if (days[r.day]) days[r.day].views++; });
    // pages: views, visits, time, scroll, and how many of those visits went on to enquire
    const pg = {};
    views.forEach(r => { const p = pg[r.path] || (pg[r.path] = { path: r.path, views: 0, sids: new Set(), secs: 0, secN: 0, scroll: 0, scN: 0 }); p.views++; p.sids.add(r.sid); });
    leaves.forEach(r => { const p = pg[r.path]; if (!p) return; p.secs += Math.min(r.secs, 1800); p.secN++; if (r.scroll != null) { p.scroll += r.scroll; p.scN++; } });
    const pages = Object.values(pg).map(p => ({ path: p.path, name: pageName(p.path), views: p.views, visits: p.sids.size, avgSecs: p.secN ? Math.round(p.secs / p.secN) : 0, avgScroll: p.scN ? Math.round(p.scroll / p.scN) : 0, enquired: [...p.sids].filter(s => enquired.has(s)).length })).sort((a, b) => b.views - a.views).slice(0, 30);
    // clicks: by label, with the page it is clicked on most
    const ck = {};
    rows.filter(r => r.type === 'click').forEach(r => { const c = ck[r.label] || (ck[r.label] = { label: r.label, n: 0, sids: new Set(), on: {} }); c.n++; c.sids.add(r.sid); c.on[r.path] = (c.on[r.path] || 0) + 1; });
    const clicks = Object.values(ck).map(c => { const top = Object.entries(c.on).sort((a, b) => b[1] - a[1])[0]; return { label: c.label, clicks: c.n, visits: c.sids.size, topPage: top ? pageName(top[0]) : '', enquired: [...c.sids].filter(s => enquired.has(s)).length }; }).sort((a, b) => b.clicks - a.clicks).slice(0, 40);
    const vs = [...visits.values()];
    // blog (24 Nov 2026): every post, not just the top 30 pages, plus where its readers came from and who enquired after reading
    const isPost = p => /\/blog\/[a-z0-9][a-z0-9-]*\.html$/.test(p || '');
    const firstView = new Map(); views.forEach(r => { if (!firstView.has(r.sid)) firstView.set(r.sid, r.path); });
    const blogSids = new Set(views.filter(r => isPost(r.path) || /\/blog\/(index\.html)?$/.test(r.path)).map(r => r.sid));
    const blog = {
      readers: blogSids.size, enquired: [...blogSids].filter(s => enquired.has(s)).length,
      foundVia: [...firstView.entries()].filter(([, p]) => isPost(p)).length,   // visits that landed on a post first (mostly Google)
      posts: Object.values(pg).filter(p => isPost(p.path)).map(p => {
        const src = {}; p.sids.forEach(sid => { const v = visits.get(sid); const k = (v && v.src) || 'Direct'; src[k] = (src[k] || 0) + 1; });
        return { path: p.path, slug: p.path.replace(/^.*\/blog\//, '').replace(/\.html$/, ''), views: p.views, visits: p.sids.size, avgSecs: p.secN ? Math.round(p.secs / p.secN) : 0, avgScroll: p.scN ? Math.round(p.scroll / p.scN) : 0,
          enquired: [...p.sids].filter(s2 => enquired.has(s2)).length, landed: [...p.sids].filter(s2 => firstView.get(s2) === p.path).length,
          sources: Object.entries(src).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k, n]) => ({ k, n })) };
      }).sort((a, b) => b.visits - a.visits)
    };
    const funnel = {}; rows.filter(r => r.type === 'step').forEach(r => { (funnel[r.label] = funnel[r.label] || new Set()).add(r.sid); });
    const grid = Array.from({ length: 7 }, () => Array(24).fill(0)); views.forEach(r => { grid[r.wd][r.hour]++; });
    const totalSecs = leaves.reduce((s, r) => s + Math.min(r.secs, 1800), 0);
    const now = Date.now();
    const live = this.q("SELECT sid, MAX(ts) AS at, path FROM hits WHERE biz = ? AND ts > ? GROUP BY sid ORDER BY at DESC", biz, now - 5 * 60e3);
    const out = {
      biz, from, to,
      totals: { visits: visits.size, views: views.length, enquiries: enquired.size, conversion: visits.size ? Math.round(enquired.size / visits.size * 1000) / 10 : 0, avgSecs: leaves.length ? Math.round(totalSecs / Math.max(1, visits.size)) : 0, pagesPerVisit: visits.size ? Math.round(views.length / visits.size * 10) / 10 : 0 },
      days: Object.entries(days).map(([day, v]) => ({ day, ...v })),
      pages, clicks, blog,
      sources: count(vs, v => v.src || 'Direct').map(([k, n]) => ({ k, n })),
      devices: count(vs, v => v.dev || 'Other').map(([k, n]) => ({ k, n })),
      cities: count(vs, v => v.city).slice(0, 12).map(([k, n]) => ({ k, n })),
      places: (() => { const m = {}; visits.forEach((v, sid) => { if (v.lat == null) return; const k = v.lat.toFixed(2) + ',' + v.lon.toFixed(2); const p = m[k] || (m[k] = { lat: v.lat, lon: v.lon, city: v.city || '', n: 0, enq: 0 }); p.n++; if (enquired.has(sid)) p.enq++; }); return Object.values(m).sort((a, b) => b.n - a.n).slice(0, 300); })(),
      funnel: Object.fromEntries(Object.entries(funnel).map(([k, s]) => [k, s.size])),
      grid,
      live: live.map(l => ({ page: pageName(l.path), ago: Math.round((now - l.at) / 1000) })),
      alerts: this.alerts(biz)
    };
    if (prevFrom && prevTo) { const p = this.range(biz, prevFrom, prevTo); out.prev = { visits: p.visits.size, views: p.rows.filter(r => r.type === 'view').length, enquiries: p.enquired.size }; }
    return out;
  }

  /* hourly cron: spike check every hour, daily summary at 18:00, weekly report Monday 07:00, tidy old rows */
  hourly(now) {
    const out = [], h = sastHour(now), wd = new Date(now + SAST).getUTCDay(), today = sastDay(now);
    const dayStr = n => sastDay(now - n * 86400e3);
    for (const biz of ['fom', 'sba']) {
      const a = this.alerts(biz), who = biz === 'sba' ? 'Shot by A' : 'FOM';
      if (a.spike) {
        const last = this.q("SELECT COUNT(DISTINCT sid) AS n FROM hits WHERE biz = ? AND ts > ?", biz, now - 3600e3)[0].n;
        const week = this.q("SELECT COUNT(DISTINCT sid || day) AS n FROM hits WHERE biz = ? AND ts > ? AND ts <= ?", biz, now - 7 * 86400e3, now - 3600e3)[0].n;
        const avg = week / (7 * 24 - 1), sp = this.get('spike:' + biz, 0);
        if (last >= Math.max(8, avg * 3) && now - sp > 6 * 3600e3) {
          this.set('spike:' + biz, now);
          const top = this.q("SELECT src, COUNT(DISTINCT sid) AS n FROM hits WHERE biz = ? AND ts > ? AND type = 'view' GROUP BY src ORDER BY n DESC LIMIT 1", biz, now - 3600e3)[0];
          out.push({ biz, kind: 'spike', title: who + ': traffic spike', body: last + ' visits in the last hour, ' + (avg < 0.5 ? 'far more than usual' : 'about ' + Math.round(last / avg) + 'x normal') + (top && top.src ? '. Most from ' + top.src : '') + '.' });
        }
      }
      if (a.daily && h === 18) {
        const q = this.query({ biz, from: today, to: today });
        if (q.totals.visits) out.push({ biz, kind: 'daily', title: who + ' today', body: q.totals.visits + ' visit' + (q.totals.visits === 1 ? '' : 's') + (q.pages[0] ? ', top page ' + q.pages[0].name : '') + (q.clicks[0] ? ', top click ' + q.clicks[0].label : '') + ', ' + q.totals.enquiries + ' enquir' + (q.totals.enquiries === 1 ? 'y' : 'ies') + '.' });
      }
      if (a.weekly && h === 7 && wd === 1) {
        const q = this.query({ biz, from: dayStr(7), to: dayStr(1), prevFrom: dayStr(14), prevTo: dayStr(8) });
        const ch = q.prev && q.prev.visits ? Math.round((q.totals.visits - q.prev.visits) / q.prev.visits * 100) : null;
        if (q.totals.visits || (q.prev && q.prev.visits)) out.push({ biz, kind: 'weekly', title: who + ': your week', body: q.totals.visits + ' visits' + (ch == null ? '' : ' (' + (ch >= 0 ? '+' : '') + ch + '% on last week)') + (q.sources[0] ? ', best source ' + q.sources[0].k : '') + (q.pages[0] ? ', best page ' + q.pages[0].name : '') + ', ' + q.totals.enquiries + ' enquir' + (q.totals.enquiries === 1 ? 'y' : 'ies') + '.' });
      }
    }
    // monthly blog report: the 1st at 08:00, last month's readers, enquiries and best post
    const md = new Date(now + SAST);
    if (h === 8 && md.getUTCDate() === 1) for (const biz of ['fom', 'sba']) {
      if (this.alerts(biz).blog === false) continue;
      const first = new Date(Date.UTC(md.getUTCFullYear(), md.getUTCMonth() - 1, 1)), last = new Date(Date.UTC(md.getUTCFullYear(), md.getUTCMonth(), 0));
      const q = this.query({ biz, from: first.toISOString().slice(0, 10), to: last.toISOString().slice(0, 10) }), b = q.blog;
      if (!b || !b.readers) continue;
      const mon = first.toLocaleDateString('en-ZA', { month: 'long', timeZone: 'UTC' }), best = b.posts[0];
      out.push({ biz, kind: 'blog', title: (biz === 'sba' ? 'Shot by A' : 'FOM') + ' blog in ' + mon, body: b.readers + ' reader' + (b.readers === 1 ? '' : 's') + ', ' + b.enquired + ' enquir' + (b.enquired === 1 ? 'y' : 'ies') + ' after reading' + (best ? '. Best post: ' + pageName(best.path) + ' (' + best.visits + ')' : '') + '. Open the Blog page for the full report.', url: 'blog.html' });
    }
    if (h === 3) this.sql.exec('DELETE FROM hits WHERE ts < ?', now - 400 * 86400e3);
    return out;
  }
}

function pageName(p) {
  p = String(p || '/');
  const s = p.replace(/^\/shotbya/, '').replace(/\.html$/, '').replace(/^\/+|\/+$/g, '');
  const names = { '': 'Home', index: 'Home', prices: 'Prices', gallery: 'Gallery', book: 'Book a meeting', contact: 'Contact', policy: 'Policy' };
  return (names[s] != null ? names[s] : s.replace(/[-_]/g, ' ').replace(/^./, c => c.toUpperCase()));
}
function statsStub(env) { return env.STATS ? env.STATS.get(env.STATS.idFromName('stats')) : null; }
async function statsCall(env, path, body) {
  const st = statsStub(env); if (!st) return null;
  const r = await st.fetch('https://stats' + path, { method: 'POST', body: JSON.stringify(body || {}) });
  return r.json();
}
const SRC_OK = ['WhatsApp group', 'WhatsApp channel', 'Instagram', 'Instagram stories', 'Facebook', 'TikTok', 'Google', 'Google Business', 'Bing', 'WhatsApp', 'QR code', 'YouTube', 'LinkedIn', 'Pinterest', 'Email', 'Direct'];
const DC_ORG = /amazon|aws|google|microsoft|azure|facebook|meta platforms|digitalocean|ovh|hetzner|linode|oracle|alibaba|tencent|choopa|vultr|leaseweb|contabo|scaleway|m247|datacamp|psychz|hostinger|colocrossing|zenlayer|huawei|baidu|yandex|hurricane electric|ionos|cogent|servers\.com|hostwinds|interserver|quadranet|limestone|packet|equinix|rackspace|ibm|softlayer|serverion|netcup|kamatera|g-core|gcore|clouvider|datapacket|hivelocity|psinet/i;
async function handleTrack(request, env, ctx) {
  if (request.method !== 'POST') return json({ error: 'POST only' }, 405);
  if (!env.STATS) return json({ ok: true, off: true });
  let b = {}; try { b = JSON.parse(await request.text()); } catch (e) { return json({ error: 'bad body' }, 400); }
  const type = ['view', 'click', 'leave', 'step'].includes(b.t) ? b.t : '';
  const sid = clean(b.s, 24).replace(/[^a-z0-9]/gi, '');
  if (!type || sid.length < 8) return json({ error: 'bad hit' }, 400);
  let src = clean(b.r, 40);
  if (src && !SRC_OK.includes(src) && !/^QR: [a-z -]{1,20}$/.test(src)) src = src.toLowerCase().replace(/^www\./, '').replace(/[^a-z0-9.-]/g, '').slice(0, 40);
  const cf = request.cf || {};
  // bots: cloud and data-centre networks (crawlers, uptime checkers, ad and link checkers) and headless browsers are not counted.
  // Akamai, Cloudflare and Fastly stay in: iPhone Private Relay visitors come through them.
  if (DC_ORG.test(String(cf.asOrganization || '')) || /HeadlessChrome|PhantomJS|bot\b|crawl|spider|Lighthouse|GTmetrix|Pingdom|UptimeRobot/i.test(request.headers.get('user-agent') || '')) return json({ ok: true, skipped: 'bot' });
  const hit = {
    ts: Date.now(), biz: b.b === 'sba' ? 'sba' : 'fom', sid, type,
    path: (clean(b.p, 80).split('?')[0] || '/').replace(/[^\w\/.-]/g, ''),
    label: clean(b.l, 60), src: type === 'view' ? (src || 'Direct') : '',
    dev: ['phone', 'tablet', 'computer'].includes(b.d) ? b.d : '',
    city: type === 'view' ? clean(cf.city, 40) : '',
    secs: type === 'leave' ? Math.max(0, Math.min(7200, Math.round(+b.secs || 0))) : null,
    scroll: type === 'leave' ? Math.max(0, Math.min(100, Math.round(+b.sc || 0))) : null,
    country: String(cf.country || '').slice(0, 2),
    lat: type === 'view' && cf.latitude ? Math.round(+cf.latitude * 50) / 50 : null,
    lon: type === 'view' && cf.longitude ? Math.round(+cf.longitude * 50) / 50 : null
  };
  const res = await statsCall(env, '/add', hit);
  if (res && res.hot) {
    const who = hit.biz === 'sba' ? 'Shot by A: ' : '';
    const msg = { title: who + (res.hot.kind === 'whatsapp' ? 'WhatsApp tap' : 'Hot visitor'), body: res.hot.text, url: 'traffic.html?biz=' + hit.biz, tag: 'fom-hot-' + hit.biz + '-' + res.hot.kind };
    const job = pushAll(env, msg).catch(() => null);
    if (ctx && ctx.waitUntil) ctx.waitUntil(job); else await job;
  }
  return json({ ok: true });
}
async function handleStatsAdmin(path, request, env, url) {
  if (!(await verifyAdmin(request, env))) return json({ error: 'not allowed' }, 401);
  if (!env.STATS) return json({ error: 'Traffic is not switched on yet: the latest gallery-worker.js has not deployed (STATS binding missing).' }, 503);
  const biz = url.searchParams.get('biz') === 'sba' ? 'sba' : 'fom';
  if (path === '/admin/stats-alerts') {
    let b = {}; try { b = await request.json(); } catch (e) {}
    const set = {}; Object.keys(ALERT_DEF).forEach(k => { set[k] = !!(b.alerts || {})[k]; });
    return json({ ok: true, alerts: await statsCall(env, '/alerts', { biz, set }) });
  }
  if (path === '/admin/stats-purge') {
    let b = {}; try { b = await request.json(); } catch (e) {}
    return json(await statsCall(env, '/purge', { biz, city: String(b.city || '').slice(0, 40) }));
  }
  const day = s => /^\d{4}-\d{2}-\d{2}$/.test(s || '') ? s : '';
  const to = day(url.searchParams.get('to')) || sastDay(Date.now());
  const from = day(url.searchParams.get('from')) || sastDay(Date.now() - 6 * 86400e3);
  const span = Math.round((new Date(to) - new Date(from)) / 86400e3) + 1;
  if (span < 1 || span > 400) return json({ error: 'bad range' }, 400);
  const prevTo = sastDay(new Date(from + 'T12:00:00Z') - 86400e3 - SAST), prevFrom = sastDay(new Date(from + 'T12:00:00Z') - span * 86400e3 - SAST);
  return json(await statsCall(env, '/query', { biz, from, to, prevFrom, prevTo }));
}
async function statsHourly(env) {
  const msgs = await statsCall(env, '/hourly', { now: Date.now() });
  for (const m of (msgs || [])) await pushAll(env, { title: m.title, body: m.body, url: m.url ? m.url + '?biz=' + m.biz : 'traffic.html?biz=' + m.biz, tag: 'fom-' + m.kind + '-' + m.biz });
}

/* ============================================================
   WHATSAPP CHANNEL (19 Nov 2026)
   The dashboard Channel page saves its settings here; the Worker commits them to
   channel/settings.json in this repo (public), where the scheduled Claude task reads them
   and writes channel/pack.json (the messages). Needs the GH_TOKEN secret: a fine-grained
   GitHub token with Contents read and write on FOMStudios/dashboard only.
     POST /admin/channel-save   admin: { biz, settings }  -> commits channel/settings.json (or settings_sba.json)
   Hourly cron: when channel/pack.json has a new generatedAt, phones get "New group messages".
   ============================================================ */
const GH_REPO = 'FOMStudios/dashboard';
async function ghFile(env, path) {
  const r = await fetch('https://api.github.com/repos/' + GH_REPO + '/contents/' + path + '?ref=main', { headers: { Authorization: 'Bearer ' + env.GH_TOKEN, 'User-Agent': 'fom-gallery-worker', Accept: 'application/vnd.github+json' } });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error('GitHub read failed (' + r.status + ')');
  const j = await r.json();
  return { sha: j.sha, text: decodeURIComponent(escape(atob(String(j.content || '').replace(/\n/g, '')))) };
}

/* ============================================================
   BLOG (24 Nov 2026), dashboard blog.html for both websites
     POST /admin/blog-publish  { biz, files:[{path, text} | {path, r2}], remove:[path], sitemap:{add:[url], remove:[url]}, message }
        -> ONE commit to FOMStudios/portfolio (GitHub Pages publishes it in about a minute).
           Paths must sit under blog/ (FOM) or shotbya/blog/ (Shot by A). r2 = a photo in R2 blog/<biz>/<post>/...
           Needs GH_TOKEN to have Contents read and write on the portfolio repo as well as dashboard.
     POST /admin/blog-ai       { task:'draft'|'improve', biz, ... } -> Claude writes or improves a post (ANTHROPIC_API_KEY secret,
                                optional AI_MODEL variable). Returns JSON fields for the editor.
     POST /admin/blog-request  { biz, request } -> adds to blog/requests.json in the dashboard repo; the daily Claude task
                                writes the draft into blog/drafts.json by the next morning.
     POST /admin/blog-test     -> says whether publishing and the instant writer are set up.
   ============================================================ */
const SITE_REPO = 'FOMStudios/portfolio';
const BLOG_VOICE = {
  fom: 'FOM Studios (Frames Of Motion), a photography and videography studio in Johannesburg run by Ishaaq. Work: events and parties (birthdays, matric dances, corporate functions, year-end events), sports (cycling, padel, running, soccer, swimming, clubs and races), automotive (car shoots, car meets, motorbikes, dealers and detailers), portraits and couples, and product and social media content for businesses across Gauteng. Voice: warm and local, friendly, conversational, a little light humour, sounds like a Joburg creative chatting to a client, not an agency brochure. Words used: shoot, frames, cinematic, the edit, behind the scenes, golden hour, Joburg, Gauteng. Never say: elevate your brand, capturing memories that last a lifetime, stop scrolling, game changer, content is king. Real packages: Mini Shoot R500 (30 minutes, 20 photos or 1 reel); Photography from R800 (2 hours); Videography from R1000; Photo and Video from R1500. Booking: the Book a shoot form on fomstudios.co.za or WhatsApp 068 690 1120. Site pages to link: /prices.html (prices), /gallery.html (more work), /contact.html (book).',
  sba: 'Shot by A Photography, run by Amarah in Johannesburg (part of the FOM Studios family). People photography: events, birthdays, corporate and wellness days, and family portraits. Voice: warm, personal and gentle, written in the first person as Amarah ("I"), simple and kind, a little playful. Booking: the contact page on fomstudios.co.za/shotbya or WhatsApp 084 445 6657. Site pages to link: /shotbya/gallery.html (more work), /shotbya/contact.html (book).'
};
const ghH = env => ({ Authorization: 'Bearer ' + env.GH_TOKEN, 'User-Agent': 'fom-gallery-worker', Accept: 'application/vnd.github+json' });
async function ghApi(env, repo, p, o) {
  o = o || {};
  const r = await fetch('https://api.github.com/repos/' + repo + p, { method: o.method || 'GET', headers: Object.assign(o.body ? { 'Content-Type': 'application/json' } : {}, ghH(env)), body: o.body ? JSON.stringify(o.body) : undefined });
  const t = await r.text();
  if (o.soft && r.status === 404) return null;
  if (!r.ok) throw new Error('GitHub ' + r.status + ' on ' + p.split('?')[0] + ': ' + t.slice(0, 160));
  return t ? JSON.parse(t) : {};
}
const b64utf8 = t => { const u = new TextEncoder().encode(t); let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return btoa(s); };
const b64buf = buf => { const u = new Uint8Array(buf); let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return btoa(s); };
/* one commit with every page, photo and the sitemap, so the site never shows half a post */
async function ghCommit(env, repo, files, removes, message) {
  const ref = await ghApi(env, repo, '/git/ref/heads/main'), base = ref.object.sha;
  const cm = await ghApi(env, repo, '/git/commits/' + base);
  const tree = [];
  for (const f of files) { const bl = await ghApi(env, repo, '/git/blobs', { method: 'POST', body: { content: f.b64, encoding: 'base64' } }); tree.push({ path: f.path, mode: '100644', type: 'blob', sha: bl.sha }); }
  for (const p of removes) { const ex = await ghApi(env, repo, '/contents/' + encodeURI(p) + '?ref=main', { soft: true }); if (ex) tree.push({ path: p, mode: '100644', type: 'blob', sha: null }); }
  if (!tree.length) return base;
  const t = await ghApi(env, repo, '/git/trees', { method: 'POST', body: { base_tree: cm.tree.sha, tree } });
  const c = await ghApi(env, repo, '/git/commits', { method: 'POST', body: { message, tree: t.sha, parents: [base] } });
  await ghApi(env, repo, '/git/refs/heads/main', { method: 'PATCH', body: { sha: c.sha } });
  return c.sha;
}
function blogJSON(text) {   // pull the JSON object out of Claude's answer and strip long dashes
  const a = text.indexOf('{'), b = text.lastIndexOf('}');
  if (a < 0 || b < a) throw new Error('The writer did not return a post. Try again.');
  const fix = v => typeof v === 'string' ? v.replace(/\s*—\s*/g, ', ').replace(/–/g, ' to ') : Array.isArray(v) ? v.map(fix) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, fix(x)])) : v;
  return fix(JSON.parse(text.slice(a, b + 1)));
}
async function handleBlog(path, request, env) {
  if (!(await verifyAdmin(request, env))) return json({ error: 'not allowed' }, 401);
  let b = {}; try { b = await request.json(); } catch (e) {}
  const biz = b.biz === 'sba' ? 'sba' : 'fom', pre = biz === 'sba' ? 'shotbya/blog/' : 'blog/';

  if (path === '/admin/blog-test') {
    const out = { ai: !!env.ANTHROPIC_API_KEY, model: env.AI_MODEL || 'claude-sonnet-5-5', github: !!env.GH_TOKEN, site: false, msg: '' };
    if (env.GH_TOKEN) {
      try { const rp = await ghApi(env, SITE_REPO, '', { soft: true }); out.site = !!(rp && rp.permissions && rp.permissions.push); if (!rp) out.msg = 'The GitHub key cannot see FOMStudios/portfolio yet.'; else if (!out.site) out.msg = 'The GitHub key can read FOMStudios/portfolio but not write to it.'; }
      catch (e) { out.msg = String(e.message || e); }
    } else out.msg = 'No GH_TOKEN secret on the Worker.';
    return json(out);
  }

  if (path === '/admin/blog-publish') {
    if (!env.GH_TOKEN) return json({ error: 'No GH_TOKEN secret on the Worker.' }, 503);
    const ok = p => typeof p === 'string' && p.startsWith(pre) && !p.includes('..') && /^[a-z0-9][a-z0-9\-\/]*\.(html|jpg|jpeg|webp|png|json|xml)$/.test(p);
    const files = [], removes = [];
    try {
      for (const f of (b.files || []).slice(0, 80)) {
        if (!ok(f.path)) return json({ error: 'Not allowed: ' + f.path }, 400);
        if (typeof f.text === 'string') files.push({ path: f.path, b64: b64utf8(f.text) });
        else if (typeof f.r2 === 'string' && f.r2.startsWith('blog/' + biz + '/') && !f.r2.includes('..')) {
          const o = await env.BUCKET.get(f.r2); if (!o) return json({ error: 'Photo missing: ' + f.r2 }, 400);
          files.push({ path: f.path, b64: b64buf(await o.arrayBuffer()) });
        }
      }
      for (const p of (b.remove || []).slice(0, 80)) if (ok(p)) removes.push(p);
      const sm = b.sitemap || {}, add = (sm.add || []).filter(u => /^https:\/\/www\.fomstudios\.co\.za\//.test(u)), rem = (sm.remove || []).filter(u => /^https:\/\/www\.fomstudios\.co\.za\//.test(u));
      if (add.length || rem.length) {
        const cur = await ghApi(env, SITE_REPO, '/contents/sitemap.xml?ref=main', { soft: true });
        let xml = cur ? decodeURIComponent(escape(atob(cur.content.replace(/\n/g, '')))) : '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n</urlset>\n';
        const today = new Date(Date.now() + 2 * 3600e3).toISOString().slice(0, 10), q = u => u.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        for (const u of rem.concat(add)) xml = xml.replace(new RegExp('\\s*<url>\\s*<loc>' + q(u) + '</loc>[\\s\\S]*?</url>', 'g'), '');
        for (const u of add) xml = xml.replace('</urlset>', '  <url><loc>' + u + '</loc><lastmod>' + today + '</lastmod><changefreq>monthly</changefreq><priority>0.6</priority></url>\n</urlset>');
        files.push({ path: 'sitemap.xml', b64: b64utf8(xml) });
      }
      const sha = await ghCommit(env, SITE_REPO, files, removes, String(b.message || 'Blog update from the dashboard').slice(0, 120));
      return json({ ok: true, commit: sha });
    } catch (e) {
      const m = String(e.message || e);
      return json({ error: /40[34]/.test(m) ? 'GitHub said no. The GH_TOKEN key needs Contents read and write on FOMStudios/portfolio too (see the Blog page setup box). ' + m : m }, 502);
    }
  }

  /* Website photo contact sheets for the morning Claude task (it can only reach GitHub, so it looks at these to pick photos).
     Only photos that are already public on the website go here: the dashboard repo is public. */
  if (path === '/admin/blog-photos') {
    if (!env.GH_TOKEN) return json({ error: 'No GH_TOKEN secret on the Worker.' }, 503);
    const dir = 'blog/site-photos/' + biz + '/', sheets = (b.sheets || []).slice(0, 20), idx = b.index && typeof b.index === 'object' ? b.index : null;
    if (!idx || !sheets.every(x => typeof x === 'string' && x.length < 1600000)) return json({ error: 'bad sheets' }, 400);
    try {
      const files = sheets.map((x, i) => ({ path: dir + 'sheet-' + (i + 1) + '.jpg', b64: x.replace(/^data:image\/jpeg;base64,/, '') }));
      files.push({ path: dir + 'index.json', b64: b64utf8(JSON.stringify(idx, null, 1) + '\n') });
      const removes = []; for (let i = sheets.length + 1; i <= (+b.oldSheets || 0) && i <= 40; i++) removes.push(dir + 'sheet-' + i + '.jpg');
      const sha = await ghCommit(env, GH_REPO, files, removes, 'Website photo sheets for blog photo picks (' + biz + ')');
      return json({ ok: true, commit: sha });
    } catch (e) { return json({ error: String(e.message || e) }, 502); }
  }

  if (path === '/admin/blog-request') {
    if (!env.GH_TOKEN) return json({ error: 'No GH_TOKEN secret on the Worker.' }, 503);
    const rq = b.request || {}, id = String(rq.id || '').replace(/[^a-z0-9-]/gi, '').slice(0, 40);
    if (!id) return json({ error: 'missing id' }, 400);
    try {
      const cur = await ghFile(env, 'blog/requests.json');
      let data = { note: 'Blog drafts asked for on the dashboard Blog page. The daily Claude task writes each pending one into blog/drafts.json and marks it done.', requests: [] };
      try { if (cur) data = JSON.parse(cur.text); } catch (e) {}
      data.requests = (data.requests || []).filter(x => x.id !== id && (x.status === 'pending' || Date.parse(x.at || 0) > Date.now() - 30 * 864e5));
      data.requests.push({ id, biz, at: new Date().toISOString(), status: 'pending', topic: String(rq.topic || '').slice(0, 300), keyword: String(rq.keyword || '').slice(0, 100), notes: String(rq.notes || '').slice(0, 3000),
        shoot: rq.shoot && typeof rq.shoot === 'object' ? { what: String(rq.shoot.what || '').slice(0, 200), date: String(rq.shoot.date || '').slice(0, 20), where: String(rq.shoot.where || '').slice(0, 200), product: String(rq.shoot.product || '').slice(0, 100) } : null,
        photos: (rq.photos || []).slice(0, 12).map(p => ({ n: String(p.n || '').slice(0, 120), hint: String(p.hint || '').slice(0, 200) })),
        mode: rq.mode === 'fix' ? 'fix' : 'draft', postId: String(rq.postId || '').slice(0, 40),
        pick: rq.pick && +rq.pick.max > 0 ? { min: Math.max(0, Math.min(6, +rq.pick.min || 0)), max: Math.max(1, Math.min(6, +rq.pick.max || 1)) } : null });
      if (rq.mode === 'fix' && rq.post && typeof rq.post === 'object') {
        const last = data.requests[data.requests.length - 1], P = rq.post, t = (v, n) => String(v || '').slice(0, n);
        last.post = { title: t(P.title, 200), keyword: t(P.keyword, 100), slug: t(P.slug, 80), metaDesc: t(P.metaDesc, 400), excerpt: t(P.excerpt, 600), body: t(P.body, 20000) };
        last.lockSlug = !!rq.lockSlug; last.live = !!rq.live;
        last.issues = (rq.issues || []).slice(0, 30).map(x => t(x, 200));
      }
      const body = JSON.stringify(data, null, 2) + '\n';
      const r = await fetch('https://api.github.com/repos/' + GH_REPO + '/contents/blog/requests.json', { method: 'PUT', headers: Object.assign({ 'Content-Type': 'application/json' }, ghH(env)),
        body: JSON.stringify({ message: 'Blog draft request from the dashboard', content: b64utf8(body), sha: cur ? cur.sha : undefined, branch: 'main' }) });
      if (!r.ok) return json({ error: 'GitHub did not accept it (' + r.status + ')' }, 502);
      return json({ ok: true });
    } catch (e) { return json({ error: String(e.message || e) }, 502); }
  }

  if (path === '/admin/blog-ai') {
    if (!env.ANTHROPIC_API_KEY) return json({ error: 'no-key', msg: 'The instant writer is not set up yet: add an ANTHROPIC_API_KEY secret to the fom-gallery Worker (see the Blog page setup box). You can still tap "Draft by tomorrow".' }, 503);
    const S = v => String(v == null ? '' : v);
    const shape = '{"title":"55 to 60 characters max, keyword near the start","keyword":"the focus keyword, 2 to 5 words","slug":"short-url-words-with-hyphens","metaDesc":"120 to 155 characters, includes the keyword, ends with a reason to click","excerpt":"one or two sentences for the blog list","body":"the post in simple markdown","alts":["alt text for photo 1","..."]}';
    const rules = 'Rules for the body: 600 to 900 words. Start with a short hook paragraph that uses the focus keyword in the first two sentences. Use 3 to 5 "## " subheadings (at least one includes the keyword or a close variant). Short paragraphs of 2 to 4 sentences, sentences mostly under 20 words. Use "- " bullet lists where they help. Place photos with a line that is exactly [[photo:N]] (N = photo number) spread through the post, one per photo given. Link naturally to 1 or 2 of the site pages listed (markdown [text](/page.html)). Finish with a "## " section that invites the reader to book, with a link. Plain, simple South African English. NEVER use em dashes or en dashes. No hashtags, no emojis in headings, no hype words (elevate, unleash, game-changer, unforgettable memories). Never invent facts, names, numbers, prices, dates or quotes that are not in the notes; if a detail is unknown, write around it. Do not name private people unless the notes name them.';
    let user;
    if (b.task === 'improve') {
      const p = b.post || {};
      user = 'Improve this blog post for SEO and readability without changing the facts or the voice. Fix these issues if you can: ' + S((b.issues || []).join('; ')).slice(0, 1500) + '\n\nKeep every [[photo:N]] line. Current post:\nTitle: ' + S(p.title) + '\nFocus keyword: ' + S(p.keyword) + '\nMeta description: ' + S(p.metaDesc) + '\nBody:\n' + S(p.body).slice(0, 12000) + '\n\n' + rules + '\n\nReply with only this JSON: ' + shape;
    } else {
      const sh = b.shoot || {}, ph = (b.photos || []).slice(0, 12);
      user = 'Write a blog post for the website.\nTopic or working title: ' + S(b.topic).slice(0, 300) + '\nFocus keyword (choose a good local one if empty): ' + S(b.keyword).slice(0, 100) +
        (sh.what ? '\nThe shoot: ' + S(sh.what) + (sh.date ? ', ' + S(sh.date) : '') + (sh.where ? ', at ' + S(sh.where) : '') + (sh.product ? ' (' + S(sh.product) + ')' : '') : '') +
        '\nNotes from the photographer (facts you may use):\n' + S(b.notes).slice(0, 3000) +
        '\nPhotos to place (' + ph.length + '): ' + ph.map((x, i) => (i + 1) + '. ' + S(x.hint || x.n)).join(' | ') +
        '\n\n' + rules + '\n\nReply with only this JSON: ' + shape;
    }
    try {
      const r = await fetch('https://api.anthropic.com/v1/messages', { method: 'POST', headers: { 'x-api-key': env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
        body: JSON.stringify({ model: env.AI_MODEL || 'claude-sonnet-5-5', max_tokens: 4096, system: 'You write SEO blog posts for this business. ' + BLOG_VOICE[biz] + ' Always reply with one JSON object only.', messages: [{ role: 'user', content: user }] }) });
      const j = await r.json();
      if (!r.ok) return json({ error: 'The writer said: ' + ((j.error && j.error.message) || r.status) }, 502);
      return json({ ok: true, post: blogJSON((j.content || []).map(c => c.text || '').join('')) });
    } catch (e) { return json({ error: String(e.message || e) }, 502); }
  }
  return json({ error: 'not found' }, 404);
}

/* ============================================================
   GOOGLE SEARCH CONSOLE (24 Nov 2026), read with the FIREBASE_SA service account
   Setup: Search Console property for fomstudios.co.za (URL prefix https://www.fomstudios.co.za/ or a Domain property),
   add the service account email as a user (Restricted is enough), and switch on the "Google Search Console API" in
   that Google Cloud project. Both businesses share the site: Shot by A = pages under /shotbya/.
     GET  /admin/gsc?biz=&days=28   -> { connected, email, site, totals, days, queries, pages, blog, chances }
     POST /admin/gsc-verify {file}  -> puts Google's HTML verification file (googleXXXX.html) on the website
   ============================================================ */
let GSC_SITE = null;
async function gscApi(env, p, body) {
  const r = await fetch('https://searchconsole.googleapis.com/webmasters/v3' + p, { method: body ? 'POST' : 'GET', headers: Object.assign({ Authorization: 'Bearer ' + await saToken(env) }, body ? { 'Content-Type': 'application/json' } : {}), body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error((j.error && j.error.message) || ('Google error ' + r.status)); e.status = r.status; throw e; }
  return j;
}
async function handleGsc(path, request, env, url) {
  if (!(await verifyAdmin(request, env))) return json({ error: 'not allowed' }, 401);
  let email = ''; try { email = JSON.parse(env.FIREBASE_SA || '{}').client_email || ''; } catch (e) {}
  let pid = ''; try { pid = JSON.parse(env.FIREBASE_SA || '{}').project_id || ''; } catch (e) {}
  if (path === '/admin/gsc-verify') {
    let b = {}; try { b = await request.json(); } catch (e) {}
    const f = String(b.file || '').trim().replace(/^.*\//, '');
    if (!/^google[a-z0-9]{8,40}\.html$/i.test(f)) return json({ error: 'That does not look like the Google file name (it starts with google and ends with .html).' }, 400);
    if (!env.GH_TOKEN) return json({ error: 'No GH_TOKEN secret on the Worker.' }, 503);
    try { const sha = await ghCommit(env, SITE_REPO, [{ path: f, b64: b64utf8('google-site-verification: ' + f) }], [], 'Google Search Console verification file'); return json({ ok: true, commit: sha, url: 'https://www.fomstudios.co.za/' + f }); }
    catch (e) { return json({ error: String(e.message || e) }, 502); }
  }
  const base = { connected: false, email, project: pid };
  const biz = url.searchParams.get('biz') === 'sba' ? 'sba' : 'fom';
  const days = Math.max(7, Math.min(480, +url.searchParams.get('days') || 28));
  return json(await gscData(env, biz, days, base));
}
/* the numbers for one business and range (used by the dashboard, the Monday snapshot and the ranking alerts) */
async function gscData(env, biz, days, base) {
  base = base || { connected: false };
  if (!env.FIREBASE_SA) return Object.assign(base, { why: 'nokey' });
  try {
    if (!GSC_SITE) {
      const l = await gscApi(env, '/sites');
      const mine = (l.siteEntry || []).filter(x => x.permissionLevel !== 'siteUnverifiedUser').map(x => x.siteUrl);
      GSC_SITE = mine.find(x => x === 'sc-domain:fomstudios.co.za') || mine.find(x => /^https?:\/\/(www\.)?fomstudios\.co\.za\/$/.test(x)) || null;
      if (!GSC_SITE) return Object.assign(base, { why: 'nosite', sites: (l.siteEntry || []).map(x => x.siteUrl + ' (' + x.permissionLevel + ')') });
    }
    const end = new Date(Date.now() - 2 * 864e5), start = new Date(+end - (days - 1) * 864e5), d = x => x.toISOString().slice(0, 10);
    const flt = { filters: [{ dimension: 'page', operator: biz === 'sba' ? 'contains' : 'notContains', expression: '/shotbya/' }] };
    const q = (dims, n, extra) => gscApi(env, '/sites/' + encodeURIComponent(GSC_SITE) + '/searchAnalytics/query', Object.assign({ startDate: d(start), endDate: d(end), dimensions: dims, rowLimit: n, dimensionFilterGroups: [extra ? { filters: flt.filters.concat(extra) } : flt] }));
    const [byDay, byQuery, byPage, byBlog] = await Promise.all([q(['date'], 500), q(['query'], 100), q(['page'], 50), q(['page', 'query'], 500, [{ dimension: 'page', operator: 'contains', expression: '/blog/' }])]);
    const row = x => ({ clicks: x.clicks || 0, impressions: x.impressions || 0, ctr: Math.round((x.ctr || 0) * 1000) / 10, position: Math.round((x.position || 0) * 10) / 10 });
    const days2 = (byDay.rows || []).map(x => Object.assign({ day: x.keys[0] }, row(x)));
    const tot = days2.reduce((a, x) => ({ clicks: a.clicks + x.clicks, impressions: a.impressions + x.impressions, posW: a.posW + x.position * x.impressions }), { clicks: 0, impressions: 0, posW: 0 });
    const queries = (byQuery.rows || []).map(x => Object.assign({ q: x.keys[0] }, row(x)));
    const blog = {}; (byBlog.rows || []).forEach(x => { const slug = x.keys[0].replace(/^.*\/blog\//, '').replace(/\.html.*$/, '') || 'index'; (blog[slug] = blog[slug] || []).push(Object.assign({ q: x.keys[1] }, row(x))); });
    Object.keys(blog).forEach(k => blog[k].sort((a, b) => b.impressions - a.impressions).splice(10));
    // chances: people see you for these but rarely click (page 1 bottom to page 3), so a post aimed at them could win clicks
    const chances = queries.filter(x => x.impressions >= 5 && x.position >= 7 && x.position <= 30).sort((a, b) => b.impressions - a.impressions).slice(0, 12);
    return { connected: true, email: base.email, site: GSC_SITE, from: d(start), to: d(end), totals: { clicks: tot.clicks, impressions: tot.impressions, ctr: tot.impressions ? Math.round(tot.clicks / tot.impressions * 1000) / 10 : 0, position: tot.impressions ? Math.round(tot.posW / tot.impressions * 10) / 10 : 0 },
      days: days2, queries: queries.slice(0, 50), allQueries: queries, pages: (byPage.rows || []).map(x => Object.assign({ page: x.keys[0].replace(/^https?:\/\/[^/]+/, '') }, row(x))), blog, chances };
  } catch (e) {
    const m = String(e.message || e);
    return Object.assign(base, { why: /has not been used|disabled|not been enabled/i.test(m) ? 'api' : e.status === 403 ? 'nosite' : 'error', msg: m });
  }
}
/* hourly cron: 09:00 ranking alerts (a search reaches or leaves page one), Monday 04:00 snapshot for the blog ideas task */
async function gscCron(env) {
  if (!env.FIREBASE_SA || !env.BUCKET) return;
  const now = Date.now(), h = sastHour(now), wd = new Date(now + SAST).getUTCDay();
  if (h === 4 && wd === 1 && env.GH_TOKEN) {   // blog/search.json in the dashboard repo: real searches for the Monday ideas (no clicks per person, just phrases and totals)
    const out = { updated: sastDay(now), note: 'Weekly snapshot of Google Search Console (last 28 days) for the blog ideas task. Written by the gallery Worker every Monday 04:00.', biz: {} };
    for (const biz of ['fom', 'sba']) {
      const a = await gscData(env, biz, 28); if (!a.connected) continue;
      out.biz[biz] = { totals: a.totals, top: a.queries.slice(0, 30).map(x => ({ q: x.q, clicks: x.clicks, seen: x.impressions, pos: x.position })), almost: a.chances.map(x => ({ q: x.q, seen: x.impressions, pos: x.position })), blog: Object.fromEntries(Object.entries(a.blog).map(([k, v]) => [k, v.slice(0, 5).map(x => ({ q: x.q, pos: x.position }))])) };
    }
    if (Object.keys(out.biz).length) {
      const cur = await ghFile(env, 'blog/search.json');
      await fetch('https://api.github.com/repos/' + GH_REPO + '/contents/blog/search.json', { method: 'PUT', headers: Object.assign({ 'Content-Type': 'application/json' }, ghH(env)),
        body: JSON.stringify({ message: 'Weekly Google searches for blog ideas', content: b64utf8(JSON.stringify(out, null, 2) + '\n'), sha: cur ? cur.sha : undefined, branch: 'main' }) });
    }
  }
  if (h !== 9) return;
  const key = '_stats/gsc-pos.json', seen = await R2J(env, key, {}), today = sastDay(now);
  if (seen._day === today) return;
  const next = { _day: today };
  for (const biz of ['fom', 'sba']) {
    const a = await gscData(env, biz, 7); if (!a.connected) { next[biz] = seen[biz] || {}; continue; }
    const prev = seen[biz] || {}, cur = {}, up = [], down = [];
    (a.allQueries || []).filter(x => x.impressions >= 3).forEach(x => { cur[x.q] = x.position; });
    Object.entries(cur).forEach(([q, p]) => { const o = prev[q]; if (o != null && o > 10 && p <= 10) up.push([q, p]); });
    Object.entries(prev).forEach(([q, o]) => { const p = cur[q]; if (o <= 10 && (p == null || p > 12)) down.push([q, p]); });
    next[biz] = Object.assign({}, prev, cur); down.forEach(([q, p]) => { next[biz][q] = p == null ? 99 : p; });   // so a drop is only told once
    const who = biz === 'sba' ? 'Shot by A' : 'FOM';
    if (up.length) await pushAll(env, { title: who + ': page one on Google 🎉', body: up.slice(0, 3).map(([q, p]) => '"' + q + '" is now position ' + p).join(', ') + (up.length > 3 ? ' and ' + (up.length - 3) + ' more' : '') + '.', url: 'traffic.html?biz=' + biz, tag: 'fom-gsc-up-' + biz });
    if (down.length) await pushAll(env, { title: who + ': slipped off page one', body: down.slice(0, 3).map(([q, p]) => '"' + q + '"' + (p == null ? ' is not showing this week' : ' is now position ' + p)).join(', ') + '. A fresh blog post or a small update to that page can help.', url: 'traffic.html?biz=' + biz, tag: 'fom-gsc-down-' + biz });
    if (!up.length && !down.length) continue;
  }
  await env.BUCKET.put(key, JSON.stringify(next));
}

async function handleChannelSave(request, env) {
  if (!(await verifyAdmin(request, env))) return json({ error: 'not allowed' }, 401);
  if (!env.GH_TOKEN) return json({ error: 'The GitHub link is not set up yet: add the GH_TOKEN secret to the fom-gallery Worker (see the Channel page).' }, 503);
  let b = {}; try { b = await request.json(); } catch (e) { return json({ error: 'bad body' }, 400); }
  const s = b.settings;
  if (!s || typeof s !== 'object') return json({ error: 'no settings' }, 400);
  const body = JSON.stringify(s, null, 2);
  if (body.length > 60000) return json({ error: 'Settings are too long' }, 413);
  // kind 'ig': the Instagram scorecard from the Content Planner, read by the weekly Instagram pack task
  const sfx = b.biz === 'sba' ? '_sba' : '';
  const path = b.kind === 'ig' ? 'content/ig-scores' + sfx + '.json' : 'channel/settings' + sfx + '.json';
  try {
    const cur = await ghFile(env, path);
    if (cur && cur.text.trim() === body.trim()) return json({ ok: true, same: true });
    const r = await fetch('https://api.github.com/repos/' + GH_REPO + '/contents/' + path, {
      method: 'PUT',
      headers: { Authorization: 'Bearer ' + env.GH_TOKEN, 'User-Agent': 'fom-gallery-worker', Accept: 'application/vnd.github+json', 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: b.kind === 'ig' ? 'Instagram scorecard saved from the dashboard' : 'Group settings saved from the dashboard', content: btoa(unescape(encodeURIComponent(body))), sha: cur ? cur.sha : undefined, branch: 'main' })
    });
    if (!r.ok) { const t = await r.text(); return json({ error: 'GitHub did not accept it (' + r.status + '): ' + t.slice(0, 160) }, 502); }
    return json({ ok: true });
  } catch (e) { return json({ error: String(e && e.message || e) }, 502); }
}
// "Test the GitHub link" on the WhatsApp Group page: says exactly which step is wrong
async function handleChannelTest(request, env) {
  if (!(await verifyAdmin(request, env))) return json({ error: 'not allowed' }, 401);
  const H = { Authorization: 'Bearer ' + env.GH_TOKEN, 'User-Agent': 'fom-gallery-worker', Accept: 'application/vnd.github+json' };
  if (!env.GH_TOKEN) return json({ ok: false, step: 'secret', msg: 'The fom-gallery Worker has no GH_TOKEN. In Cloudflare open fom-gallery, Settings, Variables and Secrets (not Build variables), add a Secret named GH_TOKEN and press Deploy.' });
  try {
    const u = await fetch('https://api.github.com/user', { headers: H });
    if (u.status === 401) return json({ ok: false, step: 'token', msg: 'GitHub does not recognise the token (wrong, expired or copied with a space). Make a new token and replace the GH_TOKEN secret.' });
    const r = await fetch('https://api.github.com/repos/' + GH_REPO, { headers: H });
    if (r.status === 404 || r.status === 403) return json({ ok: false, step: 'access', msg: 'The token works but cannot see FOMStudios/dashboard. Check: Resource owner FOMStudios, Only select repositories: dashboard, and approve it under FOMStudios, Settings, Personal access tokens, Pending requests.' });
    if (!r.ok) return json({ ok: false, step: 'access', msg: 'GitHub answered ' + r.status + ' when opening the repo.' });
    const path = 'channel/link-test.txt', cur = await ghFile(env, path);
    const w = await fetch('https://api.github.com/repos/' + GH_REPO + '/contents/' + path, { method: 'PUT', headers: Object.assign({ 'Content-Type': 'application/json' }, H),
      body: JSON.stringify({ message: 'GitHub link test from the dashboard', content: btoa('Link tested ' + new Date().toISOString() + '\n'), sha: cur ? cur.sha : undefined, branch: 'main' }) });
    if (w.status === 403 || w.status === 404) return json({ ok: false, step: 'write', msg: 'The token can read the repo but not write. Edit the token: Repository permissions, Contents: Read and write, then save (the secret stays the same).' });
    if (!w.ok) return json({ ok: false, step: 'write', msg: 'GitHub refused the write (' + w.status + '): ' + (await w.text()).slice(0, 120) });
    return json({ ok: true, msg: 'All good: the Worker can write to your repo. Press Save.' });
  } catch (e) { return json({ ok: false, step: 'network', msg: String(e && e.message || e) }); }
}
// ---------- reminders (Leads page: Follow up on a day you pick) ----------
// R2 _remind/<id>.json { at:'YYYY-MM-DD', title, body, url }. Sent from 08:00 SAST on that day by the hourly cron, then deleted.
async function remindCheck(env) {
  const now = new Date(Date.now() + 2 * 3600e3), today = now.toISOString().slice(0, 10);
  if (now.getUTCHours() < 8) return;
  let cursor; do {
    const r = await env.BUCKET.list({ prefix: '_remind/', cursor, limit: 1000 });
    for (const ob of r.objects) {
      const o = await r2json(env, ob.key); if (!o) { await env.BUCKET.delete(ob.key); continue; }
      if (o.at > today) continue;
      await pushAll(env, { title: o.title || 'Follow-up reminder', body: o.body || '', url: o.url || 'leads.html', tag: 'fom-remind-' + ob.key.split('/').pop() }).catch(() => null);
      await env.BUCKET.delete(ob.key);
    }
    cursor = r.truncated ? r.cursor : undefined;
  } while (cursor);
}
async function handleRemind(request, env) {
  if (!(await verifyAdmin(request, env))) return json({ error: 'not allowed' }, 401);
  let b = {}; try { b = await request.json(); } catch (e) {}
  const id = safeName(b.id); if (!id) return json({ error: 'missing id' }, 400);
  const key = '_remind/' + id + '.json';
  if (!b.at) { await env.BUCKET.delete(key); return json({ ok: true, cleared: true }); }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(b.at)) return json({ error: 'bad date' }, 400);
  await r2put(env, key, { at: b.at, title: String(b.title || '').slice(0, 80), body: String(b.body || '').slice(0, 200), url: String(b.url || 'leads.html').slice(0, 200) });
  return json({ ok: true });
}
async function channelCheck(env) {
  // new messages from the scheduled task? (public file, no token needed)
  for (const biz of ['fom', 'sba']) {
    const r = await fetch('https://raw.githubusercontent.com/' + GH_REPO + '/main/channel/pack' + (biz === 'sba' ? '_sba' : '') + '.json?t=' + Date.now(), { cf: { cacheTtl: 0 } }).catch(() => null);
    if (!r || !r.ok) continue;
    const p = await r.json().catch(() => null);
    if (!p || !p.generatedAt) continue;
    const key = '_channel/seen_' + biz + '.txt', seenObj = await env.BUCKET.get(key), seen = seenObj ? await seenObj.text() : '';
    if (seen === p.generatedAt) continue;
    await env.BUCKET.put(key, p.generatedAt);
    if (!seen) continue;   // first look: just remember it
    const n = (p.messages || []).length;
    await pushAll(env, { title: (biz === 'sba' ? 'Shot by A: ' : '') + 'New group messages', body: n + ' WhatsApp Group message' + (n === 1 ? '' : 's') + ' ready to review' + (p.headline ? ': ' + p.headline : '.'), url: 'channel.html?biz=' + biz, tag: 'fom-channel-' + biz });
  }
}
