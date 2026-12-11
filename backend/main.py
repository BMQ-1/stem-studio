import asyncio
import json
import mimetypes
import os
import re
import subprocess
import sys
from pathlib import Path

from fastapi import FastAPI, File, Form, HTTPException, Query, UploadFile, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from pydantic import BaseModel

from .compare_engine import ComparisonManager
from .engine import BASE_DIR, JOBS_DIR, PRESETS, JobManager, get_health_info
from .models_manager import ModelsManager
from .shootout_engine import ShootoutManager
from .waveforms import get_or_compute_waveform

app = FastAPI(title="Stem Studio API", version="1.0.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

manager = JobManager()
models_manager = ModelsManager()
compare_manager = ComparisonManager(models_manager)
shootout_manager = ShootoutManager(models_manager)
FRONTEND_DIST = BASE_DIR / "frontend" / "dist"


class DownloadModelRequest(BaseModel):
    filename: str


class OpenFolderRequest(BaseModel):
    target: str
    job_id: str | None = None


@app.get("/api/health")
async def api_health():
    return get_health_info()


@app.get("/api/presets")
async def api_presets():
    return PRESETS


@app.get("/api/models")
async def api_models():
    return models_manager.get_models_payload()


@app.get("/api/models/downloads")
async def api_model_downloads():
    return models_manager.get_downloads_state()


@app.post("/api/models/download")
async def api_download_model(body: DownloadModelRequest):
    try:
        return await models_manager.start_download(body.filename)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc))


@app.delete("/api/models/{filename}")
async def api_delete_model(filename: str):
    if Path(filename).name != filename:
        raise HTTPException(status_code=400, detail="Invalid filename")
    try:
        return models_manager.delete_model(filename)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc))


@app.websocket("/ws/models")
async def ws_model_downloads(websocket: WebSocket):
    await websocket.accept()
    queue = models_manager.subscribe()
    try:
        await websocket.send_json(models_manager.get_downloads_state())
        while True:
            update = await queue.get()
            await websocket.send_json(update)
    except WebSocketDisconnect:
        pass
    finally:
        models_manager.unsubscribe(queue)


@app.post("/api/system/open-folder")
async def api_open_folder(body: OpenFolderRequest):
    if body.target == "models":
        target_dir = models_manager.model_dir.resolve()
        allowed_root = target_dir
    elif body.target == "outputs":
        if body.job_id:
            if Path(body.job_id).name != body.job_id:
                raise HTTPException(status_code=400, detail="Invalid job_id")
            target_dir = manager.get_job_dir(body.job_id).resolve()
            allowed_root = target_dir
        else:
            target_dir = JOBS_DIR.resolve()
            allowed_root = target_dir
    else:
        raise HTTPException(status_code=400, detail="target must be 'models' or 'outputs'")

    if not target_dir.is_relative_to(allowed_root) or not target_dir.is_dir():
        raise HTTPException(status_code=404, detail="Folder not found")

    if sys.platform == "win32" and hasattr(os, "startfile"):
        os.startfile(str(target_dir))
    elif sys.platform == "darwin":
        subprocess.Popen(["open", str(target_dir)])
    else:
        subprocess.Popen(["xdg-open", str(target_dir)])
    return {"opened": True, "path": str(target_dir)}


@app.get("/api/jobs")
async def api_jobs():
    return manager.list_jobs()


@app.post("/api/jobs")
async def api_create_job(
    file: UploadFile = File(...),
    preset: str = Form("studio_ensemble"),
    export_video: bool = Form(True),
    model_filename: str | None = Form(None),
):
    content = await file.read()
    if not content:
        raise HTTPException(status_code=400, detail="Uploaded file is empty")
    return await manager.create_job(
        filename=file.filename or "upload.wav",
        content=content,
        preset=preset,
        export_video=export_video,
        model_filename=model_filename,
    )


@app.get("/api/jobs/{job_id}")
async def api_get_job(job_id: str):
    job = manager.get_job(job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Job not found")
    return job


@app.post("/api/jobs/{job_id}/cancel")
async def api_cancel_job(job_id: str):
    try:
        return await manager.cancel_job(job_id)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc))


