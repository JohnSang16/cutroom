"""ffmpeg render + Pillow captions/cover. No libass/drawtext in this ffmpeg build, so all text is PNG overlays."""
import hashlib
import math
import os
import re
import shutil
import subprocess
import tempfile
import threading
import time
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter, ImageFont

import caption_track
import cuts
import face as face_
import voice

W, H, FPS = 1080, 1920, 30
SR = 48000  # audio sample rate
SEQ_DEFAULT = {"w": 1080, "h": 1920, "fps": 30, "sample_rate": 48000, "scale": 1.0, "x": 0.0, "y": 0.0, "punch_ins": True}
FPS_OK, SR_OK = (24, 25, 29.97, 30, 60), (44100, 48000)
FONT = "/System/Library/Fonts/HelveticaNeue.ttc"  # index 1 = Bold
SAFE_W = int(W * 0.8)   # caption box max width
SAFE_CX = int(W * 0.46)  # nudged left to clear the like/comment/share column
IMAGE_EXT = {".jpg", ".jpeg", ".png", ".webp", ".heic", ".gif"}


def bin_(name):
    return shutil.which(name) or f"/opt/homebrew/bin/{name}"


FFMPEG, FFPROBE = bin_("ffmpeg"), bin_("ffprobe")


FONTS = Path(__file__).resolve().parent / "fonts"
# caption looks, picked by captions.style. file None = Helvetica Neue Bold. styles/*.md say which one each sheet uses.
CAPTION_STYLES = {
    "bold": {"file": None, "var": None, "size": 92, "stroke": 8, "shadow": False, "lower": False},
    "punchy": {"file": "Montserrat.ttf", "var": b"ExtraBold", "size": 96, "stroke": 0, "shadow": True, "lower": True},
    "pixel": {"file": "PixelifySans.ttf", "var": b"Medium", "size": 64, "stroke": 0, "shadow": False, "lower": True},
    "regular": {"file": None, "var": None, "size": 52, "stroke": 0, "shadow": True, "lower": True},
    "premiere": {"file": "/System/Library/Fonts/LucidaGrande.ttc", "var": None, "size": 64, "stroke": 0, "shadow": False, "lower": True},  # same face as the daily-lc caption (PLAIN)
    "clean": {"file": None, "var": None, "size": 60, "stroke": 0, "shadow": True, "lower": False},
}

CAPTION_STYLES["gus"] = CAPTION_STYLES["punchy"]  # old name, saved projects still say gus
# split layout (styles/teacher.md): media card on top, speaker card at the bottom, headline in a red box
BG, DOT, RED, BORDER = (10, 10, 10), (30, 30, 30), (216, 31, 38), (255, 255, 255, 56)
TOP_CARD = (40, 250, 1000, 790)    # x, y, w, h
BOT_CARD = (40, 1160, 1000, 720)
RADIUS = 24
CAP_Y_SPLIT = (TOP_CARD[1] + TOP_CARD[3] + BOT_CARD[1]) // 2
HEAD_Y = 150                        # headline center
COVER_BIAS = 0.25                   # top card crop of cover.jpg, keeps its title (at 30% height) whole
FACE_BIAS = 0.3                     # speaker crop in the bottom card when no face is found: 0 = top of frame, 0.5 = center


def font(size, style=None):
    st = CAPTION_STYLES.get(style) or CAPTION_STYLES["bold"]
    if st["file"] and (FONTS / st["file"]).exists():
        f = ImageFont.truetype(str(FONTS / st["file"]), size)
        if st["var"]:
            f.set_variation_by_name(st["var"])
        return f
    return ImageFont.truetype(FONT, size, index=0 if style == "regular" else 1)


HIGHLIGHT = "#ffd400"  # active word color default (captions.highlight)


def caption_style(cap, y, cx=None):
    """captions dict -> caption_track style. active_word off renders the same track without a highlight."""
    st = CAPTION_STYLES.get(cap.get("style")) or CAPTION_STYLES["bold"]
    hl = str(cap.get("highlight") or HIGHLIGHT)
    file = FONTS / st["file"] if st["file"] and (FONTS / st["file"]).exists() else None
    return {"font": file or FONT, "index": 0 if file or cap.get("style") == "regular" else 1, "var": st["var"] if file else None,
            "size": round(st["size"] * min(max(float(cap.get("scale") or 1), 0.5), 2.0)), "stroke": st["stroke"], "stroke_color": "#000000", "shadow": st["shadow"], "color": "#ffffff",
            "hl": (hl if re.fullmatch(r"#[0-9a-fA-F]{6}", hl) else HIGHLIGHT) if cap.get("active_word") else None,
            "upper": not st["lower"], "y": y, "cx": SAFE_CX if cx is None else cx, "max_w": SAFE_W / W,
            "anim": cap.get("animation") if cap.get("animation") in caption_track.ANIMATIONS else "pop"}


def rounded_mask(w, h, r=RADIUS):
    """Antialiased rounded-rect alpha mask (4x supersampled)."""
    m = Image.new("L", (w * 4, h * 4), 0)
    ImageDraw.Draw(m).rounded_rectangle((0, 0, w * 4 - 1, h * 4 - 1), r * 4, fill=255)
    return m.resize((w, h), Image.LANCZOS)


def mask_png(w, h, cache_dir: Path):
    path = cache_dir / f"mask_{w}x{h}_{RADIUS}.png"
    if not path.exists():
        cache_dir.mkdir(parents=True, exist_ok=True)
        rounded_mask(w, h).save(path)
    return path


def fit(img: Image.Image, w, h, bias=0.5):
    s = max(w / img.width, h / img.height)
    img = img.resize((round(img.width * s), round(img.height * s)), Image.LANCZOS)
    x, y = (img.width - w) // 2, int((img.height - h) * bias)
    return img.crop((x, y, x + w, y + h))


def card_border(img: Image.Image, card):
    """Thin light ring just outside a card, antialiased."""
    x, y, w, h = card
    o = 3
    ring = Image.new("RGBA", ((w + 2 * o) * 4, (h + 2 * o) * 4), (0, 0, 0, 0))
    ImageDraw.Draw(ring).rounded_rectangle((0, 0, ring.width - 1, ring.height - 1), (RADIUS + o) * 4, outline=BORDER, width=2 * 4)
    img.alpha_composite(ring.resize((w + 2 * o, h + 2 * o), Image.LANCZOS), (x - o, y - o))


def split_frame(cover: Path | None, out: Path):
    """Static split-layout frame: dot grid, cover in the top card, a transparent rounded hole for the speaker.
    Kept while it is newer than the cover."""
    if out.exists() and (not cover or not cover.exists() or out.stat().st_mtime >= cover.stat().st_mtime):
        return out
    img = Image.new("RGBA", (W, H), BG + (255,))
    d = ImageDraw.Draw(img)
    for y in range(18, H, 36):
        for x in range(18, W, 36):
            d.ellipse((x - 1.5, y - 1.5, x + 1.5, y + 1.5), fill=DOT)
    x, y, w, h = TOP_CARD
    top = fit(Image.open(cover).convert("RGB"), w, h, COVER_BIAS) if cover and cover.exists() else Image.new("RGB", (w, h), (22, 22, 22))
    img.paste(top, (x, y), rounded_mask(w, h))
    x, y, w, h = BOT_CARD
    img.paste((0, 0, 0, 0), (x, y, x + w, y + h), rounded_mask(w, h))
    card_border(img, TOP_CARD)
    card_border(img, BOT_CARD)
    img.save(out)
    return out


