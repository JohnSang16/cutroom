"""Local file browser for the Import page: places, folder listing, thumbnails. Everything is kept inside the home dir.

    inside_home("~/Movies/x.mov")  # resolved Path, symlinks followed, or PermissionError
    listing(path)                  # {path, parent, entries: [{name, path, kind, size, mtime, duration}]}
    thumb(path)                    # cached jpg Path"""
import hashlib
import json
import subprocess
import threading
import time
from concurrent.futures import ThreadPoolExecutor, wait
from pathlib import Path

import render

HOME = Path.home().resolve()
VIDEO = {".mp4", ".mov", ".m4v", ".webm", ".mkv"}
AUDIO = {".wav", ".mp3", ".m4a", ".aac", ".ogg", ".flac"}
IMAGE = {".jpg", ".jpeg", ".png", ".webp", ".heic"}
LOCAL = ("Desktop", "Documents", "Downloads", "Movies", "Pictures")
CLOUD = {"GoogleDrive": "Google Drive", "OneDrive": "OneDrive", "Dropbox": "Dropbox", "Box": "Box", "iCloudDrive": "iCloud Drive"}
PROBE_BUDGET = 4.0  # seconds a listing may spend on uncached ffprobes; the rest come back null and fill in next time
_lock = threading.Lock()


def inside_home(path, home=HOME):
    """Resolve path (symlinks followed) and refuse anything outside home."""
    p = Path(str(path or home)).expanduser().resolve()
    if p != home and home not in p.parents:
        raise PermissionError(f"{p} is outside the home folder")
    return p


def cloud_label(name, taken=()):
    """'GoogleDrive-me@x.com' -> 'Google Drive', a second account of the same kind gets its account name added."""
    kind, _, acct = name.partition("-")
    label = CLOUD.get(kind, kind)
    return f"{label} ({acct})" if label in taken and acct else label


def places(home=HOME):
    out = [{"label": "Home", "path": str(home), "kind": "local"}]
    out += [{"label": n, "path": str(home / n), "kind": "local"} for n in LOCAL if (home / n).is_dir()]
    cs = home / "Library" / "CloudStorage"
    taken = []
    for d in sorted(cs.iterdir()) if cs.is_dir() else []:
        if d.is_dir() and not d.name.startswith("."):
            label = cloud_label(d.name, taken)
            taken.append(label)
            out.append({"label": label, "path": str(d), "kind": "cloud"})
    return out


def _cache_file():
    return render_cache() / "probe.json"


def render_cache():
    import pipeline as pl
    d = pl.DATA / "cache" / "fs"
    d.mkdir(parents=True, exist_ok=True)
    return d


def _key(p: Path, st):
    return f"{p}|{st.st_size}|{int(st.st_mtime)}"


