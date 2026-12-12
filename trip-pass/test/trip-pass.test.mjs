// AI Trip Pass: server rules tested on a real Postgres engine (PGlite) with the staging migration.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { handle, tripSnapshot } from "../supabase/functions/trip-pass/core.js";
import { t, KEYS, LANGS } from "../supabase/functions/trip-pass/messages.js";
const SOS_REPLY = t("en", "sos"), OFF_TOPIC_REPLY = t("en", "off_topic");
import { makeAI } from "../supabase/functions/trip-pass/ai.js";
import { loadEngine, buildPlan } from "../supabase/functions/trip-pass/engine.js";
const ENGINE = loadEngine(fs.readFileSync(new URL("../supabase/functions/trip-pass/oncamino-engine.js", import.meta.url), "utf8"));
import { verifyStripe, signStripe } from "../supabase/functions/trip-pass/sig.js";

const MIG = fs.readFileSync(new URL("../supabase/migrations/20261212_trip_pass.sql", import.meta.url), "utf8")
  + "\n" + fs.readFileSync(new URL("../supabase/migrations/20261212b_companion_code.sql", import.meta.url), "utf8");
const WHSEC = "whsec_test_local";
const U1 = "11111111-1111-1111-1111-111111111111", U2 = "22222222-2222-2222-2222-222222222222", U3 = "33333333-3333-3333-3333-333333333333";
const EMAILS = { "monica@example.com": U2, "carol@example.com": U3 };

async function setup() {
  const db = new PGlite();
  // Supabase stand-ins: the auth schema and the roles the migration grants to.
  await db.exec(`create schema auth; create or replace function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.sub', true), '')::uuid $$;
    create role authenticated; create role service_role; create role anon;`);
  await db.exec(MIG);
  await db.exec("update trippass.config set rate_per_10min = 100000"); // the rate limit has its own test
  const sql = async (name, a) => {
    const ks = Object.keys(a), vals = ks.map((k) => (a[k] instanceof Date ? a[k].toISOString() : a[k]));
    const r = await db.query(`select to_jsonb(trippass.${name}(${ks.map((k, i) => `${k} => $${i + 1}`).join(", ")})) as r`, vals);
    return r.rows[0].r;
  };
  let clock = new Date("2026-12-12T10:00:00Z");
  const ai = {
    mode: "ok", calls: 0,
    cost: (u) => (u ? (u.in * 1 + u.out * 5) / 1e6 : 0),
    async classify(text) {
      this.calls++;
      if (this.mode === "classify_down") { throw new Error("down"); }
      const off = /\b(bitcoin|lasagna|write my essay|stock|python code|football)\b/i.test(text);
      const em = /twisted my knee badly and can't stand/i.test(text);
      const kind = /re-?plan (my|the) whole|rebuild|start over/i.test(text) ? "rebuild" : /day \d+|stop in|stage/i.test(text) ? "stage_edit" : "question";
      return { topic: em ? "emergency" : off ? "off_topic" : "camino", kind, usage: { in: 300, out: 10, model: "classify" }, model: "classify" };
    },
    async answer(text, ctx, kind) {
      if (this.mode === "fail") { const e = new Error("timeout"); e.usage = { in: 500, out: 0, model: "answer" }; throw e; }
      if (this.mode === "empty") { return { reply: "  ", usage: { in: 500, out: 0, model: "answer" }, model: "answer" }; }
      if (kind === "rebuild" && this.mode === "noplan") { return { reply: "Here is a new plan.", usage: { in: 900, out: 300, model: "answer" }, model: "answer" }; }
      if (kind === "rebuild" && this.mode === "badplan") { return { reply: "Here is a new plan.", plan_request: { start: "Atlantis", date: "2027-05-01" }, usage: { in: 900, out: 300, model: "answer" }, model: "answer" }; }
      return { reply: "Answer about the Camino.", plan_request: kind === "rebuild" ? { start: "Saint-Jean-Pied-de-Port", date: "2027-05-01", pace: 1 } : null, usage: { in: 1200, out: 250, model: "answer" }, model: "answer" };
    },
  };
  const deps = {
    sql, ai, now: () => clock, sources: async () => "", buildPlan: (r, sn) => buildPlan(ENGINE, r, sn),
    user: async (req) => (req.token ? { id: req.token } : null), findUser: async (e) => EMAILS[e] || null,
    stripe: { checkout: async (a) => ({ url: "https://checkout.stripe.test/s", id: "cs_test_" + a.trip_ref }), verify: (raw, sig) => verifyStripe(raw, sig, WHSEC, clock.getTime() / 1000) },
  };
  const call = (action, user, body) => handle(action, { token: user, body }, deps);
  const pay = async (user, trip, finish, opts = {}) => {
    const s = { id: opts.id || "cs_test_" + user.slice(0, 4) + trip, object: "checkout.session", payment_status: opts.status || "paid", amount_total: opts.amount ?? 3000, currency: "usd",
      livemode: !!opts.live, created: Math.floor(clock.getTime() / 1000), metadata: { user_id: user, trip_ref: trip, planned_finish: finish, planned_start: opts.start || "2027-04-15" } };
    const raw = JSON.stringify({ type: "checkout.session.completed", livemode: !!opts.live, data: { object: s } });
    const sig = opts.badSig ? "t=1,v1=00" : await signStripe(raw, WHSEC, Math.floor(clock.getTime() / 1000));
    return handle("webhook", { raw, signature: sig }, deps);
  };
  return { db, sql, deps, ai, call, pay, setClock: (d) => { clock = new Date(d); } };
}

