"""Study a reel: download a creator's post, transcribe it, read frames, one claude breakdown, a note in the vault."""
import json
import os
import re
import shutil
import subprocess
import threading
import traceback
import uuid
from datetime import datetime, timezone
from pathlib import Path

import numpy
from PIL import Image, ImageDraw

import browser
import chat
import pipeline as pl
import render

STUDY = pl.DATA / "study"
STUDY.mkdir(parents=True, exist_ok=True)
VAULT = Path(os.environ.get("CUTROOM_VAULT_NOTES", str(Path.home() / "vault/personal/personal-projects/content-studies")))
STEPS = [("download", "downloading"), ("transcribe", "transcribing"), ("frames", "reading frames"), ("blueprint", "measuring the edit"), ("note", "writing note")]
EVERY, PER_SHEET, TILE_W, COLS = 3, 12, 360, 4
PROMPT_TERMS = "Claude Code, Claude, Instagram, reels, TikTok, hook, rehook, CTA, carousel, YouTube Shorts, AI, ChatGPT, Cursor."
_lock = threading.Lock()


def sdir(sid):
    if not re.fullmatch(r"[0-9a-f]{8}", sid or ""):
        raise FileNotFoundError(sid)
    return STUDY / sid


def load(sid):
    return json.loads((sdir(sid) / "study.json").read_text())


def update(sid, **kw):
    with _lock:
        s = load(sid)
        s.update(kw)
        tmp = sdir(sid) / f".study.{uuid.uuid4().hex[:6]}.tmp"
        tmp.write_text(json.dumps(s, indent=1, ensure_ascii=False))
        os.replace(tmp, sdir(sid) / "study.json")
        return s


def find(url):
    """The newest usable study of the same post, so sending a link twice never pays twice."""
    pid = browser.post_id(url)
    return next((s for s in list_studies() if s["status"] != "error" and (s["url"] == url or pid and browser.site(url) == browser.site(s["url"])
                                                                         and browser.post_id(s["url"]) == pid)), None)


def handle_of(s, taken=()):
    """The @name you type to reference a study: the creator, numbered when they have more than one."""
    base = (re.sub(r"[^a-z0-9_]+", "", str(s.get("creator") or "").lower()) or "ref")[:24]
    return next(h for h in (base if n == 1 else f"{base}{n}" for n in range(1, 999)) if h not in taken)


def set_handle(sid, name):
    name = re.sub(r"[^a-z0-9_]+", "", str(name or "").lower())[:24]
    if not name:
        raise ValueError("use letters, numbers or _")
    if any(x["handle"] == name and x["id"] != sid for x in list_studies()):
        raise ValueError(f"@{name} is taken")
    return update(sid, handle=name)


def start(url):
    sid = uuid.uuid4().hex[:8]
    d = STUDY / sid
    (d / "frames").mkdir(parents=True)
    s = {"id": sid, "url": url, "created": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
         "status": "running", "step": "download", "steps": [{"key": k, "label": l} for k, l in STEPS],
         "error": None, "title": "", "creator": "", "duration": None, "kind": None, "note_path": None, "result": None}
    (d / "study.json").write_text(json.dumps(s, indent=1))
    threading.Thread(target=_worker, args=(sid,), daemon=True).start()
    return {"id": sid, "status": "running"}


def list_studies():
    out = []
    for d in STUDY.iterdir():
        try:
            s = load(d.name)
        except Exception:
            continue
        hook = (s.get("result") or {}).get("hook") or {}
        bp = _json(d / "blueprint.json") or {}
        thumb = next(iter(sorted((d / "frames").glob("slide_*.jpg")) or sorted((d / "frames").glob("f_*.jpg"))), None)
        out.append({k: s.get(k) for k in ("id", "url", "created", "status", "step", "title", "creator", "duration", "kind", "note_path", "error", "handle")}
                   | {"hook": hook.get("words"), "topic": (s.get("result") or {}).get("topic"), "format": bp.get("format"),
                      "thumb": f"/media/study/{d.name}/frames/{thumb.name}" if thumb else None})
    out.sort(key=lambda x: x["created"])
    taken = {x["handle"] for x in out if x["handle"]}
    for x in out:  # studies from before handles, and ones whose creator isn't known yet
        if not x["handle"] and x["creator"]:
            x["handle"] = handle_of(x, taken)
            taken.add(x["handle"])
            update(x["id"], handle=x["handle"])
    return out[::-1]


