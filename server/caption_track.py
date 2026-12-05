"""Active-word caption track: the whole caption layer as ONE alpha video (qtrle .mov), current word highlighted.

    cues = word_cues(words, segs)                       # from cuts.py data, or build [[(word, s, e), ...], ...] yourself
    path, y = render_track(cues, total, style, out_mov, W, H, fps)
    args, frag = overlay_args(path, y, vin="v7", idx=5) # extra ffmpeg inputs + filter fragment

Only the band holding the text is rendered (W x band_h), not the full frame. One PNG per distinct text state, played
by ffmpeg's concat demuxer with durations, so cost is ~PNG count, not frame count."""
import hashlib
import math
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter, ImageFont

FFMPEG = shutil.which("ffmpeg") or "/opt/homebrew/bin/ffmpeg"
FONTS = Path(__file__).resolve().parent / "fonts"
DEFAULT_STYLE = {"font": FONTS / "Montserrat.ttf", "index": 0, "var": b"ExtraBold", "size": 96, "color": "#ffffff", "hl": "#ffd400",
                 "stroke": 8, "stroke_color": "#000000", "shadow": False, "y": 1500, "cx": None, "upper": True, "max_w": 0.8,
                 "gap": 0.28, "anim": "none"}  # anim: one of ANIMATIONS. cx: text center x (None = W/2). hl None = no active word highlight


def word_cues(words, segs, max_words=3, hold=0.3):
    """cuts.py kept words -> [[(word, out_start, out_end), ...], ...], same grouping and hold as cuts.cues: a cue whose
    next cue starts within `hold` seconds stays up until it does (no flicker)."""
    import cuts
    res = []
    for line in cuts.lines(words):
        for k in range(0, len(line), max_words):
            grp = []
            for w in line[k:k + max_words]:
                a, b = cuts.to_out(w["s"], segs), cuts.to_out(w["e"], segs)
                t = re.sub(r"[^\w'%$&-]", "", w["w"]).strip()
                if a is not None and b is not None and t:
                    grp.append((t, a, b))
            if grp:
                res.append(grp)
    for a, b in zip(res, res[1:]):
        if b[0][1] - a[-1][2] < hold:
            a[-1] = (a[-1][0], a[-1][1], b[0][1])
    return res


def _font(st, size):
    f = ImageFont.truetype(str(st["font"]), size, index=st.get("index") or 0)
    if st.get("var"):
        try:
            f.set_variation_by_name(st["var"])
        except Exception:
            pass
    return f


def _frame(words, active, st, W, band_h):
    """One RGBA band: words on one line, ink centered on (cx, band middle), word `active` in the highlight color.
    st["active_scale"] (karaoke) draws the active word that much bigger, on the same baseline."""
    txt = [w.upper() if st["upper"] else w.lower() for w in words]
    line, size, sw = " ".join(txt), st["size"], st["stroke"]
    big = float(st.get("active_scale") or 1.0) if active is not None else 1.0
    while True:
        f = _font(st, size)
        fa = _font(st, round(size * big)) if big != 1.0 else f
        fonts = [fa if i == active else f for i in range(len(txt))]
        sp = f.getlength(" ")
        widths = [fo.getlength(w) for fo, w in zip(fonts, txt)]
        l, t, r, b = f.getbbox(line, stroke_width=sw, anchor="ls")
        ink = sum(widths) + sp * (len(txt) - 1) + 2 * sw
        if ink <= W * st["max_w"] or size <= 40:
            break
        size -= 4
    cx = st["cx"] if st.get("cx") is not None else W / 2
    x0, base = cx - ink / 2 + sw, band_h / 2 - (t + b) / 2
    xs = [x0 + sum(widths[:i]) + sp * i for i in range(len(txt))]
    img = Image.new("RGBA", (W, band_h), (0, 0, 0, 0))
    if st.get("shadow"):
        sh = Image.new("RGBA", (W, band_h), (0, 0, 0, 0))
        ds = ImageDraw.Draw(sh)
        for i, w in enumerate(txt):
            ds.text((xs[i] + 3, base + 5), w, font=fonts[i], anchor="ls", fill=(0, 0, 0, 170))
        img = sh.filter(ImageFilter.GaussianBlur(8))
    d = ImageDraw.Draw(img)
    for i, w in enumerate(txt):
        d.text((xs[i], base), w, font=fonts[i], anchor="ls", fill=st["hl"] if i == active and st.get("hl") else st["color"],
               stroke_width=sw, stroke_fill=st["stroke_color"])
    return img


