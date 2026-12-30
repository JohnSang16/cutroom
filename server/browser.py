"""A private Chrome session for posts yt-dlp can't read (photo posts, private or login walled ones).

Runs headless. Only when the site refuses a logged out visitor does it open one visible window for you to log in; the
session is saved in data/browser (gitignored, this folder only, not your own Chrome) and every later run is headless.

    m = post(url, on_login)     # {"creator", "title", "images": [url], "video": bool}
    login("instagram")          # the Connect button
    with cookies(url) as f:     # the saved session as a cookies.txt for yt-dlp, None when there is none"""
import json
import os
import re
import tempfile
import threading
import time
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlparse

PROFILE = Path(__file__).resolve().parent.parent / "data" / "browser"
SITES = {"instagram": ("instagram.com", "https://www.instagram.com/accounts/login/"),
         "tiktok": ("tiktok.com", "https://www.tiktok.com/login")}
SESSION = "sessionid"  # both sites name their login cookie this
LOGIN_WAIT = 300  # seconds the login window stays open
_lock = threading.Lock()  # one Chrome per profile


class LoginNeeded(RuntimeError):
    pass


def site(url):
    """"instagram" | "tiktok" | None, by host (a lookalike host is None)."""
    host = (urlparse(url).hostname or "").lower()
    return next((k for k, (h, _) in SITES.items() if host == h or host.endswith("." + h)), None)


def post_id(url):
    m = re.search(r"/(?:p|reel|reels|tv|video|photo)/([\w-]+)", urlparse(url).path)
    return m.group(1) if m else None


@contextmanager
def chrome(headless=True):
    from playwright.sync_api import Error, sync_playwright
    PROFILE.mkdir(parents=True, exist_ok=True)
    PROFILE.chmod(0o700)  # it holds a login
    with _lock, sync_playwright() as pw:
        try:
            ctx = pw.chromium.launch_persistent_context(str(PROFILE / "profile"), channel="chrome", headless=headless,
                                                        chromium_sandbox=True, viewport={"width": 1100, "height": 860})
        except Error as e:
            raise RuntimeError(f"couldn't start Chrome (is Google Chrome installed?): {str(e).splitlines()[0]}")
        try:
            yield ctx
        finally:
            try:
                ctx.close()
            except Error:
                pass  # the user already closed the window


def has_session(ctx, name):
    host, now = SITES[name][0], time.time()
    return any(c["name"] == SESSION and c["value"] and c["domain"].lstrip(".").endswith(host) and (c["expires"] < 0 or c["expires"] > now)
               for c in ctx.cookies())


# what the UI shows without starting Chrome: {"instagram": "<iso of the last time the session was seen>"}

def accounts():
    try:
        saved = json.loads((PROFILE / "accounts.json").read_text())
    except (OSError, json.JSONDecodeError):
        saved = {}
    return {k: saved.get(k) for k in SITES}


