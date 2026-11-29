// Checkpoint scanning, device setup and the volunteer screens.
import * as db from './db.js';
import { data, cfg, put, now, uid } from './db.js';
import { computeAll } from './engine.js';
import QrScanner from './vendor/qr-scanner.min.js';

// Inside the Android app, WebView's BarcodeDetector binds to Google Play Services through the host app and
// aborts the whole process when that fails (crash seen on Android 14, WebView 113). Use qr-scanner's own decoder there.
if (window.AndroidBridge) {
  QrScanner._disableBarcodeDetector = true;
  try { delete window.BarcodeDetector; } catch { /* not present */ }
}
import {
  h, raw, esc, L, ic, $, ev, rules, cps, cpName, cpHi, live, yatriByNo, roomOf, roomLabel, stopLabel, avatar, routeLine, fmtTime, ago,
  toast, sheet, beep, parseCard, waLink, telLink, shareFile, pickFile, today, countDay, yname,
} from './ui.js';

export const state = { lookup: false, last: null, lastCode: '', lastCodeAt: 0, session: [] };

// ---------- camera ----------
let scanner, video, camOn = false, onCode = () => {};
export async function startCam(host, handler) {
  onCode = handler;
  if (!video) {
    video = document.createElement('video'); video.setAttribute('playsinline', ''); video.muted = true;
    video.poster = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'; // hide WebView's default play button
  }
  host.prepend(video);
  host.querySelector('.camoff')?.remove();
  try {
    if (!scanner) scanner = new QrScanner(video, r => onCode(r.data), { returnDetailedScanResult: true, maxScansPerSecond: 10, preferredCamera: 'environment' });
    // Some phones never answer a busy or broken camera; don't leave the volunteer staring at a black box.
    const starting = scanner.start();
    // A slow camera that answers after the timeout still takes over: drop the message once it is running.
    starting.then(() => { if (!camOn && video.isConnected) { camOn = true; host.querySelector('.camoff')?.remove(); window.AndroidBridge?.keepAwake?.(true); } }, () => {});
    await Promise.race([starting, new Promise((_, no) => setTimeout(() => no(new Error('the camera did not start')), 8000))]);
    camOn = true;
    window.AndroidBridge?.keepAwake?.(true);
    navigator.wakeLock?.request?.('screen').catch(() => {});
  } catch (e) {
    camOn = false;
    const msg = String(e?.name || e).includes('NotAllowed') ? 'Camera permission is off. Allow the camera for this app, then retry' : 'Camera not available: ' + (e?.message || e);
    host.insertAdjacentHTML('beforeend', `<div class="camoff"><div><p>${esc(msg)}</p><p class="small">You can still mark yatris with Enter No.</p><button class="btn primary" data-act="camretry">Retry camera</button></div></div>`);
  }
}
export function stopCam() {
  scanner?.stop(); // safe when not running; also stops a camera that started after the timeout
  camOn = false;
  window.AndroidBridge?.keepAwake?.(false);
}
export const toggleTorch = async () => { try { await scanner?.toggleFlash(); } catch { toast('Torch not available on this phone'); } };

// ---------- scan handling ----------
const yatriScans = yid => live('scans').filter(s => s.yid === yid);
const yatriAdj = yid => live('adjustments').filter(a => a.yid === yid || a.kind !== 'manual');