def _json(f):
    return json.loads(f.read_text()) if f.exists() else None


def get(sid):
    s = load(sid)
    t = sdir(sid) / "transcript.json"
    s["transcript"] = json.loads(t.read_text()) if t.exists() else []
    s["recipe"] = _json(sdir(sid) / "recipe.json")
    s["blueprint"] = _json(sdir(sid) / "blueprint.json")
    s["slides"] = [f"/media/study/{sid}/frames/{f.name}" for f in sorted((sdir(sid) / "frames").glob("slide_*.jpg"))]
    s["sheets"] = [f"/media/study/{sid}/frames/{f.name}" for f in sorted((sdir(sid) / "frames").glob("sheet_*.jpg"))]
    return s


def _worker(sid):
    try:
        run(sid)
    except FileNotFoundError:
        pass
    except Exception as e:
        traceback.print_exc()
        update(sid, status="error", error=str(e))


# ---------- steps ----------

def ytdlp(url, dl, cookies=None):
    """yt-dlp into dl/ -> (meta, files, error)."""
    r = subprocess.run([render.bin_("yt-dlp"), "--no-playlist", "--no-update", "--ffmpeg-location", str(Path(render.FFMPEG).parent),
                        *(["--cookies", cookies] if cookies else []),
                        "-f", "mp4/bestvideo*+bestaudio/best", "--merge-output-format", "mp4",
                        "-o", str(dl / "%(autonumber)03d.%(ext)s"),
                        "--print", "after_move:%(title)j|%(uploader)j|%(channel)j|%(uploader_id)j", "--", url],
                       capture_output=True, text=True, timeout=900)
    # audio alone is a tiktok photo post (even behind a /video/ link): not the post, so the photo steps get their turn
    files = sorted(f for f in dl.iterdir() if f.suffix.lower() in pl.VIDEO_EXT | render.IMAGE_EXT)
    meta = {"title": "", "creator": ""}
    lines = [x for x in r.stdout.splitlines() if x.count("|") >= 3]
    if lines:
        vals = [json.loads(v) if v not in ("NA", "") else None for v in lines[0].split("|", 3)]
        title, uploader, channel, uid = vals
        meta = {"title": title or "", "creator": (uploader if browser.site(url) == "tiktok" else channel) or uid or uploader or ""}  # tiktok's channel is the display name
    return meta, files, (r.stderr or r.stdout).strip()[-500:]


def slides(url, dl, cookies=None):
    """A photo post through yt-dlp's metadata: no video formats, but every slide's full size image is its thumbnail."""
    r = subprocess.run([render.bin_("yt-dlp"), "--no-update", "--ignore-no-formats-error", *(["--cookies", cookies] if cookies else []), "-J", "--", url],
                       capture_output=True, text=True, timeout=120)
    try:
        d = json.loads(r.stdout)
    except json.JSONDecodeError:
        return {}, []
    if not isinstance(d, dict):  # yt-dlp prints null for a page it can't read
        return {}, []
    items = d.get("entries") or [d]
    if any(e.get("formats") for e in items if e) and len(items) == 1:
        return {}, []  # a video that failed to download is not a photo post
    urls = [(e.get("thumbnails") or [{}])[-1].get("url") or e.get("thumbnail") for e in items if e]
    return ({"title": d.get("description") or d.get("title") or "", "creator": d.get("channel") or d.get("uploader_id") or d.get("uploader") or ""},
            save_images([u for u in urls if u], dl))


