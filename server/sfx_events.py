"""Layer 3, place: watch a rendered out.mp4 + its EDL, find the moments that want a sound, propose [{at, role, reason}].

rules (server/sfx.md + the reel's): land one frame after the visual event, sit under the voice (gain per role, hook
softer), 0.4 to 0.9 audible hits per 10s (cap 0.9, at least 2s apart), never on top of a stressed word, rotate variants,
one keyboard click per word for typed text (not counted as hits). plain cuts get nothing (sfx.md: "no sound on a plain
cut or zoom"), a punch-in only gets a soft whoosh when there's room. caption cues are not events (one every ~1s).
`propose()` is pure; `detect()` runs ffmpeg; `events()` does both. `python sfx_events.py` self-checks.
"""
import re
import subprocess
from pathlib import Path

import numpy as np

import cuts
from structure import SFX_GAP

FPS = 30
HITS_PER_10S = 0.9
HOOK_S, HOOK_DB = 3.0, -4.0   # sfx.md: "this boom hits a little too hard under the hook", fixed with a 4 dB cut
SHIFT_MAX = 0.12              # a hit may slide this far past a stressed word, else it's dropped
# role -> (priority, gain_db, base name for variants). lower priority number wins the density cap
ROLES = {
    "impact": (0, -14.0, "impact"),        # section headline lands
    "pop": (1, -16.0, "click"),            # title / on-screen text pops in
    "whoosh": (2, -16.0, "whoosh"),        # layout switch or b-roll in
    "visual": (3, -18.0, "click"),         # on-screen change the EDL doesn't explain (b-roll internal cut, overlay)
    "swish": (4, -20.0, "whoosh"),         # b-roll out
    "zoom": (5, -20.0, "whoosh"),          # punch-in start
    "key": (9, -22.0, "click"),            # typed text, one per word, outside the cap
}
TYPED = {"type", "typewriter", "typed"}


def edl_events(p):
    """[(t, role, reason)] in output time from segments, titles and b-roll."""
    out, acc, prev = [], 0.0, None
    for k, g in enumerate(p.get("segments") or []):
        if prev is not None:
            if g.get("layout", "full") != prev.get("layout", "full"):
                out.append((acc, "whoosh", f"layout {prev.get('layout', 'full')} -> {g.get('layout', 'full')} (seg {k})"))
            elif (g.get("zoom") or 1) > (prev.get("zoom") or 1) + 0.05:
                out.append((acc, "zoom", f"punch-in {prev.get('zoom')} -> {g.get('zoom')} (seg {k})"))
        if g.get("title") and (prev is None or prev.get("title") != g.get("title")):
            out.append((acc, "impact", f"headline {g['title']!r}"))
        acc += cuts.seg_dur(g)
        prev = g
    for t in p.get("titles") or []:
        text, at = str(t.get("text") or "").strip(), float(t.get("at") or 0)
        if not text:
            continue
        if (t.get("animation") or t.get("anim")) in TYPED or t.get("typed"):
            words, span = text.split(), min(float(t.get("dur") or 3.0) * 0.6, 0.12 * len(text))
            out += [(at + span * j / max(len(words), 1), "key", f"typed {w!r}") for j, w in enumerate(words)]
        else:
            out.append((at, "pop", f"title {text!r}"))
    for b in p.get("broll") or []:
        at, dur = float(b["at"]), float(b.get("dur", 2.0))
        out += [(at, "whoosh", f"b-roll in {b['file']}"), (at + dur, "swish", f"b-roll out {b['file']}")]
    return sorted(out)


def stressed_spans(p, rms=None, q=0.85):
    """output-time spans of the loudest kept words (top 15% by rms). rms: {word i: value}; None = every kept word
    over 0.5s long counts as stressed (no audio)."""
    segs, spans = p.get("segments") or [], []
    ws = [w for w in p.get("words") or [] if w.get("kept")]
    cut = np.quantile(list(rms.values()), q) if rms else None
    for w in ws:
        a, b = cuts.to_out(w["s"], segs), cuts.to_out(w["e"], segs)
        if a is None or b is None:
            continue
        if (rms and rms.get(w["i"], 0) >= cut) or (not rms and w["e"] - w["s"] > 0.5):
            spans.append((a, b))
    return spans


def variants(library, base):
    """library names usable for a role, main name first. -reel cuts are music fragments, -stock duplicates the main."""
    vs = [n for n in sorted(library or []) if re.fullmatch(rf"{re.escape(base)}(-[a-z0-9]+)*", n) and not re.search(r"-(reel|stock)", n)]
    return sorted(vs, key=lambda n: n != base) or [base]