@app.delete("/api/jobs/{job_id}")
async def api_delete_job(job_id: str):
    if Path(job_id).name != job_id:
        raise HTTPException(status_code=400, detail="Invalid job_id")
    try:
        return await manager.delete_job(job_id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.websocket("/ws/jobs/{job_id}")
async def ws_job_progress(websocket: WebSocket, job_id: str):
    await websocket.accept()
    job = manager.get_job(job_id)
    if not job:
        await websocket.send_json({"error": "Job not found", "id": job_id})
        await websocket.close(code=1008)
        return

    queue = manager.subscribe(job_id)
    try:
        await websocket.send_json(job)
        if job.get("status") in ("done", "error"):
            return
        while True:
            update = await queue.get()
            await websocket.send_json(update)
            if update.get("status") in ("done", "error"):
                break
    except WebSocketDisconnect:
        pass
    finally:
        manager.unsubscribe(job_id, queue)


@app.get("/api/jobs/{job_id}/waveform/{stem}")
async def api_job_waveform(job_id: str, stem: str):
    job = manager.get_job(job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Job not found")
    if not re.fullmatch(r"[a-z0-9_]+", stem):
        raise HTTPException(status_code=400, detail="Invalid stem name")

    job_dir = manager.get_job_dir(job_id)
    if stem == "instrumental":
        candidates = ["music_instrumental.wav", "music_instrumental.mp3", "instrumental.wav", "instrumental.mp3"]
    else:
        candidates = [f"{stem}.wav", f"{stem}.mp3"]

    audio_path = next((job_dir / name for name in candidates if (job_dir / name).exists()), None)
    if not audio_path:
        raise HTTPException(status_code=404, detail=f"Audio file for {stem} not ready")

    cache_dir = manager.get_waveform_cache_dir(job_id)
    peaks = await asyncio.to_thread(get_or_compute_waveform, stem, audio_path, cache_dir, 200)
    return {"peaks": peaks}


@app.get("/api/jobs/{job_id}/file/{filename}")
async def api_job_file(
    job_id: str,
    filename: str,
    download: int = Query(0),
):
    job = manager.get_job(job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Job not found")
    if Path(filename).name != filename:
        raise HTTPException(status_code=400, detail="Invalid filename")

    file_path = manager.get_job_dir(job_id) / filename
    if not file_path.is_file():
        raise HTTPException(status_code=404, detail="File not found")

    ext = file_path.suffix.lower()
    media_type = {
        ".wav": "audio/wav",
        ".mp3": "audio/mpeg",
        ".mp4": "video/mp4",
    }.get(ext) or mimetypes.guess_type(str(file_path))[0] or "application/octet-stream"

    headers = {}
    if download == 1:
        headers["Content-Disposition"] = f'attachment; filename="{filename}"'

    return FileResponse(
        path=str(file_path),
        media_type=media_type,
        headers=headers,
    )


@app.get("/api/shootouts")
async def api_shootouts():
    return shootout_manager.list_shootouts()


@app.post("/api/shootouts")
async def api_create_shootout(
    models_json: str = Form(...),
    clip_seconds: int = Form(30),
    file: UploadFile | None = File(None),
    source_job_id: str | None = Form(None),
):
    try:
        models = json.loads(models_json)
        if not isinstance(models, list) or not all(isinstance(m, str) for m in models):
            raise ValueError("models_json must be a JSON array of model filenames")
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))

    content = await file.read() if file is not None else None
    filename = file.filename if file is not None else None
    if not content and not source_job_id:
        raise HTTPException(
            status_code=400, detail="Either file or source_job_id is required"
        )
    try:
        return await shootout_manager.create_shootout(
            models=models,
            clip_seconds=clip_seconds,
            filename=filename,
            content=content,
            source_job_id=source_job_id,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.get("/api/shootouts/{shootout_id}")
async def api_get_shootout(shootout_id: str):
    shootout = shootout_manager.get_shootout(shootout_id)
    if not shootout:
        raise HTTPException(status_code=404, detail="Shootout not found")
    return shootout


@app.websocket("/ws/shootouts/{shootout_id}")
async def ws_shootout_progress(websocket: WebSocket, shootout_id: str):
    await websocket.accept()
    shootout = shootout_manager.get_shootout(shootout_id)
    if not shootout:
        await websocket.send_json({"error": "Shootout not found", "id": shootout_id})
        await websocket.close(code=1008)
        return

    queue = shootout_manager.subscribe(shootout_id)
    try:
        await websocket.send_json(shootout)
        if shootout.get("status") in ("done", "error"):
            return
        while True:
            update = await queue.get()
            await websocket.send_json(update)
            if update.get("status") in ("done", "error"):
                break
    except WebSocketDisconnect:
        pass
    finally:
        shootout_manager.unsubscribe(shootout_id, queue)


@app.get("/api/shootouts/{shootout_id}/waveform/{slot}/{stem}")
async def api_shootout_waveform(shootout_id: str, slot: str, stem: str):
    shootout = shootout_manager.get_shootout(shootout_id)
    if not shootout:
        raise HTTPException(status_code=404, detail="Shootout not found")
    if not re.fullmatch(r"[a-z0-9_]+", stem):
        raise HTTPException(status_code=400, detail="Invalid stem name")
    try:
        slot_dir = shootout_manager.get_slot_dir(shootout_id, slot)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))

    if slot == "original":
        candidates = ["original.wav"]
        cache_stem = "original"
    elif stem == "instrumental":
        candidates = ["music_instrumental.wav", "instrumental.wav"]
        cache_stem = stem
    else:
        candidates = [f"{stem}.wav"]
        cache_stem = stem

    audio_path = next(
        (slot_dir / name for name in candidates if (slot_dir / name).is_file()),
        None,
    )
    if not audio_path:
        raise HTTPException(
            status_code=404, detail=f"Audio for {slot}/{stem} not found"
        )

    peaks = await asyncio.to_thread(
        get_or_compute_waveform, cache_stem, audio_path, slot_dir, 200
    )
    return {"peaks": peaks}


