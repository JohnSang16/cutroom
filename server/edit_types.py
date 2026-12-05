"""Per video type edit recipes (story | explainer | rebuttal | build | receipts) and the no-claude classifier.

Sources: vault personal/personal-projects/content-playbook.md (playbook), content-growth-system.md (growth),
docs/editing-research.md (research), server/sfx.md. A value marked unsourced is a judgment call, tune by ear."""
import re

import structure

TYPES = ("story", "explainer", "rebuttal", "build", "receipts")
ALL_SFX = ("whoosh", "impact", "register", "riser", "ding", "puff", "meme")  # auto_sfx candidate names, meme = MEME_SFX

RECIPES = {
    "story": {  # Day N log / Goal-Dream Journey (growth #1, playbook section 4)
        "captions": {"style": "clean", "animation": "fade", "highlight": "#ffffff"},  # playbook: Vlog Interactive is best for story, calm text, unsourced look
        "headlines": "hook",      # research section 6: one hook title on the first frame, then captions only (persistent text -6% 10s retention)
        "run": 10.0,              # unsourced: slower punch ins so the story breathes; still under the 25s rehook (retention.md)
        "zoom": 1.06,             # playbook reposting: a 1.05x zoom reads as the same shot, a gentle push not a jump
        "sfx_rate": 0.4,          # structure.SFX_RATE note: 0.4 per 10s is the low end of top reels
        "sfx": ("impact", "riser"),  # sfx.md: no memes on emotional/storytelling reels; no register on money words in a story
        "mood": "emotional",      # chat.MOODS; research section 10: subtle, low energy bed
        "volume": 0.2,            # research section 3: 18 to 25 dB under the voice, the quieter end for reflective reels
    },
    "explainer": {  # framework / how to reel (growth #3, playbook section cards)
        "captions": {"style": "bold", "animation": "pop", "highlight": "#ffd400"},  # current default, the tested look
        "headlines": "all",       # playbook: numbered section cards as the script moves (DZZ-Lj6uwM5)
        "run": structure.FULL_RUN,  # research: alternate wide and a punch in, ~6s static max
        "zoom": 1.12,             # research: 10 to 15% punch in
        "sfx_rate": 0.6,          # research section 2: restraint for talking heads, under the 0.9 ceiling
        "sfx": ("whoosh", "impact", "riser", "ding", "puff"),  # research section 1: 0 meme sounds on educational reels
        "mood": "educational",
        "volume": 0.25,           # research section 3: ~20 dB under the voice (pipeline.MUSIC_UNDER at 0.25)
    },
    "rebuttal": {  # a take answered in 30s (growth #4)
        "captions": {"style": "bold", "animation": "bounce", "highlight": "#ffd400"},  # unsourced: more punch for a hot take
        "headlines": "all",       # playbook: old model, why it fails, the new one, each beat named
        "run": 4.0,               # research: Hormozi style jump cuts every 1 to 3s, punch ins on every other
        "zoom": 1.15,             # research: 10 to 20% punch ins
        "sfx_rate": structure.SFX_RATE,  # the 0.9 ceiling
        "sfx": ALL_SFX,           # research section 1: comedy/casual may take up to 2 meme sounds, on a punchline only
        "mood": "hype",
        "volume": 0.25,
    },
    "build": {  # build in public, screen of the tool working (growth #5, playbook hook 15)
        "captions": {"style": "bold", "animation": "pop", "highlight": "#6ea8ff"},  # unsourced: cutroom blue for the tool reels
        "headlines": "all",       # playbook: problem, failed attempts, solution, result beats
        "run": 7.0,               # unsourced: screen recordings need time to read
        "zoom": 1.1,              # research: low end of the 10 to 15% punch in, screen text stays legible
        "sfx_rate": 0.6,
        "sfx": ("whoosh", "impact", "riser", "ding", "puff"),  # sfx.md: whoosh when something moves on screen
        "mood": "inspiring",
        "volume": 0.22,
    },
    "receipts": {  # screen proof: counts, emails, streaks (growth #2, playbook receipts overlay)
        "captions": {"style": "bold", "animation": "pop", "highlight": "#4cc38a"},  # unsourced: proof green
        "headlines": "all",
        "run": 5.0,               # unsourced: a new receipt every few seconds
        "zoom": 1.12,
        "sfx_rate": 0.7,
        "sfx": ("whoosh", "impact", "register", "riser", "ding"),  # sfx.md: register on money/count words is the payoff here
        "mood": "cinematic",
        "volume": 0.25,
    },
}

