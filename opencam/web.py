"""FastAPI web UI: live grid (MJPEG), settings, status API, recordings."""
from __future__ import annotations

import asyncio
import copy
import logging
import os
import re
from pathlib import Path

from fastapi import Body, FastAPI, HTTPException
from fastapi.responses import FileResponse, HTMLResponse, Response, StreamingResponse
from fastapi.staticfiles import StaticFiles

from . import config as cfgmod
from .manager import Manager
from .weather import Weather
from .netstats import NetStats
from .markets import Markets
from .tv import TV

log = logging.getLogger(__name__)
STATIC = Path(__file__).parent / "static"
MASK = "••••••"
_URL_CRED = re.compile(r"^(rtsps?://)([^@/]+)@")
COMMON_CLASSES = ["person", "bicycle", "car", "motorcycle", "bus", "truck",
                  "bird", "cat", "dog", "horse", "sheep", "cow", "backpack", "umbrella"]


def _mask_url(url: str) -> str:
    """Hide literal credentials but keep ${VAR} placeholders visible."""
    m = _URL_CRED.match(url or "")
    if not m or "${" in m.group(2):
        return url
    return _URL_CRED.sub(rf"\1{MASK}@", url)


def _mask(raw: dict) -> dict:
    raw = copy.deepcopy(raw)
    for c in raw.get("cameras", []) or []:
        for k in ("main_url", "sub_url"):
            if c.get(k):
                c[k] = _mask_url(c[k])
    tg = (raw.get("alerts") or {}).get("telegram") or {}
    if tg.get("bot_token") and "${" not in str(tg["bot_token"]):
        tg["bot_token"] = MASK
    return raw


def _unmask(new: dict, old: dict) -> dict:
    """Put back secrets the UI only saw masked."""
    old_cams = {c.get("id"): c for c in old.get("cameras", []) or []}
    for c in new.get("cameras", []) or []:
        prev = old_cams.get(c.get("id"), {})
        for k in ("main_url", "sub_url"):
            if MASK in str(c.get(k, "")) and prev.get(k):
                c[k] = prev[k]
    tg_new = (new.get("alerts") or {}).get("telegram") or {}
    tg_old = (old.get("alerts") or {}).get("telegram") or {}
    if tg_new.get("bot_token") == MASK:
        tg_new["bot_token"] = tg_old.get("bot_token", "")
    return new


def _validate(raw: dict) -> None:
    ids = set()
    for c in raw.get("cameras", []) or []:
        cid = str(c.get("id", "")).strip()
        if not re.fullmatch(r"[a-z0-9_-]{1,32}", cid):
            raise ValueError(f"Camera id '{cid}' must be 1-32 chars: a-z, 0-9, - or _")
        if cid in ids:
            raise ValueError(f"Duplicate camera id '{cid}'")
        ids.add(cid)
        if not str(c.get("main_url", "")).startswith(("rtsp://", "rtsps://", "http://", "https://")):
            raise ValueError(f"Camera '{cid}': main URL must start with rtsp://")
        for z in c.get("zones") or []:
            if len(z.get("points") or []) < 3:
                raise ValueError(f"Zone '{z.get('name')}' needs at least 3 points")


