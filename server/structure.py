"""Retention structure: kept lines -> hook/body/rehook/cta sections, the 25s attention clock, gaps,
heuristic suggestions/score, auto layout and the script coach fallback. Pure, `uv run python structure.py` self-checks."""
import re

import cuts

ATTENTION = 25.0     # seconds of attention a viewer gives before you need a rehook
KINDS = ("hook", "body", "rehook", "cta")
CTA = re.compile(r"\b(follow|comment|save|link|subscribe)\b", re.I)
REHOOK_LEAD = re.compile(r"\b(but|now|second|secondly)\b")      # must sit in the first 3 words
REHOOK_ANY = ("here's the thing", "the real reason")
FULL_RUN = 6.0       # auto layout: at most ~6s of full frame before switching to split
LEAD_SKIP = {"so", "and", "but", "now", "okay", "ok", "well", "then", "um", "uh"}
SFX_GAIN = -14.0     # sfx sit about -14 dB under the voice (server/sfx.md)
SFX_GAP, SFX_WINDOW, SFX_PER_WINDOW = 2.0, 30.0, 4   # docs/editing-research.md: >=2s apart, ~4 per 30s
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


def auto_layout(segs, sections, words, broll):
    """Section starts get split + headline, segments under b-roll get split, and no full run lasts over ~6s."""
    by_i = {w["i"]: w for w in words}
    for g in segs:
        g["layout"] = "full"
        g.pop("title", None)
    for x in sections:
        t = by_i[x["i0"]]["s"]
        k = next((k for k, g in enumerate(segs) if g["e"] >= t), None)
        if k is not None and x.get("headline"):
            segs[k].update(layout="split", title=x["headline"])
    acc, spans = 0.0, []
    for g in segs:
        spans.append((acc, acc + g["e"] - g["s"]))
        acc += g["e"] - g["s"]
    run = 0.0
    for g, (a, b) in zip(segs, spans):
        if any(min(b, float(r["at"]) + float(r.get("dur", 2))) - max(a, float(r["at"])) > 0.3 for r in broll or []):
            g["layout"] = "split"
        if g["layout"] == "split":
            run = 0.0
        elif run + (b - a) > FULL_RUN and b - a >= 1.5:
            g["layout"], run = "split", 0.0
        else:
            run += b - a
    return segs


def auto_sfx(p, durs=None, hints=()):
    """Deterministic sfx after layout: whoosh on full/split switches, impact on headline starts, register on money
    words, a riser ending on each rehook start, plus claude's ding/puff hints. Then the density cap."""
    segs, total = p["segments"], cuts.out_duration(p["segments"])
    cands, acc = [], 0.0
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
    rise = (durs or {}).get("riser", 2.0)
    cands += [("riser", x["s"] - rise) for x in (p.get("structure") or {}).get("sections", []) if x["kind"] == "rehook"]
    # sfx.md: meme sounds only on comedic reels (none on educational), at most 2
    funny = ((p.get("music") or {}).get("mood") or "") in MEME_MOODS
    memes = [h for h in hints if h.get("name") in MEME_SFX][:2] if funny else []
    cands += [(h["name"], float(h["at"])) for h in [h for h in hints if h.get("name") in ("ding", "puff")] + memes
              if isinstance(h.get("at"), (int, float))]
    return [{"at": round(t, 3), "name": n, "gain_db": SFX_GAIN} for n, t in cap_sfx(cands, total)]


def cap_sfx(cands, total):
    """Greedy by SFX_RANK then time: keep a candidate if it is 2s from every kept one and no 30s window holds over 6."""
    rank = {n: k for k, n in enumerate(SFX_RANK)}
    keep = []
    for n, t in sorted(cands, key=lambda c: (rank.get(c[0], len(rank)), c[1])):
        # 0.1s slack: a riser ends on the section's first word, which sits ~0.06s after the cut its impact lands on
        if not 0 <= t < total - 0.2 or any(abs(t - u) < SFX_GAP - 0.1 for _, u in keep):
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
    assert sum(g["layout"] == "split" for g in segs) >= 4 and all(g["layout"] in ("full", "split") for g in segs)
    assert segs[0]["title"] == "You Waste Most Of"
    runs, run = [], 0.0
    for g in segs:
        run = 0.0 if g["layout"] == "split" else run + g["e"] - g["s"]
        runs.append(run)
    assert max(runs) <= FULL_RUN + 0.01, runs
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
    fx = auto_sfx({"segments": segs, "words": ws, "structure": st, "titles": []}, {"riser": 2.0})
    re_s = next(x["s"] for x in st["sections"] if x["kind"] == "rehook")
    assert any(f["name"] == "riser" and abs(f["at"] + 2.0 - re_s) < 1e-3 for f in fx), fx
    assert any(f["name"] == "impact" and abs(f["at"] - re_s) < 0.1 for f in fx), fx
    assert any(f["name"] == "register" for f in fx) and fx[0]["name"] == "impact", fx
    ts = [f["at"] for f in fx]
    assert all(b - a >= SFX_GAP - 0.1 for a, b in zip(ts, ts[1:])), ts
    assert all(ts[i + 6] - ts[i] >= SFX_WINDOW for i in range(len(ts) - 6)), ts
    assert not any(f["name"] in MEME_SFX for f in fx)  # memes are never auto placed
    mh = [{"name": "bruh", "at": 12.0}, {"name": "huh", "at": 20.0}, {"name": "bonk", "at": 47.0}]
    assert sum(f["name"] in MEME_SFX for f in auto_sfx({"segments": segs, "words": ws, "structure": st, "titles": []}, None, mh)) <= 2
    dense = cap_sfx([("whoosh", k * 0.5) for k in range(200)], 100)
    assert len(dense) <= 4 * 4 and [n for n, _ in cap_sfx([("whoosh", 1.0), ("impact", 1.5)], 10)] == ["impact"], dense
    print("structure ok")
