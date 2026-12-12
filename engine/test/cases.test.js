/* The testing team's open cases (doc section "Open cases for the engine", planner 1.36.369).
   Each test is named by its case ID. The engine builds its own plans, so a case checks the rule the
   bug broke across the same kind of plan, not the exact towns and km of the live site.
   Cases that need data the engine doesn't have yet (road km, charging, town pages) are listed as todo. */
"use strict";
var test = require("node:test"), assert = require("node:assert");
var E = require("..");
var route = E.Route(require("../data/route-frances.json"));
var SJ = "Saint-Jean-Pied-de-Port", SANT = "Santiago de Compostela";

function plan(o) {
  return E.build(route, Object.assign({ start: SJ, mode: "foot", pace: 1, rest: "none", bed: "private" }, o));
}
function book(p, i) { var y = p.days[i]; p.bookings[y.date + "|" + y.n] = { nights: y.nights }; return y; }
function bookNamed(p, re) { var i = p.days.findIndex(function (y) { return re.test(y.n); }); if (i >= 0) { book(p, i); } return i; }
function overDays(p) { return p.days.filter(function (y) { return E.overLimit(y, p.inputs, !!p.bookings[E.keyOf(y)]); }); }
function arrival(p) { return p.days[p.days.length - 1].date; }

/* plans like the testers' personas */
var LINDA = { mode: "ebike", pace: 0, date: "2027-10-01", batteryWh: 500 };
var DAN = { mode: "foot", pace: 1, date: "2027-09-01", rest: "few" };
var MARG = { mode: "foot", pace: 0, date: "2027-05-01" };
var RAF = { mode: "bike", pace: 2, date: "2027-06-06" };
var PERSONAS = [LINDA, DAN, MARG, RAF, { mode: "ebike", pace: 0, date: "2027-09-10", batteryWh: 500 }, { mode: "foot", pace: 1, date: "2027-09-20", rest: "auto" }];
function withTwoBookings(o) {
  var p = plan(o), n = p.days.length;
  book(p, Math.floor(n * 0.45)); book(p, Math.floor(n * 0.8));
  return p;
}

test("E1: changing the battery on a booked plan never builds a day over the battery", function () {
  [500, 750].forEach(function (w0) {
    var p = withTwoBookings(Object.assign({}, LINDA, { batteryWh: w0 }));
    [400, 500].forEach(function (w) {
      if (w >= w0) { return; }
      var r = E.settings(route, p, { batteryWh: w });
      if (r.ok) {
        assert.deepStrictEqual(overDays(r.plan).filter(function (y) { return E.canSplit(route, r.plan.inputs, y); }).map(function (y) { return y.n; }), [], "no day over the new battery that a stop could split");
        Object.keys(p.bookings).forEach(function (k) { assert.ok(r.plan.days.some(function (y) { return E.keyOf(y) === k; }), "booking " + k + " kept"); });
      } else {
        assert.strictEqual(r.plan, p, "refused: plan untouched");
        assert.ok(r.detail && "offer" in r.detail, "refusal says whether moving the booking would fit");
        if (r.detail.offer) {
          var r2 = E.settings(route, p, { batteryWh: w }, { move: { n: r.detail.offer.n, to: r.detail.offer.to } });
          assert.ok(r2.ok, "the offered move works");
        }
      }
    });
  });
});

test("E1: a battery change on a booked e-bike plan from Saint-Jean applies, or offers a booking move", function () {
  var p = plan(Object.assign({}, LINDA, { road: true })); book(p, 14);
  var r = E.settings(route, p, { batteryWh: 400 });
  assert.ok(r.ok || (r.detail && r.detail.offer), "applies, or offers a booking move: " + r.reason + " " + JSON.stringify(r.detail));
});

test("E1/E2: the same setting again changes nothing", function () {
  var p = withTwoBookings(LINDA);
  var r = E.settings(route, p, { batteryWh: 500 });
  assert.strictEqual(r.ok, false); assert.strictEqual(r.reason, "no change"); assert.strictEqual(r.plan, p);
});

