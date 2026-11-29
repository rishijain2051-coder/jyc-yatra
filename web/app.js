// Boot, routing and all click/submit handlers.
import * as db from './db.js';
import { data, cfg, put, remove, now, uid } from './db.js';
import { h, raw, str, ic, L, $, ev, live, toast, sheet, shareFile, pickFile, calc, qrSvg, cardUrl, printHTML } from './ui.js';
import * as S from './scan.js';
import * as A from './admin.js';

const ADMIN_NAV = [['home', 'home', 'Home'], ['yatris', 'users', 'Yatris'], ['rooms', 'bed', 'Stay'], ['scan', 'scan', 'Scan'], ['reports', 'chart', 'Reports'], ['more', 'more', 'More']];
const SCAN_NAV = [['scan', 'scan', 'Scan', 'स्कैन'], ['recent', 'list', 'Recent', 'हाल के'], ['device', 'key', 'Phone', 'फ़ोन']];
const routes = {
  setup: S.setupView, scan: S.scanView, recent: S.recentView, device: S.deviceView,
  home: A.home, yatris: A.yatriList, yatri: A.yatriView, edit: A.yatriEdit, rooms: A.roomList, room: A.roomView,
  review: A.reviewView, reports: A.reportsView, rollcall: A.rollCall, cards: A.cardsView, events: A.eventsView, event: A.eventForm,
  devices: A.devicesView, more: A.moreView,
};
const ADMIN_ONLY = new Set(['home', 'yatris', 'yatri', 'edit', 'rooms', 'room', 'review', 'reports', 'rollcall', 'cards', 'events', 'event', 'devices', 'more']);
const LIVE = new Set(['home', 'yatris', 'yatri', 'rooms', 'room', 'review', 'reports', 'rollcall', 'recent', 'device', 'devices', 'more', 'events', 'cards']);
let route = '', arg = '';

