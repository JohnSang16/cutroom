"""Corrections that carry over: a short list of rules the user has told the editor, kept in data/taste.json and put in
front of Claude on every chat and take-picking prompt. add("never zoom on the first word") once, applies to every project."""
import json
from pathlib import Path

FILE = Path(__file__).resolve().parent.parent / "data" / "taste.json"
MAX = 30  # the prompt stays short: oldest rules drop first


def load(path=None):
    path = Path(path or FILE)
    try:
        return [r for r in json.loads(path.read_text()) if isinstance(r, str)]
    except (OSError, ValueError):
        return []


def add(rule, path=None):
    path = Path(path or FILE)
    rule = " ".join(str(rule).split())[:200]
    rules = [r for r in load(path) if r.lower() != rule.lower()] + ([rule] if rule else [])
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(rules[-MAX:]))
    return rules[-MAX:]


def remove(i, path=None):
    path = Path(path or FILE)
    rules = load(path)
    if 0 <= i < len(rules):
        rules.pop(i)
        path.write_text(json.dumps(rules))
    return rules


def block(path=None):
    """Prompt text, empty when there is nothing to say."""
    r = load(path)
    return "Corrections this editor has given before, follow them on every edit:\n" + "\n".join(f"- {x}" for x in r) + "\n\n" if r else ""


if __name__ == "__main__":
    import tempfile
    f = Path(tempfile.mkdtemp()) / "t.json"
    assert load(f) == [] and block(f) == ""
    add("no zoom on first word", f); add("No zoom on first word", f); add("keep pauses", f)
    assert load(f) == ["keep pauses"] or load(f) == ["No zoom on first word", "keep pauses"], load(f)
    assert remove(0, f) == ["keep pauses"] and "- keep pauses" in block(f)
    for k in range(40):
        add(f"r{k}", f)
    assert len(load(f)) == MAX and load(f)[-1] == "r39"
    print("taste ok")