export function handleCode(text, manual = false) {
  const t = Date.now();
  if (!manual && text === state.lastCode && t - state.lastCodeAt < 4000) return; // camera sees the same card again
  state.lastCode = text; state.lastCodeAt = t;

  const id = parseCard(text);
  if (!id) return show({ cls: 'bad', title: 'Not a JYC Yatra card', sub: 'यह JYC यात्रा कार्ड नहीं है', sound: 'bad' });
  const y = data.yatris.get(id);
  if (state.lookup || !cfg.cp) {
    beep('ok');
    if (!y || y.deleted) return show({ cls: 'warn', title: 'Unknown card', sub: id + ' · not in this phone\'s list — sync first', sound: 'warn' });
    show({ cls: 'idle', y, title: y.name, sub: 'Lookup only — not marked' });
    return openProfile(id);
  }
  if (!ev()) return show({ cls: 'bad', title: 'No trip selected', sub: 'Open Device and pick the trip', sound: 'bad' });

  const R = rules();
  const prev = live('scans').filter(s => s.yid === id && s.cp === cfg.cp).sort((a, b) => b.t - a.t)[0];
  if (prev && now() - prev.t < R.dedupSeconds * 1000) {
    return show({ cls: 'warn', y, title: y?.name || id, sub: `Already marked ${ago(prev.t)} · पहले ही मार्क हो चुका`, sound: 'warn' });
  }
  const scan = put('scans', { id: uid(), ev: cfg.ev, yid: id, cp: cfg.cp, t: now(), dt: Date.now(), dev: cfg.deviceId, by: cfg.by || '', ...(manual && { man: 1 }) });
  state.last = scan; state.session.unshift(scan.id);
  db.scheduleSync?.();

  if (!y || y.deleted) return show({ cls: 'warn', title: 'Unknown card — marked', sub: `${id} · will match after sync`, sound: 'warn' });
  if (y.status === 'withdrawn') return show({ cls: 'warn', y, title: y.name, sub: 'Marked · yatri is marked as withdrawn', sound: 'warn' });

  const first = describe(scan);
  show({ cls: 'ok', y, sound: first.done ? 'done' : 'ok', title: y.name, sub: first.sub, route: first.route });
  // The other checkpoints' scans may not be on this phone yet: sync once, then upgrade the message
  // (e.g. to "Yatra complete") while the yatri is still standing here.
  if (cfg.server) db.sync().then(() => {
    const next = describe(scan), big = $('#result .big');
    if (state.last?.id !== scan.id || !big || next.sub === first.sub || Date.now() - scan.dt > 15000) return;
    big.textContent = next.sub;
    const old = $('#result .route'); if (old) old.outerHTML = next.route.__html; else if (next.route.__html) big.insertAdjacentHTML('afterend', next.route.__html);
    if (next.done) beep('done');
  });
}

// Message for a recorded scan: which stop it was, and whether it just completed a yatra.
function describe(scan) {
  const r = computeAll(yatriScans(scan.yid), yatriAdj(scan.yid), rules()).byYatri.get(scan.yid);
  const trip = r?.trips.find(tr => tr.scanIds.includes(scan.id) && tr.own.includes(scan.id));
  const done = !!trip && trip.counted && trip.scanIds[trip.scanIds.length - 1] === scan.id;
  const n = r?.byDay[today()] || 0;
  const stop = trip ? trip.stops.findIndex(s => s?.id === scan.id) : -1;
  return {
    done, route: trip ? routeLine(trip.stops, scan.id, !done) : raw(''),
    sub: done ? `Yatra complete · today ${n} · आज की यात्रा ${n}` : `Marked at ${stop >= 0 ? stopLabel(stop) : cpName(scan.cp)} · today ${n} yatra${n === 1 ? '' : 's'}`,
  };
}

function show({ cls, y, title, sub, sound, route }) {
  if (sound) beep(sound);
  const el = $('#result');
  if (!el) { toast(title + ' — ' + sub); return; }
  el.className = 'result ' + cls;
  void el.offsetWidth; // restart the transition on back-to-back scans
  el.classList.add('fresh');
  el.innerHTML = h`${y ? avatar(y, 'ph') : h`<span class="ph">${ic(cls === 'ok' ? 'check' : cls === 'bad' ? 'x' : 'alert')}</span>`}
    <div class="grow"><div class="nm">${title}</div>${y?.nameHi ? h`<div class="hi nmhi" lang="hi">${y.nameHi}</div>` : ''}${y ? h`<div class="meta">No. ${y.no || '—'}${y.city ? ' · ' + y.city : ''}</div>` : ''}<div class="big">${sub}</div>${route || ''}</div>`.__html;
  clearTimeout(show.t); show.t = setTimeout(() => el.classList.remove('fresh'), 2600);
  updateCounters();
}

