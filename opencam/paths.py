"""Where OpenCam keeps its files.

- Packaged app: ~/Library/Application Support/OpenCam (config, secrets, recordings, channels, models).
- From source (./run.sh): the project folder, as before.
- OPENCAM_HOME overrides both.
"""
from __future__ import annotations

import os
import shutil
import sys
from pathlib import Path

FROZEN = getattr(sys, "frozen", False)


def bundle_dir() -> Path:
    """Read-only files shipped with OpenCam (examples, bundled model)."""
    return Path(getattr(sys, "_MEIPASS", Path(__file__).resolve().parent.parent))


def data_dir() -> Path:
    if os.environ.get("OPENCAM_HOME"):
        return Path(os.environ["OPENCAM_HOME"]).expanduser()
    if FROZEN:
        return Path.home() / "Library/Application Support/OpenCam"
    return Path(__file__).resolve().parent.parent


def ensure_data_dir() -> Path:
    """Create the data folder on first run with a starter config and the bundled model."""
    d = data_dir()
    d.mkdir(parents=True, exist_ok=True)
    b = bundle_dir()
    if not (d / "config.yaml").exists() and (b / "config.example.yaml").exists():
        shutil.copy(b / "config.example.yaml", d / "config.yaml")
    env = d / ".env"
    if not env.exists():
        src = b / ".env.example"
        env.write_text(src.read_text() if src.exists() else "CAM_USER=\nCAM_PASS=\nTELEGRAM_BOT_TOKEN=\nTELEGRAM_CHAT_ID=\n")
    os.chmod(env, 0o600)
    if (b / "models").is_dir():
        (d / "models").mkdir(exist_ok=True)
        for item in (b / "models").iterdir():
            dst = d / "models" / item.name
            if not dst.exists():
                (shutil.copytree if item.is_dir() else shutil.copy)(item, dst)
    return d