def _mark(name, on):
    a = accounts() | {name: datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ") if on else None}
    PROFILE.mkdir(parents=True, exist_ok=True)
    (PROFILE / "accounts.json").write_text(json.dumps(a))


def login(name, wait=LOGIN_WAIT):
    """Open a visible window on the login page and wait for the session cookie. You type the password, cutroom never sees it."""
    from playwright.sync_api import Error
    with chrome(headless=False) as ctx:
        try:
            if not has_session(ctx, name):
                page = ctx.pages[0] if ctx.pages else ctx.new_page()
                page.goto(SITES[name][1], wait_until="domcontentloaded", timeout=45000)
                page.bring_to_front()
                end = time.time() + wait
                while not has_session(ctx, name):
                    if time.time() > end:
                        raise LoginNeeded(f"Nobody logged in to {name.capitalize()} in time. Connect it, then try again.")
                    page.wait_for_timeout(1000)
                page.wait_for_timeout(2500)  # let the site finish writing its cookies
        except Error:
            raise LoginNeeded(f"The {name.capitalize()} login window was closed. Connect it, then try again.")
    _mark(name, True)


# ---------- reading a post page ----------

def _walk(x):
    stack = [x]
    while stack:
        v = stack.pop()
        if isinstance(v, dict):
            yield v
            stack.extend(v.values())
        elif isinstance(v, list):
            stack.extend(v)


def _biggest(cands):
    c = [x for x in cands or [] if isinstance(x, dict) and x.get("url")]
    return max(c, key=lambda x: (x.get("width") or 0) * (x.get("height") or 0))["url"] if c else None


def read_post(blobs, pid):
    """Pure: the JSON blobs embedded in a post page -> {"creator", "title", "images", "video"} or None if the post isn't in them."""
    for o in (o for b in blobs for o in _walk(b)):
        if pid in (o.get("code"), o.get("shortcode")) and (o.get("carousel_media") or o.get("image_versions2")):  # instagram
            slides = o.get("carousel_media") or [o]
            imgs = [_biggest((s.get("image_versions2") or {}).get("candidates")) for s in slides]
            cap = o.get("caption")
            return {"creator": (o.get("user") or o.get("owner") or {}).get("username") or "", "title": (cap.get("text") if isinstance(cap, dict) else cap) or "",
                    "images": [u for u in imgs if u], "video": bool(o.get("video_versions"))}
        if str(o.get("id")) == pid and (o.get("imagePost") or o.get("video")) and isinstance(o.get("author"), (dict, str)):  # tiktok
            imgs = [((s.get("imageURL") or {}).get("urlList") or [None])[0] for s in (o.get("imagePost") or {}).get("images") or []]
            a = o["author"]
            return {"creator": a.get("uniqueId", "") if isinstance(a, dict) else a, "title": o.get("desc") or "",
                    "images": [u for u in imgs if u], "video": not o.get("imagePost")}
    return None


GONE = re.compile(r"page isn.t available|couldn.t find this|video currently unavailable|post isn.t available", re.I)


def _read(name, url):
    """One headless visit -> (post or None, logged in, page says it's gone)."""
    from playwright.sync_api import Error
    with chrome() as ctx:
        page = ctx.pages[0] if ctx.pages else ctx.new_page()
        try:
            page.goto(url, wait_until="domcontentloaded", timeout=45000)
        except Error as e:
            raise RuntimeError(f"couldn't open the post: {str(e).splitlines()[0]}")
        found, on = None, has_session(ctx, name)
        for _ in range(6):  # the data can land a moment after the page does
            pid = post_id(page.url) or post_id(url)  # short links redirect to the real one
            blobs = []
            for t in page.locator('script[type="application/json"]').all_text_contents():
                try:
                    blobs.append(json.loads(t))
                except json.JSONDecodeError:
                    pass
            found = read_post(blobs, pid) if pid else None
            if found:
                break
            page.wait_for_timeout(1000)
        gone = not found and bool(GONE.search(page.locator("body").inner_text()))
    _mark(name, on)
    return found, on, gone


def post(url, on_login=lambda name: None):
    """Read a post, logging in once if the site wants it. on_login(name) runs right before the window opens."""
    name = site(url)
    if not name:
        raise RuntimeError("only Instagram and TikTok posts can be opened in the browser")
    found, on, gone = _read(name, url)
    if not found and not on:  # "not available" is also what a private post says to a logged out visitor
        on_login(name)
        login(name)
        found, on, gone = _read(name, url)
    if not found:
        raise RuntimeError("That post is gone, or your account can't see it." if gone else f"Couldn't find the media on that {name.capitalize()} page.")
    return found


@contextmanager
def cookies(url):
    """The saved session as a Netscape cookies.txt, readable by you only and deleted right after. None without a session."""
    name = site(url)
    if not name or not accounts()[name]:
        yield None
        return
    with chrome() as ctx:
        cs = [c for c in ctx.cookies() if c["domain"].lstrip(".").endswith(SITES[name][0])]
    fd, path = tempfile.mkstemp(prefix="cutroom_", suffix=".txt")  # mkstemp: mode 0600
    try:
        with os.fdopen(fd, "w") as f:
            f.write("# Netscape HTTP Cookie File\n")
            for c in cs:
                f.write("\t".join([c["domain"], "TRUE" if c["domain"].startswith(".") else "FALSE", c["path"], "TRUE" if c["secure"] else "FALSE",
                                   str(max(0, int(c["expires"]))), c["name"], c["value"]]) + "\n")
        yield path
    finally:
        os.unlink(path)


if __name__ == "__main__":  # pure parts, no browser
    assert site("https://www.instagram.com/p/Ab_1-x/") == "instagram" and site("https://vm.tiktok.com/ZM1/") == "tiktok"
    assert site("https://instagram.com.evil.io/p/x/") is None and site("https://notinstagram.com/p/x") is None and site("file:///etc/passwd") is None
    assert post_id("https://www.instagram.com/p/Ab_1-x/?img_index=2") == "Ab_1-x" and post_id("https://www.tiktok.com/@a.b/photo/7123") == "7123"
    img = lambda n: {"image_versions2": {"candidates": [{"url": f"s{n}", "width": 320, "height": 400}, {"url": f"b{n}", "width": 1080, "height": 1350}]}}
    ig = [{"x": [{"data": {"items": [{"code": "other", **img(9)}, {"code": "Ab", "user": {"username": "me"}, "caption": {"text": "hi"}, "carousel_media": [img(1), img(2)]}]}}]}]
    assert read_post(ig, "Ab") == {"creator": "me", "title": "hi", "images": ["b1", "b2"], "video": False}, read_post(ig, "Ab")
    assert read_post(ig, "nope") is None
    tt = [{"s": {"itemStruct": {"id": "7123", "desc": "d", "author": {"uniqueId": "u"}, "video": {}, "imagePost": {"images": [{"imageURL": {"urlList": ["t1", "t1b"]}}]}}}}]
    assert read_post(tt, "7123") == {"creator": "u", "title": "d", "images": ["t1"], "video": False}
    print("browser ok")
