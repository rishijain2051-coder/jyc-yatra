// Super Admin screens: dashboard, yatris, stay/rooms, review, reports, roll call, ID cards, trips, devices.
import * as db from './db.js';
import { data, cfg, put, remove, now, uid } from './db.js';
import { countIn, dayKey, DEFAULT_RULES } from './engine.js';
import {
  h, raw, str, esc, L, ic, $, ev, rules, cps, cpName, cpHi, isHindi, live, today, roomOf, roomLabel, stopLabel, calc, yat, countDay,
  avatar, routeLine, fmtTime, fmtDT, fmtDay, ago, waLink, telLink, toast, sheet, qrSvg, cardUrl, shareFile, pickFile, csv, parseCSV, printHTML, yname,
} from './ui.js';
import { syncCard } from './scan.js';

export const ui = { period: 'today', periodDay: '', q: '', filter: 'all', from: '', to: '', rcCp: '', rcSince: '', rcBuilding: '', cardsQ: '', roomQ: '' };
const yatris = () => live('yatris').sort((a, b) => (Number(a.no) || 1e9) - (Number(b.no) || 1e9) || a.name.localeCompare(b.name));
const rooms = () => live('rooms').sort((a, b) => (a.building || '').localeCompare(b.building || '') || String(a.number).localeCompare(String(b.number), undefined, { numeric: true }));
const occupants = roomId => live('yatris').filter(y => y.roomId === roomId);
const match = (y, q) => !q || [y.name, y.nameHi, y.no, y.phone, y.city, y.group].some(v => String(v || '').toLowerCase().includes(q.toLowerCase()));
const statusTag = t => raw(`<span class="tag ${{ ok: 'ok', auto: 'ok', credited: 'ok', partial: 'warn', void: 'bad', open: '' }[t.status]}">${{ ok: 'Counted', auto: 'Auto-counted', credited: 'Approved', partial: 'Needs review', void: 'Rejected', open: 'In progress' }[t.status]}</span>`);
const stopsChips = t => routeLine(t.stops, null, t.status === 'open');

// ---------- dashboard ----------
// Sections the Super Admin can show, hide and reorder (saved per device). Rankings only when the trip allows them.
const DASH = [['attention', 'Needs your attention'], ['numbers', 'Key numbers'], ['checkpoints', 'Checkpoints'], ['chart', 'Yatras over time'],
  ['missed', 'Where scans are missed'], ['stay', 'Stay'], ['topperiod', 'Most yatras in the period', 1], ['toptrip', 'Most yatras this trip', 1]];
export function dashSections() {
  const all = DASH.filter(d => !d[2] || ev()?.leaderboard).map(d => d[0]);
  const saved = (cfg.dash?.order || []).filter(k => all.includes(k));
  return { order: [...saved, ...all.filter(k => !saved.includes(k))], hidden: new Set(cfg.dash?.hidden || []) };
}
const dashLabel = k => DASH.find(d => d[0] === k)?.[1] || k;
function period() {
  const t = today(), e = ev(), tz = rules().tzOffsetMinutes;
  if (ui.period === 'yesterday') { const d = dayKey(now() - 864e5, tz); return { from: d, to: d, day: d, label: 'yesterday' }; }
  if (ui.period === 'trip') return { from: e?.start || '', to: e?.end && e.end < t ? e.end : t, label: 'this trip' };
  if (ui.period === 'day' && ui.periodDay) return { from: ui.periodDay, to: ui.periodDay, day: ui.periodDay, label: 'on ' + fmtDay(ui.periodDay) };
  return { from: t, to: t, day: t, label: 'today' };
}
const hourLabel = hr => `${hr % 12 || 12}${hr < 12 ? 'am' : 'pm'}`;
const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;

