// JYC Yatra sync server. Zero dependencies: node:http + node:sqlite. Run: node server/server.js
import http from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import zlib from 'node:zlib';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { computeAll, countIn, dayKey } from '../web/engine.js';

const PORT = Number(process.env.PORT) || 8080;
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(import.meta.dirname, 'data'));
const WEB = path.resolve(import.meta.dirname, '../web');
const LIMIT = 20 * 1024 * 1024, MAX_RECORD = 300 * 1024, MAX_RECORDS = 3000, PAGE = 1500;
const COLLS = ['scans', 'events', 'yatris', 'rooms', 'adjustments']; // scans first: voidScan checks need them
const ID = /^[A-Za-z0-9_-]{1,40}$/;

// ---------- database ----------
fs.mkdirSync(DATA_DIR, { recursive: true });
const db = new DatabaseSync(path.join(DATA_DIR, 'jyc.db'));
db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL;
CREATE TABLE IF NOT EXISTS records(coll TEXT, id TEXT, seq INTEGER, ref TEXT, t INTEGER, data TEXT, PRIMARY KEY(coll,id));
CREATE INDEX IF NOT EXISTS records_seq ON records(seq);
CREATE INDEX IF NOT EXISTS records_ref ON records(coll, ref);
CREATE TABLE IF NOT EXISTS meta(k TEXT PRIMARY KEY, v TEXT);`);
const q = {
  meta: db.prepare('SELECT v FROM meta WHERE k=?'),
  setMeta: db.prepare('INSERT INTO meta(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v'),
  get: db.prepare('SELECT data FROM records WHERE coll=? AND id=?'),
  nocase: db.prepare("SELECT data FROM records WHERE coll='yatris' AND id=? COLLATE NOCASE LIMIT 1"),
  byRef: db.prepare('SELECT data FROM records WHERE coll=? AND ref=?'),
  since: db.prepare('SELECT coll, seq, t, data FROM records WHERE seq>? ORDER BY seq LIMIT ' + PAGE),
  put: db.prepare(`INSERT INTO records(coll,id,seq,ref,t,data) VALUES(?,?,?,?,?,?)
    ON CONFLICT(coll,id) DO UPDATE SET seq=excluded.seq, ref=excluded.ref, t=excluded.t, data=excluded.data`),
};
const get = (coll, id) => { const r = q.get.get(coll, String(id)); return r ? JSON.parse(r.data) : null; };

// ---------- auth ----------
const ALPHA = 'abcdefghjkmnpqrstuvwxyz23456789';
const randKey = () => Array.from({ length: 10 }, () => ALPHA[crypto.randomInt(ALPHA.length)]).join('');
const storedKey = k => q.meta.get(k)?.v ?? (q.setMeta.run(k, randKey()), q.meta.get(k).v);
const KEYS = { admin: process.env.ADMIN_KEY || storedKey('adminKey'), scanner: process.env.SCANNER_KEY || storedKey('scannerKey') };
const same = (a, b) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && crypto.timingSafeEqual(x, y); };
const roleOf = req => {
  const key = /^Bearer\s+(.+)$/i.exec(req.headers.authorization || '')?.[1].trim() || '';
  return !key ? null : same(key, KEYS.admin) ? 'admin' : same(key, KEYS.scanner) ? 'scanner' : null;
};
// Network addresses phones can reach; the admin app uses them for setup codes when it is on localhost.
const lanUrls = () => Object.values(os.networkInterfaces()).flat().filter(i => i.family === 'IPv4' && !i.internal).map(i => `http://${i.address}:${PORT}`);
const whoami = role => (role === 'admin' ? { role, scannerKey: KEYS.scanner, lan: lanUrls() } : { role });

// ---------- http helpers ----------
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Authorization, Content-Type', 'Access-Control-Allow-Methods': 'GET,POST,OPTIONS' };
const fail = (status, msg) => { throw Object.assign(new Error(msg), { status }); };
function send(req, res, status, body, type = 'application/json; charset=utf-8', extra = {}) {
  let buf = Buffer.isBuffer(body) ? body : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
  const h = { ...CORS, 'Content-Type': type, 'Cache-Control': 'no-cache', ...extra };
  if (buf.length > 1024 && /\bgzip\b/.test(req.headers['accept-encoding'] || '') && !/png|woff2|icon/.test(type)) {
    buf = zlib.gzipSync(buf); h['Content-Encoding'] = 'gzip'; h.Vary = 'Accept-Encoding';
  }
  h['Content-Length'] = buf.length;
  res.writeHead(status, h);
  res.end(req.method === 'HEAD' ? undefined : buf);
}
const readBody = req => new Promise((resolve, reject) => {
  const chunks = []; let size = 0;
  req.on('data', c => { size += c.length; if (size <= LIMIT) chunks.push(c); });
  req.on('end', () => (size > LIMIT ? reject(Object.assign(new Error('body too large'), { status: 413 })) : resolve(Buffer.concat(chunks).toString('utf8'))));
  req.on('error', reject);
});

