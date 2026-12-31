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


FILLERS = {"um", "uh", "umm", "uhh", "er", "erm", "ah", "hmm", "mm"}


def word_cues(words, segs, max_words=3, hold=0.3, drop_fillers=False):
    """cuts.py kept words -> [[(word, out_start, out_end), ...], ...], same grouping and hold as cuts.cues: a cue whose
    next cue starts within `hold` seconds stays up until it does (no flicker). drop_fillers hides kept um/uh words from
    the caption text only (the audio keeps them)."""
    import cuts
    res = []
    for line in cuts.out_lines(words, segs):
        for k in range(0, len(line), max_words):
            grp = []
            for w in line[k:k + max_words]:
                a, b = cuts.to_out(w["s"], segs), cuts.to_out(w["e"], segs)
                t = re.sub(r"[^\w'%$&-]", "", w["w"]).strip()
                if a is not None and b is not None and t and not (drop_fillers and t.lower() in FILLERS):
                    grp.append((t, a, b))
            if grp:
                res.append(grp)
    res.sort(key=lambda g: g[0][1])  # a remix plays shots in another order than they were filmed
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
    txt = [w if st["upper"] is None else w.upper() if st["upper"] else w.lower() for w in words]  # upper None keeps case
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


LETTER_ANIMS = ("typewriter", "squeeze", "stretch", "flicker")  # docs/text-animations.md, per letter, relaid out per frame
ANIMATIONS = ("none", "pop", "bounce", "fade", "karaoke", "rise", "blur") + LETTER_ANIMS
TYPE_STEP, TYPE_PER = 0.066, 0.166  # typewriter: glyph swap tick, time per letter slot
SPRINGS = {"pop": (0.75, 12, 200), "bounce": (0.45, 8, 180)}  # (start scale, damping, stiffness), mass 1
FADE = 0.2
# adapted from openreel-video (MIT, Augani): packages/core/src/text/text-animation.ts "rise" and "blur" entrances.
# (seconds, slide px at size 96, start scale, blur px at size 96), ease out cubic on slide/scale, linear on blur
GLIDES = {"rise": (0.65, 36, 0.88, 8), "blur": (0.5, 0, 1.0, 10)}


def spring(t, damping, stiffness, mass=1.0):
    """Closed form damped spring from 0 to 1 (underdamped, like Remotion's spring()). t in seconds."""
    w0 = math.sqrt(stiffness / mass)
    z = damping / (2 * math.sqrt(stiffness * mass))
    wd = w0 * math.sqrt(1 - z * z)
    return 1 - math.exp(-z * w0 * t) * (math.cos(wd * t) + z * w0 / wd * math.sin(wd * t))


def entry_curve(anim, fps, size=96):
    """Per frame (scale, alpha) of a cue's entry until it settles, (scale, alpha, dy, blur) for GLIDES;
    [] for presets that don't animate. size: font px, GLIDES distances scale with it."""
    if anim in GLIDES:
        secs, dist, s0, bl = GLIDES[anim]
        n, k = max(1, round(secs * fps)), size / 96
        out = []
        for f in range(n):
            p = f / n
            e = 1 - (1 - p) ** 3
            out.append((s0 + (1 - s0) * e, e, dist * k * (1 - e), bl * k * (1 - p)))
        return out
    if anim == "fade":
        n = max(1, round(FADE * fps))
        return [(1.0, f / n) for f in range(n)]
    if anim not in SPRINGS:
        return []
    a, c, k = SPRINGS[anim]
    vals = [a + (1 - a) * spring(f / fps, c, k) for f in range(int(fps * 1.5))]
    n = max((f for f, v in enumerate(vals) if abs(v - 1) >= 0.004), default=-1) + 1
    return [(v, 1.0) for v in vals[:n]]


def _letters(words, st):
    """Final layout of a cue as letters: [(char, x origin, word index)], plus font, baseline, size, stroke."""
    txt = [w if st["upper"] is None else w.upper() if st["upper"] else w.lower() for w in words]
    return txt


def letter_len(anim, n):
    """Seconds a letter animation needs for n letters (spaces excluded)."""
    if anim == "typewriter":
        return n * TYPE_PER
    if anim == "squeeze":
        return 0.82
    if anim == "stretch":
        return stretch_start(n - 1) + 0.4
    return 1.4 if anim == "flicker" else 0.0