test("purchase months before the trip: access starts at purchase, ends 14 days after the finish (Spain time)", async () => {
  const t = await setup();
  const r = await t.pay(U1, "trip-may", "2027-05-20");
  assert.equal(r.status, 200);
  const st = (await t.call("status", U1, { trip_ref: "trip-may" })).body;
  assert.equal(st.active, true); assert.equal(st.questions_left, 150); assert.equal(st.rebuilds_left, 10);
  assert.equal(new Date(st.expires_at).toISOString(), "2027-06-03T22:00:00.000Z"); // midnight 4 Jun, Madrid summer time
  assert.equal(new Date(st.hard_max_at).toISOString(), "2027-12-12T10:00:00.000Z");
  const a = await t.call("ask", U1, { trip_ref: "trip-may", text: "Which stages between Burgos and León have the fewest private rooms?" });
  assert.equal(a.status, 200); assert.equal(a.body.counted, true); assert.equal(a.body.questions_left, 149);
});

test("changing the finish date moves the expiry, keeps usage, never passes 12 months from purchase", async () => {
  const t = await setup(); await t.pay(U1, "trip", "2027-05-20");
  for (let i = 0; i < 3; i++) { await t.call("ask", U1, { trip_ref: "trip", text: "How do luggage transfers work?" }); }
  let r = await t.call("update_finish", U1, { trip_ref: "trip", planned_finish: "2027-06-10" });
  assert.equal(new Date(r.body.expires_at).toISOString(), "2027-06-24T22:00:00.000Z");
  r = await t.call("update_finish", U1, { trip_ref: "trip", planned_finish: "2028-03-01" });
  assert.equal(new Date(r.body.expires_at).toISOString(), "2027-12-12T10:00:00.000Z", "capped at 12 months from purchase");
  r = await t.call("update_finish", U1, { trip_ref: "trip", planned_finish: "2027-04-30" });
  assert.equal(new Date(r.body.expires_at).toISOString(), "2027-05-14T22:00:00.000Z", "an earlier finish ends the pass earlier");
  const st = (await t.call("status", U1, { trip_ref: "trip" })).body;
  assert.equal(st.questions_left, 147, "usage not reset"); assert.equal(new Date(st.hard_max_at).toISOString(), "2027-12-12T10:00:00.000Z");
  // a second purchase for the same trip is refused (no way to reset by buying again)
  assert.equal((await t.call("checkout", U1, { trip_ref: "trip", planned_start: "2027-05-01", planned_finish: "2027-06-10" })).status, 409);
  // another user's trip with the same name is theirs alone
  assert.equal((await t.call("update_finish", U2, { trip_ref: "trip", planned_finish: "2027-06-10" })).status, 402);
});

test("150 questions: warning near the end, then refused with no extra charge; failed replies free the slot", async () => {
  const t = await setup(); await t.pay(U1, "trip", "2027-05-20");
  let last;
  for (let i = 0; i < 135; i++) { last = await t.call("ask", U1, { trip_ref: "trip", text: "Where can I buy a SIM card?" }); }
  assert.equal(last.body.questions_left, 15); assert.match(last.body.warning, /Only 15 questions left/);
  t.ai.mode = "fail"; const f = await t.call("ask", U1, { trip_ref: "trip", text: "Best rest day town?" });
  assert.equal(f.status, 503); assert.equal(f.body.counted, false);
  t.ai.mode = "empty"; assert.equal((await t.call("ask", U1, { trip_ref: "trip", text: "Best rest day town?" })).status, 503);
  t.ai.mode = "classify_down"; assert.equal((await t.call("ask", U1, { trip_ref: "trip", text: "Best rest day town?" })).status, 503);
  t.ai.mode = "ok";
  assert.equal((await t.call("status", U1, { trip_ref: "trip" })).body.questions_left, 15, "failed replies not counted");
  for (let i = 0; i < 15; i++) { last = await t.call("ask", U1, { trip_ref: "trip", text: "Packing for May?" }); }
  assert.equal(last.body.questions_left, 0);
  const over = await t.call("ask", U1, { trip_ref: "trip", text: "One more?" });
  assert.equal(over.status, 429); assert.equal(over.body.error, "questions_used_up"); assert.match(over.body.message, /no extra charges/); assert.match(over.body.message, /stay free/);
  const ev = await t.db.query("select state, count(*)::int n from trippass.events group by state order by state");
  assert.deepEqual(ev.rows, [{ state: "counted", n: 150 }, { state: "failed", n: 2 }]);
});

