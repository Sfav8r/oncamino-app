// OnCamino AI Trip Pass: request handling, independent of Supabase, Stripe and the AI vendor (passed in as deps),
// so the same code runs in the Edge Function and in the tests.
//
// deps = {
//   sql(name, args)            -> calls trippass.<name>(...) and returns its result (errors carry the tp_* code)
//   user(req)                  -> { id } of the signed-in user, or null
//   now()                      -> Date (tests move the clock)
//   ai.classify(text, ctx)     -> { topic: "camino"|"off_topic"|"emergency", kind: "question"|"rebuild"|"stage_edit", usage }
//   ai.answer(text, ctx, kind) -> { reply, plan_request?, sources?, usage }        (throws on failure)
//   ai.cost(usage)             -> USD
//   stripe.checkout(args)      -> { url, id }   (test mode only in staging)
//   stripe.verify(rawBody, signatureHeader) -> event object, or throws
// }

export const SOS_REPLY = "If you or someone with you is hurt, lost or in danger, call 112 now. Open the SOS screen in OnCamino (the red SOS button): it shows your exact location to read to the emergency services and works without the Trip Pass. Nothing was taken from your Trip Pass.";
export const OFF_TOPIC_REPLY = "I can only help with the Camino and planning your Camino trip: routes, stages, rest days, beds, packing, luggage transfer, e-bike charging or changing your plan. This question wasn't counted.";
export const NO_BOOKING_NOTE = "I can't make, change or cancel bookings. Use the booking links in your plan, or contact the place directly.";
export const FREE_NOTE = "The map, the manual planner, your saved itinerary, offline maps and SOS stay free.";

