"""cutroom api. Run: cd server && uv run uvicorn app:app --port 8787"""
import re
import shutil
import subprocess
import tempfile
import threading
from pathlib import Path

from fastapi import FastAPI, File, Form, HTTPException, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import FileResponse, PlainTextResponse
from fastapi.staticfiles import StaticFiles

import broll_fetch
import browser
import chat
import face
import fsapi
import pipeline as pl
import remix
import render
import sfx_seed
import study

app = FastAPI(title="cutroom")
app.add_middleware(CORSMiddleware, allow_origin_regex=r"https?://(localhost|127\.0\.0\.1)(:\d+)?",
                   allow_methods=["*"], allow_headers=["*"])
DIST = pl.ROOT / "web" / "dist"
if not pl.sfx_items():  # empty sfx folder: synthesize the license-free starter set
    try:
        sfx_seed.seed()
    except Exception as e:
        print("sfx seed failed:", e)
pl.reset_stuck()
pl.resume_exports()
threading.Thread(target=face.warm, daemon=True).start()  # compile the face detector before the first render needs it


def get(pid):
    try:
        return pl.load(pid)
    except FileNotFoundError:
        raise HTTPException(404, "project not found")


def safe_name(name):
    name = re.sub(r"[^\w.\- ]", "", Path(name or "").name).strip(". ")
    if not name:
        raise HTTPException(400, "bad file name")
    return name


@app.get("/api/projects")
def list_projects():
    out = []
    for d in sorted(pl.PROJECTS.iterdir(), reverse=True):
        try:
            p = pl.load(d.name)
        except Exception:
            continue
        v = p["render"].get("version", 0)
        cover = f"/media/{p['id']}/cover.jpg?v={v}" if (d / "cover.jpg").exists() else None
        out.append({k: p[k] for k in ("id", "name", "status", "created", "render")} | {"cover_url": cover})
    return sorted(out, key=lambda x: x["created"], reverse=True)


@app.post("/api/projects")
async def create_project(request: Request):
    """multipart upload (`file`), or JSON {"path": "<local file inside home>"} read in place (cloud files are copied).
    JSON {"paths": [...], "prompt", "refs"} makes ONE reel out of several clips and photos (server/remix.py)."""
    if request.headers.get("content-type", "").startswith("application/json"):
        body = await request.json()
        if isinstance(body.get("paths"), list):
            return create_remix(body)
        return create_from_path(body.get("path"), body.get("name"), body.get("script_slug"), body.get("settings"))
    form = await request.form()
    up = form.get("file")
    if not up or not hasattr(up, "filename"):
        raise HTTPException(400, "file or path required")
    ext = Path(up.filename or "").suffix.lower() or ".mp4"
    if not re.fullmatch(r"\.\w{1,5}", ext):
        raise HTTPException(400, "bad file extension")
    p = new_project(form.get("name") or Path(up.filename or "").stem, ext, form.get("script_slug"))
    with open(pl.pdir(p["id"]) / f"raw{ext}", "wb") as f:
        shutil.copyfileobj(up.file, f)
    return start_project(p)


def clip_paths(paths):
    """Request paths -> resolved clip files. 403 outside home, 400 for anything that isn't a video or photo."""
    out = []
    for x in paths:
        try:
            f = fsapi.inside_home(str(x))
        except PermissionError as e:
            raise HTTPException(403, str(e))
        if not f.is_file() or f.suffix.lower() not in {*pl.VIDEO_EXT, *remix.IMAGE_EXT}:
            raise HTTPException(400, f"{f.name} isn't a video or photo")
        out.append(str(f))
    if not out or len(out) > remix.MAX_CLIPS:
        raise HTTPException(400, f"pick 1 to {remix.MAX_CLIPS} clips")
    return list(dict.fromkeys(out))


def known_refs(refs):
    ids = {s["id"] for s in study.list_studies()}
    if not isinstance(refs, list) or any(r not in ids for r in refs):
        raise HTTPException(400, "unknown reference")
    return refs[:remix.MAX_REFS]


def create_remix(body):
    paths, refs = clip_paths(body["paths"]), known_refs(body.get("refs") or [])
    p = new_project(str(body.get("name") or "").strip() or Path(paths[0]).stem.lower(), ".mp4", None, body.get("settings"))
    pl.update(p["id"], lambda p: p.update(refs=refs, status="idle"))
    return remix.start(p["id"], str(body.get("prompt") or "").strip() or remix.DEFAULT_ASK, paths)