test("rebuilds come only from the button, after confirming; one-stage edits and AI-guessed rebuilds are questions", async () => {
  const t = await setup(); await t.pay(U1, "trip", "2027-05-20");
  const e = await t.call("ask", U1, { trip_ref: "trip", text: "Move my stop on day 12 to Hontanas" });
  assert.equal(e.body.kind, "question"); assert.equal(e.body.rebuilds_left, 10); assert.equal(e.body.questions_left, 149);
  const g = await t.call("ask", U1, { trip_ref: "trip", text: "Re-plan my whole trip for June" });
  assert.equal(g.body.kind, "question", "the AI thinking it's a rebuild doesn't spend one"); assert.equal(g.body.rebuilds_left, 10); assert.equal(g.body.plan, null);
  assert.match(g.body.reply, /tap “Rebuild my whole plan”/);
  const c = await t.call("ask", U1, { trip_ref: "trip", text: "Start a week later", rebuild: true });
  assert.equal(c.status, 409); assert.equal(c.body.error, "confirm"); assert.match(c.body.message, /uses 1 of your 10 full itinerary rebuilds/);
  assert.equal(t.ai.calls, 2, "no AI call before confirming");
  const r = await t.call("ask", U1, { trip_ref: "trip", text: "Start a week later", rebuild: true, confirm: true });
  assert.equal(r.status, 200); assert.equal(r.body.kind, "rebuild"); assert.equal(r.body.rebuilds_left, 9); assert.equal(r.body.questions_left, 148);
  assert.equal(r.body.plan.inputs.start, "Saint-Jean-Pied-de-Port"); assert.ok(r.body.plan.days.length > 20, "a real plan from the engine");
});

test("a rebuild counts only when the planner builds it; 10 rebuilds, then questions still work", async () => {
  const t = await setup(); await t.pay(U1, "trip", "2027-05-20");
  for (const m of ["noplan", "badplan", "fail"]) {
    t.ai.mode = m; const f = await t.call("ask", U1, { trip_ref: "trip", text: "Start in June", rebuild: true, confirm: true });
    assert.equal(f.status, 503, m); assert.equal(f.body.counted, false); assert.equal(f.body.error, "rebuild_failed");
  }
  t.ai.mode = "ok"; assert.equal((await t.call("status", U1, { trip_ref: "trip" })).body.rebuilds_left, 10, "failed rebuilds not counted");
  let r;
  for (let i = 0; i < 10; i++) { r = await t.call("ask", U1, { trip_ref: "trip", text: "Start a week later", rebuild: true, confirm: true }); assert.equal(r.status, 200); }
  assert.equal(r.body.rebuilds_left, 0); assert.equal(r.body.questions_left, 150);
  const x = await t.call("ask", U1, { trip_ref: "trip", text: "Again please", rebuild: true, confirm: true });
  assert.equal(x.status, 429); assert.equal(x.body.error, "rebuilds_used_up"); assert.match(x.body.message, /single stages/);
  assert.equal((await t.call("ask", U1, { trip_ref: "trip", text: "Is Hontanas a good stop?" })).status, 200, "questions still work after rebuilds run out");
});

test("the server builds rebuilds with the planner engine: real towns, the trip's own mode and end", async () => {
  const snap = { mode: "ebike", route: "frances", stages: [{ from: "León", to: "Mansilla de las Mulas", date: "2027-05-03" }, { from: "Ponferrada", to: "Sarria" }] };
  const p = buildPlan(ENGINE, { pace: "easy", batteryWh: 625 }, snap);
  assert.equal(p.inputs.start, "León"); assert.equal(p.inputs.mode, "ebike"); assert.equal(p.inputs.end, "Sarria"); assert.equal(p.inputs.pace, 0);
  assert.equal(p.days[p.days.length - 1].n, "Sarria"); assert.equal(p.days[0].date, "2027-05-03");
  assert.equal(buildPlan(ENGINE, { start: "Atlantis", date: "2027-05-01" }, null), null);
  assert.equal(buildPlan(ENGINE, { start: "Sarria", end: "León", date: "2027-05-01" }, null), null, "end before start");
  assert.equal(buildPlan(ENGINE, { start: "Sarria", date: "May 1st" }, null), null);
});

