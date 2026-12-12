// OnCamino AI Trip Pass: request handling, independent of Supabase, Stripe and the AI vendor (passed in as deps),
// so the same code runs in the Edge Function and in the tests.
//
// deps = {
//   sql(name, args)            -> calls trippass.<name>(...) and returns its result (errors carry the tp_* code)
//   user(req)                  -> { id } of the signed-in user, or null
//   findUser(email)            -> user id for an OnCamino account email, or null (companions)
//   now()                      -> Date (tests move the clock)
//   ai.classify(text, ctx)     -> { topic: "camino"|"off_topic"|"emergency", kind, usage, model }
//   ai.answer(text, ctx, kind) -> { reply, plan_request?, usage, model }         (throws on failure)
//   ai.cost(usage)             -> USD
//   buildPlan(request, trip)   -> a plan built by the planner engine, or null
//   stripe.checkout(args)      -> { url, id }   (test mode only in staging)
//   stripe.verify(rawBody, signatureHeader) -> event object, or throws
//   sources()                  -> dated, confirmed facts the Guide may call confirmed
// }
import { t } from "./messages.js";

// Words that mean "send them to SOS now", checked before any AI call so it works even if the AI is down.
const EMERGENCY = /\b(112|911|999|emergency|ambulance|bleeding|unconscious|heart attack|can'?t breathe|broken (leg|ankle|arm)|fell and|fallen|(?:i'?m|i am|we'?re|we are|are|is|got|getting|been) lost|lost the (?:trail|path|way|route)|can'?t walk|injur(?:ed|y)|hurt|help me|attacked|assault|stalk|following me|chest pain|stroke|hypotherm|heat ?stroke|socorro|ayuda|perdid[oa]s?|herid[oa]s?|emergencia|notfall|hilfe|verletzt|verlaufen|urgence|au secours|bless[ée]e?s?|perdus?|aiuto|emergenza|ferit[oaie]|perdut[oaie]|smarrit[oaie]|emerg[êe]ncia|ferid[oa])\b/i;
const EMERGENCY_KO = /응급|도와\s?주세요|살려\s?주세요|다쳤|길을\s?잃/; // Korean has no word boundaries for \b

const ERR = {
  tp_no_pass: [402, "no_pass"], tp_expired: [403, "expired"], tp_questions_used_up: [429, "questions_used_up"],
  tp_rebuilds_used_up: [429, "rebuilds_used_up"], tp_free_used_up: [402, "free_used_up"], tp_slow_down: [429, "slow_down"],
  tp_trip_too_far: [400, "trip_too_far"], tp_trip_over: [400, "trip_over"], tp_wrong_amount: [400, "wrong_amount"],
  tp_refund_started: [400, "refund_started"], tp_refund_used: [400, "refund_used"], tp_companion_self: [400, "companion_self"], tp_code_unknown: [404, "code_unknown"],
};
const FREE_AFTER = new Set(["no_pass", "expired", "questions_used_up", "free_used_up"]);
function code(e) { var m = String((e && e.message) || e).match(/tp_[a-z_]+/); return m ? m[0] : null; }
function fail(e, lang, n) {
  var c = code(e), x = ERR[c]; if (!x) { throw e; }
  var msg = t(lang, x[1], n); if (FREE_AFTER.has(x[1])) { msg += " " + t(lang, "free_note"); }
  return { status: x[0], body: { error: x[1], message: msg } };
}
const ok = (body) => ({ status: 200, body });
const bad = (status, error, message) => ({ status, body: { error, message } });

