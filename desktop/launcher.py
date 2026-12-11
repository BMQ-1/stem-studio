"""Lightweight Windows executable launcher for Stem Studio."""

from __future__ import annotations

import ctypes
import shutil
import subprocess
import sys
from pathlib import Path


def _show_error(message: str) -> None:
    if sys.platform == "win32":
        ctypes.windll.user32.MessageBoxW(None, message, "Stem Studio", 0x10)
    else:
        sys.stderr.write(f"Stem Studio: {message}\n")


def _find_root_dir() -> Path:
    if getattr(sys, "frozen", False):
        return Path(sys.executable).resolve().parent
    return Path(__file__).resolve().parent.parent


def _find_python(root_dir: Path) -> str | None:
    candidates = [
        root_dir / ".venv" / "Scripts" / "pythonw.exe",
        root_dir / ".venv" / "Scripts" / "python.exe",
        root_dir / "venv" / "Scripts" / "pythonw.exe",
        root_dir / "venv" / "Scripts" / "python.exe",
    ]
    for candidate in candidates:
        if candidate.is_file():
            return str(candidate)

    for name in ("pythonw.exe", "pythonw", "python.exe", "python"):
        found = shutil.which(name)
        if found:
            return found
    return None


def main() -> int:
    if sys.platform == "win32":
        try:
            ctypes.windll.shell32.SetCurrentProcessExplicitAppUserModelID(
                "io.github.bmq1.stemstudio"
            )
        except Exception:
            pass

    root_dir = _find_root_dir()
    app_script = root_dir / "desktop" / "app.py"
    if not app_script.is_file():
        _show_error(f"Could not find desktop/app.py in:\n{root_dir}")
        return 1

    python_exe = _find_python(root_dir)
    if not python_exe:
        _show_error(
            "Python 3.10+ was not found on PATH or in .venv.\n"
            "Install Python or create .venv in the project folder."
        )
        return 1

    kwargs: dict[str, object] = {"cwd": str(root_dir)}
    if sys.platform == "win32":
        kwargs["creationflags"] = subprocess.CREATE_NO_WINDOW

    subprocess.Popen([python_exe, str(app_script)], **kwargs)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