test("rebuild warning before the last two; reservations can't overspend when requests overlap", async () => {
  const t = await setup(); await t.pay(U1, "trip", "2027-05-20");
  for (let i = 0; i < 8; i++) { await t.call("ask", U1, { trip_ref: "trip", text: "Rebuild my plan", rebuild: true, confirm: true }); }
  const st = (await t.call("status", U1, { trip_ref: "trip" })).body; assert.match(st.warning, /Only 2 full itinerary rebuilds left/);
  const at = new Date("2026-12-12T10:00:00Z");
  const a = await t.sql("reserve", { p_user: U1, p_trip: "trip", p_kind: "rebuild", p_at: at });
  const b = await t.sql("reserve", { p_user: U1, p_trip: "trip", p_kind: "rebuild", p_at: at });
  await assert.rejects(t.sql("reserve", { p_user: U1, p_trip: "trip", p_kind: "rebuild", p_at: at }), /tp_rebuilds_used_up/, "two held + eight used = ten");
  await t.sql("release", { p_event: a, p_in: 0, p_out: 0, p_cost: 0, p_model: "" });
  assert.ok(await t.sql("reserve", { p_user: U1, p_trip: "trip", p_kind: "rebuild", p_at: at }), "a released slot is free again");
  assert.ok(b);
});

test("off-topic questions are declined and not counted; emergencies go to SOS, even without a pass", async () => {
  const t = await setup(); await t.pay(U1, "trip", "2027-05-20");
  const o = await t.call("ask", U1, { trip_ref: "trip", text: "What's a good recipe for lasagna?" });
  assert.equal(o.body.reply, OFF_TOPIC_REPLY); assert.equal(o.body.counted, false);
  const s1 = await t.call("ask", U1, { trip_ref: "trip", text: "I fell and I'm bleeding near Foncebadón" });
  assert.equal(s1.body.reply, SOS_REPLY); assert.equal(s1.body.sos, true);
  const s2 = await t.call("ask", U1, { trip_ref: "trip", text: "I twisted my knee badly and can't stand" });
  assert.equal(s2.body.sos, true, "emergency caught by the topic check too");
  assert.equal((await t.call("status", U1, { trip_ref: "trip" })).body.questions_left, 150);
  const s3 = await t.call("ask", U3, { trip_ref: "none", text: "Help me, we're lost in fog" });
  assert.equal(s3.body.sos, true, "SOS answer without any pass");
});

test("expiry: after finish + 14 days the Guide stops, and the 12-month cap applies to late trips", async () => {
  const t = await setup(); await t.pay(U1, "trip", "2027-05-20");
  t.setClock("2027-06-03T21:59:00Z"); assert.equal((await t.call("ask", U1, { trip_ref: "trip", text: "Bus from Santiago to the airport?" })).status, 200);
  t.setClock("2027-06-03T22:00:00Z");
  const e = await t.call("ask", U1, { trip_ref: "trip", text: "Bus from Santiago to the airport?" });
  assert.equal(e.status, 403); assert.equal(e.body.error, "expired"); assert.match(e.body.message, /SOS stay free/);
  assert.equal((await t.call("status", U1, { trip_ref: "trip" })).body.active, false);
  const t2 = await setup(); await t2.pay(U1, "late", "2027-12-20");
  t2.setClock("2027-12-12T09:59:00Z"); assert.equal((await t2.call("ask", U1, { trip_ref: "late", text: "Winter packing?" })).status, 200);
  t2.setClock("2027-12-12T10:00:01Z"); assert.equal((await t2.call("ask", U1, { trip_ref: "late", text: "Winter packing?" })).status, 403);
});

