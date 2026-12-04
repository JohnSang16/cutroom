"""Project storage, background jobs and the edit pipeline."""
import json
import os
import re
import subprocess
import threading
import time
import traceback
import uuid
import wave
from datetime import datetime, timezone
from pathlib import Path

import numpy

import chat
import cuts
import render
import structure

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
PROJECTS, MUSIC, BROLL, SCRIPTS, SFX = DATA / "projects", DATA / "music", DATA / "broll", DATA / "scripts", DATA / "sfx"
for d in (PROJECTS, MUSIC, BROLL, SCRIPTS, SFX):
    d.mkdir(parents=True, exist_ok=True)

STEPS = [("copy", "copying your video"), ("listen", "listening to your video"), ("takes", "picking your best takes"),
         ("structure", "reading your structure"),
         ("captions", "adding subtitles"), ("music", "adding music"), ("broll", "adding pictures"),
         ("cover", "making your cover"), ("render", "putting it all together")]
VIDEO_EXT = {".mp4", ".mov", ".m4v", ".webm", ".mkv"}
BROLL_GAP, BROLL_DUR = 2.5, 2.0
SFX_CATS = ("transition", "suspense", "popup", "meme", "reward", "money", "wake")
AUDIO_EXT = {".wav", ".mp3", ".m4a", ".aac", ".ogg"}

# ---------- storage ----------

_lock = threading.Lock()  # ponytail: one global lock for all project.json writes, per-project locks if it ever contends


def pdir(pid):
    if not re.fullmatch(r"[0-9a-f]{6,32}", pid or ""):
        raise FileNotFoundError(pid)
    return PROJECTS / pid


def load(pid):
    return json.loads((pdir(pid) / "project.json").read_text())


def save(p):
    d = pdir(p["id"])
    if not d.exists():
        raise FileNotFoundError(p["id"])
    tmp = d / f".project.{uuid.uuid4().hex[:6]}.tmp"
    tmp.write_text(json.dumps(p, indent=1))
    os.replace(tmp, d / "project.json")


def update(pid, fn):
    """Load, mutate with fn(p), save atomically. Returns the new project."""
    with _lock:
        p = load(pid)
        fn(p)
        save(p)
        return p


def new_project(name, ext):
    pid = uuid.uuid4().hex[:8]
    d = PROJECTS / pid
    d.mkdir(parents=True)
    p = {
        "id": pid, "name": name or "untitled reel",
        "created": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "status": "processing", "error": None,
        "steps": [{"key": k, "label": l, "state": "todo"} for k, l in STEPS],
        "source": {"file": f"raw{ext}"}, "words": [], "segments": [],
        "captions": {"enabled": True, "max_words": 3, "style": "bold", "position": 0.70},
        "music": {"track": None, "volume": 0.12, "duck": True, "start": 0},
        "broll": [], "sfx": [], "titles": [], "keywords": [], "hook": "", "cover": {"title": "", "at": 1.2},
        "render": {"url": None, "version": 0, "seconds": None}, "chat": [],
    }
    save(p)
    return p


def set_step(pid, key, **extra):
    keys = [k for k, _ in STEPS]

    def fn(p):
        if [s["key"] for s in p["steps"]] != keys:  # projects made before a step was added
            p["steps"] = [{"key": k, "label": l, "state": "todo"} for k, l in STEPS]
        n = keys.index(key) if key else len(keys)
        for k, s in enumerate(p["steps"]):
            if k < n:
                s["state"] = "done"
            elif k == n:
                s["state"] = "active"
        p.update(extra)
    return update(pid, fn)


# ---------- jobs: one worker per project, extra requests queue behind it ----------

_jobs_lock = threading.Lock()
_running, _pending = set(), {}


def submit(pid, kind):
    """kind: 'full' (whole pipeline) or 'render'. While a job runs, the next one is queued (full wins)."""
    with _jobs_lock:
        if pid in _running:
            _pending[pid] = "full" if "full" in (kind, _pending.get(pid)) else "render"
            return
        _running.add(pid)
    threading.Thread(target=_worker, args=(pid, kind), daemon=True).start()