def save_images(urls, dl):
    """curl, not urllib: it trusts the system's certificates (a work proxy's CA fails python's stricter check)."""
    out = []
    for k, u in enumerate(urls[:20], 1):
        f = dl / f"{k:03d}.jpg"
        r = subprocess.run(["curl", "-sfL", "--proto", "=https", "--proto-redir", "=https", "--max-time", "60", "--max-filesize", "40000000", "-o", str(f), "--", u], capture_output=True)
        if r.returncode == 0 and f.exists():
            try:
                Image.open(f).verify()
                out.append(f)
            except Exception:
                f.unlink()
    return out


def download(url, d, on_login=lambda name: None):
    """Into d/dl/ -> (meta, files). A photo post or carousel comes back as images. Cheapest way first:
    yt-dlp, the slide images in yt-dlp's metadata, then the saved browser session (which asks for a login at most once)."""
    dl = d / "dl"
    shutil.rmtree(dl, ignore_errors=True)
    dl.mkdir()
    meta, files, err = ytdlp(url, dl)
    if not files:
        meta, files = slides(url, dl)
    if not files and browser.site(url):
        m = browser.post(url, on_login)
        meta = {"title": m["title"], "creator": m["creator"]}
        if m["video"]:  # a private or age gated reel: yt-dlp again, as you
            with browser.cookies(url) as c:
                _, files, err = ytdlp(url, dl, c)
        else:
            files = save_images(m["images"], dl)
    if not files:
        raise RuntimeError("Couldn't download that post. Check the link opens in a browser. " + err)
    return meta, files


# ponytail: a video slide inside a mixed carousel is kept as its still


def transcribe(path):
    """Whole video, segment timestamps, on the shared whisper model."""
    with pl._model_lock:
        if pl._model is None:
            from faster_whisper import WhisperModel
            pl._model = WhisperModel(os.environ.get("CUTROOM_WHISPER_MODEL", "small"), device="cpu", compute_type="int8")
        pcm = subprocess.run([render.FFMPEG, "-v", "error", "-i", str(path), "-ac", "1", "-ar", "16000", "-f", "f32le", "-"],
                             capture_output=True, check=True).stdout
        if not pcm:
            return []
        segs, _ = pl._model.transcribe(numpy.frombuffer(pcm, numpy.float32), initial_prompt=PROMPT_TERMS)
        return [{"s": round(x.start, 2), "e": round(x.end, 2), "text": x.text.strip()} for x in segs if x.text.strip()]


def video_frames(video, fdir):
    """One frame every 3s across the whole video, 360px wide. Returns [(label, path)]."""
    subprocess.run([render.FFMPEG, "-v", "error", "-y", "-i", str(video), "-vf", f"fps=1/{EVERY},scale={TILE_W}:-2",
                    "-q:v", "4", str(fdir / "f_%04d.jpg")], check=True)
    return [(fmt(k * EVERY), f) for k, f in enumerate(sorted(fdir.glob("f_*.jpg")))]


def slide_frames(images, fdir):
    out = []
    for k, f in enumerate(images, 1):
        im = Image.open(f).convert("RGB")
        dst = fdir / f"slide_{k:02d}.jpg"
        im.save(dst, quality=92)  # full size slide kept, the sheet tile is scaled down
        out.append((f"slide {k}", dst))
    return out


