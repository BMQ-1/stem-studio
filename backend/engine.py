import asyncio
import gc
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
import uuid
from pathlib import Path
from typing import Any

import numpy as np
import soundfile as sf
import torch

from .waveforms import get_or_compute_waveform

BASE_DIR = Path(__file__).resolve().parent.parent
JOBS_DIR = BASE_DIR / "jobs"
MOWGLI_DIR = BASE_DIR.parent / "mowgli_separated"
CACHE_DIR = JOBS_DIR / "_cache"
MODEL_CACHE_DIRS = [
    Path(os.environ["AUDIO_SEPARATOR_MODEL_DIR"])
    if os.environ.get("AUDIO_SEPARATOR_MODEL_DIR")
    else None,
    Path("/tmp/audio-separator-models"),
    Path(tempfile.gettempdir()) / "audio-separator-models",
    Path.home() / ".cache" / "audio-separator",
]

PRESETS: list[dict[str, Any]] = [
    {
        "id": "studio_ensemble",
        "name": "Studio Ensemble",
        "subtitle": "BS-RoFormer 60% + Mel-Band RoFormer 40%",
        "models": [
            "model_bs_roformer_ep_317_sdr_12.9755.ckpt",
            "vocals_mel_band_roformer.ckpt",
        ],
        "badge": "Default",
        "estimated_speed": "~25s / min",
    },
    {
        "id": "fast_bs_roformer",
        "name": "Crisp Vocals",
        "subtitle": "model_bs_roformer_ep_317_sdr_12.9755.ckpt",
        "models": ["model_bs_roformer_ep_317_sdr_12.9755.ckpt"],
        "badge": "Fast",
        "estimated_speed": "~12s / min",
    },
    {
        "id": "warm_mel_roformer",
        "name": "Natural Timbre",
        "subtitle": "vocals_mel_band_roformer.ckpt",
        "models": ["vocals_mel_band_roformer.ckpt"],
        "badge": "Natural",
        "estimated_speed": "~14s / min",
    },
]

PRESET_MAP = {p["id"]: p for p in PRESETS}

DEMO_MOWGLI_JOB: dict[str, Any] = {
    "id": "demo-mowgli",
    "title": "أغنية ماوكلي رائعة (Mowgli Theme)",
    "status": "done",
    "progress": 100,
    "stage_label": "Complete",
    "duration": 82.37,
    "has_video": True,
    "preset": "studio_ensemble",
    "model_filename": None,
    "stems": ["vocals", "instrumental"],
    "files": [
        "vocals.wav",
        "music_instrumental.wav",
        "vocals.mp3",
        "music_instrumental.mp3",
        "mowgli_vocals_only.mp4",
        "mowgli_music_only.mp4",
    ],
    "metrics": {
        "sample_rate": 48000,
        "vocals_rms_db": -19.74,
        "inst_rms_db": -16.60,
        "correlation": 1.0,
    },
}


def get_model_dir() -> Path:
    for d in MODEL_CACHE_DIRS:
        if d is not None and d.exists():
            return d
    return Path("/tmp/audio-separator-models")


def get_cached_models() -> list[str]:
    found: list[str] = []
    seen: set[str] = set()
    for d in MODEL_CACHE_DIRS:
        if d is None or not d.exists():
            continue
        for ext in ("*.ckpt", "*.onnx", "*.pth"):
            for p in d.glob(ext):
                if p.name not in seen:
                    seen.add(p.name)
                    found.append(p.name)
    return sorted(found)


def get_health_info() -> dict[str, Any]:
    cuda = bool(torch.cuda.is_available())
    mps_backend = getattr(torch.backends, "mps", None)
    mps = bool(mps_backend is not None and mps_backend.is_available())
    if cuda:
        gpu = torch.cuda.get_device_name(0)
        device = "cuda"
    elif mps:
        gpu = "Apple Silicon (MPS)"
        device = "mps"
    else:
        gpu = "CPU"
        device = "cpu"
    ffmpeg_ok = bool(shutil.which("ffmpeg"))
    return {
        "status": "ok",
        "gpu": gpu,
        "cuda": cuda,
        "mps": mps,
        "device": device,
        "ffmpeg": ffmpeg_ok,
        "cached_models": get_cached_models(),
    }