export function home() {
  const e = ev(), c = calc(), P = period(), R = rules(), tz = R.tzOffsetMinutes;
  const ys = live('yatris'), known = new Set(ys.map(y => y.id));
  const inP = d => (!P.from || d >= P.from) && d <= P.to;
  const scans = live('scans').filter(s => inP(dayKey(s.t, tz)));
  const done = ys.reduce((n, y) => n + countIn(yat(y.id), P.from, P.to), 0);
  const walkers = new Set(scans.filter(s => known.has(s.yid)).map(s => s.yid)).size;
  const last = scans.reduce((m, s) => (s.t > m.t ? s : m), { t: 0 });
  const devs = [...data.devices.values()].filter(x => x.ev === cfg.ev && x.cp); // any phone marking at a checkpoint, the Super Admin's included
  const trips = [...c.byYatri.values()].flatMap(y => y.trips).filter(t => inP(t.day) && known.has(t.yid));
  const phone = cp => {
    const ds = devs.filter(x => x.cp === cp.id), seen = ds.reduce((m, x) => Math.max(m, x.lastSeen || 0), 0);
    return { ds, seen, pend: ds.reduce((n, x) => n + (x.pending || 0), 0), state: !ds.length ? 'none' : Date.now() - seen < 10 * 60000 ? 'live' : 'late' };
  };

  // Busiest hour (one day) or best day (longer periods)
  const counted = trips.filter(t => t.counted);
  let peak = '—';
  if (P.day) {
    const hrs = Array(24).fill(0); counted.forEach(t => hrs[new Date(t.end).getHours()]++);
    const m = Math.max(...hrs); if (m) { const hr = hrs.indexOf(m); peak = `${hourLabel(hr)}–${hourLabel((hr + 1) % 24)}`; }
  } else {
    const days = {}; counted.forEach(t => { days[t.day] = (days[t.day] || 0) + 1; });
    const best = Object.entries(days).sort((a, b) => b[1] - a[1])[0]; if (best) peak = fmtDay(best[0]);
  }

  const sections = {
    attention() {
      const items = [];
      const rv = c.review.length;
      if (rv) items.push(['warn', `${plural(rv, 'trip')} ${rv === 1 ? 'is' : 'are'} waiting for your review. They don't count until you approve them.`, '#/review', 'Review']);
      const unknown = new Set(scans.filter(s => !known.has(s.yid)).map(s => s.yid)).size;
      if (unknown) items.push(['warn', `${plural(unknown, 'unknown card')} scanned ${P.label}.`, '#/review', 'See cards']);
      for (const cp of cps().filter(x => R.route.includes(x.id))) {
        const ph = phone(cp);
        if (ph.state === 'none' && scans.length) items.push(['warn', `No phone has synced from ${cp.name} yet.`, '#/devices', 'Set up']);
        if (ph.state === 'late') items.push(['warn', `${cp.name} phone last synced ${ago(ph.seen)}${ph.pend ? `, with ${plural(ph.pend, 'scan')} still on the phone` : ''}.`, '#/devices', 'Devices']);
      }
      if (trips.length >= 3) R.route.forEach((_, i) => {
        const m = trips.filter(t => t.missed.includes(i)).length;
        if (m / trips.length >= 0.3) items.push(['warn', `${stopLabel(i)} missed ${m} of ${trips.length} trips ${P.label}. Check that volunteer or phone.`, '#/devices', 'Devices']);
      });
      const noHi = ys.filter(y => !isHindi(y.nameHi)).length;
      if (noHi) items.push(['warn', `${plural(noHi, 'yatri')} still ${noHi === 1 ? 'needs' : 'need'} a Hindi name.`, '#/yatris', 'Fix', 'nohi']);
      const noRoom = rooms().length ? ys.filter(y => !y.roomId && y.status !== 'withdrawn').length : 0;
      if (noRoom) items.push(['info', `${plural(noRoom, 'yatri')} ${noRoom === 1 ? 'has' : 'have'} no room yet.`, '#/rooms', 'Stay']);
      if (!items.length) items.push(['ok', 'Nothing needs your attention right now']);
      return h`<h2>Needs your attention</h2><div class="list">${items.map(([tone, text, href, cta, filter]) => h`<div class="item attn ${tone}">
        <span class="ico">${ic(tone === 'ok' ? 'check' : tone === 'info' ? 'bed' : 'alert')}</span><div class="grow">${text}</div>
        ${href ? h`<a class="btn sm" href="${href}" ${filter ? raw(`data-act="gofilter" data-k="${filter}"`) : ''}>${cta}</a>` : ''}</div>`)}</div>`;
    },
    numbers() {
      return h`<h2>Key numbers <span class="muted small">${P.label}</span></h2>
      ${summary([[done, `Yatras completed ${P.label}`], [walkers, 'Yatris who walked'], [scans.length, 'Scans recorded'], [peak, P.day ? 'Busiest hour' : 'Busiest day']])}`;
    },
    checkpoints() {
      return h`<h2>Checkpoints <span class="muted small">${P.label}</span></h2><div class="list">${cps().map(cp => {
        const ss = scans.filter(s => s.cp === cp.id), lt = ss.reduce((m, s) => Math.max(m, s.t), 0), ph = phone(cp);
        const pill = { live: ['live', 'Phone live'], late: ['late', 'Phone late'], none: ['none', 'No phone'] }[ph.state];
        return h`<div class="item"><div class="grow">
          <div class="row between" style="gap:8px"><div class="t">${cp.name}${cp.place ? h` <span class="muted small">${cp.place}</span>` : ''}</div><span class="pill ${pill[0]}">${pill[1]}</span></div>
          <div class="facts"><span><b>${ss.length}</b> ${ss.length === 1 ? 'scan' : 'scans'}</span><span>Last scan <b>${lt ? fmtTime(lt) : 'none'}</b></span>
            <span>${ph.ds.length ? `${ph.ds.map(x => x.name || x.by || 'Phone').join(', ')} synced ${ago(ph.seen)}${ph.pend ? `, ${ph.pend} waiting` : ''}` : 'Set up a phone under Devices'}</span></div></div></div>`;
      })}</div>`;
    },
    chart() {
      let bars, title;
      if (P.day) {
        const hrs = Array(24).fill(0); counted.forEach(t => hrs[new Date(t.end).getHours()]++);
        const first = Math.min(5, ...hrs.map((v, i) => (v ? i : 24))), lastH = Math.max(first + 11, ...hrs.map((v, i) => (v ? i : 0)));
        bars = hrs.slice(first, lastH + 1).map((v, i) => [v, hourLabel(first + i)]); title = `Yatras completed per hour, ${P.label}`;
      } else {
        const days = []; for (let d = new Date((P.from || P.to) + 'T00:00:00Z'); d <= new Date(P.to + 'T00:00:00Z') && days.length < 31; d.setUTCDate(d.getUTCDate() + 1)) days.push(d.toISOString().slice(0, 10));
        bars = days.map(dd => [counted.filter(t => t.day === dd).length, dd.slice(8)]); title = 'Yatras completed per day';
      }
      const max = Math.max(1, ...bars.map(b => b[0])), peakAt = bars.findIndex(b => b[0] === max && max > 0);
      return h`<h2>${title}</h2><div class="card">${counted.length ? h`
        <div class="bars">${bars.map(([v], i) => h`<div class="${!v ? 'zero' : i === peakAt ? 'peak' : ''}" style="height:${(v / max) * 100}%">${v ? h`<span>${v}</span>` : ''}</div>`)}</div>
        <div class="bars-x">${bars.map(([, l], i) => h`<span>${bars.length > 14 && i % 2 ? '' : l}</span>`)}</div>
        <p class="muted small" style="margin:10px 0 0">${P.day ? 'Busiest hour' : 'Busiest day'}: <b class="ink">${peak}</b></p>` : h`<p class="muted" style="margin:0">No completed yatras ${P.label} yet</p>`}</div>`;
    },
    missed() {
      const rows = R.route.map((_, i) => [i, trips.filter(t => t.missed.includes(i)).length]).filter(r => r[1]).sort((a, b) => b[1] - a[1]);
      return h`<h2>Where scans are missed</h2><div class="card">${!trips.length ? h`<p class="muted" style="margin:0">No trips ${P.label} yet</p>`
        : !rows.length ? h`<p style="margin:0" class="row">${ic('check')} No scans were missed ${P.label}, across ${plural(trips.length, 'trip')}</p>`
        : h`${rows.map(([i, m]) => h`<div class="missrow"><span>${stopLabel(i)}</span><div class="meter grow"><i style="width:${(m / trips.length) * 100}%"></i></div><span>missed in <b>${m}</b> of ${trips.length}</span></div>`)}
          <p class="muted small" style="margin:10px 0 0">A checkpoint that misses many trips needs a look: the volunteer, the phone or the light</p>`}</div>`;
    },
    stay() {
      if (!rooms().length) return '';
      const cap = rooms().reduce((n, r) => n + (Number(r.capacity) || 0), 0), filled = ys.filter(y => y.roomId).length;
      const without = ys.filter(y => !y.roomId && y.status !== 'withdrawn').length, inNow = ys.filter(y => y.checkedIn && !y.checkedOut).length;
      return h`<h2>Stay</h2><a class="card row between" href="#/rooms" style="text-decoration:none;color:inherit"><span><b>${filled}</b> of ${cap} beds filled · <b>${without}</b> without a room · <b>${inNow}</b> checked in</span>${ic('bed')}</a>`;
    },
    topperiod() {
      return board(`Most yatras ${P.label}`, ys.map(y => [y, countIn(yat(y.id), P.from, P.to)]).filter(x => x[1]).sort((a, b) => b[1] - a[1]).slice(0, 10), 1);
    },
    toptrip() {
      return board('Most yatras this trip', ys.map(y => [y, yat(y.id)?.total || 0]).filter(x => x[1]).sort((a, b) => b[1] - a[1]).slice(0, 10), 1);
    },
  };

  const { order, hidden } = dashSections();
  const live_ = ui.period === 'today' || ui.period === 'trip';
  const headline = !scans.length ? (live_ ? h`No scans ${P.label} yet. Numbers appear here as soon as checkpoint phones sync.` : h`No scans ${P.label}`)
    : h`<b>${done}</b> ${done === 1 ? 'yatra' : 'yatras'} completed ${P.label} by <b>${walkers}</b> ${walkers === 1 ? 'yatri' : 'yatris'}. Last scan ${ago(last.t)} at ${cpName(last.cp)}.`;
  return h`<div class="row between"><h1 class="grow">${e?.name || 'Dashboard'}</h1><button class="btn sm" data-act="customise">${ic('sliders')} Customise</button></div>
  <div class="periodbar"><div class="seg">${[['today', 'Today'], ['yesterday', 'Yesterday'], ['trip', 'Whole trip']].map(([k, l]) => h`<button data-act="period" data-k="${k}" class="${ui.period === k ? 'on' : ''}">${l}</button>`)}</div>
    <input type="date" data-filter="periodDay" value="${ui.period === 'day' ? ui.periodDay : ''}" aria-label="Pick a day" class="${ui.period === 'day' ? 'on' : ''}"></div>
  ${!ys.length ? h`<div class="card stack"><b>Get this trip ready</b>
    <ol class="steps"><li><a href="#/edit/new">Add yatris</a> one by one, or import your sheet from <a href="#/yatris">Yatris, Import CSV</a></li>
      <li><a href="#/rooms">Add rooms</a> and assign yatris to them</li><li><a href="#/cards">Print the ID cards</a></li>
      <li><a href="#/devices">Set up the checkpoint phones</a> with their setup codes</li></ol></div>` : h`<p class="headline">${headline}</p>`}
  ${order.filter(k => !hidden.has(k)).map(k => sections[k]())}
  <div style="margin-top:20px">${syncCard()}</div>`;
}

export function customiseDash() {
  const { order, hidden } = dashSections();
  sheet(h`<h2 style="margin-top:0">Customise the dashboard</h2>
    <p class="muted small">${ev()?.leaderboard ? 'Choose what this device shows, and in which order' : 'Choose what this device shows, and in which order. Rankings appear here only when the trip has leaderboards turned on.'}</p>
    <div class="list">${order.map((k, i) => h`<div class="item"><label class="check grow"><input type="checkbox" data-act="dashtoggle" data-k="${k}" ${hidden.has(k) ? '' : 'checked'}> ${dashLabel(k)}</label>
      <button class="btn sm ghost" data-act="dashmove" data-k="${k}" data-d="-1" aria-label="Move up" ${i === 0 ? 'disabled' : ''}>${ic('chevup')}</button>
      <button class="btn sm ghost" data-act="dashmove" data-k="${k}" data-d="1" aria-label="Move down" ${i === order.length - 1 ? 'disabled' : ''}>${ic('chevdown')}</button></div>`)}</div>
    <div class="row" style="margin-top:14px"><button class="btn grow" data-act="dashreset">Reset to default</button><button class="btn primary grow" data-act="close">Done</button></div>`);
}

// One band of figures; the first one leads. Items: [value, label, href?, tone?]
const summary = items => h`<div class="summary">${items.map(([v, l, href, tone], i) => {
  const inner = h`<b>${v}</b><span>${l}</span>`, cls = `${i ? '' : 'lead'} ${tone || ''}`;
  return href ? h`<a class="${cls}" href="${href}">${inner}</a>` : h`<div class="${cls}">${inner}</div>`;
})}</div>`;
const board = (title, rows, k) => h`<div><h2>${title}</h2>${rows.length ? h`<div class="list">${rows.map(([y, ...n], i) => h`<a class="item" href="#/yatri/${y.id}"><span class="tag">${i + 1}</span>${avatar(y)}<div class="grow"><div class="t">${y.name}</div><div class="s">No. ${y.no || '—'} · ${y.city || ''}</div></div><span class="num">${n[k - 1]}</span></a>`)}</div>` : h`<div class="card empty">No yatras yet</div>`}</div>`;

// ---------- yatris ----------
export function yatriList() {
  const all = yatris(), d = today();
  const f = { all: () => true, room: y => !y.roomId, in: y => !y.checkedIn, walking: y => countDay(y.id, d) > 0, nohi: y => !isHindi(y.nameHi) }[ui.filter] || (() => true);
  const noHi = all.filter(y => !isHindi(y.nameHi)).length;
  const list = all.filter(y => match(y, ui.q) && f(y));
  return h`<div class="row between"><h1>Yatris <span class="muted">${all.length}</span></h1>
    <div class="row"><button class="btn sm" data-act="importcsv">${ic('down')} Import CSV</button><a class="btn sm primary" href="#/edit/new">${ic('plus')} Add yatri</a></div></div>
  <div class="search"><input id="q" data-filter="q" value="${ui.q}" placeholder="Search name, No., phone, city, group" type="search">
    <div class="seg" style="margin-top:8px">${[['all', 'All'], ['walking', 'Walked today'], ['room', 'No room'], ['in', 'Not checked in'], ...(noHi ? [['nohi', `No Hindi name (${noHi})`]] : [])].map(([k, l]) => h`<button data-act="filter" data-k="${k}" class="${ui.filter === k ? 'on' : ''}">${l}</button>`)}</div></div>
  ${list.length ? h`<div class="list">${list.slice(0, 400).map(y => h`<a class="item" href="#/yatri/${y.id}">${avatar(y)}<div class="grow"><div class="t">${y.name} ${isHindi(y.nameHi) ? h`<span class="hiname">${y.nameHi}</span>` : raw('<span class="tag warn">No Hindi name</span>')} ${y.status === 'withdrawn' ? raw('<span class="tag bad">Withdrawn</span>') : ''}</div>
      <div class="s">No. ${y.no || '—'} · ${y.city || '—'}${roomOf(y) ? ' · ' + roomLabel(roomOf(y)) : ''}${y.group ? ' · ' + y.group : ''}</div></div>
      <div style="text-align:right"><div class="num">${countDay(y.id, d)}</div><div class="s">${yat(y.id)?.total || 0} total</div></div></a>`)}</div>`
    : h`<div class="card empty">${all.length ? 'No match.' : raw('No yatris yet. Add one, or import your Excel sheet saved as CSV.')}</div>`}`;
}

