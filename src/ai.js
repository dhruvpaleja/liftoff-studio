// The Idea Machine: topic in, a YouTube-ready release kit out.
// Runs on Workers AI (no API key to leak), asks for strict JSON, then
// validates the result against YouTube's real limits before returning it.

import Anthropic from "@anthropic-ai/sdk";
import { clip } from "./util.js";

export const MODEL = "@cf/openai/gpt-oss-120b";
const FALLBACK = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";

// Pull the assistant text out of either Workers AI response shape
// (Responses-API style for gpt-oss, chat style for Llama).
function textOf(r) {
  if (typeof r?.response === "string") return r.response;
  if (r?.response && typeof r.response === "object") return JSON.stringify(r.response);
  const msg = (r?.output || []).filter((o) => o.type === "message").pop();
  const t = msg?.content?.map((c) => c.text || "").join("");
  return t || r?.choices?.[0]?.message?.content || "";
}

async function workersAI(env, messages, { maxTokens = 2400, temperature = 0.8 } = {}) {
  const system = messages.find((m) => m.role === "system")?.content || "";
  const user = messages.filter((m) => m.role !== "system").map((m) => m.content).join("\n\n");
  try {
    const r = await env.AI.run(MODEL, { instructions: system, input: user, reasoning: { effort: "low" } });
    const text = textOf(r);
    if (text) return { text, model: MODEL };
  } catch (e) {
    console.log("gpt-oss failed:", e.message);
  }
  const r = await env.AI.run(FALLBACK, { messages, max_tokens: maxTokens, temperature });
  return { text: textOf(r), model: FALLBACK };
}

const SCHEMA = {
  type: "object",
  properties: {
    titles: {
      type: "array",
      items: {
        type: "object",
        properties: { title: { type: "string" }, angle: { type: "string" } },
        required: ["title", "angle"],
      },
    },
    description: { type: "string" },
    hashtags: { type: "array", items: { type: "string" } },
    tags: { type: "array", items: { type: "string" } },
    thumbnail_text: { type: "array", items: { type: "string" } },
    pinned_comment: { type: "string" },
    shorts_hooks: { type: "array", items: { type: "string" } },
  },
  required: ["titles", "description", "hashtags", "tags", "thumbnail_text", "pinned_comment", "shorts_hooks"],
};

const KINDS = {
  song: "a new song release",
  music_video: "a music video",
  short_film: "an AI short film",
  trailer: "a film trailer or teaser",
  lyric_video: "a lyric video",
};

export function normaliseInput(b = {}) {
  const kind = KINDS[b.kind] ? b.kind : "song";
  const input = {
    kind,
    topic: clip(b.topic, 600),
    artist: clip(b.artist, 80),
    mood: clip(b.mood, 80),
    audience: clip(b.audience, 120),
    language: clip(b.language, 40) || "English",
    credits: clip(b.credits, 600),
    keywords: clip(b.keywords, 200),
  };
  if (input.topic.length < 3) throw new Error("Describe the song or film in a few words");
  return input;
}

const LANG_GUIDE = {
  Hinglish: "Hinglish: Hindi words written in Roman script mixed with English, the way young Indians text (e.g. 'Kya scene hai', 'dil se'). Never Devanagari, never pure English.",
  Hindi: "Hindi in Devanagari script.",
};

