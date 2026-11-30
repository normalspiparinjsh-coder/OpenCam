"""Owns the running camera workers and rebuilds them when the config changes."""
from __future__ import annotations

import logging
import threading
from pathlib import Path

from . import config as cfgmod
from .detector import pick_backend
from .engine import CameraWorker
from .events import EventStore
from .objects import ObjectMemory
from .storage import Storage
from .notifier import Telegram

log = logging.getLogger(__name__)


class Manager:
    def __init__(self, config_path: str | Path):
        self.path = Path(config_path).resolve()
        self.workers: dict[str, CameraWorker] = {}
        self.info: dict = {}
        self._lock = threading.Lock()
        self.cfg: cfgmod.Config | None = None
        self.events = EventStore(self.path.parent)
        self.memories: dict[str, ObjectMemory] = {}  # survives settings reloads

    @property
    def rec_dir(self) -> Path:
        return self.cfg.root / self.cfg.recording.get("dir", "recordings")

    def start(self) -> None:
        with self._lock:
            self.cfg = cfgmod.load(self.path)
            backend = pick_backend(self.cfg.detection.get("backend", "auto"))
            tg = Telegram(self.cfg.alerts.get("telegram", {}))
            self.telegram = tg
            for c in self.cfg.cameras:
                self.memories.setdefault(c.id, ObjectMemory()).configure(self.cfg.raw_stationary)
            self.workers = {c.id: CameraWorker(c, self.cfg, backend, tg, self.events,
                                               self.memories[c.id]).start()
                            for c in self.cfg.cameras if c.enabled}
            used = next(iter(self.workers.values())).detector.backend if self.workers else backend
            self.info = {"backend": used, "model": self.cfg.detection.get("model", "yolo11n"),
                         "telegram": tg.enabled, "mode": tg.mode}
            log.info("running %d camera(s), backend %s", len(self.workers), used)

    def start_services(self) -> None:
        self.storage = Storage(self)

    def stop(self) -> None:
        with self._lock:
            for w in self.workers.values():
                w.stop()
            self.workers = {}

    def reload(self) -> None:
        self.stop()
        self.start()

    def set_mode(self, mode: str) -> None:
        """Switch Home/Away instantly (no camera restart) and persist it."""
        raw = self.get_raw()
        raw.setdefault("alerts", {}).setdefault("telegram", {})["mode"] = mode
        cfgmod.save_raw(self.path, raw)
        self.telegram.mode = mode
        self.info["mode"] = mode

    def get_raw(self) -> dict:
        return cfgmod.load_raw(self.path)

    def save_raw(self, raw: dict) -> None:
        cfgmod.save_raw(self.path, raw)
        self.reload()
