"""Retention structure: kept lines -> hook/body/rehook/cta sections, the 25s attention clock, gaps,
heuristic suggestions/score, auto layout and the script coach fallback. Pure, `uv run python structure.py` self-checks."""
import re

import cuts

ATTENTION = 25.0     # seconds of attention a viewer gives before you need a rehook
KINDS = ("hook", "body", "rehook", "cta")
CTA = re.compile(r"\b(follow|comment|save|link|subscribe)\b", re.I)
REHOOK_LEAD = re.compile(r"\b(but|now|second|secondly)\b")      # must sit in the first 3 words
REHOOK_ANY = ("here's the thing", "the real reason")
FULL_RUN = 6.0       # auto layout: at most ~6s of static full frame before a punch in
LEAD_SKIP = {"so", "and", "but", "now", "okay", "ok", "well", "then", "um", "uh"}
SFX_GAIN = -14.0     # sfx sit about -14 dB under the voice (server/sfx.md)
SFX_GAP, SFX_WINDOW, SFX_PER_WINDOW = 2.0, 30.0, 3   # >=2s apart, at most 3 per 30s
SFX_RATE = 0.9       # audible hits per 10s at most (ghost-editor's calibration of top reels: 0.4 to 0.9 per 10s)
SFX_UNDER = {"ui": 14, "whoosh": 12, "riser": 10, "reward": 12, "impact": 8, "meme": 3}  # dB under the voice (ghost-editor)
FRAME = 1 / 30       # a hit lands one frame after its picture event (hyperframes)
MEME_MOODS = {"funny", "hype", "energetic", "challenge", "upbeat"}
SFX_RANK = ("impact", "riser", "register", "ding", "puff", "whoosh")  # who wins when the cap has to drop one
MEME_SFX = ("vine-boom", "bruh", "huh", "roblox-oof", "bonk", "taco-bell", "ahh", "core")  # claude/user only, never auto
MONEY = re.compile(r"\$.*|\d+(\.\d+)?[km]|money|dollars?|paid|salary|salaries|revenue|income|cash|profits?|bucks|earn(ed|ing|s)?|rich")


def sentences(words, segs):
    """Kept spoken lines with OUTPUT times: [{i0, i1, s, e, text}]."""
    out = []
    for line in cuts.lines(words):
        s, e = cuts.to_out(line[0]["s"], segs), cuts.to_out(line[-1]["e"], segs)
        if s is not None and e is not None:
            out.append({"i0": line[0]["i"], "i1": line[-1]["i"], "s": s, "e": e,
                        "text": " ".join(w["w"] for w in line).strip()})
    return out


def heuristic_labels(sents):
    """[(kind, group)] per sentence: first = hook, last = cta if it asks for something, marker lines = rehook."""
    out = []
    for k, x in enumerate(sents):
        t = x["text"].lower()
        lead = " ".join(cuts.norm(w) for w in t.split()[:3])
        if k == 0:
            kind = "hook"
        elif k == len(sents) - 1 and CTA.search(t):
            kind = "cta"
        elif REHOOK_LEAD.search(lead) or any(m in t for m in REHOOK_ANY):
            kind = "rehook"
        else:
            kind = "body"
        g = out[-1][1] if out and out[-1][0] == kind else len(out)
        out.append((kind, g))
    return out


def llm_labels(llm, n):
    """[(kind, group, headline)] from claude's sections [{kind, from, to, headline}], or None if unusable."""
    spans = [x for x in (llm or {}).get("sections") or [] if isinstance(x, dict)
             and x.get("kind") in KINDS and isinstance(x.get("from"), int) and isinstance(x.get("to"), int)]
    if not spans:
        return None
    out = []
    for k in range(n):
        j = next((j for j, x in enumerate(spans) if x["from"] <= k <= x["to"]), None)
        if j is None:  # uncovered lines join the previous group as body
            out.append(("body", out[-1][1] if out and out[-1][0] == "body" else f"u{k}", None))
        else:
            out.append((spans[j]["kind"], j, str(spans[j].get("headline") or "").strip() or None))
    return out


