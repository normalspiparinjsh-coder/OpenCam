"""Weather via Open-Meteo (free, no API key). Cached; only the chosen location is sent."""
from __future__ import annotations

import logging
import threading
import time

import requests

log = logging.getLogger(__name__)
FORECAST = "https://api.open-meteo.com/v1/forecast"
GEOCODE = "https://geocoding-api.open-meteo.com/v1/search"


class Weather:
    def __init__(self):
        self._cache: dict = {}
        self._lock = threading.Lock()

    def get(self, lat: float, lon: float, units: str = "celsius") -> dict:
        key = (round(lat, 3), round(lon, 3), units)
        with self._lock:
            hit = self._cache.get(key)
            if hit and time.time() - hit[0] < 600:
                return hit[1]
        params = {
            "latitude": lat, "longitude": lon, "timezone": "auto", "forecast_days": 2,
            "temperature_unit": "fahrenheit" if units == "fahrenheit" else "celsius",
            "wind_speed_unit": "kmh",
            "current": "temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,"
                       "is_day,wind_speed_10m,precipitation",
            "hourly": "temperature_2m,weather_code,is_day,precipitation_probability",
            "daily": "temperature_2m_max,temperature_2m_min,weather_code,sunrise,sunset,"
                     "precipitation_probability_max",
        }
        r = requests.get(FORECAST, params=params, timeout=10)
        r.raise_for_status()
        data = r.json()
        with self._lock:
            self._cache[key] = (time.time(), data)
        return data

    @staticmethod
    def search(q: str) -> list[dict]:
        r = requests.get(GEOCODE, params={"name": q, "count": 6, "format": "json"}, timeout=10)
        r.raise_for_status()
        out = []
        for p in r.json().get("results", []) or []:
            label = ", ".join(x for x in (p.get("name"), p.get("admin1"), p.get("country")) if x)
            out.append({"name": p.get("name"), "label": label,
                        "lat": p.get("latitude"), "lon": p.get("longitude")})
        return out