function prompt(i) {
  const lang = LANG_GUIDE[i.language] || i.language;
  return [
    {
      role: "system",
      content: `OUTPUT LANGUAGE: ${lang} Titles, description, thumbnail text, pinned comment and Shorts hooks must all be in this language. Hashtags and tags may mix in English.

You are the release strategist for an AI film and music studio. You write YouTube packaging that gets clicks without lying.
Rules:
- Titles: exactly 6 options, each 40-70 characters, each a different angle: curiosity, emotion, story, specificity, search, bold. Full, specific titles (not 3-word labels). No clickbait the video can't deliver. No ALL CAPS sentences, at most one emoji per title.
- Description: use real line breaks (\\n). Line 1-2: a hook under 150 characters (only this shows before "...more"). Blank line. 2-4 short lines about the work. Blank line. "Credits" on its own line, then one "Role: Name" per line built ONLY from the credits given (if none, just the artist/studio). Never invent URLs, streaming links, people, awards or numbers. Blank line. Last line: exactly 3 hashtags.
- Hashtags: 10-15, relevant and specific, no spaces inside a hashtag, most important first (YouTube shows the first 3 above the title).
- Tags: 12-20 search phrases people would actually type.
- Never mention months, years or release dates anywhere unless the user gave them.
- Never invent runtimes, durations ("2-minute"), episode numbers, view counts or any number that isn't in the input.
- Never put the angle name itself in a title (no "Bold ...", "Curiosity ...", "Story of ...").
- Every title must contain a concrete image or detail from the topic. Avoid filler like "journey", "vibes", "experience", "unforgettable", "must-watch".
- thumbnail_text: 3 options, max 4 words each.
- pinned_comment: one line that starts a conversation.
- shorts_hooks: 3 hooks for 15-30s Shorts cut from this release, each one sentence.
Reminder: write in ${lang} Reply with one JSON object only, exactly this shape:
{"titles":[{"title":"...","angle":"curiosity"}],"description":"...","hashtags":["#..."],"tags":["..."],"thumbnail_text":["..."],"pinned_comment":"...","shorts_hooks":["..."]}`,
    },
    {
      role: "user",
      content: `Release type: ${KINDS[i.kind]}
Topic / concept: ${i.topic}
Artist or studio: ${i.artist || "(not given)"}
Mood: ${i.mood || "(not given)"}
Audience: ${i.audience || "(not given)"}
Keywords to include: ${i.keywords || "(none)"}
Credits: ${i.credits || "(none)"}`,
    },
  ];
}

function parseLoose(out) {
  if (out && typeof out === "object" && !Array.isArray(out)) return out;
  const s = String(out || "");
  const start = s.indexOf("{");
  const end = s.lastIndexOf("}");
  if (start < 0 || end < start) throw new Error("The model didn't return JSON");
  return JSON.parse(s.slice(start, end + 1));
}