@app.get("/api/shootouts/{shootout_id}/file/{slot}/{filename}")
async def api_shootout_file(
    shootout_id: str,
    slot: str,
    filename: str,
    download: int = Query(0),
):
    shootout = shootout_manager.get_shootout(shootout_id)
    if not shootout:
        raise HTTPException(status_code=404, detail="Shootout not found")
    if Path(filename).name != filename:
        raise HTTPException(status_code=400, detail="Invalid filename")
    try:
        slot_dir = shootout_manager.get_slot_dir(shootout_id, slot)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))

    file_path = slot_dir / filename
    if not file_path.is_file():
        raise HTTPException(status_code=404, detail="File not found")

    ext = file_path.suffix.lower()
    media_type = {
        ".wav": "audio/wav",
        ".mp3": "audio/mpeg",
        ".mp4": "video/mp4",
    }.get(ext) or mimetypes.guess_type(str(file_path))[0] or "application/octet-stream"

    headers = {}
    if download == 1:
        headers["Content-Disposition"] = f'attachment; filename="{filename}"'

    return FileResponse(
        path=str(file_path),
        media_type=media_type,
        headers=headers,
    )


@app.get("/api/comparisons")
async def api_comparisons():
    return compare_manager.list_comparisons()


@app.post("/api/comparisons")
async def api_create_comparison(
    model_a: str = Form(...),
    model_b: str = Form(...),
    clip_seconds: int = Form(30),
    file: UploadFile | None = File(None),
    source_job_id: str | None = Form(None),
):
    content = await file.read() if file is not None else None
    filename = file.filename if file is not None else None
    if not content and not source_job_id:
        raise HTTPException(
            status_code=400, detail="Either file or source_job_id is required"
        )
    try:
        return await compare_manager.create_comparison(
            model_a=model_a,
            model_b=model_b,
            clip_seconds=clip_seconds,
            filename=filename,
            content=content,
            source_job_id=source_job_id,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.get("/api/comparisons/{comp_id}")
async def api_get_comparison(comp_id: str):
    comp = compare_manager.get_comparison(comp_id)
    if not comp:
        raise HTTPException(status_code=404, detail="Comparison not found")
    return comp


@app.websocket("/ws/comparisons/{comp_id}")
async def ws_comparison_progress(websocket: WebSocket, comp_id: str):
    await websocket.accept()
    comp = compare_manager.get_comparison(comp_id)
    if not comp:
        await websocket.send_json({"error": "Comparison not found", "id": comp_id})
        await websocket.close(code=1008)
        return

    queue = compare_manager.subscribe(comp_id)
    try:
        await websocket.send_json(comp)
        if comp.get("status") in ("done", "error"):
            return
        while True:
            update = await queue.get()
            await websocket.send_json(update)
            if update.get("status") in ("done", "error"):
                break
    except WebSocketDisconnect:
        pass
    finally:
        compare_manager.unsubscribe(comp_id, queue)


@app.get("/api/comparisons/{comp_id}/waveform/{side}/{stem}")
async def api_comparison_waveform(comp_id: str, side: str, stem: str):
    comp = compare_manager.get_comparison(comp_id)
    if not comp:
        raise HTTPException(status_code=404, detail="Comparison not found")
    if side not in ("a", "b", "original", "diff"):
        raise HTTPException(
            status_code=400, detail="side must be 'a', 'b', 'original', or 'diff'"
        )
    if not re.fullmatch(r"[a-z0-9_]+", stem):
        raise HTTPException(status_code=400, detail="Invalid stem name")

    side_dir = compare_manager.get_side_dir(comp_id, side)
    if side == "original":
        candidates = ["original.wav"]
        cache_stem = "original"
    elif side == "diff":
        candidates = [f"diff_{stem}.wav", f"{stem}.wav"]
        cache_stem = stem
    elif stem == "instrumental":
        candidates = ["music_instrumental.wav", "instrumental.wav"]
        cache_stem = stem
    else:
        candidates = [f"{stem}.wav"]
        cache_stem = stem

    audio_path = next(
        (side_dir / name for name in candidates if (side_dir / name).is_file()),
        None,
    )
    if not audio_path:
        raise HTTPException(
            status_code=404, detail=f"Audio for {side}/{stem} not found"
        )

    peaks = await asyncio.to_thread(
        get_or_compute_waveform, cache_stem, audio_path, side_dir, 200
    )
    return {"peaks": peaks}


@app.get("/api/comparisons/{comp_id}/file/{side}/{filename}")
async def api_comparison_file(
    comp_id: str,
    side: str,
    filename: str,
    download: int = Query(0),
):
    comp = compare_manager.get_comparison(comp_id)
    if not comp:
        raise HTTPException(status_code=404, detail="Comparison not found")
    if side not in ("a", "b", "original", "diff"):
        raise HTTPException(
            status_code=400, detail="side must be 'a', 'b', 'original', or 'diff'"
        )
    if Path(filename).name != filename:
        raise HTTPException(status_code=400, detail="Invalid filename")

    file_path = compare_manager.get_side_dir(comp_id, side) / filename
    if not file_path.is_file():
        raise HTTPException(status_code=404, detail="File not found")

    ext = file_path.suffix.lower()
    media_type = {
        ".wav": "audio/wav",
        ".mp3": "audio/mpeg",
        ".mp4": "video/mp4",
    }.get(ext) or mimetypes.guess_type(str(file_path))[0] or "application/octet-stream"

    headers = {}
    if download == 1:
        headers["Content-Disposition"] = f'attachment; filename="{filename}"'

    return FileResponse(
        path=str(file_path),
        media_type=media_type,
        headers=headers,
    )


@app.get("/api/shootouts")
async def api_shootouts():
    return shootout_manager.list_shootouts()


@app.post("/api/shootouts")
async def api_create_shootout(
    models_json: str = Form(...),
    clip_seconds: int = Form(30),
    file: UploadFile | None = File(None),
    source_job_id: str | None = Form(None),
):
    try:
        models = json.loads(models_json)
        if not isinstance(models, list) or not all(isinstance(m, str) for m in models):
            raise ValueError("models_json must be a JSON array of model filenames")
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))

    content = await file.read() if file is not None else None
    filename = file.filename if file is not None else None
    if not content and not source_job_id:
        raise HTTPException(
            status_code=400, detail="Either file or source_job_id is required"
        )
    try:
        return await shootout_manager.create_shootout(
            models=models,
            clip_seconds=clip_seconds,
            filename=filename,
            content=content,
            source_job_id=source_job_id,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.get("/api/shootouts/{shootout_id}")
async def api_get_shootout(shootout_id: str):
    shootout = shootout_manager.get_shootout(shootout_id)
    if not shootout:
        raise HTTPException(status_code=404, detail="Shootout not found")
    return shootout


@app.websocket("/ws/shootouts/{shootout_id}")
async def ws_shootout_progress(websocket: WebSocket, shootout_id: str):
    await websocket.accept()
    shootout = shootout_manager.get_shootout(shootout_id)
    if not shootout:
        await websocket.send_json({"error": "Shootout not found", "id": shootout_id})
        await websocket.close(code=1008)
        return

    queue = shootout_manager.subscribe(shootout_id)
    try:
        await websocket.send_json(shootout)
        if shootout.get("status") in ("done", "error"):
            return
        while True:
            update = await queue.get()
            await websocket.send_json(update)
            if update.get("status") in ("done", "error"):
                break
    except WebSocketDisconnect:
        pass
    finally:
        shootout_manager.unsubscribe(shootout_id, queue)


@app.get("/api/shootouts/{shootout_id}/waveform/{slot}/{stem}")
async def api_shootout_waveform(shootout_id: str, slot: str, stem: str):
    shootout = shootout_manager.get_shootout(shootout_id)
    if not shootout:
        raise HTTPException(status_code=404, detail="Shootout not found")
    if not re.fullmatch(r"[a-z0-9_]+", stem):
        raise HTTPException(status_code=400, detail="Invalid stem name")
    try:
        slot_dir = shootout_manager.get_slot_dir(shootout_id, slot)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))

    if slot == "original":
        candidates = ["original.wav"]
        cache_stem = "original"
    elif stem == "instrumental":
        candidates = ["music_instrumental.wav", "instrumental.wav"]
        cache_stem = stem
    else:
        candidates = [f"{stem}.wav"]
        cache_stem = stem

    audio_path = next(
        (slot_dir / name for name in candidates if (slot_dir / name).is_file()),
        None,
    )
    if not audio_path:
        raise HTTPException(
            status_code=404, detail=f"Audio for {slot}/{stem} not found"
        )

    peaks = await asyncio.to_thread(
        get_or_compute_waveform, cache_stem, audio_path, slot_dir, 200
    )
    return {"peaks": peaks}


