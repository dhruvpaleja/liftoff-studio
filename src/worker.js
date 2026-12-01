import { json, fail, readJson, rateLimit } from "./util.js";
import { generateKit, normaliseInput, providers, claudeBudget, claudeSpent } from "./ai.js";
import { createPage, loadPage, renderPage } from "./page.js";
import { createBot, loadBot, stopBot, publicBot, authorised, runBot, runAllBots, inboxReceive } from "./bot.js";
import { channelFeed, resolveChannel } from "./youtube.js";

async function api(request, env, url) {
  const { pathname } = url;
  const method = request.method;
  const origin = url.origin;
  let m;

  if (pathname === "/api/health") {
    const chain = providers(env);
    const cooling = !!(await env.KV.get("cool:gemini"));
    const spent = await claudeSpent(env);
    const cap = claudeBudget(env);
    // Claude counts as out once less than a worst-case call (~5 cents) is left.
    const claudeOut = !env.ANTHROPIC_API_KEY || spent > cap - 0.05 || !!(await env.KV.get("cool:claude"));
    const active = chain.find((m) => !(cooling && m.startsWith("google/")) && !(claudeOut && m.startsWith("anthropic/")));
    return json({
      ok: true,
      ai: active,
      chain,
      geminiCoolingDown: cooling,
      claude: env.ANTHROPIC_API_KEY ? { spentUsd: +spent.toFixed(4), capUsd: cap, available: !claudeOut } : null,
    });
  }

  // 1. Idea Machine
  if (pathname === "/api/kit" && method === "POST") {
    if (!(await rateLimit(env, request, "kit", 30, 3600))) return fail("You've made a lot of kits this hour. Try again later.", 429);
    const input = normaliseInput(await readJson(request));
    return json(await generateKit(env, input));
  }

  // Thumbnail art: FLUX on Workers AI. Text is overlaid in the browser so it stays crisp.
  if (pathname === "/api/thumb" && method === "POST") {
    if (!(await rateLimit(env, request, "thumb", 12, 3600))) return fail("Thumbnail limit reached for this hour.", 429);
    const b = await readJson(request);
    const topic = String(b.topic || "").slice(0, 400);
    if (topic.length < 3) return fail("Generate a kit first");
    const mood = String(b.mood || "").slice(0, 80);
    const prompt = `Cinematic YouTube thumbnail background for ${String(b.kind || "a release").replace("_", " ")}: ${topic}. ${mood ? "Mood: " + mood + "." : ""} Bold single focal subject, dramatic lighting, high contrast, rich color, shallow depth of field, clean negative space on the left for title text. No text, no letters, no watermark.`;
    const r = await env.AI.run("@cf/black-forest-labs/flux-1-schnell", { prompt, steps: 6 });
    if (!r?.image) return fail("Image model returned nothing. Try again.", 502);
    return json({ image: `data:image/jpeg;base64,${r.image}`, prompt });
  }

  // Channel lookup (used by the bot preview)
  if (pathname === "/api/channel" && method === "GET") {
    const id = await resolveChannel(url.searchParams.get("q") || "");
    const feed = await channelFeed(id);
    return json({ ...feed, videos: feed.videos.slice(0, 6) });
  }

  // 2. Release Page
  if (pathname === "/api/pages" && method === "POST") {
    if (!(await rateLimit(env, request, "page", 40, 3600))) return fail("Too many pages this hour.", 429);
    const { page, secret } = await createPage(env, await readJson(request));
    return json({ id: page.id, url: `${origin}/r/${page.id}`, secret, page }, 201);
  }
  if ((m = pathname.match(/^\/api\/pages\/([a-z0-9]{7})$/)) && method === "GET") {
    const page = await loadPage(env, m[1]);
    if (!page) return fail("Not found", 404);
    const { secretHash, ...rest } = page;
    return json(rest);
  }

  // 3. Release Bot
  if (pathname === "/api/bots" && method === "POST") {
    if (!(await rateLimit(env, request, "bot", 15, 3600))) return fail("Too many bots this hour.", 429);
    const { bot, secret, latest } = await createBot(env, await readJson(request), origin);
    return json({ bot: publicBot(bot), secret, latest }, 201);
  }
  if ((m = pathname.match(/^\/api\/bots\/([a-z0-9]{8})(\/test)?$/))) {
    const bot = await loadBot(env, m[1]);
    if (!bot) return fail("Bot not found", 404);
    if (method === "GET") return json(publicBot(bot));
    const secret = request.headers.get("x-bot-secret");
    if (!(await authorised(bot, secret))) return fail("Wrong or missing bot key", 403);
    if (m[2] && method === "POST") {
      if (!(await rateLimit(env, request, "bottest", 20, 3600))) return fail("Slow down a little.", 429);
      const posted = await runBot(env, bot, { force: true });
      return json({ posted, bot: publicBot(bot) });
    }
    if (method === "DELETE") {
      await stopBot(env, bot.id);
      return json({ deleted: true });
    }
  }

  // Demo inbox: Discord-compatible webhook receiver + reader
  if ((m = pathname.match(/^\/api\/inbox\/([a-z0-9]{10})(\/webhook)?$/))) {
    if (m[2] && method === "POST") {
      if (!(await rateLimit(env, request, "inbox", 60, 3600))) return fail("Too many messages", 429);
      await inboxReceive(env, m[1], await readJson(request, 12000));
      return new Response(null, { status: 204 });
    }
    if (!m[2] && method === "GET") return json(JSON.parse((await env.KV.get(`inbox:${m[1]}`)) || "[]"));
  }

  return fail("Not found", 404);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    try {
      if (url.pathname.startsWith("/api/")) return await api(request, env, url);
      const r = url.pathname.match(/^\/r\/([a-z0-9]{7})\/?$/);
      if (r) {
        const page = await loadPage(env, r[1]);
        if (!page) return new Response("This release page doesn't exist.", { status: 404 });
        return new Response(renderPage(page, url.origin), {
          headers: { "content-type": "text/html; charset=utf-8", "cache-control": "public, max-age=60" },
        });
      }
      return env.ASSETS.fetch(request);
    } catch (e) {
      console.log("error", url.pathname, e.stack || e.message);
      return fail(e.message || "Something went wrong", 400);
    }
  },

  async scheduled(event, env, ctx) {
    ctx.waitUntil(runAllBots(env).then((n) => console.log(`cron: checked ${n} bots`)));
  },
};
