"""cutroom desktop window: runs the api in a thread and shows the built ui (web/dist) in a native window."""
import json, socket, threading, time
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


def native(fn):  # run fn(wkwebview) on the main thread for every open window
    from PyObjCTools import AppHelper
    from webview.platforms.cocoa import BrowserView
    AppHelper.callAfter(lambda: [fn(b.webview) for b in BrowserView.instances.values()])


class Api:  # window.pywebview.api in the page (panels.ts)
    def pick_folder(self, start=None):
        """native folder picker (Export location). Returns the folder with ~ for home, or None if cancelled."""
        start = str(Path(start).expanduser()) if start else str(Path.home() / "Movies")
        r = win.create_file_dialog(webview.FileDialog.FOLDER, directory=start)
        if not r:
            return None
        home = str(Path.home())
        return "~" + r[0][len(home):] if r[0].startswith(home) else r[0]

    def zoom(self, z):
        native(lambda wv: wv.setPageZoom_(max(0.5, min(2.0, float(z)))))


win = webview.create_window("cutroom", f"http://127.0.0.1:{PORT}/", width=1440, height=900, js_api=Api(),
                            min_size=(700, 500), background_color="#0b0d14")


def prefs(wv):  # wkwebview blocks element fullscreen (player button) and pinch zoom unless asked
    p = wv.configuration().preferences()
    p.setElementFullscreenEnabled_(True) if hasattr(p, "setElementFullscreenEnabled_") else p.setValue_forKey_(True, "fullScreenEnabled")
    wv.setAllowsMagnification_(False)  # pinch zooms the monitor (Player.tsx), not the whole page


def tiling():
    """green button Move & Resize / Fill & Arrange: macos offers them to resizable, full screen capable windows small enough
    for half a screen (hence min_size 700x500). Window menu registered as the app's windows menu so the same tiles show there."""
    from AppKit import NSApplication, NSWindowCollectionBehaviorFullScreenPrimary
    app = NSApplication.sharedApplication()
    for w in app.windows():
        w.setCollectionBehavior_(w.collectionBehavior() | NSWindowCollectionBehaviorFullScreenPrimary)
    main = app.mainMenu()
    i = main.indexOfItemWithTitle_("Window") if main else -1
    if i >= 0:
        app.setWindowsMenu_(main.itemAtIndex_(i).submenu())


def dock_icon():  # the process is python, so swap its icon for ours
    native(prefs)
    from PyObjCTools import AppHelper
    AppHelper.callAfter(tiling)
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

# native menu bar from web/src/menus.json (the browser gets the same menus in MenuBar.tsx). each item sends the
# page a cutroom:cmd event. no key equivalents on purpose: the page's own keydown handlers own the shortcuts
from webview.menu import Menu, MenuAction, MenuSeparator

ORDER = ["File", "Edit", "Clip", "Sequence", "View", "Window", "Help"]


def send(name):
    return lambda: win.evaluate_js(f"dispatchEvent(new CustomEvent('cutroom:cmd', {{detail: {json.dumps(name)}}}))")


def menus():
    spec = json.loads((ROOT / "web" / "src" / "menus.json").read_text())["menus"]
    return [Menu(title, [MenuSeparator() if it == "-" else MenuAction(it[0], send(it[1])) for it in items]) for title, items in spec]


_add_custom = BrowserView._add_custom_menu


def merged_menus(self, main, user):
    """pywebview's default Edit (copy, paste) and View (full screen) stay; ours merge into them instead of doubling up"""
    from AppKit import NSMenuItem
    rest = []
    for m in user or []:
        i = main.indexOfItemWithTitle_(m.title)
        if i >= 0:
            sub = main.itemAtIndex_(i).submenu()
            sub.addItem_(NSMenuItem.separatorItem())
            self._process_menu_items(m.items, sub)
        else:
            rest.append(m)
    _add_custom(self, main, rest)
    for k, title in enumerate(ORDER, 1):  # after the app menu, in Premiere's order
        i = main.indexOfItemWithTitle_(title)
        if i >= 0:
            item = main.itemAtIndex_(i)
            main.removeItemAtIndex_(i)
            main.insertItem_atIndex_(item, min(k, main.numberOfItems()))
    print("cutroom: native menu", [main.itemAtIndex_(i).title() for i in range(main.numberOfItems())], flush=True)


BrowserView._add_custom_menu = merged_menus
# private_mode defaults to True: localStorage (export folder, layout, panels) was wiped on every quit
webview.start(dock_icon, menu=menus(), private_mode=False, storage_path=str(Path(__file__).resolve().parent.parent / "data" / "webview"))