@app.post("/api/projects/{pid}/clips")
def add_clips(pid: str, body: dict):
    """Add clips to a project: {"paths": [...], "prompt"?}. They join the footage, then the prompt runs."""
    get(pid)
    paths = clip_paths(body.get("paths") or [])
    return call(remix.start, pid, str(body.get("prompt") or "").strip() or "I added new clips. Work the best of them into the edit.", paths)


def new_project(name, ext, script_slug, settings=None):
    if script_slug:
        try:
            pl.load_script(script_slug)
        except FileNotFoundError:
            raise HTTPException(400, "unknown script_slug")
    p = pl.new_project(name, ext)
    return pl.update(p["id"], lambda p: (p.update(script_slug=script_slug) if script_slug else None, pl.import_settings(p, settings)))


def start_project(p):
    p = pl.set_step(p["id"], "copy")
    pl.submit(p["id"], "full")
    return p


def create_from_path(path, name=None, script_slug=None, settings=None):
    try:
        src = fsapi.inside_home(path) if path else None
    except PermissionError as e:
        raise HTTPException(403, str(e))
    if not src or not src.is_file():
        raise HTTPException(400, "path must be a file inside your home folder")
    if src.suffix.lower() not in pl.VIDEO_EXT:
        raise HTTPException(400, "video files only (mp4, mov, m4v, webm, mkv)")
    p = new_project(name or src.stem, src.suffix.lower(), script_slug, settings)
    raw = pl.pdir(p["id"]) / f"raw{src.suffix.lower()}"
    cloud = fsapi.HOME / "Library" / "CloudStorage"
    if cloud not in src.parents:  # local file: read in place, the project holds a symlink (delete removes only the link)
        raw.symlink_to(src)
        return start_project(p)
    p = pl.set_step(p["id"], "copy")  # cloud files can be evicted, so copy them, off the request thread

    def copy():
        try:
            shutil.copyfile(src, raw)
            pl.submit(p["id"], "full")
        except Exception as e:
            pl.update(p["id"], lambda p: p.update(status="error", error=f"copy failed: {e}"))
    threading.Thread(target=copy, daemon=True).start()
    return p


# ---------- import page: local file browser (server/fsapi.py) ----------

@app.get("/api/fs/places")
def fs_places():
    return fsapi.places()


@app.get("/api/fs/list")
def fs_list(path: str = None):
    try:
        return fsapi.listing(path)
    except PermissionError as e:
        raise HTTPException(403, str(e))
    except (FileNotFoundError, NotADirectoryError):
        raise HTTPException(404, "folder not found")


@app.get("/api/fs/thumb")
def fs_thumb(path: str):
    try:
        return FileResponse(fsapi.thumb(path), media_type="image/jpeg", headers={"Cache-Control": "max-age=86400"})
    except PermissionError as e:
        raise HTTPException(403, str(e))
    except (FileNotFoundError, subprocess.TimeoutExpired):
        raise HTTPException(404, "no thumbnail")


@app.get("/api/projects/{pid}")
def project(pid: str):
    return get(pid)


@app.delete("/api/projects/{pid}")
def delete_project(pid: str):
    get(pid)
    shutil.rmtree(pl.pdir(pid), ignore_errors=True)
    return {"ok": True}


@app.patch("/api/projects/{pid}")
def patch_project(pid: str, patch: dict):
    get(pid)
    flag = {}
    p = pl.update(pid, lambda p: flag.update(render=pl.edit(p, patch)))
    return pl.request_render(pid) if flag["render"] else p


def _look_away(out):
    import face
    try:
        return face.look_away(out, 0, min(face_len(out), 180)) if out.exists() and not out.is_symlink() else None
    except Exception:  # pyobjc missing or no ffmpeg frame: the check is advisory
        return None


def face_len(out):
    return float(subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(out)], capture_output=True, text=True).stdout or 0)


@app.get("/api/memes")
def memes(q: str = ""):
    return pl.meme_find(q)


@app.get("/api/taste")
def taste_get():
    import taste
    return taste.load()


@app.post("/api/taste")
def taste_add(body: dict):
    import taste
    return taste.add(body.get("rule", ""))


@app.delete("/api/taste/{i}")
def taste_del(i: int):
    import taste
    return taste.remove(i)


@app.get("/api/projects/{pid}/versions")
def versions(pid: str):
    return pl.versions(pl.load(pid))