def create_app(mgr: Manager) -> FastAPI:
    app = FastAPI(title="OpenCam")
    app.mount("/static", StaticFiles(directory=STATIC), name="static")
    weather = Weather()
    net = NetStats()
    markets = Markets()
    tv = TV(mgr.path.parent, lambda: (mgr.get_raw().get("tv") or {}))
    app.state.tv = tv

    @app.get("/", response_class=HTMLResponse)
    def index():
        return (STATIC / "index.html").read_text()

    @app.get("/tv", response_class=HTMLResponse)
    def tv_page():
        return (STATIC / "tv.html").read_text()

    # ---------- TV API ----------
    @app.get("/api/tv/channels")
    def tv_channels(q: str = "", country: str = "", category: str = "", status: str = "",
                    limit: int = 300, offset: int = 0, all: int = 0):
        return tv.channels(q, country, category, status, limit, offset, include_hidden=bool(all))

    @app.get("/api/tv/home")
    def tv_home():
        return {"favourites": tv.favourites(), "folders": tv.folders(), "facets": tv.facets(),
                "check": tv.check, "importing": tv.importing}

    @app.post("/api/tv/import")
    async def tv_import():
        return await asyncio.to_thread(tv.import_all)

    @app.post("/api/tv/check")
    def tv_check(body: dict = Body(default={})):
        tv.check_channels(body.get("ids"))
        return tv.check

    @app.get("/api/tv/check")
    def tv_check_status():
        return tv.check

    @app.post("/api/tv/remove-broken")
    def tv_remove_broken():
        return {"removed": tv.remove_broken()}

    @app.patch("/api/tv/channels/{cid}")
    def tv_update(cid: str, body: dict = Body(...)):
        tv.update(cid, body)
        return {"ok": True}

    @app.post("/api/tv/channels/{cid}/check")
    async def tv_check_one(cid: str):
        ch = tv.get(cid)
        if not ch:
            raise HTTPException(404)
        status, reason = await asyncio.to_thread(tv.probe, ch)
        tv._x("UPDATE channels SET status=?, reason=?, checked_at=? WHERE id=?", (status, reason, __import__("time").time(), cid))
        return {"status": status, "reason": reason}

    @app.get("/api/tv/channel/{cid}")
    def tv_channel(cid: str):
        ch = tv.get(cid)
        if not ch:
            raise HTTPException(404)
        return tv._public(ch)

    @app.get("/api/tv/play/{cid}")
    def tv_play(cid: str):
        ch = tv.get(cid)
        if not ch:
            raise HTTPException(404)
        return {"direct": ch["url"], "relay": "/api/tv/relay?u=" + __import__("urllib.parse").parse.quote(ch["url"], safe="") + f"&c={cid}",
                "needs_relay": bool(ch.get("referrer") or ch.get("user_agent"))}

    @app.get("/api/tv/relay")
    async def tv_relay(u: str, c: str = ""):
        if not tv.host_allowed(u):
            raise HTTPException(403, "host not allowed")
        ch = tv.get(c) if c else None
        try:
            body, ctype, code = await asyncio.to_thread(tv.relay, u, ch)
        except Exception as e:  # noqa: BLE001
            raise HTTPException(502, type(e).__name__)
        return Response(body, status_code=code, media_type=ctype, headers={"Cache-Control": "no-store"})

    @app.post("/api/tv/folders")
    def tv_folder_new(body: dict = Body(...)):
        fid = tv.folder_create(body.get("name", "Folder"))
        if body.get("ids"):
            tv.folder_add(fid, body["ids"])
        return {"id": fid}

    @app.patch("/api/tv/folders/{fid}")
    def tv_folder_edit(fid: int, body: dict = Body(...)):
        if "name" in body:
            tv.folder_rename(fid, body["name"])
        if body.get("add"):
            tv.folder_add(fid, body["add"])
        if body.get("remove"):
            tv.folder_remove(fid, body["remove"])
        if body.get("order"):
            tv.folder_order(fid, body["order"])
        return {"ok": True}

    @app.delete("/api/tv/folders/{fid}")
    def tv_folder_delete(fid: int):
        tv.folder_delete(fid)
        return {"ok": True}

    @app.post("/api/tv/favourites/order")
    def tv_fav_order(body: dict = Body(...)):
        tv.favourites_order(body.get("ids", []))
        return {"ok": True}

    @app.get("/settings", response_class=HTMLResponse)
    def settings_page():
        return (STATIC / "settings.html").read_text()

    @app.get("/api/secrets")
    def get_secrets():
        """Which secrets are set. Only the camera user name is returned, never a password or token."""
        return {"CAM_USER": os.environ.get("CAM_USER", ""),
                "set": {k: bool(os.environ.get(k)) for k in cfgmod.SECRET_KEYS}}

    @app.put("/api/secrets")
    async def put_secrets(body: dict = Body(...)):
        updates = {k: str(v).strip() for k, v in body.items()
                   if k in cfgmod.SECRET_KEYS and v is not None and str(v).strip() != ""}
        if not updates:
            return {"ok": True, "changed": []}
        if any("\n" in v for v in updates.values()):
            raise HTTPException(400, "Invalid value")
        cfgmod.save_env(mgr.path.parent / ".env", updates)
        await asyncio.to_thread(mgr.reload)  # cameras + Telegram pick up the new values
        return {"ok": True, "changed": sorted(updates)}

    @app.get("/api/status")
    def status():
        return {"info": mgr.info, "cameras": [w.status() for w in mgr.workers.values()]}

    @app.get("/api/config")
    def get_config():
        return {"config": _mask(mgr.get_raw()), "classes": COMMON_CLASSES,
                "env": {k: bool(os.environ.get(k)) for k in
                        ("CAM_USER", "CAM_PASS", "TELEGRAM_BOT_TOKEN", "TELEGRAM_CHAT_ID")}}

    @app.put("/api/config")
    async def put_config(raw: dict = Body(...)):
        old = mgr.get_raw()
        new = _unmask(raw, old)
        # Home/Away is switched on the live page; never let a stale settings tab overwrite it.
        old_mode = ((old.get("alerts") or {}).get("telegram") or {}).get("mode")
        if old_mode:
            new.setdefault("alerts", {}).setdefault("telegram", {})["mode"] = old_mode
        try:
            _validate(new)
        except ValueError as e:
            raise HTTPException(400, str(e))
        try:
            await asyncio.to_thread(mgr.save_raw, new)
        except Exception as e:  # noqa: BLE001
            log.exception("config apply failed, reverting")
            await asyncio.to_thread(mgr.save_raw, old)
            raise HTTPException(400, f"Could not apply settings: {type(e).__name__}: {e}")
        return {"ok": True, "info": mgr.info}

    @app.post("/api/test-camera")
    async def test_camera(body: dict = Body(...)):
        url = str(body.get("url", ""))
        cam_id = body.get("id")
        if MASK in url:  # use the stored URL for masked credentials
            for c in mgr.get_raw().get("cameras", []):
                if c.get("id") == cam_id:
                    url = c.get(body.get("field", "main_url"), url)
        url = cfgmod.expand(url)

        def probe():
            import cv2
            cap = cv2.VideoCapture(url, cv2.CAP_FFMPEG)
            try:
                ok, frame = cap.read() if cap.isOpened() else (False, None)
                return (ok, frame.shape[1], frame.shape[0]) if ok else (False, 0, 0)
            finally:
                cap.release()

        try:
            ok, w, h = await asyncio.wait_for(asyncio.to_thread(probe), timeout=20)
        except asyncio.TimeoutError:
            ok, w, h = False, 0, 0
        return {"ok": ok, "width": w, "height": h}

    @app.get("/api/snapshot/{cam_id}")
    def snapshot(cam_id: str, raw: int = 1, boxes: int = 1, zones: int = 1):
        w = mgr.workers.get(cam_id)
        if not w:
            raise HTTPException(404)
        jpg = w.snapshot() if raw else w.render(bool(boxes), bool(zones))
        if not jpg:
            raise HTTPException(503, "No frame yet")
        return Response(jpg, media_type="image/jpeg")

    @app.post("/api/mode")
    def set_mode(body: dict = Body(...)):
        mode = body.get("mode")
        if mode not in ("home", "away"):
            raise HTTPException(400, "mode must be home or away")
        mgr.set_mode(mode)
        return {"mode": mode}

    @app.get("/api/weather")
    async def get_weather():
        w = (mgr.get_raw().get("weather") or {})
        if not w.get("enabled", True) or w.get("lat") is None:
            return {"configured": False}
        try:
            data = await asyncio.to_thread(weather.get, float(w["lat"]), float(w["lon"]),
                                           w.get("units", "celsius"))
        except Exception as e:  # noqa: BLE001
            raise HTTPException(502, f"Weather unavailable: {type(e).__name__}")
        return {"configured": True, "name": w.get("name", ""), "units": w.get("units", "celsius"),
                "data": data}

    @app.get("/api/network")
    def network():
        return net.snapshot()

    @app.get("/api/markets")
    async def get_markets():
        m = mgr.get_raw().get("markets") or {}
        out = {"crypto": [], "stocks": []}
        try:
            out["crypto"] = await asyncio.to_thread(markets.crypto, m.get("crypto", ["bitcoin", "ethereum"]),
                                                    m.get("currency", "eur"))
        except Exception as e:  # noqa: BLE001
            out["crypto_error"] = type(e).__name__
        out["stocks"] = await asyncio.to_thread(markets.stocks, m.get("stocks", ["AAPL", "NVDA"]))
        return out

    @app.get("/api/geocode")
    async def geocode(q: str):
        if len(q.strip()) < 2:
            return []
        try:
            return await asyncio.to_thread(Weather.search, q.strip())
        except Exception as e:  # noqa: BLE001
            raise HTTPException(502, f"Search failed: {type(e).__name__}")

    @app.get("/api/storage")
    def storage(fresh: int = 0):
        return mgr.storage.usage(fresh=bool(fresh))

    @app.post("/api/storage/cleanup")
    async def storage_cleanup():
        n = await asyncio.to_thread(mgr.storage.enforce)
        return {"deleted": n, "usage": mgr.storage.usage(fresh=True)}

    @app.get("/stream/{cam_id}")
    async def stream(cam_id: str, boxes: int = 1, zones: int = 1, hq: int = 0):
        if cam_id not in mgr.workers:
            raise HTTPException(404)

        async def gen():
            while True:
                w = mgr.workers.get(cam_id)  # survives a settings reload
                jpg = await asyncio.to_thread(w.render, bool(boxes), bool(zones), bool(hq)) if w else None
                if jpg:
                    yield (b"--frame\r\nContent-Type: image/jpeg\r\n\r\n" + jpg + b"\r\n")
                await asyncio.sleep(0.1)

        return StreamingResponse(gen(), media_type="multipart/x-mixed-replace; boundary=frame")

    @app.get("/api/events")
    def events(camera: str | None = None, cls: str | None = None, before: float | None = None,
               since: float | None = None, limit: int = 60):
        return mgr.events.query(camera=camera, cls=cls, since=since, before=before, limit=limit)

    @app.get("/api/stats")
    def stats():
        import datetime as dt
        midnight = dt.datetime.combine(dt.date.today(), dt.time()).timestamp()
        out = mgr.events.stats(midnight)
        out["since"] = max(midnight, mgr.events.counters_reset_ts())
        return out

    @app.get("/api/daily")
    def daily(days: int = 7):
        import datetime as dt
        start = dt.datetime.combine(dt.date.today() - dt.timedelta(days=max(1, min(days, 62)) - 1), dt.time())
        return mgr.events.daily(start.timestamp())

    @app.post("/api/stats/reset")
    def stats_reset():
        mgr.events.reset_counters()
        for w in mgr.workers.values():
            for z in w.zones:
                z.entries.clear()
        return {"ok": True}

    @app.get("/snapshots/{cam_id}/{name}")
    def snapshot_file(cam_id: str, name: str):
        base = mgr.events.snap_dir.resolve()
        f = (base / cam_id / name).resolve()
        if base not in f.parents or not f.exists():
            raise HTTPException(404)
        return FileResponse(f, media_type="image/jpeg")

    @app.get("/api/recordings")
    def recordings():
        out = []
        for f in sorted(mgr.rec_dir.glob("*/*.mp4"), key=lambda p: p.name, reverse=True)[:200]:
            out.append({"camera": f.parent.name, "file": f.name,
                        "size_mb": round(f.stat().st_size / 1e6, 1)})
        return out

    @app.get("/recordings/{cam_id}/{name}")
    def recording(cam_id: str, name: str):
        rec_dir = mgr.rec_dir.resolve()
        f = (rec_dir / cam_id / name).resolve()
        if rec_dir not in f.parents or not f.exists():
            raise HTTPException(404)
        return FileResponse(f, media_type="video/mp4")

    return app
