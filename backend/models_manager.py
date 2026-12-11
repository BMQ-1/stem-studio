import asyncio
import os
import shutil
import subprocess
import sys
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

from audio_separator.separator import Separator


def _resolve_model_dir() -> Path:
    env_dir = os.environ.get("AUDIO_SEPARATOR_MODEL_DIR")
    if env_dir:
        p = Path(env_dir)
    else:
        # Separator defaults to /tmp/audio-separator-models/
        sep = Separator()
        raw = str(sep.model_file_dir)
        p = Path(raw)
        if not p.is_absolute() or raw.startswith("/"):
            p = Path(raw).resolve() if raw.startswith("/") else p
    p.mkdir(parents=True, exist_ok=True)
    return p


def _local_filename(entry: str) -> str:
    if entry.startswith("http://") or entry.startswith("https://"):
        return Path(urlparse(entry).path).name
    return Path(entry).name


def _extract_best_sdr(scores: dict[str, Any] | None) -> float | None:
    if not isinstance(scores, dict):
        return None
    best: float | None = None
    for stem_scores in scores.values():
        if isinstance(stem_scores, dict) and "SDR" in stem_scores:
            try:
                val = float(stem_scores["SDR"])
                if best is None or val > best:
                    best = val
            except (TypeError, ValueError):
                pass
    return round(best, 2) if best is not None else None


