// Liftoff front end. No framework: three tools, one small state object.
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const h = (s = "") => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const store = {
  get: (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
  set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
};
const state = { kit: null, pick: 0, kind: "song", target: "demo", art: null, tt: 0 };

async function api(path, opts = {}) {
  const res = await fetch(path, { ...opts, headers: { "content-type": "application/json", ...(opts.headers || {}) } });
  const data = res.status === 204 ? {} : await res.json().catch(() => ({ error: "Unexpected response" }));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

let toastT;
function toast(msg) {
  const t = $("#toast");
  t.textContent = msg;
  t.classList.add("on");
  clearTimeout(toastT);
  toastT = setTimeout(() => t.classList.remove("on"), 2200);
}
async function copy(text, btn) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const ta = Object.assign(document.createElement("textarea"), { value: text });
    document.body.append(ta); ta.select(); document.execCommand("copy"); ta.remove();
  }
  if (btn) { const o = btn.textContent; btn.textContent = "Copied"; btn.classList.add("done"); setTimeout(() => { btn.textContent = o; btn.classList.remove("done"); }, 1400); }
  else toast("Copied");
}
const ago = (iso) => {
  if (!iso) return "never";
  const s = Math.max(1, (Date.now() - new Date(iso)) / 1000 | 0);
  return s < 60 ? `${s}s ago` : s < 3600 ? `${s / 60 | 0}m ago` : s < 86400 ? `${s / 3600 | 0}h ago` : `${s / 86400 | 0}d ago`;
};
const hhmm = (iso) => new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

// segmented controls
function seg(id, key, onChange) {
  $$(`#${id} button`).forEach((b) =>
    b.addEventListener("click", () => {
      $$(`#${id} button`).forEach((x) => x.classList.toggle("on", x === b));
      state[key] = b.dataset.v;
      onChange?.(b.dataset.v);
    })
  );
}
seg("kind", "kind");
seg("target", "target", (v) => $$(".tgt").forEach((el) => (el.hidden = el.dataset.t !== v)));

