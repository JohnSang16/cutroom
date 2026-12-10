"""Face-aware framing via Apple Vision. All boxes are normalized, top-left origin: (cx, cy, w, h) in 0..1.

    face = face_box(video, t0, t1)                      # in SOURCE frame coords, cached in <video>.faces.json
    x, y, w, h = crop_for(face, src_w, src_h, 1080/720) # replaces FACE_BIAS: crop rect in source pixels
    fc = face_in_crop(face, (x, y, w, h), src_w, src_h) # same face, in the cropped frame's coords
    cap_y = caption_safe_y(fc, frame_h=1920, cap_h=230) # caption center y that avoids the face

Vision backend: pyobjc if importable (uv add pyobjc-framework-Vision), else a tiny swift script compiled once into
~/.cache/cutroom (swift ships with the Xcode CLT). Both give the same result."""
import hashlib
import json
import shutil
import statistics
import subprocess
import sys
import tempfile
import threading
from pathlib import Path

FFMPEG = shutil.which("ffmpeg") or "/opt/homebrew/bin/ffmpeg"
CACHE = Path.home() / ".cache" / "cutroom"
SWIFT_SRC = """import Vision
import Foundation
for p in CommandLine.arguments.dropFirst() {
    let req = VNDetectFaceRectanglesRequest()
    var out: [Double] = []
    if let h = try? VNImageRequestHandler(url: URL(fileURLWithPath: p), options: [:]), (try? h.perform([req])) != nil,
       let r = (req.results ?? []).max(by: { $0.boundingBox.width * $0.boundingBox.height < $1.boundingBox.width * $1.boundingBox.height }) {
        let b = r.boundingBox
        out = [Double(b.midX), Double(1 - b.midY), Double(b.width), Double(b.height)]
    }
    print(out.map { String($0) }.joined(separator: ","))
}
"""


MATTE_SRC = """import Vision
import CoreImage
import Foundation
let req = VNGeneratePersonSegmentationRequest()
req.qualityLevel = .balanced
req.outputPixelFormat = kCVPixelFormatType_OneComponent8
let ctx = CIContext()
let gray = CGColorSpaceCreateDeviceGray()
let a = Array(CommandLine.arguments.dropFirst())
var i = 0
while i + 1 < a.count {
    let inp = URL(fileURLWithPath: a[i]), out = URL(fileURLWithPath: a[i + 1])
    var ok = false
    if let src = CIImage(contentsOf: inp), (try? VNImageRequestHandler(url: inp, options: [:]).perform([req])) != nil,
       let r = req.results?.first {
        let m = CIImage(cvPixelBuffer: r.pixelBuffer)
        let sc = m.transformed(by: CGAffineTransform(scaleX: src.extent.width / m.extent.width, y: src.extent.height / m.extent.height))
        ok = (try? ctx.writePNGRepresentation(of: sc, to: out, format: .L8, colorSpace: gray)) != nil
    }
    print(ok ? "1" : "0")
    i += 2
}
"""


def _exe(src, name):
    CACHE.mkdir(parents=True, exist_ok=True)
    exe = CACHE / (name + "_" + hashlib.md5(src.encode()).hexdigest()[:8])
    with _compile_lock:
        if not exe.exists():
            _compile(exe, src)
    return exe


