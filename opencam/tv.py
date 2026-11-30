"""OpenCam TV: channel list (iptv-org + M3U playlists), favourites/folders, link checker, HLS relay.

OpenCam never stores or records TV. It keeps a list of links and plays them live.
"""
from __future__ import annotations

import concurrent.futures as cf
import hashlib
import logging
import re
import sqlite3
import threading
import time
from pathlib import Path
from urllib.parse import urljoin, urlparse

import requests

log = logging.getLogger(__name__)
API = "https://iptv-org.github.io/api"
UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15"

SCHEMA = """
CREATE TABLE IF NOT EXISTS channels (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, logo TEXT, country TEXT, languages TEXT, categories TEXT,
  url TEXT NOT NULL, referrer TEXT, user_agent TEXT, quality TEXT, source TEXT,
  status TEXT DEFAULT 'unknown', reason TEXT, checked_at REAL, fails INTEGER DEFAULT 0,
  custom_name TEXT, hidden INTEGER DEFAULT 0, favourite INTEGER DEFAULT 0, fav_order REAL DEFAULT 0,
  seen_at REAL
);
CREATE INDEX IF NOT EXISTS idx_ch_country ON channels(country);
CREATE INDEX IF NOT EXISTS idx_ch_status ON channels(status);
CREATE TABLE IF NOT EXISTS folders (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, sort REAL DEFAULT 0);
CREATE TABLE IF NOT EXISTS folder_items (folder_id INTEGER, channel_id TEXT, sort REAL DEFAULT 0,
  PRIMARY KEY (folder_id, channel_id));
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);
"""
USER_FIELDS = ("custom_name", "hidden", "favourite", "fav_order")


def _sid(url: str) -> str:
    return hashlib.sha1(url.encode()).hexdigest()[:16]


def parse_m3u(text: str, source: str) -> list[dict]:
    """Parse an M3U/M3U8 playlist (#EXTINF lines with tvg-* attributes)."""
    out, cur = [], None
    for line in text.splitlines():
        line = line.strip()
        if line.startswith("#EXTINF"):
            attrs = dict(re.findall(r'([\w-]+)="([^"]*)"', line))
            name = line.rsplit(",", 1)[-1].strip() if "," in line else attrs.get("tvg-name", "Channel")
            cur = {"name": name or "Channel", "logo": attrs.get("tvg-logo") or None,
                   "country": (attrs.get("tvg-country") or "").upper()[:2] or None,
                   "languages": attrs.get("tvg-language") or None,
                   "categories": (attrs.get("group-title") or "").lower() or None,
                   "referrer": None, "user_agent": None}
        elif line.startswith("#EXTVLCOPT:http-referrer=") and cur is not None:
            cur["referrer"] = line.split("=", 1)[1]
        elif line.startswith("#EXTVLCOPT:http-user-agent=") and cur is not None:
            cur["user_agent"] = line.split("=", 1)[1]
        elif line and not line.startswith("#") and cur is not None:
            cur.update(url=line, id=_sid(line), source=source, quality=None)
            out.append(cur)
            cur = None
    return out