export function yatriView(id) {
  const y = data.yatris.get(id);
  if (!y || y.deleted) return h`<div class="empty">Yatri not found. <a href="#/yatris">Back</a></div>`;
  const r = yat(id), room = roomOf(y), e = ev();
  const days = Object.entries(r?.byDay || {}).sort((a, b) => b[0].localeCompare(a[0]));
  const trips = (r?.trips || []).slice().sort((a, b) => b.start - a.start);
  const roomMsg = room && `Jai Jinendra ${y.name} 🙏\n${e?.name || 'JYC Yatra'}\nYatri No. ${y.no}\nStay: ${roomLabel(room)}${room.floor ? ', Floor ' + room.floor : ''}\nHelpline: ${e?.helpline || ''}\n— JYC Jodhpur`;
  return h`<div class="row between"><a href="#/yatris" class="btn ghost sm">← Yatris</a>
    <div class="row"><button class="btn sm" data-act="showqr" data-id="${id}">${ic('scan')} QR</button><button class="btn sm" data-act="printone" data-id="${id}">${ic('print')} Card</button><a class="btn sm dark" href="#/edit/${id}">Edit</a></div></div>
  <div class="card" style="margin-top:10px"><div class="profile">${avatar(y, 'ph')}<div class="grow">
    <h1 style="margin:0 0 2px">${y.name} ${y.status === 'withdrawn' ? raw('<span class="tag bad">Withdrawn</span>') : ''}</h1>
    ${isHindi(y.nameHi) ? h`<p class="hiname big" lang="hi" style="margin:0 0 4px">${y.nameHi}</p>` : h`<p style="margin:0 0 6px"><a class="tag warn" href="#/edit/${id}">Add Hindi name</a></p>`}
    <p class="muted" style="margin:0 0 10px">Yatri No. <b class="ink">${y.no || '—'}</b>${y.city ? ' · ' + y.city : ''}</p>
    <dl class="kv">
      ${[['Gender', y.gender], ['Age', y.age], ['Phone', y.phone], ['Group / family', y.group], ['Blood group', y.bloodGroup], ['Medical', y.medical], ['Arrival', y.arrival], ['Departure', y.departure], ['Notes', y.notes]]
        .filter(x => x[1]).map(([k, v]) => h`<dt>${k}</dt><dd>${v}</dd>`)}
    </dl>
    ${y.phone ? h`<div class="row" style="margin-top:10px"><a class="btn sm" href="${telLink(y.phone)}">${ic('phone')} Call</a><a class="btn sm wa" href="${waLink(y.phone, `Jai Jinendra ${y.name} 🙏`)}">${ic('wa')} WhatsApp</a>
      <a class="btn sm" href="${waLink(y.phone, `Jai Jinendra ${y.name} 🙏\nYour yatras so far: ${r?.total || 0} (today ${countDay(id)}).\n— JYC Jodhpur`)}">${ic('share')} Send yatra count</a></div>` : ''}
  </div></div></div>
  ${y.emergencyPhone ? h`<div class="emerg" style="margin-top:12px"><b>Emergency contact</b> · ${y.emergencyName || ''} ${y.emergencyRelation ? '(' + y.emergencyRelation + ')' : ''} · ${y.emergencyPhone}
    <div class="row" style="margin-top:8px"><a class="btn sm dark" href="${telLink(y.emergencyPhone)}">${ic('phone')} Call</a><a class="btn sm wa" href="${waLink(y.emergencyPhone)}">${ic('wa')} WhatsApp</a></div></div>` : ''}
  <h2>Stay</h2>
  <div class="card row between"><div>${room ? h`<b>${roomLabel(room)}</b><div class="muted small">${room.type || ''} ${room.floor ? '· Floor ' + room.floor : ''} · ${occupants(room.id).length}/${room.capacity || '?'} occupants</div>` : h`<span class="muted">No room assigned</span>`}
      <div class="small" style="margin-top:6px">${y.checkedIn ? h`<span class="tag ok">Checked in ${fmtDT(y.checkedIn)}</span>` : h`<span class="tag">Not checked in</span>`} ${y.checkedOut ? h`<span class="tag">Checked out ${fmtDT(y.checkedOut)}</span>` : ''}</div></div>
    <div class="row">${room ? h`<a class="btn sm" href="#/room/${room.id}">Room</a>` : ''}${room && y.phone ? h`<a class="btn sm wa" href="${waLink(y.phone, roomMsg)}">${ic('wa')} Send room</a>` : ''}
      ${!y.checkedIn ? h`<button class="btn sm ok" data-act="checkin" data-id="${id}">Check in</button>` : !y.checkedOut ? h`<button class="btn sm" data-act="checkout" data-id="${id}">Check out</button>` : ''}</div></div>
  <h2>Yatras · ${r?.total || 0} total · ${countDay(id)} today</h2>
  ${days.length ? h`<div class="row" style="gap:6px">${days.map(([d, n]) => h`<span class="tag ${n ? 'ok' : ''}">${fmtDay(d)}: ${n}</span>`)}</div>` : ''}
  <div class="row" style="margin-top:10px"><button class="btn sm" data-act="manualadj" data-id="${id}">${ic('plus')} Add / remove yatras manually</button></div>
  ${(r?.manual || []).length ? h`<h3>Manual adjustments</h3><div class="list">${r.manual.map(a => h`<div class="item"><span class="num">${a.delta > 0 ? '+' : ''}${a.delta}</span><div class="grow"><div class="t">${fmtDay(a.day)}</div><div class="s">${a.reason || ''} · by ${a.by || '—'}</div></div><button class="btn sm danger" data-act="deladj" data-id="${a.id}">Remove</button></div>`)}</div>` : ''}
  <h3>Trips</h3>
  ${trips.length ? h`<div class="list">${trips.map(t => h`<div class="item" style="display:block"><div class="row between"><div><b>${fmtDay(t.day)}</b> <span class="muted small">${fmtTime(t.start)}–${fmtTime(t.end)} · ${Math.round(t.mins)} min</span></div>
      <div class="row">${statusTag(t)}${t.fast ? raw(' <span class="tag warn">Fast</span>') : ''}</div></div>${stopsChips(t)}
      <div class="row" style="margin-top:8px">${t.status === 'partial' ? h`<button class="btn sm ok" data-act="credit" data-scan="${t.id}">Count this yatra</button>` : ''}
        ${t.status === 'void' ? h`<button class="btn sm" data-act="unvoid" data-scan="${t.id}">Restore</button>` : t.counted ? h`<button class="btn sm danger" data-act="void" data-scan="${t.id}">Reject</button>` : ''}
        ${t.status === 'credited' ? h`<button class="btn sm" data-act="uncredit" data-scan="${t.id}">Undo approval</button>` : ''}</div></div>`)}</div>` : h`<div class="card empty">No scans yet.</div>`}
  <h3>All scans</h3>${scanTable(live('scans').filter(s => s.yid === id).sort((a, b) => b.t - a.t))}
  <div class="row" style="margin-top:20px"><button class="btn danger" data-act="delyatri" data-id="${id}">Delete yatri</button></div>`;
}

function scanTable(list) {
  const voided = new Map(live('adjustments').filter(a => a.kind === 'voidScan').map(a => [a.scanId, a]));
  if (!list.length) return h`<div class="card empty">None</div>`;
  return h`<div class="tablewrap"><table><tr><th>Time</th><th>Checkpoint</th><th>By</th><th></th></tr>${list.slice(0, 300).map(s => h`<tr>
    <td>${fmtDT(s.t)}${s.man ? raw(' <span class="tag">typed</span>') : ''}</td><td>${cpName(s.cp)}</td><td class="small">${s.by || data.devices.get(s.dev)?.name || s.dev}</td>
    <td>${voided.has(s.id) ? h`<button class="btn sm" data-act="unvoidscan" data-id="${voided.get(s.id).id}">Restore</button>` : h`<button class="btn sm danger" data-act="voidscan" data-scan="${s.id}" data-y="${s.yid}">Void</button>`}</td></tr>`)}</table></div>`;
}