PLAIN = {"size": 64, "y": 0.80, "lh": 1.2, "font": "/System/Library/Fonts/LucidaGrande.ttc"}  # daily-lc caption: Lucida Grande regular (premiere default), left aligned lines, centered at 80% height


TITLE_STYLES = ("plain", "outline", "label")  # titles[].style, no style = the red headline box


def plain_png(text, cache_dir: Path, scale=1.0, rotation=0.0, style="plain"):
    """White Lucida Grande regular, one line per \\n, left aligned, no box (the daily-lc caption). Cached per text and size.
    outline (bold white, black stroke) and label (black on white boxes) are the two looks native to reels: centered, wrapped."""
    size = round(PLAIN["size"] * W / 1080 * scale)
    path = cache_dir / ("p" + hashlib.md5(f"{size}|{rotation:g}|{text}{'' if style == 'plain' else f'|{style}|{W}'}".encode()).hexdigest()[:16] + ".png")
    if path.exists():
        return path
    cache_dir.mkdir(parents=True, exist_ok=True)
    if style != "plain":
        img = styled_text(text, size, style)
        if rotation:
            img = img.rotate(-rotation, resample=Image.BICUBIC, expand=True)
        img.save(path)
        return path
    f = ImageFont.truetype(PLAIN["font"], size, index=0)
    lines_ = text.split("\n")
    lh = round(size * PLAIN["lh"])
    img = Image.new("RGBA", (max(2, round(max(f.getlength(ln) for ln in lines_)) + 4), lh * len(lines_)), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    for k, ln in enumerate(lines_):
        d.text((2, k * lh), ln, font=f, fill="white")
    if rotation:  # clockwise like css rotate; expand keeps the center, which is where the overlay centers it
        img = img.rotate(-rotation, resample=Image.BICUBIC, expand=True)
    img.save(path)
    return path


def styled_text(text, size, style):
    f, room = font(size), W * 0.84
    lines_ = []
    for para in text.split("\n"):
        cur = ""
        for word in para.split():
            trial = f"{cur} {word}".strip()
            if cur and f.getlength(trial) > room:
                lines_.append(cur)
                cur = word
            else:
                cur = trial
        lines_.append(cur)
    if max(f.getlength(ln) for ln in lines_) > room and size > 24:  # one word wider than the frame
        return styled_text(text, round(size * 0.85), style)
    asc, desc = f.getmetrics()
    pad, stroke = (round(size * 0.28), 0) if style == "label" else (round(size * 0.14), max(2, round(size * 0.075)))
    lh = asc + desc + (round(size * 0.12) if style == "label" else 0)
    bw = [f.getlength(ln) + 2 * pad for ln in lines_]
    img = Image.new("RGBA", (round(max(bw)) + 2, lh * len(lines_) + 2 * pad), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    x0 = [(img.width - b) / 2 for b in bw]
    if style == "label":  # boxes first: they overlap a little, so neighboring lines read as one shape
        for k, ln in enumerate(lines_):
            if ln:
                d.rounded_rectangle((x0[k], k * lh + pad * 0.5, x0[k] + bw[k], (k + 1) * lh + pad * 1.1), round(size * 0.2), fill="white")
    for k, ln in enumerate(lines_):
        d.text((x0[k] + pad, k * lh + pad * 0.8), ln, font=f, fill="#111111" if style == "label" else "white", stroke_width=stroke, stroke_fill="black")
    return img


def headline_png(text, cache_dir: Path):
    """Bold white text on red highlight boxes, one box per line, max 2 lines. Cached per text."""
    path = cache_dir / ("h" + hashlib.md5(text.encode()).hexdigest()[:16] + ".png")
    if path.exists():
        return path
    cache_dir.mkdir(parents=True, exist_ok=True)
    size, px, py, gap = 64, 26, 16, 10
    while True:
        f = font(size)
        lines_, cur = [], ""
        for word in text.split():
            trial = (cur + " " + word).strip()
            if cur and f.getlength(trial) > W - 160 - 2 * px:
                lines_.append(cur)
                cur = word
            else:
                cur = trial
        lines_.append(cur)
        if len(lines_) == 2:  # balance the two lines so no word is left alone
            ws = text.split()
            k = min(range(1, len(ws)), key=lambda k: max(f.getlength(" ".join(ws[:k])), f.getlength(" ".join(ws[k:]))))
            lines_ = [" ".join(ws[:k]), " ".join(ws[k:])]
        if len(lines_) <= 2 or size <= 40:
            break
        size -= 6
    _, t, _, b = f.getbbox("HQgy")
    lh = b - t + 2 * py
    bw = [round(f.getlength(ln)) + 2 * px for ln in lines_]
    img = Image.new("RGBA", (max(bw), len(lines_) * lh + (len(lines_) - 1) * gap), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    for k, ln in enumerate(lines_):
        x0, y0 = (img.width - bw[k]) // 2, k * (lh + gap)
        d.rounded_rectangle((x0, y0, x0 + bw[k], y0 + lh), 8, fill=RED)
        d.text((x0 + px, y0 + py - t), ln, font=f, fill="white")
    img.save(path)
    return path


def headline_windows(p, spans):
    """[(text, a, b)] in output time: segment titles (carried into later untitled split segments), then p.titles."""
    out, carry = [], None
    for g, (a, b, split) in zip(p["segments"], spans):
        t = g.get("title")
        carry = t or carry
        text = t or (carry if split else None)
        if text and out and out[-1][0] == text and abs(out[-1][2] - a) < 1e-3:
            out[-1] = (text, out[-1][1], b)
        elif text:
            out.append((text, a, b))
    return out


def title_of(t):
    """titles[] entry -> {text, a, b (output s), x, y (px nudge), anim, behind}."""
    a = num(t.get("at"))
    return {"text": str(t["text"]).strip(), "a": a, "b": a + num(t.get("dur"), 3.0), "x": num(t.get("x")), "y": num(t.get("y")),
            "plain": t.get("style") in TITLE_STYLES, "style": t.get("style"), "scale": num(t.get("scale"), 1.0), "rotation": num(t.get("rotation")), "anim": t.get("animation") if t.get("animation") in caption_track.ANIMATIONS else "none", "behind": bool(t.get("behind"))}


TEXT_Y = 453  # letter animated titles: ink centered here, like the reference reel (cap height 174 px at 240 px)
TEXT_STYLE = {"font": FONT, "index": 1, "var": None, "size": 240, "color": "#ffffff", "hl": None, "stroke": 0,
              "stroke_color": "#000000", "shadow": False, "upper": None, "cx": None, "max_w": 0.9}


def letter_title(t, dur, cache_dir: Path):
    """A title's per letter animation (typewriter, squeeze, stretch, flicker) as a full width alpha clip. Cached."""
    st = {**caption_track.DEFAULT_STYLE, **TEXT_STYLE}
    band_h = int(st["size"] * 2.2)
    words = t["text"].split()
    key = hashlib.md5(f"{words}|{t['anim']}|{dur:.2f}|{sorted(st.items())}".encode()).hexdigest()[:16]
    cache_dir.mkdir(parents=True, exist_ok=True)
    png = cache_dir / f"t{key}.png"
    if not png.exists():
        caption_track._frame(words, None, st, W, band_h).save(png)
    return caption_track.anim_clip(png, t["anim"], dur, png.with_suffix(".mov"), FPS, (words, st, W, band_h)), band_h


BEHIND_Y = 0.3  # giant word center, a third down: the speaker's head covers part of it


def behind_png(text, dx, dy, cache_dir: Path):
    """Full frame RGBA: the title as one giant white uppercase line, fit to 94% of the width."""
    text = text.upper()
    path = cache_dir / ("b" + hashlib.md5(f"{text}|{dx}|{dy}".encode()).hexdigest()[:16] + ".png")
    if path.exists():
        return path
    cache_dir.mkdir(parents=True, exist_ok=True)
    size = 560
    while size > 120 and font(size).getlength(text) > W * 0.94:
        size -= 20
    img = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    ImageDraw.Draw(img).text((W / 2 + dx, H * BEHIND_Y + dy), text, font=font(size), anchor="mm", fill="white")
    img.save(path)
    return path


def plan_behind(titles, spans, segs, src, data):
    """Which full segments draw a behind title: {k: (matte, png, local from, local to)}. A title that touches a split
    segment, overlaps another behind title, or has no person matte is left undrawn (it falls back to a headline)."""
    out = {}
    for t in titles:
        if not t["behind"]:
            continue
        ov = [k for k, (a, b, _) in enumerate(spans) if min(b, t["b"]) - max(a, t["a"]) > 0.01]
        if not ov or any(spans[k][2] or k in out for k in ov):
            continue
        try:
            mattes = {k: face_.segment_matte(src, segs[k]["s"], segs[k]["e"], cache_dir=data / "cache" / "mattes") for k in ov}
        except Exception as e:
            print("behind title fallback:", e)
            continue
        if all(mattes.values()):
            png = behind_png(t["text"], t["x"], t["y"], data / "cache" / "headlines")
            for k in ov:
                a0 = spans[k][0]
                out[k] = (mattes[k], png, max(t["a"], a0) - a0, min(t["b"], spans[k][1]) - a0)
            t["drawn"] = True
    return out


def cover_center_crop(img: Image.Image):
    s = max(W / img.width, H / img.height)
    img = img.resize((round(img.width * s), round(img.height * s)), Image.LANCZOS)
    x, y = (img.width - W) // 2, (img.height - H) // 2
    return img.crop((x, y, x + W, y + H))


def clip_box(p, t):
    """crop=w:h:x:y of the clip playing at source time t (joined clips share one canvas, remix.join), None for a single take."""
    c = next((c for c in p.get("clips") or [] if c["s"] <= t < c["e"]), None)
    full = (int(p["source"].get("width") or 0), int(p["source"].get("height") or 0))
    return f"crop={c['w']}:{c['h']}:{c['x']}:{c['y']}" if c and (c["w"], c["h"]) != full else None


def cutaway_box(p, b):
    """The slice of the clip a cutaway shows: frame shaped, full height or width, centered on b.focus (0..1)."""
    t = float(b["src"]) + float(b.get("dur", 2.0)) / 2
    c = next((c for c in p.get("clips") or [] if c["s"] <= t < c["e"]), None)
    if not c:
        return None
    w, h = min(c["w"], round(c["h"] * W / H)) // 2 * 2, min(c["h"], round(c["w"] * H / W)) // 2 * 2
    x = min(c["w"] - w, max(0, round(num(b.get("focus"), 0.5) * c["w"] - w / 2))) // 2 * 2
    return f"crop={w}:{h}:{c['x'] + x}:{c['y'] + (c['h'] - h) // 2 // 2 * 2}"


def make_cover(src: Path, src_t: float, title: str, out: Path, box=None):
    """Frame from the source at src_t (same center crop as the render, no captions), lowercase title with soft shadow.
    Skipped when out was already made from the same (source, src_t, title)."""
    key, keyf = f"{src.name}|{src_t:.3f}|{title}", out.with_suffix(".key")
    if out.exists() and keyf.exists() and keyf.read_text() == key:
        return
    frame = out.with_suffix(".frame.png")
    subprocess.run([FFMPEG, "-y", "-v", "error", "-ss", f"{src_t:.3f}", "-i", str(src), "-frames:v", "1", *(["-vf", box] if box else []), str(frame)], check=True)
    img = cover_center_crop(Image.open(frame).convert("RGB"))
    frame.unlink(missing_ok=True)
    title = (title or "").lower().strip()
    if title:
        f = font(120)
        lines_, cur = [], ""
        for word in title.split():
            trial = (cur + " " + word).strip()
            if cur and f.getlength(trial) > W * 0.84:
                lines_.append(cur)
                cur = word
            else:
                cur = trial
        lines_.append(cur)
        lh = 138
        y0 = int(H * 0.30) - lh * len(lines_) // 2
        shadow = Image.new("RGBA", (W, H), (0, 0, 0, 0))
        text = Image.new("RGBA", (W, H), (0, 0, 0, 0))
        ds, dt = ImageDraw.Draw(shadow), ImageDraw.Draw(text)
        for k, ln in enumerate(lines_):
            x, y = (W - f.getlength(ln)) / 2, y0 + k * lh
            ds.text((x + 4, y + 6), ln, font=f, fill=(0, 0, 0, 190))
            dt.text((x, y), ln, font=f, fill="white")
        img = Image.alpha_composite(img.convert("RGBA"), shadow.filter(ImageFilter.GaussianBlur(14)))
        img = Image.alpha_composite(img, text).convert("RGB")
    img.save(out, quality=92)
    keyf.write_text(key)


class Cancelled(Exception):
    pass


def run_ffmpeg(args, dur, progress=None, job=None):
    """Run ffmpeg with -progress, calling progress(0..1) at most ~2/s. job = {"procs": [], "cancel": bool}: the Popen
    is listed there so a canceller can kill it; a killed run raises Cancelled."""
    args = args[:1] + ["-nostats", "-progress", "pipe:1"] + args[1:]
    with tempfile.TemporaryFile() as err:
        proc = subprocess.Popen(args, stdout=subprocess.PIPE, stderr=err, text=True)
        procs = job["procs"] if job else []
        procs.append(proc)
        if job and job.get("cancel"):
            proc.kill()
        last = 0.0
        try:
            for line in proc.stdout:
                if progress and line.startswith("out_time_us=") and time.time() - last >= 0.5:
                    try:
                        progress(max(0.0, min(1.0, int(line[12:]) / 1e6 / max(dur, 0.01))))
                        last = time.time()
                    except ValueError:
                        pass
            proc.wait()
        finally:
            procs.remove(proc)
        if job and job.get("cancel") or proc.returncode < 0:
            raise Cancelled()
        if proc.returncode:
            err.seek(0)
            raise RuntimeError("ffmpeg failed: " + err.read().decode(errors="replace").strip()[-1500:])


def seq_settings(p):
    """A project's sequence settings, cleaned (see clean_seq)."""
    return clean_seq(p.get("sequence_settings") or {})


def clean_seq(d):
    """A sequence settings dict cleaned: even w/h 240..4096, fps and sample rate from the allowed lists."""
    s = {**SEQ_DEFAULT, **d}
    even = lambda v, d: max(240, min(4096, round(num(v, d) / 2) * 2))
    fps = num(s["fps"], 30)
    return {"w": even(s["w"], 1080), "h": even(s["h"], 1920), "fps": min(FPS_OK, key=lambda f: abs(f - fps)),
            "sample_rate": int(s["sample_rate"]) if num(s["sample_rate"]) in SR_OK else 48000,
            "scale": min(max(num(s["scale"], 1.0), 0.1), 4.0), "x": num(s["x"]), "y": num(s["y"]), "punch_ins": s["punch_ins"] is not False}


_frame_gate = threading.Condition()
TRACK_OFF = ("v3", "v2", "v1", "a1", "a3")  # timeline tracks with an eye (video) or mute (audio) in p.hidden


def tracks_off(p):
    """p with its hidden tracks left out of the render: v3 b-roll, v2 titles and headlines, v1 the video (black),
    a1 the voice, a3 sound effects. (captions and music have their own switches: captions.enabled, music.volume)"""
    hid = set(p.get("hidden") or [])
    if not hid:
        return p
    p = {**p}
    if "v3" in hid:
        p["broll"] = []
    if "v2" in hid:
        p["titles"] = []
        p["segments"] = [{k: v for k, v in g.items() if k != "title"} for g in p["segments"]]
    if "v1" in hid:
        p["segments"] = [{**g, "opacity": 0.0} for g in p["segments"]]
    if "a1" in hid:
        p["mute_voice"] = True
    if "a3" in hid:
        p["sfx"] = []
    return p


_frame_users = [None, 0]  # (settings key, renders using it)


def render(p: dict, *args, **kw):
    """_render with the frame globals (W, H, FPS, SR, card and title positions) set from p's sequence settings.
    ponytail: module globals, so renders with different settings take turns; same settings (hook variants) run together.
    A non 9:16 frame draws every segment full frame and skips behind the speaker titles (the split cards and the giant
    word are laid out for 9:16); those titles fall back to headlines."""
    global W, H, FPS, SR, SAFE_W, SAFE_CX, TOP_CARD, BOT_CARD, CAP_Y_SPLIT, HEAD_Y, TEXT_Y
    ss = seq_settings(p)
    key = tuple(ss.values())
    with _frame_gate:
        _frame_gate.wait_for(lambda: _frame_users[1] == 0 or _frame_users[0] == key)
        if _frame_users[1] == 0:
            w, h = ss["w"], ss["h"]
            kx, ky = w / 1080, h / 1920
            W, H, FPS, SR = w, h, ss["fps"], ss["sample_rate"]
            SAFE_W, SAFE_CX = int(W * 0.8), int(W * 0.46)
            TOP_CARD = tuple(round(v * k) // 2 * 2 for v, k in zip((40, 250, 1000, 790), (kx, ky, kx, ky)))
            BOT_CARD = tuple(round(v * k) // 2 * 2 for v, k in zip((40, 1160, 1000, 720), (kx, ky, kx, ky)))
            CAP_Y_SPLIT = (TOP_CARD[1] + TOP_CARD[3] + BOT_CARD[1]) // 2
            HEAD_Y, TEXT_Y = round(150 * ky), round(453 * ky)
        _frame_users[:] = [key, _frame_users[1] + 1]
    try:
        p = tracks_off(p)
        if (ss["scale"], ss["x"], ss["y"], ss["punch_ins"]) != (1.0, 0.0, 0.0, True):  # sequence frame: on top of every clip
            p = {**p, "segments": [{**g, "scale": num(g.get("scale", 1.0), 1.0) * ss["scale"], "x": num(g.get("x")) + ss["x"],
                                    "y": num(g.get("y")) + ss["y"], **({} if ss["punch_ins"] else {"zoom": 1.0})} for g in p["segments"]]}
        if abs(ss["w"] / ss["h"] - 9 / 16) > 0.01:
            p = {**p, "segments": [{**g, "layout": "full"} for g in p["segments"]],
                 "titles": [{**t, "behind": False} for t in p.get("titles") or []]}
        return _render(p, *args, **kw)
    finally:
        with _frame_gate:
            _frame_users[1] -= 1
            _frame_gate.notify_all()


def _render(p: dict, pdir: Path, data: Path, music_file: Path | None, out: Path, sfx_files: dict | None = None,
           progress=None, job=None, music_gain_db=0.0):
    """One ffmpeg pass: per-segment seeked inputs -> scale/crop/zoom -> concat -> broll -> captions -> music -> sfx.
    sfx_files: {name: path} for p.sfx. progress/job: see run_ffmpeg. music_gain_db: the track's loudness match
    (pipeline.music_gain), applied with music.volume."""
    src = pdir / p["source"]["file"]
    vo = pdir / "voice_only.mov"  # remove background music: demucs vocals (pipeline.run_render makes it), cut below
    vo = vo if (p.get("audio") or {}).get("remove_music") and vo.exists() else None
    segs = p["segments"]
    if not segs:
        raise ValueError("nothing kept to render")
    total = cuts.out_duration(segs)
    args, fc = [FFMPEG, "-y", "-v", "error"], []
    spans, acc = [], 0.0  # (out start, out end, is split) per segment
    for g in segs:
        spans.append((acc, acc + cuts.seg_dur(g), g.get("layout") == "split"))
        acc += cuts.seg_dur(g)
    n = len(segs)
    frame = split_frame(pdir / "cover.jpg", pdir / "split_frame.png") if any(sp[2] for sp in spans) else None
    frames, nf = [], 0  # one looped split-frame input per split segment, appended after the segment inputs
    sw, sh = int(p["source"].get("width") or W), int(p["source"].get("height") or H)
    # ponytail: one face box per source, so joined clips go without (captions keep their set height, shots use clip focus)
    face = source_face(src, p["source"].get("duration") or segs[-1]["e"]) if len(p.get("clips") or []) < 2 else None
    src_size = (sw, sh)

    titles = [title_of(t) for t in p.get("titles") or [] if str(t.get("text") or "").strip()]
    behind = plan_behind(titles, spans, segs, src, data)  # seg k -> (matte, png, local from, local to)

    for k, g in enumerate(segs):
        args += ["-ss", f"{g['s']:.3f}", "-t", f"{g['e'] - g['s']:.3f}", "-i", str(src)]
        vk = f"pre{k}" if k in behind else f"v{k}"
        sp, od = cuts.speed(g), cuts.seg_dur(g)  # od: output seconds after speed
        iv = f"{k}:v"
        if sp != 1:
            fc.append(f"[{k}:v]setpts=(PTS-STARTPTS)/{sp:.6f}[sv{k}]")
            iv = f"sv{k}"
        sw, sh = src_size
        box = clip_box(p, (g["s"] + g["e"]) / 2)
        if box:  # the clip's own picture, without the canvas it shares with the others
            fc.append(f"[{iv}]{box}[bx{k}]")
            iv, (sw, sh) = f"bx{k}", map(int, box[5:].split(":")[:2])
        if spans[k][2]:
            cw, ch = BOT_CARD[2], BOT_CARD[3]
            fi, nf = n + nf, nf + 1
            frames += ["-loop", "1", "-framerate", str(FPS), "-t", f"{od:.3f}", "-i", str(frame)]
            x, y, w, h = face_.crop_for(face, sw, sh, cw / ch, FACE_BIAS, g["zoom"])
            if has_xform(g):  # transform the speaker inside the bottom card
                fc.append(f"[{iv}]crop={w}:{h}:{x}:{y}[cr{k}]")
                fc += place(f"cr{k}", g, w, h, cw, ch, 1.0, od, f"pl{k}")
                fc.append(f"[pl{k}]pad={W}:{H}:{BOT_CARD[0]}:{BOT_CARD[1]}:black[sp{k}]")
            else:
                fc.append(f"[{iv}]crop={w}:{h}:{x}:{y},scale={cw}:{ch}:flags=lanczos,"
                          f"setsar=1,fps={FPS},pad={W}:{H}:{BOT_CARD[0]}:{BOT_CARD[1]}:black[sp{k}]")
            fc.append(f"[sp{k}][{fi}:v]overlay=0:0:shortest=1,setsar=1,format=yuv420p[v{k}]")
        elif has_xform(g) and not plain_fit(g):
            fc += place(iv, g, sw, sh, W, H, g["zoom"], od, vk)
        elif plain_fit(g):  # whole picture inside the frame, black bars: scale + pad, no overlay (233 overlays hung ffmpeg)
            fc.append(f"[{iv}]scale={W}:{H}:force_original_aspect_ratio=decrease:flags=lanczos,pad={W}:{H}:(ow-iw)/2:(oh-ih)/2:black,setsar=1,fps={FPS},format=yuv420p[{vk}]")
        else:
            zw, zh = round(W * g["zoom"] / 2) * 2, round(H * g["zoom"] / 2) * 2
            fc.append(f"[{iv}]scale={zw}:{zh}:force_original_aspect_ratio=increase,crop={W}:{H},setsar=1,fps={FPS},format=yuv420p[{vk}]")
        if k in behind:  # giant word between the background and the person cut out by the matte (same geometry chain)
            matte, png, lo, hi = behind[k]
            mi, ti, nf = n + nf, n + nf + 1, nf + 2
            frames += ["-i", str(matte), "-loop", "1", "-framerate", str(FPS), "-t", f"{od:.3f}", "-i", str(png)]
            mv = f"{mi}:v"
            if sp != 1:
                fc.append(f"[{mi}:v]setpts=(PTS-STARTPTS)/{sp:.6f}[smv{k}]")
                mv = f"smv{k}"
            if has_xform(g):
                fc += place(mv, g, sw, sh, W, H, g["zoom"], od, f"m{k}", matte=True)
            else:
                fc.append(f"[{mv}]scale={zw}:{zh}:force_original_aspect_ratio=increase,crop={W}:{H},setsar=1,fps={FPS},format=gray[m{k}]")
            en = f"between(t,{lo:.3f},{hi:.3f})"
            fc += [f"[pre{k}]split[bg{k}][fg{k}]", f"[bg{k}][{ti}:v]overlay=0:0:enable='{en}'[bt{k}]",
                   f"[fg{k}][m{k}]alphamerge[fa{k}]", f"[bt{k}][fa{k}]overlay=0:0:enable='{en}',format=yuv420p[v{k}]"]
        if color_chain(g):
            fc.append(f"[v{k}]{color_chain(g)}[v{k}c]")
        fc.append(f"[{k}:a]aresample={SR},aformat=channel_layouts=stereo{',' + cuts.atempo(sp) if sp != 1 else ''}{',volume=0' if p.get('mute_voice') or g.get('mute') else ''}[a{k}]")
    args += frames
    fc.append("".join(f"[v{k}{'c' if color_chain(g) else ''}][a{k}]" for k, g in enumerate(segs)) + f"concat=n={n}:v=1:a=1[vc][ac]")
    v, idx = "vc", n + nf

    def windows(a0, b0, split):
        return [(max(a, a0), min(b, b0)) for a, b, sp in spans if sp == split and min(b, b0) - max(a, a0) > 0.01]

    def enable(ws):
        return "+".join(f"between(t,{a:.3f},{b:.3f})" for a, b in ws)

    for k, b in enumerate(p.get("broll") or []):
        own = "src" in b  # a cutaway to the project's own footage, from source second b.src
        f = src if own else data / "broll" / b["file"]
        if not f.exists():
            continue
        at, dur = float(b["at"]), float(b.get("dur", 2.0))
        if own:
            args += ["-ss", f"{float(b['src']):.3f}", "-t", f"{dur:.3f}", "-i", str(f)]
        elif Path(b["file"]).suffix.lower() in IMAGE_EXT:
            args += ["-loop", "1", "-framerate", str(FPS), "-t", f"{dur:.3f}", "-i", str(f)]
        else:
            args += ["-ss", f"{float(b.get('in') or 0):.3f}", "-t", f"{dur:.3f}", "-i", str(f)]
        cards = windows(at, at + dur, True)
        box = own and not cards and cutaway_box(p, b) or own and clip_box(p, float(b["src"]) + dur / 2)
        pre = f"{box}," if box else ""
        if not cards:
            fc.append(f"[{idx}:v]{pre}scale={W}:{H}:force_original_aspect_ratio=increase,crop={W}:{H},setsar=1,fps={FPS},format=yuva420p,setpts=PTS-STARTPTS+{at:.3f}/TB[b{k}]")
            fc.append(f"[{v}][b{k}]overlay=0:0:eof_action=pass:enable='between(t,{at:.3f},{at + dur:.3f})'[vb{k}]")
            v, idx = f"vb{k}", idx + 1
            continue
        # split segments show the b-roll in the rounded top card, full segments fullscreen
        tw, th = TOP_CARD[2], TOP_CARD[3]
        args += ["-loop", "1", "-framerate", str(FPS), "-t", f"{dur:.3f}", "-i", str(mask_png(tw, th, data / "cache" / "masks"))]
        fulls = windows(at, at + dur, False)
        fc.append(f"[{idx}:v]{pre}split=2[bf{k}][bc{k}]")
        fc.append(f"[bc{k}]scale={tw}:{th}:force_original_aspect_ratio=increase,crop={tw}:{th},setsar=1,fps={FPS}[bcs{k}]")
        fc.append(f"[{idx + 1}:v]format=gray[bm{k}]")
        fc.append(f"[bcs{k}][bm{k}]alphamerge,setpts=PTS-STARTPTS+{at:.3f}/TB[bca{k}]")
        fc.append(f"[{v}][bca{k}]overlay={TOP_CARD[0]}:{TOP_CARD[1]}:eof_action=pass:enable='{enable(cards)}'[vbc{k}]")
        v = f"vbc{k}"
        if fulls:
            fc.append(f"[bf{k}]scale={W}:{H}:force_original_aspect_ratio=increase,crop={W}:{H},setsar=1,fps={FPS},format=yuva420p,setpts=PTS-STARTPTS+{at:.3f}/TB[b{k}]")
            fc.append(f"[{v}][b{k}]overlay=0:0:eof_action=pass:enable='{enable(fulls)}'[vb{k}]")
            v = f"vb{k}"
        else:
            fc.append(f"[bf{k}]nullsink")
        idx += 2

    # headlines: segment titles, then p.titles on top (a title window hides the segment headline under it).
    # behind titles drawn in the segment chain are skipped here; ones that couldn't be (split, no matte) draw as headlines
    tw_ = [(t["a"], t["b"]) for t in titles]
    for k, (text, a, b) in enumerate(headline_windows(p, spans)):
        en = f"between(t,{a:.3f},{b:.3f})" + (f"*not({enable(tw_)})" if tw_ else "")
        args += ["-i", str(headline_png(text, data / "cache" / "headlines"))]
        fc.append(f"[{v}][{idx}:v]overlay=x=(W-w)/2:y='max(40,{HEAD_Y}-h/2)':enable='{en}'[vh{k}]")
        v, idx = f"vh{k}", idx + 1
    for k, t in enumerate(t for t in titles if not t.get("drawn")):
        png = plain_png(t["text"], data / "cache" / "headlines", t["scale"], t["rotation"], t["style"]) if t["plain"] else headline_png(t["text"], data / "cache" / "headlines")
        a, b = t["a"], t["b"]
        pos = f"x=(W-w)/2+{t['x']:g}:y='max(40,{HEAD_Y}-h/2)+{t['y']:g}'"
        if t["plain"]:
            pos = f"x=(W-w)/2+{t['x']:g}:y={H * PLAIN['y']:.0f}-h/2+{t['y']:g}"
        if t["plain"] and (t["style"] == "plain" or t["anim"] not in ("pop", "bounce", "fade")):
            args += ["-i", str(png)]
            fc.append(f"[{v}][{idx}:v]overlay=x=(W-w)/2+{t['x']:g}:y={H * PLAIN['y']:.0f}-h/2+{t['y']:g}:enable='between(t,{a:.3f},{b:.3f})'[vtt{k}]")
        elif t["anim"] in caption_track.LETTER_ANIMS:  # docs/text-animations.md: plain white word, no box, centered y 453
            clip, band_h = letter_title(t, b - a, data / "cache" / "headlines")
            args += ["-i", str(clip)]
            fc.append(f"[{idx}:v]setpts=PTS-STARTPTS+{a:.3f}/TB[tc{k}]")
            fc.append(f"[{v}][tc{k}]overlay=x={t['x']:g}:y={TEXT_Y - band_h // 2 + t['y']:g}:eof_action=pass:"
                      f"enable='between(t,{a:.3f},{b:.3f})'[vtt{k}]")
        elif t["anim"] in ("pop", "bounce", "fade"):
            clip = caption_track.anim_clip(png, t["anim"], b - a, png.with_name(f"{png.stem}_{t['anim']}_{b - a:.2f}.mov"), FPS)
            args += ["-i", str(clip)]
            fc.append(f"[{idx}:v]setpts=PTS-STARTPTS+{a:.3f}/TB[tc{k}]")
            fc.append(f"[{v}][tc{k}]overlay={pos}:eof_action=pass:enable='between(t,{a:.3f},{b:.3f})'[vtt{k}]")
        else:
            args += ["-i", str(png)]
            fc.append(f"[{v}][{idx}:v]overlay={pos}:enable='between(t,{a:.3f},{b:.3f})'[vtt{k}]")
        v, idx = f"vtt{k}", idx + 1

    cap = p.get("captions") or {}
    cues = caption_track.word_cues(p["words"], segs, int(cap.get("max_words", 3)), drop_fillers=bool(cap.get("drop_fillers"))) if cap.get("enabled", True) else []
    work = None
    if cues:  # one alpha track for every caption, moved per cue by an x/y expression (split vs full, face safe)
        y_c = H * float(cap.get("position", 0.70))
        st = caption_style(cap, y_c)
        cap_h = int(st["size"] * 1.3) + 2 * st["stroke"]
        pos = []
        for cue in cues:
            a0 = cue[0][1]
            k = next((k for k, (s0, s1, _) in enumerate(spans) if s0 <= a0 + 0.01 < s1), len(spans) - 1)
            if spans[k][2]:
                pos.append((W // 2 - SAFE_CX, CAP_Y_SPLIT - round(y_c)))
            else:
                pos.append((0, face_.caption_safe_y(full_face(face, sw, sh, segs[k]["zoom"]), H, cap_h, y_c) - round(y_c)))
        work = Path(tempfile.mkdtemp(prefix="captrack_"))
        mov, y_top = caption_track.render_track(cues, total, st, work / "captions.mov", W, H, FPS, work, data / "cache" / "captrack")
        args += ["-i", str(mov)]
        starts = [cue[0][1] for cue in cues]
        dx, dy = num(cap.get("x")), num(cap.get("y"))  # captions.x/y: px nudge on top of the automatic placement
        rot, src = num(cap.get("rotation")), f"{idx}:v"
        if abs(rot) > 0.05:  # captions.rotation (degrees): turn the band about its center, grown to a square so no ink is cut
            bh = max(2, 2 * (round(y_c) - y_top))
            side = math.ceil(math.hypot(W, bh))
            fc.append(f"[{idx}:v]rotate=a={rot:g}*PI/180:c=none:ow={side}:oh={side}[caprot]")
            src, dx, y_top = "caprot", dx - (side - W) / 2, y_top - (side - bh) / 2
        fc.append(f"[{v}][{src}]overlay=x='{dx:g}+{offset_expr([(a, x) for a, (x, _) in zip(starts, pos)])}'"
                  f":y='{y_top + dy:g}+{offset_expr([(a, y) for a, (_, y) in zip(starts, pos)])}'"
                  f":eval=frame:eof_action=pass[vcap]")
        v, idx = "vcap", idx + 1

    ac = "ac"
    vcut = None
    if vo:  # swap the recording's audio for the vocals, cut the same way (233 inputs of the voice file hung ffmpeg, so one audio only pass)
        vcut = voice_cut(vo, segs, p)
        args += ["-i", str(vcut)]
        fc += ["[ac]anullsink", f"[{idx}:a]anull[acx]"]
        ac, idx = "acx", idx + 1
    a = ac
    cv = (p.get("audio") or {}).get("clean_voice", "off")
    if cv in voice._LEVELS:  # voice only, before music and sfx join it
        fc.append(f"[{ac}]{voice.clean_voice_filter(cv)}[acv]")
        a = "acv"
    m = p.get("music") or {}
    if music_file:
        args += ["-stream_loop", "-1", "-ss", f"{max(0.0, float(m.get('start') or 0)):.3f}", "-i", str(music_file)]  # music.start = song section
        fc.append(f"[{idx}:a]aresample={SR},aformat=channel_layouts=stereo,volume={float(m.get("volume", 0.25)):.3f}"
                  + (f",volume={music_gain_db:.2f}dB" if music_gain_db else "") + "[mv]")
        if m.get("duck", True):
            fc.append(f"[{a}]asplit=2[voice][side]")
            fc.append("[mv][side]sidechaincompress=threshold=0.05:ratio=4:attack=20:release=400[md]")
            fc.append("[voice][md]amix=inputs=2:duration=first:normalize=0[am]")
        else:
            fc.append(f"[{a}][mv]amix=inputs=2:duration=first:normalize=0[am]")
        a, idx = "am", idx + 1

    # sfx go on after the music duck, so they never pump the music. each one delayed to its output time.
    fx = [(x, (sfx_files or {}).get(x.get("name"))) for x in p.get("sfx") or []]
    fx = [(x, f) for x, f in fx if f and f.exists() and 0 <= float(x["at"]) < total]
    for k, (x, f) in enumerate(fx):
        ms = round(float(x["at"]) * 1000)
        args += ["-i", str(f)]
        fc.append(f"[{idx}:a]aresample={SR},aformat=channel_layouts=stereo,volume={float(x.get('gain_db', -14)):.1f}dB,adelay={ms}:all=1[sx{k}]")
        idx += 1
    if fx:
        fc.append(f"[{a}]" + "".join(f"[sx{k}]" for k in range(len(fx))) + f"amix=inputs={len(fx) + 1}:duration=first:normalize=0[asx]")
        a = "asx"

    # ig plays reels near -14 LUFS, -1 dBTP (docs/editing-research.md). loudnorm upsamples to 192k, back to 48k for aac
    fc.append(f"[{a}]loudnorm=I=-14:TP=-1.5:LRA=11,aresample={SR}[aout]")
    a = "aout"
    args += ["-filter_complex", ";".join(fc), "-map", f"[{v}]", "-map", f"[{a}]", "-t", f"{total:.3f}",
             "-c:v", "h264_videotoolbox", "-b:v", "24M", "-pix_fmt", "yuv420p", "-r", str(FPS),  # master: well above any export, so exports lose nothing
             "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", str(out)]
    try:
        run_ffmpeg(args, total, progress, job)
    finally:
        if work:
            shutil.rmtree(work, ignore_errors=True)
        if vcut:
            vcut.unlink(missing_ok=True)
    # where the face sits in the output, per segment: exports with fit face follow it (export_args)
    return [[round(a, 3), [round(x, 4) for x in b] if b else None] for (a, _, _), b in zip(spans, (frame_face(face, sw, sh, g) for g in segs))] if face else []


def num(v, d=0.0):
    try:
        return float(v)
    except (TypeError, ValueError):
        return d


XFORM = {"x": 0.0, "y": 0.0, "scale": 1.0, "rotation": 0.0, "opacity": 1.0, "fit": "fill"}  # segment clip transform defaults


def xform(g):
    """The segment's clip transform with defaults filled in (bad values fall back to the default)."""
    out = {}
    for k, d in XFORM.items():
        v = g.get(k, d)
        if k == "fit":
            out[k] = v if v in ("fill", "fit") else d
        else:
            try:
                out[k] = float(v)
            except (TypeError, ValueError):
                out[k] = d
    out["scale"] = min(max(out["scale"], 0.05), 8.0)
    out["opacity"] = min(max(out["opacity"], 0.0), 1.0)
    return out


def voice_cut(vo, segs, p):
    """The vocals file cut and joined like the video segments (speed, mute_voice), as a temp wav: one audio only ffmpeg pass."""
    n = len(segs)
    fc = [f"[0:a]asplit={n}" + "".join(f"[s{k}]" for k in range(n))]
    for k, g in enumerate(segs):
        sp = cuts.speed(g)
        fc.append(f"[s{k}]atrim=start={g['s']:.3f}:end={g['e']:.3f},asetpts=PTS-STARTPTS,aresample={SR},aformat=channel_layouts=stereo"
                  f"{',' + cuts.atempo(sp) if sp != 1 else ''}{',volume=0' if p.get('mute_voice') or g.get('mute') else ''}[c{k}]")
    fc.append("".join(f"[c{k}]" for k in range(n)) + f"concat=n={n}:v=0:a=1[o]")
    fd, name = tempfile.mkstemp(prefix="voicecut_", suffix=".wav")
    os.close(fd)
    subprocess.run([FFMPEG, "-y", "-v", "error", "-i", str(vo), "-filter_complex", ";".join(fc), "-map", "[o]", "-ar", str(SR), name], check=True)
    return Path(name)


def plain_fit(g):
    """fit with nothing else moved: the fast scale+pad path in _render (matte titles still use place())"""
    t = xform(g)
    return t["fit"] == "fit" and {**t, "fit": "fill"} == XFORM and float(g.get("zoom", 1.0)) == 1.0


def has_xform(g):
    return xform(g) != XFORM


COLOR = {"saturation": 1.0, "temperature": 0.0}  # segment color correction defaults


def color(g):
    """The segment's color correction with defaults filled in, clamped: saturation 0..2, temperature -100..100."""
    s, t = num(g.get("saturation", 1.0), 1.0), num(g.get("temperature", 0.0), 0.0)
    return {"saturation": min(max(s, 0.0), 2.0), "temperature": min(max(t, -100.0), 100.0)}


# per clip effects (segments[].effects, names in order), adapted from openreel-video (MIT, Augani), its effects list:
# Gaussian blur, Vignette, Sharpen, Black & white, LUT warm, plus cool and film looks
EFFECTS = {
    "blur": "gblur=sigma=14",
    "vignette": "vignette=angle=PI/4",
    "sharpen": "unsharp=5:5:0.9",
    "bw": "hue=s=0",
    "warm": "colorbalance=rs=0.08:gs=0.02:bs=-0.08:rm=0.05:bm=-0.05",
    "cool": "colorbalance=rs=-0.07:bs=0.08:rm=-0.04:bm=0.06",
    "film": "curves=preset=vintage,eq=contrast=1.06:saturation=0.85,noise=alls=7:allf=t",
}


def effects(g):
    """g's known effect names, deduped, in order."""
    v = g.get("effects")
    return list(dict.fromkeys(e for e in v if e in EFFECTS)) if isinstance(v, list) else []


def color_chain(g):
    """ffmpeg filters for g's color correction then its effects, "" at defaults. temperature +100 = 3000 K (warm), -100 = 10000 K."""
    c, f = color(g), []
    if c["saturation"] != 1.0:
        f.append(f"eq=saturation={c['saturation']:.3f}")
    if c["temperature"]:
        f.append(f"colortemperature=temperature={6500 - c['temperature'] * 35:.0f}")
    f += [EFFECTS[e] for e in effects(g)]
    return ",".join(f)


def place(src, g, sw, sh, cw, ch, zoom, dur, out, matte=False):
    """Filter lines putting `src` (sw x sh) on a black cw x ch canvas with g's transform: fill/fit, scale (x zoom),
    rotation, x/y px offset from center, opacity (over black). matte=True keeps a gray matte aligned with the video."""
    t = xform(g)
    base = (max if t["fit"] == "fill" else min)(cw / sw, ch / sh) * t["scale"] * zoom
    fw, fh = max(2, round(sw * base / 2) * 2), max(2, round(sh * base / 2) * 2)
    fmt = "gray" if matte else "rgba"
    chain = f"[{src}]scale={fw}:{fh}:flags=lanczos,setsar=1,fps={FPS},format={fmt}"
    if t["rotation"]:
        a = t["rotation"] * 3.141592653589793 / 180
        chain += f",rotate={a:.6f}:ow=rotw({a:.6f}):oh=roth({a:.6f}):c={'black' if matte else 'none'}"
    if t["opacity"] < 1 and not matte:
        chain += f",colorchannelmixer=aa={t['opacity']:.3f}"
    return [chain + f"[{out}f]", f"color=c=black:s={cw}x{ch}:r={FPS}:d={dur:.3f}[{out}b]",
            f"[{out}b][{out}f]overlay=x=(W-w)/2+{t['x']:.1f}:y=(H-h)/2+{t['y']:.1f}:shortest=1,setsar=1,"
            f"format={'gray' if matte else 'yuv420p'}[{out}]"]


def source_face(src, dur):
    """Median face box over the whole video, cached next to it (face.py). None when there's no face or no detector."""
    try:
        return face_.face_box(src, 0, float(dur), samples=5)
    except Exception as e:  # ponytail: one box for the take, per-segment boxes if speakers move around a lot
        print("face detect failed:", e)
        return None


def full_face(face, sw, sh, zoom):
    """Source face box -> output frame coords for a full layout segment (scale to fill W*zoom x H*zoom, center crop)."""
    if face is None:
        return None
    s = max(W * zoom / sw, H * zoom / sh)
    w, h = W / s, H / s
    return face_.face_in_crop(face, ((sw - w) / 2, (sh - h) / 2, w, h), sw, sh)


def offset_expr(points):
    """Piecewise ffmpeg expression of t from [(start, value)] sorted by start: value from its start until the next start.
    0 runs are skipped, equal neighbours merged, so an all-zero list is a plain 0."""
    runs = []
    for a, val in points:
        if runs and runs[-1][2] == val:
            continue
        if runs:
            runs[-1][1] = a
        runs.append([a, None, val])
    terms = [f"{val}*gte(t,{a:.3f})" + (f"*lt(t,{b:.3f})" if b is not None else "") for a, b, val in runs if val]
    return "+".join(terms) or "0"


def frame_face(face, sw, sh, g):
    """Source face box -> where it lands in the rendered 1080x1920 frame for segment g (full or split), or None."""
    if face is None:
        return None
    if g.get("layout") != "split":
        return full_face(face, sw, sh, g["zoom"])
    cx, cy, w, h = BOT_CARD
    fc = face_.face_in_crop(face, face_.crop_for(face, sw, sh, w / h, FACE_BIAS, g["zoom"]), sw, sh)
    return ((cx + fc[0] * w) / W, (cy + fc[1] * h) / H, fc[2] * w / W, fc[3] * h / H)


# ---------- exports: fast transcodes of the master out.mp4 ----------

PRESETS = [  # key, label, w, h, aspect, codec, fit default
    ("reels", "Instagram Reels", 1080, 1920, "9:16", "h264", None),
    ("tiktok", "TikTok", 1080, 1920, "9:16", "h264", None),
    ("shorts", "YouTube Shorts", 1080, 1920, "9:16", "h264", None),
    ("feed", "Feed post 4:5", 1080, 1350, "4:5", "h264", "blur"),  # blur stays the default: face crops the master,
                                                                     # which can cut burned-in captions and headlines
    ("square", "Square 1:1", 1080, 1080, "1:1", "h264", "blur"),
    ("landscape", "Landscape 16:9", 1920, 1080, "16:9", "h264", "blur"),
    ("uhd", "4K vertical", 2160, 3840, "9:16", "hevc", None),
    ("small", "Small share", 720, 1280, "9:16", "h264", None),
    ("master", "Master ProRes", 1080, 1920, "9:16", "prores", None),
    ("audio", "Audio only", None, None, None, "aac", None),
]
QUALITIES = ("high", "balanced", "small")
H264_MBPS = {"high": 17, "balanced": 10, "small": 4}      # at 1080x1920, scaled by pixel count^0.75, hevc x0.6
SMALL_MBPS = {"high": 1.6, "balanced": 0.9, "small": 0.6}  # small preset: ~8 MB a minute at balanced
PRORES = {"high": ("hq", 176), "balanced": ("standard", 117), "small": ("lt", 82)}  # profile, ~mbps at 1080x1920 30p
AUDIO_K = {"high": 256, "balanced": 192, "small": 128}


def preset(key):
    x = next((x for x in PRESETS if x[0] == key), None)
    if x is None:
        return None
    k, label, w, h, aspect, codec, fit_ = x
    return {"key": k, "label": label, "w": w, "h": h, "aspect": aspect, "codec": codec, "fit": fit_,
            "ext": "m4a" if codec == "aac" else "mov" if codec == "prores" else "mp4",
            "est_mbps": round(video_mbps(k, codec, w, h, "balanced") + audio_k(k, "balanced") / 1000, 2)}


def presets():
    return [preset(x[0]) for x in PRESETS]


def audio_k(key, quality):
    return 96 if key == "small" else AUDIO_K[quality]


def video_mbps(key, codec, w, h, quality):
    if codec == "aac":
        return 0.0
    if codec == "prores":
        return PRORES[quality][1] * (w * h / (W * H))
    if key == "small":
        return SMALL_MBPS[quality]
    return round(H264_MBPS[quality] * (w * h / (W * H)) ** 0.75 * (0.6 if codec == "hevc" else 1), 1)


def export_args(src: Path, out: Path, pr: dict, fit_, quality, fps, rng, faces=None, master=(1080, 1920)):
    """ffmpeg args for one export of the master src. rng = (s, e) in output seconds or None.
    fit_ face: a crop that moves per segment to keep the face in frame. faces = render()'s [[out_t, box|None]];
    a segment without a box (or no faces at all) gets the plain center crop."""
    args = [FFMPEG, "-y", "-v", "error"]
    if rng:
        args += ["-ss", f"{rng[0]:.3f}", "-t", f"{rng[1] - rng[0]:.3f}"]
    args += ["-i", str(src)]
    ak = f"{audio_k(pr['key'], quality)}k"
    if pr["codec"] == "aac":
        return args + ["-vn", "-c:a", "aac", "-b:a", ak, "-movflags", "+faststart", str(out)]
    w, h = pr["w"], pr["h"]
    W, H = master  # the master's frame (sequence settings), not the render globals
    rate = f",fps={fps}" if fps else ""
    if w * H == h * W:  # same aspect as the master: plain scale
        vf = f"scale={w}:{h}:flags=lanczos,setsar=1{rate}"
    elif fit_ == "crop":
        vf = f"scale={w}:{h}:force_original_aspect_ratio=increase:flags=lanczos,crop={w}:{h},setsar=1{rate}"
    elif fit_ == "face":
        x0, y0, cw, ch = face_.crop_for(None, W, H, w / h, 0.5)
        off = rng[0] if rng else 0.0
        pts = [(max(0.0, t - off), face_.crop_for(tuple(b) if b else None, W, H, w / h, 0.5)[:2]) for t, b in faces or []]
        xe = offset_expr([(t, x - x0) for t, (x, _) in pts])
        ye = offset_expr([(t, y - y0) for t, (_, y) in pts])
        vf = f"crop={cw}:{ch}:x='{x0}+{xe}':y='{y0}+{ye}',scale={w}:{h}:flags=lanczos,setsar=1{rate}"
    else:  # blur: a blurred, darkened fill behind the fit-scaled frame. blur at quarter size, it's soft anyway
        bw, bh = w // 8 * 2, h // 8 * 2
        vf = (f"split[bg][fg];[bg]scale={bw}:{bh}:force_original_aspect_ratio=increase,crop={bw}:{bh},boxblur=10:2,"
              f"eq=brightness=-0.12,scale={w}:{h}[b];[fg]scale={w}:{h}:force_original_aspect_ratio=decrease:flags=lanczos[f];"
              f"[b][f]overlay=(W-w)/2:(H-h)/2,setsar=1{rate}")
    args += ["-vf", vf]
    if pr["codec"] == "prores":
        args += ["-c:v", "prores_videotoolbox", "-profile:v", PRORES[quality][0], "-pix_fmt", "p210le"]
    else:
        mb = video_mbps(pr["key"], pr["codec"], w, h, quality)
        args += ["-c:v", f"{pr['codec']}_videotoolbox", "-b:v", f"{mb}M", "-maxrate", f"{mb * 1.5:.1f}M",
                 "-bufsize", f"{mb * 2:.1f}M", "-pix_fmt", "yuv420p"]
        args += ["-tag:v", "hvc1"] if pr["codec"] == "hevc" else ["-profile:v", "high"]
    return args + ["-c:a", "aac", "-b:a", ak, "-movflags", "+faststart", str(out)]
