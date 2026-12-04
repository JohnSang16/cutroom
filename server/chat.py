"""claude CLI helper + the prompts that use it (chat edits, script pass for takes/keywords/mood)."""
import json
import os
import re
import shutil
import subprocess

import cuts

TIMEOUT = 180


def enabled():
    return os.environ.get("CUTROOM_CLAUDE", "1") != "0" and shutil.which("claude") is not None


def ask(prompt, timeout=TIMEOUT):
    """Run `claude -p` and return the JSON object it answered with. Raises RuntimeError on any failure."""
    exe = shutil.which("claude")
    if not exe:
        raise RuntimeError("claude CLI not found on PATH")
    env = {k: v for k, v in os.environ.items() if not k.startswith("CLAUDECODE") and k != "CLAUDE_CODE_ENTRYPOINT"}
    try:
        r = subprocess.run([exe, "-p", "--output-format", "json"], input=prompt, capture_output=True,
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
    return extract_json(outer.get("result") or "")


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


def chat_prompt(p, message, music, broll, sheets=None):
    state = {k: v for k, v in p.items() if k not in ("chat", "words", "steps")}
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
- "music": {{"track": "<slug from library or null>", "volume": 0-1 (default 0.12), "duck": bool}}
- "broll": full replacement list [{{"file": "<path from broll list>", "at": <OUTPUT seconds>, "dur": <seconds>}}]
- "cover": {{"title": "...", "at": <OUTPUT seconds>}}
- "segments": [{{"i": <segment index>, "zoom": 1.0-1.3}}]  (zoom per segment)
- "hook", "name": strings
Times the user mentions are OUTPUT times (the cut reel). Use [] / {{}} for no change. Only change what was asked.

Current project (words and chat omitted):
{json.dumps(state, indent=1)}

Words (index|word|source time|output time or CUT):
{transcript_table(p)}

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
3. "mood": one of chill, hype, upbeat, sad, cinematic, funny for background music.

Words (index|word|source time|output time or CUT):
{transcript_table(p)}"""
