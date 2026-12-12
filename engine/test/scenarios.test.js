/* The testing team's fixed scenarios (test/scenarios.json): the same plans the personas and stretch
   testers score in every full round. Each scenario is built, its bookings are placed on their exact
   nights, and then every edit is tried on every day. After each edit the general rules from the
   doc's handover section must hold:
     1. no day over the limit unless it was already that long and the edit didn't touch it
     2. every booked night is still a stop on its date
     3. rest nights are kept unless the message names the one removed
     4. the message matches the result (days listed = days changed; arrival and day count right)
     5. the plan is identical after a save/reload (JSON round trip), and the old plan is untouched (Undo)
     6. a button either changes the plan or refuses with a reason (no silent no-op)
     7. one distance: every day's km is the plan's one distance rule (road km with road riding on)
   Written by the testing chat; engine code is not changed here. */
"use strict";
var test = require("node:test"), assert = require("node:assert");
var E = require("..");
var route = E.Route(require("../data/route-frances.json"));
var S = require("./scenarios.json");
var EDITS = ["nightPlus", "nightMinus", "restDay", "stopSooner", "goFurther"];

function bookExact(p, bookings) {
  /* put each booking on its exact night; if the fresh plan doesn't stop there that night, ask the
     engine to plan around it ("Keep my booked nights") */
  var q = JSON.parse(JSON.stringify(p));
  bookings.forEach(function (b) {
    var date = b.date;
    if (!date) { var y = q.days.find(function (z) { return z.n === b.n; }); if (!y) { return; } date = y.date; }
    q.bookings[date + "|" + b.n] = { nights: 1 };
  });
  var missing = Object.keys(q.bookings).filter(function (k) { return !q.days.some(function (y) { return E.keyOf(y) === k; }); });
  if (!missing.length) { return { plan: q, how: "already on the plan" }; }
  var r = E.fitBookings(route, q);
  return r.ok ? { plan: r.plan, how: "fitBookings" } : { plan: null, how: "fitBookings refused", detail: r.detail || r.reason };
}

function rulesAfter(p, r, kind, i) {
  var bad = [], q = r.plan;
  /* 1, 2, 3 and day order: the engine's own check, with the edited stop exempt for rest nights */
  E.check(p, q, [p.days[i].km, q.days[i] ? q.days[i].km : -1]).forEach(function (pr) {
    if (pr.rule === "rest" && r.message.restRemoved.indexOf(pr.day) >= 0) { return; }
    bad.push(pr);
  });
  /* 3: a rest night that disappeared is named */
  p.days.filter(function (y) { return y.rest; }).forEach(function (y) {
    if (!q.days.some(function (z) { return z.n === y.n && z.rest; }) && r.message.restRemoved.indexOf(y.n) < 0 &&
        !/rest night in .* is now in/.test(r.message.text)) { bad.push({ rule: "rest not named", n: y.n }); }
  });
  /* 4: message = real diff, arrival and day count */
  var real = E.changedDays(p, q).map(function (c) { return c.day; }), said = r.message.changed.map(function (c) { return c.day; });
  if (JSON.stringify(real) !== JSON.stringify(said)) { bad.push({ rule: "message days", said: said, real: real }); }
  if (r.message.arrival.now !== q.days[q.days.length - 1].date) { bad.push({ rule: "message arrival" }); }
  if (r.message.days.now !== q.days.length) { bad.push({ rule: "message day count" }); }
  /* 5: reload */
  if (JSON.stringify(JSON.parse(JSON.stringify(q))) !== JSON.stringify(q)) { bad.push({ rule: "reload" }); }
  /* 7: one distance */
  q.days.forEach(function (y) {
    var want = Math.round(route.dist(y.from, y.km, q.inputs.mode, q.inputs.road) * 10) / 10;
    if (Math.abs(want - y.dist) > 0.05) { bad.push({ rule: "one distance", n: y.n, dist: y.dist, want: want }); }
  });
  return bad.map(function (b) { return Object.assign({ edit: kind, day: i + 1, at: p.days[i].n }, b); });
}