def stretch_start(i):
    return 0.0 if i <= 0 else i * 0.1 - 0.033  # 0, 67, 167, 267 ms like the reel


def _flicker_walk(i, seed):
    """Per letter opacity plateaus: a new target every 100 to 200 ms on an upward envelope, eased over 66 ms."""
    import random
    r, t, pts = random.Random(seed * 1009 + i), 0.0, [(0.0, 0.0)]
    while t < 1.4:
        t += r.uniform(0.1, 0.2)
        pts.append((min(t, 1.4), 1.0 if t >= 1.4 else min(1.0, max(0.0, t / 1.4 + r.uniform(-0.3, 0.1)))))
    return pts


def letter_state(anim, i, n, t, seed=0):
    """-> (alpha, scale_x, scale_y, glyph or None for the real letter), or None while hidden. i = letter index."""
    if anim == "typewriter":
        start = i * TYPE_PER
        if t < start:
            return None
        if t >= start + TYPE_PER:
            return (1.0, 1.0, 1.0, None)
        step = int((t - start) / TYPE_STEP)
        import random
        g = random.Random(seed * 7919 + i * 31 + step).choice("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz")
        return ((0.4, 0.7, 1.0)[min(step, 2)], 1.0, 1.0, g)
    if anim == "squeeze":
        return (min(1.0, (t + 1 / 30) / 0.066), 1.0, 1.0, None)
    if anim == "stretch":
        st0 = stretch_start(i)
        if t < st0:
            return None
        u = (t - st0) / 0.4
        e = 1 - 2 ** (-10 * u) if u < 1 else 1.0
        drop = i % 4 != 1 and st0 + 0.3 <= t < st0 + 0.3 + 0.066  # the monitor flicker after it lands
        return (0.35 if drop else 1.0, 1 + 2.5 * (1 - e), 1 - 0.28 * (1 - e), None)
    if anim == "flicker":
        if t >= 1.4:
            return (1.0, 1.0, 1.0, None)
        pts = _flicker_walk(i, seed)
        k = max(j for j, (pt, _) in enumerate(pts) if pt <= t)
        a0 = pts[k - 1][1] if k else 0.0
        return (a0 + (pts[k][1] - a0) * min(1.0, (t - pts[k][0]) / 0.066), 1.0, 1.0, None)
    return (1.0, 1.0, 1.0, None)


def letter_frame(words, active, st, W, band_h, anim, t):
    """One band of a per letter animation at t seconds after the cue (or title) appears: same final layout as _frame,
    each letter drawn on its own with its alpha, stretch and stand in glyph."""
    txt = _letters(words, st)
    line, size, sw = " ".join(txt), st["size"], st["stroke"]
    while True:
        f = _font(st, size)
        l, tp, r, b = f.getbbox(line, stroke_width=sw, anchor="ls")
        if r - l <= W * st["max_w"] or size <= 40:
            break
        size -= 4
    cx = st["cx"] if st.get("cx") is not None else W / 2
    x0, base = cx - (r - l) / 2 - l, band_h / 2 - (tp + b) / 2
    chars = [(c, x0 + f.getlength(line[:k]), line[:k].count(" ")) for k, c in enumerate(line) if c != " "]
    n = len(chars)
    extra = 125 * size / 240 * (1 - min(1.0, (t + 1 / 30) / 0.82)) ** 2.8 if anim == "squeeze" else 0.0
    cap_mid = base + f.getbbox("H", anchor="ls")[1] / 2
    img = Image.new("RGBA", (W, band_h), (0, 0, 0, 0))
    seed = sum(map(ord, line))
    for i, (c, x, wi) in enumerate(chars):
        stt = letter_state(anim, i, n, t, seed)
        if stt is None or stt[0] <= 0.01:
            continue
        a, sx, sy, g = stt
        ch = g or c
        gl, gt, gr, gb = f.getbbox(ch, stroke_width=sw, anchor="ls")
        glyph = Image.new("RGBA", (max(1, gr - gl), max(1, gb - gt)), (0, 0, 0, 0))
        color = st["hl"] if wi == active and st.get("hl") else st["color"]
        ImageDraw.Draw(glyph).text((-gl, -gt), ch, font=f, anchor="ls", fill=color, stroke_width=sw, stroke_fill=st["stroke_color"])
        x += extra * (i - (n - 1) / 2)
        if sx != 1 or sy != 1:  # stretch: x from the glyph's left origin, y about the cap height middle
            glyph = glyph.resize((max(1, round(glyph.width * sx)), max(1, round(glyph.height * sy))), Image.BILINEAR)
            px, py = x + gl * sx, cap_mid + (base + gt - cap_mid) * sy
        else:
            px, py = x + gl, base + gt
        if a < 1:
            glyph.putalpha(glyph.getchannel("A").point(lambda v: round(v * a)))
        px, py = round(px), round(py)
        x1, y1 = min(glyph.width, W - px), min(glyph.height, band_h - py)  # alpha_composite needs it inside the band
        if x1 > max(0, -px) and y1 > max(0, -py):
            glyph = glyph.crop((max(0, -px), max(0, -py), x1, y1))
            img.alpha_composite(glyph, (max(0, px), max(0, py)))
    return img


