// Release Page: a shareable one-pager for a song or film, rendered on the
// server so link previews (WhatsApp, X, Discord) show the cover and title.

import { clip, esc, rid, token } from "./util.js";
import { videoIdFrom, videoMeta } from "./youtube.js";

const PLATFORMS = [
  [/open\.spotify\.com|spotify\.link/, "Spotify"],
  [/music\.apple\.com/, "Apple Music"],
  [/music\.youtube\.com/, "YouTube Music"],
  [/youtube\.com|youtu\.be/, "YouTube"],
  [/jiosaavn\.com/, "JioSaavn"],
  [/soundcloud\.com/, "SoundCloud"],
  [/instagram\.com/, "Instagram"],
  [/(twitter|x)\.com/, "X"],
  [/tiktok\.com/, "TikTok"],
  [/gaana\.com/, "Gaana"],
  [/amazon\.[a-z.]+\/music|music\.amazon/, "Amazon Music"],
  [/bandcamp\.com/, "Bandcamp"],
];

function link(l) {
  const url = clip(typeof l === "string" ? l : l.url, 400);
  if (!/^https:\/\/[^\s<>"]+$/.test(url)) return null;
  const host = new URL(url).hostname.replace(/^www\./, "");
  const label = clip(l.label, 30) || (PLATFORMS.find(([re]) => re.test(url)) || [, host])[1];
  return { url, label };
}

async function sha(s) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function createPage(env, b) {
  const videoId = b.video ? videoIdFrom(b.video) : null;
  if (b.video && !videoId) throw new Error("That YouTube link doesn't look right");
  let meta = null;
  if (videoId) meta = await videoMeta(videoId);
  const title = clip(b.title, 120) || meta?.title;
  if (!title) throw new Error("Give the release a title (or a YouTube link)");
  const cover = /^https:\/\//.test(b.cover || "") ? clip(b.cover, 500) : videoId ? `https://i.ytimg.com/vi/${videoId}/maxresdefault.jpg` : "";
  const credits = (Array.isArray(b.credits) ? b.credits : String(b.credits || "").split("\n"))
    .map((c) => {
      if (typeof c !== "string") return [c.role, c.name];
      const m = c.match(/^\s*([^:–]+?)\s*(?::|–| - )\s*(.+)$/);
      return m ? [m[1], m[2]] : [null, null];
    })
    .map(([role, name]) => ({ role: clip(role, 40), name: clip(name, 80) }))
    .filter((c) => c.role && c.name)
    .slice(0, 16);
  const links = (Array.isArray(b.links) ? b.links : String(b.links || "").split(/\s+/)).map(link).filter(Boolean).slice(0, 10);
  if (videoId && !links.some((l) => /youtu/.test(l.url))) links.unshift({ url: `https://www.youtube.com/watch?v=${videoId}`, label: "YouTube" });

  const secret = token();
  const page = {
    id: rid(7),
    secretHash: await sha(secret),
    kind: ["song", "music_video", "short_film", "trailer", "lyric_video"].includes(b.kind) ? b.kind : "song",
    title,
    artist: clip(b.artist, 80) || meta?.channel || "",
    tagline: clip(b.tagline, 160),
    videoId,
    cover,
    description: clip(b.description, 2500),
    credits,
    links,
    hashtags: (b.hashtags || []).map((h) => clip(h, 40)).filter((h) => h.startsWith("#")).slice(0, 6),
    releaseAt: /^\d{4}-\d{2}-\d{2}/.test(b.releaseAt || "") ? new Date(b.releaseAt).toISOString() : null,
    createdAt: new Date().toISOString(),
  };
  await env.KV.put(`page:${page.id}`, JSON.stringify(page));
  return { page, secret };
}

export async function loadPage(env, id) {
  const raw = await env.KV.get(`page:${id}`);
  return raw ? JSON.parse(raw) : null;
}

const KIND_LABEL = { song: "New single", music_video: "Music video", short_film: "Short film", trailer: "Trailer", lyric_video: "Lyric video" };

export function renderPage(p, origin) {
  const url = `${origin}/r/${p.id}`;
  const desc = p.tagline || p.description.split("\n")[0] || `${KIND_LABEL[p.kind]} by ${p.artist}`;
  const future = p.releaseAt && new Date(p.releaseAt) > new Date();
  // Films with a video lead with the player; songs lead with square cover art.
  const stacked = !!p.videoId && p.kind !== "song";
  const n = [...p.title].length;
  const size = n <= 24 ? "clamp(46px,7.6vw,100px)" : n <= 48 ? "clamp(38px,5.4vw,70px)" : "clamp(32px,4.2vw,54px)";
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(p.title)}${p.artist ? " · " + esc(p.artist) : ""}</title>
<meta name="description" content="${esc(desc)}">
<meta property="og:type" content="${p.kind === "song" ? "music.song" : "video.other"}"><meta property="og:title" content="${esc(p.title)}">
<meta property="og:description" content="${esc(desc)}"><meta property="og:url" content="${url}">
${p.cover ? `<meta property="og:image" content="${esc(p.cover)}"><meta name="twitter:image" content="${esc(p.cover)}">` : ""}
<meta name="twitter:card" content="summary_large_image">
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Onest:wght@400;500;600&display=swap" rel="stylesheet">
<link rel="icon" href="/favicon.svg">
<style>
:root{--ink:#0b0b0b;--paper:#eeede9;--muted:#a9a8a2}
*{box-sizing:border-box}html,body{margin:0}
body{font-family:Onest,system-ui,sans-serif;background:var(--ink);color:#f2f1ed;-webkit-font-smoothing:antialiased}
.bg{position:fixed;inset:-10%;background:center/cover no-repeat;filter:blur(60px) saturate(1.1);opacity:.45;z-index:0}
.bg:after{content:"";position:absolute;inset:0;background:linear-gradient(180deg,rgba(11,11,11,.35),#0b0b0b 70%)}
main{position:relative;z-index:1;max-width:1080px;margin:0 auto;padding:0 24px 72px}
.top{display:flex;justify-content:space-between;align-items:center;gap:16px;padding:22px 0;border-bottom:1px solid rgba(255,255,255,.08);font-size:13px;letter-spacing:.1em;text-transform:uppercase;color:var(--muted)}.top b{color:#f2f1ed;font-weight:500;letter-spacing:.04em}
.hero{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.05fr);gap:56px;align-items:end;margin-top:96px}
.hero.stacked{grid-template-columns:1fr;margin-top:112px}.hero.stacked h1{max-width:20ch}.hero.stacked .tag{max-width:60ch}
.cover{aspect-ratio:1/1;border-radius:4px;background:#1b1b1b center/cover no-repeat;box-shadow:0 40px 80px rgba(0,0,0,.5)}
.cover.wide{aspect-ratio:16/9}
.eyebrow{font-size:13px;letter-spacing:.12em;text-transform:uppercase;color:var(--muted)}
h1{line-height:1.02;letter-spacing:-.055em;font-weight:500;margin:22px 0 0;text-wrap:balance}
.by{font-size:20px;margin-top:16px;color:#d6d5d0;letter-spacing:-.02em}
.tag{font-size:19px;line-height:1.55;color:#dddcd6;margin-top:28px;max-width:52ch;text-wrap:pretty}
.pills{display:flex;flex-wrap:wrap;gap:10px;margin-top:40px}
.pill{display:inline-flex;align-items:center;gap:10px;background:#f2f1ed;color:#0b0b0b;text-decoration:none;border-radius:99px;padding:9px 9px 9px 18px;font-size:15px;font-weight:500}
.pill i{width:28px;height:28px;border-radius:99px;background:#0b0b0b;color:#f2f1ed;display:inline-flex;align-items:center;justify-content:center;font-style:normal}
.pill.ghost{background:transparent;color:#f2f1ed;border:1px solid #3a3a38;padding:9px 18px}
.player{margin-top:72px;aspect-ratio:16/9;border-radius:4px;overflow:hidden;background:#000}
.player iframe{width:100%;height:100%;border:0;display:block}
.cols{display:grid;grid-template-columns:1.3fr 1fr;gap:56px;margin-top:72px}
h2{font-size:12px;letter-spacing:.12em;text-transform:uppercase;color:var(--muted);font-weight:500;margin:0 0 14px}
.desc{white-space:pre-line;font-size:17px;line-height:1.7;color:#e0dfd9}
.credits{display:grid;gap:0}
.credit{display:flex;justify-content:space-between;gap:16px;padding:12px 0;border-top:1px solid #262624;font-size:15px}
.credit span{color:var(--muted)}
.tags{margin-top:18px;color:var(--muted);font-size:14px}
.count{display:inline-block;margin-top:22px;padding:10px 16px;border:1px solid #3a3a38;border-radius:99px;font-size:14px;color:#d6d5d0}
footer{margin-top:72px;padding-top:20px;border-top:1px solid #262624;display:flex;justify-content:space-between;color:var(--muted);font-size:13px}
footer a{color:inherit}
@media (max-width:760px){main{padding:0 18px 56px}.hero,.cols{grid-template-columns:1fr;gap:28px}.hero,.hero.stacked{margin-top:48px}.tag{font-size:17px}.player{margin-top:44px}.cols{margin-top:48px}}
</style></head><body>
${p.cover ? `<div class="bg" style="background-image:url('${esc(p.cover)}')"></div>` : ""}
<main>
<div class="top"><b>${esc(p.artist || "Release")}</b><span>${esc(KIND_LABEL[p.kind])} · ${new Date(p.releaseAt || p.createdAt).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}</span></div>
<section class="hero${stacked ? " stacked" : ""}">
${stacked ? "" : `<div class="cover${p.kind === "song" ? "" : " wide"}" style="${p.cover ? `background-image:url('${esc(p.cover)}')` : ""}"></div>`}
<div>
<p class="eyebrow">${esc(KIND_LABEL[p.kind])}${p.artist ? " · " + esc(p.artist) : ""}</p>
<h1 style="font-size:${size}">${esc(p.title)}</h1>
${p.tagline ? `<p class="tag">${esc(p.tagline)}</p>` : ""}
${future ? `<span class="count" data-at="${p.releaseAt}">Out soon</span>` : ""}
<div class="pills">
${p.links.map((l, i) => `<a class="pill${i > 2 ? " ghost" : ""}" href="${esc(l.url)}" target="_blank" rel="noopener">${esc(l.label)}${i > 2 ? "" : " <i>&rarr;</i>"}</a>`).join("")}
<button class="pill ghost" id="share" style="cursor:pointer;font:inherit">Share</button>
</div>
</div>
</section>
${p.videoId ? `<div class="player"><iframe src="https://www.youtube-nocookie.com/embed/${esc(p.videoId)}?rel=0" title="${esc(p.title)}" allow="autoplay; encrypted-media; picture-in-picture" allowfullscreen loading="lazy"></iframe></div>` : ""}
<section class="cols">
<div>${p.description ? `<h2>About</h2><p class="desc">${esc(p.description)}</p>` : ""}${p.hashtags.length ? `<p class="tags">${p.hashtags.map(esc).join(" ")}</p>` : ""}</div>
<div>${p.credits.length ? `<h2>Credits</h2><div class="credits">${p.credits.map((c) => `<div class="credit"><span>${esc(c.role)}</span><b style="font-weight:500">${esc(c.name)}</b></div>`).join("")}</div>` : ""}</div>
</section>
<footer><span>${esc(p.artist || "")}</span><a href="${origin}/">Made with Liftoff</a></footer>
</main>
<script>
document.getElementById('share').onclick=async()=>{const d={title:${JSON.stringify(p.title).replace(/</g, "\\u003c")},url:location.href};try{if(navigator.share)await navigator.share(d);else{await navigator.clipboard.writeText(location.href);share.textContent='Link copied'}}catch{}};
const c=document.querySelector('.count');if(c){const t=new Date(c.dataset.at);const f=()=>{let s=Math.max(0,(t-Date.now())/1e3|0);if(!s){c.textContent='Out now';return}const d=s/86400|0,h=s%86400/3600|0,m=s%3600/60|0;c.textContent='Premieres in '+(d?d+'d ':'')+h+'h '+m+'m'};f();setInterval(f,30000)}
</script>
</body></html>`;
}