// ---------- sync ----------
function sync(role, body) {
  const dev = body?.device, push = body?.push ?? {};
  if (!dev || typeof dev.id !== 'string' || !ID.test(dev.id)) fail(400, 'device.id required');
  if (typeof push !== 'object' || Array.isArray(push)) fail(400, 'push must be an object');
  let total = 0;
  for (const [c, list] of Object.entries(push)) {
    if (!COLLS.includes(c)) fail(400, 'unknown collection: ' + c);
    if (!Array.isArray(list)) fail(400, c + ' must be an array');
    total += list.length;
  }
  if (total > MAX_RECORDS) fail(400, `too many records (max ${MAX_RECORDS})`);
  const cursor = Math.max(0, Math.floor(Number(body.cursor) || 0));
  const now = Date.now();
  let accepted = 0, rejected = 0;

  db.exec('BEGIN IMMEDIATE');
  try {
    let seq = Number(q.meta.get('seq')?.v || 0);
    const write = (coll, r, json, ref, t) => q.put.run(coll, r.id, ++seq, ref == null ? null : String(ref), Number.isFinite(t) ? t : null, json);
    // A scanner may void only scans its own device made.
    const ownVoid = a => a?.kind === 'voidScan' && get('scans', a.scanId)?.dev === dev.id;
    for (const c of COLLS) for (const r of push[c] || []) {
      const json = r && typeof r === 'object' && !Array.isArray(r) && typeof r.id === 'string' && ID.test(r.id) ? JSON.stringify(r) : null;
      if (!json || Buffer.byteLength(json) > MAX_RECORD) { rejected++; continue; }
      if (c === 'scans') { // immutable: insert-or-ignore
        if (!Number.isFinite(r.t)) { rejected++; continue; }
        if (!get('scans', r.id)) { write(c, r, json, r.yid, r.t); accepted++; }
        continue;
      }
      const old = get(c, r.id);
      if (role !== 'admin' && !(c === 'adjustments' && ownVoid(r) && (!old || ownVoid(old)))) { rejected++; continue; }
      if (old && !((Number(r.updatedAt) || 0) > (Number(old.updatedAt) || 0))) continue; // last write wins
      const ref = c === 'adjustments' ? r.yid || get('scans', r.scanId)?.yid : r.ev;
      write(c, r, json, ref, Number(r.updatedAt));
      accepted++;
    }
    const s = v => (v == null ? null : String(v).slice(0, 200));
    const d = { id: dev.id, name: s(dev.name), role, ev: s(dev.ev), cp: s(dev.cp), by: s(dev.by), ver: s(dev.ver),
      pending: Number(dev.pending) || 0, lastSeen: now, skew: Number.isFinite(dev.now) ? now - dev.now : null, updatedAt: now };
    write('devices', d, JSON.stringify(d), d.ev, now);
    q.setMeta.run('seq', String(seq));
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }

  const rows = q.since.all(cursor), groups = {};
  for (const r of rows) {
    if (role === 'scanner' && (r.coll === 'devices' || (r.coll === 'scans' && r.t < now - 48 * 3600e3))) continue;
    (groups[r.coll] ||= []).push(r.data);
  }
  // Splice stored JSON as-is instead of parse + re-stringify (photos make rows big).
  const head = JSON.stringify({ ...whoami(role), serverTime: now, cursor: rows.length ? rows[rows.length - 1].seq : cursor,
    more: rows.length === PAGE, accepted, rejected });
  const pull = Object.entries(groups).map(([c, a]) => `${JSON.stringify(c)}:[${a.join(',')}]`).join(',');
  return `${head.slice(0, -1)},"pull":{${pull}}}`;
}

