"""Long video to shorts: Claude scores standalone ranges, we snap them to sentence and word boundaries and validate.
Rubric and boundary rules adapted from claude-shorts (MIT, AgriciDaniel): references/scoring-rubric.md, scripts/snap_boundaries.py.
Pure apart from chat.ask. `uv run python shorts.py` self-checks with a mocked claude."""
import chat
import cuts

RULES = """Pick standalone short-form clips from this transcript.
- Each clip is a complete semantic unit: starts at the start of a thought, ends when it lands. Never cut mid-sentence.
- Between {min_s} and {max_s} seconds long, the best are 25 to 40. At most {max_n} clips. Fewer is fine: never pad weak clips
  to hit a count, return an empty list if nothing stands alone. Clips must not overlap, and must not repeat the same subtopic.
- title: 2 to 6 words, says what the clip actually delivers. No clickbait the clip does not pay off.
- hook: the opening line as spoken. why: one sentence, why it stands alone.

Score each clip 0 to 100 on five things (be harsh, most clips land 40 to 70):
- hook: the first 3 seconds. Bold or contrarian claim 80 to 100, curiosity gap 75 to 95, value promise ("here's the exact...") 70 to 90,
  pattern interrupt 70 to 90, starts mid action 60 to 80, "so today I want to talk about" 10 to 40.
  Add 5 to 10 each for a specific number, a named person, company or tool, or a first person experience ("I tested", "I spent 6 months").
- coherence: makes full sense to someone who has not seen the rest. A complete setup, development and resolution is 85 to 100.
  "As I said earlier", "going back to that point", a pronoun with no referent, or ending mid thought is 0 to 40.
- emotion: passionate opinion, a surprise reveal, humor or an honest failure story 70 to 100. Calm facts 40 to 60. Monotone 10 to 30.
- value: actionable content per second. An exact method or framework 75 to 100, specific data 70 to 90, vague advice ("be consistent") 10 to 30.
  Take off points when over 30% of the clip is filler or tangent.
- payoff: how the ending feels. A punchline, reveal or specific next step 75 to 100, a complete thought 65 to 80, fades into another topic 40 to 60,
  cuts off 10 to 30.
Return JSON: {{"shorts": [{{"start": sec, "end": sec, "title": "", "hook": "", "why": "", "hook_s": 0, "coherence": 0, "emotion": 0, "value": 0, "payoff": 0}}]}}
Times are SOURCE seconds from the transcript below.

TRANSCRIPT (source seconds):
{text}"""

WEIGHTS = {"hook_s": 0.30, "coherence": 0.25, "emotion": 0.20, "value": 0.15, "payoff": 0.10}
MIN_SCORE = 6.0     # out of 10: under 60 on the rubric is not worth posting
SPACING = 120.0     # clips of a long take (over 10 minutes) start at least this far apart, so they are not five cuts of one idea
END_REACH = 3.0     # a clip that stops mid sentence is stretched to the sentence end if it is this close
START_REACH = 1.5   # and starts on the sentence that begins near the asked start
END_PAD = 0.3       # breathing room after the last word, never into the next word


def rubric(c):
    """Weighted 0 to 100 sub scores -> 1 to 10. Falls back to the plain `score` when the sub scores are missing."""
    try:
        return round(sum(float(c[k]) * w for k, w in WEIGHTS.items()) / 10, 1)
    except (KeyError, TypeError, ValueError):
        try:
            return float(c.get("score") or 0)
        except (TypeError, ValueError):
            return 0.0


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


def _ends_sentence(w):
    return w["w"].rstrip()[-1:] in ".?!"


def snap(words, start, end):
    """(first, last) word indexes for the asked start/end: the nearest word edges, then the start moved to the sentence
    that begins within START_REACH and the end stretched to the next sentence end within END_REACH."""
    a = min(range(len(words)), key=lambda k: abs(words[k]["s"] - start))
    b = min(range(len(words)), key=lambda k: abs(words[k]["e"] - end))
    begins = [k for k in range(len(words)) if (k == 0 or _ends_sentence(words[k - 1])) and abs(words[k]["s"] - words[a]["s"]) <= START_REACH]
    if begins and not (a == 0 or _ends_sentence(words[a - 1])):
        a = min(begins, key=lambda k: abs(words[k]["s"] - words[a]["s"]))
    if not _ends_sentence(words[b]):
        k = next((k for k in range(b + 1, len(words)) if _ends_sentence(words[k]) and words[k]["e"] - words[b]["e"] <= END_REACH), None)
        stop = next((k for k in range(b + 1, len(words)) if words[k]["s"] - words[k - 1]["e"] > 1.5), len(words))  # not across a long pause
        if k is not None and k < stop:
            b = k
    return a, b


def find_shorts(words, max_n=6, min_s=15, max_s=60):
    """[{start, end, title, hook, why, score, ...sub scores}] snapped to sentence and word boundaries, non overlapping, best first."""
    if not words:
        return []
    out = chat.ask(RULES.format(min_s=min_s, max_s=max_s, max_n=max_n, text=transcript(words)))
    return validate(words, out.get("shorts") or [], max_n, min_s, max_s)