ANIMATIONS = ("none", "pop", "bounce", "fade", "karaoke")
SPRINGS = {"pop": (0.75, 12, 200), "bounce": (0.45, 8, 180)}  # (start scale, damping, stiffness), mass 1
FADE = 0.2


def spring(t, damping, stiffness, mass=1.0):
    """Closed form damped spring from 0 to 1 (underdamped, like Remotion's spring()). t in seconds."""
    w0 = math.sqrt(stiffness / mass)
    z = damping / (2 * math.sqrt(stiffness * mass))
    wd = w0 * math.sqrt(1 - z * z)
    return 1 - math.exp(-z * w0 * t) * (math.cos(wd * t) + z * w0 / wd * math.sin(wd * t))


def entry_curve(anim, fps):
    """Per frame (scale, alpha) of a cue's entry until it settles; [] for presets that don't animate."""
    if anim == "fade":
        n = max(1, round(FADE * fps))
        return [(1.0, f / n) for f in range(n)]
    if anim not in SPRINGS:
        return []
    a, c, k = SPRINGS[anim]
    vals = [a + (1 - a) * spring(f / fps, c, k) for f in range(int(fps * 1.5))]
    n = max((f for f, v in enumerate(vals) if abs(v - 1) >= 0.004), default=-1) + 1
    return [(v, 1.0) for v in vals[:n]]


def _anim_frame(img, scale, alpha):
    """The settled band scaled about its ink center and faded. Cheap: a resize of the rendered PNG, no relayout."""
    box = img.getbbox()
    out = Image.new("RGBA", img.size, (0, 0, 0, 0))
    if not box or scale <= 0.02:
        return out
    ink = img.crop(box)
    w, h = max(1, round(ink.width * scale)), max(1, round(ink.height * scale))
    ink = ink.resize((w, h), Image.BILINEAR)
    if alpha < 1:
        ink.putalpha(ink.getchannel("A").point(lambda v: round(v * alpha)))
    cx, cy = (box[0] + box[2]) / 2, (box[1] + box[3]) / 2
    out.paste(ink, (round(cx - w / 2), round(cy - h / 2)), ink)
    return out


def _key(st, W, band_h):
    return hashlib.md5(repr(sorted((k, str(v)) for k, v in st.items())).encode() + f"{W}x{band_h}".encode()).hexdigest()[:8]


def timeline(cues, total, gap=0.28):
    """-> [(t0, t1, cue_idx|None, active_word|None)] covering 0..total. Word i is lit from its start until the next word starts."""
    segs, t = [], 0.0
    for ci, cue in enumerate(cues):
        for wi, (_, s, e) in enumerate(cue):
            nxt = cue[wi + 1][1] if wi + 1 < len(cue) else e
            s, nxt = max(s, t), min(max(nxt, s + 0.04), total)
            if s >= total:
                break
            if s > t:
                segs.append((t, s, None, None))
            if nxt > s:
                segs.append((s, nxt, ci, wi))
                t = nxt
    if t < total:
        segs.append((t, total, None, None))
    return segs


