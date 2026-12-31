"""Study v2: measure a reference reel's edit (cuts, punch ins, sfx hits, music tempo and level, caption look) into a
recipe.json, and apply a recipe to a project as one undo step. Measurements come from the signal; claude only names
and classifies (chat.ask), and is skipped when it is off.

    rec = measure(sid)          # POST /api/study/{sid}/recipe, saved to data/study/<sid>/recipe.json
    p = apply(pid, sid)         # POST /api/projects/{pid}/apply-recipe"""
import json
import re
import subprocess
from datetime import datetime, timezone

import numpy
from PIL import Image

import caption_track
import chat
import cuts
import pipeline as pl
import render
import structure
import study

SR, NFFT, HOP = 22050, 1024, 256
NO_BED = -35.0  # dB under the voice
MUSIC_REF = (0.25, -21.0)  # music.volume 0.25 sits about 21 dB under the voice (measured, see CONTRACT.md)


# ---------- picture ----------

def scene_cuts(video, fps, thresh=0.3):
    """ffmpeg scene score cuts, as frame / fps rounded down."""
    r = subprocess.run([render.FFMPEG, "-v", "info", "-i", str(video), "-an", "-vf", f"select='gt(scene,{thresh})',showinfo",
                        "-f", "null", "-"], capture_output=True, text=True, timeout=600)
    return [int(float(t) * fps + 1e-6) / fps for t in re.findall(r"pts_time:([\d.]+)", r.stderr)]


def gray_frames(video, w=72, h=128):
    r = subprocess.run([render.FFMPEG, "-v", "error", "-i", str(video), "-an", "-vf", f"scale={w}:{h},format=gray",
                        "-f", "rawvideo", "-"], capture_output=True, timeout=600)
    return numpy.frombuffer(r.stdout, numpy.uint8).reshape(-1, h, w).astype(numpy.float32)


def zoom_of(a, b):
    """Is b a scaled crop of a? -> zoom (>1 punch in, <1 zoom out) or None. Tries scales 1.05..1.5 around 9 centers."""
    h, w = a.shape
    plain = numpy.abs(a - b).mean()
    if plain < 2:
        return None
    best = (plain, None)
    for src, dst, inv in ((a, b, False), (b, a, True)):
        im = Image.fromarray(src.astype(numpy.uint8))
        for z in numpy.arange(1.05, 1.51, 0.025):
            cw, ch = w / z, h / z
            for fx in (0.4, 0.5, 0.6):
                for fy in (0.4, 0.5, 0.6):
                    x0, y0 = min(max(fx * w - cw / 2, 0), w - cw), min(max(fy * h - ch / 2, 0), h - ch)
                    c = numpy.asarray(im.resize((w, h), Image.BILINEAR, box=(x0, y0, x0 + cw, y0 + ch)), numpy.float32)
                    e = numpy.abs(c - dst).mean()
                    if e < best[0]:
                        best = (e, 1 / z if inv else z)
    return round(float(best[1]), 3) if best[1] and best[0] < 0.55 * plain else None


def picture(video, fps):
    """-> (cuts, punch_ins). A scene change that is really a scale jump of the same shot counts as a punch in."""
    fr = gray_frames(video)
    d = numpy.r_[0, numpy.abs(numpy.diff(fr, axis=0)).mean(axis=(1, 2))]
    cuts_, punch = [], []
    jumps = set(round(t * fps) for t in scene_cuts(video, fps))
    jumps |= {i for i in range(2, len(d) - 2) if d[i] > max(4.0, 4 * numpy.median(d[max(0, i - 15):i + 15]))}
    last = -99
    for i in sorted(jumps):
        if not 2 <= i < len(fr) - 2 or i - last < 3:
            continue
        last = i
        z = zoom_of(fr[i - 2], fr[i + 1])
        t = i / fps
        if z and abs(z - 1) >= 0.04:
            punch.append({"at": round(t, 3), "zoom": z})
        elif d[i] > 12:
            cuts_.append(round(t, 3))
    return cuts_, punch