@app.post("/api/projects/{pid}/versions/{k}")
def restore_version(pid: str, k: int):
    try:
        return pl.restore_version(pid, k)
    except LookupError as e:
        raise HTTPException(404, str(e))


@app.get("/api/projects/{pid}/qc")
def project_qc(pid: str):
    """qc.py on the latest render: loudness of out.mp4 (null before the first render) and caption reading issues."""
    import caption_track, qc
    p = get(pid)
    out = pl.pdir(pid) / "out.mp4"
    cap = p.get("captions") or {}
    cues = caption_track.word_cues(p["words"], p["segments"], int(cap.get("max_words", 3)),
                                   drop_fillers=bool(cap.get("drop_fillers"))) if cap.get("enabled", True) and p["words"] else []
    return {"loudness": qc.loudness(out) if out.exists() else None, "captions": qc.captions(cues),
            "file": qc.file_checks(out, size=(render.seq_settings(p)["w"], render.seq_settings(p)["h"])) if out.exists() and not out.is_symlink() else None, "look_away": _look_away(out), "version": (p.get("render") or {}).get("version")}


@app.post("/api/projects/{pid}/reprocess")
def reprocess(pid: str):
    """transcribe and auto edit the source again from scratch (e.g. after a transcription fix)"""
    p = get(pid)
    if p.get("status") == "processing":
        raise HTTPException(409, "already processing")
    if p.get("clips") and not p.get("remix_job"):
        raise HTTPException(409, "prompt the edit you want instead, these are joined clips")
    p = pl.set_step(pid, "copy", status="processing", error=None)
    pl.submit(pid, "remix" if p.get("remix_job") else "full")  # a remix picks up where it stopped
    return p


@app.post("/api/projects/{pid}/auto")
def auto_edit(pid: str, body: dict):
    """run auto edit steps on a raw (or any) project: {"steps": ["cut", "captions", ...] | ["all"]}"""
    steps = body.get("steps") if isinstance(body.get("steps"), list) else []
    if not steps or not set(steps) <= {*pl.AUTO_STEPS, "all"}:
        raise HTTPException(400, f"steps: any of {', '.join(pl.AUTO_STEPS)} or all")
    p = get(pid)
    if p.get("status") == "processing":
        raise HTTPException(409, "wait for the current edit to finish")
    if not p.get("transcribed") and not p.get("words"):  # raw drop: transcribe and run the full auto edit
        if p.get("original_file"):
            raise HTTPException(409, "daily-lc already applied, drop the take again for auto edits")
        def on(p):
            p.setdefault("import_settings", {}).update(mode="auto")
            p["captions"]["enabled"] = bool({"captions", "all"} & set(steps))  # the raw drop turned them off
        pl.update(pid, on)
        pl.submit(pid, "full")
        return get(pid)
    try:
        return pl.run_auto(pid, steps)
    except RuntimeError as e:
        raise HTTPException(409, str(e))


@app.post("/api/projects/{pid}/style")
def edit_style(pid: str, body: dict):
    """edit styles: auto-reel (every auto edit step) or daily-lc (pipeline.run_daily_lc)"""
    name = body.get("name")
    if name == "auto-reel":
        return auto_edit(pid, {"steps": ["all"]})
    if name != "daily-lc":
        raise HTTPException(400, "name: auto-reel or daily-lc")
    get(pid)
    return call(pl.run_daily_lc, pid)


@app.post("/api/projects/{pid}/lc-meta")
def lc_meta_(pid: str):
    """daily-lc post caption facts (recording date, LeetCode problem via OCR of the original take), read once and kept"""
    p = get(pid)
    if not p.get("lc"):
        import lc_meta
        src = pl.pdir(pid) / (p.get("original_file") or p["source"]["file"])
        m = lc_meta.meta(src, pl.probe(src)["duration"], p.get("name", ""))
        p = pl.update(pid, lambda q: q.update(lc=m))
    return p


@app.post("/api/projects/{pid}/render")
def rerender(pid: str):
    get(pid)
    return pl.request_render(pid)


@app.post("/api/projects/{pid}/render/cancel")
def cancel_render(pid: str):
    get(pid)
    return pl.cancel_render(pid)


def call(fn, *args):
    """Run a pipeline op, mapping its errors to http: busy/empty -> 409, unknown id -> 404, bad input -> 400."""
    try:
        return fn(*args)
    except (RuntimeError, LookupError) as e:
        if isinstance(e, KeyError):
            raise HTTPException(404, "not found")
        raise HTTPException(409, str(e))
    except ValueError as e:
        raise HTTPException(400, str(e))