def render_track(cues, total, style=None, out=None, W=1080, H=1920, fps=30, work=None, cache=None):
    """Render the alpha track. Returns (mov_path, y_top) where y_top is the overlay y of the band.
    work: per-call scratch (list, blank, mov). cache: where state PNGs are kept across calls (default work)."""
    st = {**DEFAULT_STYLE, **(style or {})}
    band_h = int(st["size"] * 2.2) + 2 * st["stroke"]
    y_top = max(0, min(H - band_h, int(st["y"] - band_h / 2)))
    work = Path(work or tempfile.mkdtemp(prefix="captrack_"))
    work.mkdir(parents=True, exist_ok=True)
    out = Path(out or work / "captions.mov")
    cache = Path(cache or work)
    cache.mkdir(parents=True, exist_ok=True)
    blank = work / "blank.png"
    Image.new("RGBA", (W, band_h), (0, 0, 0, 0)).save(blank)
    pngs, lines = {}, []
    anim = st.get("anim") if st.get("anim") in ANIMATIONS else "none"
    if anim == "karaoke":
        st = {**st, "active_scale": 1.12}
    curve, sk, prev = entry_curve(anim, fps), _key(st, W, band_h), None

    def state_png(ci, wi):
        key = (ci, wi)
        if key not in pngs:  # ponytail: keyed per (cue, word); identical text in two cues renders twice, fine
            words = [w for w, _, _ in cues[ci]]
            p = cache / ("f" + hashlib.md5(f"{words}|{wi}|{sk}".encode()).hexdigest()[:12] + ".png")
            if not p.exists():
                tmp = p.with_name(f".{p.name}.{id(cues)}.tmp.png")  # atomic: parallel renders share the cache
                _frame(words, wi, st, W, band_h).save(tmp)
                tmp.replace(p)
            pngs[key] = p
        return pngs[key]

    for t0, t1, ci, wi in timeline(cues, total, st["gap"]):
        if ci is None:
            lines.append(f"file '{blank}'\nduration {t1 - t0:.4f}")
            prev = None
            continue
        p = state_png(ci, wi)
        if ci != prev:
            entry = t0
        f = round((t0 - entry) * fps)
        base = None
        while curve and f < len(curve) and t1 - t0 > 1e-4:  # inside the cue's entry: one png per frame
            fp = p.with_name(f"{p.stem}_{anim}{f:02d}.png")
            if not fp.exists():
                base = base or Image.open(p)
                tmp = fp.with_name(f".{fp.name}.{id(cues)}.tmp.png")
                _anim_frame(base, *curve[f]).save(tmp, compress_level=1)
                tmp.replace(fp)
            dt = min(1 / fps, t1 - t0)
            lines.append(f"file '{fp}'\nduration {dt:.4f}")
            t0 += dt
            f = max(f + 1, round((t0 - entry) * fps))
        if t1 - t0 <= 1e-4:
            prev = ci
            continue
        prev = ci
        lines.append(f"file '{p}'\nduration {t1 - t0:.4f}")
    lines.append(f"file '{blank}'")  # concat demuxer drops the last duration without a trailing file
    lst = work / "list.txt"
    lst.write_text("\n".join(lines) + "\n")
    r = subprocess.run([FFMPEG, "-v", "error", "-y", "-f", "concat", "-safe", "0", "-i", str(lst), "-vf", f"fps={fps},format=argb",
                        "-t", f"{total:.3f}", "-c:v", "qtrle", str(out)], capture_output=True, text=True)
    if r.returncode:
        raise RuntimeError(r.stderr[-800:])
    return out, y_top


def anim_clip(png, anim, dur, out, fps=30):
    """A still PNG (title) as a qtrle alpha clip `dur` long that enters with `anim` (pop/bounce/fade). Cached by name."""
    out = Path(out)
    if out.exists():
        return out
    work = Path(tempfile.mkdtemp(prefix="titleanim_"))
    base, lines = Image.open(png).convert("RGBA"), []
    curve = entry_curve(anim, fps)[:int(dur * fps)]
    for f, (sc, al) in enumerate(curve):
        _anim_frame(base, sc, al).save(work / f"a{f:02d}.png", compress_level=1)
        lines.append(f"file '{work / f'a{f:02d}.png'}'\nduration {1 / fps:.4f}")
    lines += [f"file '{png}'\nduration {max(dur - len(curve) / fps, 1 / fps):.4f}", f"file '{png}'"]
    (work / "list.txt").write_text("\n".join(lines) + "\n")
    part = out.with_name(f".{out.stem}.{os.getpid()}.tmp.mov")
    r = subprocess.run([FFMPEG, "-v", "error", "-y", "-f", "concat", "-safe", "0", "-i", str(work / "list.txt"),
                        "-vf", f"fps={fps},format=argb", "-t", f"{dur:.3f}", "-c:v", "qtrle", str(part)], capture_output=True, text=True)
    shutil.rmtree(work, ignore_errors=True)
    if r.returncode:
        raise RuntimeError(r.stderr[-800:])
    part.replace(out)
    return out


