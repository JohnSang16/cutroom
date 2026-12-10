"""Find b-roll: a Pexels or Mixkit clip, or a Wikimedia Commons picture, downloaded into data/broll with a manifest row.

Adapted from ghost-editor (MIT, kurbaitaev): scripts/broll_fetch.py and wikimedia_fetch.py. No API keys.
`uv run python broll_fetch.py` self-checks with the network mocked.

    row = fetch("https://www.pexels.com/video/man-running-on-beach-5852479/", root)   # also mixkit:<id>, File:Name.jpg
    hits = search_commons("old harbour", 8)                                           # pictures to pick from
    note(root, row["file"], desc="a man jogs along the shore", best_in=1.2, best_out=4.0)

Manifest: <root>/manifest.json, a list of rows, one per file (path relative to root):
  {file, id, source, page, licence, author, kind, w, h, fps, duration, full_screen_ok, frames, desc, beat, best_in, best_out, fetched}
`desc` starts as the words of the page slug, so keyword matching works before anyone describes the clip.
Licences: Pexels License (free, no attribution). Mixkit only when a 2160p file exists, that is the Stock Video Free
License (commercial use OK), anything smaller is personal use only and refused. Commons: the file's own licence is stored.
"""
import datetime
import hashlib
import html
import json
import re
import subprocess
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126 Safari/537.36"
COMMONS_UA = "cutroom/1.0 (local reel editor)"
COMMONS_API = "https://commons.wikimedia.org/w/api.php"
LICENCE = {"pexels": "Pexels License", "mixkit": "Mixkit Stock Video Free License"}
IMAGE_EXT = {".jpg", ".jpeg", ".png", ".webp"}
BIG_FILE = 40_000_000     # a Commons original over this comes as Commons' own 4000 px render of it
FFMPEG, FFPROBE = "/opt/homebrew/bin/ffmpeg", "/opt/homebrew/bin/ffprobe"


def _bin(name, fallback):
    import shutil
    return shutil.which(name) or fallback


def http(url, method="GET", ua=UA):
    return urllib.request.urlopen(urllib.request.Request(url, method=method, headers={"User-Agent": ua}), timeout=60)


def parse(ref):
    """url | id | pexels:<id> | mixkit:<id> | File:<name> -> (source, id, slug words)."""
    ref = ref.strip()
    if m := re.match(r"(pexels|mixkit):(\d+)$", ref):
        return m.group(1), m.group(2), ""
    if re.match(r"\d+$", ref):
        return "pexels", ref, ""
    if m := re.search(r"pexels\.com/(?:[a-z-]+/)?video/(?:([^/]*?)-)?(\d+)/?", ref):
        return "pexels", m.group(2), (m.group(1) or "").replace("-", " ")
    if m := re.search(r"mixkit\.co/free-stock-video/(?:([^/]*?)-)?(\d+)/?", ref):
        return "mixkit", m.group(2), (m.group(1) or "").replace("-", " ")
    if m := re.search(r"commons\.wikimedia\.org/wiki/(File:[^?#]+)", ref):
        return "wikimedia", urllib.parse.unquote(m.group(1)).replace("_", " "), ""
    if ref.startswith("File:"):
        return "wikimedia", ref.replace("_", " "), ""
    raise ValueError("not a Pexels or Mixkit clip, or a Commons File: page")


def original_url(src, vid):
    """The largest original. Mixkit: the 2160p asset or None (no commercial licence below it)."""
    if src == "pexels":
        return http(f"https://www.pexels.com/download/video/{vid}/", "HEAD").geturl()
    url = f"https://assets.mixkit.co/videos/{vid}/{vid}-2160.mp4"
    try:
        http(url, "HEAD")
        return url
    except urllib.error.HTTPError as e:
        if e.code in (403, 404):
            return None
        raise


