// Shared helpers: escaping templates, icons, current-trip selectors, cached yatra counts.
import { data, cfg, now, ver } from './db.js';
import { computeAll, dayKey, DEFAULT_RULES } from './engine.js';

export const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const raw = s => ({ __html: String(s) });
const part = v => v == null || v === false ? '' : Array.isArray(v) ? v.map(part).join('') : v.__html != null ? v.__html : esc(v);
// h`<b>${name}</b>` escapes values; arrays and raw() pass through.
export const h = (s, ...v) => raw(s.reduce((o, str, i) => o + str + (i < v.length ? part(v[i]) : ''), ''));
export const str = x => part(x);
export const $ = s => document.querySelector(s);
export const L = (en, hi) => h`<span class="bi">${en} <span class="hi">${hi}</span></span>`;

const P = {
  home: '<path d="M3 11l9-8 9 8"/><path d="M5 10v10h14V10"/>',
  users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.8-3.5 3.4-5.5 6.5-5.5s5.7 2 6.5 5.5"/><path d="M16 4.5a3.5 3.5 0 010 7M18 14.8c1.8.7 3 2.5 3.5 5.2"/>',
  bed: '<path d="M3 18V6M3 14h18v4M21 14v-2a3 3 0 00-3-3h-8v5"/><circle cx="6.5" cy="11" r="1.6"/>',
  scan: '<path d="M4 8V5a1 1 0 011-1h3M16 4h3a1 1 0 011 1v3M20 16v3a1 1 0 01-1 1h-3M8 20H5a1 1 0 01-1-1v-3M7 12h10"/>',
  chart: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
  more: '<circle cx="5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="19" cy="12" r="1.6"/>',
  list: '<path d="M8 6h13M8 12h13M8 18h13M3.5 6h.01M3.5 12h.01M3.5 18h.01"/>',
  phone: '<path d="M5 4h4l2 5-2.5 1.5a11 11 0 005 5L15 13l5 2v4a2 2 0 01-2 2A16 16 0 013 6a2 2 0 012-2"/>',
  wa: '<path d="M3.5 20.5l1.3-4.4A8.5 8.5 0 1112 20.5a8.4 8.4 0 01-4.2-1.1z"/><path d="M9 8.5c0 3.5 3 6.5 6.5 6.5l1-1.6-2.2-1-1 .8A5 5 0 0110.8 11l.8-1-1-2.2z"/>',
  camera: '<path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>',
  print: '<path d="M7 9V3h10v6M7 18H4v-8h16v8h-3"/><path d="M7 14h10v7H7z"/>',
  sync: '<path d="M20 11a8 8 0 00-14.3-4.3L4 9M4 4v5h5M4 13a8 8 0 0014.3 4.3L20 15M20 20v-5h-5"/>',
  check: '<path d="M4 12.5l5 5L20 6.5"/>',
  alert: '<path d="M12 3l10 18H2z"/><path d="M12 10v5M12 18h.01"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  down: '<path d="M12 4v12M6 11l6 6 6-6M4 20h16"/>',
  up: '<path d="M12 20V8M6 13l6-6 6 6M4 4h16"/>',
  flash: '<path d="M13 2L4 14h7l-1 8 9-12h-7z"/>',
  key: '<circle cx="8" cy="15" r="4"/><path d="M11 12l9-9M17 6l3 3M15 8l2 2"/>',
  undo: '<path d="M9 14L4 9l5-5"/><path d="M4 9h10a6 6 0 010 12h-3"/>',
  flag: '<path d="M5 21V4M5 4h11l-2 4 2 4H5"/>',
  hash: '<path d="M5 9h14M5 15h14M10 3L8 21M16 3l-2 18"/>',
  eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  x: '<path d="M6 6l12 12M18 6L6 18"/>',
  backspace: '<path d="M21 5H9l-6 7 6 7h12z"/><path d="M12.5 9.5l5 5M17.5 9.5l-5 5"/>',
  chevup: '<path d="M6 15l6-6 6 6"/>',
  chevdown: '<path d="M6 9l6 6 6-6"/>',
  sliders: '<path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0"/><circle cx="16" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="18" r="2"/>',
  card: '<rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="9" cy="11" r="2"/><path d="M6 16c.5-1.5 1.6-2.2 3-2.2s2.5.7 3 2.2M15 10h3M15 13h3"/>',
  route: '<circle cx="6" cy="19" r="2"/><circle cx="18" cy="5" r="2"/><path d="M8 19h8a3 3 0 000-6H8a3 3 0 010-6h8"/>',
  share: '<circle cx="18" cy="5" r="2.5"/><circle cx="6" cy="12" r="2.5"/><circle cx="18" cy="19" r="2.5"/><path d="M8.2 10.8l7.6-4.4M8.2 13.2l7.6 4.4"/>',
};
export const ic = n => raw(`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${P[n] || ''}</svg>`);

