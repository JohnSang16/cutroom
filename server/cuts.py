"""Pure cut logic: words in, cut flags / segments / output-time mapping out. `python cuts.py` self-checks."""
import re

FILLERS = {"um", "umm", "uh", "uhh", "uhm", "er", "erm", "ah", "hmm", "hm", "mm"}
PAD = 0.06          # padding around kept words, small so cuts land on word edges
MERGE = 0.15        # padded gaps under this are merged
PAUSE = 0.35        # a gap longer than this is a pause (trimmed out of the cut)
RETAKE_WINDOW = 15.0
SEG_MAX = 3.0       # ~3s per zoom beat
ZOOMS = (1.0, 1.12)


def norm(w):
    return re.sub(r"[^a-z0-9']", "", w.lower())


def mark_cuts(words):
    """Set kept/reason on each word (fillers, retakes, false starts). Mutates and returns words."""
    for w in words:
        w["kept"], w["reason"] = True, None
        if norm(w["w"]) in FILLERS:
            w["kept"], w["reason"] = False, "filler"

    live = [w for w in words if w["kept"]]
    toks = [norm(w["w"]) for w in live]

    # retakes: a 3+ word phrase that repeats within the window, after a pause -> cut everything
    # from the earlier occurrence up to the later one (keep the later take)
    i = 0
    while i < len(live) - 2:
        for j in range(i + 3, len(live) - 2):
            if live[j]["s"] - live[i]["s"] > RETAKE_WINDOW:
                break
            restart = live[j]["s"] - live[j - 1]["e"] > PAUSE
            if restart and toks[i:i + 3] == toks[j:j + 3]:
                for w in live[i:j]:
                    w["kept"], w["reason"] = False, "retake"
                i = j - 1
                break
        i += 1

    # false starts: a run of <=4 words, then a pause, then a restart with the same first word
    runs = split_runs([w for w in words if w["kept"]])
    for a, b in zip(runs, runs[1:]):
        if len(a) <= 4 and norm(a[0]["w"]) == norm(b[0]["w"]) and a[0]["kept"]:
            for w in a:
                w["kept"], w["reason"] = False, "false_start"
    return words


def split_runs(ws, punct=False):
    """Split consecutive words into runs at pauses (and sentence ends if punct)."""
    runs = []
    for w in ws:
        if runs and w["s"] - runs[-1][-1]["e"] <= PAUSE and not (punct and runs[-1][-1]["w"].rstrip()[-1:] in ".?!"):
            runs[-1].append(w)
        else:
            runs.append([w])
    return runs


def lines(words):
    """Kept words grouped into spoken lines (split at pauses, sentence ends and cuts)."""
    out, cur = [], []
    for w in words:
        if not w["kept"]:
            if cur:
                out.append(cur)
            cur = []
            continue
        if cur and (w["s"] - cur[-1]["e"] > PAUSE or cur[-1]["w"].rstrip()[-1:] in ".?!"):
            out.append(cur)
            cur = []
        cur.append(w)
    return out + [cur] if cur else out


def build_segments(words):
    """Source ranges from kept words: padded, clamped so padding never leaks into a cut word,
    merged across short gaps, never across a cut word. Long pauses fall out as segment gaps."""
    segs = []
    for k, w in enumerate(words):
        if not w["kept"]:
            continue
        prev = words[k - 1] if k else None
        nxt = words[k + 1] if k + 1 < len(words) else None
        s = max(w["s"] - PAD, prev["e"] if prev else 0.0, 0.0)
        e = min(w["e"] + PAD, nxt["s"] if nxt else w["e"] + PAD)
        if segs and prev and prev["kept"] and s - segs[-1]["e"] < MERGE:
            segs[-1]["e"] = round(e, 3)
        else:
            segs.append({"s": round(s, 3), "e": round(e, 3), "zoom": 1.0})
    return assign_zoom(segs)


def assign_zoom(segs):
    """Split long segments into ~3s beats and alternate 1.0 / 1.12 per beat of output time."""
    out = []
    for g in segs:
        s = g["s"]
        while g["e"] - s > SEG_MAX * 1.4:
            out.append({"s": s, "e": round(s + SEG_MAX, 3)})
            s = round(s + SEG_MAX, 3)
        out.append({"s": s, "e": g["e"]})
    beat, acc = 0, 0.0
    for g in out:
        if acc >= SEG_MAX:
            beat, acc = beat + 1, 0.0
        g["zoom"] = ZOOMS[beat % 2]
        acc += g["e"] - g["s"]
    return out