def _worker(pid, kind):
    while True:
        try:
            run_full(pid) if kind == "full" else run_render(pid)
        except FileNotFoundError:
            pass  # project deleted mid-job
        except Exception as e:
            traceback.print_exc()
            try:
                update(pid, lambda p: p.update(status="error", error=str(e)))
            except FileNotFoundError:
                pass
        with _jobs_lock:
            kind = _pending.pop(pid, None)
            if kind is None:
                _running.discard(pid)
                return


def request_render(pid):
    def fn(p):
        if p["status"] != "processing":
            p["status"], p["error"] = "rendering", None
            for s in p["steps"][4:]:
                s["state"] = "todo"
    p = update(pid, fn)
    submit(pid, "render")
    return p


# ---------- pipeline ----------

def probe(path):
    r = subprocess.run([render.FFPROBE, "-v", "error", "-print_format", "json", "-show_format", "-show_streams", str(path)],
                       capture_output=True, text=True, check=True)
    info = json.loads(r.stdout)
    v = next(s for s in info["streams"] if s["codec_type"] == "video")
    w, h = int(v["width"]), int(v["height"])
    rot = int(v.get("tags", {}).get("rotate", 0) or 0)
    for sd in v.get("side_data_list", []):
        rot = int(sd.get("rotation", rot) or rot)
    if abs(rot) % 180 == 90:
        w, h = h, w
    num, den = (v.get("avg_frame_rate") or "30/1").split("/")
    fps = round(int(num) / int(den), 3) if int(den) else 30
    return {"duration": round(float(info["format"]["duration"]), 3), "width": w, "height": h, "fps": fps}


_model, _model_lock = None, threading.Lock()


def transcribe(path):
    global _model
    with _model_lock:
        if _model is None:
            from faster_whisper import WhisperModel
            _model = WhisperModel(os.environ.get("CUTROOM_WHISPER_MODEL", "small"), device="cpu", compute_type="int8")
        # decode with ffmpeg ourselves: faster-whisper's PyAV decode breaks on newer av releases
        pcm = subprocess.run([render.FFMPEG, "-v", "error", "-i", str(path), "-ac", "1", "-ar", "16000", "-f", "f32le", "-"],
                             capture_output=True, check=True).stdout
        audio = numpy.frombuffer(pcm, numpy.float32)
        # the prompt nudges whisper to keep disfluencies instead of cleaning them up
        segs, _ = _model.transcribe(audio, word_timestamps=True, initial_prompt="Umm, so, uh, like, hmm... let me, um, think.")
        words = [w for s in segs for w in (s.words or [])]
    return [{"i": k, "w": w.word.strip(), "s": round(w.start, 3), "e": round(w.end, 3)} for k, w in enumerate(words) if w.word.strip()]


def run_full(pid):
    p = set_step(pid, "copy", status="processing", error=None)
    d = pdir(pid)
    src = d / p["source"]["file"]
    meta = probe(src)
    set_step(pid, "listen", source={"file": src.name, **meta})

    words = transcribe(src)
    for k, w in enumerate(words):
        w["i"] = k
    (d / "words.json").write_text(json.dumps(words))
    p = set_step(pid, "takes")

    cuts.mark_cuts(words)
    p["words"], p["segments"] = words, cuts.build_segments(words)
    plan = script_pass(p)
    for c in plan.get("cut", []):
        i = c.get("i")
        if isinstance(i, int) and 0 <= i < len(words) and words[i]["kept"]:
            words[i]["kept"] = False
            words[i]["reason"] = c.get("reason") if c.get("reason") in ("retake", "false_start") else "retake"
    segs = cuts.build_segments(words)
    first = cuts.lines(words)[:1]
    hook = " ".join(w["w"] for w in first[0]).lower() if first else ""
    title = " ".join(re.sub(r"[^\w' ]", "", hook).split()[:7])
    total = cuts.out_duration(segs)

    def fn(p):
        p["words"], p["segments"], p["hook"] = words, segs, hook
        p["cover"] = {"title": p["cover"].get("title") or title, "at": min(1.2, max(total - 0.1, 0))}
        mood = plan.get("mood") or "chill"
        lib = music_library()
        if lib and not p["music"].get("track"):
            lib.sort(key=lambda t: (not t.get("file"), t.get("list") != "A"))  # playable first, then source A on ties
            pick = next((t for t in lib if t.get("mood") == mood), lib[0])
            p["music"]["track"] = pick["slug"]
        kws = plan.get("keywords") or heuristic_keywords(words)
        p["broll"], p["keywords"] = auto_broll(kws, words, segs)
    p = update(pid, fn)
    set_step(pid, "structure")
    st = structure_pass(p)
    hints = st.pop("sfx_hints", [])

    def fn2(p):
        p["structure"] = st
        structure.auto_layout(p["segments"], st["sections"], p["words"], p["broll"])
        p["sfx"] = structure.auto_sfx(p, sfx_durs(), hints)
    update(pid, fn2)
    run_render(pid)