// ---- current trip (event) ----
export const ev = () => data.events.get(cfg.ev);
export const rules = () => ({ ...DEFAULT_RULES, ...(ev()?.rules || {}) });
export const cps = () => ev()?.checkpoints || [];
export const cpName = id => cps().find(c => c.id === id)?.name || id || '—';
export const cpHi = id => cps().find(c => c.id === id)?.nameHi || '';
export const isHindi = s => /[\u0900-\u097F]/.test(String(s || '')); // has Devanagari
export const live = coll => [...data[coll].values()].filter(r => !r.deleted && r.ev === cfg.ev);
export const today = () => dayKey(now(), rules().tzOffsetMinutes);
export const yatriByNo = no => live('yatris').find(y => String(y.no) === String(no).replace(/^0+/, ''));
export const roomOf = y => y?.roomId ? data.rooms.get(y.roomId) : null;
export const roomLabel = r => r ? `${r.building ? r.building + ' · ' : ''}Room ${r.number}` : '';
export const yname = id => data.yatris.get(id)?.name || 'Unknown card ' + id;

// Stop label: C2 ↑ on the way out, C2 ↓ on the way back.
export function stopLabel(i) {
  const r = rules().route, cp = r[i], first = r.indexOf(cp), last = r.lastIndexOf(cp);
  const dir = first === last ? '' : i === first ? ' ↑' : ' ↓';
  return cpName(cp) + dir;
}

// Short stop name for the route line: C2↑ on the way out, C2↓ on the way back.
export function stopShort(i) {
  const r = rules().route, cp = r[i], first = r.indexOf(cp), last = r.lastIndexOf(cp);
  return cp + (first === last ? '' : i === first ? '↑' : '↓');
}
const clock = t => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', hour12: false });
// Signature: a yatra drawn as its route. Filled dot = scanned, hollow red = missed, grey = still ahead
// (only on an unfinished trip), ringed = the scan just made.
export function routeLine(stops, hereId, unfinished = false) {
  const lastSeen = stops.reduce((m, s, i) => (s ? i : m), -1);
  return h`<ol class="route">${stops.map((s, i) => {
    const state = s ? 'ok' : unfinished && i > lastSeen ? 'next' : 'miss';
    return h`<li class="${state}${s && s.id === hereId ? ' here' : ''}" title="${stopLabel(i)}${s ? ' at ' + fmtTime(s.t) : state === 'next' ? ', not yet' : ', missed'}"><i></i><b>${stopShort(i)}</b><span>${s ? clock(s.t) : state === 'next' ? '' : 'missed'}</span></li>`;
  })}</ol>`;
}

let cache = { v: -1 };
export function calc() {
  if (cache.v === ver() && cache.ev === cfg.ev && Date.now() - cache.at < 60000) return cache.r; // refresh each minute: in-progress trips age into review
  const r = computeAll(live('scans'), live('adjustments'), rules(), now());
  r.review = r.review.filter(t => data.yatris.get(t.yid) && !data.yatris.get(t.yid).deleted); // unknown cards are listed separately
  cache = { v: ver(), ev: cfg.ev, r, at: Date.now() };
  return r;
}
export const yat = id => calc().byYatri.get(id);
export const countDay = (id, d = today()) => yat(id)?.byDay[d] || 0;

