"""Project storage, background jobs and the edit pipeline."""
import json
import hashlib
import os
import re
import shutil
import subprocess
import threading
import time
import traceback
import uuid
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from pathlib import Path

import numpy

import broll_fetch
import chat
import cuts
import edit_types
import render
import shorts
import stems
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
BROLL_PER_MIN = 3   # talking heads: more cutaways than this and the speaker is off screen too much
SFX_CATS = ("transition", "suspense", "popup", "ui", "meme", "reward", "money", "wake")
AUDIO_EXT = {".wav", ".mp3", ".m4a", ".aac", ".ogg"}
CLEAN_VOICE_DEFAULT = "off"
EXPORT_DIR = Path.home() / "Movies" / "cutroom"

# ---------- storage ----------

_lock = threading.Lock()  # ponytail: one global lock for all project.json writes, per-project locks if it ever contends


def pdir(pid):
    if not re.fullmatch(r"[0-9a-f]{6,32}", pid or ""):
        raise FileNotFoundError(pid)
    return PROJECTS / pid


def load(pid):
    p = json.loads((pdir(pid) / "project.json").read_text())
    if not p.get("sequences"):  # projects from before sequences
        p["sequences"] = [{"id": "s1", "name": "Sequence 01", "created": p["created"], "updated": p["created"]}]
        p["active_sequence"] = "s1"
    for k, v in (("exports", []), ("render_progress", None), ("can_undo", False), ("can_redo", False), ("undo_label", None)):
        p.setdefault(k, v)
    return p


def now():
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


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
        "captions": {"enabled": True, "max_words": 3, "style": "bold", "position": 0.70, "active_word": True,
                     "highlight": render.HIGHLIGHT, "animation": "pop"},
        "audio": {"clean_voice": CLEAN_VOICE_DEFAULT},
        "music": {"track": None, "volume": 0.25, "duck": True, "start": 0},
        "broll": [], "sfx": [], "titles": [], "keywords": [], "hook": "", "cover": {"title": "", "at": 1.2},
        "render": {"url": None, "version": 0, "seconds": None}, "chat": [],
        "notes": [], "variants": [], "approved_variant": None,
    }
    save(p)
    return p


def import_settings(p, st):
    """Import page options -> the new project's EDL defaults. Unknown keys and bad values are ignored.
    {cut, hooks, captions: bool, clean_voice: off|light|normal|strong, mood: a music mood or "auto", language: "en" | "auto"}"""
    import voice
    st = st if isinstance(st, dict) else {}
    keep = {k: bool(st[k]) for k in ("cut", "hooks", "captions") if isinstance(st.get(k), bool)}
    # raw (default, also for a plain drop): transcribe only, the plain take; edit styles and auto steps run from the Edit page
    keep["mode"] = st["mode"] if st.get("mode") in ("raw", "auto") else "raw"
    if isinstance(st.get("language"), str) and re.fullmatch(r"[a-z]{2,3}", st["language"]):
        keep["language"] = st["language"]
    if st.get("mood") in chat.MOODS:
        keep["mood"] = st["mood"]
    if keep.get("captions") is False:
        p["captions"]["enabled"] = False
    if st.get("clean_voice") in ("off", *voice._LEVELS):
        p["audio"]["clean_voice"] = st["clean_voice"]
    p["import_settings"] = keep
    return p


def set_step(pid, key, **extra):
    import remix

    def fn(p):
        steps = remix.STEPS if p.get("clips") or p.get("remix_job") else STEPS
        keys = [k for k, _ in steps]
        if [s["key"] for s in p["steps"]] != keys:  # projects made before a step was added
            p["steps"] = [{"key": k, "label": l, "state": "todo"} for k, l in steps]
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
    """kind: 'full' (whole pipeline), 'remix' (remix.run) or 'render'. While a job runs, the next one is queued (a render never
    replaces a queued edit)."""
    with _jobs_lock:
        if pid in _running:
            _pending[pid] = kind if kind != "render" else _pending.get(pid, kind)
            return
        _running.add(pid)
    threading.Thread(target=_worker, args=(pid, kind), daemon=True).start()


def _worker(pid, kind):
    while True:
        try:
            if kind == "remix":
                import remix
                remix.run(pid)
            else:
                run_full(pid) if kind == "full" else run_render(pid)
        except FileNotFoundError:
            pass  # project deleted mid-job
        except render.Cancelled:
            def fn(p):
                p["render_progress"] = None
                if (pdir(pid) / "out.mp4").exists():
                    p["status"], p["error"] = "ready", None
                    for s in p["steps"]:
                        s["state"] = "done"
                else:
                    p["status"], p["error"] = "error", "Render cancelled"
            try:
                update(pid, fn)
            except FileNotFoundError:
                pass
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


_render_jobs = {}  # pid -> {"procs": [running ffmpeg], "cancel": bool} for the render in flight


def cancel_render(pid):
    """Drop a queued render and kill the running one (the worker then restores the last render)."""
    with _jobs_lock:
        _pending.pop(pid, None)
        job = _render_jobs.get(pid)
    if job:
        job["cancel"] = True
        for proc in list(job["procs"]):
            proc.kill()
    return load(pid)


def request_render(pid):
    """The editor plays every edit live from the source (web/src/liveplay.ts), so an edit never renders: it just marks
    the project ready. Export is the only render (run_export bakes final.mp4)."""
    if load(pid).get("source"):
        if load(pid)["status"] == "rendering":
            cancel_render(pid)

        def done(p):
            p.update(status="ready", error=None, render_progress=None, render_stale=True)
            for s in p["steps"]:
                s["state"] = "done"
        return update(pid, done)
    if load(pid)["status"] == "rendering":
        cancel_render(pid)  # the render in flight is stale now: drop it, the queued one below renders the new edit
    def fn(p):
        if p["status"] != "processing":
            p["status"], p["error"] = "rendering", None
            for s in p["steps"][4:]:  # both step lists end with the render's own steps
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


HALLUCINATIONS = {"you", "thank you", "thanks for watching", "thank you for watching", "bye", "okay"}


def hallucinated(seg):
    """whisper's stock phrases on near silence, or a segment it is itself unsure contains speech"""
    text = re.sub(r"[^\w ]", "", seg.text).strip().lower()
    return (seg.no_speech_prob > 0.6 and seg.avg_logprob < -1.0) or (text in HALLUCINATIONS and seg.no_speech_prob > 0.3)


def transcribe(path, language=None):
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
        # vad_filter skips silence, where whisper otherwise invents words ("You", "Thank you") on silent screen recordings
        segs, _ = _model.transcribe(audio, word_timestamps=True, initial_prompt="Umm, so, uh, like, hmm... let me, um, think.",
                                   language=language or None, vad_filter=True)
        words = [w for s in segs if not hallucinated(s) for w in (s.words or [])]
    return [{"i": k, "w": w.word.strip(), "s": round(w.start, 3), "e": round(w.end, 3)} for k, w in enumerate(words) if w.word.strip()]


def run_full(pid):
    p = set_step(pid, "copy", status="processing", error=None)
    d = pdir(pid)
    src = d / p["source"]["file"]
    meta = probe(src)
    opts = p.get("import_settings") or {}
    if opts.get("mode") == "raw":  # instant drop: no transcribe, no render, the player plays the file as is
        return run_raw(pid, meta)
    set_step(pid, "listen", source={"file": src.name, **meta})

    words = transcribe(src, opts.get("language"))
    for k, w in enumerate(words):
        w["i"] = k
    (d / "words.json").write_text(json.dumps(words))
    p = set_step(pid, "takes", transcribed=True)

    cuts.mark_cuts(words)
    no_speech = sum(w["e"] - w["s"] for w in words) < 0.02 * meta["duration"]  # screen recording without a mic, etc.
    if no_speech or opts.get("cut") is False:  # import setting: keep retakes and fillers (pauses are still trimmed)
        for w in words:
            w["kept"], w["reason"] = True, None
    p["words"], p["segments"] = words, cuts.build_segments(words)
    plan = script_pass(p) if not no_speech else {}
    etype = edit_types.detect(p, plan)
    rec = edit_types.RECIPES[etype["type"]]
    for c in plan.get("cut", []) if opts.get("cut") is not False else []:
        i = c.get("i")
        if isinstance(i, int) and 0 <= i < len(words) and words[i]["kept"]:
            words[i]["kept"] = False
            words[i]["reason"] = c.get("reason") if c.get("reason") in ("retake", "false_start") else "retake"
    variants = detect_variants(words) if opts.get("hooks") is not False and not no_speech else []
    if variants:  # main EDL keeps the best hook (later take wins ties, like retakes)
        best = max(enumerate(variants), key=lambda kv: (kv[1]["score"], kv[0]))[1]
        cuts.set_hook(words, [v["hook_words"] for v in variants], best["hook_words"])
    # no speech: nothing to cut by, keep the whole take (trim it on the timeline) instead of a 1s reel
    segs = cuts.build_segments(words) if not no_speech else [{"s": 0.0, "e": round(meta["duration"], 3), "zoom": 1.0}]
    first = cuts.lines(words)[:1]
    hook = " ".join(w["w"] for w in first[0]).lower() if first else ""
    title = " ".join(re.sub(r"[^\w' ]", "", hook).split()[:7])
    total = cuts.out_duration(segs)

    def fn(p):
        p["words"], p["segments"], p["hook"] = words, segs, hook
        p["variants"], p["approved_variant"] = variants, None
        p["cover"] = {"title": p["cover"].get("title") or title, "at": min(1.2, max(total - 0.1, 0))}
        p["edit_type"] = etype
        p["captions"] = {**p["captions"], **rec["captions"]}
        p["music"]["volume"] = rec["volume"]
        mood = opts.get("mood") if opts.get("mood") in chat.MOODS else rec["mood"]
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
        structure.auto_layout(p["segments"], st["sections"], p["words"], p["broll"], **edit_types.layout_args(p))
        p["sfx"] = structure.auto_sfx(p, sfx_catalog(), hints, project_voice(p), **edit_types.sfx_args(p))
    update(pid, fn2)
    run_render(pid)