function parse() {
  const [r, a] = location.hash.replace(/^#\/?/, '').split('/');
  let name = r || '';
  if (!cfg.role) name = 'setup';
  else if (cfg.role === 'admin' && !ev() && !['events', 'event', 'devices'].includes(name)) name = [...data.events.values()].some(e => !e.deleted) ? 'events' : 'event';
  else if (!routes[name] || name === 'setup' || (cfg.role !== 'admin' && ADMIN_ONLY.has(name))) name = cfg.role === 'admin' ? 'home' : (cfg.ev ? 'scan' : 'device');
  return [name, name === 'event' && !ev() && !a ? 'new' : a || ''];
}

function render() {
  const [r, a] = parse();
  const leaving = r !== route;
  if (leaving && route === 'scan') S.stopCam();
  route = r; arg = a;
  chrome();
  const focus = document.activeElement?.id, caret = document.activeElement?.selectionStart;
  $('#main').innerHTML = str(routes[r](a));
  if (focus && $('#' + focus)) { const f = $('#' + focus); f.focus(); try { f.setSelectionRange(caret, caret); } catch { } }
  if (leaving) window.scrollTo(0, 0);
  if (r === 'scan') { S.updateCounters(); S.startCam($('#cam'), S.handleCode); }
}

const SCANNER_ROUTES = new Set(['scan', 'recent', 'device']);
function chrome() {
  const e = ev(), s = db.syncState, pend = db.pendingCount();
  // Hindi on the scan screens is a per-phone choice (off until turned on); elsewhere it always shows.
  document.body.classList.toggle('show-hi', !!cfg.hindi);
  for (const el of [$('#main'), $('#sheet')]) el.classList.toggle('scanner-ui', SCANNER_ROUTES.has(route));
  $('#nav').classList.toggle('scanner-ui', cfg.role !== 'admin');
  const dot = !cfg.server ? '' : s.ok === false ? 'bad' : pend ? 'busy' : s.ok ? 'ok' : '';
  $('#top').innerHTML = str(h`<a class="brand" href="#/"><span class="mark"><img src="brand/jyc.png" alt="" onerror="this.remove()">JYC</span>
    <span class="names"><div class="org">JYC Jodhpur</div><div class="ev">${e?.name || 'Yatra'}</div></span></a>
    ${cfg.role ? h`<button class="chip" data-act="sync" title="${s.msg}"><span class="dot ${dot}"></span>${!cfg.server ? 'Offline' : pend ? pend + ' to sync' : s.ok === false ? 'Not synced' : 'Synced'}</button>` : ''}`);
  const nav = !cfg.role ? [] : cfg.role === 'admin' ? ADMIN_NAV : SCAN_NAV;
  const cur = { yatri: 'yatris', edit: 'yatris', room: 'rooms', review: 'more', rollcall: 'more', cards: 'more', events: 'more', event: 'more', devices: 'more', recent: cfg.role === 'admin' ? 'more' : 'recent' }[route] || route;
  $('#nav').innerHTML = str(nav.map(([k, i, l, hi]) => h`<a href="#/${k}" class="${cur === k ? 'on' : ''}" ${cur === k ? raw('aria-current="page"') : ''}>${ic(i)}${hi ? L(l, hi) : h`<span>${l}</span>`}</a>`));
  document.body.classList.toggle('has-nav', nav.length > 0);
}

// Background data changes: refresh lists, but never wipe a form being typed into or the camera view.
let pending = false;
db.bus.addEventListener('change', () => {
  if (pending) return; pending = true;
  requestAnimationFrame(() => {
    pending = false;
    if (route === 'scan') { chrome(); S.updateCounters(); return; }
    const typing = document.activeElement?.matches('input,select,textarea') && !document.activeElement.dataset.filter;
    if (LIVE.has(route) && !typing && $('#sheet').hidden) render(); else chrome();
  });
});

// ---------- actions ----------
const act = {
  sync: async () => { if (!cfg.server) return toast('Offline mode — no server set'); toast('Syncing…'); await db.sync(); toast(db.syncState.ok ? 'Synced' : 'Sync failed: ' + db.syncState.msg); },
  close: () => sheet(null),
  camretry: () => { S.stopCam(); S.startCam($('#cam') || $('#setupcam'), route === 'setup' ? setupHandler : S.handleCode); },
  torch: () => S.toggleTorch(),
  undo: () => S.undoLast(),
  lookup: () => { S.state.lookup = !S.state.lookup; render(); },
  manual: () => S.manualSheet(''),
  key: el => {
    let v = sheet.val || '';
    v = el.dataset.k === 'C' ? '' : el.dataset.k === 'B' ? v.slice(0, -1) : (v + el.dataset.k).slice(0, 5);
    S.manualSheet(v);
  },
  manualgo: el => {
    const y = data.yatris.get(el.dataset.id); if (!y) return;
    sheet(null);
    if (S.state.lookup || !cfg.cp) return S.openProfile(y.id);
    S.handleCode('JYC:' + y.id, true);
  },
  setupscan: () => { const c = $('#setupcam'); c.hidden = false; S.startCam(c, setupHandler); },
  offlineadmin: async () => { await db.saveCfg({ role: 'admin', server: '', key: '' }); location.hash = '#/event/new'; },
  exportscans: () => S.exportScans(),
  importfile: () => S.importFile(),
  exportall: () => shareFile(`jyc-backup-${new Date().toISOString().slice(0, 10)}.json`, 'application/json', db.exportJSON()),
  exportroster: () => shareFile('jyc-yatri-list.json', 'application/json', db.exportJSON(['events', 'yatris', 'rooms'])),
  reset: async () => {
    const p = db.pendingCount();
    if (!confirm(p ? `${p} records on this phone are NOT synced and will be lost. Send them by file first. Reset anyway?` : 'Remove all data and setup from this phone?')) return;
    if (p && prompt('Type RESET to confirm') !== 'RESET') return;
    S.stopCam(); await db.wipe();
  },
  pickcp: el => { db.saveCfg({ cp: el.value }); S.state.lookup = false; render(); },
  togglehi: async el => {
    await db.saveCfg({ hindi: !cfg.hindi });
    document.body.classList.toggle('show-hi', !!cfg.hindi);
    el.classList.toggle('on', !!cfg.hindi); el.setAttribute('aria-pressed', !!cfg.hindi);
  },
  customise: () => A.customiseDash(),
  period: el => { A.ui.period = el.dataset.k; render(); },
  gofilter: el => { A.ui.filter = el.dataset.k; location.hash = el.getAttribute('href'); },
  dashtoggle: el => { const hid = new Set(cfg.dash?.hidden || []); el.checked ? hid.delete(el.dataset.k) : hid.add(el.dataset.k); saveDash({ hidden: [...hid] }); },
  dashmove: el => { const o = A.dashSections().order, i = o.indexOf(el.dataset.k), j = i + Number(el.dataset.d); if (j < 0 || j >= o.length) return; [o[i], o[j]] = [o[j], o[i]]; saveDash({ order: o }); },
  dashreset: () => { db.saveCfg({ dash: {} }).then(() => { A.customiseDash(); render(); }); },
  // admin
  filter: el => { A.ui.filter = el.dataset.k; render(); },
  importcsv: () => A.importYatris(),
  csvtemplate: () => A.csvTemplate(),
  showqr: el => { const y = data.yatris.get(el.dataset.id); sheet(h`<h2 style="margin-top:0">${y.name} · No. ${y.no}</h2><div class="qrbox">${qrSvg(cardUrl(y.id))}</div><p class="muted small" style="word-break:break-all">${cardUrl(y.id)}</p><button class="btn primary block" data-act="close">Close</button>`); },
  printone: el => printCards([data.yatris.get(el.dataset.id)]),
  printcards: () => printCards(live('yatris').filter(y => !A.ui.cardsQ || [y.name, y.no, y.city, y.group].some(v => String(v || '').toLowerCase().includes(A.ui.cardsQ.toLowerCase()))).sort((a, b) => (+a.no || 0) - (+b.no || 0))),
  checkin: el => { put('yatris', { ...data.yatris.get(el.dataset.id), checkedIn: now(), checkedOut: null }); db.scheduleSync(); toast('Checked in'); },
  checkout: el => { put('yatris', { ...data.yatris.get(el.dataset.id), checkedOut: now() }); db.scheduleSync(); toast('Checked out'); },
  assign: el => {
    const r = data.rooms.get(el.dataset.room), occ = live('yatris').filter(y => y.roomId === r.id).length;
    if (occ >= (+r.capacity || 99)) return toast('Room is full');
    put('yatris', { ...data.yatris.get(el.dataset.id), roomId: r.id }); db.scheduleSync();
  },
  unassign: el => { put('yatris', { ...data.yatris.get(el.dataset.id), roomId: '' }); db.scheduleSync(); },
  roomform: el => A.roomForm(el.dataset.id),
  bulkrooms: () => A.bulkRooms(),
  delroom: el => {
    const occ = live('yatris').filter(y => y.roomId === el.dataset.id);
    if (!confirm(`Delete this room?${occ.length ? ` ${occ.length} yatris will become unassigned.` : ''}`)) return;
    occ.forEach(y => put('yatris', { ...y, roomId: '' })); remove('rooms', el.dataset.id); db.scheduleSync(); location.hash = '#/rooms';
  },
  delyatri: el => { if (!confirm('Delete this yatri? Their scans stay in the records.')) return; remove('yatris', el.dataset.id); db.scheduleSync(); location.hash = '#/yatris'; },
  credit: el => { A.adjust('credit', el.dataset.scan); toast('Counted'); },
  uncredit: el => A.unadjust('credit', el.dataset.scan),
  void: el => { const reason = prompt('Reason for rejecting this trip?', 'Proxy / suspicious'); if (reason === null) return; A.adjust('void', el.dataset.scan, { reason }); },
  unvoid: el => A.unadjust('void', el.dataset.scan),
  okfast: el => { A.adjust('okfast', el.dataset.scan); },
  creditall: () => {
    const partial = calc().review.filter(t => t.status === 'partial' && data.yatris.get(t.yid));
    if (!partial.length || !confirm(`Count all ${partial.length} incomplete trips as yatras?`)) return;
    partial.forEach(t => A.adjust('credit', t.id, { yid: t.yid })); toast(`Counted ${partial.length}`);
  },
  voidscan: el => { if (!confirm('Void this scan? (e.g. wrong person scanned)')) return; A.adjust('voidScan', el.dataset.scan, { yid: el.dataset.y, reason: 'Voided by admin' }); },
  unvoidscan: el => { remove('adjustments', el.dataset.id); db.scheduleSync(); },
  manualadj: el => A.manualAdjSheet(el.dataset.id),
  deladj: el => { remove('adjustments', el.dataset.id); db.scheduleSync(); },
  switchev: async el => { await db.saveCfg({ ev: el.dataset.id, cp: '' }); location.hash = '#/home'; },
  delevent: async el => { if (!confirm('Delete this trip? Yatris and scans stay in backups but the trip disappears.')) return; remove('events', el.dataset.id); await db.saveCfg({ ev: '' }); db.scheduleSync(); location.hash = '#/events'; },
  addcp: () => { const n = document.querySelectorAll('.cprow').length + 1; $('#cprows').insertAdjacentHTML('beforeend', str(A.cpRow({ id: 'C' + n }))); },
  delcp: el => el.closest('.cprow').remove(),
  route6: () => { document.querySelector('[name=route]').value = 'C1, C2, C3, C3, C2, C1'; },
  route5: () => { document.querySelector('[name=route]').value = 'C1, C2, C3, C2, C1'; },
  setupqr: el => A.setupQR(el.dataset.cp, el.dataset.admin === '1'),
  photocam: () => photoCam(),
  photofile: async () => { const f = await pickFile('image/*'); if (f) setPhoto(await shrink(await fileToImg(f))); },
  photoclear: () => setPhoto(''),
  snap: () => { const v = $('#pcv'); if (!v?.videoWidth) return; setPhoto(shrink(v)); stopPhotoCam(); sheet(null); },
  flipcam: () => { photoFacing = photoFacing === 'user' ? 'environment' : 'user'; photoCam(); },
  closephoto: () => { stopPhotoCam(); sheet(null); },
};
['csvboard', 'csvdays', 'csvroster', 'csvrooms', 'csvscans', 'printemerg', 'printboard'].forEach(k => { act[k] = () => A.reportAction(k); });

function saveDash(patch) { db.saveCfg({ dash: { ...(cfg.dash || {}), ...patch } }).then(() => { A.customiseDash(); render(); }); }
function printCards(list) {
  if (!list.length) return toast('No yatris to print');
  printHTML(A.cardsSheet(list, ev()?.cardSize || 'a6'));
}

// ---------- photo capture (uses the same camera API as scanning) ----------
let photoStream, photoFacing = 'environment';
async function photoCam() {
  stopPhotoCam();
  sheet(h`<h2 style="margin-top:0">Take photo</h2><div class="cam" style="border-radius:14px;aspect-ratio:4/5;max-height:60vh"><video id="pcv" playsinline muted autoplay style="transform:${photoFacing === 'user' ? 'scaleX(-1)' : 'none'}"></video></div>
    <div class="row" style="margin-top:12px"><button class="btn grow" data-act="closephoto">Cancel</button><button class="btn grow" data-act="flipcam">Flip</button><button class="btn primary grow" data-act="snap">${ic('camera')} Capture</button></div>`);
  try {
    photoStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: photoFacing, width: { ideal: 960 } } });
    $('#pcv').srcObject = photoStream;
  } catch (e) { toast('Camera error: ' + e.message); }
}
function stopPhotoCam() { photoStream?.getTracks().forEach(t => t.stop()); photoStream = null; }
const fileToImg = f => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = URL.createObjectURL(f); });
function shrink(src) {
  // Portrait 3:4 crop, 300x400, JPEG — about 25 KB so 300 yatris stay light on cheap phones.
  const w = src.videoWidth || src.naturalWidth, hh = src.videoHeight || src.naturalHeight;
  const tw = 300, th = 400, ratio = tw / th;
  let sw = w, sh = w / ratio; if (sh > hh) { sh = hh; sw = hh * ratio; }
  const c = document.createElement('canvas'); c.width = tw; c.height = th;
  const g = c.getContext('2d');
  if (src.tagName === 'VIDEO' && photoFacing === 'user') { g.translate(tw, 0); g.scale(-1, 1); }
  g.drawImage(src, (w - sw) / 2, (hh - sh) / 2, sw, sh, 0, 0, tw, th);
  return c.toDataURL('image/jpeg', 0.72);
}
function setPhoto(url) {
  const f = document.querySelector('form[data-form=yatri]'); if (!f) return;
  f.photo.value = url;
  $('#photoPrev').innerHTML = url ? `<span class="ph"><img src="${url}" alt=""></span>` : `<span class="ph">${str(ic('camera'))}</span>`;
}