def validate(words, raw, max_n=6, min_s=15, max_s=60):
    ok = []
    long_take = bool(words) and words[-1]["e"] - words[0]["s"] > 600
    for c in sorted((c for c in raw if isinstance(c, dict)), key=lambda c: -rubric(c)):
        score = rubric(c)
        if score < MIN_SCORE:
            continue
        try:
            a, b = snap(words, float(c["start"]), float(c["end"]))
        except (KeyError, TypeError, ValueError):
            continue
        s = words[a]["s"]
        e = words[b]["e"] + END_PAD
        if b + 1 < len(words):
            e = min(e, words[b + 1]["s"])       # the pad never reaches the next word
        if b <= a or not (min_s <= e - s <= max_s):
            continue
        if any(s < x["end"] and e > x["start"] for x in ok):   # higher score already took this stretch
            continue
        if long_take and any(abs(s - x["start"]) < SPACING for x in ok):
            continue
        ok.append({"start": round(s, 3), "end": round(e, 3), "i0": words[a].get("i", a), "i1": words[b].get("i", b),
                   "title": str(c.get("title") or "").strip(), "hook": str(c.get("hook") or "").strip(),
                   "why": str(c.get("why") or "").strip(), "score": score,
                   **{k: c[k] for k in WEIGHTS if isinstance(c.get(k), (int, float))}})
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
    raw = [{"start": 10.2, "end": 40.1, "title": "A", "score": 9},      # snaps to 10.0 .. 39.8, padded to the next word at 40.0
           {"start": 30, "end": 60, "title": "overlaps A", "score": 5},  # dropped
           {"start": 50, "end": 55, "title": "too short", "score": 8},
           {"start": 70, "end": 95, "title": "B", "score": 7},
           {"title": "broken"}]
    got = validate(words, raw, max_n=6)
    assert [(c["title"], c["start"], c["end"]) for c in got] == [("A", 10.0, 40.0), ("B", 70.0, 95.0)], got
    assert len(validate(words, raw, max_n=1)) == 1
    assert [c["title"] for c in validate(words, raw, max_s=26)] == ["B"]   # A is 30s, too long
    chat.ask = lambda prompt, **k: {"shorts": raw}                      # mock claude
    assert [c["title"] for c in find_shorts(words)] == ["A", "B"]
    assert find_shorts([]) == []
    ed = apply_short({"words": words, "hook": "old"}, got[0])
    kept = [w["i"] for w in ed["words"] if w["kept"]]
    assert kept == [i for i in range(10, 40) if i != 25], kept
    assert all(w["reason"] == "outside short" for w in ed["words"] if w["i"] < 10 or w["i"] >= 40)
    assert ed["words"][25]["reason"] == "filler" and ed["segments"]
    assert words[0]["kept"], "input must not be mutated"
    # rubric: weighted sub scores win over a loose score, and a clip under 6 is dropped
    sub = {"hook_s": 90, "coherence": 80, "emotion": 70, "value": 60, "payoff": 50}      # 27+20+14+9+5 = 75 -> 7.5
    assert rubric(sub) == 7.5 and rubric({"score": 8}) == 8 and rubric({"title": "x"}) == 0
    weak = {"start": 10, "end": 40, "hook_s": 30, "coherence": 40, "emotion": 30, "value": 30, "payoff": 30}
    assert validate(words, [weak]) == [] and validate(words, [{**weak, **sub}])[0]["score"] == 7.5
    assert validate(words, [{**weak, **sub}])[0]["hook_s"] == 90
    # sentence snapping: start moves to the sentence that begins nearby, end stretches to the next sentence end
    pw = [{**w, "w": w["w"] + ("." if w["i"] % 16 == 8 else "")} for w in words]            # sentences end after w8, w24, w40, ...
    a, b = snap(pw, 25.2, 38.0)
    assert (a, b) == (25, 40), (a, b)                                                          # w25 starts the sentence after w24; w40 is 3.0s past w37, the word nearest 38.0
    assert snap(pw, 25.2, 31.0)[1] == 30                                                       # next sentence end is 9s away: left alone
    gap = [dict(w, s=w["s"] + (5 if w["i"] > 38 else 0), e=w["e"] + (5 if w["i"] > 38 else 0)) for w in pw]
    assert snap(gap, 25.2, 38.0)[1] == 37, "a long pause stops the stretch"
    # spacing: on a take over 10 minutes two clips need 2 minutes between their starts
    long_ = [{"i": i, "w": f"w{i}", "s": i * 1.0, "e": i * 1.0 + 0.8, "kept": True, "reason": None} for i in range(800)]
    two = [{"start": 100, "end": 130, "title": "X", "score": 9}, {"start": 160, "end": 190, "title": "Y", "score": 8},
           {"start": 300, "end": 330, "title": "Z", "score": 7}]
    assert [c["title"] for c in validate(long_, two)] == ["X", "Z"]
    print("shorts ok")


if __name__ == "__main__":
    _demo()