def entry_len(anim, words, fps, budget=None):
    """-> (frames, time speed) of a cue's entry. Letter animations speed up to fit `budget` seconds (a short cue)."""
    if anim in LETTER_ANIMS:
        secs = letter_len(anim, sum(len(w) for w in words))
        k = max(1.0, secs / budget) if budget else 1.0
        return int(round(secs / k * fps)), k
    return len(entry_curve(anim, fps)), 1.0


def _anim_frame(img, scale, alpha, dy=0.0, blur=0.0):
    """The settled band scaled about its ink center, faded, moved down dy px and blurred. Cheap: a resize of the
    rendered PNG, no relayout."""
    box = img.getbbox()
    out = Image.new("RGBA", img.size, (0, 0, 0, 0))
    if not box or scale <= 0.02:
        return out
    ink = img.crop(box)
    w, h = max(1, round(ink.width * scale)), max(1, round(ink.height * scale))
    ink = ink.resize((w, h), Image.BILINEAR)
    if blur >= 0.5:
        pad = math.ceil(blur * 2)
        ink = _pad(ink, pad).filter(ImageFilter.GaussianBlur(blur))
    if alpha < 1:
        ink.putalpha(ink.getchannel("A").point(lambda v: round(v * alpha)))
    cx, cy = (box[0] + box[2]) / 2, (box[1] + box[3]) / 2 + dy
    w, h = ink.size
    out.paste(ink, (round(cx - w / 2), round(cy - h / 2)), ink)
    return out


def _pad(img, pad):
    """img on a transparent canvas `pad` px larger on every side, so a blur doesn't clip at the ink box."""
    out = Image.new("RGBA", (img.width + 2 * pad, img.height + 2 * pad), (0, 0, 0, 0))
    out.paste(img, (pad, pad))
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
    curve, sk, prev = entry_curve(anim, fps, st["size"]), _key(st, W, band_h), None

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
            words = [w for w, _, _ in cues[ci]]
            n_ent, speed = entry_len(anim, words, fps, 0.7 * (cues[ci][-1][2] - cues[ci][0][1]))
        f = round((t0 - entry) * fps)
        base = None
        while anim != "none" and f < n_ent and t1 - t0 > 1e-4:  # inside the cue's entry: one png per frame
            fp = p.with_name(f"{p.stem}_{anim}{speed:.2f}_{f:02d}.png")
            if not fp.exists():
                tmp = fp.with_name(f".{fp.name}.{id(cues)}.tmp.png")
                if anim in LETTER_ANIMS:
                    img = letter_frame(words, wi, st, W, band_h, anim, f / fps * speed)
                else:
                    base = base or Image.open(p)
                    img = _anim_frame(base, *curve[f])
                img.save(tmp, compress_level=1)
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


