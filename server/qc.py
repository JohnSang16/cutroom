"""Post render checks: loudness of the exported file against the reel target, and caption reading speed.

Adapted from openreel-video (MIT, Augani): packages/core/src/audio/loudness/loudness-compliance.ts and
packages/core/src/captions/caption-qc.ts. Limits retuned for 2 to 3 word reel cues (theirs are broadcast subtitles).

    loudness(path)          -> {"lufs", "tp", "lra", "pass", "checks": [...]}
    captions(cues)          -> [{"at", "code", "msg"}]   cues: caption_track.word_cues output
"""

import re
import shutil
import subprocess

FFMPEG = shutil.which("ffmpeg") or "/opt/homebrew/bin/ffmpeg"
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