export function yatriEdit(id) {
  const y = id === 'new' ? { id: '', no: nextNo(), status: 'active' } : data.yatris.get(id);
  if (!y || y.deleted) return h`<div class="empty">Yatri not found. <a href="#/yatris">Back</a></div>`;
  const f = (name, label, attrs = '') => h`<label class="f"><span>${label}</span><input name="${name}" value="${y[name] ?? ''}" ${raw(attrs)}></label>`;
  const rs = rooms();
  return h`<a href="${id === 'new' ? '#/yatris' : '#/yatri/' + id}" class="btn ghost sm">← Back</a>
  <h1>${id === 'new' ? 'Add yatri' : 'Edit ' + y.name}</h1>
  <form data-form="yatri" data-id="${y.id}" class="stack">
    <div class="card row"><div id="photoPrev">${avatar(y, 'ph')}</div><div class="stack grow">
      <button type="button" class="btn" data-act="photocam">${ic('camera')} Take photo</button>
      <button type="button" class="btn" data-act="photofile">${ic('up')} Upload photo</button>
      ${y.photo ? h`<button type="button" class="btn danger sm" data-act="photoclear">Remove photo</button>` : ''}</div>
      <input type="hidden" name="photo" value="${y.photo || ''}"></div>
    <div class="card form">
      ${f('no', 'Yatri No.', 'inputmode="numeric" required')}${f('name', 'Full name', 'required')}
      ${f('nameHi', 'Name in Hindi · हिंदी में नाम', 'required lang="hi" pattern=".*[\\u0900-\\u097F].*" title="Type it in Hindi (देवनागरी)"')}
      <label class="f"><span>Gender</span><select name="gender">${['', 'Male', 'Female', 'Other'].map(g => h`<option ${y.gender === g ? 'selected' : ''}>${g}</option>`)}</select></label>
      ${f('age', 'Age', 'inputmode="numeric"')}${f('phone', 'Mobile', 'inputmode="tel"')}${f('city', 'City')}${f('group', 'Group / family name')}
      <label class="f"><span>Blood group</span><select name="bloodGroup">${['', 'A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'].map(g => h`<option ${y.bloodGroup === g ? 'selected' : ''}>${g}</option>`)}</select></label>
      <label class="f full"><span>Medical notes (shown when someone scans the card)</span><input name="medical" value="${y.medical || ''}" placeholder="Allergies, diabetes, BP…"></label>
    </div>
    <div class="card form"><b class="full">Emergency contact</b>${f('emergencyName', 'Name')}${f('emergencyRelation', 'Relation')}${f('emergencyPhone', 'Mobile', 'inputmode="tel"')}</div>
    <div class="card form"><b class="full">Stay</b>
      <label class="f full"><span>Room</span><select name="roomId"><option value="">— Not assigned —</option>${rs.map(r => {
        const n = occupants(r.id).filter(o => o.id !== y.id).length;
        return h`<option value="${r.id}" ${y.roomId === r.id ? 'selected' : ''} ${n >= (r.capacity || 99) && y.roomId !== r.id ? 'disabled' : ''}>${roomLabel(r)} · ${r.type || 'Any'} · ${n}/${r.capacity || '?'}</option>`;
      })}</select></label>
      ${f('arrival', 'Arrival date', 'type="date"')}${f('departure', 'Departure date', 'type="date"')}
      <label class="f"><span>Status</span><select name="status"><option value="active">Active</option><option value="withdrawn" ${y.status === 'withdrawn' ? 'selected' : ''}>Withdrawn</option></select></label>
      <label class="f full"><span>Notes</span><input name="notes" value="${y.notes || ''}"></label></div>
    <button class="btn primary block">Save yatri</button>
  </form>`;
}
const nextNo = () => Math.max(0, ...live('yatris').map(y => Number(y.no) || 0)) + 1;

export function saveYatri(form) {
  const fd = Object.fromEntries(new FormData(form));
  const id = form.dataset.id;
  const no = String(fd.no).trim();
  if (!isHindi(fd.nameHi)) return toast('The name in Hindi (देवनागरी) is required');
  const dup = live('yatris').find(y => String(y.no) === no && y.id !== id);
  if (dup) return toast(`No. ${no} is already ${dup.name}`);
  const room = fd.roomId && data.rooms.get(fd.roomId);
  if (room && room.type && fd.gender && !['Any', 'Family'].includes(room.type) && room.type !== fd.gender) toast(`Note: ${roomLabel(room)} is a ${room.type} room`);
  const prev = id ? data.yatris.get(id) : {};
  const y = put('yatris', { ...prev, ...fd, no, id: id || uid(8), ev: prev.ev || cfg.ev, name: fd.name.trim(), nameHi: fd.nameHi.trim() });
  db.scheduleSync(); toast('Saved');
  location.hash = '#/yatri/' + y.id;
}

export async function importYatris() {
  const f = await pickFile('.csv,text/csv');
  if (!f) return;
  const rows = parseCSV(await f.text());
  if (rows.length < 2) return toast('CSV has no rows');
  const norm = s => s.toLowerCase().replace(/[^a-z]/g, '');
  const map = { no: ['no', 'yatrino', 'srno', 'sno', 'number', 'id'], name: ['name', 'fullname', 'yatriname'], nameHi: ['namehindi', 'hindiname', 'nameinhindi', 'hindi', 'hindinaam'], gender: ['gender', 'sex'], age: ['age'], phone: ['phone', 'mobile', 'mobileno', 'contact', 'phoneno'],
    city: ['city', 'place', 'town'], group: ['group', 'family', 'groupname'], bloodGroup: ['blood', 'bloodgroup'], medical: ['medical', 'medicalnotes', 'health'], emergencyName: ['emergencyname', 'emergencycontact', 'emergencycontactname'],
    emergencyRelation: ['relation', 'emergencyrelation'], emergencyPhone: ['emergencyphone', 'emergencymobile', 'emergencyno', 'emergencynumber'], arrival: ['arrival'], departure: ['departure'], notes: ['notes', 'remarks'] };
  const head = rows[0].map(norm);
  const col = Object.fromEntries(Object.entries(map).map(([k, names]) => [k, head.findIndex(x => names.includes(x))]));
  if (col.name < 0) return toast('CSV needs a "Name" column');
  if (col.nameHi < 0) return toast('CSV needs a "Name (Hindi)" column. Download the template from Reports.');
  const recs = rows.slice(1)
    .map(r => Object.fromEntries(Object.entries(col).filter(([, i]) => i >= 0).map(([k, i]) => [k, (r[i] || '').trim()])))
    .filter(rec => rec.name);
  const skipped = recs.filter(r => !isHindi(r.nameHi)); // Hindi name is compulsory
  recs.splice(0, recs.length, ...recs.filter(r => isHindi(r.nameHi)));
  recs.forEach(rec => { if (rec.no) rec.no = rec.no.replace(/^0+(?=\d)/, ''); });
  // Blank numbers continue after the highest number already used, in the app or in this sheet.
  let no = Math.max(nextNo() - 1, ...recs.map(r => Number(r.no) || 0)) + 1, added = 0, updated = 0;
  const existing = new Map(live('yatris').map(y => [String(y.no), y]));
  for (const rec of recs) {
    if (!rec.no) rec.no = String(no++);
    const prev = existing.get(rec.no); // same number = same yatri: re-importing a sheet updates instead of duplicating
    existing.set(rec.no, put('yatris', { ...(prev || { id: uid(8), ev: cfg.ev, status: 'active' }), ...rec }));
    prev ? updated++ : added++;
  }
  db.scheduleSync();
  toast(`Imported: ${added} new, ${updated} updated${skipped.length ? `. Skipped ${skipped.length} without a Hindi name: ${skipped.slice(0, 8).map(r => r.no || r.name).join(', ')}${skipped.length > 8 ? '…' : ''}` : ''}`, skipped.length ? 9000 : 2600);
}
export const csvTemplate = () => shareFile('jyc-yatri-template.csv', 'text/csv', csv([['No', 'Name', 'Name (Hindi)', 'Gender', 'Age', 'Mobile', 'City', 'Group', 'Blood group', 'Medical', 'Emergency name', 'Relation', 'Emergency phone', 'Arrival', 'Departure', 'Notes'], ['1', 'Example Name', 'उदाहरण नाम', 'Male', '45', '9876543210', 'Jodhpur', 'Jain family', 'B+', '', 'Relative Name', 'Son', '9876500000', '2026-12-10', '2026-12-20', '']]));

// ---------- stay / rooms ----------
export function roomList() {
  const rs = rooms().filter(r => !ui.roomQ || roomLabel(r).toLowerCase().includes(ui.roomQ.toLowerCase()) || occupants(r.id).some(y => match(y, ui.roomQ)));
  const ys = live('yatris'), unassigned = ys.filter(y => !y.roomId && y.status !== 'withdrawn');
  const cap = rooms().reduce((n, r) => n + (Number(r.capacity) || 0), 0);
  const groups = {};
  for (const r of rs) { const k = r.building || 'Rooms'; (groups[k] = groups[k] || []).push(r); }
  return h`<div class="row between"><h1>Stay</h1><div class="row"><button class="btn sm" data-act="bulkrooms">${ic('plus')} Add many rooms</button><button class="btn sm primary" data-act="roomform">${ic('plus')} Add room</button></div></div>
  ${summary([[`${ys.length - unassigned.length}/${cap}`, 'Beds filled'], [rooms().length, 'Rooms'], [unassigned.length, 'Without room', null, unassigned.length ? 'warn' : ''], [ys.filter(y => y.checkedIn && !y.checkedOut).length, 'Checked in now']])}
  <div class="search"><input id="roomQ" data-filter="roomQ" value="${ui.roomQ}" placeholder="Search room or yatri" type="search"></div>
  ${Object.entries(groups).map(([b, list]) => h`<h2>${b}</h2><div class="list">${list.map(r => {
    const occ = occupants(r.id), c = Number(r.capacity) || 0;
    return h`<a class="item" href="#/room/${r.id}"><span class="av">${r.number}</span><div class="grow"><div class="t">Room ${r.number} <span class="tag">${r.type || 'Any'}</span>${r.floor ? raw(` <span class="muted small">Floor ${esc(r.floor)}</span>`) : ''}</div>
      <div class="s">${occ.map(y => y.name).join(', ') || 'Empty'}</div><div class="meter" style="margin-top:6px"><i style="width:${c ? Math.min(100, occ.length / c * 100) : 0}%;${occ.length > c ? 'background:var(--bad)' : ''}"></i></div></div><span class="num">${occ.length}/${c || '?'}</span></a>`;
  })}</div>`)}
  ${!rs.length ? h`<div class="card empty">No rooms yet. Add rooms for each dharamshala / hotel.</div>` : ''}
  ${unassigned.length ? h`<h2>Without room (${unassigned.length})</h2><div class="list">${unassigned.slice(0, 100).map(y => h`<a class="item" href="#/edit/${y.id}">${avatar(y)}<div class="grow"><div class="t">${y.name}</div><div class="s">No. ${y.no} · ${y.gender || ''} · ${y.group || ''}</div></div><span class="tag warn">Assign</span></a>`)}</div>` : ''}`;
}

