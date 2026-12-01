// Release Bot: watches a YouTube channel's RSS feed on a cron and posts each
// new upload to Discord (webhook) or Telegram (bot). State lives in KV.

import { channelFeed, resolveChannel } from "./youtube.js";
import { botCaption } from "./ai.js";
import { clip, rid, token } from "./util.js";

const DISCORD = /^https:\/\/(?:ptb\.|canary\.)?discord(?:app)?\.com\/api\/webhooks\/\d+\/[\w-]+$/;
const TG_TOKEN = /^\d{6,12}:[\w-]{30,}$/;
const TG_CHAT = /^(-?\d{5,20}|@[A-Za-z]\w{3,31})$/;
export const DEFAULT_TEMPLATE = "{caption}\n**{title}** is out now: {url}";

async function sha(s) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function publicBot(b) {
  const t = b.target;
  return {
    id: b.id,
    channelId: b.channelId,
    channel: b.channel,
    channelUrl: `https://www.youtube.com/channel/${b.channelId}`,
    target:
      t.type === "telegram"
        ? { type: "telegram", chat: t.chatId }
        : { type: t.inboxId ? "demo" : "discord", inboxId: t.inboxId || null, webhook: t.inboxId ? null : t.webhookUrl.replace(/\/[\w-]+$/, "/••••") },
    template: b.template,
    includeShorts: b.includeShorts,
    aiCaption: b.aiCaption,
    lastChecked: b.lastChecked,
    lastPosted: b.lastPosted,
    log: b.log.slice(0, 15),
    createdAt: b.createdAt,
  };
}

export async function createBot(env, body, origin) {
  const channelId = await resolveChannel(body.channel);
  const feed = await channelFeed(channelId);
  let target;
  if (body.target === "telegram") {
    const botToken = String(body.botToken || "").trim();
    const chatId = String(body.chatId || "").trim();
    if (!TG_TOKEN.test(botToken)) throw new Error("That Telegram bot token looks wrong (from @BotFather, like 123456:ABC…)");
    if (!TG_CHAT.test(chatId)) throw new Error("Chat ID should be a number like -1001234567890 or a @channelname");
    target = { type: "telegram", botToken, chatId };
  } else if (body.target === "demo") {
    const inboxId = rid(10);
    target = { type: "discord", webhookUrl: `${origin}/api/inbox/${inboxId}/webhook`, inboxId };
  } else {
    const webhookUrl = String(body.webhookUrl || "").trim();
    if (!DISCORD.test(webhookUrl)) throw new Error("Paste a Discord webhook URL (Server Settings → Integrations → Webhooks)");
    target = { type: "discord", webhookUrl };
  }
  const secret = token();
  const bot = {
    id: rid(8),
    secretHash: await sha(secret),
    channelId,
    channel: feed.channel,
    target,
    template: clip(body.template, 400) || DEFAULT_TEMPLATE,
    includeShorts: body.includeShorts !== false,
    aiCaption: body.aiCaption !== false,
    // Everything already on the channel counts as seen, so we never spam a backlog.
    seen: feed.videos.map((v) => v.id),
    lastChecked: new Date().toISOString(),
    lastPosted: null,
    log: [{ at: new Date().toISOString(), ok: true, msg: `Watching ${feed.channel}. ${feed.videos.length} existing uploads marked as seen.` }],
    createdAt: new Date().toISOString(),
  };
  await env.KV.put(`bot:${bot.id}`, JSON.stringify(bot));
  return { bot, secret, latest: feed.videos[0] || null };
}

export async function loadBot(env, id) {
  const raw = await env.KV.get(`bot:${id}`, { cacheTtl: 30 });
  const bot = raw ? JSON.parse(raw) : null;
  return bot && !bot.deleted ? bot : null;
}

// Stopping overwrites the record with a tombstone (a write is visible sooner
// than a delete across KV's edge caches), then it expires on its own.
export async function stopBot(env, id) {
  await env.KV.put(`bot:${id}`, JSON.stringify({ deleted: true, at: new Date().toISOString() }), { expirationTtl: 86400 });
}

export async function authorised(bot, secret) {
  return !!secret && (await sha(secret)) === bot.secretHash;
}

function render(template, v, caption) {
  return template
    .replaceAll("{caption}", caption || "New upload from the studio.")
    .replaceAll("{title}", v.title)
    .replaceAll("{url}", v.url)
    .replaceAll("{channel}", v.channel)
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, 1900);
}

