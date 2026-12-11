/* OnCamino planner engine: plans, edits and the one rule check.

   A plan is a list of nights. Each day: { n, lab, km, from, date, nights, rest, dist, up, dn }.
   date is an ISO day ("2027-05-10"); nights >= 1; rest = 1 when one of the nights is a rest day.
   Bookings: { "2027-05-13|Larrasoaña": { nights: 1 } } — a booked night never moves unless the
   pilgrim says it moved.

   Every button is one edit. An edit never rebuilds the trip: it changes the day it was made on,
   re-splits only the days between the booked night before it and the booked night after it
   (or the trip's start/end), and keeps every other day exactly: stops, km, dates, rest nights.
   The result is then checked with one rule (check()); a change that breaks it is refused and the
   plan is left as it was. */
"use strict";

var DAY = 864e5;
function d(iso) { return new Date(iso + "T00:00:00Z"); }
function iso(date) { return date.toISOString().slice(0, 10); }
function addDays(isoDay, n) { return iso(new Date(d(isoDay).getTime() + n * DAY)); }
function daysBetween(a, b) { return Math.round((d(b) - d(a)) / DAY); }
function keyOf(day) { return day.date + "|" + day.n; }

/* ---------- limits ---------- */
function limits(inputs) {
  if (inputs.mode === "foot") {
    var l = [18, 22, 28, 32][inputs.pace] || 22;
    return { km: inputs.pace === 0 ? 21 : Math.min(l * 1.12, l + 3), wh: null };
  }
  if (inputs.mode === "ebike") {
    var w = inputs.batteryWh || 750, r = inputs.reservePct == null ? 20 : inputs.reservePct;
    return { km: 100, wh: w * (1 - r / 100) };
  }
  return { km: 100, wh: null };
}
function target(inputs) {
  if (inputs.mode === "foot") { return inputs.pace === 0 ? 16.5 : [15, 20, 25, 30][inputs.pace] || 20; }
  return (inputs.mode === "ebike" ? [55, 75, 95] : [50, 70, 90, 100])[inputs.pace] || 70;
}
function wh(day) { return day.dist * 6 + (day.up || 0) * 0.22; }

/* Is this day over the plan's limit? */
function overLimit(day, inputs) {
  var L = limits(inputs);
  if (day.dist > L.km + 0.05) { return true; }
  if (L.wh !== null && wh(day) > L.wh) { return true; }
  return false;
}

/* ---------- making a day ---------- */
function mkDay(route, inputs, fromKm, place, date, nights, rest) {
  var dist = route.dist(fromKm, place.km, inputs.mode), ud = route.updn(fromKm, place.km);
  return { n: place.n, lab: place.lab, km: place.km, from: fromKm, date: date, nights: nights, rest: rest ? 1 : 0,
    dist: Math.round(dist * 10) / 10, up: Math.round(ud[0] / 10) * 10, dn: Math.round(ud[1] / 10) * 10 };
}

/* ---------- a fresh plan (used for new trips only; edits never call this) ---------- */
function build(route, inputs) {
  var startKm = route.kmOf(inputs.start), endKm = inputs.end ? route.kmOf(inputs.end) : route.endKm;
  var t = target(inputs), L = limits(inputs), days = [], cur = startKm, date = inputs.date, guard = 0, sinceRest = 0;
  var restTowns = inputs.rest === "few" ? ["Burgos", "León"] : (inputs.rest === "auto" ? ["Pamplona", "Logroño", "Burgos", "León", "Astorga"] : []);
  while (cur < endKm - 0.05 && guard++ < 200) {
    var best = null, bs = 1e9;
    for (var i = 0; i < route.places.length; i++) {
      var p = route.places[i];
      if (p.km <= cur + 0.3) { continue; }
      if (p.km > endKm + 0.05) { break; }
      var dk = route.dist(cur, p.km, inputs.mode);
      if (best && dk > L.km) { break; }
      if (p.km < endKm - 0.05 && !route.canSleep(p, inputs, d(date))) { continue; }
      var day = mkDay(route, inputs, cur, p, date, 1, 0);
      if (best && L.wh !== null && wh(day) > L.wh) { break; }
      var sc = Math.abs(dk - t) + (p.t === "m" ? 0 : 1.5) + (p.km < endKm - 0.05 && route.dist(p.km, endKm, inputs.mode) < t * 0.4 ? 12 : 0);
      if (restTowns.indexOf(p.n) >= 0 && dk > t * 0.6) { sc -= 4; }
      if (sc < bs) { bs = sc; best = p; }
    }
    if (!best) { break; }
    var rest = restTowns.indexOf(best.n) >= 0 && best.km < endKm - 0.05 && sinceRest >= 3 ? 1 : 0;
    var nights = 1 + rest + (best.km >= endKm - 0.05 && inputs.rest !== "none" ? 1 : 0);
    days.push(mkDay(route, inputs, cur, best, date, nights, rest));
    sinceRest = rest ? 0 : sinceRest + 1;
    date = addDays(date, nights); cur = best.km;
  }
  return { inputs: inputs, days: days, bookings: {} };
}