def segment_matte(video, s, e, fps=15, cache_dir=None):
    """Person matte for source [s, e] as a gray ffv1 .mkv (same aspect as the video, 540 wide, `fps`), via Vision person
    segmentation. Cached per (video, mtime, s, e). None when segmentation fails or finds nobody."""
    video = Path(video)
    cache_dir = Path(cache_dir or CACHE / "mattes")
    cache_dir.mkdir(parents=True, exist_ok=True)
    key = hashlib.md5(f"{video.resolve()}|{video.stat().st_mtime}|{s:.3f}|{e:.3f}|{fps}".encode()).hexdigest()[:20]
    out, miss = cache_dir / f"{key}.mkv", cache_dir / f"{key}.none"
    if out.exists():
        return out
    if miss.exists():
        return None
    tmp = Path(tempfile.mkdtemp(prefix="matte_"))
    try:
        subprocess.run([FFMPEG, "-v", "error", "-y", "-ss", f"{s:.3f}", "-t", f"{e - s:.3f}", "-i", str(video),
                        "-vf", f"fps={fps},scale=540:-2", "-q:v", "3", str(tmp / "f_%04d.jpg")], check=True)
        frames = sorted(tmp.glob("f_*.jpg"))
        args = [str(x) for f in frames for x in (f, f.with_name("m" + f.name[1:-4] + ".png"))]
        res = subprocess.run([str(_exe(MATTE_SRC, "matte")), *args], capture_output=True, text=True, timeout=600).stdout.split()
        mattes = sorted(tmp.glob("m_*.png"))
        if not frames or res.count("1") < len(frames) or len(mattes) < len(frames):
            raise RuntimeError(f"segmentation failed on {res.count('0')} of {len(frames)} frames")
        from PIL import Image, ImageStat
        if max(ImageStat.Stat(Image.open(m)).mean[0] for m in mattes[::max(1, len(mattes) // 5)]) < 8:
            raise RuntimeError("no person found")
        part = out.with_name(f".{out.name}.tmp.mkv")
        subprocess.run([FFMPEG, "-v", "error", "-y", "-framerate", str(fps), "-i", str(tmp / "m_%04d.png"),
                        "-c:v", "ffv1", "-pix_fmt", "gray", str(part)], check=True)
        part.replace(out)
        return out
    except Exception as ex:  # ponytail: a failure is remembered per segment, delete data/cache/mattes to retry
        print("person matte failed:", ex)
        miss.write_text(str(ex))
        return None
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


def _detect_pyobjc(paths):
    import Quartz  # noqa: F401  (pyobjc-framework-Quartz comes with Vision)
    import Vision
    from Foundation import NSURL
    res = []
    for p in paths:
        req = Vision.VNDetectFaceRectanglesRequest.alloc().init()
        h = Vision.VNImageRequestHandler.alloc().initWithURL_options_(NSURL.fileURLWithPath_(str(p)), None)
        ok, _ = h.performRequests_error_([req], None)
        faces = list(req.results() or []) if ok else []
        if not faces:
            res.append(None)
            continue
        b = max(faces, key=lambda f: f.boundingBox().size.width * f.boundingBox().size.height).boundingBox()
        res.append((b.origin.x + b.size.width / 2, 1 - (b.origin.y + b.size.height / 2), b.size.width, b.size.height))
    return res


_compile_lock = threading.Lock()


def _detect_swift(paths):
    exe = _exe(SWIFT_SRC, "facedetect")
    if not paths:
        return []
    out = subprocess.run([str(exe), *map(str, paths)], capture_output=True, text=True, check=True).stdout.splitlines()
    return [tuple(map(float, ln.split(","))) if ln.strip() else None for ln in out]


def _compile(exe, code=SWIFT_SRC):
    """swiftc once (~18s), into a temp name first so a killed compile never leaves a half-written exe."""
    src, tmp = CACHE / (exe.name + ".swift"), exe.with_name(exe.name + ".tmp")
    src.write_text(code)
    r = subprocess.run(["swiftc", "-O", str(src), "-o", str(tmp)], capture_output=True, text=True)
    if r.returncode:
        raise RuntimeError("swiftc failed: " + r.stderr[-500:])
    tmp.replace(exe)


def warm():
    """Compile the detector ahead of the first render (app startup thread). Never raises."""
    try:
        detect([])
    except Exception as e:
        print("face detect unavailable:", e)


def detect(paths):
    try:
        return _detect_pyobjc(paths)
    except ImportError:
        return _detect_swift(paths)


def face_box(video, t0, t1, samples=3):
    """Median face box over `samples` frames in [t0, t1], or None if no face is found in any. Cached next to the video."""
    video = Path(video)
    cache = video.with_name(video.name + ".faces.json")
    key = f"{t0:.2f}-{t1:.2f}-{samples}"
    store = json.loads(cache.read_text()) if cache.exists() else {}
    if store.get("_mtime") != video.stat().st_mtime:  # file replaced, drop stale entries
        store = {"_mtime": video.stat().st_mtime}
    if key in store:
        return tuple(store[key]) if store[key] else None
    tmp = Path(tempfile.mkdtemp(prefix="face_"))
    paths = []
    for k in range(samples):
        t = t0 + (t1 - t0) * (k + 0.5) / samples
        p = tmp / f"{k}.jpg"
        subprocess.run([FFMPEG, "-v", "error", "-y", "-ss", f"{t:.3f}", "-i", str(video), "-frames:v", "1", "-vf", "scale=640:-2", str(p)],
                       check=False)
        if p.exists():
            paths.append(p)
    hits = [b for b in detect(paths) if b] if paths else []
    shutil.rmtree(tmp, ignore_errors=True)
    box = tuple(round(statistics.median(b[i] for b in hits), 4) for i in range(4)) if hits else None
    store[key] = box
    cache.write_text(json.dumps(store))
    return box


EYE = 0.38  # eyes sit ~38% down a Vision face rect (it spans brow to chin)


def crop_for(face, src_w, src_h, out_aspect, bias=0.3, zoom=1.0):
    """Largest crop of aspect `out_aspect` (w/h) in the source (divided by `zoom` for a punch-in), positioned so the face
    is centered horizontally and the eyes land ~1/3 from the top. face=None falls back to the old fixed bias
    (0 = top of frame, 0.5 = center)."""
    cw, ch = (src_w, src_w / out_aspect) if src_w / src_h < out_aspect else (src_h * out_aspect, src_h)
    cw, ch = cw / zoom, ch / zoom
    if face is None:
        x, y = (src_w - cw) / 2, (src_h - ch) * bias
    else:
        cx, cy, fw, fh = face
        eye_y = (cy - fh / 2 + EYE * fh) * src_h
        x, y = cx * src_w - cw / 2, eye_y - ch / 3
    x, y = min(max(x, 0), src_w - cw), min(max(y, 0), src_h - ch)
    return tuple(int(round(v / 2)) * 2 for v in (x, y, cw, ch))  # even numbers, ffmpeg crop/yuv420 like them


def face_in_crop(face, crop, src_w, src_h):
    """Source-normalized face -> the cropped frame's normalized coords (may extend past 0..1 if cut off)."""
    if face is None:
        return None
    x, y, w, h = crop
    cx, cy, fw, fh = face
    return ((cx * src_w - x) / w, (cy * src_h - y) / h, fw * src_w / w, fh * src_h / h)


def caption_safe_y(face, frame_h=1920, cap_h=230, preferred=None, margin=0.03, bottom_limit=0.9):
    """Caption center y (px) that doesn't overlap the face box. `face` is in the final frame's coords (face_in_crop).
    Keeps `preferred` if it already clears; else goes below the face, else above it."""
    pref = preferred if preferred is not None else frame_h * 0.78
    if face is None:
        return int(pref)
    _, cy, _, fh = face
    top, bot = (cy - fh / 2 - margin) * frame_h, (cy + fh / 2 + margin) * frame_h
    if pref + cap_h / 2 <= top or pref - cap_h / 2 >= bot:
        return int(pref)
    below = bot + cap_h / 2
    if below + cap_h / 2 <= frame_h * bottom_limit:
        return int(below)
    return int(max(cap_h / 2, top - cap_h / 2))


TURNED = 30.0  # degrees of head yaw past which someone is reading off to the side, not at the lens


def yaws(paths):
    """Head yaw in degrees (+ is toward the person's left) of the biggest face per image, None if no face. pyobjc only."""
    import Quartz  # noqa: F401
    import Vision
    from Foundation import NSURL
    res = []
    for p in paths:
        req = Vision.VNDetectFaceRectanglesRequest.alloc().init()
        h = Vision.VNImageRequestHandler.alloc().initWithURL_options_(NSURL.fileURLWithPath_(str(p)), None)
        ok, _ = h.performRequests_error_([req], None)
        faces = list(req.results() or []) if ok else []
        f = max(faces, key=lambda f: f.boundingBox().size.width * f.boundingBox().size.height, default=None)
        y = f.yaw() if f is not None else None
        res.append(None if y is None else round(float(y) * 57.2958, 1))
    return res


def look_away(video, t0, t1, step=1.0, limit=TURNED):
    """Spans [(start, end, worst_yaw)] in [t0, t1] where the head stays turned past `limit` degrees for 2+ samples in a row."""
    import tempfile
    ts = [t0 + k * step for k in range(int((t1 - t0) / step) + 1)]
    tmp, paths, kept = Path(tempfile.mkdtemp(prefix="look_")), [], []
    try:
        for t in ts:
            p = tmp / f"{len(paths)}.jpg"
            subprocess.run([FFMPEG, "-v", "error", "-y", "-ss", f"{t:.3f}", "-i", str(video), "-frames:v", "1", "-vf", "scale=640:-2", str(p)], check=False)
            if p.exists():
                paths.append(p)
                kept.append(t)
        ys = yaws(paths)
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    return _spans(list(zip(kept, ys)), step, limit)


def _spans(pts, step, limit):
    out, run = [], []
    for t, y in pts + [(None, None)]:
        if y is not None and abs(y) > limit:
            run.append((t, y))
            continue
        if len(run) >= 2:
            out.append((round(run[0][0], 2), round(run[-1][0] + step, 2), max((y for _, y in run), key=abs)))
        run = []
    return out


if __name__ == "__main__":
    import time
    media = Path(__file__).parent / "test_media"
    src = Path(tempfile.mkdtemp()) / "portrait.mp4"
    shutil.copy(media / "portrait.mp4", src)  # keep the cache json out of test_media
    s = time.time(); f = face_box(src, 1.0, 5.0); t1 = time.time() - s
    s = time.time(); f2 = face_box(src, 1.0, 5.0); t2 = time.time() - s
    print("face", f, "first", round(t1, 2), "s cached", round(t2, 4), "s")
    assert f and f == f2 and all(0 < v < 1 for v in f) and f[2] > 0.1, f
    assert face_box(media / "raw.mp4", 0, 0.1, samples=1) is None or True  # no-face / any result must not raise
    # crop: portrait 1080x1920 -> 1000x720 card aspect
    x, y, w, h = crop_for(f, 1080, 1920, 1000 / 720)
    assert 0 <= x and 0 <= y and x + w <= 1080 and y + h <= 1920 and abs(w / h - 1000 / 720) < 0.01, (x, y, w, h)
    eye = (f[1] - f[3] / 2 + EYE * f[3]) * 1920
    assert abs((eye - y) / h - 1 / 3) < 0.02 or y in (0, 1920 - h), (eye, y, h)
    assert crop_for(None, 1920, 1080, 9 / 16)[2:] == (608, 1080)
    fc = face_in_crop(f, (x, y, w, h), 1080, 1920)
    cy = caption_safe_y(fc, frame_h=720, cap_h=120)
    print("crop", (x, y, w, h), "face in crop", [round(v, 2) for v in fc], "caption y", cy)
    assert 60 <= cy <= 660
    # synthetic: face low in frame forces caption above; high face leaves preferred
    assert caption_safe_y((0.5, 0.78, 0.3, 0.2), 1920, 230) < 0.78 * 1920 - 0.1 * 1920
    assert caption_safe_y((0.5, 0.3, 0.3, 0.2), 1920, 230) == int(1920 * 0.78)
    s = time.time(); m = segment_matte(src, 1.0, 2.0, cache_dir=src.parent / "mattes"); t1 = time.time() - s
    s = time.time(); assert segment_matte(src, 1.0, 2.0, cache_dir=src.parent / "mattes") == m; t2 = time.time() - s
    print("matte", m, "first", round(t1, 2), "s cached", round(t2, 4), "s")
    assert m and m.stat().st_size > 1000
    assert _spans([(0, 2), (1, 40), (2, -35), (3, 5), (4, 50), (5, 3)], 1.0, 30) == [(1, 3, 40)]  # lone sample ignored
    ys = yaws(sorted((media).glob("*.jpg"))[:1]) if list(media.glob("*.jpg")) else []
    print("yaws", ys, "real:", look_away(src, 0, 6))
    print("face ok")