function sweep(p) {
  var before = JSON.stringify(p), bad = [], stats = { applied: 0, refused: 0 };
  for (var i = 0; i < p.days.length; i++) {
    EDITS.forEach(function (kind) {
      var r = E.edit(route, p, kind, i);
      if (JSON.stringify(p) !== before) { bad.push({ rule: "old plan changed (Undo)", edit: kind, day: i + 1 }); }
      if (!r.ok) {
        stats.refused++;
        /* 6: a refusal has a reason and changes nothing */
        if (!r.reason) { bad.push({ rule: "refusal without a reason", edit: kind, day: i + 1 }); }
        if (JSON.stringify(r.plan) !== before) { bad.push({ rule: "refusal changed the plan", edit: kind, day: i + 1 }); }
        return;
      }
      stats.applied++;
      if (JSON.stringify(r.plan.days) === JSON.stringify(p.days) && JSON.stringify(r.plan.bookings) === JSON.stringify(p.bookings)) {
        bad.push({ rule: "silent no-op", edit: kind, day: i + 1 });
      }
      bad = bad.concat(rulesAfter(p, r, kind, i));
    });
  }
  return { bad: bad, stats: stats };
}

S.personas.forEach(function (sc) {
  test(sc.id + " " + sc.name + ": fresh plan, bookings on their exact nights", function () {
    var p = E.build(route, sc.inputs);
    assert.strictEqual(p.days[p.days.length - 1].n, sc.inputs.end || "Santiago de Compostela");
    var b = bookExact(p, sc.bookings);
    assert.ok(b.plan, "the scenario's bookings can be planned around: " + JSON.stringify(b.detail));
    sc.bookings.forEach(function (bk) {
      if (!bk.date) { return; }
      assert.ok(b.plan.days.some(function (y) { return y.n === bk.n && y.date === bk.date; }), bk.n + " is a stop on " + bk.date);
    });
    assert.deepStrictEqual(E.check({ days: [], bookings: {} }, b.plan).filter(function (q) { return q.rule === "order" || q.rule === "booking"; }), []);
  });

  test(sc.id + " " + sc.name + ": every edit on every day keeps the rules (with bookings)", function () {
    var b = bookExact(E.build(route, sc.inputs), sc.bookings);
    if (!b.plan) { assert.fail("bookings could not be placed: " + JSON.stringify(b.detail)); }
    var res = sweep(b.plan);
    console.log(sc.id, "edits applied:", res.stats.applied, "refused:", res.stats.refused, "problems:", res.bad.length);
    assert.deepStrictEqual(res.bad.slice(0, 8), []);
  });
});

test("M4 Linda: battery 500 → 400 Wh with Rabanal booked never builds a day over the battery (E1, exact)", function () {
  var sc = S.personas.find(function (x) { return x.id === "M4"; });
  var b = bookExact(E.build(route, sc.inputs), sc.bookings);
  assert.ok(b.plan);
  var r = E.settings(route, b.plan, sc.settingsChange);
  if (r.ok) {
    var over = r.plan.days.filter(function (y) { return E.overLimit(y, r.plan.inputs, !!r.plan.bookings[E.keyOf(y)]); });
    assert.deepStrictEqual(over.map(function (y) { return y.n + " " + y.dist + " km"; }), []);
    Object.keys(b.plan.bookings).forEach(function (k) { assert.ok(r.plan.days.some(function (y) { return E.keyOf(y) === k; }), "booking " + k + " kept"); });
  } else {
    assert.strictEqual(r.plan, b.plan, "refused: plan untouched");
    assert.ok(r.detail && "offer" in r.detail, "the refusal says whether moving Rabanal would make it fit");
  }
});

test("M2 Dan: a booking a day off can be planned around without touching days up to Hornillos (E9, exact)", function () {
  var sc = S.personas.find(function (x) { return x.id === "M2"; });
  var b = bookExact(E.build(route, sc.inputs), sc.bookings);
  assert.ok(b.plan);
  var h = b.plan.days.findIndex(function (y) { return y.n === "Hornillos del Camino"; });
  [["Sarria", "2027-10-10"], ["Sarria", "2027-10-08"]].forEach(function (mv) {
    var q = JSON.parse(JSON.stringify(b.plan));
    delete q.bookings["2027-10-09|Sarria"]; q.bookings[mv[1] + "|" + mv[0]] = { nights: 1 };
    var r = E.fitBookings(route, q);
    assert.ok(r.ok, "Sarria on " + mv[1] + ": " + JSON.stringify(r.detail || r.reason));
    for (var i = 0; i <= h; i++) { assert.strictEqual(r.plan.days[i].n, b.plan.days[i].n, "day " + (i + 1) + " untouched"); }
  });
});

test("M1 Margaret: Astorga → Rabanal is never a day over Easy with no way to split it (E18, exact)", function () {
  var sc = S.personas.find(function (x) { return x.id === "M1"; });
  var b = bookExact(E.build(route, sc.inputs), sc.bookings);
  var p = b.plan;
  p.days.forEach(function (y, i) {
    if (!E.overLimit(y, p.inputs, !!p.bookings[E.keyOf(y)])) { return; }
    var opts = E.stopOptions(route, p, i), r = E.edit(route, p, "stopSooner", i);
    assert.ok(!opts.length || r.ok, "Day " + (i + 1) + " " + y.n + " " + y.dist + " km is over the limit, a split exists, but Stop sooner says: " + r.reason);
  });
});