@app.get("/api/export/presets")
def export_presets():
    return render.presets()


@app.post("/api/projects/{pid}/exports")
def export(pid: str, body: dict):
    get(pid)
    return call(pl.queue_exports, pid, body)


@app.delete("/api/projects/{pid}/exports/{eid}")
def export_delete(pid: str, eid: str):
    get(pid)
    return call(pl.cancel_export, pid, eid, True)


@app.post("/api/projects/{pid}/exports/{eid}/cancel")
def export_cancel(pid: str, eid: str):
    get(pid)
    return call(pl.cancel_export, pid, eid)


@app.post("/api/projects/{pid}/exports/{eid}/reveal")
def export_reveal(pid: str, eid: str):
    get(pid)
    try:
        f = pl.export_file(pid, eid)
    except KeyError:
        raise HTTPException(404, "export not found")
    except FileNotFoundError:
        raise HTTPException(409, "export isn't done")
    subprocess.run(["open", "-R", str(f)])
    return {"ok": True}


@app.get("/api/projects/{pid}/captions.{fmt}")
def captions_file(pid: str, fmt: str):
    if fmt not in ("srt", "vtt"):
        raise HTTPException(404, "srt or vtt")
    p = get(pid)
    name = (pl.slugify(p.get("name") or "") or "captions") + f".{fmt}"
    return PlainTextResponse(pl.caption_file(p, fmt), media_type="text/vtt" if fmt == "vtt" else "application/x-subrip",
                             headers={"Content-Disposition": f'attachment; filename="{name}"'})


@app.post("/api/projects/{pid}/sequences")
def sequence_new(pid: str, body: dict | None = None):
    get(pid)
    body = body or {}
    return call(pl.new_sequence, pid, body.get("name"), body.get("from"))


@app.post("/api/projects/{pid}/sequences/{sid}/activate")
def sequence_activate(pid: str, sid: str):
    get(pid)
    return call(pl.activate_sequence, pid, sid)


@app.patch("/api/projects/{pid}/sequences/{sid}")
def sequence_rename(pid: str, sid: str, body: dict):
    get(pid)
    name = str(body.get("name") or "").strip()[:60]
    if not name:
        raise HTTPException(400, "name required")
    return call(pl.rename_sequence, pid, sid, name)


@app.delete("/api/projects/{pid}/sequences/{sid}")
def sequence_delete(pid: str, sid: str):
    get(pid)
    return call(pl.delete_sequence, pid, sid)


@app.post("/api/projects/{pid}/shorts")
def shorts_find(pid: str):
    get(pid)
    try:
        return pl.find_shorts(pid)
    except ValueError as e:
        raise HTTPException(400, str(e))
    except RuntimeError as e:  # chat.ask: claude missing or failed
        raise HTTPException(502, f"couldn't reach claude: {e}")


@app.post("/api/projects/{pid}/shorts/{i}/sequence")
def shorts_sequence(pid: str, i: int):
    get(pid)
    return call(pl.short_to_sequence, pid, i)


@app.post("/api/projects/{pid}/edit-type")
def edit_type(pid: str, body: dict):
    get(pid)
    return call(pl.set_edit_type, pid, str(body.get("type") or ""))


@app.post("/api/projects/{pid}/undo")
def undo(pid: str):
    get(pid)
    return call(pl.undo, pid)


@app.post("/api/projects/{pid}/redo")
def redo(pid: str):
    get(pid)
    return call(pl.undo, pid, True)


@app.post("/api/projects/{pid}/chat")
def chat_turn(pid: str, body: dict):
    """A prompt. @name references a studied reel, a pasted link studies it first. Anything that needs watching or studying
    runs as a job (status processing), the rest answers here."""
    p = get(pid)
    msg = str(body.get("message", "")).strip()
    if not msg:
        raise HTTPException(400, "message required")
    refs, _, job = remix.needs_work(p, msg)
    if p["status"] == "processing":
        raise HTTPException(409, "wait for the current edit to finish")
    if job:
        return call(remix.start, pid, msg)
    pl.update(pid, lambda p: (p.update(refs=refs) if refs else None, p["chat"].append({"role": "user", "text": msg})))
    p, render_it = remix.turn(pid, msg)
    return pl.request_render(pid) if render_it else p