// ---------- public profile: /y/:id ----------
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const telNo = v => String(v ?? '').replace(/[^\d+]/g, '');
const waNo = v => { const d = String(v ?? '').replace(/\D/g, ''); return d.length === 10 ? '91' + d : d; };
const L = (en, hi) => `${en}<span class="hi" lang="hi">${hi}</span>`;
const CSS = `:root{--m:#7A1E12;--s:#C2410C;--bg:#FBF7F2;--t:#1C1410;--mu:#6B5A50}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--t);font:16px/1.45 system-ui,-apple-system,"Segoe UI",Roboto,"Noto Sans Devanagari",sans-serif}
header{background:var(--m);color:#fff;padding:14px 16px}header b{display:block;font-size:20px}header span{font-size:14px;opacity:.9}
main{max-width:480px;margin:0 auto;padding:16px}
.card{background:#fff;border-radius:14px;padding:16px;margin-bottom:14px;box-shadow:0 1px 3px rgba(28,20,16,.12)}
.who{display:flex;gap:14px;align-items:center}.who img{width:96px;height:96px;object-fit:cover;border-radius:12px;border:3px solid var(--s)}
h1{margin:0;font-size:24px;line-height:1.2;color:var(--m)}h2{margin:0 0 8px;font-size:17px;color:var(--m)}
.hi{display:block;font-size:.85em;font-weight:400;color:var(--mu)}
dl{margin:12px 0 0;display:grid;grid-template-columns:auto 1fr;gap:8px 14px}dt{font-size:14px;color:var(--mu)}dd{margin:0;font-weight:600}
.hn{margin:2px 0 0;font-size:19px;font-weight:700}.blood{font-size:22px;color:var(--s)}.med{background:#FFF4ED;border:1px solid #F6CDB4}.med p{margin:0;white-space:pre-wrap;font-weight:600}
.btn{display:block;text-align:center;text-decoration:none;color:#fff;background:var(--s);border-radius:12px;padding:14px;font-size:18px;font-weight:700;margin-top:10px}
.btn small{display:block;font-weight:400;font-size:14px}.wa{background:#1F7A3D}.alt{background:var(--m)}
.big{font-size:19px;font-weight:700;margin:0}.lead{color:var(--mu);margin:0 0 14px}
.stats{display:flex;gap:10px;text-align:center}.stats div{flex:1}.stats b{display:block;font-size:30px;color:var(--m)}
footer{text-align:center;font-size:13px;color:var(--mu);padding:8px 16px 24px}`;
const page = (req, res, status, title, evName, body) => send(req, res, status,
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><title>${esc(title)} · JYC Jodhpur</title><style>${CSS}</style></head><body>
<header><b>JYC Jodhpur</b><span>${esc(evName)}</span></header><main>${body}</main>
<footer>Created by Draveta Technologies</footer></body></html>`, 'text/html; charset=utf-8',
  { 'Cache-Control': 'no-store', 'Content-Security-Policy': "default-src 'none'; img-src data:; style-src 'unsafe-inline'", 'Referrer-Policy': 'no-referrer' });

function profile(req, res, rawId) {
  let id = ''; try { id = decodeURIComponent(rawId); } catch {}
  const row = ID.test(id) && (q.get.get('yatris', id) || q.nocase.get(id)); // NOCASE lookup scans the yatris table; fine for thousands of yatris
  const y = row ? JSON.parse(row.data) : null;
  if (!y || y.deleted) return page(req, res, 404, 'Card not recognised', '', `<div class="card"><h1>${L('Card not recognised', 'कार्ड पहचाना नहीं गया')}</h1>
<p>This ID card is not in our records. Please contact the JYC Jodhpur organisers.</p><p lang="hi">यह पहचान पत्र हमारे रिकॉर्ड में नहीं है। कृपया JYC जोधपुर आयोजकों से संपर्क करें।</p></div>`);
  const ev = get('events', y.ev) || {};
  const room = y.roomId ? get('rooms', y.roomId) : null;
  const scans = q.byRef.all('scans', y.id).map(r => JSON.parse(r.data));
  const adjs = q.byRef.all('adjustments', y.id).map(r => JSON.parse(r.data));
  const { byYatri, rules } = computeAll(scans, adjs, ev.rules || {});
  const st = byYatri.get(y.id), today = dayKey(Date.now(), rules.tzOffsetMinutes);
  const field = (en, hi, v, cls = '') => (v ? `<dt>${L(en, hi)}</dt><dd class="${cls}">${esc(v)}</dd>` : '');
  const photo = /^data:image\/(png|jpe?g|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(y.photo || '') ? `<img src="${esc(y.photo)}" alt="">` : '';
  const helpline = n => (n ? `<a class="btn alt" href="tel:${esc(telNo(n))}">Organiser helpline · आयोजक हेल्पलाइन<small>${esc(n)}</small></a>` : '');
  page(req, res, 200, y.name || 'Yatri', [ev.name, ev.nameHi].filter(Boolean).join(' · '), `<div class="card"><div class="who">${photo}<div><h1>${esc(y.name)}</h1>${y.nameHi ? `<p class="hn" lang="hi">${esc(y.nameHi)}</p>` : ''}</div></div><dl>
${field('Yatri No.', 'यात्री क्रमांक', y.no)}${field('City', 'शहर', y.city)}${field('Blood group', 'रक्त समूह', y.bloodGroup, 'blood')}
${room && !room.deleted ? field('Staying at', 'ठहरने का स्थान', room.building) : ''}</dl></div>
${y.medical ? `<div class="card med"><h2>${L('Medical notes (for emergencies)', 'चिकित्सा जानकारी (आपात स्थिति के लिए)')}</h2><p>${esc(y.medical)}</p></div>` : ''}
<div class="card"><h2>${L('Emergency contact', 'आपातकालीन संपर्क')}</h2>
<p class="lead">If you have found this yatri, please call their family or the helpline.<br><span lang="hi">यह यात्री मिलने पर कृपया परिवार या हेल्पलाइन पर कॉल करें।</span></p>
${y.emergencyName ? `<p class="big">${esc(y.emergencyName)}${y.emergencyRelation ? ` <small>(${esc(y.emergencyRelation)})</small>` : ''}</p>` : ''}
${y.emergencyPhone ? `<a class="btn" href="tel:${esc(telNo(y.emergencyPhone))}">Call · कॉल करें<small>${esc(y.emergencyPhone)}</small></a>
<a class="btn wa" href="https://wa.me/${esc(waNo(y.emergencyPhone))}">WhatsApp · व्हाट्सऐप</a>` : ''}
${helpline(ev.helpline)}${helpline(ev.helpline2)}</div>
<div class="card stats"><div><b id="today">${countIn(st, today, today)}</b>${L('Yatras today', 'आज की यात्राएँ')}</div><div><b id="total">${st?.total || 0}</b>${L('Total yatras', 'कुल यात्राएँ')}</div></div>`);
}

// ---------- static files ----------
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.webmanifest': 'application/manifest+json',
  '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.woff2': 'font/woff2' };
function serveStatic(req, res, pathname) {
  let rel = ''; try { rel = decodeURIComponent(pathname); } catch {}
  if (rel.endsWith('/')) rel += 'index.html';
  const file = path.resolve(WEB, '.' + rel);
  if (!rel || rel.includes('\0') || !file.startsWith(WEB + path.sep)) return send(req, res, 404, { error: 'not found' });
  fs.readFile(file, (err, buf) => (err ? send(req, res, 404, { error: 'not found' })
    : send(req, res, 200, buf, MIME[path.extname(file).toLowerCase()] || 'application/octet-stream')));
}

// ---------- router ----------
const server = http.createServer(async (req, res) => {
  try {
    const { pathname } = new URL(req.url, 'http://x');
    const read = req.method === 'GET' || req.method === 'HEAD';
    if (req.method === 'OPTIONS') { res.writeHead(204, { ...CORS, 'Access-Control-Max-Age': '86400' }); return res.end(); }
    if (pathname === '/api/health') return send(req, res, 200, { ok: true, time: Date.now() });
    if (pathname.startsWith('/api/')) {
      const role = roleOf(req);
      if (!role) return send(req, res, 401, { error: 'unauthorized' });
      if (pathname === '/api/whoami' && read) return send(req, res, 200, whoami(role));
      if (pathname === '/api/sync' && req.method === 'POST') {
        let body; try { body = JSON.parse(await readBody(req)); } catch (e) { fail(e.status || 400, e.status ? e.message : 'invalid JSON'); }
        return send(req, res, 200, sync(role, body));
      }
      return send(req, res, 404, { error: 'not found' });
    }
    const m = /^\/y\/([^/]+)\/?$/i.exec(pathname);
    if (m && read) return profile(req, res, m[1]);
    if (read) return serveStatic(req, res, pathname);
    send(req, res, 405, { error: 'method not allowed' });
  } catch (e) {
    if (!e.status) console.error(e);
    if (!res.headersSent) send(req, res, e.status || 500, { error: e.status ? e.message : 'server error' });
  }
});
server.listen(PORT, '0.0.0.0', () => {
  const ips = Object.values(os.networkInterfaces()).flat().filter(i => i.family === 'IPv4' && !i.internal).map(i => i.address);
  console.log(`\nJYC Yatra server running (data: ${DATA_DIR})`);
  for (const ip of ['localhost', ...ips]) console.log(`  http://${ip}:${PORT}`);
  console.log(`\n  ADMIN KEY:   ${process.env.ADMIN_KEY ? '(from ADMIN_KEY env)' : KEYS.admin}`);
  console.log(`  SCANNER KEY: ${process.env.SCANNER_KEY ? '(from SCANNER_KEY env)' : KEYS.scanner}\n`);
});
process.on('SIGINT', () => { db.close(); process.exit(0); });
process.on('SIGTERM', () => { db.close(); process.exit(0); });
