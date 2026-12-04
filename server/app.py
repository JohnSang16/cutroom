"""cutroom api. Run: cd server && uv run uvicorn app:app --port 8787"""
import re
import shutil
import tempfile
from pathlib import Path

from fastapi import FastAPI, File, Form, HTTPException, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, PlainTextResponse
from fastapi.staticfiles import StaticFiles

import chat
import pipeline as pl
import sfx_seed

app = FastAPI(title="cutroom")
app.add_middleware(CORSMiddleware, allow_origin_regex=r"https?://(localhost|127\.0\.0\.1)(:\d+)?",
                   allow_methods=["*"], allow_headers=["*"])
DIST = pl.ROOT / "web" / "dist"
if not pl.sfx_items():  # empty sfx folder: synthesize the license-free starter set
    try:
        sfx_seed.seed()
    except Exception as e:
        print("sfx seed failed:", e)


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
def create_project(file: UploadFile = File(...), name: str = Form(None), script_slug: str = Form(None)):
    ext = Path(file.filename or "").suffix.lower() or ".mp4"
    if not re.fullmatch(r"\.\w{1,5}", ext):
        raise HTTPException(400, "bad file extension")
    if script_slug:
        try:
            pl.load_script(script_slug)
        except FileNotFoundError:
            raise HTTPException(400, "unknown script_slug")
    p = pl.new_project(name or Path(file.filename or "").stem, ext)
    with open(pl.pdir(p["id"]) / f"raw{ext}", "wb") as f:
        shutil.copyfileobj(file.file, f)
    if script_slug:
        pl.update(p["id"], lambda p: p.update(script_slug=script_slug))
    p = pl.set_step(p["id"], "copy")
    pl.submit(p["id"], "full")
    return p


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
    p = pl.update(pid, lambda p: flag.update(render=pl.apply_patch(p, patch)))
    return pl.request_render(pid) if flag["render"] else p


@app.post("/api/projects/{pid}/render")
def rerender(pid: str):
    get(pid)
    return pl.request_render(pid)


@app.post("/api/projects/{pid}/chat")
def chat_turn(pid: str, body: dict):
    p = get(pid)
    msg = str(body.get("message", "")).strip()
    if not msg:
        raise HTTPException(400, "message required")
    try:
        out = chat.ask(chat.chat_prompt(p, msg, pl.music_library(), pl.broll_items(), pl.style_sheets(), pl.sfx_items()))
        reply, patch = str(out.get("reply") or "done"), out.get("patch") or {}
    except Exception as e:
        reply, patch = f"couldn't reach claude: {e}", {}
    flag = {}

    def fn(p):
        flag["render"] = isinstance(patch, dict) and pl.apply_patch(p, patch)
        p["chat"] += [{"role": "user", "text": msg}, {"role": "assistant", "text": reply}]
    p = pl.update(pid, fn)
    return pl.request_render(pid) if flag["render"] else p


@app.get("/api/styles")
def styles():
    return [{"name": n, "knobs": pl.style_knobs(n)} for n in sorted(pl.style_sheets())]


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


app.mount("/media/sfx", StaticFiles(directory=pl.SFX), name="sfx")
app.mount("/media/music", StaticFiles(directory=pl.MUSIC), name="music")
app.mount("/media/broll", StaticFiles(directory=pl.BROLL), name="broll")
app.mount("/media", StaticFiles(directory=pl.PROJECTS), name="media")


@app.get("/{path:path}", include_in_schema=False)
def spa(path: str):
    if not DIST.exists() or path.startswith("api/"):
        raise HTTPException(404, "web/dist not built")
    f = (DIST / path).resolve()
    if path and f.is_file() and DIST.resolve() in f.parents:
        return FileResponse(f)
    return FileResponse(DIST / "index.html")