class ModelsManager:
    def __init__(self) -> None:
        self.model_dir: Path = _resolve_model_dir()
        self._raw_catalog: dict[str, dict[str, Any]] = Separator(
            model_file_dir=str(self.model_dir)
        ).list_supported_model_files()
        self._catalog: list[dict[str, Any]] = self._build_catalog()
        self._by_filename: dict[str, dict[str, Any]] = {
            m["filename"]: m for m in self._catalog
        }
        self._downloads: dict[str, dict[str, Any]] = {}
        self._subscribers: set[asyncio.Queue[dict[str, Any]]] = set()

    def _build_catalog(self) -> list[dict[str, Any]]:
        items: list[dict[str, Any]] = []
        seen: set[str] = set()
        for arch, entries in self._raw_catalog.items():
            for friendly_name, meta in entries.items():
                filename = meta.get("filename")
                if not filename or filename in seen:
                    continue
                seen.add(filename)
                scores = meta.get("scores") or {}
                items.append(
                    {
                        "filename": filename,
                        "name": friendly_name,
                        "arch": arch,
                        "stems": meta.get("stems") or [],
                        "target_stem": meta.get("target_stem"),
                        "scores": scores,
                        "detailed_scores": scores,
                        "best_sdr": _extract_best_sdr(scores),
                        "download_files": meta.get("download_files") or [filename],
                    }
                )
        return items

    def _disk_state(self, model: dict[str, Any]) -> tuple[bool, int]:
        dl_files = model["download_files"]
        if not dl_files:
            return False, 0
        total_size = 0
        all_present = True
        for f in dl_files:
            local_name = _local_filename(f)
            p = self.model_dir / local_name
            if p.is_file():
                total_size += p.stat().st_size
            else:
                all_present = False
        return all_present, total_size

    def get_models_payload(self) -> dict[str, Any]:
        enriched: list[dict[str, Any]] = []
        downloaded_count = 0
        total_size_bytes = 0

        for m in self._catalog:
            downloaded, size_bytes = self._disk_state(m)
            if downloaded:
                downloaded_count += 1
            total_size_bytes += size_bytes
            dl_state = self._downloads.get(m["filename"], {})
            enriched.append(
                {
                    **m,
                    "downloaded": downloaded,
                    "size_bytes": size_bytes,
                    "downloading": dl_state.get("status") == "downloading",
                    "download_progress": dl_state.get("progress", 100 if downloaded else 0),
                    "download_error": dl_state.get("error"),
                }
            )

        return {
            "model_dir": str(self.model_dir),
            "total": len(enriched),
            "downloaded_count": downloaded_count,
            "total_size_bytes": total_size_bytes,
            "models": enriched,
        }

    def get_downloads_state(self) -> dict[str, Any]:
        return {"downloads": list(self._downloads.values())}

    def get_model(self, filename: str) -> dict[str, Any] | None:
        return self._by_filename.get(filename)

    def subscribe(self) -> asyncio.Queue[dict[str, Any]]:
        q: asyncio.Queue[dict[str, Any]] = asyncio.Queue()
        self._subscribers.add(q)
        return q

    def unsubscribe(self, q: asyncio.Queue[dict[str, Any]]) -> None:
        self._subscribers.discard(q)

    async def _broadcast(self, payload: dict[str, Any]) -> None:
        for q in list(self._subscribers):
            await q.put(payload)

    async def start_download(self, filename: str) -> dict[str, Any]:
        model = self._by_filename.get(filename)
        if not model:
            raise KeyError(f"Unknown model: {filename}")

        downloaded, size_bytes = self._disk_state(model)
        if downloaded:
            state = {
                "filename": filename,
                "status": "done",
                "progress": 100,
                "downloaded": True,
                "size_bytes": size_bytes,
                "error": None,
            }
            self._downloads[filename] = state
            await self._broadcast(state)
            return state

        existing = self._downloads.get(filename)
        if existing and existing.get("status") == "downloading":
            return existing

        state = {
            "filename": filename,
            "status": "downloading",
            "progress": 10,
            "downloaded": False,
            "size_bytes": 0,
            "error": None,
        }
        self._downloads[filename] = state
        await self._broadcast(state)
        asyncio.create_task(self._download_task(filename))
        return state

    async def _download_task(self, filename: str) -> None:
        model = self._by_filename[filename]
        try:
            sibling = Path(sys.executable).with_name(
                "audio-separator.exe" if sys.platform == "win32" else "audio-separator"
            )
            exe = str(sibling) if sibling.is_file() else (shutil.which("audio-separator") or "audio-separator")
            cmd = [
                exe,
                "--download_model_only",
                "--model_filename",
                filename,
                "--model_file_dir",
                str(self.model_dir),
            ]
            run_kwargs: dict[str, Any] = {
                "capture_output": True,
                "text": True,
                "encoding": "utf-8",
                "errors": "replace",
            }
            if sys.platform == "win32":
                run_kwargs["creationflags"] = subprocess.CREATE_NO_WINDOW
            proc = await asyncio.to_thread(subprocess.run, cmd, **run_kwargs)
            if proc.returncode != 0:
                err = (proc.stderr or proc.stdout or "Download failed").strip()[-400:]
                raise RuntimeError(err)

            downloaded, size_bytes = self._disk_state(model)
            state = {
                "filename": filename,
                "status": "done" if downloaded else "error",
                "progress": 100 if downloaded else 0,
                "downloaded": downloaded,
                "size_bytes": size_bytes,
                "error": None if downloaded else "Model files missing after download",
            }
            self._downloads[filename] = state
            await self._broadcast(state)
        except Exception as exc:
            state = {
                "filename": filename,
                "status": "error",
                "progress": 0,
                "downloaded": False,
                "size_bytes": 0,
                "error": str(exc),
            }
            self._downloads[filename] = state
            await self._broadcast(state)

    def delete_model(self, filename: str) -> dict[str, Any]:
        model = self._by_filename.get(filename)
        if not model:
            raise KeyError(f"Unknown model: {filename}")

        model_root = self.model_dir.resolve()
        for f in model["download_files"]:
            local_name = _local_filename(f)
            target = (model_root / local_name).resolve()
            if target.is_relative_to(model_root) and target.is_file():
                target.unlink()

        self._downloads.pop(filename, None)
        payload = self.get_models_payload()
        return {
            "deleted": True,
            "filename": filename,
            "total_size_bytes": payload["total_size_bytes"],
        }