def headline_from(text):
    ws = [re.sub(r"[^\w']", "", w) for w in text.split()]
    ws = [w for w in ws if w]
    while ws and ws[0].lower() in LEAD_SKIP:
        ws.pop(0)
    return " ".join(w[:1].upper() + w[1:].lower() for w in ws[:4])


def build_sections(sents, labels):
    secs = []
    for x, lab in zip(sents, labels):
        kind, g, head = (lab + (None,))[:3]
        if secs and secs[-1]["_g"] == g:
            sec = secs[-1]
            sec.update(e=x["e"], i1=x["i1"], text=sec["text"] + " " + x["text"])
        else:
            secs.append({"kind": kind, "s": x["s"], "e": x["e"], "text": x["text"], "i0": x["i0"], "i1": x["i1"],
                         "headline": head or headline_from(x["text"]), "_g": g})
    for sec in secs:
        sec.pop("_g")
    return secs


def anchors(sections):
    return [x["s"] for x in sections if x["kind"] in ("hook", "rehook")]


def clock(sections, total):
    a = anchors(sections)
    return [{"at": t, "since_hook": round(t - max([x for x in a if x <= t], default=0.0), 1)} for t in range(int(total) + 1)]


def gaps(sections, total):
    pts = sorted({0.0, *anchors(sections), round(total, 3)})
    return [{"s": a, "e": b, "seconds": round(b - a, 1)} for a, b in zip(pts, pts[1:]) if b - a > ATTENTION]


def short(text, n=8):
    return " ".join(re.sub(r"[^\w' ]", "", text).lower().split()[:n])


def heuristic_score(sections, gs):
    hook = next((x for x in sections if x["kind"] == "hook"), None)
    h = 4
    if hook:
        n = len(hook["text"].split())
        h += (2 if n <= 12 else 0) + (1 if re.search(r"\?|\d", hook["text"]) else 0) \
            + (1 if re.search(r"\byou\b", hook["text"], re.I) else 0) + (2 if hook["e"] <= 4 else 0)
    has_cta = any(x["kind"] == "cta" for x in sections)
    r = max(0, 10 - 3 * len(gs) - (0 if has_cta else 2))
    notes = f"{len(gs)} stretch(es) over {ATTENTION:.0f}s without a rehook" + ("" if has_cta else ", no CTA at the end")
    return {"hook": min(10, h), "retention": r, "notes": notes + " (heuristic score, claude was not used)"}


def heuristic_suggestions(sections, gs, sents, total, score):
    out = []
    for g in gs:
        at = round(min(g["s"] + ATTENTION - 5, g["e"] - 1), 1)
        nxt = next((x for x in sents if x["s"] >= at), sents[-1] if sents else None)
        topic = short(nxt["text"]) if nxt else "the next part"
        out.append({"at": at, "kind": "rehook", "text": f"But here's the part most people miss: {topic}.",
                    "why": f"{g['seconds']:.0f}s without a hook or rehook, attention runs out around {ATTENTION:.0f}s"})
    hook = next((x for x in sections if x["kind"] == "hook"), None)
    if hook and score["hook"] < 7:
        clause = re.split(r"[,.;:!?]", hook["text"])[0].strip()
        out.append({"at": 0.0, "kind": "hook", "text": short(clause, 10).capitalize() + "?",
                    "why": "the hook should land in one short line in under 3s"})
    if not any(x["kind"] == "cta" for x in sections) and sents:
        out.append({"at": round(total, 1), "kind": "cta",
                    "text": f"Follow for part two, and comment if you want my notes on {short(sents[-1]['text'], 5)}.",
                    "why": "the reel ends without asking for a follow, comment or save"})
    return sorted(out, key=lambda x: x["at"])