// ---- formatting ----
export const fmtTime = t => t ? new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '—';
export const fmtDT = t => t ? new Date(t).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—';
export const fmtDay = d => d ? new Date(d + 'T00:00:00').toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' }) : '';
export const ago = t => {
  if (!t) return 'never';
  const s = Math.round((Date.now() - t) / 1000);
  return s < 60 ? `${s}s ago` : s < 3600 ? `${Math.round(s / 60)} min ago` : s < 86400 ? `${Math.round(s / 3600)} h ago` : fmtDT(t);
};
export const initials = n => String(n || '?').trim().split(/\s+/).slice(0, 2).map(w => w[0]).join('').toUpperCase();
export const avatar = (y, cls = 'av') => y?.photo ? h`<span class="${cls}"><img src="${y.photo}" alt=""></span>` : h`<span class="${cls}">${initials(y?.name)}</span>`;
export const digits = p => String(p || '').replace(/\D/g, '');
export const waNum = p => { const d = digits(p); return d.length === 10 ? '91' + d : d; };
export const waLink = (p, text) => `https://wa.me/${waNum(p)}${text ? '?text=' + encodeURIComponent(text) : ''}`;
export const telLink = p => 'tel:' + String(p || '').replace(/[^\d+]/g, '');

export function toast(msg, ms = 2600) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('on');
  clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('on'), ms);
}
export function sheet(content) {
  const s = $('#sheet');
  if (content == null) { s.hidden = true; s.innerHTML = ''; return; }
  s.innerHTML = `<div class="panel">${str(content)}</div>`; s.hidden = false;
}

// ---- QR ----
export function qrSvg(text, ecc = 'Q') {
  const q = window.qrcode(0, ecc); q.addData(text); q.make();
  const n = q.getModuleCount(), m = 2; let d = '';
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (q.isDark(r, c)) d += `M${c + m} ${r + m}h1v1h-1z`;
  return raw(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n + 2 * m} ${n + 2 * m}" shape-rendering="crispEdges"><rect width="100%" height="100%" fill="#fff"/><path d="${d}" fill="#000"/></svg>`);
}
export const cardUrl = id => {
  const base = (ev()?.publicUrl || cfg.server || '').trim().replace(/\/+$/, '');
  return base ? `${base}/y/${id}` : `JYC:${id}`;
};
export const parseCard = text => {
  const t = String(text || '').trim();
  const m = t.match(/(?:\/y\/|^JYC:)([0-9A-Z]{8})(?:[/?#]|$)/i) || t.match(/^([0-9A-Z]{8})$/i);
  return m ? m[1].toUpperCase() : null;
};

// ---- files ----
export function shareFile(name, mime, text) {
  if (window.AndroidBridge?.share) return window.AndroidBridge.share(name, mime, text);
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: mime })); a.download = name;
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
export const pickFile = accept => new Promise(ok => {
  const i = document.createElement('input'); i.type = 'file'; i.accept = accept;
  i.onchange = () => ok(i.files[0] || null); i.click();
});
export const csv = rows => rows.map(r => r.map(v => { const s = String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; }).join(',')).join('\n');
export function parseCSV(text) {
  const rows = []; let row = [], f = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(f); f = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(f); rows.push(row); row = []; f = ''; }
    else f += c;
  }
  if (f || row.length) { row.push(f); rows.push(row); }
  return rows.filter(r => r.some(v => v.trim()));
}
export function printHTML(content) {
  $('#print').innerHTML = str(content);
  setTimeout(() => window.AndroidBridge?.print ? window.AndroidBridge.print('JYC Yatra') : window.print(), 300);
}

// ---- feedback ----
let actx;
export function beep(kind) {
  try {
    actx = actx || new (window.AudioContext || window.webkitAudioContext)();
    const seq = { ok: [[1320, .09]], done: [[988, .09], [1320, .09], [1760, .16]], warn: [[660, .1], [660, .1]], bad: [[220, .35]] }[kind] || [];
    let t = actx.currentTime;
    for (const [f, d] of seq) {
      const o = actx.createOscillator(), g = actx.createGain();
      o.type = kind === 'bad' ? 'square' : 'sine'; o.frequency.value = f;
      g.gain.setValueAtTime(.25, t); g.gain.exponentialRampToValueAtTime(.001, t + d);
      o.connect(g).connect(actx.destination); o.start(t); o.stop(t + d); t += d + .04;
    }
  } catch { /* audio is a nicety */ }
  const ms = { ok: 60, done: [80, 60, 80], warn: [60, 80, 60], bad: 400 }[kind];
  if (window.AndroidBridge?.vibrate) window.AndroidBridge.vibrate(Array.isArray(ms) ? 200 : ms); else navigator.vibrate?.(ms);
}