S.stretches.forEach(function (sc) {
  test("Stretch " + sc.id + ": fresh plan has no avoidable day over the limit, and every edit keeps the rules", function () {
    var p = E.build(route, sc.inputs);
    assert.strictEqual(p.days[p.days.length - 1].n, sc.inputs.end);
    p.days.forEach(function (y, i) {
      assert.ok(!(E.overLimit(y, p.inputs, false) && E.stopOptions(route, p, i).length), "Day " + (i + 1) + " " + y.n + " " + y.dist + " km is over the limit although a stop in between would fit");
    });
    var res = sweep(p);
    assert.deepStrictEqual(res.bad.slice(0, 8), []);
  });
});

test("M3 Rafael: the live site's Castrojeriz night 4 (Wed 9 Jun) is refused with a reason, never planned over the limit", function () {
  var sc = S.personas.find(function (x) { return x.id === "M3"; });
  var p = E.build(route, sc.inputs);
  p.bookings[sc.liveBooking.date + "|" + sc.liveBooking.n] = { nights: 1 };
  var r = E.fitBookings(route, p);
  if (r.ok) {
    r.plan.days.forEach(function (y) { assert.ok(!E.overLimit(y, r.plan.inputs, !!r.plan.bookings[E.keyOf(y)]), y.n + " " + y.dist + " km over the limit"); });
  } else {
    assert.ok(r.reason, "refusal has a reason");
    assert.ok(r.detail && r.detail.problems && r.detail.problems.length, "refusal names the days that wouldn't fit");
  }
});

/* Found while writing these tests: a fresh plan can end with a very short last day
   (M3 Rafael: Vilamaior → Santiago 9.2 km by bike; C-ebike: last day into León 7.8 km).
   Edits already refuse a "tiny last day" (under 8 km walking, 20 km by bike); fresh plans don't.
   Marked todo so it shows in the output without failing the build. */
test("fresh plans never end with a tiny last day", { todo: "builder: merge or re-spread a last day under 8 km (walking) / 20 km (bike, e-bike)" }, function () {
  var bad = [];
  S.personas.concat(S.stretches).forEach(function (sc) {
    var p = E.build(route, sc.inputs), L = p.days[p.days.length - 1], min = sc.inputs.mode === "foot" ? 8 : 20;
    if (p.days.length > 1 && L.dist < min) { bad.push(sc.id + ": last day " + L.dist + " km into " + L.n); }
  });
  assert.deepStrictEqual(bad, []);
});

/* Decision (testing chat, for Paul, 11 Dec): the pace's number is the limit the pilgrim sees AND the
   limit the engine enforces for walkers: Easy 18 km, Moderate 22 km, Strong 28 km. Only two exceptions:
   (a) there is no bed of the plan's type between the two stops (e.g. Calzadilla → Ledigos for private
       rooms): the day is allowed, and the card must say why;
   (b) a day that ends at a booked night may be up to 1 km over.
   Live in the engine since 11 Dec (limits(): the pace's number; check() allows a day with no bed in between). */
test("walkers: no day over the pace's own number unless no bed fits in between (decision 11 Dec)", function () {
  var LIM = [18, 22, 28, 32], bad = [];
  S.personas.concat(S.stretches).filter(function (sc) { return sc.inputs.mode === "foot"; }).forEach(function (sc) {
    var p = E.build(route, sc.inputs), L = LIM[sc.inputs.pace];
    p.days.forEach(function (y, i) {
      var booked = !!p.bookings[E.keyOf(y)];
      if (y.dist <= L + (booked ? 1 : 0) + 0.05) { return; }
      if (sc.inputs.pace >= 1 && y.from < 0.3 && y.n === "Roncesvalles") { return; } /* exception (Paul's rule since round 22): Saint-Jean -> Roncesvalles is one stage for Moderate and faster */
      var bedBetween = route.places.some(function (q) {
        return q.km > y.from + 0.3 && q.km < y.km - 0.05 && route.canSleep(q, p.inputs, new Date(y.date + "T00:00:00Z"));
      });
      if (bedBetween) { bad.push(sc.id + " Day " + (i + 1) + " " + y.n + " " + y.dist + " km (limit " + L + ")"); }
    });
  });
  assert.deepStrictEqual(bad, []);
});