def _audio_separator_exe() -> str:
    sibling = Path(sys.executable).with_name(
        "audio-separator.exe" if sys.platform == "win32" else "audio-separator"
    )
    if sibling.is_file():
        return str(sibling)
    return shutil.which("audio-separator") or "audio-separator"


def _run_cmd(cmd: list[str]) -> subprocess.CompletedProcess[str]:
    kwargs: dict[str, Any] = {}
    if sys.platform == "win32":
        kwargs["creationflags"] = subprocess.CREATE_NO_WINDOW
    proc = subprocess.run(
        cmd,
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        **kwargs,
    )
    if proc.returncode != 0:
        err = (proc.stderr or proc.stdout or "").strip()
        raise RuntimeError(f"Command failed ({cmd[0]}): {err[-500:]}")
    return proc


def _probe_media(input_path: Path) -> tuple[float, bool]:
    """Return (duration_seconds, has_video_stream) via ffprobe."""
    cmd = [
        "ffprobe",
        "-v",
        "quiet",
        "-print_format",
        "json",
        "-show_format",
        "-show_streams",
        str(input_path),
    ]
    proc = _run_cmd(cmd)
    info = json.loads(proc.stdout)
    duration = float(info.get("format", {}).get("duration") or 0.0)
    streams = info.get("streams", [])
    has_video = any(s.get("codec_type") == "video" for s in streams)
    return round(duration, 2), has_video


def _rms_db(audio: np.ndarray) -> float:
    rms = float(np.sqrt(np.mean(np.square(audio, dtype=np.float64))))
    if rms <= 1e-12:
        return -120.0
    return round(20.0 * float(np.log10(rms)), 2)


def _find_separated_stems(out_dir: Path) -> dict[str, Path]:
    """Parse all stem WAVs produced by audio-separator into {normalized_stem: Path}."""
    stems: dict[str, Path] = {}
    for p in sorted(out_dir.glob("*.wav")):
        m = re.search(r"_\(([^)]+)\)_", p.name)
        if m:
            raw_stem = m.group(1).strip().lower().replace(" ", "_")
        else:
            raw_stem = p.stem.lower()
        if raw_stem in ("no_vocals", "accompaniment"):
            raw_stem = "instrumental"
        stems[raw_stem] = p
    if not stems:
        raise FileNotFoundError(f"No separated stem WAVs found in {out_dir}")
    return stems


def _find_separated_pair(out_dir: Path) -> tuple[Path, Path]:
    stems = _find_separated_stems(out_dir)
    vocals_path = stems.get("vocals")
    inst_path = stems.get("instrumental")
    if not vocals_path or not inst_path:
        raise FileNotFoundError(
            f"Could not locate separated vocals/instrumental WAVs in {out_dir}"
        )
    return vocals_path, inst_path


def _peak_safe(audio: np.ndarray, ceiling: float = 0.988) -> np.ndarray:
    """Scale audio only if peaks exceed ceiling to prevent hard digital clipping."""
    if audio.size == 0:
        return audio
    peak = float(np.max(np.abs(audio)))
    if peak > ceiling:
        return (audio * (ceiling / peak)).astype(np.float32, copy=False)
    return audio


def _run_audio_separator_stems(
    input_wav: Path, model_filename: str, out_dir: Path
) -> dict[str, Path]:
    from audio_separator.separator import Separator

    out_dir.mkdir(parents=True, exist_ok=True)
    model_dir = get_model_dir()
    use_cuda = torch.cuda.is_available()

    def _run_in_process(batch_size: int) -> None:
        sep = Separator(
            model_file_dir=str(model_dir),
            output_dir=str(out_dir),
            output_format="WAV",
            sample_rate=48000,
            use_autocast=use_cuda,
            mdx_params={
                "hop_length": 1024,
                "segment_size": 256,
                "overlap": 0.25,
                "batch_size": batch_size,
                "enable_denoise": False,
            },
            vr_params={
                "batch_size": batch_size,
                "window_size": 512,
                "aggression": 5,
                "enable_tta": False,
                "enable_post_process": False,
                "post_process_threshold": 0.2,
                "high_end_process": False,
            },
            mdxc_params={
                "segment_size": 256,
                "override_model_segment_size": False,
                "batch_size": batch_size,
                "overlap": 4,
                "pitch_shift": 0,
            },
        )
        sep.load_model(model_filename=model_filename)
        sep.separate(str(input_wav))
        del sep
        gc.collect()
        if use_cuda:
            torch.cuda.empty_cache()

    batch = 4 if use_cuda else 1
    try:
        _run_in_process(batch)
    except RuntimeError as exc:
        if batch > 1 and "out of memory" in str(exc).lower():
            gc.collect()
            if use_cuda:
                torch.cuda.empty_cache()
            for f in out_dir.glob("*.wav"):
                f.unlink(missing_ok=True)
            _run_in_process(1)
        else:
            raise

    return _find_separated_stems(out_dir)