def contact_sheets(frames, fdir, name="sheet"):
    """Tile frames into sheets of at most 12 (4 across), each labeled with its time or slide number."""
    sheets = []
    for n in range(0, len(frames), PER_SHEET):
        chunk = frames[n:n + PER_SHEET]
        tiles = []
        for label, f in chunk:
            im = Image.open(f).convert("RGB")
            im = im.resize((TILE_W, max(1, round(im.height * TILE_W / im.width))))
            ImageDraw.Draw(im).rectangle((0, 0, 12 + 9 * len(label), 26), fill=(0, 0, 0))
            ImageDraw.Draw(im).text((6, 5), label, fill=(255, 255, 255), font=render.font(18, "regular"))
            tiles.append(im)
        th = max(t.height for t in tiles)
        rows = (len(tiles) + COLS - 1) // COLS
        sheet = Image.new("RGB", (COLS * TILE_W, rows * th), (10, 10, 10))
        for k, t in enumerate(tiles):
            sheet.paste(t, ((k % COLS) * TILE_W, (k // COLS) * th))
        out = fdir / f"{name}_{len(sheets) + 1:02d}.jpg"
        sheet.save(out, quality=85)
        sheets.append(out)
    return sheets


def fmt(t):
    t = int(round(t or 0))
    return f"{t // 60}:{t % 60:02d}"


def study_prompt(meta, transcript, sheets, kind):
    lines = "\n".join(f"[{fmt(x['s'])}] {x['text']}" for x in transcript) or "(no speech)"
    where = "slide" if kind == "carousel" else "timestamp"
    return f"""You are studying another creator's short form post so a student software engineer can learn from it.
Post: {meta.get('title')!r} by {meta.get('creator')!r}, {kind}, {fmt(meta.get('duration'))} long.

First use the Read tool on EVERY contact sheet below. Each tile is labeled with its {where}{" (a frame every 3s)" if kind == "video" else ""}:
{chr(10).join(str(p) for p in sheets)}

Then answer with ONLY a JSON object, no prose, no code fences:
{{"topic": "<3 to 6 word topic of the post, lowercase>",
 "hook": {{"words": "<the exact opening words (and first frame text)>", "pattern": "<pattern name from the hook patterns below, or \\"new\\">", "why": "<why it works, one or two sentences>"}},
 "structure": [{{"at": "<m:ss or slide N>", "kind": "hook"|"body"|"rehook"|"peak"|"cta", "text": "<what happens in this beat>"}}],
 "lessons": [{{"at": "<m:ss or slide N>", "type": "said"|"observed", "text": "<said: the creator's advice quoted in their own words from the transcript or slide. observed: a technique you saw them use but they did not say>"}}],
 "editing": {{"cuts": "...", "zooms": "...", "captions": "...", "sound": "...", "on_screen_text": "..."}},
 "cta": "<the exact call to action, or none>",
 "takeaways_for_john": ["<at most 3, concrete, for a student SWE creator filming talking head reels about building with AI>"],
 "new_patterns": [{{"name": "...", "template": "<spoken template with [brackets]>", "example": "<from this post>"}}]}}

Rules:
- Cover the WHOLE post, the end matters as much as the start. Advice often comes after the demo, past the 60s mark.
- lessons: every piece of explicit advice the creator gives, quoted, each with its {where}. Keep said and observed separate.
- new_patterns: only hooks or rehooks not already in the list below, else [].
- Write plain sentences. Never use dashes or hyphens of any kind in your text (use commas and colons).

Hook patterns:
{chat.hooks()}

Transcript ([m:ss] text):
{lines}"""


def ask_with_frames(prompt, fdir, timeout=600):
    """Like chat.ask, but claude may Read the contact sheets in fdir. Uncached: each study is a fresh read."""
    exe = shutil.which("claude")
    if not exe:
        raise RuntimeError("claude CLI not found on PATH")
    lean = list(chat.LEAN)
    lean[lean.index("--tools") + 1] = "Read"
    env = {k: v for k, v in os.environ.items() if not k.startswith("CLAUDECODE") and k != "CLAUDE_CODE_ENTRYPOINT"}
    try:
        r = subprocess.run([exe, "-p", "--output-format", "json", *lean, "--allowedTools", "Read", "--add-dir", str(fdir)],
                           input=prompt, capture_output=True, text=True, timeout=timeout, env=env, cwd=fdir)
    except subprocess.TimeoutExpired:
        raise RuntimeError(f"claude timed out after {timeout}s")
    if r.returncode:
        raise RuntimeError(f"claude exited {r.returncode}: {(r.stderr or r.stdout).strip()[-500:]}")
    outer = json.loads(r.stdout)
    if outer.get("is_error"):
        raise RuntimeError("claude error: " + str(outer.get("result"))[-500:])
    return chat.extract_json(outer.get("result") or "")


def run(sid):
    s, d = load(sid), sdir(sid)
    meta, files = download(s["url"], d, lambda name: update(sid, step="login"))
    videos = [f for f in files if f.suffix.lower() in pl.VIDEO_EXT]
    images = [f for f in files if f.suffix.lower() in render.IMAGE_EXT]
    kind = "carousel" if images and (len(files) > 1 or not videos) else "video"
    if kind == "video":
        os.replace(videos[0], d / "video.mp4")
        meta["duration"] = pl.probe(d / "video.mp4")["duration"]
    else:
        meta["duration"] = None
    update(sid, step="transcribe", kind=kind, **meta)
    list_studies()  # names it: the creator is known now

    transcript = transcribe(d / "video.mp4") if kind == "video" else []
    (d / "transcript.json").write_text(json.dumps(transcript, indent=1, ensure_ascii=False))
    update(sid, step="frames")

    fdir = d / "frames"
    frames = video_frames(d / "video.mp4", fdir) if kind == "video" else slide_frames(images, fdir)
    sheets = contact_sheets(frames, fdir)
    shutil.rmtree(d / "dl", ignore_errors=True)

    # the edit is measured while claude reads the content: two independent passes over the same reel
    bp = {}
    measuring = threading.Thread(target=lambda: bp.update(_blueprint(sid)), daemon=True)
    measuring.start()
    result, err = None, None
    if chat.enabled():
        try:
            result = ask_with_frames(study_prompt(meta, transcript, sheets, kind), fdir)
        except Exception as e:
            err = f"claude failed, transcript and frames saved: {e}"
            print("study claude call failed:", e)
    else:
        err = "claude is off, transcript and frames saved"
    update(sid, step="blueprint", result=result)
    measuring.join()
    update(sid, step="note")
    err = err or bp.get("error")
    note = write_note(get(sid), transcript)
    update(sid, step=None, status="ready" if result else "partial", error=err, note_path=str(note))


def _blueprint(sid):
    import remix
    try:
        return remix.blueprint(sid)
    except Exception as e:  # the study still stands without it, remix retries it when the reference is used
        traceback.print_exc()
        return {"error": f"couldn't measure the edit yet, it retries when you use it: {e}"}


# ---------- vault note ----------

def prose(x):
    """Vault rule: no dashes in prose. Em/en dashes and spaced hyphens become commas, word hyphens become spaces."""
    x = re.sub(r"\s*[—–]\s*", ", ", str(x or ""))
    x = re.sub(r"\s+-\s+", ", ", x)
    return re.sub(r"(?<=\w)-(?=\w)", " ", x).strip()


def slugify(x):
    return re.sub(r"[^a-z0-9]+", "-", str(x or "").lower()).strip("-")[:48]


def note_path(s):
    r = s.get("result") or {}
    base = f"{s['created'][:10]}-{slugify(s.get('creator')) or 'creator'}-{slugify(r.get('topic') or s.get('title')) or s['id']}"
    VAULT.mkdir(parents=True, exist_ok=True)
    p, n = VAULT / f"{base}.md", 2
    while p.exists():  # never overwrite an existing note
        p, n = VAULT / f"{base}-{n}.md", n + 1
    return p


def render_note(s, transcript):
    r = s.get("result") or {}
    hook = r.get("hook") or {}
    ed = r.get("editing") or {}
    L = [f"# Study: {prose(r.get('topic') or s.get('title'))}", "",
         f"**Source:** {s['url']}",
         f"**Creator:** {prose(s.get('creator'))}" + (f", {fmt(s['duration'])} long" if s.get("duration") else f", {s.get('kind')}"),
         f"**Related:** [[content-playbook]]",
         f"**Studied:** {s['created'][:10]} by cutroom, whisper transcript plus " + ("a frame every 3s across the whole video." if s.get("kind") == "video" else "every slide."),
         "", "Lines in quotes are the creator's words. Lines marked observed are technique seen on screen, not said.", ""]
    if not r:
        L += ["**Partial study:** the claude breakdown failed, only the transcript is below.", ""]
    else:
        L += ["## Hook", "", f"\"{prose(hook.get('words'))}\"", "", f"Pattern: {prose(hook.get('pattern'))}. {prose(hook.get('why'))}", ""]
        L += ["## Structure", ""] + [f"- {prose(b.get('at'))}, {prose(b.get('kind'))}: {prose(b.get('text'))}" for b in r.get("structure") or [] if isinstance(b, dict)] + [""]
        lessons = [x for x in r.get("lessons") or [] if isinstance(x, dict)]
        L += ["## Lessons", "", "Said:", ""] + [f"- \"{prose(x.get('text')).strip(chr(34))}\" ({prose(x.get('at'))})" for x in lessons if x.get("type") == "said"]
        L += ["", "Observed:", ""] + [f"- {prose(x.get('text'))} ({prose(x.get('at'))})" for x in lessons if x.get("type") != "said"] + [""]
        L += ["## Editing", ""] + [f"- {k.replace('_', ' ').capitalize()}: {prose(v)}" for k, v in ed.items() if v] + [""]
        L += ["## CTA", "", prose(r.get("cta")) or "None.", ""]
        L += ["## Takeaways", ""] + [f"{k}. {prose(t)}" for k, t in enumerate((r.get("takeaways_for_john") or [])[:3], 1)] + [""]
        pats = [x for x in r.get("new_patterns") or [] if isinstance(x, dict)]
        if pats:
            L += ["## New patterns", ""] + [f"- {prose(x.get('name'))}: `{x.get('template', '')}`. Example: \"{prose(x.get('example'))}\"" for x in pats] + [""]
    bp = s.get("blueprint") or {}
    if bp.get("shots"):
        L += ["## Blueprint", "", f"Reference it in cutroom as @{s.get('handle')}. {prose(bp.get('format')).capitalize()}. {prose(bp.get('intent'))}", ""]
        L += [f"- {prose(x)}" for x in bp.get("rules") or []] + ["", "| Shot | At | Length | Job | What | Text |", "|---|---|---|---|---|---|"]
        L += ["| " + " | ".join([str(x["i"]), fmt(x["s"]), f"{x['e'] - x['s']:.1f}s", *(prose(x.get(k)).replace("|", "/").replace("\n", " ") for k in ("role", "what", "text"))]) + " |" for x in bp["shots"]] + [""]
    L += ["## Full transcript", ""] + [f"[{fmt(x['s'])}] {prose(x['text'])}" + "  " for x in transcript] + [""]
    return "\n".join(L)


def write_note(s, transcript):
    p = note_path(s)
    p.write_text(render_note(s, transcript))
    return p


if __name__ == "__main__":  # self check for the note rules, no network
    assert prose("a — b - c self-made") == "a, b, c self made"
    s = {"id": "abcd1234", "url": "https://x/y", "created": "2026-12-04T00:00:00Z", "creator": "Some One", "duration": 61,
         "kind": "video", "title": "t", "result": {"topic": "zero usage scripts", "lessons": [{"at": "1:05", "type": "said", "text": "write a script"}]}}
    md = render_note(s, [{"s": 65, "e": 66, "text": "write a script"}])
    assert "[[content-playbook]]" in md and "\"write a script\" (1:05)" in md and "[1:05]" in md
    print("ok")
