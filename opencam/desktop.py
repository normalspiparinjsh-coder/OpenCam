"""OpenCam as a Mac app: engine + web UI in a native window, with a menu bar icon.

Run with `python -m opencam.desktop` (the OpenCam.app bundle does this).
Closing the window keeps OpenCam running (cameras keep recording); quit from the menu bar.
"""
from __future__ import annotations

import logging
import os
import platform
import plistlib
import subprocess
import sys
import threading
import time
import urllib.request
from pathlib import Path

import uvicorn
import webview

from . import config as cfgmod

log = logging.getLogger("opencam.desktop")
APP_PATH = Path("/Applications/OpenCam.app")
AGENT = Path.home() / "Library/LaunchAgents/com.opencam.app.plist"


class _ThreadServer(uvicorn.Server):
    """uvicorn in a background thread (signals belong to the main thread / Cocoa)."""

    def install_signal_handlers(self):  # older uvicorn
        pass

    def capture_signals(self):  # newer uvicorn
        import contextlib
        return contextlib.nullcontext()


def _up(url: str) -> bool:
    try:
        urllib.request.urlopen(url + "/api/status", timeout=1.5)
        return True
    except Exception:  # noqa: BLE001
        return False


def _api(url: str, path: str, body: dict | None = None):
    import json
    req = urllib.request.Request(url + path, method="POST" if body is not None else "GET",
                                 data=json.dumps(body).encode() if body is not None else None,
                                 headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=3) as r:
        return json.loads(r.read())


# ---------- launch at login (a per-user LaunchAgent) ----------
def login_enabled() -> bool:
    return AGENT.exists()


def set_login(on: bool) -> None:
    if on:
        AGENT.parent.mkdir(parents=True, exist_ok=True)
        AGENT.write_bytes(plistlib.dumps({
            "Label": "com.opencam.app",
            "ProgramArguments": ["/usr/bin/open", "-a", str(APP_PATH)],
            "RunAtLoad": True,
        }))
    elif AGENT.exists():
        AGENT.unlink()


# ---------- menu bar ----------
def build_menubar(url: str, window, quit_fn):
    import objc
    from AppKit import (NSApplication, NSImage, NSMenu, NSMenuItem, NSStatusBar,
                        NSVariableStatusItemLength)
    from Foundation import NSObject, NSTimer

    class Target(NSObject):
        def openMain_(self, _):
            window.show(); window.load_url(url + "/"); NSApplication.sharedApplication().activateIgnoringOtherApps_(True)

        def openTV_(self, _):
            window.show(); window.load_url(url + "/tv"); NSApplication.sharedApplication().activateIgnoringOtherApps_(True)

        def openSettings_(self, _):
            window.show(); window.load_url(url + "/settings"); NSApplication.sharedApplication().activateIgnoringOtherApps_(True)

        def home_(self, _):
            _api(url, "/api/mode", {"mode": "home"}); self.refresh_(None)

        def away_(self, _):
            _api(url, "/api/mode", {"mode": "away"}); self.refresh_(None)

        def toggleLogin_(self, _):
            set_login(not login_enabled()); self.refresh_(None)

        def quit_(self, _):
            quit_fn()

        def refresh_(self, _):
            try:
                s = _api(url, "/api/status")
                live = sum(1 for c in s["cameras"] if c["online"])
                rec = any(c["recording"] for c in s["cameras"])
                mode = s["info"].get("mode", "home")
                status.setTitle_(f"{live}/{len(s['cameras'])} cameras live" + (" · recording" if rec else ""))
                home.setState_(1 if mode == "home" else 0)
                away.setState_(1 if mode == "away" else 0)
                item.button().setAppearsDisabled_(False)
                item.button().setToolTip_(f"OpenCam · {'Away' if mode == 'away' else 'Home'}")
            except Exception:  # noqa: BLE001
                status.setTitle_("Engine starting…")
            login.setState_(1 if login_enabled() else 0)

    target = Target.alloc().init()
    item = NSStatusBar.systemStatusBar().statusItemWithLength_(NSVariableStatusItemLength)
    img = NSImage.imageWithSystemSymbolName_accessibilityDescription_("video.fill", "OpenCam")
    if img:
        img.setTemplate_(True)
        item.button().setImage_(img)
    else:
        item.button().setTitle_("OC")
    menu = NSMenu.alloc().init()

    def add(title, sel=None, key=""):
        mi = NSMenuItem.alloc().initWithTitle_action_keyEquivalent_(title, sel, key)
        if sel:
            mi.setTarget_(target)
        menu.addItem_(mi)
        return mi

    status = add("Engine starting…"); status.setEnabled_(False)
    menu.addItem_(NSMenuItem.separatorItem())
    add("Open OpenCam", "openMain:", "o")
    add("Open TV", "openTV:", "t")
    add("Settings…", "openSettings:", ",")
    menu.addItem_(NSMenuItem.separatorItem())
    home = add("Home", "home:")
    away = add("Away (all alerts to Telegram)", "away:")
    menu.addItem_(NSMenuItem.separatorItem())
    login = add("Open at login", "toggleLogin:")
    menu.addItem_(NSMenuItem.separatorItem())
    add("Quit OpenCam", "quit:", "q")
    item.setMenu_(menu)
    target.refresh_(None)
    NSTimer.scheduledTimerWithTimeInterval_target_selector_userInfo_repeats_(5.0, target, "refresh:", None, True)

    # Clicking the Dock icon brings the window back after it was closed.
    delegate = NSApplication.sharedApplication().delegate()
    if delegate is not None:
        def reopen(self, app, has_visible):
            window.show()
            return True
        try:
            objc.classAddMethods(type(delegate), [objc.selector(
                reopen, selector=b"applicationShouldHandleReopen:hasVisibleWindows:", signature=b"Z@:@Z")])
        except Exception:  # noqa: BLE001
            log.warning("Dock reopen not available")
    return item, target  # keep references alive


