"""Network traffic sampler: Mac-wide download/upload rate, once per second, last 5 minutes."""
from __future__ import annotations

import collections
import socket
import threading
import time

import psutil


def lan_ip() -> str:
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
            s.connect(("192.168.0.1", 9))  # no packet is sent; picks the LAN interface
            return s.getsockname()[0]
    except OSError:
        return ""


class NetStats:
    def __init__(self, seconds: int = 300):
        self.samples: collections.deque = collections.deque(maxlen=seconds)
        self.total_rx = self.total_tx = 0
        threading.Thread(target=self._run, name="netstats", daemon=True).start()

    @staticmethod
    def _counters():
        """Bytes in/out over real interfaces only (skip loopback: the browser's own video)."""
        rx = tx = 0
        for name, c in psutil.net_io_counters(pernic=True).items():
            if name.startswith(("lo", "utun", "awdl", "llw", "bridge", "gif", "stf", "anpi", "ap")):
                continue
            rx += c.bytes_recv
            tx += c.bytes_sent
        return rx, tx

    def _run(self):
        prev = self._counters()
        prev_t = time.time()
        while True:
            time.sleep(1)
            cur, t = self._counters(), time.time()
            dt = max(1e-3, t - prev_t)
            rx = max(0, cur[0] - prev[0]) * 8 / dt
            tx = max(0, cur[1] - prev[1]) * 8 / dt
            self.samples.append((round(t), round(rx), round(tx)))
            self.total_rx, self.total_tx = cur
            prev, prev_t = cur, t

    def snapshot(self) -> dict:
        s = list(self.samples)
        return {"ip": lan_ip(), "samples": s,  # [unix_ts, rx_bits_per_s, tx_bits_per_s]
                "rx_bps": s[-1][1] if s else 0, "tx_bps": s[-1][2] if s else 0}