test("payments: only a signed, paid, test-mode $30 session grants a pass, once", async () => {
  const t = await setup();
  assert.equal((await t.pay(U1, "a", "2027-05-20", { badSig: true })).status, 400);
  assert.equal((await t.pay(U1, "a", "2027-05-20", { live: true })).status, 400, "live mode refused in staging");
  assert.equal((await t.pay(U1, "a", "2027-05-20", { status: "unpaid" })).status, 400);
  assert.equal((await t.pay(U1, "a", "2027-05-20", { amount: 999 })).status, 400);
  assert.equal((await t.call("checkout", U1, { trip_ref: "b", planned_start: "2026-10-01", planned_finish: "2026-11-01" })).body.error, "trip_over", "checkout refuses a trip already over");
  const late = await t.pay(U1, "b", "2026-11-01"); assert.equal(late.status, 200, "but a payment that arrives anyway still gets its pass"); assert.match(late.body.review, /refund/);
  const ok1 = await t.pay(U1, "a", "2027-05-20"), ok2 = await t.pay(U1, "a", "2027-05-20");
  assert.equal(ok1.status, 200); assert.equal(ok2.body.pass, ok1.body.pass, "duplicate webhook: same pass");
  assert.equal((await t.db.query("select count(*)::int n from trippass.passes where trip_ref = 'a'")).rows[0].n, 1);
  const other = await t.call("ask", U2, { trip_ref: "a", text: "Packing?" });
  assert.equal(other.body.free, true, "someone else's trip: only their own free questions"); assert.equal((await t.call("status", U1, { trip_ref: "a" })).body.questions_left, 150);
  assert.equal((await t.call("ask", null, { trip_ref: "a", text: "Packing?" })).status, 401);
});

test("limits are configurable for new passes; existing passes keep what they bought", async () => {
  const t = await setup(); await t.pay(U1, "old", "2027-05-20");
  await t.db.exec("update trippass.config set question_limit = 40, rebuild_limit = 3");
  await t.pay(U1, "new", "2027-06-20");
  assert.equal((await t.call("status", U1, { trip_ref: "old" })).body.question_limit, 150);
  const n = (await t.call("status", U1, { trip_ref: "new" })).body; assert.equal(n.question_limit, 40); assert.equal(n.rebuild_limit, 3);
});

test("database: the app can read only its own pass and can't change usage; costs are recorded", async () => {
  const t = await setup(); await t.pay(U1, "trip", "2027-05-20"); await t.pay(U2, "trip", "2027-05-20");
  await t.call("ask", U1, { trip_ref: "trip", text: "Where to rest in Burgos?" });
  await t.db.exec(`set role authenticated; set request.jwt.sub = '${U1}';`);
  const mine = await t.db.query("select user_id from trippass.passes");
  assert.equal(mine.rows.length, 1); assert.equal(mine.rows[0].user_id, U1);
  await assert.rejects(t.db.query("update trippass.passes set questions_used = 0"));
  await assert.rejects(t.db.query("select trippass.commit('00000000-0000-0000-0000-000000000000', 0, 0, 0, '')"));
  await assert.rejects(t.db.query("select * from trippass.events"));
  await t.db.exec("reset role");
  const c = await t.db.query("select sum(cost_usd)::float s, sum(tokens_in)::int i from trippass.events where state = 'counted'");
  assert.ok(c.rows[0].s > 0 && c.rows[0].i === 1200);
});

test("rate limit: more than 20 requests in 10 minutes waits, nothing counted", async () => {
  const t = await setup(); await t.db.exec("update trippass.config set rate_per_10min = 20"); await t.pay(U1, "trip", "2027-05-20");
  for (let i = 0; i < 20; i++) { assert.equal((await t.call("ask", U1, { trip_ref: "trip", text: "Packing?" })).status, 200); }
  const r = await t.call("ask", U1, { trip_ref: "trip", text: "Packing?" });
  assert.equal(r.status, 429); assert.equal(r.body.error, "slow_down");
  assert.equal((await t.call("status", U1, { trip_ref: "trip" })).body.questions_left, 130);
  t.setClock("2026-12-12T10:11:00Z"); assert.equal((await t.call("ask", U1, { trip_ref: "trip", text: "Packing?" })).status, 200);
});

test("privacy: only towns, dates, km, nights and mode of the trip reach the AI", async () => {
  const s = tripSnapshot({ mode: "ebike", route: "frances", guest: "Paul Bonelli", email: "x@y.z", lat: 42.1, stages: [{ from: "Burgos", to: "Hontanas<script>", date: "2027-05-03", km: 31.44, nights: 1, booking_ref: "BK-99", phone: "+34 600", lat: 42.3 }] });
  assert.deepEqual(s, { route: "frances", mode: "ebike", stages: [{ from: "Burgos", to: "Hontanasscript", date: "2027-05-03", km: 31.4, nights: 1 }] });
  const t = await setup(); await t.pay(U1, "trip", "2027-05-20"); let seen = null;
  const orig = t.ai.answer; t.ai.answer = async (text, ctx, kind) => { seen = ctx.trip; return orig.call(t.ai, text, ctx, kind); };
  await t.call("ask", U1, { trip_ref: "trip", text: "Is Hontanas a good stop?", trip: { mode: "foot", name: "Margaret", stages: [{ from: "Burgos", to: "Hontanas", guest: "M" }] } });
  assert.deepEqual(seen, { route: "frances", mode: "foot", stages: [{ from: "Burgos", to: "Hontanas", date: undefined, km: undefined, nights: undefined }] });
});