def download(url, dest, ua=UA):
    dest = Path(dest)
    dest.parent.mkdir(parents=True, exist_ok=True)
    tmp = dest.with_name(dest.name + ".part")
    with http(url, ua=ua) as r, open(tmp, "wb") as f:
        size = int(r.headers.get("Content-Length") or 0)
        while b := r.read(1 << 20):
            f.write(b)
    if size and tmp.stat().st_size != size:
        tmp.unlink()
        raise ValueError("download incomplete, try again")
    tmp.replace(dest)


def probe(path):
    """{w, h, fps, duration, full_screen_ok} as ffmpeg will decode it (rotation applied). Pictures: duration 0."""
    path = Path(path)
    if path.suffix.lower() in IMAGE_EXT:
        from PIL import Image
        with Image.open(path) as im:
            w, h = im.size
        fps, dur = 0.0, 0.0
    else:
        j = json.loads(subprocess.run([_bin("ffprobe", FFPROBE), "-v", "error", "-select_streams", "v:0", "-show_entries",
                                       "stream=width,height,avg_frame_rate,r_frame_rate:stream_side_data=rotation:format=duration",
                                       "-of", "json", str(path)], capture_output=True, text=True, check=True).stdout)
        s = j["streams"][0]
        w, h = s["width"], s["height"]
        if any(abs(int(d.get("rotation", 0))) in (90, 270) for d in s.get("side_data_list") or []):
            w, h = h, w
        n, d = (s.get("avg_frame_rate") or s["r_frame_rate"]).split("/")
        fps = round(float(n) / float(d), 3) if float(d) else 0.0
        dur = round(float(j["format"]["duration"]), 3)
    # a 9:16 crop is round(h*9/16) wide: below 1080 it would be upscaled on a 1080x1920 frame
    return {"w": w, "h": h, "fps": fps, "duration": dur, "full_screen_ok": min(w, round(h * 9 / 16)) >= 1080}


def look_frames(path, root, dur):
    """Three 360 px frames (15%, 50%, 85%) under <root>/.frames, so a clip can be judged without playing it."""
    out = []
    fdir = Path(root) / ".frames"
    fdir.mkdir(parents=True, exist_ok=True)
    for tag, q in (("a", 0.15), ("b", 0.5), ("c", 0.85)):
        jpg = fdir / f"{Path(path).stem}_{tag}.jpg"
        subprocess.run([_bin("ffmpeg", FFMPEG), "-v", "error", "-y", "-ss", f"{dur * q:.3f}", "-i", str(path), "-frames:v", "1",
                        "-vf", "scale=360:-2", "-q:v", "4", str(jpg)], check=True)
        out.append(jpg.relative_to(root).as_posix())
    return out


# ---------- manifest ----------

def load(root):
    p = Path(root) / "manifest.json"
    try:
        return json.loads(p.read_text())
    except (OSError, ValueError):
        return []


def save(root, rows):
    (Path(root) / "manifest.json").write_text(json.dumps(rows, ensure_ascii=False, indent=1))


def meta(root):
    """{file: row} for the pipeline: desc, window and licence per file."""
    return {r["file"]: r for r in load(root) if r.get("file")}


def upsert(root, row):
    rows = load(root)
    old = next((r for r in rows if r.get("file") == row["file"]), None)
    if old:  # a refetch keeps what was written about the clip
        row = {**row, **{k: old[k] for k in ("desc", "beat", "best_in", "best_out") if old.get(k) not in (None, "")}}
        rows[rows.index(old)] = row
    else:
        rows.append(row)
    save(root, rows)
    return row


def note(root, file, desc=None, best_in=None, best_out=None, beat=None):
    """Write what a clip shows and its usable window (seconds). Raises ValueError for an unknown file or a bad window."""
    rows = load(root)
    row = next((r for r in rows if r.get("file") == file), None)
    if row is None:
        raise ValueError("not in the b-roll manifest")
    new = {**row, **{k: v for k, v in (("desc", desc), ("beat", beat), ("best_in", best_in), ("best_out", best_out)) if v is not None}}
    a, b, dur = new.get("best_in"), new.get("best_out"), new.get("duration") or 0
    if a is not None and b is not None and not (0 <= a < b <= dur + 0.01 or (not dur and 0 <= a < b)):
        raise ValueError(f"window {a} to {b} is outside the clip (0 to {dur})")
    rows[rows.index(row)] = new
    save(root, rows)
    return new


