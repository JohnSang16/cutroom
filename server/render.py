"""ffmpeg render + Pillow captions/cover. No libass/drawtext in this ffmpeg build, so all text is PNG overlays."""
import hashlib
import shutil
import subprocess
import tempfile
import time
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter, ImageFont

import cuts

W, H, FPS = 1080, 1920, 30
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
    "gus": {"file": "Montserrat.ttf", "var": b"ExtraBold", "size": 96, "stroke": 0, "shadow": True, "lower": True},
    "pixel": {"file": "PixelifySans.ttf", "var": b"Medium", "size": 64, "stroke": 0, "shadow": False, "lower": True},
    "regular": {"file": None, "var": None, "size": 52, "stroke": 0, "shadow": True, "lower": True},
    "clean": {"file": None, "var": None, "size": 60, "stroke": 0, "shadow": True, "lower": False},
}

# split layout (styles/hourglass.md): media card on top, speaker card at the bottom, headline in a red box
BG, DOT, RED, BORDER = (10, 10, 10), (30, 30, 30), (216, 31, 38), (255, 255, 255, 56)
TOP_CARD = (40, 250, 1000, 790)    # x, y, w, h
BOT_CARD = (40, 1160, 1000, 720)
RADIUS = 24
CAP_Y_SPLIT = (TOP_CARD[1] + TOP_CARD[3] + BOT_CARD[1]) // 2
HEAD_Y = 150                        # headline center
COVER_BIAS = 0.25                   # top card crop of cover.jpg, keeps its title (at 30% height) whole
FACE_BIAS = 0.3                     # speaker crop in the bottom card: 0 = keep the top of the frame, 0.5 = center


def font(size, style=None):
    st = CAPTION_STYLES.get(style) or CAPTION_STYLES["bold"]
    if st["file"] and (FONTS / st["file"]).exists():
        f = ImageFont.truetype(str(FONTS / st["file"]), size)
        if st["var"]:
            f.set_variation_by_name(st["var"])
        return f
    return ImageFont.truetype(FONT, size, index=0 if style == "regular" else 1)


def caption_png(text, cache_dir: Path, style="bold"):
    """White caption text in the given caption style, cropped to its box. Cached per (style, text)."""
    st = CAPTION_STYLES.get(style) or CAPTION_STYLES["bold"]
    text = text.lower() if st["lower"] else text
    path = cache_dir / (hashlib.md5(f"{style}|{text}".encode()).hexdigest()[:16] + ".png")
    if path.exists():
        return path
    cache_dir.mkdir(parents=True, exist_ok=True)
    size, stroke, pad = st["size"], st["stroke"], 24 if st["shadow"] else 4
    while True:
        f = font(size, style)
        l, t, r, b = f.getbbox(text, stroke_width=stroke)
        if r - l <= SAFE_W or size <= 40:
            break
        size -= 4
    box = (r - l + 2 * pad, b - t + 2 * pad)
    img = Image.new("RGBA", box, (0, 0, 0, 0))
    if st["shadow"]:
        sh = Image.new("RGBA", box, (0, 0, 0, 0))
        ImageDraw.Draw(sh).text((pad - l + 3, pad - t + 5), text, font=f, fill=(0, 0, 0, 170))
        img = sh.filter(ImageFilter.GaussianBlur(8))
    ImageDraw.Draw(img).text((pad - l, pad - t), text, font=f, fill="white", stroke_width=stroke, stroke_fill="black")
    img.save(path)
    return path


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


def cover_center_crop(img: Image.Image):
    s = max(W / img.width, H / img.height)
    img = img.resize((round(img.width * s), round(img.height * s)), Image.LANCZOS)
    x, y = (img.width - W) // 2, (img.height - H) // 2
    return img.crop((x, y, x + W, y + H))