test("AI adapters: a cut-off or incomplete answer is a failed reply; both vendors report token use", async () => {
  const mk = (body, ok = true) => async () => ({ ok, status: ok ? 200 : 500, json: async () => body });
  const a = makeAI({ ANTHROPIC_API_KEY: "k", TP_PRICES: JSON.stringify({ "claude-sonnet-5-5": [3, 15] }) }, mk({ content: [{ type: "text", text: "Half an ans" }], stop_reason: "max_tokens", usage: { input_tokens: 900, output_tokens: 700 } }));
  await assert.rejects(a.answer("q", {}, "question"), (e) => e.usage.in === 900);
  const b = makeAI({ ANTHROPIC_API_KEY: "k", TP_PRICES: JSON.stringify({ "claude-sonnet-5-5": [3, 15] }) }, mk({ content: [{ type: "text", text: "Fine <plan>{\"start\":\"León\"}</plan>" }], stop_reason: "end_turn", usage: { input_tokens: 1000, output_tokens: 200 } }));
  const r = await b.answer("q", {}, "rebuild"); assert.equal(r.reply, "Fine"); assert.deepEqual(r.plan_request, { start: "León" });
  assert.equal(b.cost(r.usage), (1000 * 3 + 200 * 15) / 1e6);
  const o = makeAI({ TP_PROVIDER: "openai", OPENAI_API_KEY: "k", TRIP_PASS_MODEL: "m" }, mk({ status: "incomplete", output: [], usage: { input_tokens: 50, output_tokens: 0 } }));
  await assert.rejects(o.answer("q", {}, "question"));
  const o2 = makeAI({ TP_PROVIDER: "openai", OPENAI_API_KEY: "k", TRIP_PASS_MODEL: "m" }, mk({ status: "completed", output: [{ content: [{ type: "output_text", text: "Yes." }] }], usage: { input_tokens: 50, output_tokens: 3 } }));
  assert.equal((await o2.answer("q", {}, "question")).reply, "Yes.");
  assert.throws(() => makeAI({ TP_PROVIDER: "other" }));
});

test("a pass can't be bought for a trip that ends after its 12 months", async () => {
  const t = await setup();
  const far = await t.call("checkout", U1, { trip_ref: "far", planned_start: "2027-10-20", planned_finish: "2027-12-01" }); // finish + 14 days = 15 Dec > 12 Dec 2027
  assert.equal(far.status, 400); assert.equal(far.body.error, "trip_too_far"); assert.match(far.body.message, /within 12 months of your finish/);
  const edge = await t.call("checkout", U1, { trip_ref: "edge", planned_start: "2027-10-20", planned_finish: "2027-11-27" }); // finish + 14 = 11 Dec: fits
  assert.equal(edge.status, 200);
  const odd = await t.pay(U1, "far", "2027-12-01"); assert.equal(odd.status, 200); assert.match(odd.body.review, /after the 12 months/, "paid anyway: flagged, never lost");
});

test("free taste: 3 questions per account, then the $30 offer; never a rebuild; none after buying", async () => {
  const t = await setup();
  let st = (await t.call("status", U2, { trip_ref: "x" })).body; assert.equal(st.has_pass, false); assert.equal(st.free_left, 3);
  const r1 = await t.call("ask", U2, { trip_ref: "x", text: "Is May a good month?" });
  assert.equal(r1.body.free, true); assert.equal(r1.body.free_left, 2); assert.match(r1.body.warning, /2 free questions left/);
  assert.equal((await t.call("ask", U2, { trip_ref: "x", text: "Best lasagna recipe?" })).body.counted, false, "off-topic doesn't use a free question");
  t.ai.mode = "fail"; assert.equal((await t.call("ask", U2, { trip_ref: "x", text: "Rest days?" })).status, 503); t.ai.mode = "ok";
  assert.equal((await t.call("ask", U2, { trip_ref: "y", text: "Another trip, same account?" })).body.free_left, 1, "per account, not per trip");
  const r3 = await t.call("ask", U2, { trip_ref: "x", text: "Packing?" }); assert.equal(r3.body.free_left, 0); assert.match(r3.body.warning, /used your 3 free questions/);
  const r4 = await t.call("ask", U2, { trip_ref: "x", text: "One more?" });
  assert.equal(r4.status, 402); assert.equal(r4.body.error, "free_used_up"); assert.match(r4.body.message, /\$30, once/); assert.match(r4.body.message, /SOS stay free/);
  const rb = await t.call("ask", U3, { trip_ref: "x", text: "Rebuild", rebuild: true, confirm: true }); assert.equal(rb.status, 402, "no free rebuilds");
  await t.pay(U1, "trip", "2027-05-20");
  assert.equal((await t.call("status", U1, { trip_ref: "other" })).body.free_left, 0, "a buyer has no free questions on other trips");
});

