// Supabase Edge Function "trip-pass" (STAGING). POST /trip-pass/{status|checkout|update_finish|ask|webhook}
// Secrets (set by Paul in the staging project, never in code): ANTHROPIC_API_KEY, STRIPE_SECRET_KEY (sk_test_ only),
// STRIPE_WEBHOOK_SECRET, TP_PRICES, TP_SITE_URL. SUPABASE_URL, SUPABASE_ANON_KEY and SUPABASE_DB_URL are provided by Supabase.
import postgres from "npm:postgres@3.4.5";
import { createClient } from "npm:@supabase/supabase-js@2";
import { handle } from "./core.js";
import { makeAI } from "./ai.js";
import { verifyStripe } from "./sig.js";
import { loadEngine, buildPlan } from "./engine.js";
import SOURCES from "./sources.json" with { type: "json" };

const env = Deno.env.toObject();
const ENGINE = loadEngine(await Deno.readTextFile(new URL("./oncamino-engine.js", import.meta.url)));
const db = postgres(env.SUPABASE_DB_URL, { prepare: false, max: 3 });
const ARGS: Record<string, string[]> = {
  status: ["p_user", "p_trip", "p_at"], update_finish: ["p_user", "p_trip", "p_finish"], reserve: ["p_user", "p_trip", "p_kind", "p_at"],
  commit: ["p_event", "p_in", "p_out", "p_cost", "p_model"], release: ["p_event", "p_in", "p_out", "p_cost", "p_model"],
  log_uncounted: ["p_user", "p_trip", "p_state", "p_tin", "p_tout", "p_cost", "p_model"],
  grant_pass: ["p_user", "p_trip", "p_finish", "p_payment", "p_amount", "p_currency", "p_at"],
};
async function sql(name: string, a: Record<string, unknown>) {
  const names = ARGS[name]; const vals = names.map((k) => a[k] instanceof Date ? (a[k] as Date).toISOString() : a[k]);
  const ph = names.map((k, i) => `${k} => $${i + 1}`).join(", ");
  const rows = await db.unsafe(`select to_jsonb(trippass.${name}(${ph})) as r`, vals as never[]);
  return rows[0].r;
}
const stripeKey = env.STRIPE_SECRET_KEY || "";
const deps = {
  sql, now: () => new Date(), ai: makeAI(env),
  buildPlan: (req: unknown, snap: unknown) => buildPlan(ENGINE, req, snap),
  sources: async () => SOURCES.map((s: { t: string; d: string; src: string }) => `- ${s.t} (${s.src}, ${s.d})`).join("\n"),
  async user(req: { token?: string }) {
    if (!req.token) return null;
    const sb = createClient(env.SUPABASE_URL, env.SUPABASE_ANON_KEY);
    const { data } = await sb.auth.getUser(req.token); return data.user ? { id: data.user.id } : null;
  },
  stripe: {
    async checkout(a: { amount: number; currency: string; user_id: string; trip_ref: string; planned_finish: string }) {
      if (!stripeKey.startsWith("sk_test_")) throw new Error("staging accepts Stripe test keys only");
      const f = new URLSearchParams({ mode: "payment", "line_items[0][price_data][currency]": a.currency, "line_items[0][price_data][unit_amount]": String(a.amount),
        "line_items[0][price_data][product_data][name]": "OnCamino AI Trip Pass (one trip)", "line_items[0][quantity]": "1",
        "metadata[user_id]": a.user_id, "metadata[trip_ref]": a.trip_ref, "metadata[planned_finish]": a.planned_finish,
        success_url: (env.TP_SITE_URL || "") + "/app/?pass=ok", cancel_url: (env.TP_SITE_URL || "") + "/app/?pass=cancel" });
      const r = await fetch("https://api.stripe.com/v1/checkout/sessions", { method: "POST", headers: { Authorization: "Bearer " + stripeKey, "content-type": "application/x-www-form-urlencoded" }, body: f });
      const j = await r.json(); if (!r.ok) throw new Error("stripe " + r.status); return { url: j.url, id: j.id };
    },
    verify: (raw: string, sig: string) => verifyStripe(raw, sig, env.STRIPE_WEBHOOK_SECRET),
  },
  liveAllowed: false,
};
const CORS = { "access-control-allow-origin": env.TP_SITE_URL || "*", "access-control-allow-headers": "authorization, content-type", "access-control-allow-methods": "POST, OPTIONS" };

Deno.serve(async (r) => {
  if (r.method === "OPTIONS") return new Response(null, { headers: CORS });
  const action = new URL(r.url).pathname.split("/").pop() || "";
  const raw = await r.text();
  const req = { raw, signature: r.headers.get("stripe-signature") || "", token: (r.headers.get("authorization") || "").replace(/^Bearer /, ""), body: action === "webhook" ? null : (raw ? JSON.parse(raw) : {}) };
  try {
    const out = await handle(action, req, deps);
    return new Response(JSON.stringify(out.body), { status: out.status, headers: { ...CORS, "content-type": "application/json" } });
  } catch (e) {
    console.error("[trip-pass]", e);
    return new Response(JSON.stringify({ error: "server", message: "Something went wrong. Nothing was counted." }), { status: 500, headers: { ...CORS, "content-type": "application/json" } });
  }
});
