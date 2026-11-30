#!/usr/bin/env bash
# Build a self-contained, ad-hoc signed OpenCam.app (Python + libraries + ffmpeg + model inside)
# and a DMG. Output: dist/OpenCam.app, dist/OpenCam.dmg
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
PY="$ROOT/.venv/bin/python"
mkdir -p build dist
"$PY" tools/make_icon.py build/OpenCam.icns
MODEL=models/yolo11n_openvino_model
[ -d "$MODEL" ] || { echo "Run OpenCam once from source first so the model is exported ($MODEL)"; exit 1; }
"$PY" -m PyInstaller --noconfirm --clean --windowed --name OpenCam \
  --osx-bundle-identifier com.opencam.app --icon "$ROOT/build/OpenCam.icns" \
  --distpath dist --workpath build/pyi --specpath build \
  --add-data "$ROOT/opencam/static:opencam/static" \
  --add-data "$ROOT/config.example.yaml:." --add-data "$ROOT/.env.example:." \
  --add-data "$ROOT/$MODEL:models/yolo11n_openvino_model" \
  --collect-all openvino --collect-all webview --collect-all imageio_ffmpeg \
  --collect-submodules uvicorn --collect-submodules opencam --hidden-import opencam.desktop \
  --exclude-module tkinter --exclude-module torch --exclude-module torchvision --exclude-module ultralytics \
  --exclude-module matplotlib --exclude-module pandas --exclude-module polars --exclude-module scipy \
  --exclude-module sympy --exclude-module IPython --exclude-module onnx \
  packaging/app_entry.py
APP=dist/OpenCam.app
PL="$APP/Contents/Info.plist"
/usr/libexec/PlistBuddy -c "Add :NSLocalNetworkUsageDescription string 'OpenCam connects to your IP cameras on your home network.'" "$PL" 2>/dev/null || true
/usr/libexec/PlistBuddy -c "Add :LSMinimumSystemVersion string 11.0" "$PL" 2>/dev/null || true
/usr/libexec/PlistBuddy -c "Add :NSHighResolutionCapable bool true" "$PL" 2>/dev/null || true
/usr/libexec/PlistBuddy -c "Set :CFBundleShortVersionString 0.1.0" "$PL" 2>/dev/null || true
codesign --force --deep -s - "$APP"
rm -f dist/OpenCam.dmg
STAGE=build/dmg; rm -rf "$STAGE"; mkdir -p "$STAGE"
cp -R "$APP" "$STAGE/"; ln -s /Applications "$STAGE/Applications"
hdiutil create -volname OpenCam -srcfolder "$STAGE" -ov -format UDZO dist/OpenCam.dmg >/dev/null
du -sh "$APP" dist/OpenCam.dmg