# ---------- Wikimedia Commons ----------

def _commons(params):
    q = urllib.parse.urlencode({"action": "query", "format": "json", "prop": "imageinfo", "iiprop": "url|size|extmetadata",
                                "iiurlwidth": 360, **params})
    return json.loads(http(f"{COMMONS_API}?{q}", ua=COMMONS_UA).read())


def _hit(page):
    ii = (page.get("imageinfo") or [{}])[0]
    ext = ii.get("extmetadata") or {}
    clean = lambda k: re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", "", (ext.get(k) or {}).get("value") or ""))).strip()
    return {"title": page.get("title", ""), "page": ii.get("descriptionurl", ""), "url": ii.get("url", ""), "thumb": ii.get("thumburl", ""),
            "w": ii.get("width", 0), "h": ii.get("height", 0), "size": ii.get("size", 0),
            "licence": clean("LicenseShortName") or "see page", "author": clean("Artist")}


def search_commons(q, n=8):
    """Pictures (jpg, png, webp) on Commons matching q, best match first. [] when nothing matches."""
    r = _commons({"generator": "search", "gsrsearch": f"filetype:bitmap {q}", "gsrnamespace": 6, "gsrlimit": min(max(n, 1), 20) * 2})
    pages = sorted((r.get("query") or {}).get("pages", {}).values(), key=lambda p: p.get("index", 0))
    hits = [_hit(p) for p in pages]
    return [h for h in hits if Path(h["title"]).suffix.lower() in IMAGE_EXT and h["url"]][:n]


def commons_file(title):
    r = _commons({"titles": title})
    pages = list((r.get("query") or {}).get("pages", {}).values())
    if not pages or not pages[0].get("imageinfo"):
        raise ValueError(f"{title} is not on Commons")
    return _hit(pages[0])


# ---------- fetch ----------

def _name(slug, tag, ext):
    base = re.sub(r"[^a-z0-9]+", "-", slug.lower()).strip("-")[:60]
    return f"{base}-{tag}{ext}" if base else f"{tag}{ext}"


def fetch(ref, root, folder="stock", min_side=1080):
    """Download one clip or picture into <root>/<folder>, probe it, write its manifest row. Returns the row.
    Raises ValueError with a sentence the user can read (not a clip, no free licence, too small)."""
    root = Path(root)
    src, vid, slug = parse(ref)
    author, page = "", ""
    if src == "wikimedia":
        hit = commons_file(vid)
        if Path(hit["title"]).suffix.lower() not in IMAGE_EXT:
            raise ValueError("only jpg, png and webp pictures from Commons")
        url = hit["url"]
        if hit["size"] > BIG_FILE:
            url = _commons({"titles": vid, "iiurlwidth": 4000})["query"]["pages"]
            url = next(iter(url.values()))["imageinfo"][0].get("thumburl") or hit["url"]
        ext = Path(hit["title"]).suffix.lower()
        file_stem = hashlib.sha1(vid.encode()).hexdigest()[:6]
        rel_name = _name(Path(hit["title"].split(":", 1)[-1]).stem, file_stem, ext)
        slug, author, page, licence, rid = Path(hit["title"].split(":", 1)[-1]).stem, hit["author"], hit["page"], hit["licence"], f"wm{file_stem}"
        ua = COMMONS_UA
    else:
        url = original_url(src, vid)
        if not url:
            raise ValueError("no 2160p file on Mixkit, so no commercial licence (personal use only)")
        tag = ("p" if src == "pexels" else "m") + vid
        rel_name, licence, rid, ua = _name(slug, tag, ".mp4"), LICENCE[src], tag, UA
        page = f"https://www.pexels.com/video/{vid}/" if src == "pexels" else f"https://mixkit.co/free-stock-video/{vid}/"
    dest = root / folder / rel_name
    download(url, dest, ua)
    info = probe(dest)
    if min(info["w"], info["h"]) < min_side:
        dest.unlink(missing_ok=True)
        raise ValueError(f"{info['w']}x{info['h']} is under {min_side} px on the short side")
    is_img = dest.suffix.lower() in IMAGE_EXT
    row = {"file": dest.relative_to(root).as_posix(), "id": rid, "source": src, "page": page, "licence": licence, "author": author,
           "kind": "image" if is_img else "video", **info, "frames": [] if is_img else look_frames(dest, root, info["duration"]),
           "desc": slug.replace("_", " ").strip(), "beat": "", "best_in": None, "best_out": None,
           "fetched": datetime.date.today().isoformat()}
    return upsert(root, row)


