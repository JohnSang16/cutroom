"""Pure cut logic: words in, cut flags / segments / output-time mapping out. `python cuts.py` self-checks."""
import difflib
import re

FILLERS = {"um", "umm", "uh", "uhh", "uhm", "er", "erm", "ah", "hmm", "hm", "mm"}
PAD = 0.06          # padding around kept words, small so cuts land on word edges
END_PAD = 0.15      # sentence-final words ring out a bit longer (whisper ends land early)
TAIL = 0.6          # the last kept word of the take gets this much tail, so the final word isn't clipped
MERGE = 0.15        # padded gaps under this are merged
PAUSE = 0.35        # a gap longer than this is a pause (trimmed out of the cut)
RETAKE_WINDOW = 15.0
SEG_MAX = 3.0       # ~3s per zoom beat
ZOOMS = (1.0, 1.0)  # no automatic alternating punch in: 100% = the take fills the frame. punch ins come from the edit type pass


def norm(w):
    return re.sub(r"[^a-z0-9']", "", w.lower())


def same(a, b):
    """Two normalized words that whisper may have spelled differently between takes: equal, or a shared 4 letter stem
    ("feel"/"feeling"), or close enough ("doesnt"/"doesn't" is already equal after norm, "gonna"/"going to" is not).
    Under 4 letters only equal counts, so "the"/"then" never match. Adapted from ghost-editor takes.py wsim (MIT, kurbaitaev)."""
    if a == b:
        return True
    if len(a) < 4 or len(b) < 4:
        return False
    return a[:4] == b[:4] or difflib.SequenceMatcher(None, a, b).ratio() >= 0.8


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
            if restart and all(same(toks[i + k], toks[j + k]) for k in range(3)):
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


HOOK_GAP = 1.2      # distinct hook attempts said back to back are split by a pause longer than this
HOOK_MAX_WORDS = 30
STOP = {"the", "and", "that", "this", "your", "you", "with", "for", "what", "they", "them", "have", "just", "about",
        "from", "into", "unless", "every", "most", "only", "it's", "here's", "here", "there"}


def hook_candidates(words):
    """Hook attempts at the start of the take as [(i0, i1)] word ranges, in order, or [] when there is only one.
    a) retake cluster: earlier takes cut as retake/false_start before the first kept line, plus that line.
    b) distinct lines: leading one-sentence blocks split by pauses > HOOK_GAP, at least 2, before a longer body
       block, sharing a content word with another attempt (same idea).
    Reads cut flags only to tell retakes apart, so run it after mark_cuts (and the claude take pass)."""
    live = [w for w in words if w.get("reason") != "filler"]
    if not live:
        return []
    first = next(iter(lines(words)), None)
    if first:
        pre = [w for w in live if w["s"] < first[0]["s"]]
        if pre and all(w["reason"] in ("retake", "false_start") for w in pre):
            takes = [r for r in split_runs(pre, punct=True) if len(r) >= 3]
            if takes and len(takes) <= 4:
                return [(r[0]["i"], r[-1]["i"]) for r in takes] + [(first[0]["i"], first[-1]["i"])]
    blocks = []
    for w in live:
        if blocks and w["s"] - blocks[-1][-1]["e"] <= HOOK_GAP:
            blocks[-1].append(w)
        else:
            blocks.append([w])
    lead = []
    for b in blocks[:-1]:  # the last block is always body
        if len(split_runs(b, punct=True)) != 1 or len(b) > HOOK_MAX_WORDS:
            break
        lead.append(b)
    lead = lead[:5]
    # ponytail: "same idea" = one shared content word, a take with 2 unrelated short opening lines could still match
    toks = [{t.rstrip("s") for t in (norm(w["w"]) for w in b) if len(t) > 3 and t not in STOP} for b in lead]
    if len(lead) < 2 or not all(any(t & u for u in toks[:k] + toks[k + 1:]) for k, t in enumerate(toks)):
        return []
    return [(b[0]["i"], b[-1]["i"]) for b in lead]