def main():
    from .paths import ensure_data_dir
    root = ensure_data_dir()
    os.chdir(root)
    logs = Path.home() / "Library/Logs/OpenCam.log"
    logging.basicConfig(level=logging.INFO, filename=str(logs),
                        format="%(asctime)s %(levelname)s %(name)s: %(message)s", force=True)
    cfg = cfgmod.load(root / "config.yaml")
    host = "127.0.0.1" if cfg.web.get("host", "127.0.0.1") in ("127.0.0.1", "0.0.0.0", "") else cfg.web["host"]
    port = int(cfg.web.get("port", 8080))
    url = f"http://{host}:{port}"

    server = mgr = None
    if _up(url):
        log.info("OpenCam engine already running at %s, attaching the window to it", url)
    else:
        from .manager import Manager
        from .web import create_app
        log.info("platform %s, starting engine", platform.machine())
        mgr = Manager(root / "config.yaml")
        mgr.start()
        mgr.start_services()
        server = _ThreadServer(uvicorn.Config(create_app(mgr), host=cfg.web.get("host", "127.0.0.1"), port=port,
                                              log_level="warning", timeout_graceful_shutdown=2))
        def serve():
            try:
                server.run()
            except BaseException:  # noqa: BLE001
                log.exception("web server stopped")
        threading.Thread(target=serve, name="web", daemon=True).start()
        for _ in range(100):
            if _up(url):
                break
            time.sleep(0.2)

    # Keep the Mac awake while OpenCam runs (lid closed still sleeps).
    caf = None
    if not os.environ.get("OPENCAM_ALLOW_SLEEP"):
        caf = subprocess.Popen(["/usr/bin/caffeinate", "-is", "-w", str(os.getpid())])

    state = {"quitting": False, "menubar": None}
    window = webview.create_window("OpenCam", url + "/", width=1440, height=900, min_size=(960, 600),
                                   background_color="#0A0A0B", text_select=True)

    def quit_app():
        state["quitting"] = True
        try:
            if mgr:
                mgr.stop()
            if server:
                server.should_exit = True
        finally:
            if caf:
                caf.terminate()
            window.destroy()

    def on_closing():
        if state["quitting"]:
            return True
        window.hide()  # keep running in the menu bar; cameras keep recording
        return False

    window.events.closing += on_closing

    def started():
        from PyObjCTools import AppHelper
        AppHelper.callAfter(lambda: state.__setitem__("menubar", build_menubar(url, window, quit_app)))

    webview.start(started, private_mode=False, storage_path=str(Path.home() / "Library/Application Support/OpenCam"))
    if caf:
        caf.terminate()
    sys.exit(0)


if __name__ == "__main__":
    main()