const hashtag = (h) =>
  "#" +
  String(h || "")
    .replace(/^#+/, "")
    .replace(/[^\p{L}\p{N}_]/gu, "")
    .slice(0, 40);

// Enforce YouTube's limits so the kit can be pasted straight into Studio.
export function tidy(raw, input) {
  // Models love to add "2026" to titles. Drop any year the user never typed.
  const given = new Set((JSON.stringify(input).match(/\b(19|20)\d{2}\b/g) || []));
  const YEAR = /\b(?:19|20)\d{2}\b/g;
  const hasNewYear = (t) => (String(t).match(/(?:19|20)\d{2}/g) || []).some((y) => !given.has(y));
  const dropYears = (t) =>
    String(t || "")
      .replace(YEAR, (y) => (given.has(y) ? y : ""))
      // Invented runtimes ("3-Minute Chill", "2 min teaser") unless the user typed one.
      .replace(/\b\d+\s*[-‑]?\s*(?:minutes?|mins?|seconds?|secs?|hours?|hrs?|bpm)\b/gi, (m) => (JSON.stringify(input).toLowerCase().includes(m.toLowerCase()) ? m : ""))
      .replace(/\s*[,–—|-]\s*(?=[,–—|-]|$)/g, "")
      .replace(/\(\s*\)/g, "")
      .replace(/[ \t]{2,}/g, " ")
      .replace(/\s+([,.!?])/g, "$1")
      .trim();
  raw = {
    ...raw,
    titles: (raw.titles || []).map((t) => (typeof t === "string" ? dropYears(t) : { ...t, title: dropYears(t.title) })),
    description: String(raw.description || "").split("\n").map(dropYears).join("\n"),
    hashtags: (raw.hashtags || []).filter((h) => !hasNewYear(h)),
    tags: (raw.tags || []).filter((t) => !hasNewYear(t)),
    thumbnail_text: (raw.thumbnail_text || []).map(dropYears),
    shorts_hooks: (raw.shorts_hooks || []).map(dropYears),
  };
  const titles = (raw.titles || [])
    .map((t) => ({ title: clip(typeof t === "string" ? t : t.title, 100), angle: clip(t.angle, 40) || "Angle" }))
    .filter((t) => t.title)
    .slice(0, 6)
    .map((t) => ({ ...t, chars: [...t.title].length, ok: [...t.title].length <= 70 }));

  const seen = new Set();
  const hashtags = (raw.hashtags || [])
    .map(hashtag)
    .filter((h) => h.length > 2 && !seen.has(h.toLowerCase()) && seen.add(h.toLowerCase()))
    .slice(0, 15);

  // YouTube allows 500 characters of tags in total (commas count).
  const tags = [];
  let used = 0;
  for (const t of raw.tags || []) {
    const tag = clip(String(t).replace(/[<>,]/g, ""), 60);
    if (!tag || tags.includes(tag)) continue;
    if (used + tag.length + (tags.length ? 1 : 0) > 500) break;
    used += tag.length + (tags.length ? 1 : 0);
    tags.push(tag);
  }

  let description = clip(raw.description, 4900).replace(/\r/g, "");
  // Strip any URLs the model invented despite instructions.
  description = description.replace(/https?:\/\/\S+/g, "").replace(/\n{3,}/g, "\n\n").trim();

  return {
    input,
    titles,
    description,
    descriptionChars: [...description].length,
    hookPreview: description.split("\n").filter(Boolean).slice(0, 2).join(" ").slice(0, 157),
    hashtags,
    tags,
    tagsChars: used,
    thumbnail: (raw.thumbnail_text || []).map((t) => clip(t, 40)).filter(Boolean).slice(0, 3),
    pinnedComment: clip(raw.pinned_comment, 300),
    shortsHooks: (raw.shorts_hooks || []).map((t) => clip(t, 200)).filter(Boolean).slice(0, 3),
    model: MODEL,
    createdAt: new Date().toISOString(),
  };
}

// ---- Provider chain: Gemini → Groq → Workers AI. Each is used only if its key
// is set; any failure falls through to the next, so generation never breaks.

const GEMINI_DEFAULT = "gemini-3.8-flash";
const GROQ_DEFAULT = "openai/gpt-oss-120b";

export function providers(env) {
  const list = [];
  if (env.ANTHROPIC_API_KEY) list.push(`anthropic/${env.CLAUDE_MODEL || CLAUDE_DEFAULT}`);
  list.push(MODEL);
  if (env.GROQ_API_KEY) list.push(`groq/${env.GROQ_MODEL || GROQ_DEFAULT}`);
  if (env.GEMINI_API_KEY) list.push(`google/${env.GEMINI_MODEL || GEMINI_DEFAULT}`);
  return list;
}

async function gemini(env, messages, { maxTokens = 4000, temperature = 0.8, json = true } = {}) {
  const model = env.GEMINI_MODEL || GEMINI_DEFAULT;
  const system = messages.find((m) => m.role === "system")?.content || "";
  const user = messages.filter((m) => m.role !== "system").map((m) => m.content).join("\n\n");
  const call = () => fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
    method: "POST",
    signal: AbortSignal.timeout(12000),
    headers: { "content-type": "application/json", "x-goog-api-key": env.GEMINI_API_KEY },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: system }] },
      contents: [{ role: "user", parts: [{ text: user }] }],
      generationConfig: { temperature, maxOutputTokens: maxTokens, ...(json ? { responseMimeType: "application/json" } : {}) },
    }),
  });
  const res = await call();
  // Busy (503/429): skip Gemini for 10 minutes instead of making every user wait.
  if (res.status === 503 || res.status === 429) await env.KV.put("cool:gemini", "1", { expirationTtl: 600 }).catch(() => {});
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Gemini ${res.status}: ${d.error?.message || "error"}`);
  const text = d.candidates?.[0]?.content?.parts?.filter((p) => !p.thought).map((p) => p.text || "").join("") || "";
  if (!text) throw new Error("Gemini returned nothing");
  return { text, model: `google/${model}` };
}

async function groq(env, messages, { maxTokens = 4000, temperature = 0.8, json = true } = {}) {
  const model = env.GROQ_MODEL || GROQ_DEFAULT;
  const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
    method: "POST",
    signal: AbortSignal.timeout(20000),
    headers: { "content-type": "application/json", authorization: `Bearer ${env.GROQ_API_KEY}` },
    body: JSON.stringify({
      model,
      messages,
      temperature,
      max_completion_tokens: maxTokens,
      ...(model.includes("gpt-oss") ? { reasoning_effort: env.GROQ_REASONING || "low" } : {}),
      ...(json ? { response_format: { type: "json_object" } } : {}),
    }),
  });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Groq ${res.status}: ${d.error?.message || "error"}`);
  const text = d.choices?.[0]?.message?.content || "";
  if (!text) throw new Error("Groq returned nothing");
  return { text, model: `groq/${model}` };
}