class TV:
    def __init__(self, root: Path, settings):
        self.settings = settings            # callable -> dict (config.yaml `tv` section)
        self.db = sqlite3.connect(root / "tv.db", check_same_thread=False)
        self.db.row_factory = sqlite3.Row
        self.db.executescript(SCHEMA)
        self._lock = threading.RLock()
        self.allowed_hosts: set[str] = set()   # hosts the relay may fetch (from channel URLs)
        self.check = {"running": False, "done": 0, "total": 0, "ok": 0, "broken": 0, "started": 0}
        self.importing = {"running": False, "message": ""}
        self._refresh_hosts()
        threading.Thread(target=self._daily, name="tv-daily", daemon=True).start()

    # ---------- storage helpers ----------
    def _q(self, sql, args=()):
        with self._lock:
            return [dict(r) for r in self.db.execute(sql, args)]

    def _x(self, sql, args=()):
        with self._lock:
            cur = self.db.execute(sql, args)
            self.db.commit()
            return cur

    def meta(self, key, default=None):
        r = self._q("SELECT value FROM meta WHERE key=?", (key,))
        return r[0]["value"] if r else default

    def set_meta(self, key, value):
        self._x("INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)", (key, str(value)))

    def _refresh_hosts(self):
        hosts = {urlparse(r["url"]).hostname for r in self._q("SELECT url FROM channels")}
        self.allowed_hosts = {h for h in hosts if h}

    # ---------- import ----------
    def import_all(self) -> dict:
        """Fetch iptv-org + the user's playlists and merge, keeping favourites, folders and names."""
        if self.importing["running"]:
            return self.importing
        self.importing = {"running": True, "message": "Downloading channel list…"}
        try:
            cfg = self.settings()
            rows: list[dict] = []
            if cfg.get("iptv_org", True):
                rows += self._fetch_iptv_org()
            for pl in cfg.get("playlists") or []:
                url = pl.get("url") if isinstance(pl, dict) else pl
                if not url:
                    continue
                try:
                    r = requests.get(url, timeout=30, headers={"User-Agent": UA})
                    r.raise_for_status()
                    rows += parse_m3u(r.text, source=(pl.get("name") if isinstance(pl, dict) else None) or "playlist")
                except Exception as e:  # noqa: BLE001
                    log.warning("playlist failed: %s", type(e).__name__)
            now = time.time()
            with self._lock:
                for c in rows:
                    self.db.execute(
                        """INSERT INTO channels (id, name, logo, country, languages, categories, url, referrer,
                             user_agent, quality, source, seen_at)
                           VALUES (:id, :name, :logo, :country, :languages, :categories, :url, :referrer,
                             :user_agent, :quality, :source, :seen_at)
                           ON CONFLICT(id) DO UPDATE SET name=excluded.name, logo=excluded.logo,
                             country=excluded.country, languages=excluded.languages,
                             categories=excluded.categories, referrer=excluded.referrer,
                             user_agent=excluded.user_agent, quality=excluded.quality,
                             source=excluded.source, seen_at=excluded.seen_at""",
                        {**c, "seen_at": now})
                # Links that vanished from every source and that the user never kept are dropped.
                self.db.execute("""DELETE FROM channels WHERE seen_at < ? AND favourite = 0
                                   AND id NOT IN (SELECT channel_id FROM folder_items)""", (now - 1,))
                self.db.commit()
            self.set_meta("imported_at", now)
            self._refresh_hosts()
            self.importing = {"running": False, "message": f"{len(rows)} channels loaded"}
        except Exception as e:  # noqa: BLE001
            log.exception("channel import failed")
            self.importing = {"running": False, "message": f"Import failed: {type(e).__name__}"}
        return self.importing

    def _fetch_iptv_org(self) -> list[dict]:
        get = lambda n: requests.get(f"{API}/{n}.json", timeout=60, headers={"User-Agent": UA}).json()  # noqa: E731
        channels = {c["id"]: c for c in get("channels")}
        streams, feeds, logos = get("streams"), get("feeds"), get("logos")
        blocked = {b["channel"] for b in get("blocklist")}
        langs: dict = {}
        for f in feeds:
            if f.get("is_main") or f["channel"] not in langs:
                langs[f["channel"]] = ",".join(f.get("languages") or [])
        logo: dict = {}
        for lg in logos:
            if lg["channel"] not in logo or (lg.get("feed") is None and lg.get("in_use")):
                logo[lg["channel"]] = lg["url"]
        out = []
        for s in streams:
            ch = channels.get(s.get("channel") or "")
            if ch and (ch.get("is_nsfw") or ch.get("closed") or ch["id"] in blocked):
                continue
            name = ch["name"] if ch else (s.get("title") or "Unknown")
            if ch and s.get("feed") and s.get("title") and s["title"] != ch["name"]:
                name = s["title"]
            out.append({
                "id": _sid(s["url"]), "name": name, "url": s["url"],
                "logo": logo.get(ch["id"]) if ch else None,
                "country": (ch or {}).get("country"),
                "languages": langs.get(ch["id"]) if ch else None,
                "categories": ",".join((ch or {}).get("categories") or []) or None,
                "referrer": s.get("referrer"), "user_agent": s.get("user_agent"),
                "quality": s.get("quality"), "source": "iptv-org"})
        return out

    # ---------- queries ----------
    def channels(self, q: str = "", country: str = "", category: str = "", status: str = "",
                 limit: int = 300, offset: int = 0, include_hidden: bool = False) -> dict:
        cfg = self.settings()
        sql, args = "SELECT * FROM channels WHERE 1=1", []
        if not include_hidden:
            sql += " AND hidden=0"
            if cfg.get("hide_broken", True) and status != "broken":
                sql += " AND status NOT IN ('dead', 'blocked', 'unsupported')"
        if q:
            sql += " AND (name LIKE ? OR custom_name LIKE ?)"; args += [f"%{q}%", f"%{q}%"]
        if country:
            sql += " AND country=?"; args.append(country.upper())
        if category:
            sql += " AND categories LIKE ?"; args.append(f"%{category}%")
        if status == "ok":
            sql += " AND status='ok'"
        elif status == "broken":
            sql += " AND status IN ('dead', 'blocked', 'unsupported')"
        elif status == "unchecked":
            sql += " AND status='unknown'"
        pref = [c.upper() for c in cfg.get("countries", ["LV"])]
        order = " ORDER BY favourite DESC, CASE status WHEN 'ok' THEN 0 WHEN 'unknown' THEN 1 ELSE 2 END"
        if pref:
            order += ", CASE country " + " ".join(f"WHEN '{c}' THEN {i}" for i, c in enumerate(pref) if re.fullmatch(r"[A-Z]{2}", c)) + " ELSE 99 END"
        order += ", COALESCE(custom_name, name) COLLATE NOCASE"
        total = self._q(sql.replace("SELECT *", "SELECT COUNT(*) n", 1), args)[0]["n"]
        rows = self._q(sql + order + " LIMIT ? OFFSET ?", args + [min(limit, 1000), offset])
        return {"total": total, "channels": [self._public(r) for r in rows]}

    @staticmethod
    def _public(r: dict) -> dict:
        return {k: r[k] for k in ("id", "name", "custom_name", "logo", "country", "languages", "categories",
                                  "quality", "source", "status", "reason", "checked_at", "hidden",
                                  "favourite", "fav_order")}

    def favourites(self) -> list[dict]:
        return [self._public(r) for r in
                self._q("SELECT * FROM channels WHERE favourite=1 AND hidden=0 ORDER BY fav_order, name")]

    def facets(self) -> dict:
        countries = self._q("SELECT country, COUNT(*) n FROM channels WHERE country IS NOT NULL AND hidden=0 GROUP BY country ORDER BY n DESC")
        cats: dict = {}
        for r in self._q("SELECT categories FROM channels WHERE categories IS NOT NULL AND hidden=0"):
            for c in r["categories"].split(","):
                cats[c] = cats.get(c, 0) + 1
        counts = self._q("SELECT status, COUNT(*) n FROM channels GROUP BY status")
        return {"countries": countries, "categories": sorted(cats.items(), key=lambda x: -x[1]),
                "status": {r["status"]: r["n"] for r in counts},
                "imported_at": float(self.meta("imported_at", 0) or 0)}

    def get(self, cid: str) -> dict | None:
        r = self._q("SELECT * FROM channels WHERE id=?", (cid,))
        return r[0] if r else None

    def update(self, cid: str, fields: dict) -> None:
        sets = {k: v for k, v in fields.items() if k in USER_FIELDS}
        if "favourite" in sets and sets["favourite"] and "fav_order" not in sets:
            sets["fav_order"] = time.time()
        if sets:
            self._x(f"UPDATE channels SET {', '.join(f'{k}=?' for k in sets)} WHERE id=?", (*sets.values(), cid))

    def remove_broken(self) -> int:
        """Delete links that failed their checks (kept: favourites and folder items, just hidden)."""
        cur = self._x("""DELETE FROM channels WHERE status IN ('dead', 'blocked', 'unsupported') AND favourite=0
                         AND id NOT IN (SELECT channel_id FROM folder_items)""")
        self._refresh_hosts()
        return cur.rowcount

    # ---------- folders ----------
    def folders(self) -> list[dict]:
        out = []
        for f in self._q("SELECT * FROM folders ORDER BY sort, id"):
            items = self._q("""SELECT c.* FROM folder_items fi JOIN channels c ON c.id = fi.channel_id
                               WHERE fi.folder_id=? AND c.hidden=0 ORDER BY fi.sort""", (f["id"],))
            out.append({**f, "channels": [self._public(r) for r in items]})
        return out

    def folder_create(self, name: str) -> int:
        return self._x("INSERT INTO folders (name, sort) VALUES (?, ?)", (name.strip()[:60] or "Folder", time.time())).lastrowid

    def folder_rename(self, fid: int, name: str):
        self._x("UPDATE folders SET name=? WHERE id=?", (name.strip()[:60], fid))

    def folder_delete(self, fid: int):
        self._x("DELETE FROM folder_items WHERE folder_id=?", (fid,))
        self._x("DELETE FROM folders WHERE id=?", (fid,))

    def folder_add(self, fid: int, ids: list[str]):
        now = time.time()
        with self._lock:
            for i, cid in enumerate(ids):
                self.db.execute("INSERT OR IGNORE INTO folder_items (folder_id, channel_id, sort) VALUES (?, ?, ?)",
                                (fid, cid, now + i))
            self.db.commit()

    def folder_remove(self, fid: int, cid: str):
        self._x("DELETE FROM folder_items WHERE folder_id=? AND channel_id=?", (fid, cid))

    def folder_order(self, fid: int, ids: list[str]):
        with self._lock:
            for i, cid in enumerate(ids):
                self.db.execute("UPDATE folder_items SET sort=? WHERE folder_id=? AND channel_id=?", (i, fid, cid))
            self.db.commit()

    def favourites_order(self, ids: list[str]):
        with self._lock:
            for i, cid in enumerate(ids):
                self.db.execute("UPDATE channels SET fav_order=? WHERE id=?", (i, cid))
            self.db.commit()

    # ---------- link checker ----------
    def _headers(self, ch: dict) -> dict:
        h = {"User-Agent": ch.get("user_agent") or UA}
        if ch.get("referrer"):
            h["Referer"] = ch["referrer"]
        return h

    def probe(self, ch: dict) -> tuple[str, str]:
        """Return (status, reason). ok / dead / blocked (403, 451, geo) / unsupported (not HLS)."""
        h = self._headers(ch)
        try:
            r = requests.get(ch["url"], headers=h, timeout=8, stream=True, allow_redirects=True)
            code = r.status_code
            if code in (401, 403, 451):
                return "blocked", f"HTTP {code} (geo-blocked or token required)"
            if code >= 400:
                return "dead", f"HTTP {code}"
            body = r.raw.read(65536, decode_content=True) or b""
            r.close()
            text = body.decode("utf-8", "ignore")
            if "#EXTM3U" not in text[:2048]:
                return "unsupported", "not an HLS stream"
            # Master playlist -> check the first variant has media segments.
            variants = [ln.strip() for ln in text.splitlines() if ln.strip() and not ln.startswith("#")]
            if "#EXT-X-STREAM-INF" in text and variants:
                v = requests.get(urljoin(r.url, variants[0]), headers=h, timeout=8)
                if v.status_code in (401, 403, 451):
                    return "blocked", f"HTTP {v.status_code} on variant (geo-blocked?)"
                if v.status_code >= 400 or "#EXTINF" not in v.text:
                    return "dead", "variant playlist empty"
            elif "#EXTINF" not in text:
                return "dead", "playlist has no segments"
            return "ok", ""
        except requests.Timeout:
            return "dead", "timed out"
        except requests.RequestException as e:
            return "dead", type(e).__name__

    def check_channels(self, ids: list[str] | None = None, workers: int = 16) -> None:
        """Probe channels in parallel; runs in a background thread."""
        if self.check["running"]:
            return
        rows = self._q("SELECT * FROM channels" + (f" WHERE id IN ({','.join('?' * len(ids))})" if ids else ""),
                       ids or [])
        # Most useful first: favourites, folder items, preferred countries, then the rest.
        pref = [c.upper() for c in self.settings().get("countries", ["LV"])]
        infolder = {r["channel_id"] for r in self._q("SELECT channel_id FROM folder_items")}
        rows.sort(key=lambda r: (not r["favourite"], r["id"] not in infolder,
                                 pref.index(r["country"]) if r["country"] in pref else 99))
        self.check = {"running": True, "done": 0, "total": len(rows), "ok": 0, "broken": 0, "started": time.time()}

        def one(ch):
            status, reason = self.probe(ch)
            fails = 0 if status == "ok" else (ch["fails"] or 0) + 1
            self._x("UPDATE channels SET status=?, reason=?, checked_at=?, fails=? WHERE id=?",
                    (status, reason, time.time(), fails, ch["id"]))
            self.check["done"] += 1
            self.check["ok" if status == "ok" else "broken"] += 1

        def run():
            try:
                with cf.ThreadPoolExecutor(workers) as ex:
                    list(ex.map(one, rows))
            finally:
                self.check["running"] = False
                self.set_meta("checked_at", time.time())
                log.info("TV check: %d ok, %d broken", self.check["ok"], self.check["broken"])
        threading.Thread(target=run, name="tv-check", daemon=True).start()

    def _daily(self):
        """Refresh the list and re-check links once a day while TV is enabled."""
        time.sleep(60)
        while True:
            try:
                cfg = self.settings()
                if cfg.get("enabled"):
                    if time.time() - float(self.meta("imported_at", 0) or 0) > 86400:
                        self.import_all()
                    if cfg.get("auto_check", True) and time.time() - float(self.meta("checked_at", 0) or 0) > 86400:
                        self.check_channels()
            except Exception:  # noqa: BLE001
                log.exception("TV daily job failed")
            time.sleep(1800)

    # ---------- relay (for streams a browser can't open directly) ----------
    def host_allowed(self, url: str) -> bool:
        p = urlparse(url)
        host = p.hostname or ""
        if p.scheme not in ("http", "https") or host not in self.allowed_hosts:
            return False
        try:  # never relay into the local network, whatever a playlist says
            import ipaddress
            import socket
            for info in socket.getaddrinfo(host, None):
                ip = ipaddress.ip_address(info[4][0])
                if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved:
                    return False
        except (OSError, ValueError):
            return False
        return True

    def relay(self, url: str, ch: dict | None) -> tuple[bytes, str, int]:
        h = self._headers(ch or {})
        r = requests.get(url, headers=h, timeout=15)
        ctype = r.headers.get("content-type", "application/octet-stream")
        body = r.content
        if "mpegurl" in ctype.lower() or url.split("?")[0].endswith(".m3u8") or body[:7] == b"#EXTM3U":
            base = r.url
            lines = []
            for ln in body.decode("utf-8", "ignore").splitlines():
                s = ln.strip()
                if s and not s.startswith("#"):
                    absu = urljoin(base, s)
                    self.allowed_hosts.add(urlparse(absu).hostname or "")
                    ln = "/api/tv/relay?u=" + requests.utils.quote(absu, safe="") + (f"&c={ch['id']}" if ch else "")
                elif 'URI="' in s:
                    def sub(m):
                        absu = urljoin(base, m.group(1))
                        self.allowed_hosts.add(urlparse(absu).hostname or "")
                        return 'URI="/api/tv/relay?u=' + requests.utils.quote(absu, safe="") + (f"&c={ch['id']}" if ch else "") + '"'
                    ln = re.sub(r'URI="([^"]+)"', sub, ln)
                lines.append(ln)
            return "\n".join(lines).encode(), "application/vnd.apple.mpegurl", r.status_code
        return body, ctype, r.status_code
