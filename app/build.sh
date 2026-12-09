#!/bin/sh
# builds the ui and wraps cutroom as cutroom.app in the repo root. run: sh app/build.sh
set -e
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
(cd "$ROOT/web" && npm run build --silent)
APP="$ROOT/cutroom.app"
rm -rf "$APP" && mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
cp "$ROOT/app/icon.icns" "$APP/Contents/Resources/icon.icns"
cat > "$APP/Contents/Info.plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleName</key><string>cutroom</string>
  <key>CFBundleDisplayName</key><string>cutroom</string>
  <key>CFBundleIdentifier</key><string>local.cutroom</string>
  <key>CFBundleExecutable</key><string>cutroom</string>
  <key>CFBundleIconFile</key><string>icon</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>0.1</string>
  <key>NSHighResolutionCapable</key><true/>
</dict></plist>
EOF
cat > "$APP/Contents/MacOS/cutroom" <<EOF
#!/bin/sh
# finder launches apps with a bare PATH: add uv, ffmpeg and the claude cli
export PATH="\$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin"
mkdir -p "$ROOT/data"
cd "$ROOT/server" && exec uv run python desktop.py >> "$ROOT/data/app.log" 2>&1
EOF
chmod +x "$APP/Contents/MacOS/cutroom"
echo "built $APP"
# spotlight lists apps in /Applications: keep a copy there, updated in place (deleting it each build made spotlight
# drop it). the bundle is only a launcher, it runs from this repo
rsync -a --delete "$APP/" /Applications/cutroom.app/ && touch /Applications/cutroom.app
/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister -f /Applications/cutroom.app
mdimport /Applications/cutroom.app 2>/dev/null || true
