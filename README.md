# OpenCam

Open-source, Mac-native NVR for RTSP/IP cameras with on-device AI detection. No Docker, no cloud, no Homebrew required.

- Live grid of all cameras in the browser
- Person, car and pet detection (YOLO11n / YOLOv8n)
- Zones with live occupancy and entry counters
- Recording on person detection (full-res stream, copied without re-encoding)
- Telegram snapshot alerts with Home / Away modes
- Events with snapshots, clips and a day timeline
- HD preview on demand, light / dark theme
- Widgets around the cameras: clocks, calendar, weather (Open-Meteo), network traffic, crypto (CoinGecko) and stocks (Yahoo Finance, unofficial, may be delayed)
- Runs on Intel Macs (OpenVINO) and Apple Silicon (CoreML, MPS fallback)

## Quick start

```bash
git clone <repo> opencam && cd opencam
./run.sh
```

The first run creates `.venv` (Python 3.12 via [uv](https://github.com/astral-sh/uv)), `config.yaml` and `.env`. Put your camera password in `.env`, your cameras in `config.yaml`, and run `./run.sh` again. Open http://127.0.0.1:8080.

On first start the model downloads and is exported for your hardware: OpenVINO on Intel, CoreML on Apple Silicon. That takes about 10 seconds, once.

## Configuration

`config.yaml` holds cameras, zones and settings. Secrets stay in `.env` and are referenced as `${VAR}`. Both files are gitignored.

Each camera has two URLs:

| Key | Used for |
|---|---|
| `main_url` | Recordings, full resolution, stream-copied |
| `sub_url` | Detection and the live grid, low resolution keeps CPU low |

Any RTSP camera works. Examples:

| Brand | main / sub path |
|---|---|
| TP-Link Tapo | `/stream1` / `/stream2` |
| Reolink | `/h264Preview_01_main` / `/h264Preview_01_sub` |
| Hikvision | `/Streaming/Channels/101` / `/102` |
| Dahua / Amcrest | `/cam/realmonitor?channel=1&subtype=0` / `subtype=1` |

Zones are polygons in normalized coordinates (0..1). An object counts as inside a zone when the bottom centre of its box is inside.

## Telegram alerts

1. In Telegram, message **@BotFather**, send `/newbot`, and follow the prompts. Copy the token.
2. Send any message to your new bot.
3. Open `https://api.telegram.org/bot<TOKEN>/getUpdates` and copy `"chat":{"id": ...}`.
4. Put both in `.env` as `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID`.
5. Test it with `./run.sh --test-telegram`.

## TV (optional)

Turn on Settings → TV to get a TV page: live channels in the centre with an Apple TV-style channel rail, your widgets and a CCTV widget around it. Channels come from the community [iptv-org](https://github.com/iptv-org/iptv) list of public streams and/or your own M3U playlists. Favourites, folders (drag to reorder), search, country and category filters, rename and hide.

A link checker tests every channel (in the background, daily) and hides dead, geo-blocked and unsupported links; "Remove broken" deletes them. Streams a browser can't open directly are relayed through OpenCam (never into your local network). OpenCam only plays links: it stores and records no TV, and this repository ships no channel lists. Content belongs to the broadcasters; see iptv-org's legal notice.

## Watching on a TV

- **AirPlay:** mirror the Mac to an Apple TV or an AirPlay TV, open OpenCam and press the full-screen button.
- **Chromecast / Google TV:** in Chrome, use the ⋮ menu, then Cast, then Cast tab.
- **TV browser:** enable Settings → Advanced → Other devices, restart, then open `http://<your-mac-ip>:8080` on the TV. There is no login yet, so only on a network you trust.

## Performance

On a 2019 Intel i9 MacBook Pro, YOLO11n via OpenVINO takes about 30 ms per 640×360 frame. Two cameras at 4 detections per second use a fraction of one core.

## Known limitations (MVP)

- Recording starts when a person is detected, so there is no pre-roll yet.
- The nano model is weak on small or top-down objects. Set `model: yolo11s` for better accuracy at higher cost.
- The web UI has no login. It binds to 127.0.0.1 by default. Don't expose it to the internet.
- No retention policy. Clean up `recordings/` yourself.

## License

AGPL-3.0, because OpenCam builds on Ultralytics YOLO, which is AGPL-3.0.
