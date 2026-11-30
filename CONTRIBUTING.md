# Contributing to OpenCam

Thanks for wanting to make OpenCam better, or to make it your own.

## Getting started

```bash
git clone https://github.com/normalspiparinjsh-coder/OpenCam.git
cd OpenCam
./run.sh            # sets everything up, opens http://127.0.0.1:8080
```

The code is small and plain:

| Where | What |
|---|---|
| `opencam/engine.py` | per-camera pipeline: stream → detect → zones → record / alert / events |
| `opencam/ovdetector.py` | YOLO inference on OpenVINO |
| `opencam/objects.py` | still-object logic (a parked car doesn't trigger) |
| `opencam/web.py` | FastAPI endpoints |
| `opencam/tv.py` | TV channels, link checker, stream relay |
| `opencam/static/` | the UI: plain HTML, CSS and JS, no build step |
| `opencam/static/widgets.js` | widgets: add yours here |
| `opencam/desktop.py` | the Mac app window and menu bar |

## Adding a widget

1. Write a `render(el)` function in `widgets.js` that fills `el` (a card).
2. Register it in `WIDGET_TYPES` with a title, an icon and a refresh interval.
3. It shows up in Settings → Widgets automatically.

## Guidelines

- Keep it local-first: no telemetry, and any outside call is opt-in and explained in Settings.
- Never commit personal data: `.env`, `config.yaml`, recordings, snapshots and databases are gitignored for a reason. Use `config.example.yaml` for examples, with made-up addresses.
- Keep the UI calm and consistent: 12 px spacing, the existing CSS variables and Lucide icons.
- Small, focused pull requests with a screenshot for UI changes are easiest to review.

By contributing, you agree that your contributions are licensed under AGPL-3.0.
