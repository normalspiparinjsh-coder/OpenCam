"""Crypto (CoinGecko, free) and stock (Yahoo Finance chart endpoint, unofficial) prices.

Only the symbols you choose in Settings are sent. Cached for 2 minutes.
"""
from __future__ import annotations

import logging
import threading
import time

import requests

log = logging.getLogger(__name__)
UA = {"User-Agent": "Mozilla/5.0 (OpenCam)"}


class Markets:
    def __init__(self):
        self._cache: dict = {}
        self._lock = threading.Lock()

    def _cached(self, key, fn, ttl=120):
        with self._lock:
            hit = self._cache.get(key)
            if hit and time.time() - hit[0] < ttl:
                return hit[1]
        val = fn()
        with self._lock:
            self._cache[key] = (time.time(), val)
        return val

    def crypto(self, ids: list[str], currency: str = "eur") -> list[dict]:
        ids = [i.strip().lower() for i in ids if i.strip()][:8]
        if not ids:
            return []

        def fetch():
            r = requests.get("https://api.coingecko.com/api/v3/coins/markets", headers=UA, timeout=10, params={
                "vs_currency": currency, "ids": ",".join(ids), "sparkline": "true",
                "price_change_percentage": "24h"})
            r.raise_for_status()
            out = []
            for c in r.json():
                spark = (c.get("sparkline_in_7d") or {}).get("price") or []
                out.append({"symbol": c["symbol"].upper(), "name": c["name"], "price": c["current_price"],
                            "change": c.get("price_change_percentage_24h") or 0.0,
                            "spark": spark[-48:], "currency": currency.upper()})
            order = {i: n for n, i in enumerate(ids)}
            return sorted(out, key=lambda x: order.get(x["name"].lower(), 99))
        return self._cached(("c", tuple(ids), currency), fetch)

    def stocks(self, symbols: list[str]) -> list[dict]:
        symbols = [s.strip().upper() for s in symbols if s.strip()][:8]

        def one(sym):
            r = requests.get(f"https://query1.finance.yahoo.com/v8/finance/chart/{sym}", headers=UA,
                             timeout=10, params={"range": "1d", "interval": "15m"})
            r.raise_for_status()
            res = r.json()["chart"]["result"][0]
            m = res["meta"]
            closes = [c for c in (res.get("indicators", {}).get("quote", [{}])[0].get("close") or []) if c]
            prev = m.get("chartPreviousClose") or m.get("previousClose") or (closes[0] if closes else 0)
            price = m.get("regularMarketPrice") or (closes[-1] if closes else 0)
            return {"symbol": sym, "name": m.get("shortName") or m.get("longName") or sym, "price": price,
                    "change": ((price - prev) / prev * 100) if prev else 0.0,
                    "spark": closes, "currency": m.get("currency", "")}

        def fetch():
            out = []
            for s in symbols:
                try:
                    out.append(one(s))
                except Exception as e:  # noqa: BLE001
                    log.warning("stock %s unavailable: %s", s, type(e).__name__)
            return out
        return self._cached(("s", tuple(symbols)), fetch) if symbols else []
