"""claude CLI helper + the prompts that use it (chat edits, script pass for takes/keywords/mood)."""
import hashlib
import json
import os
import re
import shutil
import subprocess
from pathlib import Path

import cuts

TIMEOUT = 180
HERE = Path(__file__).resolve().parent
CACHE = HERE.parent / "data" / "cache"  # same prompt + model = same answer, never paid twice
MOODS = ("chill", "hype", "upbeat", "sad", "cinematic", "funny",
         "inspiring", "educational", "energetic", "emotional", "challenge", "storytelling", "deep")


def rubric():
    """server/retention.md, the retention rubric the user can edit."""
    f = HERE / "retention.md"
    return f.read_text() if f.exists() else ""


def sfx_rubric():
    """server/sfx.md, when to use which sound effect. read fresh like retention.md."""
    f = HERE / "sfx.md"
    return f.read_text() if f.exists() else ""


def hooks():
    """A hooks doc if the repo has one (server/hooks.md), else empty."""
    f = HERE / "hooks.md"
    return f.read_text() if f.exists() else ""


def enabled():
    return os.environ.get("CUTROOM_CLAUDE", "1") != "0" and shutil.which("claude") is not None


# lean call: no tools, no mcp servers, no user settings/CLAUDE.md, a one line system prompt.
# measured 2026-12-04: ~48.7k context tokens per call down to ~0.6k, same model, same answers.
LEAN = ["--tools", "", "--strict-mcp-config", "--setting-sources", "", "--no-session-persistence",
        "--system-prompt", "You are the editing brain of a reel editor. Answer with exactly one JSON object and nothing else."]


def ask(prompt, timeout=TIMEOUT, model=None):
    """Run `claude -p` and return the JSON object it answered with. Raises RuntimeError on any failure."""
    key = CACHE / (hashlib.sha256(f"{model}\n{prompt}".encode()).hexdigest()[:32] + ".json")
    if key.exists():
        return json.loads(key.read_text())
    exe = shutil.which("claude")
    if not exe:
        raise RuntimeError("claude CLI not found on PATH")
    env = {k: v for k, v in os.environ.items() if not k.startswith("CLAUDECODE") and k != "CLAUDE_CODE_ENTRYPOINT"}
    try:
        r = subprocess.run([exe, "-p", "--output-format", "json", *LEAN, *(["--model", model] if model else [])], input=prompt, capture_output=True,
                           text=True, timeout=timeout, env=env)
    except subprocess.TimeoutExpired:
        raise RuntimeError(f"claude timed out after {timeout}s")
    if r.returncode:
        raise RuntimeError(f"claude exited {r.returncode}: {(r.stderr or r.stdout).strip()[-500:]}")
    try:
        outer = json.loads(r.stdout)
    except json.JSONDecodeError:
        raise RuntimeError("claude returned non-json: " + r.stdout[-300:])
    if outer.get("is_error"):
        raise RuntimeError("claude error: " + str(outer.get("result"))[-500:])
    out = extract_json(outer.get("result") or "")
    CACHE.mkdir(parents=True, exist_ok=True)
    key.write_text(json.dumps(out))
    return out


def extract_json(text):
    text = re.sub(r"```(?:json)?", "", text)
    a, b = text.find("{"), text.rfind("}")
    if a < 0 or b < a:
        raise RuntimeError("no json object in claude reply: " + text[:300])
    return json.loads(text[a:b + 1])


def transcript_table(p):
    """One line per word: index, word, source time, output time or CUT(reason)."""
    rows = []
    for w in p["words"]:
        o = cuts.to_out(w["s"], p["segments"]) if w["kept"] else None
        where = f"out={o:.2f}" if o is not None else f"CUT({w['reason']})"
        rows.append(f"{w['i']}|{w['w']}|src={w['s']:.2f}|{where}")
    return "\n".join(rows)


def segment_table(p):
    """One line per segment: index, output time range, zoom, layout, title."""
    rows, acc = [], 0.0
    for k, g in enumerate(p["segments"]):
        d = g["e"] - g["s"]
        rows.append(f"{k}|out={acc:.2f}-{acc + d:.2f}|zoom={g.get('zoom', 1.0)}|layout={g.get('layout', 'full')}|title={g.get('title') or ''}")
        acc += d
    return "\n".join(rows)