@app.post("/api/projects/{pid}/notes/send")
def send_notes(pid: str):
    p = get(pid)
    todo = [n for n in p.get("notes") or [] if n.get("status") == "open"]
    if not todo:
        raise HTTPException(400, "no open notes")
    try:
        out = chat.ask(chat.notes_prompt(p, todo, pl.music_library(), pl.broll_items(), pl.style_sheets(), pl.sfx_items()))
    except Exception as e:
        raise HTTPException(502, f"couldn't reach claude: {e}")
    return pl.apply_notes(pid, out.get("patch") or {}, out.get("replies") if isinstance(out.get("replies"), dict) else {})


@app.get("/api/styles")
def styles():
    return [{"name": n, "knobs": pl.style_knobs(n), **pl.style_info(n)} for n in sorted(pl.style_sheets())]


@app.post("/api/script")
def script(body: dict):
    topic = str(body.get("topic") or "").strip()
    if not topic:
        raise HTTPException(400, "topic required")
    try:
        seconds = max(10, min(600, int(body.get("seconds") or 60)))
    except (TypeError, ValueError):
        raise HTTPException(400, "seconds must be a number")
    return pl.coach(topic, str(body.get("draft") or "").strip(), seconds)


@app.get("/api/script/rubric")
def script_rubric():
    return PlainTextResponse(chat.rubric(), media_type="text/markdown")


@app.get("/api/scripts")
def scripts():
    return pl.list_scripts()


@app.get("/api/music")
def music():
    return pl.music_library()


@app.get("/api/music/{slug}/peaks")
def music_peaks(slug: str):
    t = next((t for t in pl.music_library() if t["slug"] == slug and t.get("file")), None)
    f = pl.MUSIC / t["file"] if t else None
    if not f or not f.is_file() or pl.MUSIC.resolve() not in f.resolve().parents:
        raise HTTPException(404, "no audio for this track")
    return pl.peaks(f)


@app.post("/api/music")
async def add_music(request: Request):
    if request.headers.get("content-type", "").startswith("application/json"):
        body = await request.json()
        if not body.get("url"):
            raise HTTPException(400, "url required")
        try:
            return pl.download_track(body["url"], body.get("mood"))
        except Exception as e:
            raise HTTPException(502, str(e))
    form = await request.form()
    up = form.get("file")
    if not up or not hasattr(up, "filename"):
        raise HTTPException(400, "url or file required")
    tmp = Path(tempfile.mkstemp(suffix=".mp3", dir=pl.MUSIC)[1])
    with open(tmp, "wb") as f:
        shutil.copyfileobj(up.file, f)
    title = str(form.get("title") or "").strip() or Path(safe_name(up.filename)).stem  # title = a reference entry's title attaches to it
    return pl.add_track(title, tmp, form.get("mood"))


@app.get("/api/broll")
def broll():
    return pl.broll_items()


@app.post("/api/broll")
def add_broll(file: UploadFile = File(...), folder: str = Form("")):
    folder = "/".join(safe_name(p) for p in folder.split("/") if p.strip(". "))
    dest = pl.BROLL / folder / safe_name(file.filename)
    dest.parent.mkdir(parents=True, exist_ok=True)
    with open(dest, "wb") as f:
        shutil.copyfileobj(file.file, f)
    rel = dest.relative_to(pl.BROLL).as_posix()
    return next(b for b in pl.broll_items() if b["file"] == rel)


def _broll_item(rel):
    return next(b for b in pl.broll_items() if b["file"] == rel)


def _fetching(fn, *a, **k):
    try:
        return fn(*a, **k)
    except ValueError as e:
        raise HTTPException(400, str(e))
    except OSError as e:  # urllib errors are OSErrors: the site is down, blocked or rate limiting
        raise HTTPException(502, f"could not reach the site: {e}")


@app.get("/api/broll/search")
def broll_search(q: str = ""):
    """Wikimedia Commons pictures for a few words."""
    return _fetching(broll_fetch.search_commons, q.strip(), 8) if q.strip() else []


@app.post("/api/broll/fetch")
async def broll_fetch_one(request: Request):
    """{ref: Pexels or Mixkit URL, mixkit:<id>, or a Commons File: page, folder?}. Downloads it, returns the b-roll item."""
    body = await request.json()
    folder = "/".join(safe_name(x) for x in str(body.get("folder") or "stock").split("/") if x.strip(". ")) or "stock"
    row = await run_in_threadpool(_fetching, broll_fetch.fetch, str(body.get("ref") or ""), pl.BROLL, folder)
    return _broll_item(row["file"])