STORY_PAST = re.compile(r"\bi (was|had|got|lost|thought|felt|went|found|realized|wanted|didn't|couldn't|never|left|told|called|cried|applied)\b")
STAKES = re.compile(r"\b(lost|losing|rejected|rescinded|offer|dream|failed|fail|scared|cried|finally|deadline|quit|fired|broke|day \d+|alone|worst|hardest)\b")
CUES = {
    "explainer": re.compile(r"\b(how to|here's how|what is|what are|step|steps|first|second|third|the way to|you need to|you should|framework|tip)\b"),
    "rebuttal": re.compile(r"\b(people say|everyone says|they say|stop|myth|wrong|overrated|unpopular opinion|hot take|isn't true|is a lie|nobody tells you)\b"),
    "build": re.compile(r"\b(i built|i made|i'm building|i coded|my app|my tool|the app|the tool|editor|code|repo|shipped|feature|automat\w*)\b"),
    "receipts": re.compile(r"\b(proof|receipts?|screenshot|applications?|streak|views|followers|rejections?|\d+ (apps|applications|days|problems))\b"),
}


def classify(text):
    """Heuristic type of a transcript (no claude). story = first person past tense plus stakes, the rest count cue phrases.
    ponytail: keyword counts, swap for a small labeled set + logistic regression if it misfires a lot."""
    t = text.lower().replace("’", "'")
    score = {"story": len(STORY_PAST.findall(t)) + len(STAKES.findall(t)) if STORY_PAST.search(t) else 0}
    score |= {k: len(rx.findall(t)) for k, rx in CUES.items()}
    best = max(TYPES, key=lambda k: score[k])  # ties keep TYPES order
    return best if score[best] else "explainer"


def detect(p, plan=None):
    """{"type", "source"}: claude's script pass answer when valid, else the heuristic."""
    if (plan or {}).get("type") in TYPES:
        return {"type": plan["type"], "source": "claude"}
    return {"type": classify(" ".join(w["w"] for w in p["words"] if w.get("kept", True))), "source": "heuristic"}


def recipe(p):
    return RECIPES.get((p.get("edit_type") or {}).get("type"))


def layout_args(p):
    r = recipe(p)
    return {"run": r["run"], "zoom": r["zoom"], "headlines": r["headlines"]} if r else {}


def sfx_args(p):
    r = recipe(p)
    return {"rate": r["sfx_rate"], "allow": r["sfx"]} if r else {}


def pick_track(lib, mood):
    lib = sorted(lib, key=lambda t: (not t.get("file"), t.get("list") != "A"))  # playable first, then source A on ties
    return next((t for t in lib if t.get("mood") == mood), None)


def apply(p, cat=None, voice=None, lib=(), hints=()):
    """Re-apply p's recipe in place: captions look, music mood track + volume, headlines and punch ins, sfx."""
    r = recipe(p)
    if not r:
        return p
    p["captions"] = {**(p.get("captions") or {}), **r["captions"]}
    pick = pick_track(lib, r["mood"])
    p["music"] = {**(p.get("music") or {}), "volume": r["volume"], **({"track": pick["slug"]} if pick else {})}
    for g in p["segments"]:  # auto_layout only ever adds a zoom, so clear the old type's punch ins first
        g.pop("zoom", None)
    if isinstance(p.get("structure"), dict):
        structure.auto_layout(p["segments"], p["structure"]["sections"], p["words"], p.get("broll"), **layout_args(p))
    p["sfx"] = structure.auto_sfx(p, cat, hints, voice, **sfx_args(p))
    return p