def set_hook(words, ranges, pick):
    """Keep hook range `pick`, cut the other attempts as retakes. Mutates words."""
    for r in ranges:
        for w in words[r[0]:r[1] + 1]:
            if w.get("reason") != "filler":
                on = tuple(r) == tuple(pick)
                w["kept"], w["reason"] = on, None if on else "retake"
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


def out_lines(words, segs):
    """lines(), also split where the edit plays the next word somewhere else (a sentence shared by two far apart shots)."""
    out = []
    for line in lines(words):
        end = None
        for w in line:
            a = to_out(w["s"], segs)
            if end is None or a is None or not -0.05 <= a - end <= PAUSE:
                out.append([])
            out[-1].append(w)
            end = to_out(w["e"], segs) if a is not None else None
    return out


def build_segments(words, dur=None):
    """Source ranges from kept words: padded, clamped so padding never leaks into a cut word,
    merged across short gaps, never across a cut word. Long pauses fall out as segment gaps.
    The last kept word gets TAIL and sentence ends END_PAD, clamped to the next word and `dur` (source length)."""
    segs = []
    last = max((k for k, w in enumerate(words) if w["kept"]), default=-1)
    for k, w in enumerate(words):
        if not w["kept"]:
            continue
        prev = words[k - 1] if k else None
        nxt = words[k + 1] if k + 1 < len(words) else None
        pad = TAIL if k == last else END_PAD if w["w"].rstrip()[-1:] in ".?!" else PAD
        s = max(w["s"] - PAD, prev["e"] if prev else 0.0, 0.0)
        e = min(w["e"] + pad, nxt["s"] if nxt else w["e"] + pad, dur if dur else w["e"] + pad)
        if segs and prev and prev["kept"] and s - segs[-1]["e"] < MERGE:
            segs[-1]["e"] = round(e, 3)
        else:
            segs.append({"s": round(s, 3), "e": round(e, 3), "zoom": 1.0})
    return assign_zoom(segs)


def recut(segs, words, changed):
    """Words toggled on a hand ordered timeline (a remix): cut ones are taken out of the shots they play in, brought back
    ones go next to the shot they belong to. The order and look of every other shot stays. words: after the toggle."""
    out = [dict(g) for g in segs]
    for w in changed:
        a, b = w["s"] - 0.02, w["e"] + 0.02
        if not w["kept"]:
            nxt = []
            for g in out:
                if g["e"] <= a or g["s"] >= b:
                    nxt.append(g)
                    continue
                nxt += [h for h in ({**g, "e": round(a, 3)}, {**g, "s": round(b, 3)}) if h["e"] - h["s"] >= 0.1]
            out = nxt
        elif to_out((w["s"] + w["e"]) / 2, out) is None:
            k = next((k for k, g in enumerate(out) if 0 <= a - g["e"] < PAUSE), None)
            j = next((j for j, g in enumerate(out) if 0 <= g["s"] - b < PAUSE), None)
            if k is not None:
                out[k]["e"] = round(b, 3)
            elif j is not None:
                out[j]["s"] = round(a, 3)
            else:
                at = max((k + 1 for k, g in enumerate(out) if g["e"] <= a), default=0)
                out.insert(at, {"s": round(max(0.0, a), 3), "e": round(b, 3), "zoom": 1.0})
    return out


def assign_zoom(segs):
    """Split long segments into ~3s beats, zoom from ZOOMS alternating per beat of output time."""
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
        acc += seg_dur(g)
    return out


def speed(g):
    """Segment playback speed, 0.25..4 (default 1)."""
    try:
        return min(4.0, max(0.25, float(g.get("speed", 1.0) or 1.0)))
    except (TypeError, ValueError):
        return 1.0


def seg_dur(g):
    """Output seconds of one segment: source length / speed."""
    return max(0.0, g["e"] - g["s"]) / speed(g)