def structure_pass(p):
    """hook/body/rehook/cta sections, 25s gaps, suggestions and score. claude when it can, heuristics otherwise."""
    plan = None
    if p.get("script_slug"):
        try:
            plan = load_script(p["script_slug"])
        except FileNotFoundError:
            pass
    llm = None
    sents = structure.sentences(p["words"], p["segments"])
    if chat.enabled() and sents:
        try:
            llm = chat.ask(chat.structure_prompt(sents, plan))
        except Exception as e:
            print("structure pass failed, heuristics only:", e)
    st = structure.analyze(p["words"], p["segments"], llm, plan)
    have = {x["name"] for x in sfx_items()}  # only sounds that exist on disk (meme clips are user drop-ins)
    st["sfx_hints"] = [x for x in (llm or {}).get("sfx") or [] if isinstance(x, dict) and x.get("name") in have]
    return st


def script_pass(p):
    """Optional claude read of the take: extra retake cuts, b-roll keywords, music mood. {} on any failure."""
    if not chat.enabled():
        return {}
    try:
        out = chat.ask(chat.script_prompt(p, os.environ.get("CUTROOM_LLM_TAKES", "1") != "0"))
        if os.environ.get("CUTROOM_LLM_TAKES", "1") == "0":
            out["cut"] = []
        return out
    except Exception as e:
        print("script pass failed, heuristics only:", e)
        return {}


def run_render(pid):
    p = set_step(pid, "captions", status="rendering", error=None)
    d = pdir(pid)
    for text, _, _ in cuts.cues(p["words"], p["segments"], int(p["captions"].get("max_words", 3))):
        render.caption_png(text, DATA / "cache" / "captions", p["captions"].get("style", "bold"))
    set_step(pid, "music")
    track = next((t for t in music_library() if t["slug"] == (p.get("music") or {}).get("track")), None)
    music_file = MUSIC / track["file"] if track and track.get("file") and (MUSIC / track["file"]).exists() else None
    set_step(pid, "broll")
    set_step(pid, "cover")
    src_t = cuts.to_src(float(p["cover"].get("at", 1.2)), p["segments"])
    render.make_cover(d / p["source"]["file"], src_t, p["cover"].get("title") or p.get("hook", ""), d / "cover.jpg")
    set_step(pid, "render")
    t0 = time.time()
    tmp = d / "out.tmp.mp4"
    render.render(p, d, DATA, music_file, tmp, {x["name"]: SFX / x["file"] for x in reversed(sfx_items())})
    os.replace(tmp, d / "out.mp4")
    secs = round(time.time() - t0, 1)

    def fn(p):
        v = (p.get("render") or {}).get("version", 0) + 1
        p["render"] = {"url": f"/media/{pid}/out.mp4?v={v}", "version": v, "seconds": secs}
        p["status"], p["error"] = "ready", None
        p["music"]["reference"] = {k: v for k, v in track.items() if k != "url"} if track and not track.get("file") else None
        for s in p["steps"]:
            s["state"] = "done"
    update(pid, fn)


# ---------- patches (PATCH endpoint + chat) ----------