def chat_prompt(p, message, music, broll, sheets=None, sfx=None):
    state = {k: v for k, v in p.items() if k not in ("chat", "words", "steps")}
    if isinstance(state.get("structure"), dict):
        state["structure"] = {k: v for k, v in state["structure"].items() if k != "clock"}
    history = "\n".join(f"{t['role']}: {t['text']}" for t in p.get("chat", [])[-10:])
    sheets = sheets or {}
    active = sheets.get(p.get("style_sheet") or "")
    sheet_block = ("Active style sheet, follow its rules for every edit (pacing, zooms, b-roll, cover title):\n" + active) if active else "No style sheet active."
    return f"""You are the editor inside cutroom, a reel editor. The user is nitpicking their 9:16 reel.
Answer with ONLY a JSON object, no prose, no code fences: {{"reply": "<short friendly reply>", "patch": {{...}}}}

The patch is a partial project.json. Allowed keys only:
- "words": [{{"i": <index>, "kept": true|false}}]  (bring back or cut words by index)
- "captions": {{"enabled": bool, "max_words": 1-4, "style": "bold"|"gus"|"pixel"|"regular", "position": 0.1-0.9 (fraction of height)}}
- "style_sheet": "<name from style sheets>"  (switches the whole look: sets captions from the sheet; use when the user says "in X style")
- "music": {{"track": "<slug from library or null>", "volume": 0-1 (default 0.12), "duck": bool, "start": <seconds into the song, default 0>}}
  "start" picks the song section, e.g. "use the chorus, starting at 1:05" -> "start": 65
- "broll": full replacement list [{{"file": "<path from broll list>", "at": <OUTPUT seconds>, "dur": <seconds>}}]
- "cover": {{"title": "...", "at": <OUTPUT seconds>}}
- "segments": [{{"i": <segment index>, "zoom": 1.0-1.3, "layout": "full"|"split", "title": "<headline, \"\" clears it>"}}]
  per segment, any subset of keys. "split" = b-roll or cover card on top, speaker in a rounded card at the bottom,
  captions between them. "title" = bold headline in a red box at the top while that segment plays (Title Case, 2-6 words).
  To make "the part about X" split, find X in the words, then every segment whose output range covers it (Segments table).
- "titles": full replacement list [{{"at": <OUTPUT seconds>, "dur": <seconds, default 3>, "text": "<Title Case headline>"}}]
  headlines independent of segments, e.g. "add a rehook headline at 0:24". Keep existing ones unless asked to remove them.
- "sfx": full replacement list [{{"at": <OUTPUT seconds>, "name": "<name from sfx list>", "gain_db": <default -14>}}]
  keep the existing ones unless asked to change them. a riser should END on its beat, so at = beat - its length. follow the sfx rubric.
- "hook", "name": strings
Times the user mentions are OUTPUT times (the cut reel). Use [] / {{}} for no change. Only change what was asked.

Current project (words and chat omitted):
{json.dumps(state, indent=1)}

Words (index|word|source time|output time or CUT):
{transcript_table(p)}

Segments (index|output time range|zoom|layout|title):
{segment_table(p)}

Retention rubric (use it when the user asks about hooks, rehooks, pacing or structure; "structure" in the project holds the analysis):
{rubric()}

Sound effects rubric:
{sfx_rubric()}

Sfx available (name|category, riser is 2s): {json.dumps([f"{x['name']}|{x['category']}" for x in sfx or []])}

Style sheets available: {json.dumps(sorted(sheets))}
{sheet_block}

Music library: {json.dumps([{k: t[k] for k in ("slug", "title", "mood")} for t in music])}
B-roll files: {json.dumps([b["file"] for b in broll])}

Recent chat:
{history}

User: {message}"""


