"""Clean-voice ffmpeg audio chain for phone audio. Put it right before loudnorm in render.render's audio graph:
    fc.append(f"[{a}]{clean_voice_filter()},loudnorm=...[aout]")
Run only on the voice (before music/sfx are mixed in), or the music gets compressed and denoised too."""
import subprocess
import sys
import tempfile
from pathlib import Path

# strength -> (afftdn noise reduction dB, compressor ratio, de-ess dip dB at 7 kHz)
_LEVELS = {"light": (8, 1.8, -2), "normal": (12, 2.5, -3), "strong": (18, 3.5, -5)}


def clean_voice_filter(strength="normal") -> str:
    nr, ratio, dip = _LEVELS[strength]
    return ",".join([
        "highpass=f=80",                                    # rumble, handling noise
        f"afftdn=nr={nr}:nf=-30:tn=0",                      # broadband hiss
        f"acompressor=threshold=-20dB:ratio={ratio}:attack=15:release=200:makeup=2",
        f"equalizer=f=7000:t=q:w=2:g={dip}",                # de-ess: static dip, ffmpeg's deesser is too touchy on phone mics
    ])


if __name__ == "__main__":
    import shutil
    ff = shutil.which("ffmpeg") or "/opt/homebrew/bin/ffmpeg"
    src = Path(__file__).parent / "test_media" / "voice.wav"
    for s in _LEVELS:
        out = Path(tempfile.mkdtemp()) / "o.wav"
        f = f"{clean_voice_filter(s)},loudnorm=I=-14:TP=-1:LRA=11,aresample=48000"
        r = subprocess.run([ff, "-v", "error", "-y", "-i", str(src), "-af", f, str(out)], capture_output=True, text=True)
        assert r.returncode == 0, r.stderr
        assert out.exists() and out.stat().st_size > 1000, out
        print(s, "ok", out.stat().st_size)
    try:
        clean_voice_filter("nope"); assert False
    except KeyError:
        pass
    print("voice ok")
