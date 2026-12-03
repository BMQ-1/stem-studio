#!/usr/bin/env bash
set -euo pipefail

if [[ "$(uname -s)" != "Darwin" ]]; then
  echo "This script must be run on macOS." >&2
  exit 1
fi

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
APP_DIR="$ROOT_DIR/Stem Studio.app"
CONTENTS="$APP_DIR/Contents"
MACOS_DIR="$CONTENTS/MacOS"
RES_DIR="$CONTENTS/Resources"
ICONSET="$ROOT_DIR/packaging/.StemStudio.iconset"
SRC_PNG="$ROOT_DIR/desktop/stem_studio.png"

chmod +x "$ROOT_DIR/start.sh"
rm -rf "$APP_DIR" "$ICONSET"
mkdir -p "$MACOS_DIR" "$RES_DIR" "$ICONSET"

# Generate multi-resolution macOS .icns from desktop/stem_studio.png
for sz in 16 32 128 256 512; do
  sips -z "$sz" "$sz" "$SRC_PNG" --out "$ICONSET/icon_${sz}x${sz}.png" >/dev/null
  dbl=$((sz * 2))
  if [[ "$dbl" -le 512 ]]; then
    sips -z "$dbl" "$dbl" "$SRC_PNG" --out "$ICONSET/icon_${sz}x${sz}@2x.png" >/dev/null
  fi
done
iconutil -c icns "$ICONSET" -o "$RES_DIR/StemStudio.icns"
rm -rf "$ICONSET"

cat > "$MACOS_DIR/StemStudio" <<EOF
#!/usr/bin/env bash
exec "$ROOT_DIR/start.sh"
EOF
chmod +x "$MACOS_DIR/StemStudio"

cat > "$CONTENTS/Info.plist" <<'EOF'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleName</key>
  <string>Stem Studio</string>
  <key>CFBundleDisplayName</key>
  <string>Stem Studio</string>
  <key>CFBundleIdentifier</key>
  <string>io.github.bmq1.stemstudio</string>
  <key>CFBundleVersion</key>
  <string>1.0.0</string>
  <key>CFBundleShortVersionString</key>
  <string>1.0.0</string>
  <key>CFBundleExecutable</key>
  <string>StemStudio</string>
  <key>CFBundleIconFile</key>
  <string>StemStudio</string>
  <key>CFBundlePackageType</key>
  <string>APPL</string>
  <key>NSHighResolutionCapable</key>
  <true/>
</dict>
</plist>
EOF

echo "Built macOS app bundle: $APP_DIR"
