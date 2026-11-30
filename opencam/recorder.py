"""Event recording: copies the full-res main stream with ffmpeg (no re-encode)."""
from __future__ import annotations

import logging
import shutil
import subprocess
import time
from datetime import datetime
from pathlib import Path

log = logging.getLogger(__name__)


def ffmpeg_bin() -> str:
    exe = shutil.which("ffmpeg")
    if exe:
        return exe
    import imageio_ffmpeg  # bundled static ffmpeg, no Homebrew needed
    return imageio_ffmpeg.get_ffmpeg_exe()


class Recorder:
    def __init__(self, cam_id: str, url: str, out_dir: Path, clip_seconds: int = 30,
                 cooldown: int = 10):
        self.cam_id = cam_id
        self.url = url
        self.out_dir = out_dir / cam_id
        self.clip_seconds = clip_seconds
        self.cooldown = cooldown
        self.proc: subprocess.Popen | None = None
        self.current_file: Path | None = None
        self._last_trigger = 0.0
        self._started = 0.0

    @property
    def recording(self) -> bool:
        return self.proc is not None and self.proc.poll() is None

    def trigger(self) -> None:
        """Call on every frame that contains a trigger object."""
        now = time.time()
        self._last_trigger = now
        if self.recording:
            return
        self.out_dir.mkdir(parents=True, exist_ok=True)
        name = datetime.now().strftime("%Y%m%d-%H%M%S") + ".mp4"
        self.current_file = self.out_dir / name
        cmd = [ffmpeg_bin(), "-hide_banner", "-loglevel", "error", "-rtsp_transport", "tcp",
               "-timeout", "10000000",  # 10 s socket timeout: don't hang after sleep/network loss
               "-i", self.url, "-map", "0:v", "-c", "copy", "-f", "mp4",
               "-movflags", "+frag_keyframe+empty_moov", str(self.current_file)]
        self.proc = subprocess.Popen(cmd, stdin=subprocess.PIPE, stdout=subprocess.DEVNULL,
                                     stderr=subprocess.DEVNULL)
        self._started = now
        log.info("[%s] recording -> %s", self.cam_id, self.current_file.name)

    def tick(self) -> None:
        """Stop once the clip is long enough and nothing triggered recently."""
        if not self.recording:
            return
        now = time.time()
        if now - self._started >= self.clip_seconds and now - self._last_trigger >= self.cooldown:
            self.stop()
        elif now - self._started > max(600, self.clip_seconds * 10):
            self.stop()  # safety cap: never let one clip run forever

    def stop(self) -> None:
        if not self.recording:
            return
        try:
            self.proc.communicate(b"q", timeout=5)  # graceful: finalises the file
        except Exception:  # noqa: BLE001
            self.proc.kill()
        log.info("[%s] saved %s", self.cam_id, self.current_file.name)
        self.proc = None