export function updateCounters() {
  const el = $('#counters'); if (!el) return;
  const mine = live('scans').filter(s => s.dev === cfg.deviceId && s.cp === cfg.cp && new Date(s.t).toDateString() === new Date(now()).toDateString());
  const pend = db.pendingScans();
  el.innerHTML = h`<div><b>${mine.length}</b>${L('scans today', 'आज के स्कैन')}</div>
    <div><b>${new Set(mine.map(s => s.yid)).size}</b>${L('yatris', 'यात्री')}</div>
    <div class="${pend ? 'pend' : ''}"><b>${pend}</b>${L('to sync', 'सिंक बाकी')}</div>`.__html;
}

export function undoLast() {
  const s = state.last;
  if (!s) return toast('Nothing to undo');
  put('adjustments', { id: uid(), ev: s.ev, kind: 'voidScan', scanId: s.id, yid: s.yid, reason: 'Undo at checkpoint', by: cfg.by || cfg.name || 'volunteer', t: now() });
  state.last = null; db.scheduleSync?.();
  show({ cls: 'warn', title: 'Last scan undone', sub: yname(s.yid) + ' · स्कैन रद्द', sound: 'warn' });
}

// ---------- views ----------
export function scanView() {
  const isAdmin = cfg.role === 'admin';
  const cp = cps().find(c => c.id === cfg.cp);
  const look = state.lookup || !cfg.cp;
  return h`<div class="scanwrap">
    <div class="cpbar ${look ? 'lookup' : ''}">
      <div class="grow">
        <div class="cp">${look ? L('Lookup only', 'केवल जानकारी') : h`${cp?.name || cfg.cp}${cp?.nameHi ? h` <span class="hi">${cp.nameHi}</span>` : ''}`}</div>
        <div class="sub">${look ? 'Scanning shows the yatri; nothing is marked' : [cp?.place, 'marking on'].filter(Boolean).join(' · ')}</div>
      </div>
      <button class="hitoggle ${cfg.hindi ? 'on' : ''}" data-act="togglehi" aria-pressed="${!!cfg.hindi}" title="Show Hindi">अ</button>
      ${isAdmin ? h`<select data-act="pickcp" aria-label="Checkpoint">
        <option value="">Lookup only</option>
        ${cps().map(c => h`<option value="${c.id}" ${c.id === cfg.cp ? 'selected' : ''}>${c.name}</option>`)}</select>` : ''}
    </div>
    <div class="cam" id="cam"><div class="frame"></div></div>
    <div class="result idle" id="result" aria-live="assertive"><span class="ph">${ic('scan')}</span><div class="grow"><div class="nm">${L('Ready', 'तैयार')}</div><div class="meta">${L('Hold the ID card QR inside the frame', 'आईडी कार्ड का QR फ्रेम में रखें')}</div></div></div>
    <div class="counters" id="counters"></div>
    <div class="scanactions">
      <button class="tool" data-act="manual">${ic('hash')}${L('Enter No.', 'नंबर डालें')}</button>
      <button class="tool ${state.lookup ? 'on' : ''}" data-act="lookup" aria-pressed="${state.lookup}">${ic('eye')}${state.lookup ? L('Mark', 'मार्क') : L('Lookup', 'जानकारी')}</button>
      <button class="tool" data-act="torch">${ic('flash')}${L('Torch', 'टॉर्च')}</button>
      <button class="tool danger" data-act="undo">${ic('undo')}${L('Undo last', 'पिछला रद्द')}</button>
    </div>
  </div>`;
}