api("/api/health").then((d) => ($("#model").textContent = "AI: " + d.ai.replace(/^@cf\//, "").replace("google/", ""))).catch(() => {});

// ---------- 01 Idea machine ----------
$$("#examples button").forEach((b) =>
  b.addEventListener("click", () => {
    const [kind, topic, mood, lang] = b.dataset.ex.split("|");
    $(`#kind button[data-v="${kind}"]`).click();
    $("#topic").value = topic; $("#mood").value = mood; $("#language").value = lang;
    if (!$("#artist").value) $("#artist").value = "Moon Studio";
    $("#topic").focus();
  })
);

const STEPS = ["Reading the brief", "Writing six title angles", "Drafting the description", "Picking hashtags and tags", "Checking YouTube's limits"];
function loadingView() {
  $("#kitOut").innerHTML = `<div class="loading"><p class="eyebrow">Generating</p><ol>${STEPS.map((s) => `<li>${s}</li>`).join("")}</ol></div>`;
  const lis = $$("#kitOut li");
  let i = 0;
  lis[0].classList.add("on");
  return setInterval(() => {
    if (i < lis.length - 1) { lis[i].classList.replace("on", "done"); lis[++i].classList.add("on"); }
  }, 2800);
}

$("#kitForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const btn = $("#genBtn");
  btn.disabled = true;
  const timer = loadingView();
  const out = $("#kitOut").getBoundingClientRect();
  if (out.top < 60 || out.top > innerHeight * 0.6) $("#kitOut").scrollIntoView({ behavior: "smooth", block: "start" });
  const t0 = performance.now();
  try {
    const kit = await api("/api/kit", {
      method: "POST",
      body: JSON.stringify({
        kind: state.kind, topic: $("#topic").value, artist: $("#artist").value, mood: $("#mood").value,
        language: $("#language").value, audience: $("#audience").value, credits: $("#credits").value, keywords: $("#keywords").value,
      }),
    });
    kit.ms = performance.now() - t0;
    state.kit = kit; state.pick = 0; state.art = null; state.tt = 0;
    store.set("liftoff:lastKit", kit);
    renderKit();
  } catch (err) {
    $("#kitOut").innerHTML = `<div class="err">${h(err.message)}</div>`;
  } finally {
    clearInterval(timer);
    btn.disabled = false;
  }
});

function kitText(k, pick = 0) {
  return [
    `TITLE\n${k.titles[pick].title}`,
    `OTHER TITLES\n${k.titles.filter((_, i) => i !== pick).map((t) => "- " + t.title).join("\n")}`,
    `DESCRIPTION\n${k.description}`,
    `HASHTAGS\n${k.hashtags.join(" ")}`,
    `TAGS (paste into YouTube Studio)\n${k.tags.join(", ")}`,
    `THUMBNAIL TEXT\n${k.thumbnail.map((t) => "- " + t).join("\n")}`,
    `PINNED COMMENT\n${k.pinnedComment}`,
    `SHORTS HOOKS\n${k.shortsHooks.map((t) => "- " + t).join("\n")}`,
  ].join("\n\n");
}

function renderKit() {
  const k = state.kit;
  const t = k.titles[state.pick];
  const hook = k.description.slice(0, 150);
  const rest = k.description.slice(150);
  const artist = k.input.artist || "Your channel";
  $("#kitOut").innerHTML = `
  <div class="block">
    <div class="toolbar">
      <button class="pill small" id="copyAll">Copy everything</button>
      <button class="pill ghost small" id="dlKit">Download .txt</button>
      <button class="pill ghost small" id="regen">Regenerate</button>
      <span class="meta">${(k.ms / 1000).toFixed(1)}s · ${h(k.model.replace(/^@cf\//, ""))}</span>
    </div>
  </div>
  <div class="block">
    <div class="block-h"><h3>How it looks in the feed</h3><div class="toolbar"><button class="pill ghost small" id="artBtn">${state.art ? "New thumbnail art" : "Generate thumbnail art"}</button>${state.art ? `<button class="pill small" id="pngBtn">Download 1280×720</button>` : ""}</div></div>
    <div class="yt">
      <div class="thumb" style="${state.art ? `background:linear-gradient(90deg,rgba(0,0,0,.65),rgba(0,0,0,.05) 70%),url('${state.art}') center/cover` : ""}"><b>${h(k.thumbnail[state.tt] || "")}</b><small>3:42</small></div>
      <div><div class="yt-t">${h(t.title)}</div><div class="yt-m">${h(artist)} · just now</div><div class="yt-h">${k.hashtags.slice(0, 3).map(h).join(" ")}</div></div>
    </div>
  </div>
  <div class="block">
    <div class="block-h"><h3>Titles</h3><button class="copy" data-c="title">Copy title</button></div>
    <div class="titles">${k.titles.map((x, i) => `
      <label class="title"><input type="radio" name="pick" value="${i}" ${i === state.pick ? "checked" : ""}>
        <div><div class="t">${h(x.title)}</div><div class="a"><span>${h(x.angle)}</span><span class="meter ${x.ok ? "" : "over"}"><i style="width:${Math.min(100, x.chars / 70 * 100)}%"></i></span><span>${x.chars}/70</span></div></div>
        <button class="copy" data-t="${i}" type="button">Copy</button></label>`).join("")}</div>
  </div>
  <div class="block">
    <div class="block-h"><h3>Description</h3><button class="copy" data-c="desc">Copy</button></div>
    <p class="desc"><mark>${h(hook)}</mark>${h(rest)}</p>
    <p class="legend">Highlighted: what viewers see before "...more" (about 150 characters). ${k.descriptionChars}/5000 characters.</p>
  </div>
  <div class="block">
    <div class="block-h"><h3>Hashtags</h3><button class="copy" data-c="hash">Copy</button></div>
    <div class="tagwrap">${k.hashtags.map((x, i) => `<span class="${i < 3 ? "top" : ""}">${h(x)}</span>`).join("")}</div>
    <p class="legend">The dark three show above your title on YouTube.</p>
  </div>
  <div class="block">
    <div class="block-h"><h3>Tags</h3><button class="copy" data-c="tags">Copy for Studio</button></div>
    <div class="tagwrap">${k.tags.map((x) => `<span>${h(x)}</span>`).join("")}</div>
    <div class="bar"><i style="width:${Math.min(100, k.tagsChars / 5)}%"></i></div>
    <p class="legend">${k.tagsChars}/500 characters, YouTube's limit for tags.</p>
  </div>
  <div class="cols2">
    <div class="block"><div class="block-h"><h3>Thumbnail text</h3><span class="hint">Click to preview</span></div><ul class="list">${k.thumbnail.map((x, i) => `<li data-tt="${i}" style="cursor:pointer;${i === state.tt ? "outline:1.5px solid var(--ink)" : ""}">${h(x)}<button class="copy" data-x="${h(x)}">Copy</button></li>`).join("")}</ul></div>
    <div class="block"><div class="block-h"><h3>Pinned comment</h3><button class="copy" data-x="${h(k.pinnedComment)}">Copy</button></div><p class="desc">${h(k.pinnedComment)}</p></div>
  </div>
  <div class="block"><div class="block-h"><h3>Shorts hooks</h3></div><ul class="list">${k.shortsHooks.map((x) => `<li>${h(x)}<button class="copy" data-x="${h(x)}">Copy</button></li>`).join("")}</ul></div>
  <div class="next"><div><b style="font-weight:500;font-size:18px">Make it a release page</b><p>Title, tagline, description, credits and hashtags carry over.</p></div><button class="pill light" id="toPage">Continue <i>&rarr;</i></button></div>`;

  $$('#kitOut input[name="pick"]').forEach((r) => r.addEventListener("change", () => { state.pick = +r.value; renderKit(); }));
  $$("#kitOut .copy").forEach((b) =>
    b.addEventListener("click", (e) => {
      e.preventDefault();
      const c = b.dataset.c;
      const text = b.dataset.x ?? (b.dataset.t != null ? k.titles[+b.dataset.t].title
        : c === "title" ? k.titles[state.pick].title : c === "desc" ? k.description : c === "hash" ? k.hashtags.join(" ") : k.tags.join(", "));
      copy(text, b);
    })
  );
  $("#copyAll").onclick = (e) => copy(kitText(k, state.pick), e.currentTarget);
  $("#dlKit").onclick = () => {
    const a = Object.assign(document.createElement("a"), {
      href: URL.createObjectURL(new Blob([kitText(k, state.pick)], { type: "text/plain" })),
      download: `release-kit-${(k.titles[state.pick].title || "kit").toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 40)}.txt`,
    });
    a.click();
  };
  $("#regen").onclick = () => $("#kitForm").requestSubmit();
  $$("[data-tt]").forEach((li) => li.addEventListener("click", (e) => { if (e.target.closest(".copy")) return; state.tt = +li.dataset.tt; renderKit(); }));
  $("#artBtn").onclick = async (e) => {
    const b = e.currentTarget; b.disabled = true; b.textContent = "Painting… ~10s";
    try {
      const r = await api("/api/thumb", { method: "POST", body: JSON.stringify({ topic: k.input.topic, mood: k.input.mood, kind: k.input.kind }) });
      state.art = r.image; renderKit();
    } catch (err) { toast(err.message); b.disabled = false; b.textContent = "Generate thumbnail art"; }
  };
  const png = $("#pngBtn");
  if (png) png.onclick = () => downloadThumb(state.art, k.thumbnail[state.tt] || "", k.titles[state.pick].title);
  $("#toPage").onclick = () => {
    const kindMap = { song: "song", music_video: "music_video", short_film: "short_film", trailer: "trailer", lyric_video: "lyric_video" };
    $("#pTitle").value = k.titles[state.pick].title;
    $("#pArtist").value = k.input.artist || "";
    $("#pTagline").value = k.hookPreview.split(/(?<=[.!?])\s/)[0].slice(0, 160);
    $("#pDesc").value = k.description.replace(/\n*\s*(#\S+\s*){2,}$/u, "").replace(/\n\nCredits[\s\S]*$/i, "").trim();
    const cm = k.description.match(/(?:^|\n)Credits\s*\n([\s\S]*?)(?:\n\s*\n|$)/i);
    $("#pCredits").value = k.input.credits || (cm ? cm[1].trim() : "");
    $("#pKind").value = kindMap[k.input.kind] || "song";
    location.hash = "#page";
    $("#pVideo").focus();
    toast("Kit carried over. Add the YouTube link.");
  };
}

// Compose the final 1280x720 thumbnail in the browser: art + crisp text.
async function downloadThumb(art, text, title) {
  const img = new Image();
  img.src = art;
  await img.decode();
  await document.fonts.load("600 120px Onest");
  const W = 1280, H = 720, c = Object.assign(document.createElement("canvas"), { width: W, height: H }), g = c.getContext("2d");
  const s = Math.max(W / img.width, H / img.height);
  g.drawImage(img, (W - img.width * s) / 2, (H - img.height * s) / 2, img.width * s, img.height * s);
  const grad = g.createLinearGradient(0, 0, W * 0.75, 0);
  grad.addColorStop(0, "rgba(0,0,0,.72)"); grad.addColorStop(1, "rgba(0,0,0,0)");
  g.fillStyle = grad; g.fillRect(0, 0, W, H);
  const words = text.toUpperCase().split(/\s+/);
  let size = 150, lines;
  do {
    g.font = `600 ${size}px Onest, sans-serif`;
    lines = []; let line = "";
    for (const w of words) { const t = line ? line + " " + w : w; if (g.measureText(t).width > W * 0.62 && line) { lines.push(line); line = w; } else line = t; }
    lines.push(line); size -= 8;
  } while ((lines.length > 3 || lines.some((l) => g.measureText(l).width > W * 0.7)) && size > 60);
  g.fillStyle = "#fff"; g.shadowColor = "rgba(0,0,0,.45)"; g.shadowBlur = 24;
  const lh = (size + 8) * 0.92, y0 = H - 70 - lh * (lines.length - 1);
  lines.forEach((l, i) => g.fillText(l, 70, y0 + i * lh));
  const a = Object.assign(document.createElement("a"), { href: c.toDataURL("image/png"), download: `thumbnail-${title.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 40)}.png` });
  a.click();
}

// ---------- 02 Release page ----------
function renderPages(latest) {
  const pages = store.get("liftoff:pages", []);
  $("#pageOut").innerHTML = `
    ${latest ? `<iframe class="preview-frame" src="${h(latest.url)}" title="Release page preview"></iframe>` : ""}
    <div class="card dark">
      <p class="eyebrow">${pages.length ? "Your pages" : "Published pages"}</p>
      ${pages.length ? `<div>${pages.map((p) => `
        <div class="plink"><div class="c" style="background-image:url('${h(p.cover || "")}')"></div>
        <div><b>${h(p.title)}</b><a class="u" href="${h(p.url)}" target="_blank" rel="noopener">${h(p.url.replace(/^https?:\/\//, ""))}</a></div>
        <div class="toolbar"><button class="pill ghost small" data-cp="${h(p.url)}">Copy</button><a class="pill light small" href="${h(p.url)}" target="_blank" rel="noopener">Open</a></div></div>`).join("")}</div>`
        : `<p style="color:#bdbcb6;margin-top:10px;line-height:1.55">Each page gets its own link with a cover, the embedded player, credits and links. Link previews on WhatsApp, X and Discord show the cover and title.</p>`}
    </div>`;
  $$("#pageOut [data-cp]").forEach((b) => (b.onclick = () => copy(b.dataset.cp, b)));
}
renderPages();

$("#pageForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const btn = $("#pageBtn");
  btn.disabled = true;
  try {
    const k = state.kit;
    const r = await api("/api/pages", {
      method: "POST",
      body: JSON.stringify({
        video: $("#pVideo").value, title: $("#pTitle").value, artist: $("#pArtist").value, tagline: $("#pTagline").value,
        description: $("#pDesc").value, credits: $("#pCredits").value, links: $("#pLinks").value.split(/\s+/).filter(Boolean),
        kind: $("#pKind").value, cover: $("#pCover").value, releaseAt: $("#pDate").value || null,
        hashtags: k ? k.hashtags.slice(0, 4) : [],
      }),
    });
    const entry = { id: r.id, url: r.url, title: r.page.title, cover: r.page.cover, secret: r.secret, at: new Date().toISOString() };
    store.set("liftoff:pages", [entry, ...store.get("liftoff:pages", [])].slice(0, 12));
    renderPages(entry);
    copy(r.url);
    toast("Published. Link copied.");
  } catch (err) {
    toast(err.message);
  } finally {
    btn.disabled = false;
  }
});

// ---------- 03 Release bot ----------
$$("[data-ch]").forEach((b) => (b.onclick = () => { $("#bChannel").value = b.dataset.ch; lookup(); }));
$("#lookBtn").onclick = lookup;
async function lookup() {
  const q = $("#bChannel").value.trim();
  if (!q) return;
  $("#chPreview").innerHTML = `<p class="note">Looking up ${h(q)}…</p>`;
  try {
    const d = await api(`/api/channel?q=${encodeURIComponent(q)}`);
    $("#chPreview").innerHTML = `<p class="chname"><b>${h(d.channel)}</b> · latest uploads</p>
      <div class="chgrid">${d.videos.slice(0, 3).map((v) => `<a href="${h(v.url)}" target="_blank" rel="noopener"><img src="${h(v.thumbnail)}" alt="" loading="lazy">${h(v.title.slice(0, 60))}${v.isShort ? " · Short" : ""}</a>`).join("")}</div>`;
  } catch (err) {
    $("#chPreview").innerHTML = `<p class="note" style="color:var(--warn)">${h(err.message)}</p>`;
  }
}

$("#botForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const btn = $("#botBtn");
  btn.disabled = true;
  try {
    const r = await api("/api/bots", {
      method: "POST",
      body: JSON.stringify({
        channel: $("#bChannel").value, target: state.target, webhookUrl: $("#bHook").value, botToken: $("#bTok").value,
        chatId: $("#bChat").value, template: $("#bTpl").value, aiCaption: $("#bAi").checked, includeShorts: $("#bShorts").checked,
      }),
    });
    store.set("liftoff:bots", [{ id: r.bot.id, secret: r.secret }, ...store.get("liftoff:bots", [])].slice(0, 8));
    $("#bTok").value = "";
    toast(`Watching ${r.bot.channel}`);
    await renderBots();
  } catch (err) {
    toast(err.message);
  } finally {
    btn.disabled = false;
  }
});

async function renderBots() {
  const saved = store.get("liftoff:bots", []);
  if (!saved.length) return;
  const bots = (await Promise.all(saved.map((s) => api(`/api/bots/${s.id}`).then((b) => ({ ...b, secret: s.secret })).catch(() => null)))).filter(Boolean);
  store.set("liftoff:bots", bots.map((b) => ({ id: b.id, secret: b.secret })));
  if (!bots.length) { $("#botOut").innerHTML = `<div class="empty card"><p class="eyebrow">Your bots</p><p>No bots running.</p></div>`; return; }
  $("#botOut").innerHTML = bots.map((b) => `
    <div class="bot" data-id="${b.id}">
      <div class="bot-h"><div><b><span class="dot"></span>${h(b.channel)}</b>
        <div class="bot-m">Posting to ${b.target.type === "demo" ? "the demo inbox" : b.target.type === "telegram" ? "Telegram " + h(b.target.chat) : "Discord"} · checked ${ago(b.lastChecked)} · ${b.includeShorts ? "with" : "no"} Shorts</div></div>
        <a class="copy" href="${h(b.channelUrl)}" target="_blank" rel="noopener">Channel</a></div>
      <ul class="log">${b.log.map((l) => `<li class="${l.ok ? "" : "bad"}"><time>${hhmm(l.at)}</time><span>${h(l.msg)}</span></li>`).join("")}</ul>
      <div class="toolbar"><button class="pill small" data-test="${b.id}">Send a test post</button><button class="pill ghost small" data-stop="${b.id}">Stop bot</button>
        <span class="meta">${b.lastPosted ? "Last post " + ago(b.lastPosted.at) : "Next check within 10 min"}</span></div>
    </div>
    ${b.target.type === "demo" ? `<div class="inbox" data-inbox="${b.target.inboxId}"><div class="inbox-h"># releases <span>· demo inbox for ${h(b.channel)}</span></div><div class="msgs"><p class="none">Waiting for the first post. Press "Send a test post" to see one now.</p></div></div>` : ""}`).join("");

  $$("[data-test]").forEach((btn) => (btn.onclick = async () => {
    const b = bots.find((x) => x.id === btn.dataset.test);
    btn.disabled = true; btn.textContent = "Posting…";
    try { const r = await api(`/api/bots/${b.id}/test`, { method: "POST", headers: { "x-bot-secret": b.secret } }); toast(r.posted ? "Posted" : "Nothing to post"); }
    catch (err) { toast(err.message); }
    await renderBots();
  }));
  $$("[data-stop]").forEach((btn) => (btn.onclick = async () => {
    const b = bots.find((x) => x.id === btn.dataset.stop);
    if (!confirm(`Stop the bot for ${b.channel}?`)) return;
    try { await api(`/api/bots/${b.id}`, { method: "DELETE", headers: { "x-bot-secret": b.secret } }); } catch (err) { toast(err.message); }
    store.set("liftoff:bots", store.get("liftoff:bots", []).filter((x) => x.id !== b.id));
    renderBots();
  }));
  refreshInboxes();
}

function linkify(s) {
  return h(s).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>").replace(/(https:\/\/[^\s<]+)/g, '<a href="$1" target="_blank" rel="noopener">$1</a>');
}
async function refreshInboxes() {
  for (const box of $$("[data-inbox]")) {
    try {
      const msgs = await api(`/api/inbox/${box.dataset.inbox}`);
      if (!msgs.length) continue;
      box.querySelector(".msgs").innerHTML = msgs.map((m) => {
        const em = m.embeds?.[0];
        return `<div class="msg"><div class="av"></div><div>
          <div class="who">${h(m.username || "Release bot")}<em>BOT</em><small>${new Date(m.at).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}</small></div>
          <div class="body">${linkify(m.content || "")}</div>
          ${em ? `<div class="embed"><div class="au">${h(em.author?.name || "")}</div><a class="ti" href="${h(em.url)}" target="_blank" rel="noopener">${h(em.title)}</a>${em.image?.url ? `<img src="${h(em.image.url)}" alt="" loading="lazy" onerror="this.src=this.src.replace('maxresdefault','hqdefault')">` : ""}<div class="fo">${h(em.footer?.text || "")}</div></div>` : ""}
        </div></div>`;
      }).join("");
    } catch {}
  }
}
renderBots();
setInterval(() => { if (document.visibilityState === "visible" && $$(".bot").length) renderBots(); }, 30000);
setInterval(() => { if (document.visibilityState === "visible") refreshInboxes(); }, 8000);

// Mobile tab bar: highlight the section in view.
const tabs = $$(".tabbar a");
if (tabs.length && "IntersectionObserver" in window) {
  const io = new IntersectionObserver((entries) => {
    for (const e of entries) if (e.isIntersecting) tabs.forEach((t) => t.classList.toggle("on", t.dataset.tab === e.target.id));
  }, { rootMargin: "-45% 0px -50% 0px" });
  ["ideas", "page", "bot"].forEach((id) => { const el = document.getElementById(id); if (el) io.observe(el); });
}

// restore the last kit so a refresh doesn't lose work
const last = store.get("liftoff:lastKit", null);
if (last?.titles?.length) {
  state.kit = last;
  const i = last.input || {};
  $(`#kind button[data-v="${i.kind || "song"}"]`)?.click();
  for (const f of ["topic", "artist", "mood", "audience", "credits", "keywords"]) if (i[f]) $(`#${f}`).value = i[f];
  if (i.language) $("#language").value = i.language;
  renderKit();
}
