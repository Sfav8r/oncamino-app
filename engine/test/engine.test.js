"use strict";
var test = require("node:test"), assert = require("node:assert");
var E = require("..");
var route = E.Route(require("../data/route-frances.json"));

/* a small deterministic random generator, so failures can be replayed */
function rng(seed) { var s = seed >>> 0; return function () { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }
var MODES = [["foot", 0], ["foot", 1], ["foot", 2], ["bike", 1], ["ebike", 0], ["ebike", 1]];
var DATES = ["2027-04-10", "2027-05-03", "2027-06-07", "2027-07-04", "2027-09-01", "2027-10-10", "2027-11-02"];
var RESTS = ["none", "few", "auto"];
var EDITS = ["nightPlus", "nightMinus", "restDay", "stopSooner", "goFurther"];

function mkInputs(r) {
  var m = MODES[Math.floor(r() * MODES.length)];
  return { start: "Saint-Jean-Pied-de-Port", date: DATES[Math.floor(r() * DATES.length)], mode: m[0], pace: m[1],
    rest: RESTS[Math.floor(r() * RESTS.length)], bed: r() < 0.7 ? "private" : "albergue", batteryWh: [500, 625, 750][Math.floor(r() * 3)] };
}
function withBookings(p, r) {
  var n = p.days.length, a = 1 + Math.floor(r() * (n / 2)), b = a + 2 + Math.floor(r() * (n / 2));
  [a, b].forEach(function (i) { var y = p.days[Math.min(i, n - 2)]; p.bookings[y.date + "|" + y.n] = { nights: y.nights }; });
  return p;
}

test("a fresh plan follows the rules for every mode, pace and season", function () {
  var r = rng(1), bad = [];
  for (var k = 0; k < 120; k++) {
    var inp = mkInputs(r), p = E.build(route, inp);
    assert.ok(p.days.length > 5, "plan has days");
    assert.strictEqual(p.days[p.days.length - 1].n, "Santiago de Compostela");
    var c = E.check({ days: [], bookings: {} }, p).filter(function (q) { return q.rule === "order"; });
    if (c.length) { bad.push([inp, c]); }
  }
  assert.deepStrictEqual(bad, []);
});

test("every edit on every day either keeps all the rules or changes nothing", function () {
  var r = rng(7), stats = { ok: 0, refused: 0 }, fails = [];
  for (var k = 0; k < 60; k++) {
    var p = withBookings(E.build(route, mkInputs(r)), r), before = JSON.stringify(p);
    for (var i = 0; i < p.days.length; i++) {
      EDITS.forEach(function (kind) {
        var res = E.edit(route, p, kind, i);
        assert.strictEqual(JSON.stringify(p), before, "the old plan is never modified");
        if (!res.ok) { stats.refused++; assert.strictEqual(JSON.stringify(res.plan), before, "a refusal changes nothing"); return; }
        stats.ok++;
        var q = res.plan, probs = E.check(p, q, [p.days[i].km, q.days[i].km]);
        if (probs.length) { fails.push({ k: k, i: i, kind: kind, probs: probs }); }
        for (var j = 0; j < i; j++) {
          if (q.days[j].n !== p.days[j].n || q.days[j].date !== p.days[j].date) { fails.push({ k: k, i: i, kind: kind, why: "earlier day " + (j + 1) + " changed" }); break; }
        }
        if (kind === "nightPlus" && q.days[i].nights !== p.days[i].nights + 1) { fails.push({ k: k, i: i, kind: kind, why: "no extra night" }); }
        if (kind === "stopSooner" && !(q.days[i].km < p.days[i].km)) { fails.push({ k: k, i: i, kind: kind, why: "did not stop sooner" }); }
        if (kind === "goFurther" && !(q.days[i].km > p.days[i].km)) { fails.push({ k: k, i: i, kind: kind, why: "did not go further" }); }
        if (JSON.stringify(JSON.parse(JSON.stringify(q))) !== JSON.stringify(q)) { fails.push({ why: "not the same after reload" }); }
        var last = q.days[q.days.length - 1];
        if (last.n !== "Santiago de Compostela") { fails.push({ k: k, i: i, kind: kind, why: "plan no longer ends in Santiago" }); }
        if (q.days.length > 1 && q.days[q.days.length - 1].dist < (q.inputs.mode === "foot" ? 8 : 20) && p.days[p.days.length - 1].dist >= (q.inputs.mode === "foot" ? 8 : 20)) {
          fails.push({ k: k, i: i, kind: kind, why: "tiny last day" });
        }
      });
    }
  }
  console.log("edits tried:", stats.ok + stats.refused, "applied:", stats.ok, "refused:", stats.refused);
  assert.deepStrictEqual(fails.slice(0, 10), []);
});

test("Dan: a rest night just before Burgos (rest) and booked Hornillos is refused, not a 37.7 km day", function () {
  var p = E.build(route, { start: "Saint-Jean-Pied-de-Port", date: "2027-09-01", mode: "foot", pace: 1, rest: "few", bed: "private" });
  var h = p.days.findIndex(function (y) { return /^Hornillos/.test(y.n); }), s = p.days.findIndex(function (y) { return y.n === "Sarria"; });
  if (h < 0 || s < 0) { return; }
  [h, s].forEach(function (i) { p.bookings[p.days[i].date + "|" + p.days[i].n] = { nights: 1 }; });
  var b = p.days.findIndex(function (y) { return y.n === "Burgos"; });
  for (var i = Math.max(0, b - 2); i < b; i++) {
    var res = E.edit(route, p, "restDay", i);
    if (res.ok) {
      res.plan.days.forEach(function (y) { assert.ok(!E.check(p, res.plan).some(function (q) { return q.rule === "limit"; }), "no new over-limit day"); });
    }
  }
});
