"""Fallback starter sfx, synthesized with ffmpeg lavfi into data/sfx/<category>/<name>.wav.
Idempotent: existing files are kept, and --force never overwrites a real recording (any file listed in
data/sfx/SOURCES.md). Run: uv run python sfx_seed.py [--force]"""
import re
import subprocess
import sys
from pathlib import Path

from render import FFMPEG

SFX = Path(__file__).resolve().parent.parent / "data" / "sfx"
PEAK_DB = -3.0  # every seed sound is normalized to this peak

# name: (category, seconds, filtergraph ending in [out]). r=48000 mono everywhere.
N = "anoisesrc=d={d}:c={c}:r=48000:a=0.8:s={s}"
SOUNDS = {
    # three bandpassed noise layers peaking low -> mid -> high reads as a sweep going past
    "whoosh": ("transition", 0.5,
               f"{N.format(d=0.5, c='pink', s=1)},asplit=3[a][b][c];"
               "[a]bandpass=f=450:w=350:t=h,aeval='val(0)*exp(-pow((t-0.16)/0.09,2))'[l];"
               "[b]bandpass=f=1400:w=900:t=h,aeval='val(0)*exp(-pow((t-0.25)/0.08,2))'[m];"
               "[c]bandpass=f=4200:w=2600:t=h,aeval='val(0)*0.8*exp(-pow((t-0.33)/0.07,2))'[h];"
               "[l][m][h]amix=inputs=3:normalize=0[out]"),
    # rising chirp 150 -> 900 Hz plus a high-passed noise swell, both peaking right at the end
    "riser": ("suspense", 2.0,
              "aevalsrc='0.5*sin(2*PI*(150*t+187.5*t*t))*pow(t/2,2)':d=2:s=48000[tone];"
              f"{N.format(d=2, c='white', s=2)},highpass=f=1800,aeval='val(0)*pow(t/2,3)'[air];"
              "[tone][air]amix=inputs=2:normalize=0,afade=t=out:st=1.98:d=0.02[out]"),
    "click": ("popup", 0.05,
              "aevalsrc='(sin(2*PI*3200*t)+0.4*(2*random(0)-1))*exp(-t*260)':d=0.05:s=48000,highpass=f=900[out]"),
    # pitch-dropping sine (120 -> 45 Hz) under a short low-passed noise hit
    "impact": ("popup", 0.6,
               "aevalsrc='sin(2*PI*(45*t+3.75*(1-exp(-20*t))))*exp(-t*6)':d=0.6:s=48000[thump];"
               f"{N.format(d=0.6, c='pink', s=3)},lowpass=f=2200,aeval='val(0)*1.2*exp(-t*28)'[hit];"
               "[thump][hit]amix=inputs=2:normalize=0,afade=t=in:d=0.003,afade=t=out:st=0.5:d=0.1[out]"),
    "ding": ("reward", 1.2,
             "aevalsrc='(0.6*sin(2*PI*1318.5*t)*exp(-3.5*t)+0.25*sin(2*PI*2637*t)*exp(-6*t)"
             "+0.12*sin(2*PI*3955*t)*exp(-10*t))*min(1,t/0.004)':d=1.2:s=48000,afade=t=out:st=1.0:d=0.2[out]"),
    # two quick high dings then a coin-drawer noise burst
    "register": ("money", 0.9,
                 "aevalsrc='(0.5*sin(2*PI*2093*t)*exp(-14*t)*min(1,t/0.003)"
                 "+0.5*sin(2*PI*2637*(t-0.09))*exp(-12*(t-0.09))*gte(t,0.09)*min(1,(t-0.09)/0.003))':d=0.9:s=48000[dings];"
                 f"{N.format(d=0.9, c='white', s=4)},bandpass=f=5500:w=4000:t=h,"
                 "aeval='val(0)*0.9*gte(t,0.17)*exp(-(t-0.17)*9)'[coins];"
                 "[dings][coins]amix=inputs=2:normalize=0,afade=t=out:st=0.8:d=0.1[out]"),
    "shutter": ("transition", 0.2,
                f"{N.format(d=0.2, c='white', s=5)},bandpass=f=3000:w=2500:t=h,"
                "aeval='val(0)*(exp(-t*90)+0.6*gte(t,0.07)*exp(-(t-0.07)*70))'[out]"),
    "puff": ("wake", 0.35,
             f"{N.format(d=0.35, c='pink', s=6)},lowpass=f=900,highpass=f=80,"
             "aeval='val(0)*min(1,t/0.03)*exp(-t*9)'[out]"),
}


def peak_db(path):
    r = subprocess.run([FFMPEG, "-v", "info", "-i", str(path), "-af", "volumedetect", "-f", "null", "-"],
                       capture_output=True, text=True)
    m = re.search(r"max_volume: (-?[\d.]+) dB", r.stderr)
    return float(m.group(1)) if m else 0.0


def make(name, out: Path):
    _, d, graph = SOUNDS[name]
    out.parent.mkdir(parents=True, exist_ok=True)
    raw = out.with_suffix(".raw.wav")
    subprocess.run([FFMPEG, "-y", "-v", "error", "-filter_complex", graph, "-map", "[out]", "-t", str(d),
                    "-ar", "48000", "-ac", "1", "-c:a", "pcm_s16le", str(raw)], check=True)
    gain = PEAK_DB - peak_db(raw)
    subprocess.run([FFMPEG, "-y", "-v", "error", "-i", str(raw), "-af", f"volume={gain:.2f}dB",
                    "-c:a", "pcm_s16le", str(out)], check=True)
    raw.unlink()


def seed(force=False):
    made = []
    src = (SFX / "SOURCES.md").read_text() if (SFX / "SOURCES.md").exists() else ""
    for name, (cat, _, _) in SOUNDS.items():
        out = SFX / cat / f"{name}.wav"
        if out.exists() and f"`{cat}/{name}.wav`" in src:
            continue  # real recording, never overwritten
        if force or not out.exists():
            make(name, out)
            made.append(name)
    return made


if __name__ == "__main__":
    print("made", seed("--force" in sys.argv) or "nothing, all present")
