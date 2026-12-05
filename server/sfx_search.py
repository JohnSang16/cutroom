"""Layer 1, find: Openverse audio search + download into data/sfx/<category>/ (48 kHz mono wav, trimmed, peak -3 dBFS).

anonymous access (api.openverse.org/v1/audio/, no key). anon quota is small (~20/min burst, ~200/day), so calls are
spaced, 429 honors Retry-After, and search results are cached in data/cache/openverse/. curl does the network (python
SSL fails on some hosts on this machine). `python sfx_search.py` self-checks (one live search + one download, offline
parts always).
"""
import hashlib
import json
import re
import subprocess
import time
import urllib.parse
from pathlib import Path

DATA = Path(__file__).resolve().parent.parent / "data"
SFX, CACHE = DATA / "sfx", DATA / "cache" / "openverse"
API = "https://api.openverse.org/v1/audio/"
LICENSES = "cc0,by"           # cc0 first, then by (attribution). no nc/nd/sa: these end up in posted reels
MAX_SECONDS = 6.0             # an sfx, not a bed: longer previews are cut
GAP = 3.1                     # seconds between api calls (anon burst limit)
UA = "cutroom-local/0.1"
CATS = ("transition", "suspense", "popup", "meme", "reward", "money", "wake")
CAT_WORDS = {  # first match wins, query words -> data/sfx category
    "transition": ("whoosh", "swoosh", "swish", "shutter", "glitch", "flash", "transition", "swipe"),
    "suspense": ("riser", "rise", "tension", "drone", "build"),
    "money": ("coin", "cash", "register", "money", "ka-ching", "kaching"),
    "reward": ("ding", "chime", "bell", "correct", "success", "notification"),
    "wake": ("puff", "pop", "air", "breath"),
    "meme": ("boom", "bruh", "huh", "oof", "bonk", "meme"),
    "popup": ("click", "impact", "hit", "thud", "tap", "key", "keyboard", "typing", "pop"),
}
_last = [0.0]


def _curl(url, out=None):
    """GET with curl -> (status, body bytes). out= writes the body to that file (body returned empty)."""
    wait = GAP - (time.time() - _last[0])
    if wait > 0 and out is None:
        time.sleep(wait)
    CACHE.mkdir(parents=True, exist_ok=True)
    body_f, head_f = Path(out) if out else CACHE / ".body", CACHE / ".head"
    r = subprocess.run(["curl", "-sSL", "--max-time", "30", "-A", UA, "-D", str(head_f), "-o", str(body_f),
                        "-w", "%{http_code}", url], capture_output=True, text=True)
    _last[0] = time.time()
    status = int(r.stdout.strip() or 0)
    if status == 429:
        m = re.search(r"(?i)retry-after:\s*(\d+)", head_f.read_text(errors="ignore"))
        raise RuntimeError(f"openverse rate limited, retry after {int(m.group(1)) if m else 60}s")
    return status, b"" if out else (body_f.read_bytes() if body_f.exists() else b"")


def category_for(query):
    q = query.lower()
    return next((c for c, ws in CAT_WORDS.items() if any(w in q for w in ws)), "popup")


def slug(s):
    return re.sub(r"[^a-z0-9]+", "-", s.lower()).strip("-")[:40] or "sfx"


def _item(r):
    lic = r.get("license") or ""
    return {"id": r["id"], "title": r.get("title") or "", "url": r.get("url"), "landing": r.get("foreign_landing_url"),
            "creator": r.get("creator") or "unknown", "license": lic, "license_version": r.get("license_version") or "",
            "license_url": r.get("license_url") or "", "duration": (r.get("duration") or 0) / 1000,
            "filetype": r.get("filetype"), "source": r.get("source"),
            "attribution": r.get("attribution") or f'"{r.get("title")}" by {r.get("creator")}, {lic.upper()} {r.get("license_version") or ""}'.strip()}


def rank_items(results, max_seconds=MAX_SECONDS):
    """cc0 before by, short before long, drop anything without a url or with another license."""
    keep = [_item(r) for r in results if r.get("url") and (r.get("license") or "") in LICENSES.split(",")]
    keep = [x for x in keep if not x["duration"] or x["duration"] <= max_seconds * 3]
    return sorted(keep, key=lambda x: (x["license"] != "cc0", x["duration"] > max_seconds, x["duration"] or 99))


def search(query, n=10):
    """Openverse audio search -> [item] (ranked cc0 first). cached per (query, n)."""
    CACHE.mkdir(parents=True, exist_ok=True)
    key = CACHE / (hashlib.sha1(f"{query}|{n}".encode()).hexdigest()[:16] + ".json")
    if key.exists():
        return json.loads(key.read_text())
    qs = urllib.parse.urlencode({"q": query, "license": LICENSES, "page_size": min(max(n * 2, 10), 20), "mature": "false"})
    status, body = _curl(f"{API}?{qs}")
    if status != 200:
        raise RuntimeError(f"openverse {status}: {body[:200]!r}")
    items = rank_items(json.loads(body).get("results") or [])[:n]
    for x in items:
        x["query"] = query
    key.write_text(json.dumps(items, indent=1))
    return items


