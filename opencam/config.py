"""Config loading: YAML with ${VAR} expansion from .env / environment."""
from __future__ import annotations

import os
import re
from dataclasses import dataclass, field
from pathlib import Path

import yaml

_VAR = re.compile(r"\$\{([A-Z0-9_]+)\}")
_CRED = re.compile(r"(rtsp[s]?://)[^@/]+@")


def mask_url(url: str) -> str:
    """Hide credentials in an RTSP URL so it is safe to log."""
    return _CRED.sub(r"\1***@", url)


def load_dotenv(path: Path) -> None:
    if not path.exists():
        return
    for line in path.read_text().splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        os.environ.setdefault(k.strip(), v.strip().strip('"').strip("'"))


def _expand(obj):
    if isinstance(obj, str):
        return _VAR.sub(lambda m: os.environ.get(m.group(1), ""), obj)
    if isinstance(obj, list):
        return [_expand(x) for x in obj]
    if isinstance(obj, dict):
        return {k: _expand(v) for k, v in obj.items()}
    return obj


@dataclass
class Zone:
    name: str
    points: list[list[float]]
    classes: list[str] = field(default_factory=list)


@dataclass
class Camera:
    id: str
    name: str
    main_url: str
    sub_url: str
    zones: list[Zone] = field(default_factory=list)


@dataclass
class Config:
    cameras: list[Camera]
    detection: dict
    recording: dict
    alerts: dict
    web: dict
    root: Path


def load(path: str | Path = "config.yaml") -> Config:
    path = Path(path).resolve()
    root = path.parent
    load_dotenv(root / ".env")
    raw = _expand(yaml.safe_load(path.read_text()))
    cams = []
    for c in raw.get("cameras", []):
        zones = [Zone(**z) for z in (c.get("zones") or [])]
        cams.append(Camera(id=c["id"], name=c.get("name", c["id"]),
                           main_url=c["main_url"], sub_url=c.get("sub_url") or c["main_url"],
                           zones=zones))
    return Config(cameras=cams, detection=raw.get("detection", {}),
                  recording=raw.get("recording", {}), alerts=raw.get("alerts", {}),
                  web=raw.get("web", {}), root=root)