def clean_suggestions(items, total):
    out = []
    for x in items or []:
        if isinstance(x, dict) and str(x.get("text") or "").strip():
            try:
                at = max(0.0, min(float(x.get("at", 0)), total))
            except (TypeError, ValueError):
                at = 0.0
            out.append({"at": round(at, 1), "kind": x.get("kind") if x.get("kind") in ("rehook", "hook", "cta") else "rehook",
                        "text": str(x["text"]).strip(), "why": str(x.get("why") or "").strip()})
    return sorted(out, key=lambda x: x["at"])


def clean_score(s):
    if not isinstance(s, dict):
        return None
    try:
        return {"hook": max(0, min(10, int(s["hook"]))), "retention": max(0, min(10, int(s["retention"]))),
                "notes": str(s.get("notes") or "")}
    except (KeyError, TypeError, ValueError):
        return None


def missing_beats(plan, words):
    """Planned lines (outline + rehooks) whose content words were mostly never said."""
    if not plan:
        return []
    said = {cuts.norm(w["w"]) for w in words if w["kept"]}
    beats = [(b.get("kind", "body"), b.get("line", "")) for b in plan.get("outline") or [] if isinstance(b, dict)]
    beats += [("rehook", r.get("line", "")) for r in plan.get("rehooks") or [] if isinstance(r, dict)]
    out = []
    for kind, line in beats:
        content = [t for t in (cuts.norm(w) for w in str(line).split()) if len(t) > 3]
        if content and sum(t in said for t in content) / len(content) < 0.4:
            out.append({"kind": kind, "line": line})
    return out


def finish(st, words, segs):
    """Recompute the time-dependent parts (section times, clock, gaps) from word indexes."""
    total = cuts.out_duration(segs)
    keep = []
    for x in st["sections"]:
        ws = [w for w in words[x["i0"]:x["i1"] + 1] if w["kept"]]
        s = cuts.to_out(ws[0]["s"], segs) if ws else None
        e = cuts.to_out(ws[-1]["e"], segs) if ws else None
        if s is not None and e is not None:
            x.update(s=s, e=e, text=" ".join(w["w"] for w in ws))
            keep.append(x)
    st["sections"], st["clock"], st["gaps"] = keep, clock(keep, total), gaps(keep, total)
    return st


def analyze(words, segs, llm=None, plan=None):
    """structure for project.json. llm = claude's answer to chat.structure_prompt (or None for heuristics)."""
    sents = sentences(words, segs)
    total = cuts.out_duration(segs)
    labels = llm_labels(llm, len(sents)) or heuristic_labels(sents)
    secs = build_sections(sents, labels)
    gs = gaps(secs, total)
    score = clean_score((llm or {}).get("score")) or heuristic_score(secs, gs)
    sugg = clean_suggestions((llm or {}).get("suggestions"), total) if llm else []
    if not sugg:
        sugg = heuristic_suggestions(secs, gs, sents, total, score)
    mb = (llm or {}).get("missing_beats")
    mb = [b for b in mb if isinstance(b, dict) and b.get("line")] if isinstance(mb, list) and plan else missing_beats(plan, words)
    return {"sections": secs, "clock": clock(secs, total), "gaps": gs, "suggestions": sugg, "score": score,
            "missing_beats": mb, "source": "claude" if llm and llm_labels(llm, len(sents)) else "heuristic"}


def auto_layout(segs, sections, words, broll, run=FULL_RUN, zoom=1.12, headlines="all"):
    """Section starts get a headline and no static full run lasts over ~6s: a long run gets a punch in instead.
    Everything stays full: b-roll cuts away full screen over it (render.py). Split is only for a graphic on top,
    picked by hand, never automatic (reference reels Dewd5EDO-16, DZZ-Lj6uwM5). run/zoom/headlines ("all" | "hook" |
    "none") come from an edit type recipe (edit_types.py)."""
    by_i = {w["i"]: w for w in words}
    for g in segs:
        g["layout"] = "full"
        g.pop("title", None)
    for x in sections:
        t = by_i[x["i0"]]["s"]
        k = next((k for k, g in enumerate(segs) if g["e"] >= t), None)
        if k is not None and x.get("headline") and (headlines == "all" or headlines == "hook" and x["kind"] == "hook"):
            segs[k]["title"] = x["headline"]
    acc, cap, run = 0.0, run, 0.0
    for g in segs:
        a, b = acc, acc + g["e"] - g["s"]
        acc = b
        if any(min(b, float(r["at"]) + float(r.get("dur", 2))) - max(a, float(r["at"])) > 0.3 for r in broll or []):
            run = 0.0  # the b-roll cutaway is the change
        elif run + (b - a) > cap and b - a >= 1.5:
            if g.get("zoom", 1.0) <= 1.0:
                g["zoom"] = zoom
            run = 0.0
        else:
            run += b - a
    return segs