test("E3/E6/E11/E19: a refusal that names a booking offers a move that works, or says truly none", function () {
  var bad = [];
  PERSONAS.forEach(function (o) {
    var p = withTwoBookings(o);
    for (var i = 0; i < p.days.length - 1; i++) {
      ["restDay", "stopSooner"].forEach(function (kind) {
        var r = E.edit(route, p, kind, i);
        if (r.ok || !r.detail || !("offer" in r.detail)) { return; }
        var of = r.detail.offer;
        if (of) {
          var r2 = E.edit(route, p, kind, i, null, { move: of });
          if (!r2.ok) { bad.push([o.mode, i, kind, "offer fails"]); return; }
          [].concat(of).forEach(function (m0) {
            if (!r2.message.bookingsMoved.some(function (m) { return m.n === m0.n && m.to === m0.to; })) { bad.push([o.mode, i, kind, "message misses the move of " + m0.n]); }
          });
        } else {
          /* "no move would be enough": prove it for 1-4 days later */
          for (var s = 1; s <= 4; s++) {
            var b = r.detail.booking, to = E.addDays(r.detail.date, s);
            if (E.edit(route, p, kind, i, null, { move: { n: b, to: to } }).ok) { bad.push([o.mode, i, kind, "said no move, but +" + s + " works"]); }
          }
        }
      });
    }
  });
  assert.deepStrictEqual(bad, []);
});

test("E4/E5/E22/E29: the message lists every day that changed, and nothing else", function () {
  var bad = [];
  PERSONAS.forEach(function (o) {
    var p = withTwoBookings(o);
    for (var i = 0; i < p.days.length; i++) {
      ["nightPlus", "restDay", "stopSooner", "goFurther", "nightMinus"].forEach(function (kind) {
        var r = E.edit(route, p, kind, i); if (!r.ok) { return; }
        var real = [], moved = [];
        r.plan.days.forEach(function (y, k) {
          var z = p.days.find(function (q) { return q.n === y.n && q.from === y.from && q.nights === y.nights; });
          if (!z) { real.push(k + 1); } else if (z.date !== y.date) { moved.push(k + 1); }
        });
        var said = r.message.changed.map(function (c) { return c.day; });
        if (JSON.stringify(said) !== JSON.stringify(real)) { bad.push([o.mode, i, kind, said, real]); }
        var saidMoved = []; r.message.shifts.forEach(function (s) { for (var d = s.from; d <= s.to; d++) { saidMoved.push(d); } });
        if (JSON.stringify(saidMoved) !== JSON.stringify(moved)) { bad.push([o.mode, i, kind, "moved days", saidMoved, moved]); }
        r.message.changed.forEach(function (c) { if (r.message.text.indexOf("Day " + c.day + " " + c.n) < 0) { bad.push([o.mode, i, kind, "text misses day " + c.day]); } });
      });
    }
  });
  assert.deepStrictEqual(bad.slice(0, 5), []);
});

test("E4: every day keeps one distance after any edit (no switch between road and path km)", function () {
  PERSONAS.forEach(function (o) {
    var p = withTwoBookings(o);
    for (var i = 0; i < p.days.length; i += 3) {
      var r = E.edit(route, p, "stopSooner", i); if (!r.ok) { continue; }
      r.plan.days.forEach(function (y) {
        var want = Math.round(route.dist(y.from, y.km, o.mode, o.road) * 10) / 10;
        assert.strictEqual(y.dist, want, y.n + " uses the plan's distance");
      });
    }
  });
});

test("E7: Stop sooner on a rest-night day keeps the rest night or says it's removed", function () {
  var p = plan(DAN), seen = 0;
  p.days.forEach(function (y, i) {
    if (!y.rest) { return; }
    var r = E.edit(route, p, "stopSooner", i); if (!r.ok) { return; }
    seen++;
    var restB = r.plan.days.filter(function (z) { return z.rest; }).length, restA = p.days.filter(function (z) { return z.rest; }).length;
    var stillThere = r.plan.days.some(function (z) { return z.n === y.n && z.rest; });
    if (restB < restA) { assert.ok(r.message.restRemoved.indexOf(y.n) >= 0, "message says the rest night in " + y.n + " is removed"); }
    else if (!stillThere) { assert.match(r.message.text, new RegExp("rest night in " + y.n + " is now in")); }
  });
  assert.ok(seen > 0, "at least one rest-night day tested");
});

