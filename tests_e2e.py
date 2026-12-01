import json, sys, time, urllib.request, urllib.error
sys.stdout.reconfigure(encoding="utf-8")
B = "https://liftoff-studio.dhruv-paleja088.workers.dev"
results = []

def req(method, path, body=None, headers=None, raw=False):
    data = json.dumps(body).encode() if body is not None else None
    r = urllib.request.Request(B + path, data=data, method=method, headers={"content-type": "application/json", "user-agent": "liftoff-e2e", **(headers or {})})
    try:
        with urllib.request.urlopen(r, timeout=120) as res:
            txt = res.read().decode("utf-8", "replace")
            return res.status, (txt if raw else (json.loads(txt) if txt else {}))
    except urllib.error.HTTPError as e:
        txt = e.read().decode("utf-8", "replace")
        try:
            return e.code, json.loads(txt)
        except Exception:
            return e.code, txt

def check(name, ok, detail=""):
    results.append((name, ok))
    print(("PASS " if ok else "FAIL ") + name + (f"  [{detail}]" if detail else ""))

# health + static
s, d = req("GET", "/api/health"); check("health", s == 200 and d.get("ok"), d.get("ai"))
s, d = req("GET", "/", raw=True); check("homepage", s == 200 and "Liftoff" in d)
for f in ["/styles.css", "/app.js", "/favicon.svg"]:
    s, d = req("GET", f, raw=True); check("asset " + f, s == 200 and len(d) > 100)

# kit: happy path in two languages
for lang, kind in [("English", "music_video"), ("Hinglish", "song")]:
    t0 = time.time()
    s, k = req("POST", "/api/kit", {"kind": kind, "topic": "a synthwave track about driving through Mumbai at 3am after a breakup", "artist": "Moon Studio", "mood": "neon, lonely", "language": lang, "credits": "Music: Moon Studio\nVisuals: Kling"})
    ok = s == 200 and len(k.get("titles", [])) >= 3 and k.get("description")
    check(f"kit {lang}", ok, f"{time.time()-t0:.1f}s {k.get('model') if isinstance(k, dict) else k}")
    if ok:
        check(f"  titles <=100 chars", all(t["chars"] <= 100 for t in k["titles"]))
        check(f"  no invented URLs in description", "http" not in k["description"])
        check(f"  hashtags valid (#, no spaces, <=15)", all(h.startswith("#") and " " not in h for h in k["hashtags"]) and len(k["hashtags"]) <= 15)
        check(f"  tags <=500 chars", k["tagsChars"] <= 500 and len(", ".join(k["tags"])) <= 500 + 2 * len(k["tags"]))
        check(f"  credits kept as given", "Kling" in k["description"])
        kk = {x: v for x, v in k.items() if x not in ("createdAt", "input")}; check(f"  no years/months invented", not any(y in json.dumps(kk) for y in ["2025", "2026", "2027", "January", "July", "December"]))
        print("   e.g.", k["titles"][0]["title"])

# kit: validation
s, d = req("POST", "/api/kit", {"topic": "ab"}); check("kit rejects too-short topic", s == 400, d.get("error") if isinstance(d, dict) else d)
s, d = req("POST", "/api/kit", None); check("kit rejects empty body", s == 400)

# thumbnail
s, d = req("POST", "/api/thumb", {"topic": "neon night drive through Mumbai", "mood": "lonely", "kind": "music_video"})
check("thumbnail art", s == 200 and str(d.get("image", "")).startswith("data:image/jpeg;base64,") and len(d["image"]) > 20000, f"{len(d.get('image',''))//1024}KB" if isinstance(d, dict) else d)

