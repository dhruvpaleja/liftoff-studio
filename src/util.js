export const json = (data, status = 200, headers = {}) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers },
  });

export const fail = (message, status = 400) => json({ error: message }, status);

export const esc = (s = "") =>
  String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

// Short, URL-safe ids. Tokens are longer because they authorise edits/deletes.
const ALPHA = "abcdefghijkmnopqrstuvwxyz23456789";
export const rid = (n = 8) => {
  const b = crypto.getRandomValues(new Uint8Array(n));
  return Array.from(b, (x) => ALPHA[x % ALPHA.length]).join("");
};
export const token = () => rid(24);

export const clip = (s, n) => (typeof s === "string" ? s.trim().slice(0, n) : "");

export async function readJson(request, max = 20000) {
  const text = await request.text();
  if (text.length > max) throw new Error("Request too large");
  try {
    return JSON.parse(text || "{}");
  } catch {
    throw new Error("Body must be JSON");
  }
}

// Fixed-window rate limit backed by KV. Good enough to stop one visitor
// from burning the free AI quota; not a security boundary.
export async function rateLimit(env, request, bucket, limit, windowSec) {
  const ip = request.headers.get("cf-connecting-ip") || "local";
  const win = Math.floor(Date.now() / 1000 / windowSec);
  const key = `rl:${bucket}:${ip}:${win}`;
  const n = parseInt((await env.KV.get(key)) || "0", 10);
  if (n >= limit) return false;
  await env.KV.put(key, String(n + 1), { expirationTtl: Math.max(60, windowSec * 2) });
  return true;
}