def auto_sfx(p, cat=None, hints=(), voice=None, under=None, rate=SFX_RATE, allow=None):
    """Deterministic sfx after layout: whoosh on full/split switches, impact on headline starts, register on money
    words, a riser hitting on each rehook start, plus claude's ding/puff hints. Then the density cap, then per hit:
    the file's peak lands one frame after the event, variants rotate, and the level sits SFX_UNDER[role] dB under the
    voice. cat = pipeline.sfx_catalog() ({name: {role, lufs, peak, dur}}), voice = the take's loudness (LUFS).
    under/rate override SFX_UNDER per role and SFX_RATE (a study recipe's measured levels and density). allow = the
    candidate names an edit type keeps ("meme" stands for MEME_SFX), None = all."""
    cat = cat or {}
    segs, total = p["segments"], cuts.out_duration(p["segments"])
    cands, acc = [], 0.0  # (base name, picture event time)
    for k, g in enumerate(segs):
        prev = segs[k - 1] if k else None
        # research: a whoosh on every plain cut or zoom reads as noise, so only on full/split switches
        if prev and g.get("layout", "full") != prev.get("layout", "full"):
            cands.append(("whoosh", acc))
        if g.get("title"):
            cands.append(("impact", acc))
        acc += g["e"] - g["s"]
    cands += [("impact", float(t["at"])) for t in p.get("titles") or []]
    for w in p["words"]:
        if w["kept"] and MONEY.fullmatch(re.sub(r"[^a-z0-9$.]", "", w["w"].lower()).strip(".")):
            at = cuts.to_out(w["s"], segs)
            cands += [("register", at)] if at is not None else []
    cands += [("riser", x["s"]) for x in (p.get("structure") or {}).get("sections", []) if x["kind"] == "rehook"]
    # sfx.md: meme sounds only on comedic reels (none on educational), at most 2
    funny = ((p.get("music") or {}).get("mood") or "") in MEME_MOODS
    memes = [h for h in hints if h.get("name") in MEME_SFX][:2] if funny else []
    cands += [(h["name"], float(h["at"])) for h in [h for h in hints if h.get("name") in ("ding", "puff")] + memes
              if isinstance(h.get("at"), (int, float))]
    if allow is not None:
        cands = [c for c in cands if c[0] in allow or "meme" in allow and c[0] in MEME_SFX]
    peak = lambda n: (cat.get(n) or {}).get("peak", 0.0)
    placed = [(n, max(0.0, t + FRAME - peak(n))) for n, t in cands]  # an event near 0s: start at 0, the peak lands late
    out, turn = [], {}
    for n, t in cap_sfx(placed, total, rate):
        vs = variants(n, cat)
        name = vs[turn.get(n, 0) % len(vs)]
        turn[n] = turn.get(n, 0) + 1
        t += peak(n) - peak(name)  # a variant peaks elsewhere: keep the peak on the event
        out.append({"at": round(max(0.0, t), 3), "name": name, "gain_db": sfx_gain(cat.get(name), voice, under)})
    return sorted(out + title_sfx(p.get("titles"), cat, voice), key=lambda x: x["at"])


PAIRED = {"typewriter": ("apple-phone-typing", -0.03), "squeeze": ("grip", 0.085),  # docs/text-animations.md:
          "stretch": ("monitor-character-display", -0.04), "flicker": ("glitch-3", 0.0)}  # (sound, offset from the text)
