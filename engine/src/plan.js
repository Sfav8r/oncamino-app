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

/* ---------- limits ----------
   One limit everywhere: building, every edit, settings changes and the check all use overLimit().
   Walking: Easy 21 km; other paces the pace plus 12% (at most +3 km).
   Bicycle: by pace (Easy 60, Moderate 80, Strong 100, Very strong 115 km of effort), where effort
   adds 1 km for every 40 m of climbing above 500 m, so a 1,300 m day counts 20 km longer.
   E-bike: 100 km and the usable battery (battery minus reserve). Never any slack on the battery.
   A day that ends at a booked night may be a little over: walking +1 km, bicycle +6%. */
function limits(inputs) {
  if (inputs.mode === "foot") {
    /* decision 11 Dec (E34, E8): a walker's limit is the pace's own number. A day may only go over it when no bed
       of the plan's kind fits in between (canSplit), or by up to 1 km into a booked night. */
    return { km: [18, 22, 28, 32][inputs.pace] || 22, wh: null };
  }
  if (inputs.mode === "ebike") {
    var w = inputs.batteryWh || 750, r = inputs.reservePct == null ? 20 : inputs.reservePct;
    return { km: 100, wh: w * (1 - r / 100) };
  }
  return { km: [60, 80, 100, 115][inputs.pace] || 80, wh: null };
}
function target(inputs) {
  if (inputs.mode === "foot") { return inputs.pace === 0 ? 16.5 : [15, 20, 25, 30][inputs.pace] || 20; }
  return (inputs.mode === "ebike" ? [55, 75, 95] : [45, 65, 85, 100])[inputs.pace] || 65;
}
function wh(day) { return day.dist * 6 + (day.up || 0) * 0.22; }
function effort(day, inputs) { return inputs.mode === "bike" ? day.dist + Math.max(0, (day.up || 0) - 500) / 40 : day.dist; }

/* Is this day over the plan's limit? booked = the day ends at a booked night. */
function overLimit(day, inputs, booked) {
  var L = limits(inputs), slack = !booked ? 0 : (inputs.mode === "foot" ? 1 : L.km * 0.06);
  if (effort(day, inputs) > L.km + slack + 0.05) { return true; }
  if (L.wh !== null && wh(day) > L.wh) { return true; }
  return false;
}
/* A day no stop can split (no place to sleep in between, e.g. Saint-Jean to Roncesvalles by bike): it stays as it
   is, with the plan's usual warning, and never blocks a change elsewhere. */
function canSplit(route, inputs, y) {
  /* the Pyrenees day: Saint-Jean -> Roncesvalles is the classic single stage for Moderate and faster walkers (Easy stops at Orisson or Valcarlos) */
  var kRo = route.kmOf("Roncesvalles");
  if (inputs.mode === "foot" && inputs.pace >= 1 && kRo !== null && y.from < 0.3 && Math.abs(y.km - kRo) < 0.1) { return false; }
  return route.places.some(function (p) { return p.km > y.from + 0.1 && p.km < y.km - 0.1 && route.canSleep(p, inputs, d(y.date)) && route.dist(y.from, p.km, inputs.mode, inputs.road, d(y.date)) >= 3 && route.dist(p.km, y.km, inputs.mode, inputs.road, d(y.date)) >= 3; });
}
function dayBooked(plan, day) { return !!(plan.bookings && plan.bookings[keyOf(day)]); }

