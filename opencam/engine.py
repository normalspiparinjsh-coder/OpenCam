"""Per-camera pipeline: stream -> detect -> zones -> record/alert -> annotated frame."""
from __future__ import annotations

import logging
import threading
import time

import cv2

from .camera import Stream
from .config import Camera, Config
from .detector import Detector
from .notifier import Telegram
from .recorder import Recorder
from .zones import ZoneCounter

log = logging.getLogger(__name__)

COLORS = {"person": (30, 94, 255), "car": (255, 180, 0), "truck": (255, 180, 0),
          "cat": (120, 220, 120), "dog": (120, 220, 120)}


class CameraWorker:
    def __init__(self, cam: Camera, cfg: Config, backend: str, telegram: Telegram,
                 events=None):
        self.cam = cam
        self.events = events
        self._seen_ids: set = set()
        self._last_event: dict[str, float] = {}
        self.stream = Stream(cam.id, cam.sub_url)
        self.detector = Detector(cfg.detection, cfg.root / "models", backend)
        self.zones = [ZoneCounter(z) for z in cam.zones]
        rec = cfg.recording
        self.rec_classes = set(rec.get("trigger_classes", ["person"]))
        self.recorder = (Recorder(cam.id, cam.main_url, cfg.root / rec.get("dir", "recordings"),
                                  int(rec.get("clip_seconds", 30)), int(rec.get("cooldown_seconds", 10)))
                         if rec.get("enabled", True) and cam.record else None)
        self.telegram = telegram
        self.interval = 1.0 / float(cfg.detection.get("fps", 4))
        self.dets: list[dict] = []
        self.infer_ms = 0.0
        self._stop = threading.Event()
        self._thread = threading.Thread(target=self._run, name=f"work-{cam.id}", daemon=True)

    def start(self):
        self.stream.start()
        self._thread.start()
        return self

    def stop(self):
        self._stop.set()
        self.stream.stop()
        if self.recorder:
            self.recorder.stop()

    def status(self) -> dict:
        counts: dict[str, int] = {}
        for d in self.dets:
            counts[d["cls"]] = counts.get(d["cls"], 0) + 1
        return {"id": self.cam.id, "name": self.cam.name, "online": self.stream.connected,
                "recording": bool(self.recorder and self.recorder.recording),
                "objects": counts, "zones": [z.summary() for z in self.zones],
                "infer_ms": round(self.infer_ms)}

    def _run(self):
        last_ts = 0.0
        while not self._stop.is_set():
            t0 = time.time()
            frame, ts = self.stream.latest()
            if frame is None or ts == last_ts:
                time.sleep(0.05)
                continue
            last_ts = ts
            try:
                dets = self.detector.detect(frame)
                if self.cam.classes:
                    dets = [d for d in dets if d["cls"] in self.cam.classes]
            except Exception:  # noqa: BLE001
                log.exception("[%s] detection error", self.cam.id)
                dets = []
            self.infer_ms = (time.time() - t0) * 1000
            self.dets = dets
            h, w = frame.shape[:2]
            for z in self.zones:
                z.update(dets, w, h)
            if self.recorder:
                if any(d["cls"] in self.rec_classes for d in dets):
                    self.recorder.trigger()
                self.recorder.tick()
            img = self._annotate(frame.copy(), dets)
            if self.cam.alert:
                self.telegram.maybe_alert(self.cam.name, img, dets)
            if self.events is not None:
                self._log_events(dets, img, w, h)
            time.sleep(max(0.0, self.interval - (time.time() - t0)))

    def _log_events(self, dets, img, w, h):
        """One event per newly-seen tracked object, de-duplicated per class for 10 s."""
        now = time.time()
        for d in dets:
            tid = d["track_id"]
            if tid is None or tid in self._seen_ids:
                continue
            self._seen_ids.add(tid)
            if now - self._last_event.get(d["cls"], 0) < 10:
                continue
            self._last_event[d["cls"]] = now
            x1, y1, x2, y2 = d["box"]
            zones = [z.zone.name for z in self.zones if z.contains((x1 + x2) / 2 / w, y2 / h)]
            rec = None
            if self.recorder and self.recorder.recording and self.recorder.current_file:
                rec = f"{self.cam.id}/{self.recorder.current_file.name}"
            try:
                self.events.add(self.cam.id, d["cls"], d["conf"], zones, img, rec)
            except Exception:  # noqa: BLE001
                log.exception("[%s] could not log event", self.cam.id)
        if len(self._seen_ids) > 10000:
            self._seen_ids.clear()

    def snapshot(self) -> bytes | None:
        """Latest live frame without overlays (used by the zone editor)."""
        frame, _ = self.stream.latest()
        if frame is None:
            return None
        ok, buf = cv2.imencode(".jpg", frame, [cv2.IMWRITE_JPEG_QUALITY, 85])
        return buf.tobytes() if ok else None

    def render(self) -> bytes | None:
        """Latest live frame with the most recent detections drawn on it."""
        frame, _ = self.stream.latest()
        if frame is None:
            return None
        ok, buf = cv2.imencode(".jpg", self._annotate(frame.copy(), self.dets),
                               [cv2.IMWRITE_JPEG_QUALITY, 75])
        return buf.tobytes() if ok else None

    def _annotate(self, img, dets):
        for z in self.zones:
            z.draw(img)
        for d in dets:
            x1, y1, x2, y2 = map(int, d["box"])
            c = COLORS.get(d["cls"], (200, 200, 200))
            cv2.rectangle(img, (x1, y1), (x2, y2), c, 2)
            cv2.putText(img, f'{d["cls"]} {d["conf"]:.2f}', (x1, max(12, y1 - 4)),
                        cv2.FONT_HERSHEY_SIMPLEX, 0.45, c, 1, cv2.LINE_AA)
        if self.recorder and self.recorder.recording:
            cv2.circle(img, (img.shape[1] - 16, 16), 7, (0, 0, 255), -1)
        return img
