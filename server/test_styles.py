"""run: uv run python test_styles.py"""
import tempfile
from pathlib import Path

import pipeline as pl
import render

for name, style in (("fast-vlog", "punchy"), ("cozy-build", "pixel"), ("pov-skit", "regular"), ("teacher", "clean")):
    k = pl.style_knobs(name)
    assert k and k["style"] == style, (name, k)

p = {"captions": {"enabled": True, "max_words": 3, "style": "bold", "position": 0.7}, "words": [], "segments": []}
assert pl.apply_patch(p, {"style_sheet": "cozy-build"}) and p["captions"]["style"] == "pixel" and p["style_sheet"] == "cozy-build"
assert not pl.apply_patch(p, {"style_sheet": "nope"}) and p["style_sheet"] == "cozy-build"

import caption_track

out = Path(tempfile.mkdtemp())
frames = {}
for st in render.CAPTION_STYLES:
    style = render.caption_style({"style": st, "active_word": True}, 1344)
    img = caption_track._frame(["HOLY", "SHI-"], 1, {**caption_track.DEFAULT_STYLE, **style}, render.W, 240)
    assert img.getbbox(), st  # something got drawn
    img.save(out / f"{st}.png")
    frames[st] = img.tobytes()
assert frames["punchy"] != frames["bold"]
assert render.caption_style({"active_word": False}, 0)["hl"] is None
assert render.caption_style({"active_word": True, "highlight": "red;drop"}, 0)["hl"] == render.HIGHLIGHT
print("ok", out)

# caption track position: split cues 1-2 shift, full cues stay put, all-full is a plain 0
cues = [[("a", 0, 1)], [("b", 1, 2)], [("c", 2, 3)], [("d", 3, 4)]]
pos = [(0, 0), (43, -200), (43, -200), (0, 5)]
starts = [c[0][1] for c in cues]
assert render.offset_expr([(a, x) for a, (x, _) in zip(starts, pos)]) == "43*gte(t,1.000)*lt(t,3.000)"
assert render.offset_expr([(a, y) for a, (_, y) in zip(starts, pos)]) == "-200*gte(t,1.000)*lt(t,3.000)+5*gte(t,3.000)"
assert render.offset_expr([(a, 0) for a in starts]) == "0"
# face fit export: crop follows the per-segment face, no faces = plain center crop
pr = render.preset("feed")
vf = render.export_args(Path("m.mp4"), Path("o.mp4"), pr, "face", "balanced", None, None, [[0, [0.5, 0.3, 0.3, 0.2]], [2.0, None]])
vf = vf[vf.index("-vf") + 1]
assert vf.startswith("crop=1080:1350:x='0+0':y='284+-204*gte(t,0.000)*lt(t,2.000)'"), vf  # face high: crop moves up, then center
vf = render.export_args(Path("m.mp4"), Path("o.mp4"), pr, "face", "balanced", None, None, [])
assert "x='0+0':y='284+0'" in vf[vf.index("-vf") + 1]
print("offset ok")