// ---- Claude Sonnet 5.5 at low effort, behind a hard spending cap.
// Every call's real cost (from the usage the API returns) is added to a KV
// counter. Before each call we check that even a worst-case response would
// still fit under the cap; once it wouldn't, Claude is skipped and the rest of
// the chain (Workers AI, Groq, Gemini) carries on.

const CLAUDE_DEFAULT = "claude-sonnet-5-5";
// USD per million tokens for Claude Sonnet 5.5.
const PRICE = { input: 2, output: 10, cacheWrite: 2.5, cacheRead: 0.1 };
const HARD_MAX_USD = 10; // never more than this, whatever the env var says
const SPEND_KEY = "spend:claude:total";

export function claudeBudget(env) {
  const asked = Number(env.CLAUDE_BUDGET_USD);
  return Math.min(Number.isFinite(asked) && asked > 0 ? asked : 5, HARD_MAX_USD);
}

export async function claudeSpent(env) {
  return Number((await env.KV.get(SPEND_KEY).catch(() => null)) || 0);
}

const usd = (u = {}) =>
  ((u.input_tokens || 0) * PRICE.input +
    (u.output_tokens || 0) * PRICE.output +
    (u.cache_creation_input_tokens || 0) * PRICE.cacheWrite +
    (u.cache_read_input_tokens || 0) * PRICE.cacheRead) /
  1e6;

// Same schema, in the strict form structured outputs need.
const strict = (s) =>
  s.type === "object"
    ? { ...s, additionalProperties: false, properties: Object.fromEntries(Object.entries(s.properties).map(([k, v]) => [k, strict(v)])) }
    : s.type === "array"
    ? { ...s, items: strict(s.items) }
    : s;
const KIT_SCHEMA = strict(SCHEMA);