test("E8/E16: one limit — every refusal 'over limit' is really over it, and no applied edit adds a day over it", function () {
  var bad = [];
  PERSONAS.forEach(function (o) {
    var p = withTwoBookings(o);
    for (var i = 0; i < p.days.length; i++) {
      ["goFurther", "restDay", "nightPlus", "stopSooner"].forEach(function (kind) {
        var r = E.edit(route, p, kind, i);
        if (!r.ok && r.reason === "over limit") {
          var dd = { dist: r.detail.dist, up: 0 };
          var y = r.plan.days[i], nx = route.byName[r.detail.n];
          var day = { dist: r.detail.dist, up: route.updn(y.from, nx.km)[0] };
          if (!E.overLimit(day, p.inputs, false) && !E.overLimit(day, p.inputs, true)) { bad.push([o.mode, i, kind, "refused but within limit", dd]); }
          if (r.detail.booking) { bad.push([o.mode, i, kind, "blamed the booking for its own long day"]); }
        }
        if (r.ok) {
          var oldKeys = {}; p.days.forEach(function (z) { oldKeys[z.from + ">" + z.km] = 1; });
          r.plan.days.forEach(function (z) {
            if (!oldKeys[z.from + ">" + z.km] && E.overLimit(z, p.inputs, !!r.plan.bookings[E.keyOf(z)])) { bad.push([o.mode, i, kind, "new day over limit", z.n, z.dist]); }
          });
        }
      });
    }
  });
  assert.deepStrictEqual(bad.slice(0, 5), []);
});

test("E9/E14: 'Keep my booked nights' re-plans only next to the moved booking, with no phantom long days", function () {
  var p = plan(DAN), h = bookNamed(p, /^Hornillos/), kS = route.kmOf("Sarria"), s = p.days.findIndex(function (y) { return y.km >= kS - 0.05; });
  book(p, s); /* Sarria, or the stop just past it when the plan doesn't stop there (pace-number limits, 11 Dec) */
  assert.ok(h > 0 && s > h);
  [1, -1].forEach(function (shift) {
    var q = JSON.parse(JSON.stringify(p)), y = q.days[s], k = E.keyOf(y);
    delete q.bookings[k]; q.bookings[E.addDays(y.date, shift) + "|" + y.n] = { nights: 1 };
    var r = E.fitBookings(route, q);
    assert.ok(r.ok, "fits Sarria " + (shift > 0 ? "a day later" : "a day earlier") + ": " + JSON.stringify(r.detail));
    for (var i = 0; i <= h; i++) { assert.strictEqual(r.plan.days[i].n, p.days[i].n, "days up to Hornillos untouched"); }
    assert.deepStrictEqual(overDays(r.plan).filter(function (z) { return !p.days.some(function (w) { return w.n === z.n && w.dist === z.dist; }); }), []);
    var restGone = p.days.filter(function (z) { return z.rest; }).filter(function (z) { return !r.plan.days.some(function (w) { return w.n === z.n && w.rest; }); });
    restGone.forEach(function (z) { assert.ok(r.message.restRemoved.indexOf(z.n) >= 0, "says the rest night in " + z.n + " was removed"); });
  });
});

test("E10: an early Stop sooner is never refused because of a day far away", function () {
  var p = plan(DAN); bookNamed(p, /^Hornillos/); bookNamed(p, /^Sarria$/);
  for (var i = 0; i < 6; i++) {
    var r = E.edit(route, p, "stopSooner", i);
    if (r.ok || !r.detail || !r.detail.problems) { continue; }
    var nb = p.days.findIndex(function (y, k) { return k > i && p.bookings[E.keyOf(y)]; });
    r.detail.problems.forEach(function (q) { if (q.day) { assert.ok(q.day - 1 <= nb + 1, "problem on day " + q.day + " is within the stretch it changed"); } });
  }
});

test("E12: 'later days move' only when the arrival really moves", function () {
  PERSONAS.forEach(function (o) {
    var p = withTwoBookings(o);
    for (var i = 0; i < p.days.length; i++) {
      var r = E.edit(route, p, "restDay", i); if (!r.ok) { continue; }
      var moved = arrival(r.plan) !== arrival(p);
      assert.strictEqual(/You now reach/.test(r.message.text), moved, "day " + (i + 1) + ": " + r.message.text);
      assert.strictEqual(/You still reach/.test(r.message.text), !moved);
    }
  });
});