export function manualSheet(val = '') {
  const y = val ? yatriByNo(val) : null;
  sheet(h`<h2 style="margin-top:0">${L('Enter Yatri No.', 'यात्री नंबर डालें')}</h2>
    <p class="muted small">For a damaged or forgotten card. Check the photo before marking.</p>
    <div class="numdisplay">${val || '—'}</div>
    <div class="mpreview">${!val ? h`<span class="muted">Type the number printed on the card</span>`
      : y ? h`<div class="item">${avatar(y)}<div class="grow"><div class="t">${y.name}</div>${y.nameHi ? h`<div class="hi" lang="hi">${y.nameHi}</div>` : ''}<div class="s">${y.city || ''} ${roomLabel(roomOf(y))}</div></div></div>`
      : h`<span class="tag bad">No yatri with No. ${val}</span>`}</div>
    <div class="keypad" style="margin-top:12px">${[1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => h`<button data-act="key" data-k="${n}">${n}</button>`)}
      <button data-act="key" data-k="C">C</button><button data-act="key" data-k="0">0</button><button data-act="key" data-k="B" aria-label="Delete">${ic('backspace')}</button></div>
    <div class="row" style="margin-top:14px"><button class="btn grow" data-act="close">Cancel</button>
      <button class="btn primary grow" data-act="manualgo" data-id="${y?.id || ''}" ${y ? '' : 'disabled'}>${state.lookup || !cfg.cp ? 'View' : L('Mark', 'मार्क करें')}</button></div>`);
  sheet.val = val;
}

export function openProfile(id) {
  const y = data.yatris.get(id); if (!y) return;
  const room = roomOf(y);
  sheet(h`<div class="profile">${avatar(y, 'ph')}<div class="grow">
      <h2 style="margin:0 0 4px">${y.name}</h2>${y.nameHi ? h`<div class="hi nmhi" lang="hi">${y.nameHi}</div>` : ''}
      <div class="muted">${['No. ' + (y.no || '—'), y.city, y.gender, y.age && y.age + ' yrs'].filter(Boolean).join(' · ')}</div>
      <div style="margin-top:8px"><span class="tag ok">Today ${countDay(id)}</span> ${y.bloodGroup ? h`<span class="tag bad">Blood ${y.bloodGroup}</span>` : ''}</div></div></div>
    ${y.medical ? h`<p><b>Medical:</b> ${y.medical}</p>` : ''}
    ${room ? h`<p><b>${L('Stay', 'ठहराव')}:</b> ${roomLabel(room)}</p>` : ''}
    ${y.emergencyPhone ? h`<div class="emerg" style="margin-top:12px"><b>${L('Emergency contact', 'आपातकालीन संपर्क')}</b>
      <div style="margin:4px 0 10px">${y.emergencyName || ''} ${y.emergencyRelation ? '(' + y.emergencyRelation + ')' : ''} · ${y.emergencyPhone}</div>
      <div class="row"><a class="btn dark grow" href="${telLink(y.emergencyPhone)}">${ic('phone')} Call</a><a class="btn wa grow" href="${waLink(y.emergencyPhone)}">${ic('wa')} WhatsApp</a></div></div>` : ''}
    ${y.phone ? h`<div class="row" style="margin-top:10px"><a class="btn grow" href="${telLink(y.phone)}">${ic('phone')} Call yatri</a><a class="btn grow" href="${waLink(y.phone)}">${ic('wa')} WhatsApp</a></div>` : ''}
    <div class="row" style="margin-top:14px">${cfg.role === 'admin' ? h`<a class="btn grow" href="#/yatri/${id}" data-act="close">Full profile</a>` : ''}<button class="btn primary grow" data-act="close">Close</button></div>`);
}