def make_cover(src: Path, src_t: float, title: str, out: Path):
    """Frame from the source at src_t (same center crop as the render, no captions), lowercase title with soft shadow.
    Skipped when out was already made from the same (source, src_t, title)."""
    key, keyf = f"{src.name}|{src_t:.3f}|{title}", out.with_suffix(".key")
    if out.exists() and keyf.exists() and keyf.read_text() == key:
        return
    frame = out.with_suffix(".frame.png")
    subprocess.run([FFMPEG, "-y", "-v", "error", "-ss", f"{src_t:.3f}", "-i", str(src), "-frames:v", "1", str(frame)], check=True)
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


def render(p: dict, pdir: Path, data: Path, music_file: Path | None, out: Path, sfx_files: dict | None = None,
           progress=None, job=None):
    """One ffmpeg pass: per-segment seeked inputs -> scale/crop/zoom -> concat -> broll -> captions -> music -> sfx.
    sfx_files: {name: path} for p.sfx. progress/job: see run_ffmpeg."""
    src = pdir / p["source"]["file"]
    segs = p["segments"]
    if not segs:
        raise ValueError("nothing kept to render")
    total = cuts.out_duration(segs)
    args, fc = [FFMPEG, "-y", "-v", "error"], []
    spans, acc = [], 0.0  # (out start, out end, is split) per segment
    for g in segs:
        spans.append((acc, acc + g["e"] - g["s"], g.get("layout") == "split"))
        acc += g["e"] - g["s"]
    n = len(segs)
    frame = split_frame(pdir / "cover.jpg", pdir / "split_frame.png") if any(sp[2] for sp in spans) else None
    frames, nf = [], 0  # one looped split-frame input per split segment, appended after the segment inputs

    for k, g in enumerate(segs):
        args += ["-ss", f"{g['s']:.3f}", "-t", f"{g['e'] - g['s']:.3f}", "-i", str(src)]
        if spans[k][2]:
            cw, ch = BOT_CARD[2], BOT_CARD[3]
            zw, zh = round(cw * g["zoom"] / 2) * 2, round(ch * g["zoom"] / 2) * 2
            fi, nf = n + nf, nf + 1
            frames += ["-loop", "1", "-framerate", str(FPS), "-t", f"{g['e'] - g['s']:.3f}", "-i", str(frame)]
            fc.append(f"[{k}:v]scale={zw}:{zh}:force_original_aspect_ratio=increase,crop={cw}:{ch}:(iw-{cw})/2:(ih-{ch})*{FACE_BIAS},"
                      f"setsar=1,fps={FPS},pad={W}:{H}:{BOT_CARD[0]}:{BOT_CARD[1]}:black[sp{k}]")
            fc.append(f"[sp{k}][{fi}:v]overlay=0:0:shortest=1,setsar=1,format=yuv420p[v{k}]")
        else:
            zw, zh = round(W * g["zoom"] / 2) * 2, round(H * g["zoom"] / 2) * 2
            fc.append(f"[{k}:v]scale={zw}:{zh}:force_original_aspect_ratio=increase,crop={W}:{H},setsar=1,fps={FPS},format=yuv420p[v{k}]")
        fc.append(f"[{k}:a]aresample=48000,aformat=channel_layouts=stereo[a{k}]")
    args += frames
    fc.append("".join(f"[v{k}][a{k}]" for k in range(n)) + f"concat=n={n}:v=1:a=1[vc][ac]")
    v, idx = "vc", n + nf

    def windows(a0, b0, split):
        return [(max(a, a0), min(b, b0)) for a, b, sp in spans if sp == split and min(b, b0) - max(a, a0) > 0.01]

    def enable(ws):
        return "+".join(f"between(t,{a:.3f},{b:.3f})" for a, b in ws)

    for k, b in enumerate(p.get("broll") or []):
        f = data / "broll" / b["file"]
        if not f.exists():
            continue
        at, dur = float(b["at"]), float(b.get("dur", 2.0))
        if Path(b["file"]).suffix.lower() in IMAGE_EXT:
            args += ["-loop", "1", "-framerate", str(FPS), "-t", f"{dur:.3f}", "-i", str(f)]
        else:
            args += ["-t", f"{dur:.3f}", "-i", str(f)]
        cards = windows(at, at + dur, True)
        if not cards:
            fc.append(f"[{idx}:v]scale={W}:{H}:force_original_aspect_ratio=increase,crop={W}:{H},setsar=1,fps={FPS},format=yuva420p,setpts=PTS-STARTPTS+{at:.3f}/TB[b{k}]")
            fc.append(f"[{v}][b{k}]overlay=0:0:eof_action=pass:enable='between(t,{at:.3f},{at + dur:.3f})'[vb{k}]")
            v, idx = f"vb{k}", idx + 1
            continue
        # split segments show the b-roll in the rounded top card, full segments fullscreen
        tw, th = TOP_CARD[2], TOP_CARD[3]
        args += ["-loop", "1", "-framerate", str(FPS), "-t", f"{dur:.3f}", "-i", str(mask_png(tw, th, data / "cache" / "masks"))]
        fulls = windows(at, at + dur, False)
        fc.append(f"[{idx}:v]split=2[bf{k}][bc{k}]")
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

    # headlines: segment titles, then p.titles on top (a title window hides the segment headline under it)
    titles = [(str(t["text"]), float(t["at"]), float(t["at"]) + float(t.get("dur", 3.0))) for t in p.get("titles") or [] if t.get("text")]
    tw_ = [(a, b) for _, a, b in titles]
    for k, (text, a, b) in enumerate(headline_windows(p, spans)):
        en = f"between(t,{a:.3f},{b:.3f})" + (f"*not({enable(tw_)})" if tw_ else "")
        args += ["-i", str(headline_png(text, data / "cache" / "headlines"))]
        fc.append(f"[{v}][{idx}:v]overlay=x=(W-w)/2:y='max(40,{HEAD_Y}-h/2)':enable='{en}'[vh{k}]")
        v, idx = f"vh{k}", idx + 1
    for k, (text, a, b) in enumerate(titles):
        args += ["-i", str(headline_png(text, data / "cache" / "headlines"))]
        fc.append(f"[{v}][{idx}:v]overlay=x=(W-w)/2:y='max(40,{HEAD_Y}-h/2)':enable='between(t,{a:.3f},{b:.3f})'[vtt{k}]")
        v, idx = f"vtt{k}", idx + 1

    cap = p.get("captions") or {}
    if cap.get("enabled", True):
        y_c = H * float(cap.get("position", 0.70))
        for k, (text, a, b) in enumerate(cuts.cues(p["words"], segs, int(cap.get("max_words", 3)))):
            args += ["-i", str(caption_png(text, data / "cache" / "captions", cap.get("style", "bold")))]
            split = next((sp for s0, s1, sp in spans if s0 <= a + 0.01 < s1), False)
            pos = f"x=(W-w)/2:y={CAP_Y_SPLIT}-h/2" if split else f"x='max(20,{SAFE_CX}-w/2)':y={y_c:.0f}-h/2"
            fc.append(f"[{v}][{idx}:v]overlay={pos}:enable='between(t,{a:.3f},{b:.3f})'[vt{k}]")
            v, idx = f"vt{k}", idx + 1

    a = "ac"
    m = p.get("music") or {}
    if music_file:
        args += ["-stream_loop", "-1", "-ss", f"{max(0.0, float(m.get('start') or 0)):.3f}", "-i", str(music_file)]  # music.start = song section
        fc.append(f"[{idx}:a]aresample=48000,aformat=channel_layouts=stereo,volume={float(m.get('volume', 0.12)):.3f}[mv]")
        if m.get("duck", True):
            fc.append("[ac]asplit=2[voice][side]")
            fc.append("[mv][side]sidechaincompress=threshold=0.03:ratio=8:attack=20:release=400[md]")
            fc.append("[voice][md]amix=inputs=2:duration=first:normalize=0[am]")
        else:
            fc.append("[ac][mv]amix=inputs=2:duration=first:normalize=0[am]")
        a, idx = "am", idx + 1

    # sfx go on after the music duck, so they never pump the music. each one delayed to its output time.
    fx = [(x, (sfx_files or {}).get(x.get("name"))) for x in p.get("sfx") or []]
    fx = [(x, f) for x, f in fx if f and f.exists() and 0 <= float(x["at"]) < total]
    for k, (x, f) in enumerate(fx):
        ms = round(float(x["at"]) * 1000)
        args += ["-i", str(f)]
        fc.append(f"[{idx}:a]aresample=48000,aformat=channel_layouts=stereo,volume={float(x.get('gain_db', -14)):.1f}dB,adelay={ms}:all=1[sx{k}]")
        idx += 1
    if fx:
        fc.append(f"[{a}]" + "".join(f"[sx{k}]" for k in range(len(fx))) + f"amix=inputs={len(fx) + 1}:duration=first:normalize=0[asx]")
        a = "asx"

    # ig plays reels near -14 LUFS, -1 dBTP (docs/editing-research.md). loudnorm upsamples to 192k, back to 48k for aac
    fc.append(f"[{a}]loudnorm=I=-14:TP=-1:LRA=11,aresample=48000[aout]")
    a = "aout"
    args += ["-filter_complex", ";".join(fc), "-map", f"[{v}]", "-map", f"[{a}]", "-t", f"{total:.3f}",
             "-c:v", "h264_videotoolbox", "-b:v", "8M", "-pix_fmt", "yuv420p", "-r", str(FPS),
             "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", str(out)]
    run_ffmpeg(args, total, progress, job)