// Only a minimal, approved snapshot of the trip reaches the AI: route, travel mode, and each stage's towns, date and
// distance. Never names, booking references, payment data or live coordinates (prototype rule, kept).
export function tripSnapshot(x) {
  if (!x || typeof x !== "object") { return null; }
  const mode = ["foot", "bike", "ebike"].includes(x.mode) ? x.mode : null;
  const route = ["frances", "central", "coastal", "ingles"].includes(x.route) ? x.route : "frances";
  const clean = (v, n) => String(v == null ? "" : v).replace(/[^\p{L}\p{N} .,'()\/-]/gu, "").slice(0, n);
  const stages = (Array.isArray(x.stages) ? x.stages : []).slice(0, 90).map((s) => ({
    from: clean(s && s.from, 60), to: clean(s && s.to, 60),
    date: /^\d{4}-\d\d-\d\d$/.test(String(s && s.date)) ? s.date : undefined,
    km: Number.isFinite(+(s && s.km)) ? Math.round(+s.km * 10) / 10 : undefined,
    nights: Number.isInteger(s && s.nights) && s.nights > 0 && s.nights < 8 ? s.nights : undefined,
  }));
  return { route, mode, stages };
}

export function warnText(st, lang) {
  var w = st.warnings || [], out = [];
  if (w.includes("questions_low")) { out.push(t(lang, "questions_low", st.questions_left)); }
  if (w.includes("rebuilds_low")) { out.push(t(lang, "rebuilds_low", st.rebuilds_left)); }
  if (w.includes("ends_soon")) { out.push(t(lang, "ends_soon", null, String(st.expires_at).slice(0, 10))); }
  return out.join(" ");
}
const isDate = (s) => /^\d{4}-\d\d-\d\d$/.test(String(s || "")) && !isNaN(new Date(s + "T00:00:00Z"));

export async function handle(action, req, deps) {
  if (action === "webhook") { return webhook(req, deps); }
  var b = req.body || {}, lang = String(b.lang || "en").slice(0, 2).toLowerCase();
  var u = await deps.user(req);
  if (!u) { return bad(401, "sign_in", t(lang, "sign_in")); }
  var trip = String(b.trip_ref || "");
  if (!trip) { return bad(400, "trip", t(lang, "trip")); }
  var at = deps.now();
  const status = () => deps.sql("status", { p_user: u.id, p_trip: trip, p_at: at });

  if (action === "status") {
    var st = await status(); st.warning = st.has_pass ? warnText(st, lang) : ""; return ok(st);
  }

  if (action === "checkout") {
    if (!isDate(b.planned_finish) || !isDate(b.planned_start) || b.planned_start > b.planned_finish) { return bad(400, "dates", t(lang, "dates")); }
    var cur = await status();
    if (cur.has_pass) { return bad(409, "already", t(lang, "already")); }
    var fin = new Date(b.planned_finish + "T00:00:00Z");
    if (fin.getTime() + 15 * 864e5 <= at.getTime()) { return fail(new Error("tp_trip_over"), lang); }
    var cap = new Date(at.getTime()); cap.setUTCMonth(cap.getUTCMonth() + (cur.max_months || 12));
    if (fin.getTime() + 14 * 864e5 > cap.getTime()) { return fail(new Error("tp_trip_too_far"), lang); } // the pass would run out before the trip ends
    var s = await deps.stripe.checkout({ amount: cur.price_cents, currency: cur.currency, user_id: u.id, trip_ref: trip, planned_finish: b.planned_finish, planned_start: b.planned_start, lang, back: b.back });
    return ok({ url: s.url, session: s.id });
  }

  if (action === "update_finish") {
    if (!isDate(b.planned_finish) || (b.planned_start && !isDate(b.planned_start))) { return bad(400, "dates", t(lang, "dates")); }
    try { var p = await deps.sql("update_finish", { p_user: u.id, p_trip: trip, p_finish: b.planned_finish, p_start: b.planned_start || null }); return ok({ planned_start: p.planned_start, planned_finish: p.planned_finish, expires_at: p.expires_at, hard_max_at: p.hard_max_at }); }
    catch (e) { var stu = await status(); if (stu.has_pass && stu.role === "companion") { return bad(403, "buyer_only", t(lang, "buyer_only")); } return fail(e, lang); }
  }

  if (action === "companion") {
    var stc = await status();
    if (stc.has_pass && stc.role !== "buyer") { return bad(403, "buyer_only", t(lang, "buyer_only")); }
    var email = String(b.email || "").trim().toLowerCase();
    var cid = email ? await deps.findUser(email) : null;
    if (!cid) { return bad(404, "companion_unknown", t(lang, "companion_unknown")); }
    try { await deps.sql("set_companion", { p_user: u.id, p_trip: trip, p_companion: cid }); return ok({ message: t(lang, "companion_ok", null, email) }); }
    catch (e) { return fail(e, lang); }
  }

  if (action === "invite") {
    var sti = await status();
    if (!sti.has_pass || sti.role !== "buyer") { return bad(403, "buyer_only", t(lang, "buyer_only")); }
    try { var code = await deps.sql("invite_code", { p_user: u.id, p_trip: trip, p_new: b.new === true }); return ok({ code, message: t(lang, "invite", null, code) }); }
    catch (e) { return fail(e, lang); }
  }

  if (action === "join") {
    var stj = await status();
    if (stj.has_pass && stj.role === "buyer") { return bad(409, "already", t(lang, "already")); }
    try { await deps.sql("join_pass", { p_user: u.id, p_trip: trip, p_code: String(b.code || "").slice(0, 20), p_at: at }); return ok({ message: t(lang, "joined") }); }
    catch (e) { return fail(e, lang); }
  }

  if (action === "remove_companion") {
    var stx = await status();
    if (!stx.has_pass || stx.role !== "buyer") { return bad(403, "buyer_only", t(lang, "buyer_only")); }
    try { await deps.sql("remove_companion", { p_user: u.id, p_trip: trip }); return ok({ message: t(lang, "companion_removed") }); }
    catch (e) { return fail(e, lang); }
  }

  if (action === "refund") {
    var str = await status();
    if (str.has_pass && str.role !== "buyer") { return bad(403, "buyer_only", t(lang, "buyer_only")); }
    try { var pr = await deps.sql("request_refund", { p_user: u.id, p_trip: trip, p_at: at }); if (deps.notifyRefund) { await deps.notifyRefund(pr); } return ok({ message: t(lang, "refund_ok"), refund_state: pr.refund_state }); }
    catch (e) { return fail(e, lang, 10); }
  }

  if (action === "ask") {
    var text = String(b.text || "").slice(0, 2000).trim();
    if (!text) { return bad(400, "empty", t(lang, "empty")); }
    // 1. Emergencies go to SOS first, whatever the pass state, and are never counted.
    if (EMERGENCY.test(text) || EMERGENCY_KO.test(text)) { await deps.sql("log_uncounted", { p_user: u.id, p_trip: trip, p_state: "sos", p_tin: 0, p_tout: 0, p_cost: 0, p_model: "rule", p_lang: lang }); return ok({ reply: t(lang, "sos"), sos: true, counted: false }); }
    // 2. Pass checks before any paid AI call. Without a pass: the account's free questions, never a rebuild.
    var st2 = await status(), free = !st2.has_pass;
    if (free && (b.rebuild === true || !(st2.free_left > 0))) { return fail(new Error(st2.free_questions && st2.free_left === 0 && b.rebuild !== true ? "tp_free_used_up" : "tp_no_pass"), lang, st2.free_questions); }
    if (!free && !st2.active) { return fail(new Error("tp_expired"), lang); }
    // A full rebuild only comes from the "Rebuild my whole plan" button, after the user confirms it uses one rebuild.
    var wantRebuild = !free && b.rebuild === true;
    if (wantRebuild) {
      if (st2.rebuilds_left <= 0) { return fail(new Error("tp_rebuilds_used_up"), lang); }
      if (b.confirm !== true) { return { status: 409, body: { error: "confirm", rebuilds_left: st2.rebuilds_left, message: t(lang, "confirm", st2.rebuilds_left) } }; }
    }
    // 3. Topic check (cheap model). Off-topic is declined and not counted; an emergency the rule missed goes to SOS.
    var snap = tripSnapshot(b.trip), cl;
    try { cl = await deps.ai.classify(text, { trip: snap }); }
    catch (e) { console.error("[trip-pass] classify failed", String((e && e.message) || e)); return { status: 503, body: { error: "ai_failed", message: t(lang, "ai_failed"), counted: false, detail: String((e && e.message) || "").slice(0, 40) } }; }
    var cc = deps.ai.cost(cl.usage);
    if (cl.topic === "emergency") { await deps.sql("log_uncounted", { p_user: u.id, p_trip: trip, p_state: "sos", p_tin: cl.usage.in, p_tout: cl.usage.out, p_cost: cc, p_model: cl.model, p_lang: lang }); return ok({ reply: t(lang, "sos"), sos: true, counted: false }); }
    if (cl.topic !== "camino") { await deps.sql("log_uncounted", { p_user: u.id, p_trip: trip, p_state: "declined", p_tin: cl.usage.in, p_tout: cl.usage.out, p_cost: cc, p_model: cl.model, p_lang: lang }); return ok({ reply: t(lang, "off_topic"), declined: true, counted: false }); }
    // 4. Hold one slot. Only the button makes a rebuild; anything else (a one-stage edit too) is a question.
    var kind = wantRebuild ? "rebuild" : "question", ev, hint = !wantRebuild && !free && cl.kind === "rebuild";
    try { ev = await deps.sql("reserve", { p_user: u.id, p_trip: trip, p_kind: kind, p_at: at, p_lang: lang }); } catch (e) { return fail(e, lang, st2.free_questions); }
    // 5. Answer. A failure (error, empty or cut-off reply, a rebuild the planner can't build) frees the slot.
    var an;
    try {
      an = await deps.ai.answer(text, { trip: snap, lang, sources: deps.sources ? await deps.sources() : "" }, kind);
      if (!an || !String(an.reply || "").trim()) { throw new Error("empty reply"); }
      if (kind === "rebuild") {
        var built = an.plan_request && deps.buildPlan ? await deps.buildPlan(an.plan_request, snap) : null;
        if (!built) { var eb = new Error("rebuild didn't build"); eb.usage = an.usage; eb.model = an.model; throw eb; }
        an.plan = built;
      }
    } catch (e) {
      var u2 = (e && e.usage) || { in: 0, out: 0 }; console.error("[trip-pass] answer failed", String((e && e.message) || e));
      await deps.sql("release", { p_event: ev, p_in: u2.in, p_out: u2.out, p_cost: deps.ai.cost(u2) + cc, p_model: (e && e.model) || "" });
      return { status: 503, body: { error: kind === "rebuild" ? "rebuild_failed" : "ai_failed", message: t(lang, kind === "rebuild" ? "rebuild_failed" : "ai_failed"), counted: false } };
    }
    await deps.sql("commit", { p_event: ev, p_in: an.usage.in, p_out: an.usage.out, p_cost: deps.ai.cost(an.usage) + cc, p_model: an.model });
    var st3 = await status();
    if (hint) { an.reply += "\n\n" + t(lang, "hint"); }
    var out = { reply: an.reply, kind, plan: kind === "rebuild" ? an.plan : null, counted: true, free };
    if (free) { out.free_left = st3.free_left; out.warning = st3.free_left === 1 ? t(lang, "free_left_one") : st3.free_left > 0 ? t(lang, "free_left", st3.free_left) : t(lang, "free_used_up", st3.free_questions); }
    else { out.questions_left = st3.questions_left; out.rebuilds_left = st3.rebuilds_left; out.warning = warnText(st3, lang); }
    return ok(out);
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
    var p = await deps.sql("grant_pass", { p_user: m.user_id, p_trip: m.trip_ref, p_finish: m.planned_finish, p_payment: s.id, p_amount: s.amount_total, p_currency: s.currency, p_at: new Date(s.created * 1000), p_start: m.planned_start || null });
    if (p.review) { return ok({ pass: p.id, expires_at: p.expires_at, review: p.review }); }
    return ok({ pass: p.id, expires_at: p.expires_at });
  } catch (e) { return fail(e, "en"); }
}