// ---------- setup QR ----------
async function setupHandler(text) {
  if (!text.startsWith('JYCSETUP:')) return toast('Scan the setup code from the Super Admin phone');
  try { await S.applySetup(text); } catch (e) { toast('Setup failed: ' + e.message); }
}

// ---------- forms ----------
const forms = {
  connect: async f => { try { await S.connect(f.server.value, f.key.value); } catch (e) { toast(e.message); } },
  device: async f => {
    const fd = Object.fromEntries(new FormData(f));
    if (fd.cp !== cfg.cp && cfg.cp && !confirm('Change this phone\'s checkpoint?')) return;
    await db.saveCfg({ by: fd.by.trim(), name: fd.name.trim(), ev: fd.ev, cp: fd.cp, hindi: fd.hindi === 'on' });
    toast('Saved'); if (cfg.ev) location.hash = '#/scan';
  },
  yatri: f => A.saveYatri(f),
  room: f => {
    const fd = Object.fromEntries(new FormData(f)), id = f.dataset.id;
    const dup = live('rooms').find(r => r.building === fd.building.trim() && String(r.number) === fd.number.trim() && r.id !== id);
    if (dup) return toast('That room already exists');
    put('rooms', { ...(id ? data.rooms.get(id) : { id: uid(), ev: cfg.ev }), ...fd, building: fd.building.trim(), number: fd.number.trim(), capacity: +fd.capacity || 1 });
    db.scheduleSync(); sheet(null); toast('Room saved');
  },
  bulkrooms: f => {
    const fd = Object.fromEntries(new FormData(f)), from = +fd.from, to = +fd.to;
    if (!(to >= from) || to - from > 300) return toast('Check the room number range');
    const have = new Set(live('rooms').filter(r => r.building === fd.building.trim()).map(r => String(r.number)));
    let n = 0;
    for (let i = from; i <= to; i++) if (!have.has(String(i))) { put('rooms', { id: uid(), ev: cfg.ev, building: fd.building.trim(), number: String(i), capacity: +fd.capacity || 4, type: fd.type, floor: fd.floor }); n++; }
    db.scheduleSync(); sheet(null); toast(`Added ${n} rooms`);
  },
  manualadj: f => {
    const fd = Object.fromEntries(new FormData(f));
    if (!+fd.delta) return toast('Enter a number other than 0');
    put('adjustments', { id: uid(), ev: cfg.ev, kind: 'manual', yid: f.dataset.id, day: fd.day, delta: +fd.delta, reason: fd.reason.trim(), by: cfg.name || 'Super Admin', t: now() });
    db.scheduleSync(); sheet(null); toast('Adjustment saved');
  },
  event: f => A.saveEvent(f),
  server: async f => {
    const server = f.server.value.trim().replace(/\/+$/, ''), key = f.key.value.trim();
    if (!server) { await db.saveCfg({ server: '', key: '' }); return toast('Server removed — offline mode'); }
    try { await S.connect(server, key); } catch (e) { toast(e.message); }
  },
};

