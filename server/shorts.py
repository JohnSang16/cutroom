"""Long video to shorts: Claude picks standalone ranges, we snap them to word boundaries and validate.
Pure apart from chat.ask. `uv run python shorts.py` self-checks with a mocked claude."""
import chat
import cuts

RULES = """Pick standalone short-form clips from this transcript.
- Each clip is a complete semantic unit: starts at the start of a thought, ends when it lands. Never cut mid-sentence.
- A hook in the first 3 seconds (a claim, question, tension), and a payoff before the end.
- Between {min_s} and {max_s} seconds long. At most {max_n} clips. Fewer is fine: never pad weak clips to hit a count,
  return an empty list if nothing stands alone.
- Clips must not overlap.
- title: 2 to 6 words, says what the clip actually delivers. No clickbait the clip does not pay off.
- hook: the opening line as spoken. why: one sentence, why it stands alone. score: 1 to 10, be harsh.
Return JSON: {{"shorts": [{{"start": sec, "end": sec, "title": "", "hook": "", "why": "", "score": 0}}]}}
Times are SOURCE seconds from the transcript below.

TRANSCRIPT (source seconds):
{text}"""


def transcript(words, gap=0.7):
    """Words grouped into lines (new line on a pause), each prefixed with its source start time."""
    out, line = [], []
    for w in words:
        if line and w["s"] - line[-1]["e"] > gap:
            out.append(line)
            line = []
        line.append(w)
    if line:
        out.append(line)
    return "\n".join(f"[{l[0]['s']:.1f}-{l[-1]['e']:.1f}] " + " ".join(w["w"] for w in l) for l in out)


def snap(words, start, end):
    """(first, last) word indexes whose boundaries sit nearest the asked start/end."""
    a = min(range(len(words)), key=lambda k: abs(words[k]["s"] - start))
    b = min(range(len(words)), key=lambda k: abs(words[k]["e"] - end))
    return a, b


def find_shorts(words, max_n=6, min_s=15, max_s=60):
    """[{start, end, title, hook, why, score}] snapped to word boundaries, non overlapping, best first."""
    if not words:
        return []
    out = chat.ask(RULES.format(min_s=min_s, max_s=max_s, max_n=max_n, text=transcript(words)))
    return validate(words, out.get("shorts") or [], max_n, min_s, max_s)


def validate(words, raw, max_n=6, min_s=15, max_s=60):
    ok = []
    for c in sorted((c for c in raw if isinstance(c, dict)), key=lambda c: -(c.get("score") or 0)):
        try:
            a, b = snap(words, float(c["start"]), float(c["end"]))
        except (KeyError, TypeError, ValueError):
            continue
        s, e = words[a]["s"], words[b]["e"]
        if b <= a or not (min_s <= e - s <= max_s):
            continue
        if any(s < x["end"] and e > x["start"] for x in ok):   # higher score already took this stretch
            continue
        ok.append({"start": round(s, 3), "end": round(e, 3), "i0": words[a].get("i", a), "i1": words[b].get("i", b),
                   "title": str(c.get("title") or "").strip(), "hook": str(c.get("hook") or "").strip(),
                   "why": str(c.get("why") or "").strip(), "score": c.get("score") or 0})
        if len(ok) == max_n:
            break
    return sorted(ok, key=lambda c: c["start"])


def apply_short(p, cand):
    """EDL changes making a sequence hold only cand's range: {"words", "segments", "hook"}.
    Words already cut (filler, retake) stay cut; everything outside the range becomes kept=False 'outside short'."""
    ws = []
    for w in p["words"]:
        w = dict(w)
        if w["e"] <= cand["start"] + 1e-6 or w["s"] >= cand["end"] - 1e-6:
            w["kept"], w["reason"] = False, "outside short"
        ws.append(w)
    return {"words": ws, "segments": cuts.build_segments(ws), "hook": cand.get("hook") or p.get("hook")}


def _demo():
    words = [{"i": i, "w": f"w{i}", "s": i * 1.0, "e": i * 1.0 + 0.8, "kept": i != 25, "reason": None if i != 25 else "filler"}
             for i in range(100)]
    raw = [{"start": 10.2, "end": 40.1, "title": "A", "score": 9},      # snaps to 10.0 .. 39.8
           {"start": 30, "end": 60, "title": "overlaps A", "score": 5},  # dropped
           {"start": 50, "end": 55, "title": "too short", "score": 8},
           {"start": 70, "end": 95, "title": "B", "score": 7},
           {"title": "broken"}]
    got = validate(words, raw, max_n=6)
    assert [(c["title"], c["start"], c["end"]) for c in got] == [("A", 10.0, 39.8), ("B", 70.0, 94.8)], got
    assert len(validate(words, raw, max_n=1)) == 1
    assert [c["title"] for c in validate(words, raw, max_s=26)] == ["B"]   # A is 29.8s, too long
    chat.ask = lambda prompt, **k: {"shorts": raw}                      # mock claude
    assert [c["title"] for c in find_shorts(words)] == ["A", "B"]
    assert find_shorts([]) == []
    ed = apply_short({"words": words, "hook": "old"}, got[0])
    kept = [w["i"] for w in ed["words"] if w["kept"]]
    assert kept == [i for i in range(10, 40) if i != 25], kept
    assert all(w["reason"] == "outside short" for w in ed["words"] if w["i"] < 10 or w["i"] >= 40)
    assert ed["words"][25]["reason"] == "filler" and ed["segments"]
    assert words[0]["kept"], "input must not be mutated"
    print("shorts ok")


if __name__ == "__main__":
    _demo()
