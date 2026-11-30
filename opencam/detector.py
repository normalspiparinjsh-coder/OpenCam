"""YOLO detector with hardware-aware backend selection.

Intel Mac  -> OpenVINO export (fallback: PyTorch CPU)
Apple Mx   -> CoreML export   (fallback: PyTorch MPS, then CPU)
"""
from __future__ import annotations

import logging
import platform
from pathlib import Path

log = logging.getLogger(__name__)


def pick_backend(requested: str = "auto") -> str:
    import sys
    if getattr(sys, "frozen", False):
        return "openvino"  # the packaged app ships OpenVINO only (no PyTorch)
    if requested != "auto":
        return requested
    if platform.system() == "Darwin" and platform.machine() == "arm64":
        return "coreml"
    try:
        import openvino  # noqa: F401
        return "openvino"
    except Exception:
        return "cpu"


def _export(model_name: str, fmt: str, models_dir: Path, imgsz: int) -> str:
    from ultralytics import YOLO

    suffix = {"openvino": "_openvino_model", "coreml": ".mlpackage"}[fmt]
    target = models_dir / f"{model_name}{suffix}"
    if target.exists():
        return str(target)
    pt = YOLO(str(models_dir / f"{model_name}.pt"))
    out = pt.export(format=fmt, imgsz=imgsz)
    Path(out).rename(target)
    return str(target)


def load_model(model_name: str, backend: str, models_dir: Path, imgsz: int):
    """Return (YOLO model, device string, backend actually used)."""
    from ultralytics import YOLO

    models_dir.mkdir(parents=True, exist_ok=True)
    pt_path = models_dir / f"{model_name}.pt"
    if not pt_path.exists():
        # Ultralytics downloads the weights into CWD; move them into models/.
        YOLO(f"{model_name}.pt")
        Path(f"{model_name}.pt").rename(pt_path)

    if backend in ("openvino", "coreml"):
        try:
            path = _export(model_name, backend, models_dir, imgsz)
            return YOLO(path, task="detect"), None, backend
        except Exception as e:  # noqa: BLE001
            log.warning("%s export failed (%s), falling back", backend, e)
            backend = "mps" if backend == "coreml" else "cpu"
    if backend == "mps":
        import torch
        if not torch.backends.mps.is_available():
            backend = "cpu"
    return YOLO(str(pt_path)), backend, backend


class Detector:
    """One instance per camera (tracker state is per model)."""

    def __init__(self, cfg: dict, models_dir: Path, backend: str):
        self.conf = float(cfg.get("confidence", 0.45))
        self.imgsz = int(cfg.get("imgsz", 640))
        self._ov = None
        name = cfg.get("model", "yolo11n")
        ir = models_dir / f"{name}_openvino_model"
        if backend == "openvino" and not ir.exists():
            ir = models_dir / "yolo11n_openvino_model"  # the model bundled with the app
        if backend == "openvino" and ir.exists():
            # Direct OpenVINO inference: no PyTorch / Ultralytics needed.
            from .ovdetector import OVDetector
            self._ov = OVDetector(ir, self.conf, cfg.get("classes", ["person", "car", "cat", "dog"]), self.imgsz)
            self.backend, self.names = "openvino", self._ov.names
            return
        self.model, self.device, self.backend = load_model(
            cfg.get("model", "yolo11n"), backend, models_dir, self.imgsz)
        names = self.model.names
        wanted = set(cfg.get("classes", ["person", "car", "cat", "dog"]))
        self.class_ids = [i for i, n in names.items() if n in wanted]
        self.names = names

    def detect(self, frame):
        """Return list of dicts: cls, conf, box (x1,y1,x2,y2 px), track_id."""
        if self._ov is not None:
            return self._ov.detect(frame)
        kw = dict(conf=self.conf, imgsz=self.imgsz, classes=self.class_ids,
                  persist=True, verbose=False, tracker="bytetrack.yaml")
        if self.device:
            kw["device"] = self.device
        res = self.model.track(frame, **kw)[0]
        out = []
        b = res.boxes
        if b is None or len(b) == 0:
            return out
        ids = b.id.int().tolist() if b.id is not None else [None] * len(b)
        for xyxy, c, cf, tid in zip(b.xyxy.tolist(), b.cls.int().tolist(), b.conf.tolist(), ids):
            out.append({"cls": self.names[c], "conf": round(cf, 2), "box": xyxy, "track_id": tid})
        return out