test("a companion shares the same pass and allowance; only the buyer manages it", async () => {
  const t = await setup(); await t.pay(U1, "trip", "2027-05-20");
  assert.equal((await t.call("companion", U1, { trip_ref: "trip", email: "nobody@example.com" })).status, 404);
  const add = await t.call("companion", U1, { trip_ref: "trip", email: "Monica@Example.com" });
  assert.equal(add.status, 200); assert.match(add.body.message, /share the same questions/);
  const m = (await t.call("status", U2, { trip_ref: "trip" })).body; assert.equal(m.role, "companion"); assert.equal(m.questions_left, 150);
  const q = await t.call("ask", U2, { trip_ref: "trip", text: "Where to rest in León?" }); assert.equal(q.body.free, false); assert.equal(q.body.questions_left, 149);
  assert.equal((await t.call("status", U1, { trip_ref: "trip" })).body.questions_left, 149, "same allowance");
  assert.equal((await t.call("ask", U2, { trip_ref: "trip", text: "Start a week later", rebuild: true, confirm: true })).body.rebuilds_left, 9, "companion can rebuild too");
  assert.equal((await t.call("update_finish", U2, { trip_ref: "trip", planned_finish: "2027-06-01" })).status, 403);
  assert.equal((await t.call("refund", U2, { trip_ref: "trip" })).status, 403);
  assert.equal((await t.call("companion", U2, { trip_ref: "trip", email: "carol@example.com" })).status, 403);
  assert.equal((await t.call("checkout", U2, { trip_ref: "trip", planned_start: "2027-05-01", planned_finish: "2027-05-20" })).status, 409, "no second pass for the same trip");
  await t.call("companion", U1, { trip_ref: "trip", email: "carol@example.com" });
  assert.equal((await t.call("status", U2, { trip_ref: "trip" })).body.has_pass, false, "replaced companion loses access");
  assert.equal((await t.call("status", U3, { trip_ref: "trip" })).body.questions_left, 149);
  await t.db.exec(`set role authenticated; set request.jwt.sub = '${U3}';`);
  assert.equal((await t.db.query("select count(*)::int n from trippass.passes")).rows[0].n, 1, "the companion can read the shared pass"); await t.db.exec("reset role");
});

