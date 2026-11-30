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


SECRET_KEYS = ("CAM_USER", "CAM_PASS", "TELEGRAM_BOT_TOKEN", "TELEGRAM_CHAT_ID")


def save_env(path: Path, updates: dict) -> None:
    """Write secrets to .env (mode 600), keeping other lines; updates os.environ too."""
    lines = path.read_text().splitlines() if path.exists() else []
    seen = set()
    out = []
    for line in lines:
        k = line.split("=", 1)[0].strip() if "=" in line and not line.lstrip().startswith("#") else None
        if k in updates:
            out.append(f"{k}={updates[k]}")
            seen.add(k)
        else:
            out.append(line)
    out += [f"{k}={v}" for k, v in updates.items() if k not in seen]
    tmp = path.with_suffix(".tmp")
    tmp.write_text("\n".join(out) + "\n")
    os.chmod(tmp, 0o600)
    tmp.replace(path)
    for k, v in updates.items():
        os.environ[k] = v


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
    enabled: bool = True
    record: bool = True
    alert: bool = True
    classes: list[str] = field(default_factory=list)  # empty = use detection.classes


@dataclass
class Config:
    cameras: list[Camera]
    detection: dict
    recording: dict
    alerts: dict
    web: dict
    root: Path
    raw_stationary: dict = field(default_factory=dict)
    storage: dict = field(default_factory=dict)


def load_raw(path: str | Path) -> dict:
    """The YAML as written, with ${VAR} placeholders intact (safe to show in the UI)."""
    return yaml.safe_load(Path(path).read_text()) or {}


def save_raw(path: str | Path, raw: dict) -> None:
    path = Path(path)
    tmp = path.with_suffix(".tmp")
    tmp.write_text(yaml.safe_dump(raw, sort_keys=False, allow_unicode=True))
    tmp.replace(path)


def expand(value):
    return _expand(value)


def load(path: str | Path = "config.yaml") -> Config:
    path = Path(path).resolve()
    root = path.parent
    load_dotenv(root / ".env")
    raw = _expand(load_raw(path))
    cams = []
    for c in raw.get("cameras", []):
        zones = [Zone(**z) for z in (c.get("zones") or [])]
        cams.append(Camera(id=c["id"], name=c.get("name", c["id"]),
                           main_url=c["main_url"], sub_url=c.get("sub_url") or c["main_url"],
                           zones=zones, enabled=c.get("enabled", True),
                           record=c.get("record", True), alert=c.get("alert", True),
                           classes=c.get("classes") or []))
    return Config(cameras=cams, detection=raw.get("detection", {}),
                  recording=raw.get("recording", {}), alerts=raw.get("alerts", {}),
                  web=raw.get("web", {}), root=root,
                  raw_stationary=raw.get("stationary") or {}, storage=raw.get("storage") or {})