def run_raw(pid, meta):
    """Raw drop: nothing transcribed or rendered. out.mp4 links to the source so the player and exports work right away;
    words come later when an edit style that needs them (auto-reel, auto steps) runs the full pipeline."""
    d = pdir(pid)
    p = load(pid)
    out = d / "out.mp4"
    out.unlink(missing_ok=True)
    out.symlink_to((d / p["source"]["file"]).resolve())

    def fn(p):
        p.update(source={"file": p["source"]["file"], **meta}, words=[], hook="", variants=[], approved_variant=None, sfx=[],
                 broll=[], titles=[], keywords=[], segments=[{"s": 0.0, "e": round(meta["duration"], 3), "zoom": 1.0}])
        p["captions"]["enabled"] = False
        p["music"]["track"] = None
        p.pop("structure", None)
        v = p.get("last_version", 0) + 1
        p["render"] = {"url": f"/media/{pid}/out.mp4?v={v}", "version": v, "seconds": 0, "faces": None}
        p.update(last_version=v, status="ready", error=None, render_progress=None)
        for s in p["steps"]:
            s["state"] = "done"
    update(pid, fn)


AUTO_STEPS = ("cut", "broll", "captions", "music", "punch", "headlines", "sfx", "edit_type", "voice")
AUTO_LABELS = {"cut": "cut retakes and fillers", "broll": "b-roll", "captions": "captions", "music": "music", "punch": "punch ins",
               "headlines": "headlines", "sfx": "sound effects", "edit_type": "edit type", "voice": "remove background music"}


def auto_steps(p, steps, st=None):
    """Run auto edit capabilities on p in place, in AUTO_STEPS order. st: a structure_pass result computed outside the
    project lock (needed by punch/headlines/sfx/edit_type when p has none). "all" = every step but edit_type (its
    recipe already drives captions, music, punch ins and sfx levels)."""
    steps = [s for s in AUTO_STEPS if s in steps or ("all" in steps and s not in ("edit_type", "voice"))]
    words, rec = p["words"], edit_types.recipe(p) or {}
    for s in steps:
        if s == "cut" and p.get("remix"):  # keep the shot order, only take the fillers and retakes out of it
            marked = cuts.mark_cuts([dict(w) for w in words])
            gone = [w for w, m in zip(words, marked) if w["kept"] and not m["kept"]]
            for w in gone:
                w["kept"], w["reason"] = False, marked[w["i"]]["reason"]
            p["segments"] = cuts.recut(p["segments"], words, gone) or p["segments"]
        elif s == "cut":
            if sum(w["e"] - w["s"] for w in words) > 0.5:  # no speech: nothing to cut by, keep the take
                cuts.mark_cuts(words)
                p["segments"] = cuts.build_segments(words) or p["segments"]
                p.pop("structure", None)  # sections were measured on the old cut
        elif s == "broll":
            p["broll"], p["keywords"] = auto_broll(heuristic_keywords(words), words, p["segments"])
        elif s == "captions":
            p["captions"] = {**p["captions"], **rec.get("captions", {}), "enabled": True}
        elif s == "voice":  # the render makes voice_only.mov (stems.py) the first time it needs it
            p["audio"] = {**(p.get("audio") or {}), "remove_music": True}
        elif s == "music":
            pick = edit_types.pick_track(music_library(), rec.get("mood")) or next(iter(music_library()), None)
            p["music"] = {**p["music"], "track": pick["slug"] if pick else None, **({"volume": rec["volume"]} if rec else {})}
        else:
            if not isinstance(p.get("structure"), dict) and st:
                p["structure"] = {k: v for k, v in st.items() if k != "sfx_hints"}
            if not isinstance(p.get("structure"), dict):
                continue
            if s in ("punch", "headlines"):
                tmp = json.loads(json.dumps(p["segments"]))
                structure.auto_layout(tmp, p["structure"]["sections"], words, p.get("broll"), **edit_types.layout_args(p))
                for g, t in zip(p["segments"], tmp):
                    if s == "punch":
                        g["zoom"] = max(g.get("zoom", 1.0), t.get("zoom", 1.0))
                    elif t.get("title"):
                        g["title"] = t["title"]
            elif s == "sfx":
                p["sfx"] = structure.auto_sfx(p, sfx_catalog(), (st or {}).get("sfx_hints", ()), project_voice(p), **edit_types.sfx_args(p))
            elif s == "edit_type":
                edit_types.apply(p, sfx_catalog(), project_voice(p), music_library())
    return steps


def run_auto(pid, steps):
    """POST /auto: the steps as one undo step, then a re-render. The structure pass (maybe claude) runs before the lock."""
    p = load(pid)
    if p["status"] == "processing":  # a render in flight is fine, request_render swaps it for a fresh one
        raise RuntimeError("busy")
    need_st = any(s in steps for s in ("all", "punch", "headlines", "sfx", "edit_type")) and (
        "cut" in steps or "all" in steps or not isinstance(p.get("structure"), dict))
    st = None
    if need_st:
        q = json.loads(json.dumps(p))
        if "cut" in steps or "all" in steps:
            auto_steps(q, ["cut"])
        st = structure_pass(q)
    done = []

    def fn(p):
        before = edl(p)
        done[:] = auto_steps(p, steps, st)
        if edl(p) != before:
            h = history(p)
            h["undo"].append({"label": "auto edit" if len(done) > 1 else "auto " + AUTO_LABELS[done[0]], "edl": before})
            h["redo"] = []
            save_history(p, h)
    update(pid, fn)
    return request_render(pid)


DAILY_LC_MAX = 59.0  # output seconds, just under a minute
DAILY_LC_TEXT = "day  of solving\nleetcode until i get a j*b"


