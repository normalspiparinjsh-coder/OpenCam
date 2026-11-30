"""YOLO inference directly on OpenVINO: no PyTorch, no Ultralytics at runtime.

Used by the packaged app (small, fast to start) and whenever an exported OpenVINO model is
present. Input: BGR frame. Output: the same detection dicts as Detector.detect().
"""
from __future__ import annotations

from pathlib import Path

import cv2
import numpy as np
import yaml


class OVDetector:
    def __init__(self, model_dir: Path, conf: float = 0.45, classes: list[str] | None = None,
                 imgsz: int = 640, iou: float = 0.5):
        import openvino as ov
        xml = next(model_dir.glob("*.xml"))
        meta = yaml.safe_load((model_dir / "metadata.yaml").read_text())
        self.names = {int(k): v for k, v in meta["names"].items()}
        self.imgsz = int((meta.get("imgsz") or [imgsz])[0])
        core = ov.Core()
        self.model = core.compile_model(str(xml), "CPU", {"PERFORMANCE_HINT": "LATENCY"})
        self.conf, self.iou = conf, iou
        wanted = set(classes or self.names.values())
        self.class_ids = np.array([i for i, n in self.names.items() if n in wanted])
        self.backend = "openvino"

    def _letterbox(self, img):
        h, w = img.shape[:2]
        s = self.imgsz / max(h, w)
        nh, nw = round(h * s), round(w * s)
        canvas = np.full((self.imgsz, self.imgsz, 3), 114, np.uint8)
        top, left = (self.imgsz - nh) // 2, (self.imgsz - nw) // 2
        canvas[top:top + nh, left:left + nw] = cv2.resize(img, (nw, nh), interpolation=cv2.INTER_LINEAR)
        return canvas, s, left, top

    def detect(self, frame) -> list[dict]:
        img, s, dx, dy = self._letterbox(frame)
        x = img[:, :, ::-1].transpose(2, 0, 1)[None].astype(np.float32) / 255.0  # BGR->RGB, NCHW
        out = self.model(x)[0][0]  # (84, N): 4 box (cx, cy, w, h) + 80 class scores
        scores = out[4:]
        cls = scores.argmax(0)
        conf = scores[cls, np.arange(scores.shape[1])]
        keep = (conf >= self.conf) & np.isin(cls, self.class_ids)
        if not keep.any():
            return []
        b, cls, conf = out[:4, keep].T, cls[keep], conf[keep]
        x1 = (b[:, 0] - b[:, 2] / 2 - dx) / s
        y1 = (b[:, 1] - b[:, 3] / 2 - dy) / s
        w, h = b[:, 2] / s, b[:, 3] / s
        H, W = frame.shape[:2]
        dets = []
        # class-aware NMS
        for c in np.unique(cls):
            m = np.where(cls == c)[0]
            idx = cv2.dnn.NMSBoxes(np.stack([x1[m], y1[m], w[m], h[m]], 1).tolist(), conf[m].tolist(),
                                   self.conf, self.iou)
            for i in np.array(idx).flatten():
                j = m[i]
                dets.append({"cls": self.names[int(c)], "conf": round(float(conf[j]), 2), "track_id": None,
                             "box": [float(max(0, x1[j])), float(max(0, y1[j])),
                                     float(min(W, x1[j] + w[j])), float(min(H, y1[j] + h[j]))]})
        return dets