@app.patch("/api/broll/note")
async def broll_note(request: Request):
    """{file, desc?, beat?, best_in?, best_out?}: what a clip shows and its usable window."""
    body = await request.json()
    keys = {k: body[k] for k in ("desc", "beat", "best_in", "best_out") if k in body}
    _fetching(broll_fetch.note, pl.BROLL, str(body.get("file") or ""), **keys)
    return _broll_item(body["file"])


@app.get("/api/sfx")
def sfx():
    return pl.sfx_items()


@app.post("/api/sfx")
def add_sfx(file: UploadFile = File(...), category: str = Form(...)):
    if category not in pl.SFX_CATS:
        raise HTTPException(400, f"category must be one of {', '.join(pl.SFX_CATS)}")
    name = safe_name(file.filename)
    if Path(name).suffix.lower() not in pl.AUDIO_EXT:
        raise HTTPException(400, "audio files only (wav, mp3, m4a, aac, ogg)")
    dest = pl.SFX / category / name
    dest.parent.mkdir(parents=True, exist_ok=True)
    with open(dest, "wb") as f:
        shutil.copyfileobj(file.file, f)
    return next(x for x in pl.sfx_items() if x["file"] == f"{category}/{name}")


# ---------- study a reel (server/study.py), the logins it can use (server/browser.py) ----------
_logins = {}  # site -> "open" while its window is up, else the last error


@app.get("/api/accounts")
def accounts():
    """{"instagram": {"since": iso | null, "state": "open" | error | null}, "tiktok": ...}"""
    return {k: {"since": v, "state": _logins.get(k)} for k, v in browser.accounts().items()}


@app.post("/api/accounts/{name}")
def account_connect(name: str):
    """Open the login window. Poll GET /api/accounts for the result."""
    if name not in browser.SITES:
        raise HTTPException(404, "instagram or tiktok")
    if _logins.get(name) != "open":
        _logins[name] = "open"

        def work():
            try:
                browser.login(name)
                _logins[name] = None
            except Exception as e:
                _logins[name] = str(e)
        threading.Thread(target=work, daemon=True).start()
    return accounts()


@app.patch("/api/studies/{sid}")
def study_rename(sid: str, body: dict):
    try:
        study.load(sid)
    except FileNotFoundError:
        raise HTTPException(404, "study not found")
    return call(study.set_handle, sid, body.get("handle"))


@app.post("/api/study")
def study_start(body: dict):
    url = str(body.get("url") or "").strip()
    if not re.match(r"https?://", url):
        raise HTTPException(400, "url required")
    old = study.find(url)
    return {"id": old["id"], "status": old["status"]} if old else study.start(url)


@app.get("/api/studies")
def studies():
    return study.list_studies()


@app.get("/api/studies/{sid}")
def study_get(sid: str):
    try:
        return study.get(sid)
    except FileNotFoundError:
        raise HTTPException(404, "study not found")


@app.post("/api/study/{sid}/recipe")
def study_recipe(sid: str):
    """Measure the reference into a recipe (whisper words + ffmpeg + numpy, claude only to name things). Can take a
    minute on a long reel."""
    import recipe
    try:
        rec = recipe.measure(sid)
        return study.get(sid) | {"recipe": rec}
    except FileNotFoundError:
        raise HTTPException(404, "study not found or has no video")


@app.post("/api/projects/{pid}/apply-recipe")
def apply_recipe(pid: str, body: dict):
    import recipe
    get(pid)
    sid = str(body.get("study") or "")
    try:
        recipe.load(sid)
    except FileNotFoundError:
        raise HTTPException(404, "no recipe for that study, POST /api/study/{sid}/recipe first")
    return call(recipe.apply, pid, sid)


app.mount("/media/study", StaticFiles(directory=study.STUDY), name="study")
app.mount("/media/sfx", StaticFiles(directory=pl.SFX), name="sfx")
app.mount("/media/music", StaticFiles(directory=pl.MUSIC), name="music")
app.mount("/media/broll", StaticFiles(directory=pl.BROLL), name="broll")
app.mount("/media", StaticFiles(directory=pl.PROJECTS, follow_symlink=True), name="media")  # raw drops: out.mp4 links to the take


@app.get("/{path:path}", include_in_schema=False)
def spa(path: str):
    if not DIST.exists() or path.startswith("api/"):
        raise HTTPException(404, "web/dist not built")
    f = (DIST / path).resolve()
    if path and f.is_file() and DIST.resolve() in f.parents:
        return FileResponse(f)
    return FileResponse(DIST / "index.html")
