"""Stable object identities + stationary suppression.

The YOLO tracker loses and re-assigns IDs on objects that sit still (a parked car
flickers in and out of detection), so every flicker looked like a "new" object and
re-triggered events, recordings and alerts. This module keeps its own memory of
objects, matched by box overlap, that survives detection gaps and app reloads:

- A newly seen object is *still* until it actually moves (so a parked car that flickers
  in and out of detection never triggers anything).
- An object that hasn't moved for `seconds` becomes still again: it is shown and
  counted as present, but triggers no recordings, alerts, events or entries.
- If a still object moves (the car drives off), it becomes active again.
- Objects not seen for `forget_seconds` are forgotten (the car has left).
"""
from __future__ import annotations

import itertools
import time

GROUPS = {"car": "vehicle", "truck": "vehicle", "bus": "vehicle", "train": "vehicle",
          "motorcycle": "vehicle", "boat": "vehicle", "cat": "pet", "dog": "pet"}
_ids = itertools.count(1)


def iou(a, b) -> float:
    ix1, iy1, ix2, iy2 = max(a[0], b[0]), max(a[1], b[1]), min(a[2], b[2]), min(a[3], b[3])
    inter = max(0.0, ix2 - ix1) * max(0.0, iy2 - iy1)
    if inter <= 0:
        return 0.0
    ua = (a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - inter
    return inter / ua if ua > 0 else 0.0


class Obj:
    __slots__ = ("id", "group", "cls", "box", "anchor", "anchor_ts", "first_seen", "last_seen",
                 "static", "preexisting")

    def __init__(self, cls, box, now, static):
        self.id = next(_ids)
        self.group = GROUPS.get(cls, cls)
        self.cls = cls
        self.box = box
        self.anchor = box
        self.anchor_ts = now
        self.first_seen = now
        self.last_seen = now
        self.static = static


class ObjectMemory:
    def __init__(self, cfg: dict | None = None):
        self.objs: list[Obj] = []
        self.configure(cfg or {})

    def configure(self, cfg: dict) -> None:
        self.enabled = bool(cfg.get("enabled", True))
        self.seconds = float(cfg.get("seconds", 20))
        self.forget = float(cfg.get("forget_seconds", 60))
        self.move_iou = float(cfg.get("move_iou", 0.6))  # below this overlap = it moved
        self.classes = set(cfg.get("classes") or [])  # empty = all classes

    def update(self, dets: list[dict]) -> None:
        """Annotate each det in place with obj_id, static (bool) and new (bool).

        An object only becomes *active* once it has actually moved away from where it
        was first seen. Detection flicker on a parked car therefore never triggers
        anything, while a person or car arriving moves within a frame or two.
        `new` is True on the frame an object becomes active (event-worthy).
        """
        now = time.time()
        free = list(self.objs)
        for d in sorted(dets, key=lambda d: -d["conf"]):
            group = GROUPS.get(d["cls"], d["cls"])
            best, best_iou = None, 0.2
            for o in free:
                if o.group != group:
                    continue
                v = iou(o.box, d["box"])
                if v > best_iou:
                    best, best_iou = o, v
            d["new"] = False
            if best is None:
                o = Obj(d["cls"], d["box"], now, static=True)
                self.objs.append(o)
                if not self._applies(o.cls):  # suppression off for this class
                    o.static = False
                    d["new"] = True
            else:
                o = best
                free.remove(o)
                o.box, o.last_seen, o.cls = d["box"], now, d["cls"]
                if iou(o.anchor, d["box"]) < self.move_iou:  # moved
                    if o.static:
                        d["new"] = True
                    o.anchor, o.anchor_ts = d["box"], now
                    o.static = False
                elif not o.static and self._applies(o.cls) and now - o.anchor_ts >= self.seconds:
                    o.static = True
            d["obj_id"] = o.id
            d["static"] = bool(o.static and self._applies(o.cls))
        self.objs = [o for o in self.objs if now - o.last_seen < self.forget]

    def _applies(self, cls: str) -> bool:
        return self.enabled and (not self.classes or cls in self.classes)
