import asyncio
import json
import re
import time
import uuid
from pathlib import Path
from typing import Any

import numpy as np
import soundfile as sf

from .compare_engine import _free_vram, _peak_db, _reconstruction_correlation
from .engine import (
    BASE_DIR,
    JOBS_DIR,
    MOWGLI_DIR,
    _peak_safe,
    _probe_media,
    _rms_db,
    _run_audio_separator_stems,
    _run_cmd,
)
from .models_manager import ModelsManager
from .waveforms import get_or_compute_waveform

SHOOTOUTS_DIR = BASE_DIR / "shootouts"
MAX_SHOOTOUT_MODELS = 12


class ShootoutManager:
    """Runs N models sequentially on one audio/video clip for side-by-side audition."""

    def __init__(self, models_manager: ModelsManager) -> None:
        SHOOTOUTS_DIR.mkdir(parents=True, exist_ok=True)
        self.models_manager = models_manager
        self.shootouts: dict[str, dict[str, Any]] = {}
        self.subscribers: dict[str, set[asyncio.Queue[dict[str, Any]]]] = {}
        self._load_persisted()

    def _load_persisted(self) -> None:
        for d in SHOOTOUTS_DIR.iterdir():
            if not d.is_dir():
                continue
            meta = d / "shootout.json"
            if meta.is_file():
                try:
                    data = json.loads(meta.read_text(encoding="utf-8"))
                    if isinstance(data, dict) and "id" in data:
                        self.shootouts[data["id"]] = data
                except Exception:
                    pass

    def _save(self, shootout_id: str) -> None:
        s_dir = SHOOTOUTS_DIR / shootout_id
        s_dir.mkdir(parents=True, exist_ok=True)
        meta = s_dir / "shootout.json"
        meta.write_text(
            json.dumps(self.shootouts[shootout_id], ensure_ascii=False, indent=2),
            encoding="utf-8",
        )

    def list_shootouts(self) -> list[dict[str, Any]]:
        items = list(self.shootouts.values())
        items.sort(key=lambda x: x.get("created_at", 0.0), reverse=True)
        return items

    def get_shootout(self, shootout_id: str) -> dict[str, Any] | None:
        return self.shootouts.get(shootout_id)

    def get_slot_dir(self, shootout_id: str, slot: str) -> Path:
        if slot == "original":
            return SHOOTOUTS_DIR / shootout_id / "original"
        if not re.fullmatch(r"m\d+", slot):
            raise ValueError(f"Invalid slot: {slot}")
        return SHOOTOUTS_DIR / shootout_id / "slots" / slot

    def subscribe(self, shootout_id: str) -> asyncio.Queue[dict[str, Any]]:
        q: asyncio.Queue[dict[str, Any]] = asyncio.Queue()
        self.subscribers.setdefault(shootout_id, set()).add(q)
        return q

    def unsubscribe(
        self, shootout_id: str, q: asyncio.Queue[dict[str, Any]]
    ) -> None:
        subs = self.subscribers.get(shootout_id)
        if subs:
            subs.discard(q)
            if not subs:
                self.subscribers.pop(shootout_id, None)

    async def _update(self, shootout_id: str, **fields: Any) -> None:
        shootout = self.shootouts[shootout_id]
        shootout.update(fields)
        self._save(shootout_id)
        snapshot = dict(shootout)
        for q in list(self.subscribers.get(shootout_id, ())):
            await q.put(snapshot)

    async def create_shootout(
        self,
        models: list[str],
        clip_seconds: int = 30,
        filename: str | None = None,
        content: bytes | None = None,
        source_job_id: str | None = None,
    ) -> dict[str, Any]:
        deduped: list[str] = []
        seen: set[str] = set()
        for m in models:
            m_clean = m.strip()
            if m_clean and m_clean not in seen:
                seen.add(m_clean)
                deduped.append(m_clean)

        if len(deduped) < 2:
            raise ValueError("Select at least 2 models for a shootout")
        if len(deduped) > MAX_SHOOTOUT_MODELS:
            raise ValueError(f"Maximum {MAX_SHOOTOUT_MODELS} models per shootout")

        shootout_id = uuid.uuid4().hex[:10]
        s_dir = SHOOTOUTS_DIR / shootout_id
        s_dir.mkdir(parents=True, exist_ok=True)

        input_path: Path | None = None
        if content:
            safe_name = Path(filename or "upload.wav").name
            input_path = s_dir / f"input_{safe_name}"
            input_path.write_bytes(content)
            title = Path(safe_name).stem
        elif source_job_id == "demo-mowgli":
            title = "أغنية ماوكلي رائعة (Mowgli Theme)"
        elif source_job_id:
            job_meta = JOBS_DIR / source_job_id / "job.json"
            if job_meta.is_file():
                try:
                    title = json.loads(job_meta.read_text(encoding="utf-8")).get(
                        "title", f"Job {source_job_id}"
                    )
                except Exception:
                    title = f"Job {source_job_id}"
            else:
                title = f"Job {source_job_id}"
        else:
            raise ValueError("Either file upload or source_job_id is required")

        entries: list[dict[str, Any]] = []
        for idx, model_filename in enumerate(deduped):
            info = self.models_manager.get_model(model_filename)
            entries.append(
                {
                    "slot": f"m{idx}",
                    "model": model_filename,
                    "model_info": info,
                    "status": "queued",
                    "inference_sec": None,
                    "stems": [],
                    "metrics": None,
                    "error": None,
                }
            )

        shootout: dict[str, Any] = {
            "id": shootout_id,
            "title": title,
            "status": "queued",
            "progress": 0,
            "stage_label": "Queued",
            "clip_seconds": int(clip_seconds),
            "duration": 0.0,
            "entries": entries,
            "error": None,
            "created_at": time.time(),
        }
        self.shootouts[shootout_id] = shootout
        self._save(shootout_id)

        asyncio.create_task(
            self._run_shootout(
                shootout_id, int(clip_seconds), input_path, source_job_id
            )
        )
        return {"id": shootout_id, "status": "queued"}

    async def _run_shootout(
        self,
        shootout_id: str,
        clip_seconds: int,
        input_path: Path | None,
        source_job_id: str | None,
    ) -> None:
        s_dir = SHOOTOUTS_DIR / shootout_id
        orig_dir = s_dir / "original"
        orig_dir.mkdir(parents=True, exist_ok=True)

        try:
            await self._update(
                shootout_id,
                status="extracting",
                progress=8,
                stage_label="Preparing 48kHz 24-bit reference clip...",
            )

            raw_source: Path
            if input_path is not None:
                raw_source = input_path
            elif source_job_id == "demo-mowgli":
                raw_source = s_dir / "mowgli_reconstructed.wav"
                await asyncio.to_thread(self._reconstruct_mowgli_wav, raw_source)
            elif source_job_id:
                candidate = JOBS_DIR / source_job_id / "extracted_48k.wav"
                if not candidate.is_file():
                    raise FileNotFoundError(
                        f"Source job {source_job_id} audio not found"
                    )
                raw_source = candidate
            else:
                raise ValueError("No audio source provided")

            original_wav = orig_dir / "original.wav"
            ff_cmd = ["ffmpeg", "-y"]
            if clip_seconds > 0:
                ff_cmd.extend(["-t", str(clip_seconds)])
            ff_cmd.extend(
                [
                    "-i",
                    str(raw_source),
                    "-vn",
                    "-acodec",
                    "pcm_s24le",
                    "-ar",
                    "48000",
                    "-ac",
                    "2",
                    str(original_wav),
                ]
            )
            await asyncio.to_thread(_run_cmd, ff_cmd)
            duration, _ = await asyncio.to_thread(_probe_media, original_wav)
            await asyncio.to_thread(
                get_or_compute_waveform, "original", original_wav, orig_dir
            )
            await self._update(shootout_id, duration=duration, progress=15)

            entries = self.shootouts[shootout_id]["entries"]
            total = len(entries)

            for idx, entry in enumerate(entries):
                slot = entry["slot"]
                model_filename = entry["model"]
                slot_dir = s_dir / "slots" / slot
                slot_dir.mkdir(parents=True, exist_ok=True)

                entry["status"] = "running"
                base_pct = 15 + int((idx / total) * 82)
                await self._update(
                    shootout_id,
                    status="running",
                    progress=base_pct,
                    stage_label=f"Running {idx + 1}/{total}: {model_filename}...",
                    entries=entries,
                )

                try:
                    result = await asyncio.to_thread(
                        self._run_slot, original_wav, model_filename, slot_dir
                    )
                    entry["status"] = "done"
                    entry["inference_sec"] = result["inference_sec"]
                    entry["stems"] = result["stems"]
                    entry["metrics"] = result["metrics"]
                    entry["error"] = None
                except Exception as exc:
                    entry["status"] = "error"
                    entry["error"] = str(exc)
                finally:
                    await asyncio.to_thread(_free_vram)

                done_pct = 15 + int(((idx + 1) / total) * 82)
                await self._update(
                    shootout_id,
                    progress=done_pct,
                    entries=entries,
                )

            succeeded = sum(1 for e in entries if e["status"] == "done")
            if succeeded == 0:
                await self._update(
                    shootout_id,
                    status="error",
                    progress=100,
                    stage_label="All models failed",
                    error="Every model in this shootout failed to run.",
                )
            else:
                await self._update(
                    shootout_id,
                    status="done",
                    progress=100,
                    stage_label=f"Shootout Complete ({succeeded}/{total} models)",
                )
        except Exception as exc:
            await self._update(
                shootout_id,
                status="error",
                stage_label=f"Error: {exc}",
                error=str(exc),
            )

    def _reconstruct_mowgli_wav(self, out_path: Path) -> None:
        v_path = MOWGLI_DIR / "vocals.wav"
        i_path = MOWGLI_DIR / "music_instrumental.wav"
        v, sr = sf.read(str(v_path), dtype="float32", always_2d=True)
        i, _ = sf.read(str(i_path), dtype="float32", always_2d=True)
        n = min(len(v), len(i))
        mix = _peak_safe(v[:n] + i[:n])
        sf.write(str(out_path), mix, sr, subtype="PCM_24")

    def _run_slot(
        self, original_wav: Path, model_filename: str, slot_dir: Path
    ) -> dict[str, Any]:
        raw_out = slot_dir / "_raw"
        t0 = time.perf_counter()
        raw_stems = _run_audio_separator_stems(original_wav, model_filename, raw_out)
        inference_sec = round(time.perf_counter() - t0, 2)

        orig_audio, _ = sf.read(str(original_wav), dtype="float32", always_2d=True)
        stem_names: list[str] = []
        stem_arrays: list[np.ndarray] = []
        stem_metrics: dict[str, dict[str, float]] = {}

        for stem_name, src_path in raw_stems.items():
            audio, sr = sf.read(str(src_path), dtype="float32", always_2d=True)
            out_name = (
                "music_instrumental.wav"
                if stem_name == "instrumental"
                else f"{stem_name}.wav"
            )
            dst_path = slot_dir / out_name
            sf.write(str(dst_path), _peak_safe(audio), sr, subtype="PCM_24")
            get_or_compute_waveform(stem_name, dst_path, slot_dir)
            stem_names.append(stem_name)
            stem_arrays.append(audio)
            stem_metrics[stem_name] = {
                "rms_db": _rms_db(audio),
                "peak_db": _peak_db(audio),
            }

        corr = _reconstruction_correlation(stem_arrays, orig_audio)
        return {
            "inference_sec": inference_sec,
            "stems": stem_names,
            "metrics": {
                "correlation": corr,
                "stems": stem_metrics,
            },
        }
