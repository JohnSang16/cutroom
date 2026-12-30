"""stdio MCP server over the cutroom REST API (CUTROOM_URL, default http://127.0.0.1:8787).
Register: claude mcp add cutroom -- uv --directory ~/dev/projects/cutroom/server run python mcp_server.py"""
import json
import os
import urllib.error
import urllib.request

from mcp.server.mcpserver import MCPServer

BASE = os.environ.get("CUTROOM_URL", "http://127.0.0.1:8787").rstrip("/")
mcp = MCPServer("cutroom")


def api(method, path, body=None, timeout=60):
    req = urllib.request.Request(BASE + path, method=method, data=None if body is None else json.dumps(body).encode(),
                                 headers={"Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return json.loads(r.read() or "null")
    except urllib.error.HTTPError as e:
        raise RuntimeError(f"{method} {path} -> {e.code}: {e.read().decode()[:300]}")
    except urllib.error.URLError as e:
        raise RuntimeError(f"cutroom not reachable at {BASE} ({e.reason}). Start the app first.")


def summary(p):
    """project.json minus the big lists: counts plus the parts worth reading."""
    ws = p.get("words") or []
    kept = [w["w"] for w in ws if w.get("kept")]
    return {**{k: p.get(k) for k in ("id", "name", "status", "error", "hook", "captions", "music", "audio", "cover", "render",
                                     "render_progress", "source", "titles", "sequences", "active_sequence",
                                     "can_undo", "can_redo", "undo_label", "exports")},
            "words": {"total": len(ws), "kept": len(kept), "kept_text": " ".join(kept)},
            "segments": p.get("segments"), "sfx": len(p.get("sfx") or []), "broll": p.get("broll"),
            "structure": {k: (p.get("structure") or {}).get(k) for k in ("score", "gaps", "suggestions")},
            "shorts": p.get("shorts"), "chat": (p.get("chat") or [])[-4:]}


@mcp.tool()
def list_projects() -> list:
    """List projects: id, name, status, created, render."""
    return api("GET", "/api/projects")


@mcp.tool()
def get_project(id: str, full: bool = False) -> dict:
    """Project EDL summary (counts, kept transcript text, segments, music, captions, sequences). full=True returns the whole project.json including every word."""
    p = api("GET", f"/api/projects/{id}")
    return p if full else summary(p)


@mcp.tool()
def patch_project(id: str, patch: dict) -> dict:
    """Partial project.json patch (words kept flags, segments, titles, captions incl. active_word/highlight, music,
    audio.clean_voice off|light|normal|strong, broll, sfx, cover, name). Triggers a re-render unless only name changes."""
    return summary(api("PATCH", f"/api/projects/{id}", patch))


@mcp.tool()
def chat_note(id: str, message: str) -> dict:
    """Send a chat note like the UI ("music too loud there"). Claude edits the project and a re-render starts."""
    return summary(api("POST", f"/api/projects/{id}/chat", {"message": message}))


@mcp.tool()
def render(id: str) -> dict:
    """Start a render of the active sequence."""
    return summary(api("POST", f"/api/projects/{id}/render"))


@mcp.tool()
def render_status(id: str) -> dict:
    """Status, error, render_progress (0..1), latest render url and export records."""
    p = api("GET", f"/api/projects/{id}")
    return {k: p.get(k) for k in ("status", "error", "render_progress", "render", "exports")}


@mcp.tool()
def list_export_presets() -> list:
    """Export presets (reels, tiktok, shorts, feed, square, landscape, uhd, small, master, audio)."""
    return api("GET", "/api/export/presets")


@mcp.tool()
def export(id: str, presets: list[str], fit: str | None = None, quality: str | None = None,
           fps: int | None = None, start: float | None = None, end: float | None = None) -> dict:
    """Queue exports of the current master render. fit crop|blur|face, quality high|balanced|small, start/end = output seconds range."""
    body = {"presets": presets, **{k: v for k, v in (("fit", fit), ("quality", quality), ("fps", fps)) if v is not None}}
    if start is not None and end is not None:
        body["range"] = {"s": start, "e": end}
    return summary(api("POST", f"/api/projects/{id}/exports", body))


@mcp.tool()
def list_sequences(id: str) -> dict:
    """Sequences (alternate cuts) of a project and which one is active."""
    p = api("GET", f"/api/projects/{id}")
    return {"sequences": p.get("sequences"), "active": p.get("active_sequence")}


@mcp.tool()
def create_sequence(id: str, name: str | None = None, from_sequence: str | None = None) -> dict:
    """Duplicate a sequence (default the active one) into a new active sequence."""
    body = {k: v for k, v in (("name", name), ("from", from_sequence)) if v}
    return summary(api("POST", f"/api/projects/{id}/sequences", body))


@mcp.tool()
def activate_sequence(id: str, sequence_id: str) -> dict:
    """Switch the active sequence (re-renders only if that sequence has no render)."""
    return summary(api("POST", f"/api/projects/{id}/sequences/{sequence_id}/activate"))


@mcp.tool()
def undo(id: str) -> dict:
    """Undo the last EDL edit (409 error when nothing to undo)."""
    return summary(api("POST", f"/api/projects/{id}/undo"))


@mcp.tool()
def redo(id: str) -> dict:
    """Redo the last undone EDL edit."""
    return summary(api("POST", f"/api/projects/{id}/redo"))


@mcp.tool()
def find_shorts(id: str) -> list:
    """Find standalone short-form clips in a long take (claude, can take a minute). Returns the candidates
    [{start, end, title, hook, why, score}] (source seconds), also stored on the project as `shorts`."""
    return api("POST", f"/api/projects/{id}/shorts", timeout=300).get("shorts") or []


@mcp.tool()
def short_to_sequence(id: str, index: int) -> dict:
    """Make shorts candidate `index` (from find_shorts) into a new active sequence cut to its range, and re-render it."""
    return summary(api("POST", f"/api/projects/{id}/shorts/{index}/sequence"))


@mcp.tool()
def list_references() -> list:
    """Studied reels and photo posts you can edit like: id, @handle, topic, format, status."""
    return [{k: s.get(k) for k in ("id", "handle", "topic", "format", "status", "error", "url")} for s in api("GET", "/api/studies")]


@mcp.tool()
def study_reel(url: str) -> dict:
    """Study an Instagram, TikTok or Shorts link (video or photos) into a reference. Runs in the background (about a minute):
    poll list_references until its status is ready. A step of "login" means a login window is open on the Mac."""
    return api("POST", "/api/study", {"url": url})


@mcp.tool()
def create_reel(paths: list[str], prompt: str = "", references: list[str] | None = None, name: str | None = None) -> dict:
    """Make one reel from clips and photos (absolute paths, in the home folder), edited like the references (ids from
    list_references). Runs in the background: poll render_status. Then chat_note with "@handle" or a link to keep prompting."""
    return summary(api("POST", "/api/projects", {"paths": paths, "prompt": prompt, "refs": references or [], "name": name}))


@mcp.tool()
def add_clips(id: str, paths: list[str], prompt: str = "") -> dict:
    """Add clips or photos to a project and work them into the edit."""
    return summary(api("POST", f"/api/projects/{id}/clips", {"paths": paths, "prompt": prompt}))


TOOLS = {"list_references", "study_reel", "create_reel", "add_clips", "list_projects", "get_project", "patch_project", "chat_note", "render", "render_status", "list_export_presets",
         "export", "list_sequences", "create_sequence", "activate_sequence", "undo", "redo", "find_shorts", "short_to_sequence"}

if __name__ == "__main__":
    mcp.run()