export function roomForm(id) {
  const r = id ? data.rooms.get(id) : {};
  const buildings = [...new Set(rooms().map(x => x.building).filter(Boolean))];
  sheet(h`<h2 style="margin-top:0">${id ? 'Edit room' : 'Add room'}</h2>
    <form data-form="room" data-id="${id || ''}" class="form">
      <label class="f full"><span>Building / dharamshala</span><input name="building" list="blds" value="${r.building || ''}" required><datalist id="blds">${buildings.map(b => h`<option value="${b}">`)}</datalist></label>
      <label class="f"><span>Room number</span><input name="number" value="${r.number || ''}" required></label>
      <label class="f"><span>Floor</span><input name="floor" value="${r.floor || ''}"></label>
      <label class="f"><span>Beds</span><input name="capacity" type="number" min="1" value="${r.capacity || 4}" required></label>
      <label class="f"><span>For</span><select name="type">${['Any', 'Male', 'Female', 'Family'].map(t => h`<option ${r.type === t ? 'selected' : ''}>${t}</option>`)}</select></label>
      <label class="f full"><span>Notes (AC, attached bath, key with…)</span><input name="notes" value="${r.notes || ''}"></label>
      <div class="row full"><button type="button" class="btn grow" data-act="close">Cancel</button><button class="btn primary grow">Save</button></div>
    </form>`);
}
export function bulkRooms() {
  sheet(h`<h2 style="margin-top:0">Add many rooms</h2><form data-form="bulkrooms" class="form">
    <label class="f full"><span>Building / dharamshala</span><input name="building" required></label>
    <label class="f"><span>From room no.</span><input name="from" type="number" required value="101"></label>
    <label class="f"><span>To room no.</span><input name="to" type="number" required value="110"></label>
    <label class="f"><span>Beds each</span><input name="capacity" type="number" value="4" min="1"></label>
    <label class="f"><span>For</span><select name="type"><option>Any</option><option>Male</option><option>Female</option><option>Family</option></select></label>
    <label class="f"><span>Floor</span><input name="floor"></label>
    <div class="row full"><button type="button" class="btn grow" data-act="close">Cancel</button><button class="btn primary grow">Create rooms</button></div></form>`);
}

export function roomView(id) {
  const r = data.rooms.get(id);
  if (!r || r.deleted) return h`<div class="empty">Room not found. <a href="#/rooms">Back</a></div>`;
  const occ = occupants(id), e = ev();
  const free = live('yatris').filter(y => !y.roomId && y.status !== 'withdrawn' && match(y, ui.q));
  const msg = y => `Jai Jinendra ${y.name} 🙏\n${e?.name || ''}\nStay: ${roomLabel(r)}${r.floor ? ', Floor ' + r.floor : ''}\nRoom-mates: ${occ.filter(o => o.id !== y.id).map(o => o.name).join(', ') || '—'}\nHelpline: ${e?.helpline || ''}\n— JYC Jodhpur`;
  return h`<a href="#/rooms" class="btn ghost sm">← Stay</a>
  <div class="row between"><h1>${roomLabel(r)}</h1><div class="row"><button class="btn sm" data-act="roomform" data-id="${id}">Edit</button><button class="btn sm danger" data-act="delroom" data-id="${id}">Delete</button></div></div>
  <p class="muted">${r.type || 'Any'} · ${occ.length}/${r.capacity || '?'} beds${r.floor ? ' · Floor ' + r.floor : ''}${r.notes ? ' · ' + r.notes : ''}</p>
  <div class="list">${occ.map(y => h`<div class="item">${avatar(y)}<div class="grow"><a class="t" href="#/yatri/${y.id}" style="color:inherit">${y.name}</a><div class="s">No. ${y.no} · ${y.gender || ''} · ${y.checkedIn ? (y.checkedOut ? 'Checked out' : 'Checked in') : 'Not checked in'}</div></div>
    ${y.phone ? h`<a class="btn sm wa" href="${waLink(y.phone, msg(y))}" title="Send room details">${ic('wa')}</a>` : ''}
    ${!y.checkedIn ? h`<button class="btn sm ok" data-act="checkin" data-id="${y.id}">Check in</button>` : !y.checkedOut ? h`<button class="btn sm" data-act="checkout" data-id="${y.id}">Out</button>` : ''}
    <button class="btn sm danger" data-act="unassign" data-id="${y.id}">${ic('x')}</button></div>`)}${!occ.length ? h`<div class="empty">Empty room</div>` : ''}</div>
  ${occ.length < (Number(r.capacity) || 99) ? h`<h2>Add yatris to this room</h2>
    <div class="search"><input id="q" data-filter="q" value="${ui.q}" placeholder="Search yatris without a room" type="search"></div>
    <div class="list">${free.slice(0, 60).map(y => h`<div class="item">${avatar(y)}<div class="grow"><div class="t">${y.name}</div><div class="s">No. ${y.no} · ${y.gender || '—'} · ${y.group || ''}</div></div>
      ${r.type && !['Any', 'Family'].includes(r.type) && y.gender && y.gender !== r.type ? h`<span class="tag warn">${y.gender}</span>` : ''}
      <button class="btn sm primary" data-act="assign" data-id="${y.id}" data-room="${id}">Add</button></div>`)}${!free.length ? h`<div class="empty">Everyone has a room</div>` : ''}</div>` : h`<p class="tag ok">Room is full</p>`}`;
}

// ---------- review ----------
export function reviewView() {
  const known = new Set(live('yatris').map(y => y.id));
  const c = { review: calc().review.filter(t => known.has(t.yid)) };
  const unknown = live('scans').filter(s => !known.has(s.yid));
  const unknownIds = [...new Set(unknown.map(s => s.yid))];
  return h`<h1>Review</h1>
  <p class="muted">Trips with missed scans don't count until you approve them. Fast trips are counted but worth a look (someone may be carrying another person's card).</p>
  ${c.review.length ? h`<div class="row" style="margin-bottom:10px"><button class="btn sm ok" data-act="creditall">Count all ${c.review.filter(t => t.status === 'partial').length} incomplete trips</button></div>
    <div class="list">${c.review.slice(0, 200).map(t => {
      const y = data.yatris.get(t.yid);
      return h`<div class="item" style="display:block"><div class="row between"><a href="#/yatri/${t.yid}" class="row" style="color:inherit;text-decoration:none">${avatar(y)}<div><div class="t">${y?.name || 'Unknown ' + t.yid}</div><div class="s">No. ${y?.no || '—'} · ${fmtDay(t.day)} ${fmtTime(t.start)}–${fmtTime(t.end)} · ${Math.round(t.mins)} min</div></div></a>
        <div class="row">${statusTag(t)}${t.fast ? raw(' <span class="tag warn">Fast</span>') : ''}</div></div>${stopsChips(t)}
        <div class="row" style="margin-top:8px">${t.status === 'partial' ? h`<button class="btn sm ok" data-act="credit" data-scan="${t.id}">Count it</button><button class="btn sm danger" data-act="void" data-scan="${t.id}">Reject</button>`
          : h`<button class="btn sm" data-act="okfast" data-scan="${t.id}">Looks fine</button><button class="btn sm danger" data-act="void" data-scan="${t.id}">Reject</button>`}</div></div>`;
    })}</div>` : h`<div class="card empty">${ic('check')} Nothing to review.</div>`}
  ${unknownIds.length ? h`<h2>Unknown cards (${unknownIds.length})</h2><p class="muted small">Scanned codes that match no yatri in this trip — maybe a yatri not added yet, or a card from another trip</p>
    <div class="list">${unknownIds.map(id => h`<div class="item"><span class="av">${ic('alert')}</span><div class="grow"><div class="t">${id}</div><div class="s">${unknown.filter(s => s.yid === id).length} scans · last ${fmtDT(Math.max(...unknown.filter(s => s.yid === id).map(s => s.t)))}</div></div></div>`)}</div>` : ''}`;
}
export function adjust(kind, scanId, extra = {}) {
  const t = calc().byYatri; let yid = extra.yid;
  if (!yid) for (const y of t.values()) { const tr = y.trips.find(x => x.own.includes(scanId)); if (tr) { yid = tr.yid; break; } }
  put('adjustments', { id: uid(), ev: cfg.ev, kind, scanId, yid, by: cfg.name || 'Super Admin', t: now(), ...extra });
  db.scheduleSync();
}
// Undo every adjustment of `kind` that targets the trip containing scanId.
export function unadjust(kind, scanId) {
  let ids = [scanId];
  for (const y of calc().byYatri.values()) { const tr = y.trips.find(x => x.own.includes(scanId)); if (tr) ids = tr.own; }
  for (const a of live('adjustments')) if (a.kind === kind && ids.includes(a.scanId)) remove('adjustments', a.id);
  db.scheduleSync();
}
export function manualAdjSheet(id) {
  const y = data.yatris.get(id);
  sheet(h`<h2 style="margin-top:0">Adjust yatras · ${y.name}</h2>
    <p class="muted small">Use when scans were lost (phone died, card forgotten). Prefer approving incomplete trips in Review when they exist.</p>
    <form data-form="manualadj" data-id="${id}" class="form">
      <label class="f"><span>Day</span><input type="date" name="day" value="${today()}" required></label>
      <label class="f"><span>Yatras (+ or −)</span><input type="number" name="delta" value="1" required></label>
      <label class="f full"><span>Reason</span><input name="reason" required placeholder="e.g. C2 phone battery died 10–11 am"></label>
      <div class="row full"><button type="button" class="btn grow" data-act="close">Cancel</button><button class="btn primary grow">Save</button></div></form>`);
}

