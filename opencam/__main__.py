"""Entry point: python -m opencam [--config config.yaml]"""
from __future__ import annotations

import argparse
import logging
import platform

import uvicorn

from . import config as cfgmod
from .manager import Manager
from .notifier import Telegram
from .web import create_app


def main():
    ap = argparse.ArgumentParser(prog="opencam")
    ap.add_argument("--config", default="config.yaml")
    ap.add_argument("--test-telegram", action="store_true", help="send a test alert and exit")
    args = ap.parse_args()

    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")

    if args.test_telegram:
        import cv2
        import numpy as np
        cfg = cfgmod.load(args.config)
        tg = Telegram(cfg.alerts.get("telegram", {}))
        img = np.zeros((120, 400, 3), np.uint8)
        cv2.putText(img, "OpenCam test", (20, 70), cv2.FONT_HERSHEY_SIMPLEX, 1.2, (30, 94, 255), 2)
        ok = tg.enabled and tg.send_photo(cv2.imencode(".jpg", img)[1].tobytes(), "OpenCam test alert")
        print("Telegram test:", "sent" if ok else "FAILED (check token / chat id in .env)")
        return

    logging.info("platform %s", platform.machine())
    mgr = Manager(args.config)
    mgr.start()
    mgr.start_services()
    web = mgr.cfg.web
    try:
        uvicorn.run(create_app(mgr), host=web.get("host", "127.0.0.1"),
                    port=int(web.get("port", 8080)), log_level="warning",
                    timeout_graceful_shutdown=2)
    finally:
        mgr.stop()


if __name__ == "__main__":
    main()