# ---------- exports: fast transcodes of the master out.mp4 ----------

PRESETS = [  # key, label, w, h, aspect, codec, fit default
    ("reels", "Instagram Reels", 1080, 1920, "9:16", "h264", None),
    ("tiktok", "TikTok", 1080, 1920, "9:16", "h264", None),
    ("shorts", "YouTube Shorts", 1080, 1920, "9:16", "h264", None),
    ("feed", "Feed post 4:5", 1080, 1350, "4:5", "h264", "blur"),
    ("square", "Square 1:1", 1080, 1080, "1:1", "h264", "blur"),
    ("landscape", "Landscape 16:9", 1920, 1080, "16:9", "h264", "blur"),
    ("uhd", "4K vertical", 2160, 3840, "9:16", "hevc", None),
    ("small", "Small share", 720, 1280, "9:16", "h264", None),
    ("master", "Master ProRes", 1080, 1920, "9:16", "prores", None),
    ("audio", "Audio only", None, None, None, "aac", None),
]
QUALITIES = ("high", "balanced", "small")
H264_MBPS = {"high": 14, "balanced": 8, "small": 4}      # at 1080x1920, scaled by pixel count^0.75, hevc x0.6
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


def export_args(src: Path, out: Path, pr: dict, fit_, quality, fps, rng):
    """ffmpeg args for one export of the master src. rng = (s, e) in output seconds or None."""
    args = [FFMPEG, "-y", "-v", "error"]
    if rng:
        args += ["-ss", f"{rng[0]:.3f}", "-t", f"{rng[1] - rng[0]:.3f}"]
    args += ["-i", str(src)]
    ak = f"{audio_k(pr['key'], quality)}k"
    if pr["codec"] == "aac":
        return args + ["-vn", "-c:a", "aac", "-b:a", ak, "-movflags", "+faststart", str(out)]
    w, h = pr["w"], pr["h"]
    rate = f",fps={fps}" if fps else ""
    if w * H == h * W:  # same aspect as the master: plain scale
        vf = f"scale={w}:{h}:flags=lanczos,setsar=1{rate}"
    elif fit_ == "crop":
        vf = f"scale={w}:{h}:force_original_aspect_ratio=increase:flags=lanczos,crop={w}:{h},setsar=1{rate}"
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