test("E13: a day ending at a booked night may be a little over (bike +6%, walking +1 km), never on the battery", function () {
  var bike = { mode: "bike", pace: 2 }, foot = { mode: "foot", pace: 1 }, eb = { mode: "ebike", pace: 0, batteryWh: 500 };
  assert.strictEqual(E.overLimit({ dist: 100.5, up: 0 }, bike, true), false);
  assert.strictEqual(E.overLimit({ dist: 100.5, up: 0 }, bike, false), true);
  assert.strictEqual(E.overLimit({ dist: 22.9, up: 0 }, foot, true), false, "Moderate 22 km + 1 km into a booking (decision 11 Dec)");
  assert.strictEqual(E.overLimit({ dist: 22.9, up: 0 }, foot, false), true);
  assert.strictEqual(E.overLimit({ dist: 23.2, up: 0 }, foot, true), true);
  assert.strictEqual(E.overLimit({ dist: 70, up: 0 }, eb, true), true, "420 Wh is over 400 Wh, booked or not");
});

test("E15/E17: the same tap on the same plan always gives the same result (preview = result, any session)", function () {
  PERSONAS.forEach(function (o) {
    var p = withTwoBookings(o);
    for (var i = 0; i < p.days.length; i += 2) {
      ["restDay", "stopSooner", "goFurther"].forEach(function (kind) {
        var a = E.edit(route, p, kind, i), b = E.edit(route, JSON.parse(JSON.stringify(p)), kind, i);
        assert.strictEqual(JSON.stringify(a), JSON.stringify(b));
      });
    }
  });
});

test("E18: a day over the limit can always be split when a stop that fits exists", function () {
  var bad = [];
  PERSONAS.concat([MARG, { mode: "foot", pace: 0, date: "2027-10-04" }]).forEach(function (o) {
    var p = plan(o);
    p.days.forEach(function (y, i) {
      if (!E.overLimit(y, p.inputs, false)) { return; }
      var opts = E.stopOptions(route, p, i), r = E.edit(route, p, "stopSooner", i);
      if (opts.length && !r.ok) { bad.push([o.mode, i + 1, y.n, y.dist, r.reason, opts.map(function (q) { return q.n; })]); }
      if (r.ok && r.message.changed.some(function (c) { return E.overLimit({ dist: c.dist, up: 0 }, p.inputs, false) && c.n !== y.n; })) { bad.push([o.mode, i + 1, "split still over"]); }
    });
  });
  assert.deepStrictEqual(bad, []);
});

test("E20: Stop sooner on a day within pace never leaves a very short day", function () {
  PERSONAS.forEach(function (o) {
    var p = plan(o), minD = o.mode === "foot" ? 8 : 25;
    p.days.forEach(function (y, i) {
      if (E.overLimit(y, p.inputs, false)) { return; }
      var r = E.edit(route, p, "stopSooner", i); if (!r.ok) { return; }
      assert.ok(r.plan.days[i].dist >= minD, "Day " + (i + 1) + " " + r.plan.days[i].n + " " + r.plan.days[i].dist + " km");
    });
  });
});

test("E21: 'Stop in' choices name each town once", function () {
  PERSONAS.forEach(function (o) {
    var p = plan(o);
    p.days.forEach(function (y, i) {
      var names = E.stopOptions(route, p, i).map(function (q) { return q.n; });
      assert.strictEqual(new Set(names).size, names.length);
    });
  });
});

test("E23: a bike pace means something — Moderate refuses an 88 km day with 1,300 m of climbing", function () {
  var mod = { mode: "bike", pace: 1 };
  assert.strictEqual(E.overLimit({ dist: 87.7, up: 1300 }, mod, false), true);
  assert.strictEqual(E.overLimit({ dist: 69.8, up: 600 }, mod, false), false);
  assert.strictEqual(E.overLimit({ dist: 85.0, up: 900 }, mod, false), true);
});

