/* OnCamino planner engine (built from github.com/Sfav8r/oncamino-app, engine/). Do not edit here. */
(function(){"use strict";var M={};
M.route=(function(){var module={exports:{}};/* OnCamino planner engine: route data and distances.
   Pure functions over a route snapshot (data/route-frances.json): no DOM, no storage, no globals.
   A place is { n, lab, km, t } where km is the distance along the walking route from Saint-Jean and
   t is "m" (stage town) or "s" (smaller stop). */
"use strict";

function Route(data) {
  if (!(this instanceof Route)) { return new Route(data); }
  this.data = data;
  this.places = data.places.slice().sort(function (a, b) { return a.km - b.km; });
  this.byName = {};
  var self = this;
  this.places.forEach(function (p, i) { self.byName[p.n] = p; p.i = i; });
  this.endKm = this.places[this.places.length - 1].km;
  this.updnAt = {};
  this.rideAt = {};
  this.roadAt = {};
  this.places.forEach(function (p, i) {
    self.updnAt[p.km.toFixed(2)] = data.updn[i] || [0, 0];
    self.rideAt[p.km.toFixed(2)] = data.ride[i];
    if (data.road) { self.roadAt[p.km.toFixed(2)] = data.road[i]; }
  });
  /* Valcarlos (Luzaide): a stop for bikes only, 11.7 km up the Valcarlos road (the planner keeps that night at km 0.2).
     It is added after the data arrays are read, so their order is unchanged. */
  this.VC = null;
  if (data.V && data.V.vk && data.gz && data.gz.Valcarlos) {
    var vc = { n: "Valcarlos", lab: "Valcarlos (Luzaide)", km: 0.2, t: "m", vc: 1 };
    this.VC = vc;
    this.places.push(vc); this.places.sort(function (a, b) { return a.km - b.km; });
    this.places.forEach(function (p, i) { p.i = i; });
    this.byName.Valcarlos = vc;
    this.rideAt["0.20"] = (this.rideAt["0.00"] || 0) + data.V.vk;
    if (data.road) { this.roadAt["0.20"] = (this.roadAt["0.00"] || 0) + data.V.vk; }
  }
}
/* climb and descent over part of the Valcarlos road, from its elevation profile (fractions 0..1 of the road) */
Route.prototype.vcProfile = function (f0, f1) {
  var pr = this.data.V.pr, n = pr.length - 1, up = 0, dn = 0;
  var at = function (f) { var x = f * n, i = Math.floor(x), t = x - i; return i >= n ? pr[n] : pr[i] + (pr[i + 1] - pr[i]) * t; };
  var steps = 60, prev = at(f0);
  for (var k = 1; k <= steps; k++) { var e = at(f0 + (f1 - f0) * k / steps), dd = e - prev; if (dd > 0) { up += dd; } else { dn -= dd; } prev = e; }
  /* scale to the road's published totals */
  var tu = 0, td = 0, p0 = pr[0]; for (var j = 1; j <= n; j++) { var d2 = pr[j] - p0; if (d2 > 0) { tu += d2; } else { td -= d2; } p0 = pr[j]; }
  return [Math.round(tu ? up * this.data.V.up / tu : up), Math.round(td ? dn * this.data.V.dn / td : dn)];
};

Route.prototype.kmOf = function (name) { var p = this.byName[name]; return p ? p.km : null; };
Route.prototype.placeAt = function (km) {
  for (var i = 0; i < this.places.length; i++) { if (Math.abs(this.places[i].km - km) < 0.05) { return this.places[i]; } }
  return null;
};

/* Napoleon route closed: November to March (the map's own rule). */
Route.prototype.winter = function (date) { var m = date.getUTCMonth() + 1; return m >= 11 || m <= 3; };
/* Does this trip cross the Pyrenees by the Valcarlos road? Bikes always; walkers from November to March
   (the Napoleon route is closed). date is a Date (the day's own date) or absent. */
Route.prototype.viaVc = function (mode, date) { return (mode && mode !== "foot") || (mode === "foot" && !!date && this.winter(date)); };

/* Distance in km for one day from place-km a to place-km b.
   Bikes: the bike line; with road riding on (road = true), the paved-road line the map shows. */
Route.prototype.dist = function (a, b, mode, road, date) {
  if (mode === "foot") {
    /* winter: walkers take the Valcarlos road (Saint-Jean -> Valcarlos 11.7 km -> Roncesvalles 11.9 km) */
    var kRw = this.kmOf("Roncesvalles"), Vw = this.data.V;
    if (Vw && kRw !== null && this.viaVc(mode, date) && a < kRw - 0.05) {
      var toV = this.VC && Math.abs(b - this.VC.km) < 0.05, fromV = this.VC && Math.abs(a - this.VC.km) < 0.05;
      if (toV) { return Vw.vk; }
      if (b >= kRw - 0.05) { return Math.round((Vw.km - (fromV ? Vw.vk : 0) + (b - kRw)) * 10) / 10; }
    }
    var kS = this.kmOf("Samos"), kR = this.kmOf("Sarria");
    /* Samos is on the Samos variant: Samos to Sarria is 15.0 km by the recommended way, not 7.7 km along the main line */
    if (kS !== null && kR !== null && Math.abs(a - kS) < 0.15 && b >= kR - 0.05) { return b - a + 7.3; }
    return b - a;
  }
  if (road) {
    var qa = this.roadAt[a.toFixed(2)], qb = this.roadAt[b.toFixed(2)], kRo = this.kmOf("Roncesvalles");
    /* bikes cross the Pyrenees by the Valcarlos road: Saint-Jean to Roncesvalles is the Valcarlos road km */
    if (this.data.vroad && kRo !== null && a < kRo - 0.05 && b >= kRo - 0.05) {
      var qR = this.roadAt[kRo.toFixed(2)], fromVc = this.VC && Math.abs(a - this.VC.km) < 0.05 ? this.data.V.vk : 0;
      if (this.VC && Math.abs(b - this.VC.km) < 0.05) { return this.data.V.vk; }
      return Math.round((this.data.vroad.km - fromVc + (qb - qR)) * 10) / 10;
    }
    if (typeof qa === "number" && typeof qb === "number" && qb > qa) { return Math.round((qb - qa) * 10) / 10; }
  }
  var ra = this.rideAt[a.toFixed(2)], rb = this.rideAt[b.toFixed(2)];
  if (typeof ra === "number" && typeof rb === "number" && rb > ra) { return Math.round((rb - ra) * 10) / 10; }
  return b - a;
};

/* Climb and descent in meters between two places (from the map's elevation profile). */
Route.prototype.updn = function (a, b, mode, date) {
  var A = this.updnAt[a.toFixed(2)] || [0, 0], B = this.updnAt[b.toFixed(2)] || [0, 0];
  var kRo = this.kmOf("Roncesvalles"), V = this.data.V;
  /* bikes: Saint-Jean to Roncesvalles is the Valcarlos road's climb, not the Napoleon path's */
  if (this.viaVc(mode, date) && V && kRo !== null && a < 0.3 && (b >= kRo - 0.05 || (this.VC && Math.abs(b - this.VC.km) < 0.05))) {
    var R = this.updnAt[kRo.toFixed(2)] || [0, 0], f = this.data.vroad ? V.vk / this.data.vroad.km : V.vk / V.km;
    var fromVc = this.VC && Math.abs(a - this.VC.km) < 0.05, toVc = this.VC && Math.abs(b - this.VC.km) < 0.05;
    var road = toVc ? this.vcProfile(0, f) : fromVc ? this.vcProfile(f, 1) : [V.up, V.dn];
    return toVc ? road : [road[0] + Math.max(0, B[0] - R[0]), road[1] + Math.max(0, B[1] - R[1])];
  }
  return [Math.max(0, B[0] - A[0]), Math.max(0, B[1] - A[1])];
};

/* Number of places with private rooms the map lists for a town; -1 = no beds; null = not known. */
Route.prototype.privateRooms = function (name) {
  var v = this.data.prn[name];
  return v === undefined ? null : v;
};

/* A town where every bed listed has known dates and none is open on that night counts as closed. */
Route.prototype.allShut = function (name, date) {
  var G = this.data.gz[name];
  if (!G || !G.length) { return false; }
  var md = ("0" + (date.getUTCMonth() + 1)).slice(-2) + "-" + ("0" + date.getUTCDate()).slice(-2);
  return G.every(function (r) {
    if (!r[1] || !r[2]) { return false; }
    var a = r[1] === "E" ? "04-01" : r[1], b = r[2] === "E" ? "04-01" : r[2];
    return !(a <= b ? (md >= a && md <= b) : (md >= a || md <= b));
  });
};

Route.prototype.closedOn = function (place, date) {
  return (this.winter(date) && /^(Orisson|Huntto|Borda)/.test(place.n)) || this.allShut(place.n, date);
};

/* Can a night end here for this plan? (beds of the kind asked for, open on that date) */
Route.prototype.canSleep = function (place, plan, date) {
  if (this.closedOn(place, date)) { return false; }
  /* bikes cross the Pyrenees by the Valcarlos road: stops on the Napoleon path (Zihe, Huntto, Orisson…) aren't on their way */
  var kRo = this.kmOf("Roncesvalles");
  var vcWay = this.viaVc(plan.mode, date);
  if (place.vc) { return vcWay; } /* Valcarlos: bikes all year, walkers from November to March */
  if (vcWay && kRo !== null && place.km > 0.05 && place.km < kRo - 0.05) { return false; }
  var pn = this.privateRooms(place.n);
  if (pn !== null && pn < 0) { return false; }
  if (plan.bed !== "albergue") {
    if (pn === 0) { return false; }
    if (pn === null && place.t === "s") { return false; }
  }
  return true;
};

module.exports = { Route: Route };

return module.exports;})();
M.plan=(function(){var module={exports:{}};/* OnCamino planner engine: plans, edits and the one rule check.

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

return module.exports;})();
M.notes=(function(){var module={exports:{}};/* OnCamino planner engine: trip notes (weather, passes, festivals, bags, stamps).
   The same rules and wording as the main planner (planner2.js, 1.36.384), as pure functions of a plan:
   notes(route, plan) -> { plan: [ {k, t} ], days: [ [ {k, t} ] ] } where k is "warn" (orange, safety) or "info".
   Text is plain (no HTML). Dates in the plan are ISO strings "YYYY-MM-DD". */
"use strict";

var MO = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"], WD = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
function dt(iso) { var p = String(iso).split("-"); return new Date(Date.UTC(+p[0], +p[1] - 1, +p[2])); }
function md(d) { return ("0" + (d.getUTCMonth() + 1)).slice(-2) + "-" + ("0" + d.getUTCDate()).slice(-2); }
function fD(d) { return WD[d.getUTCDay()] + ", " + MO[d.getUTCMonth()] + " " + d.getUTCDate(); }
function addD(d, n) { return new Date(d.getTime() + n * 86400000); }
function n0(x) { return String(Math.round(x)).replace(/\B(?=(\d{3})+(?!\d))/g, ","); }

function notes(route, plan) {
  var mode = (plan.inputs && plan.inputs.mode) || "foot", foot = mode === "foot", bike = !foot;
  var K = function (n) { return route.kmOf(n); };
  var days = plan.days || [], out = { plan: [], days: days.map(function () { return []; }) };
  if (!days.length) { return out; }
  var winter = function (d) { return route.winter(d); };
  var sk = days[0].from, last = days[days.length - 1], endSan = /^Santiago/.test(last.n);
  var startSJ = sk < 0.5;
  var P = function (k, t) { out.plan.push({ k: k, t: t }); };

  /* ---------- whole plan ---------- */
  if (endSan && bike && last.km - sk < 200) { P("warn", "This ride won't earn the Compostela (the certificate you collect in Santiago). By bike you need the last 200 km; this trip is " + n0(last.km - sk) + " km. Starting at Ponferrada qualifies."); }
  else if (endSan && foot && last.km - sk < 100) { P("warn", "This walk won't earn the Compostela (the certificate you collect in Santiago). On foot you need the last 100 km. Starting at Sarria qualifies."); }
  var hotN = days.filter(function (y) { var m = dt(y.date).getUTCMonth() + 1; return m >= 6 && m <= 9; }).length;
  if (hotN) {
    var kB = K("Burgos"), kA = K("Astorga"), R = [];
    var SD = days.filter(function (y) { var m = dt(y.date).getUTCMonth() + 1; return m >= 6 && m <= 9; }); /* P3: only the summer days */
    var kLg = K("Logroño"), hasNv = SD.some(function (y) { return kLg !== null && y.from < kLg - 0.05; }), hasRi = SD.some(function (y) { return kLg !== null && kB !== null && y.km > kLg - 0.05 && y.from < kB - 0.05; });
    var hasM = SD.some(function (y) { return kB !== null && kA !== null && y.km > kB + 0.05 && y.from < kA - 0.05; }), hasG = SD.some(function (y) { return kA !== null && y.km > kA + 0.05; });
    if (hasNv) { R.push("Navarre"); } if (hasRi) { R.push("La Rioja"); }
    var wh = R.length ? "in " + R.join(" and ") : ""; if (hasM) { wh = wh ? wh + " and on the Meseta" : "on the Meseta"; }
    var where = (!wh && hasG) ? ", when afternoons in El Bierzo can pass 30 °C (86 °F); Galicia is usually milder, with more shade. " : ", when afternoons " + (wh || "on the Camino") + " are often above 30 °C (86 °F) with little shade. ";
    P("info", "☀️ Summer heat: " + (hotN === days.length ? "Your whole plan falls" : (hotN === 1 ? "One day of this plan falls" : hotN + " days of this plan fall")) + " between June and September" + where + (bike ? "Ride in the cool of the morning, carry two full bottles, refill at village fountains and cafés, and rest in the shade in the early afternoon." : "Start at first light, aim to arrive by early afternoon, carry at least 1.5 L of water, refill at village fountains and cafés, and wear a hat and sunscreen."));
  }
  if (mode === "ebike" && days.some(function (y) { var m = dt(y.date).getUTCMonth(); return m >= 10 || m <= 2; })) { P("warn", "❄ Cold mornings: a battery gives noticeably less range in the cold. Keep it indoors overnight, fit it just before you leave, and plan a lunch charge on the longer days."); }
  var kS = K("Sarria");
  if (kS !== null && days.some(function (y) { return dt(y.date).getUTCFullYear() === 2027 && y.km > kS + 0.05; })) { P("info", "Holy Year 2027: Santiago expects far more pilgrims, so book Sarria to Santiago about three weeks ahead."); }
  if (days.some(function (y) { return winter(dt(y.date)); })) { P("info", "Winter: many hostels close from November to March; check a place is open before you go."); }

  /* ---------- each day ---------- */
  var kR = K("Roncesvalles") || 24.1, kPa = K("Pamplona"), qual = foot ? kS : K("Ponferrada");
  days.forEach(function (x, i) {
    var w = out.days[i], d = dt(x.date), m = d.getUTCMonth() + 1, win = winter(d), hot = m >= 6 && m <= 9, dry = m >= 5 && m <= 9;
    var A = function (k, t) { w.push({ k: k, t: t }); };
    var on = function (n) { var k = K(n); return k !== null && k > x.from + 0.1 && k <= x.km + 0.1; };
    if (x.rest) { return; }
    if (x.vc || x.n === "Valcarlos" || (foot && win && x.from < 0.5 && startSJ && x.km >= kR - 0.05)) { A("info", bike ? "Bike route via Valcarlos and the Ibañeta pass (N-135), all year." : (win ? "Winter route via Valcarlos: the high Napoleon pass is closed from November to March." : "Via Valcarlos and the Ibañeta pass.")); }
    /* bags (walkers) */
    if (foot && i === 0) {
      if (/^Orisson/.test(x.n)) { A("info", "🎒 Sending your bag ahead to Orisson? Only Express Bourricot delivers there (about €8–10 a bag); bags sent with Jacotrans go on to Roncesvalles. Orisson is mostly shared dorms: book months ahead."); }
      else { A("info", "🎒 Sending your bag ahead? " + (startSJ && !win ? "From Saint-Jean, Jacotrans or Express Bourricot collect from your lodging (about €7–10 a bag a stage; leave it by about 8 am with the envelope and cash). " : "") + (win ? "Correos Paq Mochila runs only between Sarria and Santiago from November to mid-March; outside that, ask your lodging which taxi or company moves bags." : (startSJ ? "Correos Paq Mochila does not collect in Saint-Jean: it starts at Roncesvalles, from mid-March to October 31, about €7 a stage, booked online the day before." : "Correos Paq Mochila moves bags every day from mid-March to October 31, about €7 a stage; book online the day before."))); }
    } else if (foot) {
      var bIn = (m > 3 || (m === 3 && d.getUTCDate() >= 15)) && m <= 10;
      A("info", "🎒 Bag transfer to " + (x.lab || x.n) + ": " + (bIn && x.from < kR - 0.3 ? "Express Bourricot or Jacotrans collect from Orisson, about €7–10 a bag; book by the evening before." : bIn ? "Correos Paq Mochila or Jacotrans, about €7 a bag; book by the evening before." : (kS !== null && x.from >= kS - 0.05 ? "Correos Paq Mochila runs from Sarria to Santiago all winter, about €7 a bag; book by the evening before." : "Correos and most bag services stop from November to mid-March here; ask your lodging about a local taxi.")));
    }
    /* Pyrenees */
    if (foot && x.from < 0.5 && startSJ && (m === 3 || m === 4)) { A("warn", "Early season: snow can keep the Napoleon route closed into April, and Refuge Orisson opens on 1 April. If the pass is closed on the day, walk via Valcarlos instead (the Pilgrim Office in Saint-Jean will tell you)."); }
    if (bike && x.from < 0.1 && !x.vc && startSJ && x.km >= kR - 0.05) { A("info", (mode === "ebike" ? "Napoleon or Valcarlos? Napoleon is about 430 Wh to Roncesvalles, with steep gravel and dirt above the Col de Bentarte; Valcarlos is about 410 Wh, all on the N-135 road." : "Napoleon or Valcarlos? Napoleon climbs about 1,300 m on steep gravel and dirt above the Col de Bentarte; Valcarlos climbs about 1,110 m, all on the N-135 road.") + " This plan rides Valcarlos."); }
    /* León mountains */
    var kFo = K("Foncebadón"), overFo = on("Foncebadón") || (kFo !== null && Math.abs(x.from - kFo) < 0.3 && x.km > kFo + 1);
    if (bike && overFo) { var kMo = K("Molinaseca"); A("info", "Over Foncebadón on a bike: up by the trail or the LE-142 road, then down to Molinaseca on the LE-142 road (the path down is steep, rocky slate)." + (mode === "ebike" && kMo !== null && x.km > kMo + 0.5 ? " Shorter day: stop in Molinaseca, at the bottom of the descent." : "")); }
    if (overFo) { var kAs = K("Astorga"), fromAs = kAs !== null && x.from <= kAs + 0.5; A("warn", "High pass (about 1,500 m) at Foncebadón and Cruz de Ferro. In storm or snow, don't cross it: " + (bike ? "ride the N-VI over the Manzanal pass instead, or take the train from Astorga to Ponferrada (buses rarely take a bike that isn't boxed)." : (fromAs ? "take the bus from Astorga to Ponferrada and rejoin the plan there." : "take a taxi to Molinaseca or Ponferrada and rejoin the plan there.")) + " In fog, " + (bike ? "stay on the road and use lights" : "follow the yellow arrows carefully and wear something bright") + "; if you can't see from one marker to the next, stop in Rabanal or Foncebadón and take a taxi down instead. Taxis: Santa Colomba de Somoza +34 622 307 133, Astorga +34 987 616 000, Ponferrada +34 987 087 087."); }
    var eaK = K("El Acebo"), moK = K("Molinaseca");
    if (eaK !== null && moK !== null && x.from < eaK - 0.3 && Math.abs(x.km - eaK) < 0.3) { A("warn", foot ? "Rocky descent from Cruz de Ferro down to El Acebo at the end of the day; slate is slippery in rain. The steepest part, El Acebo to Molinaseca, is on your next day." : "Descent from Cruz de Ferro to El Acebo: on a bike, use the LE-142 road, not the path."); }
    else if (eaK !== null && moK !== null && x.from < moK - 0.3 && x.km > eaK + 0.3) {
      var dE = route.updn(eaK, moK, mode), ex = foot && dE && dE[1] > 100 ? ": from El Acebo about " + (Math.round((moK - eaK) * 10) / 10).toFixed(1) + " km and " + n0(Math.round(dE[1] / 10) * 10) + " m down on stony path and slate, hard on the knees" : "";
      A("warn", foot ? "Steep, rocky descent from Cruz de Ferro through El Acebo to Molinaseca" + ex + ". Take it slowly, with poles if you have them; in rain the slate is slippery. If your knees are bad, the LE-142 road runs alongside and is easier underfoot." : "Steep, rocky descent from Cruz de Ferro to Molinaseca on the path; on a bike, ride down the LE-142 road instead.");
    }
    if (bike && on("O Cebreiro")) { A("info", "O Cebreiro on a bike: the path up from La Faba is steep and rocky. Most riders take the road instead, the N-006A to Pedrafita do Cebreiro and then the LU-633 to O Cebreiro."); }
    if (on("O Cebreiro") && (m >= 11 || m <= 4)) { A("warn", "❄ O Cebreiro (1,300 m) can have snow from November to April. In snow, " + (foot ? "walk or take a taxi up the LU-633 road from Pedrafita do Cebreiro (4.5 km below) instead of the trail" : "ride the LU-633 road via Pedrafita do Cebreiro, or take a taxi") + ". Pedrafita taxis: +34 626 587 796 (José Luis Fernández) and +34 670 681 832 (Ana Belén Rodríguez). Alsa buses on the Ponferrada–Lugo line stop in Pedrafita, not in O Cebreiro."); }
    if (win) { ["Roncesvalles", "Foncebadón", "O Cebreiro"].forEach(function (n) { var k2 = K(n); if (k2 !== null && k2 > x.from + 0.1 && k2 <= x.km + 0.1) { A("warn", "❄ Crosses a high pass" + (n === "Roncesvalles" ? " (the Pyrenees)" : " (" + n + ")") + ". Snow is possible; check the weather the day before."); } }); }
    /* Meseta water */
    if (dry && !(bike && plan.inputs && plan.inputs.road)) {
      [["Hornillos del Camino", "Hontanas"], ["Castrojeriz", "Itero de la Vega"], ["El Burgo Ranero", "Reliegos"]].forEach(function (q) { var a1 = K(q[0]), b1 = K(q[1]); if (a1 !== null && b1 !== null && x.from <= a1 + 0.05 && x.km >= b1 - 0.05) { A(hot ? "warn" : "info", (hot ? "☀️ Hot, shadeless stretch: about " : "💧 Little water or shade for about ") + Math.round(b1 - a1) + " km from " + q[0] + " to " + q[1] + (hot ? " with little or no water or shade. " : ". ") + (foot ? "Carry at least 1.5 L" + (hot ? " and start early." : ".") : "Carry two full bottles" + (hot ? ", ride in the cool of the morning and rest in the shade at midday." : "."))); } });
    }
    /* festivals */
    if (x.n !== "Pamplona" && kPa !== null && x.from <= kPa + 0.05 && x.km > kPa + 0.05) { var mP = md(d); if (mP >= "07-05" && mP <= "07-14") { var y0 = d.getUTCFullYear(); A("info", "🎉 Pamplona is in San Fermín (" + fD(dt(y0 + "-07-06")) + " to " + fD(dt(y0 + "-07-14")) + "): if you sleep there before this day, book early, because beds fill up and prices can triple. The old town is crowded, especially early in the morning."); } }
    var FE = { "Burgos": ["06-26", "07-02", "the Sampedros fiesta (San Pedro y San Pablo)"], "Pamplona": ["07-06", "07-14", "San Fermín"] }[x.n];
    if (FE) { var hit = false; for (var q = 0; q < (x.nights || 1); q++) { var mF = md(addD(d, q)); if (mF >= FE[0] && mF <= FE[1]) { hit = true; } } if (hit) { var y1 = d.getUTCFullYear(); A("info", "🎉 " + x.n + " is in " + FE[2] + " (" + fD(dt(y1 + "-" + FE[0])) + " to " + fD(dt(y1 + "-" + FE[1])) + "): beds fill up and prices rise, so book early."); } }
    /* last stretch and Santiago */
    if (qual !== null && endSan && x.km > qual + 0.05 && sk <= qual + 0.05) { A("info", (foot ? "From Sarria" : "From Ponferrada (the last 200 km)") + ": collect 2 stamps a day in your credential, every day to Santiago."); }
    if (/^Santiago/.test(x.n)) { A("info", "Compostela: Pilgrim Reception Office, Rúa Carretas 33, open every day 10:00–19:00 (closed Dec 25 and Jan 1). Take a QR ticket and follow the queue on your phone. The Pilgrim Mass is at San Agustín at 9:30, 12:00 and 19:30."); }
  });
  return out;
}

module.exports = { notes: notes };

return module.exports;})();
var E={Route:M.route.Route,data:{"exported":"2026-12-11T01:20:59.973Z","places":[{"n":"Saint-Jean-Pied-de-Port","lab":"Saint-Jean-Pied-de-Port","km":0,"t":"m"},{"n":"Zihe","lab":"Zihe","km":1.1,"t":"s"},{"n":"Huntto","lab":"Huntto","km":5.1,"t":"s"},{"n":"Orisson","lab":"Orisson","km":7.5,"t":"m"},{"n":"Roncesvalles","lab":"Roncesvalles","km":24.2,"t":"m"},{"n":"Auritz","lab":"Auritz (Burguete)","km":26.9,"t":"s"},{"n":"Aurizberri","lab":"Aurizberri (Espinal)","km":30.4,"t":"s"},{"n":"Bizkarreta-Gerendiain","lab":"Bizkarreta-Gerendiain","km":35.5,"t":"s"},{"n":"Lintzoain","lab":"Lintzoain","km":37.4,"t":"s"},{"n":"Zubiri","lab":"Zubiri","km":45.6,"t":"m"},{"n":"Urdaitz","lab":"Urdaitz (Urdániz)","km":48.7,"t":"s"},{"n":"Larrasoaña","lab":"Larrasoaña","km":50.7,"t":"m"},{"n":"Zuriain","lab":"Zuriain","km":54.3,"t":"s"},{"n":"Zabaldika","lab":"Zabaldika","km":57.5,"t":"s"},{"n":"Trinidad de Arre","lab":"Trinidad de Arre (Trinitate Arre)","km":61.2,"t":"s"},{"n":"Villava","lab":"Villava (Atarrabia)","km":61.7,"t":"s"},{"n":"Pamplona","lab":"Pamplona","km":66,"t":"m"},{"n":"Cizur Menor","lab":"Cizur Menor","km":70.7,"t":"s"},{"n":"Zariquiegui","lab":"Zariquiegui (Zarikiegi)","km":76.8,"t":"s"},{"n":"Uterga","lab":"Uterga","km":82.6,"t":"s"},{"n":"Muruzábal","lab":"Muruzábal","km":85.4,"t":"s"},{"n":"Obanos","lab":"Obanos","km":86.9,"t":"s"},{"n":"Puente la Reina","lab":"Puente la Reina","km":89.9,"t":"m"},{"n":"Mañeru","lab":"Mañeru","km":94.4,"t":"s"},{"n":"Cirauqui","lab":"Cirauqui","km":97.2,"t":"m"},{"n":"Lorca","lab":"Lorca","km":102.8,"t":"s"},{"n":"Villatuerta","lab":"Villatuerta","km":107.6,"t":"s"},{"n":"Estella","lab":"Estella","km":111.5,"t":"m"},{"n":"Ázqueta","lab":"Ázqueta","km":118.6,"t":"s"},{"n":"Villamayor de Monjardín","lab":"Villamayor de Monjardín","km":120.4,"t":"s"},{"n":"Los Arcos","lab":"Los Arcos","km":132.8,"t":"m"},{"n":"Sansol","lab":"Sansol","km":139.3,"t":"s"},{"n":"Torres del Río","lab":"Torres del Río","km":140.3,"t":"s"},{"n":"Viana","lab":"Viana","km":150.7,"t":"m"},{"n":"Logroño","lab":"Logroño","km":160.4,"t":"m"},{"n":"Navarrete","lab":"Navarrete","km":172.8,"t":"m"},{"n":"Ventosa","lab":"Ventosa","km":179.5,"t":"s"},{"n":"Nájera","lab":"Nájera","km":188.9,"t":"m"},{"n":"Azofra","lab":"Azofra","km":194.5,"t":"m"},{"n":"Cirueña","lab":"Cirueña","km":203.7,"t":"s"},{"n":"Santo Domingo de la Calzada","lab":"Santo Domingo de la Calzada","km":209.6,"t":"m"},{"n":"Grañón","lab":"Grañón","km":216.1,"t":"s"},{"n":"Redecilla del Camino","lab":"Redecilla del Camino","km":220.1,"t":"s"},{"n":"Castildelgado","lab":"Castildelgado","km":221.8,"t":"s"},{"n":"Viloria de Rioja","lab":"Viloria de Rioja","km":223.7,"t":"s"},{"n":"Villamayor del Río","lab":"Villamayor del Río","km":227.1,"t":"s"},{"n":"Belorado","lab":"Belorado","km":231.6,"t":"m"},{"n":"Tosantos","lab":"Tosantos","km":236.7,"t":"s"},{"n":"Villambistia","lab":"Villambistia","km":238.5,"t":"s"},{"n":"Espinosa del Camino","lab":"Espinosa del Camino","km":240.1,"t":"s"},{"n":"Villafranca Montes de Oca","lab":"Villafranca Montes de Oca","km":243.6,"t":"m"},{"n":"San Juan de Ortega","lab":"San Juan de Ortega","km":255.5,"t":"m"},{"n":"Agés","lab":"Agés","km":259.1,"t":"m"},{"n":"Atapuerca","lab":"Atapuerca","km":261.6,"t":"m"},{"n":"Villalval","lab":"Villalval","km":266.3,"t":"s"},{"n":"Cardeñuela Riopico","lab":"Cardeñuela Riopico","km":267.8,"t":"s"},{"n":"Orbaneja Riopico","lab":"Orbaneja Riopico","km":269.9,"t":"s"},{"n":"Burgos","lab":"Burgos","km":281.3,"t":"m"},{"n":"Villalbilla de Burgos","lab":"Villalbilla de Burgos","km":288.6,"t":"s"},{"n":"Tardajos","lab":"Tardajos","km":292.5,"t":"s"},{"n":"Rabé de las Calzadas","lab":"Rabé de las Calzadas","km":294.3,"t":"s"},{"n":"Hornillos del Camino","lab":"Hornillos del Camino","km":301.6,"t":"m"},{"n":"Hontanas","lab":"Hontanas","km":312.5,"t":"m"},{"n":"Villaquirán de la Puebla","lab":"Villaquirán de la Puebla","km":318.3,"t":"s"},{"n":"Castrojeriz","lab":"Castrojeriz","km":321.5,"t":"m"},{"n":"Itero del Castillo","lab":"Itero del Castillo","km":332,"t":"s"},{"n":"Itero de la Vega","lab":"Itero de la Vega","km":332.5,"t":"s"},{"n":"Boadilla del Camino","lab":"Boadilla del Camino","km":340.6,"t":"m"},{"n":"Frómista","lab":"Frómista","km":346.2,"t":"m"},{"n":"Población de Campos","lab":"Población de Campos","km":349.7,"t":"s"},{"n":"Villarmentero de Campos","lab":"Villarmentero de Campos","km":355.2,"t":"s"},{"n":"Villalcázar de Sirga","lab":"Villalcázar de Sirga","km":359.3,"t":"s"},{"n":"Carrión de los Condes","lab":"Carrión de los Condes","km":365,"t":"m"},{"n":"Calzadilla de la Cueza","lab":"Calzadilla de la Cueza","km":381.9,"t":"s"},{"n":"Ledigos","lab":"Ledigos","km":388,"t":"s"},{"n":"Terradillos de los Templarios","lab":"Terradillos de los Templarios","km":391.3,"t":"m"},{"n":"Moratinos","lab":"Moratinos","km":394.6,"t":"m"},{"n":"San Nicolás del Real Camino","lab":"San Nicolás del Real Camino","km":397,"t":"s"},{"n":"Sahagún","lab":"Sahagún","km":404.2,"t":"m"},{"n":"Bercianos del Real Camino","lab":"Bercianos del Real Camino","km":414.9,"t":"m"},{"n":"El Burgo Ranero","lab":"El Burgo Ranero","km":421.8,"t":"m"},{"n":"Reliegos","lab":"Reliegos","km":435.2,"t":"m"},{"n":"Mansilla de las Mulas","lab":"Mansilla de las Mulas","km":440.8,"t":"m"},{"n":"Villarente","lab":"Villarente","km":447,"t":"s"},{"n":"Puente Villarente","lab":"Puente Villarente","km":447.3,"t":"s"},{"n":"Arcahueja","lab":"Arcahueja","km":451.4,"t":"s"},{"n":"León","lab":"León","km":459.2,"t":"m"},{"n":"Trobajo del Camino","lab":"Trobajo del Camino","km":463.3,"t":"s"},{"n":"La Virgen del Camino","lab":"La Virgen del Camino","km":466.9,"t":"s"},{"n":"Valverde de la Virgen","lab":"Valverde de la Virgen","km":471.2,"t":"s"},{"n":"Villadangos del Páramo","lab":"Villadangos del Páramo","km":480.5,"t":"m"},{"n":"San Martín del Camino","lab":"San Martín del Camino","km":484.6,"t":"s"},{"n":"Hospital de Órbigo","lab":"Hospital de Órbigo","km":491,"t":"m"},{"n":"Astorga","lab":"Astorga","km":507.5,"t":"m"},{"n":"Murias de Rechivaldo","lab":"Murias de Rechivaldo","km":512.1,"t":"s"},{"n":"El Ganso","lab":"El Ganso","km":520.7,"t":"s"},{"n":"Rabanal del Camino","lab":"Rabanal del Camino","km":527.7,"t":"m"},{"n":"Foncebadón","lab":"Foncebadón","km":532.9,"t":"s"},{"n":"El Acebo","lab":"El Acebo","km":544.5,"t":"m"},{"n":"Riego de Ambrós","lab":"Riego de Ambrós","km":547.5,"t":"s"},{"n":"Molinaseca","lab":"Molinaseca","km":552.4,"t":"m"},{"n":"Ponferrada","lab":"Ponferrada","km":560.1,"t":"m"},{"n":"Camponaraya","lab":"Camponaraya","km":569.7,"t":"s"},{"n":"Cacabelos","lab":"Cacabelos","km":575.8,"t":"m"},{"n":"Villafranca del Bierzo","lab":"Villafranca del Bierzo","km":583.3,"t":"m"},{"n":"Pereje","lab":"Pereje","km":588,"t":"s"},{"n":"Trabadelo","lab":"Trabadelo","km":592.9,"t":"m"},{"n":"La Portela de Valcarce","lab":"La Portela de Valcarce","km":596.5,"t":"s"},{"n":"Ambasmestas","lab":"Ambasmestas","km":597.7,"t":"s"},{"n":"Vega de Valcarce","lab":"Vega de Valcarce","km":599.2,"t":"s"},{"n":"Ruitelán","lab":"Ruitelán","km":601.5,"t":"s"},{"n":"Las Herrerías de Valcarce","lab":"Las Herrerías de Valcarce","km":602.8,"t":"s"},{"n":"La Faba","lab":"La Faba","km":606.2,"t":"s"},{"n":"La Laguna de Castilla","lab":"La Laguna de Castilla","km":608.5,"t":"s"},{"n":"O Cebreiro","lab":"O Cebreiro","km":611.1,"t":"m"},{"n":"Liñares","lab":"Liñares","km":614,"t":"s"},{"n":"Hospital da Condesa","lab":"Hospital da Condesa","km":616.5,"t":"s"},{"n":"Padornelo","lab":"Padornelo","km":618.8,"t":"s"},{"n":"Fonfría","lab":"Fonfría","km":622.7,"t":"s"},{"n":"O Biduedo","lab":"O Biduedo","km":625,"t":"s"},{"n":"Fillobal","lab":"Fillobal","km":628,"t":"s"},{"n":"Triacastela","lab":"Triacastela","km":631.7,"t":"m"},{"n":"A Balsa","lab":"A Balsa","km":633.8,"t":"s"},{"n":"Samos","lab":"Samos","km":641.8000000000001,"t":"x"},{"n":"Pintín de Arriba","lab":"Pintín de Arriba","km":642.5,"t":"s"},{"n":"Perros","lab":"Perros","km":644,"t":"s"},{"n":"Airexe","lab":"Airexe","km":645.2,"t":"s"},{"n":"Sarria","lab":"Sarria","km":649.5,"t":"m"},{"n":"Rente","lab":"Rente","km":654.5,"t":"s"},{"n":"O Muíño de Marzán","lab":"O Muíño de Marzán","km":656.6,"t":"s"},{"n":"Morgade","lab":"Morgade","km":661.2,"t":"s"},{"n":"Ferreiros","lab":"Ferreiros","km":662.3,"t":"s"},{"n":"A Pena","lab":"A Pena","km":663.4,"t":"s"},{"n":"Marcadoiro","lab":"Marcadoiro","km":666,"t":"s"},{"n":"Vilachá","lab":"Vilachá","km":669.1,"t":"s"},{"n":"Loio","lab":"Loio","km":670.1,"t":"s"},{"n":"Portomarín","lab":"Portomarín","km":671.7,"t":"m"},{"n":"Gonzar","lab":"Gonzar","km":679.3,"t":"s"},{"n":"Castromaior","lab":"Castromaior","km":680.7,"t":"s"},{"n":"O Hospital","lab":"O Hospital","km":683.1,"t":"s"},{"n":"Vendas de Narón","lab":"Vendas de Narón","km":684.5,"t":"s"},{"n":"Ligonde","lab":"Ligonde","km":687.6,"t":"s"},{"n":"A Eirexe de Ligonde","lab":"A Eirexe de Ligonde","km":688.7,"t":"s"},{"n":"Portos","lab":"Portos","km":690.7,"t":"s"},{"n":"Lestedo","lab":"Lestedo","km":691.4,"t":"s"},{"n":"Palas de Rei","lab":"Palas de Rei","km":696.5,"t":"m"},{"n":"A Pallota","lab":"A Pallota","km":700.2,"t":"s"},{"n":"A Ponte Campaña","lab":"A Ponte Campaña","km":700.8,"t":"s"},{"n":"Casanova","lab":"Casanova","km":701.9,"t":"s"},{"n":"O Coto","lab":"O Coto","km":704.8,"t":"s"},{"n":"Furelos","lab":"Furelos","km":709.3,"t":"s"},{"n":"Melide","lab":"Melide","km":710.9,"t":"m"},{"n":"A Peroxa","lab":"A Peroxa","km":715.9,"t":"s"},{"n":"Boente de Abaixo","lab":"Boente de Abaixo","km":716.6,"t":"s"},{"n":"A Fraga Alta","lab":"A Fraga Alta","km":718.8,"t":"s"},{"n":"O Río","lab":"O Río","km":719.5,"t":"s"},{"n":"A Portela","lab":"A Portela","km":720.4,"t":"s"},{"n":"Ribadiso","lab":"Ribadiso","km":721.9,"t":"m"},{"n":"Ribadiso de Arriba","lab":"Ribadiso de Arriba","km":722.7,"t":"s"},{"n":"Arzúa","lab":"Arzúa","km":725,"t":"m"},{"n":"O Río Vello","lab":"O Río Vello","km":725.6,"t":"s"},{"n":"A Curiscada","lab":"A Curiscada","km":728.4,"t":"s"},{"n":"A Taberna Vella","lab":"A Taberna Vella","km":730,"t":"s"},{"n":"A Calle de Ferreiros","lab":"A Calle de Ferreiros","km":732.8,"t":"s"},{"n":"A Ponte","lab":"A Ponte","km":732.8,"t":"s"},{"n":"A Salceda","lab":"A Salceda","km":736.1,"t":"s"},{"n":"O Mesón","lab":"O Mesón","km":738.5,"t":"s"},{"n":"A Brea","lab":"A Brea","km":738.5,"t":"s"},{"n":"A Rabiña","lab":"A Rabiña","km":738.9,"t":"s"},{"n":"O Empalme","lab":"O Empalme","km":740.2,"t":"s"},{"n":"Santa Irene","lab":"Santa Irene","km":741.1,"t":"s"},{"n":"Leborán Pequeno","lab":"Leborán Pequeno","km":741.5,"t":"s"},{"n":"A Rúa","lab":"A Rúa","km":742.9,"t":"s"},{"n":"O Pedrouzo","lab":"O Pedrouzo","km":744.3,"t":"m"},{"n":"O Río Pequeno","lab":"O Río Pequeno","km":747.9,"t":"s"},{"n":"Albarde","lab":"Albarde","km":752.6,"t":"s"},{"n":"A Esquipa","lab":"A Esquipa","km":753,"t":"s"},{"n":"A Lavacolla","lab":"A Lavacolla","km":753.3,"t":"s"},{"n":"O Pontillón","lab":"O Pontillón","km":753.7,"t":"s"},{"n":"Vilamaior","lab":"Vilamaior","km":754.7,"t":"s"},{"n":"Neiro","lab":"Neiro","km":755.5,"t":"s"},{"n":"San Marcos","lab":"San Marcos","km":758.5,"t":"s"},{"n":"A Granxa de San Lázaro","lab":"A Granxa de San Lázaro","km":759.5,"t":"s"},{"n":"Os Abetos","lab":"Os Abetos","km":759.8,"t":"s"},{"n":"Santiago de Compostela","lab":"Santiago de Compostela","km":763.7,"t":"m"}],"prn":{"Saint-Jean-Pied-de-Port":6,"Zihe":null,"Huntto":0,"Orisson":2,"Roncesvalles":4,"Auritz":8,"Aurizberri":3,"Bizkarreta-Gerendiain":3,"Lintzoain":2,"Zubiri":6,"Urdaitz":1,"Larrasoaña":2,"Zuriain":1,"Zabaldika":0,"Trinidad de Arre":1,"Villava":2,"Pamplona":70,"Cizur Menor":1,"Zariquiegui":0,"Uterga":1,"Muruzábal":2,"Obanos":4,"Puente la Reina":10,"Mañeru":1,"Cirauqui":0,"Lorca":null,"Villatuerta":null,"Estella":21,"Ázqueta":1,"Villamayor de Monjardín":2,"Los Arcos":10,"Sansol":2,"Torres del Río":2,"Viana":7,"Logroño":15,"Navarrete":1,"Ventosa":null,"Nájera":9,"Azofra":1,"Cirueña":2,"Santo Domingo de la Calzada":13,"Grañón":3,"Redecilla del Camino":2,"Castildelgado":1,"Viloria de Rioja":0,"Villamayor del Río":2,"Belorado":13,"Tosantos":0,"Villambistia":1,"Espinosa del Camino":1,"Villafranca Montes de Oca":3,"San Juan de Ortega":1,"Agés":2,"Atapuerca":9,"Villalval":1,"Cardeñuela Riopico":2,"Orbaneja Riopico":5,"Burgos":74,"Villalbilla de Burgos":4,"Tardajos":5,"Rabé de las Calzadas":2,"Hornillos del Camino":5,"Hontanas":5,"Villaquirán de la Puebla":null,"Castrojeriz":19,"Itero del Castillo":0,"Itero de la Vega":2,"Boadilla del Camino":2,"Frómista":8,"Población de Campos":2,"Villarmentero de Campos":1,"Villalcázar de Sirga":6,"Carrión de los Condes":9,"Calzadilla de la Cueza":0,"Ledigos":3,"Terradillos de los Templarios":1,"Moratinos":3,"San Nicolás del Real Camino":0,"Sahagún":10,"Bercianos del Real Camino":4,"El Burgo Ranero":2,"Reliegos":5,"Mansilla de las Mulas":7,"Villarente":3,"Puente Villarente":2,"Arcahueja":1,"León":79,"Trobajo del Camino":9,"La Virgen del Camino":5,"Valverde de la Virgen":0,"Villadangos del Páramo":5,"San Martín del Camino":1,"Hospital de Órbigo":10,"Astorga":17,"Murias de Rechivaldo":6,"El Ganso":0,"Rabanal del Camino":12,"Foncebadón":2,"El Acebo":6,"Riego de Ambrós":2,"Molinaseca":12,"Ponferrada":22,"Camponaraya":4,"Cacabelos":10,"Villafranca del Bierzo":14,"Pereje":1,"Trabadelo":3,"La Portela de Valcarce":2,"Ambasmestas":2,"Vega de Valcarce":4,"Ruitelán":1,"Las Herrerías de Valcarce":4,"La Faba":0,"La Laguna de Castilla":0,"O Cebreiro":6,"Liñares":1,"Hospital da Condesa":0,"Padornelo":-1,"Fonfría":4,"O Biduedo":1,"Fillobal":0,"Triacastela":12,"A Balsa":2,"Samos":5,"Pintín de Arriba":1,"Perros":null,"Airexe":1,"Sarria":16,"Rente":null,"O Muíño de Marzán":1,"Morgade":1,"Ferreiros":0,"A Pena":0,"Marcadoiro":1,"Vilachá":0,"Loio":2,"Portomarín":16,"Gonzar":0,"Castromaior":2,"O Hospital":null,"Vendas de Narón":1,"Ligonde":0,"A Eirexe de Ligonde":0,"Portos":null,"Lestedo":1,"Palas de Rei":13,"A Pallota":1,"A Ponte Campaña":0,"Casanova":0,"O Coto":2,"Furelos":3,"Melide":12,"A Peroxa":1,"Boente de Abaixo":2,"A Fraga Alta":1,"O Río":null,"A Portela":2,"Ribadiso":1,"Ribadiso de Arriba":1,"Arzúa":13,"O Río Vello":null,"A Curiscada":null,"A Taberna Vella":1,"A Calle de Ferreiros":2,"A Ponte":null,"A Salceda":2,"O Mesón":null,"A Brea":1,"A Rabiña":null,"O Empalme":1,"Santa Irene":0,"Leborán Pequeno":null,"A Rúa":4,"O Pedrouzo":11,"O Río Pequeno":null,"Albarde":null,"A Esquipa":null,"A Lavacolla":3,"O Pontillón":null,"Vilamaior":1,"Neiro":null,"San Marcos":1,"A Granxa de San Lázaro":1,"Os Abetos":null,"Santiago de Compostela":20},"gz":{"Valcarlos":[["Albergue municipal de Valcarlos",null,null],["Pensión Etxeale",null,null],["Hostal Camino de Santiago",null,null],["Casa Rural Etxezuria",null,null],["Casa Ferran - Apartamentos Rurales Mendiola",null,null],["Casa Karrikaburu - Apartamentos Rurales Mendiola",null,null],["Apartamento Arrokarenea",null,null]],"Saint-Jean-Pied-de-Port":[["Refuge Accueil Paroissial Kaserna","04-08","10-27"],["Gîte Compostella","03-15","10-31"],["Gîte La Coquille Napoléon","03-01","10-15"],["Gîte d'étape Beilari","03-18","10-25"],["Gîte d'étape Zuharpeta",null,null],["Gîte Esteban Etxea","02-01","11-30"],["Gîte et chambre d'hôtes Maison Mâje","03-10","10-15"],["Gîte et maison d'hôtes Larraldia","03-01","11-30"],["Gîte Izaxulo","03-25","10-31"],["Gîte L'Auberge du Pèlerin","E","10-31"],["Gîte Le Chemin vers l'Étoile","03-15","10-20"],["Gîte Le Lièvre et la Tortue","03-15","10-31"],["Gîte de la Porte Saint-Jacques","04-01","10-09"],["Gîte La Vita è Bella","03-15","10-31"],["Hostel 20 Ramuntcho",null,null]],"Huntto":[["Gîte et chambre d'hôtes Ferme Ithurburia",null,null]],"Orisson":[["Auberge Borda","04-01","10-20"],["Refuge Orisson","04-01","10-15"]],"Roncesvalles":[["Albergue de peregrinos de Roncesvalles",null,null],["Hotel Roncesvalles (Casa de los Beneficiados)","03-15","11-15"],["Hostal Casa Sabina *",null,null],["Hostal La Posada de Roncesvalles *",null,null]],"Auritz / Burguete":[["Albergue Lorentx","03-23","10-16"],["Hotel Rural Loizu ***",null,null],["Hostal Burguete",null,null],["Pensión Juandeaburre",null,null],["Casa Rural Bergara",null,null],["Casa Rural Iturrialdea",null,null],["Casa Rural Don Jauregui de Burguete",null,null],["Casa Rural Pedroarena",null,null]],"Aurizberri / Espinal":[["Albergue-Hostal Haizea","03-01","12-08"],["Albergue Irugoienea","E","10-31"],["Pensión Patxikuzuria",null,null],["Hotel Rural Basque Irati ***",null,null]],"Bizkarreta-Gerendiain":[["Casa Rural Batit",null,null],["Casa Rural La Posada Nueva",null,null],["Casa Rural Maitetxu",null,null]],"Zubiri":[["Albergue municipal de Zubiri","03-01","11-01"],["Albergue-Pensión Zaldiko","03-01","10-31"],["Albergue Río Arga Ibaia","01-01","12-31"],["Albergue Segunda Etapa","03-01","10-31"],["Albergue Suseia","03-25","10-18"],["Hostería de Zubiri","04-01","10-15"],["Pensión Amets",null,null],["Casa Rural Txantxorena",null,null]],"Urdaitz / Urdániz":[["Hostel Acá y Allá",null,null]],"Larrasoaña":[["Albergue de peregrinos de Larrasoaña","04-01","10-15"],["Albergue San Nicolás","03-01","10-31"],["Pensión Tau",null,null],["Casa Elita",null,null]],"Zuriain":[["Albergue La Parada de Zuriaín","E","10-15"]],"Trinidad de Arre / Trinitate Arre":[["Albergue de Trinidad de Arre",null,null]],"Villava / Atarrabia":[["Albergue municipal de Villava",null,null],["Hotel Villava Pamplona ***",null,null],["Pensión Obel **",null,null]],"Pamplona":[["Albergue municipal Jesús y María",null,null],["Albergue de peregrinos Casa Paderborn","03-01","10-31"],["Albergue Casa Ibarrola",null,null],["Albergue de Pamplona-Iruñako Aterpea",null,null],["Albergue Plaza Catedral",null,null],["Aloha Hostel",null,null],["Hotel Europa ***",null,null],["Pensión Home&Co Pamplona",null,null],["Hotel Occidental Pamplona ****",null,null],["Pensión Escaray",null,null],["Hotel AC Ciudad de Pamplona ****",null,null],["Pensión Eslava",null,null],["Hotel MET Pamplona ***",null,null],["Gran Hotel La Perla *****",null,null],["Hotel Kora Kiliki",null,null],["Pensión Txapitela Suites",null,null],["Hotel Iriguibel Arrosadía **",null,null],["Hotel Sancho Ramírez ***",null,null],["Casa Bidaiari",null,null],["Hostal San Agustin 5",null,null],["Hotel Iruña Palace. Tres Reyes ****",null,null],["Hotel Avenida ***",null,null],["Hotel NH Iruña Park ****",null,null],["Hotel Blanca de Navarra ****",null,null],["Hostal Navarra",null,null],["Pensión Payvi II",null,null],["Pensión Sarasate",null,null],["Pensión Luzia",null,null],["Hotel Albret ****",null,null],["Pensión Acella II",null,null],["Pensión Olga",null,null],["Hotel Yoldi ***",null,null],["Hotel A Pamplona **",null,null],["Pensión Leyre",null,null],["La Residencia",null,null],["Pensión Acella III",null,null],["Pensión Pasadena",null,null],["Pensión Mesón del Barro II",null,null],["La Residencia 2",null,null],["Hotel Pamplona Plaza ***",null,null],["La Residencia 3",null,null],["Hostal Mesón del Barro III",null,null],["Hostal Arriazu",null,null],["Casa Otano",null,null],["Hostal Aralar",null,null],["Hostal Acella 4",null,null],["Hostal Iruña Rooms",null,null],["Hostal Bearán Bar & Rooms",null,null],["Pensión Mayte",null,null],["Hotel Castillo de Javier *",null,null],["Hotel AZZ Pamplona Norte ****",null,null],["Pensión Gestión de Alojamientos",null,null],["Pensión Gestión de Alojamientos I",null,null],["Pensión Gestión de Alojamientos II",null,null],["Hostal Alojamientos Pamplona",null,null],["Pensión Pamplona Beds",null,null],["Hostal Abodi II",null,null],["Pamplona Catedral Hotel ****",null,null],["Hotel Eurostars Pamplona ****",null,null],["Pensión Mendi",null,null],["Pensión El Camino Urban Rooms",null,null],["Hotel Maisonnave ****",null,null],["Hotel Alda Centro Pamplona **",null,null],["Hotel Leyre ***",null,null],["Pensión Sanfermín Dorm",null,null],["Hostal Rodas Pamplona",null,null],["Hotel Spa Pompaelo ****",null,null],["Hotel Landaben **",null,null],["Pensión Estela II",null,null],["Hostal Ezkaba",null,null],["Pensión Olga II",null,null],["Hotel Ciudadela **",null,null],["Hostal Espoz y Mina",null,null]],"Zariquiegui / Zarikiegi":[["Albergue San Andrés","E","10-15"]],"Uterga":[["Albergue Casa Baztán",null,null]],"Muruzábal":[["Casa Rural Villazón I",null,null],["Casa con encanto y jardín",null,null]],"Obanos":[["Alojamiento Gure Ametza",null,null],["Apartamento Estudio Villazón",null,null],["Casa Raichu - Pilgrim Guesthouse",null,null],["Hostal Mamerto",null,null]],"Puente la Reina":[["Albergue Estrella Guía","03-01","11-30"],["Albergue Gares","04-15","10-23"],["Albergue Jakue","E","10-15"],["Albergue de los Padres Reparadores",null,null],["Albergue Puente","03-25","10-31"],["Albergue Santiago Apóstol - Camping El Real","E","09-30"],["Hostal Bidean",null,null],["Hotel Rural El Cerco *",null,null],["Hostal Zubi XXI",null,null],["Hostal La Plaza",null,null]],"Cirauqui":[["Albergue Cirauqui Casa Maralotx","04-07","10-13"]],"Estella":[["Albergue ANFAS","03-25","09-30"],["Albergue Capuchinos Rocamador","03-01","12-18"],["Albergue Hostería de Curtidores",null,null],["Albergue de peregrinos de Estella",null,null],["Alda Estella Hostel","03-15","12-12"],["Ágora Hostel","03-01","11-12"],["Casa Carmen",null,null],["Posada Reino de Navarra",null,null],["Hostal Iraipe Estella la Rua",null,null],["Hotel Ureder ****",null,null],["Pensión Izarra",null,null],["Hotel Yerri **",null,null],["Hostal El Volante",null,null],["Hostal Area 99",null,null],["Hotel Hospedería Chapitel ****",null,null],["Pensión Bed & Breakfast Zaldu",null,null],["Hostal Cristina",null,null],["Pensión Buen Camino",null,null],["Pensión Los Llanos",null,null],["Pensión Ibai Ega",null,null],["Hostal La Rúa",null,null],["Hostal Iraipe Estella Rooms",null,null]],"Ázqueta":[["Casa de peregrinos La Perla Negra",null,null]],"Villamayor de Monjardín":[["Albergue Oasis Trails","04-01","10-31"],[null,"03-01","11-10"],["Hotel Rural Mirador de Deyo ****",null,null],["Casa Rural Montedeio",null,null]],"Los Arcos":[["Albergue Los Arcos",null,null],["Albergue Casa de la Abuela","E","10-31"],["Albergue Casa Alberdi",null,null],["Albergue Casa Arqueña","E","10-30"],["Albergue La Fuente - Casa de Austria","03-01","11-19"],["Albergue de peregrinos Isaac Santiago","03-01","10-31"],["Hostal Suetxe",null,null],["Pensión Mavi",null,null],["Hotel Villa de Los Arcos ***",null,null],["Pensión Ostadar",null,null],["Hostal Mónaco",null,null]],"Sansol":[["Albergue Karma",null,null],["Albergue Palacio de Sansol","04-01","10-15"],["Albergue Sansol","03-01","10-31"],["La Vespa Hostel","05-01","10-31"],["Casa Rural El Olivo",null,null]],"Torres del Río":[["Albergue-Hostal La Pata de Oca",null,null],["Albergue Casa Mariela","03-16","10-31"],["Albergue-Hostal San Andrés","03-15","11-15"]],"Viana":[["Albergue Izar","03-01","10-31"],["Albergue de peregrinos Andrés Muñoz",null,null],["Casa Doña Leocadia",null,null],["Casa Armendáriz",null,null],["Pensión San Pedro",null,null],["Hotel Palacio de Pujadas ***",null,null],["Hotel Logroño Las Cañas ***",null,null]],"Logroño":[["Hotel Carlton Rioja ****",null,null],["Hotel Gran Vía Logroño ****",null,null],["Hotel Ciudad de Logroño ***",null,null],["Hotel Isasa *",null,null],["Pensión Sotelo",null,null],["Pensión Parque del Ebro",null,null],["Albergue de peregrinos de Logroño (municipal)",null,null],["Albergue parroquial Santiago el Real",null,null],["Alaia Rooms Hostel","03-15","10-31"],["Albergue Albas","03-01","12-15"],["Albergue Logroño - Pensión La Bilbaina",null,null],["Albergue San Nicolás","04-01","10-31"],["Albergue Santiago Apóstol","04-01","10-31"],["Winederful Hostel","03-01","10-31"]],"Navarrete":[["Albergue El Cántaro","03-01","10-21"],["Albergue La Casa del Peregrino Ángel","04-01","10-31"],["Albergue La Iglesia",null,null],["Albergue Ikigai","03-01","10-31"],["Albergue El Refugio Navarrete","02-01","11-30"]],"Nájera":[["Hotel Duques de Nájera ***",null,null],["Pensión San Lorenzo",null,null],["Hostal Hispano *",null,null],["Albergue de peregrinos de Nájera (municipal)",null,null],["Albergue Nido de Cigüeña","04-01","10-05"],["Albergue Las Peñas",null,null],["Albergue El Peregrino Najerino",null,null],["Albergue Puerta de Nájera","03-16","11-14"],["Albergue Sancho III - La Judería","03-01","10-31"]],"Azofra":[["Albergue de peregrinos de Azofra","03-27","10-31"],["Hotel Real Casona de las Amas ***",null,null]],"Cirueña":[["Albergue Virgen de Guadalupe",null,null],["Pensión Casa Victoria",null,null]],"Santo Domingo de la Calzada":[["Parador de Santo Domingo de la Calzada ****",null,null],["Parador de Santo Domingo Bernardo de Fresneda ***",null,null],["Albergue de peregrinos Abadía Cisterciense","03-01","10-31"],["Albergue de peregrinos Cofradía del Santo",null,null],["Carpe Viam Hostel",null,null],["Room Concept Hostel",null,null]],"Grañón":[["Albergue La Casa de las Sonrisas","03-01","10-31"],["Casa Rural Cerro de Mirabel",null,null],["Casa Rural Jacobea",null,null],["Hotel Casa Grande ****",null,null]],"Redecilla del Camino":[["Albergue Essentia","03-01","10-31"],["Habitaciones B&B Santiago",null,null],["Hotel Redecilla del Camino *",null,null]],"Castildelgado":[["Hostal El Chocolatero **",null,null]],"Viloria de Rioja":[["Albergue Parada Viloria","03-15","10-31"],["Refugio Acacio e Orietta","04-01","10-31"]],"Villamayor del Río":[["Albergue Villamayor",null,null],["Hotel Rural La Aldea Encantada ***",null,null]],"Belorado":[["Albergue Caminante","03-01","10-31"],["Albergue Cuatro Cantones","03-15","10-25"],["Albergue A Santiago","03-15","10-13"],["Hostel Punto B",null,null],["Hostel Rest Life El Salto",null,null],["Hotel Belorado *",null,null],["Hotel Jacobeo **",null,null],["Hotel La Huella del Camino *",null,null],["Hotel Rural Verdeancho ***",null,null],["Pensión Casa Waslala",null,null],["Pensión Ojarre",null,null],["Pensión Toñi",null,null]],"Villambistia":[["Albergue de peregrinos San Roque","03-01","01-31"],["Hotel Rural Casa de los Deseos **",null,null]],"Espinosa del Camino":[["Albergue de Espinosa",null,null]],"Villafranca Montes de Oca":[["Albergue San Antón Abad","03-16","11-29"],["Casa Rural La Alpargatería",null,null],["Hotel San Antón Abad ***",null,null],["Bar Pension Ivis",null,null]],"San Juan de Ortega":[["Albergue La Cuadra de Luisito","03-01","11-30"],["Alojamiento El Descanso de San Juan","E","10-31"],["Hotel Rural La Henera **",null,null]],"Agés":[["Albergue Fagus","03-14","10-31"],["Albergue municipal de Agés","03-15","12-20"],["Casa Rural El Cocodrilo",null,null]],"Atapuerca":[["Albergue-Habitaciones El Peregrino","E","10-31"],["Hostel INpulso Atapuerca","03-29","10-25"],["Hostel La Plazuela Verde",null,null],["Casa Rural El Rincón de Atapuerca",null,null],["Casa Rural La Turrumbera de Atapuerca",null,null],["Casa Rural Los Nómadas de Atapuerca",null,null],["Casa Rural Los Olmos de Atapuerca",null,null],["Hotel Rural Papasol ***",null,null],["Pensión El Palomar de Atapuerca",null,null]],"Cardeñuela Riopico":[["Albergue municipal La Parada",null,null],["Albergue Santa Fe",null,null],["Albergue Vía Minera","03-01","10-31"],["Casa Rural El Escaramujo Rosehip",null,null]],"Orbaneja Riopico":[["Albergue El Peregrino",null,null],["Casa Rural Fortaleza",null,null],["Hostal Iruñako **",null,null],["Hostal Kronoguest **",null,null],["Hotel Las Vegas **",null,null]],"Burgos":[["Albergue municipal Casa del Cubo",null,null],["Hostel Catedral Burgos",null,null],["Hostel Trovadores",null,null],["Mola! Hostel Burgos",null,null],["Pensión Santiago",null,null],["Pensión Peña",null,null],["Ac Hotel Burgos ****",null,null],["Casa Azofra ***",null,null],["Casa Marista Miraflores *",null,null],["El Hotel Jacobeo *",null,null],["Happy Hostal Carrales **",null,null],["Hostal Acanto **",null,null],["Hostal Acuarela **",null,null],["Hostal Aljama *",null,null],["Hostal Arlanzon **",null,null],["Hostal Atuaire Home **",null,null],["Hostal Averroes *",null,null],["Hostal Bezana **",null,null],["Hostal Burgosuites *",null,null],["Hostal Cuéntame **",null,null],["Hostal El Hostalito del Cuentame *",null,null],["Hostal Evolucion **",null,null],["Hostal Francisco Salinas **",null,null],["Hostal Hilton **",null,null],["Hostal Lar *",null,null],["Hostal Mistral **",null,null],["Hostal Olalla *",null,null],["Hostal Rimbombín **",null,null],["Hostal Santiago 2 **",null,null],["Hostal Temiño *",null,null],["Hostal Torres *",null,null],["Hotel Abadia Camino Santiago ***",null,null],["Hotel Abba Burgos ****",null,null],["Hotel Alda Puerto Seco **",null,null],["Hotel Almirante Bonifaz ****",null,null],["Hotel Bb Puerta de Burgos ****",null,null],["Hotel Boutique Museo ***",null,null],["Hotel Buenos Aires **",null,null],["Hotel Cardeña By Gaiarooms ***",null,null],["Hotel Centro los Braseros ***",null,null],["Hotel Confort Braseros ***",null,null],["Hotel Cordon ***",null,null],["Hotel Corona de Castilla Burgos ****",null,null],["Hotel Cuéntame la Puebla ***",null,null],["Hotel Entrearcos *",null,null],["Hotel Forum Evolución ***",null,null],["Hotel Maria Luisa ***",null,null],["Hotel María Salomé *",null,null],["Hotel Meson del Cid ***",null,null],["Hotel Meson del Cid Ii ***",null,null],["Hotel Micampus Burgos Centro **",null,null],["Hotel Nh Collection Palacio de Burgos ****",null,null],["Hotel Norte y Londres **",null,null],["Hotel Puerta Romeros **",null,null],["Hotel Rice Bulevar ***",null,null],["Hotel Rice Palacio de los Blasones ****",null,null],["Hotel Rice Reyes Catolicos ****",null,null],["Hotel Silken Gran Teatro ****",null,null],["Hotel Viento Norte **",null,null],["Hotel Vía Gótica ***",null,null],["La Casa de los Inventos",null,null],["Pensión Art Burgos 1",null,null],["Pensión Art Burgos 2",null,null],["Pensión Bella Vista",null,null],["Pensión Burgos Rooms Catedral",null,null],["Pensión Calima",null,null],["Pensión Dioni",null,null],["Pensión El Pesquero",null,null],["Pensión Hospedaje Parque Europa",null,null],["Pensión Ibeas",null,null],["Pensión Juan Xxiii",null,null],["Pensión La Urraca Negra",null,null],["Pensión Lar Dos",null,null],["Pensión Numancia Iii",null,null],["Pensión Solano",null,null],["Pensión Urban Burgos",null,null]],"Tardajos":[["Albergue-Hotel La Casa de Beli","03-01","12-20"],["Albergue-Hotel La Fábrica",null,null],["Casa Rural El Encanto de Tardajos",null,null],["La Casa de la Abuela Lupe",null,null],["Pensión Mary",null,null]],"Rabé de las Calzadas":[["Albergue Liberanos Domine","03-01","10-31"],["Hostal La Fuente de Rabé *",null,null],["Hotel Camino de Rabé **",null,null]],"Hornillos del Camino":[["Albergue El Alfar de Rosalía","03-20","10-31"],["Albergue Hornillos Meeting Point","04-01","10-31"],["Albergue de peregrinos de Hornillos del Camino","03-01","01-31"]],"Hontanas":[["Albergue de peregrinos Antiguo Hospital de San Juan",null,null],["Albergue El Puntido","04-01","10-31"],["Albergue Real 1 - Santa Brígida","03-25","10-12"],["Albergue Santa Brígida","04-01","10-20"],["Hostal Fuentestrella *",null,null],["Hostal Santa Brígida Real 14 *",null,null],["Hotel Rural Villa Fontanas ***",null,null],["Hotel Rural el Descanso **",null,null]],"Castrojeriz":[["Albergue Casa Nostra","03-01","11-30"],["Albergue Espacio Interior","04-16","10-31"],["Albergue-Hotel A Cien Leguas",null,null],["Albergue Orión","03-20","11-15"],["Albergue de peregrinos San Esteban",null,null],["Albergue La Rinconada","03-08","11-07"],["Albergue Rosalía","03-26","11-01"],["Albergue Ultreia","03-20","11-01"],["Casa Rural El Rincón del Chef",null,null],["Casa Rural El Veredero",null,null],["Casa Rural La Mora Cantana",null,null],["Casa Rural el Sillero",null,null],["Casa Rural la Vinoteca",null,null],["Hostal Iacobus **",null,null],["Hostal Meson de Castrojeriz **",null,null],["Hostal el Manzano *",null,null],["Hotel Rural Quinta San Francisco ****",null,null],["Hotel Spa John Te Lo Busca ****",null,null],["Hotel la Cachava *",null,null],["La Posada de Castrojeriz ***",null,null],["Posada Emebed",null,null]],"Itero del Castillo":[["Albergue de peregrinos de Itero del Castillo","04-01","10-31"]],"Itero de la Vega":[["Albergue Hogar del Peregrino",null,null],["Albergue-Hostal Puente Fitero","03-01","11-20"],["Albergue La Mochila","04-01","10-31"]],"Boadilla del Camino":[["Albergue En el Camino","03-01","10-31"],["Juntos Albergue de Peregrinos","04-08","10-31"],["Hotel Rural En el Camino",null,null]],"Frómista":[["Albergue El Chiringuito del Camino",null,null],["Albergue Estrella del Camino","03-01","11-30"],["Albergue Luz de Frómista","02-01","12-20"],["Albergue de peregrinos de Frómista","03-01","11-30"],["Casa Rural La Casilla de Mila",null,null],["Eco Hotel Terrafranca ***",null,null],["Hostal Camino de Santiago *",null,null],["Hotel Rural Oasibeth ***",null,null],["Hotel Rural San Pedro **",null,null],["Hotel San Martin *",null,null]],"Población de Campos":[["Albergue Finca de la Puebla",null,null],["Albergue de peregrinos de Población de Campos",null,null],["Hotel Rural Amanecer en Campos **",null,null]],"Villarmentero de Campos":[["Albergue Amanecer","04-01","10-31"],["Casa Rural La Casona de Doña Petra",null,null]],"Villalcázar de Sirga":[["Albergue Don Camino","04-01","10-31"],["Alojamiento Don Camino Low Cost",null,null],["Hostal Las Cantigas *",null,null],["Hostal Infanta Doña Leonor *",null,null],["Casa Rural La Abuela Gaspara",null,null],["Casa Rural La Mielguera",null,null]],"Carrión de los Condes":[["Albergue-Hospedería del Convento de Santa Clara","03-01","11-30"],["Apartamentos Casa Tía Paula",null,null],["Hostal Albe *",null,null],["Hostal Comfort Suites",null,null],["Hostal La Corte *",null,null],["Hostal Plaza Mayor *",null,null],["Hotel Real Monasterio San Zoilo ****",null,null],["Pensión El Resbalon",null,null]],"Calzadilla de la Cueza":[["Albergue Camino Real","03-02","10-31"],["Albergue Los Canarios","E","10-31"],["Albergue de peregrinos de Calzadilla de la Cueza","03-19","10-21"]],"Ledigos":[["Albergue La Morena",null,null],["Albergue El Palomar",null,null],["Casa Rural Vereda",null,null]],"Terradillos de los Templarios":[["Albergue Jacques de Molay","03-01","11-30"],["Albergue Los Templarios","04-15","10-15"]],"Moratinos":[["Albergue Hospital San Bruno","04-01","10-21"],["Albergue-Hostal Moratinos",null,null]],"San Nicolás del Real Camino":[["Albergue Laganares","04-01","10-30"]],"Sahagún":[["Albergue-Hotel Dormero","02-16","12-01"],["Albergue de peregrinos Cluny",null,null],["Albergue de peregrinos de la Santa Cruz","03-15","11-14"],["Hostal Alfonso Vi **",null,null],["Hostal Domus Viatoris **",null,null],["Hostal Escarcha **",null,null],["Hostal Pacho *",null,null],["Hostal Sahagún *",null,null],["Hotel Puerta de Sahagun ****",null,null]],"Bercianos del Real Camino":[["Albergue Bercianos 1900","03-01","10-26"],["Albergue La Perala","04-15","10-15"],["Albergue Santa Clara",null,null],["Hostal Rivero *",null,null]],"El Burgo Ranero":[["Albergue La Laguna","03-01","10-31"],["Hotel Castillo El Burgo **",null,null],["Hotel Rural Piedras Blancas **",null,null]],"Reliegos":[["Albergue Gil","E","10-31"],["Albergue Las Hadas",null,null],["Albergue municipal de peregrinos de Reliegos - Don Gaiferos",null,null],["Albergue La Parada","E","10-31"],["Albergue Vive tu Camino","03-01","10-31"]],"Mansilla de las Mulas":[["Albergue Gaia",null,null],["Albergue El Jardín del Camino",null,null],["Albergue La Pingüina","05-01","09-30"],["Casa Di Doru",null,null],["Hostal Alberguería del Camino **",null,null],["Hotel Rural Los Soportales *",null,null],["La Pension de Blanca",null,null],["Pensión Felipa",null,null]],"Puente Villarente":[["Albergue San Pelayo",null,null],["Hostal La Montaña *",null,null]],"Arcahueja":[["Hotel Camino Real ***",null,null]],"León":[["Albergue de las Benedictinas (Santa María de Carbajal)","02-01","12-15"],["Albergue Check in León",null,null],["Albergue Muralla Leonesa","03-01","10-31"],["Albergue-Residencia San Francisco de Asís",null,null],["Albergue Santo Tomás de Canterbury","03-01","11-30"],["Alea Hostel",null,null],["Globetrotter Hostel",null,null],["Hostel Covent Garden",null,null],["Hostel Quartier León Jabalquinto",null,null],["Hostel Rúa 35",null,null],["León Hostel",null,null],["Palacio Real Hostel",null,null],["Zentric Hostel",null,null],["Ac Hotel San Antonio ****",null,null],["Camarote Hotel ***",null,null],["Hospederia Fernando I **",null,null],["Hospederia Pax ***",null,null],["Hospederia Prada Borges *",null,null],["Hostal Albany **",null,null],["Hostal Alda Casco Antiguo **",null,null],["Hostal Alvarez *",null,null],["Hostal Bayon *",null,null],["Hostal Boccalino **",null,null],["Hostal Boccalino Ii **",null,null],["Hostal Ec **",null,null],["Hostal El Sol Naciente **",null,null],["Hostal España *",null,null],["Hostal Evagar **",null,null],["Hostal Guzman el Bueno *",null,null],["Hostal Inn Boutique Leon **",null,null],["Hostal Le Petit Leon **",null,null],["Hostal Massrooms Campus **",null,null],["Hostal Orejas **",null,null],["Hostal Oviedo *",null,null],["Hostal Padre Isla *",null,null],["Hostal Padre Isla Ii **",null,null],["Hostal San Martin *",null,null],["Hostal San Martin *",null,null],["Hostal Tranches *",null,null],["Hotel Alda Via Leon ***",null,null],["Hotel Alfonso V ****",null,null],["Hotel Aparthotel Exe Campus San Mames ***",null,null],["Hotel Barrio Húmedo By Gaiarooms *",null,null],["Hotel Catedral **",null,null],["Hotel Conde Luna ****",null,null],["Hotel Exe Leon ****",null,null],["Hotel Infantas de Leon ***",null,null],["Hotel Luis de Leon ****",null,null],["Hotel Moebius Bed & Breakfast *",null,null],["Hotel Mypalace Leon ****",null,null],["Hotel Neru Con Encanto **",null,null],["Hotel Nh Collection Plaza Mayor ****",null,null],["Hotel Palacete Colonial **",null,null],["Hotel Quindos ***",null,null],["Hotel Real Colegiata de San Isidoro **",null,null],["Hotel Rincon del Conde **",null,null],["Hotel Riosol ***",null,null],["Hotel Spa Paris ***",null,null],["Hotel Spa Qh Centro Leon *",null,null],["Hotel Zentral Leon Camino ****",null,null],["La Posada Regia ***",null,null],["Parador de Turismo de Leon *****",null,null],["Pension la Catedral",null,null],["Pensiones Aire Ii - Pension 1",null,null],["Pensiones Aire Ii - Pension 2",null,null],["Pensión 13suites I",null,null],["Pensión 13suites Ii",null,null],["Pensión 13suites Iii",null,null],["Pensión Alda Centro Leon Ii",null,null],["Pensión Alojamientos Rio Cares",null,null],["Pensión Ancha Albany",null,null],["Pensión Arquitecto de la Vida - Plaza Mayor",null,null],["Pensión Blanca By Gaiarooms",null,null],["Pensión Catedral",null,null],["Pensión El Horno",null,null],["Pensión Fc los Cubos",null,null],["Pensión Feeling Home Suites&rooms",null,null],["Pensión Miresi Leon",null,null],["Pensión Misericordia Albany",null,null],["Pensión Pozo Albany",null,null],["Pensión Sandoval",null,null],["Pensión Sweet Home- Catedral de Leon",null,null],["Posada Plaza del Grano",null,null]],"Trobajo del Camino":[["Hostal El Abuelo *",null,null],["Hotel Alfageme **",null,null],["Hostal Bella *",null,null],["Hostal La Gargola *",null,null],["Hostal Quevedo **",null,null],["Hostal Riaño *",null,null],["Hotel Santos Ovejero *",null,null],["Pensión Ancar",null,null],["Pensión Bernesga I",null,null]],"La Virgen del Camino":[["Hostal Central *",null,null],["Hostal Julio César *",null,null],["Hostal San Froilán **",null,null],["Hostal Soto **",null,null],["Hotel Villapaloma **",null,null]],"Valverde de la Virgen":[["Albergue La Casa del Camino","03-27","10-31"]],"Villadangos del Páramo":[["Albergue La Santa Siesta","03-05","11-30"],["Hostal Alto Páramo",null,null],["Hostal Libertad **",null,null],["Hostal Avenida Ii *",null,null],["Hotel Avenida Iii **",null,null]],"San Martín del Camino":[["Albergue La Huella","03-01","11-20"],["Albergue Santa Ana",null,null],["Albergue Vieira",null,null]],"Hospital de Órbigo":[["Albergue DORMERO Hidalgos","02-16","11-15"],["Albergue DORMERO San Miguel","02-16","11-15"],["Albergue La Encina","02-01","12-20"],["Albergue Verde","04-01","11-30"],["Casa Rural La Rosaleda Leon",null,null],["Hostal Canton Plaza **",null,null],["Hostal Don Suero de Quiñones **",null,null],["Hostal El Kanguro Australiano **",null,null],["Hotel Paso Honroso ***",null,null],["Hotel Rural Nuestra Señora de Lourdes **",null,null]],"Astorga":[["Albergue franciscano Santa María de los Ángeles","04-01","11-30"],["Albergue MyWay","04-01","10-30"],["Albergue San Javier","04-01","10-31"],["Casa Rural Don Camilo",null,null],["Casa Rural El Ti Pobladura",null,null],["Casa Sacerdotal *",null,null],["Casa de Tepa",null,null],["Hostal Coruña *",null,null],["Hostal Delfin *",null,null],["Hostal Juli *",null,null],["Hostal La Peseta **",null,null],["Hostal San Narciso **",null,null],["Hotel Eurostars Via de la Plata ****",null,null],["Hotel Exe Astur Plaza ***",null,null],["Hotel Gaudi ***",null,null],["La Posada de las Flores",null,null],["Pensión El Descanso de Wendy",null,null],["Pensión Imprenta Musical",null,null],["U-hotel Spa Ciudad de Astorga ****",null,null]],"Murias de Rechivaldo":[["Albergue Las Águedas",null,null],["Albergue Casa Flor",null,null],["Casa Rural La Calista",null,null],["Hostal Cuca la Vaina **",null,null],["Hosteria Casa Flor **",null,null],["Hotel Rural La Veleta ***",null,null]],"El Ganso":[["Albergue Gabino","03-01","11-15"],["Albergue Sigo Mi Camino","03-01","12-31"]],"Rabanal del Camino":[["Albergue Nuestra Señora del Pilar",null,null],["Albergue La Senda","03-27","10-25"],["El Refugio Hostería",null,null],["Casa Indie ***",null,null],["Hostal La Candela *",null,null],["La Posada de Gaspar **",null,null],["Pensión Casona de Rabanaloca",null,null],["Pensión El Descanso de Gaia",null,null],["Pensión El Tesin",null,null],["Pensión Las Carballedas",null,null],["Pensión The Pilgrim Stone",null,null]],"Foncebadón":[["Albergue Casa Chelo",null,null],["Albergue El Convento de Foncebadón","03-15","10-31"],["Albergue La Cruz de Fierro","03-01","11-30"],["Albergue Monte Irago","03-21","11-09"],["Albergue La Posada del Druida","03-01","10-31"],["Hostal El Trasgu de Foncebadon *",null,null]],"El Acebo":[["Albergue-Hotel La Casa del Peregrino","03-15","11-15"],["Albergue Mesón El Acebo","02-01","11-30"],["Albergue La Casa del Peregrino","03-14","10-13"],["Casa Rural La Trucha del Arco Iris",null,null],["Casa Rural La Rosa del Agua",null,null],["Alojamiento Edén del Acebo",null,null],["Hostal rural La Casa del Peregrino de El Acebo",null,null]],"Riego de Ambrós":[["Albergue de peregrinos de Riego de Ambrós","04-02","10-31"],["Casa Rural La Casina de la Yeye",null,null],["La Casa de las Hilanderas",null,null]],"Molinaseca":[["Albergue Compostela",null,null],["Albergue Santa Marina","04-01","10-31"],["Albergue Señor Oso","03-20","12-17"],["Casa Morrosco",null,null],["Casa San Nicolas *",null,null],["Casa el Reloj *",null,null],["Hostal El Horno *",null,null],["Hostal El Palacio **",null,null],["Hotel Rural De Floriana Eventos S.l. ****",null,null],["Hotel Rural El Capricho de Josana - Molinaseca **",null,null],["Hotel Rural Molinareal *",null,null],["Hotel Rural Pajara Pinta **",null,null],["The Way Hostal *",null,null]],"Ponferrada":[["Albergue Alda Pilgrim Ponferrada",null,null],["Albergue Alea","04-01","11-30"],["Albergue Guiana",null,null],["Albergue El Templarín","04-01","10-31"],["Hostal Conde de Lemos *",null,null],["Hostal La Madrileña *",null,null],["Hostal Nirvana **",null,null],["Hostal Rabel *",null,null],["Hostal Rio Selmo **",null,null],["Hostal San Miguel *",null,null],["Hotel Ac Ponferrada ****",null,null],["Hotel Alda Centro Ponferrada ***",null,null],["Hotel Aroi Bierzo Plaza ***",null,null],["Hotel Aroi Ponferrada ****",null,null],["Hotel Ciudad de Ponferrada ****",null,null],["Hotel El Ancla **",null,null],["Hotel El Castillo ***",null,null],["Hotel Novo ***",null,null],["Hotel Ponferrada Plaza ***",null,null],["Hotel Rural Camino Médulas I **",null,null],["Hotel Temple Ponferrada ****",null,null],["Pensión Delicias",null,null],["Pensión Leonisa Macias",null,null],["Pensión San Antonio",null,null],["Pensión San Miguel Ii",null,null],["Pensión Valcarce",null,null]],"Camponaraya":[["Albergue La Medina",null,null],["Albergue Naraya","04-01","11-30"],["Hostal Camponaraya **",null,null],["Hotel Acrópolis ***",null,null],["La Senda Hostal Restaurante **",null,null]],"Cacabelos":[["Albergue-Hostal La Gallega","01-01","12-31"],["Albergue-Hostal Saint James Way",null,null],["Hostal Lamagrande Siglo Xix **",null,null],["Hostal Santa Maria **",null,null],["Hotel Miralrio Cacabelos ***",null,null],["Hotel Moncloa de San Lazaro **",null,null],["Hotel Villa de Cacabelos ***",null,null],["Pensión El Molino",null,null],["Pensión La Casita de Terobe",null,null]],"Villafranca del Bierzo":[["Albergue-Hospedería San Nicolás el Real",null,null],["Albergue-Hospedería Viña Femita","03-01","12-10"],["Albergue-Hostel El Campano","03-01","12-31"],["Albergue Leo","05-02","11-15"],["Venecia Hostel-Bed & Breakfast",null,null],["Albergue Ave Fénix",null,null],["Albergue de la Piedra","03-01","11-30"],["Casa Mendez **",null,null],["Hostal Burbia **",null,null],["Hostal El Cruce *",null,null],["Hostal La Puerta del Perdon *",null,null],["Hostal Tres Campanas **",null,null],["Hotel El Casino *",null,null],["Hotel Rural Finca Esencial ****",null,null],["Parador Villafranca del Bierzo ****",null,null],["Posada Las Doñas del Portazgo",null,null]],"Pereje":[["Casa Rural Pereje Garden",null,null]],"Trabadelo":[["Albergue Camino y Leyenda","03-04","10-31"],["Albergue Casa Susi","04-16","10-31"],["Albergue Crispeta","03-01","01-31"],["Albergue municipal de Trabadelo","03-27","11-10"],["Albergue parroquial de Trabadelo",null,null],["Hostal Nova Ruta **",null,null],["Hotel Rural Nova Ruta ***",null,null],["Pensión El Puente del Peregrino",null,null]],"La Portela de Valcarce":[["Albergue-Hostal El Peregrino","03-01","11-15"],["Albergue Vagabond Vieiras","E","10-25"],["Hotel Valcarce ***",null,null]],"Ambasmestas":[["Albergue Casa Cantadora","03-01","11-30"],["No Pasa Nada Albergue",null,null],["Hostal Camynos **",null,null]],"Vega de Valcarce":[["Albergue El Paso","04-07","11-30"],["Albergue-Pensión Fernández",null,null],["Hostal El Recanto *",null,null],["Hotel Rural Ambasmestas ***",null,null],["Pensión Las Rocas",null,null]],"Ruitelán":[["Albergue Pequeño Potala",null,null],["Casa Rural Mangata",null,null]],"Las Herrerías de Valcarce":[["Albergue Las Herrerías","04-01","11-14"],["Albergue-Pensión Casa Lixa","03-15","11-15"],["A Casa Do Ferreiro *",null,null],["Hotel Rural El Capricho de Josana ***",null,null],["Hotel Rural El Paraiso del Bierzo **",null,null]],"La Faba":[["Albergue El Rincón del Bierzo","04-15","11-15"]],"La Laguna de Castilla":[["Albergue La Escuela","03-01","11-30"]],"O Cebreiro":[["Casa O Cebreiro ***",null,null],["Pensión Casa Carolo *",null,null],["Habitaciones Frade",null,null],["Casa Rural Navarro",null,null],["Casa Antón",null,null],["Albergue Casa Campelo","E","11-05"],["Alberguería Frade",null,null]],"Liñares":[["Albergue Linar do Rei","03-01","11-30"],["Pensión Blablao",null,null]],"Fonfría":[["Albergue-Pensión A Reboleira","04-07","11-01"],["Alojamiento Casa Galego",null,null],["Casa Rural Núñez",null,null],["Pensión Casa Lucas",null,null]],"O Biduedo":[["Casa Rural Quiroga",null,null]],"Fillobal":[["Albergue O Solpor","04-01","10-31"]],"Triacastela":[["Hotel Alda Triacastela **",null,null],["Hostal Vilasante",null,null],["Pensión Lemos ***",null,null],["Pensión García",null,null],["Pensión Casa David",null,null],["Pensión Casa Simón",null,null],["Habitaciones A Casa de Pepe",null,null],["Casa Olga",null,null],["Albergue Aitzenea","04-01","10-31"],["Albergue Atrio","03-01","11-30"],["Albergue Berce do Camiño",null,null],["Albergue A Horta de Abel","04-01","10-31"],["Albergue-Pensión Complexo Xacobeo","02-01","12-21"],["Albergue Refugio del Oribio",null,null]],"A Balsa":[["Albergue Ecológico El Beso",null,null],["Alojamiento Casa de la Mama",null,null]],"Samos":[["Albergue Tras do Convento","04-01","12-15"],["Albergue Val de Samos","04-01","10-31"]],"Pintín de Arriba":[["Pensión Casa Cines **",null,null]],"Airexe":[["Pensión Casa da Cota *",null,null]],"Sarria":[["Hotel Alfonso IX ****",null,null],["Hotel Novoa *",null,null],["Hostal dpCristal **",null,null],["Pensión La Casona de Sarria **",null,null],["Pensión Los Blasones *",null,null],["Pensión Casa Matías",null,null],["Pensión Escalinata",null,null],["Pensión Rúa Peregrino",null,null],["Albergue Alma do Camiño","03-01","10-31"],["Albergue Barullo","03-01","10-31"],["Albergue Los Blasones","03-01","11-30"],["Albergue Casa Peltre","04-01","10-31"],["Albergue Credencial",null,null],["Albergue O Durmiñento","04-01","11-30"],["Albergue HR",null,null],["Albergue Internacional","03-01","10-31"],["Albergue Mayor","03-15","11-30"],["Albergue Monasterio de la Magdalena","04-01","10-15"],["Albergue Oasis","03-01","10-31"],["Albergue Obradoiro","04-01","10-31"],["Albergue-Pensión Don Álvaro","03-01","11-12"],["Albergue-Pensión Matias Locanda","04-01","10-31"],["Albergue-Pensión A Pedra","03-15","11-30"],["Albergue-Pensión Puente Ribeira","03-01","10-31"],["Albergue San Lázaro","E","10-31"],["Hostel Andaina","04-01","10-31"]],"Morgade":[["Albergue-Pensión Casa Morgade","04-01","11-07"]],"Ferreiros":[["Albergue Casa Cruceiro de Ferreiros","E","11-05"]],"A Pena":[["Hostel Km 100 Casa do Rego","03-15","10-31"]],"Marcadoiro":[["Albergue de Mercadoiro","03-01","12-15"]],"Vilachá":[["Albergue Los Andantes",null,null]],"Loio":[["Apartamentos Cruz de Pedra",null,null],["Hostal Mesón do Loyo **",null,null]],"Portomarín":[["Hotel Pousada de Portomarín ***",null,null],["Hotel Ferramenteiro **",null,null],["Hotel Vistalegre **",null,null],["Hotel Villajardín *",null,null],["Hostal Casa do Maestro ***",null,null],["Casa Ribeira Sacra",null,null],["Pensión Pérez",null,null],["Pensión Mar *",null,null],["Albergue El Caminante","04-01","10-31"],["Albergue Casa Cruz","03-01","10-31"],["Albergue Casa do Marabillas","04-01","10-31"],["Albergue Ferramenteiro","E","10-31"],["Albergue Folgueira",null,null],["Albergue Huellas","04-01","11-30"],["Albergue Novo Porto","03-01","11-30"],["Albergue Pasiño a Pasiño",null,null],["Albergue-Pensión Aqua Portomarín","E","11-30"],["Albergue-Pensión Casona da Ponte",null,null],["Albergue-Pensión Gonzar","E","10-31"],["Albergue-Pensión Manuel",null,null],["Albergue-Pensión Pons Minea",null,null],["Albergue-Pensión PortoSantiago",null,null],["Albergue-Pensión Ultreia",null,null]],"Gonzar":[["Albergue-Hostería de Gonzar","E","10-25"]],"Castromaior":[["Albergue Ortiz","03-01","11-30"],["Casa Perdigueira",null,null],["Pensión Casa Maruja",null,null]],"Vendas de Narón":[["Albergue Casa Molar","03-01","11-30"],["Albergue-Pensión O Cruceiro","03-01","11-30"]],"Lestedo":[["Casa Rectoral de Lestedo",null,null]],"Palas de Rei":[["Hotel Alda Palas de Rei ***",null,null],["Hotel Casa Benilde **",null,null],["Hotel Trina 20 **",null,null],["Hotel Mica *",null,null],["Pensión Palas *",null,null],["Pensión Casa Curro",null,null],["Pensión O Castelo",null,null],["Pensión San Marcos",null,null],["Albergue Buen Camino","03-01","10-31"],["Albergue A Casiña di Marcello",null,null],["Albergue Castro","03-01","11-30"],["Albergue Freixo","03-01","10-31"],["Albergue Mesón de Benito","03-15","11-30"],["Albergue Outeiro","03-01","10-31"],["Albergue-Pensión Arenas Palas",null,null],["Albergue-Pensión Zendoira","03-01","12-03"],["Albergue San Marcos","E","12-08"],["Albergue Valín Lama",null,null]],"A Ponte Campaña":[["Albergue Casa Domingo","05-01","10-31"]],"O Coto":[["Hotel Los Dos Alemanes *",null,null],["Hostal Rural Casa de los Somoza **",null,null]],"Furelos":[["Casa Carlán",null,null],["Casa Saleta",null,null],["Pensión Rural Casa Adro ***",null,null]],"Melide":[["Hotel Lux Melide ***",null,null],["Hotel Xaneiro *",null,null],["Hotel Carlos 96 *",null,null],["Pensión Esquina **",null,null],["Pensión Pereiro **","03-15","11-30"],["Urban Pensión ***",null,null],["Pensión Praza das Coles ***",null,null],["B&B A Lúa do Camiño",null,null],["Albergue Alfonso II El Casto","04-01","12-20"],["Albergue O Apalpador","04-01","11-30"],["Albergue Arraigos",null,null],["Albergue O Candil","03-15","10-15"],["Albergue O Cruceiro","04-01","10-31"],["Albergue Ezequiel",null,null],["Albergue Melide","02-05","11-30"],["Albergue Montoto","E","10-31"],["Albergue Pereiro","03-15","11-30"],["Albergue San Antón","03-01","10-31"]],"Boente de Abaixo":[["Albergue El Alemán","04-01","10-30"],["Albergue-Pensión Boente","03-01","10-31"]],"A Fraga Alta":[["Albergue Santiago","03-01","11-30"],["Apartamentos La Calleja",null,null]],"A Portela":[["Casa Rural Garea",null,null],["Casa Rural Milia",null,null]],"Ribadiso":[["Albergue Milpés","03-01","10-31"],["Albergue Miraiso",null,null],["Albergue-Pensión Los Caminantes I","03-01","11-30"]],"Arzúa":[["1930 Boutique Hotel ***",null,null],["Hotel Arzúa **",null,null],["Hotel La Puerta de Arzúa",null,null],["Pensión Casa Teodora **",null,null],["Pensión Domus Gallery **",null,null],["Pensión Casa Frade *",null,null],["Pensión Arcano *",null,null],["Pensión Luis",null,null],["Albergue Amodiño","03-01","11-15"],["Albergue Los Caminantes II","03-01","11-30"],["Albergue de Camino","03-01","11-30"],["Albergue A Conda - Pensión Vilariño Moscoso","04-01","10-30"],["Albergue Cruce de Caminos",null,null],["Albergue Don Quijote","03-01","11-30"],["Albergue-Pensión Cima do Lugar","03-01","12-31"],["Albergue del Peregrino","03-01","10-31"],["Albergue San Francisco","02-01","12-10"],["Albergue Santiago Apóstol",null,null],["Albergue O Santo","03-01","11-30"],["Albergue de Selmo","E","10-31"],["Albergue Los Tres Abetos",null,null],["Albergue Ultreia","03-01","10-31"],["Albergue Vía Láctea",null,null],["CH Arzúa Pilgrim Hostel",null,null],["Hostel Cruce de Caminos Arzúa",null,null]],"A Calle de Ferreiros":[["Albergue A Ponte de Ferreiros","03-16","11-30"],["Hotel Rural A Casa do Hórreo",null,null]],"A Salceda":[["Albergue La Corona","03-01","10-31"],["Albergue-Hotel Rural Salceda",null,null],["Albergue-Pensión Alborada","04-14","10-31"]],"A Brea":[["Pensión Mar de Frisia **",null,null]],"O Empalme":[["Albergue Andaina","02-01","10-31"],["Hotel O Pozo *",null,null]],"Santa Irene":[["Albergue Santa Irene",null,null]],"A Rúa":[["Albergue Espíritu Xacobeo","04-01","10-31"],["Alojamientos Rurales O Acivro",null,null],["Camping O Pedrouzo Pilgrim Camp",null,null],["Pensión Granja del Peregrino",null,null]],"O Pedrouzo":[["Pensión Platas **",null,null],["Pensión Maribel **",null,null],["Pensión Pedrouzo **",null,null],["Pensión O Muíño *",null,null],["Pensión Arca",null,null],["Pensión Compás",null,null],["Pensión Una Estrella Dorada",null,null],["Pensión A Solaina",null,null],["Albergue Cruceiro de Pedrouzo","03-01","11-15"],["Albergue Edreira","03-01","10-31"],["Albergue Mirador de Pedrouzo","03-15","11-15"],["Albergue Otero","03-15","11-30"],["Albergue-Pensión O Burgo","03-01","11-30"],["Albergue Rem","03-01","10-31"],["Albergue O Trisquel","03-01","10-31"]],"A Lavacolla":[["Albergue Lavacolla","03-01","12-22"],["Hostal A Concha",null,null],["Hotel Garcas *",null,null],["Hotel Ruta Jacobea ***",null,null]],"Vilamaior":[["Albergue O Fervello","05-01","09-30"],["Apartamentos Casa de Amancio",null,null]],"San Marcos":[["Hotel Akelarre *",null,null]],"Santiago de Compostela":[["Parador de Santiago - Hostal Reis Católicos *****",null,null],["Hotel Monumento San Francisco ****",null,null],["Hotel Virxe da Cerca ****",null,null],["Hotel Praza Quintana ***",null,null],["Hotel Nest Style Santiago ***",null,null],["Hotel Universal **",null,null],["Hotel Alameda Rooms Santiago **",null,null],["Hotel San Lázaro *",null,null],["Hospedería San Martín Pinario",null,null],["Hospedería de San Paio de Antealtares",null,null],["Hostal Mafer **",null,null],["Pensión Residencia Fornos ***",null,null],["Hospedaje Ramos *",null,null],["Pensión Paz de Agra *",null,null],["Pensión Casa Douro",null,null],["Albergue Alda O Fogar de Teodomiro",null,null],["Albergue Azabache","02-01","10-31"],["Albergue La Credencial","03-01","11-28"],["Albergue Dream in Santiago","03-01","10-31"],["Albergue La Estación","03-26","10-31"],["Albergue La Estrella de Santiago","03-01","12-31"],["Albergue A Fonte de Compostela","03-01","09-30"],["Albergue The Last Stamp","03-01","12-14"],["Albergue Linares",null,null],["Albergue Mundoalbergue",null,null],["Albergue parroquial Fin del Camino","E","10-15"],["Albergue Porta Real","04-01","10-31"],["Albergue Santiago Km.0","03-01","12-10"],["Albergue Santos","03-01","11-30"],["Albergue SCQ","03-15","11-08"],["Albergue Seminario Menor",null,null],["Blanco Albergue","03-01","12-31"],["Hostel SP 55",null,null],["Loop INN Hostel Santiago de Compostela",null,null],["Meiga Backpackers Hostel","03-01","10-31"],["Albergue SIXTOS no Caminho","03-01","11-15"]],"Cizur Menor":[["Albergue de la Orden de Malta","05-01","10-31"]],"Mañeru":[["Albergue El Cantero","04-01","10-31"]],"Zabaldika":[["Albergue Parroquial de Zabaldika (donativo, no bookings)","04-21","10-15"]],"Lintzoain":[["Posada El Camino (casa rural)",null,null],["Posada el Camino",null,null]],"Akerreta":[["Hotel Akerreta",null,null]],"Tosantos":[["Albergue Parroquial San Francisco de Asís (donativo)","03-01","11-30"]],"Villarente":[["Albergue San Pelayo",null,null],["El Delfín Verde (rooms)",null,null],["Hostal El Delfin Verde *",null,null]],"Hospital da Condesa":[["Albergue de peregrinos de Hospital da Condesa (Xunta)",null,null]],"Ribadiso de Abaixo":[["Albergue de peregrinos de Ribadiso (Xunta)",null,null],["Albergue Los Caminantes","03-01","11-30"],["Albergue Miraiso",null,null]],"Ribadiso de Arriba":[["Albergue Milpés","04-01","10-31"]],"Ligonde":[["Albergue Fuente del Peregrino (donativo, 7 beds)",null,null]],"A Eirexe de Ligonde":[["Albergue de peregrinos de Airexe (Xunta)",null,null],["Pensión Eirexe",null,null],["Pensión Casa da Cota",null,null]],"Casanova":[["Albergue de Mato-Casanova (Xunta)",null,null]],"Villalbilla de Burgos":[["Pensión Tomasa (600 m off the Camino)",null,null],["Hostal La Buena Villa *",null,null],["La Posada del Duque **",null,null],["Pensión Tomasa",null,null]],"O Muíño de Marzán":[["Casa Albergue Molino de Marzán",null,null]],"A Peroxa":[["Albergue-Pensión Camiño das Ocas (850 m off the Camino)",null,null]],"A Taberna Vella":[["Albergue Taberna Vella",null,null]],"A Pallota":[["La Pallota de San Cristóbal (rooms)",null,null]],"A Granxa de San Lázaro":[["Residencia de peregrinos San Lázaro (Xunta)",null,null],["Hotel San Lázaro *",null,null]],"Villalval":[["Casa Rural La Serrezuela",null,null]]},"updn":[[0,0],[80,0],[320,0],[650,0],[1300,530],[1310,590],[1360,660],[1460,850],[1490,890],[1620,1260],[1670,1310],[1680,1340],[1700,1390],[1720,1430],[1750,1480],[1750,1490],[1810,1530],[1870,1580],[2070,1620],[2210,1890],[2220,1970],[2240,2000],[2260,2090],[2400,2110],[2450,2150],[2540,2250],[2600,2330],[2640,2380],[2830,2430],[2940,2460],[3010,2720],[3070,2760],[3080,2780],[3270,2980],[3370,3150],[3580,3240],[3710,3260],[3800,3460],[3910,3530],[4150,3590],[4180,3710],[4310,3750],[4390,3820],[4420,3820],[4470,3840],[4510,3890],[4550,3940],[4640,3980],[4680,3990],[4710,3990],[4800,4020],[5060,4230],[5090,4290],[5090,4310],[5230,4450],[5230,4470],[5240,4500],[5280,4580],[5310,4650],[5330,4670],[5340,4680],[5460,4810],[5630,4920],[5650,5010],[5680,5040],[5870,5270],[5870,5270],[5940,5330],[5970,5360],[5980,5370],[6020,5400],[6050,5420],[6110,5450],[6230,5540],[6300,5600],[6340,5630],[6360,5670],[6380,5700],[6440,5780],[6530,5850],[6590,5880],[6660,6010],[6670,6040],[6710,6080],[6710,6080],[6770,6090],[6870,6200],[6880,6220],[6970,6230],[7020,6300],[7090,6370],[7100,6400],[7120,6460],[7320,6620],[7360,6660],[7540,6690],[7700,6720],[7990,6740],[8170,7200],[8180,7410],[8190,7780],[8270,7910],[8330,8010],[8400,8090],[8560,8220],[8620,8260],[8700,8290],[8730,8300],[8740,8300],[8780,8310],[8810,8330],[8840,8330],[9050,8340],[9290,8350],[9480,8360],[9540,8470],[9590,8540],[9630,8550],[9730,8610],[9730,8680],[9740,8910],[9750,9240],[9810,9270],[10020,9520],[10020,9530],[10030,9650],[10030,9720],[10070,9800],[10270,9850],[10320,9880],[10400,9910],[10420,9930],[10420,9950],[10440,10040],[10460,10190],[10460,10220],[10490,10300],[10710,10340],[10780,10350],[10870,10360],[10910,10370],[10930,10460],[10940,10490],[10970,10540],[10970,10550],[11050,10670],[11070,10780],[11070,10800],[11130,10820],[11190,10880],[11220,10960],[11270,10990],[11320,11070],[11320,11080],[11390,11150],[11390,11170],[11430,11180],[11430,11280],[11470,11290],[11510,11290],[11510,11320],[11580,11370],[11620,11390],[11640,11460],[11640,11460],[11700,11510],[11750,11550],[11750,11550],[11750,11550],[11790,11550],[11800,11590],[11800,11610],[11800,11690],[11830,11710],[11910,11780],[11990,11840],[12000,11860],[12000,11870],[12000,11870],[12050,11870],[12080,11870],[12100,11910],[12110,11960],[12110,11980],[12130,12030]],"ride":[0,1.1,5.1,7.5,27.6,30.3,33.8,38.900000000000006,40.8,49,52.10000000000001,54.10000000000001,57.7,60.9,64.6,65.1,69.69999999999999,74.4,80.5,89.1,91.9,93.4,96.4,100.9,103.69999999999999,109.29999999999998,114.1,118,125.1,126.9,139.3,145.8,146.8,157.2,166.9,181.20000000000002,187.9,197.3,202.9,212.1,218,224.5,228.5,230.20000000000002,232.1,235.5,240,245.1,246.9,248.5,252,263.90000000000003,267.50000000000006,270.00000000000006,274.70000000000005,276.20000000000005,278.3,289.70000000000005,297.00000000000006,300.90000000000003,302.70000000000005,310.00000000000006,320.90000000000003,326.70000000000005,329.90000000000003,340.40000000000003,340.90000000000003,349.00000000000006,354.6,358.1,363.6,367.70000000000005,373.40000000000003,390.3,396.40000000000003,399.70000000000005,403.00000000000006,405.40000000000003,412.6,425.90000000000003,432.80000000000007,446.20000000000005,451.80000000000007,458.00000000000006,458.30000000000007,462.40000000000003,470.20000000000005,474.30000000000007,477.90000000000003,482.20000000000005,491.50000000000006,495.6000000000001,502.00000000000006,518.5,523.1,531.7,538.7,543.9,558.1999999999999,561.1999999999999,569.0999999999999,576.8,586.4,592.4999999999999,599.9999999999999,604.6999999999999,609.5999999999999,613.1999999999999,614.4,615.9,618.1999999999999,619.4999999999999,622.9,625.1999999999999,628.8,631.6999999999999,634.1999999999999,636.4999999999999,640.4,642.6999999999999,645.6999999999999,649.4,651.4999999999999,659.5,660.1999999999999,661.6999999999999,662.9,667.1999999999999,672.1999999999999,674.3,678.9,679.9999999999999,681.0999999999999,683.6999999999999,686.8,687.8,689.4,696.9999999999999,698.4,700.8,702.1999999999999,705.3,706.4,708.4,709.0999999999999,714.1999999999999,717.9,718.4999999999999,719.5999999999999,722.4999999999999,726.9999999999999,728.5999999999999,733.5999999999999,734.3,736.4999999999999,737.1999999999999,738.0999999999999,739.5999999999999,740.4,742.6999999999999,743.3,746.0999999999999,747.6999999999999,750.4999999999999,750.4999999999999,753.8,756.1999999999999,756.1999999999999,756.5999999999999,757.9,758.8,759.1999999999999,760.5999999999999,761.9999999999999,765.5999999999999,770.3,770.6999999999999,770.9999999999999,771.4,772.4,773.1999999999999,776.1999999999999,777.1999999999999,777.4999999999999,781.4],"V":{"km":23.6,"vk":11.7,"up":1110,"dn":330,"pr":[191,196,197,194,173,180,194,198,203,212,227,252,282,257,253,290,270,285,286,306,316,287,251,263,269,288,312,316,316,347,385,413,423,423,414,442,464,453,450,473,494,501,523,558,584,593,603,634,649,700,769,826,887,929,987,1023,1046,1036,993,977,955]},"vroad":{"km":27.6,"vk":11.7},"winter":[["2027-01-01",true],["2027-01-15",true],["2027-02-01",true],["2027-02-15",true],["2027-03-01",true],["2027-03-15",true],["2027-04-01",false],["2027-04-15",false],["2027-05-01",false],["2027-05-15",false],["2027-06-01",false],["2027-06-15",false],["2027-07-01",false],["2027-07-15",false],["2027-08-01",false],["2027-08-15",false],["2027-09-01",false],["2027-09-15",false],["2027-10-01",false],["2027-10-15",false],["2027-11-01",true],["2027-11-15",true],["2027-12-01",true],["2027-12-15",true]],"towns":[["Saint-Jean-Pied-de-Port",43.16295,-1.23805,0],["Orisson",43.10878,-1.23926,7.5],["Roncesvalles",43.00917,-1.32017,24.2],["Zubiri",42.93058,-1.50432,45.6],["Larrasoaña",42.90192,-1.5419,50.7],["Pamplona",42.81569,-1.65224,66],["Puente la Reina",42.672,-1.815,89.9],["Cirauqui",42.67568,-1.89097,97.2],["Estella",42.66261,-2.02202,111.5],["Los Arcos",42.56974,-2.19231,132.8],["Viana",42.51547,-2.37134,150.7],["Logroño",42.465,-2.4456,160.4],["Navarrete",42.42897,-2.56162,172.8],["Nájera",42.41674,-2.73369,188.9],["Azofra",42.42346,-2.80141,194.5],["Santo Domingo de la Calzada",42.44067,-2.95364,209.6],["Belorado",42.4203,-3.1906,231.6],["Villafranca Montes de Oca",42.38838,-3.30861,243.6],["San Juan de Ortega",42.37527,-3.43625,255.5],["Agés",42.36992,-3.47924,259.1],["Atapuerca",42.37682,-3.50735,261.6],["Burgos",42.3405,-3.7046,281.3],["Hornillos del Camino",42.33854,-3.92595,301.6],["Hontanas",42.3126,-4.04448,312.5],["Castrojeriz",42.28837,-4.14064,321.5],["Boadilla del Camino",42.25778,-4.34729,340.6],["Frómista",42.26769,-4.4055,346.2],["Carrión de los Condes",42.33854,-4.60171,365],["Terradillos de los Templarios",42.36299,-4.89062,391.3],["Moratinos",42.36052,-4.92665,394.6],["Sahagún",42.3719,-5.03131,404.2],["Bercianos del Real Camino",42.38768,-5.1452,414.9],["El Burgo Ranero",42.42229,-5.21867,421.8],["Reliegos",42.47491,-5.35481,435.2],["Mansilla de las Mulas",42.4991,-5.41692,440.8],["León",42.59345,-5.56164,459.2],["Villadangos del Páramo",42.51729,-5.7668,480.5],["Hospital de Órbigo",42.46359,-5.88191,491],["Astorga",42.4554,-6.05292,507.5],["Rabanal del Camino",42.48169,-6.28427,527.7],["El Acebo",42.49918,-6.45805,544.5],["Molinaseca",42.5383,-6.5194,552.4],["Ponferrada",42.545,-6.5932,560.1],["Cacabelos",42.59904,-6.72562,575.8],["Villafranca del Bierzo",42.6066,-6.8107,583.3],["Trabadelo",42.64959,-6.88165,592.9],["O Cebreiro",42.7079,-7.043,611.1],["Triacastela",42.7558,-7.24,631.7],["Sarria",42.7808,-7.414,649.5],["Portomarín",42.8075,-7.6158,671.7],["Palas de Rei",42.8733,-7.8686,696.5],["Melide",42.914,-8.015,710.9],["Ribadiso",42.93062,-8.13139,721.9],["Arzúa",42.92375,-8.15282,725],["O Pedrouzo",42.90468,-8.36242,744.3],["Santiago de Compostela",42.8806,-8.5446,763.7]],"privn":{"Saint-Jean-Pied-de-Port":6,"Roncesvalles":4,"Zubiri":6,"Pamplona":63,"Puente la Reina":10,"Estella":21,"Los Arcos":10,"Logroño":15,"Nájera":9,"Santo Domingo de la Calzada":13,"Belorado":13,"Agés":2,"Atapuerca":9,"Burgos":74,"Hornillos del Camino":5,"Hontanas":5,"Castrojeriz":19,"Boadilla del Camino":1,"Frómista":8,"Villalcázar de Sirga":6,"Carrión de los Condes":9,"Terradillos de los Templarios":1,"Moratinos":3,"Sahagún":10,"Bercianos del Real Camino":4,"Reliegos":5,"Mansilla de las Mulas":5,"León":73,"Villadangos del Páramo":5,"Hospital de Órbigo":10,"Astorga":16,"Rabanal del Camino":12,"El Acebo":4,"Molinaseca":12,"Ponferrada":22,"Cacabelos":10,"Villafranca del Bierzo":14,"Trabadelo":3,"O Cebreiro":6,"Triacastela":12,"Samos":5,"Sarria":13,"Portomarín":13,"Palas de Rei":9,"Melide":9,"Arzúa":10,"O Pedrouzo":11,"Santiago de Compostela":18,"Orisson":2,"Villafranca Montes de Oca":1},"source":"oncamino.app live map, planner2 1.36.369","road":[0,1.073053,5.060458,6.67417,27.019845,29.553416,34.198874,39.679703,41.412694,53.380856,56.172119,58.055613,61.211754,64.445838,69.658875,69.847834,74.806757,79.418536,86.125306,92.628423,95.118105,95.692815,98.926826,103.739107,106.291259,111.842227,115.99458,120.783608,127.842403,130.381695,141.075076,147.505732,147.75693,159.780607,172.052323,190.585936,199.870114,209.838869,220.716738,229.861238,234.755033,240.368872,245.388684,247.402724,248.407781,251.236693,256.3909,261.211286,262.547562,263.67507,267.339425,279.603798,283.721409,284.252082,291.198995,291.198995,296.040229,303.643933,312.056849,315.681761,316.021917,332.185711,358.665416,364.43939,367.808504,381.710606,381.710606,394.01608,400.595279,404.277045,409.934145,412.894592,419.477696,435.038164,442.993813,445.657753,449.149879,451.402178,458.358985,468.898801,476.201346,489.250625,495.276884,501.709069,501.709069,505.502028,512.673748,516.700326,521.004208,524.820189,533.511594,537.89634,545.451725,561.36098,566.585432,575.480118,582.489793,587.716036,600.423007,603.521302,609.992011,617.167489,625.660281,631.225129,639.847248,644.667034,648.887013,652.415499,653.722186,654.746511,657.336693,657.737848,662.987589,664.6701,672.174346,675.445387,679.365913,681.594569,684.605717,686.4451,691.327147,695.233232,697.287796,711.088864,711.088864,713.845205,713.845205,716.857826,722.103173,724.052815,728.079245,728.748199,729.913296,732.200139,736.020393,736.757463,739.020088,746.446098,747.692889,749.704516,751.17634,753.685688,757.870976,759.136158,759.136158,767.058196,771.337418,771.784787,772.895843,774.992285,780.487791,781.959376,789.512993,789.512993,791.951408,792.75097,793.093578,796.800658,797.164559,799.302421,800.225656,802.967272,804.285136,808.71968,808.71968,815.899781,816.802335,816.802335,816.802335,818.315314,818.641768,818.957695,822.253942,822.646091,825.443357,831.740553,831.740553,831.957418,832.313578,833.172202,833.814805,836.62482,837.221185,837.380382,842.409469],"roadSource":"live planner roadAt() per place (planner2 OCP2_ROADAT), Dec 11 2026"}};Object.keys(M.plan).forEach(function(k){E[k]=M.plan[k];});E.notes=M.notes.notes;
E.route=E.Route(E.data);window.OCEngine=E;})();
