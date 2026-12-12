/* Trip notes: same rules as the main planner (planner2.js). */
"use strict";
var test = require("node:test"), assert = require("node:assert");
var E = require("..");
var route = E.Route(require("../data/route-frances.json"));
var SJ = "Saint-Jean-Pied-de-Port";
function plan(o) { return E.build(route, Object.assign({ start: SJ, mode: "foot", pace: 1, rest: "none", bed: "private" }, o)); }
function all(n) { return n.plan.map(function (x) { return x.t; }).concat([].concat.apply([], n.days.map(function (d) { return d.map(function (x) { return x.t; }); }))).join("\n"); }
function dayWith(p, n, re) { var i = -1; n.days.forEach(function (d, j) { if (i < 0 && d.some(function (x) { return re.test(x.t); })) { i = j; } }); return i < 0 ? null : p.days[i]; }

test("summer walk: heat note names the regions crossed, Meseta water, San Fermín day", function () {
  var p = plan({ date: "2027-07-04" }), n = E.notes(route, p), t = all(n);
  assert.match(t, /Pamplona is in San Fermín \(Tue, Jul 6 to Wed, Jul 14\): beds fill up/);
  assert.match(t, /Summer heat: Your whole plan falls between June and September, when afternoons in Navarre and La Rioja and on the Meseta/);
  assert.match(t, /Hot, shadeless stretch: about \d+ km from Hornillos del Camino to Hontanas/);
  var y = dayWith(p, n, /San Fermín.*if you sleep there/); assert.ok(y, "a day passing Pamplona in July gets San Fermín");
  assert.ok(y.from <= route.kmOf("Pamplona") + 0.05 && y.km > route.kmOf("Pamplona"));
  assert.match(t, /Holy Year 2027/);
  assert.match(t, /From Sarria: collect 2 stamps/);
  assert.match(t, /Pilgrim Reception Office/);
  assert.doesNotMatch(t, /Winter:/);
});
test("winter walk: Valcarlos day 1, passes, O Cebreiro snow, no heat", function () {
  var p = plan({ date: "2027-01-10" }), n = E.notes(route, p), t = all(n);
  assert.match(t, /Crosses a high pass \(Foncebadón\)/);
  assert.match(t, /O Cebreiro \(1,300 m\) can have snow/);
  assert.match(t, /Winter: many hostels close/);
  assert.match(t, /Correos Paq Mochila runs only between Sarria and Santiago/);
  assert.doesNotMatch(t, /Summer heat/);
});
test("each day's El Acebo note matches where the day ends", function () {
  var p = plan({ date: "2027-05-01" }), n = E.notes(route, p), ea = route.kmOf("El Acebo");
  n.days.forEach(function (d, i) { var y = p.days[i]; d.forEach(function (x) {
    if (/down to El Acebo at the end of the day/.test(x.t)) { assert.ok(Math.abs(y.km - ea) < 0.3); }
    if (/through El Acebo to Molinaseca/.test(x.t)) { assert.ok(y.km > ea + 0.3); }
  }); });
});
test("bike from Saint-Jean: Valcarlos line, O Cebreiro road, Foncebadón road; no bag notes", function () {
  var p = plan({ mode: "bike", date: "2027-05-10" }), n = E.notes(route, p), t = all(n);
  assert.match(t, /Napoleon or Valcarlos\?|Bike route via Valcarlos/);
  assert.match(t, /O Cebreiro on a bike/);
  assert.match(t, /Over Foncebadón on a bike/);
  assert.doesNotMatch(t, /Bag transfer/);
});
test("e-bike in winter: cold battery note", function () {
  var t = all(E.notes(route, plan({ mode: "ebike", date: "2027-11-05", batteryWh: 750 })));
  assert.match(t, /Cold mornings/);
});
test("short walks from Sarria and a bike ride from León say the Compostela rule correctly", function () {
  var t1 = all(E.notes(route, plan({ start: "Sarria", date: "2027-05-10" })));
  assert.doesNotMatch(t1, /won't earn the Compostela/);
  var t2 = all(E.notes(route, plan({ start: "Portomarín", date: "2027-05-10" })));
  assert.match(t2, /This walk won't earn the Compostela/);
  var t3 = all(E.notes(route, plan({ mode: "bike", start: "Sarria", date: "2027-05-10" })));
  assert.match(t3, /This ride won't earn the Compostela/);
});
test("Burgos in Sampedros", function () {
  var p = plan({ start: "Burgos", date: "2027-06-28", pace: 1 });
  var t = all(E.notes(route, { inputs: p.inputs, days: [Object.assign({}, p.days[0], { n: "Burgos", from: route.kmOf("Castrojeriz") - 40, km: route.kmOf("Burgos"), nights: 2 })] }));
  assert.match(t, /Burgos is in the Sampedros fiesta/);
});
test("A1: winter walks from Saint-Jean go via Valcarlos, never over the closed Napoleon pass", function () {
  ["2027-01-15", "2027-03-10", "2027-11-20", "2027-12-31"].forEach(function (dt) {
    [0, 1, 2].forEach(function (pace) {
      var p = plan({ date: dt, pace: pace }), y = p.days[0];
      assert.ok(!/^(Orisson|Huntto|Borda)/.test(y.n), dt + " pace " + pace + " day 1 " + y.n);
      if (y.n === "Roncesvalles") { assert.equal(y.dist, 23.6); assert.ok(y.up <= 1120, "Valcarlos climb, not Napoleon's 1,300 m"); }
      else { assert.equal(y.n, "Valcarlos"); assert.equal(y.dist, 11.7); assert.equal(p.days[1].n, "Roncesvalles"); assert.equal(p.days[1].dist, 11.9); }
      var t = E.notes(route, p).days[0].map(function (x) { return x.t; }).join(" ");
      assert.match(t, /Winter route via Valcarlos/);
    });
  });
  var s = plan({ date: "2027-05-10", pace: 0 });
  assert.notEqual(s.days[0].n, "Valcarlos", "summer walkers keep Napoleon/Orisson");
});
test("P3: the heat note names only regions crossed between June and September", function () {
  var t = all(E.notes(route, plan({ date: "2027-05-01", pace: 0 })));
  assert.match(t, /Summer heat/); assert.doesNotMatch(t, /Navarre and La Rioja/);
});
test("P3: Saint-Jean to Pamplona in September names only Navarre", function () {
  var t = all(E.notes(route, plan({ date: "2027-09-10", pace: 0, end: "Pamplona" })));
  assert.match(t, /afternoons in Navarre are often/); assert.doesNotMatch(t, /La Rioja/);
});