test("E25/E31: an edit that changes nothing is refused with a reason, and a refusal has no message", function () {
  PERSONAS.forEach(function (o) {
    var p = withTwoBookings(o), before = JSON.stringify(p);
    for (var i = 0; i < p.days.length; i++) {
      ["goFurther", "stopSooner", "nightMinus", "restDay"].forEach(function (kind) {
        var r = E.edit(route, p, kind, i);
        if (r.ok) { assert.notStrictEqual(JSON.stringify(r.plan), before, "applied edits change the plan"); assert.ok(r.message.text.length > 0); }
        else { assert.ok(r.reason, "refusal has a reason"); assert.strictEqual(r.message, null, "refusal writes no 'your plan changed' message"); assert.strictEqual(JSON.stringify(r.plan), before); }
      });
    }
  });
});

test("E26: a fresh plan has no day over the limit when a stop in between would fix it", function () {
  var bad = [];
  PERSONAS.concat([{ mode: "foot", pace: 1, date: "2027-09-20", start: "Ponferrada", end: "Sarria" }]).forEach(function (o) {
    var p = plan(o);
    p.days.forEach(function (y, i) {
      if (E.overLimit(y, p.inputs, false) && E.canSplit(route, p.inputs, y) && E.stopOptions(route, p, i).length) { bad.push([o.mode, o.pace, i + 1, y.n, y.dist]); } /* canSplit: the Pyrenees day for Moderate+ walkers is allowed */
    });
  });
  assert.deepStrictEqual(bad, []);
});

test("E28: Stop sooner never creates a new day over the limit", function () {
  var p = plan({ mode: "foot", pace: 0, date: "2027-08-09", start: "Burgos", end: "León" });
  p.days.forEach(function (y, i) {
    var r = E.edit(route, p, "stopSooner", i); if (!r.ok) { return; }
    r.message.changed.forEach(function (c) {
      var z = r.plan.days[c.day - 1], was = p.days.find(function (w) { return w.n === z.n && w.from === z.from; });
      if (was) { return; } /* same day as before, only its date moved */
      assert.ok(!E.overLimit(z, p.inputs, false), "Day " + c.day + " " + z.n + " " + z.dist + " km");
    });
  });
});

var LIVE = require("./live/plans-1.36.369.json");

test("Saved plans: a plan saved by the live planner is taken over exactly (stops, km, dates)", function () {
  var F = LIVE.ebsaved, p = E.fromSaved(route, F.saved, true);
  assert.strictEqual(p.imported, "kept");
  var L = F.live.list.split(" | ").map(function (s) { var m = s.match(/^(.*) ([\d.]+)$/); return [m[1], +m[2]]; });
  assert.deepStrictEqual(p.days.map(function (y) { return [y.n, y.dist]; }), L);
  assert.strictEqual(p.days[p.days.length - 1].date, F.live.arrive);
  assert.strictEqual(p.days[0].date, F.saved.date);
});

test("E4 (road): one edit on a saved road plan keeps road km on every day, and days after the bookings stay", function () {
  var p = E.fromSaved(route, LIVE.ebsaved.saved, true);
  var ra = bookNamed(p, /^Rabanal/), mo = bookNamed(p, /^Morgade/);
  assert.ok(ra > 0 && mo > ra);
  for (var i = 0; i < ra; i++) {
    ["stopSooner", "restDay"].forEach(function (kind) {
      var r = E.edit(route, p, kind, i); if (!r.ok) { return; }
      r.plan.days.forEach(function (y) { assert.strictEqual(y.dist, route.dist(y.from, y.km, "ebike", true), y.n + " in road km"); });
      var k = r.plan.days.findIndex(function (y) { return /^Rabanal/.test(y.n); });
      assert.deepStrictEqual(r.plan.days.slice(k).map(function (y) { return y.n + y.date; }), p.days.slice(ra).map(function (y) { return y.n + y.date; }), "nothing after the booking changes");
    });
  }
});

test("E13 (road): a bike can reach a booked town a little over the limit", function () {
  var p = plan({ mode: "bike", pace: 2, date: "2027-06-06", road: true }), tried = 0, bad = [];
  p.days.forEach(function (y, i) {
    route.places.forEach(function (pl) {
      if (pl.km <= y.km || !p.days[i + 1] || pl.km >= p.days[i + 1].km + 60) { return; }
      var nd = { dist: route.dist(y.from, pl.km, "bike", true), up: route.updn(y.from, pl.km)[0] };
      if (!(E.overLimit(nd, p.inputs, false) && !E.overLimit(nd, p.inputs, true))) { return; }
      tried++;
      var q = JSON.parse(JSON.stringify(p)); q.bookings[y.date + "|" + pl.n] = { nights: 1 };
      var r = E.edit(route, q, "stopAt", i, pl.n);
      if (!r.ok && r.reason === "over limit") { bad.push([i + 1, pl.n, nd.dist]); }
    });
  });
  assert.ok(tried > 0, "found days a little over the limit to test");
  assert.deepStrictEqual(bad, []);
});