# release page
s, p = req("POST", "/api/pages", {"kind": "music_video", "video": "https://youtu.be/nx32Ue0AAA0", "title": "Neon Drive", "artist": "Moon Studio", "tagline": "3am, Marine Drive, nobody else.", "description": "Line one.\nLine two.", "credits": "Music: Moon Studio\nVisuals: Kling", "links": ["https://open.spotify.com/x", "javascript:alert(1)", "http://insecure.example"], "releaseAt": "2027-01-01T10:00", "hashtags": ["#NeonDrive", "bad"]})
check("page create", s == 201 and p.get("url"), p.get("url") if isinstance(p, dict) else p)
if s == 201:
    links = [l["url"] for l in p["page"]["links"]]
    check("  rejects javascript: and http: links", all(u.startswith("https://") for u in links), str(links))
    check("  youtu.be link parsed", p["page"]["videoId"] == "nx32Ue0AAA0")
    check("  hashtags filtered", p["page"]["hashtags"] == ["#NeonDrive"])
    s2, html = req("GET", "/r/" + p["id"], raw=True)
    check("  page renders", s2 == 200 and "Neon Drive" in html and "og:image" in html and "youtube-nocookie.com/embed/nx32Ue0AAA0" in html)
    check("  future date shows countdown", 'class="count"' in html)
    s3, d3 = req("GET", "/api/pages/" + p["id"]); check("  page JSON hides secret hash", s3 == 200 and "secretHash" not in d3)
s, d = req("POST", "/api/pages", {"title": "<script>alert(1)</script>", "description": "<img src=x onerror=alert(1)>"})
if s == 201:
    s2, html = req("GET", "/r/" + d["id"], raw=True)
    check("page escapes HTML (XSS)", "<script>alert(1)</script>" not in html and "<img src=x" not in html)
s, d = req("POST", "/api/pages", {"video": "https://notyoutube.com/watch"}); check("page rejects bad video link", s == 400, d.get("error") if isinstance(d, dict) else "")
s, d = req("GET", "/r/zzzzzzz", raw=True); check("missing page 404", s == 404)

# channel lookup
for q in ["@NASA", "https://www.youtube.com/@LofiGirl", "UCLA_DiR1FfKNvjuUpBHmylQ"]:
    s, d = req("GET", "/api/channel?q=" + urllib.request.quote(q)); check(f"channel {q}", s == 200 and d.get("videos"), d.get("channel") if isinstance(d, dict) else d)
s, d = req("GET", "/api/channel?q=" + urllib.request.quote("https://example.com/x")); check("channel rejects non-YouTube", s == 400)

# bot: demo end to end
s, b = req("POST", "/api/bots", {"channel": "@NASA", "target": "demo", "aiCaption": True, "includeShorts": False})
check("bot create (demo)", s == 201 and b.get("secret"), b.get("bot", {}).get("channel") if isinstance(b, dict) else b)
if s == 201:
    bid, sec, inbox = b["bot"]["id"], b["secret"], b["bot"]["target"]["inboxId"]
    s, d = req("POST", f"/api/bots/{bid}/test", {}, {"x-bot-secret": "wrong"}); check("  test needs right key", s == 403)
    s, d = req("POST", f"/api/bots/{bid}/test", {}, {"x-bot-secret": sec}); check("  test post", s == 200 and d.get("posted") == 1, d.get("bot", {}).get("log", [{}])[0].get("msg") if isinstance(d, dict) else d)
    s, msgs = req("GET", f"/api/inbox/{inbox}"); check("  message reached inbox in Discord format", s == 200 and msgs and msgs[0].get("embeds") and "youtube.com" in msgs[0]["content"], (msgs[0]["content"][:90] if msgs else ""))
    s, d = req("GET", f"/api/bots/{bid}"); check("  status hides secrets", s == 200 and "secretHash" not in json.dumps(d) and "botToken" not in json.dumps(d))
    s, d = req("DELETE", f"/api/bots/{bid}", None, {"x-bot-secret": sec}); check("  stop bot", s == 200 and d.get("deleted"))
    time.sleep(45); s, d = req("GET", f"/api/bots/{bid}"); check("  stopped bot is gone (after KV propagation)", s == 404)
s, d = req("POST", "/api/bots", {"channel": "@NASA", "target": "discord", "webhookUrl": "https://evil.example/api/webhooks/1/x"}); check("bot rejects non-Discord webhook", s == 400)
s, d = req("POST", "/api/bots", {"channel": "@NASA", "target": "telegram", "botToken": "nope", "chatId": "123"}); check("bot rejects bad Telegram token", s == 400)
s, d = req("POST", "/api/inbox/abcdefghij/webhook", {"content": "hello from curl", "username": "test"}); check("demo webhook accepts Discord payload", s == 204)

print(f"\n{sum(1 for _, ok in results if ok)}/{len(results)} passed")
