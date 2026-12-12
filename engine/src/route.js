/* OnCamino planner engine: route data and distances.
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
