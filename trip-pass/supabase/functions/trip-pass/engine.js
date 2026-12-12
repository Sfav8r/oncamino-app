// Rebuilds are checked on the server with the same planner engine the app uses (oncamino-engine.js, copied from
// the engine branch): a rebuild counts only if the engine builds a real plan from what the AI proposed.
export function loadEngine(src) { const w = {}; new Function("window", src)(w); if (!w.OCEngine || !w.OCEngine.route) { throw new Error("engine"); } return w.OCEngine; }

const PACE = { easy: 0, moderate: 1, strong: 2, "very strong": 3 };
export function buildPlan(E, req, snap) {
  if (!req || typeof req !== "object") { return null; }
  const R = E.route, s = snap || {}, first = (s.stages || [])[0] || {}, last = (s.stages || []).slice(-1)[0] || {};
  const start = String(req.start || first.from || ""), end = String(req.end || last.to || "");
  const date = String(req.date || first.date || "");
  if (R.kmOf(start) === null || !/^\d{4}-\d\d-\d\d$/.test(date) || isNaN(new Date(date + "T00:00:00Z"))) { return null; }
  const endOk = end && !/^Santiago/.test(end) && R.kmOf(end) !== null;
  if (endOk && R.kmOf(end) <= R.kmOf(start)) { return null; }
  const mode = ["foot", "bike", "ebike"].includes(req.mode) ? req.mode : (["foot", "bike", "ebike"].includes(s.mode) ? s.mode : "foot");
  const pace = Number.isInteger(req.pace) && req.pace >= 0 && req.pace <= 3 ? req.pace : (PACE[String(req.pace).toLowerCase()] ?? 1);
  const inputs = { start, end: endOk ? end : "", date, mode, pace, rest: ["none", "few", "auto"].includes(req.rest) ? req.rest : "none", bed: req.bed === "albergue" ? "albergue" : "private", road: !!req.road };
  if (mode === "ebike") { inputs.batteryWh = [400, 500, 625, 750].includes(req.batteryWh) ? req.batteryWh : 500; inputs.reservePct = 20; }
  let p;
  try { p = E.build(R, inputs); } catch (e) { return null; }
  if (!p || !Array.isArray(p.days) || !p.days.length) { return null; }
  if (inputs.end) { const ke = R.kmOf(inputs.end), i = p.days.findIndex((y) => y.km >= ke - 0.05); if (i >= 0) { p.days = p.days.slice(0, i + 1); } }
  return { inputs, days: p.days.map((y) => ({ n: y.n, date: y.date, km: y.km, from: y.from, dist: y.dist, up: y.up, nights: y.nights, rest: y.rest ? 1 : 0 })) };
}
