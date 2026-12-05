"""Layer 2, hear: rank candidate sounds against a text description with CLAP, plus cheap signal checks.

model: transformers ClapModel "laion/clap-htsat-unfused" (Apache-2.0, ~600 MB, cached in ~/.cache/huggingface).
deps NOT in pyproject: torch + transformers. run with
  uv run --with torch --with transformers python sfx_listen.py           (self-check)
  uv run --with torch --with transformers python sfx_listen.py --audit   (score the whole data/sfx library)
"""
import functools
import math
import re
import subprocess
import sys
from pathlib import Path

import numpy as np

SFX = Path(__file__).resolve().parent.parent / "data" / "sfx"
SR = 48000
MODEL = "laion/clap-htsat-unfused"
NONE_FIT = 0.20     # best cosine under this = nothing fits, go search/generate a new one
MARGIN = 0.15       # audit: own label this far under the best label = sounds like something else
# what each library name should sound like. the audit scores a file against its base name's line
DESC = {
    "whoosh": "a fast whoosh swoosh transition sound effect",
    "riser": "a rising tension riser sound effect building up",
    "click": "a short mouse click sound",
    "impact": "a deep cinematic impact hit boom",
    "ding": "a bright bell ding notification",
    "register": "a cash register coin cha-ching",
    "puff": "a short puff of air whoosh pop",
    "shutter": "a camera shutter click",
    "camera-shutter": "a camera shutter click",
    "shutter-click": "a camera shutter click",
    "camera-flash": "a camera flash pop with a charging whine",
    "glitch": "a digital glitch stutter sound effect",
    "flashback": "a dreamy reverse swell flashback transition",
    "riser-swoosh": "a rising swoosh transition sound effect",
    "whoosh-cinematic": "a deep cinematic whoosh",
    "whoosh-bright": "a bright airy whoosh",
    "riser-hit": "a riser that ends in a hit",
    "riser-hole": "a dark riser that drops into silence",
    "riser-impact": "a riser that ends in a big impact",
    "riser-tranche": "a rising tension riser sound effect",
    "cinematic-riser": "a cinematic orchestral riser building tension",
    "metallic-riser": "a metallic scraping riser building tension",
    "vine-boom": "a loud bass boom meme sound",
    "bruh": "a man saying bruh",
    "huh": "a person saying huh in confusion",
    "roblox-oof": "a video game character saying oof",
    "bonk": "a cartoon bonk hit on the head",
    "taco-bell": "a dramatic bong bell chime",
    "ahh": "a person screaming ahh",
    "keyboard": "a single keyboard key press",
}
DISTRACTORS = ("background music with a beat", "a person talking", "silence", "white noise static")
SPEECH = "a person talking"
VOCAL_OK = {"bruh", "huh", "roblox-oof", "ahh"}  # meme clips that are supposed to be a voice


def base_name(stem):
    """whoosh-2 / whoosh-stock / impact-reel-2 -> whoosh / impact. keeps compound names (riser-hit) when described."""
    s = re.sub(r"(-(reel|stock|\d+))+$", "", stem)
    return s if s in DESC else s.split("-")[0]


def describe(stem):
    b = base_name(stem)
    return DESC.get(b) or f"a {stem.replace('-', ' ')} sound effect"


def load(path, seconds=10.0):
    """any audio -> float32 mono 48 kHz (ffmpeg), first `seconds` (CLAP takes 10s windows)."""
    r = subprocess.run(["ffmpeg", "-v", "error", "-i", str(path), "-t", str(seconds), "-ac", "1", "-ar", str(SR), "-f", "f32le", "-"],
                       capture_output=True, check=True)
    return np.frombuffer(r.stdout, dtype=np.float32)


def signal(x):
    """cheap checks: duration, peak dBFS, share of 20ms frames within 30 dB of the peak (non silent)."""
    if not len(x):
        return {"dur": 0.0, "peak_db": -120.0, "active": 0.0}
    peak = float(np.abs(x).max()) or 1e-9
    n = len(x) // 960 * 960
    rms = np.sqrt((x[:n].reshape(-1, 960) ** 2).mean(1)) if n else np.array([peak])
    return {"dur": len(x) / SR, "peak_db": round(20 * math.log10(peak), 1),
            "active": round(float((rms > peak * 10 ** (-30 / 20)).mean()), 3)}


@functools.cache
def _model():
    import torch
    from transformers import ClapModel, ClapProcessor
    torch.set_grad_enabled(False)
    return ClapModel.from_pretrained(MODEL).eval(), ClapProcessor.from_pretrained(MODEL)


def embed_text(texts):
    m, proc = _model()
    e = m.get_text_features(**proc(text=list(texts), return_tensors="pt", padding=True))
    e = getattr(e, "pooler_output", e)
    return (e / e.norm(dim=-1, keepdim=True)).numpy()


