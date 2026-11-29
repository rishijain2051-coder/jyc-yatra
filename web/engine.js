// Yatra counting engine. Pure functions, shared by the web app and the server.
// A yatra = one pass over `route` (ordered checkpoint ids). Scans are immutable events;
// counts are always recomputed from scans + adjustments, so merging offline data never conflicts.

export const DEFAULT_RULES = {
  route: ['C1', 'C2', 'C3', 'C3', 'C2', 'C1'],
  allowedMisses: 0,      // missed stops that still count automatically; more → admin review
  dedupSeconds: 90,      // same checkpoint again within this window = duplicate scan
  maxGapMinutes: 120,    // longer silence closes the trip in progress
  minTripMinutes: 8,     // faster trips are counted but flagged
  tzOffsetMinutes: 330,  // IST; decides which calendar day a trip belongs to
};

export const COUNTED = new Set(['ok', 'auto', 'credited']);

export const dayKey = (t, tz = 330) => new Date(t + tz * 60000).toISOString().slice(0, 10);

export function computeAll(scans, adjustments = [], rules = {}, now = Date.now()) {
  const R = { ...DEFAULT_RULES, ...rules };
  const route = R.route, N = route.length, M = R.allowedMisses | 0;
  // How many stops may be skipped while still treating scans as one trip (for review), not for counting.
  const skip = Math.max(M, Math.floor(N / 2) - 1);
  const live = adjustments.filter(a => !a.deleted);
  const ids = kind => new Set(live.filter(a => a.kind === kind).map(a => a.scanId));
  const voidScan = ids('voidScan'), credit = ids('credit'), voidTrip = ids('void'), okFast = ids('okfast');

  const byYatri = new Map();
  const get = yid => {
    if (!byYatri.has(yid)) byYatri.set(yid, { trips: [], manual: [], orphans: [], dups: 0, byDay: {}, total: 0 });
    return byYatri.get(yid);
  };
  const groups = new Map();
  for (const s of scans) {
    if (voidScan.has(s.id) || !route.includes(s.cp) || !s.yid) continue;
    if (!groups.has(s.yid)) groups.set(s.yid, []);
    groups.get(s.yid).push(s);
  }

  for (const [yid, list] of groups) {
    const y = get(yid);
    list.sort((a, b) => a.t - b.t || (a.id < b.id ? -1 : 1));
    const kept = [];
    for (const s of list) {
      const p = kept[kept.length - 1];
      if (p && p.cp === s.cp && s.t - p.t < R.dedupSeconds * 1000) { y.dups++; continue; }
      kept.push(s);
    }

    const open = (s, shared = false) => {
      const j = route.findIndex((c, i) => c === s.cp && i <= skip);
      if (j < 0) return null;
      const stops = Array(N).fill(null); stops[j] = s;
      return { stops, pos: j + 1, misses: j, last: s.t, shared, sharedId: shared ? s.id : null };
    };
    const close = (tr, atEnd = false) => {
      const got = tr.stops.filter(Boolean);
      if (tr.shared && got.length === 1) return; // end scan of previous trip, nothing new
      if (got.length === 1 && N > 1) { y.orphans.push(got[0].id); return; } // a lone scan is not a trip
      const missed = tr.stops.flatMap((s, i) => (s ? [] : [i]));
      const scanIds = got.map(s => s.id);
      // The shared start scan also ends the previous trip, so corrections key only to scans this trip owns.
      const own = scanIds.filter(id => id !== tr.sharedId);
      const has = set => own.some(id => set.has(id));
      // Unfinished trip whose last scan is recent: the yatri is probably still walking.
      const walking = atEnd && missed.length > M && now - tr.last < R.maxGapMinutes * 60000;
      const status = has(voidTrip) ? 'void' : !missed.length ? 'ok' : missed.length <= M ? 'auto' : has(credit) ? 'credited' : walking ? 'open' : 'partial';
      const first = got[0], last = got[got.length - 1];
      const mins = (last.t - first.t) / 60000;
      y.trips.push({
        id: own[0], yid, day: dayKey(first.t, R.tzOffsetMinutes), start: first.t, end: last.t, mins,
        missed, scanIds, own, stops: tr.stops.map(s => s && { id: s.id, cp: s.cp, t: s.t, dev: s.dev, by: s.by }),
        status, counted: COUNTED.has(status),
        fast: COUNTED.has(status) && R.minTripMinutes > 0 && mins < R.minTripMinutes && !has(okFast),
      });
    };

    let tr = null;
    for (const s of kept) {
      if (tr && s.t - tr.last > R.maxGapMinutes * 60000) { close(tr); tr = null; }
      if (tr) {
        let j = -1;
        for (let i = tr.pos; i < N && i - tr.pos + tr.misses <= skip; i++) if (route[i] === s.cp) { j = i; break; }
        if (j >= 0) {
          tr.misses += j - tr.pos; tr.stops[j] = s; tr.pos = j + 1; tr.last = s.t; tr.shared = false;
          if (tr.pos === N) {
            close(tr);
            // Out-and-back route: the finishing scan also starts the next yatra.
            tr = route[0] === route[N - 1] ? open(s, true) : null;
          }
          continue;
        }
        close(tr);
      }
      tr = open(s);
      if (!tr) y.orphans.push(s.id);
      else if (tr.pos === N) { close(tr); tr = null; }
    }
    if (tr) close(tr, true);
  }

  for (const a of live) if (a.kind === 'manual' && a.yid) get(a.yid).manual.push(a);

  const review = [];
  for (const y of byYatri.values()) {
    for (const t of y.trips) {
      if (t.counted) y.byDay[t.day] = (y.byDay[t.day] || 0) + 1;
      if (t.status === 'partial' || t.fast) review.push(t);
    }
    for (const a of y.manual) y.byDay[a.day] = (y.byDay[a.day] || 0) + (Number(a.delta) || 0);
    y.total = Object.values(y.byDay).reduce((a, b) => a + b, 0);
  }
  review.sort((a, b) => b.start - a.start);
  return { byYatri, review, rules: R };
}

// Sum of a yatri's counts between two YYYY-MM-DD days (inclusive). Empty bounds = open.
export const countIn = (y, from, to) =>
  !y ? 0 : Object.entries(y.byDay).reduce((n, [d, c]) => n + ((!from || d >= from) && (!to || d <= to) ? c : 0), 0);