const tgEscape = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export async function deliver(env, bot, video) {
  const caption = bot.aiCaption ? await botCaption(env, video) : "";
  const text = render(bot.template, video, caption);
  const t = bot.target;
  if (t.type === "telegram") {
    const html = tgEscape(text).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>");
    const res = await fetch(`https://api.telegram.org/bot${t.botToken}/sendPhoto`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        chat_id: t.chatId,
        photo: video.thumbnail,
        caption: html.slice(0, 1000),
        parse_mode: "HTML",
        reply_markup: { inline_keyboard: [[{ text: "▶ Watch on YouTube", url: video.url }]] },
      }),
    });
    const d = await res.json().catch(() => ({}));
    if (!res.ok || !d.ok) throw new Error(`Telegram: ${d.description || res.status}`);
    return text;
  }
  const payload = {
      username: bot.channel ? `${bot.channel} · Releases` : "Liftoff Releases",
      content: text,
      allowed_mentions: { parse: [] },
      embeds: [
        {
          title: video.title.slice(0, 256),
          url: video.url,
          description: (video.description || "").slice(0, 300),
          color: 0x131313,
          author: { name: video.channel, url: `https://www.youtube.com/channel/${bot.channelId}` },
          image: { url: video.isShort ? `https://i.ytimg.com/vi/${video.id}/hqdefault.jpg` : `https://i.ytimg.com/vi/${video.id}/maxresdefault.jpg` },
          footer: { text: video.isShort ? "New Short" : "New upload" },
          timestamp: video.published || new Date().toISOString(),
        },
      ],
  };
  // The demo inbox speaks the same Discord webhook format; deliver in-process
  // (a Worker can't reliably fetch its own workers.dev hostname).
  if (t.inboxId) {
    await inboxReceive(env, t.inboxId, payload);
    return text;
  }
  const res = await fetch(t.webhookUrl + "?wait=true", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error(`Discord: ${res.status} ${(await res.text()).slice(0, 120)}`);
  return text;
}

function pushLog(bot, ok, msg) {
  bot.log.unshift({ at: new Date().toISOString(), ok, msg: clip(msg, 300) });
  bot.log = bot.log.slice(0, 30);
}

// One polling pass for one bot. Returns how many uploads were posted.
export async function runBot(env, bot, { force = false } = {}) {
  let posted = 0;
  try {
    const feed = await channelFeed(bot.channelId);
    bot.channel = feed.channel || bot.channel;
    const eligible = bot.includeShorts ? feed.videos : feed.videos.filter((v) => !v.isShort);
    let fresh = eligible.filter((v) => !bot.seen.includes(v.id));
    if (force && !fresh.length && eligible[0]) fresh = [eligible[0]];
    // Oldest first, max 3 per pass so a sudden batch can't flood the channel.
    for (const v of fresh.reverse().slice(0, 3)) {
      v.channel = feed.channel;
      await deliver(env, bot, v);
      posted++;
      bot.lastPosted = { id: v.id, title: v.title, url: v.url, at: new Date().toISOString() };
      pushLog(bot, true, `${force ? "Test post" : "Posted"}: ${v.title}`);
    }
    bot.seen = [...new Set([...feed.videos.map((v) => v.id), ...bot.seen])].slice(0, 60);
    if (!posted) pushLog(bot, true, "Checked. No new uploads.");
  } catch (e) {
    pushLog(bot, false, e.message || String(e));
  }
  // Keep the log short when nothing happens: collapse repeated "no new uploads".
  bot.log = bot.log.filter((l, i, a) => !(i > 0 && l.msg === a[i - 1].msg && l.msg.startsWith("Checked")));
  bot.lastChecked = new Date().toISOString();
  await env.KV.put(`bot:${bot.id}`, JSON.stringify(bot));
  return posted;
}

export async function runAllBots(env) {
  let cursor;
  const ids = [];
  do {
    const page = await env.KV.list({ prefix: "bot:", cursor });
    ids.push(...page.keys.map((k) => k.name.slice(4)));
    cursor = page.list_complete ? null : page.cursor;
  } while (cursor);
  for (let i = 0; i < ids.length; i += 6) {
    await Promise.all(
      ids.slice(i, i + 6).map(async (id) => {
        const bot = await loadBot(env, id);
        if (bot) await runBot(env, bot);
      })
    );
  }
  return ids.length;
}

// Demo inbox: a Discord-compatible webhook receiver, so anyone can watch the
// bot work without creating a Discord server.
export async function inboxReceive(env, inboxId, body) {
  const key = `inbox:${inboxId}`;
  const list = JSON.parse((await env.KV.get(key)) || "[]");
  list.unshift({
    at: new Date().toISOString(),
    username: clip(body.username, 80),
    content: clip(body.content, 2000),
    embeds: (body.embeds || []).slice(0, 2),
  });
  await env.KV.put(key, JSON.stringify(list.slice(0, 25)), { expirationTtl: 60 * 60 * 24 * 30 });
}
