"""Post render checks: loudness of the exported file against the reel target, and caption reading speed.

Adapted from openreel-video (MIT, Augani): packages/core/src/audio/loudness/loudness-compliance.ts and
packages/core/src/captions/caption-qc.ts. Limits retuned for 2 to 3 word reel cues (theirs are broadcast subtitles).

    loudness(path)          -> {"lufs", "tp", "lra", "pass", "checks": [...]}
    captions(cues)          -> [{"at", "code", "msg"}]   cues: caption_track.word_cues output
"""

import json
import re
import shutil
import subprocess

FFMPEG = shutil.which("ffmpeg") or "/opt/homebrew/bin/ffmpeg"
FFPROBE = shutil.which("ffprobe") or "/opt/homebrew/bin/ffprobe"
TARGET = {"lufs": -14.0, "tol": 1.0, "tp": -1.0, "tp_slack": 0.1}  # render.py loudnorm=I=-14:TP=-1
MAX_CPS = 20      # characters per second a 2 to 3 word cue can be read at (broadcast uses 17)
MIN_CUE = 0.25    # shorter than this a cue flickers
MIN_GAP = 2 / 30  # a gap under 2 frames reads as a flash between cues


def measure(path):
    """ebur128 summary of a file's audio -> (integrated LUFS, true peak dBTP, LRA LU)."""
    r = subprocess.run([FFMPEG, "-hide_banner", "-nostats", "-i", str(path), "-af", "ebur128=peak=true", "-f", "null", "-"],
                       capture_output=True, text=True)
    tail = r.stderr[r.stderr.rfind("Summary:"):]
    num = lambda k: float(re.search(rf"{k}:\s+(-?[\d.]+|-inf)", tail).group(1).replace("-inf", "-1e9"))
    return num("I"), num("Peak"), num("LRA")


def loudness(path, target=TARGET):
    lufs, tp, lra = measure(path)
    checks = [
        {"id": "loudness", "measured": lufs, "want": f"{target['lufs']:g} ±{target['tol']:g} LUFS",
         "pass": abs(lufs - target["lufs"]) <= target["tol"] + 1e-9},
        {"id": "true_peak", "measured": tp, "want": f"<= {target['tp']:g} dBTP", "pass": tp <= target["tp"] + target["tp_slack"]},
    ]
    return {"lufs": lufs, "tp": tp, "lra": lra, "pass": all(c["pass"] for c in checks), "checks": checks}


def captions(cues):
    """[[(word, start, end), ...], ...] in time order -> issues, each {"at": seconds, "code", "msg"}."""
    out, prev_end = [], None
    for i, cue in enumerate(cues, 1):
        if not cue:
            continue
        s, e = cue[0][1], cue[-1][2]
        dur, chars = e - s, len(" ".join(w for w, _, _ in cue))
        if dur < MIN_CUE:
            out.append({"at": s, "code": "flicker", "msg": f"cue {i} is on screen {dur:.2f}s"})
        elif chars / dur > MAX_CPS:
            out.append({"at": s, "code": "cps", "msg": f"cue {i} reads at {chars / dur:.0f} chars/s (limit {MAX_CPS})"})
        if prev_end is not None:
            if s < prev_end - 1e-9:
                out.append({"at": s, "code": "overlap", "msg": f"cue {i} starts {prev_end - s:.2f}s before cue {i - 1} ends"})
            elif s - prev_end < MIN_GAP - 1e-9 and s > prev_end:
                out.append({"at": s, "code": "gap", "msg": f"{(s - prev_end) * 30:.1f} frame gap before cue {i}"})
        prev_end = e if prev_end is None else max(prev_end, e)
    return out


LIMIT_MB = {"reels": 250, "tiktok": 287, "shorts": 256}   # platform file size limits
MAX_SILENCE = 0.8   # a silence this long inside the speech is a pause that should have been cut
SYNC_SLACK = 0.1    # video and audio of one file differ by less than this, or the voice drifts against the picture


