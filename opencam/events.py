"""Event log (SQLite) with snapshots: one event per newly-seen object."""
from __future__ import annotations

import sqlite3
import threading
import time
from datetime import datetime
from pathlib import Path

import cv2

SCHEMA = """
CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts REAL NOT NULL,
  camera TEXT NOT NULL,
  cls TEXT NOT NULL,
  conf REAL,
  zones TEXT,
  snapshot TEXT,
  recording TEXT
);
CREATE INDEX IF NOT EXISTS idx_events_ts ON events(ts);
CREATE INDEX IF NOT EXISTS idx_events_cam ON events(camera, ts);
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);
"""


class EventStore:
    def __init__(self, root: Path):
        self.root = root
        self.snap_dir = root / "snapshots"
        self.db_path = root / "events.db"
        self._lock = threading.Lock()
        self.db = sqlite3.connect(self.db_path, check_same_thread=False)
        self.db.row_factory = sqlite3.Row
        self.db.executescript(SCHEMA)

    def add(self, camera: str, cls: str, conf: float, zones: list[str], frame,
            recording: str | None) -> int:
        ts = time.time()
        d = self.snap_dir / camera
        d.mkdir(parents=True, exist_ok=True)
        name = datetime.fromtimestamp(ts).strftime("%Y%m%d-%H%M%S-%f")[:-3] + f"-{cls}.jpg"
        cv2.imwrite(str(d / name), frame, [cv2.IMWRITE_JPEG_QUALITY, 80])
        with self._lock:
            cur = self.db.execute(
                "INSERT INTO events (ts, camera, cls, conf, zones, snapshot, recording) VALUES (?,?,?,?,?,?,?)",
                (ts, camera, cls, conf, ",".join(zones), f"{camera}/{name}", recording))
            self.db.commit()
            return cur.lastrowid

    def delete_before(self, cutoff: float) -> None:
        with self._lock:
            self.db.execute("DELETE FROM events WHERE ts<?", (cutoff,))
            self.db.commit()

    def forget_snapshot(self, rel: str) -> None:
        with self._lock:
            self.db.execute("DELETE FROM events WHERE snapshot=?", (rel,))
            self.db.commit()

    def query(self, camera: str | None = None, cls: str | None = None, since: float | None = None,
              before: float | None = None, limit: int = 100) -> list[dict]:
        sql, args = "SELECT * FROM events WHERE 1=1", []
        if camera:
            sql += " AND camera=?"; args.append(camera)
        if cls:
            sql += " AND cls=?"; args.append(cls)
        if since:
            sql += " AND ts>=?"; args.append(since)
        if before:
            sql += " AND ts<?"; args.append(before)
        sql += " ORDER BY ts DESC LIMIT ?"; args.append(min(limit, 500))
        with self._lock:
            return [dict(r) for r in self.db.execute(sql, args)]

    def reset_counters(self) -> float:
        """Counters start from now. Events, snapshots and recordings are kept."""
        ts = time.time()
        with self._lock:
            self.db.execute("INSERT OR REPLACE INTO meta (key, value) VALUES ('counters_reset', ?)", (str(ts),))
            self.db.commit()
        return ts

    def counters_reset_ts(self) -> float:
        with self._lock:
            r = self.db.execute("SELECT value FROM meta WHERE key='counters_reset'").fetchone()
        return float(r[0]) if r else 0.0

    def daily(self, since: float) -> dict:
        """{'YYYY-MM-DD': {cls: n}} in local time, since `since`."""
        with self._lock:
            rows = self.db.execute(
                "SELECT date(ts, 'unixepoch', 'localtime') d, cls, COUNT(*) n FROM events WHERE ts>=? GROUP BY d, cls",
                (since,)).fetchall()
        out: dict = {}
        for r in rows:
            out.setdefault(r["d"], {})[r["cls"]] = r["n"]
        return out

    def stats(self, since: float) -> dict:
        """Counts per camera/class and per hour since `since` (or the last counter reset)."""
        since = max(since, self.counters_reset_ts())
        with self._lock:
            rows = self.db.execute(
                "SELECT camera, cls, COUNT(*) n FROM events WHERE ts>=? GROUP BY camera, cls",
                (since,)).fetchall()
            hours = self.db.execute(
                "SELECT CAST(strftime('%H', ts, 'unixepoch', 'localtime') AS INTEGER) h, cls, COUNT(*) n "
                "FROM events WHERE ts>=? GROUP BY h, cls", (since,)).fetchall()
        by_cam: dict = {}
        for r in rows:
            by_cam.setdefault(r["camera"], {})[r["cls"]] = r["n"]
        hourly: dict = {}
        for r in hours:
            hourly.setdefault(r["cls"], [0] * 24)[r["h"]] = r["n"]
        return {"by_camera": by_cam, "hourly": hourly}