/* ---------- re-split a stretch evenly ----------
   From the stop at fromKm, leaving on leaveDate, reach toPlace arriving exactly on arriveDate.
   anchors: stops in between that must stay (rest nights, chosen stops) with their nights.
   Picks the stops that make the longest day as short as possible. Returns null if impossible. */
function spread(route, inputs, fromKm, leaveDate, toPlace, arriveDate, anchors) {
  var extra = 0; anchors.forEach(function (a) { extra += (a.nights || 1) - 1; });
  var K = daysBetween(leaveDate, arriveDate) + 1 - extra;
  if (K < 1) { return null; }
  var C = route.places.filter(function (p) {
    return p.km > fromKm + 0.3 && p.km < toPlace.km - 0.3 && route.canSleep(p, inputs, d(leaveDate)) &&
      !anchors.some(function (a) { return Math.abs(a.km - p.km) < 0.05; });
  }).map(function (p) { return { p: p }; });
  anchors.forEach(function (a) { C.push({ p: route.placeAt(a.km) || a, an: a }); });
  C.sort(function (x, y) { return x.p.km - y.p.km; });
  var pts = [{ p: { km: fromKm } }].concat(C).concat([{ p: toPlace }]), M = pts.length, INF = 1e9;
  var anI = []; pts.forEach(function (q, i) { if (q.an) { anI.push(i); } });
  var best = [], from = [];
  for (var k = 0; k <= K; k++) { best.push(new Array(M).fill(INF)); from.push(new Array(M).fill(-1)); }
  best[0][0] = 0;
  for (var k2 = 1; k2 <= K; k2++) {
    for (var v = 1; v < M; v++) {
      if ((k2 < K) === (v === M - 1)) { continue; }
      for (var u = 0; u < v; u++) {
        if (best[k2 - 1][u] >= INF) { continue; }
        if (anI.some(function (w) { return w > u && w < v; })) { continue; }
        var dk = route.dist(pts[u].p.km, pts[v].p.km, inputs.mode);
        if (dk < 5 && v !== M - 1) { continue; }
        var sc = Math.max(best[k2 - 1][u], dk);
        if (sc < best[k2][v] - 1e-9) { best[k2][v] = sc; from[k2][v] = u; }
      }
    }
  }
  if (best[K][M - 1] >= INF) { return null; }
  var path = [], vv = M - 1;
  for (var k3 = K; k3 > 0; k3--) { path.unshift(vv); vv = from[k3][vv]; }
  var out = [], prev = fromKm, date = leaveDate;
  path.forEach(function (pi) {
    var q = pts[pi], nights = q.an ? q.an.nights : 1, rest = q.an ? q.an.rest : 0;
    out.push(mkDay(route, inputs, prev, q.p, date, nights, rest));
    prev = q.p.km; date = addDays(date, nights);
  });
  return out;
}

/* ---------- edits ---------- */
function clone(plan) { return JSON.parse(JSON.stringify(plan)); }
function bookedAt(plan, day) { return !!plan.bookings[keyOf(day)]; }