document.addEventListener('click', e => {
  const el = e.target.closest('[data-act]');
  if (!el || el.tagName === 'SELECT' || el.tagName === 'INPUT') return;
  if (el.tagName === 'A' && el.getAttribute('href')?.startsWith('#')) { sheet(null); return; }
  e.preventDefault();
  act[el.dataset.act]?.(el, e);
});
document.addEventListener('change', e => { const el = e.target; if ((el.tagName === 'SELECT' || el.type === 'checkbox') && el.dataset.act) act[el.dataset.act]?.(el, e); });
document.addEventListener('input', e => {
  const k = e.target.dataset.filter; if (!k) return;
  A.ui[k] = e.target.value;
  if (k === 'periodDay') A.ui.period = e.target.value ? 'day' : 'today';
  clearTimeout(render.t); render.t = setTimeout(render, e.target.type === 'search' ? 150 : 0);
});
document.addEventListener('submit', e => {
  const f = e.target.closest('form[data-form]'); if (!f) return;
  e.preventDefault(); forms[f.dataset.form]?.(f);
});
$('#sheet').addEventListener('click', e => { if (e.target.id === 'sheet') { stopPhotoCam(); sheet(null); } });
addEventListener('hashchange', () => { sheet(null); render(); });
document.addEventListener('visibilitychange', () => { if (document.hidden) S.stopCam(); else if (route === 'scan') S.startCam($('#cam'), S.handleCode); });

// ---------- boot ----------
(async () => {
  await db.open();
  render();
  if (!window.AndroidBridge && 'serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
  db.sync();
  setInterval(() => { if (navigator.onLine !== false) db.sync(); }, 45000);
  addEventListener('online', () => db.sync());
})();