if __name__ == "__main__":
    import chat
    assert all(r["mood"] in chat.MOODS for r in RECIPES.values()) and set(RECIPES) == set(TYPES)
    story = "i got the return offer in august and then i lost it. i was scared, i thought the dream was over."
    assert classify(story) == "story", classify(story)
    assert classify("here's how to write a hook. first, name the stakes. second, show proof.") == "explainer"
    assert classify("people say leetcode is a myth. that's wrong, stop believing it.") == "rebuttal"
    assert classify("i built my own video editor, the tool cuts the code for me") == "build"
    assert classify("here's the proof: 120 applications, 40 rejections, the screenshot of my streak") == "receipts"
    assert classify("") == "explainer"
    assert detect({"words": []}, {"type": "rebuttal"}) == {"type": "rebuttal", "source": "claude"}
    assert detect({"words": [{"w": w} for w in story.split()]}, {"type": "nope"})["source"] == "heuristic"
    # recipe application on a synthetic 60s take: story = hook headline only, slow gentle punch ins, sparse calm sfx
    import cuts
    ws, t = [], 0.0
    lines = [story] + ["and money was tight, i made $500 that month and i kept going anyway"] * 2 + ["but here's the thing i learned"] + \
            ["i went back to applying every single day for weeks"] * 6 + ["follow along"]
    for line in lines:
        for w in line.split():
            ws.append({"i": len(ws), "w": w, "s": round(t, 3), "e": round(t + 0.3, 3), "kept": True, "reason": None})
            t += 0.35
        t += 0.5
    segs = cuts.build_segments(ws)
    st = structure.analyze(ws, segs)
    cat = {n: {"role": n, "lufs": -16.0, "peak": 0.1, "dur": 1.0} for n in ("impact", "riser", "register", "whoosh")}
    lib = [{"slug": "calm", "mood": "emotional", "file": "calm.mp3"}, {"slug": "loud", "mood": "hype", "file": "loud.mp3"}]
    base = {"words": ws, "segments": [dict(g) for g in segs], "structure": st, "titles": [], "broll": [], "captions": {"max_words": 3},
            "music": {"volume": 0.25}}
    p = apply({**base, "segments": [dict(g) for g in segs], "edit_type": {"type": "story", "source": "heuristic"}}, cat, -15.0, lib)
    assert [g["title"] for g in p["segments"] if g.get("title")] == [st["sections"][0]["headline"]], "story: only the hook headline"
    assert p["music"] == {"volume": 0.2, "track": "calm"} and p["captions"]["animation"] == "fade" and p["captions"]["max_words"] == 3
    assert all(g.get("zoom", 1.0) in (1.0, 1.06) for g in p["segments"])
    total = cuts.out_duration(p["segments"])
    assert len(p["sfx"]) <= int(0.4 * total / 10 + 0.5) and all(x["name"] in ("impact", "riser") for x in p["sfx"]), p["sfx"]
    q = apply({**base, "segments": [dict(g) for g in segs], "edit_type": {"type": "receipts"}}, cat, -15.0, lib)
    assert sum(1 for g in q["segments"] if g.get("title")) >= 2 and q["music"].get("track") != "calm"
    assert sum(g.get("zoom", 1.0) > 1 for g in q["segments"]) >= sum(g.get("zoom", 1.0) > 1 for g in p["segments"])
    # no recipe: auto_layout/auto_sfx defaults are untouched
    d1, d2 = [dict(g) for g in segs], [dict(g) for g in segs]
    structure.auto_layout(d1, st["sections"], ws, [])
    structure.auto_layout(d2, st["sections"], ws, [], **layout_args({}))
    assert d1 == d2 and sfx_args({}) == {} and apply({"x": 1}) == {"x": 1}
    print("edit_types ok")