def apply_patch(p, patch):
    """Merge an allowed partial project.json into p. Returns True if a re-render is needed."""
    render_needed = False
    recut = isinstance(patch.get("words"), list)
    if isinstance(patch.get("words"), list):
        by_i = {w["i"]: w for w in p["words"]}
        for w in patch["words"]:
            cur = by_i.get(w.get("i")) if isinstance(w, dict) else None
            if cur is not None and "kept" in w and bool(w["kept"]) != cur["kept"]:
                cur["kept"] = bool(w["kept"])
                cur["reason"] = None if cur["kept"] else (w.get("reason") or "user")
                render_needed = True
        if render_needed:
            p["segments"] = cuts.build_segments(p["words"])
    elif isinstance(patch.get("segments"), list) and patch["segments"]:
        segs = patch["segments"]
        if all("i" in g for g in segs):
            for g in segs:
                if 0 <= g["i"] < len(p["segments"]):
                    cur = p["segments"][g["i"]]
                    if "zoom" in g:
                        cur["zoom"] = float(g["zoom"])
                    seg_look(cur, g)
        else:
            p["segments"] = [seg_look({"s": float(g["s"]), "e": float(g["e"]), "zoom": float(g.get("zoom", 1.0))}, g) for g in segs]
        render_needed = True
    if isinstance(patch.get("titles"), list):
        p["titles"] = [{"at": float(t.get("at", 0)), "dur": float(t.get("dur", 3.0)), "text": str(t["text"]).strip()}
                       for t in patch["titles"] if isinstance(t, dict) and str(t.get("text") or "").strip()]
        render_needed = True
    if isinstance(patch.get("style_sheet"), str) and patch["style_sheet"] != p.get("style_sheet"):
        knobs = style_knobs(patch["style_sheet"])
        if knobs is not None:
            p["style_sheet"] = patch["style_sheet"]
            p["captions"] = {**(p.get("captions") or {}), **knobs}
            render_needed = True
    for k in ("captions", "music", "cover"):
        if isinstance(patch.get(k), dict) and patch[k]:
            p[k] = {**(p.get(k) or {}), **patch[k]}
            render_needed = True
    if isinstance(patch.get("sfx"), list):
        p["sfx"] = [{"at": round(float(x["at"]), 3), "name": str(x["name"]), "gain_db": float(x.get("gain_db", structure.SFX_GAIN))}
                    for x in patch["sfx"] if isinstance(x, dict) and x.get("name") and "at" in x]
        render_needed = True
    if isinstance(patch.get("broll"), list):
        p["broll"] = [b for b in patch["broll"] if isinstance(b, dict) and b.get("file")]
        render_needed = True
    for k in ("name", "hook"):
        if isinstance(patch.get(k), str):
            p[k] = patch[k]
    if recut and render_needed and isinstance(p.get("structure"), dict):  # keep sections and auto layout in step with the new cut
        structure.finish(p["structure"], p["words"], p["segments"])
        structure.auto_layout(p["segments"], p["structure"]["sections"], p["words"], p.get("broll"))
        p["sfx"] = structure.auto_sfx(p, sfx_durs())  # ponytail: a recut re-places sfx, hand edits to sfx are lost
    return render_needed


def seg_look(cur, g):
    """Copy layout/title from a segment patch onto cur. title "" clears it."""
    if g.get("layout") in ("full", "split"):
        cur["layout"] = g["layout"]
    if isinstance(g.get("title"), str):
        if g["title"].strip():
            cur["title"] = g["title"].strip()
        else:
            cur.pop("title", None)
    return cur


# ---------- scripts (POST /api/script, planned before recording) ----------

def load_script(slug):
    if not re.fullmatch(r"[a-z0-9-]{1,64}", slug or "") or not (SCRIPTS / f"{slug}.json").exists():
        raise FileNotFoundError(slug)
    return json.loads((SCRIPTS / f"{slug}.json").read_text())


def list_scripts():
    docs = [json.loads(f.read_text()) for f in SCRIPTS.glob("*.json")]
    return sorted(docs, key=lambda d: d.get("created", ""), reverse=True)