async function claude(env, messages, { maxTokens = 4000, json = true } = {}) {
  const model = env.CLAUDE_MODEL || CLAUDE_DEFAULT;
  const system = messages.find((m) => m.role === "system")?.content || "";
  const user = messages.filter((m) => m.role !== "system").map((m) => m.content).join("\n\n");

  // Worst case for this call: the whole prompt plus every allowed output token.
  // (One token per character over-counts English, so it stays safe for Hindi too.)
  const worst = ((system.length + user.length) * PRICE.input + maxTokens * PRICE.output) / 1e6;
  const spent = await claudeSpent(env);
  if (spent + worst > claudeBudget(env)) throw new Error(`Claude budget used ($${spent.toFixed(2)} of $${claudeBudget(env)})`);

  // Keys that aren't scoped to one workspace must name it on every request.
  const client = new Anthropic({
    apiKey: env.ANTHROPIC_API_KEY,
    timeout: 30000,
    maxRetries: 0,
    ...(env.ANTHROPIC_WORKSPACE_ID ? { defaultHeaders: { "anthropic-workspace-id": env.ANTHROPIC_WORKSPACE_ID } } : {}),
  });
  let r;
  try {
    r = await client.messages.create({
      model,
      max_tokens: maxTokens,
      system,
      messages: [{ role: "user", content: user }],
      output_config: { effort: "low", ...(json ? { format: { type: "json_schema", schema: KIT_SCHEMA } } : {}) },
    });
  } catch (e) {
    if (e instanceof Anthropic.RateLimitError || (e instanceof Anthropic.APIError && e.status >= 500)) {
      await env.KV.put("cool:claude", "1", { expirationTtl: 300 }).catch(() => {});
    }
    throw new Error(`Claude ${e.status || ""}: ${e.message}`);
  }

  // Count the spend before anything else, even if the reply turns out unusable.
  // Re-read first so a call that finished meanwhile isn't overwritten.
  const cost = usd(r.usage);
  const total = Math.max(await claudeSpent(env), spent) + cost;
  await env.KV.put(SPEND_KEY, String(total)).catch(() => {});
  console.log("claude", model, JSON.stringify({ in: r.usage?.input_tokens, out: r.usage?.output_tokens, cost: cost.toFixed(5), total: total.toFixed(4) }));

  if (r.stop_reason === "refusal") throw new Error("Claude declined this one");
  if (r.stop_reason === "max_tokens") throw new Error("Claude ran out of room");
  const text = r.content.filter((b) => b.type === "text").map((b) => b.text).join("");
  if (!text) throw new Error("Claude returned nothing");
  return { text, model: `anthropic/${model}` };
}

async function chain(env, messages, opts = {}) {
  const tries = [];
  const cooling = env.GEMINI_API_KEY ? await env.KV.get("cool:gemini").catch(() => null) : null;
  const claudeBusy = env.ANTHROPIC_API_KEY ? await env.KV.get("cool:claude").catch(() => null) : null;
  // Claude Sonnet first while there's budget, then Cloudflare Workers AI (best
  // of the free ones in our tests), Groq (fastest), Gemini, one more Workers AI.
  if (env.ANTHROPIC_API_KEY && !claudeBusy) tries.push(() => claude(env, messages, opts));
  tries.push(() => workersAI(env, messages, opts));
  if (env.GROQ_API_KEY) tries.push(() => groq(env, messages, opts));
  if (env.GEMINI_API_KEY && !cooling) tries.push(() => gemini(env, messages, opts));
  tries.push(() => workersAI(env, messages, opts));
  return tries;
}

export async function generateKit(env, input) {
  const messages = prompt(input);
  let last;
  for (const run of await chain(env, messages)) {
    try {
      const r = await run();
      const kit = tidy(parseLoose(r.text), input);
      if (kit.titles.length >= 5 && kit.description && kit.hashtags.length >= 5 && kit.tags.length >= 5) return { ...kit, model: r.model };
      last = new Error(`${r.model} returned an incomplete kit`);
      console.log("incomplete kit from", r.model, JSON.stringify({ t: kit.titles.length, h: kit.hashtags.length, g: kit.tags.length, d: !!kit.description }));
    } catch (e) {
      last = e;
      console.log("provider failed:", e.message);
    }
  }
  throw new Error(`${last?.message || "Generation failed"}. Try again.`);
}

// One-line caption for the release bot, written in the studio's voice.
export async function botCaption(env, video) {
  const messages = [
    {
      role: "system",
      content:
        "Write one short, warm announcement line (max 18 words) for a new YouTube upload, for the channel's community on Discord or Telegram. Base it on the actual title and description; be specific to this video, never generic. Do not call it AI-made unless the title or description says so. No hashtags, no links, no quotes, no emojis at the start. Reply with the line only.",
    },
    { role: "user", content: `Title: ${video.title}\nChannel: ${video.channel}\nDescription: ${video.description || ""}` },
  ];
  for (const run of await chain(env, messages, { maxTokens: 400, temperature: 0.7, json: false })) {
    try {
      const r = await run();
      const line = r.text.trim().split("\n")[0].replace(/^["']|["']$/g, "");
      if (line) return clip(line, 160);
    } catch {}
  }
  return "";
}