// ---------- reports ----------
export function reportsView() {
  const e = ev(), lb = !!e?.leaderboard;
  const from = ui.from || e?.start || today(), to = ui.to || e?.end || today();
  let rows = yatris().map(y => [y, countIn(yat(y.id), from, to), yat(y.id)?.total || 0]);
  if (lb) rows.sort((a, b) => b[1] - a[1] || b[2] - a[2]);
  let rank = 0, prev = null;
  const ranked = rows.map((r, i) => { if (r[1] !== prev) { rank = i + 1; prev = r[1]; } return [rank, ...r]; });
  const sum = rows.reduce((n, r) => n + r[1], 0);
  return h`<h1>Reports</h1>
  <div class="card stack"><b>${lb ? 'Leaderboard' : 'Yatra counts'} for a period</b><div class="form">
    <label class="f"><span>From</span><input type="date" data-filter="from" value="${from}"></label>
    <label class="f"><span>To</span><input type="date" data-filter="to" value="${to}"></label></div>
    <p style="margin:0"><b>${sum}</b> ${sum === 1 ? 'yatra' : 'yatras'} by <b>${rows.filter(r => r[1]).length}</b> yatris between ${fmtDay(from)} and ${fmtDay(to)}.</p>
    <div class="row"><button class="btn sm" data-act="csvboard">${ic('down')} ${lb ? 'Leaderboard' : 'Counts'} CSV</button><button class="btn sm" data-act="csvdays">${ic('down')} Day-wise CSV</button><button class="btn sm" data-act="printboard">${ic('print')} Print</button></div></div>
  <div class="tablewrap" style="margin-top:12px"><table><tr>${lb ? raw('<th>#</th>') : ''}<th>No.</th><th>Name</th><th>City</th><th class="n">Period</th><th class="n">Total</th></tr>
    ${ranked.slice(0, 500).map(([rk, y, n, t]) => h`<tr>${lb ? h`<td>${n ? rk : ''}</td>` : ''}<td>${y.no}</td><td><a href="#/yatri/${y.id}">${y.name}</a>${y.nameHi ? h` <span class="hiname">${y.nameHi}</span>` : ''}</td><td>${y.city || ''}</td><td class="n"><b>${n}</b></td><td class="n">${t}</td></tr>`)}</table></div>
  <h2>Other exports</h2>
  <div class="row"><button class="btn sm" data-act="csvroster">${ic('down')} Yatri list</button><button class="btn sm" data-act="csvrooms">${ic('down')} Room list</button><button class="btn sm" data-act="csvscans">${ic('down')} All scans</button>
    <button class="btn sm" data-act="printemerg">${ic('print')} Emergency contacts sheet</button><button class="btn sm" data-act="csvtemplate">${ic('down')} CSV import template</button></div>`;
}
export function reportAction(act) {
  const e = ev(), from = ui.from || e?.start || today(), to = ui.to || e?.end || today(), slug = (e?.name || 'yatra').replace(/\W+/g, '-');
  const ys = yatris();
  const lb = !!e?.leaderboard, counts = ys.map(y => [y, countIn(yat(y.id), from, to)]);
  if (lb) counts.sort((a, b) => b[1] - a[1]);
  if (act === 'csvboard') shareFile(`${slug}-${lb ? 'leaderboard' : 'yatra-counts'}-${from}-${to}.csv`, 'text/csv', csv([[...(lb ? ['Rank'] : []), 'No', 'Name', 'Name (Hindi)', 'City', 'Phone', `Yatras ${from} to ${to}`, 'Total'], ...counts.map(([y, n], i) => [...(lb ? [i + 1] : []), y.no, y.name, y.nameHi, y.city, y.phone, n, yat(y.id)?.total || 0])]));
  if (act === 'csvdays') {
    const days = []; for (let d = new Date(from + 'T00:00:00Z'); d <= new Date(to + 'T00:00:00Z') && days.length < 120; d.setUTCDate(d.getUTCDate() + 1)) days.push(d.toISOString().slice(0, 10));
    shareFile(`${slug}-daywise.csv`, 'text/csv', csv([['No', 'Name', ...days, 'Total'], ...ys.map(y => [y.no, y.name, ...days.map(d => yat(y.id)?.byDay[d] || 0), countIn(yat(y.id), from, to)])]));
  }
  if (act === 'csvroster') shareFile(`${slug}-yatris.csv`, 'text/csv', csv([['No', 'Name', 'Name (Hindi)', 'Gender', 'Age', 'Mobile', 'City', 'Group', 'Blood group', 'Medical', 'Emergency name', 'Relation', 'Emergency phone', 'Room', 'Checked in', 'Total yatras', 'Card code'],
    ...ys.map(y => [y.no, y.name, y.nameHi, y.gender, y.age, y.phone, y.city, y.group, y.bloodGroup, y.medical, y.emergencyName, y.emergencyRelation, y.emergencyPhone, roomLabel(roomOf(y)), y.checkedIn ? fmtDT(y.checkedIn) : '', yat(y.id)?.total || 0, y.id])]));
  if (act === 'csvrooms') shareFile(`${slug}-rooms.csv`, 'text/csv', csv([['Building', 'Room', 'Floor', 'For', 'Beds', 'Occupants'], ...rooms().map(r => [r.building, r.number, r.floor, r.type, r.capacity, occupants(r.id).map(y => `${y.name} (${y.no})`).join('; ')])]));
  if (act === 'csvscans') shareFile(`${slug}-scans.csv`, 'text/csv', csv([['Time', 'Yatri No', 'Name', 'Checkpoint', 'Volunteer', 'Device', 'Typed'], ...live('scans').sort((a, b) => a.t - b.t).map(s => [new Date(s.t).toLocaleString(), data.yatris.get(s.yid)?.no || s.yid, yname(s.yid), cpName(s.cp), s.by, data.devices.get(s.dev)?.name || s.dev, s.man ? 'yes' : ''])]));
  if (act === 'csvtemplate') import('./admin.js').then(m => m.csvTemplate());
  if (act === 'printemerg') printHTML(h`<div class="print-page"><h2>${e?.name} — Emergency contacts</h2><p>Helpline: ${e?.helpline || ''} ${e?.helpline2 || ''}</p><table><tr><th>No.</th><th>Name</th><th>Blood</th><th>Medical</th><th>Room</th><th>Emergency contact</th></tr>
    ${ys.map(y => h`<tr><td>${y.no}</td><td>${y.name}</td><td>${y.bloodGroup || ''}</td><td>${y.medical || ''}</td><td>${roomLabel(roomOf(y))}</td><td>${y.emergencyName || ''} ${y.emergencyRelation ? '(' + y.emergencyRelation + ')' : ''} ${y.emergencyPhone || ''}</td></tr>`)}</table><p class="small">JYC Jodhpur · Created by Draveta Technologies</p></div>`);
  if (act === 'printboard') printHTML(h`<div class="print-page"><h2>${e?.name} — Yatras ${from} to ${to}</h2><table><tr>${lb ? raw('<th>#</th>') : ''}<th>No.</th><th>Name</th><th>City</th><th>Yatras</th></tr>
    ${counts.map(([y, n], i) => h`<tr>${lb ? h`<td>${i + 1}</td>` : ''}<td>${y.no}</td><td>${y.name} ${y.nameHi || ''}</td><td>${y.city || ''}</td><td><b>${n}</b></td></tr>`)}</table><p class="small">JYC Jodhpur · Created by Draveta Technologies</p></div>`);
}