@app.get("/api/shootouts/{shootout_id}/file/{slot}/{filename}")
async def api_shootout_file(
    shootout_id: str,
    slot: str,
    filename: str,
    download: int = Query(0),
):
    shootout = shootout_manager.get_shootout(shootout_id)
    if not shootout:
        raise HTTPException(status_code=404, detail="Shootout not found")
    if Path(filename).name != filename:
        raise HTTPException(status_code=400, detail="Invalid filename")
    try:
        slot_dir = shootout_manager.get_slot_dir(shootout_id, slot)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))

    file_path = slot_dir / filename
    if not file_path.is_file():
        raise HTTPException(status_code=404, detail="File not found")

    ext = file_path.suffix.lower()
    media_type = {
        ".wav": "audio/wav",
        ".mp3": "audio/mpeg",
        ".mp4": "video/mp4",
    }.get(ext) or mimetypes.guess_type(str(file_path))[0] or "application/octet-stream"

    headers = {}
    if download == 1:
        headers["Content-Disposition"] = f'attachment; filename="{filename}"'

    return FileResponse(
        path=str(file_path),
        media_type=media_type,
        headers=headers,
    )


@app.get("/{full_path:path}")
async def serve_frontend(full_path: str):
    if full_path.startswith("api/") or full_path == "api":
        raise HTTPException(status_code=404, detail="Not found")
    if not FRONTEND_DIST.is_dir():
        raise HTTPException(status_code=404, detail="Frontend dist not built")

    dist_root = FRONTEND_DIST.resolve()
    rel = full_path.lstrip("/")
    target = (dist_root / rel).resolve() if rel else (dist_root / "index.html")
    if not target.is_relative_to(dist_root) or not target.is_file():
        target = dist_root / "index.html"
    if not target.is_file():
        raise HTTPException(status_code=404, detail="index.html not found")

    return FileResponse(path=str(target))