def anim_clip(png, anim, dur, out, fps=30, letters=None):
    """A still PNG (title) as a qtrle alpha clip `dur` long that enters with `anim`. Cached by name.
    letters = (words, style, W, band_h) for the per letter animations (png is then the settled _frame)."""
    out = Path(out)
    if out.exists():
        return out
    work = Path(tempfile.mkdtemp(prefix="titleanim_"))
    base, lines = Image.open(png).convert("RGBA"), []
    if anim in LETTER_ANIMS:
        n, k = entry_len(anim, letters[0], fps, 0.8 * dur)
        make = lambda f: letter_frame(letters[0], None, letters[1], letters[2], letters[3], anim, f / fps * k)
    else:
        curve = entry_curve(anim, fps)[:int(dur * fps)]
        n, make = len(curve), lambda f: _anim_frame(base, *curve[f])
    for f in range(n):
        make(f).save(work / f"a{f:03d}.png", compress_level=1)
        lines.append(f"file '{work / f'a{f:03d}.png'}'\nduration {1 / fps:.4f}")
    lines += [f"file '{png}'\nduration {max(dur - n / fps, 1 / fps):.4f}", f"file '{png}'"]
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
    rise = entry_curve("rise", 30)
    assert len(rise) == 20 and rise[0] == (0.88, 0.0, 36.0, 8.0) and all(a[2] >= b[2] for a, b in zip(rise, rise[1:]))
    assert entry_curve("rise", 30, 192)[0][2] == 72.0 and entry_curve("blur", 30)[0][3] == 10.0
    band = _frame(["RISE"], None, DEFAULT_STYLE, 1080, 240)
    moved = _anim_frame(band, *rise[5]).getbbox()
    assert moved and moved[1] > band.getbbox()[1], (moved, band.getbbox())  # starts lower, then rises into place
    assert _anim_frame(band, *entry_curve("blur", 30)[3]).getbbox()[0] < band.getbbox()[0]  # blur spreads past the ink
    for anim in ("pop", "karaoke"):
        c = Path(tempfile.mkdtemp())
        s = time.time()
        mov, _ = render_track(cues, total, {"y": 1500, "anim": anim}, c / "a.mov", cache=c / "cache")
        n = len(list((c / "cache").glob("*.png")))
        print(anim, "pngs", n, "render s", round(time.time() - s, 2))
        na = sum("_pop" in x.name for x in (c / "cache").glob("*.png"))
        assert (na == 0) if anim == "karaoke" else (len(cues) * (len(pop) - 4) <= na <= len(cues) * len(pop)), (anim, na)
    # letter animations: hidden before their slot, settled frame matches the plain frame's ink
    assert letter_state("typewriter", 1, 4, 0.1) is None and letter_state("typewriter", 0, 4, 0.1)[3] is not None
    assert letter_state("typewriter", 0, 4, 0.2) == (1.0, 1.0, 1.0, None) and abs(letter_len("typewriter", 4) - 0.664) < 1e-9
    sx = [letter_state("stretch", 0, 4, f / 30)[1] for f in range(1, 5)]
    assert 2.0 < sx[0] < 3.5 and sx == sorted(sx, reverse=True) and letter_state("stretch", 3, 4, 0.2) is None, sx
    assert letter_state("flicker", 2, 4, 1.5) == (1.0, 1.0, 1.0, None) and letter_state("flicker", 0, 4, 0.0)[0] == 0.0
    fl = [letter_state("flicker", i, 4, 0.5)[0] for i in range(4)]
    assert len(set(round(a, 3) for a in fl)) > 1, fl  # letters don't move in sync
    tst = {**DEFAULT_STYLE, "stroke": 0, "upper": None, "font": "/System/Library/Fonts/HelveticaNeue.ttc", "index": 1, "var": None, "size": 240}
    done = letter_frame(["Text"], None, tst, 1080, 528, "squeeze", 2.0).getbbox()
    plain = _frame(["Text"], None, tst, 1080, 528).getbbox()
    assert all(abs(a - b) <= 3 for a, b in zip(done, plain)), (done, plain)
    w0 = letter_frame(["Text"], None, tst, 1080, 528, "squeeze", 0.033).getbbox()
    assert (w0[2] - w0[0]) > 1.5 * (plain[2] - plain[0]), (w0, plain)  # starts wide tracked
    for anim in LETTER_ANIMS:
        c = Path(tempfile.mkdtemp())
        s = time.time()
        render_track(cues, total, {"y": 1500, "anim": anim}, c / "a.mov", cache=c / "cache")
        print(anim, "pngs", len(list((c / "cache").glob("*.png"))), "render s", round(time.time() - s, 2))
    big = _frame(["a", "WORD"], 1, {**DEFAULT_STYLE, "active_scale": 1.12}, 1080, 240).getbbox()
    small = _frame(["a", "WORD"], 1, DEFAULT_STYLE, 1080, 240).getbbox()
    assert big[2] - big[0] > small[2] - small[0] and big[1] < small[1], (big, small)
    print("caption_track ok")
