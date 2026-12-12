// Staging page for the AI Trip Pass. The staging planner provides the signed-in session and the saved trip:
// window.OC_TP = { api: "<staging function URL>", token: "<session JWT>", trip_ref: "<saved trip id>", trip: {mode, route, stages:[{from,to,date,km,nights}]} }
const by = (id) => document.getElementById(id), cfg = window.OC_TP || {};
const msg = (t) => { by("message").textContent = t; };
const LANG = (document.documentElement.lang || navigator.language || "en").slice(0, 2).toLowerCase();
let busy = false;
async function api(action, body) {
  const r = await fetch(cfg.api + "/" + action, { method: "POST", cache: "no-store", headers: { Authorization: "Bearer " + cfg.token, "Content-Type": "application/json" }, body: JSON.stringify({ trip_ref: cfg.trip_ref, lang: LANG, ...body }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { throw Object.assign(new Error(j.message || "Something went wrong. Nothing was counted."), { data: j }); }
  return j;
}
const day = (s) => new Date(s).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });
function render(st) {
  by("lim-q").textContent = st.question_limit; by("lim-r").textContent = st.rebuild_limit;
  by("buy").hidden = !!st.has_pass; by("panel").hidden = !st.has_pass && !(st.free_left > 0);
  if (!st.has_pass) {
    by("free-left").textContent = st.free_left > 0 ? `You have ${st.free_left} free question${st.free_left === 1 ? "" : "s"} to try the Guide first.` : "";
    by("left").textContent = st.free_left > 0 ? `${st.free_left} free questions left` : ""; by("dates").textContent = "";
    by("rb-btn").hidden = true; by("comp-box").hidden = true; by("refund-box").hidden = true; by("ask").hidden = !(st.free_left > 0);
    document.querySelectorAll("details").forEach((d) => { if (d.querySelector("#finish2")) { d.hidden = true; } }); return;
  }
  by("rb-btn").hidden = false; by("comp-box").hidden = st.role !== "buyer"; by("refund-box").hidden = !st.refund_possible;
  document.querySelectorAll("details").forEach((d) => { if (d.querySelector("#finish2")) { d.hidden = st.role !== "buyer"; } });
  by("left").textContent = st.active ? `${st.questions_left} questions and ${st.rebuilds_left} rebuilds left` : "Your AI Trip Pass for this trip has ended";
  const last = new Date(new Date(st.expires_at).getTime() - 1).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "Europe/Madrid" });
  const capped = new Date(st.expires_at).getTime() >= new Date(st.hard_max_at).getTime();
  by("dates").textContent = (st.active ? "Your pass runs through " : "It ran through ") + last +
    (capped ? `: 12 months after you bought it (your planned finish, ${day(st.planned_finish + "T12:00:00")}, is later).` : `: 14 days after your planned finish, ${day(st.planned_finish + "T12:00:00")}.`);
  by("warning").hidden = !st.warning; by("warning").textContent = st.warning || "";
  by("ask").hidden = !st.active;
}
async function run(btn, task) {
  if (busy) { return; } busy = true; if (btn) { btn.disabled = true; }
  try { await task(); }
  catch (e) { msg(navigator.onLine ? e.message : "The Guide needs an internet connection. Your offline map, saved plan and SOS work without one."); }
  finally { busy = false; if (btn) { btn.disabled = false; } }
}
async function refresh() { render(await api("status", {})); }
document.querySelectorAll("[data-q]").forEach((b) => b.addEventListener("click", () => { by("q").value = b.dataset.q; by("q").focus(); }));
by("ask").addEventListener("submit", (e) => {
  e.preventDefault();
  run(e.submitter, async () => {
    msg("Asking the Guide…"); by("answer-box").hidden = true;
    const r = await api("ask", { text: by("q").value, trip: cfg.trip });
    by("answer").textContent = r.reply; by("answer-box").hidden = false;
    if (r.sos) { msg("Open the red SOS button in OnCamino now."); }
    else { msg((r.counted ? "Answered." : "Not counted.") + (r.warning ? " " + r.warning : "")); }
    await refresh();
  });
});
// Rebuild: only from this button, and only after the user confirms it uses one rebuild.
async function rebuild(confirm) {
  const body = { text: by("q").value || "Rebuild my whole plan with the same start, dates and pace, keeping my bookings.", trip: cfg.trip, rebuild: true, confirm };
  const r = await fetch(cfg.api + "/ask", { method: "POST", cache: "no-store", headers: { Authorization: "Bearer " + cfg.token, "Content-Type": "application/json" }, body: JSON.stringify({ trip_ref: cfg.trip_ref, lang: LANG, ...body }) });
  const j = await r.json().catch(() => ({}));
  if (r.status === 409 && j.error === "confirm") { by("rb-msg").textContent = j.message; by("rb-confirm").hidden = false; by("rb-yes").focus(); return; }
  by("rb-confirm").hidden = true;
  if (!r.ok) { throw new Error(j.message || "Something went wrong. Nothing was counted."); }
  by("answer").textContent = j.reply; by("answer-box").hidden = false;
  const d = j.plan.days, last = d[d.length - 1];
  by("plan-sum").textContent = `${d.length} stops from ${j.plan.inputs.start}, arriving in ${last.n} on ${day(last.date + "T12:00:00")}. Open it in the planner to keep it.`;
  by("plan-box").hidden = false; window.OC_TP_NEWPLAN = j.plan; msg("Rebuilt."); await refresh();
}
by("rb-btn").addEventListener("click", (e) => run(e.currentTarget, () => rebuild(false)));
by("rb-yes").addEventListener("click", (e) => run(e.currentTarget, () => rebuild(true)));
by("rb-no").addEventListener("click", () => { by("rb-confirm").hidden = true; msg("Nothing changed."); });
by("buy-btn").addEventListener("click", (e) => run(e.currentTarget, async () => { const r = await api("checkout", { planned_start: by("start").value, planned_finish: by("finish").value }); location.href = r.url; }));
by("finish-btn").addEventListener("click", (e) => run(e.currentTarget, async () => { await api("update_finish", { planned_finish: by("finish2").value }); msg("Finish date updated."); await refresh(); }));
by("comp-btn").addEventListener("click", (e) => run(e.currentTarget, async () => { const r = await api("companion", { email: by("comp").value }); msg(r.message); await refresh(); }));
by("refund-btn").addEventListener("click", (e) => run(e.currentTarget, async () => { const r = await api("refund", {}); msg(r.message); await refresh(); }));
if (cfg.api && cfg.token && cfg.trip_ref) { run(null, refresh); } else { msg("Open this page from the staging planner while signed in."); by("buy").hidden = false; }