# ---------- sound ----------

def stft_mag(x):
    win = numpy.hanning(NFFT).astype(numpy.float32)
    n = max(0, (len(x) - NFFT) // HOP + 1)
    idx = numpy.arange(NFFT)[None, :] + HOP * numpy.arange(n)[:, None]
    return numpy.abs(numpy.fft.rfft(x[idx] * win, axis=1)) if n else numpy.zeros((0, NFFT // 2 + 1))


def peaks(env, thresh, gap):
    """Local maxima of env above thresh (array or float), at least gap frames apart."""
    out = []
    for i in range(1, len(env) - 1):
        if env[i] > (thresh[i] if hasattr(thresh, "__len__") else thresh) and env[i] >= env[i - 1] and env[i] > env[i + 1]:
            if out and i - out[-1] < gap:
                if env[i] > env[out[-1]]:
                    out[-1] = i
                continue
            out.append(i)
    return out


def bpm(x):
    """Tempo from the autocorrelation of the low band (kick) onset envelope. None without a clear pulse."""
    mag = stft_mag(x)
    if len(mag) < 200:
        return None
    lo = mag[:, : int(200 * NFFT / SR) + 1].sum(axis=1)
    env = numpy.maximum(0, numpy.diff(lo, prepend=lo[0]))
    env = env - env.mean()
    ac = numpy.correlate(env, env, "full")[len(env) - 1:]
    fps = SR / HOP
    lags = numpy.arange(int(fps * 60 / 180), int(fps * 60 / 70) + 1)
    if ac[0] <= 0 or lags[-1] >= len(ac):
        return None
    k = lags[numpy.argmax(ac[lags])]
    if ac[k] / ac[0] < 0.08:
        return None
    return round(float(60 * fps / k), 1)


def db(v):
    return 20 * numpy.log10(max(float(v), 1e-9))


def sound(x, words):
    """-> (voice_db, hits [{at, role, level_db, dur, centroid}], music {bpm, level_db}). Hits are high band onsets
    in the pauses between words that stand out from the bed; levels are RMS dB against the voice."""
    fps = SR / HOP
    mag = stft_mag(x)
    t = numpy.arange(len(mag)) / fps
    frame_rms = numpy.sqrt((mag ** 2).sum(axis=1) * 2) / NFFT
    in_word = numpy.zeros(len(mag), bool)
    for w in words:
        in_word[(t >= w["s"] - 0.08) & (t <= w["e"] + 0.15)] = True  # whisper ends words early: guard the tail
    voice = numpy.percentile(frame_rms[in_word], 95) if in_word.any() else frame_rms.max()
    hi = mag[:, int(2000 * NFFT / SR):]
    flux = numpy.maximum(0, numpy.diff(hi, axis=0, prepend=hi[:1])).sum(axis=1)
    bed = numpy.median(flux[~in_word]) if (~in_word).any() else numpy.median(flux)
    cand = [i for i in peaks(flux, 4 * bed + 1e-9, int(0.25 * fps)) if not in_word[i]]
    hits = []
    freqs = numpy.fft.rfftfreq(NFFT, 1 / SR)
    for i in cand:
        if hits and t[i] < hits[-1]["at"] + max(hits[-1]["dur"], 0.15):
            continue  # an onset inside the last hit's tail is the same sound
        j = min(len(mag), i + int(1.5 * fps))
        pk = i + int(numpy.argmax(frame_rms[i:j]))
        env = frame_rms[i:j]
        quiet = numpy.nonzero(env < frame_rms[pk] * 0.1)[0]
        dur = (quiet[0] if len(quiet) else len(env)) / fps
        if dur < 0.03:
            continue  # a one frame spike: a consonant or a click in the take, not a placed sound
        spec = mag[pk]
        centroid = float((freqs * spec).sum() / max(spec.sum(), 1e-9))
        flat = float(numpy.exp(numpy.log(spec + 1e-9).mean()) / max(spec.mean(), 1e-9))
        pre = frame_rms[max(0, i - int(1.2 * fps)):max(1, i - int(0.1 * fps))]
        rising = len(pre) > 10 and pre[-5:].mean() > 4 * max(pre[:5].mean(), 1e-9)
        role = ("riser" if rising else "ui" if dur < 0.15 else "impact" if centroid < 1500 else
                "reward" if flat < 0.05 else "whoosh")
        hits.append({"at": round(float(t[i]), 3), "role": role, "level_db": round(float(db(frame_rms[pk]) - db(voice)), 1),
                     "dur": round(float(dur), 2), "centroid": round(centroid)})
    pause = ~in_word
    for h in hits:
        pause[(t >= h["at"] - 0.1) & (t <= h["at"] + h["dur"] + 0.1)] = False
    music_db = round(float(db(numpy.median(frame_rms[pause])) - db(voice)), 1) if pause.sum() > fps else None
    return round(float(db(voice)), 1), hits, {"bpm": bpm(x), "level_db": music_db}


# ---------- recipe ----------

def name_with_claude(rec, s):
    """claude names what the numbers can't: sfx roles (it sees the features), caption look, music mood."""
    ed = ((s.get("result") or {}).get("editing") or {})
    prompt = f"""You classify a measured edit of a short form reel so another reel can copy it.
Measured sfx hits (seconds, our guessed role, length, spectral centroid Hz, level vs voice dB):
{json.dumps([{k: h[k] for k in ("at", "role", "dur", "centroid", "level_db")} for h in rec["sfx"]])}
Notes from an earlier frame by frame read of the reel: captions: {ed.get('captions')!r}; sound: {ed.get('sound')!r}.
Transcript: {" ".join(x["text"] for x in study.get(s["id"]).get("transcript") or [])[:2500]!r}
Answer with ONLY JSON:
{{"sfx": [{{"i": <index into the hits>, "role": "whoosh"|"impact"|"riser"|"ui"|"reward"|"meme"|"music"}}],
 "captions": {{"max_words": 1..6, "style": one of {list(render.CAPTION_STYLES)}, "case": "upper"|"lower"|"mixed",
              "position": 0.3..0.9 (center y as a fraction of the height), "animation": one of {list(caption_track.ANIMATIONS)}}} or null,
 "mood": one of {list(chat.MOODS)}}}
Use "music" for a hit that is really a beat of the music bed. Only change a role when the numbers or notes support it."""
    out = chat.ask(prompt)
    roles = {x.get("i"): x.get("role") for x in out.get("sfx") or [] if isinstance(x, dict)}
    rec["sfx"] = [h | ({"role": roles[k]} if roles.get(k) in structure.SFX_UNDER else {}) for k, h in enumerate(rec["sfx"])
                  if roles.get(k) != "music"]
    rec["captions"] = clean_captions(out.get("captions"))
    rec["music"]["mood"] = out.get("mood") if out.get("mood") in chat.MOODS else None
    rec["source"] = "measured+claude"
    return rec


def clean_captions(c):
    if not isinstance(c, dict):
        return None
    out = {}
    if isinstance(c.get("max_words"), (int, float)):
        out["max_words"] = int(min(6, max(1, c["max_words"])))
    if c.get("style") in render.CAPTION_STYLES:
        out["style"] = c["style"]
    if c.get("case") in ("upper", "lower", "mixed"):
        out["case"] = c["case"]
    if isinstance(c.get("position"), (int, float)):
        out["position"] = round(min(0.9, max(0.3, float(c["position"]))), 2)
    if c.get("animation") in caption_track.ANIMATIONS:
        out["animation"] = c["animation"]
    return out or None


def measure(sid, name=True):
    """Measure the study's video into recipe.json (name=False: numbers only, remix.blueprint names them). Raises FileNotFoundError (unknown/no video) or RuntimeError."""
    s, d = study.load(sid), study.sdir(sid)
    video = d / "video.mp4"
    if s.get("kind") != "video" or not video.exists():
        raise FileNotFoundError("study has no video")
    meta = pl.probe(video)
    wf = d / "words.json"
    if not wf.exists():  # word timestamps, so sfx in pauses can be told from speech
        wf.write_text(json.dumps(pl.transcribe(video)))
    words = json.loads(wf.read_text())
    cuts_, punch = picture(video, meta["fps"] or 30)
    voice_db, hits, music = sound(pl._pcm(video, SR), words)
    shots = numpy.diff([0.0] + cuts_ + [meta["duration"]])
    rec = {"sid": sid, "created": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"), "duration": meta["duration"],
           "fps": meta["fps"], "cuts": cuts_, "shot_median": round(float(numpy.median(shots)), 2), "punch_ins": punch,
           "sfx": hits, "music": music | {"mood": None}, "captions": None, "voice_db": voice_db, "source": "measured"}
    if name and chat.enabled():
        try:
            rec = name_with_claude(rec, s)
        except Exception as e:
            print("recipe claude pass failed, measurements only:", e)
    (d / "recipe.json").write_text(json.dumps(rec, indent=1))
    return rec


def load(sid):
    f = study.sdir(sid) / "recipe.json"
    if not f.exists():
        raise FileNotFoundError(sid)
    return json.loads(f.read_text())


def patch_for(p, rec, cat=None, voice=None, library=()):
    """Pure: recipe -> partial project.json. Punch in rhythm and scale, caption look, music level and mood, sfx re
    placed with the reference's density and levels per role (clamped to the 0.4 to 0.9 per 10s rule)."""
    patch, dur = {}, max(float(rec.get("duration") or 0), 0.1)
    ins = [x["zoom"] for x in rec.get("punch_ins") or [] if x.get("zoom", 1) > 1]
    rate = len(rec.get("punch_ins") or []) / dur
    z = round(float(numpy.median(ins)), 3) if ins else 1.12
    segs, last, cur, acc = [], 0.0, 1.0, 0.0
    for k, g in enumerate(p["segments"]):
        if rate and k and acc - last >= 1 / rate:
            cur, last = (z if cur == 1.0 else 1.0), acc
        segs.append({"i": k, "zoom": cur if rate else 1.0})
        acc += cuts.seg_dur(g)
    patch["segments"] = segs
    cap = clean_captions(rec.get("captions"))
    if cap:
        patch["captions"] = {k: v for k, v in cap.items() if k != "case"}
    m = rec.get("music") or {}
    if m.get("level_db") is not None and m["level_db"] > NO_BED:  # quieter than that is room tone, not a music bed
        patch["music"] = {"volume": round(min(1.0, max(0.02, MUSIC_REF[0] * 10 ** ((m["level_db"] - MUSIC_REF[1]) / 20))), 3)}
    pick = next((t for t in library if t.get("file") and m.get("mood") and t.get("mood") == m["mood"]), None)
    if pick:
        patch.setdefault("music", {})["track"] = pick["slug"]
    hits = rec.get("sfx") or []
    under = {}
    for role in structure.SFX_UNDER:
        lv = [-h["level_db"] for h in hits if h.get("role") == role and h.get("level_db") is not None]
        if lv:
            under[role] = round(float(numpy.median(lv)), 1)
    rate10 = min(structure.SFX_RATE, max(0.4, len(hits) / dur * 10))
    patch["sfx"] = structure.auto_sfx(p, cat, (), voice, under=under, rate=rate10)
    return patch


def apply(pid, sid):
    """Apply a saved recipe to the project's EDL as one undo step labelled "recipe", then re-render."""
    rec = load(sid)
    cat, lib = pl.sfx_catalog(), pl.music_library()

    def fn(p):
        if p["status"] == "processing":
            raise RuntimeError("project is still processing")
        p["recipe"] = {"study": sid, "applied": pl.now()}
        pl.edit(p, patch_for(p, rec, cat, pl.project_voice(p), lib), "recipe")
    pl.update(pid, fn)
    return pl.request_render(pid)


if __name__ == "__main__":  # pure parts only: no claude, no study on disk
    a = numpy.random.default_rng(1).uniform(0, 255, (128, 72)).astype(numpy.float32)
    a = numpy.asarray(Image.fromarray(a.astype(numpy.uint8)).resize((72, 128)).filter(__import__("PIL.ImageFilter").ImageFilter.GaussianBlur(3)), numpy.float32)
    b = numpy.asarray(Image.fromarray(a.astype(numpy.uint8)).resize((72, 128), Image.BILINEAR, box=(72 * 0.1, 128 * 0.1, 72 * 0.9, 128 * 0.9)), numpy.float32)
    assert abs(zoom_of(a, b) - 1.25) < 0.03 and abs(zoom_of(b, a) - 0.8) < 0.03, (zoom_of(a, b), zoom_of(b, a))
    assert zoom_of(a, a) is None and zoom_of(a, 255 - a) is None
    # 120 bpm click track
    x = numpy.zeros(SR * 12, numpy.float32)
    for k in range(24):
        i = int(k * 0.5 * SR)
        x[i:i + 2000] += numpy.sin(2 * numpy.pi * 60 * numpy.arange(2000) / SR) * numpy.exp(-numpy.arange(2000) / 400)
    assert abs(bpm(x) - 120) < 3, bpm(x)
    assert bpm(numpy.random.default_rng(2).normal(0, 0.1, SR * 12).astype(numpy.float32)) is None
    # a whoosh-ish noise burst in a pause between two words is a hit, speech isn't
    rng = numpy.random.default_rng(3)
    y = numpy.zeros(SR * 6, numpy.float32)
    y[: SR * 2] = rng.normal(0, 0.2, SR * 2) * numpy.sin(2 * numpy.pi * 4 * numpy.arange(SR * 2) / SR)  # "voice"
    y[int(3 * SR): int(3.3 * SR)] += rng.normal(0, 0.05, int(0.3 * SR))
    v, hits, mus = sound(y, [{"s": 0.0, "e": 2.0}])
    assert len(hits) == 1 and abs(hits[0]["at"] - 3.0) < 0.05 and hits[0]["level_db"] < 0, hits
    assert clean_captions({"max_words": 9, "style": "punchy", "position": 2, "animation": "spin"}) == {"max_words": 6, "style": "punchy", "position": 0.9}
    # patch: one punch in per 2s on a 10s reference -> zoom flips about every 2s, sfx density clamps
    ws = cuts.mark_cuts([{"i": k, "w": f"w{k}", "s": k * 0.35, "e": k * 0.35 + 0.3} for k in range(60)])
    p = {"segments": cuts.build_segments(ws), "words": ws, "titles": [{"at": 1.0, "text": "x"}], "structure": None}
    rec = {"duration": 10, "punch_ins": [{"at": t, "zoom": 1.2} for t in range(0, 10, 2)], "sfx": [{"at": 1, "role": "impact", "level_db": -5}],
           "music": {"level_db": -15.0, "mood": "hype"}, "captions": {"style": "bold", "max_words": 2, "case": "upper"}}
    pt = patch_for(p, rec, {"impact": {"role": "impact", "lufs": -14.0, "peak": 0.0, "dur": 1.0}}, -15.0,
                   [{"slug": "a", "mood": "hype", "file": "a.mp3"}])
    zs = [g["zoom"] for g in pt["segments"]]
    assert set(zs) == {1.0, 1.2} and zs[0] == 1.0, zs
    assert pt["captions"] == {"style": "bold", "max_words": 2} and pt["music"] == {"volume": round(0.25 * 10 ** (6 / 20), 3), "track": "a"}, pt
    assert pt["sfx"] and pt["sfx"][0]["gain_db"] == -15.0 - 5 + 14.0, pt["sfx"]  # the reference's impact level, 5 dB under
    assert all(g["zoom"] == 1.0 for g in patch_for(p, {"duration": 10}, None)["segments"])
    assert "music" not in patch_for(p, {"duration": 10, "music": {"level_db": -38.0}}, None)
    print("recipe ok")
