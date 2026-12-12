/* OnCamino planner engine: trip notes (weather, passes, festivals, bags, stamps).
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
