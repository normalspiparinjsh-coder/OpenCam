"""Disk usage + retention: delete oldest recordings/snapshots beyond limits."""
from __future__ import annotations

import logging
import shutil
import threading
import time
from pathlib import Path

log = logging.getLogger(__name__)


def _files(d: Path, pattern: str) -> list[Path]:
    return [f for f in d.glob(pattern) if f.is_file()] if d.exists() else []


def _size(files) -> int:
    total = 0
    for f in files:
        try:
            total += f.stat().st_size
        except FileNotFoundError:
            pass
    return total


class Storage:
    def __init__(self, mgr):
        self.mgr = mgr
        self._cache: tuple[float, dict] = (0.0, {})
        self._stop = threading.Event()
        threading.Thread(target=self._loop, name="storage", daemon=True).start()

    @property
    def limits(self) -> tuple[float, float]:
        s = self.mgr.cfg.storage if self.mgr.cfg else {}
        return float(s.get("max_gb", 50) or 0), float(s.get("max_days", 14) or 0)

    def usage(self, fresh: bool = False) -> dict:
        ts, cached = self._cache
        if not fresh and time.time() - ts < 30:
            return cached
        rec = _files(self.mgr.rec_dir, "*/*.mp4")
        snap = _files(self.mgr.events.snap_dir, "*/*.jpg")
        root = self.mgr.cfg.root
        disk = shutil.disk_usage(root)
        max_gb, max_days = self.limits
        out = {
            "recordings_bytes": _size(rec), "recordings_count": len(rec),
            "snapshots_bytes": _size(snap), "snapshots_count": len(snap),
            "disk_free_bytes": disk.free, "disk_total_bytes": disk.total,
            "max_gb": max_gb, "max_days": max_days,
        }
        out["used_bytes"] = out["recordings_bytes"] + out["snapshots_bytes"]
        self._cache = (time.time(), out)
        return out

    def enforce(self) -> int:
        """Apply retention. Returns number of files deleted."""
        max_gb, max_days = self.limits
        files = _files(self.mgr.rec_dir, "*/*.mp4") + _files(self.mgr.events.snap_dir, "*/*.jpg")
        recording_now = {w.recorder.current_file for w in self.mgr.workers.values()
                         if w.recorder and w.recorder.recording}
        files = [f for f in files if f not in recording_now]
        files.sort(key=lambda f: f.stat().st_mtime)  # oldest first
        deleted = 0
        now = time.time()
        if max_days > 0:
            cutoff = now - max_days * 86400
            for f in [f for f in files if f.stat().st_mtime < cutoff]:
                f.unlink(missing_ok=True)
                files.remove(f)
                deleted += 1
            self.mgr.events.delete_before(cutoff)
        if max_gb > 0:
            limit = max_gb * 1e9
            total = _size(files)
            while files and total > limit:
                f = files.pop(0)
                total -= f.stat().st_size
                f.unlink(missing_ok=True)
                if f.suffix == ".jpg":
                    self.mgr.events.forget_snapshot(f"{f.parent.name}/{f.name}")
                deleted += 1
        if deleted:
            log.info("storage: removed %d old file(s)", deleted)
            self.usage(fresh=True)
        return deleted

    def _loop(self):
        while not self._stop.wait(60 if not self._cache[0] else 600):
            try:
                self.enforce()
            except Exception:  # noqa: BLE001
                log.exception("storage cleanup failed")

    def stop(self):
        self._stop.set()
