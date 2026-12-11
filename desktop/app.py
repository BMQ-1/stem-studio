"""Native cross-platform desktop shell for Stem Studio using pywebview (Windows, macOS, Linux)."""

from __future__ import annotations

import ctypes
import json
import os
import subprocess
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any

# Guard stdout/stderr when launched via pythonw.exe (no console attached)
if sys.stdout is None:
    sys.stdout = open(os.devnull, "w", encoding="utf-8")
if sys.stderr is None:
    sys.stderr = open(os.devnull, "w", encoding="utf-8")

DESKTOP_DIR = Path(__file__).resolve().parent
ROOT_DIR = DESKTOP_DIR.parent
ICON_PATH = DESKTOP_DIR / ("stem_studio.ico" if sys.platform == "win32" else "stem_studio.png")

if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

import uvicorn  # noqa: E402
import webview  # noqa: E402

HOST = "127.0.0.1"
PORT = 8765
BASE_URL = f"http://{HOST}:{PORT}"
HEALTH_URL = f"{BASE_URL}/api/health"

DWMWA_USE_IMMERSIVE_DARK_MODE = 20
WM_SETICON = 0x0080
ICON_SMALL = 0
ICON_BIG = 1
IMAGE_ICON = 1
LR_LOADFROMFILE = 0x0010


def _is_backend_healthy(timeout: float = 1.0) -> bool:
    try:
        with urllib.request.urlopen(HEALTH_URL, timeout=timeout) as resp:
            if resp.status != 200:
                return False
            data = json.loads(resp.read().decode("utf-8"))
            return data.get("status") == "ok"
    except (urllib.error.URLError, TimeoutError, ValueError, OSError):
        return False


def _start_embedded_backend() -> None:
    """Start uvicorn in a daemon thread if the backend is not already running."""
    if _is_backend_healthy(timeout=0.8):
        return

    os.chdir(str(ROOT_DIR))
    config = uvicorn.Config(
        "backend.main:app",
        host=HOST,
        port=PORT,
        log_level="warning",
        log_config=None,
    )
    server = uvicorn.Server(config)
    thread = threading.Thread(target=server.run, name="stem-studio-api", daemon=True)
    thread.start()


def _wait_for_backend(timeout_seconds: float = 20.0) -> bool:
    deadline = time.monotonic() + timeout_seconds
    while time.monotonic() < deadline:
        if _is_backend_healthy(timeout=1.0):
            return True
        time.sleep(0.15)
    return False


def _allowed_roots() -> list[Path]:
    roots = [
        ROOT_DIR.resolve(),
        Path(os.path.abspath("/tmp/audio-separator-models")).resolve(),
        (Path(tempfile.gettempdir()) / "audio-separator-models").resolve(),
        (Path.home() / ".cache" / "audio-separator").resolve(),
    ]
    env_model_dir = os.environ.get("AUDIO_SEPARATOR_MODEL_DIR")
    if env_model_dir:
        roots.append(Path(env_model_dir).resolve())
    return roots


def _is_within_allowed_roots(target: Path) -> bool:
    try:
        resolved = target.resolve()
    except OSError:
        return False
    for root in _allowed_roots():
        if resolved == root or root in resolved.parents:
            return True
    return False


def _apply_windows_chrome(window: webview.Window) -> None:
    """Apply Windows 11 dark titlebar and window icon via Win32 / DWM."""
    if sys.platform != "win32":
        return

    hwnd = 0
    try:
        if getattr(window, "native", None) is not None and hasattr(window.native, "Handle"):
            hwnd = int(window.native.Handle.ToInt32())
    except Exception:
        hwnd = 0

    if not hwnd:
        hwnd = int(ctypes.windll.user32.FindWindowW(None, window.title) or 0)

    if not hwnd:
        return

    try:
        dark_mode = ctypes.c_int(1)
        ctypes.windll.dwmapi.DwmSetWindowAttribute(
            ctypes.c_void_p(hwnd),
            ctypes.c_uint(DWMWA_USE_IMMERSIVE_DARK_MODE),
            ctypes.byref(dark_mode),
            ctypes.sizeof(dark_mode),
        )
    except Exception:
        pass

    if ICON_PATH.exists():
        try:
            user32 = ctypes.windll.user32
            big_w = user32.GetSystemMetrics(11) or 48
            big_h = user32.GetSystemMetrics(12) or 48
            small_w = user32.GetSystemMetrics(49) or 16
            small_h = user32.GetSystemMetrics(50) or 16
            hicon_big = user32.LoadImageW(None, str(ICON_PATH), IMAGE_ICON, big_w, big_h, LR_LOADFROMFILE)
            hicon_small = user32.LoadImageW(None, str(ICON_PATH), IMAGE_ICON, small_w, small_h, LR_LOADFROMFILE)
            if hicon_big:
                user32.SendMessageW(hwnd, WM_SETICON, ICON_BIG, hicon_big)
            if hicon_small:
                user32.SendMessageW(hwnd, WM_SETICON, ICON_SMALL, hicon_small)
        except Exception:
            pass


class JsApi:
    """Bridge exposed to the frontend via window.pywebview.api."""

    def __init__(self) -> None:
        self._window: webview.Window | None = None

    def attach_window(self, window: webview.Window) -> None:
        self._window = window

    def pick_media_file(self) -> str | None:
        if self._window is None:
            return None
        file_types = (
            "Media Files (*.mp3;*.wav;*.flac;*.m4a;*.aac;*.ogg;*.opus;*.mp4;*.mkv;*.mov;*.webm;*.avi)",
            "All Files (*.*)",
        )
        selection = self._window.create_file_dialog(
            webview.FileDialog.OPEN,
            allow_multiple=False,
            file_types=file_types,
        )
        if not selection:
            return None
        return str(selection[0])

    def open_folder(self, path: str | None = None) -> bool:
        target = Path(path) if path else (ROOT_DIR / "jobs")
        if not _is_within_allowed_roots(target):
            return False
        resolved = target.resolve()
        if resolved.is_file():
            resolved = resolved.parent
        if not resolved.exists():
            return False
        if sys.platform == "win32" and hasattr(os, "startfile"):
            os.startfile(str(resolved))
        elif sys.platform == "darwin":
            subprocess.Popen(["open", str(resolved)])
        else:
            subprocess.Popen(["xdg-open", str(resolved)])
        return True

    def get_app_info(self) -> dict[str, Any]:
        return {
            "desktop": True,
            "platform": sys.platform,
            "version": "1.0.0",
        }


def main() -> int:
    if sys.platform == "win32":
        try:
            ctypes.windll.shell32.SetCurrentProcessExplicitAppUserModelID(
                "io.github.bmq1.stemstudio"
            )
        except Exception:
            pass

    _start_embedded_backend()
    if not _wait_for_backend(timeout_seconds=20.0):
        sys.stderr.write(f"Stem Studio backend failed to respond at {HEALTH_URL}\n")
        return 1

    api = JsApi()
    window = webview.create_window(
        title="Stem Studio",
        url=BASE_URL,
        js_api=api,
        width=1440,
        height=900,
        min_size=(1024, 680),
        background_color="#09090B",
    )
    api.attach_window(window)

    def on_shown() -> None:
        _apply_windows_chrome(window)

    window.events.shown += on_shown

    icon_arg = str(ICON_PATH) if ICON_PATH.exists() else None
    gui_backend = (
        "edgechromium"
        if sys.platform == "win32"
        else "cocoa"
        if sys.platform == "darwin"
        else None
    )
    webview.start(
        gui=gui_backend,
        icon=icon_arg,
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