test("E24 (road): a road plan has no avoidable day over the pace, and Go further can be undone", function () {
  [1, 2].forEach(function (pace) {
    var p = plan({ mode: "bike", pace: pace, date: "2027-06-12", start: "Pamplona", end: "Burgos", road: true });
    p.days.forEach(function (y, i) { assert.ok(!(E.overLimit(y, p.inputs, false) && E.stopOptions(route, p, i).length), "Day " + (i + 1) + " " + y.n + " " + y.dist); });
    var r = E.edit(route, p, "goFurther", 0); if (!r.ok) { return; }
    var back = E.edit(route, r.plan, "stopAt", 0, p.days[0].n);
    assert.ok(back.ok, "Stop in " + p.days[0].n + " again: " + back.reason);
    assert.strictEqual(back.plan.days[0].n, p.days[0].n);
  });
});

test("E24/E26: fixDays re-splits a built plan's avoidable long days and leaves the rest as built", function () {
  var p = plan({ mode: "bike", pace: 1, date: "2027-06-12", start: "Pamplona", end: "Burgos", road: true });
  /* make a bad plan by merging two days into one long day */
  var q = JSON.parse(JSON.stringify(p)), k = q.days.findIndex(function (y, i) { return i > 0 && i < q.days.length - 1; });
  var a = q.days[k], b = q.days[k + 1], pl = route.placeAt(b.km);
  q.days.splice(k, 2, (function () { var z = JSON.parse(JSON.stringify(b)); z.from = a.from; z.date = a.date; z.dist = route.dist(a.from, b.km, "bike", true); z.up = route.updn(a.from, b.km, "bike")[0]; return z; })());
  for (var j = k + 1; j < q.days.length; j++) { q.days[j].date = E.addDays(q.days[j - 1].date, q.days[j - 1].nights); }
  var r = E.fixDays(route, q);
  assert.ok(r.ok, r.reason);
  r.plan.days.forEach(function (y) { assert.ok(!(E.overLimit(y, r.plan.inputs, false) && E.canSplit(route, r.plan.inputs, y)), y.n + " " + y.dist); });
  var ok2 = E.fixDays(route, p); assert.strictEqual(ok2.plan, p, "a plan that is fine is returned as is");
});

test("E30: bikes can stop in Valcarlos (11.7 km up the road), walkers never do; the two halves add up to the full day", function () {
  var kR = route.kmOf("Roncesvalles");
  ["bike", "ebike"].forEach(function (m) {
    [false, true].forEach(function (rd) {
      var a = route.dist(0, 0.2, m, rd), b = route.dist(0.2, kR, m, rd), w = route.dist(0, kR, m, rd);
      assert.strictEqual(Math.round((a + b) * 10) / 10, w);
      var u1 = route.updn(0, 0.2, m)[0], u2 = route.updn(0.2, kR, m)[0];
      assert.ok(Math.abs(u1 + u2 - route.data.V.up) <= 30, "climbs add up: " + u1 + " + " + u2);
    });
  });
  var p = plan({ mode: "ebike", pace: 0, date: "2027-04-15", batteryWh: 500, road: true });
  assert.strictEqual(p.days[0].n, "Valcarlos", "Roncesvalles (about 410 Wh) is over 400 Wh usable, so day 1 stops in Valcarlos");
  var w2 = plan({ mode: "foot", pace: 1, date: "2027-06-01" });
  assert.ok(!w2.days.some(function (y) { return y.n === "Valcarlos"; }));
});

/* Need charging or town data in the engine first (exported with the data move). */
["E27 e-bike charging stops",
 "E30 Valcarlos card and map battery", "E32 every stop has a Find a bed page", "E33 plan visible after reload (iPhone)",
 "D1–D7 one distance on plan, map and Find a bed", "T1–T9 plan text", "Data: Find a bed records"].forEach(function (t) { test.todo(t); });