KEYS = tuple(f"key-{k}" for k in range(1, 9))


def title_sfx(titles, cat=None, voice=None):
    """The sound each letter animated title is paired with, marked pair: true (outside the density cap, replaced
    whenever titles change). Typed text (typewriter) also gets one ui/key-N click per later word, rotating keys;
    stretch gets another display beep run every 4 letters. Sounds missing from cat are skipped (no cat = keep all)."""
    import caption_track as ct
    have = (lambda n: n in cat) if cat else (lambda n: True)
    out, key = [], 0
    for t in titles or []:
        anim, text = t.get("animation"), str(t.get("text") or "")
        if anim not in PAIRED:
            continue
        at, dur = float(t.get("at", 0)), float(t.get("dur", 3.0))
        n = len(text.replace(" ", ""))
        k = max(1.0, ct.letter_len(anim, n) / (0.8 * dur))  # same speed up as the render (caption_track.anim_clip)
        name, off = PAIRED[anim]
        hits = [(name, at + off)]
        if anim == "typewriter":
            first = 0
            for w in text.split()[:-1]:
                first += len(w)
                keys = [x for x in KEYS if have(x)]
                if keys:
                    hits.append((keys[key % len(keys)], at + first * ct.TYPE_PER / k))
                    key += 1
        if anim == "stretch":
            hits += [(name, at + ct.stretch_start(j) / k + off) for j in range(4, n, 4)]
        out += [{"at": round(max(0.0, x), 3), "name": nm, "gain_db": sfx_gain((cat or {}).get(nm), voice), "pair": True}
                for nm, x in hits if have(nm)]
    return out


def variants(base, cat):
    """Up to 3 files to rotate for a base sound: itself, then '<base>-*' files of the same role whose hit sits at the
    same relative spot (a riser that peaks at its end, not a one-shot named riser-hit)."""
    b = cat.get(base)
    if not b:
        return [base]
    rel = lambda x: x["peak"] / max(x["dur"], 1e-3)
    alt = sorted(n for n, x in cat.items() if n.startswith(base + "-") and x["role"] == b["role"] and abs(rel(x) - rel(b)) <= 0.25)
    return [base] + alt[:2]


def sfx_gain(item, voice, under=None):
    """gain_db so the hit's loudness sits SFX_UNDER[role] dB under the voice. SFX_GAIN without measurements."""
    if not item or item.get("lufs") is None or voice is None:
        return SFX_GAIN
    return round(min(6.0, max(-30.0, voice - {**SFX_UNDER, **(under or {})}.get(item["role"], 12) - item["lufs"])), 1)


def cap_sfx(cands, total, rate=SFX_RATE):
    """Greedy by SFX_RANK then time: keep a candidate if it is 2s from every kept one, no 30s window holds more than
    SFX_PER_WINDOW and the reel stays under SFX_RATE per 10s."""
    rank = {n: k for k, n in enumerate(SFX_RANK)}
    keep, most = [], max(1, int(rate * total / 10 + 0.5))
    for n, t in sorted(cands, key=lambda c: (rank.get(c[0], len(rank)), c[1])):
        # 0.1s slack: a riser ends on the section's first word, which sits ~0.06s after the cut its impact lands on
        if len(keep) >= most or not 0 <= t < total - 0.2 or any(abs(t - u) < SFX_GAP - 0.1 for _, u in keep):
            continue
        ts = sorted([u for _, u in keep] + [t])
        if any(ts[i + SFX_PER_WINDOW] - ts[i] < SFX_WINDOW for i in range(len(ts) - SFX_PER_WINDOW)):
            continue
        keep.append((n, t))
    return sorted(keep, key=lambda c: c[1])


