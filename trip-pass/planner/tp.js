/* OnCamino AI Trip Pass panel for the map page's planner (STAGING PREVIEW, Dec 12 2026).
   Hidden unless this browser opened the map with ?tp=1 (?tp=0 hides it again). Talks to the "trip-pass" Edge Function
   in the oncamino-staging project; payments there run in Stripe test mode only. All access, dates and usage are decided
   on the server: this panel only shows what the server says and sends questions.
   One saved trip = the plan saved in the person's OnCamino account (the "plans" row the planner keeps in ocp2Row). */
(function () {
  "use strict";
  if (window.OC_TP) { return; }
  var C = window.OCP2_CFG || {}, URL0 = C.tp;
  function L(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function S(k, v) { try { if (v === null) { localStorage.removeItem(k); } else { localStorage.setItem(k, v); } } catch (e) {} }
  var q = location.search;
  if (/[?&]tp=0\b/.test(q)) { S("ocTP", null); }
  if (/[?&]tp=1\b/.test(q)) { S("ocTP", "1"); }
  if (!URL0 || L("ocTP") !== "1") { return; }
  window.OC_TP = 1;

  var code = "", showReply = false, st = null, busy = false, msg = "", reply = null, ask = "", confirmRb = null, planOffer = null, comp = "", refundAsk = false, lastLoad = 0, synced = "";
  var LANG = (document.documentElement.lang || "en").slice(0, 2).toLowerCase();
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  /* replies: plain text with **bold**, "- " lists and blank-line paragraphs, escaped first */
  function fmt(t) {
    return esc(t).split(/\n{2,}/).map(function (b) {
      b = b.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
      if (/^- /m.test(b)) { var lines = b.split("\n"); var head = lines.filter(function (l) { return !/^- /.test(l); }).join("<br>"); return (head ? "<p>" + head + "</p>" : "") + "<ul>" + lines.filter(function (l) { return /^- /.test(l); }).map(function (l) { return "<li>" + l.slice(2) + "</li>"; }).join("") + "</ul>"; }
      return "<p>" + b.replace(/\n/g, "<br>") + "</p>";
    }).join("");
  }
  function token() {
    if (window.OCP2_TP_TOKEN) { return window.OCP2_TP_TOKEN; }
    try { var a = JSON.parse(L("ocp2-auth") || "null"); return a && (a.access_token || (a.currentSession && a.currentSession.access_token)) || ""; } catch (e) { return ""; }
  }
  function signedIn() { var A = window.OCP2_ACCT, s = A && A.state(); return !!((s && s.user) || window.OCP2_TP_TOKEN); }
  function tripRef() { return L("ocp2Row") || ""; }
  function plan() { try { return JSON.parse(L("ocPlan2") || "null"); } catch (e) { return null; } }
  function ymd(v) { if (!v) { return ""; } if (/^\d{4}-\d\d-\d\d$/.test(v)) { return v; } var d = new Date(v); if (isNaN(d)) { return ""; } return d.getFullYear() + "-" + ("0" + (d.getMonth() + 1)).slice(-2) + "-" + ("0" + d.getDate()).slice(-2); }
  function days() { var p = plan(); return p && p.snap && Array.isArray(p.snap.N) ? p.snap.N.filter(function (y) { return !y.pre; }) : []; }
  function dates() { var d = days(); if (!d.length) { return null; } return { start: ymd(d[0].date) || (plan() || {}).date, finish: ymd(d[d.length - 1].date) }; }
  /* only route, mode and each stage's towns, date and distance leave the device */
  function snapshot() { var p = plan() || {}; return { route: "frances", mode: p.mode || "foot", stages: days().map(function (y) { return { from: y.fromN || "", to: y.lab || y.n, date: ymd(y.date), km: y.dist, nights: y.nights || 1 }; }) }; }
  function nice(iso) { if (!iso) { return ""; } var d = new Date(String(iso).slice(0, 10) + "T12:00:00Z"); return d.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" }); }
  /* the last day a pass runs, in Spain's time (expires_at is midnight after it) */
  function lastDay(exp) { var d = new Date(new Date(exp).getTime() - 1); return d.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "Europe/Madrid" }); }

  function call(action, body, cb) {
    var tr = tripRef(); body = body || {}; body.trip_ref = tr; body.lang = LANG;
    busy = true; paint();
    fetch(URL0 + "/" + action, { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + token() }, body: JSON.stringify(body) })
      .then(function (r) { return r.json().then(function (j) { return { s: r.status, j: j }; }); })
      .then(function (r) { busy = false; cb(r.s, r.j || {}); paint(); })
      .catch(function () { busy = false; cb(0, { message: "The Guide can't be reached right now. Nothing was counted. Your plan, the map and SOS still work." }); paint(); });
  }
  function load(force) {
    if (!signedIn() || !tripRef()) { paint(); return; }
    if (!force && Date.now() - lastLoad < 20000 && st) { return; }
    lastLoad = Date.now();
    call("status", {}, function (s, j) { if (s === 200) { st = j; syncDates(); } else if (j.message) { msg = j.message; } });
  }
  /* the same trip's dates changed in the planner: the buyer's pass follows the new finish (the server caps it at 12 months) */
  function syncDates() {
    var d = dates(); if (!st || !st.has_pass || st.role !== "buyer" || !d || !d.finish) { return; }
    var key = d.start + "|" + d.finish; if (synced === key) { return; }
    if (String(st.planned_finish).slice(0, 10) === d.finish && String(st.planned_start || "").slice(0, 10) === d.start) { synced = key; return; }
    synced = key;
    call("update_finish", { planned_finish: d.finish, planned_start: d.start }, function (s, j) { if (s === 200) { st.planned_finish = j.planned_finish; st.planned_start = j.planned_start; st.expires_at = j.expires_at; msg = "Your trip dates changed, so your Trip Pass now runs through " + lastDay(j.expires_at) + ". Your questions and rebuilds left stay the same."; } });
  }

  function html() {
    var h = '<div class="sum" id="oc-tp" aria-live="polite"><h3 style="margin:0 0 6px">OnCamino Guide <span class="tag" style="font-size:13px">AI Trip Pass · preview</span></h3>';
    h += '<p class="note" style="margin-top:0">Ask about your Camino: stages, rest days, beds, packing, luggage transfer, e-bike charging or changing your plan. The Guide never books anything for you.</p>';
    if (!signedIn()) { return h + '<p>Sign in to ask the Guide. Every account gets <strong>3 free questions</strong>.</p><div class="btns"><button type="button" data-a="sign-google">Sign in with Google</button><button type="button" data-a="sign-apple">Sign in with Apple</button></div></div>'; }
    if (!tripRef()) { return h + '<p>Saving your plan to your account first… If this stays here, make a change to your plan or reload the page.</p></div>'; }
    if (!st) { return h + "<p>" + (busy ? "Loading…" : esc(msg || "")) + "</p></div>"; }
    if (st.has_pass) {
      h += "<p><strong>" + st.questions_left + "</strong> questions and <strong>" + st.rebuilds_left + "</strong> full plan rebuilds left. Runs through <strong>" + esc(lastDay(st.expires_at)) + "</strong>" + (st.role === "companion" ? " (shared with you by your travel companion)" : "") + ".</p>";
      if (st.warning) { h += '<p class="note" style="color:#8a4b0f;font-weight:700">' + esc(st.warning) + "</p>"; }
      if (!st.active) { h += '<p class="note">Your Trip Pass for this trip has ended. The map, your plan, offline maps and SOS stay free.</p>'; }
    } else {
      h += "<p>" + (st.free_left > 0 ? "<strong>" + st.free_left + "</strong> free " + (st.free_left === 1 ? "question" : "questions") + " left." : "You've used your free questions.") + "</p>";
      var d = dates();
      h += '<div class="sum" style="margin:8px 0;padding:10px 12px;background:#fff8ec"><p style="margin:0 0 6px"><strong>AI Trip Pass: $30 once, for this trip.</strong> ' + st.question_limit + " questions and " + st.rebuild_limit + " full plan rebuilds" + (d ? ", from today until 14 days after you finish on " + esc(nice(d.finish)) + " (12 months at most)" : "") + '. No subscription, no extra charges. Refund possible before your trip starts if you\'ve used fewer than 10.</p><p class="note" style="margin:0 0 6px">Test mode: use card 4242 4242 4242 4242. No real money moves.</p><div class="btns"><button type="button" data-a="tp-buy"' + (d ? "" : " disabled") + ">Get the AI Trip Pass</button></div></div>";
    }
    var can = st.has_pass ? (st.active && st.questions_left > 0) : st.free_left > 0;
    if (can) {
      h += '<label for="oc-tp-q" style="display:block;font-weight:700;margin-top:8px">Your question</label><textarea id="oc-tp-q" rows="3" maxlength="2000" style="width:100%;font-size:16px;padding:8px;border-radius:8px;border:1px solid #c8c2b8;box-sizing:border-box">' + esc(ask) + "</textarea>";
      h += '<div class="btns" style="flex-wrap:wrap">' + ["Should I add a rest day?", "Where can I charge my e-bike?", "What should I pack for day 1?", "Is luggage transfer worth it?"].map(function (c) { return '<button type="button" class="ch" data-a="tp-chip" data-t="' + esc(c) + '">' + esc(c) + "</button>"; }).join("") + "</div>";
      if (SR) { h += '<div class="btns"><button type="button" data-a="tp-mic"' + (busy ? " disabled" : "") + ">" + (hearing ? "Listening… tap to stop" : "🎤 Speak your question") + "</button></div>"; }
      h += '<div class="btns"><button type="button" data-a="tp-ask"' + (busy ? " disabled" : "") + ">" + (busy ? "Asking…" : "Ask the Guide") + "</button>";
      if (st.has_pass && st.rebuilds_left > 0) { h += '<button type="button" data-a="tp-rb"' + (busy ? " disabled" : "") + ">Rebuild my whole plan</button>"; }
      h += "</div>";
      if (st.has_pass) { h += '<p class="note">"Rebuild my whole plan" uses the question box to describe what you want (for example "start April 12, easy pace, a rest day each week") and uses 1 of your rebuilds. Changing one day with the planner\'s own buttons is always free.</p>'; }
    }
    if (confirmRb) { h += '<div class="sum" role="alertdialog" style="background:#fff8ec"><p>' + esc(confirmRb) + '</p><div class="btns"><button type="button" data-a="tp-rbyes">Yes, rebuild</button><button type="button" data-a="tp-rbno">Cancel</button></div></div>'; }
    if (msg) { h += '<p class="note" role="status" style="font-weight:700">' + esc(msg) + "</p>"; }
    if (reply) {
      h += '<div class="sum" id="oc-tp-reply" style="background:#f4f8f4">' + (reply.q ? '<p class="note" style="margin:0 0 6px"><strong>You asked:</strong> ' + esc(reply.q) + "</p>" : "") + "<div>" + fmt(reply.reply || reply.message || "") + "</div>";
      if (reply.sos) { h += '<div class="btns"><button type="button" data-a="tp-sos" style="background:#b3261e;color:#fff">Open SOS</button><a href="tel:112" style="padding:12px 0">Call 112</a></div>'; }
      h += "</div>";
    }
    if (planOffer) {
      var pd = planOffer.days, last = pd[pd.length - 1];
      var pc = ["easy", "moderate", "strong", "very strong"][planOffer.inputs.pace] || "moderate", rs = { none: "no rest days", few: "a few rest days", auto: "a rest day about once a week" }[planOffer.inputs.rest] || "";
      h += '<div class="sum" style="background:#eef3fb"><p><strong>The Guide\'s new plan:</strong> start in ' + esc(planOffer.inputs.start) + " on " + esc(nice(planOffer.inputs.date)) + ", " + esc(pc) + " pace, " + esc(rs) + ". That's about " + pd.length + " days, arriving around " + esc(nice(last.date)) + ". The planner makes the final days and keeps your booked nights.</p><div class=\"btns\"><button type=\"button\" data-a=\"tp-use\">Use this plan</button><button type=\"button\" data-a=\"tp-keep\">Keep my current plan</button></div></div>";
    }
    if (!st.has_pass) {
      h += '<details style="margin-top:8px"><summary>Joining a travel companion\'s Trip Pass?</summary><p class="note">If the person you\'re traveling with bought the AI Trip Pass, ask them for their code and enter it here.</p><label for="oc-tp-c">Code</label><input id="oc-tp-c" type="text" autocapitalize="characters" autocomplete="off" placeholder="ABCD-2345" value="' + esc(comp) + '" style="width:100%;font-size:18px;padding:8px;box-sizing:border-box;letter-spacing:2px"><div class="btns"><button type="button" data-a="tp-join">Join their Trip Pass</button></div></details>';
    }
    if (st.has_pass && st.role === "buyer") {
      h += '<details style="margin-top:8px"' + (code ? " open" : "") + '><summary>Travel companion</summary><p class="note">One person traveling with you can use this Trip Pass too, from their own phone. You share the same questions and rebuilds.</p>'
        + (st.has_companion ? '<p class="note"><strong>Your companion is added.</strong> A new code lets someone else join in their place.</p>' : "")
        + (code ? '<p>Send them this code: <strong style="font-size:22px;letter-spacing:2px">' + esc(code) + '</strong></p><p class="note">They sign in to OnCamino, make or open their own plan, and enter the code under "Joining a travel companion\'s Trip Pass?". It works once.</p>' : "")
        + '<div class="btns"><button type="button" data-a="tp-code">' + (code ? "Copy the code" : "Get a code for my companion") + "</button>"
        + (st.has_companion ? '<button type="button" data-a="tp-rmc">Remove my companion</button>' : "") + "</div></details>";
      if (st.refund_possible) { h += refundAsk ? '<div class="sum" role="alertdialog"><p>Request a refund? Your Trip Pass ends right away and the $30 goes back to your card. The map, your plan and SOS stay free.</p><div class="btns"><button type="button" data-a="tp-refyes">Yes, refund me</button><button type="button" data-a="tp-refno">Keep my pass</button></div></div>' : '<p class="note"><button type="button" class="ch" data-a="tp-ref">Request a refund</button></p>'; }
    }
    return h + '<p class="note">The map, the manual planner, your saved plan, offline maps and SOS are always free.</p></div>';
  }
  function paint() {
    var box = document.getElementById("ocp2"); if (!box) { return; }
    var anchor = document.getElementById("ocp2-acct"); if (!anchor) { return; }
    var ta = document.getElementById("oc-tp-q"); if (ta) { ask = ta.value; }
    var ce = document.getElementById("oc-tp-c"); if (ce) { comp = ce.value; }
    var had = document.activeElement && document.activeElement.id;
    var el = document.getElementById("oc-tp"), tmp = document.createElement("div"); tmp.innerHTML = html();
    if (el) { el.parentNode.replaceChild(tmp.firstChild, el); } else { anchor.parentNode.insertBefore(tmp.firstChild, anchor.nextSibling); }
    if (showReply) { showReply = false; var rp = document.getElementById("oc-tp-reply"); if (rp && rp.scrollIntoView) { try { rp.scrollIntoView({ block: "start", behavior: "smooth" }); } catch (e) { rp.scrollIntoView(); } } return; }
    if (had === "oc-tp-q" || had === "oc-tp-c") { var f = document.getElementById(had); if (f) { f.focus(); try { f.setSelectionRange(f.value.length, f.value.length); } catch (e) {} } }
  }
  /* Speak a question (Safari and Chrome speech recognition); the words go into the box, then "Ask the Guide" sends them */
  var SR = window.SpeechRecognition || window.webkitSpeechRecognition, hearing = null;
  function listen() {
    if (hearing) { try { hearing.stop(); } catch (e) {} return; }
    var ta = document.getElementById("oc-tp-q"), start = ta ? ta.value.trim() : "", r;
    try { r = new SR(); } catch (e) { msg = "Speaking isn't available in this browser. Use the microphone on your keyboard instead."; paint(); return; }
    var L = { en: "en-US", es: "es-ES", de: "de-DE", fr: "fr-FR", it: "it-IT", pt: "pt-PT", ko: "ko-KR" }[LANG] || "en-US";
    r.lang = L; r.interimResults = true; r.continuous = false;
    r.onresult = function (ev) { var txt = ""; for (var i = 0; i < ev.results.length; i++) { txt += ev.results[i][0].transcript; } var f = document.getElementById("oc-tp-q"); ask = (start ? start + " " : "") + txt; if (f) { f.value = ask; } };
    r.onerror = function (ev) { msg = ev.error === "not-allowed" ? "Allow the microphone for oncamino.app to speak your question, or use the microphone on your keyboard." : "I didn't catch that. Try again or type your question."; };
    r.onend = function () { hearing = null; paint(); };
    hearing = r; msg = ""; paint();
    try { r.start(); } catch (e) { hearing = null; paint(); }
  }
  function sendAsk(rebuild, confirm) {
    var ta = document.getElementById("oc-tp-q"), text = (ta ? ta.value : ask).trim();
    if (!text) { msg = "Type your question first."; paint(); return; }
    ask = text; msg = ""; reply = null; planOffer = null;
    var body = { text: text, trip: snapshot() }; if (rebuild) { body.rebuild = true; body.confirm = !!confirm; }
    call("ask", body, function (s, j) {
      if (s === 409 && j.error === "confirm") { confirmRb = j.message; return; }
      confirmRb = null;
      if (s === 200) { reply = j; reply.q = text; var tq = document.getElementById("oc-tp-q"); if (tq) { tq.value = ""; } ask = ""; showReply = true; if (j.plan) { planOffer = j.plan; } if (j.warning && !j.free) { msg = j.warning; } else if (j.free && j.warning) { msg = j.warning; } load(true); }
      else { msg = j.message || "Something went wrong. Nothing was counted."; if (j.error === "free_used_up" || j.error === "no_pass" || j.error === "expired" || /used_up/.test(j.error || "")) { load(true); } }
    });
  }
  /* "Use this plan": the planner rebuilds from the Guide's inputs with its own rules; booked nights stay */
  function adopt() {
    var p = plan(), i = planOffer && planOffer.inputs; if (!p || !i) { return; }
    p.start = i.start; p.date = i.date; p.mode = i.mode; p.pace = i.pace; p.rest = i.rest; p.bed = i.bed === "albergue" ? "albergue" : (p.bed === "hotel" ? "hotel" : "private"); p.end = i.end || "";
    p.fx = {}; p.rs = {}; p.snap = null; p.upd = Date.now();
    S("ocPlan2", JSON.stringify(p)); S("ocp2Dirty", "1");
    try { if (window.OCP2_SYNC) { window.OCP2_SYNC(p); } if (window.OCP2_REFRESH) { window.OCP2_REFRESH(); } } catch (e) { if (window.console) { console.error("[OnCamino Trip Pass]", e); } }
    planOffer = null; msg = "Your plan is rebuilt. Check each day below; your booked nights are kept."; synced = ""; setTimeout(function () { load(true); }, 1500);
  }

  document.addEventListener("click", function (ev) {
    var t = ev.target.closest ? ev.target.closest("#oc-tp [data-a]") : null; if (!t) { return; }
    var a = t.getAttribute("data-a"); if (a.indexOf("tp-") !== 0) { return; }
    ev.preventDefault(); ev.stopPropagation();
    if (a === "tp-chip") { if (busy) { return; } var f = document.getElementById("oc-tp-q"); if (f) { f.value = t.getAttribute("data-t"); } ask = t.getAttribute("data-t"); sendAsk(false); return; }
    if (a === "tp-mic") { listen(); return; }
    if (a === "tp-ask") { sendAsk(false); return; }
    if (a === "tp-rb") { sendAsk(true, false); return; }
    if (a === "tp-rbyes") { sendAsk(true, true); return; }
    if (a === "tp-rbno") { confirmRb = null; paint(); return; }
    if (a === "tp-use") { adopt(); return; }
    if (a === "tp-keep") { planOffer = null; msg = "Kept your current plan. The rebuild still counted, because the Guide made the plan."; paint(); return; }
    if (a === "tp-sos") { var b = document.getElementById("oc-sos-top") || document.querySelector("#tsll-loc-btn,[id*=sos] button"); if (b) { b.click(); } else { location.href = "tel:112"; } return; }
    if (a === "tp-buy") { var d = dates(); if (!d) { msg = "Make your plan first, so the pass knows your trip dates."; paint(); return; } call("checkout", { planned_start: d.start, planned_finish: d.finish, back: location.pathname }, function (s, j) { if (s === 200 && j.url) { location.href = j.url; } else { msg = j.message || "Checkout isn't available right now."; } }); return; }
    if (a === "tp-code") {
      if (code) { try { navigator.clipboard.writeText(code).then(function () { msg = "Code copied. Paste it in a message to your companion."; paint(); }, function () {}); } catch (e) {} return; }
      call("invite", {}, function (s, j) { if (s === 200) { code = j.code; msg = ""; } else { msg = j.message || ""; } }); return;
    }
    if (a === "tp-rmc") { call("remove_companion", {}, function (s, j) { msg = j.message || ""; code = ""; load(true); }); return; }
    if (a === "tp-join") { var ce = document.getElementById("oc-tp-c"); comp = ce ? ce.value.trim() : ""; if (!comp) { msg = "Type the code first."; paint(); return; } call("join", { code: comp }, function (s, j) { msg = j.message || ""; if (s === 200) { comp = ""; load(true); } }); return; }
    if (a === "tp-ref") { refundAsk = true; paint(); return; }
    if (a === "tp-refno") { refundAsk = false; paint(); return; }
    if (a === "tp-refyes") { refundAsk = false; call("refund", {}, function (s, j) { msg = j.message || ""; reply = null; load(true); }); return; }
  }, true);

  /* draw next to the account box whenever the planner redraws its plan view; refresh status when it opens */
  var mo = new MutationObserver(function () { if (document.getElementById("ocp2-acct") && !document.getElementById("oc-tp")) { paint(); load(false); } });
  function watch() { if (document.body) { mo.observe(document.body, { childList: true, subtree: true }); } else { setTimeout(watch, 200); } }
  watch();
  if (document.getElementById("ocp2-acct")) { paint(); load(false); }
  if (/[?&]pass=ok\b/.test(q)) { msg = "Thank you! Your AI Trip Pass is being added to this trip. It can take a few seconds."; setTimeout(function () { load(true); }, 3000); setTimeout(function () { load(true); }, 9000); }
  if (/[?&]pass=cancel\b/.test(q)) { msg = "Checkout was canceled. Nothing was charged."; }
  window.addEventListener("focus", function () { load(false); });
})();