def coach(topic, draft, seconds):
    """Plan a script with claude (rubric + hooks doc), template fallback, saved to data/scripts/<slug>.json."""
    out, source = None, "claude"
    if chat.enabled():
        try:
            out = chat.ask(chat.coach_prompt(topic, draft, seconds))
        except Exception as e:
            print("script coach failed, template only:", e)
    if not isinstance(out, dict) or not out.get("hook_options"):
        out, source = structure.coach_fallback(topic, seconds, chat.hooks()), "template"
    slug = re.sub(r"[^a-z0-9]+", "-", topic.lower()).strip("-")[:48] or "script"
    if (SCRIPTS / f"{slug}.json").exists():
        slug = f"{slug}-{uuid.uuid4().hex[:4]}"
    doc = {"slug": slug, "topic": topic, "draft": draft, "seconds": seconds, "source": source,
           "created": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
           "hook_options": [str(h) for h in out.get("hook_options") or []][:3],
           "outline": [o for o in out.get("outline") or [] if isinstance(o, dict)],
           "rehooks": [r for r in out.get("rehooks") or [] if isinstance(r, dict)],
           "cta": str(out.get("cta") or ""), "notes": out.get("notes") or ""}
    (SCRIPTS / f"{slug}.json").write_text(json.dumps(doc, indent=1))
    return doc


# ---------- style sheets (styles/*.md, one per editing style) ----------

STYLES = ROOT / "styles"
KNOBS = re.compile(r"knobs:\s*max_words\s+(\d+),\s*style\s+(\w+),\s*position\s+([\d.]+)")


def style_sheets():
    """{name: markdown} for every sheet except the README."""
    return {f.stem: f.read_text() for f in sorted(STYLES.glob("*.md")) if f.stem.lower() != "readme"}


def style_knobs(name):
    """Caption knobs from a sheet's `knobs:` line, or None if the sheet or the line is missing."""
    m = KNOBS.search(style_sheets().get(name, ""))
    if not m:
        return None
    style = m.group(2) if m.group(2) in render.CAPTION_STYLES else "bold"
    return {"max_words": max(1, min(4, int(m.group(1)))), "style": style, "position": float(m.group(3))}


# ---------- music + broll libraries ----------

REFS = Path(__file__).resolve().parent / "music_refs.json"


def slugify(title):
    return re.sub(r"[^a-z0-9]+", "-", title.lower()).strip("-")[:60]


def music_refs():
    """server/music_refs.json: commercial songs as references (no file), added in the instagram app when posting."""
    try:
        refs = json.loads(REFS.read_text()) if REFS.exists() else []
    except json.JSONDecodeError as e:
        print("music_refs.json is not valid json, skipped:", e)
        return []
    return [{**t, "slug": slugify(t["title"]), "source": "reference"} for t in refs if isinstance(t, dict) and t.get("title")]


def music_library():
    """library.json tracks, then reference entries not yet attached to a file (read fresh, so hand edits apply)."""
    f = MUSIC / "library.json"
    lib = json.loads(f.read_text()) if f.exists() else []
    have = {t["slug"] for t in lib}
    out = [{**t, "url": f"/media/music/{t['file']}"} for t in lib]
    return out + [{**t, "url": None} for t in music_refs() if t["slug"] not in have]


def add_track(title, src_file: Path, mood):
    """Save an mp3 into the library. Same title as a reference entry attaches to it (keeps its mood/artist/ig_search)."""
    slug = slugify(title) or uuid.uuid4().hex[:6]
    # youtube titles wrap the song name ("Dave - Sprinter (Official Video)"): take the longest ref name inside it
    # ponytail: substring match, a short ref title like "Summer" can grab an unrelated upload; pass the exact title if so
    hits = [t for t in music_refs() if f"-{t['slug']}-" in f"-{slug}-"]
    ref = max(hits, key=lambda t: len(t["slug"]), default={})
    slug = ref.get("slug") or slug
    lib = [{k: v for k, v in t.items() if k != "url"} for t in music_library() if t["slug"] != slug and t.get("file")]
    os.replace(src_file, MUSIC / f"{slug}.mp3")
    mood = mood or ref.get("mood")
    if not mood and chat.enabled():
        try:
            mood = chat.ask(f'Background music track titled "{title}". Answer ONLY JSON {{"mood": "<one of {", ".join(chat.MOODS)}>"}}', 60, model="haiku")  # one word tag, smallest model.get("mood")
        except Exception as e:
            print("mood tag failed:", e)
    track = {**{k: v for k, v in ref.items() if k in ("artist", "ig_search", "list")},
             "slug": slug, "title": ref.get("title") or title, "mood": (mood or "chill").lower(), "file": f"{slug}.mp3"}
    (MUSIC / "library.json").write_text(json.dumps(lib + [track], indent=1, ensure_ascii=False))
    return {**track, "url": f"/media/music/{track['file']}"}


