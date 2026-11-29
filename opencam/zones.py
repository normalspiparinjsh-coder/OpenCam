"""Polygon zones with live occupancy and unique-entry counters."""
from __future__ import annotations

import numpy as np
import cv2

from .config import Zone


class ZoneCounter:
    def __init__(self, zone: Zone):
        self.zone = zone
        self.pts = np.array(zone.points, dtype=np.float32)
        self.current: dict[str, int] = {}
        self.entries: dict[str, int] = {}
        self._counted: set = set()  # track ids already counted as an entry

    def contains(self, x: float, y: float) -> bool:
        return cv2.pointPolygonTest(self.pts, (float(x), float(y)), False) >= 0

    def update(self, dets: list[dict], w: int, h: int) -> None:
        current: dict[str, int] = {}
        for d in dets:
            if self.zone.classes and d["cls"] not in self.zone.classes:
                continue
            x1, y1, x2, y2 = d["box"]
            # Anchor on bottom-centre: where the object touches the ground.
            if not self.contains((x1 + x2) / 2 / w, y2 / h):
                continue
            current[d["cls"]] = current.get(d["cls"], 0) + 1
            tid = d.get("obj_id", d.get("track_id"))
            # Still / parked objects are present but never count as a new entry.
            if tid is not None and not d.get("static") and tid not in self._counted:
                self._counted.add(tid)
                self.entries[d["cls"]] = self.entries.get(d["cls"], 0) + 1
        if len(self._counted) > 5000:
            self._counted = set(list(self._counted)[-1000:])
        self.current = current

    def draw(self, img) -> None:
        h, w = img.shape[:2]
        poly = (self.pts * [w, h]).astype(np.int32)
        overlay = img.copy()
        cv2.fillPoly(overlay, [poly], (30, 94, 255))
        cv2.addWeighted(overlay, 0.15, img, 0.85, 0, img)
        cv2.polylines(img, [poly], True, (30, 94, 255), 2)
        label = self.zone.name + " " + " ".join(f"{k}:{v}" for k, v in self.current.items())
        x, y = poly[0]
        cv2.putText(img, label, (int(x) + 4, int(y) + 18), cv2.FONT_HERSHEY_SIMPLEX, 0.5,
                    (255, 255, 255), 1, cv2.LINE_AA)

    def summary(self) -> dict:
        return {"name": self.zone.name, "current": self.current, "entries": self.entries}