/* Rebuild days i+1.. after a change at day i, keeping everything else:
   - before the next booked night: re-split evenly so the booking keeps its date (rest nights kept);
   - no booking after: later days keep their stops and shift by the change in nights. */
function relink(route, plan, i, oldDays) {
  var days = plan.days, inputs = plan.inputs, cur = days[i];
  var leave = addDays(cur.date, cur.nights), nb = -1;
  for (var j = i + 1; j < oldDays.length; j++) { if (bookedAt(plan, oldDays[j])) { nb = j; break; } }
  var tail = oldDays.slice(i + 1).filter(function (y) { return y.km > cur.km + 0.05; });
  if (nb < 0) {
    var out = [], prev = cur.km, date = leave;
    tail.forEach(function (y) { var z = mkDay(route, inputs, prev, route.placeAt(y.km) || y, date, y.nights, y.rest); out.push(z); prev = y.km; date = addDays(date, y.nights); });
    plan.days = days.slice(0, i + 1).concat(out);
    return { ok: true };
  }
  var B = oldDays[nb];
  if (B.km <= cur.km + 0.05) { return { ok: false, why: "booking", booking: B }; }
  var between = tail.filter(function (y) { return y.km < B.km - 0.05; });
  /* fast path: if the dates still line up, keep the days as they are */
  var date2 = leave, same = true;
  between.forEach(function (y) { if (y.date !== date2) { same = false; } date2 = addDays(date2, y.nights); });
  var keptAll = same && date2 === B.date && (between.length ? between[0].from === cur.km : B.from === cur.km);
  var mid;
  if (keptAll) {
    mid = between;
  } else {
    var anchors = between.filter(function (y) { return y.nights > 1 || y.pinned; });
    mid = spread(route, inputs, cur.km, leave, route.placeAt(B.km) || B, B.date, anchors);
    if (!mid) { return { ok: false, why: "booking", booking: B, anchors: anchors }; }
    mid = mid.slice(0, -1);
  }
  var prevKm = mid.length ? mid[mid.length - 1].km : cur.km;
  var Bn = mkDay(route, inputs, prevKm, route.placeAt(B.km) || B, B.date, B.nights, B.rest);
  plan.days = days.slice(0, i + 1).concat(mid).concat([Bn]).concat(oldDays.slice(nb + 1));
  return { ok: true };
}

/* One edit. kind: "nightPlus" | "nightMinus" | "restDay" | "stopAt" | "stopSooner" | "goFurther".
   Returns { plan, ok, reason, changed } — plan is the new plan, or the old one unchanged when refused. */
function edit(route, plan0, kind, i, arg) {
  var plan = clone(plan0), days = plan.days, x = days[i], inputs = plan.inputs;
  if (!x) { return refuse(plan0, "noday"); }
  var oldDays = clone(plan0.days);
  if (kind === "nightPlus" || kind === "restDay") {
    x.nights += 1; if (kind === "restDay") { x.rest = 1; }
  } else if (kind === "nightMinus") {
    if (x.nights <= 1) { return refuse(plan0, "already one night"); }
    x.nights -= 1; if (x.rest && x.nights === 1) { x.rest = 0; }
  } else if (kind === "stopAt" || kind === "stopSooner" || kind === "goFurther") {
    var to = kind === "stopAt" ? route.placeAt(arg) : nextStop(route, plan, i, kind === "goFurther" ? 1 : -1);
    if (!to) { return refuse(plan0, kind === "goFurther" ? "no further stop" : "no sooner stop"); }
    if (i === days.length - 1 && kind !== "goFurther" && route.dist(to.km, x.km, inputs.mode) < (inputs.mode === "foot" ? 8 : 20)) {
      return refuse(plan0, "tiny last day");
    }
    var nx = mkDay(route, inputs, x.from, to, x.date, 1, 0); nx.pinned = 1;
    days[i] = nx;
    if (i === days.length - 1 && to.km < oldDays[i].km - 0.05) {
      /* the last day stopped sooner: the old end becomes the next day */
      oldDays.push(oldDays[i]);
    }
  } else {
    return refuse(plan0, "unknown edit");
  }
  var r = relink(route, plan, i, oldDays);
  if (!r.ok) { return refuse(plan0, r.why, r); }
  var minLast = inputs.mode === "foot" ? 8 : 20, nL = plan.days[plan.days.length - 1], oL = plan0.days[plan0.days.length - 1];
  if (plan.days.length > 1 && nL.dist < minLast && oL.dist >= minLast) { return refuse(plan0, "tiny last day"); }
  var c = check(plan0, plan, [oldDays[i].km, days[i].km]);
  if (c.length) { return refuse(plan0, "rule", { problems: c }); }
  return { plan: plan, ok: true, changed: changedDays(plan0, plan) };
}
function refuse(plan, reason, extra) { return { plan: plan, ok: false, reason: reason, detail: extra || null }; }