def embed_audio(arrays):
    m, proc = _model()
    out = []
    for x in arrays:  # one at a time: clips differ in length, fusion-less model pads/crops to 10s itself
        inp = proc(audio=[x if len(x) else np.zeros(SR // 10, np.float32)], sampling_rate=SR, return_tensors="pt")
        e = m.get_audio_features(**inp)
        e = getattr(e, "pooler_output", e)
        out.append((e / e.norm(dim=-1, keepdim=True)).numpy()[0])
    return np.stack(out)


def score_signal(sig, target_dur=None):
    """penalty (<= 0) for near silent clips and a bad length fit."""
    p = -1.0 if sig["active"] < 0.05 or sig["peak_db"] < -40 else 0.0
    if target_dur and sig["dur"]:
        p -= 0.03 * abs(math.log(sig["dur"] / target_dur))
    return p


def rank(desc, files, target_dur=None, allow_speech=False):
    """[(file, score)] best first. score = CLAP cosine(desc) + signal penalty - speech penalty.
    best score under NONE_FIT means nothing fits: search Openverse (sfx_search) or synthesize (sfx_seed)."""
    files = [Path(f) for f in files]
    if not files:
        return []
    xs = [load(f) for f in files]
    a = embed_audio(xs)
    t = embed_text([desc, SPEECH])
    sims = a @ t.T
    out = []
    for f, x, (s_desc, s_speech) in zip(files, xs, sims):
        pen = score_signal(signal(x), target_dur)
        if not allow_speech and s_speech > s_desc:
            pen -= 0.1  # sounds more like talking than like the description
        out.append((f, round(float(s_desc) + pen, 4)))
    return sorted(out, key=lambda r: -r[1])


def audit_library(root=SFX):
    """score every data/sfx file against its own name. a file is flagged when its own description isn't in its top 3
    labels (all library descriptions + music/speech/silence/noise), when music or speech beats it, or when it's near
    silent. returns [{file, ok, own, best, best_score, own_rank, why, signal}] worst first."""
    files = sorted(f for f in root.glob("*/*") if f.suffix.lower() in (".wav", ".mp3", ".m4a", ".ogg", ".aac"))
    if not files:
        return []
    labels = sorted({describe(f.stem) for f in files} | set(DISTRACTORS))
    xs = [load(f) for f in files]
    sims = embed_audio(xs) @ embed_text(labels).T
    rows = []
    for f, x, s in zip(files, xs, sims):
        own = describe(f.stem)
        order = [labels[k] for k in np.argsort(-s)]
        sig, why = signal(x), []
        r = order.index(own) + 1
        if r > 3 and s.max() - s[labels.index(own)] > MARGIN:  # rank alone flags near synonyms (whoosh vs rising swoosh)
            why.append(f"own label ranked {r}/{len(labels)}, {s.max() - s[labels.index(own)]:.2f} behind")
        top = order[0]
        if top in DISTRACTORS and not (top == SPEECH and base_name(f.stem) in VOCAL_OK):
            why.append(f"sounds most like {top!r}")
        if sig["active"] < 0.05 or sig["peak_db"] < -40:
            why.append("near silent")
        rows.append({"file": f"{f.parent.name}/{f.name}", "ok": not why, "own": own, "own_score": round(float(s[labels.index(own)]), 3),
                     "own_rank": r, "best": top, "best_score": round(float(s.max()), 3), "why": "; ".join(why), "signal": sig})
    return sorted(rows, key=lambda r: (r["ok"], r["own_score"] - r["best_score"]))


if __name__ == "__main__":
    assert base_name("whoosh-2") == "whoosh" and base_name("impact-reel-2") == "impact" and base_name("riser-hit") == "riser-hit"
    assert base_name("whoosh-cinematic") == "whoosh-cinematic" and describe("foo-bar").startswith("a foo bar")
    sil = signal(np.zeros(SR, np.float32))
    assert sil["active"] == 0 and score_signal(sil) < 0
    if "--audit" in sys.argv:
        for r in audit_library():
            print(("ok  " if r["ok"] else "BAD ") + f"{r['file']:40} own={r['own_score']:.3f} (#{r['own_rank']}) best={r['best_score']:.3f} {r['best']!r} {r['why']}"
                  f" dur={r['signal']['dur']:.2f}s active={r['signal']['active']}")
        sys.exit(0)
    # synthetic clips: a click, a sine sweep riser, a silent file. CLAP must put the click first for "click" and
    # the sweep first for "riser", and the silent file last for both
    tmp = SFX.parent / "cache" / "listen-selftest"
    tmp.mkdir(parents=True, exist_ok=True)
    mk = {"click.wav": "aevalsrc='if(lt(t,0.004),1,0)*sin(2*PI*3000*t)':s=48000:d=0.15",
          "sweep.wav": "aevalsrc='0.5*(t/2.5)*sin(2*PI*(200+800*t*t/2.5)*t)':s=48000:d=2.5",
          "silent.wav": "anullsrc=r=48000:cl=mono:d=1"}
    for name, src in mk.items():
        subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i", src, str(tmp / name)], check=True)
    files = [tmp / n for n in mk]
    rc = rank("a short mouse click sound", files)
    rr = rank("a rising tension riser sound effect building up", files)
    print("click:", [(f.name, s) for f, s in rc]); print("riser:", [(f.name, s) for f, s in rr])
    assert rc[0][0].name == "click.wav" and rr[0][0].name == "sweep.wav", (rc, rr)
    assert rc[-1][0].name == "silent.wav" and rr[-1][0].name == "silent.wav"
    real = sorted(SFX.glob("popup/click*.wav"))[:1] + sorted(SFX.glob("transition/whoosh.wav"))
    if len(real) == 2:  # library sanity: the real whoosh beats the click for "whoosh"
        rw = rank(DESC["whoosh"], real)
        assert rw[0][0].name == "whoosh.wav", rw
    print("sfx_listen ok")
