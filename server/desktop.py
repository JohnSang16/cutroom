"""cutroom desktop window: runs the api in a thread and shows the built ui (web/dist) in a native window."""
import socket, threading, time
from pathlib import Path

import uvicorn
import webview

PORT = 8787
ROOT = Path(__file__).resolve().parent.parent


def port_busy():
    with socket.socket() as s:
        return s.connect_ex(("127.0.0.1", PORT)) == 0


if not port_busy():  # another copy (or a dev server) already serving? just use it
    threading.Thread(target=lambda: uvicorn.run("app:app", host="127.0.0.1", port=PORT, log_level="warning"),
                     daemon=True).start()
    while not port_busy():
        time.sleep(0.1)

if "ALLOW_DOWNLOADS" in webview.settings:  # <a download> (exports, captions, cover) saves instead of doing nothing
    webview.settings["ALLOW_DOWNLOADS"] = True
win = webview.create_window("cutroom", f"http://127.0.0.1:{PORT}/", width=1440, height=900,
                            min_size=(1100, 700), background_color="#0b0d14")


def dock_icon():  # the process is python, so swap its icon for ours
    icon = ROOT / "app" / "icon.png"
    if icon.exists():
        from AppKit import NSApplication, NSImage
        NSApplication.sharedApplication().setApplicationIconImage_(
            NSImage.alloc().initWithContentsOfFile_(str(icon)))


# macos can kill the page's web process after sleep, leaving a blank window: reload when that happens
import objc
from webview.platforms.cocoa import BrowserView


def reload_dead(self, wv):
    wv.reload()


objc.classAddMethods(BrowserView.BrowserDelegate, [objc.selector(
    reload_dead, selector=b"webViewWebContentProcessDidTerminate:", signature=b"v@:@")])

webview.start(dock_icon)
