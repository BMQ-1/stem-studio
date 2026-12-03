#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_SCRIPT="$ROOT_DIR/desktop/app.py"

if [[ -x "$ROOT_DIR/.venv/bin/python" ]]; then
  PYTHON_EXE="$ROOT_DIR/.venv/bin/python"
elif command -v python3 >/dev/null 2>&1; then
  PYTHON_EXE="$(command -v python3)"
else
  PYTHON_EXE="python"
fi

echo "Launching Stem Studio..."
cd "$ROOT_DIR"
exec "$PYTHON_EXE" "$APP_SCRIPT"
