// Run: node server/smoke.test.mjs — spawns server.js on a temp DB and exercises sync + /y/ pages.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jyc-'));
const PORT = 20000 + Math.floor(Math.random() * 20000);
const A = 'admin-test-key', S = 'scan-test-key';
const srv = spawn(process.execPath, [path.join(import.meta.dirname, 'server.js')], {
  env: { ...process.env, DATA_DIR: dir, PORT: String(PORT), ADMIN_KEY: A, SCANNER_KEY: S }, stdio: ['ignore', 'ignore', 'inherit'],
});
const base = `http://127.0.0.1:${PORT}`;
const api = async (key, p, body) => {
  const r = await fetch(base + p, { method: body ? 'POST' : 'GET', headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
  return { status: r.status, json: await r.json() };
};
const sync = async (key, dev, push = {}, cursor = 0) => {
  const r = await api(key, '/api/sync', { device: { id: dev, name: dev, ev: 'E1', now: Date.now() }, cursor, push });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  return r.json;
};

try {
  for (let i = 0; ; i++) { // wait for startup
    try { const r = await fetch(base + '/api/health'); if (r.ok) { assert.equal((await r.json()).ok, true); break; } } catch {}
    if (i > 100) throw new Error('server did not start');
    await new Promise(r => setTimeout(r, 100));
  }

  // auth
  assert.equal((await api('nope', '/api/whoami')).status, 401);
  const who = (await api(A, '/api/whoami')).json;
  assert.equal(who.role, 'admin'); assert.equal(who.scannerKey, S); assert.ok(Array.isArray(who.lan), 'admin gets LAN addresses');
  assert.equal((await api(S, '/api/whoami')).json.lan, undefined, 'scanner gets no LAN list');
  assert.deepEqual((await api(S, '/api/whoami')).json, { role: 'scanner' });
  assert.equal((await api(A, '/api/sync', { device: { id: 'A1' }, push: { foo: [] } })).status, 400, 'unknown collection');

  // admin pushes event + yatris + rooms (+1600 filler rooms to exercise paging)
  const now = Date.now(), min = m => now + m * 60000;
  const ev = { id: 'E1', name: 'Palitana Yatra 2026', helpline: '+91 98290 11111', rules: { route: ['C1', 'C2', 'C1'] }, updatedAt: 1000 };
  const y1 = { id: 'AB12CD34', ev: 'E1', no: 101, name: 'Ramesh Jain', city: 'Jodhpur', bloodGroup: 'B+', medical: 'Diabetic',
    emergencyName: 'Sunita Jain', emergencyRelation: 'Wife', emergencyPhone: '98290 22222', roomId: 'R1', updatedAt: 2000 };
  const y2 = { id: 'XY98ZW76', ev: 'E1', no: 102, name: '<script>alert(1)</script>', updatedAt: 2000 };
  const rooms = [{ id: 'R1', ev: 'E1', building: 'Mahavir Bhawan', number: '7719', updatedAt: 1000 },
    ...Array.from({ length: 1600 }, (_, i) => ({ id: 'F' + i, ev: 'E1', building: 'Filler', number: String(i), updatedAt: 1 }))];
  let r = await sync(A, 'A1', { events: [ev], yatris: [y1, y2], rooms });
  assert.equal(r.accepted, 1604); assert.equal(r.rejected, 0); assert.equal(r.role, 'admin'); assert.equal(r.scannerKey, S);

  // scanner pulls everything in pages; never sees devices or the scanner key
  const got = { events: 0, yatris: 0, rooms: 0 }; let cursor = 0, pages = 0;
  do {
    r = await sync(S, 'S1', {}, cursor); pages++;
    assert.equal(r.devices, undefined); assert.equal(r.pull.devices, undefined); assert.equal(r.scannerKey, undefined);
    for (const k in got) got[k] += r.pull[k]?.length || 0;
    assert.ok(r.cursor > cursor); cursor = r.cursor;
  } while (r.more);
  assert.equal(pages, 2); assert.deepEqual(got, { events: 1, yatris: 2, rooms: 1601 });
  r = await sync(S, 'S1', {}, cursor);
  assert.deepEqual(r.pull, {}); assert.ok(r.cursor > cursor, 'cursor advances past filtered device rows');

  // scanner pushes scans (one full C1-C2-C1 trip for y1); re-push is idempotent
  const scans = [['s1', 'C1', -30], ['s2', 'C2', -20], ['s3', 'C1', -10]].map(([id, cp, m]) => ({ id, ev: 'E1', yid: y1.id, cp, t: min(m), dev: 'S1', by: 'vol' }));
  r = await sync(S, 'S1', { scans }); assert.equal(r.accepted, 3); assert.equal(r.rejected, 0);
  r = await sync(S, 'S1', { scans }); assert.equal(r.accepted, 0); assert.equal(r.rejected, 0);

  // scanner may not push yatris or non-void adjustments
  r = await sync(S, 'S1', { yatris: [{ ...y1, name: 'Hacked', updatedAt: 9e12 }] }); assert.equal(r.accepted, 0); assert.equal(r.rejected, 1);
  r = await sync(S, 'S1', { adjustments: [{ id: 'm1', ev: 'E1', kind: 'manual', yid: y1.id, delta: 5, updatedAt: 1 }] }); assert.equal(r.rejected, 1);

  // voidScan: another device's scan → rejected; own scan (even in the same push) → accepted
  r = await sync(S, 'S2', { scans: [{ id: 'x1', ev: 'E1', yid: y2.id, cp: 'C1', t: min(-5), dev: 'S2' }] }); assert.equal(r.accepted, 1);
  const vs = (id, scanId) => ({ id, ev: 'E1', kind: 'voidScan', scanId, reason: 'mistake', by: 'vol', t: now, updatedAt: now });
  r = await sync(S, 'S1', { adjustments: [vs('v1', 'x1')] }); assert.equal(r.accepted, 0); assert.equal(r.rejected, 1);
  r = await sync(S, 'S1', { adjustments: [vs('v2', 'o1')], scans: [{ id: 'o1', ev: 'E1', yid: y2.id, cp: 'C2', t: min(-4), dev: 'S1' }] });
  assert.equal(r.accepted, 2); assert.equal(r.rejected, 0);

  // scanners only pull scans from the last 48h; admins pull all
  r = await sync(A, 'A1', { scans: [{ id: 'old1', ev: 'E1', yid: y2.id, cp: 'C1', t: now - 49 * 3600e3, dev: 'A1' }] }, cursor);
  assert.ok(r.pull.scans.some(s => s.id === 'old1'));
  r = await sync(S, 'S1', {}, cursor);
  assert.ok(r.pull.scans.length === 5 && !r.pull.scans.some(s => s.id === 'old1')); assert.ok(r.cursor > cursor);

  // last write wins
  r = await sync(A, 'A1', { yatris: [{ ...y1, name: 'Old Name', updatedAt: 500 }] }); assert.equal(r.accepted, 0);
  r = await sync(A, 'A1', { yatris: [{ ...y1, name: 'Ramesh Kumar Jain', updatedAt: 3000 }] }); assert.equal(r.accepted, 1);

  // public profile
  let res = await fetch(`${base}/y/${y1.id}`), html = await res.text();
  assert.equal(res.status, 200); assert.match(res.headers.get('content-type'), /text\/html/);
  assert.ok(html.includes('Ramesh Kumar Jain') && !html.includes('Old Name') && !html.includes('Hacked'));
  assert.ok(html.includes('Mahavir Bhawan') && !html.includes('7719'), 'building shown, room number hidden');
  assert.ok(html.includes('href="https://wa.me/919829022222"') && html.includes('href="tel:9829022222"'));
  assert.ok(html.includes('id="total">1<'), 'one yatra counted');
  assert.ok(html.includes('Created by Draveta Technologies'));
  assert.equal((await fetch(`${base}/Y/${y1.id.toLowerCase()}`)).status, 200, 'case-insensitive');
  html = await (await fetch(`${base}/y/${y2.id}`)).text();
  assert.ok(html.includes('&lt;script&gt;') && !html.includes('<script>'), 'escaped');
  res = await fetch(`${base}/y/ZZZZ9999`);
  assert.equal(res.status, 404); assert.ok((await res.text()).includes('Card not recognised'));

  // static files + traversal
  res = await fetch(`${base}/engine.js`); assert.equal(res.status, 200); assert.match(res.headers.get('content-type'), /javascript/);
  assert.equal((await fetch(`${base}/..%5cserver%5cserver.js`)).status, 404);
  assert.equal((await fetch(`${base}/nope.html`)).status, 404);
  console.log('smoke ok');
} finally {
  if (srv.exitCode === null) { srv.kill(); await new Promise(r => srv.once('exit', r)); }
  try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); } catch {}
}
