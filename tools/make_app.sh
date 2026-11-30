#!/usr/bin/env bash
# Build OpenCam.app (a thin launcher for this folder's engine) and install it to /Applications.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
APP="$ROOT/dist/OpenCam.app"
rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
"$ROOT/.venv/bin/python" "$ROOT/tools/make_icon.py" "$APP/Contents/Resources/OpenCam.icns"
rm -f "$APP/Contents/Resources/OpenCam.png"
cat > "$APP/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleName</key><string>OpenCam</string>
  <key>CFBundleDisplayName</key><string>OpenCam</string>
  <key>CFBundleIdentifier</key><string>com.opencam.app</string>
  <key>CFBundleExecutable</key><string>OpenCam</string>
  <key>CFBundleIconFile</key><string>OpenCam</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>0.1.0</string>
  <key>CFBundleVersion</key><string>1</string>
  <key>LSMinimumSystemVersion</key><string>11.0</string>
  <key>NSHighResolutionCapable</key><true/>
  <key>LSApplicationCategoryType</key><string>public.app-category.utilities</string>
  <key>NSLocalNetworkUsageDescription</key><string>OpenCam connects to your IP cameras on your home network.</string>
  <key>NSAppTransportSecurity</key><dict><key>NSAllowsArbitraryLoads</key><true/></dict>
</dict></plist>
PLIST
cat > "$APP/Contents/MacOS/OpenCam" <<LAUNCH
#!/bin/bash
# OpenCam launcher: runs the engine from the project folder in its own Python environment.
cd "$ROOT" || exit 1
export PYTHONUNBUFFERED=1
exec "$ROOT/.venv/bin/python" -m opencam.desktop "\$@"
LAUNCH
chmod +x "$APP/Contents/MacOS/OpenCam"
# Ad-hoc signature so macOS can attribute privacy permissions (Local Network, Desktop) to the app.
codesign --force --deep -s - "$APP" >/dev/null 2>&1 || true
rm -rf /Applications/OpenCam.app
cp -R "$APP" /Applications/OpenCam.app
touch /Applications/OpenCam.app
echo "Installed /Applications/OpenCam.app"