# segment clip transform: defaults keep the old chain, a transform goes through place(), PATCH stores only non defaults
assert not render.has_xform({"s": 0, "e": 1, "zoom": 1.0}) and render.has_xform({"scale": 1.2})
cur = pl.seg_look({"s": 0, "e": 1, "zoom": 1.0}, {"scale": "1.5", "x": 0, "fit": "fit", "opacity": 3})
assert pl.seg_look({"s": 0, "e": 1, "speed": 2}, {"speed": 1}) == {"s": 0, "e": 1} and pl.seg_look({}, {"speed": 9}) == {"speed": 4.0}
assert cur == {"s": 0, "e": 1, "zoom": 1.0, "scale": 1.5, "fit": "fit"}, cur  # opacity 3 clamps to 1 = default
assert "rotate" not in pl.seg_look(cur, {"scale": 1.0}) and "scale" not in cur
fl = render.place("0:v", {"fit": "fit", "rotation": 90, "opacity": 0.5, "x": 10}, 1920, 1080, 1080, 1920, 1.0, 2.0, "v0")
assert "scale=1080:608" in fl[0] and "rotate=1.570796" in fl[0] and "aa=0.500" in fl[0] and "(W-w)/2+10.0" in fl[2], fl
assert pl.seg_look({}, {"saturation": 1, "temperature": "40"}) == {"temperature": 40.0} and pl.seg_look({"saturation": 0.5}, {"saturation": 1.0}) == {}
assert pl.seg_look({"effects": ["bw"]}, {"effects": ["nope", "bw", "bw", "vignette"]}) == {"effects": ["bw", "vignette"]}
assert pl.seg_look({"effects": ["bw"]}, {"effects": []}) == {}
assert render.color_chain({"effects": ["bw", "x"]}) == "hue=s=0"
assert pl.clean_markers([{"at": "2"}, {"at": 1, "text": "hook"}, {"x": 1}]) == [{"at": 1.0, "text": "hook"}, {"at": 2.0, "text": ""}]
assert render.color_chain({}) == "" and render.color_chain({"saturation": 5, "temperature": 100}) == "eq=saturation=2.000,colortemperature=temperature=3000"
import caption_track
ws = [{"w": w, "s": i, "e": i + 0.5, "kept": True} for i, w in enumerate(["so", "um,", "yes"])]
assert [t for g in caption_track.word_cues(ws, [{"s": 0, "e": 9, "zoom": 1}], 3, drop_fillers=True) for t, *_ in g] == ["so", "yes"]
assert render.seq_settings({}) == render.SEQ_DEFAULT
assert render.clean_seq({"w": 1919, "h": 100, "fps": 29.9, "sample_rate": 1}) == {**render.SEQ_DEFAULT, "w": 1920, "h": 240, "fps": 29.97, "sample_rate": 48000}
assert pl.apply_patch(q := {"sequence_settings": None}, {"sequence_settings": {"w": 1080, "h": 1080}}) and q["sequence_settings"]["h"] == 1080
assert not pl.apply_patch(q, {"sequence_settings": {"h": 1080}})
assert render.clean_seq({"punch_ins": False})["punch_ins"] is False and render.seq_settings({})["scale"] == 1.0
q2 = {"segments": [{"s": 0, "e": 1, "zoom": 1.12}]}
assert pl.apply_patch(q2, {"sequence_settings": {"punch_ins": False}}) and q2["segments"][0]["zoom"] == 1.0
print("xform ok")

# titles: nudge/animation/behind kept only when set, one behind at a time
ts = pl.clean_titles([{"at": 1, "dur": 3, "text": "BIG", "behind": True, "animation": "pop", "x": 0},
                      {"at": 2, "dur": 2, "text": "two", "behind": True, "y": -40, "animation": "spin"}, {"text": " "}])
assert ts == [{"at": 1.0, "dur": 3.0, "text": "BIG", "animation": "pop", "behind": True}, {"at": 2.0, "dur": 2.0, "text": "two", "y": -40.0}], ts
assert render.title_of({"text": "a", "at": 2})["b"] == 5.0 and render.title_of({"text": "a", "animation": "x"})["anim"] == "none"
print("titles ok")

# import settings -> EDL defaults
q = pl.import_settings({"captions": {"enabled": True}, "audio": {"clean_voice": "off"}},
                       {"cut": False, "hooks": False, "captions": False, "clean_voice": "normal", "mood": "hype", "language": "en", "x": 1})
assert q["captions"]["enabled"] is False and q["audio"]["clean_voice"] == "normal"
assert q["import_settings"] == {"cut": False, "hooks": False, "captions": False, "mode": "raw", "language": "en", "mood": "hype"}, q
assert pl.import_settings({"captions": {}, "audio": {}}, {"language": "auto", "mood": "auto", "clean_voice": "loud"})["import_settings"] == {"mode": "raw"}
assert pl.import_settings({"captions": {}, "audio": {}}, {"mode": "raw"})["import_settings"]["mode"] == "raw"
ws = [{"i": i, "w": w, "s": i * 0.4, "e": i * 0.4 + 0.3, "kept": True, "reason": None} for i, w in enumerate("so um this is it".split())]
ap = {"words": ws, "segments": [{"s": 0, "e": 2.0, "zoom": 1.0}], "captions": {"enabled": False}, "music": {}, "broll": []}
assert pl.auto_steps(ap, ["captions", "cut"]) == ["cut", "captions"] and ap["captions"]["enabled"] and not ws[1]["kept"]
print("import settings ok")

# sfx roles: folder first for memes, then name words, then the folder default
assert [pl.sfx_role(c, n) for c, n in (("meme", "vine-boom"), ("transition", "camera-shutter"), ("transition", "flashback"),
        ("suspense", "riser-impact"), ("popup", "impact"), ("money", "register"), ("wake", "puff"), ("transition", "x"))] == \
    ["meme", "ui", "whoosh", "riser", "impact", "reward", "ui", "whoosh"]
print("sfx roles ok")
