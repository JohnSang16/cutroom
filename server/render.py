"""ffmpeg render + Pillow captions/cover. No libass/drawtext in this ffmpeg build, so all text is PNG overlays."""
import hashlib
import shutil
import subprocess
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
}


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


def cover_center_crop(img: Image.Image):
    s = max(W / img.width, H / img.height)
    img = img.resize((round(img.width * s), round(img.height * s)), Image.LANCZOS)
    x, y = (img.width - W) // 2, (img.height - H) // 2
    return img.crop((x, y, x + W, y + H))


def make_cover(src: Path, src_t: float, title: str, out: Path):
    """Frame from the source at src_t (same center crop as the render, no captions), lowercase title with soft shadow."""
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


def render(p: dict, pdir: Path, data: Path, music_file: Path | None, out: Path):
    """One ffmpeg pass: per-segment seeked inputs -> scale/crop/zoom -> concat -> broll -> captions -> music."""
    src = pdir / p["source"]["file"]
    segs = p["segments"]
    if not segs:
        raise ValueError("nothing kept to render")
    total = cuts.out_duration(segs)
    args, fc = [FFMPEG, "-y", "-v", "error"], []

    for k, g in enumerate(segs):
        args += ["-ss", f"{g['s']:.3f}", "-t", f"{g['e'] - g['s']:.3f}", "-i", str(src)]
        zw, zh = round(W * g["zoom"] / 2) * 2, round(H * g["zoom"] / 2) * 2
        fc.append(f"[{k}:v]scale={zw}:{zh}:force_original_aspect_ratio=increase,crop={W}:{H},setsar=1,fps={FPS},format=yuv420p[v{k}]")
        fc.append(f"[{k}:a]aresample=48000,aformat=channel_layouts=stereo[a{k}]")
    n = len(segs)
    fc.append("".join(f"[v{k}][a{k}]" for k in range(n)) + f"concat=n={n}:v=1:a=1[vc][ac]")
    v, idx = "vc", n

    for k, b in enumerate(p.get("broll") or []):
        f = data / "broll" / b["file"]
        if not f.exists():
            continue
        at, dur = float(b["at"]), float(b.get("dur", 2.0))
        if Path(b["file"]).suffix.lower() in IMAGE_EXT:
            args += ["-loop", "1", "-framerate", str(FPS), "-t", f"{dur:.3f}", "-i", str(f)]
        else:
            args += ["-t", f"{dur:.3f}", "-i", str(f)]
        fc.append(f"[{idx}:v]scale={W}:{H}:force_original_aspect_ratio=increase,crop={W}:{H},setsar=1,fps={FPS},format=yuva420p,setpts=PTS-STARTPTS+{at:.3f}/TB[b{k}]")
        fc.append(f"[{v}][b{k}]overlay=0:0:eof_action=pass:enable='between(t,{at:.3f},{at + dur:.3f})'[vb{k}]")
        v, idx = f"vb{k}", idx + 1

    cap = p.get("captions") or {}
    if cap.get("enabled", True):
        y_c = H * float(cap.get("position", 0.70))
        for k, (text, a, b) in enumerate(cuts.cues(p["words"], segs, int(cap.get("max_words", 3)))):
            args += ["-i", str(caption_png(text, data / "cache" / "captions", cap.get("style", "bold")))]
            fc.append(f"[{v}][{idx}:v]overlay=x='max(20,{SAFE_CX}-w/2)':y={y_c:.0f}-h/2:enable='between(t,{a:.3f},{b:.3f})'[vt{k}]")
            v, idx = f"vt{k}", idx + 1

    a = "ac"
    m = p.get("music") or {}
    if music_file:
        args += ["-stream_loop", "-1", "-i", str(music_file)]
        fc.append(f"[{idx}:a]aresample=48000,aformat=channel_layouts=stereo,volume={float(m.get('volume', 0.12)):.3f}[mv]")
        if m.get("duck", True):
            fc.append("[ac]asplit=2[voice][side]")
            fc.append("[mv][side]sidechaincompress=threshold=0.03:ratio=8:attack=20:release=400[md]")
            fc.append("[voice][md]amix=inputs=2:duration=first:normalize=0[am]")
        else:
            fc.append("[ac][mv]amix=inputs=2:duration=first:normalize=0[am]")
        a = "am"

    args += ["-filter_complex", ";".join(fc), "-map", f"[{v}]", "-map", f"[{a}]", "-t", f"{total:.3f}",
             "-c:v", "h264_videotoolbox", "-b:v", "8M", "-pix_fmt", "yuv420p", "-r", str(FPS),
             "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", str(out)]
    r = subprocess.run(args, capture_output=True, text=True)
    if r.returncode:
        raise RuntimeError("ffmpeg failed: " + r.stderr.strip()[-1500:])