def download_track(url, mood):
    tmp = f"_dl_{uuid.uuid4().hex[:6]}"
    r = subprocess.run([render.bin_("yt-dlp"), "-x", "--audio-format", "mp3", "--no-playlist",
                        "--ffmpeg-location", str(Path(render.FFMPEG).parent),
                        "-o", str(MUSIC / f"{tmp}.%(ext)s"), "--print", "after_move:%(title)s", url],
                       capture_output=True, text=True, timeout=600)
    if r.returncode or not (MUSIC / f"{tmp}.mp3").exists():
        raise RuntimeError("yt-dlp failed: " + r.stderr.strip()[-500:])
    title = r.stdout.strip().splitlines()[-1] if r.stdout.strip() else tmp
    return add_track(title, MUSIC / f"{tmp}.mp3", mood)


def sfx_items():
    """data/sfx/<category>/<name>.<ext>, sorted by category then name."""
    out = []
    for cat in SFX_CATS:
        for f in sorted((SFX / cat).glob("*")):
            if f.is_file() and f.suffix.lower() in AUDIO_EXT and not f.name.startswith("."):
                out.append({"name": f.stem, "category": cat, "file": f"{cat}/{f.name}", "url": f"/media/sfx/{cat}/{f.name}"})
    return out


def sfx_durs():
    """{name: seconds} for wav sfx (stdlib wave), auto placement uses it to end a riser on its beat."""
    out = {}
    for x in sfx_items():
        try:
            with wave.open(str(SFX / x["file"])) as w:
                out.setdefault(x["name"], w.getnframes() / w.getframerate())
        except (wave.Error, EOFError):
            pass
    return out


def broll_items():
    out = []
    for f in sorted(BROLL.rglob("*")):
        ext = f.suffix.lower()
        if f.is_file() and not f.name.startswith(".") and (ext in VIDEO_EXT or ext in render.IMAGE_EXT):
            rel = f.relative_to(BROLL).as_posix()
            out.append({"file": rel, "folder": f.parent.relative_to(BROLL).as_posix().replace(".", ""),
                        "kind": "image" if ext in render.IMAGE_EXT else "video", "url": f"/media/broll/{rel}"})
    return out


def tokens(s):
    return {t.rstrip("s") or t for t in re.split(r"[^a-z0-9]+", s.lower()) if len(t) > 2}


def heuristic_keywords(words):
    """No claude: per line, the first kept word that names something in the b-roll library."""
    lib = set().union(*(tokens(b["file"]) for b in broll_items())) if broll_items() else set()
    out = []
    for line in cuts.lines(words):
        hit = next((w for w in line if tokens(w["w"]) & lib), None)
        if hit:
            out.append({"i": hit["i"], "word": cuts.norm(hit["w"])})
    return out


def auto_broll(keywords, words, segs):
    """Place matching b-roll at each keyword's output time, ~2s each, at most one per 2.5s."""
    items = [(b, tokens(b["file"])) for b in broll_items()]
    total = cuts.out_duration(segs)
    used, placed, recs, last = {}, [], [], -99.0
    for kw in keywords:
        i = kw.get("i")
        if not isinstance(i, int) or not (0 <= i < len(words)) or not words[i]["kept"]:
            continue
        at = cuts.to_out(words[i]["s"], segs)
        if at is None:
            continue
        want = tokens(str(kw.get("word", "")))
        matches = [b for b, toks in items if want & toks]
        pick = None
        if matches and at - last >= BROLL_GAP and at + 0.5 < total:
            pick = min(matches, key=lambda b: used.get(b["file"], 0))
            used[pick["file"]] = used.get(pick["file"], 0) + 1
            placed.append({"file": pick["file"], "at": at, "dur": round(min(BROLL_DUR, total - at), 2)})
            last = at
        recs.append({"at": at, "word": kw.get("word"), "matched": pick["file"] if pick else None})
    return placed, recs
