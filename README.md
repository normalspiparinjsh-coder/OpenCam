# OpenCam

**Your cameras, live TV and the widgets you glance at all day, on one calm screen.**

OpenCam is an open-source Mac app that watches your IP cameras with on-device AI and, if you like, plays live TV next to them. It's a slightly strange mashup, and that's the point: put it on your second or third monitor while you work from home or the office, keep an eye on the driveway, and have the news running in the corner.

No cloud, no subscription, no Docker. Everything runs on your Mac.

![Live view: cameras in the centre, widgets around them](docs/screenshots/live.png)

> Screenshots have camera images and TV pictures blurred on purpose.

## What it does

**Cameras**
- Live grid of any RTSP/IP cameras (Tapo, Reolink, Hikvision, Dahua, …), kept at their real aspect ratio
- On-device AI detection of people, cars, pets and more (YOLO11n on OpenVINO, about 30 ms per frame on a 2019 Intel MacBook)
- Ignores still objects, so a parked car doesn't trigger anything until it moves
- Zones you draw on the picture, with live counts
- Recording on detection (the full-resolution stream is saved as-is, no re-encoding)
- Events with snapshots, clips and a 24-hour timeline per camera
- Pop-up notifications in the corner, plus Telegram photo alerts with **Home / Away** modes

**TV (optional)**
- Live TV from the community [iptv-org](https://github.com/iptv-org/iptv) list of public channels, or your own M3U playlists
- Apple TV-style channel rows, favourites, folders, search and filters
- Built-in link checker that hides dead and geo-blocked channels and re-checks them daily
- A mini TV player on the camera page, and a camera widget on the TV page, so each screen mirrors the other

**Widgets around the video**
- Analog and digital clock, calendar (month or week, with detections per day), weather, network traffic, crypto and stocks
- Pick them, put them left or right and order them in Settings. They flex to fill the screen around the video.

**Mac app**
- A real app with a menu bar icon (cameras live, Home/Away, open at login), light and dark theme, and it keeps the Mac awake while it watches

| | |
|---|---|
| ![TV page](docs/screenshots/tv.png) | ![Events and timeline](docs/screenshots/events.png) |
| ![Channel manager](docs/screenshots/channels.png) | ![Settings](docs/screenshots/settings.png) |

## Install

1. Download **OpenCam.dmg** from [Releases](../../releases) and drag OpenCam to Applications.
2. The app isn't notarised by Apple yet, so the first time, **right-click OpenCam → Open → Open**. You'll be asked:
   - to let OpenCam **find devices on your local network**. Allow it, or it can't reach your cameras.
3. Open **Settings** (gear icon, top right):
   - **Cameras → Add camera:** a name, the camera's IP and its brand fill in the stream addresses for you. Press **Test**.
   - **Camera login & Telegram:** your camera user and password, and optionally a Telegram bot token and chat ID.
   - Choose what to detect, what to record and what to be alerted about.

That's it. Everything is set in Settings, and you never have to edit a file.

Your data (settings, recordings, snapshots, channels) lives in `~/Library/Application Support/OpenCam`. Logins are stored there in a private file that's readable only by your user account.

### Telegram alerts (optional)
1. In Telegram, message **@BotFather**, send `/newbot` and copy the token.
2. Send any message to your new bot.
3. Open `https://api.telegram.org/bot<TOKEN>/getUpdates` and copy the number after `"chat":{"id":`.
4. Paste both into Settings → Camera login & Telegram.

### Camera stream paths
OpenCam uses two streams per camera: the **main** stream for recordings and the **sub** stream for detection and the live view (much lighter on the CPU).

| Brand | Main | Sub |
|---|---|---|
| TP-Link Tapo | `/stream1` | `/stream2` |
| Reolink | `/h264Preview_01_main` | `/h264Preview_01_sub` |
| Hikvision | `/Streaming/Channels/101` | `/Streaming/Channels/102` |
| Dahua / Amcrest | `/cam/realmonitor?channel=1&subtype=0` | `…&subtype=1` |

## Run or build from source

Requires macOS 11 or later, Intel or Apple Silicon. It needs no Homebrew and no Docker.

```bash
git clone https://github.com/normalspiparinjsh-coder/OpenCam.git
cd OpenCam
./run.sh
```

`run.sh` sets up Python 3.12 with [uv](https://github.com/astral-sh/uv), installs the dependencies, and opens the web UI at http://127.0.0.1:8080. When run from source, data lives in the project folder (`config.yaml`, `.env`, `recordings/`, and so on), and all of it is gitignored.

To build the Mac app and the DMG yourself (run `./run.sh` once first, so the detection model is exported):

```bash
./packaging/build_app.sh     # -> dist/OpenCam.app and dist/OpenCam.dmg
```

**Stack:** Python, FastAPI and Uvicorn, OpenCV and ffmpeg, OpenVINO (YOLO11n), SQLite, plain HTML/CSS/JS with [Lucide](https://lucide.dev) icons and [hls.js](https://github.com/video-dev/hls.js), and pywebview for the native window. Weather comes from [Open-Meteo](https://open-meteo.com), crypto from CoinGecko and stocks from Yahoo Finance (unofficial, may be delayed).

## Make it yours

This started as a personal "what if my camera app was also my TV and my desk dashboard" project. **Fork it and build your own version.** Some ideas:

- New widgets: smart-home sensors, energy use, your calendar, a to-do list, a Spotify or now-playing card
- HomeKit / Home Assistant integration, push notifications to your phone
- Pre-roll recording (a few seconds before the detection), face blur, licence-plate privacy masks
- A proper login so it can be opened safely from other devices
- Apple Silicon testing and tuning (CoreML)

Widgets are small functions in [`opencam/static/widgets.js`](opencam/static/widgets.js), so that's an easy place to start. See [CONTRIBUTING.md](CONTRIBUTING.md). Pull requests, issues and screenshots of your own setups are very welcome.

## Watching on a big TV

- **AirPlay:** mirror the Mac to an Apple TV or an AirPlay TV and press full screen.
- **Chromecast / Google TV:** in Chrome, ⋮ → Cast → Cast tab.
- **TV browser:** Settings → Advanced → Other devices, restart, then open `http://<your-mac-ip>:8080`. There's no login yet, so only do this on a network you trust.

## Privacy and legal

- Video, detections and recordings never leave your Mac. The only outside calls are the ones you turn on: Telegram alerts, the weather for your chosen city, the crypto and stock symbols you pick, and TV channel lists.
- **TV:** OpenCam only plays links to publicly available streams and never stores or records TV. This repository ships no channel lists; they're downloaded from iptv-org when you use the TV page. Content belongs to the broadcasters; see [iptv-org's legal notice](https://github.com/iptv-org/iptv#legal). Some channels are geo-blocked, and OpenCam doesn't try to get around that.
- OpenCam isn't affiliated with Apple. "Apple TV-style" describes the look only.

## Known limitations

- Recordings start at the moment of detection (no pre-roll yet).
- The small model can miss small or top-down objects.
- The web UI has no login, and it listens only on your Mac unless you enable Other devices.
- The DMG is ad-hoc signed, not notarised, so macOS asks you to confirm the first open.

## License

**AGPL-3.0.** OpenCam uses the Ultralytics YOLO models, which are AGPL-3.0, so OpenCam is too. If you share a modified version (including as a hosted service), share its source. Bundled: hls.js (Apache-2.0), Lucide icons (ISC).
