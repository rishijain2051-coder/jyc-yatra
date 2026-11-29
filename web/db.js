// Local-first store: everything lives in memory + IndexedDB; the server is only a sync hub.
// Records changed on this device carry `_d: 1` until the server has them (store-and-forward).

export const COLLS = ['events', 'yatris', 'rooms', 'scans', 'adjustments', 'devices'];
export const data = Object.fromEntries(COLLS.map(c => [c, new Map()]));
export let cfg = {};
export const bus = new EventTarget();
let idb, version = 0;
export const ver = () => version;
const changed = () => { version++; bus.dispatchEvent(new Event('change')); };

const ALPHA = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'; // Crockford base32: no I L O U
export const uid = (n = 14) => Array.from(crypto.getRandomValues(new Uint8Array(n)), b => ALPHA[b & 31]).join('');
export const now = () => Math.round(Date.now() + (cfg.offset || 0)); // clock corrected against the server

const req = r => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
const tx = (store, mode = 'readonly') => idb.transaction(store, mode).objectStore(store);

export async function open() {
  const r = indexedDB.open('jyc-yatra', 1);
  r.onupgradeneeded = () => { for (const c of [...COLLS, 'kv']) r.result.createObjectStore(c, { keyPath: 'id' }); };
  idb = await req(r);
  for (const c of COLLS) for (const rec of await req(tx(c).getAll())) data[c].set(rec.id, rec);
  cfg = (await req(tx('kv').get('cfg')))?.v || {};
  if (!cfg.deviceId) { cfg.deviceId = 'D' + uid(9); await saveCfg(); }
  navigator.storage?.persist?.();
  changed();
}

export const saveCfg = (patch = {}) => { Object.assign(cfg, patch); changed(); return req(tx('kv', 'readwrite').put({ id: 'cfg', v: cfg })); };

function write(coll, recs) {
  const t = idb.transaction(coll, 'readwrite'), s = t.objectStore(coll);
  for (const r of recs) s.put(r);
  return new Promise((ok, no) => { t.oncomplete = ok; t.onerror = () => no(t.error); });
}

// Local edit. Scans are immutable; everything else is last-write-wins on updatedAt.
export function put(coll, rec) {
  const r = { ...rec, _d: 1 };
  if (coll !== 'scans') r.updatedAt = Math.max(now(), (data[coll].get(r.id)?.updatedAt || 0) + 1);
  data[coll].set(r.id, r);
  write(coll, [r]);
  changed();
  return r;
}
export const remove = (coll, id) => put(coll, { ...data[coll].get(id), deleted: true });

// Incoming record from the server or an imported file.
function merge(coll, rec, markDirty) {
  const cur = data[coll].get(rec.id);
  if (cur && (coll === 'scans' || (cur.updatedAt || 0) >= (rec.updatedAt || 0))) return false;
  const r = { ...rec }; delete r._d;
  if (markDirty && coll !== 'devices') r._d = 1;
  data[coll].set(r.id, r);
  return r;
}
function mergeAll(pull, markDirty) {
  let n = 0;
  for (const [coll, recs] of Object.entries(pull || {})) {
    if (!data[coll] || !Array.isArray(recs)) continue;
    const out = recs.map(r => r && typeof r.id === 'string' && merge(coll, r, markDirty)).filter(Boolean);
    if (out.length) { write(coll, out); n += out.length; }
  }
  if (n) changed();
  return n;
}

export const mergeIn = pull => mergeAll(pull, false);
let st;
export const scheduleSync = () => { clearTimeout(st); st = setTimeout(sync, 4000); };

export const pendingCount = () => COLLS.reduce((n, c) => { for (const r of data[c].values()) if (r._d) n++; return n; }, 0);
export const pendingScans = () => { let n = 0; for (const r of data.scans.values()) if (r._d) n++; return n; };

// ---------- network sync ----------
let syncing = null;
export const syncState = { ok: null, msg: '', at: 0 };

export async function api(path, body, { server = cfg.server, key = cfg.key, timeout = 25000 } = {}) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeout);
  try {
    const res = await fetch(server.replace(/\/+$/, '') + path, {
      method: body ? 'POST' : 'GET', signal: ctl.signal,
      headers: { Authorization: 'Bearer ' + key, ...(body && { 'Content-Type': 'application/json' }) },
      body: body && JSON.stringify(body),
    });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(j.error || 'Server error ' + res.status);
    return j;
  } catch (e) {
    throw new Error(e.name === 'AbortError' ? 'Timed out — weak network' : e.message === 'Failed to fetch' ? 'No connection to server' : e.message);
  } finally { clearTimeout(t); }
}

export function sync() {
  if (!cfg.server || !cfg.key) return Promise.resolve();
  if (!syncing) syncing = run().finally(() => { syncing = null; });
  return syncing;
  async function run() {
    try {
      for (let round = 0; round < 50; round++) {
        const push = {}, sent = [];
        let room = 1000;
        for (const c of COLLS) {
          if (c === 'devices') continue;
          for (const r of data[c].values()) {
            if (!r._d || room <= 0) continue;
            const { _d, ...clean } = r;
            (push[c] = push[c] || []).push(clean); sent.push([c, r.id, r.updatedAt]); room--;
          }
        }
        const t0 = Date.now();
        const res = await api('/api/sync', {
          cursor: cfg.cursor || 0, push,
          device: { id: cfg.deviceId, name: cfg.name || '', ev: cfg.ev || '', cp: cfg.cp || '', by: cfg.by || '', ver: APP_VERSION, pending: pendingCount(), now: Date.now() },
        });
        // Clear the dirty flag unless the record was edited again while we were talking.
        const cleared = {};
        for (const [c, id, u] of sent) {
          const r = data[c].get(id);
          if (r && r.updatedAt === u) { delete r._d; (cleared[c] = cleared[c] || []).push(r); }
        }
        for (const [c, recs] of Object.entries(cleared)) write(c, recs);
        mergeAll(res.pull, false);
        const rtt = Date.now() - t0;
        await saveCfg({ cursor: res.cursor, role: res.role || cfg.role, scannerKey: res.scannerKey || cfg.scannerKey || '', lan: res.lan || cfg.lan || [], offset: res.serverTime + rtt / 2 - Date.now(), lastSync: Date.now() });
        if (!res.more && !sent.length) break;
      }
      Object.assign(syncState, { ok: true, msg: 'Synced', at: Date.now() });
    } catch (e) {
      Object.assign(syncState, { ok: false, msg: e.message, at: Date.now() });
    }
    changed();
  }
}

export const APP_VERSION = '1.0.0';

// ---------- offline transfer via file (Quick Share / Bluetooth / WhatsApp) ----------
export function exportJSON(only) {
  const out = { app: 'jyc-yatra', v: 1, from: cfg.deviceId, name: cfg.name || '', at: Date.now(), data: {} };
  for (const c of COLLS) {
    if (only && !only.includes(c)) continue;
    out.data[c] = [...data[c].values()].map(({ _d, ...r }) => r);
  }
  return JSON.stringify(out);
}

export function importJSON(text) {
  const j = JSON.parse(text);
  if (j.app !== 'jyc-yatra' || !j.data) throw new Error('Not a JYC Yatra data file');
  delete j.data.devices;
  return mergeAll(j.data, true); // imported records get forwarded to the server on next sync
}

export async function wipe() {
  for (const c of [...COLLS, 'kv']) await req(tx(c, 'readwrite').clear());
  location.reload();
}