function nextStop(route, plan, i, dir) {
  var x = plan.days[i], inputs = plan.inputs, minD = inputs.mode === "foot" ? 5 : 20;
  var ps = route.places.filter(function (p) { return route.canSleep(p, inputs, d(x.date)); });
  if (dir < 0) {
    var c = ps.filter(function (p) { return p.km < x.km - 0.05 && route.dist(x.from, p.km, inputs.mode) >= minD; });
    return c.length ? c[c.length - 1] : null;
  }
  var nx = plan.days[i + 1];
  var c2 = ps.filter(function (p) { return p.km > x.km + 0.05 && (!nx || p.km < nx.km + 0.05); });
  return c2.length ? c2[0] : null;
}

/* ---------- the one rule ---------- */
/* A change is refused if, after it:
   1. a day is over the limit AND it is new or longer than before (an unchanged day never refuses);
   2. a booked night is not in the plan on its date;
   3. a rest night of the old plan disappeared (unless the edit was on that stop);
   4. days are not in order (dates and km increase, each day starts where the last ended). */
function check(before, after, exemptKm) {
  var probs = [], inputs = after.inputs, oldPk = {}, oldTo = {};
  before.days.forEach(function (y) { oldPk[pk(y)] = y; if (!oldTo[y.n] || oldTo[y.n] < y.dist) { oldTo[y.n] = y.dist; } });
  after.days.forEach(function (y) {
    if (oldPk[pk(y)]) { return; }
    if (overLimit(y, inputs) && !(oldTo[y.n] !== undefined && y.dist <= oldTo[y.n] + 0.5)) {
      probs.push({ rule: "limit", day: y.n, dist: y.dist, wh: Math.round(wh(y)) });
    }
  });
  var have = {}; after.days.forEach(function (y) { have[keyOf(y)] = 1; });
  Object.keys(after.bookings || {}).forEach(function (k) { if (!have[k]) { probs.push({ rule: "booking", key: k }); } });
  var after2 = {}; after.days.forEach(function (y) { after2[y.km.toFixed(2)] = y; });
  before.days.forEach(function (y) {
    if (y.rest && !(exemptKm !== undefined && exemptKm.some(function (e) { return Math.abs(e - y.km) < 0.05; }))) { var z = after2[y.km.toFixed(2)]; if (!z || !z.rest) { probs.push({ rule: "rest", day: y.n }); } }
  });
  for (var i = 1; i < after.days.length; i++) {
    var a = after.days[i - 1], b = after.days[i];
    if (b.date !== addDays(a.date, a.nights) || b.km <= a.km || Math.abs(b.from - a.km) > 0.05) { probs.push({ rule: "order", at: i }); break; }
  }
  return probs;
}
function pk(y) { return Math.round(y.from * 10) + "-" + Math.round(y.km * 10); }

function changedDays(a, b) {
  var old = {}; a.days.forEach(function (y) { old[pk(y) + "|" + y.nights] = y; });
  return b.days.filter(function (y) { return !old[pk(y) + "|" + y.nights]; }).map(function (y) { return y.n; });
}

module.exports = { build: build, edit: edit, check: check, limits: limits, overLimit: overLimit, spread: spread, addDays: addDays, keyOf: keyOf };