def propose(p, scenes=(), stressed=(), fps=FPS, library=None, total=None):
    """Pure. p: project EDL. scenes: [(t, kind)] from detect(), kind "cut" | "text". stressed: [(a, b)] output spans.
    -> [{at, role, reason, name, gain_db}] sorted by time, ready to merge into p["sfx"]."""
    total = total if total is not None else cuts.out_duration(p.get("segments") or [])
    cands = edl_events(p)
    known = [t for t, _, _ in cands] + [0.0]
    for t, kind in scenes:  # visual changes the EDL can't explain (2 frames of slack)
        if all(abs(t - u) > 2.0 / fps for u in known):
            cands.append((t, "visual", f"frame diff: {'hard cut' if kind == 'cut' else 'on-screen text/overlay appears'}"))
    frame = 1.0 / fps
    landed = []
    for t, role, why in cands:
        at = t + frame
        hit = next(((a, b) for a, b in stressed if a - 0.03 <= at < b), None)
        if hit and role != "key":
            if hit[1] + frame - at > SHIFT_MAX:
                continue  # would sit on a stressed word: drop
            at, why = hit[1] + frame, why + " (slid past a stressed word)"
        if 0 <= at < total - 0.2:
            landed.append((at, role, why))
    keys = [c for c in landed if c[1] == "key"]
    cap = max(1, int(HITS_PER_10S * total / 10))
    keep = []
    for c in sorted((c for c in landed if c[1] != "key"), key=lambda c: (ROLES[c[1]][0], c[0])):
        if len(keep) >= cap or any(abs(c[0] - u[0]) < SFX_GAP for u in keep):
            continue
        ts = sorted([u[0] for u in keep] + [c[0]])
        if any(ts[i + 2] - ts[i] < 10.0 for i in range(len(ts) - 2)):
            continue  # no 10s window holds 3 hits
        keep.append(c)
    out, turn = [], {}
    for at, role, why in sorted(keep + keys):
        pri, gain, base = ROLES[role]
        vs = variants(library, base)
        k = turn.get(base, 0)
        turn[base] = k + 1
        out.append({"at": round(at, 3), "role": role, "reason": why, "name": vs[k % len(vs)],
                    "gain_db": gain + (HOOK_DB if at < HOOK_S and role != "key" else 0.0)})
    return out


def detect(mp4, cut_thr=0.3, text_thr=0.06):
    """ffmpeg scene scores on a 270px proxy: full frame > cut_thr = "cut", top third (headline area, above the
    captions) > text_thr = "text". -> [(t, kind)]"""
    def scan(vf, thr):
        r = subprocess.run(["ffmpeg", "-hide_banner", "-i", str(mp4), "-an", "-vf", f"{vf},select='gt(scene,{thr})',showinfo", "-f", "null", "-"],
                           capture_output=True, text=True)
        return [float(m) for m in re.findall(r"pts_time:([\d.]+)", r.stderr)]
    cutst = scan("scale=270:-2", cut_thr)
    text = [t for t in scan("scale=270:-2,crop=iw:ih*0.3:0:0", text_thr) if all(abs(t - u) > 0.1 for u in cutst)]
    return sorted([(t, "cut") for t in cutst] + [(t, "text") for t in text])


def word_rms(mp4, p):
    """{word i: rms} for kept words, measured in the render's audio (16 kHz mono)."""
    r = subprocess.run(["ffmpeg", "-v", "error", "-i", str(mp4), "-vn", "-ac", "1", "-ar", "16000", "-f", "f32le", "-"], capture_output=True)
    x = np.frombuffer(r.stdout, dtype=np.float32)
    out, segs = {}, p.get("segments") or []
    for w in p.get("words") or []:
        a, b = (cuts.to_out(w["s"], segs), cuts.to_out(w["e"], segs)) if w.get("kept") else (None, None)
        if a is not None and b is not None and b > a:
            seg = x[int(a * 16000):int(b * 16000)]
            out[w["i"]] = float(np.sqrt((seg ** 2).mean())) if len(seg) else 0.0
    return out


def events(mp4, p, library=None):
    """detect + propose for a real render."""
    fps = float((p.get("source") or {}).get("fps") or FPS)
    return propose(p, detect(mp4), stressed_spans(p, word_rms(mp4, p) or None), fps, library)