def duration(p: Path, st=None, store=None):
    """ffprobe duration, cached by (path, size, mtime). None when it can't be read."""
    st = st or p.stat()
    own = store is None
    if own:
        store = _load()
    k = _key(p, st)
    if k not in store:
        try:
            r = subprocess.run([render.FFPROBE, "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(p)],
                               capture_output=True, text=True, timeout=10)
            store[k] = round(float(r.stdout.strip()), 3)
        except (ValueError, subprocess.TimeoutExpired):
            store[k] = None
        if own:
            _save(store)
    return store[k]


def _load():
    f = _cache_file()
    try:
        return json.loads(f.read_text()) if f.exists() else {}
    except json.JSONDecodeError:
        return {}


def _save(store):
    with _lock:
        f = _cache_file()
        tmp = f.with_suffix(".tmp")
        tmp.write_text(json.dumps({**_load(), **store}))
        tmp.replace(f)


def kind(p: Path):
    ext = p.suffix.lower()
    return "video" if ext in VIDEO else "audio" if ext in AUDIO else "image" if ext in IMAGE else None


def listing(path=None):
    d = inside_home(path)
    if not d.is_dir():
        raise NotADirectoryError(str(d))
    dirs, files = [], []
    for c in d.iterdir():
        if c.name.startswith("."):
            continue
        try:
            st = c.stat()
            if c.is_dir():
                inside_home(c)  # a symlinked dir that leaves home is hidden
                dirs.append({"name": c.name, "path": str(c), "kind": "dir", "size": None, "mtime": int(st.st_mtime), "duration": None})
            elif kind(c):
                files.append((c, st))
        except (OSError, PermissionError):
            continue
    store = _load()
    todo = [(c, st) for c, st in files if kind(c) != "image" and _key(c, st) not in store]
    if todo:  # probe in parallel, bounded so a big cloud folder never hangs the page
        ex = ThreadPoolExecutor(8)
        futs = [ex.submit(duration, c, st, store) for c, st in todo]
        wait(futs, timeout=PROBE_BUDGET)
        ex.shutdown(wait=False, cancel_futures=True)
        _save({k: v for k, v in store.items()})
    ents = [{"name": c.name, "path": str(c), "kind": kind(c), "size": st.st_size, "mtime": int(st.st_mtime),
             "duration": store.get(_key(c, st))} for c, st in files]
    by = lambda e: e["name"].lower()
    return {"path": str(d), "parent": str(d.parent) if d != HOME else None, "entries": sorted(dirs, key=by) + sorted(ents, key=by)}


def thumb(path, width=480):
    """One jpg frame (at 10% in, at most 1s), cached under data/cache/fs/thumbs. Records the duration too."""
    p = inside_home(path)
    if kind(p) not in ("video", "image") or not p.is_file():
        raise FileNotFoundError(str(p))
    st = p.stat()
    out = render_cache() / "thumbs" / (hashlib.md5(_key(p, st).encode()).hexdigest()[:20] + f"_{width}.jpg")
    if out.exists():
        return out
    out.parent.mkdir(exist_ok=True)
    if kind(p) == "image":  # sips reads heic and applies the phone's rotation
        subprocess.run(["sips", "-s", "format", "jpeg", "-Z", str(width), str(p), "--out", str(out)], capture_output=True, timeout=30)
        if not out.exists():
            raise FileNotFoundError("no frame")
        return out
    dur = duration(p, st)
    tmp = out.with_name(f".{out.stem}.{time.time_ns()}.jpg")
    subprocess.run([render.FFMPEG, "-v", "error", "-y", "-ss", f"{min(1.0, (dur or 0) * 0.1):.2f}", "-i", str(p), "-frames:v", "1",
                    "-vf", f"scale={width}:-2", "-q:v", "4", str(tmp)], timeout=30)
    if not tmp.exists():
        raise FileNotFoundError("no frame")
    tmp.replace(out)
    return out


if __name__ == "__main__":
    import tempfile
    h = Path(tempfile.mkdtemp()).resolve()
    (h / "Movies").mkdir()
    (h / "Library" / "CloudStorage" / "GoogleDrive-a@b.com").mkdir(parents=True)
    (h / "Library" / "CloudStorage" / "GoogleDrive-c@d.com").mkdir()
    (h / "Library" / "CloudStorage" / "OneDrive-Acme").mkdir()
    pl_ = places(h)
    assert [x["label"] for x in pl_] == ["Home", "Movies", "Google Drive", "Google Drive (c@d.com)", "OneDrive"], pl_
    assert inside_home(h / "Movies", h) == h / "Movies"
    for bad in ("/etc", h / ".." / "x", "/"):
        try:
            inside_home(bad, h)
            raise AssertionError(bad)
        except PermissionError:
            pass
    (h / "Movies" / "out").symlink_to("/tmp")
    try:
        inside_home(h / "Movies" / "out", h)
        raise AssertionError("symlink escaped")
    except PermissionError:
        pass
    assert kind(Path("a.MOV")) == "video" and kind(Path("a.mp3")) == "audio" and kind(Path("a.txt")) is None
    media = Path(__file__).parent / "test_media" / "portrait.mp4"
    lst = listing(media.parent)
    e = next(x for x in lst["entries"] if x["name"] == "portrait.mp4")
    assert e["kind"] == "video" and e["duration"] and e["duration"] > 1, e
    t = thumb(media)
    assert t.exists() and t.stat().st_size > 1000 and thumb(media) == t
    print("fsapi ok")