export function recentView() {
  const mine = live('scans').filter(s => s.dev === cfg.deviceId).sort((a, b) => b.t - a.t).slice(0, 150);
  const voided = new Set(live('adjustments').filter(a => a.kind === 'voidScan').map(a => a.scanId));
  return h`<h1>${L('Recent scans', 'हाल के स्कैन')}</h1>
    ${mine.length ? h`<div class="list">${mine.map(s => {
      const y = data.yatris.get(s.yid);
      return h`<div class="item">${avatar(y)}<div class="grow"><div class="t">${y?.name || 'Unknown ' + s.yid}</div>
        <div class="s">${fmtTime(s.t)} · ${cpName(s.cp)}${s.man ? ' · typed No.' : ''}</div></div>
        ${voided.has(s.id) ? h`<span class="tag bad">Undone</span>` : h`<span class="tag ${s._d ? 'warn' : 'ok'}">${s._d ? 'Not synced' : 'Synced'}</span>`}</div>`;
    })}</div>` : h`<div class="empty">No scans yet on this phone.</div>`}`;
}

export function deviceView() {
  const e = ev();
  const pend = db.pendingCount();
  const off = Math.round((cfg.offset || 0) / 60000);
  return h`<h1>${L('This phone', 'यह फ़ोन')}</h1>
  <div class="stack">
    ${syncCard()}
    ${Math.abs(off) >= 2 ? h`<div class="card" style="border-color:var(--warn)"><b class="tag warn">Clock</b> This phone's clock is off by ${Math.abs(off)} min. Times are corrected automatically, but turn on automatic date &amp; time in phone settings.</div>` : ''}
    <form class="card stack" data-form="device">
      <label class="check"><input type="checkbox" name="hindi" ${cfg.hindi ? 'checked' : ''}> Show Hindi on the scan screens · स्कैन स्क्रीन पर हिंदी दिखाएँ</label>
      <label class="f"><span>${L('Volunteer name', 'स्वयंसेवक का नाम')}</span><input name="by" value="${cfg.by || ''}" placeholder="Who is scanning now"></label>
      <label class="f"><span>${L('Phone label', 'फ़ोन का नाम')}</span><input name="name" value="${cfg.name || ''}" placeholder="e.g. Checkpoint 2 phone"></label>
      <label class="f"><span>${L('Trip', 'यात्रा')}</span><select name="ev">${[...data.events.values()].filter(x => !x.deleted).map(x => h`<option value="${x.id}" ${x.id === cfg.ev ? 'selected' : ''}>${x.name}</option>`)}</select></label>
      <label class="f"><span>${L('Checkpoint', 'चेकपॉइंट')}</span><select name="cp"><option value="">Lookup only (no marking)</option>${cps().map(c => h`<option value="${c.id}" ${c.id === cfg.cp ? 'selected' : ''}>${c.name}${c.place ? ' — ' + c.place : ''}</option>`)}</select></label>
      <button class="btn primary">Save</button>
    </form>
    <div class="card stack">
      <b>${L('No internet? Send data by file', 'इंटरनेट नहीं? फ़ाइल से भेजें')}</b>
      <p class="muted small" style="margin:0">Share the file with Quick Share / Bluetooth / WhatsApp to the Super Admin phone, which imports it and syncs later</p>
      <div class="row"><button class="btn grow" data-act="exportscans">${ic('share')} Send my scans</button><button class="btn grow" data-act="importfile">${ic('down')} Import file</button></div>
    </div>
    <div class="card small muted">Device ID ${cfg.deviceId} · App ${db.APP_VERSION} · ${cfg.server ? 'Server ' + esc(cfg.server) : 'No server (offline mode)'} · Role ${cfg.role}${e ? ' · ' + esc(e.name) : ''}</div>
    <button class="btn danger" data-act="reset">Reset this phone${pend ? ` (${pend} not synced!)` : ''}</button>
  </div>`;
}

export function syncCard() {
  const s = db.syncState, pend = db.pendingCount();
  return h`<div class="card"><div class="row between"><div>
      <b>${cfg.server ? (s.ok === false ? 'Sync failed' : s.ok ? 'Synced' : 'Not synced yet') : 'Offline mode'}</b>
      <div class="muted small">${cfg.server ? `Last sync ${ago(cfg.lastSync)}${s.ok === false ? ' · ' + s.msg : ''}` : 'No server configured — use files to move data'}</div>
      <div class="small" style="margin-top:4px">${pend ? h`<span class="tag warn">${pend} waiting to upload</span>` : h`<span class="tag ok">Nothing pending</span>`}</div>
    </div>${cfg.server ? h`<button class="btn dark" data-act="sync">${ic('sync')} Sync now</button>` : ''}</div></div>`;
}

// ---------- setup ----------
export function setupView() {
  return h`<div class="hero"><div class="bigmark"><img src="brand/jyc.png" alt="" onerror="this.remove()">JYC</div>
    <h1>JYC Jodhpur</h1><p class="muted" style="margin:6px 0 0">${L('Yatra attendance', 'यात्रा उपस्थिति')}</p></div>
  <div class="stack" style="max-width:520px;margin:20px auto">
    <button class="choice" data-act="setupscan">${ic('scan')}<span><b>${L('Scan setup code', 'सेटअप कोड स्कैन करें')}</b><span class="muted small">Super Admin shows it under More → Devices</span></span></button>
    <div id="setupcam" class="cam" hidden style="border-radius:14px"><div class="frame"></div></div>
    <details class="card"><summary><b>Connect with server address and key</b></summary>
      <form class="stack" data-form="connect" style="margin-top:12px">
        <label class="f"><span>Server address</span><input name="server" inputmode="url" placeholder="https://yatra.example.in" required></label>
        <label class="f"><span>Access key</span><input name="key" required autocomplete="off"></label>
        <button class="btn primary">Connect</button>
      </form></details>
    <button class="choice" data-act="offlineadmin">${ic('key')}<span><b>Start as Super Admin without a server</b><span class="muted small">Everything stays on this phone; add a server later</span></span></button>
  </div>
  <p class="footer-credit">Created by <b>Draveta Technologies</b></p>`;
}

export async function applySetup(text) {
  if (!text.startsWith('JYCSETUP:')) return toast('That is not a setup code');
  const j = JSON.parse(text.slice(9));
  if (j.event) db.mergeIn({ events: [j.event] });
  await db.saveCfg({ server: j.s || '', key: j.k || '', role: j.r || 'scanner', ev: j.e || '', cp: j.c || '', cursor: 0 });
  stopCam();
  if (cfg.server) { toast('Connected — downloading yatri list…'); await db.sync(); }
  location.hash = cfg.role === 'admin' ? '#/home' : '#/device';
}

export async function connect(server, key) {
  server = server.trim().replace(/\/+$/, '');
  if (!/^https?:\/\//.test(server)) server = 'https://' + server;
  const r = await db.api('/api/whoami', null, { server, key: key.trim() });
  await db.saveCfg({ server, key: key.trim(), role: r.role, scannerKey: r.scannerKey || '', lan: r.lan || [], cursor: 0 });
  toast('Connected as ' + (r.role === 'admin' ? 'Super Admin' : 'checkpoint'));
  await db.sync();
  const evs = [...data.events.values()].filter(e => !e.deleted);
  if (!cfg.ev && evs.length) await db.saveCfg({ ev: evs[evs.length - 1].id });
  location.hash = r.role === 'admin' ? (evs.length ? '#/home' : '#/events') : '#/device';
}

export function exportScans() {
  const text = db.exportJSON(['scans', 'adjustments']);
  shareFile(`jyc-scans-${(cfg.name || cfg.cp || cfg.deviceId).replace(/\W+/g, '-')}-${new Date().toISOString().slice(0, 16).replace(/\D/g, '')}.json`, 'application/json', text);
}
export async function importFile() {
  const f = await pickFile('.json,application/json');
  if (!f) return;
  try { const n = db.importJSON(await f.text()); toast(`Imported ${n} new records`); db.scheduleSync?.(); }
  catch (e) { toast(e.message); }
}
export { telLink };
