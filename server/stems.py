"""Remove background music from a take: demucs splits the audio, the vocals stem replaces the voice track.
The result is a copy of the source video with the video stream copied and the vocals as audio (voice_only.mov)."""
import subprocess
import numpy as np

SR = 44100
_model = None


def _ffmpeg():
    import render
    return render.FFMPEG


def isolate_voice(src, out, progress=None):
    """src video -> out (same video, audio = vocals only). Reads the whole audio into memory (~10 MB a minute)."""
    global _model
    import torch
    from demucs.apply import apply_model
    from demucs.pretrained import get_model
    raw = subprocess.run([_ffmpeg(), "-v", "error", "-i", str(src), "-vn", "-ac", "2", "-ar", str(SR), "-f", "f32le", "-"],
                         capture_output=True, check=True).stdout
    wav = torch.from_numpy(np.frombuffer(raw, np.float32).reshape(-1, 2).T.copy())
    if _model is None:
        _model = get_model("htdemucs").eval()
    dev = "mps" if torch.backends.mps.is_available() else "cpu"
    ref = wav.mean(0)
    x = ((wav - ref.mean()) / (ref.std() + 1e-8))[None]
    with torch.no_grad():
        y = apply_model(_model, x, device=dev, split=True, overlap=0.25, progress=False)[0]
    voice = (y[_model.sources.index("vocals")] * (ref.std() + 1e-8) + ref.mean()).clamp(-1, 1).cpu().numpy()
    import os, tempfile
    import wave
    tmp = str(out) + ".tmp.mov"
    with tempfile.TemporaryDirectory() as td:  # two real files so ffmpeg interleaves them (a pipe left the render hanging)
        wf = os.path.join(td, "voice.wav")
        pcm = (voice.T * 32767).astype("<i2")
        with wave.open(wf, "wb") as w:
            w.setnchannels(2); w.setsampwidth(2); w.setframerate(SR); w.writeframes(pcm.tobytes())
        subprocess.run([_ffmpeg(), "-y", "-v", "error", "-i", str(src), "-i", wf, "-map", "0:v", "-map", "1:a",
                        "-c:v", "copy", "-c:a", "aac", "-ar", "48000", "-b:a", "256k", "-movflags", "+faststart", "-f", "mov", tmp], check=True)
    os.replace(tmp, out)
    return out
