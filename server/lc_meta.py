"""daily-lc post caption facts from the original recording: the date it was recorded and the LeetCode problem name,
read off the screen with macOS Vision OCR (LeetCode titles look like "399. Evaluate Division")."""
import json
import re
import subprocess
import tempfile
from datetime import datetime
from pathlib import Path

import render

TITLE = re.compile(r"^\s*(\d{1,4})\.\s+([A-Za-z][A-Za-z0-9 '()\-,]{2,60}?)\s*$")


def recorded_date(path: Path, name: str = "") -> str:
    """M/D/YY. Screen recording names first ("2026-12-08 20-27-46.mov"), then the file's creation_time, then mtime."""
    real = path.resolve()
    for s in (real.name, name):
        m = re.search(r"(\d{4})-(\d{2})-(\d{2})", s or "")
        if m:
            d = datetime(int(m[1]), int(m[2]), int(m[3]))
            break
    else:
        r = subprocess.run([render.FFPROBE, "-v", "error", "-show_entries", "format_tags=creation_time", "-of", "json", str(real)],
                           capture_output=True, text=True)
        ct = (json.loads(r.stdout or "{}").get("format", {}).get("tags", {}) or {}).get("creation_time")
        d = datetime.fromisoformat(ct.replace("Z", "+00:00")).astimezone() if ct else datetime.fromtimestamp(real.stat().st_mtime)
    return f"{d.month}/{d.day}/{d.year % 100}"


def ocr(png: Path) -> list[str]:
    import Vision
    from Foundation import NSURL
    req = Vision.VNRecognizeTextRequest.alloc().init()
    req.setRecognitionLevel_(Vision.VNRequestTextRecognitionLevelAccurate)
    req.setUsesLanguageCorrection_(False)
    h = Vision.VNImageRequestHandler.alloc().initWithURL_options_(NSURL.fileURLWithPath_(str(png)), None)
    h.performRequests_error_([req], None)
    return [o.topCandidates_(1)[0].string() for o in (req.results() or [])]


def problem_name(path: Path, duration: float) -> str | None:
    """Lowercased problem title from a few frames (the description panel can scroll away, so try several)."""
    with tempfile.TemporaryDirectory() as d:
        for f in (0.05, 0.25, 0.5, 0.75):
            png = Path(d) / f"f{f}.png"
            subprocess.run([render.FFMPEG, "-y", "-v", "error", "-ss", f"{duration * f:.2f}", "-i", str(path), "-frames:v", "1", str(png)])
            if not png.exists():
                continue
            for line in ocr(png):
                m = TITLE.match(line)
                if m:
                    return m[2].strip().lower()
    return None


def meta(path: Path, duration: float, name: str = "") -> dict:
    try:
        prob = problem_name(path, duration)
    except Exception as e:  # no Vision, unreadable frame: the caption just leaves the line out
        print("lc ocr failed:", e)
        prob = None
    return {"date": recorded_date(path, name), "problem": prob}


if __name__ == "__main__":  # self-check on the title regex
    assert TITLE.match("399. Evaluate Division")[2] == "Evaluate Division"
    assert TITLE.match("1. Two Sum")[2] == "Two Sum"
    assert not TITLE.match("Description  Editorial")
    print("ok")
