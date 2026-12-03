import json
from pathlib import Path
import numpy as np
import soundfile as sf


def compute_waveform_peaks(audio_path: Path, num_bars: int = 200) -> list[float]:
    """Compute `num_bars` normalized [0.0, 1.0] peak amplitude bars from an audio file."""
    with sf.SoundFile(str(audio_path)) as f:
        total_frames = len(f)
        if total_frames <= 0:
            return [0.0] * num_bars

        frames_per_bar = max(1, total_frames // num_bars)
        peaks: list[float] = []

        for i in range(num_bars):
            start = i * frames_per_bar
            if start >= total_frames:
                peaks.append(0.0)
                continue
            f.seek(start)
            count = (total_frames - start) if i == num_bars - 1 else frames_per_bar
            # Read in chunks if a bar is very large to keep memory bounded
            bar_max = 0.0
            remaining = count
            while remaining > 0:
                to_read = min(remaining, 65536)
                data = f.read(to_read, dtype="float32", always_2d=True)
                if data.size == 0:
                    break
                chunk_max = float(np.max(np.abs(data)))
                if chunk_max > bar_max:
                    bar_max = chunk_max
                remaining -= len(data)
            peaks.append(bar_max)

    global_max = max(peaks) if peaks else 0.0
    if global_max > 0.0:
        peaks = [round(min(1.0, p / global_max), 4) for p in peaks]
    else:
        peaks = [0.0] * num_bars

    return peaks


def get_or_compute_waveform(
    stem: str,
    audio_path: Path,
    cache_dir: Path,
    num_bars: int = 200,
) -> list[float]:
    """Return cached waveform peaks or compute and cache them on disk."""
    cache_dir.mkdir(parents=True, exist_ok=True)
    cache_file = cache_dir / f"waveform_{stem}.json"

    if cache_file.exists():
        try:
            cached = json.loads(cache_file.read_text(encoding="utf-8"))
            if isinstance(cached, dict) and isinstance(cached.get("peaks"), list):
                return cached["peaks"]
        except Exception:
            pass

    peaks = compute_waveform_peaks(audio_path, num_bars=num_bars)
    tmp_file = cache_dir / f"waveform_{stem}.json.tmp"
    tmp_file.write_text(json.dumps({"peaks": peaks}), encoding="utf-8")
    tmp_file.replace(cache_file)
    return peaks
