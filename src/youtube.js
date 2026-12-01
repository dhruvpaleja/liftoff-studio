// YouTube helpers that need no API key: channel resolution by scraping the
// channel page once, and uploads via the public RSS feed.

const UA = { "user-agent": "Mozilla/5.0 (compatible; LiftoffStudioBot/1.0)", "accept-language": "en-US,en;q=0.8" };
const CHANNEL_ID = /^UC[\w-]{22}$/;

export function videoIdFrom(input = "") {
  const s = String(input).trim();
  if (/^[\w-]{11}$/.test(s)) return s;
  try {
    const u = new URL(s);
    if (u.hostname.endsWith("youtu.be")) return u.pathname.slice(1, 12) || null;
    if (u.searchParams.get("v")) return u.searchParams.get("v").slice(0, 11);
    const m = u.pathname.match(/\/(shorts|embed|live)\/([\w-]{11})/);
    if (m) return m[2];
  } catch {}
  return null;
}

// Accepts UC… ids, channel URLs, @handles and handle URLs.
export async function resolveChannel(input = "") {
  let s = String(input).trim();
  if (!s) throw new Error("Enter a channel link, @handle or channel ID");
  if (CHANNEL_ID.test(s)) return s;
  let url;
  if (s.startsWith("@")) url = `https://www.youtube.com/${s}`;
  else {
    if (!/^https?:\/\//.test(s)) s = "https://" + s;
    try {
      url = new URL(s).toString();
    } catch {
      throw new Error("That doesn't look like a YouTube channel");
    }
    const m = url.match(/youtube\.com\/channel\/(UC[\w-]{22})/);
    if (m) return m[1];
    if (!/youtube\.com\//.test(url)) throw new Error("Use a youtube.com channel link or an @handle");
  }
  const res = await fetch(url, { headers: UA, redirect: "follow" });
  if (!res.ok) throw new Error(`YouTube returned ${res.status} for that channel`);
  const html = await res.text();
  const m =
    html.match(/<link rel="canonical" href="https:\/\/www\.youtube\.com\/channel\/(UC[\w-]{22})"/) ||
    html.match(/"externalId":"(UC[\w-]{22})"/) ||
    html.match(/"channelId":"(UC[\w-]{22})"/);
  if (!m) throw new Error("Couldn't find that channel");
  return m[1];
}

const tag = (xml, name) => {
  const m = xml.match(new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`));
  return m ? decode(m[1].trim()) : "";
};
const attr = (xml, name, a) => {
  const m = xml.match(new RegExp(`<${name}[^>]*\\s${a}="([^"]*)"`));
  return m ? decode(m[1]) : "";
};
const decode = (s) =>
  s.replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'");

export async function channelFeed(channelId) {
  const res = await fetch(`https://www.youtube.com/feeds/videos.xml?channel_id=${channelId}`, {
    headers: UA,
    cf: { cacheTtl: 120 },
  });
  if (!res.ok) throw new Error(`Feed unavailable (${res.status})`);
  const xml = await res.text();
  const channel = tag(xml.split("<entry>")[0], "title");
  const entries = xml.split("<entry>").slice(1).map((e) => {
    const id = tag(e, "yt:videoId");
    const link = attr(e, "link", "href") || `https://www.youtube.com/watch?v=${id}`;
    return {
      id,
      title: tag(e, "title"),
      url: link,
      isShort: link.includes("/shorts/"),
      published: tag(e, "published"),
      thumbnail: attr(e, "media:thumbnail", "url") || `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
      description: tag(e, "media:description").slice(0, 600),
      views: parseInt(attr(e, "media:statistics", "views") || "0", 10),
    };
  });
  return { channelId, channel, url: `https://www.youtube.com/channel/${channelId}`, videos: entries };
}

export async function videoMeta(videoId) {
  const res = await fetch(
    `https://www.youtube.com/oembed?format=json&url=${encodeURIComponent("https://www.youtube.com/watch?v=" + videoId)}`,
    { headers: UA }
  );
  if (!res.ok) throw new Error("Couldn't read that video. Is it public?");
  const d = await res.json();
  return { id: videoId, title: d.title, channel: d.author_name, channelUrl: d.author_url };
}
