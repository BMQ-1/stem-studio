import asyncio
import gc
import json
import time
import uuid
from pathlib import Path
from typing import Any

import numpy as np
import soundfile as sf
import torch

from .engine import (
    BASE_DIR,
    JOBS_DIR,
    MOWGLI_DIR,
    _probe_media,
    _rms_db,
    _run_audio_separator_stems,
    _run_cmd,
)
from .models_manager import ModelsManager
from .waveforms import get_or_compute_waveform

COMPARISONS_DIR = BASE_DIR / "comparisons"


def _peak_db(audio: np.ndarray) -> float:
    peak = float(np.max(np.abs(audio))) if audio.size else 0.0
    if peak <= 1e-12:
        return -120.0
    return round(20.0 * float(np.log10(peak)), 2)


def _reconstruction_correlation(
    stems_arrays: list[np.ndarray], orig: np.ndarray
) -> float:
    if not stems_arrays or orig.size == 0:
        return 0.0
    min_len = min([len(orig), *(len(a) for a in stems_arrays)])
    if min_len <= 1:
        return 0.0
    recon = np.zeros_like(orig[:min_len], dtype=np.float64)
    for arr in stems_arrays:
        recon += arr[:min_len]
    o_mono = np.mean(orig[:min_len], axis=1) if orig.ndim == 2 else orig[:min_len]
    r_mono = np.mean(recon, axis=1) if recon.ndim == 2 else recon
    if np.std(o_mono) <= 1e-9 or np.std(r_mono) <= 1e-9:
        return 0.0
    corr = float(np.corrcoef(o_mono, r_mono)[0, 1])
    return 0.0 if np.isnan(corr) else round(corr, 4)


def _free_vram() -> None:
    gc.collect()
    if torch.cuda.is_available():
        torch.cuda.empty_cache()


