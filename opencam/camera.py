"""Threaded RTSP reader that always holds the latest frame and reconnects."""
from __future__ import annotations

import logging
import os
import threading
import time

os.environ.setdefault("OPENCV_FFMPEG_CAPTURE_OPTIONS", "rtsp_transport;tcp")
import cv2  # noqa: E402

from .config import mask_url  # noqa: E402

log = logging.getLogger(__name__)


class Stream:
    def __init__(self, cam_id: str, url: str):
        self.cam_id = cam_id
        self.url = url
        self.frame = None
        self.frame_ts = 0.0
        self.connected = False
        self._lock = threading.Lock()
        self._stop = threading.Event()
        self._thread = threading.Thread(target=self._run, name=f"cam-{cam_id}", daemon=True)

    def start(self):
        self._thread.start()
        return self

    def stop(self):
        self._stop.set()

    @property
    def live(self) -> bool:
        """Connected and delivering frames right now."""
        return self.connected and time.time() - self.frame_ts < 10

    def latest(self):
        with self._lock:
            return self.frame, self.frame_ts

    def _run(self):
        backoff = 1
        while not self._stop.is_set():
            # Short timeouts so a dead stream (e.g. after the Mac wakes from sleep)
            # is noticed in seconds instead of OpenCV's default 30 s per read.
            cap = cv2.VideoCapture(self.url, cv2.CAP_FFMPEG, [
                cv2.CAP_PROP_OPEN_TIMEOUT_MSEC, 10000,
                cv2.CAP_PROP_READ_TIMEOUT_MSEC, 5000,
            ])
            cap.set(cv2.CAP_PROP_BUFFERSIZE, 1)
            if not cap.isOpened():
                log.warning("[%s] cannot open %s, retry in %ss", self.cam_id, mask_url(self.url), backoff)
                self.connected = False
                time.sleep(backoff)
                backoff = min(backoff * 2, 30)
                continue
            log.info("[%s] connected %s", self.cam_id, mask_url(self.url))
            self.connected = True
            backoff = 1
            last_ok = time.time()
            while not self._stop.is_set():
                ok, frame = cap.read()
                if not ok:
                    # No good frame for 8 s (sleep/wake, Wi-Fi drop, camera reboot): reconnect.
                    if time.time() - last_ok > 8:
                        log.warning("[%s] stream lost, reconnecting", self.cam_id)
                        break
                    time.sleep(0.04)
                    continue
                last_ok = time.time()
                with self._lock:
                    self.frame = frame
                    self.frame_ts = time.time()
            cap.release()
            self.connected = False
