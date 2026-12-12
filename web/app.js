/* OnCamino app (beta): one plan, one distance. The plan, the map and Find a bed all read the same day list from the
   planner engine (window.OCEngine), so a day's km is the same number everywhere. Plans saved on the main OnCamino map
   (localStorage "ocPlan2") open here unchanged; changes made here are kept in "ocApp1". */
(function () {
  "use strict";
  var E = window.OCEngine, R = E.route, $ = function (s) { return document.querySelector(s); };
  var NOTES = null, LINE = [], BEDS = {}, TOWNS = E.data.towns || [], plan = null, hist = [], sel = 0, map = null, layers = null, view = "plan";
  var W = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"], MO = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  function L(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function S(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* private mode: plan lives only in this tab */ } }
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function dOf(iso) { var p = String(iso).split("-"); return new Date(Date.UTC(+p[0], +p[1] - 1, +p[2])); }
  function fD(iso) { var d = dOf(iso); return W[d.getUTCDay()] + " " + d.getUTCDate() + " " + MO[d.getUTCMonth()]; }
  function km(x) { return (Math.round(x * 10) / 10).toFixed(1) + " km"; }
  function noun() { return plan.inputs.mode === "foot" ? "walking" : "riding"; }
  function roadOn(mode) { return mode !== "foot" && L("tsllRoadRide") === "1"; }
  function booked(y) { return !!(plan.bookings && plan.bookings[y.date + "|" + y.n]); }
  function lab(y) { var p = R.placeAt(y.km); return (p && p.lab) || y.lab || y.n; }

  /* ---------- plan in and out ---------- */
  /* One plan for the app and the main map. The main map stamps its saved plan ("ocPlan2") with upd (time of its
     last save). An app plan remembers the upd it came from or last wrote (src). Whichever copy changed last wins:
     a change made on the main map is never overwritten by an older copy kept here. */
  var NOTE = "";
  function siteQ() { try { var q = JSON.parse(L("ocPlan2") || "null"); return q && q.start && q.date ? q : null; } catch (e) { return null; } }
  function fromSite(q) { var p2 = E.fromSaved(R, q, roadOn(q.mode)); p2.fromSite = 1; p2.src = q.upd || 0; return p2; }
  function loadPlan() {
    var p = null, q = siteQ();
    try { p = JSON.parse(L("ocApp1") || "null"); if (!p || !p.days || !p.days.length) { p = null; } } catch (e) { p = null; }
    if (q) {
      try {
        if (!p) { return fromSite(q); }
        var qu = q.upd || 0;
        if (!p.appOnly && qu > (p.src || 0)) { NOTE = "Your plan was changed on the OnCamino map, so the newer version opened here."; return fromSite(q); }
        if (p.appOnly && qu > (p.made || 0)) { S("ocApp1Prev", JSON.stringify(p)); NOTE = "You saved a newer plan on the OnCamino map, so it opened here. The plan you made in the app is kept: tap “Open the plan I made here” to go back to it."; return fromSite(q); }
      } catch (e2) { if (window.console) { console.error("[OnCamino app] saved plan", e2); } }
    }
    return p;
  }
  /* Every change is also written back into the main map's saved plan ("ocPlan2"), into the exact day list it keeps
     (snap.N), so the map and planner on oncamino.app show the same days. Only when that saved plan is the same trip
     (same start and start date): a plan made here from scratch stays in the app. */
  function mins(dk, up, mode) { if (mode === "foot") { return dk / 4 * 60 + up / 10; } var m = dk / 15 * 60 + up * 0.06; return mode === "ebike" ? m * 0.75 : m; }
  function writeBack() {
    try {
      var s = L("ocPlan2"); if (!s) { return; }
      var q = JSON.parse(s); if (!q || !q.snap || !Array.isArray(q.snap.N) || q.start !== plan.inputs.start || q.date !== plan.inputs.date || q.mode !== plan.inputs.mode) { return; }
      if ((q.upd || 0) > (plan.src || 0)) { return "newer"; } /* changed on the main map since this copy: don't overwrite it */
      var pre = q.snap.N.filter(function (y) { return y.pre; }), old = {};
      q.snap.N.forEach(function (y) { if (!y.pre) { old[Number(y.km).toFixed(2)] = y; } });
      var local = function (iso) { var p = iso.split("-"); return new Date(+p[0], +p[1] - 1, +p[2]).toISOString(); };
      var N = pre.concat(plan.days.map(function (d, j) {
        var o = old[d.km.toFixed(2)] || {}, z = {}; for (var k in o) { z[k] = o[k]; }
        z.n = d.n; z.lab = lab(d); z.km = d.km; z.from = d.from; z.fromN = j ? plan.days[j - 1].n : (o.fromN || plan.inputs.start);
        z.date = local(d.date); z.nights = d.nights; z.rest = d.rest ? 1 : 0; z.dist = d.dist; z.up = d.up || 0; z.dn = d.dn || 0;
        z.min = mins(d.dist, d.up || 0, plan.inputs.mode); z.day = j; if (d.n === "Valcarlos") { z.vc = true; }
        if (o.from !== undefined && Math.abs(o.from - d.from) > 0.05) { delete z.vc; if (d.n === "Valcarlos") { z.vc = true; } }
        return z;
      }));
      q.snap.N = N;
      var bk = {}; Object.keys(plan.bookings || {}).forEach(function (k) { var v = (q.bk || {})[k]; if (!v) { var nm = k.slice(k.indexOf("|") + 1); Object.keys(q.bk || {}).forEach(function (k0) { if (k0.slice(k0.indexOf("|") + 1) === nm) { v = q.bk[k0]; } }); } bk[k] = v || { n: (plan.bookings[k] || {}).nights || 1 }; });
      q.bk = bk; q.upd = Date.now(); plan.src = q.upd;
      S("ocPlan2", JSON.stringify(q)); S("ocp2Dirty", "1"); /* the main map sends it to the account copy on its next visit */
    } catch (e) { if (window.console) { console.error("[OnCamino app] write back", e); } }
  }
  function save() {
    try { S("ocApp1Hist", JSON.stringify(hist.slice(-5))); } catch (eH) { /* full storage: Undo only for this visit */ }
    if (!plan.appOnly && writeBack() === "newer") { var q = siteQ(); if (q) { plan = fromSite(q); hist = []; NOTE = "Your plan was changed on the OnCamino map in the meantime, so that newer version is shown. Make your change again here."; } }
    S("ocApp1", JSON.stringify(plan));
  }

  /* ---------- where things are on the map ---------- */
  var CUM = [], ANC = [];
  function prepLine() {
    CUM = [0];
    for (var i = 1; i < LINE.length; i++) {
      var a = LINE[i - 1], b = LINE[i], dy = (b[0] - a[0]) * 111.2, dx = (b[1] - a[1]) * 111.2 * Math.cos(a[0] * Math.PI / 180);
      CUM.push(CUM[i - 1] + Math.sqrt(dx * dx + dy * dy));
    }
    ANC = TOWNS.map(function (t) {
      var bi = 0, bd = 1e9;
      for (var j = 0; j < LINE.length; j += 2) { var e1 = LINE[j][0] - t[1], e2 = (LINE[j][1] - t[2]) * 0.74, dd = e1 * e1 + e2 * e2; if (dd < bd) { bd = dd; bi = j; } }
      return { km: t[3], c: CUM[bi] };
    }).sort(function (a, b) { return a.km - b.km; });
  }
  function ptAt(k) {
    if (!LINE.length) { return null; }
    var a = ANC[0], b = ANC[ANC.length - 1];
    for (var i = 0; i < ANC.length - 1; i++) { if (ANC[i].km <= k && ANC[i + 1].km >= k) { a = ANC[i]; b = ANC[i + 1]; break; } }
    var f = b.km > a.km ? (k - a.km) / (b.km - a.km) : 0, c = a.c + (b.c - a.c) * Math.max(0, Math.min(1, f));
    var lo = 0, hi = CUM.length - 1; while (lo < hi) { var m = (lo + hi) >> 1; if (CUM[m] < c) { lo = m + 1; } else { hi = m; } }
    return LINE[lo];
  }

  /* ---------- beds for a night ---------- */
  function bedsFor(n) {
    var k = Object.keys(BEDS).filter(function (t) { return t.split(" / ")[0] === n; })[0];
    return k ? BEDS[k] : [];
  }
  function openOn(e, iso) {
    var a = e[2], b = e[3]; if (!/^\d\d-\d\d$/.test(a || "") || !/^\d\d-\d\d$/.test(b || "")) { return null; }
    var md = iso.slice(5); return a <= b ? (md >= a && md <= b) : (md >= a || md <= b);
  }
  function season(e) {
    if (!/^\d\d-\d\d$/.test(e[2] || "") || !/^\d\d-\d\d$/.test(e[3] || "")) { return ""; }
    if (e[2] === "01-01" && e[3] === "12-31") { return "Open all year"; }
    var f = function (md) { return +md.slice(3) + " " + MO[+md.slice(0, 2) - 1]; }; return "Open " + f(e[2]) + " – " + f(e[3]);
  }

  /* ---------- rendering: plan ---------- */
  function summary() {
    var f = plan.days[0], l = plan.days[plan.days.length - 1], tot = plan.days.reduce(function (a, y) { return a + y.dist; }, 0);
    $("#sum").innerHTML = esc(plan.days.length + " days · " + Math.round(tot) + " km") + "<br>" + esc(fD(f.date) + " → " + fD(l.date));
  }
  function why(r) {
    var d = r.detail || {};
    switch (r.reason) {
      case "over limit": return "Next stop " + d.n + " is " + km(d.dist) + (plan.inputs.mode === "ebike" ? ", about " + Math.round(d.wh / 10) * 10 + " Wh" : "") + ": over your " + (plan.inputs.mode === "foot" ? "pace" : plan.inputs.mode === "ebike" ? "battery" : "day limit") + ".";
      case "already the shortest sensible day": return "This is already the shortest sensible day.";
      case "no stop fits": return "No stop in between makes both days fit.";
      case "no further stop": return "No further stop on this day.";
      case "no sooner stop": return "No earlier stop on this day.";
      case "booked night": return "This night is booked: change the booking first.";
      case "tiny last day": return "That would leave only a very short last day.";
      case "no change": return "";
      case "booking": return "You'd no longer reach your booked night in " + d.booking + " on " + fD(d.date) + ".";
      case "rule": return (d.problems || []).filter(function (p) { return p.rule === "limit"; }).map(function (p) { return "Day " + p.day + " to " + p.n + " would be " + km(p.dist) + ", over your limit."; }).join(" ") || "This change doesn't fit with your booked nights.";
      default: return "This change doesn't fit.";
    }
  }
  var PEND = null;
  function dayCard(y, i) {
    var over = E.overLimit(y, plan.inputs, booked(y)), bk = booked(y), prev = i ? plan.days[i - 1] : null;
    var from = prev ? lab(prev) : (R.placeAt(y.from) || {}).lab || plan.inputs.start;
    var h = '<article class="card day' + (y.rest ? " rest" : "") + (bk ? " booked" : "") + (over ? " over" : "") + '" id="d' + i + '">';
    h += '<div class="dt">Day ' + (i + 1) + " · " + esc(fD(y.date)) + (y.nights > 1 ? " · " + y.nights + " nights" : "") + "</div>";
    h += "<h3>" + esc(from) + " → " + esc(lab(y)) + "</h3>";
    h += '<div class="km">' + km(y.dist) + " <small>↗ " + Math.round(y.up || 0) + " m ↘ " + Math.round(y.dn || 0) + " m" + (plan.inputs.mode === "ebike" ? " · about " + Math.round(E.wh(y) / 10) * 10 + " Wh" : "") + "</small></div>";
    if (bk) { h += '<span class="tag ok">✓ Booked</span>'; }
    if (y.rest) { h += '<span class="tag gold">Rest day</span>'; }
    if (over) { h += '<span class="tag bad">' + (E.canSplit(R, plan.inputs, y) ? "Longer than your limit" : "Long day: no stop in between") + "</span>"; }
    if (PEND && PEND.i === i) {
      h += '<div class="msg">' + esc(PEND.text) + '<div class="btns"><button class="b p" data-a="pendok">' + esc(PEND.btn) + '</button><button class="b" data-a="pendno">Don’t change anything</button></div></div>';
    }
    if (y.why) { h += '<div class="why">' + esc(y.why) + "</div>"; }
    var nt = (NOTES && NOTES.days[i]) || [], nw = nt.filter(function (x) { return x.k === "warn"; }), ni = nt.filter(function (x) { return x.k !== "warn"; });
    nw.forEach(function (x) { h += '<p class="nt warn">' + esc(x.t) + "</p>"; });
    if (ni.length) { h += '<details class="nt"><summary>Tips for this day (' + ni.length + ")</summary>" + ni.map(function (x) { return "<p>" + esc(x.t) + "</p>"; }).join("") + "</details>"; }
    h += '<div class="btns">';
    h += '<button class="b small" data-a="stopSooner" data-i="' + i + '">‹ Stop sooner</button>';
    if (i < plan.days.length - 1) { h += '<button class="b small" data-a="goFurther" data-i="' + i + '">Go further ›</button>'; }
    h += y.rest ? '<button class="b small" data-a="nightMinus" data-i="' + i + '">Remove rest day</button>' : '<button class="b small" data-a="restDay" data-i="' + i + '">+ Rest day here</button>';
    if (y.nights > 1 && !y.rest) { h += '<button class="b small" data-a="nightMinus" data-i="' + i + '">− One night</button>'; }
    h += '<button class="b small" data-a="beds" data-i="' + i + '">🛏️ Beds</button>';
    if (i < plan.days.length - 1 || y.nights > 0) { h += bk ? '<button class="b small" data-a="unbook" data-i="' + i + '">Not booked after all</button>' : '<button class="b small" data-a="book" data-i="' + i + '">✓ I’ve booked this</button>'; }
    h += '</div></article>';
    return h;
  }
  function renderPlan() {
    if (!plan) { renderSetup(); return; }
    summary();
    var h = '<div class="wrap"><h1>Your Camino</h1>';
    h += '<p class="mut">' + esc(plan.inputs.start) + " → " + esc(lab(plan.days[plan.days.length - 1])) + " · " + (plan.inputs.mode === "foot" ? "walking" : plan.inputs.mode === "ebike" ? "e-bike" : "bicycle") + (plan.inputs.road ? " (roads)" : "") + " · " + ["Easy", "Moderate", "Strong", "Very strong"][plan.inputs.pace] + "</p>";
    if (!installed() && L("ocA2hs") !== "x") {
      var ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
      h += '<div class="msg"><b>Keep OnCamino on your phone.</b> ' + (ios ? "In Safari, tap the Share button (the square with an arrow), then <b>Add to Home Screen</b>." : (A2HS ? '<button class="b small p" data-a="install">Install the app</button>' : "In your browser’s menu, choose <b>Install app</b> or <b>Add to Home screen</b>.")) + " It opens like an app and works without signal. " + '<button class="b small" data-a="a2hsno">Hide</button></div>';
    }
    if (NOTE) { h += '<div class="msg">' + esc(NOTE) + (L("ocApp1Prev") && /kept/.test(NOTE) ? ' <button class="b small" data-a="prevplan">Open the plan I made here</button>' : "") + "</div>"; }
    else if (plan.appOnly) { h += '<div class="msg">This plan is kept in this app only. A plan you make on the OnCamino map opens here, and changes you make to it show on the map too.</div>'; }
    else if (plan.fromSite || !plan.appOnly) { h += '<div class="msg">This is the plan saved on the OnCamino map. Changes you make here show on the map too.</div>'; }
    try { NOTES = E.notes(R, plan); } catch (eN) { NOTES = null; if (window.console) { console.error("[OnCamino app] notes", eN); } }
    if (NOTES) { NOTES.plan.forEach(function (x) { h += '<p class="nt' + (x.k === "warn" ? " warn" : "") + '">' + esc(x.t) + "</p>"; }); }
    plan.days.forEach(function (y, i) { h += dayCard(y, i); });
    h += '<div class="btns"><button class="b" data-a="setup">Start a new plan</button></div><p class="mut">Distances, the map and the bed lists all use the same numbers. Beta: tell us what’s wrong with the feedback button on the main site.</p></div>';
    $("#v-plan").innerHTML = h;
  }

  /* ---------- rendering: setup ---------- */
  var F = { mode: "foot", pace: 1, bed: "private", rest: "none" };
  function renderSetup() {
    $("#sum").textContent = "";
    var opts = TOWNS.map(function (t) { var n = t[0].split(" / ")[0]; return '<option value="' + esc(n) + '">' + esc(n) + "</option>"; }).join("");
    var seg = function (k, vals) { return '<div class="seg">' + vals.map(function (v) { return '<button type="button" data-f="' + k + '" data-v="' + v[0] + '" class="' + (String(F[k]) === String(v[0]) ? "on" : "") + '">' + v[1] + "</button>"; }).join("") + "</div>"; };
    var t0 = new Date(); t0.setMonth(t0.getMonth() + 4);
    var h = '<div class="wrap form"><h1>Plan your Camino</h1><p class="mut">Choose where and when you start. You can change any day afterwards.</p>';
    h += '<label for="f-start">Start</label><select id="f-start">' + opts + "</select>";
    h += '<label for="f-end">Finish</label><select id="f-end">' + opts + "</select>";
    h += '<label for="f-date">First day</label><input id="f-date" type="date" value="' + t0.toISOString().slice(0, 10) + '">';
    h += "<label>How will you travel?</label>" + seg("mode", [["foot", "🚶 Walking"], ["bike", "🚲 Bicycle"], ["ebike", "⚡ E-bike"]]);
    h += "<label>Pace</label>" + seg("pace", [[0, "Easy"], [1, "Moderate"], [2, "Strong"]]);
    h += "<label>Where will you sleep?</label>" + seg("bed", [["private", "Private rooms"], ["albergue", "Albergues"]]);
    h += "<label>Rest days</label>" + seg("rest", [["none", "None"], ["few", "Burgos and León"], ["auto", "About one a week"]]);
    if (F.mode !== "foot") { h += "<label>Where will you ride?</label>" + seg("road", [["0", "Camino path"], ["1", "Paved roads"]]); }
    if (F.mode === "ebike") { h += '<label for="f-bw">Battery (Wh)</label><select id="f-bw"><option>400</option><option selected>500</option><option>625</option><option>750</option></select>'; }
    h += '<div class="btns"><button class="b p" data-a="build">Make my plan</button>' + (plan ? '<button class="b" data-a="cancel">Back to my plan</button>' : "") + "</div></div>";
    $("#v-plan").innerHTML = h;
    var s = $("#f-start"), e = $("#f-end"); s.value = "Saint-Jean-Pied-de-Port"; e.value = TOWNS[TOWNS.length - 1][0].split(" / ")[0];
  }

  /* ---------- rendering: beds ---------- */
  function renderBeds() {
    if (!plan) { $("#v-beds").innerHTML = '<div class="wrap"><p>Make a plan first, then each night’s places to stay show here.</p></div>'; return; }
    var y = plan.days[sel] || plan.days[0], prev = sel ? plan.days[sel - 1] : null, L0 = bedsFor(y.n);
    var h = '<div class="wrap"><div class="daypick">' + plan.days.map(function (z, i) { return '<button data-a="pick" data-i="' + i + '" class="' + (i === sel ? "on" : "") + '">' + (i + 1) + " · " + esc(lab(z)) + "</button>"; }).join("") + "</div>";
    h += "<h1>" + esc(lab(y)) + "</h1><p>Night of " + esc(fD(y.date)) + (y.nights > 1 ? " (" + y.nights + " nights)" : "") + ". Day " + (sel + 1) + ": from " + esc(prev ? lab(prev) : plan.inputs.start) + ", <b>" + km(y.dist) + "</b>.</p>";
    var priv = L0.filter(function (e) { return e[4] === 1 || e[4] === 2; }), dorm = L0.filter(function (e) { return e[4] === 0 || e[4] === 1; });
    var row = function (e) {
      var o = openOn(e, y.date), ph = (e[1] || [])[0];
      return '<div class="bed"><b>' + esc(e[0]) + "</b>" + (o === true ? '<span class="open">Open on your night</span> · ' : o === false ? '<span class="closed">Closed on your night</span> · ' : '<span class="mut">Season not confirmed: call ahead</span> · ') + '<span class="mut">' + esc(season(e)) + "</span><br>" +
        (ph ? '<a href="tel:' + esc(String(ph).replace(/\s/g, "")) + '">Call ' + esc(ph) + "</a>" : "") + (e[6] ? (ph ? " · " : "") + '<a href="' + esc(e[6]) + '" target="_blank" rel="noopener">Website ›</a>' : "") + "</div>";
    };
    var first = plan.inputs.bed === "albergue" ? [["Albergues (dorm beds)", dorm], ["Private rooms", priv]] : [["Private rooms", priv], ["Albergues (dorm beds)", dorm]];
    first.forEach(function (g) { h += "<h2>" + g[0] + " (" + g[1].length + ")</h2>" + (g[1].length ? '<div class="card">' + g[1].map(row).join("") + "</div>" : '<p class="mut">None listed here.</p>'); });
    h += '<p class="mut">Opening dates are checked against your night, not today.</p></div>';
    $("#v-beds").innerHTML = h;
  }

  /* ---------- rendering: map ---------- */
  function renderMap() {
    if (!window.L || !plan) { return; }
    if (!map) {
      map = window.L.map("map", { zoomControl: true });
      window.L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 18, attribution: "© OpenStreetMap contributors" }).addTo(map);
      window.L.polyline(LINE, { color: "#14283f", weight: 8, opacity: 0.9 }).addTo(map);
      window.L.polyline(LINE, { color: "#f2b632", weight: 4 }).addTo(map);
      layers = window.L.layerGroup().addTo(map);
    }
    layers.clearLayers();
    var pts = [];
    plan.days.forEach(function (y, i) {
      var p = ptAt(y.km); if (!p) { return; } pts.push(p);
      var ic = window.L.divIcon({ className: "", html: '<div class="pin' + (y.rest ? " rest" : "") + (booked(y) ? " bk" : "") + '">' + (i + 1) + "</div>", iconSize: [28, 28], iconAnchor: [14, 14] });
      window.L.marker(y.n === "Valcarlos" ? [43.0917, -1.3036] : p, { icon: ic, title: "Day " + (i + 1) + ": " + lab(y) }).on("click", function () { sel = i; mapCard(); }).addTo(layers);
    });
    setTimeout(function () { map.invalidateSize(); if (pts.length) { map.fitBounds(pts, { padding: [30, 30] }); } }, 50);
    mapCard();
  }
  function mapCard() {
    var c = $("#mapcard"), y = plan.days[sel]; if (!y) { c.hidden = true; return; }
    var prev = sel ? plan.days[sel - 1] : null;
    c.innerHTML = '<div class="dt mut">Day ' + (sel + 1) + " · " + esc(fD(y.date)) + "</div><b>" + esc(prev ? lab(prev) : plan.inputs.start) + " → " + esc(lab(y)) + "</b><div>" + km(y.dist) + " · ↗ " + Math.round(y.up || 0) + " m</div>" +
      '<div class="btns"><button class="b small" data-a="beds" data-i="' + sel + '">🛏️ Find a bed</button><button class="b small" data-a="showday" data-i="' + sel + '">See this day</button></div>';
    c.hidden = false;
  }

  /* ---------- actions ---------- */
  function toast(t, undo) {
    var el = $("#toast"); el.innerHTML = esc(t) + (undo ? '<button data-a="undo">Undo</button>' : ""); el.hidden = false;
    clearTimeout(toast.t); toast.t = setTimeout(function () { el.hidden = true; }, 9000);
  }
  function apply(r, lead) {
    NOTE = ""; var old = plan; hist.push(old); plan = r.plan; delete plan.fromSite;
    ["src", "appOnly", "made"].forEach(function (k) { if (old[k] !== undefined) { plan[k] = old[k]; } }); /* keep which copy this is */
    PEND = null; save();
    plan.days.forEach(function (y) { delete y.why; });
    toast((lead ? lead + " " : "") + (r.message ? r.message.lines.join(" ") : ""), true); /* A5: name the days that changed */
    renderAll();
  }
  function edit(kind, i) {
    var y = plan.days[i], r = E.edit(R, plan, kind, i);
    plan.days.forEach(function (z) { delete z.why; });
    if (r.ok) {
      var lead = kind === "restDay" ? "Rest day added in " + lab(y) + "." : kind === "nightMinus" ? (y.rest ? "Rest day removed." : "One night less in " + lab(y) + ".") : "Day " + (i + 1) + " now ends in " + lab(r.plan.days[i]) + " (" + km(r.plan.days[i].dist) + ").";
      apply(r, lead); return;
    }
    var of = r.detail && r.detail.offer;
    if (of) {
      var mv = [].concat(of), r2 = E.edit(R, plan, kind, i, null, { move: of });
      if (r2.ok) {
        PEND = { i: i, r: r2, text: "This change only fits if your booked night" + (mv.length > 1 ? "s move: " : " moves: ") + mv.map(function (m) { return m.n + " from " + fD(m.from) + " to " + fD(m.to); }).join(" and ") + ". Ask the place first.", btn: mv.length === 1 ? "My booking in " + mv[0].n + " is now " + fD(mv[0].to) + ": make the change" : "My bookings are moved: make the change" };
        renderPlan(); return;
      }
    }
    y.why = why(r) || "Nothing to change."; renderPlan();
    var el = document.getElementById("d" + i); if (el) { el.scrollIntoView({ block: "nearest" }); }
  }
  function build() {
    var start = $("#f-start").value, end = $("#f-end").value, ks = R.kmOf(start), ke = R.kmOf(end);
    if (ks === null || ke === null || ke <= ks) { toast("Choose a finish after your start."); return; }
    var inp = { start: start, end: /^Santiago/.test(end) ? "" : end, date: $("#f-date").value, mode: F.mode, pace: F.pace, rest: F.rest || "none", bed: F.bed, road: F.mode !== "foot" && F.road === "1" };
    if (F.mode === "ebike") { inp.batteryWh = +$("#f-bw").value; inp.reservePct = 20; }
    if (F.mode !== "foot") { S("tsllRoadRide", F.road === "1" ? "1" : "0"); }
    try { var p = E.build(R, inp); p.appOnly = 1; p.made = Date.now(); NOTE = ""; if (inp.end) { var ie = p.days.findIndex(function (y) { return y.km >= ke - 0.05; }); if (ie >= 0) { p.days = p.days.slice(0, ie + 1); } } hist = []; plan = p; save(); sel = 0; renderAll(); window.scrollTo(0, 0); }
    catch (e) { toast("Couldn't make that plan. Try another start or date."); if (window.console) { console.error(e); } }
  }
  function show(v) {
    view = v; ["plan", "map", "beds"].forEach(function (k) { $("#v-" + k).classList.toggle("on", k === v); });
    [].forEach.call(document.querySelectorAll(".tabs button"), function (b) { b.classList.toggle("on", b.getAttribute("data-v") === v); });
    if (v === "map") { renderMap(); } if (v === "beds") { renderBeds(); window.scrollTo(0, 0); }
  }
  function renderAll() { renderPlan(); if (view === "beds") { renderBeds(); } if (view === "map") { renderMap(); } }
  document.addEventListener("click", function (ev) {
    var t = ev.target.closest("button"); if (!t) { return; }
    var v = t.getAttribute("data-v"); if (v && t.closest(".tabs")) { show(v); return; }
    var f = t.getAttribute("data-f"); if (f) { F[f] = f === "pace" ? +t.getAttribute("data-v") : t.getAttribute("data-v"); renderSetup(); return; }
    var a = t.getAttribute("data-a"), i = +t.getAttribute("data-i");
    if (a === "prevplan") { try { var pv = JSON.parse(L("ocApp1Prev") || "null"); if (pv && pv.days) { pv.made = Date.now(); hist.push(plan); plan = pv; NOTE = ""; S("ocApp1", JSON.stringify(plan)); renderAll(); return; } } catch (eP) { /* keep current */ } }
    if (a === "build") { build(); } else if (a === "setup") { renderSetup(); window.scrollTo(0, 0); } else if (a === "cancel") { renderPlan(); }
    else if (a === "book" || a === "unbook") { var yb = plan.days[+t.getAttribute("data-i")]; if (yb) { var old0 = JSON.parse(JSON.stringify(plan)); hist.push(old0); plan.bookings = plan.bookings || {}; var kb = yb.date + "|" + yb.n; if (a === "book") { plan.bookings[kb] = { nights: yb.nights || 1 }; } else { delete plan.bookings[kb]; } save(); renderAll(); toast(a === "book" ? "Marked as booked: " + lab(yb) + ", " + fD(yb.date) + ". Changes elsewhere will keep this night." : "No longer marked as booked.", true); } }
    else if (a === "undo") { if (hist.length) { plan = hist.pop(); save(); renderAll(); } $("#toast").hidden = true; }
    else if (a === "beds" || a === "pick") { sel = i; show("beds"); }
    else if (a === "showday") { show("plan"); var el = document.getElementById("d" + i); if (el) { el.scrollIntoView({ block: "center" }); } }
    else if (a === "pendok" && PEND) { apply(PEND.r, "Booking moved and change made."); }
    else if (a === "pendno") { PEND = null; renderPlan(); }
    else if (a === "a2hsno") { S("ocA2hs", "x"); renderPlan(); }
    else if (a === "install" && A2HS) { A2HS.prompt(); A2HS.userChoice.then(function () { A2HS = null; renderPlan(); }); }
    else if (/^(stopSooner|goFurther|restDay|nightMinus)$/.test(a)) { edit(a, i); }
  });

  /* ---------- install tip (review Dec 11, item 11: until the store apps ship) ---------- */
  var A2HS = null;
  function installed() { return (window.matchMedia && window.matchMedia("(display-mode: standalone)").matches) || window.navigator.standalone === true; }
  window.addEventListener("beforeinstallprompt", function (e) { e.preventDefault(); A2HS = e; if (plan) { renderPlan(); } });

  /* ---------- start ---------- */
  function start() {
    plan = loadPlan(); try { var h0 = JSON.parse(L("ocApp1Hist") || "[]"); if (plan && Array.isArray(h0) && h0.length && h0[h0.length - 1].inputs && h0[h0.length - 1].inputs.start === plan.inputs.start && h0[h0.length - 1].inputs.date === plan.inputs.date) { hist = h0; } } catch (eH0) { hist = []; } /* A5: Undo survives a reload */ prepLine(); renderAll();
    if (location.hash === "#map") { show("map"); } else if (location.hash === "#beds") { show("beds"); }
  }
  Promise.all(["data/route-line.json", "data/beds.json"].map(function (u) { return fetch(u).then(function (r) { return r.json(); }); }))
    .then(function (d) { LINE = d[0]; BEDS = d[1]; start(); })
    .catch(function (e) { $("#v-plan").innerHTML = '<div class="wrap"><p>Couldn’t load the Camino data. Check your connection and reload.</p></div>'; if (window.console) { console.error(e); } });
  if ("serviceWorker" in navigator) { window.addEventListener("load", function () { navigator.serviceWorker.register("/app/sw", { scope: "/app/" }).catch(function () { /* offline use needs https */ }); }); }
  window.OC_APP = { get plan() { return plan; } };
})();