/* ---------- making a day ---------- */
function mkDay(route, inputs, fromKm, place, date, nights, rest) {
  var dist = route.dist(fromKm, place.km, inputs.mode, inputs.road, d(date)), ud = route.updn(fromKm, place.km, inputs.mode, d(date));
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
      if (p.km <= cur + 0.1) { continue; }
      if (p.km > endKm + 0.05) { break; }
      var dk = route.dist(cur, p.km, inputs.mode, inputs.road, d(date));
      if (best && dk > L.km * 1.3) { break; }
      if (p.km < endKm - 0.05 && !route.canSleep(p, inputs, d(date))) { continue; }
      var day = mkDay(route, inputs, cur, p, date, 1, 0);
      if (best && overLimit(day, inputs) && canSplit(route, inputs, day)) { continue; }
      var sc = Math.abs(dk - t) + (p.t === "m" ? 0 : 1.5) + (p.km < endKm - 0.05 && route.dist(p.km, endKm, inputs.mode, inputs.road, d(date)) < t * 0.4 ? 12 : 0);
      if (restTowns.indexOf(p.n) >= 0 && dk > t * 0.6) { sc -= 4; }
      /* after a Valcarlos night, walkers finish the climb at Roncesvalles (11.9 km), as the main planner does */
      if (inputs.mode === "foot" && route.VC && Math.abs(cur - route.VC.km) < 0.05 && p.n === "Roncesvalles") { sc -= 20; }
      if (sc < bs) { bs = sc; best = p; }
    }
    if (!best) { break; }
    var rest = restTowns.indexOf(best.n) >= 0 && best.km < endKm - 0.05 && sinceRest >= 3 ? 1 : 0;
    var nights = 1 + rest + (best.km >= endKm - 0.05 && inputs.rest !== "none" ? 1 : 0);
    days.push(mkDay(route, inputs, cur, best, date, nights, rest));
    sinceRest = rest ? 0 : sinceRest + 1;
    date = addDays(date, nights); cur = best.km;
  }
  /* a tiny last day (under 8 km on foot, 20 km by bike): ride on to the end the day before if that fits, or share
     the last two days more evenly */
  var minLast = inputs.mode === "foot" ? 8 : 20, L2 = days[days.length - 1], P2 = days[days.length - 2];
  if (P2 && L2.dist < minLast && !P2.rest && P2.nights === 1) {
    var mg = mkDay(route, inputs, P2.from, placeOf(route, L2), P2.date, L2.nights, L2.rest);
    if (!overLimit(mg, inputs) || !canSplit(route, inputs, mg)) { days.splice(days.length - 2, 2, mg); }
    else {
      var bestM = null, bsM = 1e9;
      route.places.forEach(function (p) {
        if (p.km <= P2.from + 0.1 || p.km >= L2.km - 0.1 || !route.canSleep(p, inputs, d(P2.date))) { return; }
        var a = mkDay(route, inputs, P2.from, p, P2.date, 1, 0), b = mkDay(route, inputs, p.km, placeOf(route, L2), addDays(P2.date, 1), L2.nights, L2.rest);
        if (overLimit(a, inputs) || overLimit(b, inputs) || b.dist < minLast) { return; }
        var sc = Math.abs(a.dist - b.dist) + (p.t === "s" ? 3 : 0);
        if (sc < bsM) { bsM = sc; bestM = [a, b]; }
      });
      if (bestM) { days.splice(days.length - 2, 2, bestM[0], bestM[1]); }
    }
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
    return p.km > fromKm + 0.1 && p.km < toPlace.km - 0.1 && route.canSleep(p, inputs, d(leaveDate)) &&
      !anchors.some(function (a) { return Math.abs(a.km - p.km) < 0.05; });
  }).map(function (p) { return { p: p }; });
  anchors.forEach(function (a) { C.push({ p: route.placeAt(a.km) || a, an: a }); });
  C.sort(function (x, y) { return x.p.km - y.p.km; });
  var pts = [{ p: { km: fromKm } }].concat(C).concat([{ p: toPlace }]), M = pts.length, INF = 1e9;
  var anI = []; pts.forEach(function (q, i) { if (q.an) { anI.push(i); } });
  /* cost of a day from u to v: a day over the limit costs far more than any day within it;
     within it, the closer to the pace the better. (Minimizing only the longest day let every
     other day grow up to it.) */
  var t = target(inputs), cost = [], c0s = 0;
  for (var u0 = 0; u0 < M; u0++) {
    cost.push(new Array(M).fill(INF));
    for (var v0 = u0 + 1; v0 < M; v0++) {
      var dk0 = route.dist(pts[u0].p.km, pts[v0].p.km, inputs.mode, inputs.road, d(leaveDate));
      if (dk0 < 5 && v0 !== M - 1) { continue; }
      var ud = route.updn(pts[u0].p.km, pts[v0].p.km, inputs.mode, d(leaveDate)), dy = { dist: dk0, up: ud[0] }, ef = effort(dy, inputs);
      var over = overLimit(dy, inputs, v0 === M - 1) && canSplit(route, inputs, { from: pts[u0].p.km, km: pts[v0].p.km, date: leaveDate }), L = limits(inputs);
      if (v0 !== M - 1 && pts[v0].p.t === "s" && !pts[v0].an) { c0s = 6; } else { c0s = 0; } /* prefer stage towns (Zubiri, Pamplona) to small stops */
      var c0 = (ef - t) * (ef - t) + c0s;
      if (over) { c0 += 1e6 * (1 + Math.max(0, ef - L.km) + (L.wh !== null ? Math.max(0, wh(dy) - L.wh) / 10 : 0)); }
      cost[u0][v0] = c0;
    }
  }
  var best = [], from = [];
  for (var k = 0; k <= K; k++) { best.push(new Array(M).fill(INF)); from.push(new Array(M).fill(-1)); }
  best[0][0] = 0;
  for (var k2 = 1; k2 <= K; k2++) {
    for (var v = 1; v < M; v++) {
      if ((k2 < K) === (v === M - 1)) { continue; }
      for (var u = 0; u < v; u++) {
        if (best[k2 - 1][u] >= INF || cost[u][v] >= INF) { continue; }
        if (anI.some(function (w) { return w > u && w < v; })) { continue; }
        var sc = best[k2 - 1][u] + cost[u][v];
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
function bookingOf(plan, name) {
  var ks = Object.keys(plan.bookings || {});
  for (var i = 0; i < ks.length; i++) {
    var k = ks[i], j = k.indexOf("|");
    if (k.slice(j + 1) === name) { return { key: k, date: k.slice(0, j), n: name, nights: plan.bookings[k].nights || 1 }; }
  }
  return null;
}
function moveBookingRaw(plan, name, to) {
  var b = bookingOf(plan, name); if (!b) { return false; }
  var v = plan.bookings[b.key]; delete plan.bookings[b.key]; plan.bookings[to + "|" + name] = v; return true;
}
function placeOf(route, y) { return route.placeAt(y.km) || y; }

/* After day i is settled, rebuild the days after it, keeping everything else:
   - up to the next booked night: keep the days if the dates still line up, else re-split evenly so the
     booking lands on its booked date (rest nights and chosen stops stay where they are);
   - if that booking itself moved, carry on to the booking after it;
   - after the last booking: later days keep their stops and shift by the change in nights.
   i = -1 means "from the start of the trip". */
function relink(route, plan, i, oldDays) {
  var inputs = plan.inputs, days = plan.days.slice(0, i + 1);
  var cur = i >= 0 ? days[i] : { km: oldDays[0].from, date: oldDays[0].date, nights: 0 };
  var rest = oldDays.filter(function (y) { return y.km > cur.km + 0.05; }), guard = 0;
  for (;;) {
    if (guard++ > 30) { return { ok: false, why: "loop" }; }
    var leave = addDays(cur.date, cur.nights), nb = -1;
    for (var j = 0; j < rest.length; j++) { if (bookingOf(plan, rest[j].n)) { nb = j; break; } }
    if (nb < 0) {
      var prev = cur.km, date = leave;
      rest.forEach(function (y) { var z = mkDay(route, inputs, prev, placeOf(route, y), date, y.nights, y.rest); if (y.pinned) { z.pinned = 1; } days.push(z); prev = y.km; date = addDays(date, y.nights); });
      break;
    }
    var B = rest[nb], bk = bookingOf(plan, B.n), between = rest.slice(0, nb);
    var date2 = leave, prevKm = cur.km, same = true;
    between.forEach(function (y) { if (y.date !== date2 || Math.abs(y.from - prevKm) > 0.05) { same = false; } date2 = addDays(date2, y.nights); prevKm = y.km; });
    var mid;
    if (same && date2 === bk.date && Math.abs(B.from - prevKm) < 0.05) {
      mid = between;
    } else {
      /* E40: the smallest change first: keep every old stop and absorb the difference next to the change
         (merge two days, or split one) before re-spreading the whole stretch */
      mid = localFit(route, inputs, cur, leave, between, B, bk.date);
      if (!mid) {
        var anchors = between.filter(function (y) { return y.nights > 1 || y.pinned; });
        var sp = spread(route, inputs, cur.km, leave, placeOf(route, B), bk.date, anchors);
        if (!sp) { return { ok: false, why: "booking", booking: B.n, date: bk.date }; }
        mid = sp.slice(0, -1);
      }
    }
    var pk2 = mid.length ? mid[mid.length - 1].km : cur.km;
    var Bn = mkDay(route, inputs, pk2, placeOf(route, B), bk.date, B.nights, B.rest);
    days = days.concat(mid, [Bn]);
    rest = rest.slice(nb + 1);
    /* the days after the booking stay as they are only if they still start there (a booked town that wasn't a
       stop before is inserted: the next day then starts from it, and later dates follow on) */
    if (Bn.date === B.date && Bn.nights === B.nights && (!rest.length || Math.abs(rest[0].from - Bn.km) < 0.05)) { days = days.concat(rest); break; }
    cur = Bn;
  }
  plan.days = days;
  return { ok: true };
}

/* Days from cur (leaving on leave) through the old stops in between to booked stop B on arriveDate, changing as
   few days as possible: the same stops if the nights add up; one stop dropped (two days merged) if there is one
   night too many; one day split if there is one night too few. Every day within the limit, or null. */
function localFit(route, inputs, cur, leave, between, B, arriveDate) {
  if (!arriveDate || !leave) { return null; }
  var need = daysBetween(leave, arriveDate), have = 0; between.forEach(function (y) { have += y.nights; });
  var mk = function (stops) {
    var out = [], prev = cur.km, date = leave;
    for (var k = 0; k < stops.length; k++) { var y = stops[k], z = mkDay(route, inputs, prev, placeOf(route, y), date, y.nights, y.rest); if (y.pinned) { z.pinned = 1; } out.push(z); prev = y.km; date = addDays(date, y.nights); }
    var last = mkDay(route, inputs, prev, placeOf(route, B), date, 1, 0);
    if (date !== arriveDate) { return null; }
    if (out.concat([last]).some(function (z, k2) { return overLimit(z, inputs, k2 === out.length) && canSplit(route, inputs, z); })) { return null; }
    return out;
  };
  /* re-spread the smallest window after the change; the stops after the window keep their own dates */
  var windowFit = function () {
    var sum = 0, dates = [];
    for (var q = between.length - 1; q >= 0; q--) { dates[q] = addDays(arriveDate, -(sum + between[q].nights)); sum += between[q].nights; }
    for (var w = 0; w < between.length; w++) {
      if (between[w].pinned || between[w].nights > 1) { /* keep anchors inside the window */ }
      if (daysBetween(leave, dates[w]) < 1) { continue; }
      var anc = between.slice(0, w).filter(function (y) { return y.nights > 1 || y.pinned; });
      var sp = spread(route, inputs, cur.km, leave, placeOf(route, between[w]), dates[w], anc);
      if (!sp) { continue; }
      var head = sp.slice(0, -1).map(function (z) { return { n: z.n, lab: z.lab, km: z.km, nights: z.nights, rest: z.rest, pinned: z.pinned }; });
      var r2 = mk(head.concat(between.slice(w))); if (r2) { return r2; }
    }
    return null;
  };
  if (need === have) { return mk(between) || windowFit(); }
  if (need === have - 1) {
    for (var j = 0; j < between.length; j++) {
      if (between[j].nights > 1 || between[j].pinned || between[j].rest) { continue; }
      var r = mk(between.slice(0, j).concat(between.slice(j + 1))); if (r) { return r; }
    }
    return windowFit();
  }
  if (need === have + 1) {
    var stops = between.concat([B]), prevKm = cur.km, bestS = null, bsc = -1;
    for (var j2 = 0; j2 < stops.length; j2++) {
      var y2 = stops[j2], cands = route.places.filter(function (p) { return p.km > prevKm + 0.1 && p.km < y2.km - 0.1 && route.canSleep(p, inputs, d(leave)); });
      cands.forEach(function (p) {
        var a = route.dist(prevKm, p.km, inputs.mode, inputs.road), b = route.dist(p.km, y2.km, inputs.mode, inputs.road), sc = Math.min(a, b) - (p.t === "s" ? 3 : 0);
        if (Math.min(a, b) >= (inputs.mode === "foot" ? 5 : 15) && sc > bsc) { bsc = sc; bestS = [j2, p]; }
      });
      prevKm = y2.km;
    }
    if (bestS) { var ins = between.slice(); ins.splice(bestS[0], 0, { n: bestS[1].n, lab: bestS[1].lab, km: bestS[1].km, nights: 1, rest: 0 }); var r3 = mk(ins); if (r3) { return r3; } }
  }
  return windowFit();
}

/* The next booked night after day i (old plan), or null. */
function nextBooking(plan, i) {
  for (var j = i + 1; j < plan.days.length; j++) { var b = bookingOf(plan, plan.days[j].n); if (b) { return b; } }
  return null;
}

/* Stop sooner: where to stop instead.
   A day over the limit is split in two (both parts within the limit, as even as possible).
   A day within the limit ends at the latest sensible stop before it (at least 8 km on foot, 25 km by
   bike), as long as the next day stays within the limit; otherwise it is already the shortest day. */
function soonerStop(route, plan, i) {
  var x = plan.days[i], inputs = plan.inputs, nx = plan.days[i + 1];
  var minD = inputs.mode === "foot" ? 8 : 25;
  var ps = route.places.filter(function (p) { return p.km > x.from + 0.1 && p.km < x.km - 0.05 && route.canSleep(p, inputs, d(x.date)); });
  if (overLimit(x, inputs, dayBooked(plan, x))) {
    var best = null, bs = 1e9;
    ps.forEach(function (p) {
      var a = mkDay(route, inputs, x.from, p, x.date, 1, 0), b = mkDay(route, inputs, p.km, placeOf(route, x), x.date, 1, 0);
      if (a.dist < 3 || b.dist < 3 || overLimit(a, inputs) || overLimit(b, inputs)) { return; }
      var sc = Math.max(a.dist, b.dist);
      if (sc < bs) { bs = sc; best = p; }
    });
    return best ? { to: best, split: true } : { why: "no split" };
  }
  /* E50/E51/E18: the latest sensible stop before today's end, preferring stage towns. Either the next day
     takes the rest of the way (shift), or, when that would make it too long, today's old stop stays as its
     own short day (split, one more day) if that day is at least 5 km on foot / 15 km by bike. */
  var minSplit = inputs.mode === "foot" ? 5 : 15, nb = nx ? dayBooked(plan, nx) : false, pick = null, ps2 = -1e9;
  ps.forEach(function (p) {
    var a2 = mkDay(route, inputs, x.from, p, x.date, 1, 0);
    if (a2.dist < minD) { return; }
    var shift = false, splitOk = false;
    if (nx && !bookingOf(plan, x.n)) {
      var b2 = mkDay(route, inputs, p.km, route.placeAt(nx.km) || placeOf(route, nx), x.date, 1, 0);
      shift = !overLimit(b2, inputs, nb);
    }
    var b3 = mkDay(route, inputs, p.km, placeOf(route, x), x.date, 1, 0);
    splitOk = b3.dist >= minSplit && !overLimit(b3, inputs, dayBooked(plan, x));
    if (!shift && !splitOk) { return; }
    var sc = p.km - (p.t === "s" ? 4 : 0) - (shift ? 0 : 3);
    if (sc > ps2) { ps2 = sc; pick = { to: p, split: !shift }; }
  });
  return pick || { why: "shortest" };
}

/* The "Stop in X" choices for a day: each place once, only stops that make both days fit. */
function stopOptions(route, plan, i) {
  var x = plan.days[i], inputs = plan.inputs, seen = {}, out = [];
  route.places.forEach(function (p) {
    if (!(p.km > x.from + 0.1 && p.km < x.km - 0.05) || seen[p.n] || !route.canSleep(p, inputs, d(x.date))) { return; }
    var a = mkDay(route, inputs, x.from, p, x.date, 1, 0), b = mkDay(route, inputs, p.km, placeOf(route, x), x.date, 1, 0);
    if (overLimit(a, inputs) || overLimit(b, inputs)) { return; }
    seen[p.n] = 1; out.push({ n: p.n, km: p.km, dist: a.dist, next: b.dist });
  });
  return out;
}

/* One edit. kind: "nightPlus" | "nightMinus" | "restDay" | "stopAt" | "stopSooner" | "goFurther" | "moveBooking".
   opts.move = { n, to }: move that booking in the same step (the "make the change" button).
   Returns { plan, ok, reason, detail, changed, message }. A refusal returns the old plan untouched; when
   moving the next booking would make the change fit, detail.offer = { n, from, to } names that move. */
function edit(route, plan0, kind, i, arg, opts) {
  opts = opts || {};
  var plan = clone(plan0), inputs = plan.inputs;
  var mv = opts.move ? [].concat(opts.move) : [];
  for (var m0 = 0; m0 < mv.length; m0++) { if (!moveBookingRaw(plan, mv[m0].n, mv[m0].to)) { return refuse(plan0, "no such booking"); } }
  var days = plan.days, x = days[i], oldDays = clone(plan0.days), from = i, askPlace = null;
  if (kind === "moveBooking") {
    if (!moveBookingRaw(plan, arg.n, arg.to)) { return refuse(plan0, "no such booking"); }
    var bi = days.findIndex(function (y) { return y.n === arg.n; });
    if (bi < 0) {
      /* the booked town is no longer a stop: put it back as a stop to plan around */
      var bp = route.byName[arg.n]; if (!bp) { return refuse(plan0, "unknown town"); }
      var ins = oldDays.findIndex(function (y) { return y.km > bp.km; });
      var bn = plan.bookings[arg.to + "|" + arg.n].nights || 1;
      oldDays.splice(ins < 0 ? oldDays.length : ins, 0, { n: bp.n, lab: bp.lab, km: bp.km, from: 0, date: arg.to, nights: bn, rest: 0 });
      bi = ins < 0 ? oldDays.length - 1 : ins;
    }
    from = -1;
    for (var q = bi - 1; q >= 0; q--) { if (bookingOf(plan, oldDays[q].n) && oldDays[q].n !== arg.n) { from = q; break; } }
  } else if (!x) {
    return refuse(plan0, "noday");
  } else if (kind === "nightPlus" || kind === "restDay") {
    x.nights += 1; if (kind === "restDay") { x.rest = 1; }
    /* E46: on a booked night the booking now covers the extra night too (the message asks to tell the place) */
    var bkx = plan.bookings[keyOf(x)]; if (bkx) { bkx.nights = x.nights; askPlace = x.n; }
  } else if (kind === "nightMinus") {
    if (x.nights <= 1) { return refuse(plan0, "already one night"); }
    x.nights -= 1; if (x.rest && x.nights === 1) { x.rest = 0; }
    var bkm = plan.bookings[keyOf(x)]; if (bkm) { bkm.nights = x.nights; askPlace = x.n; }
  } else if (kind === "stopAt" || kind === "stopSooner" || kind === "goFurther") {
    var bx = bookingOf(plan, x.n);
    if (bx && bx.date === x.date && !opts.move) {
      /* the stop is a booked night: changing it means changing the booking, so say that */
      return refuse(plan0, "booked night", { n: x.n, date: x.date });
    }
    var to, split = false;
    /* E43: a rest-day stop (two nights in a city) keeps its city: moving the stop would move the rest day to a village */
    if ((kind === "stopSooner" || kind === "goFurther") && x.rest) { return refuse(plan0, "rest stop", { n: x.n }); }
    if (kind === "stopSooner") {
      var s = soonerStop(route, plan0, i);
      if (!s.to) { return refuse(plan0, s.why === "no split" ? "no stop fits" : "already the shortest sensible day"); }
      to = s.to; split = s.split;
    } else if (kind === "stopAt") {
      to = route.byName[arg] || route.placeAt(arg); split = to && to.km < x.km;
    } else {
      to = nextStop(route, plan0, i);
    }
    if (!to) { return refuse(plan0, kind === "goFurther" ? "no further stop" : "no sooner stop"); }
      /* a split keeps the rest night where it was (the old stop becomes the next day); otherwise the
       stop keeps its nights and a rest night moves with it (the message says so) */
    var nx = split ? mkDay(route, inputs, x.from, to, x.date, 1, 0) : mkDay(route, inputs, x.from, to, x.date, x.nights, x.rest); nx.pinned = 1;
    var bTo = bookingOf(plan, to.n), toBooked = !!(bTo && bTo.date === x.date);
    if (overLimit(nx, inputs, toBooked)) {
      return refuse(plan0, "over limit", { day: i + 1, n: to.n, dist: nx.dist, up: nx.up || 0, wh: Math.round(wh(nx)), lim: limits(inputs).km });
    }
    days[i] = nx;
    /* split: the old stop stays and becomes the next day; otherwise it is dropped */
    if (!split && to.km < oldDays[i].km - 0.05) { oldDays.splice(i, 1); oldDays.splice(i, 0, nx); }
  } else {
    return refuse(plan0, "unknown edit");
  }
  var r = relink(route, plan, from, oldDays);
  if (!r.ok) { return withOffer(route, plan0, kind, i, arg, opts, refuse(plan0, r.why, r)); }
  var minLast = inputs.mode === "foot" ? 8 : 20, nL = plan.days[plan.days.length - 1], oL = plan0.days[plan0.days.length - 1];
  if (plan.days.length > 1 && nL.dist < minLast && oL.dist >= minLast) { return refuse(plan0, "tiny last day"); }
  var c = check(plan0, plan, kind === "moveBooking" ? [] : [oldDays[i].km, plan.days[i].km], route);
  if (c.length) { return withOffer(route, plan0, kind, i, arg, opts, refuse(plan0, "rule", { problems: c })); }
  if (JSON.stringify(plan.days) === JSON.stringify(plan0.days) && JSON.stringify(plan.bookings) === JSON.stringify(plan0.bookings)) {
    return refuse(plan0, "no change");
  }
  /* E47: one night fewer that only fits by adding a new stop before the next booking: moving that booking back a
     day (often undoing an earlier move) keeps the plan as it was, so offer that instead */
  if (kind === "nightMinus" && !opts.move && !opts.noOffer) {
    var added = plan.days.filter(function (y) { return !plan0.days.some(function (z) { return z.n === y.n; }); });
    var nb = nextBooking(plan0, i);
    if (added.length && nb) {
      var alt = edit(route, plan0, kind, i, arg, { move: { n: nb.n, from: nb.date, to: addDays(nb.date, -1) }, noOffer: true });
      if (alt.ok && !alt.plan.days.some(function (y) { return !plan0.days.some(function (z) { return z.n === y.n; }); })) {
        return refuse(plan0, "rule", { problems: [], offer: { n: nb.n, from: nb.date, to: addDays(nb.date, -1) }, better: true });
      }
    }
  }
  var res = done(plan0, plan); if (askPlace) { res.message.askPlace = askPlace; res.message.lines.unshift("Ask " + askPlace + " to change your booking to " + bookingOf(plan, askPlace).nights + " night" + (bookingOf(plan, askPlace).nights > 1 ? "s" : "") + "."); } return res;
}
function refuse(plan, reason, extra) { return { plan: plan, ok: false, reason: reason, detail: extra || null, message: null }; }
function done(plan0, plan) { var m = describe(plan0, plan); return { plan: plan, ok: true, changed: m.changed, message: m }; }

/* A refused change: would moving the next booking by a few days make it fit? */
function withOffer(route, plan0, kind, i, arg, opts, res) {
  if (opts.move || opts.noOffer || kind === "moveBooking") { return res; }
  var b = nextBooking(plan0, i); if (!b) { return res; }
  /* later bookings, in trip order */
  var later = [], seen = {};
  for (var j = i + 1; j < plan0.days.length; j++) { var bj = bookingOf(plan0, plan0.days[j].n); if (bj && !seen[bj.n]) { seen[bj.n] = 1; later.push(bj); } }
  var tries = [1, 2, 3, 4, -1, -2];
  /* first: move only the next booking; then: move every later booking by the same number of days */
  for (var pass = 0; pass < (later.length > 1 ? 2 : 1); pass++) {
    for (var t = 0; t < tries.length; t++) {
      var moves = (pass === 0 ? [b] : later).map(function (x) { return { n: x.n, from: x.date, to: addDays(x.date, tries[t]) }; });
      var r2 = edit(route, plan0, kind, i, arg, { move: moves, noOffer: true });
      if (r2.ok) { res.detail = res.detail || {}; res.detail.offer = pass === 0 ? moves[0] : moves; return res; }
    }
  }
  res.detail = res.detail || {}; res.detail.offer = null; res.detail.booking = b.n; res.detail.date = b.date;
  return res;
}

/* Go further (E56): the nearest stage town past today's stop that leaves the next day at least 8 km on foot /
   20 km by bike, or the next day's own stop (the two days become one); never a hamlet that leaves a tiny day. */
function nextStop(route, plan, i) {
  var x = plan.days[i], inputs = plan.inputs, nx = plan.days[i + 1], minD = inputs.mode === "foot" ? 8 : 20;
  var c2 = route.places.filter(function (p) { return p.km > x.km + 0.05 && (!nx || p.km < nx.km + 0.05) && route.canSleep(p, inputs, d(x.date)); });
  var ok = c2.filter(function (p) {
    var a = mkDay(route, inputs, x.from, p, x.date, 1, 0);
    if (overLimit(a, inputs, false)) { return false; }
    if (!nx || Math.abs(p.km - nx.km) < 0.05) { return true; }
    return mkDay(route, inputs, p.km, route.placeAt(nx.km) || placeOf(route, nx), x.date, 1, 0).dist >= minD;
  });
  var m = ok.filter(function (p) { return p.t === "m"; });
  return m.length ? m[0] : (ok.length ? ok[0] : (c2.length ? c2[0] : null));
}

/* ---------- settings (battery, pace, reserve) ----------
   Never a rebuild. Days that are still within the new limit stay. Each stretch between booked nights
   (or the start or the end) that now holds a day over the limit is re-split; a stretch to the end
   may gain days. If a booking can't be reached, nothing changes and detail.offer names the move. */
function settings(route, plan0, patch, opts) {
  opts = opts || {};
  var plan = clone(plan0);
  if (opts.move) { moveBookingRaw(plan, opts.move.n, opts.move.to); }
  Object.keys(patch).forEach(function (k) { plan.inputs[k] = patch[k]; });
  var inputs = plan.inputs, days = plan.days;
  if (JSON.stringify(inputs) === JSON.stringify(plan0.inputs) && !opts.move && !opts.force) { return refuse(plan0, "no change"); }
  /* stretch boundaries: indexes of booked days */
  var bnd = [-1]; days.forEach(function (y, k) { var b = bookingOf(plan, y.n); if (b) { bnd.push(k); } }); bnd.push(days.length - 1);
  var out = [], firstBad = null;
  for (var s = 0; s < bnd.length - 1; s++) {
    var a = bnd[s], b2 = bnd[s + 1];
    if (b2 <= a) { continue; }
    var seg = days.slice(a + 1, b2 + 1), prevDay = out.length ? out[out.length - 1] : null;
    var cur = prevDay ? { km: prevDay.km, date: prevDay.date, nights: prevDay.nights } : { km: days[0].from, date: days[0].date, nights: 0 };
    var leave = addDays(cur.date, cur.nights), endDay = seg[seg.length - 1], isBk = !!bookingOf(plan, endDay.n);
    var arrive = isBk ? bookingOf(plan, endDay.n).date : endDay.date;
    var shifted = seg[0].date !== leave || (isBk && endDay.date !== arrive);
    var bad = seg.some(function (y) { return overLimit(y, inputs, dayBooked(plan, y)) && canSplit(route, inputs, y); });
    if (!bad && !shifted) { out = out.concat(seg); continue; }
    var anchors = seg.slice(0, -1).filter(function (y) { return y.nights > 1 || y.pinned; });
    var got = null;
    for (var extra = 0; extra <= (isBk ? 0 : 15) && !got; extra++) {
      var arr = isBk ? arrive : addDays(endDay.date, extra + daysBetween(seg[0].date, leave));
      var sp = spread(route, inputs, cur.km, leave, placeOf(route, endDay), arr, anchors);
      if (!sp) { continue; }
      sp[sp.length - 1].nights = endDay.nights; sp[sp.length - 1].rest = endDay.rest;
      if (sp.every(function (y, k) { return !overLimit(y, inputs, k === sp.length - 1 && isBk) || !canSplit(route, inputs, y); })) { got = sp; }
    }
    if (!got) { firstBad = endDay.n; break; }
    out = out.concat(got);
  }
  if (firstBad) {
    var res = refuse(plan0, "booking", { booking: firstBad, date: (bookingOf(plan, firstBad) || {}).date });
    if (!opts.move && bookingOf(plan, firstBad)) {
      var b0 = bookingOf(plan0, firstBad);
      for (var t = 1; t <= 6; t++) {
        var to = addDays(b0.date, t), r2 = settings(route, plan0, patch, { move: { n: firstBad, to: to } });
        if (r2.ok) { res.detail.offer = { n: firstBad, from: b0.date, to: to }; return res; }
      }
      res.detail.offer = null;
    }
    return res;
  }
  plan.days = out;
  var c = check(plan0, plan, []).filter(function (q) { var y = plan.days[q.day - 1]; return !(q.rule === "limit" && y && !canSplit(route, inputs, y)); });
  if (c.length) { return refuse(plan0, "rule", { problems: c }); }
  return done(plan0, plan);
}

/* ---------- a new plan from another builder ----------
   Re-split every stretch (between booked nights, or to the end) that holds a day over the limit that a stop could
   fix. Days and stretches that are fine stay exactly as built. Returns the plan unchanged when nothing needs fixing. */
function fixDays(route, plan0) {
  var bad = plan0.days.some(function (y) { return overLimit(y, plan0.inputs, dayBooked(plan0, y)) && canSplit(route, plan0.inputs, y); });
  if (!bad) { return { plan: plan0, ok: true, changed: [], message: null, fixed: 0 }; }
  /* a plan with bookings is re-planned between them (settings); a fresh plan is repaired locally: each day over
     the limit is split at the stop that halves it best, every other stop stays, and later days move on a date */
  if (plan0.inputs.mode !== "foot" || Object.keys(plan0.bookings || {}).length) { var r = settings(route, plan0, {}, { force: true }); if (r.ok) { r.fixed = 1; } return r; } /* bikes: unchanged (re-spread) */
  var plan = clone(plan0), inputs = plan.inputs, out = [], date = plan.days.length ? plan.days[0].date : inputs.date, n = 0;
  plan.days.forEach(function (y) {
    var z = mkDay(route, inputs, y.from, placeOf(route, y), date, y.nights, y.rest); if (y.pinned) { z.pinned = 1; }
    if (overLimit(z, inputs) && canSplit(route, inputs, z)) {
      var best = null, bs = 1e9;
      route.places.forEach(function (p) {
        if (p.km <= z.from + 0.1 || p.km >= z.km - 0.1 || !route.canSleep(p, inputs, d(date))) { return; }
        var a = mkDay(route, inputs, z.from, p, date, 1, 0), b = mkDay(route, inputs, p.km, placeOf(route, z), addDays(date, 1), z.nights, z.rest);
        var sc = Math.max(effort(a, inputs), effort(b, inputs)) + (overLimit(a, inputs) || overLimit(b, inputs) ? 1000 : 0) + (p.t === "s" ? 1.5 : 0);
        if (sc < bs) { bs = sc; best = [a, b]; }
      });
      if (best) { out.push(best[0]); if (z.pinned) { best[1].pinned = 1; } out.push(best[1]); date = addDays(date, 1 + z.nights); n++; return; }
    }
    out.push(z); date = addDays(date, z.nights);
  });
  if (!n) { return { plan: plan0, ok: true, changed: [], message: null, fixed: 0 }; }
  plan.days = out;
  var res = done(plan0, plan); res.fixed = 1; return res;
}

/* ---------- "Keep my booked nights and plan around them" ----------
   For each booking whose night is not in the plan on its date, re-split only the stretch before it
   (from the booking before it, or the start) and carry on after it. Rest nights are kept if they fit;
   if they can't, they are dropped and the message names each one. */
function fitBookings(route, plan0) {
  var plan = clone(plan0), oldDays = clone(plan0.days);
  var off = Object.keys(plan.bookings).filter(function (k) { return !plan.days.some(function (y) { return keyOf(y) === k; }); });
  if (!off.length) { return refuse(plan0, "no change"); }
  off.sort();
  var name = off[0].slice(off[0].indexOf("|") + 1), date = off[0].slice(0, off[0].indexOf("|"));
  var bp = route.byName[name]; if (!bp) { return refuse(plan0, "unknown town"); }
  if (!oldDays.some(function (y) { return y.n === name; })) {
    var ins = oldDays.findIndex(function (y) { return y.km > bp.km; });
    oldDays.splice(ins < 0 ? oldDays.length : ins, 0, { n: bp.n, lab: bp.lab, km: bp.km, from: 0, date: date, nights: plan.bookings[off[0]].nights || 1, rest: 0 });
  }
  var bi = oldDays.findIndex(function (y) { return y.n === name; }), lo = -1;
  for (var q = bi - 1; q >= 0; q--) { if (bookingOf(plan, oldDays[q].n)) { lo = q; break; } }
  /* change as few days as possible: re-plan only the last days before the booking, widening the stretch
     one day at a time back to the booking before it (or the start) until it fits */
  var p1 = null, r = { ok: false };
  for (var from = bi - 2; from >= lo - 1 && !p1; from--) {
    if (from < lo && from !== -1) { continue; }
    var tp = clone(plan); r = relink(route, tp, Math.max(from, -1), oldDays);
    if (r.ok && !check(plan0, tp, [], route).some(function (x) { return x.rule === "limit" || x.rule === "order" || (x.rule === "booking" && off.indexOf(x.key) <= 0); })) { p1 = tp; }
    if (from === -1) { break; }
  }
  if (!p1) {
    /* try again without the rest nights in that stretch */
    var od2 = oldDays.map(function (y, k) { y = clone(y); if (k > lo && k < bi && y.rest) { y.nights = 1; y.rest = 0; } return y; });
    p1 = clone(plan); r = relink(route, p1, lo, od2);
    if (!r.ok) { return refuse(plan0, "booking", { booking: name, date: date }); }
  }
  var c = check(plan0, p1, [], route).filter(function (x) { return x.rule !== "rest" && !(x.rule === "booking" && off.indexOf(x.key) > 0); }); /* the other unplaced bookings are fitted next */
  if (c.length) { return refuse(plan0, "rule", { problems: c }); }
  var res = done(plan0, p1);
  if (off.length > 1) { var more = fitBookings(route, p1); if (more.ok) { return done(plan0, more.plan); } }
  return res;
}

/* ---------- the one rule ---------- */
/* A change is refused if, after it:
   1. a day is over the limit AND it is new or longer than before (an unchanged day never refuses);
   2. a booked night is not in the plan on its date;
   3. a rest night of the old plan disappeared (unless the edit was on that stop);
   4. days are not in order (dates and km increase, each day starts where the last ended). */
function check(before, after, exemptKm, route) {
  var probs = [], inputs = after.inputs, oldPk = {}, oldTo = {};
  before.days.forEach(function (y) { oldPk[pk(y)] = y; if (!oldTo[y.n] || oldTo[y.n] < y.dist) { oldTo[y.n] = y.dist; } });
  var sameLimits = JSON.stringify(limits(before.inputs || inputs)) === JSON.stringify(limits(inputs));
  after.days.forEach(function (y, k) {
    if (sameLimits && oldPk[pk(y)]) { return; }
    if (overLimit(y, inputs, dayBooked(after, y)) && !(sameLimits && oldTo[y.n] !== undefined && y.dist <= oldTo[y.n] + 0.5) &&
        !(route && !canSplit(route, inputs, y))) { /* decision 11 Dec: a day with no bed of the plan's kind in between is allowed */
      probs.push({ rule: "limit", day: k + 1, n: y.n, dist: y.dist, up: y.up || 0, wh: Math.round(wh(y)), lim: limits(inputs).km });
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

/* Days of the new plan whose stop, start or nights differ from the old plan. A day that only moved to
   another date is not listed here: shiftedDays() reports those as one line. */
function changedDays(a, b) {
  var old = {}; a.days.forEach(function (y) { old[pk(y) + "|" + y.nights] = y; });
  var out = [];
  b.days.forEach(function (y, k) { if (!old[pk(y) + "|" + y.nights]) { out.push({ day: k + 1, n: y.n, dist: y.dist, nights: y.nights, date: y.date }); } });
  return out;
}
/* Same stop and nights, new date: grouped into runs of days that moved by the same number of days. */
function shiftedDays(a, b) {
  var old = {}; a.days.forEach(function (y) { old[pk(y) + "|" + y.nights] = y; });
  var runs = [];
  b.days.forEach(function (y, k) {
    var o = old[pk(y) + "|" + y.nights]; if (!o || o.date === y.date) { return; }
    var by = daysBetween(o.date, y.date), r = runs[runs.length - 1];
    if (r && r.by === by && r.to === k) { r.to = k + 1; } else { runs.push({ from: k + 1, to: k + 1, by: by }); }
  });
  return runs;
}

/* ---------- the message after a change ----------
   Built only from the two plans, so it always matches what happened. */
function fmt(isoDay) {
  var D = d(isoDay), W = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"], M = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return W[D.getUTCDay()] + " " + D.getUTCDate() + " " + M[D.getUTCMonth()];
}
function describe(a, b) {
  var la = a.days[a.days.length - 1], lb = b.days[b.days.length - 1], noun = b.inputs.mode === "foot" ? "walking" : "riding";
  var changed = changedDays(a, b), shifts = shiftedDays(a, b), lines = [];
  var restA = a.days.filter(function (y) { return y.rest; }).map(function (y) { return y.n; });
  var restB = b.days.filter(function (y) { return y.rest; }).map(function (y) { return y.n; });
  var restGone = restA.filter(function (n) { return restB.indexOf(n) < 0; }), restNew = restB.filter(function (n) { return restA.indexOf(n) < 0; });
  var moved = [];
  Object.keys(b.bookings || {}).forEach(function (k) {
    if (!(a.bookings || {})[k]) { var n = k.slice(k.indexOf("|") + 1), o = bookingOf(a, n); moved.push({ n: n, from: o ? o.date : null, to: k.slice(0, k.indexOf("|")) }); }
  });
  moved.forEach(function (m) { lines.push("Your booking in " + m.n + " is now " + fmt(m.to) + (m.from ? " (was " + fmt(m.from) + ")" : "") + "."); });
  if (lb.date !== la.date || lb.n !== la.n) { lines.push("You now reach " + lb.n + " on " + fmt(lb.date) + " (was " + la.n + " on " + fmt(la.date) + ")."); }
  else { lines.push("You still reach " + lb.n + " on " + fmt(lb.date) + "."); }
  if (b.days.length !== a.days.length) { lines.push("Your plan now has " + b.days.length + " " + noun + " days (was " + a.days.length + ")."); }
  restGone.forEach(function (n) { lines.push(restNew.length ? "Your rest night in " + n + " is now in " + restNew.shift() + "." : "Your rest night in " + n + " is removed."); });
  restNew.forEach(function (n) { lines.push("Rest night added in " + n + "."); });
  shifts.forEach(function (r) {
    var n = Math.abs(r.by);
    lines.push((r.from === r.to ? "Day " + r.from + " moves " : "Days " + r.from + "–" + r.to + " move ") + (n === 1 ? "one day" : n + " days") + (r.by > 0 ? " later." : " earlier."));
  });
  if (changed.length) {
    lines.push("Days that changed: " + changed.map(function (c) { return "Day " + c.day + " " + c.n + " (" + c.dist + " km" + (c.nights > 1 ? ", " + c.nights + " nights" : "") + ")"; }).join(", ") + ".");
  }
  return { lines: lines, text: lines.join(" "), changed: changed, shifts: shifts, arrival: { was: la.date, now: lb.date }, days: { was: a.days.length, now: b.days.length }, restRemoved: restGone, bookingsMoved: moved };
}

/* ---------- taking over a plan saved by the live planner (planner2, "ocPlan2") ----------
   The saved plan keeps its full day list (snap.N), so nothing is rebuilt: same stops, nights, rest
   nights and bookings. Distances are recomputed with the one distance rule (walking km, bike line, or
   road km with road riding on) so every screen shows the same number.
   Saved dates are local midnights written as UTC; they are shifted so the first riding/walking day
   falls on the plan's start date. road: whether road riding was on (stored separately on the site). */
function fromSaved(route, saved, road) {
  var N = saved.snap && saved.snap.N;
  var inputs = { start: saved.start, end: saved.end || "", date: saved.date, mode: saved.mode, pace: saved.pace,
    rest: saved.rest, bed: saved.bed, people: saved.people || 1, pre: saved.pre ? 1 : 0, batteryWh: saved.bw || undefined, road: !!road && saved.mode !== "foot" };
  if (!Array.isArray(N) || !N.length) { var p0 = build(route, inputs); p0.bookings = savedBookings(saved); p0.imported = "rebuilt"; return p0; }
  var walk = N.filter(function (y) { return !y.pre; });
  var off = Date.parse(walk[0].date) - Date.parse(saved.date + "T00:00:00Z");
  var shift = Math.round(off / DAY) * DAY;
  var days = walk.map(function (y) {
    var dt = iso(new Date(Date.parse(y.date) - shift + 12 * 3600e3));
    var day = mkDay(route, inputs, y.from, route.placeAt(y.km) || { n: y.n, lab: y.lab || y.n, km: y.km }, dt, y.nights || 1, y.rest ? 1 : 0);
    if (saved.fx && (saved.fx[y.n] !== undefined || saved.fx[String(y.day)] !== undefined)) { day.pinned = 1; }
    return day;
  });
  return { inputs: inputs, days: days, bookings: savedBookings(saved), imported: "kept" };
}
function savedBookings(saved) {
  var b = {};
  Object.keys(saved.bk || {}).forEach(function (k) { var q = k.split("|"); if (q.length >= 2) { var v = saved.bk[k]; b[q[0] + "|" + q[1]] = { nights: (v && v.nights) || 1 }; } });
  return b;
}

module.exports = { build: build, fromSaved: fromSaved, fixDays: fixDays, edit: edit, settings: settings, fitBookings: fitBookings, stopOptions: stopOptions, soonerStop: soonerStop,
  check: check, canSplit: canSplit, describe: describe, changedDays: changedDays, shiftedDays: shiftedDays, limits: limits, overLimit: overLimit, effort: effort, wh: wh,
  spread: spread, addDays: addDays, keyOf: keyOf };
