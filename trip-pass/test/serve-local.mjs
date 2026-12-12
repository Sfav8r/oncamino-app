// Local end-to-end server: the real migration (PGlite), the real core, a stand-in AI and Stripe test signatures.
import http from "node:http"; import fs from "node:fs"; import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { handle } from "../supabase/functions/trip-pass/core.js";
import { verifyStripe, signStripe } from "../supabase/functions/trip-pass/sig.js";
import { loadEngine, buildPlan } from "../supabase/functions/trip-pass/engine.js";
const ENGINE = loadEngine(fs.readFileSync(new URL("../supabase/functions/trip-pass/oncamino-engine.js", import.meta.url), "utf8"));
const db = new PGlite();
await db.exec(`create schema auth; create or replace function auth.uid() returns uuid language sql stable as $$ select null::uuid $$; create role authenticated; create role service_role;`);
await db.exec(fs.readFileSync(new URL("../supabase/migrations/20261212_trip_pass.sql", import.meta.url), "utf8"));
const sql = async (name, a) => { const ks = Object.keys(a), v = ks.map((k) => (a[k] instanceof Date ? a[k].toISOString() : a[k])); return (await db.query(`select to_jsonb(trippass.${name}(${ks.map((k, i) => `${k} => $${i + 1}`).join(", ")})) as r`, v)).rows[0].r; };
const W = "whsec_local"; let clock = new Date("2026-12-12T10:00:00Z");
const ai = { cost: () => 0.002, async classify(t) { return { topic: /lasagna/i.test(t) ? "off_topic" : "camino", kind: /rebuild/i.test(t) ? "rebuild" : "question", usage: { in: 1, out: 1 }, model: "stub" }; },
  async answer(t, c, k) { return { reply: "Stand-in answer for: " + t, plan_request: k === "rebuild" ? { start: "Burgos", date: "2027-05-10", pace: 1 } : null, usage: { in: 1, out: 1 }, model: "stub" }; } };
const deps = { sql, ai, now: () => clock, buildPlan: (r, sn) => buildPlan(ENGINE, r, sn), sources: async () => "", user: async (r) => (r.token ? { id: r.token } : null), findUser: async (e) => (e === "monica@example.com" ? "22222222-2222-2222-2222-222222222222" : null),
  stripe: { checkout: async (a) => { // test mode: pay at once and send ourselves the signed webhook, as Stripe would
      const s = { id: "cs_test_" + Date.now(), payment_status: "paid", amount_total: a.amount, currency: a.currency, created: Math.floor(clock / 1000), metadata: { user_id: a.user_id, trip_ref: a.trip_ref, planned_finish: a.planned_finish, planned_start: a.planned_start } };
      const raw = JSON.stringify({ type: "checkout.session.completed", livemode: false, data: { object: s } });
      await handle("webhook", { raw, signature: await signStripe(raw, W, Math.floor(clock / 1000)) }, deps); return { url: "/?paid=1", id: s.id }; },
    verify: (raw, sig) => verifyStripe(raw, sig, W, clock / 1000) } };
http.createServer(async (q, s) => {
  const u = new URL(q.url, "http://x");
  if (u.pathname.startsWith("/fn/")) { let raw = ""; for await (const c of q) { raw += c; }
    if (u.pathname === "/fn/_clock") { clock = new Date(JSON.parse(raw).at); s.end("{}"); return; }
    const out = await handle(u.pathname.slice(4), { token: (q.headers.authorization || "").replace("Bearer ", ""), body: raw ? JSON.parse(raw) : {} }, deps);
    s.writeHead(out.status, { "content-type": "application/json" }); s.end(JSON.stringify(out.body)); return; }
  const f = path.join(new URL("../public/", import.meta.url).pathname, u.pathname === "/" ? "index.html" : u.pathname);
  if (!fs.existsSync(f)) { s.writeHead(404); s.end(); return; }
  let body = fs.readFileSync(f, "utf8");
  if (f.endsWith("index.html")) { body = body.replace('<script defer src="ui.js">', '<script>window.OC_TP={api:"/fn",token:"11111111-1111-1111-1111-111111111111",trip_ref:"trip-may",trip:{mode:"foot",stages:[{from:"Burgos",to:"Hontanas"}]}}</script><script defer src="ui.js">'); }
  s.writeHead(200, { "content-type": f.endsWith(".css") ? "text/css" : f.endsWith(".js") ? "text/javascript" : "text/html" }); s.end(body);
}).listen(8799, "127.0.0.1", () => console.log("http://127.0.0.1:8799"));
