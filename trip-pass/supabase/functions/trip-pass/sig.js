// Stripe webhook signature check (Stripe-Signature: t=...,v1=...), Web Crypto only, so it runs in Deno and Node.
const enc = new TextEncoder();
async function hmacHex(secret, msg) {
  const k = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const s = new Uint8Array(await crypto.subtle.sign("HMAC", k, enc.encode(msg)));
  return Array.from(s, (b) => b.toString(16).padStart(2, "0")).join("");
}
function same(a, b) { if (a.length !== b.length) { return false; } let r = 0; for (let i = 0; i < a.length; i++) { r |= a.charCodeAt(i) ^ b.charCodeAt(i); } return r === 0; }

export async function verifyStripe(raw, header, secret, nowSec, toleranceSec = 300) {
  if (!secret || !header) { throw new Error("no signature"); }
  const parts = Object.fromEntries(String(header).split(",").map((x) => x.split("=")).filter((x) => x.length === 2).map(([k, v]) => [k.trim(), v.trim()]));
  const t = Number(parts.t); const v1s = String(header).split(",").filter((x) => x.trim().startsWith("v1=")).map((x) => x.trim().slice(3));
  if (!t || !v1s.length) { throw new Error("bad signature header"); }
  if (Math.abs((nowSec ?? Date.now() / 1000) - t) > toleranceSec) { throw new Error("signature too old"); }
  const want = await hmacHex(secret, t + "." + raw);
  if (!v1s.some((v) => same(v, want))) { throw new Error("signature mismatch"); }
  return JSON.parse(raw);
}
export async function signStripe(raw, secret, t) { return "t=" + t + ",v1=" + (await hmacHex(secret, t + "." + raw)); } // tests only