// Words that mean "send them to SOS now", checked before any AI call so it works even if the AI is down.
const EMERGENCY = /\b(112|911|999|emergency|ambulance|bleeding|unconscious|heart attack|can'?t breathe|broken (leg|ankle|arm)|fell and|i'?m lost|we'?re lost|got lost|help me|attacked|assault|stalk|following me|chest pain|stroke|hypotherm|heat ?stroke|socorro|ayuda|perdid[oa]|herid[oa])\b/i;

const ERR = {
  tp_no_pass: [402, "no_pass", "This trip has no AI Trip Pass. " + FREE_NOTE],
  tp_expired: [403, "expired", "Your AI Trip Pass for this trip has ended. " + FREE_NOTE],
  tp_questions_used_up: [429, "questions_used_up", "You've used all the questions in your AI Trip Pass. There are no extra charges. " + FREE_NOTE],
  tp_rebuilds_used_up: [429, "rebuilds_used_up", "You've used all the full itinerary rebuilds in your AI Trip Pass. You can still change single stages with the planner's buttons, and ask questions. " + FREE_NOTE],
  tp_slow_down: [429, "slow_down", "That's a lot of questions in a few minutes. Please wait a moment and try again. Nothing was counted."],
  tp_trip_too_far: [400, "trip_too_far", "Your trip ends more than 12 months from today, so a pass bought now would run out before you finish. Buy it within 12 months of your finish date."],
  tp_trip_over: [400, "trip_over", "That trip's finish date is more than 14 days ago."],
  tp_wrong_amount: [400, "wrong_amount", "The payment didn't match the Trip Pass price."],
};
function code(e) { var m = String((e && e.message) || e).match(/tp_[a-z_]+/); return m ? m[0] : null; }
function fail(e) { var c = code(e), x = ERR[c]; if (!x) { throw e; } return { status: x[0], body: { error: x[1], message: x[2] } }; }
const ok = (body) => ({ status: 200, body });

// Only a minimal, approved snapshot of the trip reaches the AI: route, travel mode, and each stage's towns, date and
// distance. Never names, booking references, payment data or live coordinates (prototype rule, kept).
export function tripSnapshot(t) {
  if (!t || typeof t !== "object") { return null; }
  const mode = ["foot", "bike", "ebike"].includes(t.mode) ? t.mode : null;
  const route = ["frances", "central", "coastal", "ingles"].includes(t.route) ? t.route : "frances";
  const clean = (v, n) => String(v == null ? "" : v).replace(/[^\p{L}\p{N} .,'()\/-]/gu, "").slice(0, n);
  const stages = (Array.isArray(t.stages) ? t.stages : []).slice(0, 90).map((x) => ({
    from: clean(x && x.from, 60), to: clean(x && x.to, 60),
    date: /^\d{4}-\d\d-\d\d$/.test(String(x && x.date)) ? x.date : undefined,
    km: Number.isFinite(+(x && x.km)) ? Math.round(+x.km * 10) / 10 : undefined,
    nights: Number.isInteger(x && x.nights) && x.nights > 0 && x.nights < 8 ? x.nights : undefined,
  }));
  return { route, mode, stages };
}

export function warnText(st) {
  var w = st.warnings || [], out = [];
  if (w.includes("questions_low")) { out.push("Only " + st.questions_left + " questions left in your AI Trip Pass."); }
  if (w.includes("rebuilds_low")) { out.push("Only " + st.rebuilds_left + " full itinerary rebuild" + (st.rebuilds_left === 1 ? "" : "s") + " left."); }
  if (w.includes("ends_soon")) { out.push("Your AI Trip Pass ends " + String(st.expires_at).slice(0, 10) + "."); }
  return out.join(" ");
}

export async function handle(action, req, deps) {
  var u = await deps.user(req);
  if (action === "webhook") { return webhook(req, deps); }
  if (!u) { return { status: 401, body: { error: "sign_in", message: "Sign in to use the AI Trip Pass." } }; }
  var b = req.body || {}, trip = String(b.trip_ref || "");
  if (!trip) { return { status: 400, body: { error: "trip", message: "Choose a saved trip first." } }; }
  var at = deps.now();

  if (action === "status") {
    var st = await deps.sql("status", { p_user: u.id, p_trip: trip, p_at: at });
    st.warning = st.has_pass ? warnText(st) : ""; return ok(st);
  }

  if (action === "checkout") {
    if (!/^\d{4}-\d\d-\d\d$/.test(String(b.planned_finish || ""))) { return { status: 400, body: { error: "finish", message: "Set your trip's finish date first." } }; }
    var cur = await deps.sql("status", { p_user: u.id, p_trip: trip, p_at: at });
    if (cur.has_pass) { return { status: 409, body: { error: "already", message: "This trip already has an AI Trip Pass." } }; }
    var fin = new Date(b.planned_finish + "T00:00:00Z");
    if (fin.getTime() + 15 * 864e5 <= at.getTime()) { return fail(new Error("tp_trip_over")); }
    var cap = new Date(at.getTime()); cap.setUTCMonth(cap.getUTCMonth() + (cur.max_months || 12));
    if (fin.getTime() + 14 * 864e5 > cap.getTime()) { return fail(new Error("tp_trip_too_far")); } /* the pass would run out before the trip ends */
    var s = await deps.stripe.checkout({ amount: cur.price_cents, currency: cur.currency, user_id: u.id, trip_ref: trip, planned_finish: b.planned_finish });
    return ok({ url: s.url, session: s.id });
  }

  if (action === "update_finish") {
    try { var p = await deps.sql("update_finish", { p_user: u.id, p_trip: trip, p_finish: b.planned_finish }); return ok({ planned_finish: p.planned_finish, expires_at: p.expires_at, hard_max_at: p.hard_max_at }); }
    catch (e) { return fail(e); }
  }

  if (action === "ask") {
    var text = String(b.text || "").slice(0, 2000).trim();
    if (!text) { return { status: 400, body: { error: "empty", message: "Type or say your question." } }; }
    // 1. Emergencies go to SOS first, whatever the pass state, and are never counted.
    if (EMERGENCY.test(text)) { await deps.sql("log_uncounted", { p_user: u.id, p_trip: trip, p_state: "sos", p_tin: 0, p_tout: 0, p_cost: 0, p_model: "rule" }); return ok({ reply: SOS_REPLY, sos: true, counted: false }); }
    // 2. Pass checks before any paid AI call.
    var st2 = await deps.sql("status", { p_user: u.id, p_trip: trip, p_at: at });
    if (!st2.has_pass) { return fail(new Error("tp_no_pass")); }
    if (!st2.active) { return fail(new Error("tp_expired")); }
    // A full rebuild only comes from the "Rebuild my plan" button, after the user confirms it uses one rebuild.
    var wantRebuild = b.rebuild === true;
    if (wantRebuild) {
      if (st2.rebuilds_left <= 0) { return fail(new Error("tp_rebuilds_used_up")); }
      if (b.confirm !== true) { return { status: 409, body: { error: "confirm", rebuilds_left: st2.rebuilds_left, message: "This uses 1 of your " + st2.rebuilds_left + " full itinerary rebuild" + (st2.rebuilds_left === 1 ? "" : "s") + ". Continue?" } }; }
    }
    // 3. Topic check (cheap model). Off-topic is declined and not counted; an emergency the rule missed goes to SOS.
    var cl;
    try { cl = await deps.ai.classify(text, { trip: tripSnapshot(b.trip) }); }
    catch (e) { return { status: 503, body: { error: "ai_down", message: "The Guide couldn't answer just now. Nothing was counted. Try again in a moment.", counted: false } }; }
    var cc = deps.ai.cost(cl.usage);
    if (cl.topic === "emergency") { await deps.sql("log_uncounted", { p_user: u.id, p_trip: trip, p_state: "sos", p_tin: cl.usage.in, p_tout: cl.usage.out, p_cost: cc, p_model: cl.model }); return ok({ reply: SOS_REPLY, sos: true, counted: false }); }
    if (cl.topic !== "camino") { await deps.sql("log_uncounted", { p_user: u.id, p_trip: trip, p_state: "declined", p_tin: cl.usage.in, p_tout: cl.usage.out, p_cost: cc, p_model: cl.model }); return ok({ reply: OFF_TOPIC_REPLY, declined: true, counted: false }); }
    // 4. Hold one slot. Only the button makes a rebuild; anything else (a one-stage edit too) is a question.
    var kind = wantRebuild ? "rebuild" : "question", ev, hint = !wantRebuild && cl.kind === "rebuild";
    try { ev = await deps.sql("reserve", { p_user: u.id, p_trip: trip, p_kind: kind, p_at: at }); } catch (e) { return fail(e); }
    // 5. Answer. A failure (error, empty reply, a rebuild without a plan) frees the slot.
    var an;
    try {
      an = await deps.ai.answer(text, { trip: tripSnapshot(b.trip), sources: deps.sources ? await deps.sources() : "" }, kind);
      if (!an || !String(an.reply || "").trim()) { throw new Error("empty reply"); }
      if (kind === "rebuild") {
        // counted only if the planner engine builds a real plan from what the AI proposed
        var built = an.plan_request && deps.buildPlan ? deps.buildPlan(an.plan_request, tripSnapshot(b.trip)) : null;
        if (!built) { var eb = new Error("rebuild didn't build"); eb.usage = an.usage; eb.model = an.model; throw eb; }
        an.plan = built;
      }
    } catch (e) {
      var u2 = (e && e.usage) || { in: 0, out: 0 };
      await deps.sql("release", { p_event: ev, p_in: u2.in, p_out: u2.out, p_cost: deps.ai.cost(u2) + cc, p_model: (e && e.model) || "" });
      return { status: 503, body: { error: kind === "rebuild" ? "rebuild_failed" : "ai_failed", message: kind === "rebuild" ? "The Guide couldn't make a plan the planner can build from that. Nothing was counted, so your rebuild is still there. Try saying it differently." : "The Guide couldn't finish that answer. Nothing was counted. Try again in a moment.", counted: false } };
    }
    await deps.sql("commit", { p_event: ev, p_in: an.usage.in, p_out: an.usage.out, p_cost: deps.ai.cost(an.usage) + cc, p_model: an.model });
    var st3 = await deps.sql("status", { p_user: u.id, p_trip: trip, p_at: at });
    if (hint) { an.reply += "\n\nTo rebuild your whole plan, tap “Rebuild my whole plan”. This answer counted as a question, not a rebuild."; }
    return ok({ reply: an.reply, kind: kind, plan: kind === "rebuild" ? an.plan : null, sources: an.sources || [], counted: true,
      questions_left: st3.questions_left, rebuilds_left: st3.rebuilds_left, warning: warnText(st3) });
  }
  return { status: 404, body: { error: "action" } };
}

// Stripe sends checkout.session.completed; only a paid, test-mode (staging) session with our metadata grants a pass.
async function webhook(req, deps) {
  var evt;
  try { evt = await deps.stripe.verify(req.raw, req.signature); } catch (e) { return { status: 400, body: { error: "signature" } }; }
  if (evt.type !== "checkout.session.completed") { return ok({ ignored: evt.type }); }
  var s = evt.data.object, m = s.metadata || {};
  if (deps.liveAllowed !== true && (evt.livemode || s.livemode)) { return { status: 400, body: { error: "live_mode_refused" } }; }
  if (s.payment_status !== "paid" || !m.user_id || !m.trip_ref || !m.planned_finish) { return { status: 400, body: { error: "incomplete" } }; }
  try {
    var p = await deps.sql("grant_pass", { p_user: m.user_id, p_trip: m.trip_ref, p_finish: m.planned_finish, p_payment: s.id, p_amount: s.amount_total, p_currency: s.currency, p_at: new Date(s.created * 1000) });
    if (p.review) { return ok({ pass: p.id, expires_at: p.expires_at, review: p.review }); }
    return ok({ pass: p.id, expires_at: p.expires_at });
  } catch (e) { return fail(e); }
}