// ---------- roll call ----------
export function rollCall() {
  const cp = ui.rcCp || cps()[0]?.id || '';
  const since = ui.rcSince || new Date(new Date(now()).setHours(0, 0, 0, 0) - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  const t0 = new Date(since).getTime();
  const seen = new Map();
  for (const s of live('scans')) if (s.cp === cp && s.t >= t0) seen.set(s.yid, Math.max(seen.get(s.yid) || 0, s.t));
  const buildings = [...new Set(rooms().map(r => r.building).filter(Boolean))];
  const ys = yatris().filter(y => y.status !== 'withdrawn' && (!ui.rcBuilding || roomOf(y)?.building === ui.rcBuilding));
  const present = ys.filter(y => seen.has(y.id)), absent = ys.filter(y => !seen.has(y.id));
  const absentText = `${ev()?.name || ''} — not yet at ${cpName(cp)} (${absent.length}):\n` + absent.map(y => `${y.no}. ${y.name}${y.phone ? ' ' + y.phone : ''}`).join('\n');
  return h`<h1>${L('Roll call', 'हाज़िरी')}</h1>
  <p class="muted small">Add a checkpoint like "Bus 1" or "Bhojanshala" in Trip settings, scan people there, and see who is missing</p>
  <div class="card form">
    <label class="f"><span>Checkpoint</span><select data-filter="rcCp">${cps().map(c => h`<option value="${c.id}" ${c.id === cp ? 'selected' : ''}>${c.name}</option>`)}</select></label>
    <label class="f"><span>Scanned since</span><input type="datetime-local" data-filter="rcSince" value="${since}"></label>
    <label class="f"><span>Stay</span><select data-filter="rcBuilding"><option value="">Everyone</option>${buildings.map(b => h`<option ${ui.rcBuilding === b ? 'selected' : ''}>${b}</option>`)}</select></label>
  </div>
  <div style="margin-top:12px">${summary([[absent.length, L('Missing', 'अनुपस्थित'), null, absent.length ? 'warn' : 'good'], [present.length, L('Present', 'उपस्थित')]])}</div>
  ${absent.length ? h`<div class="row between"><h2>${L('Missing', 'अनुपस्थित')}</h2><a class="btn sm wa" href="${waLink('', absentText)}">${ic('wa')} Share list</a></div>
    <div class="list">${absent.map(y => h`<div class="item">${avatar(y)}<div class="grow"><a class="t" href="#/yatri/${y.id}" style="color:inherit">${y.name}</a><div class="s">No. ${y.no} · ${roomLabel(roomOf(y)) || y.city || ''}</div></div>
      ${y.phone ? h`<a class="btn sm" href="${telLink(y.phone)}">${ic('phone')}</a><a class="btn sm wa" href="${waLink(y.phone)}">${ic('wa')}</a>` : ''}</div>`)}</div>` : h`<div class="card empty">${ic('check')} Everyone is present.</div>`}
  ${present.length ? h`<h2>${L('Present', 'उपस्थित')}</h2><div class="list">${present.map(y => h`<div class="item">${avatar(y)}<div class="grow"><div class="t">${y.name}</div><div class="s">No. ${y.no} · ${fmtTime(seen.get(y.id))}</div></div></div>`)}</div>` : ''}`;
}

// ---------- ID cards ----------
const cardHTML = (y, size, e) => {
  const qr = qrSvg(cardUrl(y.id)), photo = y.photo ? h`<img src="${y.photo}" alt="">` : raw(esc((y.name || '?')[0]));
  const head = h`<div class="ih"><div class="m"><img src="brand/jyc.png" alt="" onerror="this.remove()">JYC</div><div><b>JYC Jodhpur</b><small>${e?.name || 'Yatra'}</small></div></div>`;
  const em = h`<div class="em"><b>Emergency / आपातकाल:</b> ${y.emergencyName || ''} ${y.emergencyPhone || ''}<br><b>Helpline:</b> ${e?.helpline || ''}</div>`;
  if (size === 'cr80') return h`<div class="idcard cr80"><div class="side">${head}<div class="ib"><div class="who"><div class="p">${photo}</div><div><div class="nm">${y.name}</div>${y.nameHi ? h`<div class="nmhi" lang="hi">${y.nameHi}</div>` : ''}<div class="no">Yatri No. ${y.no}</div><div>${y.city || ''}${y.bloodGroup ? ' · ' + y.bloodGroup : ''}</div></div></div>${em}</div></div>
    <div class="qrside">${qr}<div class="ft">Scan for details<br>Draveta Technologies</div></div></div>`;
  return h`<div class="idcard">${head}<div class="ib"><div class="who"><div class="p">${photo}</div><div><div class="nm">${y.name}</div>${y.nameHi ? h`<div class="nmhi" lang="hi">${y.nameHi}</div>` : ''}<div class="no">Yatri No. ${y.no}</div><div>${y.city || ''}</div>${y.bloodGroup ? h`<div><b>Blood:</b> ${y.bloodGroup}</div>` : ''}${roomOf(y) ? h`<div><b>Stay:</b> ${roomLabel(roomOf(y))}</div>` : ''}</div></div>
    <div class="qr">${qr}</div>${em}</div><div class="ft">If found, scan the QR or call the helpline · Created by Draveta Technologies</div></div>`;
};
export const cardsSheet = (list, size) => h`<div class="cards-sheet">${list.map(y => cardHTML(y, size, ev()))}</div>`;
export function cardsView() {
  const e = ev(), size = e?.cardSize || 'a6';
  const list = yatris().filter(y => match(y, ui.cardsQ));
  const noUrl = !(e?.publicUrl || cfg.server);
  return h`<h1>ID cards</h1>
  <div class="card stack"><div class="row between"><div><b>${size === 'cr80' ? 'Credit-card size (CR80), 10 per A4' : 'Lanyard badge (A6), 4 per A4'}</b><div class="muted small">Change the size in Trip settings.</div></div>
    <button class="btn primary" data-act="printcards">${ic('print')} Print ${list.length} cards</button></div>
    ${noUrl ? h`<p class="tag warn">Set the public website address in Trip settings before printing, so a normal phone camera opens the yatri's details</p>` : h`<p class="muted small" style="margin:0">QR opens ${cardUrl('XXXXXXXX')}</p>`}
    <input data-filter="cardsQ" id="cardsQ" value="${ui.cardsQ}" placeholder="Filter: name, No., city, group (empty = all)" type="search"></div>
  <div class="preview" style="margin-top:14px">${cardsSheet(list.slice(0, 6), size)}</div>
  ${list.length > 6 ? h`<p class="muted small">Showing 6 of ${list.length}. All are printed.</p>` : ''}`;
}

// ---------- trips (events) ----------
export function eventsView() {
  const evs = [...data.events.values()].filter(e => !e.deleted).sort((a, b) => (b.start || '').localeCompare(a.start || ''));
  return h`<div class="row between"><h1>Trips</h1><a class="btn sm primary" href="#/event/new">${ic('plus')} New trip</a></div>
  ${evs.length ? h`<div class="list">${evs.map(e => h`<div class="item"><span class="av">${ic('route')}</span><div class="grow"><div class="t">${e.name} ${e.id === cfg.ev ? raw('<span class="tag ok">Current</span>') : ''}</div>
    <div class="s">${e.start || ''} → ${e.end || ''} · ${e.venue || ''} · ${[...data.yatris.values()].filter(y => y.ev === e.id && !y.deleted).length} yatris</div></div>
    ${e.id !== cfg.ev ? h`<button class="btn sm" data-act="switchev" data-id="${e.id}">Open</button>` : ''}<a class="btn sm" href="#/event/${e.id}">Settings</a></div>`)}</div>`
    : h`<div class="card empty">Create your first trip: its dates, checkpoints, route and card size.</div>`}`;
}
export function eventForm(id) {
  const e = id === 'new' ? { checkpoints: [{ id: 'C1', name: 'Checkpoint 1 (start)' }, { id: 'C2', name: 'Checkpoint 2' }, { id: 'C3', name: 'Checkpoint 3 (far end)' }], rules: {}, cardSize: 'a6' } : data.events.get(id);
  if (!e) return h`<div class="empty">Not found</div>`;
  const R = { ...DEFAULT_RULES, ...e.rules };
  const f = (name, label, attrs = '', v = e[name]) => h`<label class="f"><span>${label}</span><input name="${name}" value="${v ?? ''}" ${raw(attrs)}></label>`;
  return h`<a href="#/events" class="btn ghost sm">← Trips</a><h1>${id === 'new' ? 'New trip' : e.name}</h1>
  <form data-form="event" data-id="${id === 'new' ? '' : id}" class="stack">
    <div class="card form">${f('name', 'Trip name', 'required placeholder="e.g. Shatrunjay Yatra 2026"')}${f('nameHi', 'Trip name in Hindi · यात्रा का नाम', 'required lang="hi" pattern=".*[\\u0900-\\u097F].*" title="Type it in Hindi (देवनागरी)"')}${f('venue', 'Place')}${f('start', 'Start date', 'type="date"')}${f('end', 'End date', 'type="date"')}
      ${f('helpline', 'Helpline number (printed on cards)', 'inputmode="tel"')}${f('helpline2', 'Second helpline', 'inputmode="tel"')}
      ${f('waGroup', 'WhatsApp group invite link', 'placeholder="https://chat.whatsapp.com/…"')}
      ${f('publicUrl', 'Public website for card QR', 'placeholder="https://yatra.example.in"', e.publicUrl || cfg.server || '')}
      <label class="f full"><span>ID card size</span><select name="cardSize"><option value="a6">Lanyard badge — A6, 4 per A4 (bigger QR, fastest scanning)</option><option value="cr80" ${e.cardSize === 'cr80' ? 'selected' : ''}>Credit-card size — CR80, 10 per A4</option></select></label>
      <label class="check full"><input type="checkbox" name="leaderboard" ${e.leaderboard ? 'checked' : ''}> Show leaderboards: rank yatris by yatras on the dashboard and in reports</label></div>
    <div class="card stack"><b>Checkpoints</b><p class="muted small" style="margin:0">Keep the short code stable (C1, C2…). Extra ones like "BUS1" or "MEAL" are used for roll call and never count as yatra.</p>
      <div id="cprows" class="stack">${e.checkpoints.map(c => cpRow(c))}</div>
      <button type="button" class="btn sm" data-act="addcp">${ic('plus')} Add checkpoint</button></div>
    <div class="card stack"><b>One yatra =</b>
      <label class="f"><span>Route — checkpoint codes in walking order, comma separated</span><input name="route" value="${R.route.join(', ')}" required></label>
      <div class="row"><button type="button" class="btn sm" data-act="route6">6 scans: C1, C2, C3, C3, C2, C1</button><button type="button" class="btn sm" data-act="route5">5 scans: C1, C2, C3, C2, C1</button></div>
      <div class="form">
        <label class="f"><span>Missed scans that still count automatically</span><input name="allowedMisses" type="number" min="0" max="3" value="${R.allowedMisses}"></label>
        <label class="f"><span>Repeat scan ignored within (seconds)</span><input name="dedupSeconds" type="number" min="10" value="${R.dedupSeconds}"></label>
        <label class="f"><span>Trip closes after silence of (minutes)</span><input name="maxGapMinutes" type="number" min="10" value="${R.maxGapMinutes}"></label>
        <label class="f"><span>Flag trips faster than (minutes, 0 = off)</span><input name="minTripMinutes" type="number" min="0" value="${R.minTripMinutes}"></label></div>
      <p class="muted small" style="margin:0">0 missed scans = any incomplete trip waits in Review for your approval</p></div>
    <button class="btn primary block">Save trip</button>
    ${id !== 'new' ? h`<button type="button" class="btn danger" data-act="delevent" data-id="${id}">Delete trip</button>` : ''}
  </form>`;
}
export const cpRow = (c = {}) => h`<div class="row cprow"><input name="cpid" value="${c.id || ''}" placeholder="Code" style="width:90px" required><input name="cpname" value="${c.name || ''}" placeholder="Name" class="grow" style="flex:2 1 140px" required><input name="cpnamehi" value="${c.nameHi || ''}" placeholder="नाम (हिंदी)" style="flex:2 1 120px" required lang="hi" pattern=".*[\\u0900-\\u097F].*" title="Type it in Hindi (देवनागरी)"><input name="cpplace" value="${c.place || ''}" placeholder="Where (optional)" style="flex:2 1 140px"><button type="button" class="btn sm danger" data-act="delcp">${ic('x')}</button></div>`;

export function saveEvent(form) {
  const fd = new FormData(form);
  const ids = fd.getAll('cpid').map(s => s.trim().toUpperCase()), names = fd.getAll('cpname'), namesHi = fd.getAll('cpnamehi'), places = fd.getAll('cpplace');
  const checkpoints = ids.map((id, i) => ({ id, name: names[i].trim(), nameHi: namesHi[i].trim(), place: places[i].trim() })).filter(c => c.id);
  if (!isHindi(fd.get('nameHi'))) return toast('The trip name in Hindi (देवनागरी) is required');
  const noHi = checkpoints.filter(c => !isHindi(c.nameHi));
  if (noHi.length) return toast('Add the Hindi name for: ' + noHi.map(c => c.name || c.id).join(', '));
  if (new Set(ids).size !== ids.length) return toast('Checkpoint codes must be unique');
  const route = String(fd.get('route')).split(/[\s,→>-]+/).map(s => s.trim().toUpperCase()).filter(Boolean);
  const bad = route.filter(r => !ids.includes(r));
  if (bad.length) return toast('Route uses unknown checkpoint: ' + bad.join(', '));
  if (route.length < 2) return toast('Route needs at least 2 stops');
  const id = form.dataset.id;
  const prev = id ? data.events.get(id) : {};
  const g = k => String(fd.get(k) || '').trim();
  const e = put('events', { ...prev, id: id || uid(10), name: g('name'), nameHi: g('nameHi'), leaderboard: fd.get('leaderboard') === 'on', venue: g('venue'), start: g('start'), end: g('end'), helpline: g('helpline'), helpline2: g('helpline2'),
    waGroup: g('waGroup'), publicUrl: g('publicUrl').replace(/\/+$/, ''), cardSize: g('cardSize') || 'a6', checkpoints,
    rules: { ...(prev.rules || {}), route, allowedMisses: +fd.get('allowedMisses') || 0, dedupSeconds: +fd.get('dedupSeconds') || 90, maxGapMinutes: +fd.get('maxGapMinutes') || 120, minTripMinutes: +fd.get('minTripMinutes') || 0 } });
  db.scheduleSync();
  if (!id || !cfg.ev) db.saveCfg({ ev: e.id });
  toast('Trip saved'); location.hash = '#/home';
}

// ---------- devices & data ----------
export function devicesView() {
  const devs = [...data.devices.values()].sort((a, b) => (b.lastSeen || 0) - (a.lastSeen || 0));
  return h`<h1>Devices &amp; sync</h1><div class="stack">${syncCard()}
  <div class="card stack"><b>Set up a checkpoint phone</b>
    <p class="muted small" style="margin:0">Install the app on the volunteer's phone, tap "Scan setup code" and scan this. It connects to the server and picks the checkpoint.</p>
    <div class="row">${cps().map(c => h`<button class="btn sm" data-act="setupqr" data-cp="${c.id}">${c.name}</button>`)}<button class="btn sm" data-act="setupqr" data-cp="">Lookup only</button><button class="btn sm dark" data-act="setupqr" data-cp="" data-admin="1">Another Super Admin</button></div></div>
  ${devs.length ? h`<div><h2>Phones seen by the server</h2><div class="list">${devs.map(d => h`<div class="item"><span class="av">${ic(d.role === 'admin' ? 'key' : 'scan')}</span><div class="grow"><div class="t">${d.name || d.by || d.id}</div>
    <div class="s">${d.role === 'admin' ? 'Super Admin' : d.cp ? cpName(d.cp) : 'Lookup'}${d.by ? ' · ' + d.by : ''} · v${d.ver || '?'}</div></div>
    <div style="text-align:right" class="small">${ago(d.lastSeen)}<br>${d.pending ? h`<span class="tag warn">${d.pending} pending</span>` : ''}${Math.abs(d.skew || 0) > 120000 ? h`<span class="tag bad">clock ${Math.round(d.skew / 60000)} min</span>` : ''}</div></div>`)}</div></div>` : ''}
  <div class="card stack"><b>Move data without internet</b><p class="muted small" style="margin:0">Checkpoint phones use "Send my scans". Import those files here; they upload with your next sync.</p>
    <div class="row"><button class="btn grow" data-act="importfile">${ic('down')} Import file</button><button class="btn grow" data-act="exportall">${ic('share')} Full backup</button><button class="btn grow" data-act="exportroster">${ic('share')} Yatri list for offline phones</button></div></div>
  <div class="card stack"><b>Server</b>
    <form data-form="server" class="form"><label class="f"><span>Server address</span><input name="server" value="${cfg.server || ''}" placeholder="https://yatra.example.in"></label>
      <label class="f"><span>Super Admin key</span><input name="key" value="${cfg.key || ''}" autocomplete="off"></label><div class="full"><button class="btn">Save &amp; sync</button></div></form></div>
  <div class="card small muted">This device ${cfg.deviceId} · App ${db.APP_VERSION}</div>
  <button class="btn danger" data-act="reset">Reset this phone</button></div>`;
}
export function setupQR(cp, admin) {
  const e = ev();
  if (cfg.server && !admin && !cfg.scannerKey) return toast('Sync once with the server first to get the checkpoint key');
  const { photo, ...evLite } = e || {};
  // "localhost" on a phone means the phone itself, so hand phones this computer's network address instead.
  const local = /^https?:\/\/(localhost|127\.|\[::1\])/i.test(cfg.server || '');
  const addr = local ? (cfg.lan || [])[0] || '' : cfg.server || '';
  const payload = 'JYCSETUP:' + JSON.stringify({ s: addr, k: admin ? cfg.key : cfg.scannerKey || '', r: admin ? 'admin' : 'scanner', e: cfg.ev, c: cp, ...(!addr && { event: evLite }) });
  sheet(h`<h2 style="margin-top:0">${admin ? 'Super Admin setup' : cp ? cpName(cp) : 'Lookup phone'}</h2>
    <div class="qrbox">${qrSvg(payload, 'L')}</div>
    ${addr ? h`<p class="small" style="margin-bottom:4px">Phone connects to <b>${addr}</b></p>` : ''}
    ${local && !addr ? h`<p class="tag warn">This computer has no network address phones can reach. Join the phones' Wi-Fi, then sync again.</p>` : ''}
    <p class="muted small">${admin ? 'Gives full control — show only to trusted organisers.' : addr ? 'Connects to the server and downloads the yatri list.' : 'No server: after setup, send the phone the "Yatri list for offline phones" file.'}</p>
    <button class="btn primary block" data-act="close">Done</button>`);
}

// ---------- more menu ----------
export function moreView() {
  const c = calc();
  const item = (href, icon, t, s) => h`<a class="item" href="${href}"><span class="av">${ic(icon)}</span><div class="grow"><div class="t">${t}</div><div class="s">${s}</div></div></a>`;
  return h`<h1>More</h1><div class="list">
    ${item('#/review', 'flag', `Review${c.review.length ? ` (${c.review.length})` : ''}`, 'Approve incomplete trips, check fast ones')}
    ${item('#/rollcall', 'list', 'Roll call · हाज़िरी', 'Who is missing at the bus, meal hall…')}
    ${item('#/cards', 'card', 'ID cards', 'Print QR cards for yatris')}
    ${item('#/event/' + cfg.ev, 'route', 'Trip settings', 'Checkpoints, route, helpline, card size')}
    ${item('#/events', 'route', 'All trips', 'Create or switch trip')}
    ${item('#/devices', 'sync', 'Devices & sync', 'Set up checkpoint phones, backups')}
    ${item('#/recent', 'list', 'Scans from this phone', 'Recent scans and their sync state')}
    ${ev()?.waGroup ? item(ev().waGroup, 'wa', 'Trip WhatsApp group', 'Open the group') : ''}
  </div><p class="footer-credit">JYC Jodhpur · Created by <b>Draveta Technologies</b></p>`;
}