def _peak_db(path):
    r = subprocess.run(["ffmpeg", "-hide_banner", "-i", str(path), "-af", "volumedetect", "-f", "null", "-"], capture_output=True, text=True)
    m = re.search(r"max_volume: (-?[\d.]+) dB", r.stderr)
    return float(m.group(1)) if m else 0.0


def normalize(src, dst, max_seconds=MAX_SECONDS):
    """any audio -> 48 kHz mono wav, leading/trailing silence trimmed (-50 dB), capped, faded, peak -3 dBFS."""
    trim = ("silenceremove=start_periods=1:start_threshold=-50dB:start_silence=0.01,areverse,"
            "silenceremove=start_periods=1:start_threshold=-50dB:start_silence=0.05,areverse")
    tmp = Path(dst).with_suffix(".tmp.wav")
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", str(src), "-ac", "1", "-ar", "48000", "-af",
                    f"{trim},atrim=0:{max_seconds},afade=t=out:st={max(max_seconds - 0.15, 0)}:d=0.15", str(tmp)], check=True)
    gain = -3.0 - _peak_db(tmp)
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", str(tmp), "-af", f"volume={gain:.2f}dB", "-c:a", "pcm_s16le", str(dst)], check=True)
    tmp.unlink()
    return Path(dst)


def sources_line(item, rel):
    return (f"| `{rel}` | Openverse {item['source']} {item['landing']} | {item['license'].upper()} {item['license_version']}"
            f" ({item['license_url']}) | {item['attribution']} |")


def download(item, category=None, name=None):
    """item from search() -> data/sfx/<category>/<name>.wav, plus a SOURCES.md row. never overwrites a file."""
    cat = category or category_for(item.get("query") or item["title"])
    assert cat in CATS, cat
    d = SFX / cat
    d.mkdir(parents=True, exist_ok=True)
    base = slug(name or item["title"])
    dst, k = d / f"{base}.wav", 2
    while dst.exists():
        dst, k = d / f"{base}-{k}.wav", k + 1
    raw = CACHE / f"{item['id']}.{item.get('filetype') or 'mp3'}"
    CACHE.mkdir(parents=True, exist_ok=True)
    if not raw.exists():
        status, _ = _curl(item["url"], out=raw)
        if status != 200 or not raw.exists() or raw.stat().st_size < 512:
            raw.unlink(missing_ok=True)
            raise RuntimeError(f"download failed ({status}): {item['url']}")
    normalize(raw, dst)
    src = SFX / "SOURCES.md"
    text = src.read_text() if src.exists() else "# sfx sources\n"
    if "## openverse" not in text:
        text = text.rstrip() + "\n\n## openverse\n\n| file | source | license | attribution |\n|---|---|---|---|\n"
    src.write_text(text.rstrip("\n") + "\n" + sources_line(item, f"{cat}/{dst.name}") + "\n")
    return dst


if __name__ == "__main__":
    import sys
    import wave
    fake = [{"id": "a", "url": "u", "license": "by", "duration": 1200, "title": "b"},
            {"id": "b", "url": "u", "license": "cc0", "duration": 9000, "title": "long"},
            {"id": "c", "url": "u", "license": "cc0", "duration": 800, "title": "short"},
            {"id": "d", "url": "u", "license": "by-nc", "duration": 500, "title": "nc"},
            {"id": "e", "url": None, "license": "cc0", "duration": 500, "title": "nourl"}]
    assert [x["id"] for x in rank_items(fake)] == ["c", "b", "a"], rank_items(fake)
    assert category_for("deep whoosh") == "transition" and category_for("cash register") == "money"
    assert category_for("keyboard typing") == "popup" and slug("Deep Whoosh #1!") == "deep-whoosh-1"
    # normalize on a synthetic tone with silence around it
    scratch = DATA / "cache" / "openverse" / "selftest"
    scratch.mkdir(parents=True, exist_ok=True)
    tone = scratch / "tone.wav"
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i", "anullsrc=r=44100:cl=stereo:d=0.5", "-f", "lavfi", "-i",
                    "sine=f=880:d=0.4:sample_rate=44100", "-filter_complex", "[1]volume=0.2,aformat=channel_layouts=stereo[t];[0][t][0]concat=n=3:v=0:a=1",
                    str(tone)], check=True)
    out = normalize(tone, scratch / "tone-norm.wav")
    with wave.open(str(out)) as w:
        assert w.getframerate() == 48000 and w.getnchannels() == 1, (w.getframerate(), w.getnchannels())
        dur = w.getnframes() / 48000
    assert 0.3 < dur < 0.6, dur  # 1.4s in, silence trimmed off both ends
    assert abs(_peak_db(out) + 3) < 0.6, _peak_db(out)
    if "--offline" not in sys.argv:
        items = search("whoosh", n=5)
        assert items and all(x["license"] in ("cc0", "by") and x["url"] for x in items), items
        got = download(items[0], category="transition", name="selftest-openverse-whoosh")
        assert got.exists() and abs(_peak_db(got) + 3) < 0.6
        print("downloaded", got.relative_to(DATA), items[0]["license"], items[0]["attribution"])
        got.unlink()  # don't leave test files in the library; drop its SOURCES row too
        s = SFX / "SOURCES.md"
        s.write_text("".join(l for l in s.read_text().splitlines(True) if "selftest-openverse" not in l))
    print("sfx_search ok")