def script_prompt(p, llm_takes):
    take = """1. "cut": word indexes to cut because they are a retake, restart, stutter or false start the speaker
   abandoned (e.g. "wait let me do that again", a sentence started and restarted). Keep the LAST good take.
   Words already marked CUT are cut; you may add more, not remove. Each item: {"i": <index>, "reason": "retake"|"false_start"}.
""" if llm_takes else '1. "cut": always [] (take selection is disabled).\n'
    return f"""You are reading a raw talking-head take like a script, for a short 9:16 reel.
Answer with ONLY a JSON object, no prose, no code fences:
{{"cut": [...], "keywords": [...], "mood": "<one word>"}}

{take}2. "keywords": for each kept spoken line, at most one concrete visual keyword (a noun a b-roll clip could show),
   as {{"i": <index of that word>, "word": "<keyword, lowercase>"}}. Skip lines with nothing visual.
3. "mood": one of {", ".join(MOODS)} for background music.

Words (index|word|source time|output time or CUT):
{transcript_table(p)}"""


def structure_prompt(sents, plan=None):
    table = "\n".join(f"{k}|{x['s']:.2f}-{x['e']:.2f}|{x['text']}" for k, x in enumerate(sents))
    plan_block = ("The creator planned this script before recording. Compare and list planned beats that were never said:\n"
                  + json.dumps({k: plan.get(k) for k in ("outline", "rehooks", "cta")}, indent=1)) if plan else "No plan was given, missing_beats is []."
    return f"""You are a retention editor for short 9:16 reels. Label the structure of this cut reel against the rubric.
Answer with ONLY a JSON object, no prose, no code fences:
{{"sections": [{{"kind": "hook"|"body"|"rehook"|"cta", "from": <first line #>, "to": <last line #>, "headline": "<2-6 word Title Case headline from this section's content>"}}],
 "suggestions": [{{"at": <OUTPUT seconds>, "kind": "rehook"|"hook"|"cta", "text": "<the exact line to record or insert>", "why": "<one short reason>"}}],
 "score": {{"hook": 0-10, "retention": 0-10, "notes": "<one or two sentences>"}},
 "missing_beats": [{{"kind": "...", "line": "<planned line that was never said>"}}],
 "sfx": [{{"at": <OUTPUT seconds>, "name": "ding"|"puff"|"<meme sound from the rubric>"}}]}}

Rules:
- sections cover every line in order, no overlaps. The first line is usually the hook, a closing ask is the cta.
- a rehook is a line that transitions from one interesting thing to the next. Every stretch over 25s of output time
  without a hook or rehook needs a rehook suggestion placed a few seconds before the 25s mark, written from what the
  speaker actually says next (their words and topic, not a generic template).
- suggest a sharper hook if the hook scores under 8, and a cta if there is none. Score with the rubric.
- sfx: only "ding" on a correct answer or reveal and "puff" where attention dips (at most 2, often none), plus meme
  sounds per the sfx rubric (at most 2, casual or funny tone only, in the gap right after the line).
  whooshes, risers, impacts and registers are placed automatically, don't list them.

Sfx rubric:
{sfx_rubric()}

Rubric:
{rubric()}

{plan_block}

Lines (#|output start-end seconds|text):
{table}"""


def coach_prompt(topic, draft, seconds):
    words = int(seconds * 2.6)
    return f"""You are a script coach for short 9:16 talking-head reels. Plan a {seconds}s video (about {words} spoken words) on:
{topic}

{"The creator's draft, keep their voice and points:" + chr(10) + draft if draft else "No draft, write it from the topic."}

Answer with ONLY a JSON object, no prose, no code fences:
{{"hook_options": ["<3 different hooks, each under 12 words>"],
 "outline": [{{"kind": "hook"|"body"|"rehook"|"cta", "line": "<full spoken sentence(s)>"}}],
 "rehooks": [{{"at_seconds": <when it should land>, "line": "<the rehook sentence>"}}],
 "cta": "<one closing ask tied to a payoff>",
 "notes": "<2-3 short delivery tips: where to punch in, what to show on the split card>"}}

Rules: outline order is hook, body, rehook, body, ..., cta. A rehook every ~25s (25, 50, ... before the end).
Each rehook transitions from the current interesting thing to the next one, never a recap. Hooks follow the rubric
and the patterns below, made specific to this topic.

Rubric:
{rubric()}

Hook patterns:
{hooks()}"""
