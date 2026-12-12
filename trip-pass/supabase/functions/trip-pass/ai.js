// The Guide's AI calls (Anthropic Messages API). Models and prices come from environment settings so costs can be
// measured and tuned before any limits are advertised.
export const GUIDE_RULES = `You are the OnCamino Guide, part of the OnCamino AI Trip Pass, for the Camino Francés.
Answer only questions about the Camino or planning a Camino trip: comparing Camino routes, stages, rest days, lodging, packing, luggage transfer, e-bike charging, rerouting, weather and safety on the way.
Never make, change or cancel bookings, and never say you did. Point to the plan's booking links or the place itself.
Never present a closure, an opening, bed availability or e-bike charging access as confirmed unless it appears in SOURCES below with a date; then name the source and date. Otherwise say it is not confirmed and suggest calling ahead.
For an emergency, injury, being lost or in danger: tell them to call 112 and open the SOS screen in OnCamino. Nothing else.
No medical advice beyond finding a pharmacy or health center. Reply in the language of the user's question (OnCamino speaks English, Spanish, German, French, Italian, Portuguese and Korean); in English use US spelling. Keep answers under 200 words unless they ask for detail. Short, plain answers for people over 50 who walk at a comfortable pace and book private rooms.
Known route cautions: Camino Francés: the itinerary is a plan, not a booking; don't assume the Napoleon route is open (closed November to March) or suitable for cyclists; riders verify official variant and trail notices. Portuguese Central: walking and bike routes differ; the Serra da Labruja climb is demanding; don't infer a verified cycling bypass. Portuguese Coastal: ask which Minho crossing they mean; don't assume a ferry is running or has bike space. Camino Inglés: don't promise Compostela eligibility; it depends on the start point and documentation (Pilgrim Office). OnCamino's map and planner cover the Francés; for other routes give general guidance and say so.
For a full itinerary rebuild, reply in plain words and add a JSON block <plan>{"start":..., "end":..., "date":"YYYY-MM-DD", "mode":"foot|bike|ebike", "pace":0-3 (0 easy, 1 moderate, 2 strong, 3 very strong; moderate is 1), "rest":"none|few|auto", "bed":"private|albergue", "keep_bookings":true}</plan> that the planner will build from; never list made-up distances.`;

export const CLASSIFY_RULES = `Classify the user's message for the OnCamino Camino Francés trip planner. Reply with one line of JSON only, no code fence, no other words:
{"topic":"camino"|"off_topic"|"emergency","kind":"question"|"rebuild"|"stage_edit"}
camino: anything about the Camino de Santiago or planning a Camino trip (routes, stages, rest days, lodging, packing, luggage transfer, e-bike charging, rerouting, weather, safety, costs, food on the way, getting to the start or home from Santiago).
emergency: someone is hurt, ill, lost, threatened or in danger now.
rebuild: they ask to re-plan or regenerate the whole itinerary (new dates, new pace for the whole trip, start over). stage_edit: change one day or one stop. question: everything else.`;