def coach_fallback(topic, seconds, hooks_md):
    """No claude: fill hook patterns from hooks.md with the topic, rehooks every ~25s, generic outline."""
    pats = [m.group(1).strip() for m in re.finditer(r"^\s*\d+\.\s+(.*\[topic\].*)$", hooks_md or "", re.M)]
    pats = pats or ["Nobody talks about [topic], so I will.", "Here's how [topic] actually works.", "Stop doing [topic] the hard way."]
    hooks = [re.sub(r"\*|`", "", p).replace("[topic]", topic) for p in pats[:3]]
    rehooks = [{"at_seconds": t, "line": f"But here's the thing about {topic} that changes everything."}
               for t in range(int(ATTENTION), max(int(seconds) - 5, 0), int(ATTENTION))]
    outline = [{"kind": "hook", "line": hooks[0]}, {"kind": "body", "line": f"Set up the problem: why {topic} matters to the viewer."}]
    for r in rehooks:
        outline += [{"kind": "rehook", "line": r["line"]}, {"kind": "body", "line": "Deliver the next concrete point or example."}]
    outline.append({"kind": "cta", "line": f"Follow for more on {topic}."})
    return {"hook_options": hooks, "outline": outline, "rehooks": rehooks, "cta": outline[-1]["line"],
            "notes": "template fallback, claude was not reachable"}