def _demo():
    import tempfile
    assert parse("https://www.pexels.com/video/man-running-on-beach-5852479/") == ("pexels", "5852479", "man running on beach")
    assert parse("pexels:5852479") == ("pexels", "5852479", "") and parse("5852479")[0] == "pexels"
    assert parse("https://mixkit.co/free-stock-video/city-traffic-at-night-1166/") == ("mixkit", "1166", "city traffic at night")
    assert parse("mixkit:1166")[:2] == ("mixkit", "1166")
    assert parse("https://commons.wikimedia.org/wiki/File:Harbour_of_S%C3%A8te.jpg") == ("wikimedia", "File:Harbour of Sète.jpg", "")
    for bad in ("https://example.com/x", "hello", ""):
        try:
            parse(bad)
            assert False, bad
        except ValueError:
            pass
    assert _name("Man running on beach", "p1", ".mp4") == "man-running-on-beach-p1.mp4" and _name("", "p1", ".mp4") == "p1.mp4"

    root = Path(tempfile.mkdtemp())
    globals().update(original_url=lambda s, v: None if v == "9" else "http://x/y.mp4",           # mock the network and ffmpeg
                     download=lambda url, dest, ua=UA: Path(dest).parent.mkdir(parents=True, exist_ok=True) or Path(dest).write_bytes(b"x"),
                     probe=lambda p: {"w": 2160, "h": 3840, "fps": 25.0, "duration": 5.0, "full_screen_ok": True},
                     look_frames=lambda p, r, d: [".frames/a.jpg", ".frames/b.jpg", ".frames/c.jpg"])
    row = fetch("https://www.pexels.com/video/man-running-on-beach-5852479/", root)
    assert row["file"] == "stock/man-running-on-beach-p5852479.mp4" and row["desc"] == "man running on beach" and row["licence"] == "Pexels License"
    assert (root / row["file"]).exists() and len(row["frames"]) == 3 and meta(root)[row["file"]]["source"] == "pexels"
    try:
        fetch("mixkit:9", root)
        assert False
    except ValueError as e:
        assert "2160p" in str(e)
    globals()["probe"] = lambda p: {"w": 640, "h": 360, "fps": 25.0, "duration": 5.0, "full_screen_ok": False}
    try:
        fetch("pexels:77", root)
        assert False
    except ValueError as e:
        assert "under 1080" in str(e)
    assert not (root / "stock" / "p77.mp4").exists(), "a too small download must not stay"
    n = note(root, row["file"], desc="a jogger on the shore", best_in=1.0, best_out=4.0)
    assert n["desc"] == "a jogger on the shore" and meta(root)[row["file"]]["best_out"] == 4.0
    for a, b in ((4.0, 1.0), (0.0, 9.0)):
        try:
            note(root, row["file"], best_in=a, best_out=b)
            assert False, (a, b)
        except ValueError:
            pass
    try:
        note(root, "nope.mp4", desc="x")
        assert False
    except ValueError:
        pass
    again = upsert(root, {**row, "w": 1})            # a refetch keeps the notes
    assert again["desc"] == "a jogger on the shore" and again["best_in"] == 1.0 and len(load(root)) == 1
    print("broll_fetch ok")


if __name__ == "__main__":
    _demo()
