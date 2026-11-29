"""Entry point: python -m opencam [--config config.yaml]"""
from __future__ import annotations

import argparse
import logging
import platform

import uvicorn

from . import config as cfgmod
from .detector import pick_backend
from .engine import CameraWorker
from .notifier import Telegram
from .web import create_app


def main():
    ap = argparse.ArgumentParser(prog="opencam")
    ap.add_argument("--config", default="config.yaml")
    ap.add_argument("--test-telegram", action="store_true", help="send a test alert and exit")
    args = ap.parse_args()

    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
    cfg = cfgmod.load(args.config)
    tg = Telegram(cfg.alerts.get("telegram", {}))

    if args.test_telegram:
        import numpy as np, cv2
        img = np.zeros((120, 400, 3), np.uint8)
        cv2.putText(img, "OpenCam test", (20, 70), cv2.FONT_HERSHEY_SIMPLEX, 1.2, (30, 94, 255), 2)
        ok = tg.enabled and tg.send_photo(cv2.imencode(".jpg", img)[1].tobytes(), "OpenCam test alert")
        print("Telegram test:", "sent" if ok else "FAILED (check token / chat id in .env)")
        return

    backend = pick_backend(cfg.detection.get("backend", "auto"))
    logging.info("platform %s, detection backend %s", platform.machine(), backend)
    workers = {c.id: CameraWorker(c, cfg, backend, tg).start() for c in cfg.cameras}
    used = next(iter(workers.values())).detector.backend if workers else backend
    info = {"backend": used, "model": cfg.detection.get("model", "yolo11n")}
    rec_dir = cfg.root / cfg.recording.get("dir", "recordings")
    app = create_app(workers, rec_dir, info)
    try:
        uvicorn.run(app, host=cfg.web.get("host", "127.0.0.1"), port=int(cfg.web.get("port", 8080)),
                    log_level="warning")
    finally:
        for w in workers.values():
            w.stop()


if __name__ == "__main__":
    main()
