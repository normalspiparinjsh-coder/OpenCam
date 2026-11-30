"""Telegram snapshot alerts."""
from __future__ import annotations

import logging
import threading
import time

import cv2
import requests

log = logging.getLogger(__name__)


class Telegram:
    def __init__(self, cfg: dict):
        self.token = cfg.get("bot_token") or ""
        self.chat_id = str(cfg.get("chat_id") or "")
        self.enabled = bool(cfg.get("enabled", True) and self.token and self.chat_id)
        self.classes = set(cfg.get("classes", ["person"]))           # Home mode
        self.away_classes = set(cfg.get("away_classes") or [])         # Away mode; empty = everything
        self.mode = cfg.get("mode", "home")
        self.cooldown = float(cfg.get("cooldown_seconds", 60))
        self._last: dict[str, float] = {}
        if cfg.get("enabled", True) and not self.enabled:
            log.info("Telegram alerts off: set TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID in .env")

    def maybe_alert(self, cam_name: str, frame, dets: list[dict]) -> None:
        if not self.enabled:
            return
        if self.mode == "away":
            hits = [d for d in dets if not self.away_classes or d["cls"] in self.away_classes]
        else:
            hits = [d for d in dets if d["cls"] in self.classes]
        if not hits:
            return
        now = time.time()
        if now - self._last.get(cam_name, 0) < self.cooldown:
            return
        self._last[cam_name] = now
        counts: dict[str, int] = {}
        for d in hits:
            counts[d["cls"]] = counts.get(d["cls"], 0) + 1
        caption = ("[Away] " if self.mode == "away" else "") + f"{cam_name}: " + ", ".join(f"{v} {k}" for k, v in counts.items()) + \
                  time.strftime(" at %H:%M:%S")
        ok, jpg = cv2.imencode(".jpg", frame, [cv2.IMWRITE_JPEG_QUALITY, 85])
        if ok:
            threading.Thread(target=self.send_photo, args=(jpg.tobytes(), caption),
                             daemon=True).start()

    def send_photo(self, jpg: bytes, caption: str) -> bool:
        try:
            r = requests.post(f"https://api.telegram.org/bot{self.token}/sendPhoto",
                              data={"chat_id": self.chat_id, "caption": caption},
                              files={"photo": ("snap.jpg", jpg, "image/jpeg")}, timeout=15)
            if not r.ok:
                log.warning("Telegram send failed: HTTP %s", r.status_code)
            return r.ok
        except requests.RequestException as e:
            log.warning("Telegram send failed: %s", type(e).__name__)
            return False
