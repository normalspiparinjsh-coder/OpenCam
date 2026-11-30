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
from .objects import ObjectMemory
from .recorder import Recorder
from .zones import ZoneCounter

log = logging.getLogger(__name__)

COLORS = {"person": (30, 94, 255), "car": (255, 180, 0), "truck": (255, 180, 0),
          "cat": (120, 220, 120), "dog": (120, 220, 120)}


class CameraWorker:
    def __init__(self, cam: Camera, cfg: Config, backend: str, telegram: Telegram,
                 events=None, memory: ObjectMemory | None = None):
        self.cam = cam
        self.events = events
        self.memory = memory or ObjectMemory(cfg.raw_stationary)
        self._last_event: dict[str, float] = {}
        self.stream = Stream(cam.id, cam.sub_url)
        self.hq: Stream | None = None      # full-res main stream, only while someone watches it
        self._hq_used = 0.0
        self._hq_lock = threading.Lock()
        self.det_size = (0, 0)             # (w, h) of the frames detections refer to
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
        self._stop_hq()
        if self.recorder:
            self.recorder.stop()

    def status(self) -> dict:
        counts: dict[str, int] = {}
        still = 0
        for d in self.dets:
            counts[d["cls"]] = counts.get(d["cls"], 0) + 1
            still += bool(d.get("static"))
        return {"id": self.cam.id, "name": self.cam.name, "online": self.stream.live,
                "recording": bool(self.recorder and self.recorder.recording),
                "objects": counts, "still": still, "zones": [z.summary() for z in self.zones],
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
            self.det_size = (frame.shape[1], frame.shape[0])
            if self.hq and time.time() - self._hq_used > 20:
                self._stop_hq()  # nobody is watching HD any more
            try:
                dets = self.detector.detect(frame)
                if self.cam.classes:
                    dets = [d for d in dets if d["cls"] in self.cam.classes]
            except Exception:  # noqa: BLE001
                log.exception("[%s] detection error", self.cam.id)
                dets = []
            self.infer_ms = (time.time() - t0) * 1000
            self.memory.update(dets)
            active = [d for d in dets if not d["static"]]  # parked/still objects don't trigger
            self.dets = dets
            h, w = frame.shape[:2]
            for z in self.zones:
                z.update(dets, w, h)
            if self.recorder:
                if any(d["cls"] in self.rec_classes for d in active):
                    self.recorder.trigger()
                self.recorder.tick()
            img = self._annotate(frame.copy(), dets)
            if self.cam.alert:
                self.telegram.maybe_alert(self.cam.name, img, active)
            if self.events is not None:
                self._log_events(dets, img, w, h)
            time.sleep(max(0.0, self.interval - (time.time() - t0)))

    def _log_events(self, dets, img, w, h):
        """One event per new object (or a parked one that starts moving), max 1 per class per 10 s."""
        now = time.time()
        for d in dets:
            if d["static"] or not d.get("new"):
                continue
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

    def snapshot(self) -> bytes | None:
        """Latest live frame without overlays (used by the zone editor)."""
        frame, _ = self.stream.latest()
        if frame is None:
            return None
        ok, buf = cv2.imencode(".jpg", frame, [cv2.IMWRITE_JPEG_QUALITY, 85])
        return buf.tobytes() if ok else None

    def _stop_hq(self):
        with self._hq_lock:
            if self.hq:
                self.hq.stop()
                self.hq = None

    def _hq_frame(self):
        """Latest full-res frame, starting the main stream on first use."""
        self._hq_used = time.time()
        with self._hq_lock:
            if self.hq is None:
                self.hq = Stream(self.cam.id + "-hd", self.cam.main_url).start()
            frame, ts = self.hq.latest()
        if frame is None or time.time() - ts > 5:
            return None
        if frame.shape[1] > 1920:  # cap at 1080p-ish for the browser
            f = 1920 / frame.shape[1]
            frame = cv2.resize(frame, (1920, int(frame.shape[0] * f)), interpolation=cv2.INTER_AREA)
        return frame

    def render(self, boxes: bool = True, zones: bool = True, hq: bool = False) -> bytes | None:
        """Latest live frame (sub stream, or main stream when hq), with optional overlays."""
        frame = self._hq_frame() if hq else None
        quality = 82 if frame is not None else 75
        if frame is None:
            frame, _ = self.stream.latest()
            if frame is None:
                return None
        img = self._annotate(frame.copy(), self.dets, boxes, zones) if (boxes or zones) else frame
        ok, buf = cv2.imencode(".jpg", img,
                               [cv2.IMWRITE_JPEG_QUALITY, quality])
        return buf.tobytes() if ok else None

    def _annotate(self, img, dets, boxes: bool = True, zones: bool = True):
        if zones:
            for z in self.zones:
                z.draw(img)
        dw, dh = self.det_size
        sx = img.shape[1] / dw if dw else 1.0   # detections were made on the sub stream
        sy = img.shape[0] / dh if dh else 1.0
        lw = max(1, round(sx))
        for d in dets if boxes else []:
            bx = d["box"]
            x1, y1, x2, y2 = int(bx[0] * sx), int(bx[1] * sy), int(bx[2] * sx), int(bx[3] * sy)
            if d.get("static"):  # parked / not moving: thin grey box
                c, label, th = (150, 150, 150), f'{d["cls"]} (still)', 1
            else:
                c, label, th = COLORS.get(d["cls"], (200, 200, 200)), f'{d["cls"]} {d["conf"]:.2f}', 2
            cv2.rectangle(img, (x1, y1), (x2, y2), c, th * lw)
            cv2.putText(img, label, (x1, max(12 * lw, y1 - 4 * lw)),
                        cv2.FONT_HERSHEY_SIMPLEX, 0.45 * lw, c, lw, cv2.LINE_AA)
        if self.recorder and self.recorder.recording:
            cv2.circle(img, (img.shape[1] - 16, 16), 7, (0, 0, 255), -1)
        return img