if __name__ == "__main__":
    def mk(lines_):
        ws, t = [], 0.0
        for text, pause in lines_:
            for w in text.split():
                ws.append({"i": len(ws), "w": w, "s": round(t, 3), "e": round(t + 0.3, 3)})
                t += 0.35
            t += pause
        return cuts.mark_cuts(ws)

    body = lambda k: " ".join(f"w{k}x{j}" for j in range(10)) + "."
    ws = mk([("You waste most of your attention.", 0.5)] + [(body(k), 0.5) for k in range(8)]
            + [("But here's the thing that fixes it.", 0.5)] + [(body(k), 0.5) for k in range(8, 11)] + [("Follow for part two.", 0.1)])
    segs = cuts.build_segments(ws)
    st = analyze(ws, segs)
    kinds = [x["kind"] for x in st["sections"]]
    assert kinds == ["hook", "body", "rehook", "body", "cta"], kinds
    assert len(st["gaps"]) == 1 and st["gaps"][0]["seconds"] > 25, st["gaps"]
    assert any(x["kind"] == "rehook" for x in st["suggestions"]), st["suggestions"]
    assert st["clock"][10]["since_hook"] == 10
    auto_layout(segs, st["sections"], ws, [])
    assert all(g["layout"] == "full" for g in segs), "no b-roll means no split"
    assert segs[0]["title"] == "You Waste Most Of"
    runs, run, prev = [], 0.0, None
    for g in segs:
        z = g.get("zoom", 1.0)
        run = 0.0 if z != prev else run + g["e"] - g["s"]
        prev = z
        runs.append(run)
    assert max(runs) <= FULL_RUN + 4.01, runs
    # claude labels map onto sentence indexes, uncovered lines fall back to body
    llm = {"sections": [{"kind": "hook", "from": 0, "to": 0, "headline": "The Hourglass Effect"}, {"kind": "cta", "from": 13, "to": 13}]}
    st = analyze(ws, segs, llm)
    assert st["sections"][0]["headline"] == "The Hourglass Effect" and st["sections"][-1]["kind"] == "cta", st["sections"]
    plan = {"outline": [{"kind": "body", "line": "talk about deadlifts and squats"}, {"kind": "hook", "line": "you waste attention"}]}
    assert [b["line"] for b in missing_beats(plan, ws)] == ["talk about deadlifts and squats"]
    assert len(coach_fallback("rehooks", 60, "1. Nobody talks about [topic].")["rehooks"]) == 2
    # sfx: riser ends on the rehook, impact beats a whoosh on the same cut, money word gets a register, density cap holds
    ws[30]["w"] = "$500"
    st = analyze(ws, segs)
    auto_layout(segs, st["sections"], ws, [])
    cat = {"riser": {"role": "riser", "lufs": -16.0, "peak": 2.0, "dur": 2.1}, "riser-2": {"role": "riser", "lufs": -18.0, "peak": 1.0, "dur": 1.1},
           "riser-hit": {"role": "riser", "lufs": -14.0, "peak": 0.02, "dur": 9.0}, "impact": {"role": "impact", "lufs": -14.0, "peak": 0.1, "dur": 1.0},
           "register": {"role": "reward", "lufs": -13.0, "peak": 0.1, "dur": 1.4}, "whoosh": {"role": "whoosh", "lufs": -17.0, "peak": 0.5, "dur": 0.7}}
    p_ = {"segments": segs, "words": ws, "structure": st, "titles": []}
    fx = auto_sfx(p_, cat, (), -15.0)
    assert [f["name"] for f in fx].count("impact") == len(fx) == 4, fx  # 45s reel: 4 hits max, impact outranks the rest
    assert fx[0]["gain_db"] == -15.0 - 8 + 14.0, fx  # impact 8 dB under the voice
    plain = [{k: v for k, v in g.items() if k != "title"} | {"layout": "full"} for g in segs]
    fx = auto_sfx({**p_, "segments": plain}, cat, (), -15.0)
    re_s = next(x["s"] for x in st["sections"] if x["kind"] == "rehook")
    riser = next(f for f in fx if f["name"].startswith("riser"))
    assert abs(riser["at"] + cat[riser["name"]]["peak"] - (re_s + FRAME)) < 1e-3, (fx, re_s)  # peak one frame after the rehook
    assert riser["gain_db"] == round(-15.0 - 10 - cat[riser["name"]]["lufs"], 1) and any(f["name"] == "register" for f in fx), fx
    ts = [f["at"] for f in fx]
    total = cuts.out_duration(segs)
    assert len(fx) <= int(SFX_RATE * total / 10 + 0.5) and all(b - a >= SFX_GAP - 0.1 for a, b in zip(ts, ts[1:])), (fx, total)
    assert not any(f["name"] in MEME_SFX for f in fx)  # memes are never auto placed
    assert variants("riser", cat) == ["riser", "riser-2"] and variants("nope", cat) == ["nope"]
    assert sfx_gain(None, -15) == SFX_GAIN and sfx_gain(cat["impact"], None) == SFX_GAIN
    # rotation: three whoosh events far apart alternate files
    many = [("whoosh", 1.0 + 12 * k) for k in range(3)]
    assert len(cap_sfx(many, 40)) == 3 and len(cap_sfx(many, 20)) == 2
    mh = [{"name": "bruh", "at": 12.0}, {"name": "huh", "at": 20.0}, {"name": "bonk", "at": 47.0}]
    assert sum(f["name"] in MEME_SFX for f in auto_sfx({**p_, "music": {"mood": "funny"}}, None, mh)) <= 2
    dense = cap_sfx([("whoosh", k * 0.5) for k in range(200)], 100)
    assert len(dense) <= 9 and [n for n, _ in cap_sfx([("whoosh", 1.0), ("impact", 1.5)], 10)] == ["impact"], dense
    # paired title sounds: typewriter = typing + one key per later word, stretch beeps every 4 letters, others one sound
    ts = [{"at": 2.0, "dur": 3.0, "text": "type this out", "animation": "typewriter"}, {"at": 8.0, "text": "Stretching", "animation": "stretch"},
          {"at": 12.0, "text": "Text", "animation": "squeeze"}, {"at": 15.0, "text": "x", "animation": "pop"}]
    px = title_sfx(ts)
    assert [x["name"] for x in px] == ["apple-phone-typing", "key-1", "key-2", "monitor-character-display", "monitor-character-display",
                                      "monitor-character-display", "grip"], px
    assert px[0]["at"] == 1.97 and abs(px[1]["at"] - (2.0 + 4 * 0.166)) < 1e-3 and px[-1]["at"] == 12.085 and all(x["pair"] for x in px), px
    assert title_sfx(ts, {"grip": {"role": "ui", "lufs": -20.0, "peak": 0, "dur": 0.6}}, -15.0) == [{"at": 12.085, "name": "grip", "gain_db": -9.0, "pair": True}]
    assert any(x.get("pair") for x in auto_sfx({**p_, "titles": ts[2:3]}, None))
    print("structure ok")