def to_out(t, segs):
    """Source time -> output time, or None if t falls in a cut."""
    acc = 0.0
    for g in segs:
        if g["s"] <= t <= g["e"]:
            return round(acc + t - g["s"], 3)
        acc += g["e"] - g["s"]
    return None


def to_src(t, segs):
    """Output time -> source time (clamped to the end)."""
    acc = 0.0
    for g in segs:
        d = g["e"] - g["s"]
        if t <= acc + d:
            return g["s"] + t - acc
        acc += d
    return segs[-1]["e"] if segs else 0.0


def out_duration(segs):
    return sum(g["e"] - g["s"] for g in segs)


def cues(words, segs, max_words=3):
    """Caption cues [(text, out_start, out_end)] from kept words, max_words per cue, broken at pauses."""
    res = []
    for line in lines(words):
        for k in range(0, len(line), max_words):
            chunk = line[k:k + max_words]
            a, b = to_out(chunk[0]["s"], segs), to_out(chunk[-1]["e"], segs)
            if a is None or b is None:
                continue
            text = " ".join(re.sub(r"[^\w'%$&-]", "", w["w"]) for w in chunk).upper().strip()
            if text:
                res.append((text, a, b))
    # hold each cue until the next one starts if the gap is tiny (no flicker)
    for k in range(len(res) - 1):
        if res[k + 1][1] - res[k][2] < 0.3:
            res[k] = (res[k][0], res[k][1], res[k + 1][1])
    return res


if __name__ == "__main__":
    def mk(text, start=0.0, gaps=None):
        ws, t = [], start
        for k, w in enumerate(text.split()):
            t += (gaps or {}).get(k, 0.05)
            ws.append({"i": k, "w": w, "s": round(t, 3), "e": round(t + 0.3, 3)})
            t += 0.3
        return ws

    # filler
    ws = mark_cuts(mk("so um this is it"))
    assert [w["reason"] for w in ws] == [None, "filler", None, None, None], ws

    # retake: earlier take cut, later kept
    ws = mark_cuts(mk("this is my hook. this is my hook done", gaps={4: 0.8}))
    assert [w["kept"] for w in ws] == [False] * 4 + [True] * 5, [(w["w"], w["reason"]) for w in ws]
    assert ws[0]["reason"] == "retake"

    # no retake when the repeat runs on without a pause (could be intentional)
    ws = mark_cuts(mk("i want to go and i want to stay"))
    assert all(w["kept"] for w in ws)

    # false start
    ws = mark_cuts(mk("the best the best way to edit", gaps={2: 0.6}))
    assert [w["reason"] for w in ws][:2] == ["false_start"] * 2 and ws[2]["kept"], ws

    # silence: a 2s pause splits segments and drops out of the output
    ws = mark_cuts(mk("one two three four", gaps={2: 2.0}))
    segs = build_segments(ws)
    assert len(segs) == 2, segs
    gap_out = out_duration(segs)
    assert gap_out < (ws[-1]["e"] - ws[0]["s"]) - 1.5, gap_out

    # cut words never leak into segments, and mapping round-trips
    ws = mark_cuts(mk("so um this"))
    segs = build_segments(ws)
    assert to_out(ws[1]["s"] + 0.15, segs) is None
    assert abs(to_src(to_out(ws[2]["s"], segs), segs) - ws[2]["s"]) < 1e-6

    # zoom alternates every ~3s
    ws = mark_cuts(mk(" ".join(f"w{k}" for k in range(40))))
    z = [g["zoom"] for g in build_segments(ws)]
    assert 1.12 in z and z[0] == 1.0, z

    # cues: <=3 words, uppercase
    ws = mark_cuts(mk("hello there my friend how are you"))
    cs = cues(ws, build_segments(ws))
    assert cs[0][0] == "HELLO THERE MY" and all(len(c[0].split()) <= 3 for c in cs), cs
    print("cuts ok")