class ComparisonManager:
    def __init__(self, models_manager: ModelsManager) -> None:
        COMPARISONS_DIR.mkdir(parents=True, exist_ok=True)
        self.models_manager = models_manager
        self.comparisons: dict[str, dict[str, Any]] = {}
        self.subscribers: dict[str, set[asyncio.Queue[dict[str, Any]]]] = {}
        self._load_persisted()

    def _load_persisted(self) -> None:
        for d in COMPARISONS_DIR.iterdir():
            if not d.is_dir():
                continue
            meta = d / "comparison.json"
            if meta.is_file():
                try:
                    data = json.loads(meta.read_text(encoding="utf-8"))
                    if isinstance(data, dict) and "id" in data:
                        self.comparisons[data["id"]] = data
                except Exception:
                    pass

    def _save(self, comp_id: str) -> None:
        comp_dir = COMPARISONS_DIR / comp_id
        comp_dir.mkdir(parents=True, exist_ok=True)
        meta = comp_dir / "comparison.json"
        meta.write_text(
            json.dumps(self.comparisons[comp_id], ensure_ascii=False, indent=2),
            encoding="utf-8",
        )

    def list_comparisons(self) -> list[dict[str, Any]]:
        items = list(self.comparisons.values())
        items.sort(key=lambda x: x.get("created_at", 0.0), reverse=True)
        return items

    def get_comparison(self, comp_id: str) -> dict[str, Any] | None:
        return self.comparisons.get(comp_id)

    def get_side_dir(self, comp_id: str, side: str) -> Path:
        return COMPARISONS_DIR / comp_id / side

    def subscribe(self, comp_id: str) -> asyncio.Queue[dict[str, Any]]:
        q: asyncio.Queue[dict[str, Any]] = asyncio.Queue()
        self.subscribers.setdefault(comp_id, set()).add(q)
        return q

    def unsubscribe(
        self, comp_id: str, q: asyncio.Queue[dict[str, Any]]
    ) -> None:
        subs = self.subscribers.get(comp_id)
        if subs:
            subs.discard(q)
            if not subs:
                self.subscribers.pop(comp_id, None)

    async def _update(self, comp_id: str, **fields: Any) -> None:
        comp = self.comparisons[comp_id]
        comp.update(fields)
        self._save(comp_id)
        snapshot = dict(comp)
        for q in list(self.subscribers.get(comp_id, ())):
            await q.put(snapshot)

    async def create_comparison(
        self,
        model_a: str,
        model_b: str,
        clip_seconds: int = 30,
        filename: str | None = None,
        content: bytes | None = None,
        source_job_id: str | None = None,
    ) -> dict[str, Any]:
        comp_id = uuid.uuid4().hex[:10]
        comp_dir = COMPARISONS_DIR / comp_id
        comp_dir.mkdir(parents=True, exist_ok=True)

        input_path: Path | None = None
        if content:
            safe_name = Path(filename or "upload.wav").name
            input_path = comp_dir / f"input_{safe_name}"
            input_path.write_bytes(content)
            title = Path(safe_name).stem
        elif source_job_id == "demo-mowgli":
            title = "أغنية ماوكلي رائعة (Mowgli Theme)"
        elif source_job_id:
            title = f"Job {source_job_id}"
        else:
            raise ValueError("Either file upload or source_job_id is required")

        info_a = self.models_manager.get_model(model_a)
        info_b = self.models_manager.get_model(model_b)

        comp: dict[str, Any] = {
            "id": comp_id,
            "title": title,
            "status": "queued",
            "progress": 0,
            "stage_label": "Queued",
            "clip_seconds": int(clip_seconds),
            "duration": 0.0,
            "model_a": model_a,
            "model_b": model_b,
            "model_a_info": info_a,
            "model_b_info": info_b,
            "result_a": None,
            "result_b": None,
            "diff_metrics": None,
            "diff_files": [],
            "error": None,
            "created_at": time.time(),
        }
        self.comparisons[comp_id] = comp
        self._save(comp_id)

        asyncio.create_task(
            self._run_comparison(
                comp_id, model_a, model_b, int(clip_seconds), input_path, source_job_id
            )
        )
        return {"id": comp_id, "status": "queued"}

    async def _run_comparison(
        self,
        comp_id: str,
        model_a: str,
        model_b: str,
        clip_seconds: int,
        input_path: Path | None,
        source_job_id: str | None,
    ) -> None:
        comp_dir = COMPARISONS_DIR / comp_id
        orig_dir = comp_dir / "original"
        a_dir = comp_dir / "a"
        b_dir = comp_dir / "b"
        diff_dir = comp_dir / "diff"
        for d in (orig_dir, a_dir, b_dir, diff_dir):
            d.mkdir(parents=True, exist_ok=True)

        try:
            # 1. Extracting / Preparing 48kHz WAV
            await self._update(
                comp_id,
                status="extracting",
                progress=10,
                stage_label="Preparing 48kHz 24-bit audio clip...",
            )

            raw_source: Path
            if input_path is not None:
                raw_source = input_path
            elif source_job_id == "demo-mowgli":
                raw_source = comp_dir / "mowgli_reconstructed.wav"
                await asyncio.to_thread(
                    self._reconstruct_mowgli_wav, raw_source
                )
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
            await self._update(comp_id, duration=duration, progress=20)

            # 2. Run Model A
            await self._update(
                comp_id,
                status="running_a",
                progress=25,
                stage_label=f"Running Model A ({model_a})...",
            )
            result_a, stems_a_paths = await asyncio.to_thread(
                self._run_model_side, original_wav, model_a, a_dir
            )
            await asyncio.to_thread(_free_vram)
            await self._update(comp_id, result_a=result_a, progress=55)

            # 3. Run Model B
            await self._update(
                comp_id,
                status="running_b",
                progress=60,
                stage_label=f"Running Model B ({model_b})...",
            )
            result_b, stems_b_paths = await asyncio.to_thread(
                self._run_model_side, original_wav, model_b, b_dir
            )
            await asyncio.to_thread(_free_vram)
            await self._update(comp_id, result_b=result_b, progress=85)

            # 4. Analyzing A-B differences
            await self._update(
                comp_id,
                status="analyzing",
                progress=90,
                stage_label="Computing A-B difference stems & metrics...",
            )
            diff_metrics, diff_files = await asyncio.to_thread(
                self._compute_diffs,
                stems_a_paths,
                stems_b_paths,
                diff_dir,
                result_a["inference_sec"],
                result_b["inference_sec"],
            )

            await self._update(
                comp_id,
                status="done",
                progress=100,
                stage_label="Comparison Complete",
                diff_metrics=diff_metrics,
                diff_files=diff_files,
            )
        except Exception as exc:
            await self._update(
                comp_id,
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
        mix = np.clip(v[:n] + i[:n], -1.0, 1.0)
        sf.write(str(out_path), mix, sr, subtype="PCM_24")

    def _run_model_side(
        self, original_wav: Path, model_filename: str, side_dir: Path
    ) -> tuple[dict[str, Any], dict[str, Path]]:
        raw_out = side_dir / "_raw"
        t0 = time.perf_counter()
        raw_stems = _run_audio_separator_stems(original_wav, model_filename, raw_out)
        inference_sec = round(time.perf_counter() - t0, 2)

        orig_audio, _ = sf.read(str(original_wav), dtype="float32", always_2d=True)
        stem_paths: dict[str, Path] = {}
        stem_arrays: list[np.ndarray] = []
        stem_metrics: dict[str, dict[str, float]] = {}

        for stem_name, src_path in raw_stems.items():
            audio, sr = sf.read(str(src_path), dtype="float32", always_2d=True)
            out_name = (
                "music_instrumental.wav"
                if stem_name == "instrumental"
                else f"{stem_name}.wav"
            )
            dst_path = side_dir / out_name
            sf.write(str(dst_path), np.clip(audio, -1.0, 1.0), sr, subtype="PCM_24")
            get_or_compute_waveform(stem_name, dst_path, side_dir)
            stem_paths[stem_name] = dst_path
            stem_arrays.append(audio)
            stem_metrics[stem_name] = {
                "rms_db": _rms_db(audio),
                "peak_db": _peak_db(audio),
            }

        corr = _reconstruction_correlation(stem_arrays, orig_audio)
        result = {
            "inference_sec": inference_sec,
            "stems": list(stem_paths.keys()),
            "metrics": {
                "correlation": corr,
                "stems": stem_metrics,
            },
        }
        return result, stem_paths

    def _compute_diffs(
        self,
        stems_a: dict[str, Path],
        stems_b: dict[str, Path],
        diff_dir: Path,
        inf_a: float,
        inf_b: float,
    ) -> tuple[dict[str, Any], list[str]]:
        shared = [s for s in stems_a if s in stems_b]
        diff_files: list[str] = []
        diff_rms: dict[str, float] = {}

        for stem_name in shared:
            a_arr, sr = sf.read(str(stems_a[stem_name]), dtype="float32", always_2d=True)
            b_arr, _ = sf.read(str(stems_b[stem_name]), dtype="float32", always_2d=True)
            n = min(len(a_arr), len(b_arr))
            diff_arr = np.clip(a_arr[:n] - b_arr[:n], -1.0, 1.0)
            diff_name = f"diff_{stem_name}.wav"
            diff_path = diff_dir / diff_name
            sf.write(str(diff_path), diff_arr, sr, subtype="PCM_24")
            get_or_compute_waveform(stem_name, diff_path, diff_dir)
            diff_files.append(diff_name)
            diff_rms[stem_name] = _rms_db(diff_arr)

        if abs(inf_a - inf_b) < 0.25:
            speed_winner = "tie"
        elif inf_a < inf_b:
            speed_winner = "a"
        else:
            speed_winner = "b"

        diff_metrics: dict[str, Any] = {
            "vocals_diff_rms_db": diff_rms.get("vocals"),
            "inst_diff_rms_db": diff_rms.get("instrumental"),
            "stem_diff_rms_db": diff_rms,
            "speed_winner": speed_winner,
        }
        return diff_metrics, diff_files