def atempo(sp):
    """ffmpeg atempo filter chain for speed sp (each atempo is limited to 0.5..2)."""
    fs = []
    while sp > 2.0:
        fs.append(2.0); sp /= 2.0
    while sp < 0.5:
        fs.append(0.5); sp /= 0.5
    fs.append(sp)
    return ",".join(f"atempo={f:.6f}" for f in fs)


def to_out(t, segs):
    """Source time -> output time, or None if t falls in a cut."""
    acc = 0.0
    for g in segs:
        if g["s"] <= t <= g["e"]:
            return round(acc + (t - g["s"]) / speed(g), 3)
        acc += seg_dur(g)
    return None


def to_src(t, segs):
    """Output time -> source time (clamped to the end)."""
    acc = 0.0
    for g in segs:
        d = seg_dur(g)
        if t <= acc + d:
            return g["s"] + (t - acc) * speed(g)
        acc += d
    return segs[-1]["e"] if segs else 0.0


def out_duration(segs):
    return sum(seg_dur(g) for g in segs)


def cues(words, segs, max_words=3):
    """Caption cues [(text, out_start, out_end)] from kept words, max_words per cue, broken at pauses."""
    res = []
    for line in out_lines(words, segs):
        for k in range(0, len(line), max_words):
            chunk = line[k:k + max_words]
            a, b = to_out(chunk[0]["s"], segs), to_out(chunk[-1]["e"], segs)
            if a is None or b is None:
                continue
            text = " ".join(re.sub(r"[^\w'%$&-]", "", w["w"]) for w in chunk).upper().strip()
            if text:
                res.append((text, a, b))
    res.sort(key=lambda c: c[1])  # shots can play in another order than they were filmed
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

    # a retake whisper spelled differently the second time still counts
    ws = mark_cuts(mk("the one who doesnt feel it. the one who doesn't feeling it done", gaps={6: 0.8}))
    assert [w["kept"] for w in ws[:6]] == [False] * 6 and ws[6]["kept"], [(w["w"], w["kept"]) for w in ws]
    assert same("feel", "feeling")
    assert not same("the", "then") and not same("cat", "car") and same("hook", "hooks")
    ws = mark_cuts(mk("we shipped it. so ship them now soon", gaps={3: 0.8}))
    assert all(w["kept"] for w in ws), "words that only look alike are not a retake"

    # one sentence shared by two shots with another between them: no caption hangs across the gap
    ws = mark_cuts(mk("we shipped it now"))
    a, b = ws[1]["e"] + 0.02, ws[3]["e"] + 0.02
    assert [c[0] for c in cues(ws, [{"s": 0, "e": a}, {"s": 50, "e": 55}, {"s": a, "e": b}], 3)] == ["WE SHIPPED", "IT NOW"], cues(ws, [{"s": 0, "e": a}, {"s": 50, "e": 55}, {"s": a, "e": b}], 3)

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
    assert gap_out < (ws[-1]["e"] + TAIL - ws[0]["s"]) - 1.5, gap_out

    # cut words never leak into segments, and mapping round-trips
    ws = mark_cuts(mk("so um this"))
    segs = build_segments(ws)
    assert to_out(ws[1]["s"] + 0.15, segs) is None
    assert abs(to_src(to_out(ws[2]["s"], segs), segs) - ws[2]["s"]) < 1e-6

    # long runs split into ~3s beats, all at 100% (no auto punch in at the cut stage)
    ws = mark_cuts(mk(" ".join(f"w{k}" for k in range(40))))
    z = [g["zoom"] for g in build_segments(ws)]
    assert len(z) > 1 and set(z) == {1.0}, z

    # cues: <=3 words, uppercase
    ws = mark_cuts(mk("hello there my friend how are you"))
    cs = cues(ws, build_segments(ws))
    assert cs[0][0] == "HELLO THERE MY" and all(len(c[0].split()) <= 3 for c in cs), cs

    # hook variants a: three takes of the same line (retake cluster) -> 3 candidates, the later take is kept
    ws = mark_cuts(mk("this is my hook. this is my hook. this is my hook done. and the body runs on. then more body.",
                      gaps={4: 0.8, 8: 0.8}))
    hc = hook_candidates(ws)
    assert hc == [(0, 3), (4, 7), (8, 12)], hc
    set_hook(ws, hc, hc[0])
    assert ws[0]["kept"] and not ws[8]["kept"] and ws[8]["reason"] == "retake" and ws[13]["kept"], ws
    # hook variants b: distinct lines of the same idea, long pauses, then a longer body
    ws = mark_cuts(mk("most people waste their first seconds. your first seconds decide everything. nobody watches "
                      "past second three. here is the fix. you open with the payoff.", gaps={6: 1.5, 11: 1.5, 16: 1.5}))
    assert hook_candidates(ws) == [(0, 5), (6, 10), (11, 15)], hook_candidates(ws)
    # one hook then a body: no variants, even with a long pause after the hook
    ws = mark_cuts(mk("here's how i edit. the first thing i do is drop the take. then it cuts.", gaps={4: 1.5}))
    assert hook_candidates(ws) == [], hook_candidates(ws)
    # two short lines that share nothing are not variants
    ws = mark_cuts(mk("i quit my job. pasta is great. then the body. more body.", gaps={4: 1.5, 7: 1.5}))
    assert hook_candidates(ws) == [], hook_candidates(ws)
    # tails: the take's last word rings out (clamped to the source), sentence ends a little, mid words stay tight
    ws = mark_cuts(mk("we made it. so money."))
    segs = build_segments(ws, dur=ws[-1]["e"] + 0.3)
    assert segs[-1]["e"] == round(ws[-1]["e"] + 0.3, 3), segs
    assert build_segments(ws)[-1]["e"] == round(ws[-1]["e"] + TAIL, 3)
    ws = mark_cuts(mk("one. um two", gaps={1: 1.0}))
    segs = build_segments(ws)
    assert segs[0]["e"] == round(ws[0]["e"] + END_PAD, 3) and to_out(ws[1]["s"] + 0.01, segs) is None, segs
    ws = mark_cuts(mk("so um this"))
    assert build_segments(ws)[0]["e"] <= ws[1]["s"]  # no tail leaks into the cut filler

    # speed: output time shrinks, mapping round-trips, atempo chains stay in 0.5..2
    sg = [{"s": 0.0, "e": 2.0, "speed": 2}, {"s": 5.0, "e": 6.0, "speed": 0.5}]
    assert out_duration(sg) == 3.0 and to_out(1.0, sg) == 0.5 and to_out(5.5, sg) == 2.0
    assert abs(to_src(2.0, sg) - 5.5) < 1e-9 and speed({"speed": 99}) == 4.0
    assert atempo(4) == "atempo=2.000000,atempo=2.000000" and atempo(0.25).count("atempo") == 2

    # recut: a remix keeps its order when words are toggled
    ws = [{"i": k, "w": "x", "s": k * 1.0, "e": k + 0.5, "kept": True, "reason": None} for k in range(8)]
    sg = [{"s": 5.0, "e": 8.0, "zoom": 1.2}, {"s": 0.0, "e": 3.0, "zoom": 1.0}]
    ws[1]["kept"] = False
    r = recut(sg, ws, [ws[1]])
    assert [(g["s"], g["e"]) for g in r] == [(5.0, 8.0), (0.0, 0.98), (1.52, 3.0)] and r[0]["zoom"] == 1.2, r
    ws[1]["kept"] = True
    assert to_out(1.2, recut(r, ws, [ws[1]])) is not None and out_duration(recut(r, ws, [ws[1]])) <= 6.05
    assert recut(sg, ws, [ws[2]]) == sg  # already playing: nothing to do
    print("cuts ok")