if __name__ == "__main__":
    import json
    import sys
    # pure: layout switch -> whoosh, headline -> impact (soft under the hook), punch-in -> zoom, b-roll in/out
    segs = [{"s": 0, "e": 4, "zoom": 1.0, "layout": "split", "title": "Big Idea"}, {"s": 4, "e": 8, "zoom": 1.0, "layout": "full"},
            {"s": 8, "e": 12, "zoom": 1.12, "layout": "full"}, {"s": 12, "e": 20, "zoom": 1.0, "layout": "full"},
            {"s": 20, "e": 30, "zoom": 1.0, "layout": "split", "title": "Second Point"}]
    p = {"segments": segs, "words": [], "titles": [{"at": 15.0, "text": "Type This Out", "animation": "type"}],
         "broll": [{"file": "a/gym.mov", "at": 24.0, "dur": 2.0}]}
    lib = ["whoosh", "whoosh-cinematic", "whoosh-reel", "whoosh-stock", "impact", "impact-2", "click", "click-2"]
    out = propose(p, library=lib)
    roles = {(round(x["at"], 2), x["role"]) for x in out}
    assert (round(0 + 1 / 30, 2), "impact") in roles and out[0]["gain_db"] == -18.0, out  # hook impact 4 dB softer
    assert (round(20 + 1 / 30, 2), "impact") in roles, out  # impact beats the whoosh at the same cut
    assert [x for x in out if x["role"] == "key"] and len([x for x in out if x["role"] == "key"]) == 3  # one per word
    hits = [x for x in out if x["role"] != "key"]
    assert len(hits) <= max(1, int(0.9 * 30 / 10)), hits
    ts = [x["at"] for x in hits]
    assert all(b - a >= SFX_GAP for a, b in zip(ts, ts[1:])), ts
    assert not any(n["name"] in ("whoosh-reel", "whoosh-stock") for n in out)
    assert [x["name"] for x in out if x["role"] == "impact"] == ["impact", "impact-2"], out  # rotates variants
    # stressed word on the cut: a hit slides 1 frame past a short stressed word, drops when the word is long
    s1 = propose(p, stressed=[(19.98, 20.06)], library=lib)
    assert any(abs(x["at"] - (20.06 + 1 / 30)) < 1e-3 and x["role"] == "impact" for x in s1), s1
    s2 = propose(p, stressed=[(19.9, 20.6)], library=lib)
    assert not any(19.9 <= x["at"] < 20.6 for x in s2), s2
    # unexplained frame change -> visual pop, explained one ignored
    s3 = propose({**p, "titles": [], "broll": []}, scenes=[(4.0, "cut"), (13.0, "text")], library=lib, total=60)
    assert any(x["role"] == "visual" and abs(x["at"] - 13.033) < 1e-3 for x in s3) and not any(x["role"] == "visual" and x["at"] < 5 for x in s3), s3

    # real ffmpeg on test_media: full 0-3s, split 3-6s, full 6-9s with a card dropping into the headline area at 7.5s
    tm = Path(__file__).resolve().parent / "test_media"
    tmp = Path(__file__).resolve().parent.parent / "data" / "cache" / "events-selftest"
    tmp.mkdir(parents=True, exist_ok=True)
    mp4 = tmp / "out.mp4"
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-loop", "1", "-t", "3", "-framerate", "30", "-i", str(tm / "frame_full.png"),
                    "-loop", "1", "-t", "3", "-framerate", "30", "-i", str(tm / "frame_split.png"),
                    "-loop", "1", "-t", "3", "-framerate", "30", "-i", str(tm / "frame_full.png"),
                    "-loop", "1", "-framerate", "30", "-i", str(tm / "take.png"), "-i", str(tm / "voice.wav"),
                    "-filter_complex", "[0][1][2]concat=n=3:v=1:a=0,format=yuv420p[v];[3]scale=300:300[c];"
                    "[v][c]overlay=390:120:enable='gte(t,7.5)'[o]", "-map", "[o]", "-map", "4:a", "-t", "9",
                    "-c:v", "libx264", "-preset", "ultrafast", "-c:a", "aac", str(mp4)], check=True)
    sc = detect(mp4)
    print("detect:", sc)
    assert any(abs(t - 3) < 0.05 and k == "cut" for t, k in sc) and any(abs(t - 6) < 0.05 and k == "cut" for t, k in sc), sc
    assert any(abs(t - 7.5) < 0.05 and k == "text" for t, k in sc), sc
    edl = {"source": {"fps": 30}, "segments": [{"s": 0, "e": 3, "zoom": 1, "layout": "full"}, {"s": 3, "e": 6, "zoom": 1, "layout": "split"},
                                                {"s": 6, "e": 9, "zoom": 1, "layout": "full"}], "titles": [], "broll": [], "words": []}
    ev = events(mp4, edl, lib)
    print(json.dumps(ev, indent=1))
    assert [x["role"] for x in ev][:1] == ["whoosh"] and abs(ev[0]["at"] - 3.033) < 1e-3, ev
    if len(sys.argv) > 1:  # python sfx_events.py <project dir>: dry run on a real project
        d = Path(sys.argv[1])
        pj = json.loads((d / "project.json").read_text())
        sys.path.insert(0, str(Path(__file__).parent))
        from pipeline import sfx_items
        print(json.dumps(events(d / "out.mp4", pj, [x["name"] for x in sfx_items()]), indent=1))
    print("sfx_events ok")
