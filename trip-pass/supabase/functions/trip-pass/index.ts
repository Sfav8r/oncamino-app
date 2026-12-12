// Supabase Edge Function "trip-pass" (STAGING). POST /trip-pass/{status|checkout|update_finish|ask|webhook}
// Secrets (set by Paul in the staging project, never in code): ANTHROPIC_API_KEY, STRIPE_SECRET_KEY (sk_test_ only),
// STRIPE_WEBHOOK_SECRET, TP_PRICES, TP_SITE_URL. SUPABASE_URL, SUPABASE_ANON_KEY and SUPABASE_DB_URL are provided by Supabase.
import postgres from "npm:postgres@3.4.5";
import { handle } from "./core.js";
import { makeAI } from "./ai.js";
import { verifyStripe } from "./sig.js";
import { loadEngine, buildPlan } from "./engine.js";
import SOURCES from "./sources.json" with { type: "json" };

const env = Deno.env.toObject();
const SITE = (env.TP_SITE_URL || "").trim().replace(/\/+$/, ""); // "https://oncamino.app", with or without a final slash in the secret
// The planner engine is the live site's own file (the same code the planner runs). It is loaded on the first
// rebuild only, so status, questions and SOS never depend on it. TP_ENGINE_URL can point elsewhere.
const ENGINE_URL = env.TP_ENGINE_URL || "https://oncamino.app/wp-content/plugins/oncamino-map/parts/oncamino-app/oncamino-engine.js";
let enginePromise: Promise<unknown> | null = null;
function engine() {
  enginePromise ??= fetch(ENGINE_URL).then((r) => { if (!r.ok) throw new Error("engine " + r.status); return r.text(); }).then(loadEngine)
    .catch((e) => { enginePromise = null; throw e; });
  return enginePromise;
}
const db = postgres(env.SUPABASE_DB_URL, { prepare: false, max: 3 });
const ARGS: Record<string, string[]> = {
  status: ["p_user", "p_trip", "p_at"], update_finish: ["p_user", "p_trip", "p_finish", "p_start"], reserve: ["p_user", "p_trip", "p_kind", "p_at", "p_lang"],
  commit: ["p_event", "p_in", "p_out", "p_cost", "p_model"], release: ["p_event", "p_in", "p_out", "p_cost", "p_model"],
  log_uncounted: ["p_user", "p_trip", "p_state", "p_tin", "p_tout", "p_cost", "p_model", "p_lang"],
  grant_pass: ["p_user", "p_trip", "p_finish", "p_payment", "p_amount", "p_currency", "p_at", "p_start"],
  set_companion: ["p_user", "p_trip", "p_companion"], request_refund: ["p_user", "p_trip", "p_at"],
  invite_code: ["p_user", "p_trip", "p_new"], join_pass: ["p_user", "p_trip", "p_code", "p_at"], remove_companion: ["p_user", "p_trip"],
};
async function sql(name: string, a: Record<string, unknown>) {
  const names = ARGS[name].filter((k) => a[k] !== undefined); const vals = names.map((k) => a[k] instanceof Date ? (a[k] as Date).toISOString() : a[k]);
  const ph = names.map((k, i) => `${k} => $${i + 1}`).join(", ");
  const rows = await db.unsafe(`select to_jsonb(trippass.${name}(${ph})) as r`, vals as never[]);
  return rows[0].r;
}
const stripeKey = env.STRIPE_SECRET_KEY || "";
const AUTH_URL = env.TP_AUTH_URL || "https://jagjpyxxjypomkawqgee.supabase.co";
const AUTH_KEY = env.TP_AUTH_KEY || "sb_publishable_sTCaIdV6rjjaKpJ1ygRsYg_wIWH2yRc";
// Back to the page the buyer came from (a path on the site only), with pass=ok or pass=cancel added.
function backTo(back: string | undefined, r: string) {
  const p = typeof back === "string" && /^\/[A-Za-z0-9\-_/]*$/.test(back) ? back : "/live-camino-francais-map/";
  return p + "?plan=1&tp=1&pass=" + r;
}
const deps = {
  sql, now: () => new Date(), ai: makeAI(env),
  buildPlan: async (req: unknown, snap: unknown) => buildPlan(await engine(), req, snap),
  // a companion must already have an OnCamino account (they sign in once)
  async findUser(email: string) { const r = await db`select id from auth.users where lower(email) = ${email} limit 1`; return r.length ? r[0].id : null; },
  // refunds are requested here and paid back by Paul in the Stripe dashboard (no automatic money movement)
  async notifyRefund(p: { id: string; payment_ref: string }) { console.log("[trip-pass] refund requested", p.id, p.payment_ref); },
  sources: async () => SOURCES.map((s: { t: string; d: string; src: string }) => `- ${s.t} (${s.src}, ${s.d})`).join("\n"),
  // Accounts: the token is checked with the site's own accounts (oncamino.app's "oncamino" project, public URL and
  // publishable key), then with this project's own test accounts. Only the user id is used.
  async user(req: { token?: string }) {
    if (!req.token) return null;
    for (const [url, key] of [[AUTH_URL, AUTH_KEY], [env.SUPABASE_URL, env.SUPABASE_ANON_KEY]]) {
      if (!url || !key) continue;
      try {
        const r = await fetch(url + "/auth/v1/user", { headers: { apikey: key, Authorization: "Bearer " + req.token }, signal: AbortSignal.timeout(6000) });
        if (r.ok) { const u = await r.json(); if (u && u.id) return { id: u.id }; }
      } catch (_) { /* try the next */ }
    }
    return null;
  },
  stripe: {
    async checkout(a: { amount: number; currency: string; user_id: string; trip_ref: string; planned_finish: string; planned_start: string; lang: string; back?: string }) {
      if (!/^(sk|rk)_test_/.test(stripeKey)) throw new Error("staging accepts Stripe test keys only"); // rk_ = restricted key (Checkout Sessions: write)
      const f = new URLSearchParams({ mode: "payment", "line_items[0][price_data][currency]": a.currency, "line_items[0][price_data][unit_amount]": String(a.amount),
        "line_items[0][price_data][product_data][name]": "OnCamino AI Trip Pass (one trip)", "line_items[0][quantity]": "1",
        "metadata[user_id]": a.user_id, "metadata[trip_ref]": a.trip_ref, "metadata[planned_finish]": a.planned_finish, "metadata[planned_start]": a.planned_start, locale: ({ en: "en", es: "es", de: "de", fr: "fr", it: "it", pt: "pt", ko: "ko" } as Record<string, string>)[a.lang] || "auto",
        success_url: SITE + backTo(a.back, "ok"), cancel_url: SITE + backTo(a.back, "cancel") });
      const r = await fetch("https://api.stripe.com/v1/checkout/sessions", { method: "POST", headers: { Authorization: "Bearer " + stripeKey, "content-type": "application/x-www-form-urlencoded" }, body: f });
      const j = await r.json(); if (!r.ok) throw new Error("stripe " + r.status); return { url: j.url, id: j.id };
    },
    verify: (raw: string, sig: string) => verifyStripe(raw, sig, env.STRIPE_WEBHOOK_SECRET),
  },
  liveAllowed: false,
};
const CORS = { "access-control-allow-origin": SITE || "*", "vary": "origin", "access-control-allow-headers": "authorization, content-type", "access-control-allow-methods": "POST, OPTIONS" };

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