def file_checks(path, size=(1080, 1920), limit_mb=None, min_mean_db=-60.0):
    """Delivery checks on an exported or rendered file, adapted from claude-shorts validate.sh and ghost-editor qa.py (both MIT):
    it plays, has the expected frame size, has audio that is not silent, video and audio end together, stays under the platform
    size limit. -> {"checks": [{"id", "msg", "pass"}], "silences": [{"at", "dur"}], "pass": bool}. silences are the long ones."""
    r = subprocess.run([FFPROBE, "-v", "error", "-show_entries", "stream=codec_type,width,height,duration:format=duration,size",
                        "-of", "json", str(path)], capture_output=True, text=True)
    try:
        j = json.loads(r.stdout)
        v = next(s for s in j["streams"] if s["codec_type"] == "video")
    except (ValueError, StopIteration, KeyError):
        return {"checks": [{"id": "plays", "msg": "the file does not open as video", "pass": False}], "silences": [], "pass": False}
    a = next((s for s in j["streams"] if s["codec_type"] == "audio"), None)
    mb = int(j["format"].get("size") or 0) / 1e6
    checks = [{"id": "plays", "msg": f"{float(j['format'].get('duration') or 0):.1f}s", "pass": float(j["format"].get("duration") or 0) > 0.5},
              {"id": "size", "msg": f"{v['width']}x{v['height']}, wanted {size[0]}x{size[1]}", "pass": (v["width"], v["height"]) == tuple(size)}]
    silences = []
    if a is None:
        checks.append({"id": "audio", "msg": "no audio track", "pass": False})
    else:
        e = subprocess.run([FFMPEG, "-hide_banner", "-nostats", "-i", str(path), "-vn", "-af",
                            f"volumedetect,silencedetect=noise=-40dB:d={MAX_SILENCE}", "-f", "null", "-"], capture_output=True, text=True).stderr
        mean = re.search(r"mean_volume:\s+(-?[\d.]+|-inf)", e)
        mean = float(mean.group(1).replace("-inf", "-1e9")) if mean else -1e9
        checks.append({"id": "audio", "msg": f"mean {mean:.0f} dB", "pass": mean > min_mean_db})
        starts = [float(x) for x in re.findall(r"silence_start:\s+(-?[\d.]+)", e)]
        durs = [float(x) for x in re.findall(r"silence_duration:\s+([\d.]+)", e)]
        silences = sorted(({"at": max(s, 0.0), "dur": d} for s, d in zip(starts, durs)), key=lambda x: -x["dur"])[:10]  # the longest few, a take with no mic has hundreds
        vd, ad = float(v.get("duration") or 0), float(a.get("duration") or 0)
        if vd and ad:
            checks.append({"id": "sync", "msg": f"video {vd:.2f}s, audio {ad:.2f}s", "pass": abs(vd - ad) <= SYNC_SLACK})
    if limit_mb:
        checks.append({"id": "filesize", "msg": f"{mb:.0f} MB, limit {limit_mb}", "pass": mb <= limit_mb})
    return {"checks": checks, "silences": silences, "pass": all(c["pass"] for c in checks)}


def opening(text, n=2):
    return re.sub(r"[^a-z0-9' ]", "", text.lower()).split()[:n]


def restarts(parts):
    """Hidden restarts: whisper over a whole take can merge "the one who doesn't fe... the one who doesn't feel" into one clean
    sentence. Split each kept piece at its silences, transcribe the parts on their own, and pass the texts here (one list of
    part texts per piece, in order). A piece whose parts open with the same two words, or whose first part repeats the
    previous piece's last opening, is flagged. Adapted from ghost-editor subcheck.py (MIT, kurbaitaev).
    -> [{"piece", "code", "msg"}]"""
    out, prev = [], None
    for k, texts in enumerate(parts):
        heads = [h for h in (opening(t) for t in texts) if len(h) == 2]
        for a, b in zip(heads, heads[1:]):
            if a == b:
                out.append({"piece": k, "code": "repeat", "msg": f"piece {k + 1} says \"{' '.join(a)}\" twice, a restart whisper merged"})
                break
        if prev and heads and heads[0] == prev:
            out.append({"piece": k, "code": "repeats_previous", "msg": f"piece {k + 1} opens like piece {k}, a restart across the cut"})
        prev = heads[-1] if heads else None
    return out


