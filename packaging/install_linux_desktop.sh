#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
APPS_DIR="${XDG_DATA_HOME:-$HOME/.local/share}/applications"
TEMPLATE="$ROOT_DIR/packaging/stem-studio.desktop"
TARGET="$APPS_DIR/stem-studio.desktop"

chmod +x "$ROOT_DIR/start.sh"
mkdir -p "$APPS_DIR"
sed "s|__ROOT_DIR__|$ROOT_DIR|g" "$TEMPLATE" > "$TARGET"

if command -v update-desktop-database >/dev/null 2>&1; then
  update-desktop-database "$APPS_DIR" >/dev/null 2>&1 || true
fi

echo "Installed Linux desktop entry: $TARGET"
