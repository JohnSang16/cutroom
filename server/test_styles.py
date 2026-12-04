"""run: uv run python test_styles.py"""
import tempfile
from pathlib import Path

import pipeline as pl
import render

for name, style in (("gus", "gus"), ("sarah", "pixel"), ("pov", "regular"), ("hourglass", "clean")):
    k = pl.style_knobs(name)
    assert k and k["style"] == style, (name, k)

p = {"captions": {"enabled": True, "max_words": 3, "style": "bold", "position": 0.7}, "words": [], "segments": []}
assert pl.apply_patch(p, {"style_sheet": "sarah"}) and p["captions"]["style"] == "pixel" and p["style_sheet"] == "sarah"
assert not pl.apply_patch(p, {"style_sheet": "nope"}) and p["style_sheet"] == "sarah"

out = Path(tempfile.mkdtemp())
for st in render.CAPTION_STYLES:
    assert render.caption_png("HOLY SHI-", out, st).exists()
assert render.caption_png("HI", out, "gus") != render.caption_png("HI", out, "bold")
print("ok", out)