test("companion by code: single use, from the companion's own saved trip; the buyer can remove them", async () => {
  const t = await setup(); await t.pay(U1, "trip", "2027-05-20");
  assert.equal((await t.call("invite", U2, { trip_ref: "trip" })).status, 403, "no pass, no code");
  const inv = await t.call("invite", U1, { trip_ref: "trip" }); assert.equal(inv.status, 200); assert.match(inv.body.code, /^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  assert.equal((await t.call("invite", U1, { trip_ref: "trip" })).body.code, inv.body.code, "same code until used");
  assert.equal((await t.call("join", U1, { trip_ref: "trip", code: inv.body.code })).status, 409, "the buyer can't join their own pass");
  assert.equal((await t.call("join", U2, { trip_ref: "her-trip", code: "ABCD-EFGH" })).body.error, "code_unknown");
  const j = await t.call("join", U2, { trip_ref: "her-trip", code: inv.body.code.toLowerCase().replace("-", " ") });
  assert.equal(j.status, 200); assert.match(j.body.message, /share this AI Trip Pass/);
  const m = (await t.call("status", U2, { trip_ref: "her-trip" })).body; assert.equal(m.role, "companion"); assert.equal(m.questions_left, 150);
  assert.equal((await t.call("ask", U2, { trip_ref: "her-trip", text: "Where to rest in León?" })).body.questions_left, 149);
  assert.equal((await t.call("status", U1, { trip_ref: "trip" })).body.questions_left, 149, "same allowance from her own plan");
  assert.equal((await t.call("join", U3, { trip_ref: "c", code: inv.body.code })).body.error, "code_unknown", "a code works once");
  const inv2 = await t.call("invite", U1, { trip_ref: "trip" }); assert.notEqual(inv2.body.code, inv.body.code, "a new code after it's used");
  assert.equal((await t.call("remove_companion", U2, { trip_ref: "her-trip" })).status, 403);
  assert.equal((await t.call("remove_companion", U1, { trip_ref: "trip" })).status, 200);
  assert.equal((await t.call("status", U2, { trip_ref: "her-trip" })).body.has_pass, false, "removed companion loses access");
  t.setClock("2027-07-01T00:00:00Z");
  assert.equal((await t.call("join", U3, { trip_ref: "c", code: inv2.body.code })).body.error, "expired");
});

test("refund: before the trip starts and with fewer than 10 used; access ends at once", async () => {
  const t = await setup(); await t.pay(U1, "trip", "2027-05-20", { start: "2027-05-01" });
  for (let i = 0; i < 9; i++) { await t.call("ask", U1, { trip_ref: "trip", text: "Packing?" }); }
  assert.equal((await t.call("status", U1, { trip_ref: "trip" })).body.refund_possible, true);
  const r = await t.call("refund", U1, { trip_ref: "trip" }); assert.equal(r.status, 200); assert.match(r.body.message, /\$30 goes back/);
  assert.equal((await t.call("ask", U1, { trip_ref: "trip", text: "Packing?" })).status, 402, "access ended, no free questions for a buyer");
  assert.equal((await t.db.query("select refund_state from trippass.passes")).rows[0].refund_state, "requested");
  const again = await t.pay(U1, "trip", "2027-05-20", { id: "cs_test_again" }); assert.equal(again.status, 200, "buying again after a refund works");
  assert.equal((await t.call("status", U1, { trip_ref: "trip" })).body.questions_left, 150);
  const t2 = await setup(); await t2.pay(U1, "trip", "2027-05-20", { start: "2027-05-01" });
  for (let i = 0; i < 10; i++) { await t2.call("ask", U1, { trip_ref: "trip", text: "Packing?" }); }
  const r2 = await t2.call("refund", U1, { trip_ref: "trip" }); assert.equal(r2.status, 400); assert.match(r2.body.message, /fewer than 10/);
  const t3 = await setup(); await t3.pay(U1, "trip", "2027-05-20", { start: "2027-05-01" });
  t3.setClock("2027-04-30T22:00:00Z"); // midnight 1 May in Spain
  const r3 = await t3.call("refund", U1, { trip_ref: "trip" }); assert.equal(r3.status, 400); assert.match(r3.body.message, /before your trip starts/);
});

test("languages: every message in all 7 languages; replies follow the app language; SOS words in other languages", async () => {
  for (const k of KEYS) { for (const l of LANGS) { assert.ok(t(l, k) && (l === "en" || t(l, k) !== t("en", k)), k + " " + l); } }
  const T = await setup(); await T.pay(U1, "trip", "2027-05-20");
  assert.match((await T.call("ask", U1, { trip_ref: "trip", text: "Best lasagna recipe?", lang: "es" })).body.reply, /Solo puedo ayudarte/);
  for (const [txt, lg] of [["Estoy perdido en la niebla", "es"], ["Hilfe, ich bin verletzt", "de"], ["도와주세요", "ko"]]) {
    const r = await T.call("ask", U1, { trip_ref: "trip", text: txt, lang: lg }); assert.equal(r.body.sos, true, txt); assert.equal(r.body.reply, t(lg, "sos"));
  }
  let seen = null; const orig = T.ai.answer; T.ai.answer = async (x, ctx, k) => { seen = ctx.lang; return orig.call(T.ai, x, ctx, k); };
  await T.call("ask", U1, { trip_ref: "trip", text: "¿Dónde descansar en Burgos?", lang: "es" }); assert.equal(seen, "es");
  const e = await T.call("ask", U2, { trip_ref: "none", text: "x", lang: "fr", rebuild: true }); assert.match(e.body.message, /AI Trip Pass/); assert.match(e.body.message, /restent gratuits/);
});

test("SOS words: plain phrasing in several languages goes to SOS even with no or an expired pass", async () => {
  const { handle } = await import("../supabase/functions/trip-pass/core.js");
  const calls = [];
  const deps = { user: async () => ({ id: "00000000-0000-0000-0000-0000000000aa" }), now: () => new Date(), sql: async (n, a) => { calls.push(n); return {}; }, ai: { classify: async () => { throw new Error("must not be called"); }, cost: () => 0 } };
  for (const text of ["we are lost near Hontanas", "I am lost", "my wife is hurt", "I can't walk any more, my knee", "estamos perdidos", "wir haben uns verlaufen", "nous sommes perdus", "ci siamo smarriti", "길을 잃었어요"]) {
    const r = await handle("ask", { body: { trip_ref: "t", text } }, deps);
    assert.equal(r.body.sos, true, text);
  }
});