def overlay_args(track, y_top, vin, idx, vout=None):
    """-> (extra ffmpeg input args, filter fragment). `vin` = current video label, `idx` = the new input's index."""
    vout = vout or f"{vin}cap"
    return ["-i", str(track)], f"[{vin}][{idx}:v]overlay=0:{y_top}:eof_action=pass:shortest=0[{vout}]", vout


if __name__ == "__main__":
    import json
    # 25s reel, ~2.5 words/s, groups of 3
    cues, t = [], 0.3
    for g in range(21):
        grp = []
        for k in range(3):
            grp.append((("word%d" % (g * 3 + k)) if k else "Hello", round(t, 3), round(t + 0.3, 3)))
            t += 0.4
        cues.append(grp)
        t += 0.1 if g % 4 else 0.5
    total = 25.0
    tl = timeline(cues, total)
    assert tl[0][0] == 0 and abs(tl[-1][1] - total) < 1e-6
    assert all(abs(a[1] - b[0]) < 1e-9 for a, b in zip(tl, tl[1:])), "timeline has gaps/overlaps"
    s = time.time()
    mov, y = render_track(cues, total, {"y": 1500}, Path(tempfile.mkdtemp()) / "c.mov")
    dt = time.time() - s
    pr = json.loads(subprocess.run([shutil.which("ffprobe") or "/opt/homebrew/bin/ffprobe", "-v", "error", "-select_streams", "v", "-count_packets",
                                    "-show_entries", "stream=codec_name,pix_fmt,width,height,nb_read_packets,duration", "-of", "json", str(mov)],
                                   capture_output=True, text=True).stdout)["streams"][0]
    print("track", pr, "size MB", round(mov.stat().st_size / 1e6, 1), "render s", round(dt, 2), "states", len(tl))
    assert pr["codec_name"] == "qtrle" and abs(float(pr["duration"]) - total) < 0.1 and int(pr["nb_read_packets"]) >= 740
    # composite onto a test video, frame at 1.0s must differ from a no-caption render
    src = Path(__file__).parent / "test_media" / "portrait.mp4"
    args, frag, vo = overlay_args(mov, y, "0:v", 1)
    o = Path(tempfile.mkdtemp()) / "o.png"
    r = subprocess.run([FFMPEG, "-v", "error", "-y", "-i", str(src), *args, "-filter_complex", frag, "-map", f"[{vo}]",
                        "-ss", "1.0", "-frames:v", "1", str(o)], capture_output=True, text=True)
    assert r.returncode == 0 and o.exists(), r.stderr
    print("composite frame:", o)
    # animation presets: springs overshoot then settle at 1, fade ramps, only entry frames are extra pngs
    pop, bounce = entry_curve("pop", 30), entry_curve("bounce", 30)
    assert 1.04 < max(v for v, _ in pop) < 1.08 and 1.15 < max(v for v, _ in bounce) < 1.25, (pop, bounce)
    assert pop[0][0] == 0.75 and len(pop) < 30 and entry_curve("none", 30) == entry_curve("karaoke", 30) == []
    assert [a for _, a in entry_curve("fade", 30)] == [0, 1 / 6, 2 / 6, 3 / 6, 4 / 6, 5 / 6]
    for anim in ("pop", "karaoke"):
        c = Path(tempfile.mkdtemp())
        s = time.time()
        mov, _ = render_track(cues, total, {"y": 1500, "anim": anim}, c / "a.mov", cache=c / "cache")
        n = len(list((c / "cache").glob("*.png")))
        print(anim, "pngs", n, "render s", round(time.time() - s, 2))
        na = sum("_pop" in x.name for x in (c / "cache").glob("*.png"))
        assert (na == 0) if anim == "karaoke" else (len(cues) * (len(pop) - 4) <= na <= len(cues) * len(pop)), (anim, na)
    big = _frame(["a", "WORD"], 1, {**DEFAULT_STYLE, "active_scale": 1.12}, 1080, 240).getbbox()
    small = _frame(["a", "WORD"], 1, DEFAULT_STYLE, 1080, 240).getbbox()
    assert big[2] - big[0] > small[2] - small[0] and big[1] < small[1], (big, small)
    print("caption_track ok")