def _run_audio_separator(
    input_wav: Path, model_filename: str, out_dir: Path
) -> tuple[Path, Path]:
    _run_audio_separator_stems(input_wav, model_filename, out_dir)
    return _find_separated_pair(out_dir)


class JobManager:
    def __init__(self) -> None:
        JOBS_DIR.mkdir(parents=True, exist_ok=True)
        CACHE_DIR.mkdir(parents=True, exist_ok=True)
        self.jobs: dict[str, dict[str, Any]] = {}
        if MOWGLI_DIR.is_dir():
            self.jobs["demo-mowgli"] = dict(DEMO_MOWGLI_JOB)
        self.subscribers: dict[str, set[asyncio.Queue[dict[str, Any]]]] = {}
        self._tasks: dict[str, asyncio.Task[Any]] = {}
        self._load_persisted_jobs()

    def _load_persisted_jobs(self) -> None:
        for job_dir in JOBS_DIR.iterdir():
            if not job_dir.is_dir() or job_dir.name.startswith("_"):
                continue
            meta_file = job_dir / "job.json"
            if meta_file.exists():
                try:
                    data = json.loads(meta_file.read_text(encoding="utf-8"))
                    if isinstance(data, dict) and "id" in data:
                        if data.get("status") not in ("done", "error"):
                            data["status"] = "error"
                            data["stage_label"] = "Interrupted when app closed"
                            meta_file.write_text(
                                json.dumps(data, ensure_ascii=False, indent=2),
                                encoding="utf-8",
                            )
                        self.jobs[data["id"]] = data
                except Exception:
                    pass

    def _save_job(self, job_id: str) -> None:
        if job_id == "demo-mowgli":
            return
        job_dir = JOBS_DIR / job_id
        job_dir.mkdir(parents=True, exist_ok=True)
        meta_file = job_dir / "job.json"
        meta_file.write_text(
            json.dumps(self.jobs[job_id], ensure_ascii=False, indent=2),
            encoding="utf-8",
        )

    def list_jobs(self) -> list[dict[str, Any]]:
        # Keep demo-mowgli first when present, then newest/other jobs
        others = [j for jid, j in self.jobs.items() if jid != "demo-mowgli"]
        if "demo-mowgli" in self.jobs:
            return [self.jobs["demo-mowgli"], *reversed(others)]
        return list(reversed(others))

    def get_job(self, job_id: str) -> dict[str, Any] | None:
        return self.jobs.get(job_id)

    def get_job_dir(self, job_id: str) -> Path:
        if job_id == "demo-mowgli":
            return MOWGLI_DIR
        return JOBS_DIR / job_id

    def get_waveform_cache_dir(self, job_id: str) -> Path:
        if job_id == "demo-mowgli":
            return CACHE_DIR / "demo-mowgli"
        return JOBS_DIR / job_id

    def subscribe(self, job_id: str) -> asyncio.Queue[dict[str, Any]]:
        q: asyncio.Queue[dict[str, Any]] = asyncio.Queue()
        self.subscribers.setdefault(job_id, set()).add(q)
        return q

    def unsubscribe(
        self, job_id: str, q: asyncio.Queue[dict[str, Any]]
    ) -> None:
        subs = self.subscribers.get(job_id)
        if subs:
            subs.discard(q)
            if not subs:
                self.subscribers.pop(job_id, None)

    async def _update_job(self, job_id: str, **fields: Any) -> None:
        job = self.jobs[job_id]
        job.update(fields)
        self._save_job(job_id)
        snapshot = dict(job)
        for q in list(self.subscribers.get(job_id, ())):
            await q.put(snapshot)

    async def create_job(
        self,
        filename: str,
        content: bytes,
        preset: str = "studio_ensemble",
        export_video: bool = True,
        model_filename: str | None = None,
    ) -> dict[str, Any]:
        if preset not in PRESET_MAP:
            preset = "studio_ensemble"
        model_filename = model_filename.strip() if model_filename else None

        job_id = uuid.uuid4().hex[:10]
        job_dir = JOBS_DIR / job_id
        job_dir.mkdir(parents=True, exist_ok=True)

        safe_name = Path(filename or "upload.wav").name
        input_path = job_dir / f"input_{safe_name}"
        input_path.write_bytes(content)

        title = Path(safe_name).stem
        job: dict[str, Any] = {
            "id": job_id,
            "title": title,
            "status": "queued",
            "progress": 0,
            "stage_label": "Queued",
            "duration": 0.0,
            "has_video": False,
            "preset": preset,
            "model_filename": model_filename,
            "stems": [],
            "files": [],
            "metrics": {},
        }
        self.jobs[job_id] = job
        self._save_job(job_id)

        task = asyncio.create_task(
            self._run_pipeline(
                job_id, input_path, preset, export_video, model_filename
            )
        )
        self._tasks[job_id] = task
        task.add_done_callback(lambda _t, jid=job_id: self._tasks.pop(jid, None))
        return {"id": job_id, "status": "queued"}

    async def cancel_job(self, job_id: str) -> dict[str, Any]:
        task = self._tasks.pop(job_id, None)
        if task and not task.done():
            task.cancel()
        job = self.jobs.get(job_id)
        if not job:
            raise KeyError(f"Job not found: {job_id}")
        if job.get("status") != "done":
            await self._update_job(
                job_id, status="error", stage_label="Cancelled by user"
            )
        return {"cancelled": True, "id": job_id}

    async def delete_job(self, job_id: str) -> dict[str, Any]:
        if job_id == "demo-mowgli":
            raise ValueError("Cannot delete built-in demo")
        task = self._tasks.pop(job_id, None)
        if task and not task.done():
            task.cancel()
        self.jobs.pop(job_id, None)
        job_dir = JOBS_DIR / job_id
        if job_dir.is_dir():
            shutil.rmtree(job_dir, ignore_errors=True)
        return {"deleted": True, "id": job_id}

    async def _run_pipeline(
        self,
        job_id: str,
        input_path: Path,
        preset: str,
        export_video: bool,
        model_filename: str | None = None,
    ) -> None:
        job_dir = JOBS_DIR / job_id
        t_start = time.perf_counter()
        try:
            # 1. Extracting
            await self._update_job(
                job_id,
                status="extracting",
                progress=10,
                stage_label="Extracting 48kHz 24-bit audio...",
            )
            duration, has_video = await asyncio.to_thread(
                _probe_media, input_path
            )
            extracted_wav = job_dir / "extracted_48k.wav"
            await asyncio.to_thread(
                _run_cmd,
                [
                    "ffmpeg",
                    "-y",
                    "-i",
                    str(input_path),
                    "-vn",
                    "-acodec",
                    "pcm_s24le",
                    "-ar",
                    "48000",
                    "-ac",
                    "2",
                    str(extracted_wav),
                ],
            )
            await self._update_job(
                job_id,
                duration=duration,
                has_video=bool(has_video and export_video),
                progress=20,
            )

            # 2. Separating
            stem_wavs: dict[str, Path] = {}
            metrics: dict[str, Any] = {}

            if model_filename:
                await self._update_job(
                    job_id,
                    status="separating",
                    progress=35,
                    stage_label=f"Separating with {model_filename}...",
                )
                raw_stems = await asyncio.to_thread(
                    _run_audio_separator_stems,
                    extracted_wav,
                    model_filename,
                    job_dir / "sep_custom",
                )
                await self._update_job(
                    job_id,
                    status="blending",
                    progress=75,
                    stage_label="Finalizing 24-bit stems...",
                )
                stem_wavs, metrics = await asyncio.to_thread(
                    self._finalize_multi_stems, raw_stems, job_dir
                )
            else:
                models = PRESET_MAP[preset]["models"]
                vocals_wav = job_dir / "vocals.wav"
                inst_wav = job_dir / "music_instrumental.wav"

                if len(models) == 2:
                    await self._update_job(
                        job_id,
                        status="separating",
                        progress=30,
                        stage_label="Separating with BS-RoFormer (1/2)...",
                    )
                    bs_v, bs_i = await asyncio.to_thread(
                        _run_audio_separator,
                        extracted_wav,
                        models[0],
                        job_dir / "sep_bs",
                    )
                    await self._update_job(
                        job_id,
                        status="separating",
                        progress=55,
                        stage_label="Separating with Mel-Band RoFormer (2/2)...",
                    )
                    mel_v, mel_i = await asyncio.to_thread(
                        _run_audio_separator,
                        extracted_wav,
                        models[1],
                        job_dir / "sep_mel",
                    )

                    # 3. Blending 60/40
                    await self._update_job(
                        job_id,
                        status="blending",
                        progress=75,
                        stage_label="Blending 60/40 Studio Ensemble...",
                    )
                    metrics = await asyncio.to_thread(
                        self._blend_and_measure,
                        bs_v,
                        bs_i,
                        mel_v,
                        mel_i,
                        vocals_wav,
                        inst_wav,
                    )
                else:
                    await self._update_job(
                        job_id,
                        status="separating",
                        progress=40,
                        stage_label=f"Separating with {PRESET_MAP[preset]['name']}...",
                    )
                    v_path, i_path = await asyncio.to_thread(
                        _run_audio_separator,
                        extracted_wav,
                        models[0],
                        job_dir / "sep_single",
                    )
                    await self._update_job(
                        job_id,
                        status="blending",
                        progress=75,
                        stage_label="Finalizing 24-bit stems...",
                    )
                    metrics = await asyncio.to_thread(
                        self._finalize_single_and_measure,
                        v_path,
                        i_path,
                        vocals_wav,
                        inst_wav,
                    )
                stem_wavs = {"vocals": vocals_wav, "instrumental": inst_wav}

            # 4. Exporting MP3 / MP4 + waveforms
            await self._update_job(
                job_id,
                status="exporting",
                progress=85,
                stage_label="Exporting 320kbps MP3 & waveforms...",
                metrics=metrics,
                stems=list(stem_wavs.keys()),
            )

            files: list[str] = [wav_path.name for wav_path in stem_wavs.values()]

            async def _encode_mp3(wav_path: Path) -> str:
                mp3_path = wav_path.with_suffix(".mp3")
                await asyncio.to_thread(
                    _run_cmd,
                    [
                        "ffmpeg",
                        "-y",
                        "-i",
                        str(wav_path),
                        "-c:a",
                        "libmp3lame",
                        "-b:a",
                        "320k",
                        str(mp3_path),
                    ],
                )
                return mp3_path.name

            mp3_names = await asyncio.gather(
                *(_encode_mp3(wav_path) for wav_path in stem_wavs.values())
            )
            files.extend(mp3_names)

            if has_video and export_video:
                await self._update_job(
                    job_id,
                    progress=92,
                    stage_label="Remuxing Vocals & Karaoke MP4...",
                )

                async def _remux_mp4(wav_path: Path, out_name: str) -> str:
                    out_mp4 = job_dir / out_name
                    await asyncio.to_thread(
                        _run_cmd,
                        [
                            "ffmpeg",
                            "-y",
                            "-i",
                            str(input_path),
                            "-i",
                            str(wav_path),
                            "-map",
                            "0:v:0",
                            "-map",
                            "1:a:0",
                            "-c:v",
                            "copy",
                            "-c:a",
                            "aac",
                            "-b:a",
                            "320k",
                            "-shortest",
                            str(out_mp4),
                        ],
                    )
                    return out_name

                remux_tasks = []
                if "vocals" in stem_wavs:
                    remux_tasks.append(_remux_mp4(stem_wavs["vocals"], "vocals_only.mp4"))
                if "instrumental" in stem_wavs:
                    remux_tasks.append(
                        _remux_mp4(stem_wavs["instrumental"], "music_only.mp4")
                    )
                if remux_tasks:
                    files.extend(await asyncio.gather(*remux_tasks))

            # Pre-compute waveforms concurrently for every stem
            await asyncio.gather(
                *(
                    asyncio.to_thread(
                        get_or_compute_waveform, stem_name, wav_path, job_dir
                    )
                    for stem_name, wav_path in stem_wavs.items()
                )
            )

            metrics["elapsed_sec"] = round(time.perf_counter() - t_start, 2)
            await self._update_job(
                job_id,
                status="done",
                progress=100,
                stage_label=f"Complete in {metrics['elapsed_sec']}s",
                files=files,
                stems=list(stem_wavs.keys()),
                has_video=bool(has_video and export_video),
                metrics=metrics,
            )
        except Exception as exc:
            await self._update_job(
                job_id,
                status="error",
                stage_label=f"Error: {exc}",
            )

    def _finalize_multi_stems(
        self, raw_stems: dict[str, Path], job_dir: Path
    ) -> tuple[dict[str, Path], dict[str, Any]]:
        out_stems: dict[str, Path] = {}
        loaded: dict[str, np.ndarray] = {}
        sr_val = 48000

        for stem_name, src_path in raw_stems.items():
            audio, sr_val = sf.read(str(src_path), dtype="float32", always_2d=True)
            out_name = (
                "music_instrumental.wav"
                if stem_name == "instrumental"
                else f"{stem_name}.wav"
            )
            dst_path = job_dir / out_name
            sf.write(str(dst_path), _peak_safe(audio), sr_val, subtype="PCM_24")
            out_stems[stem_name] = dst_path
            loaded[stem_name] = audio

        metrics: dict[str, Any] = {"sample_rate": int(sr_val)}
        if "vocals" in loaded and "instrumental" in loaded:
            n = min(len(loaded["vocals"]), len(loaded["instrumental"]))
            metrics = self._compute_metrics(
                loaded["vocals"][:n], loaded["instrumental"][:n], sr_val
            )
        else:
            if "vocals" in loaded:
                metrics["vocals_rms_db"] = _rms_db(loaded["vocals"])
            if "instrumental" in loaded:
                metrics["inst_rms_db"] = _rms_db(loaded["instrumental"])
            for s_name, arr in loaded.items():
                metrics[f"{s_name}_rms_db"] = _rms_db(arr)
        return out_stems, metrics

    def _compute_metrics(
        self, v: np.ndarray, i: np.ndarray, sr: int
    ) -> dict[str, Any]:
        v_mono = np.mean(v, axis=1) if v.ndim == 2 else v
        i_mono = np.mean(i, axis=1) if i.ndim == 2 else i
        corr = 0.0
        if np.std(v_mono) > 1e-9 and np.std(i_mono) > 1e-9:
            corr = float(np.corrcoef(v_mono, i_mono)[0, 1])
            if np.isnan(corr):
                corr = 0.0
        return {
            "sample_rate": int(sr),
            "vocals_rms_db": _rms_db(v),
            "inst_rms_db": _rms_db(i),
            "correlation": round(corr, 4),
        }

    def _blend_and_measure(
        self,
        bs_v_path: Path,
        bs_i_path: Path,
        mel_v_path: Path,
        mel_i_path: Path,
        out_v_path: Path,
        out_i_path: Path,
    ) -> dict[str, Any]:
        bs_v, sr = sf.read(str(bs_v_path), dtype="float32", always_2d=True)
        mel_v, _ = sf.read(str(mel_v_path), dtype="float32", always_2d=True)
        n_v = min(len(bs_v), len(mel_v))
        blend_v = _peak_safe(0.6 * bs_v[:n_v] + 0.4 * mel_v[:n_v])
        sf.write(str(out_v_path), blend_v, sr, subtype="PCM_24")

        bs_i, _ = sf.read(str(bs_i_path), dtype="float32", always_2d=True)
        mel_i, _ = sf.read(str(mel_i_path), dtype="float32", always_2d=True)
        n_i = min(len(bs_i), len(mel_i))
        blend_i = _peak_safe(0.6 * bs_i[:n_i] + 0.4 * mel_i[:n_i])
        sf.write(str(out_i_path), blend_i, sr, subtype="PCM_24")

        n = min(len(blend_v), len(blend_i))
        return self._compute_metrics(blend_v[:n], blend_i[:n], sr)

    def _finalize_single_and_measure(
        self,
        v_path: Path,
        i_path: Path,
        out_v_path: Path,
        out_i_path: Path,
    ) -> dict[str, Any]:
        v, sr = sf.read(str(v_path), dtype="float32", always_2d=True)
        i, _ = sf.read(str(i_path), dtype="float32", always_2d=True)
        sf.write(str(out_v_path), _peak_safe(v), sr, subtype="PCM_24")
        sf.write(str(out_i_path), _peak_safe(i), sr, subtype="PCM_24")
        n = min(len(v), len(i))
        return self._compute_metrics(v[:n], i[:n], sr)