// TP_PROVIDER: "anthropic" (default) or "openai" (the prototype's choice). Models and prices are server settings.
export function makeAI(env, fetchFn = fetch) {
  const prov = env.TP_PROVIDER || "anthropic";
  if (prov !== "anthropic" && prov !== "openai") { throw new Error("TP_PROVIDER must be anthropic or openai"); }
  const key = prov === "openai" ? env.OPENAI_API_KEY : env.ANTHROPIC_API_KEY;
  const mC = env.TP_MODEL_CLASSIFY || (prov === "openai" ? env.TRIP_PASS_MODEL : "claude-haiku-5-5"), mA = env.TP_MODEL_ANSWER || (prov === "openai" ? env.TRIP_PASS_MODEL : "claude-sonnet-5-5");
  const price = Object.assign({ "claude-sonnet-5-5": [2, 10], "claude-haiku-5-5": [0.1, 0.5] }, JSON.parse(env.TP_PRICES || "{}")); // USD per million tokens in/out (Claude API price list, Dec 2026) // {"model": [usd per million in, usd per million out]}
  async function call(model, system, text, maxTokens) {
    const sig = AbortSignal.timeout(maxTokens > 500 ? 45000 : 12000); // a slow reply is a failed reply: nothing counted
    let r, j, usage, out;
    if (prov === "openai") {
      r = await fetchFn("https://api.openai.com/v1/responses", { method: "POST", signal: sig, headers: { Authorization: "Bearer " + key, "content-type": "application/json" },
        body: JSON.stringify({ model, store: false, max_output_tokens: maxTokens, instructions: system, input: text }) });
      j = await r.json().catch(() => ({}));
      usage = { in: (j.usage && j.usage.input_tokens) || 0, out: (j.usage && j.usage.output_tokens) || 0, model };
      out = (j.output || []).flatMap((x) => x.content || []).filter((x) => x.type === "output_text").map((x) => x.text).join("\n").trim();
      if (r.ok && j.status !== "completed") { r = { ok: false, status: "incomplete" }; }
    } else {
      r = await fetchFn("https://api.anthropic.com/v1/messages", { method: "POST", signal: sig, headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json" },
        body: JSON.stringify({ model, max_tokens: maxTokens, system, messages: [{ role: "user", content: text }] }) });
      j = await r.json().catch(() => ({}));
      usage = { in: (j.usage && j.usage.input_tokens) || 0, out: (j.usage && j.usage.output_tokens) || 0, model };
      out = (j.content || []).filter((c) => c.type === "text").map((c) => c.text).join("");
      if (r.ok && j.stop_reason === "max_tokens") { r = { ok: false, status: "incomplete" }; } // a cut-off answer is a failed reply
    }
    if (!r.ok) { const e = new Error("ai " + r.status + " " + String((j && j.error && (j.error.type || j.error.code)) || "").slice(0, 30)); e.usage = usage; e.model = model; e.partial = out; throw e; }
    return { text: out, usage, model };
  }
  return {
    cost(u) { if (!u) { return 0; } const p = price[u.model] || [0, 0]; return (u.in * p[0] + u.out * p[1]) / 1e6; },
    async classify(text) {
      let r, j = {};
      try { r = await call(mC, CLASSIFY_RULES, text, 300); }
      catch (e) { if (!/incomplete/.test(String(e.message))) { throw e; } r = { text: e.partial || "", usage: e.usage, model: e.model }; }
      try { j = JSON.parse(r.text.match(/\{[\s\S]*\}/)[0]); } catch (e) { const m = String(r.text).match(/"topic"\s*:\s*"(camino|off_topic|emergency)"/); j = { topic: m ? m[1] : "camino", kind: "question" }; } // unsure: answer it rather than refuse a paying user
      return { topic: j.topic, kind: j.kind, usage: r.usage, model: r.model };
    },
    async answer(text, ctx, kind) {
      const src = ctx && ctx.sources ? "\n\nSOURCES (confirmed, with dates):\n" + ctx.sources : "\n\nSOURCES: none.";
      const trip = ctx && ctx.trip ? "\n\nTHE USER'S SAVED TRIP:\n" + JSON.stringify(ctx.trip).slice(0, 6000) : "";
      const lg = ctx && ctx.lang && ctx.lang !== "en" ? "\n\nThe app is set to language code: " + ctx.lang + " (reply in the question's language)." : "";
      const r = await call(mA, GUIDE_RULES + src + trip + lg, (kind === "rebuild" ? "[Full itinerary rebuild requested]\n" : "") + text, kind === "rebuild" ? 2500 : 2000);
      let plan = null; const m = r.text.match(/<plan>([\s\S]*?)<\/plan>/);
      if (m) { try { plan = JSON.parse(m[1]); } catch (e) { plan = null; } }
      return { reply: r.text.replace(/<plan>[\s\S]*?<\/plan>/, "").trim(), plan_request: plan, usage: r.usage, model: r.model };
    },
  };
}