def run_daily_lc(pid):
    """daily-lc edit style: 1080x1920 60fps, the take sped up to just under a minute and muted (one proxy file, so later
    re-renders are cheap), fit to width, and the plain "day _ of solving" caption. Runs in a thread; status shows it."""
    p = load(pid)
    if p["status"] in ("processing", "rendering"):
        raise RuntimeError("busy")
    d = pdir(pid)
    raw = d / (p.get("original_file") or p["source"]["file"])
    dur = probe(raw)["duration"]
    sp = max(1.0, dur / DAILY_LC_MAX)
    update(pid, lambda p: p.update(status="processing", error=None, render_progress=0.0))

    def work():
        out, tmp = d / "daily_lc.mp4", d / "daily_lc.tmp.mp4"
        try:
            render.run_ffmpeg([render.FFMPEG, "-y", "-v", "error", "-i", str(raw), "-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo",
                               "-map", "0:v:0", "-map", "1:a", "-vf", f"setpts=(PTS-STARTPTS)/{sp:.6f},fps=60", "-c:v", "libx264",
                               "-preset", "veryfast", "-crf", "18", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", str(tmp)],
                              dur / sp, lambda f: update(pid, lambda p: p.update(render_progress=round(f, 3))))
            os.replace(tmp, out)
            meta = probe(out)

            def fn(p):
                p.setdefault("original_file", p["source"]["file"])
                p["source"] = {"file": out.name, **meta}
                p.update(words=[], hook="", variants=[], approved_variant=None, sfx=[], broll=[], keywords=[], edit_style="daily-lc",
                         segments=[{"s": 0.0, "e": round(meta["duration"], 3), "zoom": 1.0, "fit": "fit"}],
                         sequence_settings=render.clean_seq({"w": 1080, "h": 1920, "fps": 60, "punch_ins": False}),
                         titles=[{"at": 0.0, "dur": round(meta["duration"], 3), "text": DAILY_LC_TEXT, "style": "plain"}])
                p["captions"]["enabled"] = False
                p["music"]["track"] = None
                p.pop("structure", None)
                save_history(p, {"undo": [], "redo": []})  # ponytail: undo can't swap the source back; re-drop the take to start over
            update(pid, fn)
            submit(pid, "render")
        except Exception as e:
            traceback.print_exc()
            tmp.unlink(missing_ok=True)
            update(pid, lambda p: p.update(status="error", error=f"daily-lc failed: {e}", render_progress=None))
    threading.Thread(target=work, daemon=True).start()
    return load(pid)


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


def run_render(pid, bake=False):
    """Edit renders leave captions out (the editor draws them live, so moving them never re-renders).
    bake=True: the export master final.mp4 with captions burned in; out.mp4 and p.render stay as they are."""
    job = _render_jobs[pid] = {"procs": [], "cancel": False}
    p = set_step(pid, "captions", status="rendering", error=None, render_progress=0.0)
    d = pdir(pid)
    if (p.get("audio") or {}).get("remove_music") and not (d / "voice_only.mov").exists():
        stems.isolate_voice(d / p["source"]["file"], d / "voice_only.mov")  # ponytail: no progress bar, about 10s per minute of take on apple silicon
    track = next((t for t in music_library() if t["slug"] == (p.get("music") or {}).get("track")), None)
    music_file = MUSIC / track["file"] if track and track.get("file") and (MUSIC / track["file"]).exists() else None
    stand_in = None if music_file or not track else stand_in_track(track.get("mood"))
    if stand_in:
        music_file = MUSIC / stand_in["file"]
    set_step(pid, "cover")
    src_t = cuts.to_src(float(p["cover"].get("at", 1.2)), p["segments"])
    render.make_cover(d / p["source"]["file"], src_t, p["cover"].get("title") or p.get("hook", ""), d / "cover.jpg", render.clip_box(p, src_t))
    set_step(pid, "render")
    t0 = time.time()
    tmp = d / "out.tmp.mp4"
    fx_files = {x["name"]: SFX / x["file"] for x in reversed(sfx_items())}
    try:
        mg = music_gain(d / p["source"]["file"], music_file, float((p.get("music") or {}).get("start") or 0),
                        cuts.out_duration(p["segments"]) if p["segments"] else None)
        # edit renders leave out what the editor draws live (captions, titles and their paired sounds); export bakes all
        rp = p if bake else {**p, "captions": {**(p.get("captions") or {}), "enabled": False}, "titles": [],
                             "sfx": [x for x in p.get("sfx") or [] if not x.get("pair")]}
        faces = render.render(rp, d, DATA, music_file, tmp, fx_files, lambda f: update(pid, lambda p: p.update(render_progress=round(f, 3))), job,
                              music_gain_db=mg)
    except BaseException:
        tmp.unlink(missing_ok=True)
        raise
    if bake:
        os.replace(tmp, d / "final.mp4")
        update(pid, lambda q: q.update(status="ready", render_progress=None, final_key=edl_key(edl(p))))
        return
    os.replace(tmp, d / "out.mp4")
    keep_render(d, edl(p))
    secs = round(time.time() - t0, 1)

    def fn(p):
        v = max((p.get("render") or {}).get("version", 0), p.get("last_version", 0)) + 1  # unique across sequences
        p["render"] = {"url": f"/media/{pid}/out.mp4?v={v}", "version": v, "seconds": secs, "faces": faces}
        p["last_version"], p["render_progress"] = v, None
        p.pop("render_stale", None)
        p["status"], p["error"] = "ready", None
        p["music"]["reference"] = {k: v for k, v in track.items() if k != "url"} if track and not track.get("file") else None
        p["music"]["stand_in"] = {k: stand_in[k] for k in ("slug", "title", "mood")} if stand_in else None
        for s in p["steps"]:
            s["state"] = "done"
    v = update(pid, fn)["render"]["version"]

    # hook variants render once, the first time, after the main render is ready, side by side (the main hook is a copy).
    # ponytail: they keep the body as it was then; re-render on demand if comparing after big body edits matters
    todo = [x for x in p.get("variants") or [] if not (x.get("render") or {}).get("url")]

    def one(x):
        vf = d / f"variant_{x['id']}.mp4"
        if p["words"][x["hook_words"][0]]["kept"]:  # the main hook: out.mp4 already is this variant
            shutil.copyfile(d / "out.mp4", vf)
        else:
            vt = d / f"variant_{x['id']}.tmp.mp4"
            try:
                render.render({**p, **hook_edit(p, x["id"])}, d, DATA, music_file, vt, fx_files, job=job, music_gain_db=mg)
            except BaseException:
                vt.unlink(missing_ok=True)
                raise
            os.replace(vt, vf)
        return x["id"], vf.name
    if todo:
        done = {}
        with ThreadPoolExecutor(3) as ex:
            for fut in [ex.submit(one, x) for x in todo]:
                try:
                    k, name = fut.result()
                    done[k] = name
                except render.Cancelled:
                    pass
                except Exception:
                    traceback.print_exc()

        def fn2(p):
            for x in p.get("variants") or []:
                if x["id"] in done:
                    x["render"] = {"url": f"/media/{pid}/{done[x['id']]}?v={v}", "version": v}
        update(pid, fn2)


# ---------- patches (PATCH endpoint + chat) ----------

def apply_patch(p, patch):
    """Merge an allowed partial project.json into p. Returns True if a re-render is needed."""
    render_needed = False
    if isinstance(patch.get("refs"), list):  # references in the chat's context, never re-render
        p["refs"] = [s for s in patch["refs"] if isinstance(s, str) and re.fullmatch(r"[0-9a-f]{8}", s)]
    if isinstance(patch.get("remix"), dict) and p.get("clips"):
        import remix
        plan = patch["remix"]
        patch = {k: v for k, v in patch.items() if k not in ("words", "segments", "titles", "broll", "sfx", "remix")}  # the plan sets these
        remix.apply(p, plan, patch)
        render_needed = True
    if isinstance(patch.get("sequence_settings"), dict):
        ss = render.clean_seq({**render.seq_settings(p), **patch["sequence_settings"]})
        if ss != render.seq_settings(p):
            p["sequence_settings"] = ss
            if not ss["punch_ins"]:  # punch ins off: every clip back to the plain fill
                for g in p["segments"]:
                    g["zoom"] = 1.0
            render_needed = True
    if isinstance(patch.get("hidden"), list):  # track eye/mute toggles (render.TRACK_OFF)
        hid = sorted({t for t in patch["hidden"] if t in render.TRACK_OFF})
        if hid != sorted(p.get("hidden") or []):
            p["hidden"] = hid
            render_needed = True
    if isinstance(patch.get("markers"), list):  # markers never re-render
        p["markers"] = clean_markers(patch["markers"])
    if isinstance(patch.get("notes"), list):  # notes alone never re-render
        p["notes"] = [n for n in (clean_note(x) for x in patch["notes"]) if n]
    vid = patch.get("approved_variant")
    if isinstance(vid, str) and any(x["id"] == vid for x in p.get("variants") or []):
        edit = hook_edit(p, vid)
        p.update(edit, approved_variant=vid)
        render_needed = True
    recut, changed = isinstance(patch.get("words"), list), []
    if isinstance(patch.get("words"), list):
        by_i = {w["i"]: w for w in p["words"]}
        for w in patch["words"]:
            cur = by_i.get(w.get("i")) if isinstance(w, dict) else None
            if cur is not None and "kept" in w and bool(w["kept"]) != cur["kept"]:
                cur["kept"] = bool(w["kept"])
                cur["reason"] = None if cur["kept"] else (w.get("reason") or "user")
                changed.append(cur)
                render_needed = True
        if changed and p.get("remix"):
            p["segments"] = cuts.recut(p["segments"], p["words"], changed) or p["segments"]
        elif render_needed:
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
        p["titles"] = clean_titles(patch["titles"])
        if not isinstance(patch.get("sfx"), list):  # the sounds paired with letter animated titles follow the titles
            p["sfx"] = sorted([x for x in p.get("sfx") or [] if not x.get("pair")]
                              + structure.title_sfx(p["titles"], sfx_catalog(), project_voice(p)), key=lambda x: x["at"])
        render_needed = True
    if isinstance(patch.get("style_sheet"), str) and patch["style_sheet"] != p.get("style_sheet"):
        knobs = style_knobs(patch["style_sheet"])
        if knobs is not None:
            p["style_sheet"] = patch["style_sheet"]
            p["captions"] = {**(p.get("captions") or {}), **knobs}
            render_needed = True
    for k in ("captions", "music", "cover", "audio"):
        if isinstance(patch.get(k), dict) and patch[k]:
            p[k] = {**(p.get(k) or {}), **patch[k]}
            render_needed = True
    if isinstance(patch.get("sfx"), list):
        p["sfx"] = [{"at": round(float(x["at"]), 3), "name": str(x["name"]), "gain_db": float(x.get("gain_db", structure.SFX_GAIN))}
                    | ({"pair": True} if x.get("pair") else {}) for x in patch["sfx"] if isinstance(x, dict) and x.get("name") and "at" in x]
        render_needed = True
    if isinstance(patch.get("broll"), list):
        p["broll"] = [b for b in patch["broll"] if isinstance(b, dict) and b.get("file")]
        render_needed = True
    for k in ("name", "hook"):
        if isinstance(patch.get(k), str):
            p[k] = patch[k]
    if recut and render_needed and isinstance(p.get("structure"), dict):  # keep sections and auto layout in step with the new cut
        structure.finish(p["structure"], p["words"], p["segments"])
        structure.auto_layout(p["segments"], p["structure"]["sections"], p["words"], p.get("broll"), **edit_types.layout_args(p))
        p["sfx"] = structure.auto_sfx(p, sfx_catalog(), (), project_voice(p), **edit_types.sfx_args(p))  # ponytail: a recut re-places sfx, hand edits to sfx are lost
    return render_needed


def clean_titles(ts):
    """titles patch -> stored list. x/y/animation/behind only kept when set; at most one behind title on screen at a
    time (a later overlapping one loses behind)."""
    import caption_track
    out = []
    for t in ts:
        if not isinstance(t, dict) or not str(t.get("text") or "").strip():
            continue
        x = {"at": float(t.get("at", 0)), "dur": float(t.get("dur", 3.0)), "text": str(t["text"]).strip()}
        for k in ("x", "y"):
            if render.num(t.get(k)):
                x[k] = render.num(t.get(k))
        if t.get("style") in render.TITLE_STYLES:
            x["style"] = t["style"]
            if render.num(t.get("scale"), 1.0) != 1.0:  # corner handle resize
                x["scale"] = round(min(4.0, max(0.3, render.num(t.get("scale"), 1.0))), 3)
            if render.num(t.get("rotation")) % 360:  # top handle tilt, degrees
                x["rotation"] = round(((render.num(t.get("rotation")) + 180) % 360) - 180, 1)
        if t.get("animation") in caption_track.ANIMATIONS and t["animation"] != "none":
            x["animation"] = t["animation"]
        if t.get("behind") and not any(o.get("behind") and o["at"] < x["at"] + x["dur"] and x["at"] < o["at"] + o["dur"] for o in out):
            x["behind"] = True
        out.append(x)
    return out


def clean_markers(ms):
    """[{at, text}] sorted by time; anything without a numeric at is dropped."""
    out = []
    for m in ms:
        try:
            out.append({"at": round(max(0.0, float(m["at"])), 3), "text": str(m.get("text") or "")[:200]})
        except (TypeError, ValueError, KeyError):
            pass
    return sorted(out, key=lambda m: m["at"])


def clean_note(n):
    """A pinned review note from the client, or None if it is not one."""
    if not isinstance(n, dict) or not str(n.get("text") or "").strip() or n.get("track") not in chat.NOTE_TRACKS:
        return None
    try:
        at = round(max(0.0, float(n.get("at", 0))), 3)
    except (TypeError, ValueError):
        return None
    return {"id": str(n.get("id") or uuid.uuid4().hex[:8])[:32], "at": at, "track": n["track"], "text": str(n["text"]).strip(),
            "status": "done" if n.get("status") == "done" else "open", "reply": str(n.get("reply") or ""),
            "version": n.get("version") if isinstance(n.get("version"), int) else None}


def apply_notes(pid, patch, replies):
    """Apply claude's one patch for all open notes, mark each answered note done with its reply and the new
    render version, then re-render once. Notes claude skipped stay open."""
    flag = {}

    def fn(p):
        flag["render"] = isinstance(patch, dict) and edit(p, {k: v for k, v in patch.items() if k != "notes"}, "notes")
        # ponytail: version is the next render's number, off by one if another render is already queued
        v = (p.get("render") or {}).get("version", 0) + (1 if flag["render"] else 0)
        for n in p.get("notes") or []:
            r = str((replies or {}).get(n["id"]) or "").strip() if n["status"] == "open" else ""
            if r:
                n.update(status="done", reply=r, version=v)
    p = update(pid, fn)
    return request_render(pid) if flag["render"] else p


# ---------- hook variants ----------

def detect_variants(words):
    """Hook attempts at the start of the take, scored. [] when the take has one hook."""
    ranges = cuts.hook_candidates(words)
    if len(ranges) < 2:
        return []
    out = []
    for k, (a, b) in enumerate(ranges):
        ws = [w for w in words[a:b + 1] if w.get("reason") != "filler"]
        text = " ".join(w["w"] for w in ws)
        out.append({"id": f"v{k + 1}", "label": " ".join(text.split()[:5]) + ("..." if len(text.split()) > 5 else ""),
                    "text": text, "hook_words": [a, b], "seconds": round(ws[-1]["e"] - ws[0]["s"], 2),
                    "score": None, "pattern": None, "note": "", "render": {"url": None, "version": None}})
    llm = {}
    if chat.enabled():
        try:
            llm = {x.get("id"): x for x in chat.ask(chat.hooks_prompt(out)).get("scores") or [] if isinstance(x, dict)}
        except Exception as e:
            print("hook scoring failed, heuristic only:", e)
    for v in out:
        x = llm.get(v["id"]) or {}
        try:
            v.update(score=max(0, min(10, int(x["score"]))), pattern=None if str(x.get("pattern") or "none").lower() == "none" else str(x["pattern"]), note=str(x.get("note") or ""))
        except (KeyError, TypeError, ValueError):
            sec = {"kind": "hook", "text": v["text"], "e": v["seconds"]}
            v.update(score=structure.heuristic_score([sec], [])["hook"], pattern=None, note="heuristic score, claude was not used")
    return out


def hook_edit(p, vid):
    """Fields that swap p's main hook for variant vid with the body untouched: words, segments (looks carried over by
    source time), output-time sfx/broll/titles shifted by the hook length change, structure and hook text. None if unknown."""
    vs = p.get("variants") or []
    v = next((x for x in vs if x["id"] == vid), None)
    if v is None:
        return None
    old = p["segments"]
    words = cuts.set_hook([dict(w) for w in p["words"]], [x["hook_words"] for x in vs], v["hook_words"])
    segs = cuts.build_segments(words)
    for g in segs:
        mid = (g["s"] + g["e"]) / 2
        src = next((o for o in old if o["s"] <= mid <= o["e"]), old[0] if old else {})
        g.update({k: src[k] for k in ("zoom", "layout", "title") if k in src})

    def hook_end(ws, sg):
        last = [w for w in ws if w["kept"] and any(w["i"] in range(x["hook_words"][0], x["hook_words"][1] + 1) for x in vs)]
        return (cuts.to_out(last[-1]["e"], sg) or 0.0) if last else 0.0
    a, b = hook_end(p["words"], old), hook_end(words, segs)
    move = lambda t: round(float(t) + (b - a) if float(t) >= a - 0.05 else min(float(t), b), 3)
    st = json.loads(json.dumps(p.get("structure"))) if isinstance(p.get("structure"), dict) else None
    if st and st.get("sections"):
        sec = st["sections"][0]
        sec["i0"] = min(sec["i0"], *(x["hook_words"][0] for x in vs))
        sec["i1"] = max(sec["i1"], v["hook_words"][1])
        # the hook headline was written from the old hook's words, so it follows the swap
        old_head, sec["headline"] = sec.get("headline"), structure.headline_from(v["text"])
        for g in segs:
            if old_head and g.get("title") == old_head:
                g["title"] = sec["headline"]
        structure.finish(st, words, segs)
    return {"words": words, "segments": segs, "hook": v["text"].lower(), "structure": st,
            "sfx": [{**x, "at": move(x["at"])} for x in p.get("sfx") or []],
            "broll": [{**x, "at": move(x["at"])} for x in p.get("broll") or []],
            "titles": [{**x, "at": move(x["at"])} for x in p.get("titles") or []]}


def seg_look(cur, g):
    """Copy layout/title/clip transform from a segment patch onto cur. title "" clears it; a transform field set to its
    default (render.XFORM) is dropped, so untouched segments stay as they were."""
    if g.get("layout") in ("full", "split"):
        cur["layout"] = g["layout"]
    for k, v in render.xform({k: g[k] for k in render.XFORM if k in g}).items():
        if k in g:
            if v == render.XFORM[k]:
                cur.pop(k, None)
            else:
                cur[k] = v
    for k, v in render.color({k: g[k] for k in render.COLOR if k in g}).items():
        if k in g:
            if v == render.COLOR[k]:
                cur.pop(k, None)
            else:
                cur[k] = round(v, 3)
    if "effects" in g:  # [] or only unknown names drops the field
        fx = render.effects(g)
        cur.update(effects=fx) if fx else cur.pop("effects", None)
    for k in ("mute", "why"):  # mute: the clip's own sound off. why: the shot's job in a remix
        if k in g:
            cur.update({k: g[k]}) if g[k] else cur.pop(k, None)
    if "speed" in g:
        sp = cuts.speed(g)
        if sp == 1.0:
            cur.pop("speed", None)
        else:
            cur["speed"] = round(sp, 3)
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


def style_info(name):
    """{type, creators} from a sheet's `type:` and `creators:` lines (instagram handles, comma separated)."""
    t = style_sheets().get(name, "")
    one = lambda k: (re.search(rf"^{k}:\s*(.+)$", t, re.M) or [None, ""])[1].strip()
    return {"type": one("type"), "creators": [c.strip() for c in one("creators").split(",") if c.strip()]}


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
    refs = {t["slug"] for t in music_refs()}
    kind = lambda t: "song" if t["slug"] in refs or t.get("artist") or t.get("ig_search") else "stock"  # real song vs free stock bed
    v = lambda t: int((MUSIC / t["file"]).stat().st_mtime) if (MUSIC / t["file"]).exists() else 0
    out = [{**t, "kind": kind(t), "url": f"/media/music/{t['file']}?v={v(t)}"} for t in lib]
    return out + [{**t, "kind": "song", "url": None} for t in music_refs() if t["slug"] not in have]


def peaks(path: Path, n=48):
    """Mini waveform of an audio file: n bars 0..100 (peak per bucket, 2 kHz mono decode) plus duration, cached by mtime."""
    st = path.stat()
    cf = DATA / "cache" / "peaks" / f"{slugify(path.stem)}-{st.st_mtime_ns}-{n}.json"
    if cf.exists():
        return json.loads(cf.read_text())
    raw = subprocess.run([render.FFMPEG, "-v", "error", "-i", str(path), "-ac", "1", "-ar", "2000", "-f", "s16le", "-"],
                         capture_output=True, check=True).stdout
    a = numpy.abs(numpy.frombuffer(raw[: len(raw) // 2 * 2], dtype=numpy.int16).astype(numpy.int32))
    step = max(1, len(a) // n)
    bars = [int(a[i * step:(i + 1) * step].max(initial=0)) for i in range(n)]
    top = max(bars) or 1
    out = {"peaks": [round(b * 100 / top) for b in bars], "duration": round(len(a) / 2000, 2)}
    cf.parent.mkdir(parents=True, exist_ok=True)
    cf.write_text(json.dumps(out))
    return out


def stand_in_track(mood):
    """A playable library track to hear under a reference song (no file): same mood first, else any. None if the library is empty."""
    have = [t for t in music_library() if t.get("file") and (MUSIC / t["file"]).exists()]
    return next((t for t in have if t.get("mood") == mood), have[0] if have else None)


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
    """data/sfx/<category>/<name>.<ext>, sorted by category then name, with the measured role and lufs (sfx_catalog)."""
    out = []
    for cat in SFX_CATS:
        for f in sorted((SFX / cat).glob("*")):
            if f.is_file() and f.suffix.lower() in AUDIO_EXT and not f.name.startswith("."):
                out.append({"name": f.stem, "category": cat, "file": f"{cat}/{f.name}", "url": f"/media/sfx/{cat}/{f.name}?v={int(f.stat().st_mtime)}"})  # ?v busts the webview cache when a file is replaced
    cat = sfx_catalog(out)
    return [x | {k: cat[x["name"]][k] for k in ("role", "lufs", "dur", "peak")} for x in out]


ROLE_WORDS = (("riser", "riser"), ("whoosh", "whoosh"), ("swoosh", "whoosh"), ("flashback", "whoosh"), ("shutter", "ui"),
              ("click", "ui"), ("flash", "ui"), ("glitch", "ui"), ("pop", "ui"), ("impact", "impact"),
              ("boom", "impact"), ("hit", "impact"), ("ding", "reward"), ("register", "reward"), ("coin", "reward"))


def sfx_role(category, name):
    """whoosh | impact | riser | ui | reward | meme, from the folder then the file name."""
    if category in ("meme", "ui"):
        return category
    n = name.lower()
    for word, role in ROLE_WORDS:
        if word in n:
            return role
    return {"transition": "whoosh", "suspense": "riser", "reward": "reward", "money": "reward"}.get(category, "ui")


def momentary(path, pad=0.0):
    """EBU R128 momentary loudness (LUFS) every 100 ms. pad appends silence so a click shorter than the 400 ms window
    still gets measured."""
    af = (f"apad=pad_dur={pad},") if pad else ""
    r = subprocess.run([render.FFMPEG, "-nostats", "-v", "info", "-i", str(path), "-vn", "-af", f"{af}ebur128",
                        "-f", "null", "-"], capture_output=True, text=True, timeout=300)
    return [float(m) for m in re.findall(r"\bM:\s*(-?[\d.]+)", r.stderr) if float(m) > -70]


def _pcm(path, rate=48000):
    r = subprocess.run([render.FFMPEG, "-v", "error", "-i", str(path), "-ac", "1", "-ar", str(rate), "-f", "f32le", "-"],
                       capture_output=True, timeout=120)
    return numpy.frombuffer(r.stdout, numpy.float32)


_cat_lock = threading.Lock()


def sfx_catalog(items=None):
    """{name: {role, lufs, peak, dur}} for every sfx file. lufs = loudest momentary loudness of the hit, peak = seconds
    from the file start to its loudest sample (placement lands that one frame after the picture event). Measured at
    request time, cached in data/cache/sfx_catalog.json by (file, size, mtime), so replaced files are re-measured."""
    items = items if items is not None else [x for x in sfx_items()]
    cf = DATA / "cache" / "sfx_catalog.json"
    with _cat_lock:
        try:
            store = json.loads(cf.read_text()) if cf.exists() else {}
        except json.JSONDecodeError:
            store = {}
        todo = {}
        for x in items:
            f = SFX / x["file"]
            st = f.stat()
            todo[x["name"]] = (f"{x['file']}|{st.st_size}|{int(st.st_mtime)}", f, x)

        def measure(key, f, x):
            a = _pcm(f)
            m = momentary(f, 0.5)
            return key, {"role": sfx_role(x["category"], x["name"]), "lufs": round(max(m), 1) if m else None,
                         "peak": round(float(numpy.argmax(numpy.abs(a))) / 48000, 3) if a.size else 0.0,
                         "dur": round(a.size / 48000, 3)}
        miss = [v for v in todo.values() if v[0] not in store]
        if miss:
            with ThreadPoolExecutor(8) as ex:
                store.update(dict(ex.map(lambda v: measure(*v), miss)))
            cf.parent.mkdir(parents=True, exist_ok=True)
            tmp = cf.with_suffix(".tmp")
            tmp.write_text(json.dumps(store))
            tmp.replace(cf)
        out = {}
        for name, (key, _, _) in todo.items():
            out.setdefault(name, store[key])  # same name in two folders: the first one wins, like the render's lookup
        return out


MUSIC_UNDER = 16.0  # music.volume 0.25 puts the track this far under the voice before the duck (about 21 dB after it)


def integrated(path, ss=0.0, t=None):
    """Integrated loudness (LUFS) of a file (or its [ss, ss + t] section), cached in data/cache/lufs.json by
    (path, size, mtime, section). None if silent."""
    path = Path(path)
    st = path.stat()
    key, cf = f"{path.resolve()}|{st.st_size}|{int(st.st_mtime)}|{ss:.1f}|{t and round(t, 1)}", DATA / "cache" / "lufs.json"
    with _cat_lock:
        try:
            store = json.loads(cf.read_text()) if cf.exists() else {}
        except json.JSONDecodeError:
            store = {}
        if key in store:
            return store[key]
    sec = (["-ss", f"{ss:.3f}"] if ss else []) + (["-t", f"{t:.3f}"] if t else [])
    r = subprocess.run([render.FFMPEG, "-nostats", *sec, "-i", str(path), "-vn", "-af", "ebur128", "-f", "null", "-"],
                       capture_output=True, text=True, timeout=600)
    m = re.findall(r"I:\s+(-?[\d.]+) LUFS", r.stderr)
    v = float(m[-1]) if m and float(m[-1]) > -69 else None
    with _cat_lock:
        store = json.loads(cf.read_text()) if cf.exists() else {}
        store[key] = v
        cf.parent.mkdir(parents=True, exist_ok=True)
        cf.write_text(json.dumps(store))
    return v


def music_gain(src, music_file, start=0.0, dur=None):
    """dB on top of music.volume so a track sits at the same place under this voice whatever its mastering:
    at volume 0.25 the music is MUSIC_UNDER dB under the voice before ducking. Measures the section that plays
    (music.start for the reel's length; a quiet intro would otherwise get pushed up). 0 when either can't be measured."""
    try:
        v, m = integrated(src), integrated(music_file, start, dur) if music_file else None
    except (OSError, subprocess.TimeoutExpired):
        return 0.0
    if v is None or m is None:
        return 0.0
    return round(min(20.0, max(-20.0, v - MUSIC_UNDER - m - 20 * numpy.log10(0.25))), 2)


def voice_lufs(src):
    """The speaker's level: 95th percentile momentary loudness of the take (its loud spoken words), cached next to it."""
    src = Path(src)
    cf = src.with_name(src.name + ".loud.json")
    key = f"{src.stat().st_size}|{int(src.stat().st_mtime)}"
    try:
        c = json.loads(cf.read_text())
        if c.get("key") == key:
            return c["lufs"]
    except (OSError, json.JSONDecodeError, KeyError):
        pass
    m = momentary(src)
    v = round(float(numpy.percentile(m, 95)), 1) if m else None
    cf.write_text(json.dumps({"key": key, "lufs": v}))
    return v


def project_voice(p):
    try:
        return voice_lufs(pdir(p["id"]) / p["source"]["file"])
    except (KeyError, OSError, FileNotFoundError):
        return None


def broll_items():
    """Files in data/broll, plus what manifest.json knows about each (desc, usable window, licence, look frames)."""
    out, man = [], broll_fetch.meta(BROLL)
    for f in sorted(BROLL.rglob("*")):
        ext = f.suffix.lower()
        rel = f.relative_to(BROLL).as_posix()
        if f.is_file() and not any(x.startswith(".") for x in rel.split("/")) and (ext in VIDEO_EXT or ext in render.IMAGE_EXT):
            m = man.get(rel, {})
            out.append({"file": rel, "folder": f.parent.relative_to(BROLL).as_posix().replace(".", ""),
                        "kind": "image" if ext in render.IMAGE_EXT else "video", "url": f"/media/broll/{rel}",
                        "desc": m.get("desc") or "", "beat": m.get("beat") or "", "best_in": m.get("best_in"), "best_out": m.get("best_out"),
                        "licence": m.get("licence") or "", "frames": [f"/media/broll/{x}" for x in m.get("frames") or []],
                        "full_screen_ok": m.get("full_screen_ok", True)})
    return out


def meme_find(q, n=5):
    """Memes (b-roll files in the memes folder) ranked by how many words of q their file name, description or beat share."""
    want = tokens(q)
    hits = [(len(want & broll_tokens(b)), b) for b in broll_items() if b["folder"] == "memes"]
    return [b for s, b in sorted(hits, key=lambda h: -h[0]) if s][:n]


def broll_tokens(b):
    """What a keyword can match: the file name, the description, the beat."""
    return tokens(f"{b['file']} {b.get('desc') or ''} {b.get('beat') or ''}")


def tokens(s):
    return {t.rstrip("s") or t for t in re.split(r"[^a-z0-9]+", s.lower()) if len(t) > 2}


def heuristic_keywords(words):
    """No claude: per line, the first kept word that names something in the b-roll library."""
    items = broll_items()
    lib = set().union(*(broll_tokens(b) for b in items)) if items else set()
    out = []
    for line in cuts.lines(words):
        hit = next((w for w in line if tokens(w["w"]) & lib), None)
        if hit:
            out.append({"i": hit["i"], "word": cuts.norm(hit["w"])})
    return out


def auto_broll(keywords, words, segs):
    """Place matching b-roll at each keyword's output time, ~2s each, at most one per 2.5s and 3 a minute."""
    items = [(b, broll_tokens(b)) for b in broll_items()]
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
        if matches and at - last >= BROLL_GAP and at + 0.5 < total and sum(1 for x in placed if at - 60 < x["at"]) < BROLL_PER_MIN:
            pick = min(matches, key=lambda b: used.get(b["file"], 0))
            used[pick["file"]] = used.get(pick["file"], 0) + 1
            dur = min(BROLL_DUR, total - at)
            clip = {"file": pick["file"], "at": at}
            if pick["kind"] == "video" and pick.get("best_in") is not None:  # play the window someone marked as the good part
                clip["in"] = pick["best_in"]
                if pick.get("best_out") is not None:
                    dur = min(dur, pick["best_out"] - pick["best_in"])
            placed.append({**clip, "dur": round(dur, 2)})
            last = at
        recs.append({"at": at, "word": kw.get("word"), "matched": pick["file"] if pick else None})
    return placed, recs


# ---------- exports: own queue per project, one ffmpeg at a time, never blocks the render worker ----------

_exp_running, _exp_jobs = set(), {}  # pid with a live export worker; export id -> {"procs", "cancel"}


def queue_exports(pid, body):
    keys = body.get("presets") if isinstance(body.get("presets"), list) else []
    prs = [render.preset(k) for k in keys if isinstance(k, str)]
    if not prs or None in prs:
        raise ValueError(f"presets must be some of {', '.join(x[0] for x in render.PRESETS)}")
    fit = body.get("fit") if body.get("fit") in ("crop", "blur", "face") else None
    quality = body.get("quality") if body.get("quality") in render.QUALITIES else "balanced"
    fps = body.get("fps") if body.get("fps") in (24, 25, 30, 50, 60) else None
    stem = re.sub(r"[^\w.\- ]", "", Path(str(body.get("name") or "")).stem).strip(". ")[:80] or None
    rng = body.get("range")
    if rng is not None:
        try:
            rng = {"s": max(0.0, float(rng["s"])), "e": float(rng["e"])}
        except (TypeError, KeyError, ValueError):
            raise ValueError("range must be {s, e} in output seconds")
        if rng["e"] - rng["s"] < 0.1:
            raise ValueError("range is empty")
    import fsapi
    try:
        out_dir = str(fsapi.inside_home(body.get("dir") or EXPORT_DIR))
    except PermissionError as e:
        raise ValueError(f"dir: {e}")

    def fn(p):
        if p["status"] == "processing" or not (p.get("render") or {}).get("url") or not (pdir(pid) / "out.mp4").exists():
            raise RuntimeError("no render to export yet")
        seq = next((x for x in p["sequences"] if x["id"] == p["active_sequence"]), {})
        for pr in prs:  # newest on top, the worker takes the oldest queued first
            p["exports"].insert(0, {
                "id": uuid.uuid4().hex[:6], "preset": pr["key"], "label": pr["label"], "status": "queued", "progress": 0.0,
                "url": None, "file": None, "path": None, "size_bytes": 0, "seconds": 0.0, "error": None, "created": now(),
                "version": p["render"]["version"],
                "settings": {"fit": (fit or pr["fit"]) if pr["fit"] else None, "quality": quality, "fps": fps or 30,
                             "range": rng, "w": pr["w"], "h": pr["h"], "codec": pr["codec"], "dir": out_dir,
                             "name": stem and (stem if len(prs) == 1 else f"{stem}-{pr['key']}"),
                             "sequence": {"id": seq.get("id"), "name": seq.get("name")}}})
    p = update(pid, fn)
    start_exports(pid)
    return p


def start_exports(pid):
    with _jobs_lock:
        if pid in _exp_running:
            return
        _exp_running.add(pid)
    threading.Thread(target=_export_worker, args=(pid,), daemon=True).start()


def resume_exports():
    """On startup: exports cut off by a restart go back in the queue."""
    for d in PROJECTS.iterdir():
        try:
            p = load(d.name)
        except Exception:
            continue
        if any(x["status"] in ("queued", "running") for x in p["exports"]):
            update(d.name, lambda p: [x.update(status="queued", progress=0.0) for x in p["exports"] if x["status"] == "running"])
            start_exports(d.name)


def _export_worker(pid):
    while True:
        with _jobs_lock:
            try:
                e = next((x for x in reversed(load(pid)["exports"]) if x["status"] == "queued"), None)
            except FileNotFoundError:
                e = None
            if e is None:
                _exp_running.discard(pid)
                return
        try:
            run_export(pid, e)
        except FileNotFoundError:
            pass
        except Exception as ex:
            traceback.print_exc()
            set_export(pid, e["id"], status="error", error=str(ex)[-500:], progress=0.0, file=None)


def set_export(pid, eid, **kw):
    """Update one export record. False if it is gone (deleted mid-run)."""
    hit = {}

    def fn(p):
        x = next((x for x in p["exports"] if x["id"] == eid), None)
        if x:
            x.update(kw)
            hit["ok"] = True
    update(pid, fn)
    return bool(hit)


def run_export(pid, e):
    d, st = pdir(pid), e["settings"]
    p = load(pid)
    if p.get("final_key") != edl_key(edl(p)) or not (d / "final.mp4").exists():
        run_render(pid, bake=True)  # captions and titles only get burned in for the export
        p = load(pid)
    master = d / "final.mp4"
    pr = render.preset(e["preset"])
    slug = slugify(p.get("name") or "reel") or "reel"
    name = f"{st['name']}.{pr['ext']}" if st.get("name") else f"{slug}-{pr['key']}-v{(p.get('render') or {}).get('version', 0)}.{pr['ext']}"
    (d / "exports").mkdir(exist_ok=True)
    clean = name  # what the user sees in their folder, the project copy below may need an id to stay unique
    if (d / "exports" / name).exists():
        name = name.replace(f".{pr['ext']}", f"-{e['id']}.{pr['ext']}")
    out = d / "exports" / name
    # snapshot the master so a render finishing mid-export can't swap it under us
    src = d / "exports" / f".master-{e['id']}.mp4"
    src.unlink(missing_ok=True)
    os.link(master, src)
    job = _exp_jobs[e["id"]] = {"procs": [], "cancel": False}
    if not set_export(pid, e["id"], status="running", version=p["render"]["version"], file=name):
        src.unlink(missing_ok=True)
        return
    t0 = time.time()
    rng = (st["range"]["s"], st["range"]["e"]) if st.get("range") else None
    dur = (min(rng[1], p_dur(src)) - rng[0]) if rng else p_dur(src)
    try:
        render.run_ffmpeg(render.export_args(src, out, pr, st.get("fit"), st.get("quality", "balanced"),
                                             st.get("fps") if st.get("fps") != render.seq_settings(p)["fps"] else None, rng, p["render"].get("faces"),
                                             (render.seq_settings(p)["w"], render.seq_settings(p)["h"])),
                          dur, lambda f: set_export(pid, e["id"], progress=round(f, 3)), job)
    except render.Cancelled:
        out.unlink(missing_ok=True)
        set_export(pid, e["id"], status="cancelled", progress=0.0, file=None)
        return
    except Exception:
        out.unlink(missing_ok=True)
        raise
    finally:
        src.unlink(missing_ok=True)
        _exp_jobs.pop(e["id"], None)
    dest = deliver(out, st.get("dir"), clean)
    if not set_export(pid, e["id"], status="done", progress=1.0, url=f"/media/{pid}/exports/{name}", path=dest and str(dest),
                      size_bytes=out.stat().st_size, seconds=round(time.time() - t0, 1)):
        out.unlink(missing_ok=True)  # deleted while it ran


def deliver(out, d, name):
    """Put the finished export into settings.dir too under its clean name (hard link, copy across volumes); a file already
    there with that name is replaced, so re-exporting day42 gives day42.mp4 again, not day42-2f570f.mp4. None when there is
    no dir or it can't be written; the copy in the project stays either way. ponytail: delete keeps this copy, it is the user's file."""
    if not d:
        return None
    try:
        dest = Path(d) / name
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.unlink(missing_ok=True)
        try:
            os.link(out, dest)
        except OSError:
            shutil.copy2(out, dest)
        return dest
    except OSError as ex:
        print("export copy to dir failed:", ex)
        return None


def p_dur(f):
    r = subprocess.run([render.FFPROBE, "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(f)],
                       capture_output=True, text=True)
    try:
        return float(r.stdout.strip())
    except ValueError:
        return 1.0


def cancel_export(pid, eid, delete=False):
    """Kill a running export (a queued one just never starts). delete also drops the file and the record."""
    job = _exp_jobs.get(eid)
    rec = {}

    def fn(p):
        x = next((x for x in p["exports"] if x["id"] == eid), None)
        if x is None:
            raise KeyError(eid)
        rec.update(x)
        if delete:
            p["exports"].remove(x)
        elif x["status"] in ("queued", "running"):
            x.update(status="cancelled", progress=0.0)
    p = update(pid, fn)
    if job:
        job["cancel"] = True
        for proc in list(job["procs"]):
            proc.kill()
    if delete and rec.get("file"):
        (pdir(pid) / "exports" / rec["file"]).unlink(missing_ok=True)
    return p


def export_file(pid, eid):
    x = next((x for x in load(pid)["exports"] if x["id"] == eid), None)
    if x is None:
        raise KeyError(eid)
    f = pdir(pid) / "exports" / (x.get("file") or "")
    if x.get("path") and Path(x["path"]).is_file():
        f = Path(x["path"])
    if x["status"] != "done" or not f.is_file():
        raise FileNotFoundError(eid)
    return f


def caption_file(p, fmt):
    """SRT or VTT caption cues in output time, the same cues the render burns in."""
    cap = p.get("captions") or {}
    lower = (render.CAPTION_STYLES.get(cap.get("style")) or {}).get("lower")

    def ts(t):
        ms = round(t * 1000)
        return f"{ms // 3600000:02d}:{ms // 60000 % 60:02d}:{ms // 1000 % 60:02d}{',' if fmt == 'srt' else '.'}{ms % 1000:03d}"
    out = ["WEBVTT", ""] if fmt == "vtt" else []
    for k, (text, a, b) in enumerate(cuts.cues(p["words"], p["segments"], int(cap.get("max_words", 3)))):
        out += ([str(k + 1)] if fmt == "srt" else []) + [f"{ts(a)} --> {ts(b)}", text.lower() if lower else text, ""]
    return "\n".join(out)


# ---------- sequences: alternate cuts of the same take. top-level EDL = the active one ----------

EDL = ("words", "segments", "titles", "captions", "music", "sfx", "broll", "cover", "hook", "style_sheet", "structure",
       "approved_variant", "audio", "edit_type", "sequence_settings", "hidden", "remix")


def edl(p):
    return json.loads(json.dumps({k: p[k] for k in EDL if k in p}))


def set_edl(p, snap):
    for k in EDL:
        if k in snap:
            p[k] = snap[k]
        else:
            p.pop(k, None)


def _link(src, dst):
    """dst becomes src's content (hard link, copy across devices), swapped in atomically."""
    if dst.exists() and os.path.samefile(src, dst):  # rename between two links of one file is a no-op
        return
    tmp = dst.with_name(f".{dst.name}.{uuid.uuid4().hex[:6]}.tmp")
    try:
        os.link(src, tmp)
    except OSError:
        shutil.copyfile(src, tmp)
    os.replace(tmp, dst)


def _stash(p):
    """Save the active sequence's EDL + render into sequences/<sid>.json/.mp4."""
    d = pdir(p["id"]) / "sequences"
    d.mkdir(exist_ok=True)
    sid = p["active_sequence"]
    (d / f"{sid}.json").write_text(json.dumps({**edl(p), "render": p["render"]}))
    if (pdir(p["id"]) / "out.mp4").exists():
        _link(pdir(p["id"]) / "out.mp4", d / f"{sid}.mp4")
    for s in p["sequences"]:
        if s["id"] == sid:
            s["updated"] = now()


def _unstash(p, sid, snap):
    """Make sid active from its snapshot. Returns True if it has no render file and needs one."""
    d = pdir(p["id"])
    set_edl(p, snap)
    (d / "sequences" / f"{sid}.json").unlink(missing_ok=True)
    f = d / "sequences" / f"{sid}.mp4"
    need = not f.exists()
    if not need:
        _link(f, d / "out.mp4")
        f.unlink()
        p["render"] = snap["render"]
    p["active_sequence"] = sid
    (d / "history.json").unlink(missing_ok=True)  # history is per sequence
    p.update(can_undo=False, can_redo=False, undo_label=None)
    return need


def _busy(p):
    if p["status"] in ("processing", "rendering"):
        raise RuntimeError("wait for the render to finish")


def snapshot(p, sid):
    if sid == p["active_sequence"]:
        return {**edl(p), "render": p["render"]}
    f = pdir(p["id"]) / "sequences" / f"{sid}.json"
    if not any(s["id"] == sid for s in p["sequences"]) or not f.exists():
        raise KeyError(sid)
    return json.loads(f.read_text())


def new_sequence(pid, name=None, src=None):
    flag = {}

    def fn(p):
        _busy(p)
        frm = src or p["active_sequence"]
        snap = snapshot(p, frm)
        n = max(int(s["id"][1:]) for s in p["sequences"]) + 1
        sid = f"s{n}"
        mp4 = pdir(pid) / ("out.mp4" if frm == p["active_sequence"] else f"sequences/{frm}.mp4")
        _stash(p)
        (pdir(pid) / "sequences" / f"{sid}.json").write_text(json.dumps(snap))
        if mp4.exists():
            _link(mp4, pdir(pid) / "sequences" / f"{sid}.mp4")
        p["sequences"].append({"id": sid, "name": str(name or "").strip()[:60] or f"Sequence {n:02d}", "created": now(), "updated": now()})
        flag["render"] = _unstash(p, sid, snap)
    p = update(pid, fn)
    return after_switch(pid, p, flag["render"])


def activate_sequence(pid, sid):
    flag = {"render": False}

    def fn(p):
        if sid == p["active_sequence"]:
            return
        _busy(p)
        snap = snapshot(p, sid)
        _stash(p)
        flag["render"] = _unstash(p, sid, snap)
    p = update(pid, fn)
    return after_switch(pid, p, flag["render"])


def after_switch(pid, p, need_render):
    if need_render:
        return request_render(pid)
    d = pdir(pid)  # cover.jpg is shared: remake it for this sequence (skipped when it already matches)
    if (d / p["source"]["file"]).exists() and p.get("segments"):
        src_t = cuts.to_src(float(p["cover"].get("at", 1.2)), p["segments"])
        render.make_cover(d / p["source"]["file"], src_t, p["cover"].get("title") or p.get("hook", ""), d / "cover.jpg", render.clip_box(p, src_t))
    return p


def rename_sequence(pid, sid, name):
    def fn(p):
        s = next((s for s in p["sequences"] if s["id"] == sid), None)
        if s is None:
            raise KeyError(sid)
        s.update(name=name, updated=now())
    return update(pid, fn)


def delete_sequence(pid, sid):
    p = load(pid)
    if not any(s["id"] == sid for s in p["sequences"]):
        raise KeyError(sid)
    if len(p["sequences"]) < 2:
        raise ValueError("can't delete the last sequence")
    if sid == p["active_sequence"]:
        p = activate_sequence(pid, next(s["id"] for s in p["sequences"] if s["id"] != sid))

    def fn(p):
        p["sequences"] = [s for s in p["sequences"] if s["id"] != sid]
        for ext in ("json", "mp4"):
            (pdir(pid) / "sequences" / f"{sid}.{ext}").unlink(missing_ok=True)
    return update(pid, fn)


# ---------- shorts: standalone clips of a long take, each made into its own sequence ----------

def _unshort(words):
    """Words with an earlier short's 'outside short' cuts undone, so a new short can reach past the old range."""
    return [dict(w, kept=True, reason=None) if w.get("reason") == "outside short" else w for w in words]


def find_shorts(pid):
    """Claude picks candidates (shorts.py) from the active sequence's take, stored on p.shorts. Not an EDL edit."""
    words = [w for w in _unshort(load(pid)["words"]) if w["kept"]]
    if not words:
        raise ValueError("no transcript yet")
    found = shorts.find_shorts(words)
    return update(pid, lambda p: p.update(shorts=found))


def short_to_sequence(pid, i):
    """New sequence (a copy of the active one) cut down to candidate i, then re-rendered. Undo in it goes back to the copy."""
    cands = load(pid).get("shorts") or []
    if not 0 <= i < len(cands):
        raise KeyError(i)
    c = cands[i]
    new_sequence(pid, c["title"][:60] or None)

    def fn(p):
        ed = shorts.apply_short({**p, "words": _unshort(p["words"])}, c)
        edit(p, {"words": ed["words"], "hook": ed["hook"], **({"cover": {"title": c["title"].lower()}} if c["title"] else {})}, "short")
    update(pid, fn)
    return request_render(pid)


# ---------- undo / redo: EDL snapshots per sequence in history.json ----------

UNDO_CAP = 50
LABELS = {"approved_variant": "hook pick", "words": "cut words", "segments": "layout", "titles": "titles",
          "captions": "captions", "style_sheet": "style", "music": "music", "sfx": "sound effects", "broll": "b-roll",
          "cover": "cover", "hook": "hook", "structure": "structure", "audio": "clean voice",
          "edit_type": "edit type", "sequence_settings": "sequence settings", "hidden": "track visibility", "remix": "remix"}


def history(p):
    f = pdir(p["id"]) / "history.json"
    return json.loads(f.read_text()) if f.exists() else {"undo": [], "redo": []}


def save_history(p, h):
    h["undo"] = h["undo"][-UNDO_CAP:]
    for x in h["undo"]:  # when the step happened, for the versions list
        x.setdefault("at", time.time())
    (pdir(p["id"]) / "history.json").write_text(json.dumps(h))
    p.update(can_undo=bool(h["undo"]), can_redo=bool(h["redo"]), undo_label=h["undo"][-1]["label"] if h["undo"] else None)


def edit(p, patch, label=None):
    """apply_patch plus an undo step when the EDL changed. label defaults to the first field that changed."""
    before = edl(p)
    need = apply_patch(p, patch)
    after = edl(p)
    if after != before:
        h = history(p)
        h["undo"].append({"label": label or next(LABELS[k] for k in LABELS if before.get(k) != after.get(k)), "edl": before})
        h["redo"] = []
        save_history(p, h)
    plain_sfx = lambda e: [x for x in e.get("sfx") or [] if not x.get("pair")]
    changed = {k for k in after if after.get(k) != before.get(k)}
    if need and changed and changed <= {"captions", "titles", "sfx"} and plain_sfx(before) == plain_sfx(after):
        return False  # captions and titles are drawn live in the editor and only burned in for export
    if need and after != before and moved_only(before, after):  # the player shows it live (css), export renders it
        r = p.setdefault("render", {})
        r.setdefault("baked", [{k: g.get(k, render.XFORM[k]) for k in LIVE_KEYS} for g in before["segments"]])
        r.setdefault("cap_baked", {k: (before.get("captions") or {}).get(k, d) for k, d in (("position", 0.7), ("scale", 1.0))})
        p["render_stale"] = True
        return False
    return need and after != before  # a patch that changes nothing (a click on a clip, a field re-set) never re-renders


LIVE_KEYS = ("x", "y", "scale", "rotation", "opacity")  # clip transform fields the player can preview as css


def moved_only(before, after):
    """True when the only change is clip position/scale/rotation/opacity on the same segments (no render needed to see it)."""
    plain = lambda e: all(t.get("style") == "plain" for t in e.get("titles") or [])  # drawn live by the player
    def strip(e):
        e = {**e, "segments": [{k: v for k, v in g.items() if k not in LIVE_KEYS} for g in e.get("segments") or []],
             "captions": None}  # captions are drawn live by the editor and only burned in for export (run_render bake)
        return {k: v for k, v in e.items() if k != "titles"} if plain(before) and plain(after) else e
    return len(before.get("segments") or []) == len(after.get("segments") or []) and strip(before) == strip(after)


def reset_stuck():
    """Server start: no job survives a restart, so a project left processing/rendering would spin forever with an
    uncancellable bar. Back to ready if a render exists, else an error with a retry. Also kills ffmpeg left orphaned by
    the last server (ponytail: matched by the projects path in its args, a tracked pid file if that ever misfires)."""
    subprocess.run(["pkill", "-9", "-f", f"ffmpeg.*{PROJECTS}/"], check=False)
    for f in PROJECTS.glob("*/project.json"):
        try:
            if json.loads(f.read_text()).get("status") not in ("processing", "rendering"):
                continue
            ok = (f.parent / "out.mp4").exists()
            update(f.parent.name, lambda p: p.update(status="ready" if ok else "error", render_progress=None,
                                                     error=None if ok else "Stopped when cutroom closed, try again"))
        except Exception:
            traceback.print_exc()


def set_edit_type(pid, t):
    """Re-apply an edit type's recipe (captions, headlines, punch ins, sfx, music) as one undo step, then re-render."""
    if t not in edit_types.RECIPES:
        raise ValueError(f"type must be one of {', '.join(edit_types.TYPES)}")
    cat, lib = sfx_catalog(), music_library()

    def fn(p):
        if p["status"] == "processing":
            raise RuntimeError("project is still processing")
        before = edl(p)
        p["edit_type"] = {"type": t, "source": "user"}
        edit_types.apply(p, cat, project_voice(p), lib)
        h = history(p)
        h["undo"].append({"label": "edit type", "edl": before})
        h["redo"] = []
        save_history(p, h)
    update(pid, fn)
    return request_render(pid)


BIG = {"auto edit", "style", "edit type", "short"}  # undo steps that change the whole reel, listed as versions


def versions(p):
    """The reel after each big edit, oldest first, plus where it started. Each: {i, label, at, current}.
    i indexes the undo stack; the state after step i is the next step's snapshot (or now)."""
    u = history(p)["undo"]
    big = lambda x: x["label"] in BIG or x["label"].startswith("auto ")
    out = [{"i": -1, "label": "start", "at": u[0].get("at")}] if u else []
    out += [{"i": k, "label": x["label"] + (f": {edl_after(p, u, k).get('style_sheet')}" if x["label"] == "style" else ""), "at": x.get("at")}
            for k, x in enumerate(u) if big(x)]
    for v in out:
        e = edl_after(p, u, v["i"])
        v["current"] = e == edl(p)
        f = pdir(p["id"]) / "renders" / f"{edl_key(e)}.mp4"
        v["preview"] = f"/media/{p['id']}/renders/{f.name}" if f.exists() else None
    return out


def edl_after(p, u, k):
    return u[k + 1]["edl"] if k + 1 < len(u) else edl(p) if k >= 0 else u[0]["edl"]


def edl_key(e):
    return hashlib.sha1(json.dumps(e, sort_keys=True).encode()).hexdigest()[:12]


def keep_render(d, e):
    """A hard link of out.mp4 per EDL (no extra disk), so versions preview and switch back without re-rendering.
    ponytail: never pruned, a re-render replaces out.mp4 so old links keep their own bytes; prune if disk matters."""
    (d / "renders").mkdir(exist_ok=True)
    f = d / "renders" / f"{edl_key(e)}.mp4"
    f.unlink(missing_ok=True)
    os.link(d / "out.mp4", f)


def restore_version(pid, k):
    """Go back to the reel as it was after undo step k (-1 = start). Itself one undo step, so nothing is lost."""
    def fn(p):
        u = history(p)["undo"]
        if not -1 <= k < len(u):
            raise LookupError("no such version")
        before = edl(p)
        set_edl(p, edl_after(p, u, k))
        h = history(p)
        h["undo"].append({"label": "restore version", "edl": before})
        h["redo"] = []
        save_history(p, h)
    p = update(pid, fn)
    d = pdir(pid)
    f = d / "renders" / f"{edl_key(edl(p))}.mp4"
    if not f.exists():
        return request_render(pid)
    shutil.copyfile(f, d / "out.tmp.mp4")  # a copy, so the next render's os.replace never touches the kept link
    os.replace(d / "out.tmp.mp4", d / "out.mp4")
    def fn2(p):
        v = max((p.get("render") or {}).get("version", 0), p.get("last_version", 0)) + 1
        p["render"] = {**(p.get("render") or {}), "url": f"/media/{pid}/out.mp4?v={v}", "version": v}
        p["last_version"], p["render_stale"] = v, False
    return update(pid, fn2)


def undo(pid, redo=False):
    a, b = ("redo", "undo") if redo else ("undo", "redo")

    def fn(p):
        h = history(p)
        if not h[a]:
            raise LookupError(f"nothing to {a}")
        step = h[a].pop()
        before = edl(p)
        h[b].append({"label": step["label"], "edl": before})
        set_edl(p, step["edl"])
        save_history(p, h)
        live[0] = moved_only(before, edl(p))
        if live[0]:  # a move/scale/tilt or caption step: the player shows it live, export renders it (same as edit())
            p.setdefault("render", {}).setdefault("baked", [{k: g.get(k, render.XFORM[k]) for k in LIVE_KEYS} for g in before["segments"]])
            p["render"].setdefault("cap_baked", {k: (before.get("captions") or {}).get(k, d) for k, d in (("position", 0.7), ("scale", 1.0))})
            p["render_stale"] = True
    live = [False]
    p = update(pid, fn)
    return p if live[0] else request_render(pid)