if __name__ == "__main__":
    import tempfile
    from pathlib import Path
    d = Path(tempfile.mkdtemp())
    good = d / "g.mp4"   # 4s: a tone, then 1.5s of silence inside it, then a tone
    subprocess.run([FFMPEG, "-v", "error", "-y", "-f", "lavfi", "-i", "color=c=black:s=1080x1920:r=30:d=4", "-f", "lavfi", "-i",
                    "sine=f=440:d=4", "-af", "volume='if(between(t,1,2.5),0,1)':eval=frame", "-c:v", "libx264", "-c:a", "aac", "-shortest", str(good)], check=True)
    rep = file_checks(good, limit_mb=250)
    assert rep["pass"] and [c["id"] for c in rep["checks"]] == ["plays", "size", "audio", "sync", "filesize"], rep
    assert len(rep["silences"]) == 1 and 0.9 < rep["silences"][0]["at"] < 1.2 and rep["silences"][0]["dur"] > 1.2, rep["silences"]
    assert not file_checks(good, size=(720, 1280))["pass"] and not file_checks(good, limit_mb=0.0001)["pass"]
    mute = d / "m.mp4"
    subprocess.run([FFMPEG, "-v", "error", "-y", "-f", "lavfi", "-i", "color=c=black:s=1080x1920:r=30:d=2", "-an", "-c:v", "libx264", str(mute)], check=True)
    assert [c["id"] for c in file_checks(mute)["checks"] if not c["pass"]] == ["audio"]
    (d / "bad.mp4").write_bytes(b"nope")
    assert file_checks(d / "bad.mp4")["checks"][0]["id"] == "plays" and not file_checks(d / "bad.mp4")["pass"]
    print("file checks ok")
    assert restarts([["the one who doesnt fe", "the one who doesnt feel it"], ["next up"]]) == [
        {"piece": 0, "code": "repeat", "msg": 'piece 1 says "the one" twice, a restart whisper merged'}]
    assert [r["code"] for r in restarts([["we start here", "then more"], ["then more again"]])] == ["repeats_previous"]
    assert restarts([["a clean line", "another one"], []]) == [] and restarts([]) == []
    import tempfile
    from pathlib import Path
    src = Path(__file__).parent / "test_media" / "voice.wav"
    o = Path(tempfile.mkdtemp()) / "n.m4a"
    subprocess.run([FFMPEG, "-v", "error", "-y", "-i", str(src), "-af", "loudnorm=I=-14:TP=-1:LRA=11,aresample=48000",
                    "-c:a", "aac", str(o)], check=True)
    rep = loudness(o)
    print("normalized", rep["lufs"], rep["tp"], rep["pass"])
    assert -15.5 < rep["lufs"] < -12.5, rep
    quiet = Path(o.parent) / "q.m4a"
    subprocess.run([FFMPEG, "-v", "error", "-y", "-i", str(src), "-af", "volume=-20dB", "-c:a", "aac", str(quiet)], check=True)
    assert not loudness(quiet)["pass"]
    cues = [[("one", 0.0, 0.3), ("two", 0.3, 0.6)], [("x", 0.61, 0.7)], [("extraordinarily", 0.68, 1.0), ("long", 1.0, 1.1)]]
    codes = [c["code"] for c in captions(cues)]
    assert codes == ["flicker", "gap", "cps", "overlap"], captions(cues)
    assert captions([[("fine", 0, 0.5), ("cue", 0.5, 1.0)], [("next", 1.2, 1.8)]]) == []
    print("qc ok")
